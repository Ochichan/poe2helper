//! Anthropic Messages API (`POST https://api.anthropic.com/v1/messages`) SSE streaming client.

use super::openai_stream::drain_complete_utf8_lines;
use super::{AiChatRequest, AiStreamEvent, AiToolCallPayload};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const ANTHROPIC_MESSAGES_URL: &str = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION: &str = "2023-06-01";

pub fn build_anthropic_messages_body(req: &AiChatRequest) -> Value {
    let mut messages: Vec<Value> = Vec::new();
    for msg in &req.messages {
        match msg.role.as_str() {
            "user" => {
                messages.push(json!({
                    "role": "user",
                    "content": msg.content,
                }));
            }
            "assistant" => {
                let mut blocks: Vec<Value> = Vec::new();
                if !msg.content.is_empty() {
                    blocks.push(json!({ "type": "text", "text": msg.content }));
                }
                for tc in &msg.tool_calls {
                    let parsed_input = serde_json::from_str::<Value>(&tc.arguments_json)
                        .unwrap_or_else(|_| json!({}));
                    blocks.push(json!({
                        "type": "tool_use",
                        "id": tc.call_id,
                        "name": tc.name,
                        "input": parsed_input,
                    }));
                }
                if !blocks.is_empty() {
                    messages.push(json!({ "role": "assistant", "content": blocks }));
                }
            }
            "tool" => {
                if let Some(call_id) = msg.tool_call_id.as_ref() {
                    let block = json!({
                        "type": "tool_result",
                        "tool_use_id": call_id,
                        "content": msg.content,
                    });
                    // Anthropic requires consecutive tool_result blocks in a single user message.
                    let merged = if let Some(last) = messages.last_mut() {
                        if last.get("role").and_then(|r| r.as_str()) == Some("user")
                            && last.get("content").is_some_and(Value::is_array)
                        {
                            if let Some(arr) = last.get_mut("content").and_then(Value::as_array_mut)
                            {
                                arr.push(block.clone());
                                true
                            } else {
                                false
                            }
                        } else {
                            false
                        }
                    } else {
                        false
                    };
                    if !merged {
                        messages.push(json!({
                            "role": "user",
                            "content": [block],
                        }));
                    }
                }
            }
            _ => {}
        }
    }

    let tools: Vec<Value> = req
        .tools
        .iter()
        .map(|t| {
            json!({
                "name": t.name,
                "description": t.description,
                "input_schema": t.parameters,
            })
        })
        .collect();

    let mut body = json!({
        "model": req.model,
        "max_tokens": 4096,
        "stream": true,
        "system": [
            {
                "type": "text",
                "text": req.system_prompt,
                "cache_control": { "type": "ephemeral" }
            }
        ],
        "messages": messages,
    });
    if !tools.is_empty() {
        body["tools"] = Value::Array(tools);
    }
    body
}

#[derive(Default)]
pub struct AnthropicSseParser {
    /// content_block index -> (call_id, name, json_buffer)
    tool_blocks: HashMap<u64, (String, String, String)>,
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
}

