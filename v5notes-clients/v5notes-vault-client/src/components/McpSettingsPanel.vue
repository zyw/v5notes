<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { isTauri } from '@tauri-apps/api/core'
import {
  buildHttpClientSnippet,
  buildStdioClientSnippet,
  clearMcpAudit,
  DEFAULT_MCP_SETTINGS,
  getMcpStatus,
  getMcpToken,
  listMcpAudit,
  MCP_CLIENTS,
  resetMcpToken,
  saveMcpSettings,
  toggleMcpHttp,
  type McpAuditEntry,
  type McpClientId,
  type McpHttpAccessLevel,
  type McpSettings,
  type McpStatusPayload,
  type McpStdioPermission,
  type McpStdioVaultPolicy,
} from '../mcp'
import { listVaultRegistry } from '../vault/recent'
import McpClientSelect from './McpClientSelect.vue'

const status = ref<McpStatusPayload>({
  running: false,
  endpoint: null,
  port: null,
  tokenPreview: '••••••••',
  binaryPath: 'v5notes-vault',
  dataDir: '<app-config-dir>',
  settings: { ...DEFAULT_MCP_SETTINGS },
})
const auditLogs = ref<McpAuditEntry[]>([])
const httpClient = ref<McpClientId>('claude-code')
const stdioClient = ref<McpClientId>('claude-code')
const portInput = ref('')
const notice = ref<string | null>(null)
const showVaultModal = ref(false)
const confirmResetOpen = ref(false)
const refreshing = ref(false)

function showNotice(msg: string) {
  notice.value = msg
  setTimeout(() => {
    if (notice.value === msg) notice.value = null
  }, 2600)
}

async function refresh() {
  refreshing.value = true
  try {
    const [st, logs] = await Promise.all([getMcpStatus(), listMcpAudit()])
    status.value = st
    portInput.value = st.settings.httpPort ? String(st.settings.httpPort) : ''
    auditLogs.value = logs
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  } finally {
    refreshing.value = false
  }
}

onMounted(() => {
  void refresh()
})

const registeredVaults = computed(() => listVaultRegistry())

const allowedVaultCount = computed(() => {
  const overrides = status.value.settings.vaultAccessOverrides
  return registeredVaults.value.filter(v => overrides[v.rootPath]).length
})

const selectedHttpSpec = computed(
  () => MCP_CLIENTS.find(c => c.id === httpClient.value) ?? MCP_CLIENTS[0],
)

const selectedStdioSpec = computed(
  () => MCP_CLIENTS.find(c => c.id === stdioClient.value) ?? MCP_CLIENTS[0],
)

const httpSnippetPreview = computed(() => {
  if (!status.value.running || !status.value.endpoint) {
    return { title: '命令', content: '已关闭' }
  }
  return buildHttpClientSnippet(
    httpClient.value,
    status.value.endpoint,
    status.value.tokenPreview,
  )
})

const stdioSnippet = computed(() =>
  buildStdioClientSnippet(
    stdioClient.value,
    status.value.binaryPath,
    status.value.dataDir,
  ),
)

