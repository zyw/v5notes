# Vault 本地全文搜索索引演进（SQLite FTS5）实现设计文档

**状态：** 设计稿（待评审立项）  
**适用范围：** `v5notes-clients/v5notes-vault-client`（Tauri Rust 后端 + 前端 `src/vault/`）  
**关联文档：** [`vault-client-design.md`](./vault-client-design.md)（§6.1、§6.4、§10）

---

## 1. 现状与性能瓶颈

当前 `v5notes-vault-client` 存在两套扫描式搜索实现：

1. **单库搜索**（`src/vault/search.ts`）：每次查询都调用 `vaultFs.listTree()` 枚举全库笔记，并逐个 `readText()` 读取正文到 JS 内存，再执行 `scoreNoteHit()`。
2. **跨库全局搜索**（`src/vault/globalSearch.ts`）：打开全局搜索面板时调用 `buildVaultSnapshot()`，以 16 并发读取所有已注册库中的全部笔记正文、提取全部 Markdown 标题（`extractMarkdownHeadings`）与附件引用（`extractAttachmentReferences`），构造完整的 `VaultSearchSnapshot` 常驻内存，再由 `searchGlobalSnapshots()` 做线性子串扫描。

**大库规模下的实测/理论瓶颈：**

| 库规模（笔记数 / 总文本） | 当前扫描式表现 | 目标索引引擎表现 |
|---|---|---|
| 300 篇 / 3 MB | 首开 ~80ms，查询 ~5ms，可用 | 首开 <10ms，查询 <2ms |
| 3,000 篇 / 40 MB | 首开 1–2s，JS 堆暴涨 >120MB，多库叠加明显卡顿 | 增量同步 <30ms，查询 <10ms，JS 堆增量 <5MB |
| 20,000 篇 / 250 MB | 打开即卡死/掉帧，无法实时输入联想 | 增量同步 <100ms，查询 <25ms，内存占用恒定 |

同时，`docs/vault-client-design.md` §6.1 与 §6.4 已提前冻结：
- 索引文件路径为 `<VaultRoot>/.v5notes/index.sqlite`。
- `.v5notes/index.sqlite`（及其 WAL/SHM 旁路文件）已在 §6.4 硬表中列为**永不同步**，丢失或损坏可全量重建，不影响笔记正文真相。

---

## 2. 技术选型：SQLite FTS5 vs Tantivy

| 评估维度 | **SQLite FTS5（`rusqlite` bundled）** | **Tantivy（`tantivy` + `tantivy-jieba`）** |
|---|---|---|
| 安装包体积增量 | ~1.2 MB（静态编译 SQLite + FTS5） | ~6–10 MB（含分词词典与索引引擎） |
| 磁盘文件形态 | 单文件 `.v5notes/index.sqlite`（+ `-wal`/`-shm`），与 §6.1/§6.4 冻结路径完全一致 | 多 segment 文件目录，需额外在 §6.4 排除目录 |
| 结构化联合查询 | **原生 SQL** 一次完成全文检索 + `ext:` + `in:title` + 标题表 + 附件反向引用 + `mtime` 增量对比 | 擅长纯倒排打分，但目录/附件引用/元数据联合过滤需额外维护侧表 |
| 中文与中英混排 | `trigram` tokenizer 原生支持任意子串（≥3 字符）及精准高亮；1–2 字中文短词通过 CJK bigram 预处理或 `LIKE` 兜底即可完美覆盖 | 需内置 jieba 词典，对生僻词/代码标识符/部分前缀匹配不如 trigram 直观 |
| 增量更新与崩溃恢复 | ACID 事务 + WAL 模式，单文件写入毫秒级提交，崩溃自动回滚不损库 | 需定时 commit/merge segment，高频保存写放大略高 |
| 适用规模上限 | 轻松支撑 **10 万篇笔记 / GB 级文本** 毫秒级检索 | 百万级以上文档更具优势（远超个人桌面库规模） |

**选型结论：** 采用 **SQLite FTS5（`rusqlite` + `bundled` feature）** 作为正式本地索引引擎，并在 Rust 侧封装 `SearchIndexEngine` trait，未来如确需超大规模（>100k 篇）再无痛切换 Tantivy。

---

## 3. 中文与中英混排分词策略

`globalSearch.ts` 的现有查询行为是**子串全匹配**（如搜「同步」、「冲突副本」、「vue」、「FTS5」都能命中任意位置，且支持大小写敏感选项）。为保证升级后**召回率不倒退**，采用「**FTS5 双粒度索引 + 精准二次复核**」方案：

