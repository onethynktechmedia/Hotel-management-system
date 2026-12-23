export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'
import { requireAdmin } from '@/lib/admin-auth'

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  try {
    const body = await request.json()
    const id = params.id
    const updates: Record<string, unknown> = {}
    if (body.date !== undefined) updates.date = body.date
    if (body.type !== undefined) {
      if (!['income', 'expense'].includes(body.type)) return NextResponse.json({ error: 'Invalid transaction type' }, { status: 400 })
      updates.type = body.type
    }
    if (body.category !== undefined) {
      if (typeof body.category !== 'string' || !body.category.trim()) return NextResponse.json({ error: 'Category is required' }, { status: 400 })
      updates.category = body.category.trim()
    }
    if (body.amount !== undefined) {
      const amount = Number(body.amount)
      if (!Number.isFinite(amount) || amount <= 0) return NextResponse.json({ error: 'Amount must be greater than zero' }, { status: 400 })
      updates.amount = amount
    }
    for (const field of ['description', 'payment_method', 'reference', 'attachment_data'] as const) {
      if (field === 'attachment_data' && body[field] && !isValidReceipt(body[field])) {
        return NextResponse.json({ error: 'Receipt must be a supported PDF or image under 1 MB' }, { status: 400 })
      }
      if (body[field] !== undefined) updates[field] = body[field] || null
    }

    const { data, error } = await supabase
      .from('transactions')
      .update(updates)
      .eq('id', id)
      .select()
      .single()

    if (error) throw error

    return NextResponse.json(data)
  } catch (error) {
    console.error('Error updating transaction:', error)
    return NextResponse.json({ error: 'Failed to update transaction' }, { status: 500 })
  }
}

function isValidReceipt(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length <= 1_500_000 &&
    /^data:(application\/pdf|image\/(jpeg|png|webp));base64,[A-Za-z0-9+/=]+$/.test(value)
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  try {
    const id = params.id

    const { error } = await supabase
      .from('transactions')
      .delete()
      .eq('id', id)

    if (error) throw error

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting transaction:', error)
    return NextResponse.json({ error: 'Failed to delete transaction' }, { status: 500 })
  }
}
