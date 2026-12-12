# Cloud 与 Vault 联通（Cloud 作为默认库）设计方案

- **状态**：待实现
- **创建日期**：2026-12-12
- **涉及模块**：`v5notes2`（`note-api`、`note-notes`、`note-vault-sync`、`note-admin`）、`v5notes-clients/v5notes-vault-client`、`v5notes-admin2`

本文档设计将现有 Cloud 笔记空间（`note-notes`）以**默认云端库**的形式接入 Vault 文件级同步体系（`note-vault-sync`）。用户在显式点击「联通」后，Cloud 笔记将计入 Vault 配额并支持双向同步（Cloud 笔记可同步到本地 Vault 目录，在 Vault 中的修改亦可回写至 Cloud）；用户可随时显式「断开联通」并释放对应的 Vault 配额，且不影响 Cloud 原始数据与本机已同步文件。

---

## 1. 背景与目标

当前产品中，Cloud 笔记（`v5notes-client2` + `note-notes`）与 Vault 知识库（`v5notes-vault-client` + `note-vault-sync`）相互隔离，用户只能通过手动导出 Markdown / 解压备份 zip 的方式迁移（见 `v5notes-vault-client/src/backup/copy.ts`）。

本方案希望在**保持双客户端既有数据模型与隔离边界**的前提下，提供可控的官方联通能力：

1. **Cloud 作为 Vault 默认库**：联通后，Cloud 空间在 Vault 同步体系中表现为一个特殊的默认云端库（`source_type = 'cloud_default'`），每用户最多存在一个。
2. **显式生命周期管理**：支持「联通」与「断开联通」两个显式操作；断开后可随时再次重新联通。
3. **统一配额核算**：联通后，Cloud 空间占用 Vault 配额（云端库数 `+1`、总存储容量、笔记总篇数）；断开后立即释放对应的 Vault 配额。
4. **双向实时同步**：
   - Cloud 侧的新增、编辑、改名、移目录、删入回收站、从回收站恢复，均实时投影到 Vault 同步流，Vault 客户端下次 `pull` 即可同步到本地。
   - Vault 客户端中对 Markdown 笔记的新增、修改、重命名/移动、删除，均回写至 Cloud 对应的目录与笔记表，Cloud 客户端立即可见。

---

## 2. 核心设计决策与业务边界

| 决策项 | 既定方案 | 说明 |
| --- | --- | --- |
| 存储与同步形态 | **专用桥接 `vault_space` + 映射表 + 双向事件桥接** | 复用现有 `/vault/v1` 增量游标、`rev` 乐观锁与冲突副本机制，客户端同步引擎几乎零协议改动。 |
| 断开联通语义 | **清理 Vault 投影并释放配额；保留 Cloud 原始数据与本机文件；允许重新联通** | `note_notes` / `note_directory` / `note_revision` 原样保留；本机已同步的 Vault 转为纯本地库，不删除磁盘文件；后续可再次点击联通重新投影。 |
| 联通后 Cloud 写入触达 Vault 配额上限 | **默认采用：拦截 Cloud 写入（严格统一配额）** | 保证 Cloud 与 Vault 始终强一致、不出现静默失步。*(注：若实施前确认改为“允许 Cloud 写入但暂停同步到 Vault”，则需额外引入失步标记与待补偿队列，参见 §7.2 权衡说明。)* |
| 非 Markdown 文件同步边界 | **仅 `.md` 笔记双向回写 Cloud** | `.v5notes/` 配置、本地二进制附件（`asset`）、`.mind` 等文件仅保留在 Vault 同步空间内供 Vault 多端同步，不写入 `note_notes`。 |
| 删除语义 | **Vault 删除 → 移入 Cloud 回收站** | 避免误删导致 Cloud 数据永久丢失；Cloud 移入回收站 → Vault 写 tombstone（`deleted = 1`）。 |

---

## 3. 总体架构与模块解耦

### 3.1 架构视图

