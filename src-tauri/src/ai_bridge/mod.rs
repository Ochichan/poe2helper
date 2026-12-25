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
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex as AsyncMutex;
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
    "pathofexile.com",
    "kr.pathofexile.com",
    "jp.pathofexile.com",
    "tw.pathofexile.com",
    "de.pathofexile.com",
    "fr.pathofexile.com",
    "ru.pathofexile.com",
    "br.pathofexile.com",
    "es.pathofexile.com",
    "th.pathofexile.com",
    "mobalytics.gg",
    "www.mobalytics.gg",
    "app.mobalytics.gg",
    "www.app.mobalytics.gg",
    "maxroll.gg",
    "www.maxroll.gg",
    "planners.maxroll.gg",
    "www.planners.maxroll.gg",
    "poe.ninja",
    "www.poe.ninja",
    "poe2.ninja",
    "www.poe2.ninja",
    "poe2db.tw",
    "www.poe2db.tw",
    "poe2.poedb.tw",
    "www.poe2.poedb.tw",
    "poe2scout.com",
    "www.poe2scout.com",
    "pobb.in",
    "www.pobb.in",
    "pob.gg",
    "www.pob.gg",
    "pob.party",
    "www.pob.party",
    "pobarchives.com",
    "www.pobarchives.com",
    "pob.cool",
    "www.pob.cool",
    "pastebin.com",
    "www.pastebin.com",
    "rentry.co",
    "www.rentry.co",
    "rentry.org",
    "www.rentry.org",
    "gist.githubusercontent.com",
    "raw.githubusercontent.com",
    "gist.github.com",
    "www.gist.github.com",
    "poe-vault.com",
    "www.poe-vault.com",
    "icy-veins.com",
    "www.icy-veins.com",
    "poe2builds.cc",
    "www.poe2builds.cc",
    "poe2builds.net",
    "www.poe2builds.net",
    "poe2build.com",
    "www.poe2build.com",
    "poe2.app",
    "www.poe2.app",
    "poeplanner.com",
    "www.poeplanner.com",
    "pathofexile2.wiki.fextralife.com",
    "poe2wiki.net",
    "www.poe2wiki.net",
    "craftofexile.com",
    "www.craftofexile.com",
    "filterblade.xyz",
    "www.filterblade.xyz",
    "poe2filter.com",
    "www.poe2filter.com",
    "poe2.xyz",
    "www.poe2.xyz",
    "raiddex.com",
    "www.raiddex.com",
    "data.exiledata.dev",
    "karuipolska.pl",
    "www.karuipolska.pl",
    "www.poe.kakaogames.com",
    "poe2.inven.co.kr",
    "www.poe2.inven.co.kr",
    "m.poe2.inven.co.kr",
    "webzine.inven.co.kr",
    "www.webzine.inven.co.kr",
    "m.webzine.inven.co.kr",
    "inven.co.kr",
    "www.inven.co.kr",
    "m.inven.co.kr",
    "gall.dcinside.com",
    "mini.dcinside.com",
    "m.dcinside.com",
    "dcinside.com",
    "www.dcinside.com",
    "arca.live",
    "www.arca.live",
    "m.arca.live",
    "fmkorea.com",
    "www.fmkorea.com",
    "m.fmkorea.com",
    "ruliweb.com",
    "www.ruliweb.com",
    "bbs.ruliweb.com",
    "m.ruliweb.com",
    "cafe.naver.com",
    "m.cafe.naver.com",
    "blog.naver.com",
    "m.blog.naver.com",
    "game.naver.com",
    "m.game.naver.com",
    "post.naver.com",
    "m.post.naver.com",
    "cafe.daum.net",
    "m.cafe.daum.net",
    "chzzk.naver.com",
    "m.chzzk.naver.com",
    "sooplive.co.kr",
    "www.sooplive.co.kr",
    "m.sooplive.co.kr",
    "ch.sooplive.co.kr",
    "vod.sooplive.co.kr",
    "play.sooplive.co.kr",
    "sooplive.com",
    "www.sooplive.com",
    "m.sooplive.com",
    "ch.sooplive.com",
    "vod.sooplive.com",
    "play.sooplive.com",
    "www.twitch.tv",
    "twitch.tv",
    "m.twitch.tv",
    "clips.twitch.tv",
    "discord.gg",
    "discord.com",
    "www.discord.com",
    "notion.so",
    "www.notion.so",
    "notion.site",
    "poe2.re",
    "www.poe2.re",
    "www.reddit.com",
    "reddit.com",
    "old.reddit.com",
    "m.reddit.com",
    "www.youtube.com",
    "youtube.com",
    "m.youtube.com",
    "youtu.be",
    "x.com",
    "www.x.com",
    "mobile.x.com",
    "twitter.com",
    "www.twitter.com",
    "mobile.twitter.com",
    "bilibili.com",
    "www.bilibili.com",
    "m.bilibili.com",
];

