pub mod config;
pub mod http;
pub mod import;
pub mod redact;

use config::{
    delete_provider_api_key, generate_provider_id, get_provider_api_key, load_behavior,
    load_providers, save_behavior, save_providers, set_provider_api_key, to_public_provider,
    validate_provider_url, validate_proxy_url, AiBehaviorSettings, AiProviderConfig,
    AiProviderPublic, AiProviderSaveInput,
};
use http::{fetch_provider_models, stream_chat_completion, AiChatMessage, AiChatStreamRequest};
use redact::redact_sensitive_text;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Emitter, Manager};
use tokio::sync::oneshot;

#[derive(Default)]
pub struct AiRuntimeState {
    cancels: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

impl AiRuntimeState {
    fn register(&self, request_id: String, tx: oneshot::Sender<()>) {
        if let Ok(mut guard) = self.cancels.lock() {
            guard.insert(request_id, tx);
        }
    }

    fn cancel(&self, request_id: &str) -> bool {
        if let Ok(mut guard) = self.cancels.lock() {
            if let Some(tx) = guard.remove(request_id) {
                let _ = tx.send(());
                return true;
            }
        }
        false
    }

    fn remove(&self, request_id: &str) {
        if let Ok(mut guard) = self.cancels.lock() {
            guard.remove(request_id);
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiChunkPayload {
    request_id: String,
    delta: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiDonePayload {
    request_id: String,
    full_text: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiErrorPayload {
    request_id: String,
    error: String,
}

fn app_config_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("无法获取应用配置目录: {e}"))
}

#[tauri::command]
pub fn ai_provider_list(app: tauri::AppHandle) -> Result<Vec<AiProviderPublic>, String> {
    let root = app_config_root(&app)?;
    let providers = load_providers(&root)?;
    Ok(providers.iter().map(to_public_provider).collect())
}

#[tauri::command]
pub fn ai_provider_save(
    app: tauri::AppHandle,
    input: AiProviderSaveInput,
) -> Result<AiProviderPublic, String> {
    let root = app_config_root(&app)?;
    let name = input.name.trim();
    if name.is_empty() {
        return Err("服务商名称不能为空".into());
    }
    let base_url = validate_provider_url(&input.base_url, "基础地址")?;
    let models_url = match input.models_url.as_deref().map(str::trim) {
        Some(s) if !s.is_empty() => Some(validate_provider_url(s, "模型列表地址")?),
        _ => None,
    };
    let proxy_url = validate_proxy_url(&input.proxy_url)?;

    let mut providers = load_providers(&root)?;
    let now = chrono::Utc::now().to_rfc3339();

    let id = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(generate_provider_id);

    let saved = if let Some(existing) = providers.iter_mut().find(|p| p.id == id) {
        existing.preset = input.preset;
        existing.name = name.to_string();
        existing.api_type = input.api_type;
        existing.base_url = base_url;
        existing.models_url = models_url;
        existing.proxy_url = proxy_url;
        existing.request_format = input.request_format;
        if !input.models.is_empty() {
            existing.models = input.models;
        }
        if input.default_model.is_some() {
            existing.default_model = input.default_model;
        }
        existing.updated_at = now;
        existing.clone()
    } else {
        let created = AiProviderConfig {
            id: id.clone(),
            preset: input.preset,
            name: name.to_string(),
            api_type: input.api_type,
            base_url,
            models_url,
            proxy_url,
            request_format: input.request_format,
            models: input.models,
            default_model: input.default_model,
            created_at: now.clone(),
            updated_at: now,
        };
        providers.push(created.clone());
        created
    };

    if let Some(key) = input.api_key {
        let trimmed = key.trim();
        if !trimmed.is_empty() {
            set_provider_api_key(&id, trimmed)?;
        }
    }

    save_providers(&root, &providers)?;
    Ok(to_public_provider(&saved))
}

#[tauri::command]
pub fn ai_provider_delete(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let root = app_config_root(&app)?;
    let mut providers = load_providers(&root)?;
    providers.retain(|p| p.id != id);
    save_providers(&root, &providers)?;
    delete_provider_api_key(&id);
    Ok(())
}

#[tauri::command]
pub fn ai_provider_probe_local() -> Vec<import::LocalImportSourceStatus> {
    import::probe_local_sources()
}

#[tauri::command]
pub fn ai_provider_parse_file(path: String) -> Result<Vec<import::AiProviderSaveInputSummary>, String> {
    let file = PathBuf::from(&path);
    if !file.is_absolute() {
        return Err("导入文件路径必须是绝对路径".into());
    }
    import::parse_import_file(&file)
}

#[tauri::command]
pub fn ai_provider_import_json(
    app: tauri::AppHandle,
    raw_json: String,
) -> Result<Vec<AiProviderPublic>, String> {
    let inputs: Vec<AiProviderSaveInput> =
        serde_json::from_str(&raw_json).map_err(|e| format!("导入 JSON 格式不正确: {e}"))?;
    let mut results = Vec::new();
    for item in inputs {
        results.push(ai_provider_save(app.clone(), item)?);
    }
    Ok(results)
}

#[tauri::command]
pub async fn ai_provider_fetch_models(
    app: tauri::AppHandle,
    id: String,
) -> Result<Vec<String>, String> {
    let root = app_config_root(&app)?;
    let mut providers = load_providers(&root)?;
    let provider = providers
        .iter()
        .find(|p| p.id == id)
        .cloned()
        .ok_or_else(|| "找不到指定的服务商".to_string())?;
    let api_key = get_provider_api_key(&id)?;
    let models = fetch_provider_models(&provider, api_key.as_deref()).await?;

    if let Some(target) = providers.iter_mut().find(|p| p.id == id) {
        target.models = models.clone();
        if target.default_model.is_none() {
            target.default_model = models.first().cloned();
        }
        target.updated_at = chrono::Utc::now().to_rfc3339();
        save_providers(&root, &providers)?;
    }

    Ok(models)
}

#[tauri::command]
pub fn ai_behavior_get(app: tauri::AppHandle) -> Result<AiBehaviorSettings, String> {
    let root = app_config_root(&app)?;
    load_behavior(&root)
}

#[tauri::command]
pub fn ai_behavior_save(
    app: tauri::AppHandle,
    settings: AiBehaviorSettings,
) -> Result<AiBehaviorSettings, String> {
    let root = app_config_root(&app)?;
    save_behavior(&root, &settings)
}

#[tauri::command]
pub async fn ai_chat_stream_start(
    app: tauri::AppHandle,
    req: AiChatStreamRequest,
) -> Result<(), String> {
    let root = app_config_root(&app)?;
    let providers = load_providers(&root)?;
    let provider = providers
        .into_iter()
        .find(|p| p.id == req.provider_id)
        .ok_or_else(|| "找不到选中的 AI 服务商".to_string())?;
    let behavior = load_behavior(&root).unwrap_or_default();
    let api_key = get_provider_api_key(&provider.id)?;

    let mut clean_req = req;
    if behavior.redact_secrets {
        clean_req.system_prompt = clean_req
            .system_prompt
            .map(|s| redact_sensitive_text(&s));
        clean_req.messages = clean_req
            .messages
            .into_iter()
            .map(|m| AiChatMessage {
                role: m.role,
                content: redact_sensitive_text(&m.content),
            })
            .collect();
    }

    let request_id = clean_req.request_id.clone();
    let (cancel_tx, cancel_rx) = oneshot::channel::<()>();
    app.state::<AiRuntimeState>()
        .register(request_id.clone(), cancel_tx);

    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let emit_handle = app_handle.clone();
        let req_id_chunk = request_id.clone();
        let result = stream_chat_completion(
            &provider,
            api_key.as_deref(),
            &clean_req,
            cancel_rx,
            |delta| {
                let _ = emit_handle.emit(
                    "ai-chat-chunk",
                    AiChunkPayload {
                        request_id: req_id_chunk.clone(),
                        delta: delta.to_string(),
                    },
                );
            },
        )
        .await;

        app_handle.state::<AiRuntimeState>().remove(&request_id);

        match result {
            Ok(full_text) => {
                let _ = app_handle.emit(
                    "ai-chat-done",
                    AiDonePayload {
                        request_id,
                        full_text,
                    },
                );
            }
            Err(error) => {
                let _ = app_handle.emit(
                    "ai-chat-error",
                    AiErrorPayload { request_id, error },
                );
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub fn ai_chat_stream_cancel(app: tauri::AppHandle, request_id: String) -> Result<bool, String> {
    Ok(app.state::<AiRuntimeState>().cancel(&request_id))
}
