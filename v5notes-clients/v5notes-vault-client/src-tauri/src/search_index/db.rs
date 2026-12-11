use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use rusqlite::types::Value;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use walkdir::WalkDir;

use super::parser::{
    count_term_matches, create_snippet, display_title_of, extension_of, extract_attachment_refs,
    extract_markdown_headings, identity_key_of, matches_all_terms, normalize_rel_path,
    parent_path_of,
};

const SCHEMA_VERSION: &str = "1";
const INDEX_REL_FILE: &str = ".v5notes/index.sqlite";

const SKIP_DIRS: &[&str] = &[".v5notes", ".git", "node_modules", "attachments", "附件"];
const SKIP_FILES: &[&str] = &[".DS_Store", "Thumbs.db"];

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncIndexStats {
    pub scanned: usize,
    pub updated: usize,
    pub removed: usize,
    pub total_docs: usize,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPathsStats {
    pub updated: usize,
    pub removed: usize,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStats {
    pub doc_count: usize,
    pub heading_count: usize,
    pub attachment_ref_count: usize,
    pub db_size_bytes: u64,
    pub last_sync_ms: Option<i64>,
    pub ready: bool,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSearchQueryParams {
    pub terms: Vec<String>,
    pub clean_query: String,
    #[serde(default)]
    pub ext_filter: String,
    #[serde(default)]
    pub in_title: bool,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default = "default_limit")]
    pub limit: usize,
    #[serde(default)]
    pub is_active_vault: bool,
}

fn default_limit() -> usize {
    120
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedNoteHit {
    pub vault_root_path: String,
    pub path: String,
    pub identity_key: String,
    pub title: String,
    pub ext: String,
    pub snippet: String,
    pub score: i64,
    pub match_count: usize,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedHeadingHit {
    pub vault_root_path: String,
    pub path: String,
    pub identity_key: String,
    pub note_title: String,
    pub level: u8,
    pub text: String,
    pub line: u32,
    pub score: i64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultQueryResult {
    pub note_hits: Vec<IndexedNoteHit>,
    pub heading_hits: Vec<IndexedHeadingHit>,
    pub doc_count: usize,
}

pub fn index_db_path(root_path: &Path) -> PathBuf {
    root_path.join(INDEX_REL_FILE)
}

fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn file_mtime_ms(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn remove_index_files(db_path: &Path) {
    let _ = fs::remove_file(db_path);
    if let Some(name) = db_path.file_name().and_then(|s| s.to_str()) {
        if let Some(parent) = db_path.parent() {
            let _ = fs::remove_file(parent.join(format!("{name}-wal")));
            let _ = fs::remove_file(parent.join(format!("{name}-shm")));
        }
    }
}

fn apply_pragmas(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA temp_store = MEMORY;
         PRAGMA busy_timeout = 3000;",
    )
    .map_err(|e| format!("设置 SQLite PRAGMA 失败: {e}"))
}

fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS index_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS docs (
            identity_key TEXT PRIMARY KEY,
            path TEXT NOT NULL,
            title TEXT NOT NULL,
            ext TEXT NOT NULL,
            parent_path TEXT NOT NULL,
            mtime_ms INTEGER NOT NULL,
            size_bytes INTEGER NOT NULL,
            body TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_docs_ext ON docs(ext);
        CREATE INDEX IF NOT EXISTS idx_docs_parent ON docs(parent_path);

        CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
            title,
            path,
            body,
            content='docs',
            content_rowid='rowid',
            tokenize='trigram'
        );

        CREATE TRIGGER IF NOT EXISTS docs_ai AFTER INSERT ON docs BEGIN
            INSERT INTO docs_fts(rowid, title, path, body)
            VALUES (new.rowid, new.title, new.path, new.body);
        END;

        CREATE TRIGGER IF NOT EXISTS docs_ad AFTER DELETE ON docs BEGIN
            INSERT INTO docs_fts(docs_fts, rowid, title, path, body)
            VALUES ('delete', old.rowid, old.title, old.path, old.body);
        END;

        CREATE TRIGGER IF NOT EXISTS docs_au AFTER UPDATE ON docs BEGIN
            INSERT INTO docs_fts(docs_fts, rowid, title, path, body)
            VALUES ('delete', old.rowid, old.title, old.path, old.body);
            INSERT INTO docs_fts(rowid, title, path, body)
            VALUES (new.rowid, new.title, new.path, new.body);
        END;

        CREATE TABLE IF NOT EXISTS doc_headings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            identity_key TEXT NOT NULL REFERENCES docs(identity_key) ON DELETE CASCADE,
            level INTEGER NOT NULL,
            text TEXT NOT NULL,
            line_no INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_headings_key ON doc_headings(identity_key);

        CREATE TABLE IF NOT EXISTS doc_attachment_refs (
            identity_key TEXT NOT NULL REFERENCES docs(identity_key) ON DELETE CASCADE,
            attachment_rel TEXT NOT NULL,
            PRIMARY KEY (identity_key, attachment_rel)
        );
        CREATE INDEX IF NOT EXISTS idx_att_refs_rel ON doc_attachment_refs(attachment_rel);",
    )
    .map_err(|e| format!("初始化索引表结构失败: {e}"))?;

    conn.execute(
        "INSERT OR REPLACE INTO index_meta(key, value) VALUES ('schema_version', ?1)",
        params![SCHEMA_VERSION],
    )
    .map_err(|e| format!("写入 schema_version 失败: {e}"))?;
    Ok(())
}

fn verify_existing_db(conn: &Connection) -> bool {
    let quick_ok: Result<String, _> = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0));
    if quick_ok.as_deref() != Ok("ok") {
        return false;
    }
    let version: Result<Option<String>, _> = conn
        .query_row(
            "SELECT value FROM index_meta WHERE key = 'schema_version'",
            [],
            |r| r.get(0),
        )
        .optional();
    matches!(version, Ok(Some(ref v)) if v == SCHEMA_VERSION)
}

