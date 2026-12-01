/**
 * GitHub Star 引导（Vault 客户端）。
 * 参考 T3 Code / Orca：优先用本机 gh CLI 凭据在应用内直接 star（无需 token），
 * gh 不可用时回退系统浏览器打开仓库页；「稍后」走冷却期并逐次翻倍。
 */

export const STAR_PROMPT_STORAGE_KEY = 'v5notes.vault.githubStarPrompt.v1'

/** 第 N 次启动首次弹出。 */
export const STAR_FIRST_LAUNCH = 3
/** 「稍后」后的首段冷却。 */
export const STAR_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000
/** 冷却上限，避免无限翻倍后等于永不再问。 */
export const STAR_COOLDOWN_MAX_MS = 30 * 24 * 60 * 60 * 1000
/** 启动后延迟出现，避开库加载。 */
export const STAR_SHOW_DELAY_MS = 15_000

export const GITHUB_REPO_URL = 'https://github.com/zyw/v5notes'

export interface StarPromptPrefs {
  launches: number
  dismissedAt: number | null
  /** 下次可提醒的时间戳；null 表示没有待提醒。 */
  deferredUntil: number | null
  /** 冷却时长，随每次「稍后」翻倍。 */
  cooldownMs: number
  /** 已点过 star 或明确拒绝：永不再问。 */
  completed: boolean
}

interface StoredPrefs {
  launches?: number
  dismissedAt?: number | null
  deferredUntil?: number | null
  cooldownMs?: number
  completed?: boolean
}

const DEFAULT_PREFS: StarPromptPrefs = {
  launches: 0,
  dismissedAt: null,
  deferredUntil: null,
  cooldownMs: STAR_COOLDOWN_MS,
  completed: false,
}

export function loadStarPrefs(storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage): StarPromptPrefs {
  if (!storage) return { ...DEFAULT_PREFS }
  try {
    const raw = storage.getItem(STAR_PROMPT_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PREFS }
    const parsed = JSON.parse(raw) as StoredPrefs
    return {
      launches: typeof parsed.launches === 'number' ? parsed.launches : 0,
      dismissedAt: typeof parsed.dismissedAt === 'number' ? parsed.dismissedAt : null,
      deferredUntil: typeof parsed.deferredUntil === 'number' ? parsed.deferredUntil : null,
      cooldownMs: typeof parsed.cooldownMs === 'number' && parsed.cooldownMs > 0 ? parsed.cooldownMs : STAR_COOLDOWN_MS,
      completed: parsed.completed === true,
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

export function saveStarPrefs(prefs: StarPromptPrefs, storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage): void {
  if (!storage) return
  try {
    storage.setItem(STAR_PROMPT_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // 存不下就当作首次用户：宁可多问一次，不要丢功能。
  }
}

export function recordLaunch(prefs: StarPromptPrefs): StarPromptPrefs {
  return { ...prefs, launches: prefs.launches + 1 }
}

/** 本次启动是否应该弹出（gh 状态由调用方另行探测）。 */
export function shouldPromptNow(prefs: StarPromptPrefs, now = Date.now()): boolean {
  if (prefs.completed) return false
  if (prefs.launches < STAR_FIRST_LAUNCH) return false
  if (prefs.deferredUntil !== null && now < prefs.deferredUntil) return false
  return true
}

/** 「稍后」：按当前冷却期推迟，并把下一轮冷却翻倍（封顶）。 */
export function deferPrompt(prefs: StarPromptPrefs, now = Date.now()): StarPromptPrefs {
  const cooldown = Math.min(prefs.cooldownMs * 2, STAR_COOLDOWN_MAX_MS)
  return { ...prefs, dismissedAt: now, deferredUntil: now + prefs.cooldownMs, cooldownMs: cooldown }
}

/** 点了 star（或浏览器回退后视为已处理）：永不再问。 */
export function completePrompt(prefs: StarPromptPrefs): StarPromptPrefs {
  return { ...prefs, completed: true, deferredUntil: null }
}
