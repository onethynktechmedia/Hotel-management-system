import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'
import { requireAdmin } from '@/lib/admin-auth'

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  try {
    const { status } = await request.json()
    if (!['pending', 'completed', 'failed', 'refunded'].includes(status)) {
      return NextResponse.json({ error: 'Invalid payment status' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('payments')
      .update({ status })
      .eq('id', params.id)
      .select()
      .single()

    if (error) throw error
    return NextResponse.json(data)
  } catch (error) {
    console.error('Error updating payment status:', error)
    return NextResponse.json({ error: 'Failed to update payment status' }, { status: 500 })
  }
}