```mermaid
flowchart LR
  subgraph Cloud["Cloud 侧 (note-notes)"]
    ND["note_directory / note_notes"]
    NR["note_revision / note_trash"]
  end

  subgraph Contract["桥接契约层 (note-api)"]
    GW["CloudBridgeGateway / 事件 DTO"]
    CTX["CloudBridgeSyncContext (ThreadLocal 防回环)"]
  end

  subgraph Vault["Vault 侧 (note-vault-sync)"]
    VS["vault_space (source_type = cloud_default)"]
    MAP["vault_cloud_note_map 映射表"]
    VF["vault_file / vault_change / vault_file_version"]
  end

  VC["v5notes-vault-client (SyncEngine)"]

  ND <--> GW
  NR <--> GW
  GW <--> CTX
  CTX <--> MAP
  MAP <--> VF
  VS --- VF
  VF <-->|现有 /vault/v1 同步协议| VC
```

### 3.2 模块依赖解耦

`note-notes` 与 `note-vault-sync` 均被 `note-admin` 聚合，且共同依赖 `note-api`，二者之间**不新增直接 Maven 依赖**：

- **`note-api` 新增契约**：
  - `CloudBridgeCloudPort`（由 `note-notes` 实现）：提供给 `note-vault-sync` 调用，用于查询用户 Cloud 笔记统计与全量快照、以及将 Vault 侧的笔记变更回写到 `note_directory` / `note_notes` / `note_revision` / `note_trash`。
  - `CloudBridgeVaultPort`（由 `note-vault-sync` 实现）：提供给 `note-notes` 调用，用于检查用户是否已联通、校验 Vault 写入配额、以及将 Cloud 侧的笔记/目录/回收站变更投影到 `vault_file` + `vault_change`。
  - `CloudBridgeSyncContext`：基于 `ThreadLocal<Boolean>` 的防回环上下文，桥接写操作统一包裹在 `CloudBridgeSyncContext.runBridging(...)` 中执行。

---

## 4. 数据库变更设计（Flyway 迁移）

当前最新迁移版本为 `V46__vault_user_quota_note_limit.sql`，计划新增 `V47__vault_cloud_bridge.sql`（分别提供 `mysql/` 与 `postgresql/` 版本）。

### 4.1 扩展 `vault_space` 表

```sql
ALTER TABLE vault_space
  ADD COLUMN source_type VARCHAR(32) NOT NULL DEFAULT 'standard' COMMENT '空间来源：standard=普通库, cloud_default=Cloud默认库';

CREATE INDEX idx_vault_space_user_source ON vault_space (user_id, source_type, del_flag);
```

- 业务层在用户级分布式锁 `vault:space:create:user:{userId}` 内保证每个用户至多存在 1 条 `del_flag = '0'` 且 `source_type = 'cloud_default'` 的记录。

### 4.2 新增 `vault_cloud_note_map` 映射表

```sql
CREATE TABLE vault_cloud_note_map (
  id                BIGINT       NOT NULL PRIMARY KEY,
  user_id           BIGINT       NOT NULL,
  vault_id          BIGINT       NOT NULL,
  vault_file_id     BIGINT       NOT NULL,
  cloud_note_id     BIGINT       NOT NULL,
  last_synced_hash  VARCHAR(64)  NOT NULL,
  last_synced_path  VARCHAR(512) NOT NULL,
  create_time       DATETIME     NOT NULL,
  update_time       DATETIME     NOT NULL,
  UNIQUE KEY uk_vcnm_vault_cloud (vault_id, cloud_note_id),
  UNIQUE KEY uk_vcnm_vault_file  (vault_id, vault_file_id),
  KEY idx_vcnm_user (user_id)
);
```

- `last_synced_hash` 与 `last_synced_path` 用于幂等短路：当对端内容哈希与规范化路径未发生变化时跳过同步，既防回环也避免产生无意义的 `rev` 递增与 `vault_change` 噪音。

---

## 5. API 接口设计

新增控制器 `VaultCloudBridgeController`（路径前缀 `/vault/v1/cloud-bridge`，`@SaCheckLogin`）。

### 5.1 查询联通状态与配额预检

