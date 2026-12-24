import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'sharply-theme'

// index.html sets the class before first paint so there is no flash; this
// reads back whatever it chose (the saved theme, else the system's).
export function currentTheme(): Theme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('light', theme === 'light')
  // Keep the native title bar in step with the app.
  if (isTauri()) void getCurrentWindow().setTheme(theme).catch(() => {})
}

export function saveTheme(theme: Theme): void {
  localStorage.setItem(STORAGE_KEY, theme)
}
