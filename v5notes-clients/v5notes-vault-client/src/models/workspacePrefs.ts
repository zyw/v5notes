export const DEFAULT_OUTLINE_OPEN_STORAGE_KEY = 'v5notes.vault.defaultOutlineOpen.v1'
export const DEFAULT_OUTLINE_OPEN_EVENT = 'v5notes:default-outline-open-changed'

export function loadDefaultOutlineOpenPref(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true
    return localStorage.getItem(DEFAULT_OUTLINE_OPEN_STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

export function saveDefaultOutlineOpenPref(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DEFAULT_OUTLINE_OPEN_STORAGE_KEY, enabled ? 'true' : 'false')
    }
  } catch {
    /* ignore */
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(DEFAULT_OUTLINE_OPEN_EVENT, { detail: enabled }))
  }
}
