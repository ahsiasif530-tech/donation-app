import { redirect } from 'next/navigation'
import { createClient, getSignedInUser } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSettingsPasswordHash, MIN_PASSWORD_LENGTH } from '@/lib/settingsLock'
import PaymentSettingsLock from '@/components/PaymentSettingsLock'
import AdminTopbar from '@/components/AdminTopbar'
import PaypalHealthList from '@/components/PaypalHealthList'

export default async function AdminSettingsPage() {
  const supabase = await createClient()

  const user = await getSignedInUser(supabase)

  if (!user) redirect('/login')

  // The settings are only sent once the settings password is entered.
  const { data: profile } = await supabase.from('profiles').select('full_name, role').eq('id', user.id).single()

  if (profile?.role !== 'admin') redirect('/dashboard')

  // No password yet means this is the first visit: the lock asks to create one.
  const hasPassword = Boolean(await getSettingsPasswordHash(createAdminClient()))

  return (
    <main className="admin-theme min-h-screen">
      <AdminTopbar active="settings" name={profile.full_name} />
      <div className="max-w-3xl mx-auto px-4 py-8 sm:py-10 space-y-6">
        <header>
          <h1 className="text-3xl font-bold" style={{ color: 'var(--a-text)' }}>Payment settings</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--a-text-muted)' }}>
            How donors can pay, on every donation page.
          </p>
        </header>

        <PaypalHealthList />

        <PaymentSettingsLock hasPassword={hasPassword} minLength={MIN_PASSWORD_LENGTH} />
      </div>
    </main>
  )
}
