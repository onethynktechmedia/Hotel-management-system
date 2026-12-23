export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'
import { getApiUser } from '@/lib/api-auth'

const normalizeMobile = (value: unknown) => {
  const digits = String(value || '').replace(/\D/g, '')
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1)
  return digits
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { user, errorResponse } = await getApiUser(request)
    if (errorResponse) return errorResponse
    if (!user || !['admin', 'waiter'].includes(user.role)) {
      return NextResponse.json({ error: 'You are not allowed to update customer data' }, { status: 403 })
    }

    const body = await request.json()
    const id = params.id
    const mobile = normalizeMobile(body.mobile)
    if (!String(body.name || '').trim()) {
      return NextResponse.json({ error: 'Customer name is required' }, { status: 400 })
    }

    if (mobile) {
      const { data: customers, error: lookupError } = await supabase.from('customers').select('id, mobile')
      if (lookupError) throw lookupError
      const customerRows: { id: string; mobile: string | null }[] = customers || []
      const duplicate = customerRows.find(customer => customer.id !== id && normalizeMobile(customer.mobile) === mobile)
      if (duplicate) return NextResponse.json({ error: 'A customer with this mobile number already exists' }, { status: 409 })
    }

    const payload = {
      name: String(body.name).trim(),
      mobile: mobile || null,
      email: body.email || null,
      address: body.address || null,
      ...(body.preferences && typeof body.preferences === 'object' ? { preferences: body.preferences } : {})
    }

    const { data, error } = await supabase
      .from('customers')
      .update(payload)
      .eq('id', id)
      .select()
      .single()

    if (error) throw error

    return NextResponse.json(data)
  } catch (error) {
    console.error('Error updating customer:', error)
    return NextResponse.json({ error: 'Failed to update customer' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { user, errorResponse } = await getApiUser(request)
    if (errorResponse) return errorResponse
    if (!user || user.role !== 'admin') {
      return NextResponse.json({ error: 'Only administrators can delete customers' }, { status: 403 })
    }

    const id = params.id

    const { error } = await supabase
      .from('customers')
      .delete()
      .eq('id', id)

    if (error) throw error

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting customer:', error)
    return NextResponse.json({ error: 'Failed to delete customer' }, { status: 500 })
  }
}
