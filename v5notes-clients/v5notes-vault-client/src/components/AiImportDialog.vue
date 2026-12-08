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
  type SkippedImportItem,
} from '../ai'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  imported: [count: number]
}>()

type Step = 'sources' | 'preview' | 'summary'

interface ImportSummaryState {
  createdCount: number
  updatedCount: number
  skippedCount: number
  importedMagpieGateway: boolean
  reasonCounts: { reason: string; count: number }[]
}

const step = ref<Step>('sources')
const loading = ref(false)
const importing = ref(false)
const sources = ref<LocalImportSourceStatus[]>([])
const previewCandidates = ref<AiProviderImportCandidate[]>([])
const previewSkipped = ref<SkippedImportItem[]>([])
const selectedIndexes = ref<number[]>([])
const summary = ref<ImportSummaryState | null>(null)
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
    step.value = 'sources'
    previewCandidates.value = []
    previewSkipped.value = []
    selectedIndexes.value = []
    summary.value = null
    errorText.value = null
    void refreshSources()
  },
  { immediate: true },
)

const magpieSource = computed<LocalImportSourceStatus>(
  () =>
    sources.value.find(s => s.id === 'magpie') ?? {
      id: 'magpie',
      label: 'magpie',
      found: false,
      totalCount: 0,
      importableCount: 0,
      providers: [],
      skipped: [],
    },
)

const ccSwitchSource = computed<LocalImportSourceStatus>(
  () =>
    sources.value.find(s => s.id === 'cc-switch') ?? {
      id: 'cc-switch',
      label: 'cc-switch',
      found: false,
      totalCount: 0,
      importableCount: 0,
      providers: [],
      skipped: [],
    },
)

const allSelected = computed(
  () =>
    previewCandidates.value.length > 0 &&
    selectedIndexes.value.length === previewCandidates.value.length,
)

function openPreview(candidates: AiProviderImportCandidate[], skipped: SkippedImportItem[]) {
  previewCandidates.value = candidates
  previewSkipped.value = skipped
  selectedIndexes.value = candidates.map((_, idx) => idx)
  errorText.value = null
  step.value = 'preview'
}

function toggleSelectAll() {
  if (allSelected.value) {
    selectedIndexes.value = []
  } else {
    selectedIndexes.value = previewCandidates.value.map((_, idx) => idx)
  }
}

function toggleIndex(idx: number) {
  if (selectedIndexes.value.includes(idx)) {
    selectedIndexes.value = selectedIndexes.value.filter(i => i !== idx)
  } else {
    selectedIndexes.value = [...selectedIndexes.value, idx]
  }
}

function extractHostLabel(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl)
    return parsed.host || baseUrl
  } catch {
    return baseUrl
  }
}

function buildMetaLine(item: AiProviderImportCandidate): string {
  const parts: string[] = [
    item.sourceLabel || '本地配置',
    item.apiType === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容',
    extractHostLabel(item.baseUrl),
  ]
  if (item.hasKey) parts.push('已保存密钥')
  parts.push(`${item.models.length} 个模型`)
  if (item.note) parts.push(item.note)
  return parts.join(' · ')
}

async function handlePickFile() {
  errorText.value = null
  if (!isTauri()) {
    errorText.value = '请在桌面客户端中选择本地配置文件'
    return
  }
  try {
    const picked = await openFileDialog({
      directory: false,
      multiple: false,
      title: '选择服务商配置文件',
      filters: [{ name: '服务商配置', extensions: ['json', 'db', 'sqlite', 'sqlite3'] }],
    })
    if (typeof picked !== 'string' || !picked) return
    const parsed = await parseAiImportFile(picked)
    openPreview(parsed.providers, parsed.skipped)
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  }
}