1. **索引分词**：
   - 使用 SQLite 内置 `trigram` tokenizer（SQLite ≥ 3.34 内置，零外部动态库依赖）索引 `title`、`path`、`headings_text`、`body`。
   - 对 1–2 个字符的短词查询（如搜「库」、「AI」）：trigram 索引无法直接走倒排，SQLite 自动回退到同库的 `docs` 表 `INSTR`/`LIKE` 扫描（纯 C 内存页扫描，20k 篇约 15–30ms，远快于 JS 逐文件读盘）。
   - 对 ≥3 个字符的词项（含中文三字及以上、英文词、代码标识符）：直接命中 FTS5 `trigram` 倒排索引，耗时 1–5ms。
2. **大小写敏感与多词 AND**：
   - 多词查询（如 `vault:工作 ext:md 冲突 副本`）先由 FTS5/SQL 召回候选集（Top 300），再在 Rust 侧执行与现有 `globalSearch.ts` 一致的精确词项匹配、BM25 + 标题加权打分与摘要片段（snippet）裁剪，确保排序体验与高亮位置完全一致。

---

## 4. `.v5notes/index.sqlite` 表结构设计

```sql
-- PRAGMA journal_mode = WAL;
-- PRAGMA synchronous = NORMAL;
-- PRAGMA temp_store = MEMORY;

CREATE TABLE IF NOT EXISTS index_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- 存储 schema_version = '1'、doc_kinds_hash（插件注册新文档类型时触发增量重扫）、last_full_scan_ms

CREATE TABLE IF NOT EXISTS docs (
  identity_key TEXT PRIMARY KEY,          -- NFC + case-fold 相对路径（§6.2）
  path         TEXT NOT NULL,             -- 展示相对路径
  title        TEXT NOT NULL,             -- 去掉扩展名的展示标题
  ext          TEXT NOT NULL,             -- '.md', '.mind', ...
  parent_path  TEXT NOT NULL,             -- 父目录相对路径
  mtime_ms     INTEGER NOT NULL,          -- 文件修改时间（用于快速跳过未变文件）
  size_bytes   INTEGER NOT NULL,
  body_hash    TEXT NOT NULL,             -- sha256 或 blake3（仅在 mtime/size 变化时重算）
  body         TEXT NOT NULL,             -- 纯文本内容（供摘要生成与短词回退）
  updated_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_docs_ext ON docs(ext);
CREATE INDEX IF NOT EXISTS idx_docs_parent ON docs(parent_path);

-- FTS5 外部内容表（避免正文在 docs 和 FTS 存两份）
CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
  title,
  path,
  body,
  content='docs',
  content_rowid='rowid',
  tokenize='trigram'
);

-- 标题索引表（直接支撑 GlobalSearch 的 heading tab，无需每次正则重解全文）
CREATE TABLE IF NOT EXISTS doc_headings (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  identity_key TEXT NOT NULL REFERENCES docs(identity_key) ON DELETE CASCADE,
  level        INTEGER NOT NULL,
  text         TEXT NOT NULL,
  line_no      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_headings_key ON doc_headings(identity_key);

-- 附件引用关系表（直接支撑 attachment tab 的 referencedBy 统计与孤儿附件检测）
CREATE TABLE IF NOT EXISTS doc_attachment_refs (
  identity_key   TEXT NOT NULL REFERENCES docs(identity_key) ON DELETE CASCADE,
  attachment_rel TEXT NOT NULL,
  PRIMARY KEY (identity_key, attachment_rel)
);
CREATE INDEX IF NOT EXISTS idx_att_refs_rel ON doc_attachment_refs(attachment_rel);
```

通过 SQLite Triggers（`AFTER INSERT / DELETE / UPDATE ON docs`）自动维护 `docs_fts` 与 `docs` 的严格同步，杜绝索引漂移。

---

## 5. 增量维护与生命周期

### 5.1 触发时机（零感知后台保鲜）

| 事件 | 索引动作 |
|---|---|
| 打开 Vault | 后台异步启动 `vault_search_sync_index(root_path)`：遍历磁盘文件，仅对 `(mtime_ms, size_bytes)` 与 `docs` 表不一致的文件读盘并更新；删除磁盘已不存在的 `identity_key` |
| 编辑器保存 / `vaultFs.writeText` | 直接触发单文件增量更新 `vault_search_upsert_file(root_path, rel_path)`（< 2ms） |
| `watcher.ts` 监听到外部修改 / `SyncEngine` pull 落盘 | 批量防抖（300ms）调用 `vault_search_sync_paths(root_path, changed_paths[])` |
| 重命名 / 删除（含移入 trash） | `vault_search_remove_paths` + `vault_search_upsert_file`（事务原子更新） |
| 损坏 / Schema 升级 | 打开 SQLite 检测到 `PRAGMA quick_check` 失败或 `schema_version` 不匹配时，自动删除 `.v5notes/index.sqlite*` 并后台全量重建，**绝不阻塞打开库** |

### 5.2 Tauri Rust 模块与命令面

