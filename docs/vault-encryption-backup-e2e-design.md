# Vault 加密备份 ZIP 与 Sync 端到端加密（E2E）实现设计文档

**状态：** 设计稿（待评审立项）  
**适用范围：** `v5notes-clients/v5notes-vault-client`（含 Tauri Rust 侧）、`v5notes2/note-modules/note-vault-sync`  
**关联文档：** [`vault-client-design.md`](./vault-client-design.md)（§6.4、§6.5、§9.6、§延期 4）、[`vault-oss-direct-cdn-design.md`](./vault-oss-direct-cdn-design.md)

---

## 1. 背景与边界拆分

当前仓库中存在两项独立的安全能力尚未落地，二者解决的问题、威胁模型和工程复杂度完全不同，必须**拆分为两条独立实施轨**：

| 维度 | 轨 A：加密备份 ZIP（本机离线保护） | 轨 B：Sync 端到端加密（E2E，云端零知识） |
|---|---|---|
| 现状 | `src/backup/backupVault.ts` + `zipStore.ts` 生成明文无密码 ZIP | HTTPS 传输 + 服务端明文存储（`vault_file.content` / `vault_asset_ref`） |
| 威胁模型 | 备份包存网盘/U 盘/邮件泄露，防止未授权读取 | 服务端/数据库/对象存储被攻破或运维窥探，确保云端仅存密文 |
| 依赖后端 | 无（纯客户端 + Tauri Rust） | 需扩展 `note-vault-sync` 表结构、协议与客户端 `SyncEngine` |
| 与发布/搜索关系 | 无冲突 | 与官方公开站（Publish 需明文渲染）强约束，云端全文检索不可用 |
| 建议排期 | **先做（工作量 S~M）**，可随时插入迭代 | **独立立项（工作量 L）**，按库 opt-in，与 OSS 直传协同设计 |

全程红线（不可突破）：

1. **备份 ≠ Sync**：加密备份 ZIP 仅用于归档与迁机，绝不替代文件级增量同步。
2. **零口令落云**：备份密码与 E2E 主口令/恢复密钥永不上传服务端，不写入 `.v5notes/vault.json` 同步字段，也不对第三方插件暴露。
3. **不静默降级**：E2E 库在未解锁或密钥不匹配时，必须阻断同步并提示解锁，禁止静默以明文覆盖云端或本地。

---

## 2. 轨 A：加密备份 ZIP 实现方案

### 2.1 现有实现梳理

当前备份链路位于 `v5notes-clients/v5notes-vault-client/src/backup/`：

- `listFiles.ts`：递归枚举库内文件，排除 `.v5notes/trash`、`.v5notes/sync-state.json`、`.v5notes/index.sqlite`、临时文件。
- `backupVault.ts`：`sanitizeVaultJsonForBackup()` 清理 `.v5notes/vault.json` 中的 `binding.lastCursor` 与 `binding.replicaId`，读取所有文件进内存数组，调用 `buildZipStore()` 一次性拼出 `Uint8Array` 后 `writeFile`。
- 现有局限：
  1. 无密码保护，任何解压工具可直接查看全部笔记与附件。
  2. 全量文件字节在 JS 堆内拼接，大库（>500MB 附件）易触发 WebView 内存峰值。
  3. 客户端无内置「从备份包恢复为新库」向导，用户只能手动解压。

### 2.2 格式选型：标准 WinZip AES-256 vs 自定义容器

| 方案 | 优点 | 缺点 |
|---|---|---|
| **方案 1（推荐）：自定义 AEAD 容器 `.v5backup`（或 `.zip.v5enc`）**，内层为标准 ZIP | 1. 认证加密（AES-256-GCM + Argon2id）防篡改；2. 文件名/目录结构一并加密（不泄露标题）；3. Rust 侧分块流式加解密，内存恒定 ~16MB | 需通过 V5Notes Vault 客户端（或官方开源 CLI）解包 |
| **方案 2：标准 WinZip AE-2 (AES-256 ZIP)** | 7-Zip / macOS 第三方工具可直接解压 | 1. ZIP 中央目录的文件名仍是**明文**（会暴露所有笔记标题与目录树）；2. WinZip AE-2 固定使用 PBKDF2-HMAC-SHA1（仅 1000 次迭代），抗离线暴力破解弱于 Argon2id |

