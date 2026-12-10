# Vault 附件与公开资源对象存储直传与 CDN 分发实现设计文档

**状态：** 设计稿（待评审立项）  
**适用范围：** `v5notes2/note-modules/note-vault-sync`、`v5notes2/note-common/note-common-oss`、`v5notes-clients/v5notes-vault-client`、`v5notes-public-reader`  
**关联文档：** [`vault-client-design.md`](./vault-client-design.md)（§8.2、§9.5、§延期 2）、[`vault-publish-share-design.md`](./vault-publish-share-design.md)、[`vault-encryption-backup-e2e-design.md`](./vault-encryption-backup-e2e-design.md)

---

## 1. 现状与瓶颈分析

目前系统中存在两套二进制资源链路，均未彻底实现「客户端直传对象存储 + 边缘 CDN 分发」：

| 链路 | 当前实现 | 核心瓶颈 |
|---|---|---|
| **1. Sync 附件**（`VaultAssetController` + `vault_asset_ref`） | 客户端通过 `POST /vault/v1/vaults/{id}/assets`（multipart）传给后端，后端流式写入 `basics_file`（支持 S3/本地存储），下载经 `GET .../assets/{assetId}` 由后端转发流（限每用户 4 并发） | 1. 大附件（25MB–100MB）全部穿越业务网关与 Spring Tomcat 线程池，占用出口带宽；2. 多设备同步视频/PDF 时后端成为吞吐瓶颈；3. `vault_file_version` 历史附件尚未与对象引用计数解耦 |
| **2. 公开阅读与发布资源**（`VaultPublishAsset` + `VaultPublicReadController`） | 提交 `7825754` 已将 `GET /public/v1/assets/{ownerType}/{ownerId}/{contentHash}` 改为 JDBC 流式读取避免 OOM，但二进制字节仍直接存在关系库 `vault_publish_asset.content`（LONGBLOB）中 | 1. 公开站点的图片/音视频流量直接击穿到主数据库；2. 数据库体积随发布图片膨胀，备份与主从同步压力大；3. 无法利用 CDN 边缘缓存与全球加速 |

**已有基础设施优势：**  
`v5notes2/note-common/note-common-oss` 中的 `OssClient` 已经封装好 S3 协议的 `bucketPresignPutUrl(bucket, key, expiredTime, metadata)` 与 `bucketPresignGetUrl(bucket, key, expiredTime)`，可直接复用，无需引入新的云厂商 SDK。

---

## 2. 总体架构与双轨设计

将对象存储与 CDN 改造拆分为两条清晰、互不耦合的存储域（**严格区分私密 Sync 桶与公开 Publish 桶**）：

```
┌──────────────────────────────────────────────────────────────────────┐
│  私密域（Sync 附件）：私有 Bucket（ACL = Private，永不配置公开读）      │
│  Key: vault/{vaultId}/{sha256[0..2]}/{sha256}                        │
│  上传: 客户端 → POST /assets/presign-upload → 直传 S3/OSS → commit    │
│  下载: 客户端 → GET /assets/{id}/presign-download → 302/直连短时签名  │
└──────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────┐
│  公开域（Publish 资源）：支持两种访问级别                               │
│  A. Public 资源 → 公开读 Bucket + CDN 域名                            │
│     Key: publish/public/{ownerType}/{ownerId}/{contentHash}          │
│     Cache-Control: public, max-age=31536000, immutable               │
│  B. Unlisted/Password 资源 → 私有 Bucket                              │
│     Key: publish/private/{ownerType}/{ownerId}/{contentHash}         │
│     鉴权通过后 302 到短时预签名 GET URL（60–300s），不暴露长期公网链接 │
└──────────────────────────────────────────────────────────────────────┘
```

**安全隔离铁律：**

1. 严禁复用 `/basics/base/file`（`@SaIgnore` 无属主校验）；所有预签名签发必须经过 `vault_id + user_id` 或公开访问令牌校验。
2. `public` 公开站转私密/下线/被审核封禁时，若资源在公开桶，需异步删除或移出公开桶并触发 CDN 刷新（或直接改为所有发布资源统一经 `VaultPublicReadController` 鉴权后对 `public` 返回 302 CDN 地址、对下线内容返回 404/410）。

