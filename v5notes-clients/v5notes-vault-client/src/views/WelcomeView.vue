<script setup lang="ts">
import { computed } from 'vue'
import brandIcon from '../assets/brand-icon.png'

const props = defineProps<{
  busy?: boolean
  error?: string | null
  loggedIn?: boolean
  unsyncedCloudCount?: number
}>()

const emit = defineEmits<{
  create: []
  'pull-cloud': []
  'open-existing': []
  'open-default': []
  scan: []
}>()

const cloudSubtitle = computed(() => {
  if (!props.loggedIn) return '登录账号后拉取云端库'
  const n = props.unsyncedCloudCount ?? 0
  return n > 0 ? `${n} 个云端库可拉取` : '查看云端库'
})
</script>

<template>
  <section class="launch-view" aria-labelledby="launch-title">
    <div class="launch-card">
      <div class="launch-head">
        <div class="launch-logo">
          <img :src="brandIcon" alt="" width="36" height="36" />
        </div>
        <h1 id="launch-title">V5Notes</h1>
      </div>

      <div class="launch-actions" role="group" aria-label="开库方式">
        <button type="button" class="launch-btn primary" :disabled="busy" @click="emit('create')">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <div>
            <strong>创建新库</strong>
            <span>选择位置、库色与短标</span>
          </div>
        </button>

        <button type="button" class="launch-btn" :disabled="busy" @click="emit('pull-cloud')">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 18a4.6 4.4 0 0 1-.8-8.7A5.5 5.5 0 0 1 17 7.6 4.2 4.2 0 0 1 18.2 16M12 12v8m0 0-3-3m3 3 3-3" />
          </svg>
          <div>
            <strong>从云端同步库</strong>
            <span>{{ cloudSubtitle }}</span>
          </div>
        </button>

        <button type="button" class="launch-btn" :disabled="busy" @click="emit('open-existing')">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          </svg>
          <div>
            <strong>打开已有文件夹</strong>
            <span>包含 .v5notes/vault.json</span>
          </div>
        </button>

        <button type="button" class="launch-btn" :disabled="busy" @click="emit('open-default')">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
          </svg>
          <div>
            <strong>使用默认库</strong>
            <span>应用数据目录中的默认库</span>
          </div>
        </button>
      </div>

      <p v-if="error" class="banner-error launch-error" role="alert">{{ error }}</p>

      <div class="launch-foot">
        <button type="button" class="text-link" :disabled="busy" @click="emit('scan')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          扫描本地目录找回已有库
        </button>
      </div>
    </div>
  </section>
</template>
