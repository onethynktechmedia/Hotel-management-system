import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'

export async function requireAdmin(request: NextRequest) {
  const sessionToken = request.cookies.get('hotel_session')?.value
  const userId = request.cookies.get('hotel_user_id')?.value

  if (!sessionToken || !userId) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const { data: user, error } = await supabase
    .from('users')
    .select('id, role')
    .eq('id', userId)
    .single()

  if (error || !user || String(sessionToken) !== String(user.id)) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  if (user.role !== 'admin') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
  }

  return null
}
