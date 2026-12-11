# V5Notes 二次开发手册

本手册面向基于 V5Notes 源码进行二次开发的 Java / TypeScript 开发者，覆盖：多模块源码结构与分层、本地联调环境、后端扩展规范（Flyway 双库方言、接口与 ID 约定、配置项）、前端与桌面客户端规范、新增第三方登录平台、API 文档与测试。Vault 插件与主题开发见《[Vault 插件与主题开发手册](vault-plugin.md)》。

V5Notes 以 Apache 2.0 协议开源。

---

## 1. 仓库全景与模块职责

| 目录 | 定位与职责 | 核心技术栈 |
| --- | --- | --- |
| `v5notes2/note-admin` | 启动入口 `V5Notes2Application`、认证与令牌（`/auth/**`）、Flyway 迁移脚本、全局配置 | Java 21、Spring Boot 4.1.2、Sa-Token |
| `v5notes2/note-modules/note-vault-sync` | Vault 同步、发布、分享、公开阅读接口、版本历史、配额、扩展市场 | MyBatis-Plus、Redisson |
| `v5notes2/note-modules/note-notes` | Cloud 云笔记目录树、正文、历史、回收站 | MyBatis-Plus |
| `v5notes2/note-modules/note-system` | 用户、角色、部门、菜单、字典、参数、客户端接入 | MyBatis-Plus |
| `v5notes2/note-modules/note-basics` | 本地文件与附件基础服务 | Spring MVC |
| `v5notes2/note-common/note-common-social` | JustAuth 第三方登录封装（Gitee / GitHub 等） | JustAuth |
| `v5notes2/note-api` | 模块间 API 与模型（如 `SocialLoginBody`） | — |
| `v5notes-admin2` | 管理后台与 Vault 治理中心 | Vue 3.5、TypeScript、Element Plus、Vite 8 |
| `v5notes-clients/v5notes-vault-client` | 主力本地优先桌面端 | Tauri 2、Vue 3.5、Rust、v5md |
| `v5notes-clients/v5notes-client2` | 轻量纯云端桌面端 | Tauri 2、Vue 3.5、v5md |
| `v5notes-clients/v5notes-publish` | 零框架公开阅读站 | TypeScript、Vite 6、simple-mind-map |
| `v5notes-clients/v5notes-oauth-landing` | 第三方登录 HTTPS 落地页 | 纯静态 HTML |
| `v5notes-clients/packages/*` | 插件 API 类型（`@v5notes/vault-plugin-api`）与插件/主题脚手架 | TypeScript、esbuild |
| `v5notes-clients/plugins/v5-mindmap` | 官方思维导图插件 | SimpleMindMap |

### 1.1 后端分层约定

每个业务模块内部遵循「控制器 → 服务 → Mapper → 实体」分层，公共能力下沉：

- **控制器**（`controller/`）：只做参数校验与编排，按 URL 前缀划分端（见 3.2）；
- **服务**（`service/`）：业务逻辑；跨模块调用一律依赖 `note-api` 中的接口与模型，不直接引用其他模块实现；
- **公共能力**（`note-common/*`）：加解密、社交登录、Redisson、MyBatis 等以 Spring Boot 自动配置（`AutoConfiguration` + `properties`）形式提供，业务模块按需引入 starter。

---

## 2. 本地开发环境搭建

### 2.1 基础工具链

- **JDK 21** + **Maven 3.9+**（后端）
- **Node.js 22.12+**（或 24 / 26）+ **pnpm 10+** + **npm**（前端）
- **Rust 稳定版**（Tauri 桌面端开发/打包）
- **MySQL 8.4**（或 PostgreSQL 15+）+ **Redis 7.4**（本地起服务，或直接 `docker compose up -d mysql redis` 复用部署编排）

### 2.2 分模块启动命令

1. **后端 API**（默认端口 `8080`，首次启动自动执行 Flyway 建表）：
   ```bash
   cd v5notes2
   mvn -DskipTests package
   java -jar note-admin/target/v5notes2.jar --spring.profiles.active=dev
   ```