impl AnthropicSseParser {
    pub fn process_event(&mut self, request_id: &str, data_str: &str) -> Vec<AiStreamEvent> {
        let trimmed = data_str.trim();
        if trimmed.is_empty() {
            return Vec::new();
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            return Vec::new();
        };
        let kind = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let mut out = Vec::new();

        match kind {
            "message_start" => {
                self.input_tokens = val
                    .get("message")
                    .and_then(|m| m.get("usage"))
                    .and_then(|u| u.get("input_tokens"))
                    .and_then(|v| v.as_u64());
            }
            "content_block_start" => {
                if let (Some(idx), Some(block)) = (
                    val.get("index").and_then(|v| v.as_u64()),
                    val.get("content_block"),
                ) {
                    if block.get("type").and_then(|v| v.as_str()) == Some("tool_use") {
                        let id = block
                            .get("id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let name = block
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        self.tool_blocks
                            .insert(idx, (id, name.clone(), String::new()));
                        out.push(AiStreamEvent::status(
                            request_id,
                            &format!("도구 호출 준비 · {name}"),
                        ));
                    }
                }
            }
            "content_block_delta" => {
                let idx = val.get("index").and_then(|v| v.as_u64()).unwrap_or(0);
                if let Some(delta) = val.get("delta") {
                    match delta.get("type").and_then(|v| v.as_str()) {
                        Some("text_delta") => {
                            if let Some(txt) = delta.get("text").and_then(|v| v.as_str()) {
                                if !txt.is_empty() {
                                    out.push(AiStreamEvent::text_delta(request_id, txt));
                                }
                            }
                        }
                        Some("input_json_delta") => {
                            if let Some(part) = delta.get("partial_json").and_then(|v| v.as_str()) {
                                if let Some(entry) = self.tool_blocks.get_mut(&idx) {
                                    entry.2.push_str(part);
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            "content_block_stop" => {
                if let Some(idx) = val.get("index").and_then(|v| v.as_u64()) {
                    if let Some((call_id, name, raw_args)) = self.tool_blocks.remove(&idx) {
                        let arguments_json = if raw_args.trim().is_empty() {
                            "{}".to_string()
                        } else {
                            raw_args
                        };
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
            "message_delta" => {
                if let Some(out_tok) = val
                    .get("usage")
                    .and_then(|u| u.get("output_tokens"))
                    .and_then(|v| v.as_u64())
                {
                    self.output_tokens = Some(out_tok);
                }
            }
            "message_stop" => {
                out.push(AiStreamEvent::done(
                    request_id,
                    self.input_tokens,
                    self.output_tokens,
                ));
            }
            "error" => {
                let msg = val
                    .get("error")
                    .and_then(|e| e.get("message"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("Anthropic 응답 생성 중 오류가 발생했습니다.");
                out.push(AiStreamEvent::error(request_id, msg));
            }
            _ => {}
        }
        out
    }
}

const STREAM_CANCEL_POLL: Duration = Duration::from_millis(200);
const STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(120);

pub async fn stream_anthropic_messages(
    app: &AppHandle,
    client: &reqwest::Client,
    api_key: &str,
    req: &AiChatRequest,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let body = build_anthropic_messages_body(req);
    let mut send_fut = Box::pin(
        client
            .post(ANTHROPIC_MESSAGES_URL)
            .header("x-api-key", api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .header("Accept", "text/event-stream")
            .header("Content-Type", "application/json")
            .json(&body)
            .send(),
    );
    let started = Instant::now();
    let resp = loop {
        if cancel.load(Ordering::SeqCst) {
            let _ = app.emit("ai-stream-event", AiStreamEvent::cancelled(&req.request_id));
            return Ok(());
        }
        if started.elapsed() >= STREAM_IDLE_TIMEOUT {
            return Err("Anthropic 응답 대기 시간이 초과되었습니다(120초).".to_string());
        }
        match tokio::time::timeout(STREAM_CANCEL_POLL, &mut send_fut).await {
            Ok(Ok(r)) => break r,
            Ok(Err(e)) => return Err(format!("Anthropic 연결 실패: {e}")),
            Err(_) => continue,
        }
    };

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let err_text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Anthropic API 오류 (HTTP {status}): {}",
            err_text.chars().take(360).collect::<String>()
        ));
    }

    let mut parser = AnthropicSseParser::default();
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
                    return Err("Anthropic 스트림 응답이 120초 동안 중단되었습니다.".to_string());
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
        return Err(
            "Anthropic 응답 스트림이 완료 신호 전에 예기치 않게 종료되었습니다.".to_string(),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_anthropic_text_and_tool_use_sse() {
        let mut p = AnthropicSseParser::default();
        let _ = p.process_event(
            "req-a",
            r#"{"type":"message_start","message":{"usage":{"input_tokens":510}}}"#,
        );
        let t = p.process_event(
            "req-a",
            r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"빌드 분석"}}"#,
        );
        assert_eq!(t[0].text.as_deref(), Some("빌드 분석"));

        let _ = p.process_event(
            "req-a",
            r#"{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"get_calcs_breakdown"}}"#,
        );
        let _ = p.process_event(
            "req-a",
            r#"{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"section\":\"defense\"}"}}"#,
        );
        let done_tool = p.process_event("req-a", r#"{"type":"content_block_stop","index":1}"#);
        assert_eq!(done_tool[0].kind, "tool_call");
        assert_eq!(
            done_tool[0].tool_call.as_ref().unwrap().arguments_json,
            r#"{"section":"defense"}"#
        );

        let _ = p.process_event(
            "req-a",
            r#"{"type":"message_delta","usage":{"output_tokens":95}}"#,
        );
        let stop = p.process_event("req-a", r#"{"type":"message_stop"}"#);
        assert_eq!(stop[0].kind, "done");
        assert_eq!(stop[0].input_tokens, Some(510));
        assert_eq!(stop[0].output_tokens, Some(95));
    }
}
