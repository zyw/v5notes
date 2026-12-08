use crate::ai::config::{AiApiType, AiProviderSaveInput, AiRequestFormat};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkippedImportItem {
    pub name: String,
    pub source_label: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImportSourceStatus {
    pub id: String, // "magpie" | "cc-switch"
    pub label: String,
    pub found: bool,
    pub total_count: usize,
    pub importable_count: usize,
    pub source_path: Option<String>,
    pub providers: Vec<AiProviderSaveInputSummary>,
    pub skipped: Vec<SkippedImportItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedImportResult {
    pub total_count: usize,
    pub importable_count: usize,
    pub providers: Vec<AiProviderSaveInputSummary>,
    pub skipped: Vec<SkippedImportItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderSaveInputSummary {
    pub preset: String,
    pub name: String,
    pub api_type: AiApiType,
    pub base_url: String,
    pub models_url: Option<String>,
    pub proxy_url: Option<String>,
    pub request_format: AiRequestFormat,
    pub models: Vec<String>,
    pub default_model: Option<String>,
    pub api_key: Option<String>,
    pub has_key: bool,
    pub source_label: String,
    pub is_gateway: bool,
    pub note: Option<String>,
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

fn candidate_paths(source_id: &str) -> Vec<PathBuf> {
    let Some(home) = home_dir() else {
        return Vec::new();
    };
    let mut paths = Vec::new();
    match source_id {
        "magpie" => {
            if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
                let xdg_dir = PathBuf::from(xdg).join("magpie");
                paths.push(xdg_dir.join("providers.json"));
                paths.push(xdg_dir.join("config.json"));
            }
            paths.extend([
                home.join(".config").join("magpie").join("providers.json"),
                home.join(".config").join("magpie").join("config.json"),
                home.join(".magpie").join("providers.json"),
                home.join(".magpie").join("config.json"),
                home.join("Library")
                    .join("Application Support")
                    .join("magpie")
                    .join("providers.json"),
            ]);
        }
        "cc-switch" => {
            paths.extend([
                home.join(".cc-switch").join("cc-switch.db"),
                home.join(".cc-switch").join("config.json"),
                home.join(".cc-switch").join("providers.json"),
                home.join(".cc-switch").join("settings.json"),
                home.join(".config").join("cc-switch").join("cc-switch.db"),
                home.join(".config").join("cc-switch").join("config.json"),
                home.join("Library")
                    .join("Application Support")
                    .join("cc-switch")
                    .join("cc-switch.db"),
                home.join("Library")
                    .join("Application Support")
                    .join("cc-switch")
                    .join("config.json"),
            ]);
        }
        _ => {}
    }
    paths
}

pub fn probe_local_sources() -> Vec<LocalImportSourceStatus> {
    [("magpie", "magpie"), ("cc-switch", "cc-switch")]
        .into_iter()
        .map(|(id, label)| probe_one_source(id, label))
        .collect()
}

fn probe_one_source(id: &str, label: &str) -> LocalImportSourceStatus {
    for path in candidate_paths(id) {
        if !path.is_file() {
            continue;
        }
        let parsed = if is_sqlite_path(&path) {
            parse_cc_switch_sqlite(&path, label)
        } else if let Ok(raw) = std::fs::read_to_string(&path) {
            if id == "magpie" {
                let settings_path = path.parent().map(|d| d.join("settings.json"));
                parse_magpie_providers_json(&raw, settings_path.as_deref())
            } else {
                parse_generic_providers_json(&raw, label)
            }
        } else {
            continue;
        };

        if let Ok(res) = parsed {
            if res.total_count > 0 {
                return LocalImportSourceStatus {
                    id: id.to_string(),
                    label: label.to_string(),
                    found: true,
                    total_count: res.total_count,
                    importable_count: res.importable_count,
                    source_path: Some(path.to_string_lossy().to_string()),
                    providers: res.providers,
                    skipped: res.skipped,
                };
            }
        }
    }
    LocalImportSourceStatus {
        id: id.to_string(),
        label: label.to_string(),
        found: false,
        total_count: 0,
        importable_count: 0,
        source_path: None,
        providers: Vec::new(),
        skipped: Vec::new(),
    }
}

fn is_sqlite_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| matches!(e.to_ascii_lowercase().as_str(), "db" | "sqlite" | "sqlite3"))
        .unwrap_or(false)
}

pub fn parse_import_file(path: &Path) -> Result<ParsedImportResult, String> {
    if !path.is_file() {
        return Err("所选文件不存在".into());
    }
    if is_sqlite_path(path) {
        let res = parse_cc_switch_sqlite(path, "cc-switch")?;
        if res.total_count == 0 {
            return Err("数据库中未识别到可导入的 AI 服务商配置".into());
        }
        return Ok(res);
    }

    let raw = std::fs::read_to_string(path).map_err(|e| format!("读取文件失败: {e}"))?;
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let parent_name = path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let looks_like_magpie = parent_name.contains("magpie")
        || file_name.contains("magpie")
        || raw.contains("\"anthropic\"") && (raw.contains("\"chat\"") || raw.contains("\"responses\""));

    let res = if looks_like_magpie {
        let settings_path = path.parent().map(|d| d.join("settings.json"));
        parse_magpie_providers_json(&raw, settings_path.as_deref())?
    } else {
        parse_generic_providers_json(&raw, "文件")?
    };

    if res.total_count == 0 {
        return Err("文件中未识别到可导入的 AI 服务商配置".into());
    }
    Ok(res)
}

fn read_magpie_gateway_settings(settings_path: Option<&Path>) -> (u16, String) {
    let mut port: u16 = 3425;
    let mut key = "magpie".to_string();
    let Some(path) = settings_path else {
        return (port, key);
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return (port, key);
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return (port, key);
    };
    if let Some(p) = val.get("port").and_then(Value::as_u64) {
        if p > 0 && p <= 65535 {
            port = p as u16;
        }
    }
    if let Some(k) = val
        .as_object()
        .and_then(|o| get_str(o, &["gatewayKey", "gateway_key", "apiKey", "api_key", "key"]))
    {
        key = k.to_string();
    }
    (port, key)
}

pub fn parse_magpie_providers_json(
    raw: &str,
    settings_path: Option<&Path>,
) -> Result<ParsedImportResult, String> {
    let val: Value = serde_json::from_str(raw).map_err(|e| format!("JSON 格式无效: {e}"))?;
    let raw_items = extract_raw_provider_items(&val);

    let mut providers = Vec::new();
    let mut skipped = Vec::new();
    let mut gateway_models: Vec<String> = Vec::new();
    let mut gateway_seen: HashSet<String> = HashSet::new();

    for (fallback_name, item) in raw_items {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let display_name = extract_display_name(obj, fallback_name.as_deref());

        if is_disabled_in_source(obj) {
            skipped.push(SkippedImportItem {
                name: display_name,
                source_label: "magpie".to_string(),
                reason: "已在来源中停用".to_string(),
            });
            continue;
        }

        let models = extract_models(obj);
        let default_model = get_str(obj, &["defaultModel", "default_model", "model"])
            .map(str::to_string)
            .or_else(|| models.first().cloned());

        for m in &models {
            if gateway_seen.insert(m.clone()) {
                gateway_models.push(m.clone());
            }
        }

        let anthropic_url = extract_anthropic_url(obj);
        let (openai_url, openai_fmt) = extract_openai_url(obj);

        if anthropic_url.is_none() && openai_url.is_none() {
            skipped.push(SkippedImportItem {
                name: display_name,
                source_label: "magpie".to_string(),
                reason: "没有可用端点".to_string(),
            });
            continue;
        }

        let api_key = extract_api_key(obj);
        let has_key = api_key.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
        let proxy_url = get_str(obj, &["proxyUrl", "proxy_url", "proxy"]).map(str::to_string);
        let models_url = get_str(obj, &["modelsUrl", "models_url"]).map(str::to_string);
        let preset = infer_preset(&display_name, anthropic_url.as_deref().or(openai_url.as_deref()));

        let both = anthropic_url.is_some() && openai_url.is_some();

        if let Some(url) = anthropic_url {
            let name = if both && !display_name.to_ascii_lowercase().contains("anthropic") {
                format!("{display_name} (Anthropic)")
            } else {
                display_name.clone()
            };
            providers.push(AiProviderSaveInputSummary {
                preset: preset.clone(),
                name,
                api_type: AiApiType::Anthropic,
                base_url: url,
                models_url: models_url.clone(),
                proxy_url: proxy_url.clone(),
                request_format: AiRequestFormat::ChatCompletions,
                models: models.clone(),
                default_model: default_model.clone(),
                api_key: api_key.clone(),
                has_key,
                source_label: "magpie".to_string(),
                is_gateway: false,
                note: None,
            });
        }

        if let Some(url) = openai_url {
            let name = if both && !display_name.to_ascii_lowercase().contains("openai") {
                format!("{display_name} (OpenAI)")
            } else {
                display_name
            };
            providers.push(AiProviderSaveInputSummary {
                preset,
                name,
                api_type: AiApiType::OpenaiCompatible,
                base_url: url,
                models_url,
                proxy_url,
                request_format: openai_fmt,
                models,
                default_model,
                api_key,
                has_key,
                source_label: "magpie".to_string(),
                is_gateway: false,
                note: None,
            });
        }
    }

    // 如果检测到 magpie 服务商或配置文件，额外在首位提供本机 magpie 网关入口
    if !providers.is_empty() || !skipped.is_empty() {
        let (port, gateway_key) = read_magpie_gateway_settings(settings_path);
        let default_model = gateway_models.first().cloned();
        providers.insert(
            0,
            AiProviderSaveInputSummary {
                preset: "custom".to_string(),
                name: "magpie".to_string(),
                api_type: AiApiType::Anthropic,
                base_url: format!("http://127.0.0.1:{port}"),
                models_url: Some(format!("http://127.0.0.1:{port}/v1/models")),
                proxy_url: None,
                request_format: AiRequestFormat::ChatCompletions,
                models: gateway_models,
                default_model,
                api_key: Some(gateway_key),
                has_key: true,
                source_label: "magpie 网关".to_string(),
                is_gateway: true,
                note: Some("需要 magpie 正在运行".to_string()),
            },
        );
    }

    let importable_count = providers.len();
    let total_count = importable_count + skipped.len();
    Ok(ParsedImportResult {
        total_count,
        importable_count,
        providers,
        skipped,
    })
}

pub fn parse_generic_providers_json(
    raw: &str,
    source_label: &str,
) -> Result<ParsedImportResult, String> {
    let val: Value = serde_json::from_str(raw).map_err(|e| format!("JSON 格式无效: {e}"))?;
    let raw_items = extract_raw_provider_items(&val);

    let mut providers = Vec::new();
    let mut skipped = Vec::new();

    for (fallback_name, item) in raw_items {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let display_name = extract_display_name(obj, fallback_name.as_deref());

        if is_disabled_in_source(obj) {
            skipped.push(SkippedImportItem {
                name: display_name,
                source_label: source_label.to_string(),
                reason: "已在来源中停用".to_string(),
            });
            continue;
        }

        let anthropic_url = extract_anthropic_url(obj);
        let (openai_url, openai_fmt) = extract_openai_url(obj);

        if anthropic_url.is_none() && openai_url.is_none() {
            skipped.push(SkippedImportItem {
                name: display_name,
                source_label: source_label.to_string(),
                reason: "没有可用端点".to_string(),
            });
            continue;
        }

        let api_key = extract_api_key(obj);
        let has_key = api_key.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
        let models = extract_models(obj);
        let default_model = get_str(obj, &["defaultModel", "default_model", "model"])
            .map(str::to_string)
            .or_else(|| models.first().cloned());
        let proxy_url = get_str(obj, &["proxyUrl", "proxy_url", "proxy"]).map(str::to_string);
        let models_url = get_str(obj, &["modelsUrl", "models_url"]).map(str::to_string);
        let preset = infer_preset(&display_name, anthropic_url.as_deref().or(openai_url.as_deref()));

        let both = anthropic_url.is_some() && openai_url.is_some();

        if let Some(url) = anthropic_url {
            let name = if both {
                format!("{display_name} (Anthropic)")
            } else {
                display_name.clone()
            };
            providers.push(AiProviderSaveInputSummary {
                preset: preset.clone(),
                name,
                api_type: AiApiType::Anthropic,
                base_url: url,
                models_url: models_url.clone(),
                proxy_url: proxy_url.clone(),
                request_format: AiRequestFormat::ChatCompletions,
                models: models.clone(),
                default_model: default_model.clone(),
                api_key: api_key.clone(),
                has_key,
                source_label: source_label.to_string(),
                is_gateway: false,
                note: None,
            });
        }

        if let Some(url) = openai_url {
            let name = if both {
                format!("{display_name} (OpenAI)")
            } else {
                display_name
            };
            providers.push(AiProviderSaveInputSummary {
                preset,
                name,
                api_type: AiApiType::OpenaiCompatible,
                base_url: url,
                models_url,
                proxy_url,
                request_format: openai_fmt,
                models,
                default_model,
                api_key,
                has_key,
                source_label: source_label.to_string(),
                is_gateway: false,
                note: None,
            });
        }
    }

    let importable_count = providers.len();
    let total_count = importable_count + skipped.len();
    Ok(ParsedImportResult {
        total_count,
        importable_count,
        providers,
        skipped,
    })
}

fn parse_cc_switch_sqlite(path: &Path, source_label: &str) -> Result<ParsedImportResult, String> {
    let output = Command::new("sqlite3")
        .arg("-readonly")
        .arg("-json")
        .arg(path)
        .arg("SELECT id, app_type, name, settings_config FROM providers;")
        .output()
        .map_err(|e| format!("调用本机 sqlite3 读取数据库失败: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("读取 cc-switch 数据库失败: {}", stderr.trim()));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Ok(ParsedImportResult {
            total_count: 0,
            importable_count: 0,
            providers: Vec::new(),
            skipped: Vec::new(),
        });
    }

    let rows: Vec<Value> =
        serde_json::from_str(trimmed).map_err(|e| format!("解析 cc-switch 数据行失败: {e}"))?;

    let mut providers = Vec::new();
    let mut skipped = Vec::new();

    for row in rows {
        let Some(obj) = row.as_object() else {
            continue;
        };
        let app_type = get_str(obj, &["app_type"]).unwrap_or("").to_ascii_lowercase();
        let name = get_str(obj, &["name", "id"])
            .unwrap_or("未命名服务商")
            .to_string();
        let cfg_raw = get_str(obj, &["settings_config"]).unwrap_or("{}");
        let cfg_val: Value = serde_json::from_str(cfg_raw).unwrap_or(Value::Null);
        let cfg_obj = cfg_val.as_object();

        let env_obj = cfg_obj
            .and_then(|o| o.get("env"))
            .and_then(Value::as_object);

        let anthropic_url = env_obj
            .and_then(|e| get_str(e, &["ANTHROPIC_BASE_URL"]))
            .filter(|u| is_http_url(u))
            .map(clean_url)
            .or_else(|| cfg_obj.and_then(extract_anthropic_url));

        let (openai_url, openai_fmt) = env_obj
            .and_then(|e| get_str(e, &["OPENAI_BASE_URL", "OPENAI_API_BASE"]))
            .filter(|u| is_http_url(u))
            .map(|u| (Some(clean_url(u)), AiRequestFormat::ChatCompletions))
            .unwrap_or_else(|| {
                cfg_obj
                    .map(extract_openai_url)
                    .unwrap_or((None, AiRequestFormat::ChatCompletions))
            });

        let api_key = env_obj
            .and_then(|e| {
                get_str(
                    e,
                    &[
                        "ANTHROPIC_AUTH_TOKEN",
                        "ANTHROPIC_API_KEY",
                        "OPENAI_API_KEY",
                    ],
                )
            })
            .map(str::to_string)
            .or_else(|| cfg_obj.and_then(extract_api_key));

        let has_key = api_key.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
        let models = cfg_obj.map(extract_models).unwrap_or_default();
        let default_model = cfg_obj
            .and_then(|o| get_str(o, &["model", "defaultModel", "default_model"]))
            .map(str::to_string)
            .or_else(|| {
                env_obj
                    .and_then(|e| get_str(e, &["ANTHROPIC_MODEL", "OPENAI_MODEL"]))
                    .map(str::to_string)
            })
            .or_else(|| models.first().cloned());

        let (api_type, base_url, request_format) = if let Some(url) = anthropic_url {
            (AiApiType::Anthropic, url, AiRequestFormat::ChatCompletions)
        } else if let Some(url) = openai_url {
            (AiApiType::OpenaiCompatible, url, openai_fmt)
        } else {
            skipped.push(SkippedImportItem {
                name,
                source_label: source_label.to_string(),
                reason: "没有可用端点".to_string(),
            });
            continue;
        };

        let label_name = if app_type.is_empty() {
            name
        } else {
            format!("{name} ({app_type})")
        };
        let preset = infer_preset(&label_name, Some(&base_url));
        providers.push(AiProviderSaveInputSummary {
            preset,
            name: label_name,
            api_type,
            base_url,
            models_url: None,
            proxy_url: None,
            request_format,
            models,
            default_model,
            api_key,
            has_key,
            source_label: source_label.to_string(),
            is_gateway: false,
            note: None,
        });
    }

    let importable_count = providers.len();
    let total_count = importable_count + skipped.len();
    Ok(ParsedImportResult {
        total_count,
        importable_count,
        providers,
        skipped,
    })
}

