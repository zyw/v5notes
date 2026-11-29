/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installEditorScrollGuard } from './editorScrollGuard'

function makeEditorDom(initialHeight = 900) {
  const scrollContainer = document.createElement('div')
  const doc = document.createElement('div')
  scrollContainer.append(doc)
  document.body.append(scrollContainer)
  Object.defineProperty(doc, 'offsetHeight', {
    value: initialHeight,
    configurable: true,
  })
  return { scrollContainer, doc }
}

describe('installEditorScrollGuard (vault-client)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('defaults doc.focus() to { preventScroll: true } while forwarding explicit FocusOptions', () => {
    const { scrollContainer, doc } = makeEditorDom()
    const focusSpy = vi.spyOn(doc, 'focus')
    const guard = installEditorScrollGuard(scrollContainer, doc)

    doc.focus()
    expect(focusSpy).toHaveBeenLastCalledWith({ preventScroll: true })

    doc.focus({ preventScroll: false })
    expect(focusSpy).toHaveBeenLastCalledWith({ preventScroll: false })

    guard.destroy()
  })

  it('invokes beforeReplace, locks minHeight across replaceChildren, preserves scrollTop, and releases on animation frame', () => {
    const { scrollContainer, doc } = makeEditorDom(900)
    const origReplace = doc.replaceChildren
    const replaceSpy = vi.fn(function (this: HTMLElement, ...nodes: (Node | string)[]) {
      // Simulate browser clamping scrollTop to 0 when DOM content is briefly empty/collapsed
      scrollContainer.scrollTop = 0
      scrollContainer.scrollLeft = 0
      origReplace.apply(this, nodes)
    })
    doc.replaceChildren = replaceSpy

    const beforeReplace = vi.fn()
    const guard = installEditorScrollGuard(scrollContainer, doc, { beforeReplace })

    scrollContainer.scrollTop = 420
    scrollContainer.scrollLeft = 12

    const frag = document.createDocumentFragment()
    const p = document.createElement('p')
    p.textContent = 'hello'
    frag.append(p)

    doc.replaceChildren(frag)

    expect(beforeReplace).toHaveBeenCalledTimes(1)
    expect(doc.style.minHeight).toBe('900px')
    expect(scrollContainer.scrollTop).toBe(420)
    expect(scrollContainer.scrollLeft).toBe(12)

    vi.runAllTimers()
    expect(doc.style.minHeight).toBe('')
    expect(scrollContainer.scrollTop).toBe(420)

    guard.destroy()
  })

  it('waits for incomplete images to load (or timeout) before releasing minHeight', () => {
    const { scrollContainer, doc } = makeEditorDom(1100)
    const guard = installEditorScrollGuard(scrollContainer, doc)
    scrollContainer.scrollTop = 500

    const frag = document.createDocumentFragment()
    const img = document.createElement('img')
    img.setAttribute('src', 'asset://vault/attachments/pic.png')
    Object.defineProperty(img, 'complete', { value: false, configurable: true })
    frag.append(img)

    doc.replaceChildren(frag)
    expect(doc.style.minHeight).toBe('1100px')

    // Even after a frame, incomplete image keeps lock until load
    vi.advanceTimersByTime(32)
    expect(doc.style.minHeight).toBe('1100px')

    // Simulate image load and subsequent frame
    img.dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(32)
    expect(doc.style.minHeight).toBe('')
    expect(scrollContainer.scrollTop).toBe(500)

    guard.destroy()
  })

  it('suspend() bypasses scroll preservation and height locking', () => {
    const { scrollContainer, doc } = makeEditorDom(800)
    const origReplace = doc.replaceChildren
    doc.replaceChildren = function (this: HTMLElement, ...nodes: (Node | string)[]) {
      scrollContainer.scrollTop = 0
      origReplace.apply(this, nodes)
    }

    const guard = installEditorScrollGuard(scrollContainer, doc)
    scrollContainer.scrollTop = 300

    guard.suspend(() => {
      const p = document.createElement('p')
      p.textContent = 'new note'
      doc.replaceChildren(p)
    })

    expect(doc.style.minHeight).toBe('')
    expect(scrollContainer.scrollTop).toBe(0)

    guard.destroy()
  })

  it('cancels pending scroll restoration on user wheel input', () => {
    const { scrollContainer, doc } = makeEditorDom(900)
    const guard = installEditorScrollGuard(scrollContainer, doc)
    scrollContainer.scrollTop = 350

    const p = document.createElement('p')
    doc.replaceChildren(p)
    expect(doc.style.minHeight).toBe('900px')

    // User actively scrolls elsewhere
    scrollContainer.scrollTop = 100
    scrollContainer.dispatchEvent(new Event('wheel'))

    expect(doc.style.minHeight).toBe('')
    expect(scrollContainer.scrollTop).toBe(100)

    guard.restoreIfPending()
    expect(scrollContainer.scrollTop).toBe(100)

    guard.destroy()
  })

  it('destroy() restores original doc.focus and doc.replaceChildren and clears minHeight', () => {
    const { scrollContainer, doc } = makeEditorDom(900)
    const origFocus = doc.focus
    const origReplace = doc.replaceChildren

    const guard = installEditorScrollGuard(scrollContainer, doc)
    expect(doc.focus).not.toBe(origFocus)
    expect(doc.replaceChildren).not.toBe(origReplace)

    scrollContainer.scrollTop = 250
    doc.replaceChildren(document.createElement('p'))
    expect(doc.style.minHeight).toBe('900px')

    guard.destroy()
    expect(doc.focus).toBe(origFocus)
    expect(doc.replaceChildren).toBe(origReplace)
    expect(doc.style.minHeight).toBe('')
  })
})
