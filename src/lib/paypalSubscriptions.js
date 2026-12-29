import 'server-only'
import { COUNTRIES } from '@/lib/countries'
import { apiBase, getAccessToken, paypalErrorCode } from '@/lib/paypal'
import { findPaypalAccount } from '@/lib/paypalAccounts'
import { toCredentials } from '@/lib/paypalDonations'

// Monthly donations are PayPal subscriptions: the donor approves once and
// PayPal charges the same amount every month until they cancel it in PayPal.
//
// No extra database columns: the first invoice keeps the subscription id
// (I-XXXX) in paypal_order_id, and every later month PayPal charges becomes
// its own completed invoice with the same paypal_order_id. So a donation is
// "monthly" exactly when its paypal_order_id starts with I-.

export const isSubscriptionId = (value) => typeof value === 'string' && /^I-[A-Z0-9]{6,40}$/.test(value)

// One catalog product per PayPal account holds every monthly plan.
const PRODUCT_ID = 'BLESSHANDS-MONTHLY-DONATION'
const planName = (amount) => `Monthly donation $${Number(amount).toFixed(2)}`

async function paypalApi({ clientId, secret, mode }, method, path, body) {
  const token = await getAccessToken(clientId, secret, mode)
  const res = await fetch(`${apiBase(mode)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  const text = await res.text()
  if (!res.ok) {
    const error = new Error(`PayPal ${method} ${path.split('?')[0]} failed`)
    error.status = res.status
    error.code = paypalErrorCode(text) || `HTTP_${res.status}`
    throw error
  }
  return text ? JSON.parse(text) : null
}

async function ensureProduct(credentials) {
  try {
    await paypalApi(credentials, 'GET', `/v1/catalogs/products/${PRODUCT_ID}`)
  } catch (err) {
    if (err.status !== 404) throw err
    await paypalApi(credentials, 'POST', '/v1/catalogs/products', {
      id: PRODUCT_ID,
      name: 'Monthly donation',
      type: 'SERVICE',
    })
  }
}

// A plan per amount ("Monthly donation $25.00"), made the first time someone
// picks that amount and reused after. Kept in memory on a warm server.
const planCache = new Map()

export async function getMonthlyPlanId(credentials, amount) {
  const name = planName(amount)
  const cacheKey = `${credentials.mode}:${credentials.clientId}:${name}`
  if (planCache.has(cacheKey)) return planCache.get(cacheKey)

  await ensureProduct(credentials)

  for (let page = 1; page <= 50; page++) {
    const list = await paypalApi(credentials, 'GET', `/v1/billing/plans?product_id=${PRODUCT_ID}&page_size=20&page=${page}&total_required=true`)
    for (const plan of list?.plans || []) {
      if (plan.status === 'ACTIVE') planCache.set(`${credentials.mode}:${credentials.clientId}:${plan.name}`, plan.id)
    }
    if (planCache.has(cacheKey)) return planCache.get(cacheKey)
    if (!list?.total_pages || page >= list.total_pages) break
  }

  const plan = await paypalApi(credentials, 'POST', '/v1/billing/plans', {
    product_id: PRODUCT_ID,
    name,
    status: 'ACTIVE',
    billing_cycles: [
      {
        frequency: { interval_unit: 'MONTH', interval_count: 1 },
        tenure_type: 'REGULAR',
        sequence: 1,
        total_cycles: 0, // until the donor cancels
        pricing_scheme: { fixed_price: { value: Number(amount).toFixed(2), currency_code: 'USD' } },
      },
    ],
    payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 2 },
  })
  planCache.set(cacheKey, plan.id)
  return plan.id
}

export async function createMonthlySubscription(credentials, { amount, invoiceNumber, brandName }) {
  const planId = await getMonthlyPlanId(credentials, amount)
  const subscription = await paypalApi(credentials, 'POST', '/v1/billing/subscriptions', {
    plan_id: planId,
    custom_id: invoiceNumber,
    application_context: {
      ...(brandName && { brand_name: brandName }),
      shipping_preference: 'NO_SHIPPING',
      user_action: 'SUBSCRIBE_NOW',
    },
  })
  return { subscriptionId: subscription.id, planId }
}

export function getSubscription(credentials, subscriptionId) {
  return paypalApi(credentials, 'GET', `/v1/billing/subscriptions/${subscriptionId}`)
}

// The donor's email and country from the subscription, like donorInfoFromCapture.
export function donorInfoFromSubscription(subscription) {
  const subscriber = subscription?.subscriber
  const countryCode = subscriber?.shipping_address?.address?.country_code
  const info = {
    donor_email: subscriber?.email_address,
    donor_country: COUNTRIES.find((c) => c.code === countryCode)?.name || countryCode,
  }
  return Object.fromEntries(Object.entries(info).filter(([, v]) => v))
}

// ---- Recording each month's payment ----------------------------------------

// failure_code of a first invoice whose subscription the donor approved but
// whose first payment PayPal hasn't taken yet. It stays pending meanwhile.
export const SUBSCRIPTION_APPROVED = 'SUBSCRIPTION_APPROVED'

// The subscription's completed payments since `since`, oldest first.
async function subscriptionPayments(credentials, subscriptionId, since, now = Date.now()) {
  const start = new Date(new Date(since).getTime() - 60 * 60 * 1000).toISOString()
  const end = new Date(now + 60 * 1000).toISOString()
  const list = await paypalApi(credentials, 'GET', `/v1/billing/subscriptions/${subscriptionId}/transactions?start_time=${start}&end_time=${end}`)
  return (list?.transactions || [])
    .filter((t) => t.status === 'COMPLETED' && t.id)
    .sort((a, b) => new Date(a.time) - new Date(b.time))
}

// The first completed payment of a subscription made at `since`, or null.
export async function firstSubscriptionPayment(credentials, subscriptionId, since) {
  return (await subscriptionPayments(credentials, subscriptionId, since))[0] || null
}

// A month's payment is looked for once the latest invoice of a subscription is
// this old; a subscription with nothing for this long is treated as ended.
const MONTH_DUE_MS = 27 * 24 * 60 * 60 * 1000
const LOOKBACK_MS = 120 * 24 * 60 * 60 * 1000
// A first invoice whose payment never showed up within this time is failed.
const FIRST_PAYMENT_GRACE_MS = 2 * 24 * 60 * 60 * 1000
const SYNC_EVERY_MS = 20 * 60 * 1000
let lastSyncAt = 0

// The site runs on several servers at once, so the 20-minute pause is kept in
// the database (settings row 'monthly_sync', which no signed-in user can
// read): a run only goes ahead if it moves last_sync_at forward itself.
const SYNC_ROW = 'monthly_sync'

async function claimSyncRun(supabase, now) {
  const at = new Date(now).toISOString()
  const { data: moved, error } = await supabase
    .from('settings')
    .update({ payment_settings: { last_sync_at: at } })
    .eq('id', SYNC_ROW)
    .lt('payment_settings->>last_sync_at', new Date(now - SYNC_EVERY_MS).toISOString())
    .select('id')
  // If the database can't be asked, this server's own pause still applies.
  if (error) return true
  if (moved?.length) return true
  // The first run ever makes the row; a run that loses that race doesn't go ahead.
  const { data: made, error: insertError } = await supabase
    .from('settings')
    .upsert({ id: SYNC_ROW, payment_settings: { last_sync_at: at } }, { onConflict: 'id', ignoreDuplicates: true })
    .select('id')
  if (insertError) return true
  return Boolean(made?.length)
}

// Called after page views (like the reminders) and from the admin's PayPal
// recovery: asks PayPal for each subscription's payments and records them as
// completed invoices. force skips the 20-minute pause between runs.
export async function syncMonthlyDonations(supabase, { force = false } = {}) {
  const now = Date.now()
  if (!force && now - lastSyncAt < SYNC_EVERY_MS) return { skipped: true }
  lastSyncAt = now
  if (!force && !(await claimSyncRun(supabase, now))) return { skipped: true }

  const { data: rows, error } = await supabase
    .from('donations')
    .select('invoice_number, page_id, donor_name, donor_email, donor_country, is_anonymous, amount, paypal_order_id, paypal_account_id, gateway_reference, status, created_at')
    .like('paypal_order_id', 'I-%')
    .gte('created_at', new Date(now - LOOKBACK_MS).toISOString())
    .order('created_at', { ascending: true })
  if (error) return { error: error.message }

  const bySubscription = new Map()
  for (const row of rows || []) {
    if (!bySubscription.has(row.paypal_order_id)) bySubscription.set(row.paypal_order_id, [])
    bySubscription.get(row.paypal_order_id).push(row)
  }

  const { data: settings } = await supabase.from('settings').select('payment_settings').eq('id', 'global').single()
  const paypal = settings?.payment_settings?.paypal

  const result = { checked: 0, recorded: 0, errors: 0 }

  for (const [subscriptionId, subRows] of bySubscription) {
    const first = subRows[0]
    const latest = subRows[subRows.length - 1]
    const firstAge = now - new Date(first.created_at).getTime()
    // The first invoice waits for PayPal's first payment: still pending or
    // failed, or (invoices from before this rule) completed early with the
    // subscription id standing in for the payment.
    const firstPaid = first.status === 'completed' && first.gateway_reference !== subscriptionId
    // A first invoice already given up on stays failed.
    if (first.status === 'failed' && firstAge > FIRST_PAYMENT_GRACE_MS) continue
    if (firstPaid && now - new Date(latest.created_at).getTime() < MONTH_DUE_MS) continue

    const credentials = toCredentials(findPaypalAccount(paypal, first.paypal_account_id))
    if (!credentials) {
      result.errors += 1
      continue
    }
    result.checked += 1

    try {
      // PayPal refuses to list payments of a subscription nobody approved;
      // that counts as no payment, so its invoice can still be failed in time.
      const payments = await subscriptionPayments(credentials, subscriptionId, first.created_at, now).catch((err) => {
        if (!firstPaid && err?.status >= 400 && err?.status < 500) return []
        throw err
      })
      const known = new Set(subRows.map((r) => r.gateway_reference))
      const unknown = payments.filter((p) => !known.has(p.id))

      if (!firstPaid) {
        const firstPayment = unknown.shift()
        if (firstPayment) {
          // The donor's own page may have closed before it said they approved,
          // so the subscription is checked to be this invoice's own.
          let donorInfo = {}
          if (first.status !== 'completed') {
            const subscription = await getSubscription(credentials, subscriptionId)
            if (subscription?.custom_id !== first.invoice_number) continue
            donorInfo = donorInfoFromSubscription(subscription)
          }
          const { error: updateError } = await supabase
            .from('donations')
            .update({ status: 'completed', gateway_reference: firstPayment.id, failure_reason: null, failure_code: null, ...donorInfo })
            .eq('invoice_number', first.invoice_number)
            .or(`status.in.(pending,failed),gateway_reference.eq.${subscriptionId}`)
          if (updateError) throw updateError
          Object.assign(first, donorInfo, { status: 'completed', gateway_reference: firstPayment.id })
          result.recorded += 1
        } else {
          if (firstAge <= FIRST_PAYMENT_GRACE_MS) continue
          // No first payment in time. A pending invoice is failed; one that was
          // completed early is too, unless PayPal still has the subscription
          // running (its payment may just be late).
          const subscription = await getSubscription(credentials, subscriptionId)
          if (first.status === 'completed' && subscription?.status === 'ACTIVE') continue
          const { error: failError } = await supabase
            .from('donations')
            .update({ status: 'failed', failure_reason: 'capture_declined', failure_code: `NO_FIRST_PAYMENT_${subscription?.status || 'UNKNOWN'}`.slice(0, 120) })
            .eq('invoice_number', first.invoice_number)
            .or(`status.eq.pending,gateway_reference.eq.${subscriptionId}`)
          if (failError) throw failError
          continue
        }
      }

      for (const payment of unknown) {

        // Another run may have recorded it in the meantime.
        const { count } = await supabase.from('donations').select('id', { count: 'exact', head: true }).eq('gateway_reference', payment.id)
        if (count) continue

        const amount = Number(payment.amount_with_breakdown?.gross_amount?.value) || Number(first.amount)
        const { error: insertError } = await supabase.from('donations').insert({
          page_id: first.page_id,
          donor_name: first.donor_name,
          donor_email: first.donor_email,
          donor_country: first.donor_country,
          is_anonymous: first.is_anonymous,
          amount,
          message: null,
          gateway: 'paypal',
          gateway_reference: payment.id,
          status: 'completed',
          checkout_step: 'paypal',
          paypal_account_id: first.paypal_account_id,
          paypal_order_id: subscriptionId,
          created_at: payment.time || new Date().toISOString(),
        })
        if (insertError) throw insertError
        result.recorded += 1
      }
    } catch (err) {
      console.error('Monthly donation sync failed for', subscriptionId, err?.code || err?.message || err)
      result.errors += 1
    }
  }

  return result
}
