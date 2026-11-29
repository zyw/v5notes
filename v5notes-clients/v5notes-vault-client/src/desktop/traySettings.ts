import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  applyAppearance,
  loadAppearancePrefs,
  saveAppearancePrefs,
  type AppearancePrefs,
  type ColorMode,
} from '../appearance/themes'

export interface ColorModeHost {
  setColorMode(mode: ColorMode): Promise<void>
}

export function isValidColorMode(value: unknown): value is ColorMode {
  return value === 'system' || value === 'light' || value === 'dark'
}

export async function isAutostartSupported(): Promise<boolean> {
  if (!isTauri()) return false
  return invoke<boolean>('autostart_is_supported')
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauri()) return false
  return invoke<boolean>('autostart_is_enabled')
}

export async function setAutostartEnabled(enabled: boolean): Promise<void> {
  if (!isTauri()) return
  await invoke('set_autostart_enabled', { enabled })
}

export async function syncTrayColorMode(mode: ColorMode): Promise<void> {
  if (!isTauri()) return
  await invoke('sync_tray_color_mode', { mode }).catch(() => {})
}

export async function applyColorModeChange(
  mode: ColorMode,
  themeHost?: ColorModeHost | null,
): Promise<AppearancePrefs> {
  if (themeHost) {
    await themeHost.setColorMode(mode)
    return loadAppearancePrefs()
  }
  const next: AppearancePrefs = { ...loadAppearancePrefs(), colorMode: mode }
  saveAppearancePrefs(next)
  applyAppearance(next)
  return next
}
