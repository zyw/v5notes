import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultMindMap, serializeMindMapDocument } from '../src/serializer'

const ctorCalls: any[] = []
const resizeCalls: number[] = []
const fitCalls: number[] = []
const destroyCalls: number[] = []

vi.mock('simple-mind-map', () => {
  class MockMindMap {
    static usePlugin() {
      return MockMindMap
    }
    opt: Record<string, any>
    view: { fit: () => void; narrow: () => void; enlarge: () => void }
    el: any

    constructor(opt: Record<string, any>) {
      this.opt = opt
      this.el = opt.el
      const rect = opt.el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) {
        throw new Error('容器元素el的宽高不能为0')
      }
      ctorCalls.push(opt)
      this.view = {
        fit: () => {
          fitCalls.push(1)
        },
        narrow: () => {},
        enlarge: () => {},
      }
    }

    resize() {
      const rect = this.el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) {
        throw new Error('容器元素el的宽高不能为0')
      }
      resizeCalls.push(1)
    }

    setLayout() {}
    setThemeConfig() {}
    reRender() {}
    setData() {}
    destroy() {
      destroyCalls.push(1)
    }
  }

  return { default: MockMindMap }
})

vi.mock('simple-mind-map/src/plugins/Drag.js', () => ({ default: {} }))
vi.mock('simple-mind-map/src/plugins/Select.js', () => ({ default: {} }))
vi.mock('simple-mind-map/src/plugins/KeyboardNavigation.js', () => ({ default: {} }))
vi.mock('simple-mind-map/src/plugins/Search.js', () => ({ default: {} }))
vi.mock('simple-mind-map/src/plugins/Export.js', () => ({ default: {} }))
vi.mock('simple-mind-map/src/plugins/ExportXMind.js', () => ({ default: {} }))
vi.mock('simple-mind-map/src/plugins/AssociativeLine.js', () => ({ default: {} }))
vi.mock('simple-mind-map/src/plugins/RainbowLines.js', () => ({ default: {} }))

import { mountEmbeddedMindMap } from '../src/embedMindMap'

function createFakeDom(initialRect: { width: number; height: number }) {
  let rect = { ...initialRect }
  const resizeCallbacks: Array<() => void> = []
  const mutationCallbacks: Array<() => void> = []
  const rafQueue: Array<() => void> = []

  const makeEl = (tag: string): any => {
    const el: any = {
      tagName: tag.toUpperCase(),
      className: '',
      style: {} as Record<string, string>,
      textContent: '',
      title: '',
      type: '',
      isConnected: true,
      children: [] as any[],
      attrs: new Map<string, string>(),
      classList: {
        set: new Set<string>(),
        add(c: string) {
          this.set.add(c)
        },
        remove(c: string) {
          this.set.delete(c)
        },
        toggle(c: string, force?: boolean) {
          if (force === undefined) {
            if (this.set.has(c)) this.set.delete(c)
            else this.set.add(c)
          } else if (force) {
            this.set.add(c)
          } else {
            this.set.delete(c)
          }
        },
      },
      setAttribute(k: string, v: string) {
        this.attrs.set(k, v)
      },
      getAttribute(k: string) {
        return this.attrs.get(k) ?? null
      },
      append(...nodes: any[]) {
        this.children.push(...nodes)
      },
      appendChild(node: any) {
        this.children.push(node)
        return node
      },
      replaceChildren(...nodes: any[]) {
        this.children = [...nodes]
      },
      addEventListener() {},
      removeEventListener() {},
      remove() {
        this.isConnected = false
      },
      closest(selector: string) {
        return selector === '.v5-widget' ? widgetHost : null
      },
      getBoundingClientRect() {
        return { ...rect, top: 0, left: 0, right: rect.width, bottom: rect.height }
      },
    }
    return el
  }

  const widgetHost = makeEl('pre')
  const container = makeEl('div')

  ;(globalThis as any).document = {
    documentElement: {},
    head: makeEl('head'),
    getElementById: () => null,
    createElement: (tag: string) => makeEl(tag),
  }
  ;(globalThis as any).ResizeObserver = class {
    cb: () => void
    constructor(cb: () => void) {
      this.cb = cb
    }
    observe() {
      resizeCallbacks.push(this.cb)
    }
    disconnect() {}
  }
  ;(globalThis as any).MutationObserver = class {
    cb: () => void
    constructor(cb: () => void) {
      this.cb = cb
    }
    observe() {
      mutationCallbacks.push(this.cb)
    }
    disconnect() {}
  }
  ;(globalThis as any).requestAnimationFrame = (cb: () => void) => {
    rafQueue.push(cb)
    return rafQueue.length
  }
  ;(globalThis as any).cancelAnimationFrame = () => {}

  return {
    container,
    setRect(next: { width: number; height: number }) {
      rect = { ...next }
    },
    triggerResize() {
      for (const cb of resizeCallbacks) cb()
    },
    triggerWidgetClassChange() {
      for (const cb of mutationCallbacks) cb()
    },
    flushRaf() {
      while (rafQueue.length) {
        const fn = rafQueue.shift()!
        fn()
      }
    },
  }
}

