'use client'

import { Moon, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { themeStorageKey } from '../lib/theme'

const themeChanged = 'adhdfm-theme-change'
const isDark = () => document.documentElement.dataset.theme === 'dark'

function applyTheme(dark: boolean) {
  if (dark) document.documentElement.dataset.theme = 'dark'
  else delete document.documentElement.dataset.theme
}

function subscribe(onChange: () => void) {
  function syncFromStorage(event: StorageEvent) {
    if (event.key !== themeStorageKey && event.key !== null) return
    applyTheme(event.newValue === 'dark')
    onChange()
  }
  window.addEventListener(themeChanged, onChange)
  window.addEventListener('storage', syncFromStorage)
  return () => {
    window.removeEventListener(themeChanged, onChange)
    window.removeEventListener('storage', syncFromStorage)
  }
}

export function ThemeSwitch() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false)

  function toggle() {
    const next = !isDark()
    applyTheme(next)
    try { localStorage.setItem(themeStorageKey, next ? 'dark' : 'light') } catch {}
    window.dispatchEvent(new Event(themeChanged))
  }

  return <button className="theme-switch" type="button" aria-label="Dark mode" aria-pressed={dark} title="Dark mode" onClick={toggle}>
    <Moon className="theme-moon" size={17} aria-hidden="true" />
    <Sun className="theme-sun" size={18} aria-hidden="true" />
  </button>
}
