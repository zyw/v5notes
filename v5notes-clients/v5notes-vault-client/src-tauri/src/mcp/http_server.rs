use crate::mcp::config::load_mcp_settings;
use crate::mcp::protocol::{
    classify_tool_risk, evaluate_http_policy, execute_tool_call, jsonrpc_err, jsonrpc_ok,
    record_audit, tool_definitions, McpApprovalRequest, PolicyDecision,
};
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;
use tokio::sync::oneshot;

struct PendingApprovalEntry {
    request: McpApprovalRequest,
    responder: oneshot::Sender<bool>,
}

#[derive(Clone)]
pub struct ApprovalHub {
    pending: Arc<Mutex<HashMap<String, PendingApprovalEntry>>>,
}

impl Default for ApprovalHub {
    fn default() -> Self {
        Self {
            pending: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

impl ApprovalHub {
    pub fn list_pending(&self) -> Vec<McpApprovalRequest> {
        self.pending
            .lock()
            .map(|guard| guard.values().map(|entry| entry.request.clone()).collect())
            .unwrap_or_default()
    }

    pub fn respond(&self, id: &str, approved: bool) -> bool {
        if let Ok(mut guard) = self.pending.lock() {
            if let Some(entry) = guard.remove(id) {
                let _ = entry.responder.send(approved);
                return true;
            }
        }
        false
    }

    pub fn cancel_all(&self) {
        if let Ok(mut guard) = self.pending.lock() {
            for (_, entry) in guard.drain() {
                let _ = entry.responder.send(false);
            }
        }
    }

    pub async fn request_approval(
        &self,
        app: &tauri::AppHandle,
        request: McpApprovalRequest,
    ) -> bool {
        let id = request.id.clone();
        let (tx, rx) = oneshot::channel::<bool>();
        if let Ok(mut guard) = self.pending.lock() {
            guard.insert(
                id.clone(),
                PendingApprovalEntry {
                    request: request.clone(),
                    responder: tx,
                },
            );
        }
        let _ = app.emit("mcp-approval-request", &request);

        let decision = tokio::time::timeout(Duration::from_secs(120), rx)
            .await
            .ok()
            .and_then(|res| res.ok())
            .unwrap_or(false);

        if let Ok(mut guard) = self.pending.lock() {
            guard.remove(&id);
        }
        let _ = app.emit(
            "mcp-approval-resolved",
            json!({ "id": id, "approved": decision }),
        );
        decision
    }
}

#[derive(Clone)]
struct HttpServerState {
    app: tauri::AppHandle,
    data_dir: PathBuf,
    token: Arc<Mutex<String>>,
    approvals: ApprovalHub,
}

pub struct RunningHttpServer {
    pub port: u16,
    pub token: Arc<Mutex<String>>,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl RunningHttpServer {
    pub fn endpoint(&self) -> String {
        format!("http://{}:{}/mcp", Ipv4Addr::LOCALHOST, self.port)
    }

    pub fn update_token(&self, new_token: String) {
        if let Ok(mut guard) = self.token.lock() {
            *guard = new_token;
        }
    }

    pub fn stop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

pub async fn start_http_server(
    app: tauri::AppHandle,
    data_dir: PathBuf,
    requested_port: Option<u16>,
    bearer_token: String,
    approvals: ApprovalHub,
) -> Result<RunningHttpServer, String> {
    let bind_addr = SocketAddr::from((Ipv4Addr::LOCALHOST, requested_port.unwrap_or(0)));
    let listener = tokio::net::TcpListener::bind(bind_addr)
        .await
        .map_err(|e| format!("绑定本地 MCP HTTP 端口失败: {e}"))?;
    let actual_port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let token_arc = Arc::new(Mutex::new(bearer_token));
    let state = HttpServerState {
        app,
        data_dir,
        token: token_arc.clone(),
        approvals,
    };

    let router = Router::new()
        .route("/health", get(handle_health))
        .route("/mcp", post(handle_mcp_rpc))
        .with_state(state);

    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

    tauri::async_runtime::spawn(async move {
        let server = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        let _ = server.await;
    });

    Ok(RunningHttpServer {
        port: actual_port,
        token: token_arc,
        shutdown_tx: Some(shutdown_tx),
    })
}

async fn handle_health() -> Json<Value> {
    Json(json!({ "status": "ok", "service": "v5notes-vault-mcp" }))
}

fn is_loopback_host(raw: &str) -> bool {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return false;
    }
    let host = if let Some(rest) = trimmed.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        trimmed.split(':').next().unwrap_or("")
    };
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

fn check_host_and_origin(headers: &HeaderMap) -> Result<(), &'static str> {
    if let Some(host) = headers.get("host").and_then(|v| v.to_str().ok()) {
        if !is_loopback_host(host) {
            return Err("拒绝非本机回环地址的 Host 请求");
        }
    }
    if let Some(origin) = headers.get("origin").and_then(|v| v.to_str().ok()) {
        let lower = origin.trim().to_ascii_lowercase();
        let allowed = if let Some(rest) = lower
            .strip_prefix("http://")
            .or_else(|| lower.strip_prefix("https://"))
        {
            let authority = rest.split('/').next().unwrap_or("");
            is_loopback_host(authority)
        } else {
            lower == "tauri://localhost" || lower == "null"
        };
        if !allowed {
            return Err("拒绝非本机来源的 Origin 请求");
        }
    }
    Ok(())
}

fn check_bearer_auth(headers: &HeaderMap, expected: &str) -> bool {
    if expected.is_empty() {
        return false;
    }
    let Some(raw) = headers.get("authorization").and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let Some(provided) = raw.strip_prefix("Bearer ").map(str::trim) else {
        return false;
    };
    if provided.len() != expected.len() {
        return false;
    }
    let mut diff = 0u8;
    for (a, b) in provided.bytes().zip(expected.bytes()) {
        diff |= a ^ b;
    }
    diff == 0
}

async fn handle_mcp_rpc(
    State(state): State<HttpServerState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> (StatusCode, Json<Value>) {
    if let Err(msg) = check_host_and_origin(&headers) {
        return (
            StatusCode::FORBIDDEN,
            Json(jsonrpc_err(Value::Null, -32003, msg)),
        );
    }

    let expected_token = state.token.lock().map(|g| g.clone()).unwrap_or_default();
    if !check_bearer_auth(&headers, &expected_token) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(jsonrpc_err(
                Value::Null,
                -32001,
                "未授权：缺少或无效的 Bearer 令牌",
            )),
        );
    }

    let id = body.get("id").cloned().unwrap_or(Value::Null);
    let method = body.get("method").and_then(Value::as_str).unwrap_or("");

    let response = match method {
        "initialize" => jsonrpc_ok(
            id,
            json!({
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "v5notes-vault", "version": env!("CARGO_PKG_VERSION") }
            }),
        ),
        "notifications/initialized" | "ping" => jsonrpc_ok(id, json!({})),
        "tools/list" => jsonrpc_ok(id, json!({ "tools": tool_definitions() })),
        "tools/call" => {
            let started = Instant::now();
            let params = body.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let risk = classify_tool_risk(tool_name);
            let settings = load_mcp_settings(&state.data_dir).unwrap_or_default();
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

            let decision_label = match evaluate_http_policy(settings.http_access_level, risk) {
                PolicyDecision::Allow => "allowed",
                PolicyDecision::Deny(reason) => {
                    record_audit(
                        &state.data_dir,
                        "http",
                        tool_name,
                        risk,
                        vault_hint,
                        target_hint,
                        "denied",
                        started,
                        Some(reason.clone()),
                    );
                    return (StatusCode::OK, Json(jsonrpc_err(id, -32003, &reason)));
                }
                PolicyDecision::RequireApproval => {
                    let req = McpApprovalRequest {
                        id: format!(
                            "appr_{}",
                            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
                        ),
                        tool: tool_name.to_string(),
                        risk: risk.as_str().to_string(),
                        vault_name: vault_hint.clone(),
                        target_path: target_hint.clone(),
                        summary: format!(
                            "外部代理请求执行 {} ({})",
                            tool_name,
                            target_hint.as_deref().unwrap_or("知识库")
                        ),
                        created_at: chrono::Utc::now().to_rfc3339(),
                    };
                    let approved = state.approvals.request_approval(&state.app, req).await;
                    if !approved {
                        record_audit(
                            &state.data_dir,
                            "http",
                            tool_name,
                            risk,
                            vault_hint,
                            target_hint,
                            "denied",
                            started,
                            Some("用户拒绝或审批超时".into()),
                        );
                        return (
                            StatusCode::OK,
                            Json(jsonrpc_err(
                                id,
                                -32004,
                                "用户拒绝了该工具调用请求或审批超时",
                            )),
                        );
                    }
                    "approved"
                }
            };

            match execute_tool_call(&state.data_dir, &settings, false, tool_name, &args) {
                Ok((result, v_name, t_path)) => {
                    record_audit(
                        &state.data_dir,
                        "http",
                        tool_name,
                        risk,
                        v_name,
                        t_path,
                        decision_label,
                        started,
                        None,
                    );
                    jsonrpc_ok(
                        id,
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
                        &state.data_dir,
                        "http",
                        tool_name,
                        risk,
                        vault_hint,
                        target_hint,
                        "error",
                        started,
                        Some(err.clone()),
                    );
                    jsonrpc_ok(
                        id,
                        json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": err }]
                        }),
                    )
                }
            }
        }
        other => jsonrpc_err(id, -32601, &format!("未知方法: {other}")),
    };

    (StatusCode::OK, Json(response))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn bearer_auth_rejects_empty_expected_token() {
        let mut headers = HeaderMap::new();
        headers.insert("authorization", HeaderValue::from_static("Bearer "));
        assert!(!check_bearer_auth(&headers, ""));
    }

    #[test]
    fn bearer_auth_accepts_exact_match_and_rejects_mismatch() {
        let mut headers = HeaderMap::new();
        headers.insert("authorization", HeaderValue::from_static("Bearer secret-123"));
        assert!(check_bearer_auth(&headers, "secret-123"));
        assert!(!check_bearer_auth(&headers, "secret-456"));
    }

    #[test]
    fn host_and_origin_guard_allows_loopback_and_rejects_remote() {
        let mut ok_headers = HeaderMap::new();
        ok_headers.insert("host", HeaderValue::from_static("127.0.0.1:41932"));
        ok_headers.insert("origin", HeaderValue::from_static("http://localhost:1420"));
        assert!(check_host_and_origin(&ok_headers).is_ok());

        let mut bad_host = HeaderMap::new();
        bad_host.insert("host", HeaderValue::from_static("remote.invalid:41932"));
        assert!(check_host_and_origin(&bad_host).is_err());

        let mut bad_origin = HeaderMap::new();
        bad_origin.insert("host", HeaderValue::from_static("127.0.0.1:41932"));
        bad_origin.insert("origin", HeaderValue::from_static("https://remote.invalid"));
        assert!(check_host_and_origin(&bad_origin).is_err());
    }
}
