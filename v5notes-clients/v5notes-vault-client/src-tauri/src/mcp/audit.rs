use crate::mcp::config::mcp_dir;
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

const AUDIT_RETENTION_DAYS: i64 = 30;
const MAX_AUDIT_RETURN: usize = 200;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpAuditEntry {
    pub id: String,
    pub timestamp: String,
    pub mode: String, // "http" | "stdio"
    pub tool: String,
    pub risk: String, // "low" | "medium" | "high"
    #[serde(default)]
    pub vault_name: Option<String>,
    #[serde(default)]
    pub target_path: Option<String>,
    pub decision: String, // "allowed" | "approved" | "denied" | "error"
    pub duration_ms: u64,
    #[serde(default)]
    pub detail: Option<String>,
}

pub fn audit_log_file(base_dir: &Path) -> PathBuf {
    mcp_dir(base_dir).join("audit.jsonl")
}

/// 仅记录调用元数据，绝不写入笔记正文或工具输出内容。
pub fn append_audit_entry(base_dir: &Path, entry: &McpAuditEntry) {
    let dir = mcp_dir(base_dir);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = audit_log_file(base_dir);
    if let Ok(line) = serde_json::to_string(entry) {
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
            let _ = writeln!(file, "{line}");
        }
    }
}

pub fn list_audit_entries(base_dir: &Path) -> Result<Vec<McpAuditEntry>, String> {
    let path = audit_log_file(base_dir);
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("读取审计日志失败: {e}"))?;
    let cutoff = Utc::now() - Duration::days(AUDIT_RETENTION_DAYS);

    let mut valid_entries = Vec::new();
    let mut needs_prune = false;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(entry) = serde_json::from_str::<McpAuditEntry>(trimmed) else {
            needs_prune = true;
            continue;
        };
        let keep = chrono::DateTime::parse_from_rfc3339(&entry.timestamp)
            .map(|dt| dt.with_timezone(&Utc) >= cutoff)
            .unwrap_or(false);
        if keep {
            valid_entries.push(entry);
        } else {
            needs_prune = true;
        }
    }

    if needs_prune {
        let mut rewritten = String::new();
        for entry in &valid_entries {
            if let Ok(line) = serde_json::to_string(entry) {
                rewritten.push_str(&line);
                rewritten.push('\n');
            }
        }
        let _ = std::fs::write(&path, rewritten);
    }

    // 最新的记录排在最前面
    valid_entries.reverse();
    valid_entries.truncate(MAX_AUDIT_RETURN);
    Ok(valid_entries)
}

pub fn clear_audit_entries(base_dir: &Path) -> Result<(), String> {
    let path = audit_log_file(base_dir);
    if path.is_file() {
        std::fs::remove_file(&path).map_err(|e| format!("清除审计日志失败: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_lists_and_prunes_old_entries() {
        let dir = std::env::temp_dir().join(format!("v5notes-mcp-audit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let old = McpAuditEntry {
            id: "1".into(),
            timestamp: (Utc::now() - Duration::days(45)).to_rfc3339(),
            mode: "http".into(),
            tool: "read_note".into(),
            risk: "low".into(),
            vault_name: Some("Demo".into()),
            target_path: Some("a.md".into()),
            decision: "allowed".into(),
            duration_ms: 4,
            detail: None,
        };
        let fresh = McpAuditEntry {
            id: "2".into(),
            timestamp: Utc::now().to_rfc3339(),
            mode: "stdio".into(),
            tool: "create_note".into(),
            risk: "medium".into(),
            vault_name: Some("Demo".into()),
            target_path: Some("b.md".into()),
            decision: "allowed".into(),
            duration_ms: 12,
            detail: None,
        };
        append_audit_entry(&dir, &old);
        append_audit_entry(&dir, &fresh);

        let list = list_audit_entries(&dir).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "2");

        clear_audit_entries(&dir).unwrap();
        assert!(list_audit_entries(&dir).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
