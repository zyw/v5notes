<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import { openExternalUrl } from '../account/openExternal'
import { GITHUB_REPO_URL } from '../models/githubStar'

const props = defineProps<{
  ghAvailable: boolean
  busy?: boolean
  failed?: boolean
}>()

const emit = defineEmits<{
  star: []
  openBrowser: []
  later: []
}>()

let autoDismissTimer: number | undefined
const AUTO_DISMISS_MS = 60_000

function armAutoDismiss(): void {
  window.clearTimeout(autoDismissTimer)
  autoDismissTimer = window.setTimeout(() => emit('later'), AUTO_DISMISS_MS)
}

onMounted(() => {
  armAutoDismiss()
})

onUnmounted(() => {
  window.clearTimeout(autoDismissTimer)
})

watch(() => props.busy, (now, prev) => {
  if (prev && !now) armAutoDismiss()
})

function starInApp(): void {
  if (props.busy) return
  window.clearTimeout(autoDismissTimer)
  emit('star')
}

function openInBrowser(): void {
  window.clearTimeout(autoDismissTimer)
  void openExternalUrl(GITHUB_REPO_URL)
  emit('openBrowser')
}

function later(): void {
  window.clearTimeout(autoDismissTimer)
  emit('later')
}
</script>

<template>
  <aside
    class="star-toast"
    role="status"
    aria-live="polite"
    aria-label="GitHub Star"
    tabindex="-1"
    @keydown.esc.stop.prevent="later"
  >
    <button type="button" class="star-close" aria-label="稍后" @click="later">×</button>
    <p class="star-title">喜欢 V5Notes Vault 吗？</p>
    <p class="star-message">在 GitHub 上点一个 Star，帮更多开发者发现它</p>
    <p v-if="failed" class="star-error" role="alert">直接 Star 失败，可改用浏览器打开仓库</p>
    <p v-else class="star-hint">
      {{ ghAvailable
        ? '使用本机 gh 账号直接 Star'
        : '将打开浏览器前往仓库页面' }}
    </p>
    <div class="star-toast-actions">
      <button v-if="ghAvailable" type="button" class="star-primary" :disabled="busy" @click="starInApp">
        {{ busy ? '正在 Star…' : '在 GitHub 上点 Star' }}
      </button>
      <button v-else type="button" class="star-primary" @click="openInBrowser">
        在 GitHub 上点 Star
      </button>
      <button type="button" class="star-later" @click="later">稍后</button>
    </div>
  </aside>
</template>

<style scoped>
.star-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 80;
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: min(320px, calc(100vw - 40px));
  padding: 14px 14px 12px;
  border-radius: var(--radius-lg, 12px);
  background: var(--accent, #2f5b48);
  color: var(--panel, #fbf7ee);
  box-shadow: 0 18px 40px rgba(26, 34, 28, .32);
  font-size: 12.5px;
  line-height: 1.45;
  outline: none;
}
.star-title { margin: 0; font-size: 13.5px; font-weight: 600; }
.star-message { margin: 0; opacity: .95; }
.star-hint { margin: 0; font-size: 11.5px; opacity: .75; }
.star-error { margin: 2px 0 0; font-size: 11.5px; color: #fde68a; }
.star-toast-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}
.star-primary {
  padding: 6px 14px;
  border-radius: var(--radius-md, 8px);
  background: var(--panel, #fbf7ee);
  color: var(--accent, #2f5b48);
  font-weight: 600;
  white-space: nowrap;
}
.star-primary:hover { background: #ffffff; }
.star-primary:disabled { opacity: .6; }
.star-primary:focus-visible,
.star-later:focus-visible,
.star-close:focus-visible {
  outline: 2px solid var(--panel, #fbf7ee);
  outline-offset: 2px;
}
.star-later { padding: 6px 10px; border-radius: var(--radius-md, 8px); opacity: .8; white-space: nowrap; }
.star-later:hover { opacity: 1; background: rgba(255, 255, 255, .12); }
.star-close {
  position: absolute;
  top: 6px;
  right: 8px;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  opacity: .8;
  font-size: 14px;
  line-height: 1;
}
.star-close:hover { opacity: 1; background: rgba(255, 255, 255, .12); }

@media (prefers-reduced-motion: no-preference) {
  .star-toast { animation: star-toast-in .2s ease; }
  @keyframes star-toast-in {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
  }
}
</style>
