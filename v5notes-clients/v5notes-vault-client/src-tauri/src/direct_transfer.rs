use std::collections::HashMap;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue};

const TRANSFER_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const TRANSFER_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectPutResult {
    pub status: u16,
    pub etag: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectGetResult {
    pub status: u16,
    pub bytes: Vec<u8>,
    pub content_range: Option<String>,
    pub etag: Option<String>,
}

pub(crate) fn validate_http_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("仅支持 http:// 或 https:// 直传地址".into());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("直传地址包含非法字符".into());
    }
    Ok(trimmed)
}

fn build_headers(raw: &HashMap<String, String>) -> Result<HeaderMap, String> {
    let mut map = HeaderMap::new();
    for (k, v) in raw {
        let name = HeaderName::from_bytes(k.trim().as_bytes())
            .map_err(|_| format!("无效请求头名称: {k}"))?;
        let val = HeaderValue::from_str(v.trim())
            .map_err(|_| format!("无效请求头值: {k}"))?;
        map.insert(name, val);
    }
    Ok(map)
}

fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(TRANSFER_CONNECT_TIMEOUT)
        .timeout(TRANSFER_TIMEOUT)
        .build()
        .map_err(|e| format!("初始化直传 HTTP 客户端失败: {e}"))
}

/// 使用原生 reqwest 将字节 PUT 到对象存储预签名 URL，绕开 WebView CORS 限制且不附加后端鉴权头。
#[tauri::command]
pub async fn vault_http_put_bytes(
    url: String,
    headers: HashMap<String, String>,
    bytes: Vec<u8>,
) -> Result<DirectPutResult, String> {
    let target = validate_http_url(&url)?;
    let header_map = build_headers(&headers)?;
    let client = build_client()?;

    let resp = client
        .put(target)
        .headers(header_map)
        .body(bytes)
        .send()
        .await
        .map_err(|e| format!("对象存储直传 PUT 请求失败: {e}"))?;

    let status = resp.status().as_u16();
    let etag = resp
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());

    Ok(DirectPutResult { status, etag })
}

/// 使用原生 reqwest 从对象存储预签名 URL 下载字节（支持自定义 Range 请求头）。
#[tauri::command]
pub async fn vault_http_get_bytes(
    url: String,
    headers: HashMap<String, String>,
) -> Result<DirectGetResult, String> {
    let target = validate_http_url(&url)?;
    let header_map = build_headers(&headers)?;
    let client = build_client()?;

    let resp = client
        .get(target)
        .headers(header_map)
        .send()
        .await
        .map_err(|e| format!("对象存储直连 GET 请求失败: {e}"))?;

    let status = resp.status().as_u16();
    let content_range = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let etag = resp
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取对象存储响应体失败: {e}"))?
        .to_vec();

    Ok(DirectGetResult {
        status,
        bytes,
        content_range,
        etag,
    })
}

#[cfg(test)]
mod tests {
    use super::validate_http_url;

    #[test]
    fn validates_http_and_https_only() {
        assert!(validate_http_url("https://oss.v5notes.test/a/b?sig=1").is_ok());
        assert!(validate_http_url("http://minio.v5notes.test/bucket/key").is_ok());
        assert!(validate_http_url("ftp://oss.v5notes.test/a").is_err());
        assert!(validate_http_url("https://oss.v5notes.test/bad space").is_err());
        assert!(validate_http_url("").is_err());
    }
}
