pub mod db;
pub mod parser;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use rusqlite::Connection;
use tauri::State;

use db::{
    get_attachment_refs, get_index_stats, open_or_recreate_index, query_vault_index,
    recreate_index, sync_vault_index, sync_vault_paths, IndexStats, IndexedHeadingHit,
    IndexedNoteHit, SyncIndexStats, SyncPathsStats, VaultSearchQueryParams,
};

#[derive(Default)]
pub struct SearchIndexState {
    conns: Mutex<HashMap<PathBuf, Arc<Mutex<Connection>>>>,
}

impl SearchIndexState {
    fn get_or_open(&self, root_path: &Path) -> Result<Arc<Mutex<Connection>>, String> {
        let key = root_path.to_path_buf();
        {
            let guard = self
                .conns
                .lock()
                .map_err(|_| "搜索索引锁异常".to_string())?;
            if let Some(existing) = guard.get(&key) {
                return Ok(Arc::clone(existing));
            }
        }
        let conn = open_or_recreate_index(root_path)?;
        let arc = Arc::new(Mutex::new(conn));
        let mut guard = self
            .conns
            .lock()
            .map_err(|_| "搜索索引锁异常".to_string())?;
        Ok(Arc::clone(guard.entry(key).or_insert(arc)))
    }

    fn close(&self, root_path: &Path) {
        if let Ok(mut guard) = self.conns.lock() {
            guard.remove(root_path);
        }
    }
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiVaultSearchArgs {
    pub root_paths: Vec<String>,
    pub active_vault_root_path: Option<String>,
    pub terms: Vec<String>,
    pub clean_query: String,
    #[serde(default)]
    pub ext_filter: String,
    #[serde(default)]
    pub in_title: bool,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default = "default_query_limit")]
    pub limit: usize,
    #[serde(default)]
    pub extensions: Vec<String>,
}

fn default_query_limit() -> usize {
    120
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiVaultSearchResponse {
    pub note_hits: Vec<IndexedNoteHit>,
    pub heading_hits: Vec<IndexedHeadingHit>,
    pub doc_counts: HashMap<String, usize>,
    pub elapsed_ms: u64,
}

fn validate_abs_root(root_path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(root_path);
    if !path.is_absolute() {
        return Err("vault root path must be absolute".into());
    }
    Ok(path)
}

#[tauri::command]
pub async fn vault_search_sync_index(
    state: State<'_, SearchIndexState>,
    root_path: String,
    extensions: Vec<String>,
) -> Result<SyncIndexStats, String> {
    let root = validate_abs_root(&root_path)?;
    let conn_arc = state.get_or_open(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = conn_arc
            .lock()
            .map_err(|_| "索引连接锁异常".to_string())?;
        sync_vault_index(&mut conn, &root, &extensions)
    })
    .await
    .map_err(|e| format!("索引同步任务异常: {e}"))?
}

#[tauri::command]
pub async fn vault_search_sync_paths(
    state: State<'_, SearchIndexState>,
    root_path: String,
    rel_paths: Vec<String>,
    extensions: Vec<String>,
) -> Result<SyncPathsStats, String> {
    let root = validate_abs_root(&root_path)?;
    let conn_arc = state.get_or_open(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = conn_arc
            .lock()
            .map_err(|_| "索引连接锁异常".to_string())?;
        sync_vault_paths(&mut conn, &root, &rel_paths, &extensions)
    })
    .await
    .map_err(|e| format!("增量索引任务异常: {e}"))?
}

