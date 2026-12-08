use crate::mcp::audit::{append_audit_entry, McpAuditEntry};
use crate::mcp::config::{McpHttpAccessLevel, McpSettings, McpStdioPermission};
use crate::mcp::vault_ops::{
    extract_markdown_outline, find_vault, list_vault_tree, move_note_to_trash,
    resolve_accessible_vaults, resolve_safe_vault_path, search_vault_notes,
    verify_transfer_path_allowed,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Instant;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolRisk {
    Low,
    Medium,
    High,
}

impl ToolRisk {
    pub fn as_str(self) -> &'static str {
        match self {
            ToolRisk::Low => "low",
            ToolRisk::Medium => "medium",
            ToolRisk::High => "high",
        }
    }
}

pub fn classify_tool_risk(name: &str) -> ToolRisk {
    match name {
        "list_vaults" | "list_tree" | "read_note" | "search_notes" | "get_note_outline" => {
            ToolRisk::Low
        }
        "create_note" | "append_note" | "create_mindmap" | "create_directory" => ToolRisk::Medium,
        _ => ToolRisk::High,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpApprovalRequest {
    pub id: String,
    pub tool: String,
    pub risk: String,
    pub vault_name: Option<String>,
    pub target_path: Option<String>,
    pub summary: String,
    pub created_at: String,
}

pub fn tool_definitions() -> Value {
    json!([
        {
            "name": "list_vaults",
            "description": "列出当前可访问的 V5Notes 知识库",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "list_tree",
            "description": "列出知识库中的目录与笔记文件树",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string", "description": "知识库名称或根路径（留空使用默认库）" },
                    "dir": { "type": "string", "description": "子目录相对路径（可选）" }
                }
            }
        },
        {
            "name": "read_note",
            "description": "读取知识库中指定笔记（.md / .mind / .txt）的内容",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "path": { "type": "string", "description": "笔记相对路径" }
                },
                "required": ["path"]
            }
        },
        {
            "name": "search_notes",
            "description": "按关键词搜索知识库中的笔记文件名与正文",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "query": { "type": "string" },
                    "limit": { "type": "integer", "default": 20 }
                },
                "required": ["query"]
            }
        },
        {
            "name": "get_note_outline",
            "description": "提取 Markdown 笔记的标题大纲",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "path": { "type": "string" }
                },
                "required": ["path"]
            }
        },
        {
            "name": "create_note",
            "description": "新建笔记文件（已存在时拒绝覆盖）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "path": { "type": "string" },
                    "content": { "type": "string" }
                },
                "required": ["path", "content"]
            }
        },
        {
            "name": "append_note",
            "description": "向已有笔记末尾追加内容",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "path": { "type": "string" },
                    "content": { "type": "string" }
                },
                "required": ["path", "content"]
            }
        },
        {
            "name": "create_mindmap",
            "description": "新建原生 .mind 思维导图文件（SimpleMindMap schemaVersion 1 JSON）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "path": { "type": "string", "description": "以 .mind 结尾的相对路径" },
                    "document": { "type": "object", "description": "MindMapDocument JSON 对象" }
                },
                "required": ["path", "document"]
            }
        },
        {
            "name": "create_directory",
            "description": "在知识库中新建文件夹",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "path": { "type": "string" }
                },
                "required": ["path"]
            }
        },
        {
            "name": "overwrite_note",
            "description": "覆写已有笔记全文（高风险）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "path": { "type": "string" },
                    "content": { "type": "string" }
                },
                "required": ["path", "content"]
            }
        },
        {
            "name": "rename_or_move_note",
            "description": "重命名或移动知识库中的文件（高风险）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "from": { "type": "string" },
                    "to": { "type": "string" }
                },
                "required": ["from", "to"]
            }
        },
        {
            "name": "delete_note_to_trash",
            "description": "将笔记移入知识库回收站（高风险）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "path": { "type": "string" }
                },
                "required": ["path"]
            }
        },
        {
            "name": "import_local_file",
            "description": "从白名单本地目录导入文件到知识库（高风险）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "localPath": { "type": "string" },
                    "vaultPath": { "type": "string" }
                },
                "required": ["localPath", "vaultPath"]
            }
        },
        {
            "name": "export_vault_file",
            "description": "将知识库文件导出到白名单本地目录（高风险）",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string" },
                    "vaultPath": { "type": "string" },
                    "localPath": { "type": "string" }
                },
                "required": ["vaultPath", "localPath"]
            }
        }
    ])
}

pub enum PolicyDecision {
    Allow,
    RequireApproval,
    Deny(String),
}

pub fn evaluate_http_policy(level: McpHttpAccessLevel, risk: ToolRisk) -> PolicyDecision {
    match level {
        McpHttpAccessLevel::Observe => match risk {
            ToolRisk::Low => PolicyDecision::Allow,
            _ => PolicyDecision::Deny("当前 MCP HTTP 访问级别为「观察」（只读），拒绝写操作".into()),
        },
        McpHttpAccessLevel::Ask => match risk {
            ToolRisk::Low => PolicyDecision::Allow,
            ToolRisk::Medium | ToolRisk::High => PolicyDecision::RequireApproval,
        },
        McpHttpAccessLevel::AllowAll => PolicyDecision::Allow,
    }
}

