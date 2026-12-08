'use client'

import { useEffect, useMemo, useState } from 'react'
import { updatePaymentSettings } from '@/app/admin/settings/actions'
import { getPaypalAccounts, getActivePaypalAccountId, MAX_PAYPAL_ACCOUNTS, DEFAULT_BRAND_NAME } from '@/lib/paypalAccounts'

const muted = { color: 'var(--a-text-muted)' }
const inputStyle = { background: 'var(--a-surface-2)', borderColor: 'var(--a-border)', color: 'var(--a-text)' }
const inputClass = 'w-full rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none focus:border-[var(--a-accent)]'

const STRIPE_KEY = /^(sk|rk)_(live|test)_/

function Field({ label, hint, ...props }) {
  return (
    <div className="min-w-0">
      <label className="block text-xs font-semibold mb-1.5" style={muted}>{label}</label>
      <input type="text" className={inputClass} style={inputStyle} {...props} />
      {hint && <p className="mt-1.5 text-xs" style={muted}>{hint}</p>}
    </div>
  )
}

// A password-type input with Show/Hide, for keys that are easy to paste wrong.
function SecretField({ label, hint, value, onChange, placeholder }) {
  const [shown, setShown] = useState(false)
  return (
    <div className="min-w-0">
      <label className="block text-xs font-semibold mb-1.5" style={muted}>{label}</label>
      <div className="relative">
        <input
          type={shown ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          className={`${inputClass} pr-16 font-mono`}
          style={inputStyle}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2.5 py-1 text-xs font-bold hover:opacity-80"
          style={{ color: 'var(--a-accent-strong)' }}
        >
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      {hint && <p className="mt-1.5 text-xs" style={muted}>{hint}</p>}
    </div>
  )
}

function Switch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
      style={{ background: checked ? 'var(--a-success)' : 'var(--a-border)' }}
    >
      <span
        className="inline-block h-5 w-5 rounded-full bg-white shadow transition-transform"
        style={{ transform: checked ? 'translateX(22px)' : 'translateX(2px)' }}
      />
    </button>
  )
}

const PILL = {
  ready: { bg: 'rgba(52,211,153,0.12)', fg: 'var(--a-success)' },
  warn: { bg: 'rgba(248,113,113,0.12)', fg: 'var(--a-danger)' },
  off: { bg: 'var(--a-surface-2)', fg: 'var(--a-text-muted)' },
}

function Pill({ tone, children }) {
  const c = PILL[tone]
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold whitespace-nowrap" style={{ background: c.bg, color: c.fg }}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: c.fg }} />
      {children}
    </span>
  )
}

function Warning({ children }) {
  return (
    <p className="flex gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium" style={{ background: 'rgba(248,113,113,0.1)', color: 'var(--a-danger)' }}>
      <span aria-hidden="true">!</span>
      <span>{children}</span>
    </p>
  )
}

const ICONS = {
  paypal: <path d="M7 20l2.2-14h6.3c2.8 0 4.3 1.5 3.8 4.1-.6 3.3-2.8 4.9-6 4.9h-2.2L10.3 20H7Z" />,
  card: <><rect x="2.5" y="5" width="19" height="14" rx="2.2" /><path d="M2.5 9.5h19M6.5 15h4" /></>,
  stripe: <><rect x="2.5" y="5" width="19" height="14" rx="2.2" /><path d="M14.5 9.6c-.6-.4-1.5-.6-2.3-.6-1.3 0-2.2.6-2.2 1.6 0 2 4.5 1.3 4.5 3.4 0 1-1 1.7-2.4 1.7-1 0-2-.3-2.6-.8" /></>,
  bank: <><path d="M3 10l9-6 9 6" /><path d="M4.5 10v9M9 10v9M15 10v9M19.5 10v9M2.5 19h19" /></>,
  express: <path d="M13 3 5 13h6l-1 8 8-10h-6l1-8Z" />,
  notes: <><path d="M6 3h9l4 4v14H6z" /><path d="M9 11h7M9 15h7" /></>,
}

