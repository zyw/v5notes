# V5Notes Vault 发布与分享完整设计文档

> **适用范围**：`v5notes-clients/v5notes-vault-client`（桌面端 Vue 3 + Tauri）、`v5notes2/note-modules/note-vault-sync`（Spring Boot + MyBatis-Plus + Sa-Token）、公开阅读端（`/s/{token}` 与 `/p/{slug}/...`）。  
> **关联文档**：[vault-client-design.md](./vault-client-design.md)、[vault-plugin-development.md](./vault-plugin-development.md)、[vault-admin-design.md](./vault-admin-design.md)、[AGENTS.md](../AGENTS.md)

---

## 1. 现状诊断

### 1.1 当前实现盘点
目前客户端和后端对「发布与分享」的状态如下：

- **客户端 UI（仅设置页本机表单）**：
  - 入口位于 [SettingsView.vue](../v5notes-clients/v5notes-vault-client/src/views/SettingsView.vue) 的当前库设置分区 `#v-publish`（「官方发布 / 分享」）。
  - 仅包含「站点标题」（最大 100 字符）、「可见性」（`private` 私有 / `unlisted` 不公开链接 / `public` 公开）以及「保存设置」按钮。
- **客户端状态管理（本机占位 stub）**：
  - [officialPublish.ts](../v5notes-clients/v5notes-vault-client/src/publish/officialPublish.ts) 将配置按 `vaultRootPath` 写入 `localStorage`（key 为 `v5notes-vault-official-publish-drafts.v1`），内部字段 `channel` 固定为 `'product'`、`status` 固定为 `'preview'`。
  - 点击「保存设置」**不会发起任何网络请求**，也不会创建站点或生成分享链接。
- **权限边界（已完成安全封禁）**：
  - 客户端插件宿主（[PluginHost.ts](../v5notes-clients/v5notes-vault-client/src/plugin-host/PluginHost.ts)、[permissions.ts](../v5notes-clients/v5notes-vault-client/src/plugin-host/permissions.ts)）与后端扩展目录校验（[VaultCatalogValidator.java](../v5notes2/note-modules/note-vault-sync/src/main/java/xin/v5ai/vault/catalog/VaultCatalogValidator.java)）已永久禁止第三方插件申请 `publish` / `publish:*` 权限和 `publishing` 标签，锁定发布为官方第一方产品能力。
- **后端能力（未建设）**：
  - `note-vault-sync` 目前仅提供同步相关控制器（`VaultSpaceController`、`VaultFileController`、`VaultAssetController`、`VaultQuotaController`、`VaultCatalogController`）及管理端后台控制器，尚无任何发布或分享表结构与接口。

### 1.2 现有 UI 心智模型的问题
回答核心问题：**按照现在的 UI 页面逻辑，确实是隐含「把当前整个库配置为一个站点发布出去」的心智模型**（表单放在「当前库」设置页下，只有「站点标题 + 整库可见性」，没有任何单篇分享入口，也没有目录/文件范围选择器）。

在本地优先（Local-first）的 Vault 架构下，这种「隐含整库公开」的设计存在明显缺陷：
1. **隐私风险极高**：用户的本地 Vault 往往同时包含日记、草稿、未脱敏会议纪要与少数打算对外公开的文章，整库直接公开极易导致隐私泄露。
2. **颗粒度失配**：现实中更高频的需求是「把刚写完的这一篇发给同事/朋友看」，而不是为了一篇文章建一个完整站点。
3. **强制依赖整库云同步**：如果用户只想分享一篇笔记，当前结构会让人误以为必须先绑定云端库并全量同步整个 Vault。

---

## 2. 同类产品调研与核心结论

### 2.1 同类产品横向对比

