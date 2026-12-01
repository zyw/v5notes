import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  completePrompt,
  deferPrompt,
  loadStarPrefs,
  recordLaunch,
  saveStarPrefs,
  shouldPromptNow,
  STAR_SHOW_DELAY_MS,
  type StarPromptPrefs,
} from '../models/githubStar'

/**
 * 启动后判断是否弹出 GitHub Star 引导。
 * 与更新检查一样延迟出现，且不打断正在操作弹框或未打开库的用户。
 */
export function useGithubStar(options: {
  canReveal: () => boolean
}) {
  const starVisible = ref(false)
  const ghAvailable = ref(false)
  const starring = ref(false)
  const starFailed = ref(false)
  let prefs: StarPromptPrefs = loadStarPrefs()
  let showTimer: number | undefined
  /** 定时器到点或异步探测结束时不在工作区/有弹框：等就绪后再补弹。 */
  let waitingToReveal = false
  let probing = false
  let probed = false
  let disposed = false

  const starBusy = computed(() => starring.value)

  function persist(): void {
    saveStarPrefs(prefs)
  }

  function close(): void {
    starVisible.value = false
  }

  function promptLater(): void {
    prefs = deferPrompt(prefs)
    persist()
    starFailed.value = false
    close()
  }

  function finish(): void {
    prefs = completePrompt(prefs)
    persist()
    starFailed.value = false
    close()
  }

  async function starInApp(): Promise<void> {
    if (starring.value) return
    starring.value = true
    starFailed.value = false
    try {
      const done = await invoke<boolean>('github_star')
      if (done) {
        finish()
        return
      }
      starFailed.value = true
      ghAvailable.value = false
    } catch {
      starFailed.value = true
      ghAvailable.value = false
    } finally {
      starring.value = false
    }
  }

  function openInBrowser(): void {
    // 浏览器回退无法确认是否真的 star 了，只进入冷却期，下次还会温和提醒。
    promptLater()
  }

  function revealWhenReady(): void {
    if (starVisible.value || waitingToReveal || probing || disposed) return
    if (!options.canReveal()) {
      waitingToReveal = true
      return
    }
    if (probed) {
      if (prefs.completed) return
      starVisible.value = true
      return
    }
    probing = true
    void (async () => {
      try {
        const status = await invoke<{ gh_available: boolean; starred: boolean }>('github_star_status')
        if (disposed) return
        probed = true
        if (status.starred) {
          prefs = completePrompt(prefs)
          persist()
          return
        }
        ghAvailable.value = status.gh_available
      } catch {
        if (disposed) return
        probed = true
        ghAvailable.value = false
      } finally {
        probing = false
      }
      if (disposed || prefs.completed) return
      if (!options.canReveal()) {
        waitingToReveal = true
        return
      }
      starVisible.value = true
    })()
  }

  watch(() => options.canReveal(), ready => {
    if (!ready || !waitingToReveal) return
    waitingToReveal = false
    revealWhenReady()
  })

  onMounted(() => {
    if (!isTauri()) return
    if (prefs.completed) return
    prefs = recordLaunch(prefs)
    persist()
    if (!shouldPromptNow(prefs)) return
    showTimer = window.setTimeout(() => revealWhenReady(), STAR_SHOW_DELAY_MS)
  })

  onBeforeUnmount(() => {
    disposed = true
    if (showTimer !== undefined) window.clearTimeout(showTimer)
  })

  return {
    starVisible,
    ghAvailable,
    starBusy,
    starFailed,
    starInApp,
    openInBrowser,
    promptLater,
  }
}