2. **管理后台**（Vite 代理 `/dev-api` → `http://localhost:8080`）：
   ```bash
   cd v5notes-admin2 && pnpm install && pnpm dev
   ```
3. **Vault 客户端（主力端）**：
   ```bash
   cd v5notes-clients/v5notes-vault-client
   npm install
   npm run tauri dev   # 完整桌面环境：Rust 文件监听、本地索引、MCP
   npm test            # Vitest 单元测试
   ```
4. **Cloud 客户端（v5notes-client2）**：
   ```bash
   cd v5notes-clients/v5notes-client2
   npm install
   npm run dev         # 浏览器预览 http://127.0.0.1:1420
   npm run tauri dev   # 完整桌面环境
   ```
5. **公开阅读站（v5notes-publish）**：
   ```bash
   cd v5notes-clients/v5notes-publish
   pnpm install && pnpm dev   # http://127.0.0.1:5177，/public/v1 代理至 8080
   pnpm test
   ```

### 2.3 关键开发期配置

- 数据库方言：环境变量 `V5NOTES_DB_DIALECT=mysql|postgresql`（同时决定 Flyway 目录与数据源组）；
- 第三方登录回调基址：`V5NOTES_JUSTAUTH_ADDRESS` / `V5NOTES_JUSTAUTH_CLIENT_ADDRESS` / `V5NOTES_JUSTAUTH_VAULT_CLIENT_ADDRESS`，本地开发默认指向 `http://127.0.0.1:8088`（可用 `python3 -m http.server 8088` 起落地页预览）；
- 接口加解密：默认密钥对仅用于本地联调，见 3.5。

---

## 3. 后端二次开发规范

### 3.1 数据库表变更（Flyway 双库方言）

所有结构演进位于 `v5notes2/note-admin/src/main/resources/db/migration/`，分三个目录：

```text
db/migration/
├── common/       # 两方言通用（V13__client_third_party_login.sql 等）
├── mysql/        # MySQL 专用
└── postgresql/   # PostgreSQL 专用
```

规则：

1. **严禁修改已发布的历史版本脚本**，只能新增更高版本号（如 `V39__add_xxx.sql`）；
2. 新增表或字段时，若 SQL 不完全通用，**必须同时在 `mysql/` 与 `postgresql/` 中各放一份同版本号脚本**；完全通用则放 `common/`；
3. 同一版本号在任一方言下只能出现一次（要么只在 `common/`，要么在两个方言目录各一份），否则 Flyway 启动冲突；
4. 已有业务表但无 Flyway 历史表的库首次启动会自动 `baseline-on-migrate`，避免重复执行 V1 建表；
5. **不要手工导入 `script/sql/` 下的旧版全量 SQL** 到 Flyway 管理的库，它们仅用于参考与旧库迁移。

### 3.2 接口路径与端划分

| 前缀 | 服务对象 | 所在模块 |
| --- | --- | --- |
| `/vault/v1/**` | Vault 桌面端（同步、分享、发布管理） | `note-vault-sync` |
| `/public/v1/**` | 公开阅读站（免登录只读：`/s/{token}`、`/p/{slug}`） | `note-vault-sync`（`VaultPublicReadController`） |
| `/client/**` | Cloud 桌面端（`/client/notes/**`、`/client/ping`、`/auth/client/*`） | `note-notes`、`note-admin` |
| `/auth/**` | 登录、注册、刷新令牌、社交绑定 | `note-admin`（`AuthController`） |
| `/system/**`、`/notes/**`、`/vault/admin/**`、`/basics/**` | 管理后台 | `note-system` 等 |

新增接口约定：

- 控制器返回统一 `R<T>` 包装；
- 面向客户端的写接口按需标注 `@ApiEncrypt` 走接口加密；
- 业务提示文案使用 `MessageUtils.message(...)`，**禁止在 Java 代码里硬编码中文提示**（见 3.6）。