| 产品 | 主要架构 | 发布/分享粒度 | 默认可见性策略 | 关键能力 |
| :--- | :--- | :--- | :--- | :--- |
| **Obsidian Publish** | 本地 Vault 文件夹 + 官方托管站点 | **库级站点 + Opt-in 显式勾选目录/单篇** | 默认全私有；需在 Publish 弹窗勾选或设置 `publish: true` | `New / Changed / Unchanged` 变更对比弹窗、自动识别并补充勾选关联附件、自定义 `permalink`、密码保护、防未发布内链死链 |
| **Notion** | 云端 Workspace + 页面树 | **单篇页面（Share to Web）**（自动包含其下子页面） | 默认私有；按页开启 | 一键生成只读链接、允许评论/复制模板、子页面可独立覆盖或跟随父页 |
| **语雀（Yuque）** | 团队 → 知识库 → 文档 | **双层**：支持单篇文档分享，也支持整本知识库公开 | 默认私有；单篇与库各自独立开关 | 单篇支持密码/有效期/指定人；公开知识库带左侧目录树、大纲与站内搜索 |
| **Craft Docs** | Space 工作区 + 块级文档 | **单篇文档网页发布**（不支持单文件夹公开） | 默认私有；单篇生成公开页 | 精美 Web 排版、自定义 slug、密码保护、过期时间、访问统计 |
| **思源笔记（SiYuan）** | 本地优先块级文档树 | **单篇 / 子树 / 整库**（原生偏本地，互联网分享靠云端或 Share Pro 插件） | 默认本地私有 | 生成 `/s/[id]` 短链、支持授权密码、过期时间、目录树与大纲 |
| **Logseq** | 本地大纲 + Daily Notes | **单页 Opt-in**（`public:: true`） | 默认全私有（严防 Daily Notes 误公开） | 通过属性标记筛选可公开页面，构建静态图谱/站点 |

### 2.2 调研核心结论
1. **没有成熟的本地优先笔记产品会「默认把整个库一键公开」**。本地库永远混杂私密笔记与公开内容，必须采用 **Opt-in（默认全私有，显式选择发布范围）** 模型。
2. **「临时单篇分享」与「长期站点发布」是两类截然不同的心智与流程**：
   - **单篇分享（Quick Share）**：高频、轻量、从当前编辑器直接触发，目标是一个可发到微信/Slack 的只读链接，不需要起站点名或配目录树。
   - **站点发布（Vault Site Publish）**：低频配置 + 增量同步发布，目标是一个结构化的知识库/博客/文档站点（带目录导航、站内搜索、大纲、固定 URL）。
3. **V5Notes Vault 应采用「双层发布与分享模型」**：
   - **Layer 1：单篇分享（Note Quick Share）** — 笔记级，编辑器工具栏直达，独立生成 `/s/{token}` 链接。
   - **Layer 2：站点发布（Vault Site Publish）** — 库级站点 + 显式目录/单篇勾选，通过「发布变更」弹窗增量上线到 `/p/{slug}/...`。
   - **解耦云同步**：两层均以服务端「发布快照」形式存储，**不要求本地库必须先绑定/开启全库云同步**（未绑定云端库的纯本地库，只要账号已登录，即可直接推送单篇或勾选文章的快照上线）。

---

## 3. 安全与隐私边界

1. **第一方通道锁定**：
   - 第三方插件严禁申请 `publish`、`publish:*` 权限，扩展目录严禁 `publishing`/`publish`/`publisher` 标签（沿用 `PluginHost` 与 `VaultCatalogValidator`）。
2. **快照隔离原则（不直连同步库）**：
   - 公开访问接口只能读取 `vault_share_note`、`vault_publish_site`、`vault_publish_page`、`vault_publish_asset` 指向的快照，**绝不直接查询 `vault_file` 同步表**。
   - 用户在本地修改笔记但尚未点击「更新快照 / 发布变更」前，外网看到的一直是上一次显式发布的历史快照，避免写到一半的草稿意外曝光。
3. **未发布内链与附件脱敏**：
   - 站点渲染或导出时，客户端/服务端解析 Markdown 中的图片引用 `![alt](path)` 与双链/相对链接 `[[Note]]` / `[text](path.md)`：
     - **附件**：自动扫描并提示用户一并上传关联附件；拒绝上传超过单文件大小或超出发布配额的附件。
     - **未发布内链**：指向库内未上线笔记的链接自动降级为纯文本（保留显示标题，移除可点击 href），**不暴露未发布文件的路径、文件名或存在性**。
4. **防枚举、门禁与内容安全**：
   - 单篇 `share_token` 使用 16~22 位密码学安全随机 Base62 字符串（不可预测，防止递增 ID 遍历）。
   - 访问密码在后端使用 BCrypt 存储；解锁时校验密码并颁发短期签名 Unlock Token（HTTP-only Cookie 或 Header Token），并针对 `/unlock` 接口施加 IP + 目标维度的速率限制（例如 10 次/分钟）。
   - 公开阅读页渲染 Markdown 时必须经过严格 XSS 净化（禁用危险 `<script>`、`<iframe>`、内联事件处理器等；支持标准 HTML 转义 + DOMPurify 白名单）。
   - 公开资产接口 `/public/v1/assets/{ownerType}/{ownerId}/{hash}` 必须校验 `(ownerType, ownerId, hash)` 在 `vault_publish_asset` 中的归属关系，且校验所属分享/站点处于有效且已解锁状态，**绝不允许直接通过 `content_hash` 裸查 `vault_file_blob`**。

