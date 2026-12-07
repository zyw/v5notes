# Vault 发布与分享审批流及安全合规治理设计方案

本文档基于 `v5notes2`、`v5notes-admin2`、`v5notes-vault-client`、`v5notes-publish` 四端现有架构设计，围绕「全局发布审批开关 + 管理员邮件通知」与公开内容安全合规治理展开。所有配置项、表结构与接口均沿用项目现有规范（Flyway 迁移、雪花 `bigint` 主键、Sa-Token 权限、`note-common-mail`）。

## 1. 功能点总览与优先级

| 优先级 | 模块 | 核心能力 | 涉及端 |
| --- | --- | --- | --- |
| P0 | 发布与分享审批流 | 全局审批开关；公开/不公开站点与单篇分享提交后进入待审，审批通过才可公网访问 | 四端全链路 |
| P0 | 管理员审批邮件通知 | 触发待审时异步发送 HTML 审批邮件给管理员，附摘要与后台直达链接；通知邮箱留空时自动回退至超级管理员邮箱 | `note-vault-sync` |
| P0 | 公开附件安全加固 | 补齐 `nosniff`、危险 MIME 强制下载与附件白名单，封堵 HTML/SVG 存储型 XSS | `note-vault-sync` |
| P1 | 用户级发布封禁与频控 | 支持后台单独禁用某用户的发布/分享权限；限制发布频率与单用户配额 | 后端 + 管理后台 + 客户端 |
| P1 | 公开页举报与免责声明 | 公开阅读页增加免责提示与举报弹窗；后台处理举报并支持一键下架+封禁 | 后端 + 管理后台 + 阅读端 |
| P2 | 文本敏感词与机审扩展 | 本地 DFA 敏感词库事前拦截；预留云厂商文本/图片内容安全 SPI 接口 | `note-vault-sync` |

## 2. 全局参数设计（`sys_config`）

沿用 `V16__client_register_notify_admin.sql` 和 `V30__vault_publish_share_config.sql` 的写法，新增 `V36__vault_publish_review_config.sql`，并在管理后台「发布与分享 -> 功能开关配置」面板中提供可视化编辑：

| `config_key` | 默认值 | 说明 |
| --- | --- | --- |
| `vault.publish.review.enable` | `false` | 发布审批总开关。`true` 时，单篇分享与 `public`/`unlisted` 站点发布均需审批 |
| `vault.publish.review.notifyAdminEmail` | `""` | 审批通知管理员邮箱，支持逗号或分号分隔多个收件人；为空时自动回退发送到超级管理员用户邮箱 |
| `vault.publish.adminBaseUrl` | `""` | 管理后台访问地址（如 `https://admin.v5ai.xin`），用于拼接邮件里的直达审批链接 |
| `vault.publish.allowedAssetMimes` | 图片/PDF/音视频常见白名单 | 允许公开发布的附件 MIME 白名单（可按需去掉 `video/*` 降低合规与带宽风险） |
| `vault.publish.sensitiveWord.enable` | `false` | 是否开启本地敏感词事前拦截（命中直接拒绝发布） |

## 3. 核心设计一：发布与分享审批流 + 邮件通知

### 3.1 审批触发规则与豁免边界

当 `vault.publish.review.enable == true` 时：

- **必须进入待审（`pending`）的操作**：
  1. 单篇分享：新建分享（`POST /vault/v1/shares`）或修改了标题/正文/附件的更新快照。
  2. 站点发布（`public` 与 `unlisted`）：
     - 批量发布接口（`POST /vault/v1/sites/{siteId}/publish`）中只要包含新增/修改页面或附件。
     - 站点配置接口（`PUT /vault/v1/sites`）将站点从 `private` 切换为 `public` 或 `unlisted`，或修改了站点标题/简介/slug。
     - 历史版本回滚（`POST /vault/v1/sites/{siteId}/releases/{releaseId}/rollback`），防止借回滚绕过审批上线违规内容。
- **豁免审批（直接放行）的操作**：
  - 站点 `visibility == 'private'`（仅所有者可见，不对外传播）。
  - 撤销分享、删除站点、仅取消勾选页面下线（`deletePaths` 非空且无新增/修改）。
  - 仅修改单篇分享/站点的访问密码、有效期或重置 `accessKey`（正文与附件未变化）。

