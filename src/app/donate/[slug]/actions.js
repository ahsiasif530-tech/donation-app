'use server'

import { headers } from 'next/headers'
import { after } from 'next/server'
import { sendDueReminders } from '@/lib/donationReminders'
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { createPaypalOrder, capturePaypalOrder, getPaypalOrder } from '@/lib/paypal'
import { getPaypalAccounts, getActivePaypalAccount, findPaypalAccount, getBrandName } from '@/lib/paypalAccounts'
import { toCredentials, recordOrderPayment, CAPTURE_PENDING } from '@/lib/paypalDonations'
import { getMessages } from '@/lib/i18n'
import { PAGES_WITH_OWN_DOMAIN } from '@/lib/pageDomains'
import { isSubscriptionId, createMonthlySubscription, getMonthlyPlanId, getSubscription, donorInfoFromSubscription, syncMonthlyDonations, firstSubscriptionPayment, SUBSCRIPTION_APPROVED } from '@/lib/paypalSubscriptions'
import { stripeSettings, createCheckoutSession, getCheckoutSession, completeFromSession } from '@/lib/stripe'

// Messages for the donor, in their donation page's language.
const errorsFor = (locale) => getMessages(locale).errors

async function getPaypalSettings(supabase) {
  const { data: settings } = await supabase
    .from('settings')
    .select('payment_settings')
    .eq('id', 'global')
    .single()

  return settings?.payment_settings?.paypal || null
}

const BOT_USER_AGENT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse/i

// Referrer hosts grouped under one readable name; anything else shows as its host.
const SOURCE_BY_HOST = [
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'facebook'],
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'twitter'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)whatsapp\.(com|net)$/, 'whatsapp'],
  [/(^|\.)google\.[a-z.]+$/, 'google'],
]

function sourceFromReferrer(referrer) {
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, '')
    return SOURCE_BY_HOST.find(([pattern]) => pattern.test(host))?.[1] || host
  } catch {
    return 'direct'
  }
}

// Called once from the browser when a donation page opens. Bots and link
// previews are skipped so the counts reflect real visitors.
export async function recordPageView({ slug, visitorId, referrer, utmSource }) {
  const userAgent = (await headers()).get('user-agent') || ''
  if (!userAgent || BOT_USER_AGENT.test(userAgent)) return

  const supabase = createAdminClient()
  const { data: page } = await supabase.from('pages').select('id').eq('slug', slug).single()
  if (!page) return

  const cleanReferrer = typeof referrer === 'string' ? referrer.slice(0, 500) : ''
  const source = (typeof utmSource === 'string' && utmSource.trim().toLowerCase().slice(0, 50)) || sourceFromReferrer(cleanReferrer)

  await supabase.from('page_views').insert({
    page_id: page.id,
    visitor_id: typeof visitorId === 'string' ? visitorId.slice(0, 64) : null,
    source,
    referrer: cleanReferrer || null,
  })

  // Visits are frequent enough to send due payment reminders from here,
  // after the response, instead of needing a scheduler.
  const origin = await siteOrigin()
  if (origin) after(() => sendDueReminders(supabase, origin))
  // Records each month's payment of the monthly donations, same way.
  after(() => syncMonthlyDonations(supabase))
}

// The site's address for links in reminder emails. SITE_URL when set, since a
// host that passes on the request's Host header unchecked would let a visitor
// put their own site in donors' emails; otherwise the request's own host.
async function siteOrigin() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '')
  const requestHeaders = await headers()
  const host = requestHeaders.get('x-forwarded-host') || requestHeaders.get('host')
  const protocol = requestHeaders.get('x-forwarded-proto') || (host?.startsWith('localhost') ? 'http' : 'https')
  return host ? `${protocol}://${host}` : null
}

// Invoice numbers look like INV-1A2B3C4D (see invoice_number in supabase/schema.sql).
const isInvoiceNumber = (value) => typeof value === 'string' && /^INV-[A-Z0-9]{8}$/.test(value)

const RESUME_MAX_AGE_MS =3 * 24 * 60 * 60 * 1000

