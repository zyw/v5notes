use crate::mcp::config::{is_vault_allowed_for_stdio, McpSettings};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisteredVault {
    pub name: String,
    pub root_path: String,
    #[serde(default)]
    pub hidden: bool,
}

/// 从应用配置目录读取已注册库列表（兼容 vault-registry.json 与 recent-vaults.json）。
pub fn discover_vaults(base_dir: &Path) -> Vec<RegisteredVault> {
    let mut out = Vec::new();
    for filename in ["vault-registry.json", "recent-vaults.json"] {
        let path = base_dir.join(filename);
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(list) = serde_json::from_str::<Vec<RegisteredVault>>(&raw) else {
            continue;
        };
        for item in list {
            if !Path::new(&item.root_path).is_dir() {
                continue;
            }
            if !out.iter().any(|v: &RegisteredVault| v.root_path == item.root_path) {
                out.push(item);
            }
        }
    }
    out
}

pub fn resolve_accessible_vaults(
    base_dir: &Path,
    settings: &McpSettings,
    is_stdio: bool,
) -> Vec<RegisteredVault> {
    let all = discover_vaults(base_dir);
    if !is_stdio {
        return all;
    }
    all.into_iter()
        .filter(|v| is_vault_allowed_for_stdio(settings, &v.root_path))
        .collect()
}

pub fn find_vault(
    base_dir: &Path,
    settings: &McpSettings,
    is_stdio: bool,
    vault_ref: Option<&str>,
) -> Result<RegisteredVault, String> {
    let vaults = resolve_accessible_vaults(base_dir, settings, is_stdio);
    if vaults.is_empty() {
        return Err("没有可访问的知识库（请先打开或授权至少一个知识库）".into());
    }
    let Some(query) = vault_ref.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(vaults[0].clone());
    };
    vaults
        .into_iter()
        .find(|v| v.name == query || v.root_path == query)
        .ok_or_else(|| format!("未找到或无权访问知识库: {query}"))
}

/// 严格校验相对路径，禁止路径穿越与写入 `.v5notes/` 内部元数据。
pub fn resolve_safe_vault_path(
    vault_root: &Path,
    rel_path: &str,
    allow_meta_read: bool,
) -> Result<PathBuf, String> {
    let trimmed = rel_path.trim().trim_start_matches('/');
    if trimmed.is_empty() {
        return Err("文件路径不能为空".into());
    }
    let rel = Path::new(trimmed);
    let mut clean = PathBuf::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(part) => {
                let s = part.to_string_lossy();
                if s.contains('\0') {
                    return Err("路径包含非法字符".into());
                }
                clean.push(part);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("路径不允许越界或使用绝对路径".into());
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("文件路径不能为空".into());
    }
    if !allow_meta_read {
        if let Some(first) = clean.components().next() {
            if first.as_os_str() == ".v5notes" {
                return Err("禁止修改知识库内部 .v5notes 元数据目录".into());
            }
        }
    }
    let candidate = vault_root.join(&clean);
    if let Ok(canon_root) = vault_root.canonicalize() {
        if candidate.exists() {
            let canon_target = candidate
                .canonicalize()
                .map_err(|e| format!("无法解析知识库路径: {e}"))?;
            if !canon_target.starts_with(&canon_root) {
                return Err("路径解析后超出知识库范围（禁止符号链接越界）".into());
            }
        } else {
            if let Ok(meta) = std::fs::symlink_metadata(&candidate) {
                if meta.file_type().is_symlink() {
                    return Err("禁止访问指向无效目标的符号链接".into());
                }
            }
            let mut probe = candidate.parent();
            while let Some(dir) = probe {
                if dir.exists() {
                    let canon_dir = dir
                        .canonicalize()
                        .map_err(|e| format!("无法解析知识库父目录: {e}"))?;
                    if !canon_dir.starts_with(&canon_root) {
                        return Err("路径父目录超出知识库范围（禁止符号链接越界）".into());
                    }
                    break;
                }
                probe = dir.parent();
            }
        }
    }
    Ok(candidate)
}

pub fn verify_transfer_path_allowed(
    settings: &McpSettings,
    local_path: &Path,
) -> Result<PathBuf, String> {
    if settings.allowed_transfer_dirs.is_empty() {
        return Err("尚未配置允许文件传输的本地文件夹白名单".into());
    }
    if !local_path.is_absolute() {
        return Err("本地传输路径必须是绝对路径".into());
    }
    let canonical_target = if local_path.exists() {
        local_path
            .canonicalize()
            .map_err(|e| format!("无法解析本地路径: {e}"))?
    } else if let Some(parent) = local_path.parent() {
        let canon_parent = parent
            .canonicalize()
            .map_err(|e| format!("无法解析本地父目录: {e}"))?;
        let name = local_path
            .file_name()
            .ok_or_else(|| "本地文件名无效".to_string())?;
        canon_parent.join(name)
    } else {
        return Err("本地路径无效".into());
    };

    for dir_str in &settings.allowed_transfer_dirs {
        let dir_path = Path::new(dir_str);
        if let Ok(canon_dir) = dir_path.canonicalize() {
            if canonical_target.starts_with(&canon_dir) {
                return Ok(canonical_target);
            }
        }
    }
    Err("该本地路径不在允许文件传输的白名单目录内".into())
}