async function updateSettings(patch: Partial<McpSettings>) {
  const next: McpSettings = {
    ...status.value.settings,
    ...patch,
  }
  try {
    status.value = await saveMcpSettings(next)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleToggleHttp(enabled: boolean) {
  try {
    status.value = await toggleMcpHttp(enabled)
    showNotice(enabled ? '本地 MCP HTTP 服务已开启' : '本地 MCP HTTP 服务已关闭')
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function commitPort() {
  const trimmed = portInput.value.trim()
  if (!trimmed) {
    await updateSettings({ httpPort: null })
    return
  }
  const num = Number(trimmed)
  if (!Number.isInteger(num) || num < 1024 || num > 65535) {
    showNotice('端口需为 1024–65535 之间的整数，或留空自动选择')
    portInput.value = status.value.settings.httpPort ? String(status.value.settings.httpPort) : ''
    return
  }
  await updateSettings({ httpPort: num })
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    showNotice(`已复制${label}`)
  } catch {
    showNotice('复制失败，请手动复制')
  }
}

async function handleCopyEndpoint() {
  if (!status.value.endpoint) return
  await copyText(status.value.endpoint, '服务地址')
}

async function handleCopyToken() {
  try {
    const token = await getMcpToken()
    await copyText(token, '访问令牌')
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleResetToken() {
  try {
    status.value = await resetMcpToken()
    confirmResetOpen.value = false
    showNotice('访问令牌已重置，旧客户端需重新配置')
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleCopyHttpConfig() {
  if (!status.value.running || !status.value.endpoint) {
    showNotice('请先开启本地 MCP HTTP 服务')
    return
  }
  try {
    const realToken = await getMcpToken()
    const snippet = buildHttpClientSnippet(httpClient.value, status.value.endpoint, realToken)
    await copyText(snippet.content, `${selectedHttpSpec.value.label} HTTP 配置`)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleCopyStdioConfig() {
  await copyText(stdioSnippet.value.content, `${selectedStdioSpec.value.label} Stdio 配置`)
}

async function handleAddTransferDir() {
  if (!isTauri()) {
    showNotice('请在实际桌面端中选择本地文件夹')
    return
  }
  try {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: '选择允许 MCP 传输文件的本地文件夹',
    })
    if (typeof selected !== 'string' || !selected) return
    const existing = status.value.settings.allowedTransferDirs
    if (existing.includes(selected)) return
    await updateSettings({ allowedTransferDirs: [...existing, selected] })
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleRemoveTransferDir(dir: string) {
  const next = status.value.settings.allowedTransferDirs.filter(d => d !== dir)
  await updateSettings({ allowedTransferDirs: next })
}

async function handleToggleVaultOverride(rootPath: string, allowed: boolean) {
  await updateSettings({
    vaultAccessOverrides: {
      ...status.value.settings.vaultAccessOverrides,
      [rootPath]: allowed,
    },
  })
}

async function handleClearAudit() {
  try {
    await clearMcpAudit()
    auditLogs.value = []
    showNotice('已清除代理活动日志')
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

function formatAuditTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}
</script>

<template>
  <section id="g-mcp" class="mcp-settings">
    <header class="mcp-head">
      <h2>MCP</h2>
      <span v-if="notice" class="mcp-notice">{{ notice }}</span>
    </header>

    <!-- 模式一：使用 V5Notes 会话 (HTTP) -->
    <div class="mcp-group">
      <div class="mcp-group-title">使用 V5Notes 会话 (HTTP)</div>
      <div class="mcp-card">
        <div class="mcp-intro">
          连接到运行中的 V5Notes Vault，操作已打开的知识库；需要审批时，在右侧「AI 助手」页签中确认。
        </div>

        <div class="mcp-row">
          <div class="mcp-row-info">
            <div class="mcp-row-title">允许外部代理 (MCP)</div>
            <div class="mcp-muted">让 Claude Code、Cursor 等工具通过本地服务访问你的知识库会话。</div>
          </div>
          <label class="mcp-switch">
            <input
              type="checkbox"
              :checked="status.settings.httpEnabled"
              @change="handleToggleHttp(($event.target as HTMLInputElement).checked)"
            />
            <span class="mcp-slider" />
          </label>
        </div>

        <div class="mcp-row">
          <div class="mcp-row-info">
            <div class="mcp-row-title">HTTP 端口</div>
            <div class="mcp-muted">设置固定的本机端口；留空则自动选择。</div>
          </div>
          <input
            v-model="portInput"
            type="text"
            class="mcp-port-input"
            placeholder="自动"
            @blur="commitPort"
            @keydown.enter="commitPort"
          />
        </div>

        <div class="mcp-row">
          <div class="mcp-row-info">
            <div class="mcp-row-title">访问级别</div>
            <div class="mcp-muted">
              “观察”只读；“询问”低风险自动执行，其余在 AI 助手页签批准；“全部允许”包括高危操作，无需审批。
            </div>
          </div>
          <div class="mcp-seg-3">
            <button
              v-for="opt in [
                { id: 'observe', label: '观察' },
                { id: 'ask', label: '询问' },
                { id: 'allow-all', label: '全部允许' },
              ] as const"
              :key="opt.id"
              type="button"
              class="mcp-seg-btn"
              :class="{ active: status.settings.httpAccessLevel === opt.id }"
              @click="updateSettings({ httpAccessLevel: opt.id as McpHttpAccessLevel })"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <div class="mcp-row">
          <div class="mcp-row-info">
            <div class="mcp-row-title">地址</div>
            <div class="mcp-muted mcp-mono">{{ status.endpoint || '已关闭' }}</div>
          </div>
          <button
            type="button"
            class="mcp-btn"
            :disabled="!status.endpoint"
            @click="handleCopyEndpoint"
          >
            复制地址
          </button>
        </div>

        <div class="mcp-row">
          <div class="mcp-row-info">
            <div class="mcp-row-title">访问令牌</div>
            <div class="mcp-muted">
              客户端必须携带它（{{ status.tokenPreview }}）。重置后所有客户端都会断开。
            </div>
          </div>
          <div class="mcp-actions">
            <button type="button" class="mcp-btn" @click="handleCopyToken">复制令牌</button>
            <button
              v-if="!confirmResetOpen"
              type="button"
              class="mcp-btn is-danger"
              @click="confirmResetOpen = true"
            >
              重置令牌
            </button>
            <template v-else>
              <button type="button" class="mcp-btn" @click="confirmResetOpen = false">取消</button>
              <button type="button" class="mcp-btn is-danger-solid" @click="handleResetToken">确认重置</button>
            </template>
          </div>
        </div>

        <div class="mcp-block-row">
          <div class="mcp-row-title">客户端配置</div>
          <div class="mcp-muted">选择客户端并复制 HTTP 配置。上方访问权限对所有通过 HTTP 接入的客户端生效。</div>
          <McpClientSelect
            v-model="httpClient"
            :options="MCP_CLIENTS"
            mode="http"
            aria-label="选择 HTTP 接入客户端"
          />
          <div class="mcp-muted">{{ selectedHttpSpec.httpHint }}</div>
          <div class="mcp-code-box">
            <div class="mcp-code-head">
              <span>{{ httpSnippetPreview.title }}</span>
              <button
                type="button"
                class="mcp-btn small"
                :disabled="!status.running"
                @click="handleCopyHttpConfig"
              >
                复制配置
              </button>
            </div>
            <pre class="mcp-code">{{ httpSnippetPreview.content }}</pre>
          </div>
          <div class="mcp-muted">预览已隐藏令牌；复制配置会包含真实令牌，请使用用户级配置且不要提交。</div>
        </div>
      </div>
    </div>

    <!-- 模式二：无需打开 V5Notes (Stdio) -->
    <div class="mcp-group">
      <div class="mcp-group-title">无需打开 V5Notes (Stdio)</div>
      <div class="mcp-card">
        <div class="mcp-intro">
          由客户端启动独立服务，按需访问已授权的知识库。此处权限与 HTTP 独立，没有窗口处理审批。
        </div>

        <div class="mcp-row">
          <div class="mcp-row-info">
            <div class="mcp-row-title">代理权限</div>
            <div class="mcp-muted">
              只读：列目录、读笔记。可写入笔记：仅放行新建与追加。全部允许：含覆写、删除与传输。
            </div>
          </div>
          <div class="mcp-seg-3">
            <button
              v-for="opt in [
                { id: 'read-only', label: '只读' },
                { id: 'write-notes', label: '可写入笔记' },
                { id: 'allow-all', label: '全部允许' },
              ] as const"
              :key="opt.id"
              type="button"
              class="mcp-seg-btn"
              :class="{ active: status.settings.stdioPermission === opt.id }"
              @click="updateSettings({ stdioPermission: opt.id as McpStdioPermission })"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <div class="mcp-row">
          <div class="mcp-row-info">
            <div class="mcp-row-title">对代理开放的知识库</div>
            <div class="mcp-muted">
              已授权 {{ allowedVaultCount }} / {{ registeredVaults.length }} 个库。也可在具体库设置中勾选「允许 MCP 代理访问此库」。
            </div>
          </div>
          <div class="mcp-actions">
            <button type="button" class="mcp-btn" @click="showVaultModal = true">查看</button>
            <div class="mcp-seg-3">
              <button
                v-for="opt in [
                  { id: 'deny', label: '不允许' },
                  { id: 'follow-vault', label: '跟随库设定' },
                  { id: 'allow-all', label: '全部允许' },
                ] as const"
                :key="opt.id"
                type="button"
                class="mcp-seg-btn"
                :class="{ active: status.settings.stdioVaultPolicy === opt.id }"
                @click="updateSettings({ stdioVaultPolicy: opt.id as McpStdioVaultPolicy })"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>
        </div>

        <div class="mcp-row">
          <div class="mcp-row-info">
            <div class="mcp-row-title">允许文件传输的本地文件夹</div>
            <div v-if="!status.settings.allowedTransferDirs.length" class="mcp-muted">
              尚未添加。添加文件夹后，代理才能使用 import_local_file 和 export_vault_file。
            </div>
            <ul v-else class="mcp-dir-list">
              <li v-for="dir in status.settings.allowedTransferDirs" :key="dir">
                <span class="mcp-mono">{{ dir }}</span>
                <button type="button" class="mcp-link-del" @click="handleRemoveTransferDir(dir)">移除</button>
              </li>
            </ul>
          </div>
          <button type="button" class="mcp-btn" @click="handleAddTransferDir">添加文件夹…</button>
        </div>

        <div class="mcp-block-row">
          <div class="mcp-row-title">接入客户端</div>
          <div class="mcp-muted">
            复制下方所选客户端的配置。客户端需要时会自己启动 v5notes-vault mcp-serve，无需端口和令牌。
          </div>
          <McpClientSelect
            v-model="stdioClient"
            :options="MCP_CLIENTS"
            mode="stdio"
            aria-label="选择 Stdio 接入客户端"
          />
          <div class="mcp-muted">{{ selectedStdioSpec.stdioHint }}</div>
          <div class="mcp-code-box">
            <div class="mcp-code-head">
              <span>{{ stdioSnippet.title }}</span>
              <button type="button" class="mcp-btn small" @click="handleCopyStdioConfig">复制配置</button>
            </div>
            <pre class="mcp-code">{{ stdioSnippet.content }}</pre>
          </div>
        </div>
      </div>
    </div>

    <!-- 代理活动审计日志 -->
    <div class="mcp-group">
      <div class="mcp-card">
        <div class="mcp-row">
          <div class="mcp-row-info">
            <div class="mcp-row-title">代理活动</div>
            <div class="mcp-muted">
              {{
                auditLogs.length
                  ? `最近 ${auditLogs.length} 条记录，保留 30 天，不含输出内容。`
                  : '暂无记录。代理的每次调用会列在这里，保留 30 天，不含输出内容。'
              }}
            </div>
          </div>
          <div class="mcp-actions">
            <button
              type="button"
              class="mcp-btn"
              :disabled="refreshing"
              @click="refresh"
            >
              <svg viewBox="0 0 16 16" :class="{ spinning: refreshing }" aria-hidden="true">
                <path d="M12.9 8.5A5.1 5.1 0 1 1 11.2 4.1" />
                <path d="M11.6 1.9v3h-3" />
              </svg>
              刷新
            </button>
            <button
              type="button"
              class="mcp-btn is-danger"
              :disabled="!auditLogs.length"
              @click="handleClearAudit"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.2 4.6h9.6M6.4 4.6V3.2h3.2v1.4M4.4 4.6l.6 8a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8" />
              </svg>
              清除
            </button>
          </div>
        </div>

        <div v-if="auditLogs.length" class="mcp-audit-list">
          <div v-for="item in auditLogs" :key="item.id" class="mcp-audit-item">
            <div class="mcp-audit-main">
              <span class="mcp-badge">{{ item.mode.toUpperCase() }}</span>
              <strong class="mcp-mono">{{ item.tool }}</strong>
              <span v-if="item.vaultName" class="mcp-muted">{{ item.vaultName }}</span>
              <span v-if="item.targetPath" class="mcp-muted mcp-mono">{{ item.targetPath }}</span>
            </div>
            <div class="mcp-audit-meta">
              <span class="mcp-decision" :class="item.decision">{{ item.decision }}</span>
              <span class="mcp-muted">{{ item.durationMs }} ms</span>
              <span class="mcp-muted">{{ formatAuditTime(item.timestamp) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <Teleport to="body">
      <div v-if="showVaultModal" class="mcp-modal-backdrop" @click.self="showVaultModal = false">
        <div class="mcp-modal">
          <header class="mcp-modal-head">
            <h3>对代理开放的知识库</h3>
            <button type="button" class="mcp-btn small" @click="showVaultModal = false">关闭</button>
          </header>
          <p v-if="!registeredVaults.length" class="mcp-muted">暂无已注册的知识库。</p>
          <div v-else class="mcp-vault-list">
            <div v-for="v in registeredVaults" :key="v.rootPath" class="mcp-vault-row">
              <div>
                <div class="mcp-row-title">{{ v.name }}</div>
                <div class="mcp-muted mcp-mono">{{ v.rootPath }}</div>
              </div>
              <label class="mcp-switch">
                <input
                  type="checkbox"
                  :checked="Boolean(status.settings.vaultAccessOverrides[v.rootPath])"
                  @change="
                    handleToggleVaultOverride(
                      v.rootPath,
                      ($event.target as HTMLInputElement).checked,
                    )
                  "
                />
                <span class="mcp-slider" />
              </label>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.mcp-settings {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.mcp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.mcp-head h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}
.mcp-notice {
  font-size: 12px;
  color: var(--accent, #2563eb);
}
.mcp-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.mcp-group-title {
  font-size: 13px;
  font-weight: 600;
}
.mcp-card {
  background: var(--panel, #fff);
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 12px;
  overflow: hidden;
}
.mcp-intro {
  padding: 12px 16px;
  font-size: 12.5px;
  color: var(--muted, #6b7280);
  border-bottom: 1px solid var(--line, #e5e7eb);
}
.mcp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 16px;
  border-top: 1px solid var(--line, #e5e7eb);
}
.mcp-card > .mcp-row:first-child {
  border-top: none;
}
.mcp-block-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px;
  border-top: 1px solid var(--line, #e5e7eb);
}
.mcp-row-info {
  flex: 1;
  min-width: 0;
}
.mcp-row-title {
  font-size: 13.5px;
  font-weight: 600;
}
.mcp-muted {
  font-size: 12px;
  color: var(--muted, #6b7280);
  margin-top: 2px;
}
.mcp-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  word-break: break-all;
}
.mcp-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.mcp-port-input {
  width: 110px;
  border: 1px solid var(--line, #d1d5db);
  border-radius: 8px;
  background: var(--bg, #f9fafb);
  color: var(--ink, #111827);
  padding: 6px 10px;
  font-size: 12.5px;
  text-align: center;
}
.mcp-code-box {
  background: var(--bg, #f3f4f6);
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 9px;
  padding: 10px 12px;
}
.mcp-code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--muted, #6b7280);
  margin-bottom: 6px;
}
.mcp-code {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-all;
}
.mcp-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 94%, transparent);
  border-radius: 8px;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  font-family: var(--font-ui, inherit);
  font-size: 12px;
  font-weight: 550;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: 0 1px 2px color-mix(in srgb, #000 4%, transparent);
  transition:
    border-color 0.14s ease,
    background 0.14s ease,
    color 0.14s ease,
    box-shadow 0.14s ease,
    transform 0.12s ease;
}
.mcp-btn svg {
  width: 13px;
  height: 13px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.mcp-btn svg.spinning {
  animation: mcp-spin 0.75s linear infinite;
}
@keyframes mcp-spin {
  to {
    transform: rotate(360deg);
  }
}
.mcp-btn:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--accent, #2f5b48) 44%, var(--line, #d1d5db));
  background: color-mix(in srgb, var(--accent, #2f5b48) 6%, var(--panel, #fff));
  color: var(--accent, #2f5b48);
}
.mcp-btn:active:not(:disabled) {
  transform: translateY(0.5px);
}
.mcp-btn:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent, #2f5b48) 55%, transparent);
  outline-offset: 2px;
}
.mcp-btn.small {
  height: 26px;
  min-height: 26px;
  padding: 0 10px;
  border-radius: 7px;
  font-size: 11.5px;
  box-shadow: none;
}
.mcp-btn.is-danger {
  background: color-mix(in srgb, var(--danger, #8a3b2e) 6%, var(--panel, #fff));
  border-color: color-mix(in srgb, var(--danger, #8a3b2e) 28%, var(--line, #d1d5db));
  color: var(--danger, #8a3b2e);
}
.mcp-btn.is-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger, #8a3b2e) 13%, var(--panel, #fff));
  border-color: color-mix(in srgb, var(--danger, #8a3b2e) 48%, var(--line, #d1d5db));
  color: var(--danger, #8a3b2e);
}
.mcp-btn.is-danger-solid {
  background: var(--danger, #8a3b2e);
  border-color: var(--danger, #8a3b2e);
  color: #fff;
  font-weight: 600;
}
.mcp-btn.is-danger-solid:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger, #8a3b2e) 86%, #000);
  border-color: color-mix(in srgb, var(--danger, #8a3b2e) 86%, #000);
  color: #fff;
}
:root[data-color-mode='dark'] .mcp-btn.is-danger-solid {
  color: #1c1512;
}
.mcp-btn:disabled {
  opacity: 0.45;
  cursor: default;
  box-shadow: none;
}
.mcp-seg-3 {
  display: inline-grid;
  grid-template-columns: repeat(3, auto);
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: var(--bg, #f3f4f6);
  border: 1px solid var(--line, #e5e7eb);
}
.mcp-seg-btn {
  border: none;
  background: transparent;
  color: var(--muted, #6b7280);
  padding: 5px 10px;
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.mcp-seg-btn.active {
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.mcp-switch {
  position: relative;
  display: inline-block;
  width: 40px;
  height: 22px;
  flex-shrink: 0;
}
.mcp-switch input {
  opacity: 0;
  width: 0;
  height: 0;
}
.mcp-slider {
  position: absolute;
  inset: 0;
  background: #cbd5e1;
  border-radius: 999px;
  cursor: pointer;
  transition: background 0.18s;
}
.mcp-slider::before {
  content: '';
  position: absolute;
  width: 18px;
  height: 18px;
  left: 2px;
  top: 2px;
  background: #fff;
  border-radius: 50%;
  transition: transform 0.18s;
}
.mcp-switch input:checked + .mcp-slider {
  background: #16a34a;
}
.mcp-switch input:checked + .mcp-slider::before {
  transform: translateX(18px);
}
.mcp-dir-list {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mcp-dir-list li {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.mcp-link-del {
  border: none;
  background: transparent;
  color: var(--danger, #dc2626);
  font-size: 11.5px;
  cursor: pointer;
}
.mcp-audit-list {
  border-top: 1px solid var(--line, #e5e7eb);
  max-height: 260px;
  overflow-y: auto;
}
.mcp-audit-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 16px;
  border-top: 1px solid var(--line, #f1f5f9);
  font-size: 12px;
}
.mcp-audit-item:first-child {
  border-top: none;
}
.mcp-audit-main,
.mcp-audit-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.mcp-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--bg, #e5e7eb);
}
.mcp-decision {
  font-size: 11px;
  font-weight: 600;
}
.mcp-decision.allowed,
.mcp-decision.approved {
  color: #15803d;
}
.mcp-decision.denied,
.mcp-decision.error {
  color: var(--danger, #dc2626);
}
.mcp-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1200;
  background: rgba(15, 23, 42, 0.42);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.mcp-modal {
  width: min(460px, 100%);
  max-height: 80vh;
  overflow-y: auto;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 12px;
  padding: 18px;
}
.mcp-modal-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.mcp-modal-head h3 {
  margin: 0;
  font-size: 15px;
}
.mcp-vault-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.mcp-vault-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
  border-top: 1px solid var(--line, #e5e7eb);
}
.mcp-vault-row:first-child {
  border-top: none;
}
</style>