/// Open `<vault>/.v5notes/index.sqlite`. Automatically removes and recreates on corruption or schema mismatch.
pub fn open_or_recreate_index(root_path: &Path) -> Result<Connection, String> {
    let db_path = index_db_path(root_path);
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建 .v5notes 目录失败: {e}"))?;
    }

    let existed = db_path.exists();
    if existed {
        if let Ok(conn) = Connection::open(&db_path) {
            if apply_pragmas(&conn).is_ok() && verify_existing_db(&conn) {
                return Ok(conn);
            }
            drop(conn);
        }
        // Corrupted or outdated schema: wipe and rebuild cleanly.
        remove_index_files(&db_path);
    }

    let conn = Connection::open(&db_path).map_err(|e| format!("打开索引数据库失败: {e}"))?;
    apply_pragmas(&conn)?;
    init_schema(&conn)?;
    Ok(conn)
}

pub fn recreate_index(root_path: &Path) -> Result<Connection, String> {
    let db_path = index_db_path(root_path);
    remove_index_files(&db_path);
    open_or_recreate_index(root_path)
}

fn normalize_extensions(extensions: &[String]) -> Vec<String> {
    if extensions.is_empty() {
        return vec![".md".to_string()];
    }
    extensions
        .iter()
        .map(|ext| {
            let trimmed = ext.trim().to_ascii_lowercase();
            if trimmed.starts_with('.') {
                trimmed
            } else {
                format!(".{trimmed}")
            }
        })
        .collect()
}

fn is_indexed_extension(rel: &str, normalized_exts: &[String]) -> bool {
    let ext = extension_of(rel);
    !ext.is_empty() && normalized_exts.iter().any(|allowed| allowed == &ext)
}

fn is_temp_file(name: &str) -> bool {
    name.ends_with(".tmp") || name.contains(".tmp-")
}