// Lets a donor who left without paying pick up the same invoice again, from
// the link in their reminder email or from this browser's memory of it. Only
// unfinished online payments from the last few days can be resumed.
export async function getResumableDonation({ slug, invoiceNumber }) {
  if (!isInvoiceNumber(invoiceNumber)) return null

  const supabase = createAdminClient()
  const { data } = await supabase
    .from('donations')
    .select('invoice_number, amount, donor_name, is_anonymous, message, gateway, status, failure_reason, paypal_order_id, created_at, pages!inner(slug)')
    .eq('invoice_number', invoiceNumber)
    .eq('pages.slug', slug)
    .in('status', ['pending', 'failed'])
    .neq('gateway', 'bank')
    .gte('created_at', new Date(Date.now() - RESUME_MAX_AGE_MS).toISOString())
    .maybeSingle()
  if (!data || data.failure_reason === 'capture_declined') return null
  // A monthly donation that wasn't finished is started fresh, never paid once.
  if (isSubscriptionId(data.paypal_order_id)) return null

  return {
    invoiceNumber: data.invoice_number,
    amount: Number(data.amount),
    name: data.donor_name || '',
    anonymous: data.is_anonymous,
    message: data.message || '',
    gateway: data.gateway,
  }
}

// Longest text each donor field may hold. The name and message show publicly
// on the donor wall, so these also stop one donor from flooding the page.
const FIELD_LIMITS = { donorName: 80, donorEmail: 254, message: 500, donorAddress: 300, donorPhone: 40, donorCountry: 60 }

function donationProblem(fields) {
  const { donorName, donorEmail, isAnonymous, amount } = fields
  const errors = errorsFor(fields.locale)
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const value = fields[field]
    if (value != null && (typeof value !== 'string' || value.length > limit)) {
      return errors.tooLong
    }
  }
  if (typeof isAnonymous !== 'boolean') return errors.generic
  const numericAmount = Number(amount)
  if (!numericAmount || numericAmount < 1 || numericAmount > 10000) {
    return errors.amountRange
  }
  if (!isAnonymous && !donorName?.trim()) {
    return errors.nameRequired
  }
  if (donorEmail?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(donorEmail.trim())) {
    return errors.emailInvalid
  }
  return null
}

async function insertDonation(supabase, pageId, requestHeaders, { donorName, donorEmail, donorAddress, donorPhone, donorCountry, isAnonymous, amount, message, gateway }) {
  return supabase
    .from('donations')
    .insert({
      page_id: pageId,
      donor_name: donorName?.trim() || null,
      donor_email: donorEmail?.trim() || null,
      donor_address: donorAddress?.trim() || null,
      donor_phone: donorPhone?.trim() || null,
      donor_country: donorCountry?.trim() || null,
      is_anonymous: isAnonymous,
      amount: Number(amount),
      message: message?.trim() || null,
      gateway,
      status: 'pending',
      checkout_step: 'form',
      // The donor's browser, to see where checkouts get stuck (e.g. Facebook's in-app browser).
      user_agent: requestHeaders.get('user-agent')?.slice(0, 500) || null,
    })
    .select('invoice_number, amount')
    .single()
}

export async function submitDonation(fields) {
  const { slug, gateway } = fields
  const errors = errorsFor(fields.locale)
  const problem = donationProblem(fields)
  if (problem) return { error: problem }
  const numericAmount = Number(fields.amount)
  const supabase = createAdminClient()

  // Fetched together (and the PayPal settings up front) so the donor's click
  // doesn't wait on one request after another.
  const [{ data: page, error: pageError }, paypalSettings, requestHeaders] = await Promise.all([
    supabase.from('pages').select('id').eq('slug', slug).single(),
    gateway === 'paypal' || gateway === 'stripe' ? getPaypalSettings(supabase) : null,
    headers(),
  ])

  if (pageError || !page) {
    return { error: errors.pageNotFound }
  }

  const { data, error } = await insertDonation(supabase, page.id, requestHeaders, fields)

  if (error) {
    return { error: errors.generic }
  }

  let redirectUrl = null
  let paypalClientId = null

  if (gateway === 'paypal' || gateway === 'stripe') {
    const account = getActivePaypalAccount(paypalSettings)

    if (account?.client_id && account?.secret) {
      // 'stripe' is this app's internal id for the "Card" option, but it's actually
      // powered by PayPal's Advanced Card Payments (Card Fields), not Stripe.
      paypalClientId = account.client_id
    } else if (gateway === 'paypal' && account?.email) {
      const params = new URLSearchParams({
        cmd: '_donations',
        business: account.email,
        item_name: `${getMessages(fields.locale).donationItem} — ${data.invoice_number}`,
        amount: numericAmount.toFixed(2),
        currency_code: 'USD',
        custom: data.invoice_number,
      })
      redirectUrl = `https://www.paypal.com/cgi-bin/webscr?${params.toString()}`
    }
  }

  return { success: true, invoiceNumber: data.invoice_number, redirectUrl, paypalClientId, gateway }
}