**决策建议：** 默认采用 **方案 1（Argon2id + AES-256-GCM 分块流式包裹标准 ZIP）**，扩展名 `.v5backup`；同时保留原有明文 `.zip` 导出选项，并在 UI 清晰标注：

- 「标准 ZIP（明文）」：兼容任意系统解压工具，适合本机归档。
- 「加密备份（`.v5backup`）」：文件名与正文全量加密，需在 V5Notes Vault 中输入密码恢复；密码丢失无法找回。

### 2.3 `.v5backup` 二进制文件格式（v1）

```
+------------------------------------------------------------------+
| Magic (8 bytes): "V5BKUP01"                                      |
+------------------------------------------------------------------+
| Header Length (u32 BE)                                           |
+------------------------------------------------------------------+
| Header JSON (UTF-8, authenticated as AAD for chunk 0..N):        |
| {                                                                |
|   "v": 1,                                                        |
|   "kdf": "argon2id",                                             |
|   "kdfParams": { "m": 65536, "t": 3, "p": 1 },                   |
|   "salt": "<base64 16 bytes>",                                   |
|   "cipher": "aes-256-gcm",                                       |
|   "chunkSize": 1048576,                                          |
|   "noncePrefix": "<base64 8 bytes>",                             |
|   "vaultName": "MyVault",                                        |
|   "createdAt": "2026-12-10T06:00:00Z"                            |
| }                                                                |
+------------------------------------------------------------------+
| Chunk 0: [CiphertextLen (u32 BE)] [Ciphertext + 16B GCM Tag]     |
| Chunk 1: [CiphertextLen (u32 BE)] [Ciphertext + 16B GCM Tag]     |
| ...                                                              |
| Final Chunk (isFinal=1 in nonce/AAD, 防截断攻击)                   |
+------------------------------------------------------------------+
```

安全细节：

- **KDF**：`Argon2id`（`m = 64 MiB`，`t = 3`，`p = 1`，32 字节输出密钥），Rust crate `argon2`。
- **分块加密**：每块最大 1 MiB；每个 chunk 的 12 字节 GCM Nonce = `noncePrefix (8B) || chunkIndex (u32 BE)`；AAD = `Header JSON bytes || chunkIndex (u32 BE) || isFinal (u8)`，防止块重排、删块或尾部截断。
- **内层载荷**：标准 ZIP（Deflate 压缩），写入前对 `.v5notes/vault.json` 执行与 `sanitizeVaultJsonForBackup` 等价的脱敏（清空 `lastCursor` / `replicaId`）。

### 2.4 Tauri Rust 侧命令设计

在 `v5notes-clients/v5notes-vault-client/src-tauri/` 新增模块 `src/backup_crypto.rs`，并在 `Cargo.toml` 引入：`argon2 = "0.5"`、`aes-gcm = "0.10"`、`zeroize = "1"`（复用现有 `zip = "2"`）。

| Tauri Command | 入参 | 返回值 | 说明 |
|---|---|---|---|
| `vault_backup_export_encrypted` | `root_path`, `output_path`, `password`, `rel_paths[]`, `vault_name` | `{ fileCount, rawBytes, encryptedBytes, savedPath }` | 后台线程流式打包 ZIP 并分块加密写入临时文件后原子 rename；通过 Tauri Event `vault-backup-progress` 上报进度；结束后对内存密钥执行 `Zeroize` |
| `vault_backup_inspect` | `archive_path` | `{ format: 'v5backup' \| 'zip', version, vaultName?, createdAt? }` | 读取魔数与明文 Header，校验格式完整性（不需密码） |
| `vault_backup_restore_encrypted` | `archive_path`, `password`, `target_dir` | `{ fileCount, restoredPath }` | 校验目标目录为空（防覆盖现有库）；先解密验证首块 Tag 确认密码正确，再流式解压到临时子目录（防 `..` 路径穿越与 symlink 逃逸），全部校验通过后原子移入目标目录 |

### 2.5 前端 UX 与集成点

