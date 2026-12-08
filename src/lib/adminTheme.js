// The admin's Light / Dark look, kept in this browser. The root layout's
// small script applies it before the page paints, so there's no flash.
export const ADMIN_THEME_KEY = 'admin-theme'

export const ADMIN_THEME_SCRIPT = `try{if(localStorage.getItem('${ADMIN_THEME_KEY}')==='light')document.documentElement.dataset.adminTheme='light'}catch(e){}`

export function readAdminTheme() {
  if (typeof document === 'undefined') return 'dark'
  return document.documentElement.dataset.adminTheme === 'light' ? 'light' : 'dark'
}

export function applyAdminTheme(theme) {
  const root = document.documentElement
  if (theme === 'light') root.dataset.adminTheme = 'light'
  else delete root.dataset.adminTheme
  try {
    localStorage.setItem(ADMIN_THEME_KEY, theme)
  } catch {}
  window.dispatchEvent(new CustomEvent('admin-theme', { detail: theme }))
}