fn extract_raw_provider_items(val: &Value) -> Vec<(Option<String>, &Value)> {
    let mut raw_items: Vec<(Option<String>, &Value)> = Vec::new();
    if let Some(arr) = val.as_array() {
        for item in arr {
            raw_items.push((None, item));
        }
    } else if let Some(obj) = val.as_object() {
        if let Some(arr) = obj.get("providers").and_then(Value::as_array) {
            for item in arr {
                raw_items.push((None, item));
            }
        } else if let Some(map) = obj.get("providers").and_then(Value::as_object) {
            for (k, v) in map {
                raw_items.push((Some(k.clone()), v));
            }
        } else if let Some(arr) = obj.get("profiles").and_then(Value::as_array) {
            for item in arr {
                raw_items.push((None, item));
            }
        } else if obj.contains_key("baseUrl")
            || obj.contains_key("base_url")
            || obj.contains_key("anthropic")
            || obj.contains_key("chat")
            || obj.contains_key("responses")
            || obj.contains_key("apiKey")
            || obj.contains_key("api_key")
            || obj.contains_key("key")
        {
            raw_items.push((None, val));
        } else {
            // 可能是 { "deepseek": { ... }, "openrouter": { ... } } 的顶层映射格式
            for (k, v) in obj {
                if v.is_object() {
                    raw_items.push((Some(k.clone()), v));
                }
            }
        }
    }
    raw_items
}

