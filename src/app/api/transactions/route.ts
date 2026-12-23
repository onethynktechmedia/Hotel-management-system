export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'
import { requireAdmin } from '@/lib/admin-auth'

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  try {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .order('date', { ascending: false })

    if (error) throw error

    return NextResponse.json(data || [])
  } catch (error) {
    console.error('Error fetching transactions:', error)
    return NextResponse.json({ error: 'Failed to fetch transactions' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  try {
    const body = await request.json()
    const amount = Number(body.amount)
    if (!body.date || !['income', 'expense'].includes(body.type) ||
      typeof body.category !== 'string' || !body.category.trim() ||
      !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: 'A valid date, type, category, and positive amount are required' }, { status: 400 })
    }
    if (body.attachment_data && !isValidReceipt(body.attachment_data)) {
      return NextResponse.json({ error: 'Receipt must be a supported PDF or image under 1 MB' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('transactions')
      .insert({
        date: body.date,
        type: body.type,
        category: body.category.trim(),
        amount,
        description: body.description || null,
        payment_method: body.payment_method || null,
        reference: body.reference || null,
        attachment_data: body.attachment_data || null,
        status: 'completed'
      })
      .select()
      .single()

    if (error) throw error

    return NextResponse.json(data)
  } catch (error) {
    console.error('Error saving transaction:', error)
    return NextResponse.json({ error: 'Failed to save transaction' }, { status: 500 })
  }
}

function isValidReceipt(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length <= 1_500_000 &&
    /^data:(application\/pdf|image\/(jpeg|png|webp));base64,[A-Za-z0-9+/=]+$/.test(value)
}