- **接口**：`GET /vault/v1/cloud-bridge/status`
- **响应（`VaultCloudBridgeStatusVo`）**：
  - `connected: boolean`：当前用户是否已联通。
  - `vaultId: string | null`：已联通时的 `cloud_default` 库 ID。
  - `vaultName: string | null`：默认库名称（默认 `Cloud 默认库`）。
  - `cloudNoteCount: number`：Cloud 当前未删除笔记篇数。
  - `cloudTotalBytes: number`：Cloud 笔记正文 UTF-8 总字节数。
  - `maxNoteBytes: number`：Cloud 单篇最大笔记字节数。
  - `canConnect: boolean`：按当前 Vault 配额是否允许联通。
  - `blockReasonCode: string | null`：不可联通时的错误码（如 `QUOTA_VAULTS_EXCEEDED`、`QUOTA_EXCEEDED`、`QUOTA_NOTES_EXCEEDED`、`FILE_TOO_LARGE`）。
  - `blockReasonMessage: string | null`：面向用户的可读说明。
  - `quota: VaultQuotaVo`：当前用户的 Vault 配额快照。

### 5.2 联通 Cloud 为默认库

- **接口**：`POST /vault/v1/cloud-bridge/connect`
- **请求体（可选）**：`{ "name": "Cloud 默认库" }`（缺省为 `Cloud 默认库`）
- **执行流程**（持有分布式锁 `vault:space:create:user:{userId}` + 事务）：
  1. **幂等检查**：若用户已存在活跃 `cloud_default` 库，直接返回该 `VaultSpaceVo`。
  2. **配额预检**：调用 `IVaultQuotaService.resolveForUser(userId)` 校验：
     - `vaultUsed + 1 <= vaultLimit`
     - `totalVaultUsedBytes + cloudTotalBytes <= quotaBytes`
     - `vaultNoteUsed + cloudNoteCount <= noteLimit`
     - `maxNoteBytes <= maxFileBytes`
  3. **创建默认库并全量投影**：
     - 插入 `vault_space`（`source_type = 'cloud_default'`）。
     - 读取用户全部未删除 `note_directory` 与 `note_notes`，计算规范化路径与重名消歧。
     - 批量写入 `vault_file`、`vault_change(op='upsert', remote_rev=1)`、`vault_file_version`（初始快照）、`vault_cloud_note_map`。
     - 回写 `vault_space.used_bytes`。
  4. **返回**：新创建的 `VaultSpaceVo` 与最新 `VaultQuotaVo`。

### 5.3 断开联通

- **接口**：`POST /vault/v1/cloud-bridge/disconnect`
- **执行流程**（持有用户写锁 + 事务）：
  1. 查找当前用户活跃的 `cloud_default` 库；若不存在，幂等返回成功。
  2. 删除该 `vault_id` 对应的全部 `vault_cloud_note_map` 记录。
  3. 复用 `VaultSyncServiceImpl.deleteVault()` 清理逻辑：
     - 删除 `vault_replica`、`vault_change`、`vault_file_version`。
     - 将 `vault_file` 标记为 tombstone 并置空 `content`，释放所有 `vault_asset_ref` 引用。
     - 将 `vault_space.used_bytes` 置 `0` 并软删除该 `vault_space`（立即释放库数、容量与笔记数配额）。
  4. **绝不修改或删除 `note_notes`、`note_directory`、`note_revision`、`note_trash` 中的任何 Cloud 数据**。

### 5.4 既有接口适配

- `GET /vault/v1/vaults` 返回的 `VaultSpaceVo` 新增字段 `sourceType`（`standard` | `cloud_default`），排序时将 `cloud_default` 置顶。
- `DELETE /vault/v1/vaults/{vaultId}`：若目标为 `cloud_default`，拒绝普通删除并返回明确错误提示，要求通过 `POST /vault/v1/cloud-bridge/disconnect` 断开联通。
- `PATCH /vault/v1/vaults/{vaultId}`：允许用户重命名该默认库在 Vault 侧的显示名称（不影响 `source_type` 与 Cloud 数据）。

---

## 6. 双向同步规则与边界处理

