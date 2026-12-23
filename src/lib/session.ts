export const WAITER_SESSION_DURATION_MS = 12 * 60 * 60 * 1000
export const WAITER_SESSION_EXPIRY_KEY = 'hotel_session_expires_at'

type SessionUser = {
  id: string
  role: string
  name?: string | null
}

export function startAuthSession(user: SessionUser, sessionToken?: string, secure = false) {
  const maxAge = user.role === 'waiter' ? WAITER_SESSION_DURATION_MS / 1000 : 24 * 60 * 60
  const secureAttribute = secure ? ' secure;' : ''
  const cookieOptions = `path=/;${secureAttribute} samesite=strict; max-age=${maxAge}`

  document.cookie = `hotel_session=${sessionToken || user.id}; ${cookieOptions}`
  document.cookie = `hotel_role=${user.role}; ${cookieOptions}`
  document.cookie = `hotel_user_id=${user.id}; ${cookieOptions}`
  document.cookie = `hotel_user_name=${encodeURIComponent(user.name || '')}; ${cookieOptions}`

  if (user.role === 'waiter') {
    localStorage.setItem(WAITER_SESSION_EXPIRY_KEY, String(Date.now() + WAITER_SESSION_DURATION_MS))
  } else {
    localStorage.removeItem(WAITER_SESSION_EXPIRY_KEY)
  }
}
