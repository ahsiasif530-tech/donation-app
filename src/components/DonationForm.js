'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  PayPalScriptProvider,
  PayPalButtons,
  PayPalCardFieldsProvider,
  PayPalCardFieldsForm,
  usePayPalCardFields,
} from '@paypal/react-paypal-js'
import { submitDonation, createPaypalOrderAction, startPaypalCheckout, capturePaypalOrderAction, markDonationFailed, getResumableDonation, startStripeCheckout, confirmStripePayment, startMonthlySubscription, confirmMonthlySubscription } from '@/app/donate/[slug]/actions'
import { getMessages } from '@/lib/i18n'
import { paypalScriptOptions } from '@/lib/paypalScript'

// Same caps as the server's check in donationProblem (donate/[slug]/actions.js).
const LIMITS = { name: 80, email: 254, message: 500 }

const PRESET_AMOUNTS = [5, 10, 25, 50, 100, 150, 200, 250, 300, 500, 1000, 9999]

const GATEWAY_ORDER = ['paypal', 'applepay', 'googlepay', 'stripe', 'bank']
const EXPRESS_GATEWAYS = ['applepay', 'googlepay']

// The PayPal SDK's error, short enough to keep on the invoice (failure_code),
// so the admin can see why a checkout failed. Errors this form threw itself
// (already shown to the donor) are marked shown.
function shownError(message) {
  const err = new Error(message)
  err.shown = true
  return err
}
const errorDetail = (err) => String(err?.message || err || 'unknown').slice(0, 120)

// The unfinished invoice on this page, kept in the browser so a donor who comes
// back later continues it instead of leaving another pending one behind.
// Storage can be blocked (private mode, in-app browsers); resuming then just doesn't happen.
const pendingInvoiceKey = (slug) => `bh_pending_invoice_${slug}`

function rememberPendingInvoice(slug, invoiceNumber) {
  try {
    localStorage.setItem(pendingInvoiceKey(slug), invoiceNumber)
  } catch {}
}

function forgetPendingInvoice(slug) {
  try {
    localStorage.removeItem(pendingInvoiceKey(slug))
  } catch {}
}

function readPendingInvoice(slug) {
  try {
    return localStorage.getItem(pendingInvoiceKey(slug))
  } catch {
    return null
  }
}