- **导出入口**（`SettingsView.vue` → 备份与迁移）：
  - 增加「加密备份（推荐）」开关 + 密码输入框 + 确认密码框 + 密码强度提示。
  - 强提示文案：「加密密码不会上传服务器，也无法通过账号找回，请妥善保管。」
- **恢复入口**（欢迎页「打开已有库」旁 + 设置页「从备份恢复」）：
  - 选择 `.v5backup` 或 `.zip` → 指定新建目标空目录 → 若为 `.v5backup` 弹出密码框 → 恢复完成后自动注册到 `recent-vaults.json` 并可一键打开。
  - 密码错误时返回明确错误码 `BACKUP_WRONG_PASSWORD`，不残留任何半成品文件。

---

## 3. 轨 B：Sync 端到端加密（E2E）实现方案

### 3.1 总体定位与产品取舍

1. **按库 Opt-in**：创建云端同步库或首次开启加密时由用户显式启用（`encryption_mode = 'e2ee_v1'`）；现有明文库保持 `encryption_mode = 'none'`，完全向后兼容。
2. **正文/附件加密，路径策略二选一**：
   - **推荐 Phase B1（实用平衡）**：加密所有笔记正文、配置内容与附件二进制；云端保留 `identity_key` / `path`（或仅存 `path_hmac` + 加密 `encrypted_path`）以复用现有增量 `manifest`、冲突检测和副本管理。
   - **强隐私选项（Phase B2）**：连 `path` 也加密为 `encrypted_path`（AES-256-GCM），服务端仅见 `path_token = HMAC-SHA256(PathKey, identity_key)` 用于精确去重与 `rename` 索引，完全看不到文件名与目录结构。
   - **本文按 Phase B2（路径令牌 + 路径密文 + 内容密文）设计表结构与信封**，避免二次迁移协议；实施时可一次性落地。
3. **明确的功能互斥与边界**：
   - **官方 Publish（公开分享/站点）**：公开阅读页必须由浏览器或服务端渲染明文。因此 E2E 库默认禁用一键发布；若用户显式发布某篇笔记，必须在发布弹窗中明示「发布时将在本机解密并上传该篇的公开明文副本，不影响云端同步密文」，由客户端显式推送明文快照到 `note-vault-publish`。
   - **版本历史**：兼容！`vault_file_version` 同样存储密文信封，客户端拉取历史版本后用本机 Vault Master Key 解密预览、Diff 与还原。
   - **本地搜索**：完全不受影响，因本地磁盘与 `.v5notes/index.sqlite` 均为明文（参见本地搜索索引设计文档）。
   - **管理端运维**：管理后台对 E2E 库仅可见加密状态、文件数、容量、副本数，不可预览正文。

### 3.2 零知识密钥体系

```
用户同步口令 (Sync Passphrase) 或 256-bit 恢复密钥 (Recovery Key, 24词/Base32)
        │
        ▼ Argon2id (m=64MiB, t=3, p=1, vaultSalt)
  KEK (Key Encryption Key, 256-bit)
        │
        ▼ AES-256-GCM Unwrap (服务端存 wrapped_vmk)
  VMK (Vault Master Key, 256-bit, 随机生成，代表该云端库主密钥)
        ├── HKDF-SHA256(VMK, "v5-e2ee-v1:path-mac")  ──▶ PathMacKey  (计算 identity_key HMAC)
        ├── HKDF-SHA256(VMK, "v5-e2ee-v1:path-enc")  ──▶ PathEncKey  (加密展示 path)
        └── HKDF-SHA256(VMK, "v5-e2ee-v1:file-key", fileId || rev || salt) ──▶ FileKey (加密单文件/单附件)
```

设计要点：

1. **双解锁路径（口令 + 恢复密钥）**：
   - 创建 E2E 库时，客户端随机生成 256-bit `VMK` 和 256-bit `RecoveryKey`。
   - 用用户口令派生的 `KEK_pass` 包裹 `VMK` → `wrapped_vmk_passphrase`。
   - 用 `RecoveryKey` 派生的 `KEK_rec` 包裹 `VMK` → `wrapped_vmk_recovery`。
   - 两者与 `kdf_salt`、`kdf_params`、`key_check_mac`（`HMAC(VMK, "v5-e2ee-v1:verify")`）一并存入 `vault_space`。
   - **修改同步口令**：只需用旧口令解出 `VMK`，再用新口令重包 `wrapped_vmk_passphrase`，**无需重加密任何历史文件**。
   - **忘记口令**：可用 `RecoveryKey` 解出 `VMK` 并重设口令；若两者同时丢失，云端数据不可恢复（仅可重置云端库后重新上传本地明文）。
