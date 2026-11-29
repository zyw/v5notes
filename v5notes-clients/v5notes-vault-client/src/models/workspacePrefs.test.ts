// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_OUTLINE_OPEN_EVENT,
  DEFAULT_OUTLINE_OPEN_STORAGE_KEY,
  loadDefaultOutlineOpenPref,
  saveDefaultOutlineOpenPref,
} from './workspacePrefs'

describe('workspacePrefs', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('defaults outline open preference to true and persists updates', () => {
    expect(loadDefaultOutlineOpenPref()).toBe(true)

    saveDefaultOutlineOpenPref(false)
    expect(localStorage.getItem(DEFAULT_OUTLINE_OPEN_STORAGE_KEY)).toBe('false')
    expect(loadDefaultOutlineOpenPref()).toBe(false)

    saveDefaultOutlineOpenPref(true)
    expect(localStorage.getItem(DEFAULT_OUTLINE_OPEN_STORAGE_KEY)).toBe('true')
    expect(loadDefaultOutlineOpenPref()).toBe(true)
  })

  it('dispatches a change event when saving default outline preference', () => {
    const handler = vi.fn()
    window.addEventListener(DEFAULT_OUTLINE_OPEN_EVENT, handler)

    saveDefaultOutlineOpenPref(false)

    expect(handler).toHaveBeenCalledTimes(1)
    expect((handler.mock.calls[0]![0] as CustomEvent<boolean>).detail).toBe(false)

    window.removeEventListener(DEFAULT_OUTLINE_OPEN_EVENT, handler)
  })
})
