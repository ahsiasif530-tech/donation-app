import { notFound } from 'next/navigation'
import Image from 'next/image'
import { preconnect, preload } from 'react-dom'
import { createPublicClient } from '@/lib/supabase/public'
import { createAdminClient } from '@/lib/supabase/admin'
import DonationForm from '@/components/DonationForm'
import { getActivePaypalAccount } from '@/lib/paypalAccounts'
import { stripeSettings } from '@/lib/stripe'
import RecentDonors from '@/components/RecentDonors'
import PageViewTracker from '@/components/PageViewTracker'
import OpenInBrowser from '@/components/OpenInBrowser'
import HymnPlayer from '@/components/HymnPlayer'
import { getMessages } from '@/lib/i18n'
import { paypalScriptOptions, paypalSdkUrl } from '@/lib/paypalScript'

// Donation pages are cached and served instantly, rebuilt in the background at
// most once a minute. A completed donation or a settings change refreshes them
// right away (revalidatePath in the donate and settings actions).
export const revalidate = 60

const RECENT_DONORS_SHOWN = 7

// Pages that offer the soft hymn button (being tried on one page first).
const HYMN_PAGES = new Set(['blesshand-4', 'royal-grace'])

// No pages are built ahead of time; each one is cached on its first visit.
export async function generateStaticParams() {
  return []
}

// PGRST116: .single() found no row, which is the one error that means the page
// doesn't exist.
const NO_ROW = 'PGRST116'

// A database hiccup (timeout, busy server) must never look like a missing page:
// a 404 rendered here is cached, so everyone would see it until the next
// rebuild. Such a read is tried once more, then thrown, which keeps the last
// good copy of the page being served.
async function readOrThrow(query) {
  let result = await query()
  if (result.error && result.error.code !== NO_ROW) result = await query()
  if (result.error && result.error.code !== NO_ROW) {
    throw new Error(`Donation page read failed: ${result.error.code || ''} ${result.error.message}`)
  }
  return result
}