### 6.1 路径与目录树双向映射

| 方向 | 场景 | 映射规则 |
| --- | --- | --- |
| **Cloud → Vault** | 路径拼接 | 沿 `note_directory.pid` 向上拼接父目录名，末端拼接 `note_notes.name + ".md"`（若 `name` 已以 `.md` 结尾则不重复追加）。 |
| **Cloud → Vault** | 非法字符清洗 | 将 `/ \ : * ? " < > \|` 及控制字符替换为 `-`，去除首尾空白与非法点号段，经 `VaultPathRules.normalize()` 校验并生成 `identity_key`（NFC + 大小写折叠）。 |
| **Cloud → Vault** | 同目录重名 / 大小写冲突 | Cloud 允许同目录下存在同名或仅大小写不同的笔记，Vault 要求 `identity_key` 唯一。冲突时确定性追加短标识后缀（如 `笔记 (id末4位).md`），并记录在 `vault_cloud_note_map.last_synced_path`。 |
| **Cloud → Vault** | Cloud 空目录 | Vault 为文件级同步无独立空目录实体，空目录不生成同步项；待该目录下新增笔记时自然在路径中体现。 |
| **Vault → Cloud** | 路径拆解 | 仅对 `file_type = "note"`（`.md`）生效。按 `/` 拆分路径：前缀各段在 `note_directory` 中按 `(user_id, pid, name)` 查找，缺失则自动创建；最后一段去除 `.md` 后缀作为 `note_notes.name`。 |
| **Vault → Cloud** | 非笔记文件 | `.v5notes/*` 配置、图片/PDF 等 `asset`、`.mind` 等非 `.md` 文件仅存于 Vault，不写 `note_notes`。 |

### 6.2 Cloud → Vault 触发点（`note-notes` 写路径）

所有触发点在 `CloudBridgeSyncContext.isBridging() == false` 且用户已联通时生效，并与业务写操作处于同一事务边界（失败回滚，避免双写不一致）：

1. **新增笔记**（`NoteNotesServiceImpl.insertByBo`）：创建 `vault_file` + `vault_change(op='upsert')` + `vault_cloud_note_map`，累加 `vault_space.used_bytes`。
2. **编辑笔记 / 恢复历史版本**（`NoteRevisionServiceImpl.write` / `applyRestore`）：
   - 若 `name` 或 `dirId` 变化导致目标 `path` 改变，先执行 `rename`（写 `vault_change(op='rename')`）。
   - 若正文 `contentHash` 变化，再执行 `upsert`（递增 `rev`、写 `vault_file_version`、写 `vault_change(op='upsert')`、更新 `used_bytes`）。
3. **目录改名或移动**（`NoteDirectoryServiceImpl.updateByBo`）：查询该目录及所有子目录下已映射笔记，批量重算新路径并逐条更新 `vault_file.path` / `identity_key` / `rev` 与 `vault_change(op='rename')`。
4. **删除笔记或目录进回收站**（`NoteTrashServiceImpl.moveNotes` / `moveDirectories`）：将对应 `vault_file` 标记 `deleted = 1`、递增 `rev`、清空 `content`、扣减 `used_bytes`，追加 `vault_change(op='delete')`。
5. **从回收站恢复**（`NoteTrashServiceImpl.restore`）：按恢复后的目录与笔记重新投影为 `upsert`（新建或重建 `vault_file` 与映射记录）。

### 6.3 Vault → Cloud 触发点（`VaultSyncServiceImpl` 写路径）

当目标 `vault_space.source_type == 'cloud_default'`、`file_type == 'note'` 且 `CloudBridgeSyncContext.isBridging() == false` 时：

1. **上传 / 更新笔记**（`putFileInternal`）：
   - 查 `vault_cloud_note_map`：
     - **未映射**：按路径查找/创建 `note_directory`，插入 `note_notes` 并记录初始 `note_revision`，写入映射表。
     - **已映射**：若路径变化则更新 `note_notes.name` / `dir_id`；若正文 `contentHash` 变化则更新 `note_notes.content` / `content_hash` 并追加 `note_revision`。
