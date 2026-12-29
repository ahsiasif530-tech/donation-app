import { adminClientOrResponse } from '@/lib/adminGuard'
import { readPaymentSettings } from '@/lib/paymentSettings'
import { checkPaypalAccounts } from '@/lib/paypalHealth'

export const dynamic = 'force-dynamic'

// Admin only: whether each PayPal account can take donations (green/red).
// ?active=1 checks only the account taking donations now; ?fresh=1 skips the
// 10-minute reuse of earlier results. Reads the settings, never changes them.
export async function GET(request) {
  const { response } = await adminClientOrResponse()
  if (response) return response

  const params = new URL(request.url).searchParams
  const paymentSettings = await readPaymentSettings()
  const result = await checkPaypalAccounts(paymentSettings?.paypal, {
    onlyActive: params.get('active') === '1',
    fresh: params.get('fresh') === '1',
  })
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
}
