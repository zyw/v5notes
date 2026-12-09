pub mod audit;
pub mod config;
pub mod http_server;
pub mod protocol;
pub mod stdio_server;
pub mod vault_ops;

use audit::{clear_audit_entries, list_audit_entries, McpAuditEntry};
use config::{
    get_or_create_mcp_token, load_mcp_settings, mask_token, reset_mcp_token, save_mcp_settings,
    McpSettings,
};
use http_server::{start_http_server, ApprovalHub, RunningHttpServer};
use protocol::McpApprovalRequest;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

#[derive(Default)]
pub struct McpRuntimeState {
    http_server: Mutex<Option<RunningHttpServer>>,
    approvals: ApprovalHub,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatusPayload {
    pub running: bool,
    pub endpoint: Option<String>,
    pub port: Option<u16>,
    pub token_preview: String,
    pub binary_path: String,
    pub data_dir: String,
    pub settings: McpSettings,
}

fn app_config_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("无法获取应用配置目录: {e}"))
}

fn current_binary_path() -> String {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| "v5notes-vault".into())
}

fn build_status(app: &tauri::AppHandle) -> Result<McpStatusPayload, String> {
    let data_dir = app_config_root(app)?;
    let settings = load_mcp_settings(&data_dir)?;
    let token = get_or_create_mcp_token(&data_dir).unwrap_or_default();
    let state = app.state::<McpRuntimeState>();
    let (running, endpoint, port) = if let Ok(guard) = state.http_server.lock() {
        if let Some(srv) = guard.as_ref() {
            (true, Some(srv.endpoint()), Some(srv.port))
        } else {
            (false, None, None)
        }
    } else {
        (false, None, None)
    };
    Ok(McpStatusPayload {
        running,
        endpoint,
        port,
        token_preview: mask_token(&token),
        binary_path: current_binary_path(),
        data_dir: data_dir.to_string_lossy().to_string(),
        settings,
    })
}

pub async fn maybe_autostart_http(app: tauri::AppHandle) {
    let Ok(data_dir) = app_config_root(&app) else {
        return;
    };
    let Ok(settings) = load_mcp_settings(&data_dir) else {
        return;
    };
    if !settings.http_enabled {
        return;
    }
    let _ = mcp_toggle_http(app, true).await;
}

#[tauri::command]
pub fn mcp_get_status(app: tauri::AppHandle) -> Result<McpStatusPayload, String> {
    build_status(&app)
}

#[tauri::command]
pub async fn mcp_save_settings(
    app: tauri::AppHandle,
    settings: McpSettings,
) -> Result<McpStatusPayload, String> {
    let data_dir = app_config_root(&app)?;
    let prev = load_mcp_settings(&data_dir).unwrap_or_default();
    save_mcp_settings(&data_dir, &settings)?;

    // 若端口变化且正在运行，则重启 HTTP 服务以应用新端口
    let port_changed = prev.http_port != settings.http_port;
    if settings.http_enabled && port_changed {
        let _ = mcp_toggle_http(app.clone(), false).await;
        return mcp_toggle_http(app, true).await;
    }
    if settings.http_enabled != prev.http_enabled {
        return mcp_toggle_http(app, settings.http_enabled).await;
    }

    build_status(&app)
}

#[tauri::command]
pub async fn mcp_toggle_http(
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<McpStatusPayload, String> {
    let data_dir = app_config_root(&app)?;
    let mut settings = load_mcp_settings(&data_dir)?;
    settings.http_enabled = enabled;
    save_mcp_settings(&data_dir, &settings)?;

    let state = app.state::<McpRuntimeState>();
    if !enabled {
        if let Ok(mut guard) = state.http_server.lock() {
            if let Some(mut srv) = guard.take() {
                srv.stop();
            }
        }
        state.approvals.cancel_all();
        return build_status(&app);
    }

    // 若已在运行，先停止再按最新配置启动
    if let Ok(mut guard) = state.http_server.lock() {
        if let Some(mut srv) = guard.take() {
            srv.stop();
        }
    }

    let token = get_or_create_mcp_token(&data_dir)?;
    let approvals = state.approvals.clone();
    let srv = start_http_server(
        app.clone(),
        data_dir,
        settings.http_port,
        token,
        approvals,
    )
    .await?;

    if let Ok(mut guard) = state.http_server.lock() {
        *guard = Some(srv);
    }
    build_status(&app)
}

#[tauri::command]
pub fn mcp_get_token(app: tauri::AppHandle) -> Result<String, String> {
    let data_dir = app_config_root(&app)?;
    get_or_create_mcp_token(&data_dir)
}

#[tauri::command]
pub async fn mcp_reset_token(app: tauri::AppHandle) -> Result<McpStatusPayload, String> {
    let data_dir = app_config_root(&app)?;
    let new_token = reset_mcp_token(&data_dir)?;
    let state = app.state::<McpRuntimeState>();
    if let Ok(guard) = state.http_server.lock() {
        if let Some(srv) = guard.as_ref() {
            srv.update_token(new_token);
        }
    }
    state.approvals.cancel_all();
    build_status(&app)
}

#[tauri::command]
pub fn mcp_set_vault_access(
    app: tauri::AppHandle,
    vault_root: String,
    allowed: bool,
) -> Result<McpSettings, String> {
    let data_dir = app_config_root(&app)?;
    let mut settings = load_mcp_settings(&data_dir)?;
    settings.vault_access_overrides.insert(vault_root, allowed);
    save_mcp_settings(&data_dir, &settings)?;
    Ok(settings)
}

#[tauri::command]
pub fn mcp_list_audit(app: tauri::AppHandle) -> Result<Vec<McpAuditEntry>, String> {
    let data_dir = app_config_root(&app)?;
    list_audit_entries(&data_dir)
}

#[tauri::command]
pub fn mcp_clear_audit(app: tauri::AppHandle) -> Result<(), String> {
    let data_dir = app_config_root(&app)?;
    clear_audit_entries(&data_dir)
}

#[tauri::command]
pub fn mcp_list_pending_approvals(app: tauri::AppHandle) -> Vec<McpApprovalRequest> {
    app.state::<McpRuntimeState>().approvals.list_pending()
}

#[tauri::command]
pub fn mcp_respond_approval(app: tauri::AppHandle, id: String, approved: bool) -> bool {
    app.state::<McpRuntimeState>()
        .approvals
        .respond(&id, approved)
}