---

## 4. 后端架构与数据模型（`v5notes2/note-modules/note-vault-sync`）

### 4.1 关键设计决策
- **ID 规范**：所有新增表主键均采用雪花 `bigint(20)`，遵循 `AGENTS.md` 与现有模块约定，后端 VO 序列化为 `String`（`@JsonSerialize(using = ToStringSerializer.class)`），前端全程按字符串处理。
- **支持纯本地库**：`vault_id` 允许为 `NULL`，同时记录 `local_vault_key`（客户端为本地库生成的稳定标识或归一化根目录 hash），确保未绑定 `vault_space` 云端同步的本地库也能正常管理分享列表和站点。
- **Blob 复用**：发布后的 Markdown 正文与关联附件内容按 SHA-256 `content_hash` 写入并复用现有 `vault_file_blob` 表，实现跨版本、跨同步、跨分享的字节级去重；删除/撤销分享时仅删除元数据映射，若需物理回收可由异步 GC 检查 `vault_file` 与 `vault_publish_page`/`vault_share_note`/`vault_publish_asset` 零引用后再清理。

### 4.2 数据库表结构 DDL（MySQL）

```sql
-- 11、Vault 单篇分享（Layer 1 · Quick Share）
CREATE TABLE IF NOT EXISTS vault_share_note
(
    id              bigint(20)    NOT NULL COMMENT '分享记录 ID（雪花）',
    user_id         bigint(20)    NOT NULL COMMENT '所属用户 ID',
    vault_id        bigint(20)             DEFAULT NULL COMMENT '关联云端库 ID（纯本地库可为空）',
    local_vault_key varchar(128)  NOT NULL COMMENT '客户端库稳定标识（localVaultKey）',
    source_path     varchar(1024) NOT NULL COMMENT '源笔记在库内相对路径',
    title           varchar(255)  NOT NULL COMMENT '展示标题',
    share_token     varchar(32)   NOT NULL COMMENT '高熵随机公开访问 Token',
    content_hash    varchar(80)   NOT NULL COMMENT '正文快照 SHA-256（关联 vault_file_blob）',
    size_bytes      bigint(20)    NOT NULL DEFAULT 0 COMMENT '正文快照字节数',
    password_hash   varchar(100)           DEFAULT NULL COMMENT '可选访问密码（BCrypt）',
    expires_at      datetime               DEFAULT NULL COMMENT '过期时间（NULL 表示永久）',
    status          char(1)       NOT NULL DEFAULT '1' COMMENT '状态（1有效 0已撤销）',
    view_count      bigint(20)    NOT NULL DEFAULT 0 COMMENT '累计阅读次数',
    last_synced_at  datetime      NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '最近更新快照时间',
    create_time     datetime               DEFAULT CURRENT_TIMESTAMP,
    update_time     datetime               DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_vault_share_token (share_token),
    KEY idx_vault_share_user_vault (user_id, local_vault_key),
    KEY idx_vault_share_source (user_id, local_vault_key, source_path(255))
) ENGINE = InnoDB COMMENT = 'Vault 单篇分享记录';

-- 12、Vault 官方站点（Layer 2 · Site Publish）
CREATE TABLE IF NOT EXISTS vault_publish_site
(
    id              bigint(20)    NOT NULL COMMENT '站点 ID（雪花）',
    user_id         bigint(20)    NOT NULL COMMENT '所属用户 ID',
    vault_id        bigint(20)             DEFAULT NULL COMMENT '关联云端库 ID（可为空）',
    local_vault_key varchar(128)  NOT NULL COMMENT '客户端库稳定标识',
    slug            varchar(64)   NOT NULL COMMENT '站点访问短路径（/p/{slug}）',
    title           varchar(100)  NOT NULL COMMENT '站点标题',
    description     varchar(300)           DEFAULT NULL COMMENT '站点简介',
    visibility      varchar(16)   NOT NULL DEFAULT 'private' COMMENT '可见性（private/unlisted/public）',
    password_hash   varchar(100)           DEFAULT NULL COMMENT '可选全站访问密码（BCrypt）',
    home_path       varchar(1024)          DEFAULT NULL COMMENT '站点首页相对路径',
    published_count int(11)       NOT NULL DEFAULT 0 COMMENT '已上线页面数',
    total_bytes     bigint(20)    NOT NULL DEFAULT 0 COMMENT '站点快照与附件总字节数',
    last_publish_at datetime               DEFAULT NULL COMMENT '最近发布时间',
    del_flag        char(1)       NOT NULL DEFAULT '0' COMMENT '删除标志（0存在 2删除）',
    create_time     datetime               DEFAULT CURRENT_TIMESTAMP,
    update_time     datetime               DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_vault_site_slug (slug),
    UNIQUE KEY uk_vault_site_user_vault (user_id, local_vault_key)
) ENGINE = InnoDB COMMENT = 'Vault 官方发布站点';

-- 13、Vault 站点已发布页面快照
CREATE TABLE IF NOT EXISTS vault_publish_page
(
    id           bigint(20)    NOT NULL COMMENT '页面快照 ID（雪花）',
    site_id      bigint(20)    NOT NULL COMMENT '所属站点 ID',
    rel_path     varchar(1024) NOT NULL COMMENT '库内相对路径（用于重建目录树）',
    permalink    varchar(512)           DEFAULT NULL COMMENT '可选自定义 URL 路径',
    title        varchar(255)  NOT NULL COMMENT '页面标题',
    content_hash varchar(80)   NOT NULL COMMENT '正文快照 SHA-256（关联 vault_file_blob）',
    size_bytes   bigint(20)    NOT NULL DEFAULT 0 COMMENT '正文字节数',
    sort_order   int(11)       NOT NULL DEFAULT 0 COMMENT '同级排序',
    published_at datetime      NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '最近发布时间',
    update_time  datetime               DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_vault_pub_page_site (site_id),
    UNIQUE KEY uk_vault_pub_page_path (site_id, rel_path(512)),
    KEY idx_vault_pub_page_permalink (site_id, permalink(255))
) ENGINE = InnoDB COMMENT = 'Vault 站点已发布页面';

-- 14、Vault 分享/发布关联附件映射
CREATE TABLE IF NOT EXISTS vault_publish_asset
(
    id           bigint(20)    NOT NULL COMMENT '附件映射 ID（雪花）',
    owner_type   varchar(16)   NOT NULL COMMENT '归属类型（share / site）',
    owner_id     bigint(20)    NOT NULL COMMENT 'share_id 或 site_id',
    rel_path     varchar(1024) NOT NULL COMMENT 'Markdown 中引用的相对路径',
    content_hash varchar(80)   NOT NULL COMMENT '附件 SHA-256（关联 vault_file_blob）',
    mime_type    varchar(128)  NOT NULL DEFAULT 'application/octet-stream',
    size_bytes   bigint(20)    NOT NULL DEFAULT 0,
    create_time  datetime               DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_vault_pub_asset (owner_type, owner_id, rel_path(512)),
    KEY idx_vault_pub_asset_hash (owner_type, owner_id, content_hash)
) ENGINE = InnoDB COMMENT = 'Vault 发布关联附件';
```

