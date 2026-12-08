use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

const KEYCHAIN_SERVICE: &str = "com.v5notes.vault-client";
const MCP_TOKEN_ACCOUNT: &str = "mcp-http-token";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum McpHttpAccessLevel {
    Observe,
    Ask,
    AllowAll,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum McpStdioPermission {
    ReadOnly,
    WriteNotes,
    AllowAll,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum McpStdioVaultPolicy {
    Deny,
    FollowVault,
    AllowAll,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSettings {
    pub http_enabled: bool,
    #[serde(default)]
    pub http_port: Option<u16>,
    pub http_access_level: McpHttpAccessLevel,
    pub stdio_permission: McpStdioPermission,
    pub stdio_vault_policy: McpStdioVaultPolicy,
    #[serde(default)]
    pub allowed_transfer_dirs: Vec<String>,
    #[serde(default)]
    pub vault_access_overrides: HashMap<String, bool>,
}

impl Default for McpSettings {
    fn default() -> Self {
        Self {
            http_enabled: false,
            http_port: None,
            http_access_level: McpHttpAccessLevel::Observe,
            stdio_permission: McpStdioPermission::ReadOnly,
            stdio_vault_policy: McpStdioVaultPolicy::FollowVault,
            allowed_transfer_dirs: Vec::new(),
            vault_access_overrides: HashMap::new(),
        }
    }
}

pub fn mcp_dir(base_dir: &Path) -> PathBuf {
    base_dir.join("mcp")
}

pub fn mcp_settings_file(base_dir: &Path) -> PathBuf {
    mcp_dir(base_dir).join("settings.json")
}

pub fn load_mcp_settings(base_dir: &Path) -> Result<McpSettings, String> {
    let path = mcp_settings_file(base_dir);
    if !path.is_file() {
        return Ok(McpSettings::default());
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("读取 MCP 配置失败: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("解析 MCP 配置失败: {e}"))
}

pub fn save_mcp_settings(base_dir: &Path, settings: &McpSettings) -> Result<(), String> {
    let dir = mcp_dir(base_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建 MCP 目录失败: {e}"))?;
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    std::fs::write(mcp_settings_file(base_dir), format!("{json}\n"))
        .map_err(|e| format!("写入 MCP 配置失败: {e}"))
}

pub fn generate_bearer_token() -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    let mut bytes = [0u8; 20];
    rng.fill(&mut bytes);
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("v5m_{hex}")
}

pub fn get_or_create_mcp_token() -> Result<String, String> {
    let entry =
        keyring::Entry::new(KEYCHAIN_SERVICE, MCP_TOKEN_ACCOUNT).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(token) if !token.trim().is_empty() => Ok(token),
        Ok(_) | Err(keyring::Error::NoEntry) => {
            let token = generate_bearer_token();
            entry.set_password(&token).map_err(|e| e.to_string())?;
            Ok(token)
        }
        Err(e) => Err(e.to_string()),
    }
}

pub fn reset_mcp_token() -> Result<String, String> {
    let entry =
        keyring::Entry::new(KEYCHAIN_SERVICE, MCP_TOKEN_ACCOUNT).map_err(|e| e.to_string())?;
    let token = generate_bearer_token();
    entry.set_password(&token).map_err(|e| e.to_string())?;
    Ok(token)
}

pub fn mask_token(token: &str) -> String {
    if token.len() <= 10 {
        return "••••••••".into();
    }
    format!("{}••••••••{}", &token[..6], &token[token.len() - 4..])
}

pub fn is_vault_allowed_for_stdio(settings: &McpSettings, vault_root: &str) -> bool {
    match settings.stdio_vault_policy {
        McpStdioVaultPolicy::Deny => false,
        McpStdioVaultPolicy::AllowAll => true,
        McpStdioVaultPolicy::FollowVault => settings
            .vault_access_overrides
            .get(vault_root)
            .copied()
            .unwrap_or(false),
    }
}