### 3.2 审批状态机与公开端访问行为

为 `vault_share_note` 与 `vault_publish_site` 增加统一审批字段：`review_status`（`approved` / `pending` / `rejected`）、`review_remark`（驳回原因）、`reviewed_by`、`reviewed_at`、`submitted_at`。

- **审批开关关闭时**：新建/更新直接写入 `review_status = 'approved'`，保持现有无感体验。
- **审批开关开启时**：
  - 触发审批后置为 `pending`，公开阅读端立即拦截：`/public/v1/s/{token}`、`/public/v1/p/{slug}`、`/public/v1/assets/...` 对非所有者返回 HTTP 403（错误码 `VAULT_PUBLISH_PENDING_REVIEW`，前端展示「内容审核中，暂不可公开访问」）；所有者本人登录态仍可预览。
  - **管理员审批通过**：`review_status` 置为 `approved`，公开链接立即恢复访问，记录审计日志（`@Log`），可选向作者发站内/邮件通过通知。
  - **管理员审批驳回**：`review_status` 置为 `rejected` 并保存 `review_remark`，公开端返回 403（`VAULT_PUBLISH_REJECTED`），客户端在分享弹窗与站点设置页醒目展示驳回原因，用户修改内容重新提交后再次进入 `pending`。

### 3.3 管理员审批邮件通知机制

1. **模块依赖**：在 `v5notes2/note-modules/note-vault-sync/pom.xml` 中引入 `note-common-mail`，复用 `MailUtils` / `MailBuilder`。
2. **收件人解析**：优先读取 `vault.publish.review.notifyAdminEmail`（支持逗号 `,` 或分号 `;` 分隔多个收件人）；若配置为空，则自动回退读取超级管理员（`SystemConstants.SUPER_ADMIN_USER_ID`）的邮箱。若超管邮箱也为空，则记录 `warn` 日志并跳过发送。
3. **异步发送与容错**：创建 `VaultPublishReviewNotifier`，通过 Spring `@Async` 异步发送邮件，确保 SMTP 延迟或异常绝不阻塞或回滚用户的发布事务；发送失败仅记录 `warn`/`error` 日志。尊重 `mail.enabled` 与 `mail.dry-run` 配置。
4. **邮件内容要素**：
   - 标题：`[V5Notes 发布审批] 待审核单篇分享/站点：《标题》`
   - 正文（HTML 模板，所有用户字段均做 HTML 转义防注入）：提交人（用户名/邮箱/ID）、类型（单篇分享 / public 站点 / unlisted 站点）、标题与路径/slug、本次变更摘要（如“新增 2 篇、更新 1 篇、附件 3 个”）、正文前 200 字纯文本摘录、提交时间，以及「前往后台审批」按钮（拼接 `vault.publish.adminBaseUrl + "/vault/publish?tab=review"`，若未配置基地址则隐藏按钮或仅展示提示）。
5. **防邮件风暴节流**：使用 Redis 对同一目标（`shareId` 或 `siteId`）加 5 分钟冷却键（`vault:publish:review:mail:{ownerType}:{ownerId}`），用户短时间内连续点击“更新快照”多次提交时，只更新数据库待审快照，不重复轰炸管理员邮箱。

## 4. 核心设计二：附件安全加固、封禁、举报与敏感词

### 4.1 公开附件安全加固（`VaultPublicReadController` & `VaultPublishServiceImpl`）

- **响应头加固**：在 `VaultPublicReadController.getAsset()` 中统一返回 `X-Content-Type-Options: nosniff`；若 `mimeType` 包含 `html`、`svg`、`xml`、`javascript` 或不在内联安全白名单（`image/png`、`image/jpeg`、`image/webp`、`image/gif`、`audio/*`、`video/mp4`、`application/pdf`）内，强制追加 `Content-Disposition: attachment` 并降级为 `application/octet-stream`。
- **上传拦截**：在 `replaceOwnerAssets()` 中按 `vault.publish.allowedAssetMimes` 校验 `mimeType` 与扩展名/文件头魔数，直接拒绝 `.html`、`.htm`、`.svg`、`.js`、`.exe`、`.sh` 等高危可执行/脚本文件上传。

