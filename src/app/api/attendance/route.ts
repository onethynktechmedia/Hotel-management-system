export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'

export async function GET() {
  try {
    const { data, error } = await supabase
      .from('attendance')
      .select('*')
      .order('date', { ascending: false })

    if (error) throw error

    return NextResponse.json(data || [])
  } catch (error) {
    console.error('Error fetching attendance:', error)
    return NextResponse.json({ error: 'Failed to fetch attendance' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const role = request.cookies.get('hotel_role')?.value
    const sessionUserId = request.cookies.get('hotel_user_id')?.value

    if (body.action !== 'location_update') {
      if (role !== 'admin') return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
      const { data, error } = await supabase
        .from('attendance')
        .insert({
          waiter_id: body.waiter_id,
          date: body.date,
          check_in: body.check_in || null,
          check_out: body.check_out || null,
          status: body.status || 'present',
          notes: body.notes || null,
          gps_status: 'manual',
          source: 'manual',
          check_in_at: body.check_in && body.date ? new Date(`${body.date}T${body.check_in}:00`).toISOString() : body.check_in_at,
          check_out_at: body.check_out && body.date ? new Date(`${body.date}T${body.check_out}:00`).toISOString() : body.check_out_at
        })
        .select()
        .single()
      if (error) throw error
      await supabase.from('attendance_audit').insert({ attendance_id: data.id, action: 'created', new_values: data, changed_by: sessionUserId || 'admin' }).catch(() => null)
      return NextResponse.json(data)
    }

    if (!sessionUserId) return NextResponse.json({ error: 'Waiter session required' }, { status: 401 })
    if (role !== 'waiter' && role !== 'admin') return NextResponse.json({ error: 'Waiter access required' }, { status: 403 })
    const latitude = Number(body.latitude)
    const longitude = Number(body.longitude)
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return NextResponse.json({ error: 'Valid GPS coordinates are required' }, { status: 400 })
    }

    const { data: settingsRows } = await supabase.from('settings').select('*').limit(1)
    const settings = settingsRows?.[0]
    const restaurantLat = Number(settings?.restaurant_latitude)
    const restaurantLng = Number(settings?.restaurant_longitude)
    if (!Number.isFinite(restaurantLat) || !Number.isFinite(restaurantLng)) {
      return NextResponse.json({ error: 'Restaurant GPS location is not configured' }, { status: 409 })
    }

    const toRadians = (value: number) => value * Math.PI / 180
    const earthRadius = 6371000
    const latDelta = toRadians(latitude - restaurantLat)
    const lngDelta = toRadians(longitude - restaurantLng)
    const a = Math.sin(latDelta / 2) ** 2 +
      Math.cos(toRadians(restaurantLat)) * Math.cos(toRadians(latitude)) * Math.sin(lngDelta / 2) ** 2
    const distance = 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))

    const checkInRadius = Number(settings?.attendance_check_in_radius_m) || 500
    const checkOutRadius = Number(settings?.attendance_check_out_radius_m) || 1000
    const verificationSeconds = Number(settings?.attendance_out_verification_seconds) || 300
    const date = new Date().toISOString().slice(0, 10)
    const now = new Date()

    const { data: existingRows } = await supabase
      .from('attendance')
      .select('*')
      .eq('waiter_id', sessionUserId)
      .eq('date', date)
      .is('check_out_at', null)
      .limit(1)
    let record = existingRows?.[0] || null

    if (!record && distance <= checkInRadius) {
      const insert = await supabase
        .from('attendance')
        .insert({
          waiter_id: sessionUserId,
          date,
          check_in: now.toTimeString().slice(0, 8),
          check_in_at: now.toISOString(),
          status: 'present',
          gps_status: 'inside',
          last_location_at: now.toISOString(),
          last_latitude: latitude,
          last_longitude: longitude,
          distance_m: distance,
          source: 'gps'
        })
        .select()
        .single()
      if (insert.error) throw insert.error
      record = insert.data
    } else if (record) {
      const updates: any = {
        gps_status: distance > checkOutRadius ? 'outside' : 'inside',
        last_location_at: now.toISOString(),
        last_latitude: latitude,
        last_longitude: longitude,
        distance_m: distance
      }

      if (distance > checkOutRadius) {
        const outsideSince = record.outside_since ? new Date(record.outside_since) : now
        updates.outside_since = outsideSince.toISOString()
        if ((now.getTime() - outsideSince.getTime()) >= verificationSeconds * 1000) {
          updates.check_out = now.toTimeString().slice(0, 8)
          updates.check_out_at = now.toISOString()
          updates.gps_status = 'checked_out'
        }
      } else {
        updates.outside_since = null
        updates.gps_status = 'inside'
      }

      const update = await supabase
        .from('attendance')
        .update(updates)
        .eq('id', record.id)
        .select()
        .single()
      if (update.error) throw update.error
      record = update.data
    }

    return NextResponse.json({
      attendance: record,
      distance_m: Math.round(distance),
      inside_check_in: distance <= checkInRadius,
      outside_check_out: distance > checkOutRadius
    })
  } catch (error) {
    console.error('Error saving attendance:', error)
    return NextResponse.json({ error: 'Failed to save attendance' }, { status: 500 })
  }
}