// The amount charged always comes from the invoice row, never from the
// browser, so the PayPal order can't differ from what the invoice records.
// clientId is the one the donor's page loaded PayPal with: using that account
// (rather than whichever is active now) keeps a page that was opened before the
// admin switched accounts working.
export async function createPaypalOrderAction({ invoiceNumber, clientId, locale }) {
  if (!isInvoiceNumber(invoiceNumber)) return { error: errorsFor(locale).paypalStart }
  const supabase = createAdminClient()
  const [paypal, { data: donation }] = await Promise.all([
    getPaypalSettings(supabase),
    supabase.from('donations').select('amount, pages(slug, title)').eq('invoice_number', invoiceNumber).in('status', ['pending', 'failed']).single(),
  ])
  if (!donation) return { error: errorsFor(locale).paypalStart }
  return createOrderForInvoice({ supabase, paypal, clientId, invoiceNumber, amount: donation.amount, locale, page: donation.pages })
}

// One round trip for the PayPal buttons and card fields: creates the invoice
// (unless invoiceNumber is a retry of an existing one) and its PayPal order
// together, so PayPal's card form opens sooner after the click.
export async function startPaypalCheckout({ invoiceNumber, clientId, details }) {
  if (invoiceNumber) return createPaypalOrderAction({ invoiceNumber, clientId, locale: details?.locale })

  const problem = donationProblem(details)
  if (problem) return { error: problem }
  const supabase = createAdminClient()

  const [{ data: page }, paypal, requestHeaders] = await Promise.all([
    supabase.from('pages').select('id, slug, title').eq('slug', details.slug).single(),
    getPaypalSettings(supabase),
    headers(),
  ])
  if (!page) return { error: errorsFor(details.locale).pageNotFound }

  const { data, error } = await insertDonation(supabase, page.id, requestHeaders, details)
  if (error) return { error: errorsFor(details.locale).generic }

  const result = await createOrderForInvoice({ supabase, paypal, clientId, invoiceNumber: data.invoice_number, amount: data.amount, locale: details.locale, page })
  // The invoice exists either way, so a retry continues it instead of making another.
  return { ...result, invoiceNumber: data.invoice_number }
}

// The name at the top of PayPal's checkout: a page with its own address shows
// its own title there, every other page the site's PayPal brand name.
function brandNameFor(paypal, page) {
  if (page?.title && PAGES_WITH_OWN_DOMAIN.has(page.slug)) return page.title.slice(0, 127)
  return getBrandName(paypal)
}

async function createOrderForInvoice({ supabase, paypal, clientId, invoiceNumber, amount, locale, page }) {
  const errors = errorsFor(locale)
  const account =
    getPaypalAccounts(paypal).find((a) => clientId && a.client_id === clientId) || getActivePaypalAccount(paypal)
  const credentials = toCredentials(account)
  if (!credentials) return { error: errors.paypalNotConfigured }

  try {
    const order = await createPaypalOrder({
      clientId: credentials.clientId,
      secret: credentials.secret,
      mode: credentials.mode,
      amount,
      invoiceNumber,
      brandName: brandNameFor(paypal, page),
    })

    // checkout_step lets the admin tell "never opened PayPal" apart from "opened
    // it and left"; paypal_account_id records which account the money goes to,
    // and is what the capture must use; paypal_order_id lets the admin's PayPal
    // recovery capture this order later if the donor approves it but the page
    // is gone before it can capture. Saved after the response, so PayPal's form
    // doesn't wait on it; the capture falls back to the active account if it
    // ever runs first.
    after(async () => {
      await supabase
        .from('donations')
        .update({ checkout_step: 'paypal', paypal_account_id: credentials.accountId, paypal_order_id: order.id })
        .eq('invoice_number', invoiceNumber)
        .in('status', ['pending', 'failed'])
    })

    return { orderId: order.id }
  } catch (err) {
    console.error('PayPal order could not be created for', invoiceNumber, err?.code || err?.message || err)
    return { error: errors.paypalStart }
  }
}