#### 4.2.1 `sys_config` 系统参数开关配置
为方便管理员在运营后台动态开启/关闭单篇分享或站点发布能力（无需重启服务），沿用 `V26__vault_admin_p2_menus_and_config.sql` 的号段与幂等写法，在 `sys_config` 新增以下参数：

```sql
-- 全局 Vault 发布与分享开关（sys_config）
DELETE FROM sys_config
WHERE config_key IN (
    'vault.share.enable',
    'vault.publish.site.enable',
    'vault.publish.blockPublicReadWhenDisabled'
);

INSERT INTO sys_config (config_id, config_name, config_key, config_value, config_type, create_dept, create_by, create_time, remark)
VALUES (1761700000000000210, 'Vault发布-是否开启单篇笔记分享', 'vault.share.enable', 'false', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, 'true开启单篇分享(/vault/v1/shares)，false关闭'),
       (1761700000000000211, 'Vault发布-是否开启官方站点发布', 'vault.publish.site.enable', 'false', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, 'true开启库级站点发布(/vault/v1/sites)，false关闭'),
       (1761700000000000212, 'Vault发布-关闭功能时是否同步拦截存量公开访问', 'vault.publish.blockPublicReadWhenDisabled', 'true', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, 'true时同步拦截/public/v1/s|p访问；false仅禁止新建/更新快照，允许存量只读与作者撤销');
```

