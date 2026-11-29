import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installEditorScrollGuard } from './editorScrollGuard'

function makeFakeElements(initialHeight = 900) {
  const listeners = new Map<string, Set<EventListener>>()
  const scrollContainer = {
    scrollTop: 0,
    scrollLeft: 0,
    addEventListener(type: string, fn: EventListener) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: EventListener) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type: string) {
      for (const fn of listeners.get(type) ?? []) fn({ type } as Event)
    },
  }

  const origFocus = vi.fn()
  const origReplaceChildren = vi.fn(() => {
    // Simulate scroll clamping when content is replaced
    scrollContainer.scrollTop = 0
    scrollContainer.scrollLeft = 0
  })

  const doc = {
    offsetHeight: initialHeight,
    style: { minHeight: '' },
    focus: origFocus,
    replaceChildren: origReplaceChildren,
    querySelectorAll: () => [],
  }

  return {
    scrollContainer: scrollContainer as unknown as HTMLElement & { dispatch: (type: string) => void },
    doc: doc as unknown as HTMLElement,
    origFocus,
    origReplaceChildren,
  }
}

describe('installEditorScrollGuard (client2)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('defaults doc.focus() to { preventScroll: true }', () => {
    const { scrollContainer, doc, origFocus } = makeFakeElements()
    const guard = installEditorScrollGuard(scrollContainer, doc)

    doc.focus()
    expect(origFocus).toHaveBeenLastCalledWith({ preventScroll: true })

    doc.focus({ preventScroll: false })
    expect(origFocus).toHaveBeenLastCalledWith({ preventScroll: false })

    guard.destroy()
  })

  it('preserves scrollTop across replaceChildren and releases minHeight after frame', () => {
    const { scrollContainer, doc, origReplaceChildren } = makeFakeElements(850)
    const guard = installEditorScrollGuard(scrollContainer, doc)

    scrollContainer.scrollTop = 410
    scrollContainer.scrollLeft = 8

    doc.replaceChildren('node-placeholder')

    expect(origReplaceChildren).toHaveBeenCalledTimes(1)
    expect(doc.style.minHeight).toBe('850px')
    expect(scrollContainer.scrollTop).toBe(410)
    expect(scrollContainer.scrollLeft).toBe(8)

    vi.runAllTimers()
    expect(doc.style.minHeight).toBe('')
    expect(scrollContainer.scrollTop).toBe(410)

    guard.destroy()
  })

  it('destroy() restores original methods and clears minHeight lock', () => {
    const { scrollContainer, doc, origFocus, origReplaceChildren } = makeFakeElements(850)
    const guard = installEditorScrollGuard(scrollContainer, doc)

    scrollContainer.scrollTop = 200
    doc.replaceChildren('node-placeholder')
    expect(doc.style.minHeight).toBe('850px')

    guard.destroy()

    expect(doc.focus).toBe(origFocus)
    expect(doc.replaceChildren).toBe(origReplaceChildren)
    expect(doc.style.minHeight).toBe('')
  })
})
