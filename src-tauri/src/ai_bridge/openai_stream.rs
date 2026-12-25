//! OpenAI Responses API (`POST https://api.openai.com/v1/responses`) SSE streaming client.
//! Shared between Sign in with ChatGPT subscription OAuth and BYOK OpenAI API keys.

use super::{AiChatRequest, AiStreamEvent, AiToolCallPayload};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const OPENAI_RESPONSES_URL: &str = "https://api.openai.com/v1/responses";

pub fn build_openai_responses_body(req: &AiChatRequest) -> Value {
    let mut tools: Vec<Value> = req
        .tools
        .iter()
        .map(|t| {
            json!({
                "type": "function",
                "name": t.name,
                "description": t.description,
                "parameters": t.parameters,
            })
        })
        .collect();

    if req.web_search_enabled {
        tools.push(json!({ "type": "web_search" }));
    }

    let mut input_items: Vec<Value> = Vec::new();
    for msg in &req.messages {
        match msg.role.as_str() {
            "user" | "assistant" => {
                if !msg.content.is_empty() {
                    input_items.push(json!({
                        "type": "message",
                        "role": msg.role,
                        "content": msg.content,
                    }));
                }
                for tc in &msg.tool_calls {
                    input_items.push(json!({
                        "type": "function_call",
                        "call_id": tc.call_id,
                        "name": tc.name,
                        "arguments": tc.arguments_json,
                    }));
                }
            }
            "tool" => {
                if let Some(call_id) = msg.tool_call_id.as_ref() {
                    input_items.push(json!({
                        "type": "function_call_output",
                        "call_id": call_id,
                        "output": msg.content,
                    }));
                }
            }
            _ => {}
        }
    }

    let mut body = json!({
        "model": req.model,
        "instructions": req.system_prompt,
        "input": input_items,
        "stream": true,
        "store": false,
    });

    if !tools.is_empty() {
        body["tools"] = Value::Array(tools);
    }
    let reasoning_allowed = req
        .reasoning_supported
        .unwrap_or_else(|| super::models::supports_openai_reasoning_with_meta(&req.model));
    if reasoning_allowed {
        if let Some(effort) = req.reasoning_effort.as_deref() {
            if matches!(effort, "low" | "medium" | "high") {
                body["reasoning"] = json!({ "effort": effort });
            }
        }
    }
    body
}

#[derive(Default)]
pub struct OpenAiSseParser {
    /// item_id -> (call_id, name, args_buffer)
    pending_calls: HashMap<String, (String, String, String)>,
}

