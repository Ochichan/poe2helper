//! Tauri AI Bridge — secure credential management, OpenAI SIWC subscription OAuth,
//! streaming Responses/Messages API proxies, sandboxed local `claude` CLI subscription runner,
//! and ephemeral read/simulate/propose MCP server.

pub mod anthropic_stream;
pub mod claude_cli;
pub mod keyring_store;
pub mod mcp_server;
pub mod models;
pub mod openai_siwc;
pub mod openai_stream;

pub use claude_cli::{probe_claude_cli_sync, ClaudeCliProbeResult};
use keyring_store::{
    mask_secret_hint, CredentialVault, SLOT_ANTHROPIC_API_KEY, SLOT_OPENAI_API_KEY,
    SLOT_OPENAI_SIWC,
};
use mcp_server::{McpToolReplyPayload, PendingMcpCalls};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::process::Command;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{watch, Mutex as AsyncMutex};
use url::Url;

const ALLOWED_EXTERNAL_HOSTS: &[&str] = &[
    "auth.openai.com",
    "chatgpt.com",
    "platform.openai.com",
    "console.anthropic.com",
    "claude.ai",
    "code.claude.com",
    "docs.anthropic.com",
    "poe.kakaogames.com",
    "www.pathofexile.com",
];

pub struct AiBridgeState {
    active_cancels: StdMutex<HashMap<String, watch::Sender<bool>>>,
    pending_mcp_calls: PendingMcpCalls,
    siwc_refresh_lock: Arc<AsyncMutex<()>>,
}

impl Default for AiBridgeState {
    fn default() -> Self {
        Self {
            active_cancels: StdMutex::new(HashMap::new()),
            pending_mcp_calls: Arc::new(StdMutex::new(HashMap::new())),
            siwc_refresh_lock: Arc::new(AsyncMutex::new(())),
        }
    }
}

struct ActiveChat<'a> {
    state: &'a AiBridgeState,
    id: &'a str,
    cancelled: watch::Receiver<bool>,
}

impl ActiveChat<'_> {
    async fn until_cancelled<T>(&self, work: impl std::future::Future<Output = T>) -> Option<T> {
        let mut cancelled = self.cancelled.clone();
        tokio::select! {
            biased;
            _ = cancelled.wait_for(|stop| *stop) => None,
            result = work => Some(result),
        }
    }
}

impl Drop for ActiveChat<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.state.active_cancels.lock() {
            if let Some(sender) = active.remove(self.id) {
                sender.send_replace(true);
            }
        }
    }
}

impl AiBridgeState {
    fn begin_chat<'a>(&'a self, id: &'a str) -> Result<ActiveChat<'a>, String> {
        let mut active = self.active_cancels.lock().map_err(|e| e.to_string())?;
        if active.contains_key(id) {
            return Err("같은 ID의 AI 요청이 이미 실행 중입니다.".to_string());
        }
        let (sender, cancelled) = watch::channel(false);
        active.insert(id.to_owned(), sender);
        Ok(ActiveChat {
            state: self,
            id,
            cancelled,
        })
    }