pub fn evaluate_stdio_policy(perm: McpStdioPermission, risk: ToolRisk) -> PolicyDecision {
    match perm {
        McpStdioPermission::ReadOnly => match risk {
            ToolRisk::Low => PolicyDecision::Allow,
            _ => PolicyDecision::Deny("当前无窗口代理权限为「只读」，拒绝写操作".into()),
        },
        McpStdioPermission::WriteNotes => match risk {
            ToolRisk::Low | ToolRisk::Medium => PolicyDecision::Allow,
            ToolRisk::High => {
                PolicyDecision::Deny("当前无窗口代理权限为「可写入笔记」，拒绝高风险覆写/删除/传输操作".into())
            }
        },
        McpStdioPermission::AllowAll => PolicyDecision::Allow,
    }
}

pub fn execute_tool_call(
    base_dir: &Path,
    settings: &McpSettings,
    is_stdio: bool,
    tool_name: &str,
    args: &Value,
) -> Result<(Value, Option<String>, Option<String>), String> {
    let vault_ref = args.get("vault").and_then(Value::as_str);

    if tool_name == "list_vaults" {
        let vaults = resolve_accessible_vaults(base_dir, settings, is_stdio);
        let list: Vec<Value> = vaults
            .into_iter()
            .map(|v| json!({ "name": v.name, "rootPath": v.root_path }))
            .collect();
        return Ok((json!({ "vaults": list }), None, None));
    }

    let vault = find_vault(base_dir, settings, is_stdio, vault_ref)?;
    let root = Path::new(&vault.root_path);
    let v_name = Some(vault.name.clone());

    match tool_name {
        "list_tree" => {
            let dir = args.get("dir").and_then(Value::as_str);
            let res = list_vault_tree(root, dir)?;
            Ok((res, v_name, dir.map(str::to_string)))
        }
        "read_note" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 path".to_string())?;
            let abs = resolve_safe_vault_path(root, rel, false)?;
            let content =
                std::fs::read_to_string(&abs).map_err(|e| format!("读取笔记失败: {e}"))?;
            Ok((json!({ "path": rel, "content": content }), v_name, Some(rel.to_string())))
        }
        "search_notes" => {
            let query = args
                .get("query")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 query".to_string())?;
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(20) as usize;
            let res = search_vault_notes(root, query, limit)?;
            Ok((res, v_name, Some(query.to_string())))
        }
        "get_note_outline" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 path".to_string())?;
            let abs = resolve_safe_vault_path(root, rel, false)?;
            let content =
                std::fs::read_to_string(&abs).map_err(|e| format!("读取笔记失败: {e}"))?;
            let headings = extract_markdown_outline(&content);
            Ok((json!({ "path": rel, "headings": headings }), v_name, Some(rel.to_string())))
        }
        "create_note" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 path".to_string())?;
            let content = args
                .get("content")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 content".to_string())?;
            let abs = resolve_safe_vault_path(root, rel, false)?;
            if abs.exists() {
                return Err(format!("文件已存在，请改用 overwrite_note 或 append_note: {rel}"));
            }
            if let Some(parent) = abs.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
            }
            std::fs::write(&abs, content).map_err(|e| format!("写入笔记失败: {e}"))?;
            Ok((json!({ "created": rel }), v_name, Some(rel.to_string())))
        }
        "append_note" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 path".to_string())?;
            let content = args
                .get("content")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 content".to_string())?;
            let abs = resolve_safe_vault_path(root, rel, false)?;
            let mut existing = if abs.exists() {
                std::fs::read_to_string(&abs).map_err(|e| format!("读取笔记失败: {e}"))?
            } else {
                String::new()
            };
            if !existing.is_empty() && !existing.ends_with('\n') {
                existing.push('\n');
            }
            existing.push_str(content);
            if let Some(parent) = abs.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
            }
            std::fs::write(&abs, existing).map_err(|e| format!("追加笔记失败: {e}"))?;
            Ok((json!({ "appended": rel }), v_name, Some(rel.to_string())))
        }
        "create_mindmap" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 path".to_string())?;
            if !rel.to_ascii_lowercase().ends_with(".mind") {
                return Err("思维导图文件路径必须以 .mind 结尾".into());
            }
            let doc = args
                .get("document")
                .ok_or_else(|| "缺少参数 document".to_string())?;
            let abs = resolve_safe_vault_path(root, rel, false)?;
            if abs.exists() {
                return Err(format!("文件已存在: {rel}"));
            }
            if let Some(parent) = abs.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
            }
            let json_str = serde_json::to_string_pretty(doc).map_err(|e| e.to_string())?;
            std::fs::write(&abs, format!("{json_str}\n"))
                .map_err(|e| format!("写入思维导图失败: {e}"))?;
            Ok((json!({ "created": rel }), v_name, Some(rel.to_string())))
        }
        "create_directory" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 path".to_string())?;
            let abs = resolve_safe_vault_path(root, rel, false)?;
            std::fs::create_dir_all(&abs).map_err(|e| format!("创建目录失败: {e}"))?;
            Ok((json!({ "createdDir": rel }), v_name, Some(rel.to_string())))
        }
        "overwrite_note" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 path".to_string())?;
            let content = args
                .get("content")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 content".to_string())?;
            let abs = resolve_safe_vault_path(root, rel, false)?;
            if let Some(parent) = abs.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
            }
            std::fs::write(&abs, content).map_err(|e| format!("覆写笔记失败: {e}"))?;
            Ok((json!({ "overwritten": rel }), v_name, Some(rel.to_string())))
        }
        "rename_or_move_note" => {
            let from = args
                .get("from")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 from".to_string())?;
            let to = args
                .get("to")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 to".to_string())?;
            let abs_from = resolve_safe_vault_path(root, from, false)?;
            let abs_to = resolve_safe_vault_path(root, to, false)?;
            if !abs_from.exists() {
                return Err(format!("源文件不存在: {from}"));
            }
            if let Some(parent) = abs_to.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {e}"))?;
            }
            std::fs::rename(&abs_from, &abs_to).map_err(|e| format!("移动文件失败: {e}"))?;
            Ok((
                json!({ "from": from, "to": to }),
                v_name,
                Some(format!("{from} -> {to}")),
            ))
        }
        "delete_note_to_trash" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 path".to_string())?;
            let trash_path = move_note_to_trash(root, rel)?;
            Ok((
                json!({ "deleted": rel, "trashPath": trash_path }),
                v_name,
                Some(rel.to_string()),
            ))
        }
        "import_local_file" => {
            let local_str = args
                .get("localPath")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 localPath".to_string())?;
            let vault_rel = args
                .get("vaultPath")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 vaultPath".to_string())?;
            let safe_local = verify_transfer_path_allowed(settings, &PathBuf::from(local_str))?;
            let abs_dest = resolve_safe_vault_path(root, vault_rel, false)?;
            if let Some(parent) = abs_dest.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
            }
            std::fs::copy(&safe_local, &abs_dest).map_err(|e| format!("导入文件失败: {e}"))?;
            Ok((json!({ "importedTo": vault_rel }), v_name, Some(vault_rel.to_string())))
        }
        "export_vault_file" => {
            let vault_rel = args
                .get("vaultPath")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 vaultPath".to_string())?;
            let local_str = args
                .get("localPath")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少参数 localPath".to_string())?;
            let abs_src = resolve_safe_vault_path(root, vault_rel, false)?;
            if !abs_src.is_file() {
                return Err(format!("知识库文件不存在: {vault_rel}"));
            }
            let safe_local = verify_transfer_path_allowed(settings, &PathBuf::from(local_str))?;
            std::fs::copy(&abs_src, &safe_local).map_err(|e| format!("导出文件失败: {e}"))?;
            Ok((
                json!({ "exportedTo": safe_local.to_string_lossy() }),
                v_name,
                Some(vault_rel.to_string()),
            ))
        }
        other => Err(format!("未知工具: {other}")),
    }
}

