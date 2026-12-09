//! Ephemeral per-turn Streamable HTTP MCP server (`127.0.0.1:0` + 256-bit Bearer token)
//! that exposes ONLY curated PoE 2 read, calculation, simulation-proposal, and A2UI tools to
//! the sandboxed local `claude` CLI process.

use super::AiToolDef;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, watch};

const MAX_HTTP_HEAD_BYTES: usize = 16 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 1024 * 1024;
const HTTP_READ_TIMEOUT: Duration = Duration::from_secs(5);
const TOOL_EXEC_TIMEOUT: Duration = Duration::from_secs(25);
const MCP_PROTOCOL_VERSION: &str = "2025-03-26";

/// Single source of truth for the PoE 2 read/compute/proposal/A2UI MCP allowlist,
/// shared with the standalone `wl mcp-bridge` CLI (`wraeclast_ctl::mcp`).
use wraeclast_ctl::mcp::is_allowed_mcp_tool;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiMcpToolRequestEvent {
    pub call_id: String,
    pub request_id: String,
    pub name: String,
    pub arguments: Value,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolReplyPayload {
    pub result_json: String,
    pub is_error: bool,
}

pub type PendingMcpCalls = Arc<StdMutex<HashMap<String, oneshot::Sender<McpToolReplyPayload>>>>;

fn generate_bearer_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("MCP 토큰 생성 실패: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub struct EphemeralMcpServer {
    pub port: u16,
    pub token: String,
    shutdown_tx: watch::Sender<bool>,
    join_handle: Option<tokio::task::JoinHandle<()>>,
}

impl EphemeralMcpServer {
    pub fn mcp_url(&self) -> String {
        format!("http://127.0.0.1:{}/mcp", self.port)
    }

    pub async fn start(
        app: AppHandle,
        request_id: String,
        tools: Vec<AiToolDef>,
        pending_calls: PendingMcpCalls,
        cancel: Arc<AtomicBool>,
    ) -> Result<Self, String> {
        let filtered_tools: Arc<Vec<AiToolDef>> = Arc::new(
            tools
                .into_iter()
                .filter(|t| is_allowed_mcp_tool(&t.name))
                .collect(),
        );
        let token = generate_bearer_token()?;
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|e| format!("로컬 MCP 브릿지 포트 바인딩 실패: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let token_arc = Arc::new(token.clone());
        let req_id_arc = Arc::new(request_id);
        let call_seq = Arc::new(AtomicU64::new(1));

        let join_handle = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            break;
                        }
                    }
                    accepted = listener.accept() => {
                        let Ok((stream, _)) = accepted else {
                            continue;
                        };
                        let app_c = app.clone();
                        let req_id_c = req_id_arc.clone();
                        let tools_c = filtered_tools.clone();
                        let token_c = token_arc.clone();
                        let pending_c = pending_calls.clone();
                        let cancel_c = cancel.clone();
                        let seq_c = call_seq.clone();
                        tokio::spawn(async move {
                            let dispatcher = move |tool_name: String, args: Value| {
                                let app_i = app_c.clone();
                                let req_id_i = req_id_c.clone();
                                let pending_i = pending_c.clone();
                                let cancel_i = cancel_c.clone();
                                let seq_i = seq_c.clone();
                                async move {
                                    dispatch_webview_tool(
                                        &app_i,
                                        &req_id_i,
                                        &pending_i,
                                        &cancel_i,
                                        &seq_i,
                                        tool_name,
                                        args,
                                    )
                                    .await
                                }
                            };
                            handle_http_connection(stream, port, &token_c, &tools_c, dispatcher).await;
                        });
                    }
                }
            }
        });

        Ok(Self {
            port,
            token,
            shutdown_tx,
            join_handle: Some(join_handle),
        })
    }

    pub fn shutdown(mut self) {
        let _ = self.shutdown_tx.send(true);
        if let Some(handle) = self.join_handle.take() {
            handle.abort();
        }
    }
}

