'use client'

import useAdminTheme from './useAdminTheme'

const OPTIONS = [
  { key: 'light', label: 'Light', note: 'Bright and clean', bg: '#F7F5F0', card: '#FFFFFF', line: '#E6E1D6', gold: '#B8901F' },
  { key: 'dark', label: 'Dark', note: 'Calm, with the live sky', bg: '#0F1115', card: '#1B1F27', line: '#2C313C', gold: '#D4AF37' },
]

// Light / Dark picker with a small picture of each look.
export default function ThemeChoice() {
  const [theme, setTheme] = useAdminTheme()
  return (
    <section className="a-card p-5 sm:p-6">
      <h2 className="font-bold" style={{ color: 'var(--a-text)' }}>Appearance</h2>
      <p className="text-xs mt-1" style={{ color: 'var(--a-text-muted)' }}>Saved on this device. The sun/moon button in the top bar switches it too.</p>
      <div className="mt-4 grid grid-cols-2 gap-3" role="radiogroup" aria-label="Admin look">
        {OPTIONS.map((o) => {
          const on = theme === o.key
          return (
            <button
              key={o.key}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setTheme(o.key)}
              className="rounded-2xl border p-2.5 text-left transition-transform hover:-translate-y-0.5"
              style={{ borderColor: on ? 'var(--a-accent)' : 'var(--a-border)', boxShadow: on ? '0 0 0 1px var(--a-accent)' : 'none', background: 'var(--a-surface-2)' }}
            >
              <div className="rounded-xl p-2.5 space-y-1.5" style={{ background: o.bg, border: `1px solid ${o.line}` }} aria-hidden="true">
                <div className="h-2 w-10 rounded-full" style={{ background: o.gold }} />
                <div className="grid grid-cols-2 gap-1.5">
                  <div className="h-8 rounded-md" style={{ background: o.card, border: `1px solid ${o.line}` }} />
                  <div className="h-8 rounded-md" style={{ background: o.card, border: `1px solid ${o.line}` }} />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 mt-2.5 px-1">
                <div>
                  <p className="text-sm font-bold" style={{ color: 'var(--a-text)' }}>{o.label}</p>
                  <p className="text-[11px]" style={{ color: 'var(--a-text-muted)' }}>{o.note}</p>
                </div>
                <span className="w-4 h-4 rounded-full border-2 flex items-center justify-center" style={{ borderColor: on ? 'var(--a-accent)' : 'var(--a-border)' }}>
                  {on && <span className="w-2 h-2 rounded-full" style={{ background: 'var(--a-accent)' }} />}
                </span>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
