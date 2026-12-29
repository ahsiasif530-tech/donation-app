'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

// Main admin page: is the PayPal account taking donations working? Green when
// it is, red when it isn't (or no account is switched on). Links to Payment
// settings, where every account's own light is listed.
export default function PaypalHealthBadge() {
  const [status, setStatus] = useState({ state: 'loading', text: 'Checking PayPal…' })

  useEffect(() => {
    let cancelled = false
    fetch('/admin/paypal-health?active=1', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data) => {
        if (cancelled) return
        const active = data.accounts?.[0]
        if (!data.enabled) setStatus({ state: 'problem', text: 'PayPal is switched off' })
        else if (!active) setStatus({ state: 'problem', text: 'No PayPal account switched on' })
        else if (active.state === 'ok') setStatus({ state: 'ok', text: `PayPal working · ${active.label}`, title: active.email })
        else setStatus({ state: 'problem', text: `PayPal problem · ${active.label}`, title: active.reason })
      })
      .catch(() => !cancelled && setStatus({ state: 'problem', text: 'PayPal could not be checked' }))
    return () => {
      cancelled = true
    }
  }, [])

  const color = status.state === 'ok' ? '#22c55e' : status.state === 'problem' ? '#ef4444' : '#9ca3af'

  return (
    <Link
      href="/admin/settings"
      title={status.title || 'See every PayPal account in Payment settings'}
      className="inline-flex items-center gap-2 text-sm font-bold rounded-xl px-4 py-2 hover:opacity-90"
      style={{ background: 'var(--a-surface)', border: `1px solid ${color}`, color }}
    >
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
      {status.text}
    </Link>
  )
}