impl Drop for EphemeralMcpServer {
    fn drop(&mut self) {
        let _ = self.shutdown_tx.send(true);
        if let Some(handle) = self.join_handle.take() {
            handle.abort();
        }
    }
}

async fn dispatch_webview_tool(
    app: &AppHandle,
    request_id: &str,
    pending_calls: &PendingMcpCalls,
    cancel: &Arc<AtomicBool>,
    seq: &Arc<AtomicU64>,
    tool_name: String,
    arguments: Value,
) -> McpToolReplyPayload {
    if !is_allowed_mcp_tool(&tool_name) {
        return McpToolReplyPayload {
            result_json: json!({
                "ok": false,
                "error": format!("허용되지 않은 MCP 도구입니다: {tool_name}")
            })
            .to_string(),
            is_error: true,
        };
    }

    let n = seq.fetch_add(1, Ordering::SeqCst);
    let call_id = format!("mcp-{request_id}-{n}");
    let (tx, mut rx) = oneshot::channel();
    if let Ok(mut map) = pending_calls.lock() {
        map.insert(call_id.clone(), tx);
    } else {
        return McpToolReplyPayload {
            result_json: json!({ "ok": false, "error": "MCP 대기 테이블 잠금 실패" }).to_string(),
            is_error: true,
        };
    }

    let emit_res = app.emit(
        "ai-mcp-tool-request",
        AiMcpToolRequestEvent {
            call_id: call_id.clone(),
            request_id: request_id.to_string(),
            name: tool_name,
            arguments,
        },
    );
    if emit_res.is_err() {
        if let Ok(mut map) = pending_calls.lock() {
            map.remove(&call_id);
        }
        return McpToolReplyPayload {
            result_json:
                json!({ "ok": false, "error": "앱 창으로 도구 요청을 전달하지 못했습니다." })
                    .to_string(),
            is_error: true,
        };
    }

    let deadline = tokio::time::Instant::now() + TOOL_EXEC_TIMEOUT;
    let outcome = loop {
        if cancel.load(Ordering::SeqCst) {
            break McpToolReplyPayload {
                result_json: json!({ "ok": false, "error": "사용자가 AI 응답을 중단했습니다." })
                    .to_string(),
                is_error: true,
            };
        }
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            break McpToolReplyPayload {
                result_json: json!({ "ok": false, "error": "PoE 2 도구 실행 시간 초과 (25초)" })
                    .to_string(),
                is_error: true,
            };
        }
        let step = remaining.min(Duration::from_millis(120));
        match tokio::time::timeout(step, &mut rx).await {
            Ok(Ok(reply)) => break reply,
            Ok(Err(_)) => {
                break McpToolReplyPayload {
                    result_json: json!({ "ok": false, "error": "도구 응답 채널이 닫혔습니다." })
                        .to_string(),
                    is_error: true,
                };
            }
            Err(_) => continue,
        }
    };

    if let Ok(mut map) = pending_calls.lock() {
        map.remove(&call_id);
    }
    outcome
}

struct ParsedHttpHead {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body_start: Vec<u8>,
}

impl ParsedHttpHead {
    fn single_header(&self, name: &str) -> Option<&str> {
        let mut iter = self
            .headers
            .iter()
            .filter(|(k, _)| k == name)
            .map(|(_, v)| v.as_str());
        let first = iter.next()?;
        iter.next().is_none().then_some(first)
    }

    fn has_header(&self, name: &str) -> bool {
        self.headers.iter().any(|(k, _)| k == name)
    }
}