// One payment method: icon, title, status and its on/off switch, with its
// settings below.
function Section({ icon, title, description, status, toggle, children }) {
  return (
    <section className="a-card p-5 sm:p-6">
      <div className="flex items-start gap-3.5">
        <span className="a-icon mt-0.5" style={{ width: 36, height: 36, borderRadius: 11 }} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{ICONS[icon]}</svg>
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="font-bold text-base" style={{ color: 'var(--a-text)' }}>{title}</h2>
            {status}
          </div>
          {description && <p className="text-xs mt-1 leading-relaxed" style={muted}>{description}</p>}
        </div>
        {toggle}
      </div>
      {children && <div className="mt-5 space-y-4">{children}</div>}
    </section>
  )
}

// Several PayPal accounts can be saved; exactly one is switched on and receives
// new donations. Turning one on turns the others off.
function PaypalAccountsEditor({ accounts, setAccounts, activeId, setActiveId }) {
  const [openIds, setOpenIds] = useState(() => accounts.filter((a) => !a.client_id).map((a) => a.id))

  function update(id, field, value) {
    setAccounts((list) => list.map((a) => (a.id === id ? { ...a, [field]: value } : a)))
  }

  function toggleOpen(id) {
    setOpenIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  }

  function addAccount() {
    const id = crypto.randomUUID()
    const usedLabels = new Set(accounts.map((a) => a.label))
    let n = accounts.length + 1
    while (usedLabels.has(`PayPal ${n}`)) n++
    setAccounts((list) => [...list, { id, label: `PayPal ${n}`, mode: 'live', email: '', client_id: '', secret: '' }])
    setOpenIds((ids) => [...ids, id])
    if (!activeId) setActiveId(id)
  }

  function removeAccount(account) {
    if (!window.confirm(`Remove "${account.label}"? Its Client ID and Secret will be deleted from settings when you save.`)) return
    setAccounts((list) => list.filter((a) => a.id !== account.id))
    if (activeId === account.id) setActiveId(null)
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-xs font-semibold" style={muted}>Accounts · only the one switched on receives donations</p>
        <p className="text-xs tabular-nums" style={muted}>{accounts.length}/{MAX_PAYPAL_ACCOUNTS}</p>
      </div>

      {accounts.map((a) => {
        const isActive = a.id === activeId
        const isOpen = openIds.includes(a.id)
        const missingKeys = !a.client_id || !a.secret
        return (
          <div
            key={a.id}
            className="rounded-2xl border transition-colors"
            style={{
              borderColor: isActive ? 'var(--a-success)' : 'var(--a-border)',
              background: isActive ? 'linear-gradient(180deg, rgba(52,211,153,0.06), transparent 70%), var(--a-surface-2)' : 'var(--a-surface-2)',
            }}
          >
            <div className="flex items-center gap-3 px-4 py-3">
              <Switch checked={isActive} onChange={(on) => setActiveId(on ? a.id : null)} label={`Use ${a.label} for donations`} />
              <button type="button" onClick={() => toggleOpen(a.id)} className="min-w-0 flex-1 text-left">
                <p className="text-sm font-bold truncate" style={{ color: 'var(--a-text)' }}>{a.label || 'Untitled account'}</p>
                <p className="text-xs truncate" style={muted}>
                  {a.email || 'No email'} · {a.mode === 'live' ? 'Live' : 'Sandbox'}
                  {isActive && <span style={{ color: 'var(--a-success)' }}> · Receiving donations</span>}
                </p>
              </button>
              <button
                type="button"
                onClick={() => toggleOpen(a.id)}
                aria-expanded={isOpen}
                className="rounded-lg border px-3 py-1.5 text-xs font-bold hover:opacity-80"
                style={{ borderColor: 'var(--a-border)', color: 'var(--a-text)' }}
              >
                {isOpen ? 'Done' : 'Edit'}
              </button>
            </div>

            {isActive && missingKeys && (
              <div className="px-4 pb-3">
                <Warning>This account needs a Client ID and Secret to take PayPal, card, Apple Pay and Google Pay payments.</Warning>
              </div>
            )}

            {isOpen && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t px-4 py-4" style={{ borderColor: 'var(--a-border)' }}>
                <Field label="Name (only you see this)" value={a.label} onChange={(e) => update(a.id, 'label', e.target.value)} placeholder="e.g. Mithun's PayPal" />
                <div>
                  <label className="block text-xs font-semibold mb-1.5" style={muted}>Mode</label>
                  <select value={a.mode} onChange={(e) => update(a.id, 'mode', e.target.value)} className={inputClass} style={inputStyle}>
                    <option value="live">Live (real payments)</option>
                    <option value="sandbox">Sandbox (test, no real money)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <Field label="Receiving email" type="email" value={a.email} onChange={(e) => update(a.id, 'email', e.target.value.trim())} placeholder="you@example.com" />
                </div>
                <div className="sm:col-span-2">
                  <Field
                    label="Client ID"
                    value={a.client_id}
                    onChange={(e) => update(a.id, 'client_id', e.target.value.trim())}
                    placeholder="developer.paypal.com → Apps & Credentials"
                    className={`${inputClass} font-mono`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <SecretField label="Secret" value={a.secret} onChange={(e) => update(a.id, 'secret', e.target.value.trim())} />
                </div>
                <div className="sm:col-span-2 flex justify-end">
                  <button type="button" onClick={() => removeAccount(a)} className="text-xs font-bold hover:underline" style={{ color: 'var(--a-danger)' }}>
                    Remove this account
                  </button>
                </div>
              </div>
            )}
          </div>
        )
      })}

      {accounts.length < MAX_PAYPAL_ACCOUNTS && (
        <button
          type="button"
          onClick={addAccount}
          className="w-full rounded-2xl border border-dashed px-4 py-3 text-sm font-bold hover:opacity-80"
          style={{ borderColor: 'var(--a-border)', color: 'var(--a-accent-strong)' }}
        >
          + Add PayPal account
        </button>
      )}
      <p className="text-xs" style={muted}>Live mode needs Live Client ID and Secret. Sandbox ones won&apos;t work in Live.</p>
    </div>
  )
}

