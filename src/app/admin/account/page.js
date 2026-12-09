import { redirect } from 'next/navigation'
import { createClient, getSignedInUser } from '@/lib/supabase/server'
import AdminTopbar from '@/components/AdminTopbar'
import ChangeLoginPassword from '@/components/ChangeLoginPassword'
import ThemeChoice from '@/components/ThemeChoice'
import { initials } from '@/lib/avatar'
import { createAdminClient } from '@/lib/supabase/admin'

export default async function AdminAccountPage() {
  const supabase = await createClient()
  const user = await getSignedInUser(supabase)
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('profiles').select('full_name, role').eq('id', user.id).single()
  if (profile?.role !== 'admin') redirect('/dashboard')
  const { data: found } = await createAdminClient().auth.admin.getUserById(user.id)
  const email = found?.user?.email || ''

  return (
    <main className="admin-theme min-h-screen">
      <AdminTopbar active="account" name={profile.full_name} />
      <div className="max-w-3xl mx-auto px-4 py-8 sm:py-10 space-y-6">
        <header>
          <h1 className="text-3xl font-bold" style={{ color: 'var(--a-text)' }}>Account</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--a-text-muted)' }}>Your sign-in and how the admin looks.</p>
        </header>

        <section className="a-card p-5 sm:p-6 flex items-center gap-4">
          <span className="a-avatar" style={{ background: 'linear-gradient(135deg, var(--a-accent-strong), var(--a-accent))', width: 48, height: 48, borderRadius: 14, fontSize: '1rem' }}>
            {initials(profile.full_name || email)}
          </span>
          <div className="min-w-0">
            <p className="font-bold truncate" style={{ color: 'var(--a-text)' }}>{profile.full_name || 'Admin'}</p>
            <p className="text-sm truncate" style={{ color: 'var(--a-text-muted)' }}>{email}</p>
          </div>
        </section>

        <ThemeChoice />
        <ChangeLoginPassword email={email} />
      </div>
    </main>
  )
}