fn upsert_single_doc(
    tx: &rusqlite::Transaction<'_>,
    rel_path: &str,
    abs_path: &Path,
    meta: &fs::Metadata,
    normalized_exts: &[String],
    now_ms: i64,
) -> Result<bool, String> {
    let body = match fs::read_to_string(abs_path) {
        Ok(text) => text,
        Err(_) => return Ok(false), // Skip unreadable / non-UTF-8 files gracefully.
    };
    let display_path = normalize_rel_path(rel_path);
    let id_key = identity_key_of(&display_path);
    let title = display_title_of(&display_path, normalized_exts);
    let ext = extension_of(&display_path);
    let parent = parent_path_of(&display_path);
    let mtime_ms = file_mtime_ms(meta);
    let size_bytes = meta.len() as i64;

    tx.execute(
        "INSERT INTO docs (identity_key, path, title, ext, parent_path, mtime_ms, size_bytes, body, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(identity_key) DO UPDATE SET
           path = excluded.path,
           title = excluded.title,
           ext = excluded.ext,
           parent_path = excluded.parent_path,
           mtime_ms = excluded.mtime_ms,
           size_bytes = excluded.size_bytes,
           body = excluded.body,
           updated_at = excluded.updated_at",
        params![
            id_key,
            display_path,
            title,
            ext,
            parent,
            mtime_ms,
            size_bytes,
            body,
            now_ms
        ],
    )
    .map_err(|e| format!("写入文档索引失败 ({display_path}): {e}"))?;

    tx.execute(
        "DELETE FROM doc_headings WHERE identity_key = ?1",
        params![id_key],
    )
    .map_err(|e| format!("清理旧标题索引失败: {e}"))?;

    if ext == ".md" {
        let headings = extract_markdown_headings(&body);
        if !headings.is_empty() {
            let mut stmt = tx
                .prepare_cached(
                    "INSERT INTO doc_headings (identity_key, level, text, line_no) VALUES (?1, ?2, ?3, ?4)",
                )
                .map_err(|e| format!("准备标题写入语句失败: {e}"))?;
            for h in headings {
                stmt.execute(params![id_key, h.level as i64, h.text, h.line as i64])
                    .map_err(|e| format!("写入标题索引失败: {e}"))?;
            }
        }
    }

    tx.execute(
        "DELETE FROM doc_attachment_refs WHERE identity_key = ?1",
        params![id_key],
    )
    .map_err(|e| format!("清理旧附件引用失败: {e}"))?;

    let refs = extract_attachment_refs(&body);
    if !refs.is_empty() {
        let mut stmt = tx
            .prepare_cached(
                "INSERT OR IGNORE INTO doc_attachment_refs (identity_key, attachment_rel) VALUES (?1, ?2)",
            )
            .map_err(|e| format!("准备附件引用语句失败: {e}"))?;
        for att in refs {
            stmt.execute(params![id_key, att])
                .map_err(|e| format!("写入附件引用失败: {e}"))?;
        }
    }

    Ok(true)
}