### 3.3 雪花 ID 全链路字符串化

所有 64 位雪花主键必须从后端 JSON 序列化、前端 Vue 状态、URL 拼接到请求体**全程按 `string` 处理**，严禁转为 JavaScript `number`（精度丢失）。新增实体与 VO 时沿用既有 Long→String 序列化配置；前端新增状态与接口类型时一律 `string`。

### 3.4 认证与多端接入

- 认证基于 Sa-Token + `sys_client` 接入配置：每个端（`vault_client`、`client`/`pc_client`、管理后台）有独立 `clientId`、授权类型、Token 有效期与设备类型；
- 登录策略按 `IAuthStrategy` 扩展（密码、短信、邮件、小程序等已有实现），新增登录方式实现该接口并注册即可；
- 客户端用户与管理员分属 `cli_user` / `sys_user`，权限校验依赖 RBAC（菜单权限 + 数据权限），不要绕过 `StpUtil` 自行鉴权。

### 3.5 接口加解密配置

- 后端 `api-decrypt.enabled=true` 时，标注 `@ApiEncrypt` 的接口走 AES+RSA 加解密；公私钥通过 `V5NOTES_API_DECRYPT_PUBLIC_KEY` / `V5NOTES_API_DECRYPT_PRIVATE_KEY` 注入；
- 各前端构建期的 `VITE_API_PUBLIC_KEY`（客户端）与 `VITE_APP_RSA_PUBLIC_KEY`（管理后台）必须与后端私钥**成对**；自部署更换密钥时前后端同步更换，并重新构建前端/客户端；
- 本地联调可保留仓库内置默认密钥对，**生产严禁使用默认值**。

### 3.6 三语国际化（i18n）

后端依据请求头 `Content-Language`（`zh_CN` / `zh_TW` / `en_US`）返回对应语言的业务提示。新增错误码或提示语时，同步补齐 `i18n/messages` 三语资源文件；前端（管理后台与两个客户端）新增用户可见文案时同样维护三语词条。

---

## 4. 新增第三方登录平台

V5Notes 通过 `note-common-social` 封装 JustAuth。新增平台（如钉钉、飞书）步骤：

1. 在 `justauth.type` 下新增平台配置（`client-id`、`client-secret`、`scopes`、按需 `redirect-uri` 与 `httpConfig` 代理），并新增对应 `V5NOTES_*` 环境变量注入；
2. 确认 `SocialUtils.getAuthRequest` 支持该平台（JustAuth 内置平台直接注册即可）；Gitee 这类邮箱不在默认返回中的平台，参考 `GiteeEmailSupport` 补充邮箱获取逻辑；
3. 回调拼装已由 `app` 参数区分端（`admin` / `client` / `vault`），无需为新平台改动回调逻辑；在对应 OAuth 平台登记三个端的回调地址（见《安装手册》4.3 节）；
4. 平台用户首次授权后经 `loginService.socialRegister` 自动注册/绑定，无需额外开发。

回调落地页（`v5notes-oauth-landing`）与平台无关，新平台复用同一页面。

---

## 5. 管理后台（v5notes-admin2）开发规范

- 路由与菜单由后端 `sys_menu` 动态下发，新增页面需同时维护菜单 SQL（走 Flyway 迁移）与前端路由组件；
- API 请求统一封装（`/prod-api` 生产前缀、`/dev-api` 开发代理），组件不自行拼接 URL；
- 界面遵循仓库「前端设计规则」：界面只放用户需要的东西、布局即解释、交互优先于文案；统一使用应用内模态组件，禁用 `window.alert/confirm/prompt`；
- 表格、表单、字典等沿用 Element Plus 既有封装组件，保持同类页面分组与交互一致。

---

## 6. 桌面客户端（Tauri）开发规范

### 6.1 架构关键入口（Vault）

