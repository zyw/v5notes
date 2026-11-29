export const CREATE_WELCOME_NOTE_STORAGE_KEY = 'v5notes.vault.createWelcomeNote.v1'

export function loadCreateWelcomeNotePref(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true
    return localStorage.getItem(CREATE_WELCOME_NOTE_STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

export function saveCreateWelcomeNotePref(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(CREATE_WELCOME_NOTE_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    /* ignore */
  }
}
