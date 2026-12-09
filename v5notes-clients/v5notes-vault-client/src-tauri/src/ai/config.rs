use crate::secrets;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AiApiType {
    OpenaiCompatible,
    Anthropic,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AiRequestFormat {
    ChatCompletions,
    Responses,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderConfig {
    pub id: String,
    pub preset: String,
    pub name: String,
    pub api_type: AiApiType,
    pub base_url: String,
    #[serde(default)]
    pub models_url: Option<String>,
    #[serde(default)]
    pub proxy_url: Option<String>,
    pub request_format: AiRequestFormat,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default)]
    pub custom_models: Vec<String>,
    #[serde(default)]
    pub disabled_models: Vec<String>,
    #[serde(default)]
    pub model_thinking: HashMap<String, String>,
    #[serde(default)]
    pub default_model: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderPublic {
    pub id: String,
    pub preset: String,
    pub name: String,
    pub api_type: AiApiType,
    pub base_url: String,
    pub models_url: Option<String>,
    pub proxy_url: Option<String>,
    pub request_format: AiRequestFormat,
    pub enabled: bool,
    pub models: Vec<String>,
    pub custom_models: Vec<String>,
    pub disabled_models: Vec<String>,
    pub model_thinking: HashMap<String, String>,
    pub default_model: Option<String>,
    pub has_api_key: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderSaveInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default = "default_preset")]
    pub preset: String,
    pub name: String,
    pub api_type: AiApiType,
    pub base_url: String,
    #[serde(default)]
    pub models_url: Option<String>,
    #[serde(default)]
    pub proxy_url: Option<String>,
    #[serde(default = "default_request_format")]
    pub request_format: AiRequestFormat,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default)]
    pub custom_models: Option<Vec<String>>,
    #[serde(default)]
    pub disabled_models: Option<Vec<String>>,
    #[serde(default)]
    pub model_thinking: Option<HashMap<String, String>>,
    #[serde(default)]
    pub default_model: Option<String>,
    #[serde(default)]
    pub api_key: Option<String>,
}

fn default_true() -> bool {
    true
}

fn default_preset() -> String {
    "custom".to_string()
}