pub struct AiBridgeState {
    active_cancels: StdMutex<HashMap<String, Arc<AtomicBool>>>,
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

impl AiBridgeState {
    pub fn shutdown(&self) {
        if let Ok(mut map) = self.active_cancels.lock() {
            for (_, flag) in map.drain() {
                flag.store(true, Ordering::SeqCst);
            }
        }
        if let Ok(mut pending) = self.pending_mcp_calls.lock() {
            pending.clear();
        }
    }
}

fn ai_http_client(provider: &str) -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    static SIWC_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    let subscription = provider == "openai_siwc";
    let cache = if subscription { &SIWC_CLIENT } else { &CLIENT };
    cache
        .get_or_init(|| {
            let builder = reqwest::Client::builder();
            #[cfg(windows)]
            let builder = if subscription {
                use rustls_platform_verifier::ConfigVerifierExt;
                let config = rustls::ClientConfig::with_platform_verifier()
                    .map_err(|_| "Windows 인증서 검증을 초기화하지 못했습니다.".to_string())?;
                builder.use_preconfigured_tls(config)
            } else {
                builder
            };
            builder
                .user_agent(concat!(
                    "WraeclastLedger/",
                    env!("CARGO_PKG_VERSION"),
                    " (PoE2-AI-Bridge)"
                ))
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
    if parsed.port().is_some() || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("외부 링크에 포트나 계정 정보를 포함할 수 없습니다.".to_string());
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let bare_host = host.strip_prefix("www.").unwrap_or(host.as_str());
    let poe2_official_host = matches!(bare_host, "pathofexile2.com" | "poe2.kakaogames.com");
    let community_post = poe2_official_host
        && parsed
            .path()
            .strip_prefix("/community/post/")
            .map(|rest| rest.strip_suffix('/').unwrap_or(rest))
            .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()));
    let trade_search = poe2_official_host
        && (parsed.path() == "/trade"
            || parsed.path() == "/trade2"
            || parsed.path().starts_with("/trade/")
            || parsed.path().starts_with("/trade2/"));
    let account_profile = poe2_official_host
        && (parsed.path() == "/account" || parsed.path().starts_with("/account/"));
    let raw_path_slice = raw.split(['?', '#']).next().unwrap_or(raw);
    let raw_path_lower = raw_path_slice.to_ascii_lowercase();
    let clean_path = !raw_path_slice.contains("..")
        && !raw_path_slice.contains('\\')
        && !raw_path_lower.contains("%2e")
        && !raw_path_lower.contains("%2f")
        && !raw_path_lower.contains("%5c")
        && !parsed.path().contains("..")
        && !parsed.path().contains('\\');
    let github_releases = clean_path
        && ((host == "github.com"
            && (parsed.path() == "/Ochichan/poe2helper/releases"
                || parsed.path().starts_with("/Ochichan/poe2helper/releases/")))
            || (bare_host == "github.com"
                && (parsed.path() == "/grindinggear/poe2-skilltree-export"
                    || parsed
                        .path()
                        .starts_with("/grindinggear/poe2-skilltree-export/"))));
    let github_segments: Vec<&str> = parsed.path().split('/').filter(|s| !s.is_empty()).collect();
    let github_build_file = clean_path
        && bare_host == "github.com"
        && ((github_segments.len() >= 5
            && (github_segments[2].eq_ignore_ascii_case("blob")
                || github_segments[2].eq_ignore_ascii_case("raw"))
            && github_segments.last().is_some_and(|last| {
                let lower = last.to_ascii_lowercase();
                lower.ends_with(".build")
                    || lower.ends_with(".filter")
                    || lower.ends_with(".xml")
                    || lower.ends_with(".pob")
                    || lower.ends_with(".wlp2")
            }))
            || (github_segments.len() >= 6
                && github_segments[2].eq_ignore_ascii_case("releases")
                && github_segments[3].eq_ignore_ascii_case("download")
                && github_segments.last().is_some_and(|last| {
                    let lower = last.to_ascii_lowercase();
                    lower.ends_with(".build") || lower.ends_with(".filter")
                })));
    let discord_attachment = clean_path
        && matches!(host.as_str(), "cdn.discordapp.com" | "media.discordapp.net")
        && parsed.path().starts_with("/attachments/")
        && {
            let lower_path = parsed.path().to_ascii_lowercase();
            lower_path.ends_with(".build")
                || lower_path.ends_with(".filter")
                || lower_path.ends_with(".xml")
                || lower_path.ends_with(".pob")
                || lower_path.ends_with(".wlp2")
                || lower_path.ends_with(".txt")
        };
    let google_docs_sheet = clean_path
        && host == "docs.google.com"
        && (parsed.path().starts_with("/spreadsheets/") || parsed.path().starts_with("/document/"));
    let is_single_label_sub = |suffix: &str| {
        host.strip_suffix(suffix).is_some_and(|sub| {
            !sub.is_empty()
                && sub.len() <= 63
                && !sub.starts_with('-')
                && !sub.ends_with('-')
                && sub
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
    };
    let tistory_host = is_single_label_sub(".tistory.com");
    let notion_site_host = is_single_label_sub(".notion.site");
    if !community_post
        && !trade_search
        && !account_profile
        && !github_releases
        && !github_build_file
        && !discord_attachment
        && !google_docs_sheet
        && !tistory_host
        && !notion_site_host
        && !ALLOWED_EXTERNAL_HOSTS.contains(&host.as_str())
    {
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
    let client = ai_http_client("openai_siwc")?;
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
    let client = ai_http_client(&provider)?;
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
    let client = ai_http_client(&request.provider)?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut map = state.active_cancels.lock().map_err(|e| e.to_string())?;
        map.insert(request.request_id.clone(), cancel.clone());
    }

    let result = match request.provider.as_str() {
        "openai_siwc" => {
            match openai_siwc::get_valid_siwc_access_token(&vault, client, &state.siwc_refresh_lock)
                .await
            {
                Ok(token) => {
                    openai_stream::stream_openai_responses(&app, client, &token, &request, cancel)
                        .await
                }
                Err(e) => Err(e),
            }
        }
        "openai_api" => {
            let key = vault
                .get_secret(SLOT_OPENAI_API_KEY)?
                .ok_or_else(|| "OpenAI API 키가 설정되지 않았습니다.".to_string())?;
            openai_stream::stream_openai_responses(&app, client, &key, &request, cancel).await
        }
        "anthropic_api" => {
            let key = vault
                .get_secret(SLOT_ANTHROPIC_API_KEY)?
                .ok_or_else(|| "Anthropic API 키가 설정되지 않았습니다.".to_string())?;
            anthropic_stream::stream_anthropic_messages(&app, client, &key, &request, cancel).await
        }
        "claude_cli" => {
            claude_cli::stream_claude_cli(&app, &request, state.pending_mcp_calls.clone(), cancel)
                .await
        }
        other => Err(format!("지원하지 않는 AI 프로바이더입니다: {other}")),
    };

    if let Ok(mut map) = state.active_cancels.lock() {
        map.remove(&request.request_id);
    }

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
    let map = state.active_cancels.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = map.get(&request_id) {
        flag.store(true, Ordering::SeqCst);
        Ok(true)
    } else {
        Ok(false)
    }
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
    async fn subscription_client_is_reused_and_isolated_from_api_keys() {
        let subscription = ai_http_client("openai_siwc").unwrap();
        assert!(std::ptr::eq(
            subscription,
            ai_http_client("openai_siwc").unwrap()
        ));
        for provider in ["openai_api", "anthropic_api"] {
            assert!(!std::ptr::eq(
                subscription,
                ai_http_client(provider).unwrap()
            ));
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
        for host in ["poe2.kakaogames.com", "pathofexile2.com"] {
            assert!(validate_external_url(&format!(
                "https://{host}/trade/search/poe2/Standard?q=x"
            ))
            .is_ok());
            assert!(validate_external_url(&format!(
                "https://{host}/trade2/search/poe2/Standard?q=x"
            ))
            .is_ok());
            assert!(validate_external_url(&format!(
                "https://{host}/api/trade/search/poe2/Standard"
            ))
            .is_err());
            assert!(validate_external_url(&format!(
                "https://{host}:8080/trade/search/poe2/Standard"
            ))
            .is_err());
        }
        assert!(validate_external_url(
            "https://github.com/grindinggear/poe2-skilltree-export/releases"
        )
        .is_ok());
        assert!(validate_external_url("https://github.com/evil/repo/releases").is_err());
        assert!(validate_external_url("https://poe2guide.tistory.com/42").is_ok());
        assert!(validate_external_url("https://nested.sub.tistory.com/42").is_err());
        assert!(validate_external_url("https://-x.tistory.com/42").is_err());
        assert!(validate_external_url("https://tistory.com/42").is_err());
        assert!(validate_external_url("https://chatgpt.com/settings/usage").is_ok());
        assert!(validate_external_url("https://pathofexile2.com/community/post/683").is_ok());
        assert!(validate_external_url("https://pathofexile2.com/community/post/1420").is_ok());
        assert!(validate_external_url("https://pathofexile2.com/community/post/1420/").is_ok());
        assert!(validate_external_url("https://pathofexile2.com/community/post/1420//").is_err());
        assert!(validate_external_url("https://pathofexile2.com/community/post/").is_err());
        assert!(validate_external_url("https://pathofexile2.com/trade").is_ok());
        assert!(validate_external_url("https://poe2.kakaogames.com/trade").is_ok());
        assert!(validate_external_url("https://poe2.kakaogames.com/community/post/1278").is_ok());
        assert!(validate_external_url("https://poe2.kakaogames.com/community/post/1278/").is_ok());
        assert!(validate_external_url("https://raiddex.com/poe2").is_ok());
        assert!(validate_external_url("https://data.exiledata.dev/poe2").is_ok());
        assert!(validate_external_url("https://karuipolska.pl/poe2").is_ok());
        assert!(validate_external_url("https://bbs.ruliweb.com/game/86738").is_ok());
        assert!(validate_external_url("https://rentry.co/poe2spark").is_ok());
        assert!(validate_external_url("https://www.craftofexile.com/?game=poe2").is_ok());
        assert!(validate_external_url("https://pob.gg/abc12345").is_ok());
        assert!(validate_external_url("https://poe2build.com/builds/spark").is_ok());
        assert!(validate_external_url("https://poe2.app/builds/spark").is_ok());
        assert!(validate_external_url("https://m.chzzk.naver.com/live/abc").is_ok());
        assert!(validate_external_url("https://play.sooplive.co.kr/test/123").is_ok());
        assert!(validate_external_url("https://www.arca.live/b/poe2/123").is_ok());
        assert!(validate_external_url("https://auth.openai.com/api/accounts/authorize").is_ok());
        // v6: www. normalization, account profiles, GitHub typed files, new PoE 2 community/tool hosts
        assert!(validate_external_url("https://www.poe2.poedb.tw/kr/Spark").is_ok());
        assert!(validate_external_url("https://www.gist.github.com/waggle/abc").is_ok());
        assert!(
            validate_external_url("https://pathofexile2.com/account/view-profile/Exile").is_ok()
        );
        assert!(validate_external_url("https://github.com/user/repo/blob/main/my.build").is_ok());
        assert!(
            validate_external_url("https://github.com/user/repo/raw/main/strict.filter").is_ok()
        );
        assert!(
            validate_external_url("https://github.com/user/repo/blob/main/malware.exe").is_err()
        );
        assert!(validate_external_url("https://docs.google.com/spreadsheets/d/abc").is_ok());
        assert!(validate_external_url("https://docs.google.com/document/d/abc").is_ok());
        assert!(validate_external_url("https://docs.google.com/forms/d/e/phishing").is_err());
        assert!(validate_external_url("https://www.auth.openai.com/").is_err());
        assert!(validate_external_url("https://www.notion.so/poe2-starter-guide").is_ok());
        assert!(validate_external_url("https://waggle.notion.site/PoE2-Guide").is_ok());
        assert!(validate_external_url("https://nested.sub.notion.site/PoE2-Guide").is_err());
        assert!(validate_external_url("https://poe2.re/").is_ok());
        assert!(
            validate_external_url("https://game.naver.com/lounge/Path_of_Exile_2/home").is_ok()
        );
        assert!(validate_external_url("https://clips.twitch.tv/ExampleClip").is_ok());
        assert!(validate_external_url("https://mini.dcinside.com/board/view/?id=poe2").is_ok());
        assert!(
            validate_external_url("https://cdn.discordapp.com/attachments/1/2/my.build").is_ok()
        );
        assert!(
            validate_external_url("https://cdn.discordapp.com/attachments/1/2/payload.exe")
                .is_err()
        );
        // v8: encoded query params do not trip clean_path; x/twitter/bilibili/inven/localized forum/github release parity
        assert!(validate_external_url(
            "https://cdn.discordapp.com/attachments/1/2/my.build?ex=abc&hm=123%2F456"
        )
        .is_ok());
        assert!(validate_external_url(
            "https://docs.google.com/spreadsheets/d/abc/edit?usp=sharing&ref=%2Fhome"
        )
        .is_ok());
        assert!(validate_external_url("https://x.com/waggle/status/12345").is_ok());
        assert!(validate_external_url("https://mobile.twitter.com/waggle/status/12345").is_ok());
        assert!(validate_external_url("https://www.bilibili.com/video/BV1xx").is_ok());
        assert!(validate_external_url("https://b23.tv/abc123").is_err());
        assert!(validate_external_url("https://m.poe2.inven.co.kr/board/poe2/6255/1234").is_ok());
        assert!(validate_external_url("https://webzine.inven.co.kr/board/poe2/6255/1234").is_ok());
        assert!(
            validate_external_url("https://kr.pathofexile.com/forum/view-thread/3612345").is_ok()
        );
        assert!(validate_external_url(
            "https://github.com/NeverSinkDev/Filter/releases/download/v1.0/strict.filter"
        )
        .is_ok());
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
