use crate::ai::config::{AiApiType, AiProviderSaveInput, AiRequestFormat};
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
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

fn expand_tilde(raw: &str, home: &Path) -> PathBuf {
    if let Some(rest) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        home.join(rest)
    } else if raw == "~" {
        home.to_path_buf()
    } else {
        PathBuf::from(raw)
    }
}

/// 从 `~/.cc-switch/settings.json` 读取用户可能自定义的云同步配置目录
fn read_cc_switch_custom_dir(home: &Path) -> Option<PathBuf> {
    let settings_path = home.join(".cc-switch").join("settings.json");
    let raw = std::fs::read_to_string(settings_path).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    let obj = val.as_object()?;
    let dir_str = get_str(
        obj,
        &[
            "customConfigDir",
            "configDir",
            "dataDir",
            "storageDir",
            "appConfigDir",
        ],
    )?;
    let dir = expand_tilde(dir_str, home);
    if dir.is_dir() {
        Some(dir)
    } else {
        None
    }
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
            }
            paths.extend([
                home.join(".config").join("magpie").join("providers.json"),
                home.join(".magpie").join("providers.json"),
                home.join("Library")
                    .join("Application Support")
                    .join("magpie")
                    .join("providers.json"),
            ]);
        }
        "cc-switch" => {
            if let Some(custom_dir) = read_cc_switch_custom_dir(&home) {
                paths.push(custom_dir.join("cc-switch.db"));
                paths.push(custom_dir.join("config.json"));
            }
            paths.extend([
                home.join(".cc-switch").join("cc-switch.db"),
                home.join(".cc-switch").join("config.json"),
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
            } else if id == "cc-switch" {
                parse_cc_switch_config_json(&raw, label)
                    .or_else(|_| parse_generic_providers_json(&raw, label))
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

    let looks_like_cc_switch = parent_name.contains("cc-switch")
        || file_name.contains("cc-switch")
        || raw.contains("\"settingsConfig\"");

    let looks_like_magpie = !looks_like_cc_switch
        && (parent_name.contains("magpie")
            || file_name.contains("magpie")
            || (raw.contains("\"anthropic\"")
                && (raw.contains("\"chat\"") || raw.contains("\"responses\""))));

    let res = if looks_like_cc_switch {
        parse_cc_switch_config_json(&raw, "cc-switch")
            .or_else(|_| parse_generic_providers_json(&raw, "cc-switch"))?
    } else if looks_like_magpie {
        let settings_path = path.parent().map(|d| d.join("settings.json"));
        parse_magpie_providers_json(&raw, settings_path.as_deref())?
    } else {
        parse_cc_switch_config_json(&raw, "cc-switch")
            .or_else(|_| parse_generic_providers_json(&raw, "文件"))?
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

fn magpie_preset_default_endpoints(
    preset: &str,
) -> (Option<String>, Option<String>, AiRequestFormat) {
    let https = |path: &str| format!("https://{path}");
    match preset.to_ascii_lowercase().as_str() {
        "anthropic" | "claude" => (
            Some(https("api.anthropic.com")),
            None,
            AiRequestFormat::ChatCompletions,
        ),
        "openai" => (
            None,
            Some(https("api.openai.com/v1")),
            AiRequestFormat::Responses,
        ),
        "deepseek" => (
            Some(https("api.deepseek.com/anthropic")),
            Some(https("api.deepseek.com/v1")),
            AiRequestFormat::ChatCompletions,
        ),
        "openrouter" => (
            None,
            Some(https("openrouter.ai/api/v1")),
            AiRequestFormat::ChatCompletions,
        ),
        "moonshot" | "moonshot-cn" | "kimi" => (
            None,
            Some(https("api.moonshot.cn/v1")),
            AiRequestFormat::ChatCompletions,
        ),
        "moonshot-global" => (
            None,
            Some(https("api.moonshot.ai/v1")),
            AiRequestFormat::ChatCompletions,
        ),
        "zhipu" | "glm" | "bigmodel" => (
            None,
            Some(https("open.bigmodel.cn/api/paas/v4")),
            AiRequestFormat::ChatCompletions,
        ),
        "qwen" | "dashscope" | "bailian" => (
            None,
            Some(https("dashscope.aliyuncs.com/compatible-mode/v1")),
            AiRequestFormat::ChatCompletions,
        ),
        "minimax" => (
            None,
            Some(https("api.minimax.chat/v1")),
            AiRequestFormat::ChatCompletions,
        ),
        "siliconflow" => (
            None,
            Some(https("api.siliconflow.cn/v1")),
            AiRequestFormat::ChatCompletions,
        ),
        "groq" => (
            None,
            Some(https("api.groq.com/openai/v1")),
            AiRequestFormat::ChatCompletions,
        ),
        "xai" => (
            None,
            Some(https("api.x.ai/v1")),
            AiRequestFormat::ChatCompletions,
        ),
        "ollama" => (
            None,
            Some(format!("http://127.0.0.1:{}/v1", 11434)),
            AiRequestFormat::ChatCompletions,
        ),
        "lmstudio" | "lm-studio" => (
            None,
            Some(format!("http://127.0.0.1:{}/v1", 1234)),
            AiRequestFormat::ChatCompletions,
        ),
        _ => (None, None, AiRequestFormat::ChatCompletions),
    }
}

struct ExtractedKeyInfo {
    key: Option<String>,
    protocol: Option<String>,
    proxy: Option<String>,
}

fn extract_magpie_key_info(obj: &serde_json::Map<String, Value>) -> ExtractedKeyInfo {
    let provider_protocol = get_str(obj, &["keyProtocol", "key_protocol", "baseAPI", "base_api"])
        .map(|s| s.to_ascii_lowercase());

    // magpie 将主密钥保存在顶层 `key` 字段，附加密钥保存在 `keys` 数组中，优先读取主密钥
    if let Some(primary_key) = get_str(obj, &["apiKey", "api_key", "key", "token"]) {
        return ExtractedKeyInfo {
            key: Some(primary_key.to_string()),
            protocol: provider_protocol,
            proxy: None,
        };
    }

    if let Some(arr) = obj.get("keys").and_then(Value::as_array) {
        for item in arr {
            if let Some(s) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                return ExtractedKeyInfo {
                    key: Some(s.to_string()),
                    protocol: provider_protocol,
                    proxy: None,
                };
            }
            if let Some(kobj) = item.as_object() {
                if kobj.get("off").and_then(Value::as_bool) == Some(true)
                    || is_disabled_in_source(kobj)
                {
                    continue;
                }
                if let Some(s) = get_str(kobj, &["key", "apiKey", "api_key", "value"]) {
                    let key_proto = get_str(kobj, &["protocol"])
                        .map(|p| p.to_ascii_lowercase())
                        .filter(|p| p != "any")
                        .or(provider_protocol);
                    let key_proxy =
                        get_str(kobj, &["proxy", "proxyUrl", "proxy_url"]).map(str::to_string);
                    return ExtractedKeyInfo {
                        key: Some(s.to_string()),
                        protocol: key_proto,
                        proxy: key_proxy,
                    };
                }
            }
        }
    }

    ExtractedKeyInfo {
        key: None,
        protocol: provider_protocol,
        proxy: None,
    }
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
        let provider_slug = get_str(obj, &["id", "preset"])
            .map(str::to_string)
            .or_else(|| fallback_name.clone());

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

        // magpie 网关路由要求使用 `provider/model` 格式
        for m in &models {
            let qualified = if m.contains('/') {
                m.clone()
            } else if let Some(slug) = provider_slug.as_deref().filter(|s| !s.is_empty()) {
                format!("{slug}/{m}")
            } else {
                m.clone()
            };
            if gateway_seen.insert(qualified.clone()) {
                gateway_models.push(qualified);
            }
        }

        let key_info = extract_magpie_key_info(obj);
        let prefer_responses = key_info.protocol.as_deref() == Some("responses");

        let mut anthropic_url = extract_anthropic_url(obj);
        let (mut openai_url, mut openai_fmt) = extract_openai_url_with_pref(obj, prefer_responses);

        if anthropic_url.is_none() && openai_url.is_none() {
            if let Some(preset_name) = get_str(obj, &["preset"]) {
                let (p_anth, p_oai, p_fmt) = magpie_preset_default_endpoints(preset_name);
                if let Some(u) = p_anth {
                    anthropic_url = Some(u.to_string());
                }
                if let Some(u) = p_oai {
                    openai_url = Some(u.to_string());
                    openai_fmt = if prefer_responses {
                        AiRequestFormat::Responses
                    } else {
                        p_fmt
                    };
                }
            }
        }

        if anthropic_url.is_none() && openai_url.is_none() {
            let is_gemini_only = get_str(obj, &["gemini", "geminiUrl", "gemini_url"])
                .map(is_http_url)
                .unwrap_or(false)
                || get_str(obj, &["preset"])
                    .map(|p| matches!(p.to_ascii_lowercase().as_str(), "gemini" | "google" | "vertex"))
                    .unwrap_or(false);
            skipped.push(SkippedImportItem {
                name: display_name,
                source_label: "magpie".to_string(),
                reason: if is_gemini_only {
                    "暂不支持 Gemini 原生协议".to_string()
                } else {
                    "没有可用端点".to_string()
                },
            });
            continue;
        }

        let api_key = key_info.key;
        let has_key = api_key.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
        let proxy_url = get_str(obj, &["proxyUrl", "proxy_url", "proxy"])
            .map(str::to_string)
            .or(key_info.proxy);
        let models_url = get_str(obj, &["modelsUrl", "models_url"]).map(str::to_string);
        let preset = infer_preset(
            &display_name,
            anthropic_url.as_deref().or(openai_url.as_deref()),
        );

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
                note: Some("需要 magpie 正在运行；可刷新模型获取订阅与路由组".to_string()),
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

#[derive(Default)]
struct CodexTomlExtracted {
    base_url: Option<String>,
    wire_api: Option<String>,
    model: Option<String>,
    bearer_token: Option<String>,
}

fn strip_toml_comment(line: &str) -> &str {
    let mut in_double = false;
    let mut in_single = false;
    let mut escaped = false;
    for (idx, ch) in line.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match ch {
            '\\' if in_double => escaped = true,
            '"' if !in_single => in_double = !in_double,
            '\'' if !in_double => in_single = !in_single,
            '#' if !in_double && !in_single => return &line[..idx],
            _ => {}
        }
    }
    line
}

fn parse_toml_string_value(raw: &str) -> Option<String> {
    let v = raw.trim();
    if v.len() >= 2 && v.starts_with('"') && v.ends_with('"') {
        let inner = &v[1..v.len() - 1];
        return Some(inner.replace("\\\"", "\"").replace("\\\\", "\\"));
    }
    if v.len() >= 2 && v.starts_with('\'') && v.ends_with('\'') {
        return Some(v[1..v.len() - 1].to_string());
    }
    None
}

/// 轻量解析 Codex `config.toml`，按顶层 `model_provider` 精准读取对应 `[model_providers.<id>]` 段落
fn parse_codex_toml(toml_text: &str) -> CodexTomlExtracted {
    let mut top_model_provider: Option<String> = None;
    let mut top_model: Option<String> = None;
    let mut current_section: Option<String> = None;
    let mut section_order: Vec<String> = Vec::new();
    let mut sections: HashMap<String, HashMap<String, String>> = HashMap::new();

    for raw_line in toml_text.lines() {
        let line = strip_toml_comment(raw_line).trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') && !line.starts_with("[[") {
            let header = line[1..line.len() - 1].trim();
            if let Some(rest) = header.strip_prefix("model_providers.") {
                let sec_name = rest.trim().trim_matches('"').trim_matches('\'').to_string();
                if !sections.contains_key(&sec_name) {
                    section_order.push(sec_name.clone());
                }
                current_section = Some(sec_name);
            } else {
                current_section = Some(format!("__other:{header}"));
            }
            continue;
        }

        let Some((k_raw, v_raw)) = line.split_once('=') else {
            continue;
        };
        let key = k_raw.trim();
        let Some(val) = parse_toml_string_value(v_raw) else {
            continue;
        };
        if val.trim().is_empty() {
            continue;
        }

        match current_section.as_deref() {
            None => match key {
                "model_provider" => top_model_provider = Some(val),
                "model" => top_model = Some(val),
                _ => {}
            },
            Some(sec) if !sec.starts_with("__other:") => {
                sections
                    .entry(sec.to_string())
                    .or_default()
                    .insert(key.to_string(), val);
            }
            _ => {}
        }
    }

    let chosen_map = top_model_provider
        .as_deref()
        .and_then(|name| sections.get(name))
        .or_else(|| {
            section_order
                .iter()
                .find_map(|s| sections.get(s).filter(|m| m.contains_key("base_url")))
        });

    let mut out = CodexTomlExtracted {
        model: top_model,
        ..Default::default()
    };
    if let Some(m) = chosen_map {
        out.base_url = m.get("base_url").cloned();
        out.wire_api = m.get("wire_api").cloned();
        out.bearer_token = m.get("experimental_bearer_token").cloned();
    }
    out
}

fn parse_cc_switch_provider_entry(
    app_type_raw: &str,
    name: String,
    cfg_val: &Value,
    meta_val: Option<&Value>,
    source_label: &str,
) -> Result<AiProviderSaveInputSummary, SkippedImportItem> {
    let app_type = app_type_raw.trim().to_ascii_lowercase();
    let cfg_obj = cfg_val.as_object();
    let meta_obj = meta_val.and_then(Value::as_object);

    let make_skip = |reason: &str| SkippedImportItem {
        name: if app_type.is_empty() {
            name.clone()
        } else {
            format!("{name} ({app_type})")
        },
        source_label: source_label.to_string(),
        reason: reason.to_string(),
    };

    if let Some(obj) = cfg_obj {
        if is_disabled_in_source(obj) {
            return Err(make_skip("已在来源中停用"));
        }
    }

    let env_obj = cfg_obj.and_then(|o| o.get("env")).and_then(Value::as_object);
    let options_obj = cfg_obj
        .and_then(|o| o.get("options"))
        .and_then(Value::as_object);
    let settings_obj = cfg_obj
        .and_then(|o| o.get("settings"))
        .and_then(Value::as_object);
    let auth_obj = cfg_obj
        .and_then(|o| o.get("auth"))
        .and_then(Value::as_object);

    let mut models = cfg_obj.map(extract_models).unwrap_or_default();
    let mut default_model = cfg_obj
        .and_then(|o| get_str(o, &["model", "defaultModel", "default_model"]))
        .map(str::to_string);

    let label_name = if app_type.is_empty() {
        name.clone()
    } else {
        format!("{name} ({app_type})")
    };

    // 1. Codex：settings_config = { auth: { OPENAI_API_KEY }, config: "<TOML>" }
    if app_type == "codex" {
        let toml_text = cfg_obj.and_then(|o| o.get("config")).and_then(Value::as_str);
        let parsed = toml_text.map(parse_codex_toml).unwrap_or_default();

        let base_url = parsed
            .base_url
            .as_deref()
            .filter(|u| is_http_url(u))
            .map(clean_url)
            .or_else(|| {
                env_obj
                    .and_then(|e| get_str(e, &["OPENAI_BASE_URL", "OPENAI_API_BASE"]))
                    .filter(|u| is_http_url(u))
                    .map(clean_url)
            })
            .or_else(|| cfg_obj.and_then(|o| extract_openai_url(o).0));

        let Some(url) = base_url else {
            return Err(make_skip("没有可用端点"));
        };

        let request_format = match parsed
            .wire_api
            .as_deref()
            .unwrap_or("responses")
            .to_ascii_lowercase()
            .as_str()
        {
            "chat" | "chat_completions" | "chat-completions" => AiRequestFormat::ChatCompletions,
            _ => AiRequestFormat::Responses,
        };

        let api_key = auth_obj
            .and_then(|a| get_str(a, &["OPENAI_API_KEY", "apiKey", "api_key"]))
            .map(str::to_string)
            .or(parsed.bearer_token)
            .or_else(|| {
                env_obj
                    .and_then(|e| get_str(e, &["OPENAI_API_KEY"]))
                    .map(str::to_string)
            })
            .or_else(|| cfg_obj.and_then(extract_api_key));

        if let Some(m) = parsed.model {
            if !models.contains(&m) {
                models.insert(0, m.clone());
            }
            if default_model.is_none() {
                default_model = Some(m);
            }
        }
        let default_model = default_model.or_else(|| models.first().cloned());
        let has_key = api_key.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
        let preset = infer_preset(&label_name, Some(&url));

        return Ok(AiProviderSaveInputSummary {
            preset,
            name: label_name,
            api_type: AiApiType::OpenaiCompatible,
            base_url: url,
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

    // 2. Gemini / Agy 原生协议检测
    if matches!(app_type.as_str(), "gemini" | "agy") {
        let has_gemini = env_obj
            .and_then(|e| get_str(e, &["GOOGLE_GEMINI_BASE_URL", "GEMINI_API_KEY"]))
            .is_some();
        if has_gemini {
            return Err(make_skip("暂不支持 Gemini 原生协议"));
        }
    }

    // 3. OpenCode (V1: options / npm, V2: settings / package) & DeepSeek Harness (dsh: options)
    if matches!(
        app_type.as_str(),
        "opencode" | "dsh" | "openclaw" | "pi" | "hermes" | "kimi" | "minimax"
    ) || options_obj.is_some()
        || settings_obj.is_some()
    {
        let nested_url = settings_obj
            .and_then(|s| get_str(s, &["baseURL", "baseUrl", "base_url", "url"]))
            .or_else(|| {
                options_obj.and_then(|o| get_str(o, &["baseURL", "baseUrl", "base_url", "url"]))
            })
            .filter(|u| is_http_url(u))
            .map(clean_url);

        if let Some(url) = nested_url {
            let pkg_hint = cfg_obj
                .and_then(|o| get_str(o, &["package", "npm", "api", "protocol"]))
                .unwrap_or("")
                .to_ascii_lowercase();

            if (pkg_hint.contains("google") || pkg_hint.contains("gemini"))
                && !pkg_hint.contains("openai")
                && !url.contains("openai")
            {
                return Err(make_skip("暂不支持 Gemini 原生协议"));
            }

            let api_type = if pkg_hint.contains("anthropic") || url.contains("anthropic.com") {
                AiApiType::Anthropic
            } else {
                AiApiType::OpenaiCompatible
            };

            let api_key = settings_obj
                .and_then(|s| get_str(s, &["apiKey", "api_key", "key", "token"]))
                .or_else(|| {
                    options_obj.and_then(|o| get_str(o, &["apiKey", "api_key", "key", "token"]))
                })
                .map(str::to_string)
                .or_else(|| cfg_obj.and_then(extract_api_key));

            let has_key = api_key.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
            let default_model = default_model.or_else(|| models.first().cloned());
            let preset = infer_preset(&label_name, Some(&url));

            return Ok(AiProviderSaveInputSummary {
                preset,
                name: label_name,
                api_type,
                base_url: url,
                models_url: None,
                proxy_url: None,
                request_format: AiRequestFormat::ChatCompletions,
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

    // 4. Claude / 通用 env + meta.apiFormat 处理
    let declared_api_format = meta_obj
        .and_then(|m| get_str(m, &["apiFormat", "api_format"]))
        .or_else(|| cfg_obj.and_then(|o| get_str(o, &["apiFormat", "api_format"])))
        .map(|s| s.to_ascii_lowercase());

    if declared_api_format.as_deref() == Some("gemini_native") {
        return Err(make_skip("暂不支持 Gemini 原生协议"));
    }

    if let Some(env) = env_obj {
        for key in [
            "ANTHROPIC_MODEL",
            "ANTHROPIC_DEFAULT_SONNET_MODEL",
            "ANTHROPIC_DEFAULT_OPUS_MODEL",
            "ANTHROPIC_DEFAULT_HAIKU_MODEL",
            "OPENAI_MODEL",
        ] {
            if let Some(m) = get_str(env, &[key]) {
                if !models.iter().any(|x| x == m) {
                    models.push(m.to_string());
                }
            }
        }
    }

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

    let default_model = default_model
        .or_else(|| {
            env_obj
                .and_then(|e| {
                    get_str(
                        e,
                        &[
                            "ANTHROPIC_MODEL",
                            "ANTHROPIC_DEFAULT_SONNET_MODEL",
                            "OPENAI_MODEL",
                        ],
                    )
                })
                .map(str::to_string)
        })
        .or_else(|| models.first().cloned());

    let (api_type, base_url, request_format) = match declared_api_format.as_deref() {
        Some("openai_chat") => {
            let Some(url) = openai_url.or(anthropic_url) else {
                return Err(make_skip("没有可用端点"));
            };
            (
                AiApiType::OpenaiCompatible,
                url,
                AiRequestFormat::ChatCompletions,
            )
        }
        Some("openai_responses") => {
            let Some(url) = openai_url.or(anthropic_url) else {
                return Err(make_skip("没有可用端点"));
            };
            (AiApiType::OpenaiCompatible, url, AiRequestFormat::Responses)
        }
        _ => {
            if let Some(url) = anthropic_url {
                (AiApiType::Anthropic, url, AiRequestFormat::ChatCompletions)
            } else if let Some(url) = openai_url {
                (AiApiType::OpenaiCompatible, url, openai_fmt)
            } else {
                return Err(make_skip("没有可用端点"));
            }
        }
    };

    let has_key = api_key.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
    let preset = infer_preset(&label_name, Some(&base_url));
    Ok(AiProviderSaveInputSummary {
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
    })
}

/// 解析 cc-switch 旧版 `config.json`（按应用分桶，如 `claude.providers.<id>.settingsConfig`）
pub fn parse_cc_switch_config_json(
    raw: &str,
    source_label: &str,
) -> Result<ParsedImportResult, String> {
    let val: Value = serde_json::from_str(raw).map_err(|e| format!("JSON 格式无效: {e}"))?;
    let Some(root) = val.as_object() else {
        return Err("不是有效的 cc-switch config.json".into());
    };

    let app_buckets = [
        "claude",
        "codex",
        "gemini",
        "opencode",
        "openclaw",
        "dsh",
        "grok",
        "hermes",
        "pi",
        "kimi",
        "minimax",
    ];

    let mut matched_bucket = false;
    let mut providers = Vec::new();
    let mut skipped = Vec::new();

    for app_key in app_buckets {
        let Some(bucket) = root.get(app_key).and_then(Value::as_object) else {
            continue;
        };
        let Some(prov_val) = bucket.get("providers") else {
            continue;
        };
        matched_bucket = true;

        let entries: Vec<(Option<String>, &Value)> = if let Some(map) = prov_val.as_object() {
            map.iter().map(|(k, v)| (Some(k.clone()), v)).collect()
        } else if let Some(arr) = prov_val.as_array() {
            arr.iter().map(|v| (None, v)).collect()
        } else {
            Vec::new()
        };

        for (fallback_id, entry) in entries {
            let Some(eobj) = entry.as_object() else {
                continue;
            };
            let name = extract_display_name(eobj, fallback_id.as_deref());
            let cfg_val = eobj
                .get("settingsConfig")
                .or_else(|| eobj.get("settings_config"))
                .unwrap_or(entry);
            let meta_val = eobj.get("meta");

            match parse_cc_switch_provider_entry(app_key, name, cfg_val, meta_val, source_label) {
                Ok(item) => providers.push(item),
                Err(skip) => skipped.push(skip),
            }
        }
    }

    if !matched_bucket {
        return Err("未检测到 cc-switch 应用分桶结构".into());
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

fn query_cc_switch_rows(path: &Path) -> Result<String, String> {
    let primary = Command::new("sqlite3")
        .arg("-readonly")
        .arg("-json")
        .arg(path)
        .arg("SELECT id, app_type, name, settings_config, meta FROM providers;")
        .output()
        .map_err(|e| format!("调用本机 sqlite3 读取数据库失败: {e}"))?;

    if primary.status.success() {
        return Ok(String::from_utf8_lossy(&primary.stdout).to_string());
    }

    let fallback = Command::new("sqlite3")
        .arg("-readonly")
        .arg("-json")
        .arg(path)
        .arg("SELECT id, app_type, name, settings_config FROM providers;")
        .output()
        .map_err(|e| format!("调用本机 sqlite3 读取数据库失败: {e}"))?;

    if !fallback.status.success() {
        let stderr = String::from_utf8_lossy(&fallback.stderr);
        return Err(format!("读取 cc-switch 数据库失败: {}", stderr.trim()));
    }
    Ok(String::from_utf8_lossy(&fallback.stdout).to_string())
}

fn parse_cc_switch_sqlite(path: &Path, source_label: &str) -> Result<ParsedImportResult, String> {
    let stdout = query_cc_switch_rows(path)?;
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
        let app_type = get_str(obj, &["app_type"]).unwrap_or("");
        let name = get_str(obj, &["name", "id"])
            .unwrap_or("未命名服务商")
            .to_string();
        let cfg_raw = get_str(obj, &["settings_config"]).unwrap_or("{}");
        let cfg_val: Value = serde_json::from_str(cfg_raw).unwrap_or(Value::Null);
        let meta_val: Option<Value> =
            get_str(obj, &["meta"]).and_then(|s| serde_json::from_str(s).ok());

        match parse_cc_switch_provider_entry(
            app_type,
            name,
            &cfg_val,
            meta_val.as_ref(),
            source_label,
        ) {
            Ok(item) => providers.push(item),
            Err(skip) => skipped.push(skip),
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
    extract_openai_url_with_pref(obj, false)
}

fn extract_openai_url_with_pref(
    obj: &serde_json::Map<String, Value>,
    prefer_responses: bool,
) -> (Option<String>, AiRequestFormat) {
    let chat_url = get_str(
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
    )
    .filter(|u| is_http_url(u))
    .map(clean_url)
    .or_else(|| {
        obj.get("endpoints")
            .and_then(Value::as_object)
            .and_then(|ep| get_str(ep, &["chat", "openai"]))
            .filter(|u| is_http_url(u))
            .map(clean_url)
    });

    let responses_url = get_str(obj, &["responses", "responsesUrl", "responses_url"])
        .filter(|u| is_http_url(u))
        .map(clean_url)
        .or_else(|| {
            obj.get("endpoints")
                .and_then(Value::as_object)
                .and_then(|ep| get_str(ep, &["responses"]))
                .filter(|u| is_http_url(u))
                .map(clean_url)
        });

    if prefer_responses {
        if let Some(u) = responses_url {
            return (Some(u), AiRequestFormat::Responses);
        }
        if let Some(u) = chat_url {
            return (Some(u), AiRequestFormat::ChatCompletions);
        }
    } else {
        if let Some(u) = chat_url {
            return (Some(u), AiRequestFormat::ChatCompletions);
        }
        if let Some(u) = responses_url {
            return (Some(u), AiRequestFormat::Responses);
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
            let fmt = if prefer_responses || fmt_str.contains("response") {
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
            if let Some(kobj) = item.as_object() {
                if kobj.get("off").and_then(Value::as_bool) == Some(true)
                    || is_disabled_in_source(kobj)
                {
                    continue;
                }
                if let Some(s) = get_str(kobj, &["key", "apiKey", "api_key", "value"]) {
                    return Some(s.to_string());
                }
            }
        }
    }
    None
}

fn push_models_from_value(val: &Value, models: &mut Vec<String>, seen: &mut HashSet<String>) {
    if let Some(arr) = val.as_array() {
        for m in arr {
            let candidate = m
                .as_str()
                .or_else(|| m.get("modelID").and_then(Value::as_str))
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
    } else if let Some(map) = val.as_object() {
        for (k, v) in map {
            let candidate = v
                .get("modelID")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| k.trim());
            if !candidate.is_empty() && seen.insert(candidate.to_string()) {
                models.push(candidate.to_string());
            }
        }
    }
}

fn extract_models(obj: &serde_json::Map<String, Value>) -> Vec<String> {
    let mut models = Vec::new();
    let mut seen = HashSet::new();

    if let Some(val) = obj.get("models") {
        push_models_from_value(val, &mut models, &mut seen);
    }
    if models.is_empty() {
        if let Some(val) = obj.get("pickedFrom") {
            push_models_from_value(val, &mut models, &mut seen);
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
            custom_models: None,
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
