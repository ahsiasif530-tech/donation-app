'use client'

import { useCallback, useEffect, useState } from 'react'

const COLORS = {
  ok: { dot: '#22c55e', text: 'var(--a-success, #22c55e)', label: 'Working' },
  problem: { dot: '#ef4444', text: 'var(--a-danger, #ef4444)', label: 'Problem' },
  unchecked: { dot: '#9ca3af', text: 'var(--a-text-muted)', label: 'Not checked' },
}

const timeAgo = (iso) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  return minutes < 1 ? 'just now' : `${minutes} min ago`
}

// Payment settings: every PayPal account with a green (working) or red
// (problem) light. Only looks; changes nothing in the settings.
export default function PaypalHealthList() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async (fresh) => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/admin/paypal-health${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setData(await res.json())
    } catch {
      setError('Could not check the PayPal accounts. Try again.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(false)
  }, [load])

  const accounts = data?.accounts || []
  const ok = accounts.filter((a) => a.state === 'ok').length
  const bad = accounts.filter((a) => a.state === 'problem').length

  return (
    <section className="a-card p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold" style={{ color: 'var(--a-text)' }}>PayPal account health</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--a-text-muted)' }}>
            {loading && !data
              ? 'Checking each account with PayPal…'
              : `${ok} working · ${bad} with a problem. A test order is made but never charged.`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => load(true)}
          disabled={loading}
          className="text-sm font-bold rounded-lg px-4 py-2 disabled:opacity-60"
          style={{ background: 'var(--a-surface-2)', border: '1px solid var(--a-border)', color: 'var(--a-accent-strong)' }}
        >
          {loading ? 'Checking…' : 'Check again'}
        </button>
      </div>

      {error && <p className="text-sm" style={{ color: 'var(--a-danger, #ef4444)' }}>{error}</p>}
      {data && accounts.length === 0 && <p className="text-sm" style={{ color: 'var(--a-text-muted)' }}>No PayPal accounts saved yet.</p>}

      <ul className="space-y-2">
        {accounts.map((a) => {
          const c = COLORS[a.state] || COLORS.unchecked
          return (
            <li
              key={a.id}
              className="flex items-start gap-3 rounded-xl px-4 py-3"
              style={{
                background: 'var(--a-surface-2)',
                border: `1px solid ${a.state === 'ok' ? 'rgba(34,197,94,.45)' : a.state === 'problem' ? 'rgba(239,68,68,.5)' : 'var(--a-border)'}`,
              }}
            >
              <span className="mt-1.5 h-3 w-3 shrink-0 rounded-full" style={{ background: c.dot, boxShadow: `0 0 8px ${c.dot}` }} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold" style={{ color: 'var(--a-text)' }}>
                  {a.label}
                  {a.active && (
                    <span className="ml-2 text-[11px] font-bold rounded-full px-2 py-0.5" style={{ background: 'rgba(34,197,94,.15)', color: '#22c55e' }}>
                      receiving donations
                    </span>
                  )}
                </p>
                <p className="text-xs truncate" style={{ color: 'var(--a-text-muted)' }}>
                  {a.email || 'no email'} · {a.mode === 'live' ? 'Live' : 'Sandbox'}
                </p>
              </div>
              <div className="text-right shrink-0 max-w-[55%]">
                <p className="text-sm font-bold" style={{ color: c.text }}>{c.label}</p>
                {a.state !== 'ok' && <p className="text-xs" style={{ color: c.text }}>{a.reason}</p>}
                <p className="text-[11px]" style={{ color: 'var(--a-text-muted)' }}>{timeAgo(a.checkedAt)}</p>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
