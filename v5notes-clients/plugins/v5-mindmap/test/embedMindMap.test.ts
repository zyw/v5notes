import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultMindMap, serializeMindMapDocument } from '../src/serializer'

const ctorCalls: any[] = []
const resizeCalls: number[] = []
const fitCalls: Array<{ elRect: any; drawRect: any }> = []
const destroyCalls: number[] = []
let mockDrawRect = { left: 100, top: 80, width: 320, height: 180 }

vi.mock('simple-mind-map', () => {
  class MockMindMap {
    static usePlugin() {
      return MockMindMap
    }
    opt: Record<string, any>
    view: { scale: number; fit: (getRbox?: () => any) => void; narrow: () => void; enlarge: () => void; reset: () => void }
    el: any
    elRect: any
    draw: { node: { getBoundingClientRect: () => any } }

    constructor(opt: Record<string, any>) {
      this.opt = opt
      this.el = opt.el
      const rect = opt.el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) {
        throw new Error('容器元素el的宽高不能为0')
      }
      this.elRect = { ...rect }
      this.draw = {
        node: {
          getBoundingClientRect: () => ({ ...mockDrawRect }),
        },
      }
      ctorCalls.push(opt)
      this.view = {
        scale: 1,
        fit: (getRbox?: () => any) => {
          fitCalls.push({ elRect: { ...this.elRect }, drawRect: getRbox?.() })
        },
        narrow: () => {},
        enlarge: () => {},
        reset: () => {
          this.view.scale = 1
        },
      }
    }

    resize() {
      const rect = this.el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) {
        throw new Error('容器元素el的宽高不能为0')
      }
      this.elRect = { ...rect }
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

function createFakeDom(initialRect: { width: number; height: number; left?: number; top?: number }) {
  let rect = { left: 0, top: 0, ...initialRect }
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
      listeners: new Map<string, Array<(ev?: any) => void>>(),
      addEventListener(type: string, fn: (ev?: any) => void) {
        const list = this.listeners.get(type) ?? []
        list.push(fn)
        this.listeners.set(type, list)
      },
      removeEventListener(type: string, fn: (ev?: any) => void) {
        const list = this.listeners.get(type) ?? []
        this.listeners.set(type, list.filter((item: any) => item !== fn))
      },
      click() {
        const list = this.listeners.get('click') ?? []
        for (const fn of list) fn({ stopPropagation() {} })
      },
      remove() {
        this.isConnected = false
      },
      closest(selector: string) {
        return selector === '.v5-widget' ? widgetHost : null
      },
      getBoundingClientRect() {
        return {
          width: rect.width,
          height: rect.height,
          top: rect.top,
          left: rect.left,
          right: rect.left + rect.width,
          bottom: rect.top + rect.height,
        }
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
    setRect(next: { width: number; height: number; left?: number; top?: number }) {
      rect = { left: rect.left, top: rect.top, ...next }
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
    mockDrawRect = { left: 100, top: 80, width: 320, height: 180 }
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

  it('refreshes elRect before fit when clicking 适应 after outer document scrolls', async () => {
    const dom = createFakeDom({ width: 720, height: 420, left: 260, top: 960 })
    const controller = new AbortController()

    const handle = await mountEmbeddedMindMap(
      {} as any,
      dom.container,
      {
        source: '# 中心主题\n## 分支 A\n## 分支 B',
        lang: 'mindmap',
        editable: true,
        theme: 'paper',
        notePath: '笔记.md',
        signal: controller.signal,
        readVaultFile: async () => null,
        resolveVaultAsset: async (p) => p,
        openVaultFile: async () => {},
      },
    )
    dom.flushRaf()

    const beforeResizeCount = resizeCalls.length
    const beforeFitCount = fitCalls.length

    // 模拟外层 Markdown 笔记向下滚动 600px：容器宽高未变（不会触发 ResizeObserver），仅 top 偏移
    dom.setRect({ width: 720, height: 420, left: 260, top: 360 })
    mockDrawRect = { left: 320, top: 410, width: 320, height: 180 }

    const rootEl = dom.container.children[0]
    const barEl = rootEl.children[1]
    const fitBtn = barEl.children[1]
    expect(fitBtn.textContent).toBe('适应')

    fitBtn.click()

    expect(resizeCalls.length).toBe(beforeResizeCount + 1)
    expect(fitCalls.length).toBe(beforeFitCount + 1)
    const latestFit = fitCalls[fitCalls.length - 1]
    expect(latestFit.elRect.top).toBe(360)
    expect(latestFit.elRect.left).toBe(260)
    expect(latestFit.drawRect).toEqual({ x: 320, y: 410, width: 320, height: 180 })

    handle.destroy()
  })

  it('skips view.fit when SVG draw node has zero bounds to avoid NaN scale', async () => {
    const dom = createFakeDom({ width: 720, height: 420, left: 200, top: 300 })
    const controller = new AbortController()

    const handle = await mountEmbeddedMindMap(
      {} as any,
      dom.container,
      {
        source: '# 中心主题',
        lang: 'mindmap',
        editable: true,
        theme: 'paper',
        notePath: '笔记.md',
        signal: controller.signal,
        readVaultFile: async () => null,
        resolveVaultAsset: async (p) => p,
        openVaultFile: async () => {},
      },
    )
    dom.flushRaf()

    const beforeFitCount = fitCalls.length
    mockDrawRect = { left: 0, top: 0, width: 0, height: 0 }

    const rootEl = dom.container.children[0]
    const barEl = rootEl.children[1]
    const fitBtn = barEl.children[1]
    fitBtn.click()

    expect(fitCalls.length).toBe(beforeFitCount)

    handle.destroy()
  })
})