fn get_str<'a>(obj: &'a serde_json::Map<String, Value>, keys: &[&str]) -> Option<&'a str> {
    for k in keys {
        if let Some(s) = obj.get(*k).and_then(Value::as_str).map(str::trim) {
            if !s.is_empty() {
                return Some(s);
            }
        }
    }
    None
}

fn is_http_url(s: &str) -> bool {
    let lower = s.trim().to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

fn clean_url(s: &str) -> String {
    s.trim().trim_end_matches('/').to_string()
}

fn is_disabled_in_source(obj: &serde_json::Map<String, Value>) -> bool {
    if obj.get("disabled").and_then(Value::as_bool) == Some(true) {
        return true;
    }
    if obj.get("enabled").and_then(Value::as_bool) == Some(false) {
        return true;
    }
    if let Some(status) = get_str(obj, &["status"]) {
        if matches!(status.to_ascii_lowercase().as_str(), "disabled" | "inactive") {
            return true;
        }
    }
    false
}

fn extract_display_name(obj: &serde_json::Map<String, Value>, fallback: Option<&str>) -> String {
    get_str(obj, &["name", "title", "label", "id"])
        .map(str::to_string)
        .or_else(|| fallback.map(str::to_string))
        .unwrap_or_else(|| "导入的服务商".to_string())
}

fn extract_anthropic_url(obj: &serde_json::Map<String, Value>) -> Option<String> {
    if let Some(u) = get_str(
        obj,
        &[
            "anthropic",
            "anthropicUrl",
            "anthropic_url",
            "anthropicBaseUrl",
            "anthropic_base_url",
            "messages",
            "messagesUrl",
        ],
    ) {
        if is_http_url(u) {
            return Some(clean_url(u));
        }
    }
    if let Some(ep) = obj.get("endpoints").and_then(Value::as_object) {
        if let Some(u) = get_str(ep, &["anthropic", "messages"]) {
            if is_http_url(u) {
                return Some(clean_url(u));
            }
        }
    }
    // 兼容仅配置了 baseUrl 且显式声明 apiType=anthropic 的通用 JSON
    let type_str = get_str(obj, &["apiType", "api_type", "type", "protocol"])
        .unwrap_or("")
        .to_ascii_lowercase();
    if let Some(u) = get_str(obj, &["baseUrl", "base_url", "endpoint", "url", "apiBase"]) {
        if is_http_url(u) && (type_str.contains("anthropic") || u.contains("anthropic.com")) {
            return Some(clean_url(u));
        }
    }
    None
}

fn extract_openai_url(obj: &serde_json::Map<String, Value>) -> (Option<String>, AiRequestFormat) {
    if let Some(u) = get_str(
        obj,
        &[
            "chat",
            "openai",
            "openaiUrl",
            "openai_url",
            "openaiBaseUrl",
            "openai_base_url",
            "chatUrl",
        ],
    ) {
        if is_http_url(u) {
            return (Some(clean_url(u)), AiRequestFormat::ChatCompletions);
        }
    }
    if let Some(u) = get_str(obj, &["responses", "responsesUrl", "responses_url"]) {
        if is_http_url(u) {
            return (Some(clean_url(u)), AiRequestFormat::Responses);
        }
    }
    if let Some(ep) = obj.get("endpoints").and_then(Value::as_object) {
        if let Some(u) = get_str(ep, &["chat", "openai"]) {
            if is_http_url(u) {
                return (Some(clean_url(u)), AiRequestFormat::ChatCompletions);
            }
        }
        if let Some(u) = get_str(ep, &["responses"]) {
            if is_http_url(u) {
                return (Some(clean_url(u)), AiRequestFormat::Responses);
            }
        }
    }

    let type_str = get_str(obj, &["apiType", "api_type", "type", "protocol"])
        .unwrap_or("")
        .to_ascii_lowercase();
    if type_str.contains("anthropic") {
        return (None, AiRequestFormat::ChatCompletions);
    }

    if let Some(u) = get_str(obj, &["baseUrl", "base_url", "endpoint", "url", "apiBase"]) {
        if is_http_url(u) && !u.contains("anthropic.com") {
            let fmt_str = get_str(obj, &["requestFormat", "request_format", "format"])
                .unwrap_or("")
                .to_ascii_lowercase();
            let fmt = if fmt_str.contains("response") {
                AiRequestFormat::Responses
            } else {
                AiRequestFormat::ChatCompletions
            };
            return (Some(clean_url(u)), fmt);
        }
    }
    (None, AiRequestFormat::ChatCompletions)
}

fn extract_api_key(obj: &serde_json::Map<String, Value>) -> Option<String> {
    if let Some(k) = get_str(obj, &["apiKey", "api_key", "key", "token"]) {
        return Some(k.to_string());
    }
    if let Some(arr) = obj.get("keys").and_then(Value::as_array) {
        for item in arr {
            if let Some(s) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                return Some(s.to_string());
            }
            if let Some(s) = item
                .as_object()
                .and_then(|o| get_str(o, &["key", "apiKey", "value"]))
            {
                return Some(s.to_string());
            }
        }
    }
    None
}

