export interface EditorScrollGuardOptions {
  /** Called synchronously right before `doc.replaceChildren` runs. */
  beforeReplace?: (nodes: (Node | string)[]) => void
}

export interface EditorScrollGuard {
  /** Re-apply the pending scroll offset if a replace pass is still settling. */
  restoreIfPending(): void
  /** Cancel pending restoration and release any temporary min-height lock. */
  reset(): void
  /** Run `fn` without scroll preservation or height locking (e.g. switching notes). */
  suspend<T>(fn: () => T): T
  /** Restore original element methods and remove all listeners. */
  destroy(): void
}

const IMAGE_SETTLE_TIMEOUT_MS = 350

function scheduleFrame(cb: () => void): number {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return globalThis.requestAnimationFrame(cb)
  }
  return Number(globalThis.setTimeout(cb, 0))
}

function cancelFrame(id: number): void {
  if (typeof globalThis.cancelAnimationFrame === 'function') {
    globalThis.cancelAnimationFrame(id)
  } else {
    globalThis.clearTimeout(id)
  }
}

/**
 * Guard an editor scroll container against `@v5md/view` full-DOM re-renders:
 * 1. Defaults `doc.focus()` to `{ preventScroll: true }` so re-focusing after
 *    `replaceChildren` does not jump the viewport to the top of `.v5-doc`.
 * 2. Locks `doc.style.minHeight` across `doc.replaceChildren` and restores
 *    `scrollTop`/`scrollLeft` until any replaced images settle.
 */
export function installEditorScrollGuard(
  scrollContainer: HTMLElement,
  doc: HTMLElement,
  options?: EditorScrollGuardOptions,
): EditorScrollGuard {
  const focusDescriptor = Object.getOwnPropertyDescriptor(doc, 'focus')
  const replaceDescriptor = Object.getOwnPropertyDescriptor(doc, 'replaceChildren')
  const origFocus = doc.focus
  const origReplaceChildren = doc.replaceChildren

  let suspended = 0
  let locked = false
  let savedMinHeight = ''
  let userScrolled = false
  let pendingTarget: { top: number; left: number } | null = null
  let rafId: number | null = null
  let timerId: ReturnType<typeof setTimeout> | null = null
  let imageCleanups: Array<() => void> = []

  const clearPendingAsync = (): void => {
    if (rafId !== null) {
      cancelFrame(rafId)
      rafId = null
    }
    if (timerId !== null) {
      clearTimeout(timerId)
      timerId = null
    }
    for (const cleanup of imageCleanups) cleanup()
    imageCleanups = []
  }

  const applyPendingScroll = (): void => {
    if (!pendingTarget || userScrolled) return
    scrollContainer.scrollTop = pendingTarget.top
    scrollContainer.scrollLeft = pendingTarget.left
  }

  const release = (): void => {
    clearPendingAsync()
    if (locked) {
      doc.style.minHeight = savedMinHeight
      locked = false
    }
    applyPendingScroll()
    pendingTarget = null
  }

  const reset = (): void => {
    clearPendingAsync()
    pendingTarget = null
    userScrolled = false
    if (locked) {
      doc.style.minHeight = savedMinHeight
      locked = false
    }
  }

  const onUserScroll = (): void => {
    if (!pendingTarget) return
    userScrolled = true
    release()
  }

  scrollContainer.addEventListener('wheel', onUserScroll, { passive: true })
  scrollContainer.addEventListener('touchmove', onUserScroll, { passive: true })
  scrollContainer.addEventListener('pointerdown', onUserScroll, { passive: true })

  doc.focus = function guardedFocus(focusOptions?: FocusOptions): void {
    if (focusOptions === undefined) {
      origFocus.call(doc, { preventScroll: true })
    } else {
      origFocus.call(doc, focusOptions)
    }
  }

  doc.replaceChildren = function guardedReplaceChildren(...nodes: (Node | string)[]): void {
    options?.beforeReplace?.(nodes)
    if (suspended > 0) {
      reset()
      origReplaceChildren.apply(doc, nodes)
      return
    }

    const savedTop = scrollContainer.scrollTop
    const savedLeft = scrollContainer.scrollLeft
    const prevHeight = doc.offsetHeight

    if (savedTop > 0 && prevHeight > 0) {
      if (!locked) {
        savedMinHeight = doc.style.minHeight
        locked = true
      }
      const floor = Math.max(prevHeight, parseFloat(doc.style.minHeight) || 0)
      doc.style.minHeight = `${floor}px`
    }

    origReplaceChildren.apply(doc, nodes)

    if (savedTop > 0 || savedLeft > 0) {
      scrollContainer.scrollTop = savedTop
      scrollContainer.scrollLeft = savedLeft
      clearPendingAsync()
      userScrolled = false
      pendingTarget = { top: savedTop, left: savedLeft }

      const pendingImages = Array.from(doc.querySelectorAll('img')).filter(
        (img) => Boolean(img.getAttribute('src')) && !img.complete,
      )

      if (pendingImages.length === 0) {
        rafId = scheduleFrame(() => {
          rafId = null
          release()
        })
      } else {
        let remaining = pendingImages.length
        const onSettle = (): void => {
          remaining -= 1
          if (remaining > 0) return
          clearPendingAsync()
          rafId = scheduleFrame(() => {
            rafId = null
            release()
          })
        }
        for (const img of pendingImages) {
          img.addEventListener('load', onSettle, { once: true })
          img.addEventListener('error', onSettle, { once: true })
          imageCleanups.push(() => {
            img.removeEventListener('load', onSettle)
            img.removeEventListener('error', onSettle)
          })
        }
        timerId = setTimeout(() => {
          timerId = null
          release()
        }, IMAGE_SETTLE_TIMEOUT_MS)
      }
    } else {
      reset()
    }
  }

  return {
    restoreIfPending() {
      applyPendingScroll()
    },
    reset,
    suspend<T>(fn: () => T): T {
      reset()
      suspended += 1
      try {
        return fn()
      } finally {
        suspended -= 1
      }
    },
    destroy() {
      reset()
      scrollContainer.removeEventListener('wheel', onUserScroll)
      scrollContainer.removeEventListener('touchmove', onUserScroll)
      scrollContainer.removeEventListener('pointerdown', onUserScroll)
      if (focusDescriptor) {
        Object.defineProperty(doc, 'focus', focusDescriptor)
      } else {
        delete (doc as { focus?: unknown }).focus
      }
      if (replaceDescriptor) {
        Object.defineProperty(doc, 'replaceChildren', replaceDescriptor)
      } else {
        delete (doc as { replaceChildren?: unknown }).replaceChildren
      }
    },
  }
}
