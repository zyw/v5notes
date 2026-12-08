# V5Notes Vault Client — AI 助手与 MCP 服务设计实现文档

> 适用范围：`v5notes-clients/v5notes-vault-client`（Tauri 2 + Vue 3 + TypeScript + Rust）及核心/社区插件生态（`v5-mindmap`、新建 `v5-mermaid`）。
> 状态：设计评审稿（暂未修改业务代码），配套交互原型见 `v5notes-clients/v5notes-vault-client/design-demos/vault-centric-nav.html`。

---

## 1. 背景与设计目标

`v5notes-vault-client` 已经建立了多库导航、多文档类型注册表（`src/vault/docKinds.ts`）、基于 SimpleMindMap 的思维导图插件（`v5-mindmap`，同时支持 `.mind` 原生文档与 Markdown 内嵌 ` ```mindmap ` 块），以及基于 OS Keychain 的安全凭据管理（`src-tauri/src/lib.rs`）。

本次新增两大核心能力：

1. **内置 AI 助手服务（AI Assistant）**
   - 用户可在本地配置一个或多个 AI 服务商（OpenAI 兼容、Anthropic、自定义网关、本地 Ollama 等），API 密钥仅保存在本机系统钥匙串中。
   - 通过 AI 对话与结构化生成流水线，直接生成并落地三类核心内容：
     - **Markdown 笔记（`.md`）**：新建、续写、改写、总结、基于 `@提及` 多篇库内笔记生成。
     - **思维导图（双形态）**：
       - **Mindmap（原生 `.mind` 文档）**：生成符合 `v5-mindmap` 插件 `MindMapDocument` JSON Schema（`schemaVersion: 1`）的导图文件，直接保存至当前库并可交互编辑。
       - **`mindmap`（Markdown 内嵌围栏块）**：生成 ` ```mindmap ` 代码块（内联 Markdown 标题树/列表树，或 `src=xxx.mind` 引用块），插入 `.md` 笔记后由 `v5-mindmap` 实时渲染。
     - **流程图与图表（Mermaid）**：集成 [mermaid-js/mermaid](https://github.com/mermaid-js/mermaid)，生成 ` ```mermaid ` 代码块（流程图、时序图、状态图、类图、ER 图、甘特图等），经 `mermaid.parse()` 校验与自动修复后实时预览并一键插入或保存。
2. **MCP 服务（Model Context Protocol）**
   - 让外部 AI 编码与知识代理（Claude Code、Cursor、VS Code、Windsurf、Codex、Cherry Studio 等 15 款主流客户端）安全访问本地 Vault 笔记库。
   - 提供**双运行模式**：
     - **Vault 会话模式（HTTP）**：随桌面客户端运行，支持实时审批与访问令牌鉴权。
     - **无需打开客户端模式（Stdio 独立进程 `v5notes-vault mcp-serve`）**：由外部客户端按需拉起，权限独立，按库授权与本地目录白名单隔离。
   - 提供 30 天本地调用审计日志（仅记元数据，不存正文与输出）。

---

## 2. 总体架构

```mermaid
flowchart TB
  subgraph UI["Vue 3 前端层 (WebView)"]
    Settings["SettingsView.vue\n全局设置：AI 助手 / MCP\n库设置：允许 MCP 代理"]
    AIDrawer["WorkspaceView 右侧栏\n大纲 | 查找 | AI 助手 (AiAssistantPanel.vue)"]
    Editor["WorkspaceView.vue\nMarkdown / .mind / Mermaid 渲染"]
  end

  subgraph CoreTS["前端服务层 (src/ai & src/mcp)"]
    AiService["ai/client.ts & ai/generators.ts\nPrompt 模板 / 脱敏 / Schema 校验"]
    MermaidBlock["plugin-host/core/mermaidBlock.ts\nMermaid strict 渲染 & 语法校验"]
    MindmapBridge["v5-mindmap 契约桥接\n.mind JSON / ```mindmap 块"]
    McpUi["mcp/clientTemplates.ts\n15 客户端配置生成器"]
  end

  subgraph Rust["Tauri Rust 后端层 (src-tauri/src/)"]
    Keychain["keychain.rs\nOS Keychain (keyring)"]
    AiHttp["ai/http.rs\nreqwest + Proxy + SSE 流式推送"]
    McpHttp["mcp/http_server.rs\n127.0.0.1 Streamable HTTP + 审批队列"]
    McpStdio["mcp/stdio_server.rs\nv5notes-vault mcp-serve CLI"]
    VaultCore["mcp/vault_ops.rs\n安全路径校验 / 库读写 / 审计日志"]
  end

  UI --> CoreTS
  CoreTS -- "invoke / Tauri Event" --> Rust
  AiHttp --> Keychain
  McpHttp --> Keychain
  McpHttp --> VaultCore
  McpStdio --> VaultCore
```

### 关键架构决策

1. **AI HTTP 请求统一下沉至 Rust 层**：
   - 解决 WebView 跨域（CORS）限制，原生兼容自建中转、局域网模型与本地 Ollama。
   - 原生支持 `http` / `https` / `socks5` 代理以及留空时跟随系统代理。
   - API 密钥永不返回给前端 JS 内存；前端仅传递 `providerId`，由 Rust 从 OS Keychain 读取并拼装请求头。
2. **单二进制同时承担 GUI 客户端与 MCP Stdio 服务端**：
   - 在 `src-tauri/src/main.rs` 启动最早期解析 `std::env::args()`。
   - 若首个子命令为 `mcp-serve`（例如 `v5notes-vault mcp-serve --data-dir '<appDataDir>'`），直接进入 Tokio 异步 Stdio JSON-RPC 2.0 MCP 服务循环，**不初始化 Tauri 窗口、托盘或单实例锁**。
3. **Mermaid 渲染与 `v5-mindmap` 同构接入**：
   - 复用现有 `PluginHost.registerMarkdownBlock` 机制，新增内置核心插件 `v5-mermaid`（`lang: 'mermaid'`），无需改造编辑器底层管线即可在预览与编辑态实时渲染，且可随安全模式/主题自动切换配色。

---

## 3. AI 服务详细设计

### 3.1 服务商与模型配置

完全对齐设置页参考设计，作为全局设置中的「AI 助手」面板（`#g-ai`）：

#### 3.1.1 服务商数据结构（`AiProviderConfig`）

非敏感配置存储在 `$APP_DATA/ai/config.json`，API 密钥存储在 OS Keychain（service: `com.v5notes.vault-client`，account: `ai-provider:<providerId>`）。

```ts
export type AiApiType = 'openai-compatible' | 'anthropic'
export type AiRequestFormat = 'chat-completions' | 'responses'

export interface AiProviderConfig {
  id: string                    // uuid
  preset: AiProviderPreset      // 'custom' | 'openai' | 'anthropic' | 'deepseek' | 'gemini' | 'ollama' | 'openrouter'
  name: string                  // 展示名称，如 "DeepSeek"、"我的服务商"
  apiType: AiApiType            // 'openai-compatible' | 'anthropic'
  baseUrl: string               // 默认如 https://api.openai.com/v1
  modelsUrl?: string            // 留空则默认使用 <baseUrl>/models
  proxyUrl?: string             // 支持 http://, https://, socks5://；留空跟随系统代理
  requestFormat: AiRequestFormat // 仅 openai-compatible 有效：chat-completions | responses
  hasApiKey: boolean            // 仅标识 Keychain 中是否存在密钥，不存明文
  enabled: boolean
  models: AiModelEntry[]
  createdAt: string
}

export interface AiModelEntry {
  id: string                    // 如 "gpt-4.1", "claude-sonnet-4-5", "deepseek-chat"
  displayName?: string
  enabled: boolean
  contextWindow?: number
  supportsTools?: boolean
}
```

#### 3.1.2 「添加服务商」弹窗字段规范

| 字段 | 控件 | 规则与说明 |
|---|---|---|
| 顶部提示 | 副标题 | `密钥只保存在这台电脑上。` |
| 服务商 | 下拉选择 | 内置预设（自定义 / OpenAI / Anthropic / DeepSeek / Google Gemini / OpenRouter / Ollama 本地），切换预设自动填充默认基础地址与接口类型 |
| 名称 | 文本输入 | 必填，placeholder：`我的服务商` |
| 接口类型 | 双段切换 | `OpenAI 兼容` / `Anthropic` |
| 基础地址 | 文本输入 | placeholder：`https://api.openai.com/v1 (默认)`；Anthropic 预设为 `https://api.anthropic.com` |
| 模型列表地址 | 文本输入 | 可选，placeholder：`留空则默认使用基础地址` |
| 代理 | 文本输入 | 可选，placeholder：`socks5://用户名:密码@127.0.0.1:1080`，说明：`支持 http、https、socks5；留空则跟随系统代理。` |
| 请求格式 | 双段切换 | `Chat Completions` / `Responses`（选择 Anthropic 时隐藏或固定为 Messages API）；下方动态预览实际请求端点：`请求发往 <基础地址>/chat/completions` 或 `<基础地址>/responses` |
| API 密钥 | 密码输入框 + 明暗眼切换 | placeholder：`粘贴密钥`（Ollama 本地允许留空） |

#### 3.1.3 服务商「导入」能力

- 支持从本地 JSON 文件或剪贴板导入服务商配置（兼容 V5Notes 导出格式与常见 OpenAI/Anthropic 客户端配置片段）。
- 导入弹窗展示待导入条目预览，导入时将密钥直接写入 OS Keychain，不留临时文件。

#### 3.1.4 助手行为配置（`AiBehaviorSettings`）

对应参考图「助手行为」分组，并将终端领域参数映射为 Vault 笔记领域参数：

| 配置项 | 类型 / 选项 | 默认值 | Vault 语义说明 |
|---|---|---|---|
| 无需确认直接执行 | 三段切换：`低` / `中` / `高` | `低` | **低**：仅自动执行只读检索与生成预览；**中**：允许自动新建笔记/导图或向当前笔记插入块；**高**：允许覆盖/重命名/移入回收站，删除整目录等高危操作始终先询问 |
| 最大步数 | 数值步进器（1–100） | `30` | 单次回答中 AI 代理最多可连续调用库内工具的次数 |
| 引用笔记上限 | 数值步进器（1–64） | `7` | 单个问题最多可挂载的笔记上下文数，包含当前打开笔记、勾选笔记与 `@提及` |
| 当前笔记上下文 | 四段切换：`关闭` / `60 行` / `120 行` / `全文` | `60 行` | 在询问模式下，随问题自动附带的当前光标附近可见内容范围 |
| 文本附件上限 | 三段切换：`1 MiB` / `4 MiB` / `8 MiB` | `4 MiB` | 单个纯文本或 Office/PDF 文档提取文字的上限；不影响库内原始附件存储 |
| 发送键 | 下拉：`Enter` / `⌘+Enter`（Win 为 `Ctrl+Enter`） | `Enter` | 对话输入框快捷键 |
| 隐藏敏感信息 | 开关 | `开` | 发送给模型前自动遮盖密码、API 密钥、Bearer Token、PEM 私钥等敏感凭据 |
| 保存历史 | 开关 | `开` | 对话记录仅保存在本机 `$APP_DATA/ai/history.json`，不参与云同步 |
| 清除历史 | 危险按钮 | — | 弹出应用内确认框后清空全部本地对话历史 |

### 3.2 三类内容生成流水线

AI 助手集成在工作区右侧边栏的「AI 助手」页签中（与「大纲」「查找」同栏切换），通过模式切换或自然语言意图触发以下三种生成任务，所有生成均提供**结构化预览卡片**与一键落地操作：

#### 3.2.1 生成 Markdown 笔记（`.md`）

- **能力**：主题扩写、会议纪要整理、多篇 `@提及` 笔记汇总、选区润色/翻译/结构化。
- **Prompt 约束**：输出标准 CommonMark + GFM（支持表格、任务列表、代码块、引用），自动生成 H1 标题与清晰的 H2/H3 层级。
- **落地操作**：
  - 「新建为 `.md` 笔记」（可选目标目录，自动去重命名并在编辑器中打开）；
  - 「插入当前笔记光标处」；
  - 「替换当前选区」（编辑模式下可用）；
  - 「复制 Markdown」。

#### 3.2.2 生成思维导图（双形态：`Mindmap` 原生 `.mind` + 内嵌 `mindmap` 块）

严格对接现有 `v5notes-clients/plugins/v5-mindmap` 插件的数据契约：

| 形态 | 适用场景 | 输出格式 | 校验与落地 |
|---|---|---|---|
| **Mindmap（原生 `.mind` 文件）** | 需要独立画布深度编辑、自由拖拽、贴图、导出 XMind/PNG/SVG 的复杂导图 | 符合 `serializer.ts` 的 `MindMapDocument` JSON：`{ schemaVersion: 1, layout, theme: { template, config }, root: { data: { text, note?, tag? }, children: [] } }` | 1. 抽取 JSON 块并运行 `parseMindMapDocument()` 校验；<br>2. 校验失败自动携带报错信息向模型发起 1 次自修复重试；<br>3. 预览卡内复用缩略图/SVG 预览；<br>4. 点击「保存为 `.mind` 文件」写入库内并用 `v5-mindmap` 打开（若当前已打开 `.mind` 导图，支持「追加为子节点」或「替换导图」） |
| **`mindmap`（Markdown 内嵌块）** | 在 `.md` 技术文档或读书笔记中行内展示结构化思维导图 | 符合 `parseMindMapBlockSource()` 规范的围栏块：<br>**子模式 A（内联标题树）**：<br>` ```mindmap `<br>`layout=logicalStructure`<br>`theme=markmap`<br>`height=380px`<br>`# 中心主题`<br>`## 分支 1`<br>`### 子节点`<br>` ``` `<br>**子模式 B（引用 `.mind`）**：先保存 `.mind` 文件，再插入 ` ```mindmap\nsrc=路径/导图.mind\n``` ` | 1. 运行 `parseMindMapBlockSource()` 验证非空且层级合法；<br>2. 预览卡实时渲染导图；<br>3. 点击「插入当前笔记」写入当前 `.md` 文档 |

> 兼容提示：若用户未启用 `v5-mindmap` 插件，生成 `.mind` 文件或插入 ` ```mindmap ` 块时在卡片就地提示「启用思维导图插件以查看交互画布」，并提供一键跳转「设置 → 插件与安全」。

#### 3.2.3 生成流程图与图表（Mermaid）

基于 [mermaid-js/mermaid](https://github.com/mermaid-js/mermaid)（v11+）：

- **渲染架构**：新增内置核心插件 `v5-mermaid`（`src/plugin-host/core/mermaidBlock.ts`），通过 `registerMarkdownBlock({ id: 'mermaid', lang: 'mermaid' })` 注册：
  - **安全配置**：强制 `securityLevel: 'strict'`、`startOnLoad: false`，杜绝 SVG 内嵌 `<script>` 或 `javascript:` 链接导致的 XSS。
  - **主题联动**：读取当前 Vault 主题 CSS 变量（`--bg`、`--panel`、`--ink`、`--line`、`--accent`、`--vault`），动态生成 Mermaid `themeVariables`，支持明暗主题无闪烁切换。
  - **交互工具条**：悬浮工具条提供「适应画布」「缩放 − / +」「复制源码」「导出 SVG / PNG」。
  - **斜杠菜单与工具栏**：在 Markdown 编辑器 `/` 菜单注册 `/mermaid`（流程图 / 时序图 / 状态图 / ER 图模板）。
- **AI 生成与自修复链路**：
  1. 支持用户选择图表类型（自动判断 / 流程图 `flowchart` / 时序图 `sequenceDiagram` / 状态图 `stateDiagram-v2` / 类图 `classDiagram` / ER 图 `erDiagram` / 甘特图 `gantt`）。
  2. 流式接收完成后提取 ` ```mermaid ... ``` ` 围栏体。
  3. 前端调用 `await mermaid.parse(code)` 做语法校验；若解析抛错，自动构造修复请求（附带原代码与 parse 错误行号）向模型重试 1 次。
  4. 校验通过后在 AI 预览卡内渲染真实 SVG，提供「插入当前笔记」「另存为新笔记」「复制 Mermaid 代码」。
- **与 `mindmap` 的边界**：Mermaid 自身也支持 ` ```mermaid\nmindmap\n...``` ` 语法，但当用户选择「思维导图」生成时，默认走 V5Notes 原生 `.mind` 或 ` ```mindmap `（SimpleMindMap 交互画布）；仅当用户在流程图模式或显式要求 Mermaid 语法时输出 ` ```mermaid `。

### 3.3 Rust 侧 AI 通信与安全脱敏

#### 3.3.1 新增 Tauri Commands（`src-tauri/src/ai/`）

| Command | 说明 |
|---|---|
| `ai_provider_save` | 保存非敏感配置到 `ai/config.json`，并将 `apiKey` 写入 Keychain（留空且更新时不覆盖旧密钥） |
| `ai_provider_delete` | 删除配置并清理 Keychain 对应条目 |
| `ai_provider_list` | 返回服务商列表（仅含 `hasApiKey: bool`，绝不回传明文密钥） |
| `ai_provider_fetch_models` | 经 Rust `reqwest`（带代理与 Keychain 密钥）拉取 `<modelsUrl \|\| baseUrl>/models` 列表 |
| `ai_chat_stream_start` | 发起流式对话/生成请求，返回 `requestId`，通过 Tauri Event `ai:stream:<requestId>` 推送 delta / tool_call / done / error |
| `ai_chat_stream_cancel` | 通过 `CancellationToken` 中止进行中的流式请求 |

#### 3.3.2 敏感信息脱敏（`隐藏敏感信息`）

在发送给外部模型前（本地 `127.0.0.1` / `localhost` Ollama 可选跳过或同样生效），对 Prompt 与挂载笔记正文执行正则脱敏：
- PEM 私钥块（`-----BEGIN ... PRIVATE KEY-----`）→ `[REDACTED_PRIVATE_KEY]`
- 常见 API 密钥前缀（`sk-`, `sk-ant-`, `ghp_`, `glpat-`, `AKIA`, `AIza`）→ `[REDACTED_API_KEY]`
- `Authorization: Bearer <token>` / `password=...` / `secret=...` → 保留键名，遮盖值部分
- 脱敏仅作用于发送给模型的临时副本，绝不修改用户磁盘上的笔记文件。

---

## 4. MCP 服务详细设计

完全对齐设置页参考设计，作为全局设置中的「MCP」面板（`#g-mcp`），并在每个库设置中提供「允许 MCP 代理访问此库」开关。

### 4.1 双运行模式架构对比

| 维度 | 模式 A：使用 Vault 会话（HTTP） | 模式 B：无需打开 Vault Client（Stdio） |
|---|---|---|
| 传输协议 | Streamable HTTP（MCP 2025-03-26 规范，兼顾 SSE） | JSON-RPC 2.0 over Stdio |
| 监听/启动方式 | 客户端运行中由 Rust `axum` 监听 `127.0.0.1:<port>`（禁止 `0.0.0.0`） | 外部客户端按需启动 `v5notes-vault mcp-serve --data-dir '<path>'` |
| 认证机制 | 32 字节随机 Bearer Token（存 Keychain，重置后立即使旧连接失效） | 本地进程管道，无需端口与令牌 |
| 访问权限级别 | `观察`（只读） / `询问`（低风险自动，其余在 AI 助手面板审批） / `全部允许`（含高危，免审批） | `只读`（列目录、读文件、搜索） / `可写入笔记`（放行低风险新建/追加） / `全部允许`（免审批） |
| 作用范围 | 默认面向当前已打开/已登记的可用库 | 受「对代理开放的库」策略控制：`不允许` / `跟随库设定` / `全部允许` |
| 库外文件传输 | 受「允许文件传输的本地文件夹」白名单约束 | 同左，严格校验 `canonicalize()` 防止符号链接逃逸 |

### 4.2 MCP 工具集与风险分级

所有工具均通过统一的 Rust `VaultOps` 层执行，强制校验路径归一化（禁止 `..`、隐藏 `.v5notes/` 内部元数据写入与越界访问）：

| 风险级别 | 工具名 | 功能说明 | HTTP 观察 | HTTP 询问 | HTTP 全部 | Stdio 只读 | Stdio 可写入 | Stdio 全部 |
|---|---|---|---|---|---|---|---|---|
| **Low（只读）** | `list_vaults` | 列出已授权的本地库（名称、路径、笔记数） | 自动 | 自动 | 自动 | 自动 | 自动 | 自动 |
| **Low（只读）** | `list_tree` | 列出指定库的目录与笔记树（支持深度与后缀过滤） | 自动 | 自动 | 自动 | 自动 | 自动 | 自动 |
| **Low（只读）** | `read_note` | 读取指定 `.md`/`.txt`/`.mind` 文件内容 | 自动 | 自动 | 自动 | 自动 | 自动 | 自动 |
| **Low（只读）** | `search_notes` | 跨库或单库全文/标题检索（返回路径与上下文片段） | 自动 | 自动 | 自动 | 自动 | 自动 | 自动 |
| **Low（只读）** | `get_note_outline` | 提取 Markdown 标题大纲或 `.mind` 导图节点大纲 | 自动 | 自动 | 自动 | 自动 | 自动 | 自动 |
| **Medium（低风险写）** | `create_note` | 新建 `.md`/`.txt` 笔记（路径已存在时拒绝，避免覆盖） | 拒绝 | 审批 | 自动 | 拒绝 | 自动 | 自动 |
| **Medium（低风险写）** | `append_note` | 向既有笔记末尾追加内容（含 ` ```mindmap ` / ` ```mermaid ` 块） | 拒绝 | 审批 | 自动 | 拒绝 | 自动 | 自动 |
| **Medium（低风险写）** | `create_mindmap` | 校验 Schema 并创建 `.mind` 思维导图文件 | 拒绝 | 审批 | 自动 | 拒绝 | 自动 | 自动 |
| **Medium（低风险写）** | `create_directory` | 在库内创建新目录 | 拒绝 | 审批 | 自动 | 拒绝 | 自动 | 自动 |
| **High（高风险）** | `overwrite_note` | 覆盖改写已有笔记或 `.mind` 文件全文 | 拒绝 | 审批 | 自动 | 拒绝 | 拒绝 | 自动 |
| **High（高风险）** | `rename_or_move_note` | 重命名或移动笔记/目录 | 拒绝 | 审批 | 自动 | 拒绝 | 拒绝 | 自动 |
| **High（高风险）** | `delete_note_to_trash` | 将笔记移入本地回收站（不直接物理删除） | 拒绝 | 审批 | 自动 | 拒绝 | 拒绝 | 自动 |
| **High（文件传输）** | `import_local_file` / `export_vault_file` | 在授权的本地文件夹白名单与库附件目录间复制/导出文件 | 拒绝 | 审批 | 自动 | 拒绝 | 拒绝 | 自动 |

> 注：当 Vault Client 打开着某篇笔记且外部 MCP 修改了磁盘文件时，现有的 `src/vault/watcher.ts` 文件监听会自动触发前端刷新；若该笔记当前存在未保存的脏草稿，HTTP 会话模式会优先拒绝覆盖并向代理返回 `conflict: note has unsaved local edits`，绝不静默丢弃用户输入。

### 4.3 HTTP 会话实时审批流程

```mermaid
sequenceDiagram
  participant Client as 外部代理 (Claude Code / Cursor)
  participant Server as Rust MCP HTTP Server
  participant UI as Vault Client AI 助手面板
  participant Disk as 本地 Vault 磁盘

  Client->>Server: POST /mcp (tools/call: overwrite_note, Bearer Token)
  Server->>Server: 校验 Token & 路径安全 & 风险等级(High)
  alt 访问级别 = 观察
    Server-->>Client: JSON-RPC Error (-32003 Permission Denied)
  else 访问级别 = 询问
    Server->>UI: emit("mcp:approval-request", { id, client, vault, tool, summary })
    Note over Server,UI: 挂起 oneshot::Receiver (超时 120s)
    UI->>Server: invoke("mcp_approval_resolve", { id, approved: true/false })
    alt 用户批准
      Server->>Disk: 执行写入并记录审计日志
      Server-->>Client: JSON-RPC Result (ok)
    else 用户拒绝或超时
      Server->>Disk: 记录审计日志 (denied/timeout)
      Server-->>Client: JSON-RPC Error (-32004 User Rejected)
    end
  else 访问级别 = 全部允许
    Server->>Disk: 直接执行并记录审计日志
    Server-->>Client: JSON-RPC Result (ok)
  end
```

### 4.4 15 款外部代理客户端配置生成器

内置 `src/mcp/clientTemplates.ts`，支持参考截图中的全部 **15 款客户端**，在 HTTP 模式与 Stdio 模式下分别生成开箱即用的 CLI 命令或 JSON 配置片段：

| # | 客户端 | HTTP 模式配置形式 | Stdio 模式配置形式 |
|---|---|---|---|
| 1 | **Claude Code** | `claude mcp add --transport http v5notes-vault <url> --header "Authorization: Bearer <token>"` | `claude mcp add v5notes-vault -- "<bin>" mcp-serve --data-dir "<dir>"` |
| 2 | **Cursor** | `~/.cursor/mcp.json` (`url` + `headers.Authorization`) | `~/.cursor/mcp.json` (`command` + `args`) |
| 3 | **CodeBuddy Code CLI** | `codebuddy mcp add --transport http v5notes-vault <url> --header "Authorization: Bearer <token>"` | `codebuddy mcp add v5notes-vault -- "<bin>" mcp-serve --data-dir "<dir>"` |
| 4 | **ZCode** | ZCode MCP JSON (`http` + `headers`) | ZCode MCP JSON (`stdio` + `command`/`args`) |
| 5 | **TRAE** | TRAE `mcp.json` (`url` + `headers`) | TRAE `mcp.json` (`command` + `args`) |
| 6 | **VS Code** | `.vscode/mcp.json` / User `mcp.json` (`type: "http"`, `url`, `headers`) | User `mcp.json` (`type: "stdio"`, `command`, `args`) |
| 7 | **Windsurf** | `~/.codeium/windsurf/mcp_config.json` (`serverUrl` + `headers`) | `~/.codeium/windsurf/mcp_config.json` (`command` + `args`) |
| 8 | **Codex** | `codex mcp add v5notes-vault --url <url> --bearer-token-env-var ...` / `config.toml` | `codex mcp add v5notes-vault -- "<bin>" mcp-serve --data-dir "<dir>"` |
| 9 | **DeepSeek Harness** | Harness MCP JSON (`transport: "http"`, `url`, `headers`) | Harness MCP JSON (`transport: "stdio"`, `command`, `args`) |
| 10 | **OpenCode** | `opencode.json` (`mcp.v5notes-vault.type: "remote"`) | `opencode.json` (`mcp.v5notes-vault.type: "local"`) |
| 11 | **Cherry Studio** | Cherry Studio MCP 导入 JSON（Streamable HTTP） | Cherry Studio MCP 导入 JSON（Stdio） |
| 12 | **Qoder** | Qoder MCP JSON (`url` + `headers`) | Qoder MCP JSON (`command` + `args`) |
| 13 | **WorkBuddy** | WorkBuddy MCP JSON (`url` + `headers`) | WorkBuddy MCP JSON (`command` + `args`) |
| 14 | **Pi Coding Agent** | Pi MCP JSON (`url` + `headers`) | Pi MCP JSON (`command` + `args`) |
| 15 | **Antigravity** | Antigravity MCP JSON (`serverUrl` + `headers`) | Antigravity MCP JSON (`command` + `args`) |

**令牌隐私保护**：
- 界面预览框中始终将 Bearer Token 脱敏为 `••••••••••••`；
- 点击「复制配置」时才将真实令牌写入剪贴板，并在下方给出简短安全提示：`预览已隐藏令牌；复制配置会包含真实令牌，请使用用户级配置且不要提交。`

### 4.5 代理活动审计日志（30 天保留）

- 存储路径：`$APP_DATA/mcp/audit.jsonl`（追加写 + 启动时自动裁剪 30 天前记录）。
- 单条记录结构（**绝不包含笔记正文、搜索结果或工具输出内容**）：
  ```json
  {
    "id": "act_01J...",
    "timestamp": "2026-12-08T19:25:10+08:00",
    "mode": "http",
    "client": "Claude Code",
    "vaultName": "研究库",
    "tool": "create_mindmap",
    "targetPath": "文献综述/导航架构.mind",
    "risk": "medium",
    "outcome": "approved",
    "durationMs": 42
  }
  ```
- 设置页底部展示最近记录列表，并提供「清除」按钮（带确认框）。

---

## 5. UI 与交互规范（遵循 `AGENTS.md`）

1. **信息层级与位置**：
   - **全局设置侧栏**（`SettingsView.vue`）新增两项：`AI 助手`（`#g-ai`）与 `MCP`（`#g-mcp`），与账户、常规、主题与明暗、插件与安全并列。
   - **当前库设置**新增「MCP 代理访问」开关（`允许 MCP 代理访问此库`），与 MCP 页的「跟随库设定」策略联动。
   - **工作区统一右侧边栏（大纲 / 查找 / AI 助手）**：复用 `WorkspaceView.vue` 现有的 `.outline-sidebar`（支持拖拽宽度 `220–520px` 与收起/展开），将 `outlineTab` 从 `'outline' | 'find'` 扩展为 `'outline' | 'find' | 'ai'`，在顶部页签栏并列展示 **大纲 · 查找 · AI 助手**；无打开笔记时允许单独展开 `AI 助手` 页签以直接生成新笔记或 `.mind` 导图。快捷键 `⌘J` 直接切换至右侧栏 `AI 助手` 页签（与 `⌘F` 切至「查找」、大纲快捷键切至「大纲」保持一致）。
2. **交互优于文案**：
   - 未配置服务商时，右侧栏「AI 助手」页签直接给出「添加服务商」主按钮，原地弹出与设置页同一套「添加服务商」对话框，无需手动来回跳转。
   - 外部代理触发审批时，工具栏右侧栏切换图标及「AI 助手」页签标题均显示小红点提示，点击即可就地「批准」或「拒绝」。
   - 生成结果卡片直接渲染可读预览（Markdown / 思维导图 / Mermaid 流程图），提供一键「插入当前笔记」「保存为 `.mind`」「新建 `.md`」，操作可撤销。

---

## 6. 新增目录与文件规划（实施参考）

| 模块 | 规划路径 | 职责 |
|---|---|---|
| Rust AI 模块 | `src-tauri/src/ai/mod.rs`, `http.rs`, `config.rs`, `redact.rs` | 服务商配置、Keychain 读写、代理/流式请求、敏感信息脱敏 |
| Rust MCP 模块 | `src-tauri/src/mcp/mod.rs`, `http_server.rs`, `stdio_server.rs`, `vault_ops.rs`, `audit.rs` | HTTP/Stdio 双模式 MCP 服务、审批队列、路径安全、30 天审计 |
| Rust CLI 入口 | `src-tauri/src/main.rs` | 拦截 `mcp-serve --data-dir` 子命令走无头 Stdio 模式 |
| 前端 AI 模块 | `src/ai/types.ts`, `client.ts`, `prompts.ts`, `generators.ts`, `history.ts` | AI 请求封装、Markdown/Mindmap/Mermaid 生成与校验管线 |
| 前端 Mermaid 块 | `src/plugin-host/core/mermaidBlock.ts` | 内置 ` ```mermaid ` 渲染、strict 安全策略、主题联动、导出 SVG/PNG |
| 前端 MCP 模块 | `src/mcp/types.ts`, `client.ts`, `clientTemplates.ts` | MCP 配置调用与 15 客户端配置模板 |
| UI 组件 | `src/components/AiSettingsPanel.vue`, `AiProviderDialog.vue`, `McpSettingsPanel.vue`, `AiAssistantPanel.vue` | 设置面板、添加服务商弹窗、工作区右侧栏 AI 助手页签与 MCP 审批卡片 |

### 新增依赖评估

- **Rust (`Cargo.toml`)**：`tokio`（`full` 或精简 `rt-multi-thread, net, io-std, sync, time`）、`reqwest`（`json, stream, socks, rustls-tls`）、`axum`（本地 HTTP MCP 服务）、`tokio-util`（`CancellationToken`）、`rand` / `uuid`。
- **Frontend (`package.json`)**：`mermaid`（`^11.x`）。

---

## 7. 分阶段实施与验证计划

| 阶段 | 内容 | 核心验证点 |
|---|---|---|
| **P1 · 基础配置与安全凭据** | Rust AI 配置读写 + Keychain 密钥隔离 + `SettingsView`「AI 助手」面板与「添加服务商」弹窗 | 密钥不落明文文件；OpenAI 兼容 / Anthropic / 代理 / 模型列表拉取单测通过 |
| **P2 · Mermaid 渲染与 AI 三类生成** | 集成 `mermaid` strict 渲染块；将 `AiAssistantPanel` 接入工作区右侧栏（`大纲 \| 查找 \| AI 助手`）；打通 Markdown、`.mind`、` ```mindmap `、` ```mermaid ` 生成与校验/自修复 | `.mind` 严格通过 `parseMindMapDocument`；` ```mindmap ` 实时渲染；` ```mermaid ` 语法报错自动修复并渲染 SVG |
| **P3 · MCP HTTP 会话模式与审批** | Rust `axum` 本地 MCP 服务 + Bearer Token + 观察/询问/全部允许三档 + AI 助手审批卡 + 15 客户端配置模板 | 非 `127.0.0.1` 拒绝绑定；重置令牌立即断开旧会话；询问模式挂起并在 UI 审批后继续 |
| **P4 · MCP Stdio 独立模式与审计** | `v5notes-vault mcp-serve --data-dir` 无头入口 + 库级授权 + 本地文件夹白名单 + 30 天审计日志 | 关闭 GUI 窗口后 Claude Code / Cursor 可正常通过 Stdio 读写授权库；越界路径与未授权库被拒绝 |
| **P5 · 联调与回归** | 深浅主题适配、多库切换脏草稿保护、全量 `npm test` 与 `cargo test` | 无现有测试回归；满足 `AGENTS.md` 无障碍与交互规范 |
