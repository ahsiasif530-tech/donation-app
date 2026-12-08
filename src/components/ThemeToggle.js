'use client'

import useAdminTheme from './useAdminTheme'

// Sun / moon button in the admin top bar.
export default function ThemeToggle() {
  const [theme, setTheme] = useAdminTheme()
  const light = theme === 'light'
  return (
    <button
      type="button"
      onClick={() => setTheme(light ? 'dark' : 'light')}
      className="inline-flex items-center justify-center rounded-lg transition-colors hover:opacity-80"
      style={{ width: 34, height: 34, background: 'var(--a-surface-2)', border: '1px solid var(--a-border)', color: 'var(--a-accent-strong)' }}
      title={light ? 'Switch to dark' : 'Switch to light'}
      aria-label={light ? 'Switch to dark look' : 'Switch to light look'}
    >
      {light ? (
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
      )}
    </button>
  )
}