pub fn list_vault_tree(vault_root: &Path, sub_dir: Option<&str>) -> Result<Value, String> {
    let start = match sub_dir.map(str::trim).filter(|s| !s.is_empty()) {
        Some(rel) => resolve_safe_vault_path(vault_root, rel, false)?,
        None => vault_root.to_path_buf(),
    };
    if !start.is_dir() {
        return Err("目标目录不存在".into());
    }
    let mut entries = Vec::new();
    collect_tree(vault_root, &start, 0, 5, &mut entries);
    Ok(json!({ "files": entries }))
}

fn collect_tree(
    vault_root: &Path,
    current: &Path,
    depth: usize,
    max_depth: usize,
    out: &mut Vec<Value>,
) {
    if depth > max_depth || out.len() >= 500 {
        return;
    }
    let Ok(read_dir) = std::fs::read_dir(current) else {
        return;
    };
    let mut items: Vec<_> = read_dir.flatten().collect();
    items.sort_by_key(|e| e.file_name());

    for entry in items {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(rel) = path.strip_prefix(vault_root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if path.is_dir() {
            out.push(json!({ "path": rel_str, "kind": "dir" }));
            collect_tree(vault_root, &path, depth + 1, max_depth, out);
        } else {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(json!({ "path": rel_str, "kind": "file", "size": size }));
        }
        if out.len() >= 500 {
            break;
        }
    }
}

pub fn search_vault_notes(vault_root: &Path, query: &str, limit: usize) -> Result<Value, String> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return Err("搜索关键词不能为空".into());
    }
    let cap = limit.clamp(1, 50);
    let mut matches = Vec::new();
    search_dir(vault_root, vault_root, &needle, cap, &mut matches);
    Ok(json!({ "query": query, "matches": matches }))
}

fn search_dir(
    vault_root: &Path,
    current: &Path,
    needle: &str,
    cap: usize,
    out: &mut Vec<Value>,
) {
    if out.len() >= cap {
        return;
    }
    let Ok(read_dir) = std::fs::read_dir(current) else {
        return;
    };
    for entry in read_dir.flatten() {
        if out.len() >= cap {
            break;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            search_dir(vault_root, &path, needle, cap, out);
            continue;
        }
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        if !matches!(ext.to_ascii_lowercase().as_str(), "md" | "txt" | "mind") {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(&path) else {
            continue;
        };
        let lower = content.to_lowercase();
        let rel = path
            .strip_prefix(vault_root)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or(name.clone());
        if rel.to_lowercase().contains(needle) || lower.contains(needle) {
            let snippet = content
                .lines()
                .find(|line| line.to_lowercase().contains(needle))
                .unwrap_or("")
                .chars()
                .take(160)
                .collect::<String>();
            out.push(json!({ "path": rel, "snippet": snippet }));
        }
    }
}

pub fn extract_markdown_outline(content: &str) -> Vec<Value> {
    let mut headings = Vec::new();
    let mut in_fence = false;
    for (idx, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        let level = trimmed.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&level) {
            let text = trimmed[level..].trim();
            if !text.is_empty() {
                headings.push(json!({
                    "level": level,
                    "text": text,
                    "line": idx + 1,
                }));
            }
        }
    }
    headings
}

pub fn move_note_to_trash(vault_root: &Path, rel_path: &str) -> Result<String, String> {
    let abs = resolve_safe_vault_path(vault_root, rel_path, false)?;
    if !abs.exists() {
        return Err(format!("文件不存在: {rel_path}"));
    }
    let trash_dir = vault_root.join(".v5notes").join("trash");
    std::fs::create_dir_all(&trash_dir).map_err(|e| format!("创建回收站目录失败: {e}"))?;
    let stamp = chrono::Utc::now().format("%Y%m%d%H%M%S");
    let file_name = abs
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "note".into());
    let dest_name = format!("{stamp}_{file_name}");
    let dest = trash_dir.join(&dest_name);
    std::fs::rename(&abs, &dest).map_err(|e| format!("移入回收站失败: {e}"))?;
    Ok(format!(".v5notes/trash/{dest_name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_path_traversal_and_meta_dir() {
        let root = Path::new("/tmp/test-vault");
        assert!(resolve_safe_vault_path(root, "../secret.md", false).is_err());
        assert!(resolve_safe_vault_path(root, ".v5notes/vault.json", false).is_err());
        assert!(resolve_safe_vault_path(root, "notes/demo.md", false).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn blocks_symlink_escape_outside_vault() {
        let base = std::env::temp_dir().join(format!("v5notes-mcp-symlink-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let vault = base.join("vault");
        let outside = base.join("outside");
        std::fs::create_dir_all(&vault).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let secret_file = outside.join("secret.md");
        std::fs::write(&secret_file, "top-secret").unwrap();

        std::os::unix::fs::symlink(&outside, vault.join("link_dir")).unwrap();
        std::os::unix::fs::symlink(&secret_file, vault.join("link_file.md")).unwrap();

        assert!(resolve_safe_vault_path(&vault, "link_file.md", false).is_err());
        assert!(resolve_safe_vault_path(&vault, "link_dir/new-note.md", false).is_err());
        assert!(resolve_safe_vault_path(&vault, "normal/note.md", false).is_ok());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn extracts_headings_skipping_code_fences() {
        let md = "# Title\n```md\n# Not a heading\n```\n## Section 1\n";
        let outline = extract_markdown_outline(md);
        assert_eq!(outline.len(), 2);
        assert_eq!(outline[0]["text"], "Title");
        assert_eq!(outline[1]["text"], "Section 1");
    }
}