2. **重命名 / 移动笔记**（`rename`）：通过映射表定位 `cloud_note_id`，按新路径查找/创建目标 `note_directory`，更新 `note_notes.name` 与 `note_notes.dir_id`（不自动删除原空目录，避免误删用户自建分类）。
3. **删除笔记**（`deleteFile`）：通过映射表定位 `cloud_note_id`，调用 `noteTrashService.moveNotes(List.of(cloudNoteId), false)` 移入 Cloud 回收站，并删除对应映射记录。

### 6.4 并发冲突与图片/附件差异

- **并发冲突**：
  - Cloud 侧修改会获取 `vault_space` 行锁并递增 `vault_file.rev`。
  - 若 Vault 客户端离线编辑了同一篇笔记，推送时携带旧 `baseRev`，服务端返回 `409 CONFLICT_REV`，Vault 客户端自动走现有冲突副本流程（本地保留冲突副本并拉取云端最新版本），不会静默覆盖。
- **图片与附件**：
  - Cloud 笔记中的图片为外链 URL，同步到 Vault 后 Markdown 可直接预览。
  - Vault 中新插入的本地相对路径图片（如 `assets/img.png`）会作为 `vault_asset` 在 Vault 多端正常同步，但 Cloud 客户端无法直接解析相对路径图片；需在前端 UI 明确提示该差异（二期可评估在回写 Cloud 时自动转存或生成可访问链接）。

---

## 7. 配额统一策略

### 7.1 联通时的配额合并

由于 `cloud_default` 是一条标准的 `vault_space` 记录，现有配额统计链路天然覆盖：

- `VaultSyncServiceImpl.buildQuota(userId)`：自动把 `cloud_default` 计入 `vaultUsed`（+1）、`usedBytes`（所有笔记及 Vault 侧附件之和）、`noteUsed`（所有 live `note` 之和）。
- `VaultSyncServiceImpl.createVaultInternal(userId, ...)`：新建普通云端库时，`vaultUsed` 已包含 `cloud_default`。
- `VaultSyncServiceImpl.lockUserSpacesForWrite(userId, ...)`：任一 Vault 写入时，总容量与总笔记数均包含 `cloud_default`。

### 7.2 联通期间 Cloud 写入触达 Vault 配额的处理策略

- **默认策略（严格统一配额）**：
  - 联通状态下，Cloud 侧新增/修改/恢复笔记前，经 `CloudBridgeVaultPort.assertCanWrite(userId, deltaBytes, isNewNote)` 校验 Vault 配额（与 `ClientTrialService` 叠加校验）。
  - 若超过 Vault 的 `quotaBytes`、`noteLimit` 或 `maxFileBytes`，**直接拦截该次 Cloud 写入**并返回清晰提示（如“已达 Vault 同步配额上限，请清理空间、升级套餐或断开 Cloud 联通”）。
  - **优点**：Cloud 与 Vault 始终 100% 一致，不会产生“Cloud 写进去了但 Vault 拉不到”的隐性分叉与后续难以调和的冲突。
- **备选权衡（暂停同步模式，暂不采用）**：
  - 若允许 Cloud 写入但暂停同步到 Vault，需要引入 `bridge_status = 'paused_over_quota'` 状态机、待补偿脏记录队列、以及释放空间后的全量/增量追平任务，复杂度显著增加且用户容易误以为已同步。如后续业务确有强需求，再作为单独迭代扩展。

---

## 8. 客户端与管理后台交互设计

### 8.1 `v5notes-vault-client`

1. **API 与类型扩展（`src/sync/api.ts`、`src/sync/types.ts`）**
   - `VaultSpaceSummary` 增加 `sourceType?: 'standard' | 'cloud_default'`。
   - 新增 `getCloudBridgeStatus()`、`connectCloudBridge(name?)`、`disconnectCloudBridge()`。
