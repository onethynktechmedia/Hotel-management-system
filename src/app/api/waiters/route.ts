import { NextResponse } from 'next/server'
import supabase from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id, name, email, role, is_available, last_active')
      .eq('role', 'waiter')
      .order('name', { ascending: true })
    if (error) throw error
    return NextResponse.json(data || [])
  } catch (error) {
    console.error('Error fetching waiters:', error)
    return NextResponse.json({ error: 'Failed to fetch waiters' }, { status: 500 })
  }
}