- **服务端读取方式**：在 `note-vault-sync` 中注入 `ConfigService`（`xin.v5ai.system.api.ConfigService`），通过 `Convert.toBool(configService.getConfigValue("vault.share.enable"), false)` 与 `Convert.toBool(configService.getConfigValue("vault.publish.site.enable"), false)` 实时读取（复用 RuoYi 参数缓存，后台修改后即刻生效）。
- **默认安全策略**：初始化默认值为 `'false'`（待服务端与公开阅读端部署就绪后，由管理员在后台「参数设置」开启）。

### 4.3 后端包结构建议
在 `v5notes2/note-modules/note-vault-sync/src/main/java/xin/v5ai/vault/` 下扩展：
- `controller/VaultShareController.java`（管理端单篇分享，`/vault/v1/shares`）
- `controller/VaultPublishSiteController.java`（管理端站点发布，`/vault/v1/sites`）
- `controller/VaultPublicReadController.java`（公开免登录读取，`/public/v1`）
- `domain/VaultShareNote.java`, `VaultPublishSite.java`, `VaultPublishPage.java`, `VaultPublishAsset.java`
- `domain/bo/` 与 `domain/vo/` 对应请求/响应对象
- `mapper/` 对应 MyBatis-Plus Mapper
- `service/IVaultShareService.java`、`IVaultPublishSiteService.java`、`IVaultPublicReadService.java`

### 4.4 REST API 契约

#### 0. 功能开关探测（`@SaCheckLogin`）

| 方法与路径 | 说明 | 响应要点 |
| :--- | :--- | :--- |
| `GET /vault/v1/publish/features` | 探测当前服务端是否允许单篇分享与站点发布 | `{ shareEnabled: boolean, sitePublishEnabled: boolean }`（实时读取 `sys_config` 中 `vault.share.enable` 与 `vault.publish.site.enable`） |

> **后端开关校验规则（防绕过 UI 直调接口）**：
> - `POST /vault/v1/shares`、`PATCH /vault/v1/shares/{shareId}`：若 `vault.share.enable != true`，返回 HTTP `403`（错误码 `VAULT_SHARE_DISABLED`，提示「管理员暂未开启单篇分享功能」）。
> - `PUT /vault/v1/sites`、`POST /vault/v1/sites/{siteId}/publish`、`POST /vault/v1/sites/{siteId}/assets`：若 `vault.publish.site.enable != true`，返回 HTTP `403`（错误码 `VAULT_SITE_PUBLISH_DISABLED`，提示「管理员暂未开启站点发布功能」）。
> - **撤销/下线豁免**：`DELETE /vault/v1/shares/{shareId}` 与 `DELETE /vault/v1/sites/{siteId}` 在开关关闭时**依然放行**，保证用户随时可清理或撤销存量公开内容。
> - **公开读取侧联动**：当对应开关关闭且 `vault.publish.blockPublicReadWhenDisabled == true` 时，`/public/v1/s/{token}` 与 `/public/v1/p/{slug}`（含 `/unlock` 与 `/assets`）返回 HTTP `403`，公开页提示「发布/分享服务暂未开放」。

#### A. 单篇分享管理端（`@SaCheckLogin`）

| 方法与路径 | 说明 | 请求要点 | 响应要点 |
| :--- | :--- | :--- | :--- |
| `POST /vault/v1/shares` | 创建或更新单篇分享快照 | `vaultId?`, `localVaultKey`, `sourcePath`, `title`, `contentBase64`（或先传 hash 秒传）, `password?`, `expiresIn?` (`7d`/`30d`/`never`), `assets[]` | `shareId`, `shareToken`, `shareUrl`, `hasPassword`, `expiresAt`, `lastSyncedAt` |
| `GET /vault/v1/shares?localVaultKey=...` | 查询某库下当前用户的全部有效分享 | `localVaultKey` | `List<VaultShareVo>` |
| `PATCH /vault/v1/shares/{shareId}` | 修改密码或有效期（无需重传正文） | `passwordAction` (`keep`/`set`/`clear`), `password?`, `expiresIn?` | 更新后的 `VaultShareVo` |
| `DELETE /vault/v1/shares/{shareId}` | 撤销单篇分享（立即失效） | — | `200 OK` |