// ---- Monthly (PayPal subscription) -----------------------------------------

// Creates the invoice (or continues a retried one) and a PayPal subscription
// for its amount. The donor approves it in PayPal's window; PayPal then
// charges the amount every month. clientId: as in createPaypalOrderAction.
export async function startMonthlySubscription({ invoiceNumber, clientId, details }) {
  const locale = details?.locale
  const errors = errorsFor(locale)
  const supabase = createAdminClient()

  let invoice
  let page
  if (invoiceNumber) {
    if (!isInvoiceNumber(invoiceNumber)) return { error: errors.paypalStart }
    const { data } = await supabase
      .from('donations')
      .select('invoice_number, amount, pages(slug, title)')
      .eq('invoice_number', invoiceNumber)
      .in('status', ['pending', 'failed'])
      .single()
    invoice = data
    page = data?.pages
  } else {
    const problem = donationProblem(details)
    if (problem) return { error: problem }
    const [{ data: pageRow }, requestHeaders] = await Promise.all([
      supabase.from('pages').select('id, slug, title').eq('slug', details.slug).single(),
      headers(),
    ])
    if (!pageRow) return { error: errors.pageNotFound }
    const { data, error } = await insertDonation(supabase, pageRow.id, requestHeaders, { ...details, gateway: 'paypal' })
    if (error) return { error: errors.generic }
    invoice = data
    page = pageRow
  }
  if (!invoice) return { error: errors.paypalStart }

  const paypal = await getPaypalSettings(supabase)
  const account =
    getPaypalAccounts(paypal).find((a) => clientId && a.client_id === clientId) || getActivePaypalAccount(paypal)
  const credentials = toCredentials(account)
  if (!credentials) return { error: errors.paypalNotConfigured, invoiceNumber: invoice.invoice_number }

  try {
    const { subscriptionId } = await createMonthlySubscription(credentials, {
      amount: invoice.amount,
      invoiceNumber: invoice.invoice_number,
      brandName: brandNameFor(paypal, page),
    })
    // paypal_order_id holding the I-... id is what marks this invoice monthly.
    await supabase
      .from('donations')
      .update({ checkout_step: 'paypal', paypal_account_id: credentials.accountId, paypal_order_id: subscriptionId })
      .eq('invoice_number', invoice.invoice_number)
      .in('status', ['pending', 'failed'])
    return { subscriptionId, invoiceNumber: invoice.invoice_number }
  } catch (err) {
    console.error('PayPal subscription could not be created for', invoice.invoice_number, err?.code || err?.message || err)
    await setDonationFailed(invoice.invoice_number, 'checkout_error', `subscription: ${err?.code || err?.message || ''}`.slice(0, 120))
    return { error: errors.paypalStart, invoiceNumber: invoice.invoice_number }
  }
}