2. **云端库列表与拉取（`AccountPanel.vue`、`CloudPullDialog.vue`、`CloudBindDialog.vue`）**
   - `cloud_default` 库在云端库列表中置顶显示并标注 **`Cloud 默认库`** 徽标。
   - 隐藏普通“删除云端库”按钮，替换为**「断开联通」**操作。
   - 联通后可直接通过现有 `pullCloudVault` 拉取到本地文件夹，或绑定已有本地库。
   - 若本机某本地库正绑定在 `cloud_default` 上，断开联通后自动清除该本地库的云端绑定元数据并提示“已断开 Cloud 联通，本地文件已保留”。
3. **Cloud 联通卡片（升级 `SettingsView.vue` 与 `src/backup/copy.ts`）**
   - 在**全局设置 → 账户/同步区**提供「Cloud 默认库联通」卡片，同时更新原「库设置 → 备份与迁移 → Cloud ↔ Vault 迁移」文案（从“默认不通、只能手动导出”升级为展示当前联通状态与快捷跳转，保留手动 zip 导出作为离线兜底说明）。
   - **未联通态**：展示 Cloud 笔记数与预计占用容量、以及“将占用 1 个云端库配额与对应存储/笔记数配额”的提示 → 点击「联通 Cloud」→ 二次确认弹窗展示配额前后对比（超额时禁用确认并展示原因）。
   - **已联通态**：展示已联通状态、当前占用容量与笔记数、快捷按钮（「拉取到本地」或「打开本地库」）以及「断开联通」危险按钮（二次确认明确说明保留 Cloud 原始数据与本地文件、释放 Vault 配额）。

### 8.2 `v5notes-admin2`

- `VaultAdminMapper` 现有按 `vault_space` 聚合的配额统计无需改动。
- 云端库管理列表新增 `sourceType` 展示列/标签（`Cloud 默认库` / `普通库`），并在后台删除云端库时对 `cloud_default` 给予额外提示或走断开联通逻辑。

---

## 9. 分阶段实施计划与验收清单

### 实施阶段（待启动）

1. **Phase 1 — 数据层与契约**：编写 `V47__vault_cloud_bridge.sql`（MySQL & PostgreSQL），在 `note-api` 定义 `CloudBridgeCloudPort`、`CloudBridgeVaultPort`、`CloudBridgeSyncContext`。
2. **Phase 2 — 联通 / 断开 / 配额预检**：实现 `/vault/v1/cloud-bridge/{status,connect,disconnect}`、路径清洗与重名消歧、初始全量投影、`deleteVault` 防护及单元测试。
3. **Phase 3 — 双向实时桥接**：接入 `note-notes`（笔记/目录/版本/回收站）与 `VaultSyncServiceImpl` 的双向事件同步、防回环与配额拦截，补齐集成测试。
4. **Phase 4 — 前端与管理后台联调**：更新 `v5notes-vault-client` 与 `v5notes-admin2` 界面、状态提示与端到端联调。

### 核心验收用例

- [ ] 未联通时，`GET /vault/v1/cloud-bridge/status` 准确返回 Cloud 笔记篇数、字节数与配额预检结果。
- [ ] 配额不足（库数满 / 容量不足 / 笔记数超限 / 单篇超限）时，联通被拦截且不残留脏 `vault_space`。
- [ ] 联通成功后，`GET /vault/v1/vaults` 置顶返回 `Cloud 默认库`，`GET /vault/v1/quota` 中 `vaultUsed`、`usedBytes`、`noteUsed` 同步增加。
- [ ] Vault 客户端拉取 `Cloud 默认库` 后，本地目录结构与 Markdown 内容与 Cloud 一致（含重名消歧用例）。
- [ ] 在 Vault 客户端新增/编辑/重命名/移动/删除笔记并同步后，Cloud 客户端实时反映对应变更（删除进入 Cloud 回收站）。
- [ ] 在 Cloud 客户端新增/编辑/改目录/删入回收站/回收站恢复后，Vault 客户端下次 pull 准确同步，且不触发回环死循环。
- [ ] 联通期间触发 Vault 配额上限时，Cloud 与 Vault 写入均被一致拦截。
- [ ] 断开联通后，Vault 配额立即释放，Cloud 原始笔记与本机已同步文件均完好保留；再次点击联通可正常重新同步。
