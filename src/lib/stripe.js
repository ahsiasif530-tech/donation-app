import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { COUNTRIES } from '@/lib/countries'

// Card payments through Stripe Checkout (Stripe's own hosted card page), called
// over Stripe's REST API with the secret key saved in Payment Settings. Stripe
// donations use the 'stripe' gateway, so they show as "Card" in the invoices.

const API = 'https://api.stripe.com/v1'

// Stripe takes form-encoded bodies with nested keys: a[b][0][c]=…
function encode(params, prefix = '', out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue
    const name = prefix ? `${prefix}[${key}]` : key
    if (typeof value === 'object') encode(value, name, out)
    else out.append(name, String(value))
  }
  return out
}

export async function stripeRequest(secretKey, method, path, params) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params && method !== 'GET' ? encode(params).toString() : undefined,
    cache: 'no-store',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Stripe ${method} ${path} failed (${res.status})`)
    err.code = data?.error?.code || data?.error?.type
    throw err
  }
  return data
}

export function stripeSettings(paymentSettings) {
  const s = paymentSettings?.stripe
  return s?.enabled && /^(sk|rk)_(live|test)_/.test(s.secret_key || '') ? s : null
}

export const stripeMode = (secretKey) => (/_live_/.test(secretKey || '') ? 'live' : 'test')

export async function createCheckoutSession(secretKey, { amount, invoiceNumber, itemName, successUrl, cancelUrl }) {
  return stripeRequest(secretKey, 'POST', '/checkout/sessions', {
    mode: 'payment',
    submit_type: 'donate',
    client_reference_id: invoiceNumber,
    success_url: successUrl,
    cancel_url: cancelUrl,
    billing_address_collection: 'auto',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: Math.round(Number(amount) * 100),
          product_data: { name: itemName },
        },
      },
    ],
    metadata: { invoice_number: invoiceNumber },
    payment_intent_data: { metadata: { invoice_number: invoiceNumber }, description: itemName },
  })
}

export async function getCheckoutSession(secretKey, sessionId) {
  return stripeRequest(secretKey, 'GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`)
}

// Donor details Stripe collected on its card page.
export function donorInfoFromSession(session) {
  const details = session?.customer_details || {}
  const code = details.address?.country
  const info = {
    donor_email: details.email,
    donor_phone: details.phone,
    donor_country: COUNTRIES.find((c) => c.code === code)?.name || code,
    donor_address: [details.address?.city, details.address?.postal_code, code].filter(Boolean).join(', '),
  }
  return Object.fromEntries(Object.entries(info).filter(([, v]) => v))
}

// Marks the invoice paid once Stripe says the session is paid and it matches
// the invoice's amount. Safe to call twice (page return and webhook).
export async function completeFromSession(supabase, session) {
  const invoiceNumber = session?.metadata?.invoice_number || session?.client_reference_id
  if (!invoiceNumber || session.payment_status !== 'paid') return { paid: false, invoiceNumber }

  const { data: donation } = await supabase
    .from('donations')
    .select('amount, status')
    .eq('invoice_number', invoiceNumber)
    .maybeSingle()
  if (!donation) return { paid: false, invoiceNumber }
  if (donation.status === 'completed') return { paid: true, invoiceNumber }
  if (session.currency !== 'usd' || Number(session.amount_total) !== Math.round(Number(donation.amount) * 100)) {
    return { paid: false, invoiceNumber, mismatch: true }
  }

  await supabase
    .from('donations')
    .update({
      status: 'completed',
      gateway_reference: typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
      failure_reason: null,
      failure_code: null,
      ...donorInfoFromSession(session),
    })
    .eq('invoice_number', invoiceNumber)
    .in('status', ['pending', 'failed'])
  return { paid: true, invoiceNumber, justCompleted: true }
}

// The webhook endpoint for this site, made the first time Stripe is saved
// with a key (or the key changes). Its signing secret is kept in the settings
// row 'stripe_webhook', which no signed-in user can read.
const WEBHOOK_ROW = 'stripe_webhook'
const WEBHOOK_EVENTS = ['checkout.session.completed', 'checkout.session.async_payment_succeeded']

const keyFingerprint = (secretKey) => createHmac('sha256', 'stripe-key').update(secretKey).digest('hex').slice(0, 16)

export async function readWebhookState(supabase) {
  const { data } = await supabase.from('settings').select('payment_settings').eq('id', WEBHOOK_ROW).maybeSingle()
  return data?.payment_settings || null
}

export async function ensureWebhook(supabase, secretKey, origin) {
  const url = `${origin}/api/stripe/webhook`
  const fingerprint = keyFingerprint(secretKey)
  const current = await readWebhookState(supabase)
  if (current?.fingerprint === fingerprint && current?.url === url && current?.secret) return current

  const { data: endpoints = [] } = await stripeRequest(secretKey, 'GET', '/webhook_endpoints?limit=100')
  // An endpoint this site made earlier can't give its secret again, so it is replaced.
  for (const e of endpoints.filter((e) => e.url === url)) {
    await stripeRequest(secretKey, 'DELETE', `/webhook_endpoints/${e.id}`)
  }
  const endpoint = await stripeRequest(secretKey, 'POST', '/webhook_endpoints', {
    url,
    enabled_events: WEBHOOK_EVENTS,
    description: 'Donation site: marks card donations paid',
  })
  const state = { id: endpoint.id, url, secret: endpoint.secret, fingerprint }
  await supabase.from('settings').upsert({ id: WEBHOOK_ROW, payment_settings: state })
  return state
}

// Stripe-Signature: t=…,v1=… ; v1 = HMAC-SHA256(secret, `${t}.${body}`).
export function verifySignature(body, header, secret, toleranceSeconds = 600) {
  if (!header || !secret) return false
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k, v]))
  const signatures = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3))
  const t = Number(parts.t)
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSeconds) return false
  const expected = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
  return signatures.some((sig) => sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected)))
}