// Called once the donor approved the subscription in PayPal. The id comes from
// the browser, so the subscription is checked against this invoice (its own
// custom_id and the plan for this invoice's amount) before it counts.
export async function confirmMonthlySubscription({ subscriptionId, invoiceNumber, locale }) {
  const errors = errorsFor(locale)
  if (!isInvoiceNumber(invoiceNumber) || !isSubscriptionId(subscriptionId)) return { error: errors.paymentUnconfirmed }
  const supabase = createAdminClient()
  const [paypal, { data: donation }] = await Promise.all([
    getPaypalSettings(supabase),
    supabase.from('donations').select('amount, status, paypal_account_id, paypal_order_id, created_at').eq('invoice_number', invoiceNumber).single(),
  ])
  if (!donation || donation.paypal_order_id !== subscriptionId) return { error: errors.paymentUnconfirmed }
  if (donation.status === 'completed') return { success: true }
  const credentials = toCredentials(findPaypalAccount(paypal, donation.paypal_account_id) || getActivePaypalAccount(paypal))
  if (!credentials) return { error: errors.paypalNotConfigured }

  try {
    const [subscription, planId] = await Promise.all([
      getSubscription(credentials, subscriptionId),
      getMonthlyPlanId(credentials, donation.amount),
    ])
    if (subscription?.custom_id !== invoiceNumber || subscription?.plan_id !== planId) return { error: errors.paymentUnconfirmed }
    if (!['ACTIVE', 'APPROVED'].includes(subscription?.status)) {
      await setDonationFailed(invoiceNumber, 'capture_declined', `SUBSCRIPTION_${subscription?.status || 'UNKNOWN'}`)
      return { error: errors.paymentDeclined }
    }

    // Approving isn't paying: the invoice only counts as completed once PayPal's
    // first payment of the subscription is there. Until then it stays pending,
    // marked SUBSCRIPTION_APPROVED, and syncMonthlyDonations completes it when
    // the payment shows up (or fails it if none ever does).
    const payment = await firstSubscriptionPayment(credentials, subscriptionId, donation.created_at).catch(() => null)
    const { error } = await supabase
      .from('donations')
      .update({
        ...(payment
          ? { status: 'completed', gateway_reference: payment.id, failure_code: null }
          : { status: 'pending', failure_code: SUBSCRIPTION_APPROVED }),
        failure_reason: null,
        ...donorInfoFromSubscription(subscription),
      })
      .eq('invoice_number', invoiceNumber)
      .in('status', ['pending', 'failed'])
    if (error) throw error

    if (payment) revalidatePath('/donate/[slug]', 'page')
    return { success: true }
  } catch (err) {
    console.error('PayPal subscription could not be confirmed for', invoiceNumber, err?.code || err?.message || err)
    return { error: errors.paymentUnconfirmed }
  }
}

// canRestart: true when the caller is a PayPal button that can reopen its
// checkout (actions.restart); card fields can't, so they get an error instead.
export async function capturePaypalOrderAction({ orderId, invoiceNumber, canRestart = false, locale }) {
  const errors = errorsFor(locale)
  if (!isInvoiceNumber(invoiceNumber) || typeof orderId !== 'string') {
    return { error: errors.paymentUnconfirmed }
  }
  const supabase = createAdminClient()
  const paypal = await getPaypalSettings(supabase)

  // An order can only be captured by the account that created it.
  const { data: donation } = await supabase
    .from('donations')
    .select('amount, paypal_account_id')
    .eq('invoice_number', invoiceNumber)
    .single()
  if (!donation) return { error: errors.paymentUnconfirmed }
  const credentials = toCredentials(findPaypalAccount(paypal, donation.paypal_account_id) || getActivePaypalAccount(paypal))
  if (!credentials) return { error: errors.paypalNotConfigured }

  try {
    // Both ids come from the browser, and anyone with the public client id can
    // create an order, so the order has to be checked against this invoice
    // before capturing: otherwise a small order could complete a larger invoice.
    const order = await getPaypalOrder({
      clientId: credentials.clientId,
      secret: credentials.secret,
      mode: credentials.mode,
      orderId,
    })
    const unit = order?.purchase_units?.[0]
    if (
      unit?.invoice_id !== invoiceNumber ||
      unit?.amount?.currency_code !== 'USD' ||
      Number(unit?.amount?.value) !== Number(donation.amount)
    ) {
      return { error: errors.paymentUnconfirmed }
    }

    const capture = await capturePaypalOrder({
      clientId: credentials.clientId,
      secret: credentials.secret,
      mode: credentials.mode,
      orderId,
    })

    const captureResult = capture?.purchase_units?.[0]?.payments?.captures?.[0]

    // PayPal can answer the capture call successfully while still declining the
    // payment itself, so the capture's own status has to be checked too.
    if (captureResult?.status === 'DECLINED') {
      await setDonationFailed(invoiceNumber, 'capture_declined', captureResult?.status_details?.reason || 'DECLINED')
      return { error: errors.paymentDeclined }
    }

    // A capture PayPal holds (PENDING) keeps the invoice pending until it is
    // released; the admin's PayPal recovery completes it then. The donor did
    // pay, so they are thanked either way.
    // A capture answer without the capture itself is checked against PayPal's
    // copy of the order instead of being guessed at.
    const outcome = captureResult?.id
      ? await recordOrderPayment(supabase, invoiceNumber, capture)
      : await settleFromPaypalOrder(supabase, credentials, orderId, invoiceNumber)
    if (outcome === 'unknown') return { error: errors.paymentUnconfirmed }
    if (outcome === 'open') {
      await setDonationFailed(invoiceNumber, 'capture_declined', captureResult?.status || 'NO_CAPTURE')
      return { error: errors.paymentDeclined }
    }

    // Show the new donor on the cached donation pages right away.
    if (outcome === 'completed') revalidatePath('/donate/[slug]', 'page')

    return { success: true }
  } catch (err) {
    // PayPal's recommended recovery for a declined funding source is to reopen
    // the checkout so the donor can pick another card or their PayPal balance.
    // The invoice stays pending meanwhile; cancelling from there marks it failed.
    if (err?.code === 'INSTRUMENT_DECLINED' && canRestart) {
      return { restart: true }
    }
    if (err?.code === 'INSTRUMENT_DECLINED') {
      await setDonationFailed(invoiceNumber, 'capture_declined', err.code)
      return { error: errors.cardDeclined }
    }

    // Any other error may have come after PayPal took the money (a lost
    // answer, a timeout, or the admin's recovery capturing it first), so
    // PayPal's own copy of the order decides. If PayPal can't be asked, the
    // invoice is left as it is for the admin's PayPal recovery, never failed.
    const outcome = await settleFromPaypalOrder(supabase, credentials, orderId, invoiceNumber)
    if (outcome === 'completed') {
      revalidatePath('/donate/[slug]', 'page')
      return { success: true }
    }
    if (outcome === 'held') return { success: true }
    if (outcome === 'open') await setDonationFailed(invoiceNumber, 'capture_declined', err?.code || null)
    return { error: errors.paymentUnconfirmed }
  }
}