// settingsPassword: the password the page was unlocked with, sent again on save.
// Discard rebuilds the form from the last saved settings (without locking the page again).
export default function PaymentSettingsForm({ initialSettings, settingsPassword }) {
  const [base, setBase] = useState(initialSettings || {})
  const [version, setVersion] = useState(0)
  return (
    <SettingsForm
      key={version}
      initialSettings={base}
      settingsPassword={settingsPassword}
      onSaved={setBase}
      onDiscard={() => setVersion((v) => v + 1)}
    />
  )
}

function SettingsForm({ initialSettings, settingsPassword, onSaved, onDiscard }) {
  const s = initialSettings

  const [paypalEnabled, setPaypalEnabled] = useState(s.paypal?.enabled ?? true)
  const [paypalAccounts, setPaypalAccounts] = useState(() => getPaypalAccounts(s.paypal))
  const [activePaypalId, setActivePaypalId] = useState(() => getActivePaypalAccountId(s.paypal))
  const [paypalBrandName, setPaypalBrandName] = useState(s.paypal?.brand_name || '')

  const [cardEnabled, setCardEnabled] = useState(s.card?.enabled ?? true)
  const [stripeEnabled, setStripeEnabled] = useState(s.stripe?.enabled ?? false)
  const [stripeSecret, setStripeSecret] = useState(s.stripe?.secret_key || '')

  const [bankEnabled, setBankEnabled] = useState(s.bank?.enabled ?? false)
  const [bankAccountName, setBankAccountName] = useState(s.bank?.account_name || '')
  const [bankAccountNumber, setBankAccountNumber] = useState(s.bank?.account_number || '')
  const [bankName, setBankName] = useState(s.bank?.bank_name || '')
  const [bankIban, setBankIban] = useState(s.bank?.iban || '')
  const [bankSwift, setBankSwift] = useState(s.bank?.swift || '')

  const [applepayEnabled, setApplepayEnabled] = useState(s.applepay?.enabled ?? false)
  const [googlepayEnabled, setGooglepayEnabled] = useState(s.googlepay?.enabled ?? false)

  const [otherName, setOtherName] = useState(s.other?.name || s.payoneer?.name || '')
  const [otherDetails, setOtherDetails] = useState(s.other?.details || s.payoneer?.details || '')

  const [status, setStatus] = useState('idle')
  const [message, setMessage] = useState('')

  // Everything saved, built the same way for the save and for spotting unsaved edits.
  const payload = useMemo(
    () => ({
      paypal: { enabled: paypalEnabled, brand_name: paypalBrandName.trim(), active_account_id: activePaypalId, accounts: paypalAccounts },
      bank: { enabled: bankEnabled, account_name: bankAccountName, account_number: bankAccountNumber, bank_name: bankName, iban: bankIban, swift: bankSwift },
      card: { enabled: cardEnabled },
      stripe: { enabled: stripeEnabled, secret_key: stripeSecret.trim() },
      other: { name: otherName, details: otherDetails },
      applepay: { enabled: applepayEnabled },
      googlepay: { enabled: googlepayEnabled },
    }),
    [paypalEnabled, paypalBrandName, activePaypalId, paypalAccounts, bankEnabled, bankAccountName, bankAccountNumber, bankName, bankIban, bankSwift, cardEnabled, stripeEnabled, stripeSecret, otherName, otherDetails, applepayEnabled, googlepayEnabled]
  )
  const [savedJson, setSavedJson] = useState(() => JSON.stringify(payload))
  const payloadJson = JSON.stringify(payload)
  const dirty = payloadJson !== savedJson

  // An old error or "Saved" goes away once something is edited again.
  useEffect(() => {
    setStatus((st) => (st === 'saving' ? st : 'idle'))
  }, [payloadJson])

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return
    const warn = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // What each method needs to actually work for donors.
  const activeAccount = paypalAccounts.find((a) => a.id === activePaypalId)
  const paypalKeys = Boolean(activeAccount?.client_id && activeAccount?.secret)
  const paypalUsable = Boolean(activeAccount && (paypalKeys || activeAccount.email))
  const stripeKeyOk = STRIPE_KEY.test(stripeSecret.trim())
  const stripeLive = /_live_/.test(stripeSecret)
  const stripeOn = stripeEnabled && stripeKeyOk
  const cardWorks = stripeOn || paypalKeys
  const bankFilled = Boolean(bankAccountName.trim() && (bankAccountNumber.trim() || bankIban.trim()))

  const methods = [
    { key: 'paypal', label: 'PayPal', on: paypalEnabled, ok: paypalUsable },
    { key: 'card', label: stripeOn ? 'Card · Stripe' : 'Card · PayPal', on: cardEnabled, ok: cardWorks },
    { key: 'bank', label: 'Bank transfer', on: bankEnabled, ok: bankFilled },
    { key: 'applepay', label: 'Apple Pay', on: applepayEnabled, ok: paypalKeys },
    { key: 'googlepay', label: 'Google Pay', on: googlepayEnabled, ok: paypalKeys },
  ]
  const live = methods.filter((m) => m.on && m.ok)
  const broken = methods.filter((m) => m.on && !m.ok)

  function discard() {
    if (!window.confirm('Discard your unsaved changes?')) return
    onDiscard()
  }

  async function handleSubmit(e) {
    e?.preventDefault()
    setMessage('')

    if (paypalEnabled && !paypalAccounts.some((a) => a.id === activePaypalId)) {
      setMessage('Switch on one PayPal account, or turn PayPal off.')
      setStatus('error')
      return
    }
    if (stripeEnabled && !stripeKeyOk) {
      setMessage('Paste a Stripe secret key (sk_live_… or sk_test_…), or turn Stripe off.')
      setStatus('error')
      return
    }
    setStatus('saving')

    let result
    try {
      result = await updatePaymentSettings(payload, settingsPassword)
    } catch {
      result = { error: 'Could not reach the server. Check your connection and try again.' }
    }

    if (result.error) {
      setMessage(result.error)
      setStatus('error')
      return
    }
    setSavedJson(payloadJson)
    onSaved(payload)
    setMessage(result.warning || '')
    setStatus(result.warning ? 'warning' : 'saved')
    if (!result.warning) setTimeout(() => setStatus((st) => (st === 'saved' ? 'idle' : st)), 2500)
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 pb-28">
      {/* What donors can use right now */}
      <section className="a-card a-card-hero p-5 sm:p-6">
        <p className="text-xs font-bold uppercase tracking-wider" style={muted}>Donors can pay with</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {live.length ? (
            live.map((m) => (
              <span key={m.key} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-bold" style={{ background: 'rgba(52,211,153,0.12)', color: 'var(--a-success)' }}>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true"><path d="M4 12l5 5L20 6" /></svg>
                {m.label}
              </span>
            ))
          ) : (
            <span className="text-sm font-bold" style={{ color: 'var(--a-danger)' }}>Nothing yet: donors can&apos;t pay.</span>
          )}
        </div>
        {broken.length > 0 && (
          <p className="mt-3 text-xs font-medium" style={{ color: 'var(--a-danger)' }}>
            Turned on but not working yet: {broken.map((m) => m.label).join(', ')}. See below.
          </p>
        )}
        <p className="mt-3 text-xs" style={muted}>Each donation page can still turn methods off for itself in its own page settings.</p>
      </section>

      <Section
        icon="paypal"
        title="PayPal"
        description="Donors pay with their PayPal balance or the cards saved in PayPal."
        status={!paypalEnabled ? <Pill tone="off">Off</Pill> : paypalUsable ? <Pill tone="ready">Live · {activeAccount.label}</Pill> : <Pill tone="warn">Needs an account</Pill>}
        toggle={<Switch checked={paypalEnabled} onChange={setPaypalEnabled} label="Show PayPal on donation pages" />}
      >
        <Field
          label="Name shown at the top of PayPal checkout"
          value={paypalBrandName}
          onChange={(e) => setPaypalBrandName(e.target.value)}
          placeholder={DEFAULT_BRAND_NAME}
          maxLength={127}
          hint={`Empty means "${DEFAULT_BRAND_NAME}". Receipts still show the PayPal account's own business name.`}
        />
        <PaypalAccountsEditor accounts={paypalAccounts} setAccounts={setPaypalAccounts} activeId={activePaypalId} setActiveId={setActivePaypalId} />
        {paypalEnabled && paypalAccounts.length > 0 && !activeAccount && (
          <Warning>No PayPal account is switched on. Switch one on to take PayPal payments.</Warning>
        )}
      </Section>

      <Section
        icon="card"
        title="Credit or debit card"
        description={stripeOn ? 'Cards go through Stripe’s own secure card page.' : 'Cards go through PayPal’s card form, using the PayPal account switched on above. Turn on Stripe below to use Stripe instead.'}
        status={!cardEnabled ? <Pill tone="off">Off</Pill> : cardWorks ? <Pill tone="ready">Live · {stripeOn ? 'Stripe' : 'PayPal'}</Pill> : <Pill tone="warn">Not set up</Pill>}
        toggle={<Switch checked={cardEnabled} onChange={setCardEnabled} label="Show Card on donation pages" />}
      >
        {cardEnabled && !cardWorks && <Warning>Donors would see &quot;Card payment is not set up&quot;. Add a Stripe key below, or a PayPal account with Client ID and Secret.</Warning>}
      </Section>

      <Section
        icon="stripe"
        title="Stripe"
        description="Takes the card payments above through Stripe. The webhook that records payments is set up in your Stripe account when you save."
        status={!stripeEnabled ? <Pill tone="off">Off</Pill> : !stripeKeyOk ? <Pill tone="warn">Needs a key</Pill> : <Pill tone="ready">{stripeLive ? 'Live' : 'Test mode'}</Pill>}
        toggle={<Switch checked={stripeEnabled} onChange={setStripeEnabled} label="Take card payments with Stripe" />}
      >
        <SecretField
          label="Secret key"
          value={stripeSecret}
          onChange={(e) => setStripeSecret(e.target.value.trim())}
          placeholder="sk_live_…"
          hint="Stripe Dashboard → Developers → API keys → Secret key. Not the publishable key (pk_…). Use sk_test_… to try it first with card 4242 4242 4242 4242."
        />
        {stripeSecret && !stripeKeyOk && <Warning>This doesn&apos;t look like a secret key. It starts with sk_live_ or sk_test_.</Warning>}
        {stripeOn && !cardEnabled && <Warning>Stripe is on, but the Card option above is off, so donors won&apos;t see it.</Warning>}
      </Section>

      <Section
        icon="bank"
        title="Bank transfer"
        description="Donors see these details after donating. The invoice stays pending until you mark it completed once the money arrives."
        status={!bankEnabled ? <Pill tone="off">Off</Pill> : bankFilled ? <Pill tone="ready">Live</Pill> : <Pill tone="warn">Details missing</Pill>}
        toggle={<Switch checked={bankEnabled} onChange={setBankEnabled} label="Show Bank Transfer on donation pages" />}
      >
        {bankEnabled && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <Field label="Account holder name" value={bankAccountName} onChange={(e) => setBankAccountName(e.target.value)} />
          </div>
          <Field label="Bank name" value={bankName} onChange={(e) => setBankName(e.target.value)} />
          <Field label="Account number" value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} />
          <Field label="IBAN" value={bankIban} onChange={(e) => setBankIban(e.target.value)} />
          <Field label="SWIFT / BIC" value={bankSwift} onChange={(e) => setBankSwift(e.target.value)} />
        </div>}
      </Section>

      <Section
        icon="express"
        title="Express checkout"
        description="Apple Pay and Google Pay, as PayPal's own buttons on the PayPal account switched on above. Apple Pay only shows on Apple devices in Safari, and needs your domain verified in PayPal."
        status={applepayEnabled || googlepayEnabled ? (paypalKeys ? <Pill tone="ready">Live</Pill> : <Pill tone="warn">Needs PayPal keys</Pill>) : <Pill tone="off">Off</Pill>}
      >
        <div className="rounded-2xl border divide-y" style={{ borderColor: 'var(--a-border)', background: 'var(--a-surface-2)' }}>
          {[
            ['Apple Pay', applepayEnabled, setApplepayEnabled],
            ['Google Pay', googlepayEnabled, setGooglepayEnabled],
          ].map(([label, on, set]) => (
            <div key={label} className="flex items-center justify-between gap-3 px-4 py-3" style={{ borderColor: 'var(--a-border)' }}>
              <span className="text-sm font-bold" style={{ color: 'var(--a-text)' }}>{label}</span>
              <Switch checked={on} onChange={set} label={`Show ${label} on donation pages`} />
            </div>
          ))}
        </div>
      </Section>

      <Section icon="notes" title="Other gateways (notes)" description="Only for you: not shown on donation pages. Keep details of other ways you receive money here.">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Gateway name" value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="e.g. Wise, Skrill" />
          <Field label="Account or receiving details" value={otherDetails} onChange={(e) => setOtherDetails(e.target.value)} placeholder="Email, account ID, instructions" />
        </div>
      </Section>

      {/* Save bar: stays at the bottom of the screen */}
      <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:pb-5 pointer-events-none">
        <div
          className="pointer-events-auto max-w-3xl mx-auto flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3"
          style={{
            background: 'rgba(23,26,33,0.96)',
            borderColor: dirty ? 'var(--a-accent)' : 'var(--a-border)',
            boxShadow: '0 20px 45px -15px rgba(0,0,0,0.7)',
            backdropFilter: 'blur(8px)',
          }}
        >
          <p className="flex-1 min-w-[10rem] text-sm font-semibold" role="status" style={{ color: status === 'error' || status === 'warning' ? 'var(--a-danger)' : status === 'saved' ? 'var(--a-success)' : dirty ? 'var(--a-accent-strong)' : 'var(--a-text-muted)' }}>
            {status === 'saving'
              ? 'Saving…'
              : status === 'error' || status === 'warning'
                ? message
                : status === 'saved'
                  ? '✓ Saved. Donation pages are updated.'
                  : dirty
                    ? 'You have unsaved changes'
                    : 'All changes saved'}
          </p>
          {dirty && status !== 'saving' && (
            <button type="button" onClick={discard} className="rounded-xl px-4 py-2.5 text-sm font-bold hover:opacity-80" style={{ color: 'var(--a-text-muted)' }}>
              Discard
            </button>
          )}
          <button
            type="submit"
            disabled={status === 'saving' || !dirty}
            className="rounded-xl text-sm font-bold px-6 py-2.5 disabled:opacity-40 transition-transform enabled:hover:-translate-y-0.5"
            style={{ background: 'linear-gradient(135deg, var(--a-accent-strong), var(--a-accent))', color: 'var(--a-accent-ink)' }}
          >
            {status === 'saving' ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </form>
  )
}