#### B. 站点发布管理端（`@SaCheckLogin`）

| 方法与路径 | 说明 | 请求要点 | 响应要点 |
| :--- | :--- | :--- | :--- |
| `GET /vault/v1/sites/by-vault?localVaultKey=...` | 获取库关联站点配置及已发布页面清单 | `localVaultKey` | `site`（含 `slug`, `title`, `visibility`, `hasPassword`, `homePath`）+ `pages[]`（`relPath`, `contentHash`, `publishedAt`） |
| `PUT /vault/v1/sites` | 创建或更新站点基础配置 | `vaultId?`, `localVaultKey`, `slug`, `title`, `description?`, `visibility`, `passwordAction`, `password?`, `homePath?` | `VaultSiteVo`（含 `publicUrl`） |
| `POST /vault/v1/sites/{siteId}/publish` | 批量增量发布/更新/下线页面 | `upsertPages[]`（`relPath`, `permalink?`, `title`, `contentHash`, `contentBase64?`）, `deletePaths[]`, `assets[]` | `publishedCount`, `removedCount`, `missingAssetHashes[]`, `publicUrl` |
| `POST /vault/v1/sites/{siteId}/assets` | 上传缺失的附件 Blob（配合秒传去重） | `relPath`, `contentHash`, `mimeType`, `contentBase64`（或 multipart） | `contentHash`, `sizeBytes` |
| `DELETE /vault/v1/sites/{siteId}` | 删除/下线整个站点 | — | `200 OK` |

> **增量发布提交流程（两步防重传）**：
> 1. 客户端在「发布变更」弹窗对比本地文件 `sha256` 与服务端 `pages[].contentHash`，仅把 `New` 和 `Changed` 页面以及被取消勾选的 `deletePaths` 放入请求体；对于仅修改元数据或与云端同步同 hash 的文件，服务端检测到 `vault_file_blob` 已存在时可直接跳过正文上传。
> 2. 若响应返回 `missingAssetHashes`（服务端尚无的附件 blob），客户端再并发上传对应附件后确认提交完成。

#### C. 公开阅读端（免登录，需在 Sa-Token 路由排除列表中放行 `/public/v1/**`）

| 方法与路径 | 说明 | 行为与状态码 |
| :--- | :--- | :--- |
| `GET /public/v1/s/{token}` | 读取单篇分享内容 | 已撤销/不存在 → `404`；已过期 → `410`；需密码且未带有效 Unlock Token → `200 { locked: true, title }`（**不返回正文**）；正常 → `{ locked: false, title, content, updatedAt, assets[] }` |
| `POST /public/v1/s/{token}/unlock` | 校验单篇分享密码 | `{ password }` → 校验成功写入 Unlock Cookie / 返回 `unlockToken`；失败返回 `403` 并受速率限制 |
| `GET /public/v1/p/{slug}` | 读取站点元信息与已发布目录树 | `visibility = 'private'` 且非所有者预览 → `404`；需密码未解锁 → `{ locked: true, title }`；正常 → 站点元数据 + **仅已发布页面的目录树** + 首页内容 |
| `POST /public/v1/p/{slug}/unlock` | 校验站点密码 | `{ password }` → 颁发站点级 Unlock Token |
| `GET /public/v1/p/{slug}/page?path=...` | 按相对路径或 permalink 读取单页正文 | 若页面未发布或站点未解锁则返回 `404`/`401` |
| `GET /public/v1/assets/{ownerType}/{ownerId}/{hash}` | 读取分享/站点关联附件 | 校验 `vault_publish_asset` 归属与站点/分享权限后流式返回（带 `Content-Type` 与强缓存头） |

### 4.5 Sa-Token 与网关放行注意点
- 在安全配置（`SaInterceptor` / 网关白名单）中放行 `/public/v1/**` 的匿名 GET/POST 访问，同时在 `VaultPublicReadController` 中对 **Private 站点预览** 可选支持当前登录所有者态校验（`LoginHelper.isLogin()` 且 `userId` 匹配）。
- 严格校验 `slug` 格式：仅允许小写字母、数字与连字符 `^[a-z0-9][a-z0-9-]{2,62}[a-z0-9]$`，并设置系统保留词黑名单（`admin`, `api`, `auth`, `assets`, `public`, `vault`, `settings`, `login`, `s`, `p`）。