---

## 3. 轨 A：Sync 附件预签名直传与下载

### 3.1 协议流程（3 步确认，防幽灵占用）

```
Client                              note-vault-sync                       S3 / OSS
  │                                       │                                  │
  │ 1. POST /vault/v1/vaults/{id}/assets/presign-upload                      │
  │    { sha256, sizeBytes, mimeType, fileName }                             │
  │──────────────────────────────────────▶│                                  │
  │                                       │ 校验登录/属主/单文件上限/配额      │
  │                                       │ 查 vault_asset_ref 是否已存在同hash│
  │                                       │  - 已存在(秒传): 直接返回 hit=true │
  │                                       │  - 不存在: 写 pending 表 + 签发PUT │
  │◀──────────────────────────────────────│                                  │
  │  { mode: "direct", uploadId, putUrl, headers, expiresAt }                │
  │  (或后端非 S3/本地盘时返回 mode: "proxy")                                 │
  │                                       │                                  │
  │ 2. PUT putUrl (携带 Content-Length / Content-Type / 原始字节)             │
  │─────────────────────────────────────────────────────────────────────────▶│
  │◀─────────────────────────────────────────────────────────────────────────│
  │  200 OK (ETag)                                                           │
  │                                       │                                  │
  │ 3. POST /vault/v1/vaults/{id}/assets/commit                              │
  │    { uploadId, sha256 }                                                  │
  │──────────────────────────────────────▶│                                  │
  │                                       │ HeadObject 校验对象存在且 size 匹配│
  │                                       │ 写入 vault_asset_ref / 更新配额   │
  │◀──────────────────────────────────────│                                  │
  │  { assetId, sha256, sizeBytes }                                          │
```

### 3.2 关键边界与防错设计

1. **同库去重（秒传）**：
   - `presign-upload` 先按 `(vault_id, sha256)` 查询已有已提交对象；若命中，直接返回 `{ mode: "instant", assetId, sha256, sizeBytes }`，客户端跳过上传，直接进行 `PUT /files` 元数据提交。
2. **双模式自动回退（Proxy Fallback）**：
   - 若部署环境使用的是本地磁盘存储（非 S3/OSS）或未开启直传开关（`vault.storage.direct-upload-enabled=false`），`presign-upload` 返回 `{ mode: "proxy", uploadUrl: "/vault/v1/vaults/{id}/assets" }`，客户端无缝回退至现有 multipart 上传接口，**保障私有部署零破坏**。
3. **预签名约束与防滥用**：
   - 预签名 PUT URL 有效期固定 **15 分钟**，且签名头强制绑定 `Content-Length`（精确等于申报的 `sizeBytes`）与 `Content-Type`，防止用户申报 1KB 却上传 10GB。
   - 同一用户同时处于 `pending` 状态的上传记录上限（如 20 条），防刷签名与桶垃圾。
4. **下载直连**：
   - `GET /vault/v1/vaults/{id}/assets/{assetId}` 新增查询参数 `?mode=presign`（或由客户端带 `Accept: application/vnd.v5notes.presign+json`）：
     - S3 后端：校验属主后返回 `{ url, expiresAt, sha256, sizeBytes }`（有效期 5 分钟），客户端直接向 S3 发起 GET（支持 Range 断点续传），下载完成后校验 `sha256` 再落盘。
     - 本地存储后端：继续走后端流式输出。
5. **孤儿对象清理（GC）**：
   - 新增表 `vault_asset_upload_pending (id, vault_id, user_id, config_id, storage_key, sha256, size_bytes, status, expire_time, create_time)`。
   - 定时任务（每小时）：扫描 `status = 'PENDING'` 且 `expire_time < now() - 1h` 的记录，检查是否被 `vault_asset_ref` 引用，未引用则调用 `OssClient.bucketDelete` 删除对象并清理 pending 记录；同时在 OSS 桶上配置未完成分片的 24h Lifecycle 兜底。

### 3.3 历史版本大附件的引用计数

当前 `vault_asset_ref` 以 `file_id` 为主键（每活文件一条引用）。若要同时保留版本历史中的旧附件字节而不被误删：