impl OpenAiSseParser {
    pub fn process_event(&mut self, request_id: &str, data_str: &str) -> Vec<AiStreamEvent> {
        let trimmed = data_str.trim();
        if trimmed.is_empty() || trimmed == "[DONE]" {
            return Vec::new();
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            return Vec::new();
        };
        let kind = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let mut out = Vec::new();

        match kind {
            "response.output_text.delta" => {
                if let Some(delta) = val.get("delta").and_then(|v| v.as_str()) {
                    if !delta.is_empty() {
                        out.push(AiStreamEvent::text_delta(request_id, delta));
                    }
                }
            }
            "response.output_item.added" => {
                if let Some(item) = val.get("item") {
                    let item_type = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if item_type == "function_call" {
                        let item_id = item
                            .get("id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let call_id = item
                            .get("call_id")
                            .and_then(|v| v.as_str())
                            .unwrap_or(&item_id)
                            .to_string();
                        let name = item
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = item
                            .get("arguments")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        self.pending_calls
                            .insert(item_id, (call_id.clone(), name.clone(), args));
                        out.push(AiStreamEvent::status(
                            request_id,
                            &format!("도구 호출 준비 · {name}"),
                        ));
                    } else if item_type == "web_search_call" {
                        out.push(AiStreamEvent::status(request_id, "PoE 2 1.0 웹 검색 중…"));
                    }
                }
            }
            "response.function_call_arguments.delta" => {
                if let (Some(item_id), Some(delta)) = (
                    val.get("item_id").and_then(|v| v.as_str()),
                    val.get("delta").and_then(|v| v.as_str()),
                ) {
                    if let Some(entry) = self.pending_calls.get_mut(item_id) {
                        entry.2.push_str(delta);
                    }
                }
            }
            "response.output_item.done" => {
                if let Some(item) = val.get("item") {
                    if item.get("type").and_then(|v| v.as_str()) == Some("function_call") {
                        let item_id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
                        let fallback = self.pending_calls.remove(item_id);
                        let call_id = item
                            .get("call_id")
                            .and_then(|v| v.as_str())
                            .map(str::to_string)
                            .or_else(|| fallback.as_ref().map(|x| x.0.clone()))
                            .unwrap_or_else(|| item_id.to_string());
                        let name = item
                            .get("name")
                            .and_then(|v| v.as_str())
                            .map(str::to_string)
                            .or_else(|| fallback.as_ref().map(|x| x.1.clone()))
                            .unwrap_or_default();
                        let arguments_json = item
                            .get("arguments")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .map(str::to_string)
                            .or_else(|| fallback.map(|x| x.2))
                            .unwrap_or_else(|| "{}".to_string());
                        if !name.is_empty() {
                            out.push(AiStreamEvent::tool_call(
                                request_id,
                                AiToolCallPayload {
                                    call_id,
                                    name,
                                    arguments_json,
                                },
                            ));
                        }
                    }
                }
            }
            "response.completed" => {
                let usage = val.get("response").and_then(|r| r.get("usage"));
                let input_tokens = usage
                    .and_then(|u| u.get("input_tokens"))
                    .and_then(|v| v.as_u64());
                let output_tokens = usage
                    .and_then(|u| u.get("output_tokens"))
                    .and_then(|v| v.as_u64());
                out.push(AiStreamEvent::done(request_id, input_tokens, output_tokens));
            }
            "response.failed" | "error" => {
                let msg = val
                    .get("error")
                    .and_then(|e| e.get("message"))
                    .and_then(|v| v.as_str())
                    .or_else(|| {
                        val.get("response")
                            .and_then(|r| r.get("error"))
                            .and_then(|e| e.get("message"))
                            .and_then(|v| v.as_str())
                    })
                    .unwrap_or("OpenAI 응답 생성 중 오류가 발생했습니다.");
                out.push(AiStreamEvent::error(request_id, msg));
            }
            _ => {}
        }

        out
    }
}

fn is_unsupported_web_search_error(err_text: &str) -> bool {
    let lower = err_text.to_ascii_lowercase();
    lower.contains("web_search")
        && (lower.contains("unsupported tool") || lower.contains("not supported"))
}

const STREAM_CANCEL_POLL: Duration = Duration::from_millis(200);
const STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(120);

async fn send_openai_responses_request(
    client: &reqwest::Client,
    bearer_token: &str,
    body: &Value,
    cancel: &Arc<AtomicBool>,
) -> Result<Option<reqwest::Response>, String> {
    let mut fut = Box::pin(
        client
            .post(OPENAI_RESPONSES_URL)
            .bearer_auth(bearer_token)
            .header("Accept", "text/event-stream")
            .header("Content-Type", "application/json")
            .json(body)
            .send(),
    );
    let started = Instant::now();
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Ok(None);
        }
        if started.elapsed() >= STREAM_IDLE_TIMEOUT {
            return Err("OpenAI 응답 대기 시간이 초과되었습니다(120초).".to_string());
        }
        match tokio::time::timeout(STREAM_CANCEL_POLL, &mut fut).await {
            Ok(Ok(resp)) => return Ok(Some(resp)),
            Ok(Err(e)) => return Err(format!("OpenAI 연결 실패: {e}")),
            Err(_) => continue,
        }
    }
}