describe('mountEmbeddedMindMap hidden container recovery', () => {
  afterEach(() => {
    ctorCalls.length = 0
    resizeCalls.length = 0
    fitCalls.length = 0
    destroyCalls.length = 0
    delete (globalThis as any).document
    delete (globalThis as any).ResizeObserver
    delete (globalThis as any).MutationObserver
    delete (globalThis as any).requestAnimationFrame
    delete (globalThis as any).cancelAnimationFrame
  })

  it('defers MindMap instantiation when preview slot is 0x0 during editing and mounts immediately once visible', async () => {
    const dom = createFakeDom({ width: 0, height: 0 })
    const rawMind = serializeMindMapDocument(createDefaultMindMap('第一个思维导图'))
    const controller = new AbortController()

    const handle = await mountEmbeddedMindMap(
      {} as any,
      dom.container,
      {
        source: 'src=第一个思维导图.mind',
        lang: 'mindmap',
        editable: true,
        theme: 'paper',
        notePath: '欢迎.md',
        signal: controller.signal,
        readVaultFile: async (path) => (path === '第一个思维导图.mind' ? rawMind : null),
        resolveVaultAsset: async (p) => p,
        openVaultFile: async () => {},
      },
    )

    // 源码编辑态预览槽 display:none（0×0）：不抛错，延迟实例化
    expect(ctorCalls).toHaveLength(0)

    // 退出编辑态后容器恢复尺寸，ResizeObserver 触发立刻挂载
    dom.setRect({ width: 640, height: 360 })
    dom.triggerResize()
    dom.flushRaf()

    expect(ctorCalls).toHaveLength(1)
    expect(ctorCalls[0].data.data.text).toBe('第一个思维导图')
    expect(resizeCalls.length).toBeGreaterThanOrEqual(1)
    expect(fitCalls.length).toBeGreaterThanOrEqual(1)

    // 再次进入编辑态（0×0）触发 resize/update 不会抛错
    dom.setRect({ width: 0, height: 0 })
    dom.triggerResize()
    await handle.update?.({
      source: 'src=第一个思维导图.mind',
      lang: 'mindmap',
      editable: true,
      theme: 'paper',
      notePath: '欢迎.md',
      signal: controller.signal,
      readVaultFile: async (path) => (path === '第一个思维导图.mind' ? rawMind : null),
      resolveVaultAsset: async (p) => p,
      openVaultFile: async () => {},
    })

    handle.destroy()
    expect(destroyCalls).toHaveLength(1)
  })

  it('also recovers via .v5-widget class MutationObserver when ResizeObserver has not fired', async () => {
    const dom = createFakeDom({ width: 0, height: 0 })
    const rawMind = serializeMindMapDocument(createDefaultMindMap('导图恢复'))
    const controller = new AbortController()

    const handle = await mountEmbeddedMindMap(
      {} as any,
      dom.container,
      {
        source: 'src=第一个思维导图.mind',
        lang: 'mindmap',
        editable: true,
        theme: 'paper',
        notePath: '欢迎.md',
        signal: controller.signal,
        readVaultFile: async (path) => (path === '第一个思维导图.mind' ? rawMind : null),
        resolveVaultAsset: async (p) => p,
        openVaultFile: async () => {},
      },
    )

    expect(ctorCalls).toHaveLength(0)

    dom.setRect({ width: 720, height: 360 })
    dom.triggerWidgetClassChange()
    dom.flushRaf()

    expect(ctorCalls).toHaveLength(1)
    expect(ctorCalls[0].data.data.text).toBe('导图恢复')

    handle.destroy()
  })
})