async fn read_http_head(
    stream: &mut TcpStream,
    deadline: tokio::time::Instant,
) -> Result<ParsedHttpHead, (u16, &'static str)> {
    let mut buf = Vec::with_capacity(2048);
    let mut chunk = [0u8; 4096];

    let head_end = loop {
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if buf.len() > MAX_HTTP_HEAD_BYTES {
            return Err((431, "request headers too large"));
        }
        let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
        if rem.is_zero() {
            return Err((400, "request head timeout"));
        }
        match tokio::time::timeout(rem, stream.read(&mut chunk)).await {
            Ok(Ok(0)) | Err(_) | Ok(Err(_)) => return Err((400, "incomplete request head")),
            Ok(Ok(n)) => buf.extend_from_slice(&chunk[..n]),
        }
    };

    let head_str =
        std::str::from_utf8(&buf[..head_end]).map_err(|_| (400, "invalid utf-8 head"))?;
    let mut lines = head_str.split("\r\n");
    let mut req_line = lines.next().unwrap_or("").split(' ');
    let (Some(method), Some(target), Some(ver), None) = (
        req_line.next(),
        req_line.next(),
        req_line.next(),
        req_line.next(),
    ) else {
        return Err((400, "malformed request line"));
    };
    if !ver.starts_with("HTTP/1.") {
        return Err((400, "unsupported http version"));
    }

    let mut headers = Vec::new();
    for line in lines {
        let Some((k, v)) = line.split_once(':') else {
            return Err((400, "malformed header"));
        };
        headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
    }

    Ok(ParsedHttpHead {
        method: method.to_string(),
        path: target.split('?').next().unwrap_or("").to_string(),
        headers,
        body_start: buf[head_end + 4..].to_vec(),
    })
}

async fn read_http_body(
    stream: &mut TcpStream,
    head: ParsedHttpHead,
    deadline: tokio::time::Instant,
) -> Result<Vec<u8>, (u16, &'static str)> {
    let mut chunk = [0u8; 4096];
    let has_te = head.has_header("transfer-encoding");
    let has_cl = head.has_header("content-length");
    if has_te && has_cl {
        return Err((400, "conflicting transfer-encoding and content-length"));
    }
    let is_chunked = head
        .headers
        .iter()
        .any(|(k, v)| k == "transfer-encoding" && v.to_ascii_lowercase().contains("chunked"));
    if has_te && !is_chunked {
        return Err((400, "unsupported transfer-encoding"));
    }

    if is_chunked {
        return read_chunked_body(stream, head.body_start, deadline, &mut chunk).await;
    }

    let content_len = match head.single_header("content-length") {
        Some(raw) => raw
            .parse::<usize>()
            .map_err(|_| (400, "invalid content-length"))?,
        None if has_cl => return Err((400, "duplicate content-length")),
        None => 0,
    };
    if content_len > MAX_HTTP_BODY_BYTES {
        return Err((413, "request body too large"));
    }
    let mut body = head.body_start;
    body.truncate(content_len);
    while body.len() < content_len {
        let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
        if rem.is_zero() {
            return Err((400, "request body timeout"));
        }
        let want = (content_len - body.len()).min(chunk.len());
        match tokio::time::timeout(rem, stream.read(&mut chunk[..want])).await {
            Ok(Ok(0)) | Err(_) | Ok(Err(_)) => return Err((400, "incomplete request body")),
            Ok(Ok(n)) => body.extend_from_slice(&chunk[..n]),
        }
    }

    Ok(body)
}

