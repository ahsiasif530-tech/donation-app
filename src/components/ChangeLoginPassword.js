'use client'

import { useState } from 'react'
import { changeLoginPassword } from '@/app/admin/account/actions'

const inputClass = 'w-full rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none focus:border-[var(--a-accent)]'
const inputStyle = { background: 'var(--a-surface-2)', borderColor: 'var(--a-border)', color: 'var(--a-text)' }

function strength(p) {
  let n = 0
  if (p.length >= 8) n++
  if (p.length >= 12) n++
  if (/[A-Z]/.test(p) && /[a-z]/.test(p)) n++
  if (/\d/.test(p)) n++
  if (/[^A-Za-z0-9]/.test(p)) n++
  return Math.min(4, n)
}
const LEVELS = [
  { label: 'Too short', color: 'var(--a-danger)' },
  { label: 'Weak', color: 'var(--a-danger)' },
  { label: 'Okay', color: '#D97706' },
  { label: 'Good', color: 'var(--a-success)' },
  { label: 'Strong', color: 'var(--a-success)' },
]

function PasswordInput({ id, label, value, onChange, autoComplete, shown }) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--a-text-muted)' }}>{label}</label>
      <input id={id} type={shown ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass} style={inputStyle} />
    </div>
  )
}

// The admin's own sign-in password (not the Payment Settings password).
export default function ChangeLoginPassword({ email }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [shown, setShown] = useState(false)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)

  const level = next ? (next.length < 8 ? 0 : strength(next)) : null
  const mismatch = confirm && next !== confirm

  async function submit(e) {
    e.preventDefault()
    setMsg(null)
    if (next.length < 8) return setMsg({ error: true, text: 'Use at least 8 characters.' })
    if (next !== confirm) return setMsg({ error: true, text: 'The two new passwords don’t match.' })
    setSaving(true)
    let res
    try {
      res = await changeLoginPassword(current, next)
    } catch {
      res = { error: 'Could not reach the server. Try again.' }
    }
    setSaving(false)
    if (res.error) return setMsg({ error: true, text: res.error })
    setCurrent('')
    setNext('')
    setConfirm('')
    setMsg({ error: false, text: 'Password changed. Use the new one next time you sign in.' })
  }

  return (
    <section className="a-card p-5 sm:p-6">
      <div className="flex items-start gap-3.5">
        <span className="a-icon" style={{ width: 36, height: 36, borderRadius: 11 }} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3M15 8l2 2" /></svg>
        </span>
        <div className="min-w-0">
          <h2 className="font-bold" style={{ color: 'var(--a-text)' }}>Login password</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--a-text-muted)' }}>
            The password you sign in with as <span className="font-semibold">{email}</span>. The Payment Settings password is separate.
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="mt-5 space-y-3.5 max-w-md">
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <PasswordInput id="cur" label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" shown={shown} />
        <PasswordInput id="new" label="New password" value={next} onChange={setNext} autoComplete="new-password" shown={shown} />
        {level !== null && (
          <div className="flex items-center gap-3">
            <div className="flex-1 grid grid-cols-4 gap-1" aria-hidden="true">
              {[1, 2, 3, 4].map((i) => (
                <span key={i} className="h-1.5 rounded-full" style={{ background: i <= level ? LEVELS[level].color : 'var(--a-border)' }} />
              ))}
            </div>
            <span className="text-xs font-bold w-16 text-right" style={{ color: LEVELS[level].color }}>{LEVELS[level].label}</span>
          </div>
        )}
        <PasswordInput id="again" label="New password again" value={confirm} onChange={setConfirm} autoComplete="new-password" shown={shown} />
        {mismatch && <p className="text-xs font-semibold" style={{ color: 'var(--a-danger)' }}>Doesn&apos;t match the new password.</p>}

        <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--a-text-muted)' }}>
          <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
          Show passwords
        </label>

        {msg && (
          <p className="rounded-xl px-3.5 py-2.5 text-sm font-semibold" role="status" style={{ background: msg.error ? 'rgba(248,113,113,0.12)' : 'rgba(52,211,153,0.12)', color: msg.error ? 'var(--a-danger)' : 'var(--a-success)' }}>
            {msg.text}
          </p>
        )}

        <button
          type="submit"
          disabled={saving || !current || !next || !confirm || mismatch}
          className="rounded-xl text-sm font-bold px-6 py-2.5 disabled:opacity-40 transition-transform enabled:hover:-translate-y-0.5"
          style={{ background: 'linear-gradient(135deg, var(--a-accent-strong), var(--a-accent))', color: 'var(--a-accent-ink)' }}
        >
          {saving ? 'Changing…' : 'Change password'}
        </button>
      </form>
    </section>
  )
}
