import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { readWebhookState, verifySignature, completeFromSession } from '@/lib/stripe'

// Stripe calls this when a card donation is paid, so it is recorded even if
// the donor closes the page before coming back from Stripe.
export async function POST(request) {
  const body = await request.text()
  const supabase = createAdminClient()
  const state = await readWebhookState(supabase)
  if (!verifySignature(body, request.headers.get('stripe-signature'), state?.secret)) {
    return NextResponse.json({ error: 'bad signature' }, { status: 400 })
  }

  let event
  try {
    event = JSON.parse(body)
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 })
  }

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    try {
      const result = await completeFromSession(supabase, event.data?.object)
      if (result.justCompleted) revalidatePath('/donate/[slug]', 'page')
    } catch (err) {
      console.error('Stripe webhook could not record', event.id, err?.message || err)
      return NextResponse.json({ error: 'not recorded' }, { status: 500 })
    }
  }
  return NextResponse.json({ received: true })
}