pub fn jsonrpc_ok(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

pub fn jsonrpc_err(id: Value, code: i32, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message,
        }
    })
}

pub fn record_audit(
    base_dir: &Path,
    mode: &str,
    tool: &str,
    risk: ToolRisk,
    vault_name: Option<String>,
    target_path: Option<String>,
    decision: &str,
    started: Instant,
    detail: Option<String>,
) {
    let entry = McpAuditEntry {
        id: format!("aud_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)),
        timestamp: chrono::Utc::now().to_rfc3339(),
        mode: mode.to_string(),
        tool: tool.to_string(),
        risk: risk.as_str().to_string(),
        vault_name,
        target_path,
        decision: decision.to_string(),
        duration_ms: started.elapsed().as_millis() as u64,
        detail,
    };
    append_audit_entry(base_dir, &entry);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_tool_risk_levels() {
        assert_eq!(classify_tool_risk("read_note"), ToolRisk::Low);
        assert_eq!(classify_tool_risk("create_mindmap"), ToolRisk::Medium);
        assert_eq!(classify_tool_risk("delete_note_to_trash"), ToolRisk::High);
    }

    #[test]
    fn enforces_http_and_stdio_policies() {
        assert!(matches!(
            evaluate_http_policy(McpHttpAccessLevel::Observe, ToolRisk::Medium),
            PolicyDecision::Deny(_)
        ));
        assert!(matches!(
            evaluate_http_policy(McpHttpAccessLevel::Ask, ToolRisk::Medium),
            PolicyDecision::RequireApproval
        ));
        assert!(matches!(
            evaluate_stdio_policy(McpStdioPermission::WriteNotes, ToolRisk::Medium),
            PolicyDecision::Allow
        ));
        assert!(matches!(
            evaluate_stdio_policy(McpStdioPermission::WriteNotes, ToolRisk::High),
            PolicyDecision::Deny(_)
        ));
    }
}