- 新增或扩展引用表 `vault_asset_object (id, vault_id, sha256, storage_key, config_id, backend, size_bytes, ref_count, create_time)`，唯一键 `(vault_id, sha256)`。
- `vault_file` 活文件与 `vault_file_version` 历史记录均引用 `asset_object_id`；`ref_count` 在文件更新/版本保留期清理（`368730f`）后归零时，才由 GC 任务物理删除 S3 对象。
- 配额统计 `vault_space.used_bytes` 按 `vault_asset_object` 去重后体积 + 文本正文体积汇总，确保同一附件被多篇笔记引用不重复计费。

---

## 4. 轨 B：公开阅读与发布资源的对象存储与 CDN 分发

### 4.1 表结构演进（`vault_publish_asset`）

当前 `vault_publish_asset` 仅有 `content LONGBLOB`。新增存储指针字段，实现**双写/双读零停机平滑迁移**：

```sql
ALTER TABLE vault_publish_asset
  ADD COLUMN storage_backend VARCHAR(32) NOT NULL DEFAULT 'db' COMMENT 'db | oss',
  ADD COLUMN config_id BIGINT NULL COMMENT 'basics_file_config / oss config id',
  ADD COLUMN storage_key VARCHAR(512) NULL COMMENT 'S3/OSS object key',
  ADD COLUMN visibility_bucket VARCHAR(16) NOT NULL DEFAULT 'private' COMMENT 'public | private',
  ADD COLUMN cdn_url VARCHAR(1024) NULL COMMENT '仅 public 资产可选缓存的 CDN 相对/绝对路径',
  MODIFY COLUMN content LONGBLOB NULL;
```

### 4.2 发布上传链路改造

1. **上传与秒传去重**：
   - 客户端发布前先调用 `POST /vault/v1/publish/assets/presign`（传 `ownerType`, `ownerId`, `relPath`, `contentHash`, `sizeBytes`, `mimeType`）。
   - 服务端按 `(owner_type, owner_id, content_hash)` 查重：已存在直接返回引用（秒传）。
   - 若 OSS 可用：签发短时 PUT URL（写入公开桶或私有桶，取决于目标分享/站点的可见性），客户端直传后调用 `POST /vault/v1/publish/assets/commit` 写入 `vault_publish_asset`（`storage_backend = 'oss'`，`content = NULL`）。
   - 若 OSS 未配置：自动回退到现有上传接口写入 `storage_backend = 'db'`。
2. **可见性切换同步**：
   - 当分享/站点从 `public` 切换为 `unlisted` / `password` / 下线 / 审核驳回时：
     - 将对应公开桶对象迁移至私有桶（或删除公开桶对象并刷新 CDN 缓存），更新 `visibility_bucket = 'private'`、`cdn_url = NULL`。

### 4.3 公开读取与 CDN 分发策略（`VaultPublicReadController`）

`GET /public/v1/assets/{ownerType}/{ownerId}/{contentHash}` 保持对外 URL 契约不变，内部按 `storage_backend` 与站点可见性分流：

| 资产状态 | 响应策略 | 缓存头与安全性 |
|---|---|---|
| `storage_backend = 'oss'` 且 `visibility = 'public'` 且配置了 CDN 域名 | **页面内直接渲染 CDN URL**：`VaultPublicPageVo` / `VaultPublicShareVo` 渲染时直接将图片/音视频链接重写为 `{cdnDomain}/{storageKey}`；访问旧 API 时返回 **302 Redirect** 至 CDN URL | `Cache-Control: public, max-age=31536000, immutable`（因 Key 含 `contentHash`，内容不可变，CDN 命中率接近 100%） |
| `storage_backend = 'oss'` 且 `visibility = 'unlisted' / 'password'` | 校验 `unlockToken` / `accessKey` 后，签发 **5 分钟有效** 的私有桶 `presignGetUrl`，返回 **302 Redirect**（带 `Cache-Control: private, no-store`） | 不经后端转发大文件流，同时防止链接被长期盗链 |
| `storage_backend = 'db'`（存量未迁移或无 OSS 部署） | 保持 `7825754` 的 JDBC `StreamingResponseBody` + `Range` 流式输出 | 100% 向后兼容 |

### 4.4 存量 DB BLOB 离线迁移方案

