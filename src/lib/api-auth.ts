import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'

export type ApiUser = { id: string; role: string }

export async function getApiUser(request: NextRequest): Promise<{ user: ApiUser | null; errorResponse: NextResponse | null }> {
  const sessionToken = request.cookies.get('hotel_session')?.value
  const userId = request.cookies.get('hotel_user_id')?.value
  if (!sessionToken || !userId || sessionToken !== userId) {
    return { user: null, errorResponse: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  }

  const { data: user, error } = await supabase
    .from('users')
    .select('id, role')
    .eq('id', userId)
    .maybeSingle()

  if (error) {
    console.error('API session verification failed:', error)
    return { user: null, errorResponse: NextResponse.json({ error: 'Unable to verify session' }, { status: 500 }) }
  }
  if (!user) {
    return { user: null, errorResponse: NextResponse.json({ error: 'Invalid session' }, { status: 401 }) }
  }

  return { user: { id: user.id, role: user.role }, errorResponse: null }
}