    fn cancel_chat(&self, id: &str) -> Result<bool, String> {
        let active = self.active_cancels.lock().map_err(|e| e.to_string())?;
        if let Some(sender) = active.get(id) {
            sender.send_replace(true);
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub fn shutdown(&self) {
        if let Ok(active) = self.active_cancels.lock() {
            for sender in active.values() {
                sender.send_replace(true);
            }
        }
        if let Ok(mut pending) = self.pending_mcp_calls.lock() {
            pending.clear();
        }
    }
}

fn ai_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent("WraeclastLedger/0.2.0 (PoE2-AI-Bridge)")
                .connect_timeout(Duration::from_secs(15))
                .build()
                .map_err(|e| format!("AI HTTP 클라이언트 초기화 실패: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiToolDef {
    pub name: String,
    pub description: String,
    pub parameters: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiToolCallPayload {
    pub call_id: String,
    pub name: String,
    pub arguments_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiWireMessage {
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub tool_calls: Vec<AiToolCallPayload>,
    #[serde(default)]
    pub tool_call_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatRequest {
    pub request_id: String,
    pub provider: String, // "openai_siwc" | "openai_api" | "anthropic_api" | "claude_cli"
    pub model: String,
    pub system_prompt: String,
    pub messages: Vec<AiWireMessage>,
    #[serde(default)]
    pub tools: Vec<AiToolDef>,
    #[serde(default)]
    pub web_search_enabled: bool,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    #[serde(default)]
    pub reasoning_supported: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamEvent {
    pub request_id: String,
    pub kind: String, // "text_delta" | "tool_call" | "status" | "done" | "error" | "cancelled"
    pub text: Option<String>,
    pub tool_call: Option<AiToolCallPayload>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
}

impl AiStreamEvent {
    pub fn text_delta(request_id: &str, text: &str) -> Self {
        Self {
            request_id: request_id.to_string(),
            kind: "text_delta".to_string(),
            text: Some(text.to_string()),
            tool_call: None,
            input_tokens: None,
            output_tokens: None,
        }
    }

    pub fn status(request_id: &str, text: &str) -> Self {
        Self {
            request_id: request_id.to_string(),
            kind: "status".to_string(),
            text: Some(text.to_string()),
            tool_call: None,
            input_tokens: None,
            output_tokens: None,
        }
    }

    pub fn tool_call(request_id: &str, tc: AiToolCallPayload) -> Self {
        Self {
            request_id: request_id.to_string(),
            kind: "tool_call".to_string(),
            text: None,
            tool_call: Some(tc),
            input_tokens: None,
            output_tokens: None,
        }
    }

    pub fn done(request_id: &str, input_tokens: Option<u64>, output_tokens: Option<u64>) -> Self {
        Self {
            request_id: request_id.to_string(),
            kind: "done".to_string(),
            text: None,
            tool_call: None,
            input_tokens,
            output_tokens,
        }
    }

    pub fn error(request_id: &str, msg: &str) -> Self {
        Self {
            request_id: request_id.to_string(),
            kind: "error".to_string(),
            text: Some(msg.to_string()),
            tool_call: None,
            input_tokens: None,
            output_tokens: None,
        }
    }

    pub fn cancelled(request_id: &str) -> Self {
        Self {
            request_id: request_id.to_string(),
            kind: "cancelled".to_string(),
            text: None,
            tool_call: None,
            input_tokens: None,
            output_tokens: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiAuthStatus {
    pub openai_siwc_connected: bool,
    pub openai_siwc_plan_usage_granted: bool,
    pub openai_siwc_account: Option<String>,
    pub openai_siwc_expires_at_ms: Option<i64>,
    pub openai_api_key_set: bool,
    pub openai_api_key_hint: Option<String>,
    pub anthropic_api_key_set: bool,
    pub anthropic_api_key_hint: Option<String>,
    pub claude_cli: ClaudeCliProbeResult,
}

pub fn validate_external_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw).map_err(|e| format!("잘못된 URL 형식입니다: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("외부 링크는 HTTPS 주소만 열 수 있습니다.".to_string());
    }
    let host = parsed.host_str().unwrap_or("");
    let patch_notes = matches!(
        raw,
        "https://pathofexile2.com/community/post/683"
            | "https://poe2.kakaogames.com/community/post/1278"
    );
    if !patch_notes && !ALLOWED_EXTERNAL_HOSTS.contains(&host) {
        return Err(format!("허용되지 않은 외부 도메인입니다: {host}"));
    }
    Ok(parsed)
}

pub fn open_system_browser(url: &str) -> Result<(), String> {
    let validated = validate_external_url(url)?;
    let url_str = validated.as_str();
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url_str)
            .spawn()
            .map_err(|e| format!("브라우저 실행 실패: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url_str])
            .spawn()
            .map_err(|e| format!("브라우저 실행 실패: {e}"))?;
        Ok(())
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        Command::new("xdg-open")
            .arg(url_str)
            .spawn()
            .map_err(|e| format!("브라우저 실행 실패: {e}"))?;
        Ok(())
    }
}

fn build_auth_status(vault: &CredentialVault) -> AiAuthStatus {
    let siwc = vault.load_openai_siwc().ok().flatten();
    let openai_key = vault.get_secret(SLOT_OPENAI_API_KEY).ok().flatten();
    let anthropic_key = vault.get_secret(SLOT_ANTHROPIC_API_KEY).ok().flatten();
    let claude_cli = probe_claude_cli_sync();

    AiAuthStatus {
        openai_siwc_connected: siwc.is_some(),
        openai_siwc_plan_usage_granted: siwc.as_ref().is_some_and(|s| s.plan_usage_granted),
        openai_siwc_account: siwc
            .as_ref()
            .and_then(|s| s.account_email.clone().or_else(|| s.account_name.clone())),
        openai_siwc_expires_at_ms: siwc.as_ref().map(|s| s.expires_at_ms),
        openai_api_key_set: openai_key.is_some(),
        openai_api_key_hint: openai_key.as_deref().map(mask_secret_hint),
        anthropic_api_key_set: anthropic_key.is_some(),
        anthropic_api_key_hint: anthropic_key.as_deref().map(mask_secret_hint),
        claude_cli,
    }
}

#[tauri::command(async)]
pub fn ai_auth_status() -> Result<AiAuthStatus, String> {
    let vault = CredentialVault::default_app_vault();
    Ok(build_auth_status(&vault))
}

#[tauri::command(async)]
pub fn ai_claude_cli_probe() -> ClaudeCliProbeResult {
    probe_claude_cli_sync()
}

#[tauri::command]
pub async fn ai_openai_siwc_login() -> Result<AiAuthStatus, String> {
    let vault = CredentialVault::default_app_vault();
    let client = ai_http_client()?;
    let _session = openai_siwc::run_siwc_login(&vault, client).await?;
    Ok(build_auth_status(&vault))
}

#[tauri::command(async)]
pub fn ai_auth_save_api_key(provider: String, api_key: String) -> Result<AiAuthStatus, String> {
    let trimmed = api_key.trim();
    if trimmed.len() < 12 {
        return Err("유효한 API 키를 입력해 주세요.".to_string());
    }
    let slot = match provider.as_str() {
        "openai_api" => SLOT_OPENAI_API_KEY,
        "anthropic_api" => SLOT_ANTHROPIC_API_KEY,
        _ => return Err(format!("지원하지 않는 API 키 프로바이더입니다: {provider}")),
    };
    let vault = CredentialVault::default_app_vault();
    vault.set_secret(slot, trimmed)?;
    Ok(build_auth_status(&vault))
}

#[tauri::command(async)]
pub fn ai_auth_disconnect(provider: String) -> Result<AiAuthStatus, String> {
    let slot = match provider.as_str() {
        "openai_siwc" => SLOT_OPENAI_SIWC,
        "openai_api" => SLOT_OPENAI_API_KEY,
        "anthropic_api" => SLOT_ANTHROPIC_API_KEY,
        _ => return Err(format!("알 수 없는 프로바이더입니다: {provider}")),
    };
    let vault = CredentialVault::default_app_vault();
    vault.delete_secret(slot)?;
    Ok(build_auth_status(&vault))
}

#[tauri::command]
pub async fn ai_fetch_models(
    state: State<'_, AiBridgeState>,
    provider: String,
) -> Result<Vec<models::RemoteModelInfo>, String> {
    let vault = CredentialVault::default_app_vault();
    let client = ai_http_client()?;
    models::fetch_provider_models(&vault, client, &state.siwc_refresh_lock, &provider).await
}

#[tauri::command]
pub fn ai_open_external_url(url: String) -> Result<(), String> {
    open_system_browser(&url)
}

#[tauri::command]
pub async fn ai_chat_start(
    app: AppHandle,
    state: State<'_, AiBridgeState>,
    request: AiChatRequest,
) -> Result<(), String> {
    let vault = CredentialVault::default_app_vault();
    let client = ai_http_client()?;
    let chat = state.begin_chat(&request.request_id)?;
    let provider = async {
        match request.provider.as_str() {
            "openai_siwc" => {
                // Finish persisting a rotated refresh token even if the chat is cancelled.
                // Only this bounded credential operation can outlive the request.
                let lock = state.siwc_refresh_lock.clone();
                let token = tokio::spawn(async move {
                    openai_siwc::get_valid_siwc_access_token(&vault, client, &lock).await
                })
                .await
                .map_err(|e| e.to_string())??;
                openai_stream::stream_openai_responses(&app, client, &token, &request).await
            }
            "openai_api" => {
                let key = vault
                    .get_secret(SLOT_OPENAI_API_KEY)?
                    .ok_or_else(|| "OpenAI API 키가 설정되지 않았습니다.".to_string())?;
                openai_stream::stream_openai_responses(&app, client, &key, &request).await
            }
            "anthropic_api" => {
                let key = vault
                    .get_secret(SLOT_ANTHROPIC_API_KEY)?
                    .ok_or_else(|| "Anthropic API 키가 설정되지 않았습니다.".to_string())?;
                anthropic_stream::stream_anthropic_messages(&app, client, &key, &request).await
            }
            "claude_cli" => {
                claude_cli::stream_claude_cli(
                    &app,
                    &request,
                    state.pending_mcp_calls.clone(),
                    chat.cancelled.clone(),
                )
                .await
            }
            other => Err(format!("지원하지 않는 AI 프로바이더입니다: {other}")),
        }
    };
    let Some(result) = chat.until_cancelled(provider).await else {
        let _ = app.emit(
            "ai-stream-event",
            AiStreamEvent::cancelled(&request.request_id),
        );
        return Ok(());
    };

    if let Err(err_msg) = &result {
        let _ = app.emit(
            "ai-stream-event",
            AiStreamEvent::error(&request.request_id, err_msg),
        );
    }
    result
}

#[tauri::command]
pub fn ai_chat_cancel(state: State<'_, AiBridgeState>, request_id: String) -> Result<bool, String> {
    state.cancel_chat(&request_id)
}

#[tauri::command]
pub fn ai_mcp_tool_reply(
    state: State<'_, AiBridgeState>,
    call_id: String,
    result_json: String,
    is_error: bool,
) -> Result<bool, String> {
    let sender = state
        .pending_mcp_calls
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&call_id);
    if let Some(tx) = sender {
        let _ = tx.send(McpToolReplyPayload {
            result_json,
            is_error,
        });
        Ok(true)
    } else {
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancel_and_shutdown_wake_idle_chats_and_release_every_id() {
        use futures_util::future::join_all;
        use tokio::time::timeout;

        let state = AiBridgeState::default();
        let ids: Vec<_> = (0..128).map(|i| format!("cancel-{i}")).collect();
        let chats: Vec<_> = ids.iter().map(|id| state.begin_chat(id).unwrap()).collect();
        assert!(state.begin_chat(&ids[0]).is_err());
        let waits = join_all(
            chats
                .iter()
                .map(|chat| chat.until_cancelled(std::future::pending::<()>())),
        );
        let stop = async {
            tokio::task::yield_now().await;
            for id in ids.iter().step_by(2) {
                assert!(state.cancel_chat(id).unwrap());
            }
            state.shutdown();
        };
        let (results, ()) = timeout(Duration::from_secs(3), async { tokio::join!(waits, stop) })
            .await
            .unwrap();
        assert!(results.into_iter().all(|result| result.is_none()));
        drop(chats);
        for id in ids {
            assert!(!state.cancel_chat(&id).unwrap());
            let retry = state.begin_chat(&id).unwrap();
            assert_eq!(
                retry
                    .until_cancelled(async { Err::<(), _>("missing key") })
                    .await,
                Some(Err("missing key"))
            );
            drop(retry);
            assert!(!state.cancel_chat(&id).unwrap());
        }
    }

    #[tokio::test]
    async fn provider_streams_finish_on_terminal_events_and_cancel_during_network_silence() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;
        use tokio::sync::oneshot;
        use tokio::time::timeout;

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let state = AiBridgeState::default();
        for (name, event) in [
            ("OpenAI", Some(r#"{"type":"response.completed"}"#)),
            ("Anthropic", Some(r#"{"type":"message_stop"}"#)),
            ("OpenAI", None),
            ("Anthropic", None),
        ] {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let (ready, waiting) = oneshot::channel();
            let (release, keep_open) = oneshot::channel();
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = [0; 1024];
                assert!(socket.read(&mut request).await.unwrap() > 0);
                // Exercise both a stalled request for headers and an unfinished response body.
                if name == "Anthropic" || event.is_some() {
                    socket
                        .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n")
                        .await
                        .unwrap();
                }
                if let Some(body) = event {
                    socket
                        .write_all(format!("data: {body}\n\n").as_bytes())
                        .await
                        .unwrap();
                }
                ready.send(()).unwrap();
                let _ = keep_open.await;
            });
            let chat = state.begin_chat(name).unwrap();
            let mut openai = openai_stream::OpenAiSseParser::default();
            let mut anthropic = anthropic_stream::AnthropicSseParser::default();
            let mut seen = Vec::new();
            let work = async {
                let response = client.get(url).send().await.unwrap();
                openai_stream::read_provider_sse(
                    response,
                    name,
                    |data| {
                        if name == "OpenAI" {
                            openai.process_event(name, data)
                        } else {
                            anthropic.process_event(name, data)
                        }
                    },
                    |ev| seen.push(ev.kind),
                )
                .await
            };
            let trigger = async {
                waiting.await.unwrap();
                if event.is_none() {
                    assert!(state.cancel_chat(name).unwrap());
                }
            };
            let (result, ()) = timeout(Duration::from_secs(3), async {
                tokio::join!(chat.until_cancelled(work), trigger)
            })
            .await
            .expect("A silent connection must not keep a completed or cancelled chat open");
            if event.is_some() {
                assert_eq!(result, Some(Ok(())));
                assert_eq!(seen, ["done"]);
            } else {
                assert_eq!(result, None);
                assert!(seen.is_empty());
            }
            release.send(()).unwrap();
            server.await.unwrap();
        }
    }

    #[test]
    fn external_url_allowlist_blocks_arbitrary_hosts_and_schemes() {
        assert!(
            validate_external_url("https://poe.kakaogames.com/trade2/search/poe2/Standard").is_ok()
        );
        assert!(
            validate_external_url("https://poe.game.daum.net/trade2/search/poe2/Standard").is_err()
        );
        assert!(validate_external_url("https://chatgpt.com/settings/usage").is_ok());
        assert!(validate_external_url("https://pathofexile2.com/community/post/683").is_ok());
        assert!(validate_external_url("https://poe2.kakaogames.com/community/post/1278").is_ok());
        assert!(validate_external_url("https://auth.openai.com/api/accounts/authorize").is_ok());
        assert!(validate_external_url("http://chatgpt.com/settings/usage").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("https://evil.example.com/phish").is_err());
    }

    #[test]
    fn chat_request_deserializes_when_optional_reasoning_fields_are_omitted() {
        let json = r#"{
            "requestId": "req-1",
            "provider": "anthropic_api",
            "model": "claude-sonnet-4-6",
            "systemPrompt": "sys",
            "messages": [{"role": "user", "content": "hi"}]
        }"#;
        let parsed: AiChatRequest = serde_json::from_str(json).expect("must deserialize");
        assert_eq!(parsed.reasoning_effort, None);
        assert_eq!(parsed.reasoning_supported, None);
        assert_eq!(parsed.messages[0].tool_call_id, None);
        assert!(!parsed.web_search_enabled);
    }
}
