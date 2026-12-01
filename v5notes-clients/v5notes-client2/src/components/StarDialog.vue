<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { openExternalUrl } from '../utils/openExternal'
import { GITHUB_REPO_URL } from '../models/githubStar'

const { t } = useI18n()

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
    <button type="button" class="star-close" :aria-label="t('star.later')" @click="later">×</button>
    <p class="star-title">{{ t('star.title') }}</p>
    <p class="star-message">{{ t('star.message') }}</p>
    <p v-if="failed" class="star-error" role="alert">{{ t('star.failed') }}</p>
    <p v-else class="star-hint">{{ ghAvailable ? t('star.inAppHint') : t('star.browserHint') }}</p>
    <div class="star-toast-actions">
      <button v-if="ghAvailable" type="button" class="star-primary" :disabled="busy" @click="starInApp">
        {{ busy ? t('star.starring') : t('star.action') }}
      </button>
      <button v-else type="button" class="star-primary" @click="openInBrowser">
        {{ t('star.action') }}
      </button>
      <button type="button" class="star-later" @click="later">{{ t('star.later') }}</button>
    </div>
  </aside>
</template>

<style scoped>
.star-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 90;
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: min(320px, calc(100vw - 40px));
  padding: 14px 14px 12px;
  border-radius: 12px;
  background: #2f5647;
  color: #f4f8f2;
  box-shadow: 0 18px 40px #16281f52;
  font-size: 12.5px;
  line-height: 1.45;
  outline: none;
}
.star-title { margin: 0; font-size: 13.5px; font-weight: 600; }
.star-message { margin: 0; }
.star-hint { margin: 0; font-size: 11.5px; color: #cfe0d5; }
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
  border-radius: 8px;
  background: #f4f2ec;
  color: #2f5647;
  font-weight: 600;
  white-space: nowrap;
}
.star-primary:hover { background: #ffffff; }
.star-primary:disabled { opacity: .6; }
.star-primary:focus-visible,
.star-later:focus-visible,
.star-close:focus-visible {
  outline: 2px solid #f4f8f2;
  outline-offset: 2px;
}
.star-later { padding: 6px 10px; border-radius: 8px; color: #cfe0d5; white-space: nowrap; }
.star-later:hover { color: #fff; background: #ffffff1f; }
.star-close {
  position: absolute;
  top: 6px;
  right: 8px;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  color: #cfe0d5;
  font-size: 14px;
  line-height: 1;
}
.star-close:hover { color: #fff; background: #ffffff1f; }

@media (prefers-reduced-motion: no-preference) {
  .star-toast { animation: star-toast-in .2s ease; }
  @keyframes star-toast-in {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
  }
}
</style>
