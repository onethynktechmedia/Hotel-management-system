export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const body = await request.json()
    const id = params.id
    if (request.cookies.get('hotel_role')?.value !== 'admin') {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
    }
    const { data: oldRecord } = await supabase.from('attendance').select('*').eq('id', id).single()

    const { data, error } = await supabase
      .from('attendance')
      .update({
        ...body,
        check_in_at: body.check_in && body.date ? new Date(`${body.date}T${body.check_in}:00`).toISOString() : body.check_in_at,
        check_out_at: body.check_out && body.date ? new Date(`${body.date}T${body.check_out}:00`).toISOString() : body.check_out_at,
        source: body.source || 'manual'
      })
      .eq('id', id)
      .select()
      .single()

    if (error) throw error
    await supabase.from('attendance_audit').insert({
      attendance_id: id,
      action: 'updated',
      old_values: oldRecord,
      new_values: data,
      changed_by: request.cookies.get('hotel_user_id')?.value || 'admin'
    }).catch(() => null)
    return NextResponse.json(data)
  } catch (error) {
    console.error('Error updating attendance:', error)
    return NextResponse.json({ error: 'Failed to update attendance' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const id = params.id
    if (request.cookies.get('hotel_role')?.value !== 'admin') {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
    }
    const { data: oldRecord } = await supabase.from('attendance').select('*').eq('id', id).single()
    const { error } = await supabase
      .from('attendance')
      .delete()
      .eq('id', id)

    if (error) throw error
    await supabase.from('attendance_audit').insert({
      attendance_id: id,
      action: 'deleted',
      old_values: oldRecord,
      changed_by: request.cookies.get('hotel_user_id')?.value || 'admin'
    }).catch(() => null)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting attendance:', error)
    return NextResponse.json({ error: 'Failed to delete attendance' }, { status: 500 })
  }
}