function GatewayIcon({ gateway }) {
  if (gateway === 'paypal') {
    return (
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path fill="#003087" d="M8.5 4h6.2c3 0 4.6 1.5 4.1 4.3-.6 3.5-2.9 5.3-6.2 5.3h-2l-.9 5.4H6.3L8.5 4Z" />
        <path fill="#009cde" d="M10.3 6h6.2c1.7 0 2.8.6 3.1 2 .5 2.6-1.4 5.1-4.6 5.1h-2.2l-.9 5.4H8.6l1.7-12.5Z" />
      </svg>
    )
  }
  if (gateway === 'bank') {
    return (
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M3 10l9-6 9 6" />
        <path d="M4.5 10v9M9 10v9M15 10v9M19.5 10v9" />
        <path d="M2.5 19h19" />
      </svg>
    )
  }
  if (gateway === 'applepay') {
    return (
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path
          fill="currentColor"
          d="M16.5 3.5c-.9 1.07-2.3 1.9-3.7 1.79-.18-1.4.5-2.87 1.32-3.78C15 .43 16.5-.3 17.7 0c.14 1.46-.42 2.9-1.2 3.5Zm1.18 2.02c-2.05-.12-3.8 1.16-4.78 1.16-1 0-2.5-1.1-4.14-1.07-2.13.03-4.1 1.24-5.19 3.16-2.23 3.86-.58 9.58 1.58 12.72 1.06 1.55 2.32 3.27 3.98 3.21 1.6-.06 2.2-1.04 4.13-1.04s2.48 1.04 4.17 1.01c1.73-.03 2.82-1.56 3.87-3.12 1.22-1.78 1.72-3.5 1.75-3.59-.04-.02-3.36-1.3-3.39-5.14-.03-3.22 2.63-4.76 2.75-4.84-1.5-2.22-3.84-2.46-4.68-2.46Z"
        />
      </svg>
    )
  }
  if (gateway === 'googlepay') {
    return (
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path fill="#4285F4" d="M12 10.9v2.4h3.6c-.15 1-.9 2.5-3.6 2.5-2.17 0-3.94-1.8-3.94-4s1.77-4 3.94-4c1.24 0 2.06.53 2.53.98l1.73-1.66C15.16 5.98 13.72 5.3 12 5.3c-3.7 0-6.7 3-6.7 6.7s3 6.7 6.7 6.7c3.87 0 6.43-2.72 6.43-6.55 0-.44-.05-.78-.1-1.11H12Z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="2.5" y="5" width="19" height="14" rx="2.2" />
      <path d="M2.5 9.5h19" />
    </svg>
  )
}

// Registers the inline card-fields submit function onto a ref so the outer
// form's single "Pay" button can trigger it after the donation row exists.
function CardFieldsBridge({ submitRef }) {
  const { cardFieldsForm } = usePayPalCardFields()

  useEffect(() => {
    submitRef.current = cardFieldsForm ? () => cardFieldsForm.submit() : null
    return () => {
      submitRef.current = null
    }
  }, [cardFieldsForm, submitRef])

  return null
}

function Notice({ text }) {
  return (
    <p className="rounded-xl px-4 py-3 text-sm text-center" style={{ background: 'var(--surface-2)', color: 'var(--ink-muted)' }}>
      {text}
    </p>
  )
}

function Field({ label, required, ...props }) {
  return (
    <div>
      <label htmlFor={props.id} className="block text-sm font-bold mb-2">
        {label} {required && <span style={{ color: 'var(--gold-bright)' }}>*</span>}
      </label>
      <input
        className="w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none"
        style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}
        required={required}
        {...props}
      />
    </div>
  )
}