// After a failed capture call: what PayPal's copy of the order says was paid.
// 'unknown' when PayPal (or the database) couldn't be reached.
async function settleFromPaypalOrder(supabase, credentials, orderId, invoiceNumber) {
  try {
    const order = await getPaypalOrder({
      clientId: credentials.clientId,
      secret: credentials.secret,
      mode: credentials.mode,
      orderId,
    })
    if (order?.purchase_units?.[0]?.invoice_id !== invoiceNumber) return 'unknown'
    return await recordOrderPayment(supabase, invoiceNumber, order)
  } catch (err) {
    console.error('PayPal order could not be read after a failed capture for', invoiceNumber, err?.code || err?.message || err)
    return 'unknown'
  }
}

// ---- Stripe (card) ----------------------------------------------------------

async function getStripe(supabase) {
  const { data } = await supabase.from('settings').select('payment_settings').eq('id', 'global').single()
  return stripeSettings(data?.payment_settings)
}

// The donor's own address (the page may be on its own domain), for Stripe's
// return links. returnPath is the page the donor is on.
async function returnUrlBase(returnPath) {
  const h = await headers()
  const host = h.get('x-forwarded-host') || h.get('host')
  const protocol = h.get('x-forwarded-proto') || (host?.startsWith('localhost') ? 'http' : 'https')
  const path = typeof returnPath === 'string' && /^\/[A-Za-z0-9/_-]{0,120}$/.test(returnPath) ? returnPath : '/'
  return `${protocol}://${host}${path}`
}

// Creates the invoice (or continues a retried one) and a Stripe Checkout page
// for it; the browser then goes to Stripe's card page.
export async function startStripeCheckout({ invoiceNumber, details, returnPath }) {
  const locale = details?.locale
  const errors = errorsFor(locale)
  const supabase = createAdminClient()
  const stripe = await getStripe(supabase)
  if (!stripe) return { error: errors.paypalNotConfigured }

  let invoice
  if (invoiceNumber) {
    if (!isInvoiceNumber(invoiceNumber)) return { error: errors.paypalStart }
    const { data } = await supabase.from('donations').select('invoice_number, amount').eq('invoice_number', invoiceNumber).in('status', ['pending', 'failed']).single()
    invoice = data
  } else {
    const problem = donationProblem(details)
    if (problem) return { error: problem }
    const [{ data: page }, requestHeaders] = await Promise.all([
      supabase.from('pages').select('id').eq('slug', details.slug).single(),
      headers(),
    ])
    if (!page) return { error: errors.pageNotFound }
    const { data, error } = await insertDonation(supabase, page.id, requestHeaders, { ...details, gateway: 'stripe' })
    if (error) return { error: errors.generic }
    invoice = data
  }
  if (!invoice) return { error: errors.paypalStart }

  const base = await returnUrlBase(returnPath)
  const join = base.includes('?') ? '&' : '?'
  try {
    const session = await createCheckoutSession(stripe.secret_key, {
      amount: invoice.amount,
      invoiceNumber: invoice.invoice_number,
      itemName: `${getMessages(locale).donationItem} — ${invoice.invoice_number}`,
      successUrl: `${base}${join}stripe=${invoice.invoice_number}&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${base}${join}stripe_cancel=${invoice.invoice_number}`,
    })
    await supabase
      .from('donations')
      .update({ checkout_step: 'paypal', gateway_reference: session.id })
      .eq('invoice_number', invoice.invoice_number)
      .in('status', ['pending', 'failed'])
    return { url: session.url, invoiceNumber: invoice.invoice_number }
  } catch (err) {
    console.error('Stripe checkout could not be created for', invoice.invoice_number, err?.code || err?.message)
    await setDonationFailed(invoice.invoice_number, 'checkout_error', `stripe: ${err?.message || ''}`.slice(0, 120))
    return { error: errors.paypalStart, invoiceNumber: invoice.invoice_number }
  }
}

