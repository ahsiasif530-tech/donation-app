'use client'

import { useEffect, useState } from 'react'
import { readAdminTheme, applyAdminTheme } from '@/lib/adminTheme'

// The current admin look, kept in step across every switch on the page.
export default function useAdminTheme() {
  const [theme, setTheme] = useState('dark')
  useEffect(() => {
    setTheme(readAdminTheme())
    const onChange = (e) => setTheme(e.detail)
    window.addEventListener('admin-theme', onChange)
    return () => window.removeEventListener('admin-theme', onChange)
  }, [])
  return [theme, applyAdminTheme]
}
