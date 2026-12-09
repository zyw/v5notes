use crate::ai::config::{AiApiType, AiProviderConfig, AiRequestFormat, AiThinkingLevel};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::sync::oneshot;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatImage {
    pub mime_type: String,
    pub data_base64: String,
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatMessage {
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub images: Vec<AiChatImage>,
}

fn build_anthropic_content(m: &AiChatMessage) -> Value {
    if m.images.is_empty() {
        return json!(m.content);
    }
    let mut parts = Vec::with_capacity(m.images.len() + 1);
    for img in &m.images {
        parts.push(json!({
            "type": "image",
            "source": {
                "type": "base64",
                "media_type": img.mime_type,
                "data": img.data_base64,
            }
        }));
    }
    if !m.content.is_empty() {
        parts.push(json!({ "type": "text", "text": m.content }));
    }
    Value::Array(parts)
}

fn build_responses_content(m: &AiChatMessage) -> Value {
    if m.images.is_empty() {
        return json!(m.content);
    }
    let mut parts = Vec::with_capacity(m.images.len() + 1);
    if !m.content.is_empty() {
        parts.push(json!({ "type": "input_text", "text": m.content }));
    }
    for img in &m.images {
        parts.push(json!({
            "type": "input_image",
            "image_url": format!("data:{};base64,{}", img.mime_type, img.data_base64),
        }));
    }
    Value::Array(parts)
}

fn build_chat_completions_content(m: &AiChatMessage) -> Value {
    if m.images.is_empty() {
        return json!(m.content);
    }
    let mut parts = Vec::with_capacity(m.images.len() + 1);
    if !m.content.is_empty() {
        parts.push(json!({ "type": "text", "text": m.content }));
    }
    for img in &m.images {
        parts.push(json!({
            "type": "image_url",
            "image_url": {
                "url": format!("data:{};base64,{}", img.mime_type, img.data_base64),
            }
        }));
    }
    Value::Array(parts)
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
    #[serde(default)]
    pub thinking_level: Option<AiThinkingLevel>,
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
        if status == reqwest::StatusCode::UNAUTHORIZED && api_key.is_none() {
            return Err(format!(
                "未保存 API 密钥（请点击「编辑」填写密钥，或重新「导入」以写入本地凭据文件）；服务端返回 (HTTP 401): {}",
                truncate_error(&body)
            ));
        }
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

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AiStreamResult {
    pub full_text: String,
    pub full_thinking: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AiStreamEvent<'a> {
    ThinkingDelta(&'a str),
    TextDelta(&'a str),
}

#[derive(Debug, Default, PartialEq, Eq)]
struct SseDeltas {
    thinking: Option<String>,
    text: Option<String>,
}

const THINK_TAG_PAIRS: [(&str, &str); 3] = [
    ("<think>", "</think>"),
    ("<thinking>", "</thinking>"),
    ("<thought>", "</thought>"),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ThinkTagState {
    Initial,
    InThink,
    AfterThink,
    Content,
}

/// Splits leading `<think>...</think>` (or `<thinking>` / `<thought>`) blocks embedded inside
/// text streams into separate thinking and text deltas while handling arbitrary chunk splits.
#[derive(Debug)]
struct ThinkTagSplitter {
    state: ThinkTagState,
    close_tag: &'static str,
    pending: String,
}

impl ThinkTagSplitter {
    fn new() -> Self {
        Self {
            state: ThinkTagState::Initial,
            close_tag: "</think>",
            pending: String::new(),
        }
    }

    fn disable(&mut self) {
        if self.state == ThinkTagState::Initial && self.pending.is_empty() {
            self.state = ThinkTagState::Content;
        }
    }

    fn push<F>(&mut self, chunk: &str, emit: &mut F)
    where
        F: FnMut(AiStreamEvent<'_>),
    {
        if chunk.is_empty() {
            return;
        }
        if self.state == ThinkTagState::Content {
            emit(AiStreamEvent::TextDelta(chunk));
            return;
        }

        self.pending.push_str(chunk);

        loop {
            match self.state {
                ThinkTagState::Initial => {
                    let trimmed = self.pending.trim_start();
                    if trimmed.is_empty() {
                        return;
                    }
                    if let Some((open, close)) = THINK_TAG_PAIRS
                        .iter()
                        .copied()
                        .find(|(open, _)| trimmed.starts_with(open))
                    {
                        let rest = trimmed[open.len()..].to_string();
                        self.pending = rest;
                        self.close_tag = close;
                        self.state = ThinkTagState::InThink;
                        continue;
                    }
                    if THINK_TAG_PAIRS
                        .iter()
                        .any(|(open, _)| open.starts_with(trimmed))
                    {
                        return;
                    }
                    let out = std::mem::take(&mut self.pending);
                    self.state = ThinkTagState::Content;
                    emit(AiStreamEvent::TextDelta(&out));
                    return;
                }
                ThinkTagState::InThink => {
                    if let Some(close_idx) = self.pending.find(self.close_tag) {
                        let thinking_part = self.pending[..close_idx].to_string();
                        let rest =
                            self.pending[close_idx + self.close_tag.len()..].to_string();
                        self.pending = rest;
                        self.state = ThinkTagState::AfterThink;
                        if !thinking_part.is_empty() {
                            emit(AiStreamEvent::ThinkingDelta(&thinking_part));
                        }
                        continue;
                    }
                    let keep = suffix_prefix_len(&self.pending, self.close_tag);
                    let emit_len = self.pending.len().saturating_sub(keep);
                    if emit_len > 0 {
                        let safe_part = self.pending[..emit_len].to_string();
                        self.pending.drain(..emit_len);
                        emit(AiStreamEvent::ThinkingDelta(&safe_part));
                    }
                    return;
                }
                ThinkTagState::AfterThink => {
                    let trimmed = self.pending.trim_start_matches(['\r', '\n']);
                    if trimmed.is_empty() {
                        self.pending.clear();
                        return;
                    }
                    let out = trimmed.to_string();
                    self.pending.clear();
                    self.state = ThinkTagState::Content;
                    emit(AiStreamEvent::TextDelta(&out));
                    return;
                }
                ThinkTagState::Content => {
                    if !self.pending.is_empty() {
                        let out = std::mem::take(&mut self.pending);
                        emit(AiStreamEvent::TextDelta(&out));
                    }
                    return;
                }
            }
        }
    }

    fn finish<F>(&mut self, emit: &mut F)
    where
        F: FnMut(AiStreamEvent<'_>),
    {
        if self.pending.is_empty() {
            return;
        }
        let remaining = std::mem::take(&mut self.pending);
        match self.state {
            ThinkTagState::InThink => emit(AiStreamEvent::ThinkingDelta(&remaining)),
            ThinkTagState::Initial | ThinkTagState::AfterThink | ThinkTagState::Content => {
                emit(AiStreamEvent::TextDelta(&remaining));
            }
        }
    }
}

fn suffix_prefix_len(text: &str, needle: &str) -> usize {
    let max_len = text.len().min(needle.len().saturating_sub(1));
    for len in (1..=max_len).rev() {
        if text.is_char_boundary(text.len() - len) && text.ends_with(&needle[..len]) {
            return len;
        }
    }
    0
}

fn model_likely_supports_thinking(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    let short = lower.rsplit('/').next().unwrap_or(&lower);
    short.contains("think")
        || short.contains("reason")
        || short.starts_with("qwen3")
        || short.starts_with("qwq")
        || short.starts_with("deepseek-r1")
        || short.starts_with("deepseek-v3.1")
        || short.starts_with("deepseek-v3.2")
        || short.starts_with("minimax-m")
        || short.starts_with("claude-3-7")
        || short.starts_with("claude-3.7")
        || short.starts_with("claude-sonnet-4")
        || short.starts_with("claude-opus-4")
        || short.starts_with("claude-haiku-4")
        || short.starts_with("claude-4")
        || short.starts_with("glm-4.5")
        || short.starts_with("glm-4.6")
        || short.starts_with("glm-4.7")
        || short.starts_with("glm-z1")
        || short.starts_with("kimi-k2")
        || short.starts_with("gemini-2.5")
        || short.starts_with("gemini-3")
        || short.starts_with("o1")
        || short.starts_with("o3")
        || short.starts_with("o4")
}

fn build_stream_request_payload(
    provider: &AiProviderConfig,
    req: &AiChatStreamRequest,
    effective_thinking: AiThinkingLevel,
    explicit_thinking_enabled: bool,
) -> (String, Value, bool, bool) {
    let base = provider.base_url.trim_end_matches('/');
    match provider.api_type {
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
                .map(|m| json!({ "role": m.role, "content": build_anthropic_content(m) }))
                .collect();
            let base_max_tokens = req.max_tokens.unwrap_or(4096);
            let max_tokens = if explicit_thinking_enabled {
                match effective_thinking {
                    AiThinkingLevel::High => base_max_tokens.max(16000),
                    _ => base_max_tokens.max(8192),
                }
            } else {
                base_max_tokens
            };
            let mut body = json!({
                "model": req.model,
                "max_tokens": max_tokens,
                "messages": messages,
                "stream": true,
            });
            if let Some(sys) = req.system_prompt.as_deref().filter(|s| !s.trim().is_empty()) {
                body["system"] = json!(sys);
            }
            if explicit_thinking_enabled {
                let budget_tokens = match effective_thinking {
                    AiThinkingLevel::High => 10000,
                    _ => 4096,
                };
                body["thinking"] = json!({
                    "type": "enabled",
                    "budget_tokens": budget_tokens,
                });
            } else if let Some(temp) = req.temperature {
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
                    input.push(json!({ "role": m.role, "content": build_responses_content(m) }));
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
                if explicit_thinking_enabled {
                    let effort = match effective_thinking {
                        AiThinkingLevel::High => "high",
                        _ => "medium",
                    };
                    body["reasoning"] = json!({
                        "effort": effort,
                        "summary": "auto",
                    });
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
                    messages.push(
                        json!({ "role": m.role, "content": build_chat_completions_content(m) }),
                    );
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
                if explicit_thinking_enabled {
                    let effort = match effective_thinking {
                        AiThinkingLevel::High => "high",
                        _ => "medium",
                    };
                    body["reasoning_effort"] = json!(effort);
                }
                (endpoint, body, false, false)
            }
        },
    }
}

async fn send_stream_http_request(
    client: &reqwest::Client,
    url: &str,
    payload: &Value,
    api_key: Option<&str>,
    is_anthropic: bool,
    cancel_rx: &mut oneshot::Receiver<()>,
) -> Result<reqwest::Response, String> {
    let mut http_req = client
        .post(url)
        .header("content-type", "application/json")
        .header("accept", "text/event-stream")
        .json(payload);

    if let Some(key) = api_key {
        if is_anthropic {
            http_req = http_req
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01");
        } else {
            http_req = http_req.bearer_auth(key);
        }
    }

    tokio::select! {
        _ = cancel_rx => Err("已取消生成".into()),
        res = http_req.send() => res.map_err(|e| format!("连接 AI 服务失败: {e}")),
    }
}

pub async fn stream_chat_completion<F>(
    provider: &AiProviderConfig,
    api_key: Option<&str>,
    req: &AiChatStreamRequest,
    mut cancel_rx: oneshot::Receiver<()>,
    mut on_event: F,
) -> Result<AiStreamResult, String>
where
    F: FnMut(AiStreamEvent<'_>),
{
    let client = build_http_client(provider.proxy_url.as_deref())?;
    let requested_level = req.thinking_level.unwrap_or(AiThinkingLevel::Default);
    let model_thinking_pref = provider
        .model_thinking
        .get(&req.model)
        .map(String::as_str)
        .unwrap_or("auto");
    let auto_enable_thinking =
        model_thinking_pref == "auto" && model_likely_supports_thinking(&req.model);
    let effective_thinking = match requested_level {
        AiThinkingLevel::Off => AiThinkingLevel::Off,
        AiThinkingLevel::High => AiThinkingLevel::High,
        AiThinkingLevel::Default => match model_thinking_pref {
            "off" => AiThinkingLevel::Off,
            "on" => AiThinkingLevel::Default,
            _ if auto_enable_thinking => AiThinkingLevel::Default,
            _ => AiThinkingLevel::Off,
        },
    };
    let explicit_thinking_enabled = match requested_level {
        AiThinkingLevel::High => true,
        AiThinkingLevel::Default => model_thinking_pref == "on" || auto_enable_thinking,
        AiThinkingLevel::Off => false,
    };

    let (url, payload, is_anthropic, is_responses) =
        build_stream_request_payload(provider, req, effective_thinking, explicit_thinking_enabled);

    let mut resp = send_stream_http_request(
        &client,
        &url,
        &payload,
        api_key,
        is_anthropic,
        &mut cancel_rx,
    )
    .await?;

    // If thinking parameters caused a 400/422 rejection (e.g. model or gateway does not support
    // explicit thinking params), automatically retry once without thinking parameters.
    if !resp.status().is_success()
        && explicit_thinking_enabled
        && matches!(
            resp.status(),
            reqwest::StatusCode::BAD_REQUEST | reqwest::StatusCode::UNPROCESSABLE_ENTITY
        )
    {
        let (fallback_url, fallback_payload, fallback_anthropic, _) =
            build_stream_request_payload(provider, req, AiThinkingLevel::Off, false);
        resp = send_stream_http_request(
            &client,
            &fallback_url,
            &fallback_payload,
            api_key,
            fallback_anthropic,
            &mut cancel_rx,
        )
        .await?;
    }

    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.unwrap_or_default();
        if status == reqwest::StatusCode::UNAUTHORIZED && api_key.is_none() {
            return Err(format!(
                "未保存 API 密钥（请点击「编辑」填写密钥，或重新「导入」以写入本地凭据文件）；AI 接口返回 (HTTP 401): {}",
                truncate_error(&text)
            ));
        }
        return Err(format!(
            "AI 接口返回错误 (HTTP {}): {}",
            status.as_u16(),
            truncate_error(&text)
        ));
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();
    let mut full_text = String::new();
    let mut full_thinking = String::new();
    let mut think_splitter = ThinkTagSplitter::new();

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
                think_splitter.finish(&mut |ev| {
                    dispatch_stream_event(ev, &mut full_text, &mut full_thinking, &mut on_event);
                });
                return Ok(AiStreamResult {
                    full_text,
                    full_thinking,
                });
            }
            if let Ok(val) = serde_json::from_str::<Value>(data) {
                let deltas = extract_sse_deltas(&val, is_anthropic, is_responses);
                if let Some(thinking) = deltas.thinking {
                    if !thinking.is_empty() {
                        think_splitter.disable();
                        dispatch_stream_event(
                            AiStreamEvent::ThinkingDelta(&thinking),
                            &mut full_text,
                            &mut full_thinking,
                            &mut on_event,
                        );
                    }
                }
                if let Some(delta) = deltas.text {
                    if !delta.is_empty() {
                        think_splitter.push(&delta, &mut |ev| {
                            dispatch_stream_event(
                                ev,
                                &mut full_text,
                                &mut full_thinking,
                                &mut on_event,
                            );
                        });
                    }
                }
            }
        }
    }

    think_splitter.finish(&mut |ev| {
        dispatch_stream_event(ev, &mut full_text, &mut full_thinking, &mut on_event);
    });
    Ok(AiStreamResult {
        full_text,
        full_thinking,
    })
}

fn dispatch_stream_event<F>(
    event: AiStreamEvent<'_>,
    full_text: &mut String,
    full_thinking: &mut String,
    on_event: &mut F,
) where
    F: FnMut(AiStreamEvent<'_>),
{
    match event {
        AiStreamEvent::ThinkingDelta(delta) => {
            if !delta.is_empty() {
                full_thinking.push_str(delta);
                on_event(AiStreamEvent::ThinkingDelta(delta));
            }
        }
        AiStreamEvent::TextDelta(delta) => {
            if !delta.is_empty() {
                full_text.push_str(delta);
                on_event(AiStreamEvent::TextDelta(delta));
            }
        }
    }
}

fn extract_string_or_text_field(val: Option<&Value>) -> Option<String> {
    let v = val?;
    if let Some(s) = v.as_str() {
        return Some(s.to_string());
    }
    v.get("text")
        .or_else(|| v.get("summary"))
        .or_else(|| v.get("thinking"))
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn extract_reasoning_details_text(val: Option<&Value>) -> Option<String> {
    let arr = val?.as_array()?;
    let mut out = String::new();
    for item in arr {
        if let Some(s) = item
            .get("text")
            .or_else(|| item.get("summary"))
            .or_else(|| item.get("thinking"))
            .and_then(Value::as_str)
        {
            out.push_str(s);
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

fn extract_sse_deltas(val: &Value, is_anthropic: bool, is_responses: bool) -> SseDeltas {
    if is_anthropic {
        let Some(kind) = val.get("type").and_then(Value::as_str) else {
            return SseDeltas::default();
        };
        if kind == "content_block_delta" {
            let delta = val.get("delta");
            let thinking = delta
                .and_then(|d| {
                    d.get("thinking")
                        .or_else(|| d.get("reasoning_content"))
                        .or_else(|| d.get("reasoning"))
                })
                .and_then(Value::as_str)
                .map(str::to_string);
            let text = delta
                .and_then(|d| d.get("text"))
                .and_then(Value::as_str)
                .map(str::to_string);
            return SseDeltas { thinking, text };
        }
        if kind == "content_block_start" {
            let block = val.get("content_block");
            let is_thinking_block = block
                .and_then(|b| b.get("type"))
                .and_then(Value::as_str)
                .map(|t| t == "thinking" || t == "reasoning")
                .unwrap_or(false);
            if is_thinking_block {
                let thinking = block
                    .and_then(|b| b.get("thinking").or_else(|| b.get("text")))
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                return SseDeltas {
                    thinking,
                    text: None,
                };
            }
        }
        return SseDeltas::default();
    }

    if is_responses {
        let kind = val.get("type").and_then(Value::as_str).unwrap_or("");
        if kind == "response.output_text.delta" {
            return SseDeltas {
                thinking: None,
                text: extract_string_or_text_field(val.get("delta")),
            };
        }
        if kind == "response.reasoning_summary_text.delta"
            || kind == "response.reasoning_text.delta"
            || kind == "response.reasoning.delta"
            || kind == "response.reasoning_summary.delta"
        {
            return SseDeltas {
                thinking: extract_string_or_text_field(val.get("delta")),
                text: None,
            };
        }
        return SseDeltas::default();
    }

    // OpenAI Chat Completions format
    let Some(delta) = val
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(|choice| choice.get("delta"))
    else {
        return SseDeltas::default();
    };

    let mut thinking = delta
        .get("reasoning_content")
        .or_else(|| delta.get("reasoning"))
        .or_else(|| delta.get("thinking"))
        .or_else(|| delta.get("reasoning_text"))
        .or_else(|| delta.get("thought"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| extract_reasoning_details_text(delta.get("reasoning_details")));

    let mut text = delta
        .get("content")
        .and_then(Value::as_str)
        .map(str::to_string);

    if text.is_none() {
        if let Some(parts) = delta.get("content").and_then(Value::as_array) {
            let mut part_thinking = String::new();
            let mut part_text = String::new();
            for part in parts {
                let kind = part.get("type").and_then(Value::as_str).unwrap_or("");
                if kind == "thinking" || kind == "reasoning" {
                    if let Some(s) = part
                        .get("thinking")
                        .or_else(|| part.get("text"))
                        .and_then(Value::as_str)
                    {
                        part_thinking.push_str(s);
                    }
                } else if let Some(s) = part.get("text").and_then(Value::as_str) {
                    part_text.push_str(s);
                }
            }
            if !part_thinking.is_empty() {
                match thinking.as_mut() {
                    Some(existing) => existing.push_str(&part_thinking),
                    None => thinking = Some(part_thinking),
                }
            }
            if !part_text.is_empty() {
                text = Some(part_text);
            }
        }
    }

    SseDeltas { thinking, text }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelProbeResult {
    pub model: String,
    pub ok: bool,
    pub latency_ms: u64,
    pub error: Option<String>,
}

pub async fn probe_provider_model(
    provider: &AiProviderConfig,
    api_key: Option<&str>,
    model: &str,
) -> AiModelProbeResult {
    let start = std::time::Instant::now();
    let client = match build_http_client(provider.proxy_url.as_deref()) {
        Ok(c) => c,
        Err(e) => {
            return AiModelProbeResult {
                model: model.to_string(),
                ok: false,
                latency_ms: start.elapsed().as_millis() as u64,
                error: Some(e),
            };
        }
    };
    let base = provider.base_url.trim_end_matches('/');
    let (url, payload, is_anthropic) = match provider.api_type {
        AiApiType::Anthropic => {
            let endpoint = if base.ends_with("/messages") {
                base.to_string()
            } else {
                format!("{base}/messages")
            };
            (
                endpoint,
                json!({
                    "model": model,
                    "max_tokens": 1,
                    "messages": [{ "role": "user", "content": "hi" }],
                }),
                true,
            )
        }
        AiApiType::OpenaiCompatible => match provider.request_format {
            AiRequestFormat::Responses => {
                let endpoint = if base.ends_with("/responses") {
                    base.to_string()
                } else {
                    format!("{base}/responses")
                };
                (
                    endpoint,
                    json!({
                        "model": model,
                        "input": "hi",
                        "max_output_tokens": 1,
                    }),
                    false,
                )
            }
            AiRequestFormat::ChatCompletions => {
                let endpoint = if base.ends_with("/chat/completions") {
                    base.to_string()
                } else {
                    format!("{base}/chat/completions")
                };
                (
                    endpoint,
                    json!({
                        "model": model,
                        "messages": [{ "role": "user", "content": "hi" }],
                        "max_tokens": 1,
                    }),
                    false,
                )
            }
        },
    };

    let mut req = client
        .post(&url)
        .timeout(Duration::from_secs(18))
        .header("content-type", "application/json")
        .json(&payload);

    if let Some(key) = api_key {
        if is_anthropic {
            req = req
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01");
        } else {
            req = req.bearer_auth(key);
        }
    }

    match req.send().await {
        Ok(resp) => {
            let status = resp.status();
            let latency_ms = start.elapsed().as_millis() as u64;
            if status.is_success() {
                AiModelProbeResult {
                    model: model.to_string(),
                    ok: true,
                    latency_ms,
                    error: None,
                }
            } else {
                let text = resp.text().await.unwrap_or_default();
                let err_msg = if status == reqwest::StatusCode::UNAUTHORIZED && api_key.is_none() {
                    format!(
                        "未保存 API 密钥（请编辑或重新导入）；HTTP 401: {}",
                        truncate_error(&text)
                    )
                } else {
                    format!("HTTP {}: {}", status.as_u16(), truncate_error(&text))
                };
                AiModelProbeResult {
                    model: model.to_string(),
                    ok: false,
                    latency_ms,
                    error: Some(err_msg),
                }
            }
        }
        Err(e) => AiModelProbeResult {
            model: model.to_string(),
            ok: false,
            latency_ms: start.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
        },
    }
}

fn truncate_error(body: &str) -> String {
    let clean = body.trim();
    if clean.len() <= 300 {
        clean.to_string()
    } else {
        format!("{}…", &clean[..300])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_anthropic_thinking_and_text_deltas() {
        let thinking = json!({
            "type": "content_block_delta",
            "delta": { "type": "thinking_delta", "thinking": "先分析问题" }
        });
        assert_eq!(
            extract_sse_deltas(&thinking, true, false),
            SseDeltas {
                thinking: Some("先分析问题".into()),
                text: None,
            }
        );

        let text = json!({
            "type": "content_block_delta",
            "delta": { "type": "text_delta", "text": "最终答案" }
        });
        assert_eq!(
            extract_sse_deltas(&text, true, false),
            SseDeltas {
                thinking: None,
                text: Some("最终答案".into()),
            }
        );
    }

    #[test]
    fn extracts_openai_responses_reasoning_and_text_deltas() {
        let summary = json!({
            "type": "response.reasoning_summary_text.delta",
            "delta": "推理摘要"
        });
        assert_eq!(
            extract_sse_deltas(&summary, false, true),
            SseDeltas {
                thinking: Some("推理摘要".into()),
                text: None,
            }
        );

        let text = json!({
            "type": "response.output_text.delta",
            "delta": "正文内容"
        });
        assert_eq!(
            extract_sse_deltas(&text, false, true),
            SseDeltas {
                thinking: None,
                text: Some("正文内容".into()),
            }
        );
    }

    #[test]
    fn extracts_chat_completions_reasoning_variants() {
        let deepseek = json!({
            "choices": [{ "delta": { "reasoning_content": "逐步推导" } }]
        });
        assert_eq!(
            extract_sse_deltas(&deepseek, false, false),
            SseDeltas {
                thinking: Some("逐步推导".into()),
                text: None,
            }
        );

        let openrouter = json!({
            "choices": [{ "delta": { "reasoning": "chain of thought", "content": "answer" } }]
        });
        assert_eq!(
            extract_sse_deltas(&openrouter, false, false),
            SseDeltas {
                thinking: Some("chain of thought".into()),
                text: Some("answer".into()),
            }
        );
    }

    #[test]
    fn splits_leading_think_tags_across_chunks() {
        let mut splitter = ThinkTagSplitter::new();
        let mut thinking = String::new();
        let mut text = String::new();
        let mut collect = |ev: AiStreamEvent<'_>| match ev {
            AiStreamEvent::ThinkingDelta(d) => thinking.push_str(d),
            AiStreamEvent::TextDelta(d) => text.push_str(d),
        };

        for chunk in ["\n<th", "ink>第一步", "思考</th", "ink>\n\n最终回复，包含 <think> 示例"] {
            splitter.push(chunk, &mut collect);
        }
        splitter.finish(&mut collect);

        assert_eq!(thinking, "第一步思考");
        assert_eq!(text, "最终回复，包含 <think> 示例");
    }

    #[test]
    fn passes_through_normal_text_without_think_tags() {
        let mut splitter = ThinkTagSplitter::new();
        let mut thinking = String::new();
        let mut text = String::new();
        let mut collect = |ev: AiStreamEvent<'_>| match ev {
            AiStreamEvent::ThinkingDelta(d) => thinking.push_str(d),
            AiStreamEvent::TextDelta(d) => text.push_str(d),
        };

        for chunk in ["<di", "v>hello</div>"] {
            splitter.push(chunk, &mut collect);
        }
        splitter.finish(&mut collect);

        assert!(thinking.is_empty());
        assert_eq!(text, "<div>hello</div>");
    }

    #[test]
    fn detects_known_thinking_models_with_provider_prefix() {
        assert!(model_likely_supports_thinking("qwen-token-plan/qwen3.6-flash"));
        assert!(model_likely_supports_thinking("minimaxai/minimax-m3.1-flash"));
        assert!(model_likely_supports_thinking("deepseek/deepseek-r1"));
        assert!(model_likely_supports_thinking("anthropic/claude-sonnet-4-20250514"));
        assert!(!model_likely_supports_thinking("openai/gpt-4o-mini"));
    }

    #[test]
    fn extracts_reasoning_details_and_thought_tags() {
        let minimax = json!({
            "choices": [{
                "delta": {
                    "reasoning_details": [
                        { "type": "reasoning.text", "text": "先梳理结构" }
                    ]
                }
            }]
        });
        assert_eq!(
            extract_sse_deltas(&minimax, false, false),
            SseDeltas {
                thinking: Some("先梳理结构".into()),
                text: None,
            }
        );

        let mut splitter = ThinkTagSplitter::new();
        let mut thinking = String::new();
        let mut text = String::new();
        let mut collect = |ev: AiStreamEvent<'_>| match ev {
            AiStreamEvent::ThinkingDelta(d) => thinking.push_str(d),
            AiStreamEvent::TextDelta(d) => text.push_str(d),
        };
        for chunk in ["<thou", "ght>内部推理</thou", "ght>\n回答正文"] {
            splitter.push(chunk, &mut collect);
        }
        splitter.finish(&mut collect);

        assert_eq!(thinking, "内部推理");
        assert_eq!(text, "回答正文");
    }
}