pub async fn stream_openai_responses(
    app: &AppHandle,
    client: &reqwest::Client,
    bearer_token: &str,
    req: &AiChatRequest,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let body = build_openai_responses_body(req);
    let Some(mut resp) =
        send_openai_responses_request(client, bearer_token, &body, &cancel).await?
    else {
        let _ = app.emit("ai-stream-event", AiStreamEvent::cancelled(&req.request_id));
        return Ok(());
    };

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let err_text = resp.text().await.unwrap_or_default();
        if status == 400 && req.web_search_enabled && is_unsupported_web_search_error(&err_text) {
            let _ = app.emit(
                "ai-stream-event",
                AiStreamEvent::status(
                    &req.request_id,
                    "현재 모델은 웹 검색 도구를 지원하지 않아 일반 모드로 전환합니다…",
                ),
            );
            let mut fallback_req = req.clone();
            fallback_req.web_search_enabled = false;
            let fallback_body = build_openai_responses_body(&fallback_req);
            let Some(retry_resp) =
                send_openai_responses_request(client, bearer_token, &fallback_body, &cancel)
                    .await?
            else {
                let _ = app.emit("ai-stream-event", AiStreamEvent::cancelled(&req.request_id));
                return Ok(());
            };
            resp = retry_resp;
            if !resp.status().is_success() {
                let retry_status = resp.status().as_u16();
                let retry_err = resp.text().await.unwrap_or_default();
                return Err(format!(
                    "OpenAI API 오류 (HTTP {retry_status}): {}",
                    retry_err.chars().take(360).collect::<String>()
                ));
            }
        } else {
            return Err(format!(
                "OpenAI API 오류 (HTTP {status}): {}",
                err_text.chars().take(360).collect::<String>()
            ));
        }
    }

    let mut parser = OpenAiSseParser::default();
    let mut stream = resp.bytes_stream();
    let mut byte_buf: Vec<u8> = Vec::with_capacity(4096);
    let mut saw_terminal = false;
    let mut last_activity = Instant::now();

    loop {
        if cancel.load(Ordering::SeqCst) {
            let _ = app.emit("ai-stream-event", AiStreamEvent::cancelled(&req.request_id));
            return Ok(());
        }
        let chunk = match tokio::time::timeout(STREAM_CANCEL_POLL, stream.next()).await {
            Ok(Some(item)) => {
                last_activity = Instant::now();
                item
            }
            Ok(None) => break,
            Err(_) => {
                if last_activity.elapsed() >= STREAM_IDLE_TIMEOUT {
                    return Err("OpenAI 스트림 응답이 120초 동안 중단되었습니다.".to_string());
                }
                continue;
            }
        };
        let bytes = chunk.map_err(|e| format!("스트림 수신 오류: {e}"))?;
        byte_buf.extend_from_slice(&bytes);

        for line in drain_complete_utf8_lines(&mut byte_buf) {
            if let Some(data) = line.strip_prefix("data:") {
                for ev in parser.process_event(&req.request_id, data) {
                    if matches!(ev.kind.as_str(), "done" | "error" | "cancelled") {
                        saw_terminal = true;
                    }
                    let _ = app.emit("ai-stream-event", ev);
                }
            }
        }
    }

    if !byte_buf.is_empty() && !cancel.load(Ordering::SeqCst) {
        let tail = String::from_utf8_lossy(&byte_buf);
        let line = tail.trim_end_matches('\r');
        if let Some(data) = line.strip_prefix("data:") {
            for ev in parser.process_event(&req.request_id, data) {
                if matches!(ev.kind.as_str(), "done" | "error" | "cancelled") {
                    saw_terminal = true;
                }
                let _ = app.emit("ai-stream-event", ev);
            }
        }
    }

    if cancel.load(Ordering::SeqCst) {
        let _ = app.emit("ai-stream-event", AiStreamEvent::cancelled(&req.request_id));
        return Ok(());
    }
    if !saw_terminal {
        return Err("OpenAI 응답 스트림이 완료 신호 전에 예기치 않게 종료되었습니다.".to_string());
    }
    Ok(())
}