---

## 5. 前端客户端链路（`v5notes-clients/v5notes-vault-client`）

### 5.1 模块设计
在 `v5notes-clients/v5notes-vault-client/src/publish/` 下拆分为职责单一的模块：

1. `src/publish/api.ts`：封装 `/vault/v1/shares` 与 `/vault/v1/sites` 请求，统一复用客户端的认证请求封装与 401/错误状态处理，所有 ID 严禁转 `number`。
2. `src/publish/dependencyScanner.ts`：
   - 扫描单篇或批量 Markdown 文本中的本地资源引用（`![alt](./assets/a.png)`、`![[image.png]]`）及站内笔记链接（`[text](./other.md)`、`[[Other Note]]`）。
   - 解析本地磁盘相对路径、计算 SHA-256、去重并汇总附件总大小；对未发布的内部链接输出提示清单，供发布时降级处理。
3. `src/publish/officialPublish.ts`：
   - 保留原有 `OFFICIAL_PUBLISH_CHANNEL` 与 `assertOfficialPublishChannel` 安全守卫。
   - 当用户未登录或处于离线态时，保留本机草稿缓存并在登录后提示同步；已登录时与服务端站点配置合并。

### 5.2 界面入口与交互规范（遵循 `AGENTS.md`）

1. **入口一：编辑器顶部工具栏 → 「分享」按钮（单篇分享）**
   - 位置：放在工作区顶部工具栏右侧、「编辑/完成」按钮旁边。
   - 视觉表达：图标 + 紧凑文字或状态点；当该笔记已开启单篇分享或已纳入站点发布时，显示绿色小圆点提示，无需额外状态横幅。
   - 弹窗内容（`role="dialog" aria-modal="true"`）：
     - 分享开关（开启即上传当前笔记与关联附件生成链接，关闭即确认撤销）。
     - 只读分享链接输入框 + 「复制链接」按钮 + 「在浏览器预览」按钮。
     - 若本地修改过正文且当前快照落后于本地内容，就地显示「本地有未同步改动 · 更新分享快照」按钮。
     - 折叠或紧凑区：访问密码（可选）、有效期（7 天 / 30 天 / 永久）、关联附件开关与数量。
2. **入口二：侧栏目录树行末微指示器**
   - 已单篇分享或已发布到站点的笔记，在行尾显示极简小圆点/分享微标（悬停 `title` 说明状态），不占常规阅读空间。
3. **入口三：当前库设置 → 「官方发布 / 分享」（站点配置与变更管理）**
   - 配置项：站点标题、站点路径 `slug`（实时校验格式与预览 URL `https://notes.v5ai.xin/p/{slug}`）、可见性（私有 / 不公开链接 / 公开）、可选站点密码、首页笔记选择。
   - 核心操作：
     - **「发布变更 / 选择内容」**：打开「发布变更弹窗」。
     - **「访问站点」**：当 `visibility !== 'private'` 且 `publishedCount > 0` 时可用。
     - **「保存站点设置」**：提交站点元数据。
4. **核心弹窗：站点「发布变更（Publish Changes）」**
   - 顶部紧凑统计：已选篇数、新增 / 待更新 / 待下线计数、关联附件大小。
   - 主体列表：保留当前库目录树结构，支持目录级半选/全选，行内仅用简洁徽章区分状态：
     - `新增`（本次新勾选）
     - `已修改`（已上线但本地 `contentHash` 与服务端不一致）
     - `已上线`（与线上一致）
     - `待下线`（原已上线，本次被取消勾选）
   - 底部选项与操作：「自动包含引用附件（如 3 个文件 · 420 KB）」+ 「取消」+ 主按钮「发布所选变更」。

### 5.3 未登录、功能开关与离线保护
- **动态开关探测**：客户端登录、打开工作区或进入设置页时，调用 `GET /vault/v1/publish/features` 同步 `shareEnabled` / `sitePublishEnabled` 状态（网络失败或接口未就绪时按关闭处理，与 `useAccount.ts` 的 `probeAuthFeatures()` 策略一致）：
  - `shareEnabled === false`：工作区顶部工具栏隐藏「分享」按钮，侧栏隐藏单篇分享指示点。
  - `sitePublishEnabled === false`：当前库设置页隐藏「官方发布 / 分享（站点）」配置区块。
  - 若操作过程中服务端返回 `403`（`VAULT_SHARE_DISABLED` / `VAULT_SITE_PUBLISH_DISABLED`），在弹窗内联提示并刷新本地开关状态。
