// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { detectShortcutPlatform, modShortcut } from './platform'
import {
  SHORTCUT_DEFINITIONS,
  SHORTCUTS_STORAGE_KEY,
  eventToChord,
  findShortcutConflict,
  formatShortcut,
  formatShortcutParts,
  formatVaultSlotRangeParts,
  formatVaultSlotShortcut,
  getFormattedShortcut,
  getShortcutChord,
  hasAnyCustomShortcut,
  isChordBoundToAction,
  isShortcutCustomized,
  matchVaultSlotShortcut,
  matchesShortcut,
  parseChord,
  reloadShortcutsFromStorage,
  replaceShortcutChord,
  resetAllShortcuts,
  resetShortcutChord,
  setShortcutChord,
} from './shortcuts'

function keyEvent(overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...overrides,
  } as KeyboardEvent
}

describe('platform helpers', () => {
  it('detects mac vs win shortcut platform', () => {
    expect(detectShortcutPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel')).toBe('mac')
    expect(detectShortcutPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32')).toBe('win')
  })

  it('formats modShortcut consistently across platforms', () => {
    expect(modShortcut('⇧S', true)).toBe('⌘⇧S')
    expect(modShortcut('⇧S', false)).toBe('Ctrl+Shift+S')
    expect(modShortcut('−', false)).toBe('Ctrl+-')
    expect(modShortcut('K', false)).toBe('Ctrl+K')
  })
})

describe('shortcut formatting', () => {
  it('formats chords into platform-native strings and keycap parts', () => {
    expect(formatShortcut('Mod+K', 'mac')).toBe('⌘K')
    expect(formatShortcut('Mod+K', 'win')).toBe('Ctrl+K')

    expect(formatShortcut('Mod+Shift+S', 'mac')).toBe('⌘⇧S')
    expect(formatShortcut('Mod+Shift+S', 'win')).toBe('Ctrl+Shift+S')

    expect(formatShortcut('Mod+=', 'mac')).toBe('⌘+')
    expect(formatShortcut('Mod+=', 'win')).toBe('Ctrl++')

    expect(formatShortcut('Mod+-', 'mac')).toBe('⌘−')
    expect(formatShortcut('Mod+-', 'win')).toBe('Ctrl+-')

    expect(formatShortcut('Mod+,', 'mac')).toBe('⌘,')
    expect(formatShortcut('Mod+,', 'win')).toBe('Ctrl+,')

    expect(formatShortcutParts('Mod+Shift+O', 'mac')).toEqual(['⌘', '⇧', 'O'])
    expect(formatShortcutParts('Mod+Shift+O', 'win')).toEqual(['Ctrl', 'Shift', 'O'])
    expect(formatShortcutParts('', 'mac')).toEqual([])
  })

  it('parses canonical chords and rejects invalid ones', () => {
    expect(parseChord('Mod+Shift+S')).toEqual({
      mod: true,
      ctrl: false,
      alt: false,
      shift: true,
      key: 'S',
    })
    expect(parseChord('F2')).toEqual({
      mod: false,
      ctrl: false,
      alt: false,
      shift: false,
      key: 'F2',
    })
    expect(parseChord('A')).toBeNull()
    expect(parseChord('')).toBeNull()
  })
})

describe('matchesShortcut', () => {
  it('enforces strict macOS modifier semantics', () => {
    const cmdK = keyEvent({ key: 'k', code: 'KeyK', metaKey: true })
    const ctrlK = keyEvent({ key: 'k', code: 'KeyK', ctrlKey: true })
    expect(matchesShortcut(cmdK, 'Mod+K', 'mac')).toBe(true)
    expect(matchesShortcut(ctrlK, 'Mod+K', 'mac')).toBe(false)
    expect(matchesShortcut(ctrlK, 'Ctrl+K', 'mac')).toBe(true)
  })

  it('enforces strict Windows modifier semantics', () => {
    const ctrlK = keyEvent({ key: 'k', code: 'KeyK', ctrlKey: true })
    const winK = keyEvent({ key: 'k', code: 'KeyK', metaKey: true })
    expect(matchesShortcut(ctrlK, 'Mod+K', 'win')).toBe(true)
    expect(matchesShortcut(winK, 'Mod+K', 'win')).toBe(false)

    const ctrlShiftS = keyEvent({ key: 'S', code: 'KeyS', ctrlKey: true, shiftKey: true })
    expect(matchesShortcut(ctrlShiftS, 'Mod+Shift+S', 'win')).toBe(true)
  })

  it('uses event.code to ignore macOS Option-modified dead characters', () => {
    const optS = keyEvent({ key: 'ß', code: 'KeyS', altKey: true })
    expect(matchesShortcut(optS, 'Alt+S', 'mac')).toBe(true)
  })

  it('matches both Equal and shifted + for font.increase', () => {
    const cmdEq = keyEvent({ key: '=', code: 'Equal', metaKey: true })
    const cmdPlus = keyEvent({ key: '+', code: 'Equal', metaKey: true, shiftKey: true })
    expect(matchesShortcut(cmdEq, 'Mod+=', 'mac')).toBe(true)
    expect(matchesShortcut(cmdPlus, 'Mod+=', 'mac')).toBe(true)

    const ctrlPlus = keyEvent({ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true })
    expect(matchesShortcut(ctrlPlus, 'Mod+=', 'win')).toBe(true)
  })

  it('ignores IME composition and unbound chords', () => {
    const composing = keyEvent({ key: 's', code: 'KeyS', metaKey: true, isComposing: true })
    expect(matchesShortcut(composing, 'Mod+S', 'mac')).toBe(false)
    expect(matchesShortcut(keyEvent({ key: 's', code: 'KeyS', metaKey: true }), '', 'mac')).toBe(false)
  })
})

describe('eventToChord', () => {
  it('returns null for modifier-only key presses', () => {
    expect(eventToChord(keyEvent({ key: 'Meta', metaKey: true }), 'mac')).toBeNull()
    expect(eventToChord(keyEvent({ key: 'Control', ctrlKey: true }), 'win')).toBeNull()
    expect(eventToChord(keyEvent({ key: 'Shift', shiftKey: true }), 'mac')).toBeNull()
  })

  it('serializes macOS and Windows shortcuts accurately', () => {
    expect(eventToChord(keyEvent({ key: 'k', code: 'KeyK', metaKey: true }), 'mac')).toEqual({
      chord: 'Mod+K',
    })
    expect(eventToChord(keyEvent({ key: 'k', code: 'KeyK', ctrlKey: true }), 'mac')).toEqual({
      chord: 'Ctrl+K',
    })
    expect(eventToChord(keyEvent({ key: 'k', code: 'KeyK', ctrlKey: true }), 'win')).toEqual({
      chord: 'Mod+K',
    })
    expect(eventToChord(keyEvent({ key: 'F2', code: 'F2' }), 'win')).toEqual({
      chord: 'F2',
    })
  })

  it('rejects bare keys, Windows key, and reserved system editing chords', () => {
    expect(eventToChord(keyEvent({ key: 'a', code: 'KeyA' }), 'mac')).toEqual({
      error: expect.any(String),
    })
    expect(eventToChord(keyEvent({ key: 'k', code: 'KeyK', metaKey: true }), 'win')).toEqual({
      error: '不支持 Windows 键组合',
    })
    expect(eventToChord(keyEvent({ key: 'c', code: 'KeyC', metaKey: true }), 'mac')).toEqual({
      error: '系统编辑快捷键不可占用',
    })
    expect(eventToChord(keyEvent({ key: 'v', code: 'KeyV', ctrlKey: true }), 'win')).toEqual({
      error: '系统编辑快捷键不可占用',
    })
    expect(eventToChord(keyEvent({ key: 'z', code: 'KeyZ', metaKey: true }), 'mac')).toEqual({
      error: '系统编辑快捷键不可占用',
    })
  })
})

describe('shortcut store & persistence', () => {
  beforeEach(() => {
    localStorage.clear()
    reloadShortcutsFromStorage()
  })

  it('updates, detects conflicts, replaces, resets, and persists overrides', () => {
    expect(getShortcutChord('palette.open')).toBe('Mod+K')
    expect(hasAnyCustomShortcut()).toBe(false)

    setShortcutChord('palette.open', 'Mod+P')
    expect(getShortcutChord('palette.open')).toBe('Mod+P')
    expect(getFormattedShortcut('palette.open', 'mac')).toBe('⌘P')
    expect(getFormattedShortcut('palette.open', 'win')).toBe('Ctrl+P')
    expect(isShortcutCustomized('palette.open')).toBe(true)
    expect(hasAnyCustomShortcut()).toBe(true)

    reloadShortcutsFromStorage()
    expect(getShortcutChord('palette.open')).toBe('Mod+P')

    const conflict = findShortcutConflict('Mod+S', 'palette.open')
    expect(conflict?.id).toBe('file.save')

    replaceShortcutChord('palette.open', 'Mod+S')
    expect(getShortcutChord('palette.open')).toBe('Mod+S')
    expect(getShortcutChord('file.save')).toBe('')

    resetShortcutChord('palette.open')
    expect(getShortcutChord('palette.open')).toBe('Mod+K')
    expect(getShortcutChord('file.save')).toBe('')

    resetAllShortcuts()
    expect(getShortcutChord('file.save')).toBe('Mod+S')
    expect(hasAnyCustomShortcut()).toBe(false)
    expect(localStorage.getItem(SHORTCUTS_STORAGE_KEY)).toBeNull()
  })

  it('ignores malformed or reserved bindings in localStorage', () => {
    localStorage.setItem(
      SHORTCUTS_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        bindings: {
          'palette.open': 'Mod+C',
          'file.save': 'invalid-chord',
          'unknown.action': 'Mod+P',
          'view.find': 'Mod+G',
        },
      }),
    )
    reloadShortcutsFromStorage()
    expect(getShortcutChord('palette.open')).toBe('Mod+K')
    expect(getShortcutChord('file.save')).toBe('Mod+S')
    expect(getShortcutChord('view.find')).toBe('Mod+G')
  })
})

