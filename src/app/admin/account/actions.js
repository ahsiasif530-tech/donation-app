'use server'

import { createClient as createSupabase } from '@supabase/supabase-js'
import { createClient, getSignedInUser } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

const MIN_LENGTH = 8
const slowDown = () => new Promise((r) => setTimeout(r, 1000))

// Changes the signed-in admin's own login password. The current password is
// checked first (on a separate, cookie-free client so this session is untouched).
export async function changeLoginPassword(currentPassword, newPassword) {
  const supabase = await createClient()
  const user = await getSignedInUser(supabase)
  if (!user) return { error: 'You are signed out. Sign in again.' }
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') return { error: 'Not allowed.' }

  if (typeof newPassword !== 'string' || newPassword.length < MIN_LENGTH) return { error: `Use at least ${MIN_LENGTH} characters.` }
  if (newPassword.length > 72) return { error: 'Use at most 72 characters.' }
  if (newPassword === currentPassword) return { error: 'The new password is the same as the current one.' }

  const admin = createAdminClient()
  const { data: found } = await admin.auth.admin.getUserById(user.id)
  const email = found?.user?.email
  if (!email) return { error: 'This account has no email sign-in.' }

  const check = createSupabase(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { error: wrong } = await check.auth.signInWithPassword({ email, password: String(currentPassword || '') })
  if (wrong) {
    await slowDown()
    return { error: 'Current password is wrong.' }
  }
  await check.auth.signOut().catch(() => {})

  const { error } = await admin.auth.admin.updateUserById(user.id, { password: newPassword })
  if (error) return { error: error.message }
  return { success: true }
}
