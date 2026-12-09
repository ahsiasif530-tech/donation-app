'use server'

import { createClient, getSignedInUser } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

const MIN_LENGTH = 8
const slowDown = () => new Promise((r) => setTimeout(r, 1000))

// Checks a password straight against Supabase Auth, then ends only that one
// test session (scope=local), so the admin's real sign-ins are left alone.
async function passwordMatches(email, password) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const res = await fetch(`${base}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: String(password || '') }),
    cache: 'no-store',
  })
  if (!res.ok) return false
  const body = await res.json().catch(() => ({}))
  if (body.access_token) {
    await fetch(`${base}/auth/v1/logout?scope=local`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${body.access_token}` },
      cache: 'no-store',
    }).catch(() => {})
  }
  return true
}

// Changes the signed-in admin's own login password. The current password is
// checked first, without touching this browser's session.
export async function changeLoginPassword(currentPassword, newPassword) {
  const supabase = await createClient()
  const user = await getSignedInUser(supabase)
  if (!user) return { error: 'You are signed out. Sign in again.' }
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') return { error: 'Not allowed.' }

  if (typeof newPassword !== 'string' || newPassword.length < MIN_LENGTH) return { error: `Use at least ${MIN_LENGTH} characters.` }
  if (newPassword.length > 72) return { error: 'Use at most 72 characters.' }
  if (newPassword === currentPassword) return { error: 'The new password is the same as the current one.' }

  try {
    const admin = createAdminClient()
    const { data: found } = await admin.auth.admin.getUserById(user.id)
    const email = found?.user?.email
    if (!email) return { error: 'This account has no email sign-in.' }

    if (!(await passwordMatches(email, currentPassword))) {
      await slowDown()
      return { error: 'Current password is wrong.' }
    }

    const { error } = await admin.auth.admin.updateUserById(user.id, { password: newPassword })
    if (error) return { error: error.message }
  } catch (e) {
    return { error: 'Could not change the password: ' + (e?.message || 'unknown error') }
  }
  return { success: true }
}
