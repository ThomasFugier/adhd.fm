export const themeStorageKey = 'adhdfm-theme'

export const restoreTheme = `try {
  if (localStorage.getItem('${themeStorageKey}') === 'dark') document.documentElement.dataset.theme = 'dark'
} catch {}`