- **未登录保护**：纯本地浏览/编辑无需登录；当开关已开启、用户点击「分享」或进入「发布变更」且未登录账号时，弹窗内就地引导「登录 V5Notes 账号以开启在线分享/发布」，登录成功后自动留在原弹窗继续操作，不丢弃当前编辑状态。
- **离线与失败兜底**：所有请求失败均保留弹窗与表单当前状态，在弹窗内联显示服务端错误信息（符合 `AGENTS.md` Dialog and form standard）。

---

## 6. 公开阅读端 Web 体验（`/s/{token}` 与 `/p/{slug}/...`）

可作为 `v5notes-website`（或独立轻量阅读前端路由）实现，消费 `/public/v1/**` 接口：

1. **单篇阅读页（`/s/{token}`）**：
   - 居中单栏长文排版（最大宽度 ~760px）、顶部笔记标题与快照更新时间、右侧可收起大纲。
   - **密码门禁**：接口返回 `{ locked: true }` 时展示极简居中卡片要求输入访问密码，解锁后原地渲染正文。
   - **失效态**：已撤销或过期展示清晰友好的空状态页（「该分享已失效或已过期」），不暴露任何库结构或账号信息。
2. **站点阅读页（`/p/{slug}/...`）**：
   - 经典三栏阅读布局：顶部站点导航（站点标题 + 站内搜索框 + 明暗切换）+ 左侧已发布目录树 + 中间正文区 + 右侧文档大纲。
   - **目录隔离**：左侧目录树仅由后端返回的已发布页面构建，未勾选的目录和笔记绝不出现在目录树或搜索结果中。
   - **SEO 与社交分享**：`visibility === 'public'` 时输出 OpenGraph / Title / Description 元标签并允许搜索引擎收录；`visibility === 'unlisted'` 时强制输出 `<meta name="robots" content="noindex, nofollow">`。

---

## 7. 分阶段实施计划与验收标准

### Phase A：单篇分享 MVP（优先落地最高频刚需）
1. 后端新增 `sys_config` 发布/分享参数开关迁移脚本与 `GET /vault/v1/publish/features` 探测接口。
2. 后端新增 `vault_share_note` 与 `vault_publish_asset` 表及对应 CRUD + `/public/v1/s/{token}`（带 `vault.share.enable` 校验）。
3. 客户端实现 `dependencyScanner.ts`（单篇附件扫描）+ 编辑器工具栏「分享」按钮与弹窗（跟随开关显隐）。
4. 上线 `/s/{token}` 公开阅读页（含密码解锁、失效态与功能关闭提示）。
- **验收**：未绑定云端库的纯本地 Vault 登录后可对任意 `.md`/`.txt` 笔记一键生成 `/s/{token}` 链接；外网无痕浏览器可打开查看及加载图片；修改本地笔记后外网仍看旧快照直至手动点击「更新快照」；撤销后立即 404；在后台将 `vault.share.enable` 设为 `false` 后，客户端工具栏隐藏分享入口且直调分享接口返回 403。

### Phase B：站点发布与增量变更（替代现有 stub）
1. 后端新增 `vault_publish_site`、`vault_publish_page` 表及站点发布接口（带 `vault.publish.site.enable` 校验）。
2. 客户端替换 `SettingsView.vue` 的占位逻辑，接入站点配置保存、目录树「发布变更」弹窗、增量 hash 对比与附件秒传。
3. 上线 `/p/{slug}/...` 三栏公开阅读站点及站内搜索、未发布内链降级。
- **验收**：新建站点默认 `private` 且 0 篇公开；仅勾选 A 目录发布后，公开站左侧目录只显示 A 目录；修改已发布文章后弹窗准确标出「已修改」；取消勾选并发布后该页面从公开站移除；在后台将 `vault.publish.site.enable` 设为 `false` 后，设置页隐藏站点发布区块且直调发布接口返回 403。

### Phase C：工作流增强（进阶能力）
1. 支持解析笔记 YAML Frontmatter 中的 `publish: true` / `permalink: /custom-path`（打开「发布变更」弹窗时自动预选对应笔记）。
2. 支持自定义域名 CNAME 绑定、基础访问计数趋势、发布历史回滚。
