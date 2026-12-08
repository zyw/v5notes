use crate::ai::config::{AiApiType, AiProviderConfig, AiRequestFormat};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::sync::oneshot;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatStreamRequest {
    pub request_id: String,
    pub provider_id: String,
    pub model: String,
    pub messages: Vec<AiChatMessage>,
    #[serde(default)]
    pub system_prompt: Option<String>,
    #[serde(default)]
    pub temperature: Option<f32>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
}

pub fn build_http_client(proxy_url: Option<&str>) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(300));
    if let Some(proxy) = proxy_url {
        let trimmed = proxy.trim();
        if !trimmed.is_empty() {
            let parsed =
                reqwest::Proxy::all(trimmed).map_err(|e| format!("代理配置无效: {e}"))?;
            builder = builder.proxy(parsed);
        }
    }
    builder
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))
}

pub async fn fetch_provider_models(
    provider: &AiProviderConfig,
    api_key: Option<&str>,
) -> Result<Vec<String>, String> {
    let client = build_http_client(provider.proxy_url.as_deref())?;
    let base = provider.base_url.trim_end_matches('/');
    let url = provider
        .models_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("{base}/models"));

    let mut req = client.get(&url);
    if let Some(key) = api_key {
        match provider.api_type {
            AiApiType::OpenaiCompatible => {
                req = req.bearer_auth(key);
            }
            AiApiType::Anthropic => {
                req = req
                    .header("x-api-key", key)
                    .header("anthropic-version", "2023-06-01");
            }
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("请求模型列表失败: {e}"))?;
    let status = resp.status();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("读取模型列表响应失败: {e}"))?;
    if !status.is_success() {
        return Err(format!(
            "拉取模型失败 (HTTP {}): {}",
            status.as_u16(),
            truncate_error(&body)
        ));
    }

    let json_val: Value =
        serde_json::from_str(&body).map_err(|e| format!("模型列表不是有效 JSON: {e}"))?;

    let mut models = Vec::new();
    if let Some(arr) = json_val.get("data").and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item.get("id").and_then(Value::as_str) {
                models.push(id.to_string());
            }
        }
    } else if let Some(arr) = json_val.get("models").and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item
                .get("id")
                .or_else(|| item.get("name"))
                .and_then(Value::as_str)
            {
                models.push(id.to_string());
            } else if let Some(s) = item.as_str() {
                models.push(s.to_string());
            }
        }
    } else if let Some(arr) = json_val.as_array() {
        for item in arr {
            if let Some(s) = item.as_str() {
                models.push(s.to_string());
            } else if let Some(id) = item.get("id").and_then(Value::as_str) {
                models.push(id.to_string());
            }
        }
    }

    models.sort();
    models.dedup();
    Ok(models)
}