/// Walk the vault and incrementally reconcile `index.sqlite` using `(mtime_ms, size_bytes)`.
pub fn sync_vault_index(
    conn: &mut Connection,
    root_path: &Path,
    extensions: &[String],
) -> Result<SyncIndexStats, String> {
    let started = Instant::now();
    let normalized_exts = normalize_extensions(extensions);

    let mut existing: HashMap<String, (i64, i64)> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT identity_key, mtime_ms, size_bytes FROM docs")
            .map_err(|e| format!("读取已有索引状态失败: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    (row.get::<_, i64>(1)?, row.get::<_, i64>(2)?),
                ))
            })
            .map_err(|e| format!("查询已有索引状态失败: {e}"))?;
        for row in rows.flatten() {
            existing.insert(row.0, row.1);
        }
    }

    let mut seen_keys: HashSet<String> = HashSet::new();
    let mut to_upsert: Vec<(String, PathBuf, fs::Metadata)> = Vec::new();
    let mut scanned = 0usize;

    let walker = WalkDir::new(root_path).follow_links(false).into_iter();
    for entry_res in walker.filter_entry(|entry| {
        if entry.depth() == 0 {
            return true;
        }
        let name = entry.file_name().to_string_lossy();
        if entry.file_type().is_symlink() {
            return false;
        }
        if entry.file_type().is_dir() {
            if entry.depth() == 1
                && SKIP_DIRS
                    .iter()
                    .any(|skip| skip.eq_ignore_ascii_case(&name))
            {
                return false;
            }
            if name == ".git" || name == "node_modules" {
                return false;
            }
            return true;
        }
        !SKIP_FILES.contains(&name.as_ref()) && !is_temp_file(&name)
    }) {
        let Ok(entry) = entry_res else {
            continue;
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(rel_os) = entry.path().strip_prefix(root_path) else {
            continue;
        };
        let rel = normalize_rel_path(&rel_os.to_string_lossy());
        if !is_indexed_extension(&rel, &normalized_exts) {
            continue;
        }
        scanned += 1;
        let id_key = identity_key_of(&rel);
        seen_keys.insert(id_key.clone());

        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let mtime = file_mtime_ms(&meta);
        let size = meta.len() as i64;
        if let Some(&(prev_mtime, prev_size)) = existing.get(&id_key) {
            if prev_mtime == mtime && prev_size == size {
                continue;
            }
        }
        to_upsert.push((rel, entry.into_path(), meta));
    }

    let to_remove: Vec<String> = existing
        .keys()
        .filter(|k| !seen_keys.contains(*k))
        .cloned()
        .collect();

    let now_ms = now_epoch_ms();
    let mut updated = 0usize;
    let removed = to_remove.len();

    let tx = conn
        .transaction()
        .map_err(|e| format!("开启索引同步事务失败: {e}"))?;

    for (rel, abs_path, meta) in &to_upsert {
        if upsert_single_doc(&tx, rel, abs_path, meta, &normalized_exts, now_ms)? {
            updated += 1;
        }
    }

    if !to_remove.is_empty() {
        let mut del_stmt = tx
            .prepare_cached("DELETE FROM docs WHERE identity_key = ?1")
            .map_err(|e| format!("准备删除过期索引语句失败: {e}"))?;
        for key in &to_remove {
            del_stmt
                .execute(params![key])
                .map_err(|e| format!("删除过期索引失败: {e}"))?;
        }
    }

    tx.execute(
        "INSERT OR REPLACE INTO index_meta(key, value) VALUES ('last_sync_ms', ?1)",
        params![now_ms.to_string()],
    )
    .map_err(|e| format!("更新同步时间戳失败: {e}"))?;

    tx.commit().map_err(|e| format!("提交索引同步事务失败: {e}"))?;

    let total_docs: usize = conn
        .query_row("SELECT COUNT(*) FROM docs", [], |row| row.get::<_, i64>(0))
        .unwrap_or(0) as usize;

    Ok(SyncIndexStats {
        scanned,
        updated,
        removed,
        total_docs,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

/// Incrementally update or remove specific relative paths inside a vault.
pub fn sync_vault_paths(
    conn: &mut Connection,
    root_path: &Path,
    rel_paths: &[String],
    extensions: &[String],
) -> Result<SyncPathsStats, String> {
    if rel_paths.is_empty() {
        return Ok(SyncPathsStats {
            updated: 0,
            removed: 0,
        });
    }
    let normalized_exts = normalize_extensions(extensions);
    let now_ms = now_epoch_ms();
    let mut updated = 0usize;
    let mut removed = 0usize;

    let tx = conn
        .transaction()
        .map_err(|e| format!("开启增量索引事务失败: {e}"))?;

    for raw_rel in rel_paths {
        let rel = normalize_rel_path(raw_rel);
        if rel.is_empty() || rel.starts_with(".v5notes/") || rel == ".v5notes" {
            continue;
        }
        let id_key = identity_key_of(&rel);
        let abs_path = root_path.join(&rel);
        let meta = fs::symlink_metadata(&abs_path).ok();
        let is_valid_file = meta
            .as_ref()
            .map(|m| m.is_file() && !m.file_type().is_symlink())
            .unwrap_or(false)
            && is_indexed_extension(&rel, &normalized_exts);

        if is_valid_file {
            if let Some(m) = meta {
                if upsert_single_doc(&tx, &rel, &abs_path, &m, &normalized_exts, now_ms)? {
                    updated += 1;
                }
            }
        } else {
            let affected = tx
                .execute(
                    "DELETE FROM docs WHERE identity_key = ?1",
                    params![id_key],
                )
                .map_err(|e| format!("删除单条索引失败: {e}"))?;
            if affected > 0 {
                removed += affected;
            }
        }
    }

    tx.commit().map_err(|e| format!("提交增量索引事务失败: {e}"))?;
    Ok(SyncPathsStats { updated, removed })
}

fn build_fts_match_expr(terms: &[String], in_title: bool) -> Option<String> {
    let trigram_terms: Vec<String> = terms
        .iter()
        .filter(|t| t.chars().count() >= 3)
        .map(|t| format!("\"{}\"", t.replace('"', "\"\"")))
        .collect();
    if trigram_terms.is_empty() {
        return None;
    }
    let parts: Vec<String> = trigram_terms
        .into_iter()
        .map(|quoted| {
            if in_title {
                format!("(title : {quoted} OR path : {quoted})")
            } else {
                quoted
            }
        })
        .collect();
    Some(parts.join(" AND "))
}

pub fn query_vault_index(
    conn: &Connection,
    root_path: &str,
    params: &VaultSearchQueryParams,
) -> Result<VaultQueryResult, String> {
    let doc_count: usize = conn
        .query_row("SELECT COUNT(*) FROM docs", [], |row| row.get::<_, i64>(0))
        .unwrap_or(0) as usize;

    let ext_filter = if params.ext_filter.is_empty() {
        None
    } else {
        let lower = params.ext_filter.to_ascii_lowercase();
        Some(if lower.starts_with('.') {
            lower
        } else {
            format!(".{lower}")
        })
    };

    let candidate_cap = (params.limit.max(50) * 3).min(400) as i64;
    let mut candidates: Vec<(String, String, String, String, String)> = Vec::new();

    if let Some(fts_expr) = build_fts_match_expr(&params.terms, params.in_title) {
        if let Some(ref ext) = ext_filter {
            let mut stmt = conn
                .prepare(
                    "SELECT d.identity_key, d.path, d.title, d.ext, d.body
                     FROM docs_fts f
                     JOIN docs d ON d.rowid = f.rowid
                     WHERE docs_fts MATCH ?1 AND d.ext = ?2
                     ORDER BY bm25(docs_fts, 8.0, 4.0, 1.0)
                     LIMIT ?3",
                )
                .map_err(|e| format!("准备 FTS5 查询失败: {e}"))?;
            let rows = stmt
                .query_map(params![fts_expr, ext, candidate_cap], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                    ))
                })
                .map_err(|e| format!("执行 FTS5 查询失败: {e}"))?;
            for row in rows.flatten() {
                candidates.push(row);
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT d.identity_key, d.path, d.title, d.ext, d.body
                     FROM docs_fts f
                     JOIN docs d ON d.rowid = f.rowid
                     WHERE docs_fts MATCH ?1
                     ORDER BY bm25(docs_fts, 8.0, 4.0, 1.0)
                     LIMIT ?2",
                )
                .map_err(|e| format!("准备 FTS5 查询失败: {e}"))?;
            let rows = stmt
                .query_map(params![fts_expr, candidate_cap], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                    ))
                })
                .map_err(|e| format!("执行 FTS5 查询失败: {e}"))?;
            for row in rows.flatten() {
                candidates.push(row);
            }
        }
    } else if !params.terms.is_empty() {
        // Short 1-2 char terms cannot use trigram FTS5 directly: filter and cap inside SQLite
        // so non-matching note bodies are never materialized into Rust memory.
        let mut sql = String::from(
            "SELECT identity_key, path, title, ext, body FROM docs WHERE 1=1",
        );
        let mut sql_values: Vec<Value> = Vec::new();
        if let Some(ref ext) = ext_filter {
            sql.push_str(" AND ext = ?");
            sql_values.push(Value::Text(ext.clone()));
        }
        for term in &params.terms {
            if params.case_sensitive {
                if params.in_title {
                    sql.push_str(" AND (instr(title, ?) > 0 OR instr(path, ?) > 0)");
                    sql_values.push(Value::Text(term.clone()));
                    sql_values.push(Value::Text(term.clone()));
                } else {
                    sql.push_str(
                        " AND (instr(title, ?) > 0 OR instr(path, ?) > 0 OR instr(body, ?) > 0)",
                    );
                    sql_values.push(Value::Text(term.clone()));
                    sql_values.push(Value::Text(term.clone()));
                    sql_values.push(Value::Text(term.clone()));
                }
            } else if !term
                .chars()
                .any(|c| !c.is_ascii() && (c.is_uppercase() || c.is_lowercase()))
            {
                // SQLite lower() handles ASCII and leaves CJK/symbols untouched.
                let lower_term = term.to_lowercase();
                if params.in_title {
                    sql.push_str(" AND (instr(lower(title), ?) > 0 OR instr(lower(path), ?) > 0)");
                    sql_values.push(Value::Text(lower_term.clone()));
                    sql_values.push(Value::Text(lower_term));
                } else {
                    sql.push_str(
                        " AND (instr(lower(title), ?) > 0 OR instr(lower(path), ?) > 0 OR instr(lower(body), ?) > 0)",
                    );
                    sql_values.push(Value::Text(lower_term.clone()));
                    sql_values.push(Value::Text(lower_term.clone()));
                    sql_values.push(Value::Text(lower_term));
                }
            }
        }
        sql.push_str(" ORDER BY updated_at DESC LIMIT ?");
        sql_values.push(Value::Integer(candidate_cap));

        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("准备短词查询失败: {e}"))?;
        let rows = stmt
            .query_map(params_from_iter(sql_values.iter()), |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                ))
            })
            .map_err(|e| format!("执行短词查询失败: {e}"))?;
        for row in rows.flatten() {
            candidates.push(row);
        }
    } else {
        // Empty terms (e.g., `ext:md` or `vault:foo` filter only)
        let sql = if ext_filter.is_some() {
            "SELECT identity_key, path, title, ext, body FROM docs WHERE ext = ?1 ORDER BY updated_at DESC LIMIT ?2"
        } else {
            "SELECT identity_key, path, title, ext, body FROM docs ORDER BY updated_at DESC LIMIT ?1"
        };
        let mut stmt = conn
            .prepare(sql)
            .map_err(|e| format!("准备过滤查询失败: {e}"))?;
        let collect_row = |row: &rusqlite::Row<'_>| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
            ))
        };
        if let Some(ref ext) = ext_filter {
            let rows = stmt
                .query_map(params![ext, candidate_cap], collect_row)
                .map_err(|e| format!("执行过滤查询失败: {e}"))?;
            for row in rows.flatten() {
                candidates.push(row);
            }
        } else {
            let rows = stmt
                .query_map(params![candidate_cap], collect_row)
                .map_err(|e| format!("执行过滤查询失败: {e}"))?;
            for row in rows.flatten() {
                candidates.push(row);
            }
        }
    }

    let primary_norm = if params.case_sensitive {
        params.clean_query.clone()
    } else {
        params.clean_query.to_lowercase()
    };
    let active_boost: i64 = if params.is_active_vault { 5 } else { 0 };

    let mut note_hits = Vec::new();
    for (id_key, path, title, ext, body) in candidates {
        let title_haystack = format!("{title} {path}");
        let title_matched = matches_all_terms(&title_haystack, &params.terms, params.case_sensitive);
        let full_matched = if params.in_title {
            title_matched
        } else {
            title_matched
                || matches_all_terms(
                    &format!("{title_haystack}\n{body}"),
                    &params.terms,
                    params.case_sensitive,
                )
        };
        if !full_matched {
            continue;
        }

        let title_norm = if params.case_sensitive {
            title.clone()
        } else {
            title.to_lowercase()
        };
        let mut score: i64 = 0;
        if !primary_norm.is_empty() {
            if title_norm == primary_norm {
                score += 100;
            } else if title_norm.starts_with(&primary_norm) {
                score += 65;
            } else if title_norm.contains(&primary_norm) {
                score += 45;
            }
        }
        if title_matched {
            score += 18;
        }
        let body_matches = if params.in_title {
            0
        } else {
            count_term_matches(&body, &params.terms, params.case_sensitive)
        };
        if body_matches > 0 {
            score += 22 + (body_matches.min(6) as i64) * 2;
        }
        score += active_boost;

        let total_matches = if params.terms.is_empty() {
            0
        } else {
            count_term_matches(&title, &params.terms, params.case_sensitive) + body_matches
        };

        note_hits.push(IndexedNoteHit {
            vault_root_path: root_path.to_string(),
            path,
            identity_key: id_key,
            title,
            ext,
            snippet: create_snippet(&body, &params.terms, params.case_sensitive),
            score,
            match_count: total_matches,
        });
    }

    note_hits.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.title.cmp(&b.title)));
    note_hits.truncate(params.limit);

    // Query headings table directly when terms are non-empty and ext filter allows `.md`.
    let mut heading_hits = Vec::new();
    let allows_md = ext_filter.as_deref().map(|e| e == ".md").unwrap_or(true);
    if !params.terms.is_empty() && allows_md {
        let heading_cap = (params.limit.max(50) * 2).min(300) as i64;
        let mut sql = String::from(
            "SELECT h.identity_key, d.path, d.title, h.level, h.text, h.line_no
             FROM doc_headings h
             JOIN docs d ON d.identity_key = h.identity_key
             WHERE 1=1",
        );
        let mut sql_values: Vec<Value> = Vec::new();
        for term in &params.terms {
            if params.case_sensitive {
                sql.push_str(" AND instr(h.text, ?) > 0");
                sql_values.push(Value::Text(term.clone()));
            } else if !term
                .chars()
                .any(|c| !c.is_ascii() && (c.is_uppercase() || c.is_lowercase()))
            {
                sql.push_str(" AND instr(lower(h.text), ?) > 0");
                sql_values.push(Value::Text(term.to_lowercase()));
            }
        }
        sql.push_str(" LIMIT ?");
        sql_values.push(Value::Integer(heading_cap));

        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("查询标题索引失败: {e}"))?;
        let rows = stmt
            .query_map(params_from_iter(sql_values.iter()), |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)? as u8,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)? as u32,
                ))
            })
            .map_err(|e| format!("遍历标题索引失败: {e}"))?;
        for row in rows.flatten() {
            let (id_key, path, note_title, level, text, line) = row;
            if level == 1 && text == note_title {
                continue;
            }
            if !matches_all_terms(&text, &params.terms, params.case_sensitive) {
                continue;
            }
            heading_hits.push(IndexedHeadingHit {
                vault_root_path: root_path.to_string(),
                path,
                identity_key: id_key,
                note_title,
                level,
                text,
                line,
                score: 68 + active_boost,
            });
            if heading_hits.len() >= params.limit {
                break;
            }
        }
    }

    Ok(VaultQueryResult {
        note_hits,
        heading_hits,
        doc_count,
    })
}