2. **本机密钥缓存**：
   - 解锁后的 `VMK` 经 Tauri 后端写入 `<app_config_dir>/secrets/e2ee-keys.json`（复用 `src-tauri/src/secrets.rs`，Unix `0600` 权限），按 `server + cloudVaultId` 索引。
   - 前端 JS 内存中不长期保留裸 `VMK`，加解密全部通过 Tauri Rust 命令完成，插件体系完全不可触及。

### 3.3 密文信封格式与哈希规则

**1. 文本文件（`note` / `config`）信封**

`vault_file.content`（及 `vault_file_version.content`）存储 JSON 密文信封：

```json
{
  "v": 1,
  "alg": "aes-256-gcm",
  "keyId": "vmk-1",
  "salt": "<base64 16B>",
  "nonce": "<base64 12B>",
  "aad": "<vaultId>:<fileId>:<rev>",
  "ct": "<base64 ciphertext+tag>"
}
```

**2. 二进制附件（`asset`）信封**

与轨 A 共用分块流式 AES-256-GCM（1 MiB/块），头部魔数 `V5E2EE01` + `Header JSON`（含 `keyId`、`salt`、`noncePrefix`、`chunkSize`），再上传至对象存储（参见 [`vault-oss-direct-cdn-design.md`](./vault-oss-direct-cdn-design.md)）。

**3. `contentHash` 规则（防明文指纹泄露）**

- 明文库：`contentHash = sha256(plaintext)`。
- E2E 库：
  - 云端 `content_hash` 存储 **`sha256(ciphertext)`**（用于传输完整性校验与对象寻址）。
  - 同时在密文 Header 或元数据扩展字段中加密存储 `plain_hash`（或客户端在本地 `sync-state.json` 维护 `localPlainHash` + `remoteCipherHash` 映射）。
  - **首次绑定 bootstrap 对比**（§9.3）：客户端下载远端密文并解密后，计算明文 `sha256` 与本地文件对比，相同则采纳基线不出冲突副本，不同则生成冲突副本。

### 3.4 后端表结构与协议扩展（`note-vault-sync`）

**1. `vault_space` 新增字段：**

```sql
ALTER TABLE vault_space
  ADD COLUMN encryption_mode VARCHAR(32) NOT NULL DEFAULT 'none' COMMENT 'none | e2ee_v1',
  ADD COLUMN e2ee_key_version INT NOT NULL DEFAULT 0,
  ADD COLUMN e2ee_kdf_params VARCHAR(255) NULL COMMENT 'JSON: alg/m/t/p/salt',
  ADD COLUMN e2ee_wrapped_vmk_pass TEXT NULL,
  ADD COLUMN e2ee_wrapped_vmk_recovery TEXT NULL,
  ADD COLUMN e2ee_key_check VARCHAR(128) NULL COMMENT 'HMAC verification tag';
```

**2. `vault_file` / `vault_change` / `vault_file_version` 适配：**

- `vault_file` 新增 `encrypted_path TEXT NULL`（`e2ee_v1` 模式下存加密后的展示路径，`path` 字段存脱敏占位符如 `enc:<pathToken前16位>`，`identity_key` 存 `hmac:<pathToken>`）。
- `vault_change` 新增 `encrypted_path TEXT NULL`、`encrypted_from_path TEXT NULL`。
- `vault_file_version` 复用 `content` 存密文信封，`size_bytes` 存密文体积（按实际占用空间计费）。

**3. API 契约增量（向后兼容）：**