### 4.2 用户级发布封禁与频控

- **用户封禁**：在 `vault_user_quota` 表扩展 `publish_banned`（`char(1)`，默认 `'0'`）、`publish_ban_reason`、`publish_ban_until`（为空表示永久封禁）。
  - 所有写接口（`upsertShare`、`upsertSite`、`publishSiteBatch`、`rollbackSiteRelease`）入口统一校验 `assertUserCanPublish(userId)`，被封禁返回 403（`VAULT_PUBLISH_USER_BANNED`）及封禁原因；撤销/删除接口继续放行。
  - 后台封禁用户时可勾选「同时下线该用户所有已公开分享与站点」。
- **频控与配额**：基于 `RedissonClient` 对 `upsertShare` / `publishSiteBatch` 施加用户级速率限制（如每小时最多提交 30 次），并限制单用户有效单篇分享上限（默认 200 篇，可配置）。

### 4.3 公开阅读端举报与免责声明闭环

- **阅读端 UI（`v5notes-publish`）**：
  - 在单篇阅读页与站点阅读页底部固定展示轻量化免责声明（「本文由用户自行发布，不代表 V5Notes 立场」）与「举报内容」入口。
  - 举报弹窗支持选择原因（违法违规 / 色情低俗 / 诈骗引流 / 侵权抄袭 / 其他）与补充说明，提交至 `POST /public/v1/reports`（按 IP + 目标限流，10 分钟内最多 3 次）。
- **后台处置**：
  - 举报落库 `vault_publish_report` 表，可选复用管理员邮箱发送举报提醒。
  - 管理员在后台「内容举报」Tab 可预览原文、标记「已处理/忽略」，或一键执行「下架内容 + 驳回/撤销 + 封禁作者发布权限」。

### 4.4 敏感词过滤与机审扩展点

- 定义统一接口 `VaultContentModerationService`，输入标题、正文与元数据，输出 `PASS` / `REVIEW` / `BLOCK` 及命中原因：
  - 第一版实现：基于 DFA 算法的本地敏感词过滤器（词库表 `vault_sensitive_word` 或配置文件热加载），开启 `vault.publish.sensitiveWord.enable` 后生效；命中高危词直接 `BLOCK` 拒绝提交，命中疑似词自动强制转 `pending` 人工审批。
  - 后续扩展：可无痛叠加阿里云/腾讯云文本与图片内容安全实现类，按链式组合执行。

## 5. 数据库变更设计（Flyway 迁移）

基于当前最新迁移 `V35__vault_share_vault_name.sql`，新增以下 2 个迁移脚本：

1. `common/V36__vault_publish_review_config.sql`
   - 在 `sys_config` 插入上述 5 个全局参数（`config_id` 续用 `1761700000000000213 ~ 217`）。
   - 在 `sys_menu` 的「发布与分享」（`1849657043265905007`）下新增按钮权限：`vault:publish:review`（审批操作）、`vault:publish:report`（举报处置），并授权给超级管理员角色。
2. `mysql/V37__vault_publish_review_and_governance.sql`
   - `vault_share_note` 增列：`review_status varchar(16) NOT NULL DEFAULT 'approved'`、`review_remark varchar(500)`、`submitted_at datetime`、`reviewed_by bigint(20)`、`reviewed_at datetime` + 索引 `idx_vault_share_review (review_status, submitted_at)`。
   - `vault_publish_site` 增列：同上 5 列 + 索引 `idx_vault_site_review (review_status, submitted_at)`。
   - `vault_user_quota` 增列：`publish_banned char(1) NOT NULL DEFAULT '0'`、`publish_ban_reason varchar(255)`、`publish_ban_until datetime`。
   - 新建 `vault_publish_report` 表：`id`、`owner_type`（`share`/`site`）、`owner_id`、`page_path`、`reason_type`、`description`、`reporter_ip`、`status`（`pending`/`resolved`/`ignored`）、`handle_action`、`handle_remark`、`handled_by`、`handled_at`、`create_time`。
   - 新建 `vault_publish_review_log` 表：记录每次提交、通过、驳回的历史与操作人。

## 6. 四端接口与改动清单

