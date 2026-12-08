use crate::mcp::config::load_mcp_settings;
use crate::mcp::protocol::{
    classify_tool_risk, evaluate_stdio_policy, execute_tool_call, jsonrpc_err, jsonrpc_ok,
    record_audit, tool_definitions, PolicyDecision,
};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::time::Instant;

/// 无 GUI 独立 Stdio MCP 服务入口：`v5notes-vault mcp-serve --data-dir <dir>`
pub fn run_stdio_server(data_dir: PathBuf) -> Result<(), String> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = stdout.lock();

    for line_res in stdin.lock().lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let err_resp = jsonrpc_err(Value::Null, -32700, &format!("无效 JSON: {e}"));
                let _ = writeln!(out, "{}", err_resp);
                let _ = out.flush();
                continue;
            }
        };

        let id = req.get("id").cloned();
        let method = req.get("method").and_then(Value::as_str).unwrap_or("");

        // JSON-RPC notifications without id don't expect a response
        if id.is_none() && method.starts_with("notifications/") {
            continue;
        }
        let rpc_id = id.unwrap_or(Value::Null);

        let response = match method {
            "initialize" => jsonrpc_ok(
                rpc_id,
                json!({
                    "protocolVersion": "2024-11-05",
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": "v5notes-vault-stdio", "version": env!("CARGO_PKG_VERSION") }
                }),
            ),
            "ping" => jsonrpc_ok(rpc_id, json!({})),
            "tools/list" => jsonrpc_ok(rpc_id, json!({ "tools": tool_definitions() })),
            "tools/call" => {
                let started = Instant::now();
                let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
                let tool_name = params.get("name").and_then(Value::as_str).unwrap_or("");
                let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
                let risk = classify_tool_risk(tool_name);
                let settings = load_mcp_settings(&data_dir).unwrap_or_default();
                let vault_hint = args
                    .get("vault")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                let target_hint = args
                    .get("path")
                    .or_else(|| args.get("vaultPath"))
                    .or_else(|| args.get("from"))
                    .and_then(Value::as_str)
                    .map(str::to_string);

                match evaluate_stdio_policy(settings.stdio_permission, risk) {
                    PolicyDecision::Allow => {
                        match execute_tool_call(&data_dir, &settings, true, tool_name, &args) {
                            Ok((result, v_name, t_path)) => {
                                record_audit(
                                    &data_dir,
                                    "stdio",
                                    tool_name,
                                    risk,
                                    v_name,
                                    t_path,
                                    "allowed",
                                    started,
                                    None,
                                );
                                jsonrpc_ok(
                                    rpc_id,
                                    json!({
                                        "content": [{
                                            "type": "text",
                                            "text": serde_json::to_string_pretty(&result).unwrap_or_default()
                                        }]
                                    }),
                                )
                            }
                            Err(err) => {
                                record_audit(
                                    &data_dir,
                                    "stdio",
                                    tool_name,
                                    risk,
                                    vault_hint,
                                    target_hint,
                                    "error",
                                    started,
                                    Some(err.clone()),
                                );
                                jsonrpc_ok(
                                    rpc_id,
                                    json!({
                                        "isError": true,
                                        "content": [{ "type": "text", "text": err }]
                                    }),
                                )
                            }
                        }
                    }
                    PolicyDecision::Deny(msg) => {
                        record_audit(
                            &data_dir,
                            "stdio",
                            tool_name,
                            risk,
                            vault_hint,
                            target_hint,
                            "denied",
                            started,
                            Some(msg.clone()),
                        );
                        jsonrpc_err(rpc_id, -32003, &msg)
                    }
                    PolicyDecision::RequireApproval => {
                        let msg = "无窗口模式不支持交互式审批".to_string();
                        record_audit(
                            &data_dir,
                            "stdio",
                            tool_name,
                            risk,
                            vault_hint,
                            target_hint,
                            "denied",
                            started,
                            Some(msg.clone()),
                        );
                        jsonrpc_err(rpc_id, -32003, &msg)
                    }
                }
            }
            other => jsonrpc_err(rpc_id, -32601, &format!("未知方法: {other}")),
        };

        if writeln!(out, "{response}").is_err() || out.flush().is_err() {
            break;
        }
    }

    Ok(())
}

/// 解析 CLI 参数，若是 `mcp-serve [--data-dir <path>]` 返回 Some(data_dir)。
pub fn parse_mcp_serve_args<I>(args: I) -> Option<PathBuf>
where
    I: IntoIterator<Item = String>,
{
    let mut iter = args.into_iter().skip(1);
    let subcmd = iter.next()?;
    if subcmd != "mcp-serve" {
        return None;
    }
    let mut data_dir: Option<PathBuf> = None;
    while let Some(arg) = iter.next() {
        if arg == "--data-dir" {
            if let Some(dir) = iter.next() {
                data_dir = Some(PathBuf::from(dir));
            }
        } else if let Some(dir) = arg.strip_prefix("--data-dir=") {
            data_dir = Some(PathBuf::from(dir));
        }
    }
    Some(data_dir.unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))))
}