async fn read_chunked_body(
    stream: &mut TcpStream,
    mut raw: Vec<u8>,
    deadline: tokio::time::Instant,
    scratch: &mut [u8; 4096],
) -> Result<Vec<u8>, (u16, &'static str)> {
    let mut decoded = Vec::new();
    loop {
        // Ensure we have the chunk-size line terminated by \r\n.
        let line_end = loop {
            if let Some(pos) = raw.windows(2).position(|w| w == b"\r\n") {
                break pos;
            }
            if raw.len() > 256 {
                return Err((400, "malformed chunk size line"));
            }
            let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
            if rem.is_zero() {
                return Err((400, "chunked body timeout"));
            }
            match tokio::time::timeout(rem, stream.read(scratch)).await {
                Ok(Ok(0)) | Err(_) | Ok(Err(_)) => return Err((400, "incomplete chunked body")),
                Ok(Ok(n)) => raw.extend_from_slice(&scratch[..n]),
            }
        };

        let size_str = std::str::from_utf8(&raw[..line_end])
            .map_err(|_| (400, "invalid chunk size"))?
            .split(';')
            .next()
            .unwrap_or("")
            .trim();
        let chunk_len =
            usize::from_str_radix(size_str, 16).map_err(|_| (400, "invalid hex chunk size"))?;
        raw.drain(..line_end + 2);

        if chunk_len == 0 {
            break;
        }
        if decoded.len().saturating_add(chunk_len) > MAX_HTTP_BODY_BYTES {
            return Err((413, "chunked request body too large"));
        }

        let need = chunk_len + 2; // payload + trailing \r\n
        while raw.len() < need {
            let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
            if rem.is_zero() {
                return Err((400, "chunked payload timeout"));
            }
            match tokio::time::timeout(rem, stream.read(scratch)).await {
                Ok(Ok(0)) | Err(_) | Ok(Err(_)) => return Err((400, "incomplete chunk payload")),
                Ok(Ok(n)) => raw.extend_from_slice(&scratch[..n]),
            }
        }
        decoded.extend_from_slice(&raw[..chunk_len]);
        if &raw[chunk_len..chunk_len + 2] != b"\r\n" {
            return Err((400, "missing chunk terminator"));
        }
        raw.drain(..need);
    }
    Ok(decoded)
}

async fn write_http_response(stream: &mut TcpStream, status: u16, body: &str) {
    let reason = match status {
        200 => "OK",
        202 => "Accepted",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        _ => "Internal Server Error",
    };
    let resp = if body.is_empty() {
        format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        )
    } else {
        format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    };
    let _ = stream.write_all(resp.as_bytes()).await;
    let _ = stream.shutdown().await;
}