fn extract_models(obj: &serde_json::Map<String, Value>) -> Vec<String> {
    let mut models = Vec::new();
    let mut seen = HashSet::new();

    if let Some(arr) = obj.get("models").and_then(Value::as_array) {
        for m in arr {
            let candidate = m
                .as_str()
                .or_else(|| m.get("id").and_then(Value::as_str))
                .or_else(|| m.get("name").and_then(Value::as_str))
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if let Some(id) = candidate {
                if seen.insert(id.to_string()) {
                    models.push(id.to_string());
                }
            }
        }
    } else if let Some(map) = obj.get("models").and_then(Value::as_object) {
        for k in map.keys() {
            let id = k.trim();
            if !id.is_empty() && seen.insert(id.to_string()) {
                models.push(id.to_string());
            }
        }
    }

    if let Some(dm) = get_str(obj, &["defaultModel", "default_model", "model"]) {
        if seen.insert(dm.to_string()) {
            models.insert(0, dm.to_string());
        }
    }
    models
}

fn infer_preset(name: &str, url: Option<&str>) -> String {
    let hay = format!("{} {}", name, url.unwrap_or("")).to_ascii_lowercase();
    if hay.contains("deepseek") {
        "deepseek".to_string()
    } else if hay.contains("dashscope") || hay.contains("qwen") || hay.contains("qianwen") {
        "qwen".to_string()
    } else if hay.contains("anthropic.com") {
        "anthropic".to_string()
    } else if hay.contains("api.openai.com") {
        "openai".to_string()
    } else if hay.contains("11434") || hay.contains("ollama") {
        "ollama".to_string()
    } else {
        "custom".to_string()
    }
}