pub fn get_attachment_refs(conn: &Connection) -> Result<HashMap<String, Vec<String>>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT r.attachment_rel, d.path
             FROM doc_attachment_refs r
             JOIN docs d ON d.identity_key = r.identity_key
             ORDER BY d.path",
        )
        .map_err(|e| format!("查询附件引用表失败: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| format!("读取附件引用表失败: {e}"))?;
    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    for row in rows.flatten() {
        map.entry(row.0).or_default().push(row.1);
    }
    Ok(map)
}

pub fn get_index_stats(conn: &Connection, root_path: &Path) -> Result<IndexStats, String> {
    let doc_count = conn
        .query_row("SELECT COUNT(*) FROM docs", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0) as usize;
    let heading_count = conn
        .query_row("SELECT COUNT(*) FROM doc_headings", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0) as usize;
    let attachment_ref_count = conn
        .query_row("SELECT COUNT(*) FROM doc_attachment_refs", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap_or(0) as usize;
    let last_sync_ms: Option<i64> = conn
        .query_row(
            "SELECT value FROM index_meta WHERE key = 'last_sync_ms'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
        .and_then(|v| v.parse::<i64>().ok());
    let db_path = index_db_path(root_path);
    let db_size_bytes = fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);

    Ok(IndexStats {
        doc_count,
        heading_count,
        attachment_ref_count,
        db_size_bytes,
        last_sync_ms,
        ready: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup_mem_db() -> Connection {
        let conn = Connection::open_in_memory().expect("open in-memory sqlite");
        init_schema(&conn).expect("init schema");
        conn
    }

    fn seed_doc(conn: &Connection, path: &str, title: &str, body: &str, updated_at: i64) {
        let id_key = identity_key_of(path);
        let ext = extension_of(path);
        let parent = parent_path_of(path);
        conn.execute(
            "INSERT INTO docs (identity_key, path, title, ext, parent_path, mtime_ms, size_bytes, body, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![id_key, path, title, ext, parent, updated_at, body.len() as i64, body, updated_at],
        )
        .expect("insert doc");
        if ext == ".md" {
            for h in extract_markdown_headings(body) {
                conn.execute(
                    "INSERT INTO doc_headings (identity_key, level, text, line_no) VALUES (?1, ?2, ?3, ?4)",
                    params![id_key, h.level as i64, h.text, h.line as i64],
                )
                .expect("insert heading");
            }
        }
    }

    #[test]
    fn short_terms_filter_in_sql_for_cjk_and_ascii_and_headings() {
        let conn = setup_mem_db();
        seed_doc(
            &conn,
            "notes/go-guide.md",
            "Go 语言指南",
            "# Go 语言指南\n## Go 并发模型\n使用 goroutine 和 channel。",
            1000,
        );
        seed_doc(
            &conn,
            "notes/rust.md",
            "Rust 笔记",
            "# Rust 笔记\n## 所有权\n零成本抽象。",
            2000,
        );

        let ascii_res = query_vault_index(
            &conn,
            "/vault",
            &VaultSearchQueryParams {
                terms: vec!["go".to_string()],
                clean_query: "go".to_string(),
                ext_filter: String::new(),
                in_title: false,
                case_sensitive: false,
                limit: 20,
                is_active_vault: true,
            },
        )
        .expect("query ascii short term");
        assert_eq!(ascii_res.note_hits.len(), 1);
        assert_eq!(ascii_res.note_hits[0].path, "notes/go-guide.md");
        assert_eq!(ascii_res.heading_hits.len(), 1);
        assert_eq!(ascii_res.heading_hits[0].text, "Go 并发模型");

        let cjk_res = query_vault_index(
            &conn,
            "/vault",
            &VaultSearchQueryParams {
                terms: vec!["笔".to_string()],
                clean_query: "笔".to_string(),
                ext_filter: String::new(),
                in_title: false,
                case_sensitive: false,
                limit: 20,
                is_active_vault: false,
            },
        )
        .expect("query cjk single char");
        assert_eq!(cjk_res.note_hits.len(), 1);
        assert_eq!(cjk_res.note_hits[0].path, "notes/rust.md");

        let sensitive_miss = query_vault_index(
            &conn,
            "/vault",
            &VaultSearchQueryParams {
                terms: vec!["GO".to_string()],
                clean_query: "GO".to_string(),
                ext_filter: String::new(),
                in_title: false,
                case_sensitive: true,
                limit: 20,
                is_active_vault: false,
            },
        )
        .expect("query case sensitive");
        assert!(sensitive_miss.note_hits.is_empty());
        assert!(sensitive_miss.heading_hits.is_empty());
    }
}
