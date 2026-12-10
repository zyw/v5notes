use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue};

const TRANSFER_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const TRANSFER_TIMEOUT: Duration = Duration::from_secs(300);

static SHARED_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectPutResult {
    pub status: u16,
    pub etag: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DirectGetMeta {
    status: u16,
    content_range: Option<String>,
    etag: Option<String>,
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

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub(crate) fn percent_decode(input: &str) -> Result<String, String> {
    let raw = input.as_bytes();
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'%' {
            if i + 2 >= raw.len() {
                return Err("无效的百分比编码".into());
            }
            let hi = hex_val(raw[i + 1]).ok_or_else(|| "无效的百分比编码".to_string())?;
            let lo = hex_val(raw[i + 2]).ok_or_else(|| "无效的百分比编码".to_string())?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(raw[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "百分比解码结果不是有效的 UTF-8".into())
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

fn shared_client() -> Result<&'static reqwest::Client, String> {
    if let Some(client) = SHARED_CLIENT.get() {
        return Ok(client);
    }
    let built = reqwest::Client::builder()
        .connect_timeout(TRANSFER_CONNECT_TIMEOUT)
        .timeout(TRANSFER_TIMEOUT)
        .build()
        .map_err(|e| format!("初始化直传 HTTP 客户端失败: {e}"))?;
    Ok(SHARED_CLIENT.get_or_init(|| built))
}

pub(crate) fn encode_direct_get_frame(
    status: u16,
    content_range: Option<String>,
    etag: Option<String>,
    body: &[u8],
) -> Result<Vec<u8>, String> {
    let meta = DirectGetMeta {
        status,
        content_range,
        etag,
    };
    let meta_bytes =
        serde_json::to_vec(&meta).map_err(|e| format!("序列化直连响应元数据失败: {e}"))?;
    let meta_len = u32::try_from(meta_bytes.len())
        .map_err(|_| "直连响应元数据过长".to_string())?;
    let mut frame = Vec::with_capacity(4 + meta_bytes.len() + body.len());
    frame.extend_from_slice(&meta_len.to_be_bytes());
    frame.extend_from_slice(&meta_bytes);
    frame.extend_from_slice(body);
    Ok(frame)
}

/// 使用原生 reqwest 将原始二进制字节 PUT 到对象存储预签名 URL，绕开 WebView CORS 限制且不附加后端鉴权头。
///
/// 通过 Tauri v2 原始二进制 IPC（`InvokeBody::Raw`）接收字节，避免 JSON 数组序列化膨胀；
/// `x-vault-url` 与 `x-vault-headers` 经 `encodeURIComponent` 编码后放在 IPC 请求头中传递。
#[tauri::command]
pub async fn vault_http_put_bytes(
    request: tauri::ipc::Request<'_>,
) -> Result<DirectPutResult, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(raw) => raw.clone(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("直传 PUT 请求体必须为原始二进制字节".into());
        }
    };
    let encoded_url = request
        .headers()
        .get("x-vault-url")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "缺少 x-vault-url 请求头".to_string())?;
    let url = percent_decode(encoded_url)?;
    let target = validate_http_url(&url)?;

    let headers: HashMap<String, String> = match request
        .headers()
        .get("x-vault-headers")
        .and_then(|v| v.to_str().ok())
    {
        Some(encoded) if !encoded.is_empty() => {
            let decoded = percent_decode(encoded)?;
            serde_json::from_str(&decoded)
                .map_err(|e| format!("解析 x-vault-headers 失败: {e}"))?
        }
        _ => HashMap::new(),
    };
    let header_map = build_headers(&headers)?;
    let client = shared_client()?;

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
///
/// 通过 `tauri::ipc::Response` 返回原始二进制帧：`[4B big-endian metaLen][meta JSON][body bytes]`，
/// 避免大附件经 JSON 数字数组序列化导致内存膨胀。
#[tauri::command]
pub async fn vault_http_get_bytes(
    url: String,
    headers: HashMap<String, String>,
) -> Result<tauri::ipc::Response, String> {
    let target = validate_http_url(&url)?;
    let header_map = build_headers(&headers)?;
    let client = shared_client()?;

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
        .map_err(|e| format!("读取对象存储响应体失败: {e}"))?;

    let frame = encode_direct_get_frame(status, content_range, etag, &bytes)?;
    Ok(tauri::ipc::Response::new(frame))
}

#[cfg(test)]
mod tests {
    use super::{encode_direct_get_frame, percent_decode, validate_http_url};

    #[test]
    fn validates_http_and_https_only() {
        assert!(validate_http_url("https://oss.v5notes.test/a/b?sig=1").is_ok());
        assert!(validate_http_url("http://minio.v5notes.test/bucket/key").is_ok());
        assert!(validate_http_url("ftp://oss.v5notes.test/a").is_err());
        assert!(validate_http_url("https://oss.v5notes.test/bad space").is_err());
        assert!(validate_http_url("").is_err());
    }

    #[test]
    fn percent_decodes_utf8_and_reserved_chars() {
        assert_eq!(
            percent_decode("https%3A%2F%2Foss.example%2F%E4%B8%AD%E6%96%87%3Fsig%3D1%26a%3D2").unwrap(),
            "https://oss.example/中文?sig=1&a=2"
        );
        assert!(percent_decode("bad%2").is_err());
        assert!(percent_decode("bad%ZZ").is_err());
    }

    #[test]
    fn encodes_direct_get_binary_frame() {
        let frame = encode_direct_get_frame(
            206,
            Some("bytes 10-13/14".to_string()),
            Some("etag-abc".to_string()),
            &[1, 2, 3, 4],
        )
        .unwrap();
        let meta_len = u32::from_be_bytes([frame[0], frame[1], frame[2], frame[3]]) as usize;
        let meta_str = std::str::from_utf8(&frame[4..4 + meta_len]).unwrap();
        assert!(meta_str.contains("\"status\":206"));
        assert!(meta_str.contains("\"contentRange\":\"bytes 10-13/14\""));
        assert!(meta_str.contains("\"etag\":\"etag-abc\""));
        assert_eq!(&frame[4 + meta_len..], &[1, 2, 3, 4]);
    }
}