impl From<AiProviderSaveInputSummary> for AiProviderSaveInput {
    fn from(s: AiProviderSaveInputSummary) -> Self {
        Self {
            id: None,
            preset: s.preset,
            name: s.name,
            api_type: s.api_type,
            base_url: s.base_url,
            models_url: s.models_url,
            proxy_url: s.proxy_url,
            request_format: s.request_format,
            enabled: Some(true),
            models: s.models,
            disabled_models: Some(Vec::new()),
            model_thinking: None,
            default_model: s.default_model,
            api_key: s.api_key,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn magpie_splits_dual_endpoints_and_collects_skipped_reasons() {
        let raw = r#"{
            "providers": [
                {
                    "id": "deepseek",
                    "name": "DeepSeek",
                    "anthropic": "https://api.deepseek.com/anthropic",
                    "chat": "https://api.deepseek.com/v1",
                    "key": "sk-test",
                    "models": []
                },
                {
                    "id": "qiniu",
                    "name": "七牛云",
                    "chat": "https://api.qnaigc.com/v1",
                    "key": "sk-qiniu"
                },
                {
                    "id": "cursor",
                    "name": "cursor"
                },
                {
                    "id": "gemini",
                    "name": "Google Gemini",
                    "disabled": true,
                    "chat": "https://generativelanguage.googleapis.com/v1beta/openai"
                }
            ]
        }"#;

        let res = parse_magpie_providers_json(raw, None).expect("parse ok");
        // 1 gateway + 2 deepseek + 1 qiniu = 4 importable; 2 skipped
        assert_eq!(res.importable_count, 4);
        assert_eq!(res.skipped.len(), 2);
        assert_eq!(res.total_count, 6);
        assert_eq!(res.providers[0].name, "magpie");
        assert!(res.providers[0].is_gateway);
        assert_eq!(res.providers[1].name, "DeepSeek (Anthropic)");
        assert_eq!(res.providers[2].name, "DeepSeek (OpenAI)");
        assert_eq!(res.providers[3].name, "七牛云");
        assert_eq!(res.skipped[0].reason, "没有可用端点");
        assert_eq!(res.skipped[1].reason, "已在来源中停用");
    }
}
