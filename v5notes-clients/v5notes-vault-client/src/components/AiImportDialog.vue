<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { open as openFileDialog } from '@tauri-apps/plugin-dialog'
import { isTauri } from '@tauri-apps/api/core'
import {
  importAiProvidersJson,
  parseAiImportFile,
  probeLocalAiSources,
  type AiProviderImportCandidate,
  type LocalImportSourceStatus,
} from '../ai'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  imported: [count: number]
}>()

const loading = ref(false)
const importing = ref(false)
const sources = ref<LocalImportSourceStatus[]>([])
const previewTitle = ref<string | null>(null)
const previewCandidates = ref<AiProviderImportCandidate[]>([])
const selectedIndexes = ref<number[]>([])
const errorText = ref<string | null>(null)

async function refreshSources() {
  loading.value = true
  errorText.value = null
  try {
    sources.value = await probeLocalAiSources()
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    loading.value = false
  }
}

watch(
  () => props.open,
  open => {
    if (!open) return
    previewTitle.value = null
    previewCandidates.value = []
    selectedIndexes.value = []
    errorText.value = null
    void refreshSources()
  },
  { immediate: true },
)

const magpieSource = computed(
  () =>
    sources.value.find(s => s.id === 'magpie') ?? {
      id: 'magpie',
      label: 'magpie',
      found: false,
      totalCount: 0,
      importableCount: 0,
      providers: [],
    },
)

const ccSwitchSource = computed(
  () =>
    sources.value.find(s => s.id === 'cc-switch') ?? {
      id: 'cc-switch',
      label: 'cc-switch',
      found: false,
      totalCount: 0,
      importableCount: 0,
      providers: [],
    },
)

function openPreview(title: string, candidates: AiProviderImportCandidate[]) {
  previewTitle.value = title
  previewCandidates.value = candidates
  selectedIndexes.value = candidates.map((_, idx) => idx)
  errorText.value = null
}

function toggleIndex(idx: number) {
  if (selectedIndexes.value.includes(idx)) {
    selectedIndexes.value = selectedIndexes.value.filter(i => i !== idx)
  } else {
    selectedIndexes.value = [...selectedIndexes.value, idx]
  }
}

async function handlePickFile() {
  errorText.value = null
  if (!isTauri()) {
    errorText.value = '请在桌面客户端中选择本地 JSON 配置文件'
    return
  }
  try {
    const picked = await openFileDialog({
      directory: false,
      multiple: false,
      title: '选择服务商配置文件',
      filters: [{ name: 'JSON 配置', extensions: ['json'] }],
    })
    if (typeof picked !== 'string' || !picked) return
    const parsed = await parseAiImportFile(picked)
    const fileName = picked.split(/[/\\]/).pop() || '配置文件'
    openPreview(`从文件导入 · ${fileName}`, parsed)
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  }
}

