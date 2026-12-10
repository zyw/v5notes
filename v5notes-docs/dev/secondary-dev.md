# V5Notes 二次开发手册

V5Notes 以 Apache 2.0 协议开源，采用清晰的多模块源码结构，后端服务、管理后台、Vault 客户端、Cloud 客户端与公开阅读站均可独立开发与扩展。

---

## 1. 仓库全景与模块职责

| 目录 | 定位与职责 | 核心技术栈 |
| --- | --- | --- |
| `v5notes2/note-admin` | 启动入口 `V5Notes2Application`、认证与令牌、Flyway 迁移脚本 | Java 21、Spring Boot 4.1.2、Sa-Token |
| `v5notes2/note-modules/note-vault-sync` | Vault 同步、发布、分享、版本历史、配额、扩展市场（`/vault/v1/**`） | MyBatis-Plus、Redisson |
| `v5notes2/note-modules/note-notes` | Cloud 云笔记目录树、正文、历史、回收站（`/client/notes/**` 与 `/notes/**`） | MyBatis-Plus |
| `v5notes2/note-modules/note-system` | 用户、角色、部门、菜单、字典、客户端接入（`/system/**`） | MyBatis-Plus |
| `v5notes2/note-modules/note-basics` | 本地文件与附件基础服务（`/basics/**`） | Spring MVC |
| `v5notes-admin2` | 管理后台与 Vault 治理中心 | Vue 3.5、TypeScript、Element Plus、Vite 8 |
| `v5notes-clients/v5notes-vault-client` | 主力本地优先桌面端 | Tauri 2、Vue 3.5、Rust、v5md |
| `v5notes-clients/v5notes-client2` | 轻量纯云端桌面端 | Tauri 2、Vue 3.5、v5md |
| `v5notes-clients/v5notes-publish` | 零框架高性能公开阅读站 | TypeScript、Vite 6、simple-mind-map |
| `v5notes-clients/packages/*` | 插件 API 类型与插件/主题脚手架 | TypeScript、esbuild |
| `v5notes-clients/plugins/v5-mindmap` | 官方思维导图插件（`.mind` 与内嵌导图） | SimpleMindMap |

---

## 2. 本地开发环境搭建

### 2.1 基础工具链

- **JDK 21** + **Maven 3.9+**
- **Node.js 22.12+**（或 24 / 26）+ **pnpm 10+** + **npm**
- **Rust 稳定版**（运行 `tauri dev` 或打包桌面安装包时需要）
- **MySQL 8.4**（或 PostgreSQL 15+）+ **Redis 7.4**

### 2.2 分模块启动命令

1. **后端 API**（默认端口 `8080`，首次启动自动执行 Flyway 建表）：
   - 进入 `v5notes2` 目录执行 `mvn -DskipTests package`，然后使用 `dev` profile 启动 `note-admin/target/v5notes2.jar`。
2. **管理后台**（默认 `/dev-api` 代理至 `http://localhost:8080`）：
   - 进入 `v5notes-admin2` 目录执行 `pnpm install && pnpm dev`。
3. **V5Notes Vault 客户端（主力端）**：
   - 进入 `v5notes-clients/v5notes-vault-client` 目录执行 `npm install`，随后运行 `npm run tauri dev`（完整桌面环境，含 Rust 文件监听、本地索引与 MCP）或 `npm test`（Vitest 单元测试）。
4. **V5Notes Cloud 客户端（v5notes-client2）**：
   - 进入 `v5notes-clients/v5notes-client2` 目录执行 `npm install`，运行 `npm run dev`（浏览器预览 `http://127.0.0.1:1420`）或 `npm run tauri dev`。
5. **公开阅读站（v5notes-publish）**：
   - 进入 `v5notes-clients/v5notes-publish` 目录执行 `pnpm install && pnpm dev`（端口 `5177`）。

---

## 3. 后端二次开发规范

### 3.1 数据库表变更（Flyway 双库方言）

所有数据库结构演进位于 `v5notes2/note-admin/src/main/resources/db/migration/`：

- 严禁直接修改已发布的历史版本脚本；
- 新增表或字段时，**必须同时在 MySQL 与 PostgreSQL 目录中新增更高版本号的迁移脚本**（如 `V39__add_xxx.sql`）；
- 不要在 `common` 目录与方言目录中放入相同版本号的文件，以免 Flyway 启动冲突。

### 3.2 接口路径与 ID 约定

- **Vault 同步与发布接口**：统一挂载在 `/vault/v1/**`（控制器位于 `note-vault-sync`）；
- **Cloud 客户端接口**：统一挂载在 `/client/notes/**`；
- **管理后台接口**：统一挂载在 `/notes/**`、`/vault/admin/**`、`/system/**`、`/basics/**`；
- **雪花 ID 强制字符串化**：所有 64 位雪花主键从后端 JSON 序列化、前端 Vue 状态到 URL 拼接与请求体，**全程按 `string` 处理**，严禁转为 JavaScript `number` 导致精度丢失。

### 3.3 三语国际化（i18n）

后端依据请求头 `Content-Language`（`zh_CN` / `zh_TW` / `en_US`）返回对应语言的业务提示。新增错误码或提示语时，请同步补齐三语资源文件。

---

## 4. 前端与桌面客户端开发规范

### 4.1 界面设计三大原则

修改 `v5notes-admin2` 与 `v5notes-clients` 下的界面时，请遵循仓库统一规范：

1. **界面上只放用户需要的东西**：删除无意义的副标题、常驻标语与冗余状态行，状态由控件自身呈现；
2. **让布局本身发挥解释作用**：利用层级缩进、就地操作入口与清晰的悬停/焦点态传达结构，而非靠大段说明文字兜底；
3. **少写说明书，多花心思在 UI 和交互上**：优先通过快捷键、即时校验与可撤销操作解决问题，应用内统一使用自定义模态对话框（禁止使用浏览器原生 `alert` / `confirm` / `prompt`）。

### 4.2 V5Notes Vault 架构关键入口

| 能力 | 前端源码入口 | Rust 原生层入口（`src-tauri/src/`） |
| --- | --- | --- |
| 本地库监听、原子读写与回收站 | `src/vault/` | `lib.rs` |
| 跨库本地全文检索索引 | `src/search/` | Rust 本地索引命令 |
| 增量同步与冲突副本引擎 | `src/sync/engine.ts` | — |
| AI 助手、模型导入与 MCP | `src/components/AiAssistantPanel.vue` | `ai/import.rs`、`mcp/` |
| 插件宿主与主题宿主 | `src/plugin-host/`、`src/theme-host/` | `read_extension_zip` 等扩展命令 |
| 文档导出（HTML/PDF/MD/图片） | `src/utils/exportFile.ts` | — |

### 4.3 编辑器（`@v5md`）集成原则

- 预览模式与编辑模式**必须复用同一个已挂载的编辑器实例**（仅通过 `setEditable` 切换），以保留 Markdown 状态与完整撤销/重做栈；
- 切换回预览或切换笔记前，若有未保存修改，必须先触发保存并在保存失败时保留在编辑态；
- 若需为 Vault 扩展新的文档类型或 Markdown 渲染块，**优先通过插件 API（`editor:provide` / `editor:extend`）实现**，保持核心宿主精简稳定。详见 [Vault 插件与主题开发手册](vault-plugin.md)。