fn default_request_format() -> AiRequestFormat {
    AiRequestFormat::ChatCompletions
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AiRiskLevel {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AiNoteContextMode {
    Off,
    #[serde(rename = "60")]
    Lines60,
    #[serde(rename = "120")]
    Lines120,
    Full,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AiSendKey {
    Enter,
    ModEnter,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "kebab-case")]
pub enum AiThinkingLevel {
    Off,
    #[default]
    Default,
    High,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiBehaviorSettings {
    pub auto_exec_risk: AiRiskLevel,
    pub max_steps: u32,
    pub max_referenced_notes: u32,
    pub active_note_context: AiNoteContextMode,
    pub max_text_attachment_mib: u32,
    pub send_key: AiSendKey,
    pub redact_secrets: bool,
    pub save_history: bool,
    #[serde(default)]
    pub active_provider_id: Option<String>,
    #[serde(default)]
    pub active_model: Option<String>,
    #[serde(default)]
    pub thinking_level: AiThinkingLevel,
}

impl Default for AiBehaviorSettings {
    fn default() -> Self {
        Self {
            auto_exec_risk: AiRiskLevel::Low,
            max_steps: 30,
            max_referenced_notes: 7,
            active_note_context: AiNoteContextMode::Lines60,
            max_text_attachment_mib: 4,
            send_key: AiSendKey::Enter,
            redact_secrets: true,
            save_history: true,
            active_provider_id: None,
            active_model: None,
            thinking_level: AiThinkingLevel::Default,
        }
    }
}

impl AiBehaviorSettings {
    pub fn normalized(mut self) -> Self {
        self.max_steps = self.max_steps.clamp(1, 100);
        self.max_referenced_notes = self.max_referenced_notes.clamp(1, 64);
        self.max_text_attachment_mib = match self.max_text_attachment_mib {
            1 => 1,
            8 => 8,
            _ => 4,
        };
        self
    }
}

pub fn ai_config_dir(base_dir: &Path) -> PathBuf {
    base_dir.join("ai")
}

pub fn providers_file(base_dir: &Path) -> PathBuf {
    ai_config_dir(base_dir).join("providers.json")
}

pub fn behavior_file(base_dir: &Path) -> PathBuf {
    ai_config_dir(base_dir).join("behavior.json")
}

pub fn load_providers(base_dir: &Path) -> Result<Vec<AiProviderConfig>, String> {
    let path = providers_file(base_dir);
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("读取服务商配置失败: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("解析服务商配置失败: {e}"))
}

pub fn save_providers(base_dir: &Path, providers: &[AiProviderConfig]) -> Result<(), String> {
    let dir = ai_config_dir(base_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建 AI 配置目录失败: {e}"))?;
    let json = serde_json::to_string_pretty(providers).map_err(|e| e.to_string())?;
    std::fs::write(providers_file(base_dir), format!("{json}\n"))
        .map_err(|e| format!("写入服务商配置失败: {e}"))
}

pub fn load_behavior(base_dir: &Path) -> Result<AiBehaviorSettings, String> {
    let path = behavior_file(base_dir);
    if !path.is_file() {
        return Ok(AiBehaviorSettings::default());
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("读取 AI 行为配置失败: {e}"))?;
    let parsed: AiBehaviorSettings =
        serde_json::from_str(&raw).map_err(|e| format!("解析 AI 行为配置失败: {e}"))?;
    Ok(parsed.normalized())
}

pub fn save_behavior(
    base_dir: &Path,
    settings: &AiBehaviorSettings,
) -> Result<AiBehaviorSettings, String> {
    let dir = ai_config_dir(base_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建 AI 配置目录失败: {e}"))?;
    let clean = settings.clone().normalized();
    let json = serde_json::to_string_pretty(&clean).map_err(|e| e.to_string())?;
    std::fs::write(behavior_file(base_dir), format!("{json}\n"))
        .map_err(|e| format!("写入 AI 行为配置失败: {e}"))?;
    Ok(clean)
}

static API_KEYS_CACHE: OnceLock<Mutex<HashMap<PathBuf, HashMap<String, String>>>> = OnceLock::new();

fn api_keys_cache() -> &'static Mutex<HashMap<PathBuf, HashMap<String, String>>> {
    API_KEYS_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn read_all_keys_from_file(base_dir: &Path) -> Result<HashMap<String, String>, String> {
    let path = secrets::ai_keys_file(base_dir);
    let Some(raw) = secrets::read_secret_file(&path)? else {
        return Ok(HashMap::new());
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(HashMap::new());
    }
    serde_json::from_str::<HashMap<String, String>>(trimmed)
        .map_err(|e| format!("解析本地凭据密钥映射失败: {e}"))
}

fn write_all_keys_to_file(base_dir: &Path, keys: &HashMap<String, String>) -> Result<(), String> {
    let path = secrets::ai_keys_file(base_dir);
    if keys.is_empty() {
        return secrets::delete_secret_file(&path);
    }
    let payload = serde_json::to_string(keys).map_err(|e| e.to_string())?;
    secrets::write_secret_file(&path, &payload)
}

pub fn set_provider_api_key(
    base_dir: &Path,
    provider_id: &str,
    api_key: &str,
) -> Result<(), String> {
    let mut guard = api_keys_cache()
        .lock()
        .map_err(|_| "获取密钥缓存锁失败".to_string())?;
    let key_path = base_dir.to_path_buf();
    if !guard.contains_key(&key_path) {
        let loaded = read_all_keys_from_file(base_dir)?;
        guard.insert(key_path.clone(), loaded);
    }
    let map = guard.get_mut(&key_path).expect("cache initialized");
    let mut next = map.clone();
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        next.remove(provider_id);
    } else {
        next.insert(provider_id.to_string(), trimmed.to_string());
    }
    write_all_keys_to_file(base_dir, &next)?;
    *map = next;
    Ok(())
}

pub fn get_provider_api_key(
    base_dir: &Path,
    provider_id: &str,
) -> Result<Option<String>, String> {
    let mut guard = api_keys_cache()
        .lock()
        .map_err(|_| "获取密钥缓存锁失败".to_string())?;
    let key_path = base_dir.to_path_buf();
    if !guard.contains_key(&key_path) {
        let loaded = read_all_keys_from_file(base_dir)?;
        guard.insert(key_path.clone(), loaded);
    }
    Ok(guard
        .get(&key_path)
        .and_then(|map| map.get(provider_id))
        .filter(|s| !s.is_empty())
        .cloned())
}

pub fn delete_provider_api_key(base_dir: &Path, provider_id: &str) {
    if let Ok(mut guard) = api_keys_cache().lock() {
        let key_path = base_dir.to_path_buf();
        if !guard.contains_key(&key_path) {
            if let Ok(loaded) = read_all_keys_from_file(base_dir) {
                guard.insert(key_path.clone(), loaded);
            }
        }
        if let Some(map) = guard.get_mut(&key_path) {
            if map.remove(provider_id).is_some() {
                let _ = write_all_keys_to_file(base_dir, map);
            }
        }
    }
}

pub fn to_public_provider(base_dir: &Path, config: &AiProviderConfig) -> AiProviderPublic {
    let has_api_key = get_provider_api_key(base_dir, &config.id)
        .ok()
        .flatten()
        .is_some();
    AiProviderPublic {
        id: config.id.clone(),
        preset: config.preset.clone(),
        name: config.name.clone(),
        api_type: config.api_type.clone(),
        base_url: config.base_url.clone(),
        models_url: config.models_url.clone(),
        proxy_url: config.proxy_url.clone(),
        request_format: config.request_format.clone(),
        enabled: config.enabled,
        models: config.models.clone(),
        custom_models: config.custom_models.clone(),
        disabled_models: config.disabled_models.clone(),
        model_thinking: config.model_thinking.clone(),
        default_model: config.default_model.clone(),
        has_api_key,
        created_at: config.created_at.clone(),
        updated_at: config.updated_at.clone(),
    }
}

pub fn validate_provider_url(url: &str, field_label: &str) -> Result<String, String> {
    let trimmed = url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(format!("{field_label}不能为空"));
    }
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err(format!("{field_label}必须以 http:// 或 https:// 开头"));
    }
    if trimmed.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
        return Err(format!("{field_label}包含非法空白或控制字符"));
    }
    Ok(trimmed.to_string())
}

pub fn validate_proxy_url(proxy: &Option<String>) -> Result<Option<String>, String> {
    let Some(raw) = proxy.as_deref() else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("socks5://")
        || lower.starts_with("socks5h://"))
    {
        return Err("代理地址仅支持 http://、https:// 或 socks5://".into());
    }
    Ok(Some(trimmed.to_string()))
}

pub fn generate_provider_id() -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    let suffix: u64 = rng.gen();
    format!("prov_{:016x}", suffix)
}

pub fn normalize_model_list(models: Vec<String>) -> Vec<String> {
    let mut result = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for raw in models {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.to_string()) {
            result.push(trimmed.to_string());
        }
    }
    result
}

pub fn merge_fetched_and_custom_models(fetched: Vec<String>, custom_models: &[String]) -> Vec<String> {
    let mut result = normalize_model_list(fetched);
    let mut seen: std::collections::HashSet<String> = result.iter().cloned().collect();
    for raw in custom_models {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.to_string()) {
            result.push(trimmed.to_string());
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_preserves_custom_models_without_duplicates() {
        let fetched = vec![
            "gpt-4.1".to_string(),
            "gpt-4.1-mini".to_string(),
            "gpt-4.1".to_string(),
        ];
        let custom = vec![
            "gpt-4.1-mini".to_string(),
            "my-finetuned-model".to_string(),
            "  ".to_string(),
            "custom-deepseek".to_string(),
        ];
        let merged = merge_fetched_and_custom_models(fetched, &custom);
        assert_eq!(
            merged,
            vec![
                "gpt-4.1",
                "gpt-4.1-mini",
                "my-finetuned-model",
                "custom-deepseek",
            ]
        );
    }
}
