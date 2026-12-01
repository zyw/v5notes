import { describe, expect, it } from 'vitest'
import {
  completePrompt,
  deferPrompt,
  loadStarPrefs,
  recordLaunch,
  saveStarPrefs,
  shouldPromptNow,
  STAR_COOLDOWN_MAX_MS,
  STAR_COOLDOWN_MS,
  STAR_FIRST_LAUNCH,
  STAR_PROMPT_STORAGE_KEY,
} from './githubStar'

function memoryStorage(initial: Record<string, string> = {}): Storage & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: key => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => { map.set(key, value) },
    removeItem: key => { map.delete(key) },
    clear: () => map.clear(),
    key: index => Array.from(map.keys())[index] ?? null,
    get length() { return map.size },
  }
}

describe('githubStar prefs', () => {
  it('未达首次启动阈值时不弹', () => {
    let prefs = loadStarPrefs(memoryStorage())
    for (let i = 0; i < STAR_FIRST_LAUNCH - 1; i += 1) prefs = recordLaunch(prefs)
    expect(shouldPromptNow(prefs)).toBe(false)
    prefs = recordLaunch(prefs)
    expect(shouldPromptNow(prefs)).toBe(true)
  })

  it('稍后进入冷却期，且每次翻倍封顶', () => {
    let prefs = loadStarPrefs()
    for (let i = 0; i < STAR_FIRST_LAUNCH; i += 1) prefs = recordLaunch(prefs)
    const now = 1_000_000
    prefs = deferPrompt(prefs, now)
    expect(prefs.deferredUntil).toBe(now + STAR_COOLDOWN_MS)
    expect(shouldPromptNow(prefs, now + STAR_COOLDOWN_MS - 1)).toBe(false)
    expect(shouldPromptNow(prefs, now + STAR_COOLDOWN_MS)).toBe(true)

    // 再次「稍后」：按上一轮翻倍的冷却等待，并再翻倍。
    prefs = deferPrompt(prefs, now)
    expect(prefs.deferredUntil).toBe(now + STAR_COOLDOWN_MS * 2)

    let capped = { ...prefs, cooldownMs: STAR_COOLDOWN_MAX_MS }
    capped = deferPrompt(capped, now)
    expect(capped.cooldownMs).toBe(STAR_COOLDOWN_MAX_MS)
    expect(capped.deferredUntil).toBe(now + STAR_COOLDOWN_MAX_MS)
  })

  it('完成后永不再弹', () => {
    let prefs = loadStarPrefs()
    for (let i = 0; i < STAR_FIRST_LAUNCH; i += 1) prefs = recordLaunch(prefs)
    prefs = completePrompt(prefs)
    expect(shouldPromptNow(prefs)).toBe(false)
  })

  it('round-trip 保留字段，损坏数据回退默认', () => {
    const storage = memoryStorage()
    let prefs = loadStarPrefs(storage)
    for (let i = 0; i < STAR_FIRST_LAUNCH; i += 1) prefs = recordLaunch(prefs)
    prefs = deferPrompt(prefs, 123)
    saveStarPrefs(prefs, storage)
    expect(loadStarPrefs(storage)).toEqual(prefs)

    storage.setItem(STAR_PROMPT_STORAGE_KEY, '{broken')
    expect(loadStarPrefs(storage).launches).toBe(0)
  })
})