#[tauri::command]
pub async fn vault_search_query(
    state: State<'_, SearchIndexState>,
    args: MultiVaultSearchArgs,
) -> Result<MultiVaultSearchResponse, String> {
    let started = Instant::now();
    let mut handles: Vec<(String, PathBuf, Arc<Mutex<Connection>>)> = Vec::new();
    for raw_root in &args.root_paths {
        let Ok(root) = validate_abs_root(raw_root) else {
            continue;
        };
        if !root.is_dir() {
            continue;
        }
        if let Ok(conn_arc) = state.get_or_open(&root) {
            handles.push((raw_root.clone(), root, conn_arc));
        }
    }

    tauri::async_runtime::spawn_blocking(move || {
        let mut all_notes: Vec<IndexedNoteHit> = Vec::new();
        let mut all_headings: Vec<IndexedHeadingHit> = Vec::new();
        let mut doc_counts: HashMap<String, usize> = HashMap::new();

        for (raw_root, root_buf, conn_arc) in handles {
            let Ok(mut conn) = conn_arc.lock() else {
                continue;
            };
            // Ensure first-time index is populated if empty on disk.
            let is_empty: bool = conn
                .query_row("SELECT COUNT(*) FROM docs", [], |r| r.get::<_, i64>(0))
                .map(|c| c == 0)
                .unwrap_or(true);
            if is_empty {
                let _ = sync_vault_index(&mut conn, &root_buf, &args.extensions);
            }

            let is_active = args
                .active_vault_root_path
                .as_deref()
                .map(|active| active == raw_root)
                .unwrap_or(false);

            let query_params = VaultSearchQueryParams {
                terms: args.terms.clone(),
                clean_query: args.clean_query.clone(),
                ext_filter: args.ext_filter.clone(),
                in_title: args.in_title,
                case_sensitive: args.case_sensitive,
                limit: args.limit,
                is_active_vault: is_active,
            };

            if let Ok(res) = query_vault_index(&conn, &raw_root, &query_params) {
                doc_counts.insert(raw_root, res.doc_count);
                all_notes.extend(res.note_hits);
                all_headings.extend(res.heading_hits);
            }
        }

        all_notes.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.title.cmp(&b.title)));
        all_notes.truncate(args.limit);

        all_headings.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.text.cmp(&b.text)));
        all_headings.truncate(args.limit);

        Ok(MultiVaultSearchResponse {
            note_hits: all_notes,
            heading_hits: all_headings,
            doc_counts,
            elapsed_ms: started.elapsed().as_millis() as u64,
        })
    })
    .await
    .map_err(|e| format!("全文搜索查询任务异常: {e}"))?
}

#[tauri::command]
pub async fn vault_search_attachment_refs(
    state: State<'_, SearchIndexState>,
    root_path: String,
) -> Result<HashMap<String, Vec<String>>, String> {
    let root = validate_abs_root(&root_path)?;
    let conn_arc = state.get_or_open(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let conn = conn_arc
            .lock()
            .map_err(|_| "索引连接锁异常".to_string())?;
        get_attachment_refs(&conn)
    })
    .await
    .map_err(|e| format!("读取附件引用任务异常: {e}"))?
}

#[tauri::command]
pub async fn vault_search_rebuild(
    state: State<'_, SearchIndexState>,
    root_path: String,
    extensions: Vec<String>,
) -> Result<SyncIndexStats, String> {
    let root = validate_abs_root(&root_path)?;
    state.close(&root);
    let conn = recreate_index(&root)?;
    let conn_arc = Arc::new(Mutex::new(conn));
    {
        let mut guard = state
            .conns
            .lock()
            .map_err(|_| "搜索索引锁异常".to_string())?;
        guard.insert(root.clone(), Arc::clone(&conn_arc));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = conn_arc
            .lock()
            .map_err(|_| "索引连接锁异常".to_string())?;
        sync_vault_index(&mut conn, &root, &extensions)
    })
    .await
    .map_err(|e| format!("重建搜索索引任务异常: {e}"))?
}

#[tauri::command]
pub async fn vault_search_stats(
    state: State<'_, SearchIndexState>,
    root_path: String,
) -> Result<IndexStats, String> {
    let root = validate_abs_root(&root_path)?;
    let conn_arc = state.get_or_open(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let conn = conn_arc
            .lock()
            .map_err(|_| "索引连接锁异常".to_string())?;
        get_index_stats(&conn, &root)
    })
    .await
    .map_err(|e| format!("读取索引统计任务异常: {e}"))?
}