/// Drains `\n`-terminated raw byte lines before UTF-8 decoding so multibyte characters (e.g. Korean)
/// split across TCP chunks are never corrupted into U+FFFD.
pub(crate) fn drain_complete_utf8_lines(byte_buf: &mut Vec<u8>) -> Vec<String> {
    let mut lines = Vec::new();
    while let Some(nl_idx) = byte_buf.iter().position(|&b| b == b'\n') {
        let mut raw_line: Vec<u8> = byte_buf.drain(..=nl_idx).collect();
        raw_line.pop();
        if raw_line.last() == Some(&b'\r') {
            raw_line.pop();
        }
        lines.push(String::from_utf8_lossy(&raw_line).into_owned());
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_openai_text_and_function_call_sse() {
        let mut p = OpenAiSseParser::default();
        let ev1 = p.process_event(
            "req-1",
            r#"{"type":"response.output_text.delta","delta":"안녕하세요"}"#,
        );
        assert_eq!(ev1.len(), 1);
        assert_eq!(ev1[0].kind, "text_delta");
        assert_eq!(ev1[0].text.as_deref(), Some("안녕하세요"));

        let _ = p.process_event(
            "req-1",
            r#"{"type":"response.output_item.added","item":{"id":"fc_1","type":"function_call","call_id":"call_99","name":"rank_passive_nodes","arguments":""}}"#,
        );
        let _ = p.process_event(
            "req-1",
            r#"{"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"{\"metric\":\"dps\"}"}"#,
        );
        let done_call = p.process_event(
            "req-1",
            r#"{"type":"response.output_item.done","item":{"id":"fc_1","type":"function_call","call_id":"call_99","name":"rank_passive_nodes","arguments":"{\"metric\":\"dps\"}"}}"#,
        );
        assert_eq!(done_call.len(), 1);
        assert_eq!(done_call[0].kind, "tool_call");
        let tc = done_call[0].tool_call.as_ref().unwrap();
        assert_eq!(tc.call_id, "call_99");
        assert_eq!(tc.name, "rank_passive_nodes");

        let done = p.process_event(
            "req-1",
            r#"{"type":"response.completed","response":{"usage":{"input_tokens":420,"output_tokens":180}}}"#,
        );
        assert_eq!(done[0].kind, "done");
        assert_eq!(done[0].input_tokens, Some(420));
        assert_eq!(done[0].output_tokens, Some(180));
    }

    #[test]
    fn preserves_korean_utf8_split_across_tcp_chunks() {
        let sse =
            "data: {\"type\":\"response.output_text.delta\",\"delta\":\"번개 화살 빌드 분석\"}\n"
                .as_bytes();
        // Split right in the middle of a 3-byte Hangul character ('화')
        let split_at = sse.len() - 12;
        let mut buf = Vec::new();
        buf.extend_from_slice(&sse[..split_at]);
        assert!(drain_complete_utf8_lines(&mut buf).is_empty());
        buf.extend_from_slice(&sse[split_at..]);
        let lines = drain_complete_utf8_lines(&mut buf);
        assert_eq!(lines.len(), 1);
        let mut parser = OpenAiSseParser::default();
        let evs = parser.process_event("req-ko", lines[0].strip_prefix("data:").unwrap());
        assert_eq!(evs[0].text.as_deref(), Some("번개 화살 빌드 분석"));
    }

    #[test]
    fn responses_body_sets_store_false_and_reasoning_only_for_reasoning_models() {
        let gpt6_req = AiChatRequest {
            request_id: "r1".into(),
            provider: "openai_siwc".into(),
            model: "gpt-6.2-astra".into(),
            system_prompt: "sys".into(),
            messages: vec![],
            tools: vec![],
            web_search_enabled: true,
            reasoning_effort: Some("high".into()),
            reasoning_supported: None,
        };
        let body = build_openai_responses_body(&gpt6_req);
        assert_eq!(body.get("store").and_then(Value::as_bool), Some(false));
        assert_eq!(body.get("stream").and_then(Value::as_bool), Some(true));
        assert_eq!(
            body.get("reasoning")
                .and_then(|r| r.get("effort"))
                .and_then(Value::as_str),
            Some("high")
        );

        let legacy_req = AiChatRequest {
            model: "gpt-4.1".into(),
            ..gpt6_req.clone()
        };
        let legacy_body = build_openai_responses_body(&legacy_req);
        assert!(legacy_body.get("reasoning").is_none());

        // SIWC catalog metadata advertising `supported_reasoning_levels` also enables reasoning
        // even for future model slugs that don't match the name heuristic.
        let siwc_meta = json!({
            "models": [
                {
                    "slug": "nova-alpha-reasoning",
                    "display_name": "Nova Alpha",
                    "visibility": "list",
                    "supported_reasoning_levels": ["low", "medium", "high"]
                }
            ]
        });
        let parsed = super::super::models::parse_openai_models_response(&siwc_meta, "openai_siwc");
        assert!(parsed[0].supports_reasoning_effort);
        let meta_req = AiChatRequest {
            model: "nova-alpha-reasoning".into(),
            ..gpt6_req.clone()
        };
        let meta_body = build_openai_responses_body(&meta_req);
        assert_eq!(
            meta_body
                .get("reasoning")
                .and_then(|r| r.get("effort"))
                .and_then(Value::as_str),
            Some("high")
        );

        // Explicit catalog capability flag carried on AiChatRequest also controls the gate
        // (e.g., cached SIWC models loaded before the next /v1/models refresh).
        let explicit_req = AiChatRequest {
            model: "future-custom-model".into(),
            reasoning_supported: Some(true),
            ..gpt6_req
        };
        let explicit_body = build_openai_responses_body(&explicit_req);
        assert_eq!(
            explicit_body
                .get("reasoning")
                .and_then(|r| r.get("effort"))
                .and_then(Value::as_str),
            Some("high")
        );
    }

    #[test]
    fn responses_body_uses_stable_web_search_tool_when_enabled() {
        let with_search = AiChatRequest {
            request_id: "r-ws".into(),
            provider: "openai_siwc".into(),
            model: "gpt-6.2-astra".into(),
            system_prompt: "sys".into(),
            messages: vec![],
            tools: vec![],
            web_search_enabled: true,
            reasoning_effort: None,
            reasoning_supported: None,
        };
        let body = build_openai_responses_body(&with_search);
        let tools = body
            .get("tools")
            .and_then(Value::as_array)
            .expect("tools array");
        assert!(tools
            .iter()
            .any(|t| t.get("type").and_then(Value::as_str) == Some("web_search")));
        assert!(!tools
            .iter()
            .any(|t| t.get("type").and_then(Value::as_str) == Some("web_search_preview")));

        let without_search = AiChatRequest {
            web_search_enabled: false,
            ..with_search
        };
        assert!(build_openai_responses_body(&without_search)
            .get("tools")
            .is_none());
    }

    #[test]
    fn detects_unsupported_web_search_errors_without_false_positives() {
        assert!(is_unsupported_web_search_error(
            r#"{"detail":"Unsupported tool type: web_search_preview"}"#
        ));
        assert!(is_unsupported_web_search_error(
            r#"{"detail":"Unsupported tool type: web_search"}"#
        ));
        assert!(is_unsupported_web_search_error(
            "Hosted tool 'web_search' is not supported with o3-mini"
        ));
        assert!(!is_unsupported_web_search_error(
            r#"{"error":{"message":"Invalid model id"}}"#
        ));
        assert!(!is_unsupported_web_search_error(
            r#"{"detail":"Rate limit exceeded for web_search"}"#
        ));
    }
}