| 接口 | 变更说明 |
|---|---|
| `POST /vault/v1/vaults` | 支持可选 `encryptionMode: 'none' \| 'e2ee_v1'` 及初始密钥信封字段 |
| `GET /vault/v1/vaults` | 返回 `encryptionMode`、`e2eeKeyVersion` |
| `GET /vault/v1/vaults/{id}/e2ee/keyring` | 返回 `kdfParams`、`wrappedVmkPass`、`wrappedVmkRecovery`、`keyCheck` |
| `PUT /vault/v1/vaults/{id}/e2ee/passphrase` | 更新 `wrappedVmkPass`（需校验 `e2eeKeyVersion` 乐观锁，防并发覆盖） |
| `PUT /vault/v1/vaults/{id}/files` | E2E 库强制要求 `encryptionEnvelopeVersion=1` 与 `encryptedPath`，否则返回 `400 vault.e2ee.required` |
| `GET /vault/v1/vaults/{id}/manifest` | 返回 `encryptedPath` / `encryptedFromPath` 字段供客户端解密还原展示路径 |

新增错误码（`VaultErrorCodes.java`）：

- `vault.e2ee.required`（400）：向 E2E 库提交了明文请求。
- `vault.e2ee.key_version_mismatch`（409）：客户端本地密钥版本落后，需重新拉取 keyring。

### 3.5 客户端 `SyncEngine` 改造点

1. **加解密适配器层（`src/sync/crypto.ts`）**：
   - 定义统一接口 `SyncPayloadCodec`：
     - `PlainPayloadCodec`（`encryptionMode === 'none'`）：直通明文，零开销。
     - `E2eePayloadCodec`（`encryptionMode === 'e2ee_v1'`）：委托 Tauri Rust 命令（`vault_e2ee_encrypt_text`、`vault_e2ee_decrypt_text`、`vault_e2ee_encrypt_file`、`vault_e2ee_decrypt_file`、`vault_e2ee_path_token`）。
2. **解锁门禁**：
   - `SyncCoordinator` 同步前检查云端库 `encryptionMode`；若为 `e2ee_v1` 且本机 `secrets/e2ee-keys.json` 无对应 `VMK`，同步状态置为 `locked`（UI 显示「需要输入同步口令解锁」），不触发任何 push/pull，且不阻断本地编辑。
3. **明文库升级为 E2E 库的策略**：
   - **禁止原地混存明文与密文**。若用户希望将已有明文云端库切换为 E2E，提供显式向导：「新建加密云端库 → 本地重新绑定并全量加密推送 → 确认无误后删除旧明文云端库」，确保服务端不残留明文历史版本。

---

## 4. 分阶段实施路线与验收清单

### 阶段规划

| 阶段 | 内容 | 预估工作量 | 依赖 |
|---|---|---|---|
| **E1：加密备份 ZIP（导出+恢复）** | Rust `backup_crypto.rs`（`.v5backup` 流式加解密）+ 设置页加密导出 UI + 备份恢复向导 + 单测 | S~M | 无 |
| **E2：E2E 密钥体系与后端协议** | `vault_space`/`vault_file`/`vault_change` DDL 迁移 + keyring API + Rust `e2ee.rs` + `secrets.rs` 集成 | M | 无 |
| **E3：SyncEngine 密文流水线** | `E2eePayloadCodec` 接入 push/pull/rename/tombstone/bootstrap/版本历史 + 解锁 UI + 恢复密钥导出 | M~L | E2 |
| **E4：E2E 大附件直传联调** | 与 OSS 预签名直传对接（先本地加密为临时文件 → 直传 OSS → commit 密文 hash） | S | E3 + OSS 直传 |

### 验收标准

1. **加密备份**：
   - 无密码/错误密码无法解包 `.v5backup`，且不会在目标目录留下残留文件。
   - 篡改密文任意 1 字节或截断尾部，解密立即报认证失败（GCM Tag 校验）。
   - 导出 500MB 含附件库时，WebView 内存增长不超过 50MB。
2. **Sync E2E**：
   - 数据库抽样 `vault_file.content`、`vault_file_version.content`、`vault_file.path` 均不可见任何明文笔记标题或正文。
   - 两台设备使用同一口令解锁后可完成新增、编辑、重命名、删除、冲突副本、版本历史还原全闭环。
   - 修改同步口令后无需重传文件；使用恢复密钥可重设口令并恢复同步。
   - 第三方插件无法通过任何 `@v5notes/vault-plugin-api` 接口读取 `VMK` 或口令。
