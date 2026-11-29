// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APPEARANCE_STORAGE_KEY,
  loadAppearancePrefs,
  saveAppearancePrefs,
} from '../appearance/themes'
import {
  applyColorModeChange,
  getAutostartEnabled,
  isAutostartSupported,
  isValidColorMode,
  setAutostartEnabled,
  syncTrayColorMode,
} from './traySettings'

describe('traySettings', () => {
  beforeEach(() => {
    localStorage.clear()
    delete document.documentElement.dataset.theme
    delete document.documentElement.dataset.colorMode
    delete document.documentElement.dataset.colorPreference
  })

  it('validates supported color modes', () => {
    expect(isValidColorMode('system')).toBe(true)
    expect(isValidColorMode('light')).toBe(true)
    expect(isValidColorMode('dark')).toBe(true)
    expect(isValidColorMode('auto')).toBe(false)
    expect(isValidColorMode('')).toBe(false)
    expect(isValidColorMode(null)).toBe(false)
    expect(isValidColorMode(123)).toBe(false)
  })

  it('returns safe fallbacks outside Tauri', async () => {
    await expect(isAutostartSupported()).resolves.toBe(false)
    await expect(getAutostartEnabled()).resolves.toBe(false)
    await expect(setAutostartEnabled(true)).resolves.toBeUndefined()
    await expect(syncTrayColorMode('dark')).resolves.toBeUndefined()
  })

  it('applies color mode locally when no themeHost is present', async () => {
    saveAppearancePrefs({ schemaVersion: 1, theme: 'forest-ink', colorMode: 'light' })

    const updated = await applyColorModeChange('dark')

    expect(updated).toEqual({ schemaVersion: 1, theme: 'forest-ink', colorMode: 'dark' })
    expect(loadAppearancePrefs().colorMode).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('forest-ink')
    expect(document.documentElement.dataset.colorMode).toBe('dark')
    expect(document.documentElement.dataset.colorPreference).toBe('dark')
    expect(JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY)!).colorMode).toBe('dark')
  })

  it('delegates to themeHost when provided', async () => {
    const setColorMode = vi.fn(async (mode: 'system' | 'light' | 'dark') => {
      saveAppearancePrefs({ schemaVersion: 1, theme: 'default', colorMode: mode })
    })

    const updated = await applyColorModeChange('light', { setColorMode })

    expect(setColorMode).toHaveBeenCalledWith('light')
    expect(updated.colorMode).toBe('light')
  })
})