pub async fn stream_chat_completion<F>(
    provider: &AiProviderConfig,
    api_key: Option<&str>,
    req: &AiChatStreamRequest,
    mut cancel_rx: oneshot::Receiver<()>,
    mut on_delta: F,
) -> Result<String, String>
where
    F: FnMut(&str),
{
    let client = build_http_client(provider.proxy_url.as_deref())?;
    let base = provider.base_url.trim_end_matches('/');

    let (url, payload, is_anthropic, is_responses) = match provider.api_type {
        AiApiType::Anthropic => {
            let endpoint = if base.ends_with("/messages") {
                base.to_string()
            } else {
                format!("{base}/messages")
            };
            let messages: Vec<Value> = req
                .messages
                .iter()
                .filter(|m| m.role != "system")
                .map(|m| json!({ "role": m.role, "content": m.content }))
                .collect();
            let mut body = json!({
                "model": req.model,
                "max_tokens": req.max_tokens.unwrap_or(4096),
                "messages": messages,
                "stream": true,
            });
            if let Some(sys) = req.system_prompt.as_deref().filter(|s| !s.trim().is_empty()) {
                body["system"] = json!(sys);
            }
            if let Some(temp) = req.temperature {
                body["temperature"] = json!(temp);
            }
            (endpoint, body, true, false)
        }
        AiApiType::OpenaiCompatible => match provider.request_format {
            AiRequestFormat::Responses => {
                let endpoint = if base.ends_with("/responses") {
                    base.to_string()
                } else {
                    format!("{base}/responses")
                };
                let mut input = Vec::new();
                if let Some(sys) = req.system_prompt.as_deref().filter(|s| !s.trim().is_empty()) {
                    input.push(json!({ "role": "system", "content": sys }));
                }
                for m in &req.messages {
                    input.push(json!({ "role": m.role, "content": m.content }));
                }
                let mut body = json!({
                    "model": req.model,
                    "input": input,
                    "stream": true,
                });
                if let Some(temp) = req.temperature {
                    body["temperature"] = json!(temp);
                }
                if let Some(max_t) = req.max_tokens {
                    body["max_output_tokens"] = json!(max_t);
                }
                (endpoint, body, false, true)
            }
            AiRequestFormat::ChatCompletions => {
                let endpoint = if base.ends_with("/chat/completions") {
                    base.to_string()
                } else {
                    format!("{base}/chat/completions")
                };
                let mut messages = Vec::new();
                if let Some(sys) = req.system_prompt.as_deref().filter(|s| !s.trim().is_empty()) {
                    messages.push(json!({ "role": "system", "content": sys }));
                }
                for m in &req.messages {
                    messages.push(json!({ "role": m.role, "content": m.content }));
                }
                let mut body = json!({
                    "model": req.model,
                    "messages": messages,
                    "stream": true,
                });
                if let Some(temp) = req.temperature {
                    body["temperature"] = json!(temp);
                }
                if let Some(max_t) = req.max_tokens {
                    body["max_tokens"] = json!(max_t);
                }
                (endpoint, body, false, false)
            }
        },
    };

    let mut http_req = client
        .post(&url)
        .header("content-type", "application/json")
        .header("accept", "text/event-stream")
        .json(&payload);

    if let Some(key) = api_key {
        if is_anthropic {
            http_req = http_req
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01");
        } else {
            http_req = http_req.bearer_auth(key);
        }
    }

    let resp = tokio::select! {
        _ = &mut cancel_rx => return Err("已取消生成".into()),
        res = http_req.send() => res.map_err(|e| format!("连接 AI 服务失败: {e}"))?,
    };

    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "AI 接口返回错误 (HTTP {}): {}",
            status.as_u16(),
            truncate_error(&text)
        ));
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();
    let mut full_text = String::new();

    loop {
        let next_chunk = tokio::select! {
            _ = &mut cancel_rx => return Err("已取消生成".into()),
            item = stream.next() => item,
        };

        let Some(chunk_res) = next_chunk else {
            break;
        };
        let bytes = chunk_res.map_err(|e| format!("读取流式响应中断: {e}"))?;
        buffer.push_str(&String::from_utf8_lossy(&bytes));

        while let Some(newline_idx) = buffer.find('\n') {
            let line = buffer[..newline_idx].trim_end_matches('\r').to_string();
            buffer.drain(..=newline_idx);

            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with(':') || trimmed.starts_with("event:") {
                continue;
            }
            let Some(data) = trimmed.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                return Ok(full_text);
            }
            if let Ok(val) = serde_json::from_str::<Value>(data) {
                if let Some(delta) = extract_sse_delta(&val, is_anthropic, is_responses) {
                    if !delta.is_empty() {
                        full_text.push_str(&delta);
                        on_delta(&delta);
                    }
                }
            }
        }
    }

    Ok(full_text)
}

fn extract_sse_delta(val: &Value, is_anthropic: bool, is_responses: bool) -> Option<String> {
    if is_anthropic {
        let kind = val.get("type").and_then(Value::as_str)?;
        if kind == "content_block_delta" {
            return val
                .get("delta")
                .and_then(|d| d.get("text"))
                .and_then(Value::as_str)
                .map(str::to_string);
        }
        return None;
    }

    if is_responses {
        let kind = val.get("type").and_then(Value::as_str).unwrap_or("");
        if kind == "response.output_text.delta" {
            return val.get("delta").and_then(Value::as_str).map(str::to_string);
        }
        return None;
    }

    // OpenAI Chat Completions format
    val.get("choices")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(|choice| choice.get("delta"))
        .and_then(|delta| delta.get("content"))
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn truncate_error(body: &str) -> String {
    let clean = body.trim();
    if clean.len() <= 300 {
        clean.to_string()
    } else {
        format!("{}…", &clean[..300])
    }
}