pub(crate) async fn handle_http_connection<F, Fut>(
    mut stream: TcpStream,
    port: u16,
    expected_token: &str,
    tools: &[AiToolDef],
    dispatcher: F,
) where
    F: FnOnce(String, Value) -> Fut,
    Fut: std::future::Future<Output = McpToolReplyPayload>,
{
    let deadline = tokio::time::Instant::now() + HTTP_READ_TIMEOUT;
    let head = match read_http_head(&mut stream, deadline).await {
        Ok(h) => h,
        Err((code, msg)) => {
            let body = json!({ "error": msg }).to_string();
            write_http_response(&mut stream, code, &body).await;
            return;
        }
    };

    // Enforce Origin, Host, and Bearer auth BEFORE reading up to 1 MiB of request body.
    if head.has_header("origin") {
        write_http_response(&mut stream, 403, r#"{"error":"origin_forbidden"}"#).await;
        return;
    }
    let host_ok = head
        .single_header("host")
        .is_some_and(|h| h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}"));
    if !host_ok {
        write_http_response(&mut stream, 403, r#"{"error":"invalid_host"}"#).await;
        return;
    }
    let authorized = head
        .single_header("authorization")
        .and_then(|v| v.strip_prefix("Bearer "))
        .is_some_and(|given| constant_time_eq(given.as_bytes(), expected_token.as_bytes()));
    if !authorized {
        write_http_response(&mut stream, 401, r#"{"error":"unauthorized"}"#).await;
        return;
    }

    if head.path != "/mcp" {
        write_http_response(&mut stream, 404, r#"{"error":"not_found"}"#).await;
        return;
    }
    if head.method != "POST" {
        write_http_response(&mut stream, 405, r#"{"error":"method_not_allowed"}"#).await;
        return;
    }

    let body = match read_http_body(&mut stream, head, deadline).await {
        Ok(b) => b,
        Err((code, msg)) => {
            let err_body = json!({ "error": msg }).to_string();
            write_http_response(&mut stream, code, &err_body).await;
            return;
        }
    };

    let payload: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            let body = json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": -32700, "message": "Parse error" }
            })
            .to_string();
            write_http_response(&mut stream, 400, &body).await;
            return;
        }
    };

    let (status, reply_opt) = process_mcp_jsonrpc(&payload, tools, dispatcher).await;
    match reply_opt {
        Some(val) => write_http_response(&mut stream, status, &val.to_string()).await,
        None => write_http_response(&mut stream, status, "").await,
    }
}

pub(crate) async fn process_mcp_jsonrpc<F, Fut>(
    payload: &Value,
    tools: &[AiToolDef],
    dispatcher: F,
) -> (u16, Option<Value>)
where
    F: FnOnce(String, Value) -> Fut,
    Fut: std::future::Future<Output = McpToolReplyPayload>,
{
    let method = payload.get("method").and_then(Value::as_str).unwrap_or("");
    let id = payload.get("id").cloned();

    // JSON-RPC notifications have no `id` or start with `notifications/`.
    if method.starts_with("notifications/") || id.is_none() {
        return (202, None);
    }
    let id_val = id.unwrap_or(Value::Null);

    match method {
        "server/discover" | "initialize" => (
            200,
            Some(json!({
                "jsonrpc": "2.0",
                "id": id_val,
                "result": {
                    "protocolVersion": MCP_PROTOCOL_VERSION,
                    "capabilities": { "tools": {} },
                    "serverInfo": {
                        "name": "wraeclast-poe2",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }
            })),
        ),
        "ping" => (
            200,
            Some(json!({
                "jsonrpc": "2.0",
                "id": id_val,
                "result": {}
            })),
        ),
        "tools/list" => {
            let mcp_tools: Vec<Value> = tools
                .iter()
                .filter(|t| is_allowed_mcp_tool(&t.name))
                .map(|t| {
                    json!({
                        "name": t.name,
                        "description": t.description,
                        "inputSchema": t.parameters,
                    })
                })
                .collect();
            (
                200,
                Some(json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": { "tools": mcp_tools }
                })),
            )
        }
        "tools/call" => {
            let params = payload.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));

            let advertised = tools.iter().any(|t| t.name == tool_name);
            if !is_allowed_mcp_tool(&tool_name) || !advertised {
                return (
                    200,
                    Some(json!({
                        "jsonrpc": "2.0",
                        "id": id_val,
                        "error": {
                            "code": -32601,
                            "message": format!("Tool not allowed or not enabled in this turn's MCP sandbox: {tool_name}")
                        }
                    })),
                );
            }

            let reply = dispatcher(tool_name, arguments).await;
            (
                200,
                Some(json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": {
                        "content": [{ "type": "text", "text": reply.result_json }],
                        "isError": reply.is_error
                    }
                })),
            )
        }
        other => (
            200,
            Some(json!({
                "jsonrpc": "2.0",
                "id": id_val,
                "error": {
                    "code": -32601,
                    "message": format!("Method not found: {other}")
                }
            })),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_tools() -> Vec<AiToolDef> {
        vec![
            AiToolDef {
                name: "rank_passive_nodes".to_string(),
                description: "Rank nodes".to_string(),
                parameters: json!({ "type": "object", "properties": {} }),
            },
            AiToolDef {
                name: "Bash".to_string(),
                description: "Disallowed shell".to_string(),
                parameters: json!({ "type": "object", "properties": {} }),
            },
            AiToolDef {
                name: "propose_build_changes".to_string(),
                description: "Simulate proposal".to_string(),
                parameters: json!({ "type": "object", "properties": {} }),
            },
        ]
    }

    #[tokio::test]
    async fn tools_list_filters_out_non_allowlisted_tools() {
        let tools = sample_tools();
        let req = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
        let (status, body) = process_mcp_jsonrpc(&req, &tools, |_, _| async {
            unreachable!("dispatcher should not run for tools/list")
        })
        .await;
        assert_eq!(status, 200);
        let list = body.unwrap()["result"]["tools"].as_array().unwrap().clone();
        let names: Vec<&str> = list.iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, vec!["rank_passive_nodes", "propose_build_changes"]);
        assert!(!names.contains(&"Bash"));
    }

    #[tokio::test]
    async fn tools_call_blocks_disallowed_tool_and_dispatches_allowed_tool() {
        let tools = sample_tools();
        let blocked_req = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": { "name": "Bash", "arguments": { "cmd": "rm -rf /" } }
        });
        let (status, body) = process_mcp_jsonrpc(&blocked_req, &tools, |_, _| async {
            unreachable!("blocked tool must never dispatch")
        })
        .await;
        assert_eq!(status, 200);
        assert_eq!(body.unwrap()["error"]["code"], -32601);

        // Also verify allowlisted tools omitted from this turn's `tools` list cannot be invoked.
        let omitted_req = json!({
            "jsonrpc": "2.0",
            "id": 22,
            "method": "tools/call",
            "params": { "name": "generate_vendor_regex", "arguments": {} }
        });
        let (_, omitted_body) = process_mcp_jsonrpc(&omitted_req, &tools, |_, _| async {
            unreachable!("omitted tool must never dispatch")
        })
        .await;
        assert_eq!(omitted_body.unwrap()["error"]["code"], -32601);

        let ok_req = json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": { "name": "rank_passive_nodes", "arguments": { "metric": "dps" } }
        });
        let (status2, body2) = process_mcp_jsonrpc(&ok_req, &tools, |name, args| async move {
            assert_eq!(name, "rank_passive_nodes");
            assert_eq!(args["metric"], "dps");
            McpToolReplyPayload {
                result_json: r#"{"ok":true,"nodes":[]}"#.to_string(),
                is_error: false,
            }
        })
        .await;
        assert_eq!(status2, 200);
        let b2 = body2.unwrap();
        assert_eq!(b2["result"]["isError"], false);
        assert_eq!(
            b2["result"]["content"][0]["text"],
            r#"{"ok":true,"nodes":[]}"#
        );
    }

    #[tokio::test]
    async fn http_layer_enforces_bearer_token_host_and_origin() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let tools = sample_tools();

        let server = tokio::spawn(async move {
            for _ in 0..5 {
                let (stream, _) = listener.accept().await.unwrap();
                handle_http_connection(stream, port, "tok-secret-123", &tools, |_, _| async {
                    McpToolReplyPayload {
                        result_json: "{}".into(),
                        is_error: false,
                    }
                })
                .await;
            }
        });

        async fn send_raw(port: u16, raw: &str) -> String {
            let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            s.write_all(raw.as_bytes()).await.unwrap();
            let mut out = Vec::new();
            s.read_to_end(&mut out).await.unwrap();
            String::from_utf8_lossy(&out).into_owned()
        }

        // 1) Wrong bearer token -> 401
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
        let r1 = send_raw(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer wrong\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ),
        )
        .await;
        assert!(r1.starts_with("HTTP/1.1 401"));

        // 2) Browser Origin header -> 403
        let r2 = send_raw(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example\r\nAuthorization: Bearer tok-secret-123\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ),
        )
        .await;
        assert!(r2.starts_with("HTTP/1.1 403"));

        // 3) Valid request -> 200
        let r3 = send_raw(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer tok-secret-123\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ),
        )
        .await;
        assert!(r3.starts_with("HTTP/1.1 200"));
        assert!(r3.contains(r#""result":{}"#));

        // 4) Chunked Transfer-Encoding request -> 200
        let chunked_body = format!("{:x}\r\n{}\r\n0\r\n\r\n", body.len(), body);
        let r4 = send_raw(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer tok-secret-123\r\nTransfer-Encoding: chunked\r\n\r\n{chunked_body}",
            ),
        )
        .await;
        assert!(r4.starts_with("HTTP/1.1 200"));
        assert!(r4.contains(r#""result":{}"#));

        // 5) Conflicting Transfer-Encoding + Content-Length smuggling attempt -> 400
        let r5 = send_raw(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer tok-secret-123\r\nTransfer-Encoding: chunked\r\nContent-Length: {}\r\n\r\n{chunked_body}",
                body.len()
            ),
        )
        .await;
        assert!(r5.starts_with("HTTP/1.1 400"));

        server.await.unwrap();
    }
}
