//! OpenAI Responses API (`POST https://api.openai.com/v1/responses`) SSE streaming client.
//! Shared between Sign in with ChatGPT subscription OAuth and BYOK OpenAI API keys.

use super::{AiChatRequest, AiStreamEvent, AiToolCallPayload};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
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
        tools.push(json!({ "type": "web_search_preview" }));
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
    });

    if !tools.is_empty() {
        body["tools"] = Value::Array(tools);
    }
    if let Some(effort) = req.reasoning_effort.as_deref() {
        if matches!(effort, "low" | "medium" | "high") {
            body["reasoning"] = json!({ "effort": effort });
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
                        let item_id = item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let call_id = item
                            .get("call_id")
                            .and_then(|v| v.as_str())
                            .unwrap_or(&item_id)
                            .to_string();
                        let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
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

pub async fn stream_openai_responses(
    app: &AppHandle,
    client: &reqwest::Client,
    bearer_token: &str,
    req: &AiChatRequest,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let body = build_openai_responses_body(req);
    let resp = client
        .post(OPENAI_RESPONSES_URL)
        .bearer_auth(bearer_token)
        .header("Accept", "text/event-stream")
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("OpenAI 연결 실패: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let err_text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "OpenAI API 오류 (HTTP {status}): {}",
            err_text.chars().take(360).collect::<String>()
        ));
    }

    let mut parser = OpenAiSseParser::default();
    let mut stream = resp.bytes_stream();
    let mut line_buf = String::new();
    let mut saw_done = false;

    while let Some(chunk) = stream.next().await {
        if cancel.load(Ordering::SeqCst) {
            let _ = app.emit("ai-stream-event", AiStreamEvent::cancelled(&req.request_id));
            return Ok(());
        }
        let bytes = chunk.map_err(|e| format!("스트림 수신 오류: {e}"))?;
        line_buf.push_str(&String::from_utf8_lossy(&bytes));

        while let Some(nl_idx) = line_buf.find('\n') {
            let line = line_buf[..nl_idx].trim_end_matches('\r').to_string();
            line_buf.drain(..=nl_idx);

            if let Some(data) = line.strip_prefix("data:") {
                for ev in parser.process_event(&req.request_id, data) {
                    if ev.kind == "done" {
                        saw_done = true;
                    }
                    let _ = app.emit("ai-stream-event", ev);
                }
            }
        }
    }

    if !saw_done && !cancel.load(Ordering::SeqCst) {
        let _ = app.emit("ai-stream-event", AiStreamEvent::done(&req.request_id, None, None));
    }
    Ok(())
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
}