async function confirmImportSelected() {
  const chosenSet = new Set(selectedIndexes.value)
  const chosen = previewCandidates.value.filter((_, idx) => chosenSet.has(idx))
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
      enabled: true,
      models: item.models,
      defaultModel: item.defaultModel ?? null,
      apiKey: item.apiKey ?? undefined,
    }))
    const report = await importAiProvidersJson(JSON.stringify(payload))

    const reasonMap = new Map<string, number>()
    for (const s of previewSkipped.value) {
      reasonMap.set(s.reason, (reasonMap.get(s.reason) ?? 0) + 1)
    }
    const uncheckedCount = previewCandidates.value.length - chosen.length
    if (uncheckedCount > 0) {
      reasonMap.set('未勾选导入', (reasonMap.get('未勾选导入') ?? 0) + uncheckedCount)
    }

    summary.value = {
      createdCount: report.createdCount,
      updatedCount: report.updatedCount,
      skippedCount: previewSkipped.value.length + uncheckedCount,
      importedMagpieGateway: chosen.some(item => item.isGateway),
      reasonCounts: Array.from(reasonMap.entries()).map(([reason, count]) => ({ reason, count })),
    }
    step.value = 'summary'
    emit('imported', report.providers.length)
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
      <div
        class="imp-dialog"
        :class="{ wide: step === 'preview' }"
        role="dialog"
        aria-modal="true"
        aria-label="导入服务商"
      >
        <header class="imp-head">
          <div>
            <h3>
              {{
                step === 'sources'
                  ? '导入服务商'
                  : step === 'preview'
                    ? '选择要导入的内容'
                    : '导入完成'
              }}
            </h3>
            <p v-if="step === 'sources'">
              从本机的 magpie 或 cc-switch 读取服务商配置，不会发送到网络。
            </p>
            <p v-else-if="step === 'preview'">
              检查 V5Notes 找到的内容；确认导入前不会写入任何内容。
            </p>
          </div>
          <button type="button" class="imp-close" aria-label="关闭" @click="emit('close')">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" />
            </svg>
          </button>
        </header>

        <!-- 步骤 1：选择来源 -->
        <div v-if="step === 'sources'" class="imp-body">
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
              :disabled="loading || !magpieSource.found"
              @click="openPreview(magpieSource.providers, magpieSource.skipped)"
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
              :disabled="loading || !ccSwitchSource.found"
              @click="openPreview(ccSwitchSource.providers, ccSwitchSource.skipped)"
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

        <!-- 步骤 2：预览勾选 & 无法导入列表 -->
        <div v-else-if="step === 'preview'" class="imp-body">
          <button
            v-if="previewCandidates.length"
            type="button"
            class="imp-select-all"
            @click="toggleSelectAll"
          >
            <svg viewBox="0 0 20 20" class="imp-check-icon" aria-hidden="true">
              <circle cx="10" cy="10" r="8" />
              <path v-if="allSelected" d="m6.5 10.2 2.3 2.3 4.7-4.8" />
            </svg>
            <span>已选择 {{ selectedIndexes.length }}/{{ previewCandidates.length }} 个</span>
          </button>

          <div class="imp-preview-scroll">
            <div v-if="previewCandidates.length" class="imp-preview-list">
              <label
                v-for="(item, idx) in previewCandidates"
                :key="`${item.name}-${idx}`"
                class="imp-preview-item"
                :class="{ checked: selectedIndexes.includes(idx) }"
              >
                <input
                  type="checkbox"
                  class="imp-checkbox"
                  :checked="selectedIndexes.includes(idx)"
                  @change="toggleIndex(idx)"
                />
                <span
                  class="imp-proto-icon"
                  :class="item.apiType === 'anthropic' ? 'anthropic' : 'openai'"
                  aria-hidden="true"
                >
                  <svg v-if="item.apiType === 'anthropic'" viewBox="0 0 24 24">
                    <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" />
                  </svg>
                  <svg v-else viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="8.5" />
                    <path d="M8.5 9.5c1.2-2 5.8-2 7 0s-1 5.5-3.5 5.5-4.7-3.5-3.5-5.5Z" />
                  </svg>
                </span>
                <div class="imp-preview-copy">
                  <strong>{{ item.name }}</strong>
                  <div class="imp-preview-sub">{{ buildMetaLine(item) }}</div>
                </div>
              </label>
            </div>

            <div v-if="previewSkipped.length" class="imp-skipped-section">
              <div class="imp-skipped-head">
                <svg viewBox="0 0 20 20" class="imp-warn-icon" aria-hidden="true">
                  <circle cx="10" cy="10" r="8" />
                  <path d="M10 6.2v4.6M10 13.8h.01" />
                </svg>
                <span>无法导入 ({{ previewSkipped.length }} 个)</span>
              </div>
              <div class="imp-skipped-list">
                <div
                  v-for="(skip, idx) in previewSkipped"
                  :key="`${skip.name}-${idx}`"
                  class="imp-skipped-item"
                >
                  <svg viewBox="0 0 20 20" class="imp-warn-icon" aria-hidden="true">
                    <circle cx="10" cy="10" r="8" />
                    <path d="M10 6.2v4.6M10 13.8h.01" />
                  </svg>
                  <div class="imp-skipped-copy">
                    <div class="imp-skipped-name">{{ skip.name }}</div>
                    <div class="imp-skipped-sub">{{ skip.sourceLabel }} · {{ skip.reason }}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <p v-if="errorText" class="imp-error">{{ errorText }}</p>

          <footer class="imp-foot">
            <button type="button" class="imp-btn" @click="step = 'sources'">返回</button>
            <button
              type="button"
              class="imp-btn primary"
              :disabled="importing || !selectedIndexes.length"
              @click="confirmImportSelected"
            >
              {{ importing ? '导入中…' : `导入 (${selectedIndexes.length})` }}
            </button>
          </footer>
        </div>

        <!-- 步骤 3：导入完成摘要 -->
        <div v-else-if="summary" class="imp-body">
          <div class="imp-summary-banner">
            <svg viewBox="0 0 20 20" class="imp-check-icon large" aria-hidden="true">
              <circle cx="10" cy="10" r="8" />
              <path d="m6.5 10.2 2.3 2.3 4.7-4.8" />
            </svg>
            <strong>
              已创建 {{ summary.createdCount }} 个，更新 {{ summary.updatedCount }} 个，跳过
              {{ summary.skippedCount }} 个。
            </strong>
          </div>

          <div class="imp-summary-notes">
            <div v-if="summary.importedMagpieGateway" class="imp-summary-line">
              <svg viewBox="0 0 20 20" class="imp-info-icon" aria-hidden="true">
                <circle cx="10" cy="10" r="8" />
                <path d="M10 9.2v4.5M10 6.4h.01" />
              </svg>
              <span>magpie 网关需要 magpie 正在运行才能响应。</span>
            </div>
            <div
              v-for="item in summary.reasonCounts"
              :key="item.reason"
              class="imp-summary-line"
            >
              <svg viewBox="0 0 20 20" class="imp-info-icon" aria-hidden="true">
                <circle cx="10" cy="10" r="8" />
                <circle cx="10" cy="10" r="1.4" fill="currentColor" stroke="none" />
              </svg>
              <span>{{ item.reason }}：{{ item.count }} 个</span>
            </div>
          </div>

          <footer class="imp-foot">
            <button type="button" class="imp-btn dark" @click="emit('close')">关闭</button>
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
  display: flex;
  flex-direction: column;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.22);
  padding: 22px 24px 20px;
  transition: width 0.16s ease;
}
.imp-dialog.wide {
  width: min(620px, 100%);
}
.imp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
  flex-shrink: 0;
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
  min-height: 0;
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
.imp-select-all {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  align-self: flex-start;
  border: none;
  background: transparent;
  padding: 2px 0;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ink, #111827);
  cursor: pointer;
}
.imp-check-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  fill: none;
  stroke: #16a34a;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.imp-check-icon.large {
  width: 20px;
  height: 20px;
}
.imp-preview-scroll {
  overflow-y: auto;
  max-height: 54vh;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-right: 4px;
}
.imp-preview-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.imp-preview-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 10px;
  background: var(--surface, #f3f4f6);
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}
.imp-preview-item:hover {
  border-color: var(--line, #d1d5db);
}
.imp-checkbox {
  width: 15px;
  height: 15px;
  accent-color: var(--ink, #111827);
  flex-shrink: 0;
  cursor: pointer;
}
.imp-proto-icon {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.imp-proto-icon svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.imp-proto-icon.anthropic {
  color: #d97757;
}
.imp-proto-icon.openai {
  color: var(--ink, #374151);
}
.imp-preview-copy {
  flex: 1;
  min-width: 0;
}
.imp-preview-copy strong {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink, #111827);
}
.imp-preview-sub {
  font-size: 11.5px;
  color: var(--muted, #6b7280);
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.imp-skipped-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 4px;
}
.imp-skipped-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--muted, #6b7280);
}
.imp-warn-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  fill: none;
  stroke: #b45309;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.imp-skipped-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px 12px;
}
.imp-skipped-item {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}
.imp-skipped-item .imp-warn-icon {
  margin-top: 2px;
}
.imp-skipped-copy {
  min-width: 0;
}
.imp-skipped-name {
  font-size: 12.5px;
  color: var(--ink, #374151);
}
.imp-skipped-sub {
  font-size: 11.5px;
  color: var(--muted, #6b7280);
  margin-top: 1px;
}
.imp-summary-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 15px;
  border-radius: 12px;
  background: var(--surface, #f3f4f6);
  font-size: 14px;
  color: var(--ink, #111827);
}
.imp-summary-notes {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 2px 2px 4px;
}
.imp-summary-line {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--muted, #4b5563);
}
.imp-info-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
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
.imp-btn.dark {
  background: #374151;
  color: #fff;
  border-color: transparent;
  padding: 7px 18px;
}
.imp-btn.dark:hover {
  background: #1f2937;
}
.imp-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
  flex-shrink: 0;
}
.imp-error {
  margin: 0;
  font-size: 12px;
  color: var(--danger, #dc2626);
}
</style>