#[tauri::command]
pub fn vault_search_close(state: State<'_, SearchIndexState>, root_path: String) {
    if let Ok(root) = validate_abs_root(&root_path) {
        state.close(&root);
    }
}

#[cfg(test)]
mod tests {
    use super::db::{
        get_attachment_refs, get_index_stats, index_db_path, open_or_recreate_index,
        query_vault_index, sync_vault_index, sync_vault_paths, VaultSearchQueryParams,
    };
    use std::fs;
    use std::path::PathBuf;

    fn make_temp_vault(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("v5notes-fts-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join(".v5notes")).unwrap();
        dir
    }

    #[test]
    fn indexes_queries_cjk_short_and_trigram_terms_and_headings() {
        let root = make_temp_vault("basic");
        fs::write(
            root.join("工作周报.md"),
            "# 工作周报\n\n## 同步引擎\n本周完成了 SQLite FTS5 全文搜索和冲突副本处理。\n![图](attachments/arch.png)\n",
        )
        .unwrap();
        fs::write(root.join("随记.txt"), "简短备忘：买牛奶").unwrap();

        let exts = vec![".md".to_string(), ".txt".to_string()];
        let mut conn = open_or_recreate_index(&root).unwrap();
        let stats = sync_vault_index(&mut conn, &root, &exts).unwrap();
        assert_eq!(stats.total_docs, 2);
        assert_eq!(stats.updated, 2);

        // Second sync skips unchanged files
        let stats2 = sync_vault_index(&mut conn, &root, &exts).unwrap();
        assert_eq!(stats2.updated, 0);
        assert_eq!(stats2.removed, 0);

        // >= 3 char FTS5 trigram query
        let res = query_vault_index(
            &conn,
            root.to_str().unwrap(),
            &VaultSearchQueryParams {
                terms: vec!["冲突副本".to_string()],
                clean_query: "冲突副本".to_string(),
                ext_filter: String::new(),
                in_title: false,
                case_sensitive: false,
                limit: 50,
                is_active_vault: true,
            },
        )
        .unwrap();
        assert_eq!(res.note_hits.len(), 1);
        assert_eq!(res.note_hits[0].title, "工作周报");

        // 2 char CJK fallback query + heading match
        let short_res = query_vault_index(
            &conn,
            root.to_str().unwrap(),
            &VaultSearchQueryParams {
                terms: vec!["同步".to_string()],
                clean_query: "同步".to_string(),
                ext_filter: String::new(),
                in_title: false,
                case_sensitive: false,
                limit: 50,
                is_active_vault: false,
            },
        )
        .unwrap();
        assert_eq!(short_res.note_hits.len(), 1);
        assert_eq!(short_res.heading_hits.len(), 1);
        assert_eq!(short_res.heading_hits[0].text, "同步引擎");

        // Attachment refs table populated
        let refs = get_attachment_refs(&conn).unwrap();
        assert_eq!(
            refs.get("attachments/arch.png").cloned(),
            Some(vec!["工作周报.md".to_string()])
        );

        // Incremental delete removes doc
        fs::remove_file(root.join("随记.txt")).unwrap();
        let inc = sync_vault_paths(&mut conn, &root, &["随记.txt".to_string()], &exts).unwrap();
        assert_eq!(inc.removed, 1);
        assert_eq!(get_index_stats(&conn, &root).unwrap().doc_count, 1);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn recovers_automatically_from_corrupted_sqlite_file() {
        let root = make_temp_vault("corrupt");
        fs::write(index_db_path(&root), b"not a valid sqlite database").unwrap();
        fs::write(root.join("恢复测试.md"), "损坏后应自动重建索引").unwrap();

        let mut conn = open_or_recreate_index(&root).unwrap();
        let stats = sync_vault_index(&mut conn, &root, &[".md".to_string()]).unwrap();
        assert_eq!(stats.total_docs, 1);

        let _ = fs::remove_dir_all(&root);
    }
}