// Called when the donor comes back from Stripe: checks with Stripe itself
// that the session is paid before marking the invoice completed.
export async function confirmStripePayment({ invoiceNumber, sessionId, locale }) {
  const errors = errorsFor(locale)
  if (!isInvoiceNumber(invoiceNumber) || typeof sessionId !== 'string' || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    return { error: errors.paymentUnconfirmed }
  }
  const supabase = createAdminClient()
  const stripe = await getStripe(supabase)
  if (!stripe) return { error: errors.paymentUnconfirmed }
  try {
    const session = await getCheckoutSession(stripe.secret_key, sessionId)
    const sessionInvoice = session?.metadata?.invoice_number || session?.client_reference_id
    if (sessionInvoice !== invoiceNumber) return { error: errors.paymentUnconfirmed }
    const result = await completeFromSession(supabase, session)
    if (!result.paid) return { error: errors.paymentUnconfirmed }
    if (result.justCompleted) revalidatePath('/donate/[slug]', 'page')
    const { data } = await supabase.from('donations').select('amount, donor_name, is_anonymous').eq('invoice_number', invoiceNumber).single()
    return { success: true, amount: Number(data?.amount || 0), name: data?.donor_name || '', anonymous: !!data?.is_anonymous }
  } catch (err) {
    console.error('Stripe payment could not be confirmed for', invoiceNumber, err?.message)
    return { error: errors.paymentUnconfirmed }
  }
}

const BROWSER_FAILURE_REASONS = ['cancelled', 'checkout_error']

// Called from the browser when the donor cancels or the checkout errors out.
// The browser can only report cancelled/checkout_error; capture_declined is
// set server-side from PayPal's own response.
// detail is PayPal's error message from the browser, kept as the failure_code
// so the admin can see why a checkout failed.
export async function markDonationFailed({ invoiceNumber, reason, detail }) {
  const failureReason = BROWSER_FAILURE_REASONS.includes(reason) ? reason : 'checkout_error'
  const failureCode = failureReason === 'checkout_error' && typeof detail === 'string' ? detail.slice(0, 120) : null
  await setDonationFailed(invoiceNumber, failureReason, failureCode, { fromBrowser: true })
}

// Only touches online payments that are pending or already failed (a retry on
// the same invoice can fail again for a different reason), so a completed
// invoice or a bank transfer awaiting confirmation can never be flipped to failed.
// fromBrowser: the browser can't fail an invoice PayPal already holds the
// money for, or a monthly donation the donor already approved.
async function setDonationFailed(invoiceNumber, failureReason, failureCode, { fromBrowser = false } = {}) {
  if (!isInvoiceNumber(invoiceNumber)) return
  const supabase = createAdminClient()
  let query = supabase
    .from('donations')
    .update({ status: 'failed', failure_reason: failureReason, failure_code: failureCode })
    .eq('invoice_number', invoiceNumber)
    .in('status', ['pending', 'failed'])
    .neq('gateway', 'bank')
  if (fromBrowser) query = query.or(`failure_code.is.null,failure_code.not.in.(${CAPTURE_PENDING},${SUBSCRIPTION_APPROVED})`)
  await query
}
