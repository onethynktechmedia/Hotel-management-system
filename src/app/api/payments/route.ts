export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'
import { requireAdmin } from '@/lib/admin-auth'

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  try {
    const { data: payments, error } = await supabase
      .from('payments')
      .select('*')
      .order('created_at', { ascending: false })
    
    if (error) throw error
    return NextResponse.json(payments || [])
  } catch (error) {
    console.error('Error fetching payment records:', error)
    return NextResponse.json({ error: 'Failed to fetch payments' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  try {
    const body = await request.json()
    const amount = Number(body.amount)
    const paymentMethod = String(body.payment_method || '').toLowerCase()
    const validStatuses = ['pending', 'completed', 'failed', 'refunded']

    if (!body.order_id || !Number.isFinite(amount) || amount <= 0 ||
      !['cash', 'card', 'upi'].includes(paymentMethod) ||
      !validStatuses.includes(body.status || 'completed')) {
      return NextResponse.json({ error: 'Invoice, positive amount, valid method, and valid status are required' }, { status: 400 })
    }

    if (body.idempotency_key) {
      const { data: existing, error: lookupError } = await supabase
        .from('payments')
        .select('*')
        .eq('idempotency_key', body.idempotency_key)
        .maybeSingle()
      if (lookupError) throw lookupError
      if (existing) return NextResponse.json(existing)
    }

    const { data, error } = await supabase
      .from('payments')
      .insert({
        order_id: body.order_id,
        amount,
        payment_method: paymentMethod,
        status: body.status || 'completed',
        provider: body.provider || null,
        reference_id: body.reference_id || null,
        transaction_id: body.transaction_id || null,
        idempotency_key: body.idempotency_key || null
      })
      .select()
      .single()

    if (error) throw error
    return NextResponse.json(data, { status: 201 })
  } catch (error) {
    console.error('Error saving payment record:', error)
    return NextResponse.json({ error: 'Failed to save payment record. Ensure add-accounting-fields.sql has been applied.' }, { status: 500 })
  }
}
