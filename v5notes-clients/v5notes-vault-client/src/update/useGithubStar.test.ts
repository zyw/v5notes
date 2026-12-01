/** @vitest-environment happy-dom */
import { defineComponent, ref } from 'vue'
import { createApp } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  isTauri: true,
  invoke: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => mockState.isTauri,
  invoke: (...args: unknown[]) => mockState.invoke(...args),
}))

import { STAR_FIRST_LAUNCH, STAR_PROMPT_STORAGE_KEY, saveStarPrefs } from '../models/githubStar'
import { useGithubStar } from './useGithubStar'

function flushPromises(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0))
}

function mountHook(canReveal: () => boolean) {
  let result!: ReturnType<typeof useGithubStar>
  const Comp = defineComponent({
    setup() {
      result = useGithubStar({ canReveal })
      return () => null
    },
  })
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp(Comp)
  app.mount(root)
  return {
    result,
    unmount: () => {
      app.unmount()
      root.remove()
    },
  }
}

describe('useGithubStar', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    mockState.isTauri = true
    mockState.invoke.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('非 Tauri 环境或已完成用户不写入 localStorage', () => {
    mockState.isTauri = false
    const nonTauri = mountHook(() => true)
    expect(localStorage.getItem(STAR_PROMPT_STORAGE_KEY)).toBeNull()
    nonTauri.unmount()

    mockState.isTauri = true
    saveStarPrefs({
      launches: STAR_FIRST_LAUNCH,
      dismissedAt: null,
      deferredUntil: null,
      cooldownMs: 1000,
      completed: true,
    })
    const before = localStorage.getItem(STAR_PROMPT_STORAGE_KEY)
    const completed = mountHook(() => true)
    expect(localStorage.getItem(STAR_PROMPT_STORAGE_KEY)).toBe(before)
    completed.unmount()
  })

  it('异步探测期间 canReveal 变为 false 时等待恢复后补弹且不重复探测', async () => {
    saveStarPrefs({
      launches: STAR_FIRST_LAUNCH - 1,
      dismissedAt: null,
      deferredUntil: null,
      cooldownMs: 1000,
      completed: false,
    })

    let resolveStatus!: (v: { gh_available: boolean; starred: boolean }) => void
    mockState.invoke.mockImplementationOnce(
      () => new Promise(resolve => { resolveStatus = resolve }),
    )

    const ready = ref(true)
    const { result, unmount } = mountHook(() => ready.value)

    vi.advanceTimersByTime(15_000)
    expect(mockState.invoke).toHaveBeenCalledTimes(1)

    // 探测尚未返回期间有弹窗打开
    ready.value = false
    resolveStatus({ gh_available: true, starred: false })
    vi.useRealTimers()
    await flushPromises()

    expect(result.starVisible.value).toBe(false)

    // 弹窗关闭后立即补弹，且不再次 invoke github_star_status
    ready.value = true
    await flushPromises()

    expect(result.starVisible.value).toBe(true)
    expect(result.ghAvailable.value).toBe(true)
    expect(mockState.invoke).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('组件卸载后异步探测返回不再显示弹框', async () => {
    saveStarPrefs({
      launches: STAR_FIRST_LAUNCH - 1,
      dismissedAt: null,
      deferredUntil: null,
      cooldownMs: 1000,
      completed: false,
    })

    let resolveStatus!: (v: { gh_available: boolean; starred: boolean }) => void
    mockState.invoke.mockImplementationOnce(
      () => new Promise(resolve => { resolveStatus = resolve }),
    )

    const { result, unmount } = mountHook(() => true)
    vi.advanceTimersByTime(15_000)
    unmount()

    resolveStatus({ gh_available: true, starred: false })
    vi.useRealTimers()
    await flushPromises()

    expect(result.starVisible.value).toBe(false)
  })

  it('starInApp 返回 false 或抛错时设置失败标记并降级到浏览器打开', async () => {
    const { result, unmount } = mountHook(() => true)
    result.ghAvailable.value = true
    result.starVisible.value = true

    mockState.invoke.mockResolvedValueOnce(false)
    await result.starInApp()
    expect(result.starFailed.value).toBe(true)
    expect(result.ghAvailable.value).toBe(false)
    expect(result.starVisible.value).toBe(true)

    result.ghAvailable.value = true
    mockState.invoke.mockRejectedValueOnce(new Error('gh failed'))
    await result.starInApp()
    expect(result.starFailed.value).toBe(true)
    expect(result.ghAvailable.value).toBe(false)
    unmount()
  })
})