### 6.1 后端（`v5notes2/note-modules/note-vault-sync`）

- **配置与开关探测**：
  - `GET /vault/v1/publish/features` 响应新增 `reviewRequired: boolean`、`publishBanned: boolean`、`publishBanReason: string?`，客户端可提前展示“发布需管理员审批”提示或封禁提示。
- **分享与站点 VO 扩展**：
  - `VaultShareVo`、`VaultPublishSiteVo` 新增 `reviewStatus`、`reviewRemark`、`reviewedAt`。
- **管理端新增接口（`VaultAdminPublishController`）**：
  - `GET /vault/admin/publish/reviews`：统一分页查询待审批/已驳回的分享与站点列表（支持按类型、状态筛选）。
  - `POST /vault/admin/publish/reviews/{ownerType}/{ownerId}/approve`（`@SaCheckPermission("vault:publish:review")`）：审批通过。
  - `POST /vault/admin/publish/reviews/{ownerType}/{ownerId}/reject`（`@SaCheckPermission("vault:publish:review")`）：审批驳回（必填原因）。
  - `GET /vault/admin/publish/reports` & `POST /vault/admin/publish/reports/{reportId}/handle`（`@SaCheckPermission("vault:publish:report")`）：举报列表与处置（忽略 / 下架 / 下架并封禁作者）。
  - `PUT /vault/admin/publish/users/{userId}/ban`（`@SaCheckPermission("vault:publish:manage")`）：封禁/解封用户发布权限（支持一键清理其存量公开内容）。
- **公开端新增接口（`VaultPublicReadController`）**：
  - `POST /public/v1/reports`：匿名提交举报（校验目标存在性 + IP 频控）。

### 6.2 管理后台（`v5notes-admin2/src/views/vault/publish/`）

- 顶部配置卡片：增加「发布审批开关」「审批通知邮箱（留空发超管）」「后台基地址」等配置项，保存即生效。
- Tab 扩展：在现有「单篇分享」「发布站点」之外，新增「待审批」（带未处理角标计数）和「内容举报」两个 Tab。
- 审批抽屉/弹窗：复用现有 `publish-preview-dialog.vue` 和 `site-detail-drawer.vue`，底部增加「审批通过」和「驳回（填写原因）」操作栏。
- 用户封禁入口：在分享/站点行操作及详情抽屉中增加「封禁该用户发布权限」按钮。

### 6.3 桌面客户端（`v5notes-clients/v5notes-vault-client`）

- `usePublish.ts`：同步 `reviewRequired`、`publishBanned` 状态；提交单篇分享或站点发布变更后，若返回的 `reviewStatus === 'pending'`，提示「已提交，等待管理员审批通过后即可公开访问」。
- 单篇分享弹窗与站点设置页：
  - 根据 `reviewStatus` 显示简洁状态徽章（待审批 / 已驳回 + 驳回原因说明）。
  - 若 `publishBanned === true`，禁用发布按钮并内联显示封禁原因。

### 6.4 公开阅读端（`v5notes-clients/v5notes-publish`）

- 识别 `VAULT_PUBLISH_PENDING_REVIEW` / `VAULT_PUBLISH_REJECTED` 错误码，展示友好的审核中/未通过占位页（不暴露正文）。
- 页脚增加免责声明与「举报内容」弹窗，对接 `POST /public/v1/reports`。

## 7. 分阶段开发排期

1. **阶段一（P0 核心上线阻断项，优先落地）**：
   - `V36` / `V37` 迁移脚本 + 公开附件安全头与 MIME 白名单加固。
   - 发布审批开关、审批状态机、`VaultPublishReviewNotifier` 管理员邮件通知（支持多邮箱 + 留空回退超管邮箱 + Redis 5 分钟冷却）。
   - 后台「待审批」Tab 与通过/驳回接口、客户端与阅读端的待审/驳回状态展示。
2. **阶段二（P1 治理闭环）**：
   - 用户级发布封禁 + 发布频控与配额限制。
   - 公开阅读端举报入口、免责声明 + 后台「内容举报」处置流程。
3. **阶段三（P2 自动化合规增强）**：
   - 本地 DFA 敏感词库过滤与后台词库管理，按需对接云厂商文本/图片机审 API。