async function confirmImportSelected() {
  const chosen = selectedIndexes.value
    .map(idx => previewCandidates.value[idx])
    .filter((item): item is AiProviderImportCandidate => Boolean(item))
  if (!chosen.length) {
    errorText.value = '请至少勾选一个要导入的服务商'
    return
  }
  importing.value = true
  errorText.value = null
  try {
    const payload = chosen.map(item => ({
      preset: item.preset,
      name: item.name,
      apiType: item.apiType,
      baseUrl: item.baseUrl,
      modelsUrl: item.modelsUrl ?? null,
      proxyUrl: item.proxyUrl ?? null,
      requestFormat: item.requestFormat,
      models: item.models,
      defaultModel: item.defaultModel ?? null,
      apiKey: item.apiKey ?? undefined,
    }))
    const saved = await importAiProvidersJson(JSON.stringify(payload))
    emit('imported', saved.length)
    emit('close')
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="imp-backdrop" @click.self="emit('close')">
      <div class="imp-dialog" role="dialog" aria-modal="true" aria-label="导入服务商">
        <header class="imp-head">
          <div>
            <h3>{{ previewTitle || '导入服务商' }}</h3>
            <p>
              {{
                previewTitle
                  ? `共识别到 ${previewCandidates.length} 个服务商，请勾选需要导入的项目。`
                  : '从本机的 magpie 或 cc-switch 读取服务商配置，不会发送到网络。'
              }}
            </p>
          </div>
          <button type="button" class="imp-close" aria-label="关闭" @click="emit('close')">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" />
            </svg>
          </button>
        </header>

        <!-- 列表视图：探测本机应用与本地文件 -->
        <div v-if="!previewTitle" class="imp-body">
          <div class="imp-source-row">
            <div class="imp-source-left">
              <span class="imp-app-badge magpie" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <path d="M4 17c4.5-1 7.5-4.2 9.5-9.5 1.8.8 3.2 2.2 4.5 4.2-2.8 3-6.5 5-14 5.3Z" />
                  <circle cx="14.5" cy="9.5" r="1" fill="currentColor" stroke="none" />
                </svg>
              </span>
              <div class="imp-source-copy">
                <strong>magpie</strong>
                <span>
                  {{
                    loading
                      ? '正在扫描…'
                      : magpieSource.found
                        ? `可导入 ${magpieSource.importableCount} 个，共 ${magpieSource.totalCount} 个`
                        : '未找到'
                  }}
                </span>
              </div>
            </div>
            <button
              type="button"
              class="imp-btn"
              :disabled="loading || !magpieSource.found || !magpieSource.importableCount"
              @click="openPreview('从 magpie 导入', magpieSource.providers)"
            >
              预览
            </button>
          </div>

          <div class="imp-source-row">
            <div class="imp-source-left">
              <span class="imp-app-badge ccswitch" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <path d="M12 3v4M12 17v4M4.2 7.5l3.5 2M16.3 14.5l3.5 2M4.2 16.5l3.5-2M16.3 9.5l3.5-2" />
                </svg>
              </span>
              <div class="imp-source-copy">
                <strong>cc-switch</strong>
                <span>
                  {{
                    loading
                      ? '正在扫描…'
                      : ccSwitchSource.found
                        ? `可导入 ${ccSwitchSource.importableCount} 个，共 ${ccSwitchSource.totalCount} 个`
                        : '未找到'
                  }}
                </span>
              </div>
            </div>
            <button
              type="button"
              class="imp-btn"
              :disabled="loading || !ccSwitchSource.found || !ccSwitchSource.importableCount"
              @click="openPreview('从 cc-switch 导入', ccSwitchSource.providers)"
            >
              预览
            </button>
          </div>

          <div class="imp-divider" />

          <div class="imp-source-row">
            <div class="imp-source-left">
              <span class="imp-app-badge file" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <path d="M7 3h7l5 5v13H7z" />
                  <path d="M14 3v5h5" />
                </svg>
              </span>
              <div class="imp-source-copy">
                <strong>从文件导入</strong>
                <span>支持 magpie JSON、cc-switch 数据库或 config.json</span>
              </div>
            </div>
            <button type="button" class="imp-btn" @click="handlePickFile">选择文件…</button>
          </div>

          <p v-if="errorText" class="imp-error">{{ errorText }}</p>

          <footer class="imp-foot">
            <button type="button" class="imp-btn cancel" @click="emit('close')">取消</button>
          </footer>
        </div>

        <!-- 预览确认视图 -->
        <div v-else class="imp-body">
          <div class="imp-preview-list">
            <label
              v-for="(item, idx) in previewCandidates"
              :key="`${item.name}-${idx}`"
              class="imp-preview-item"
            >
              <input
                type="checkbox"
                :checked="selectedIndexes.includes(idx)"
                @change="toggleIndex(idx)"
              />
              <div class="imp-preview-copy">
                <div class="imp-preview-title">
                  <strong>{{ item.name }}</strong>
                  <span class="imp-tag">{{ item.apiType === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容' }}</span>
                  <span v-if="item.hasKey" class="imp-tag ok">含密钥</span>
                </div>
                <div class="imp-preview-sub">{{ item.baseUrl }}</div>
              </div>
            </label>
          </div>

          <p v-if="errorText" class="imp-error">{{ errorText }}</p>

          <footer class="imp-foot">
            <button type="button" class="imp-btn" @click="previewTitle = null">返回</button>
            <button
              type="button"
              class="imp-btn primary"
              :disabled="importing || !selectedIndexes.length"
              @click="confirmImportSelected"
            >
              {{ importing ? '导入中…' : `导入所选 (${selectedIndexes.length})` }}
            </button>
          </footer>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.imp-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1220;
  background: rgba(15, 23, 42, 0.44);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.imp-dialog {
  width: min(500px, 100%);
  max-height: 86vh;
  overflow-y: auto;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.22);
  padding: 22px 24px 20px;
}
.imp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}
.imp-head h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}
.imp-head p {
  margin: 5px 0 0;
  font-size: 12.5px;
  color: var(--muted, #6b7280);
}
.imp-close {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--muted, #6b7280);
  cursor: pointer;
}
.imp-close:hover {
  background: var(--surface, #f3f4f6);
  color: var(--ink, #111827);
}
.imp-close svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
}
.imp-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.imp-source-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0;
}
.imp-source-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.imp-app-badge {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 10px;
  background: var(--surface, #f3f4f6);
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 85%, transparent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ink, #111827);
}
.imp-app-badge.ccswitch {
  color: #ea580c;
}
.imp-app-badge.file {
  background: transparent;
  border-color: transparent;
  color: var(--muted, #6b7280);
}
.imp-app-badge svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.imp-source-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.imp-source-copy strong {
  font-size: 13.5px;
  font-weight: 600;
}
.imp-source-copy span {
  font-size: 12px;
  color: var(--muted, #6b7280);
}
.imp-divider {
  height: 1px;
  background: var(--line, #e5e7eb);
  margin: 2px 0;
}
.imp-btn {
  border: 1px solid var(--line, #d1d5db);
  border-radius: 8px;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  padding: 6px 14px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: background 0.14s ease, border-color 0.14s ease;
}
.imp-btn:hover:not(:disabled) {
  background: var(--surface, #f3f4f6);
  border-color: color-mix(in srgb, var(--muted, #6b7280) 45%, var(--line, #d1d5db));
}
.imp-btn:disabled {
  opacity: 0.45;
  cursor: default;
  box-shadow: none;
}
.imp-btn.cancel {
  background: var(--surface, #f3f4f6);
  border-color: transparent;
}
.imp-btn.primary {
  background: var(--accent, #2563eb);
  color: #fff;
  border-color: transparent;
}
.imp-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}
.imp-preview-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
}
.imp-preview-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 10px;
  background: var(--bg, #f9fafb);
  cursor: pointer;
}
.imp-preview-copy {
  flex: 1;
  min-width: 0;
}
.imp-preview-title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.imp-preview-sub {
  font-size: 11.5px;
  color: var(--muted, #6b7280);
  margin-top: 2px;
  word-break: break-all;
}
.imp-tag {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--panel, #fff);
  border: 1px solid var(--line, #e5e7eb);
  color: var(--muted, #4b5563);
}
.imp-tag.ok {
  color: #15803d;
  border-color: rgba(21, 128, 61, 0.25);
  background: rgba(21, 128, 61, 0.08);
}
.imp-error {
  margin: 0;
  font-size: 12px;
  color: var(--danger, #dc2626);
}
</style>