describe('vault shortcuts & cross-platform behavior', () => {
  beforeEach(() => {
    localStorage.clear()
    reloadShortcutsFromStorage()
  })

  it('has unique default chords across all SHORTCUT_DEFINITIONS', () => {
    const chords = SHORTCUT_DEFINITIONS.map(def => def.defaultChord)
    expect(new Set(chords).size).toBe(chords.length)
  })

  it('formats, overrides, and matches vault.quickSwitch and vault.hub on macOS and Windows', () => {
    expect(getFormattedShortcut('vault.quickSwitch', 'mac')).toBe('⌘⇧K')
    expect(getFormattedShortcut('vault.quickSwitch', 'win')).toBe('Ctrl+Shift+K')
    expect(getFormattedShortcut('vault.hub', 'mac')).toBe('⌘⌥0')
    expect(getFormattedShortcut('vault.hub', 'win')).toBe('Ctrl+Alt+0')

    const macQuick = keyEvent({ key: 'k', code: 'KeyK', metaKey: true, shiftKey: true })
    const winQuick = keyEvent({ key: 'k', code: 'KeyK', ctrlKey: true, shiftKey: true })
    expect(matchesShortcut(macQuick, getShortcutChord('vault.quickSwitch'), 'mac')).toBe(true)
    expect(matchesShortcut(winQuick, getShortcutChord('vault.quickSwitch'), 'win')).toBe(true)

    const macHub = keyEvent({ key: 'º', code: 'Digit0', metaKey: true, altKey: true })
    const winHub = keyEvent({ key: '0', code: 'Digit0', ctrlKey: true, altKey: true })
    expect(matchesShortcut(macHub, getShortcutChord('vault.hub'), 'mac')).toBe(true)
    expect(matchesShortcut(winHub, getShortcutChord('vault.hub'), 'win')).toBe(true)

    setShortcutChord('vault.quickSwitch', 'Mod+Alt+K')
    expect(getFormattedShortcut('vault.quickSwitch', 'mac')).toBe('⌘⌥K')
    expect(getFormattedShortcut('vault.quickSwitch', 'win')).toBe('Ctrl+Alt+K')
    expect(isChordBoundToAction('Mod+Alt+K')).toBe(true)
    expect(isChordBoundToAction('Mod+Alt+1')).toBe(false)
  })

  it('formats and matches 1–9 vault slot shortcuts without conflicting with Mod+2', () => {
    expect(formatVaultSlotShortcut(1, 'mac')).toBe('⌘⌥1')
    expect(formatVaultSlotShortcut(9, 'win')).toBe('Ctrl+Alt+9')
    expect(formatVaultSlotShortcut(0, 'mac')).toBe('')
    expect(formatVaultSlotShortcut(10, 'win')).toBe('')

    expect(formatVaultSlotRangeParts('mac')).toEqual(['⌘', '⌥', '1–9'])
    expect(formatVaultSlotRangeParts('win')).toEqual(['Ctrl', 'Alt', '1–9'])

    const macSlot1 = keyEvent({ key: '¡', code: 'Digit1', metaKey: true, altKey: true })
    expect(matchVaultSlotShortcut(macSlot1, 'mac')).toBe(1)

    const winSlot4 = keyEvent({ key: '4', code: 'Digit4', ctrlKey: true, altKey: true })
    expect(matchVaultSlotShortcut(winSlot4, 'win')).toBe(4)

    // mode.source (Mod+2) must not trigger vault slot switching
    expect(
      matchVaultSlotShortcut(keyEvent({ key: '2', code: 'Digit2', metaKey: true }), 'mac'),
    ).toBeNull()
    expect(
      matchVaultSlotShortcut(keyEvent({ key: '2', code: 'Digit2', ctrlKey: true }), 'win'),
    ).toBeNull()

    // Windows metaKey and IME composition must be ignored
    expect(
      matchVaultSlotShortcut(
        keyEvent({ key: '1', code: 'Digit1', metaKey: true, altKey: true }),
        'win',
      ),
    ).toBeNull()
    expect(
      matchVaultSlotShortcut(
        keyEvent({ key: '1', code: 'Digit1', metaKey: true, altKey: true, isComposing: true }),
        'mac',
      ),
    ).toBeNull()
  })

  it('registers global search on Mod+Shift+F without default conflicts', () => {
    expect(getShortcutChord('app.globalSearch')).toBe('Mod+Shift+F')
    expect(getFormattedShortcut('app.globalSearch', 'mac')).toBe('⌘⇧F')
    expect(getFormattedShortcut('app.globalSearch', 'win')).toBe('Ctrl+Shift+F')
    expect(findShortcutConflict('Mod+Shift+F', 'app.globalSearch')).toBeNull()
  })

  it('registers AI assistant on Mod+J across macOS and Windows', () => {
    expect(getShortcutChord('view.ai')).toBe('Mod+J')
    expect(getFormattedShortcut('view.ai', 'mac')).toBe('⌘J')
    expect(getFormattedShortcut('view.ai', 'win')).toBe('Ctrl+J')
    expect(findShortcutConflict('Mod+J', 'view.ai')).toBeNull()

    const macAi = keyEvent({ key: 'j', code: 'KeyJ', metaKey: true })
    const winAi = keyEvent({ key: 'j', code: 'KeyJ', ctrlKey: true })
    expect(matchesShortcut(macAi, getShortcutChord('view.ai'), 'mac')).toBe(true)
    expect(matchesShortcut(winAi, getShortcutChord('view.ai'), 'win')).toBe(true)
    expect(matchesShortcut(winAi, getShortcutChord('view.ai'), 'mac')).toBe(false)
    expect(matchesShortcut(macAi, getShortcutChord('view.ai'), 'win')).toBe(false)
  })

  it('registers share note and version history on Mod+Shift+L and Mod+Shift+H across macOS and Windows', () => {
    expect(getShortcutChord('file.share')).toBe('Mod+Shift+L')
    expect(getFormattedShortcut('file.share', 'mac')).toBe('⌘⇧L')
    expect(getFormattedShortcut('file.share', 'win')).toBe('Ctrl+Shift+L')
    expect(findShortcutConflict('Mod+Shift+L', 'file.share')).toBeNull()

    expect(getShortcutChord('file.history')).toBe('Mod+Shift+H')
    expect(getFormattedShortcut('file.history', 'mac')).toBe('⌘⇧H')
    expect(getFormattedShortcut('file.history', 'win')).toBe('Ctrl+Shift+H')
    expect(findShortcutConflict('Mod+Shift+H', 'file.history')).toBeNull()

    const macShare = keyEvent({ key: 'L', code: 'KeyL', metaKey: true, shiftKey: true })
    const winShare = keyEvent({ key: 'L', code: 'KeyL', ctrlKey: true, shiftKey: true })
    expect(matchesShortcut(macShare, getShortcutChord('file.share'), 'mac')).toBe(true)
    expect(matchesShortcut(winShare, getShortcutChord('file.share'), 'win')).toBe(true)
    expect(matchesShortcut(winShare, getShortcutChord('file.share'), 'mac')).toBe(false)
    expect(matchesShortcut(macShare, getShortcutChord('file.share'), 'win')).toBe(false)

    const macHistory = keyEvent({ key: 'H', code: 'KeyH', metaKey: true, shiftKey: true })
    const winHistory = keyEvent({ key: 'H', code: 'KeyH', ctrlKey: true, shiftKey: true })
    expect(matchesShortcut(macHistory, getShortcutChord('file.history'), 'mac')).toBe(true)
    expect(matchesShortcut(winHistory, getShortcutChord('file.history'), 'win')).toBe(true)
    expect(matchesShortcut(winHistory, getShortcutChord('file.history'), 'mac')).toBe(false)
    expect(matchesShortcut(macHistory, getShortcutChord('file.history'), 'win')).toBe(false)
  })
})