| 能力 | 前端源码入口 | Rust 原生层入口（`src-tauri/src/`） |
| --- | --- | --- |
| 本地库监听、原子读写与回收站 | `src/vault/` | `lib.rs` |
| 跨库本地全文检索索引 | `src/search/` | Rust 本地索引命令 |
| 增量同步与冲突副本引擎 | `src/sync/engine.ts` | — |
| AI 助手、模型导入与 MCP | `src/components/AiAssistantPanel.vue` | `ai/import.rs`、`mcp/` |
| 插件宿主与主题宿主 | `src/plugin-host/`、`src/theme-host/` | `read_extension_zip` 等扩展命令 |
| 文档导出（HTML/PDF/MD/长图） | `src/utils/exportFile.ts` | — |

### 6.2 编辑器（v5md）集成原则

- 预览与编辑**复用同一个已挂载编辑器实例**（仅 `setEditable` 切换），保留 Markdown 状态与撤销/重做栈；
- 切回预览或切换笔记前若有未保存修改，**先保存成功再切换**，失败时停留在编辑态；
- 扩展文档类型或 Markdown 块优先走插件 API（`editor:provide` / `editor:extend`），保持核心宿主精简；
- 所有后端调用集中在 `src/api.ts`（Cloud 客户端），组件只管交互与呈现。

### 6.3 客户端构建期配置

| 变量 | 用途 |
| --- | --- |
| `VITE_OFFICIAL_SERVER` | 「官方服务器」入口地址（页面不渲染明文） |
| `VITE_CLIENT_ID` | 需与服务端 `sys_client` 配置一致（Cloud 与 Vault 各自独立 clientId） |
| `VITE_API_PUBLIC_KEY` | 与后端接口解密私钥成对 |
| `VITE_SHARE_BASE_URL` | 分享/发布链接基址，指向部署的 `v5notes-publish` |

Deep link：Cloud 注册 `v5notes://`，Vault 注册 `v5notes-vault://`（`tauri.conf.json` 的 `deep-link.plugins`），第三方登录换票依赖这两个 scheme，改动时需与落地页约定保持一致。

---

## 7. 公开阅读站（v5notes-publish）开发规范

- 零框架 TypeScript + Vite，路由、搜索、Markdown 渲染、导图均为手写模块（`src/router.ts`、`src/search.ts`、`src/markdown.ts`、`src/mindmap.ts`），各自配套 Vitest 测试（`*.test.ts`），改动需同步补测试；
- 仅对接 `/public/v1/**` 免登录只读接口，不得在阅读站引入任何需鉴权调用；
- 密码保护的分享/站点通过 `unlock` 接口换取 `unlockToken` 后携带访问。

---

## 8. API 文档与调试

后端集成 SpringDoc（`springdoc.api-docs.enabled=true`），本地启动后访问 Swagger UI 按分组查看：通用模块（`xin.v5ai.web`）、系统模块（`xin.v5ai.system`）、云笔记（`xin.v5ai.notes`）。生产环境建议关闭或加访问控制。

---

## 9. 测试与质量约定

- **后端**：`mvn test`（含 `note-common-social` 的平台配置与邮箱支持测试）；新增模块请配套 Service 层单元测试；
- **前端**：`npm test` / `pnpm test`（Vitest）；Vault 客户端与阅读站均有既有测试套件，改核心逻辑（同步引擎、markdown、路由、搜索）必须补用例；
- **发布前**：`mvn -DskipTests package` 仅用于出包，合并前请先跑全量测试。

---

## 10. 升级与合并策略

- 跟进上游版本时，优先通过 Git 合并而非手工拷贝；冲突重点在 `db/migration`（保留两侧脚本并检查版本号不重复）与 i18n 资源文件；
- 自定义迁移脚本务必双方言成对（见 3.1），否则升级到另一方言环境会启动失败；
- 前端/客户端有构建期配置变更（新 `VITE_*` 变量、密钥对、clientId）时，同步更新 `.env.example` 与本手册，并在升级说明中标注需重新构建的部分。
