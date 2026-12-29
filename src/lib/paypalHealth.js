import 'server-only'
import { apiBase, paypalErrorCode } from '@/lib/paypal'
import { getPaypalAccounts, getActivePaypalAccountId } from '@/lib/paypalAccounts'

// Whether each saved PayPal account can take a donation right now. Read-only:
// nothing in the settings is changed. An account is checked by signing in to
// PayPal's API with its keys and then creating a $1 order that is never
// approved or captured (no money moves; PayPal drops it on its own). A wrong
// key fails the sign-in; a limited, locked or closed account fails the order.

const CHECK_TIMEOUT_MS = 12 * 1000
// Results are reused for a while, so opening the admin doesn't make PayPal
// orders on every visit. "Check again" skips this.
const CACHE_MS = 10 * 60 * 1000
const cache = new Map()

// Plain words for PayPal's error names, for the admin.
const REASONS = {
  invalid_client: 'Client ID or secret is wrong (or the app was deleted)',
  PAYEE_ACCOUNT_RESTRICTED: 'Account is limited by PayPal',
  PAYEE_ACCOUNT_LOCKED_OR_CLOSED: 'Account is locked or closed',
  PAYEE_ACCOUNT_INVALID: 'Account is not valid',
  PAYEE_NOT_ENABLED_FOR_CARD_PROCESSING: 'Account cannot take card payments',
  PERMISSION_DENIED: 'This app has no permission to take payments',
  NOT_AUTHORIZED: 'This app has no permission to take payments',
}

async function fetchWithTimeout(url, options) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
  try {
    return await fetch(url, { ...options, signal: controller.signal, cache: 'no-store' })
  } finally {
    clearTimeout(timer)
  }
}

async function runCheck(account) {
  if (!account.client_id || !account.secret) {
    return { state: 'unchecked', reason: 'No API keys saved (email only), so it cannot be checked' }
  }

  const base = apiBase(account.mode)
  let token
  try {
    const res = await fetchWithTimeout(`${base}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${account.client_id}:${account.secret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    })
    const body = await res.text()
    if (!res.ok) {
      let code = null
      try {
        code = JSON.parse(body)?.error || null
      } catch {}
      return { state: 'problem', reason: REASONS[code] || `PayPal sign-in failed (${code || `HTTP ${res.status}`})` }
    }
    token = JSON.parse(body).access_token
  } catch (err) {
    return { state: 'problem', reason: err?.name === 'AbortError' ? 'PayPal did not answer in time' : 'Could not reach PayPal' }
  }

  try {
    const res = await fetchWithTimeout(`${base}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{ description: 'Account check (never charged)', amount: { currency_code: 'USD', value: '1.00' } }],
      }),
    })
    if (!res.ok) {
      const code = paypalErrorCode(await res.text())
      return { state: 'problem', reason: REASONS[code] || `PayPal refused a test order (${code || `HTTP ${res.status}`})` }
    }
  } catch (err) {
    return { state: 'problem', reason: err?.name === 'AbortError' ? 'PayPal did not answer in time' : 'Could not reach PayPal' }
  }

  // Sandbox keys work, but take no real money.
  if (account.mode !== 'live') return { state: 'problem', reason: 'Sandbox (test) mode: takes no real money' }
  return { state: 'ok', reason: 'Working' }
}

async function checkAccount(account, fresh) {
  const key = `${account.id}:${account.mode}:${account.client_id}:${account.secret}`
  const cached = cache.get(key)
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached
  const result = { ...(await runCheck(account)), at: Date.now() }
  cache.set(key, result)
  return result
}

// paypal: payment_settings.paypal. onlyActive: just the account taking
// donations now. Never returns keys.
export async function checkPaypalAccounts(paypal, { onlyActive = false, fresh = false } = {}) {
  const activeId = getActivePaypalAccountId(paypal)
  const enabled = paypal?.enabled !== false
  const accounts = getPaypalAccounts(paypal).filter((a) => !onlyActive || a.id === activeId)
  const results = await Promise.all(
    accounts.map(async (a) => {
      const { state, reason, at } = await checkAccount(a, fresh)
      return { id: a.id, label: a.label || 'PayPal', email: a.email || '', mode: a.mode || 'sandbox', active: a.id === activeId, state, reason, checkedAt: new Date(at).toISOString() }
    })
  )
  return { enabled, activeId, accounts: results }
}