在 `v5notes-clients/v5notes-vault-client/src-tauri/` 新增模块 `src/search_index/`（`Cargo.toml` 新增 `rusqlite = { version = "0.32", features = ["bundled"] }`、`walkdir = "2"`）：

- `src-tauri/src/search_index/mod.rs`：按 `root_path` 维护连接池/状态（`HashMap<PathBuf, Mutex<Connection>>`），关闭或切换库时释放句柄（防止 Windows 文件占用锁死目录重命名）。
- `src-tauri/src/search_index/parser.rs`：在 Rust 侧实现与 `globalSearch.ts` 等价的 Markdown 标题提取（跳过围栏代码块）与附件引用提取。
- `src-tauri/src/search_index/query.rs`：FTS5 查询构建、打分与高亮片段裁剪。

暴露的 Tauri Commands：

| Command | 入参 | 返回值 | 用途 |
|---|---|---|---|
| `vault_search_sync_index` | `root_path`, `extensions[]` | `{ scanned, updated, removed, totalDocs, elapsedMs }` | 开库/手动触发的增量校对 |
| `vault_search_sync_paths` | `root_path`, `rel_paths[]`, `extensions[]` | `{ updated, removed }` | Watcher / 保存 / Sync 后的精确增量更新 |
| `vault_search_query` | `root_paths[]`, `query`, `options`（`extFilter`, `inTitle`, `caseSensitive`, `limit`, `activeVaultRoot`） | `{ noteHits[], headingHits[], attachmentRefCounts, elapsedMs }` | 统一服务单库与跨库全文检索 |
| `vault_search_rebuild` | `root_path`, `extensions[]` | `{ totalDocs, elapsedMs }` | 设置页「重建搜索索引」按钮 |
| `vault_search_stats` | `root_path` | `{ docCount, headingCount, dbSizeBytes, lastSyncMs, ready }` | 设置页索引状态展示 |

---

## 6. 前端无缝接入与降级策略

1. **单库搜索（`src/vault/search.ts`）**：
   - `VaultSearch` 接口签名**保持不变**。
   - Tauri 环境下调用 `invoke('vault_search_query', ...)`；非 Tauri（浏览器/Vitest 单元测试）或索引尚未就绪时，自动回退至现有内存扫描逻辑。
2. **跨库全局搜索（`src/vault/globalSearch.ts`）**：
   - **消除全量 `note.body` 驻留内存**：打开全局搜索面板不再调用 `buildVaultSnapshot()` 并发读盘所有 `.md`。
   - 笔记全文、标题与附件被引用数直接由 `vault_search_query` 跨多库（依次查询已注册且存在的 `index.sqlite`）聚合返回。
   - 目录树（`dir`）、库列表（`vault`）、命令与设置（`action`）、回收站（`trash`，按需懒加载）继续走轻量元数据查询，保持 UI 零改动。
3. **Sync 过滤复核**：
   - 确认 `src/sync/exclude.ts` 已排除 `.v5notes/index.sqlite`、`.v5notes/index.sqlite-wal`、`.v5notes/index.sqlite-shm`（防 WAL 旁路文件被误扫进 Sync）。

---

## 7. 实施阶段与验收清单

| 阶段 | 内容 | 预估工作量 |
|---|---|---|
| **S1：Rust SQLite FTS5 核心引擎** | `rusqlite` 集成、`index.sqlite` Schema + Triggers、Markdown 标题/附件解析器、Rust 单元测试（含中文/日文/英文/代码/特殊字符） | M |
| **S2：增量监听与生命周期接入** | 接入开库、`vaultFs` 保存、`watcher.ts`、`SyncEngine` pull 回调、库切换释放句柄、`exclude.ts` 补齐 `-wal/-shm` 规则 | S~M |
| **S3：前端搜索切换与诊断 UI** | `search.ts` 与 `globalSearch.ts` 切换至 `vault_search_query`（保留回退）+ 设置页展示索引状态与「重建索引」按钮 | S |

### 验收标准

1. **性能基准**：生成 10,000 篇中英混排 Markdown 测试库（~80MB）：
   - 首次全量建索引 < 3s，二次开库增量校对 < 80ms。
   - 任意中文/英文/多词/标题查询 P95 耗时 < 25ms。
   - 打开全局搜索面板 JS 堆内存增量 < 10MB。
2. **语义一致**：现有 `src/vault/search.test.ts` 与 `src/vault/globalSearch.test.ts` 全部通过；1–2 字短中文、≥3 字中文、大小写敏感、`ext:`、`in:title`、`vault:` 过滤行为与扫描版一致。
3. **健壮性**：
   - 人为破坏 `.v5notes/index.sqlite` 字节内容后重开库，自动重建并恢复搜索，不崩溃不丢笔记。
   - `.v5notes/index.sqlite*`（含 `-wal`/`-shm`）永不进入 Sync `manifest` 或备份 ZIP。