export default async function DonatePage({ params }) {
  const { slug } = await params
  const supabase = createPublicClient()

  // Opens the connection to PayPal while the donor is still filling in the form.
  preconnect('https://www.paypal.com')
  preconnect('https://www.paypalobjects.com')

  const [{ data: page }, { data: settings }] = await Promise.all([
    readOrThrow(() =>
      supabase
        .from('pages')
        // All columns, so a page still opens (in English) on a database that
        // doesn't have the locale column yet.
        .select('*')
        .eq('slug', slug)
        .single()
    ),
    readOrThrow(() => createAdminClient().from('settings').select('payment_settings').eq('id', 'global').single()),
  ])

  if (!page) notFound()
  const t = getMessages(page.locale)

  const cardEnabled = settings?.payment_settings?.card?.enabled ?? true
  const paypalEnabled = settings?.payment_settings?.paypal?.enabled ?? true
  const bankEnabled = settings?.payment_settings?.bank?.enabled ?? false
  const bankDetails = settings?.payment_settings?.bank || null
  const applepayEnabled = settings?.payment_settings?.applepay?.enabled ?? false
  const googlepayEnabled = settings?.payment_settings?.googlepay?.enabled ?? false
  // Card through Stripe Checkout instead of PayPal's card fields (only a yes/no
  // goes to the browser, never the key).
  const stripeCard = !!stripeSettings(settings?.payment_settings)
  // Only the public client id goes to the browser. Rendered with the page (which
  // a settings change refreshes), so the PayPal script needn't wait on a request for it.
  const paypalClientId = getActivePaypalAccount(settings?.payment_settings?.paypal)?.client_id || null

  // PayPal is the first payment option, so its buttons load as soon as the
  // form appears. Preloading the same script from the page's HTML starts that
  // download alongside the page's own JavaScript instead of after it.
  if (paypalClientId && paypalEnabled && page.enabled_gateways.includes('paypal')) {
    preload(paypalSdkUrl(paypalScriptOptions('buttons', paypalClientId, page.locale)), { as: 'script' })
  }

  const { data: allDonors } = await readOrThrow(() =>
    supabase
      .from('public_donor_wall')
      .select('id, display_name, amount, currency, message, created_at')
      .eq('page_id', page.id)
      .limit(500)
  )

  // Every donor is read for the Top Donors totals, but only the few Recent
  // Donors shows are sent to the browser, so the page doesn't grow with them.
  const donors = (allDonors || []).slice(0, RECENT_DONORS_SHOWN).map((d) => ({
    id: d.id,
    display_name: d.display_name === 'Anonymous' ? t.anonymous : d.display_name,
    amount: d.amount,
    message: d.message,
    dateLabel: new Date(d.created_at).toLocaleDateString(t.dateLocale),
  }))

  const donorTotals = new Map()
  for (const d of allDonors || []) {
    if (d.display_name === 'Anonymous') continue
    const entry = donorTotals.get(d.display_name) || { name: d.display_name, total: 0, count: 0 }
    entry.total += Number(d.amount)
    entry.count += 1
    donorTotals.set(d.display_name, entry)
  }
  const topDonors = [...donorTotals.values()].sort((a, b) => b.total - a.total).slice(0, 3)

  return (
    <main lang={t.htmlLang} className={`theme-${page.theme || 'classic'} min-h-screen`}>
    <PageViewTracker slug={slug} />
    <OpenInBrowser locale={page.locale} />
    {HYMN_PAGES.has(slug) && <HymnPlayer />}
    <div className="mx-auto max-w-[600px] px-5 py-14 flex flex-col gap-7">
      {/* Banner themes (theme name starting "banner-") open with a wide
          picture carrying the title; every other theme with the small framed
          portrait. */}
      {page.theme?.startsWith('banner-') ? (
        <div className="d-banner">
          <div className="d-banner-image">
            {page.hero_image_url && (
              <Image
                src={page.hero_image_url}
                alt=""
                fill
                sizes="(max-width: 640px) 100vw, 600px"
                quality={75}
                loading="eager"
                fetchPriority="high"
                className="object-cover"
              />
            )}
          </div>
          <div className="d-banner-text">
            <h1 className="text-4xl font-bold" style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}>
              {page.title}
            </h1>
            <p className="text-[15px] leading-relaxed font-medium max-w-[440px]">{page.subtitle}</p>
          </div>
        </div>
      ) : (
      <div className="flex flex-col items-center text-center gap-4">
        <div className="halo">
          <div
            className="relative w-full h-full rounded-full overflow-hidden border"
            style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}
          >
            {page.hero_image_url && (
              <Image src={page.hero_image_url} alt="" fill sizes="112px" quality={95} loading="eager" fetchPriority="high" className="object-cover" />
            )}
          </div>
        </div>
        <h1
          className="text-4xl font-bold"
          style={{ fontFamily: 'var(--font-display)', color: 'var(--heading)', textWrap: 'balance' }}
        >
          {page.title}
        </h1>
        <p className="text-[15px] leading-relaxed font-medium max-w-[440px]" style={{ color: 'var(--ink-muted)' }}>
          {page.subtitle}
        </p>
      </div>
      )}

      <DonationForm
        slug={slug}
        enabledGateways={page.enabled_gateways}
        cardEnabled={cardEnabled}
        paypalEnabled={paypalEnabled}
        bankEnabled={bankEnabled}
        bankDetails={bankDetails}
        applepayEnabled={applepayEnabled}
        googlepayEnabled={googlepayEnabled}
        paypalClientId={paypalClientId}
        stripeCard={stripeCard}
        locale={page.locale}
      />

      <div className="flex flex-col items-center gap-3 pt-1">
        <div className="flex items-center gap-2 text-sm font-bold">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--gold-bright)" strokeWidth="1.8">
            <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3Z" />
          </svg>
          {t.page.secure}
        </div>
        <div className="flex gap-2 flex-wrap justify-center">
          {t.page.badges.map((label) => (
            <span
              key={label}
              className="flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold"
              style={{ background: 'var(--success-bg)', color: 'var(--success-text)' }}
            >
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4">
                <path d="M4 12l5 5L20 6" />
              </svg>
              {label}
            </span>
          ))}
        </div>
      </div>

      {topDonors.length > 0 && (
        <div className="d-card rounded-2xl border p-7" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
          <h2 className="text-xl font-bold text-center mb-5" style={{ fontFamily: 'var(--font-display)', color: 'var(--heading)' }}>
            {t.page.topDonors}
          </h2>
          <div className="flex flex-col gap-3">
            {topDonors.map((d, i) => (
              <div
                key={d.name}
                className="flex items-center gap-3.5 rounded-xl px-4 py-3"
                style={{ background: i === 0 ? 'var(--gold-soft)' : 'var(--surface-2)' }}
              >
                <div
                  className="w-9 h-9 rounded-full flex items-center justify-center font-bold text-sm shrink-0"
                  style={i === 0 ? { background: 'var(--gold-gradient)', color: '#fff' } : { background: 'var(--border)', color: 'var(--ink-muted)' }}
                >
                  {i + 1}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm truncate">{d.name}</p>
                  <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>{t.page.gifts(d.count)}</p>
                </div>
                <p className="font-bold tabular-nums shrink-0" style={{ fontFamily: 'var(--font-display)', color: 'var(--heading)' }}>
                  ${d.total.toFixed(2)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="d-card rounded-2xl border p-7" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
        <div className="flex flex-col items-center gap-1 mb-5">
          <h2 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)', color: 'var(--heading)' }}>
            {t.page.recentDonors}
          </h2>
        </div>
        <RecentDonors donors={donors} emptyText={t.page.noDonors} />
      </div>

      <nav className="flex justify-center gap-5 text-sm font-semibold" style={{ color: 'var(--ink-muted)' }}>
        {/* A full page load on purpose: on a page's own address "/" is routed
            by host at the edge (next.config.mjs), which client-side navigation skips. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/">{t.page.links.about}</a>
        <a href="/contact">{t.page.links.contact}</a>
        <a href="/privacy">{t.page.links.privacy}</a>
      </nav>
    </div>
    </main>
  )
}