export default function DonationForm({
  slug,
  enabledGateways,
  cardEnabled = true,
  paypalEnabled = true,
  bankEnabled = false,
  bankDetails = null,
  applepayEnabled = false,
  googlepayEnabled = false,
  paypalClientId = null,
  stripeCard = false,
  locale,
}) {
  const messages = getMessages(locale)
  const t = messages.form
  const gatewayLabels = t.gateways

  const orderedGateways = GATEWAY_ORDER.filter(
    (g) =>
      enabledGateways.includes(g) &&
      (g !== 'paypal' || paypalEnabled) &&
      (g !== 'stripe' || cardEnabled) &&
      (g !== 'bank' || bankEnabled) &&
      (g !== 'applepay' || applepayEnabled) &&
      (g !== 'googlepay' || googlepayEnabled)
  )

  const [name, setName] = useState('')
  const [anonymous, setAnonymous] = useState(false)
  const [amount, setAmount] = useState(25)
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [gateway, setGateway] = useState(orderedGateways[0])
  // Monthly giving is a PayPal subscription, so it needs PayPal with API credentials.
  const [monthly, setMonthly] = useState(false)

  const [status, setStatus] = useState('idle')
  const [feedback, setFeedback] = useState('')
  // Calm, non-error message (e.g. after the donor cancels), shown instead of the red feedback.
  const [notice, setNotice] = useState('')
  const [paypalCheckout, setPaypalCheckout] = useState(null)
  // Comes with the page itself, so the PayPal script starts loading on first render.
  const cardClientId = paypalClientId

  const invoiceNumberRef = useRef(null)
  const invoiceDetailsRef = useRef(null)
  const cardFieldsSubmitRef = useRef(null)

  // Picks up an unfinished donation: from ?resume= (the reminder email's link)
  // or from this browser. The form is refilled with that invoice's details, so
  // paying now completes it rather than creating a new one.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)

    // Back from Stripe's card page: paid (?stripe=&session_id=) or cancelled (?stripe_cancel=).
    const stripeInvoice = params.get('stripe')
    const stripeCancelled = params.get('stripe_cancel')
    if (stripeInvoice || stripeCancelled) {
      const clean = new URL(window.location.href)
      for (const k of ['stripe', 'session_id', 'stripe_cancel']) clean.searchParams.delete(k)
      window.history.replaceState(null, '', clean.pathname + clean.search + clean.hash)
      setGateway('stripe')
      if (stripeCancelled) {
        markDonationFailed({ invoiceNumber: stripeCancelled, reason: 'cancelled' })
        setNotice(t.cancelled)
        return
      }
      setStatus('loading')
      setNotice(t.confirmingCard)
      confirmStripePayment({ invoiceNumber: stripeInvoice, sessionId: params.get('session_id'), locale })
        .then((res) => {
          setNotice('')
          if (res.error) {
            setStatus('idle')
            setFeedback(res.error)
            return
          }
          forgetPendingInvoice(slug)
          setStatus('done')
          setFeedback(t.thankYouPaid(stripeInvoice))
        })
        .catch(() => {
          setNotice('')
          setStatus('idle')
          setFeedback(messages.errors.paymentUnconfirmed)
        })
      return
    }

    const fromLink = params.get('resume')
    const invoiceNumber = fromLink || readPendingInvoice(slug)
    if (!invoiceNumber) return

    getResumableDonation({ slug, invoiceNumber })
      .then((donation) => {
        if (!donation || !orderedGateways.includes(donation.gateway)) {
          if (!fromLink) forgetPendingInvoice(slug)
          return
        }
        setName(donation.name)
        setAnonymous(donation.anonymous)
        setAmount(donation.amount)
        setMessage(donation.message)
        setGateway(donation.gateway)
        invoiceNumberRef.current = donation.invoiceNumber
        invoiceDetailsRef.current = JSON.stringify({
          name: donation.name,
          anonymous: donation.anonymous,
          amount: donation.amount,
          message: donation.message,
          gateway: donation.gateway,
          email: '',
        })
        setNotice(t.welcomeBack(donation.amount.toFixed(2)))
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const cardScriptOptions = useMemo(() => paypalScriptOptions('cardFields', cardClientId, locale), [cardClientId, locale])

  // Apple Pay / Google Pay are rendered as PayPal's own official button widgets
  // (required by both Apple's and Google's branding rules — a custom button
  // can't trigger their payment sheets).
  const expressScriptOptions = useMemo(() => paypalScriptOptions('express', cardClientId, locale), [cardClientId, locale])

  const buttonsScriptOptions = useMemo(() => paypalScriptOptions('buttons', cardClientId, locale), [cardClientId, locale])

  const subscriptionScriptOptions = useMemo(() => paypalScriptOptions('subscription', cardClientId, locale), [cardClientId, locale])

  const monthlyAvailable = paypalEnabled && enabledGateways.includes('paypal') && Boolean(cardClientId)
  const isMonthly = monthly && monthlyAvailable

  // The PayPal buttons sit right under the form, so the invoice is only created
  // once the donor actually clicks one (in createOrder). Without API credentials
  // (email-only account) the old submit button and redirect flow is used instead.
  const showPaypalButtons = !isMonthly && gateway === 'paypal' && Boolean(cardClientId)

  // Monthly: the invoice and its PayPal subscription are made when the donor
  // clicks PayPal's button; PayPal's window then asks them to approve it.
  const createSubscription = async () => {
    setNotice('')
    const details = JSON.stringify({ name, anonymous, amount, message, gateway: 'paypal', email, monthly: true })
    if (invoiceNumberRef.current && invoiceDetailsRef.current !== details) {
      markDonationFailed({ invoiceNumber: invoiceNumberRef.current, reason: 'cancelled' })
      invoiceNumberRef.current = null
    }
    const res = await startMonthlySubscription({
      invoiceNumber: invoiceNumberRef.current,
      clientId: cardClientId,
      details: { slug, donorName: name, donorEmail: email, isAnonymous: anonymous, amount, message, gateway: 'paypal', locale },
    })
    if (res.invoiceNumber) {
      invoiceNumberRef.current = res.invoiceNumber
      invoiceDetailsRef.current = details
    }
    if (res.error) {
      setFeedback(res.error)
      throw shownError(res.error)
    }
    return res.subscriptionId
  }

  const onApproveSubscription = async (data) => {
    setStatus('loading')
    const res = await confirmMonthlySubscription({
      subscriptionId: data.subscriptionID,
      invoiceNumber: invoiceNumberRef.current,
      locale,
    }).catch(() => ({ error: messages.errors.paymentUnconfirmed }))
    if (res.error) {
      setStatus('idle')
      setFeedback(res.error)
      return
    }
    forgetPendingInvoice(slug)
    setStatus('done')
    setFeedback(t.thankYouMonthly(invoiceNumberRef.current))
  }

  // Runs before the PayPal popup opens: rejecting here keeps it closed while the
  // donor fixes the form, instead of opening and immediately erroring out.
  const onPaypalClick = (data, actions) => {
    setFeedback('')
    setNotice('')
    const validationError = validateDetails()
    if (validationError) {
      setFeedback(validationError)
      return actions.reject()
    }
    return actions.resolve()
  }

  // Called by the PayPal SDK itself once the popup/bridge is already open, so the
  // donation row is created here (not before cardFieldsForm.submit()) to avoid
  // delaying that submit() call past the original click — a delay there is what
  // causes the SDK's "Window closed before response" error. Also used by the
  // Apple Pay / Google Pay buttons, which trigger this directly without ever
  // going through the form's own submit handler.
  const createOrder = async () => {
    setNotice('')

    // A retry after cancelling reuses the same invoice, unless the donor has
    // since changed the amount or other details: then that invoice no longer
    // matches, so it's closed as cancelled and a fresh one is made.
    const details = JSON.stringify({ name, anonymous, amount, message, gateway, email })
    if (invoiceNumberRef.current && invoiceDetailsRef.current !== details) {
      markDonationFailed({ invoiceNumber: invoiceNumberRef.current, reason: 'cancelled' })
      invoiceNumberRef.current = null
    }

    if (!invoiceNumberRef.current) {
      const validationError = validateDetails()
      if (validationError) {
        setFeedback(validationError)
        throw shownError(validationError)
      }
    }

    // The invoice and its PayPal order are made in a single request.
    const res = await startPaypalCheckout({
      invoiceNumber: invoiceNumberRef.current,
      clientId: cardClientId,
      details: { slug, donorName: name, donorEmail: email, isAnonymous: anonymous, amount, message, gateway, locale },
    })
    if (res.invoiceNumber) {
      invoiceNumberRef.current = res.invoiceNumber
      invoiceDetailsRef.current = details
      rememberPendingInvoice(slug, res.invoiceNumber)
    }
    if (res.error) {
      setFeedback(res.error)
      throw shownError(res.error)
    }
    return res.orderId
  }

  // Shared by the card fields (no actions) and the Apple Pay / Google Pay
  // buttons (actions.restart reopens checkout after a declined card).
  const onApprove = async (data, actions) => {
    const res = await capturePaypalOrderAction({
      orderId: data.orderID,
      invoiceNumber: invoiceNumberRef.current,
      canRestart: Boolean(actions?.restart),
      locale,
    })
    if (res.restart) {
      setFeedback(t.methodDeclined)
      return actions.restart()
    }
    if (res.error) {
      setStatus('idle')
      setFeedback(res.error)
      return
    }
    forgetPendingInvoice(slug)
    setStatus('done')
    setFeedback(t.thankYouPaid(invoiceNumberRef.current))
  }

  const onError = (err) => {
    console.error('PayPal checkout error:', err)
    markDonationFailed({ invoiceNumber: invoiceNumberRef.current, reason: 'checkout_error', detail: errorDetail(err) })
    setStatus('idle')
    // The donor already sees the reason for an error this form raised itself.
    if (!err?.shown) setFeedback(t.checkoutFailed)
  }

  const onCancel = () => {
    markDonationFailed({ invoiceNumber: invoiceNumberRef.current, reason: 'cancelled' })
    setStatus('idle')
    setFeedback('')
    setNotice(t.cancelled)
  }

  function validateDetails() {
    if (!anonymous && !name.trim()) return messages.errors.nameRequired
    if (!amount || amount < 1 || amount > 10000) return messages.errors.amountRange
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return messages.errors.emailInvalid
    return null
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setFeedback('')
    setNotice('')

    if (showPaypalButtons || isMonthly) {
      setFeedback(t.usePaypalButton)
      return
    }

    if (EXPRESS_GATEWAYS.includes(gateway)) {
      setFeedback(t.useExpressButton(gatewayLabels[gateway]))
      return
    }

    const validationError = validateDetails()
    if (validationError) {
      setFeedback(validationError)
      return
    }

    if (gateway === 'stripe' && stripeCard) {
      setStatus('loading')
      const details = JSON.stringify({ name, anonymous, amount, message, gateway, email })
      if (invoiceNumberRef.current && invoiceDetailsRef.current !== details) {
        markDonationFailed({ invoiceNumber: invoiceNumberRef.current, reason: 'cancelled' })
        invoiceNumberRef.current = null
      }
      const res = await startStripeCheckout({
        invoiceNumber: invoiceNumberRef.current,
        returnPath: window.location.pathname,
        details: { slug, donorName: name, donorEmail: email, isAnonymous: anonymous, amount, message, gateway, locale },
      }).catch(() => ({ error: t.checkoutFailed }))
      if (res.invoiceNumber) {
        invoiceNumberRef.current = res.invoiceNumber
        invoiceDetailsRef.current = details
        rememberPendingInvoice(slug, res.invoiceNumber)
      }
      if (res.error || !res.url) {
        setStatus('idle')
        setFeedback(res.error || t.checkoutFailed)
        return
      }
      window.location.assign(res.url)
      return
    }

    if (gateway === 'stripe') {
      if (!cardClientId) {
        setFeedback(t.cardNotSetUp)
        return
      }
      if (!cardFieldsSubmitRef.current) {
        setFeedback(t.cardStillLoading)
        return
      }
      setStatus('loading')
      try {
        await cardFieldsSubmitRef.current()
      } catch (err) {
        console.error('Card payment submit failed:', err)
        markDonationFailed({ invoiceNumber: invoiceNumberRef.current, reason: 'checkout_error', detail: errorDetail(err) })
        setStatus('idle')
        setFeedback(t.checkCard)
      }
      return
    }

    setStatus('loading')

    const result = await submitDonation({
      slug,
      donorName: name,
      donorEmail: email,
      isAnonymous: anonymous,
      amount,
      message,
      gateway,
      locale,
    })

    if (result.error) {
      setStatus('idle')
      setFeedback(result.error)
      return
    }

    if (result.redirectUrl) {
      window.location.assign(result.redirectUrl)
      return
    }

    if (result.paypalClientId) {
      setPaypalCheckout({ clientId: result.paypalClientId, invoiceNumber: result.invoiceNumber, amount })
      setStatus('idle')
      return
    }

    setStatus('done')
    setFeedback(t.thankYouRecorded(result.invoiceNumber))
  }

  if (status === 'done') {
    return (
      <div data-donation-done className="d-card rounded-2xl border p-8 text-center" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
        <p className="text-lg font-semibold" style={{ color: 'var(--heading)', fontFamily: 'var(--font-display)' }}>{t.godBless}</p>
        <p className="mt-2 text-sm" style={{ color: 'var(--ink-muted)' }}>{feedback}</p>

        {!isMonthly && gateway === 'bank' && bankDetails && (
          <div className="mt-6 rounded-xl border p-5 text-left space-y-2" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
            <p className="text-sm font-bold mb-1">{t.bankTitle}</p>
            {bankDetails.account_name && <p className="text-sm"><span style={{ color: 'var(--ink-muted)' }}>{t.bankFields.account_name}:</span> {bankDetails.account_name}</p>}
            {bankDetails.bank_name && <p className="text-sm"><span style={{ color: 'var(--ink-muted)' }}>{t.bankFields.bank_name}:</span> {bankDetails.bank_name}</p>}
            {bankDetails.account_number && <p className="text-sm"><span style={{ color: 'var(--ink-muted)' }}>{t.bankFields.account_number}:</span> {bankDetails.account_number}</p>}
            {bankDetails.iban && <p className="text-sm"><span style={{ color: 'var(--ink-muted)' }}>{t.bankFields.iban}:</span> {bankDetails.iban}</p>}
            {bankDetails.swift && <p className="text-sm"><span style={{ color: 'var(--ink-muted)' }}>{t.bankFields.swift}:</span> {bankDetails.swift}</p>}
          </div>
        )}
      </div>
    )
  }

  if (paypalCheckout) {
    const createPaypalButtonOrder = async () => {
      setNotice('')
      const res = await createPaypalOrderAction({ invoiceNumber: paypalCheckout.invoiceNumber, clientId: paypalCheckout.clientId, locale })
      if (res.error) {
        setFeedback(res.error)
        throw shownError(res.error)
      }
      return res.orderId
    }

    const onApprovePaypalButton = async (data, actions) => {
      const res = await capturePaypalOrderAction({
        orderId: data.orderID,
        invoiceNumber: paypalCheckout.invoiceNumber,
        canRestart: true,
        locale,
      })
      if (res.restart) {
        setFeedback(t.methodDeclined)
        return actions.restart()
      }
      if (res.error) {
        setFeedback(res.error)
        return
      }
      setStatus('done')
      setFeedback(t.thankYouPaid(paypalCheckout.invoiceNumber))
    }

    // Back to the form with everything the donor typed still filled in. This
    // invoice is closed as cancelled; submitting again creates a fresh one.
    const backToForm = () => {
      markDonationFailed({ invoiceNumber: paypalCheckout.invoiceNumber, reason: 'cancelled' })
      setPaypalCheckout(null)
      setFeedback('')
      setNotice('')
    }

    return (
      <div className="d-card rounded-2xl border p-8 space-y-4" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
        <button
          type="button"
          onClick={backToForm}
          className="text-sm font-medium hover:underline"
          style={{ color: 'var(--ink-muted)' }}
        >
          {t.changeAmount}
        </button>
        <h2 className="text-2xl font-bold text-center" style={{ fontFamily: 'var(--font-display)', color: 'var(--heading)', textWrap: 'balance' }}>
          {t.chooseWay}
        </h2>
        <p className="text-base font-bold text-center" style={{ fontFamily: 'var(--font-display)', color: 'var(--heading)' }}>
          {t.sowSeed}
        </p>
        <div className="flex justify-center" aria-hidden="true">
          <svg className="animate-bounce" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="var(--gold-bright)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 4v15M5 12l7 7 7-7" />
          </svg>
        </div>
        <p className="text-center text-sm" style={{ color: 'var(--ink-muted)' }}>
          {t.invoiceLine(Number(paypalCheckout.amount).toFixed(2), paypalCheckout.invoiceNumber)}
        </p>

        {notice && <Notice text={notice} />}
        {feedback && <p className="text-sm text-red-600 text-center">{feedback}</p>}

        <PayPalScriptProvider options={paypalScriptOptions('buttons', paypalCheckout.clientId, locale)}>
          <PayPalButtons
            style={{ layout: 'vertical', height: 55 }}
            createOrder={createPaypalButtonOrder}
            onApprove={onApprovePaypalButton}
            onCancel={() => {
              markDonationFailed({ invoiceNumber: paypalCheckout.invoiceNumber, reason: 'cancelled' })
              setFeedback('')
              setNotice(t.cancelled)
            }}
            onError={(err) => {
              markDonationFailed({ invoiceNumber: paypalCheckout.invoiceNumber, reason: 'checkout_error', detail: errorDetail(err) })
              if (!err?.shown) setFeedback(t.checkoutFailed)
            }}
          />
        </PayPalScriptProvider>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="d-card rounded-2xl border p-8 space-y-6" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>

      <Field id="donor-name" label={t.name} required autoComplete="name" maxLength={LIMITS.name} value={name} disabled={anonymous} onChange={(e) => setName(e.target.value)} placeholder={anonymous ? t.nameHidden : t.namePlaceholder} />

      <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
        <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
        {t.anonymous}
      </label>

      <div>
        <Field id="donor-email" label={t.email} type="email" inputMode="email" autoComplete="email" maxLength={LIMITS.email} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        <p className="mt-1.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
          {t.emailHint}
        </p>
      </div>

      {monthlyAvailable && (
        <div className="d-freq" role="group" aria-label={`${t.oneTime} / ${t.monthly}`}>
          <button type="button" aria-pressed={!monthly} onClick={() => setMonthly(false)}>
            {t.oneTime}
          </button>
          <button type="button" aria-pressed={monthly} onClick={() => setMonthly(true)}>
            ♥ {t.monthly}
          </button>
        </div>
      )}

      <div>
        <label className="block text-lg font-bold mb-3 text-center" style={{ fontFamily: 'var(--font-display)', color: 'var(--heading)' }}>
          {t.chooseAmount}
        </label>
        <div className="grid grid-cols-4 gap-3 max-[420px]:grid-cols-3 max-[420px]:gap-2">
          {PRESET_AMOUNTS.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAmount(a)}
              aria-pressed={amount === a}
              className={`d-amount aspect-square rounded-full flex flex-col items-center justify-center text-xl font-bold tabular-nums max-[420px]:text-lg ${amount === a ? 'd-amount-selected' : ''}`}
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <span>
                <span className="d-amount-currency">$</span>
                {a.toLocaleString('en-US')}
              </span>
              {t.amountTags?.[a] && <span className="d-amount-tag">{t.amountTags[a]}</span>}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="amount-input" className="block text-sm font-bold mb-2">
          {t.amount} <span style={{ color: 'var(--gold-bright)' }}>*</span>
        </label>
        <input
          id="amount-input"
          type="number"
          min="1"
          max="10000"
          step="0.01"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-full rounded-lg border px-3 py-3 text-center text-2xl font-bold tabular-nums focus:outline-none"
          style={{ borderColor: 'var(--border)', background: 'var(--surface-2)', fontFamily: 'var(--font-display)' }}
        />
        <p className="mt-2 text-center text-xs" style={{ color: 'var(--ink-muted)' }}>{t.amountRange}</p>
      </div>

      <div>
        <label htmlFor="message" className="block text-sm font-bold mb-2">{t.message}</label>
        <textarea
          id="message"
          rows={3}
          maxLength={LIMITS.message}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={t.messagePlaceholder}
          className="w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none"
          style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}
        />
      </div>

      {/* With PayPal as the only option there's nothing to choose: its buttons below are enough. */}
      {!isMonthly && !(orderedGateways.length === 1 && orderedGateways[0] === 'paypal') && (
      <div>
        <label className="block text-sm font-bold mb-2">{t.paymentMethod}</label>
        <div className="rounded-xl border divide-y overflow-hidden" style={{ borderColor: 'var(--border)' }}>
          {orderedGateways.map((g) => (
            <label
              key={g}
              className={`d-gateway flex items-center gap-4 px-6 py-5 text-base cursor-pointer ${gateway === g ? 'd-gateway-selected' : ''}`}
              style={{ borderColor: 'var(--border)' }}
            >
              <input
                type="radio"
                name="gateway"
                checked={gateway === g}
                onChange={() => setGateway(g)}
                style={{ accentColor: 'var(--gold)', width: 20, height: 20 }}
              />
              <span className="scale-125 origin-left">
                <GatewayIcon gateway={g} />
              </span>
              <span className="font-bold text-lg">{gatewayLabels[g]}</span>
            </label>
          ))}
        </div>
      </div>
      )}

      {!isMonthly && gateway === 'stripe' && (
        <div className="border-t pt-6 space-y-3" style={{ borderColor: 'var(--border)' }}>
          <label className="block text-sm font-bold">
            {t.cardDetails} <span style={{ color: 'var(--gold-bright)' }}>*</span>
          </label>
          {stripeCard ? (
            <p className="text-sm" style={{ color: 'var(--ink-muted)' }}>{t.stripeNote}</p>
          ) : cardClientId ? (
            <PayPalScriptProvider options={cardScriptOptions}>
              <PayPalCardFieldsProvider createOrder={createOrder} onApprove={onApprove} onError={onError}>
                <PayPalCardFieldsForm />
                <CardFieldsBridge submitRef={cardFieldsSubmitRef} />
              </PayPalCardFieldsProvider>
            </PayPalScriptProvider>
          ) : (
            <p className="text-sm" style={{ color: 'var(--ink-muted)' }}>{t.loadingCard}</p>
          )}
        </div>
      )}

      {!isMonthly && EXPRESS_GATEWAYS.includes(gateway) && (
        <div className="border-t pt-6 space-y-3" style={{ borderColor: 'var(--border)' }}>
          <label className="block text-sm font-bold">{t.completeWith(gatewayLabels[gateway])}</label>
          {cardClientId ? (
            <PayPalScriptProvider options={expressScriptOptions}>
              <PayPalButtons
                fundingSource={gateway}
                style={{ layout: 'vertical', height: 45 }}
                createOrder={createOrder}
                onApprove={onApprove}
                onCancel={onCancel}
                onError={onError}
              />
            </PayPalScriptProvider>
          ) : (
            <p className="text-sm" style={{ color: 'var(--ink-muted)' }}>{t.loading(gatewayLabels[gateway])}</p>
          )}
        </div>
      )}

      {notice && <Notice text={notice} />}
      {feedback && <p className="text-sm text-red-600">{feedback}</p>}

      {showPaypalButtons && (
        <div className="space-y-3">
          <p className="text-base font-bold text-center" style={{ fontFamily: 'var(--font-display)', color: 'var(--heading)' }}>
            {t.sowSeed}
          </p>
          <div className="flex justify-center" aria-hidden="true">
            <svg className="animate-bounce" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="var(--gold-bright)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 4v15M5 12l7 7 7-7" />
            </svg>
          </div>
          <PayPalScriptProvider options={buttonsScriptOptions}>
            <PayPalButtons
              style={{ layout: 'vertical', height: 55 }}
              onClick={onPaypalClick}
              createOrder={createOrder}
              onApprove={onApprove}
              onCancel={onCancel}
              onError={onError}
            />
          </PayPalScriptProvider>
        </div>
      )}

      {isMonthly && (
        <div className="space-y-3">
          <p className="rounded-xl px-4 py-3 text-sm text-center" style={{ background: 'var(--surface-2)', color: 'var(--ink-muted)' }}>
            {Number(amount) >= 1 ? t.monthlyNote(Number(amount).toFixed(2)) : t.monthlyNeedsPaypal}
          </p>
          <p className="text-base font-bold text-center" style={{ fontFamily: 'var(--font-display)', color: 'var(--heading)' }}>
            {t.sowSeed}
          </p>
          <div className="flex justify-center" aria-hidden="true">
            <svg className="animate-bounce" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="var(--gold-bright)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 4v15M5 12l7 7 7-7" />
            </svg>
          </div>
          <PayPalScriptProvider options={subscriptionScriptOptions}>
            <PayPalButtons
              style={{ layout: 'vertical', height: 55, label: 'subscribe' }}
              onClick={onPaypalClick}
              createSubscription={createSubscription}
              onApprove={onApproveSubscription}
              onCancel={onCancel}
              onError={onError}
            />
          </PayPalScriptProvider>
        </div>
      )}

      {!isMonthly && !EXPRESS_GATEWAYS.includes(gateway) && !showPaypalButtons && (
        <button
          type="submit"
          disabled={status === 'loading'}
          className="d-btn-gold d-btn-shine w-full rounded-full py-4 text-xl font-black tracking-wide disabled:opacity-60"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          {status === 'loading' ? t.processing : gateway === 'stripe' ? t.pay : gateway === 'paypal' ? t.continueToPaypal : t.donateNow}
        </button>
      )}
    </form>
  )
}