为已上线的 `vault_publish_asset`（`storage_backend = 'db'`）提供幂等迁移任务（`VaultAdminMaintenanceController` 触发或定时批处理）：

1. 分批查询 `WHERE storage_backend = 'db' AND content IS NOT NULL LIMIT 100`。
2. 流式读取 BLOB → 上传至目标 OSS 桶（按 `contentHash` 校验完整性）→ 事务更新 `storage_backend = 'oss'`, `storage_key`, `config_id`，**第一阶段先保留 `content`**。
3. 观察双读验证期（如 7 天）确认 OSS 读取零 404 后，执行第二阶段清理脚本将 `storage_backend = 'oss'` 行的 `content` 置 `NULL`，并按需回收数据库表空间。

---

## 5. 客户端适配与运维配置

### 5.1 客户端（`v5notes-vault-client`）

- **Tauri HTTP 直传**：
  - 优先在 Tauri Rust 侧（复用 `Cargo.toml` 已有 `reqwest` + `stream`）提供 `vault_http_put_file(url, file_path, headers)` 与 `vault_http_download_file(url, dest_path, expected_sha256)`，避免 WebView CORS 限制和大文件内存拷贝。
  - 同时保留浏览器/开发环境的 `fetch` 回退（需 OSS 桶配置 CORS 允许 `PUT`/`GET` 及 `ETag` 暴露头）。
- **重试与断点**：
  - 直传遇到 403（预签名过期）时自动重新申请 `presign-upload` 并重试一次；网络中断进入现有 `retryQueue.ts`。
- **与 E2E 加密协同**：
  - 若库开启 `e2ee_v1`，客户端先调用 Rust 流式加密到临时密文文件，再对密文文件计算 `sha256` 与 `sizeBytes`，走完全相同的 `presign-upload → PUT → commit` 流程。

### 5.2 服务端配置项

在 `note-vault-sync` 配置中新增 `vault.storage.*` 参数组：

- `direct-upload-enabled`：是否启用预签名直传（默认 `false`，配好桶后开启）。
- `presign-put-expire-seconds`：上传预签名有效期（默认 `900`）。
- `presign-get-expire-seconds`：下载预签名有效期（默认 `300`）。
- `sync-bucket`：Sync 私密附件桶名。
- `publish-private-bucket` / `publish-public-bucket`：发布私密桶与公开桶名。
- `publish-cdn-domain`：公开桶绑定的 CDN 域名（为空则退回直连公开桶域名或 302）。
- `pending-gc-cron`：孤儿对象清理定时表达式（默认每小时执行）。

---

## 6. 分阶段实施路线与验收清单

| 阶段 | 内容 | 预估工作量 |
|---|---|---|
| **O1：Sync 附件预签名直传与下载** | `pending` 表 + `presign-upload` / `commit` / `presign-download` API + Rust 流式 `reqwest` 直传命令 + `proxy` 回退 + 孤儿对象 GC | M |
| **O2：公开资源 OSS 存储与 CDN 分发** | `vault_publish_asset` DDL 扩展 + 发布上传直传/回退 + `VaultPublicReadController` 302 CDN/预签名分流 + 审核下线联动清理 | M |
| **O3：历史版本附件引用计数与存量迁移** | `vault_asset_object` 引用计数接入版本清理任务 + 存量 `vault_publish_asset` BLOB 迁移工具 | S~M |

### 验收标准

1. **Sync 附件直传**：上传 25MB PDF/视频时，业务服务端内存无明显增长、请求不经过 Tomcat multipart 缓冲；他端拉取字节与 `sha256` 完全一致；重复上传相同附件触发秒传（0 字节上传）。
2. **回退兼容**：关闭 `direct-upload-enabled` 或切换本地文件存储配置时，客户端自动走 `proxy` 链路，全部同步与发布用例通过。
3. **公开站与 CDN**：公开站点图片/视频命中 CDN `immutable` 缓存；密码保护/未列出分享必须鉴权后才能获得 5 分钟有效预签名链接；下线/封禁后公网无法继续访问。
4. **孤儿清理**：客户端直传 OSS 后强杀进程不调 `commit`，超过窗口期后 GC 任务自动删除未引用对象，不产生永久存储泄漏。
