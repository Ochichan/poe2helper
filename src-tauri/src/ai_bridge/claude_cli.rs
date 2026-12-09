//! Sandboxed local official `claude` CLI subscription runner (Stage 2).
//!
//! Security invariants enforced on every invocation:
//! 1. Runs with `current_dir` isolated inside an empty `<app_data>/ai-sandbox` folder.
//! 2. Disables user/project/local hooks, plugins, and CLAUDE.md via `--setting-sources ""` and
//!    `--disable-slash-commands`, while preserving the user's official `claude.ai` subscription auth.
//! 3. Removes all built-in filesystem/shell tools (`--tools ""` or `--tools WebSearch` ONLY +
//!    explicit `--disallowedTools` defense-in-depth).
//! 4. Attaches ONLY our ephemeral, Bearer-authenticated read/simulate/propose MCP server via
//!    `--strict-mcp-config` + `--allowedTools mcp__wraeclast__*` + `--permission-mode dontAsk` +
//!    `--permission-prompts none`.
//! 5. Strips `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` from the child env so the user's Claude
//!    Pro/Max/Ultra subscription is used cleanly without unintended shell API billing.

use super::mcp_server::{EphemeralMcpServer, PendingMcpCalls};
use super::openai_stream::drain_complete_utf8_lines;
use super::{AiChatRequest, AiStreamEvent, AiWireMessage};
use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command as StdCommand, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command as AsyncCommand;

static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

fn probe_cache() -> &'static StdMutex<Option<ClaudeCliProbeResult>> {
    static CACHE: OnceLock<StdMutex<Option<ClaudeCliProbeResult>>> = OnceLock::new();
    CACHE.get_or_init(|| StdMutex::new(None))
}

pub fn invalidate_claude_cli_probe_cache() {
    if let Ok(mut guard) = probe_cache().lock() {
        *guard = None;
    }
}

/// Returns a cached ready probe (`installed && logged_in`) to avoid spawning 2 subprocesses
/// before every chat turn; otherwise runs a fresh probe and updates the cache.
pub fn probe_claude_cli_cached() -> ClaudeCliProbeResult {
    if let Ok(guard) = probe_cache().lock() {
        if let Some(cached) = guard.as_ref() {
            if cached.installed && cached.logged_in {
                return cached.clone();
            }
        }
    }
    probe_claude_cli_sync()
}

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const DISALLOWED_CLAUDE_TOOLS: &str =
    "Bash,Edit,Write,MultiEdit,NotebookEdit,Read,Glob,Grep,Task,TodoWrite,Agent,PowerShell,WebFetch";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeCliProbeResult {
    pub installed: bool,
    pub logged_in: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub account_email: Option<String>,
    pub subscription_type: Option<String>,
    pub plan_tier: Option<String>,
    pub auth_method: Option<String>,
    pub stage2_note: String,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct ParsedClaudeAuthStatus {
    pub logged_in: bool,
    pub account_email: Option<String>,
    pub subscription_type: Option<String>,
    pub plan_tier: Option<String>,
    pub auth_method: Option<String>,
}

pub fn parse_claude_auth_status_json(raw: &str) -> ParsedClaudeAuthStatus {
    let trimmed = raw.trim();
    // Some CLI builds print trailing characters after the JSON object; extract the outer `{...}`.
    let slice = match (trimmed.find('{'), trimmed.rfind('}')) {
        (Some(start), Some(end)) if end >= start => &trimmed[start..=end],
        _ => trimmed,
    };
    let Ok(val) = serde_json::from_str::<Value>(slice) else {
        return ParsedClaudeAuthStatus::default();
    };
    let logged_in = val
        .get("loggedIn")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let pick_str = |k: &str| {
        val.get(k)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    ParsedClaudeAuthStatus {
        logged_in,
        account_email: pick_str("email"),
        subscription_type: pick_str("subscriptionType"),
        plan_tier: pick_str("planTier"),
        auth_method: pick_str("authMethod"),
    }
}

fn claude_cli_candidates() -> Vec<String> {
    let mut out = vec!["claude".to_string()];
    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(home) = std::env::var("HOME") {
            out.push(format!("{home}/.local/bin/claude"));
            out.push(format!("{home}/.npm-global/bin/claude"));
            out.push(format!("{home}/.bun/bin/claude"));
        }
        out.push("/opt/homebrew/bin/claude".to_string());
        out.push("/usr/local/bin/claude".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            out.push(format!("{local}\\Programs\\claude\\claude.exe"));
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            out.push(format!("{profile}\\.local\\bin\\claude.exe"));
        }
        if let Ok(app) = std::env::var("APPDATA") {
            out.push(format!("{app}\\npm\\claude.cmd"));
        }
    }
    out
}

fn run_std_command_with_timeout(
    bin: &str,
    args: &[&str],
    timeout: Duration,
) -> Option<std::process::Output> {
    let mut cmd = StdCommand::new(bin);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().ok()?;
    let start = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return child.wait_with_output().ok(),
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => {
                let _ = child.kill();
                return None;
            }
        }
    }
}

pub fn probe_claude_cli_sync() -> ClaudeCliProbeResult {
    for bin in claude_cli_candidates() {
        let Some(ver_out) =
            run_std_command_with_timeout(&bin, &["--version"], Duration::from_secs(4))
        else {
            continue;
        };
        if !ver_out.status.success() {
            continue;
        }
        let ver_text = String::from_utf8_lossy(&ver_out.stdout).trim().to_string();
        let version = if ver_text.is_empty() {
            None
        } else {
            Some(ver_text)
        };

        let auth_out = run_std_command_with_timeout(
            &bin,
            &["auth", "status", "--json"],
            Duration::from_secs(4),
        )
        .filter(|o| {
            let s = String::from_utf8_lossy(&o.stdout);
            o.status.success() || s.contains("loggedIn")
        })
        .or_else(|| {
            run_std_command_with_timeout(&bin, &["auth", "status"], Duration::from_secs(4))
        });
        let auth = auth_out
            .as_ref()
            .map(|o| {
                let combined = format!(
                    "{}\n{}",
                    String::from_utf8_lossy(&o.stdout),
                    String::from_utf8_lossy(&o.stderr)
                );
                parse_claude_auth_status_json(&combined)
            })
            .unwrap_or_default();

        let stage2_note = if auth.logged_in {
            let tier = auth
                .plan_tier
                .as_deref()
                .or(auth.subscription_type.as_deref())
                .unwrap_or("Claude 구독");
            format!(
                "공식 Claude CLI 로그인 확인 ({tier}) · 파일/쉘 전면 차단 샌드박스 + PoE 2 읽기/시뮬레이션 MCP 브릿지 준비 완료."
            )
        } else {
            "공식 Claude CLI는 설치되어 있으나 로그인되지 않았습니다. 터미널에서 `claude auth login` 실행 후 [다시 탐지]를 눌러 주세요.".to_string()
        };

        let result = ClaudeCliProbeResult {
            installed: true,
            logged_in: auth.logged_in,
            binary_path: Some(bin),
            version,
            account_email: auth.account_email,
            subscription_type: auth.subscription_type,
            plan_tier: auth.plan_tier,
            auth_method: auth.auth_method,
            stage2_note,
        };
        if let Ok(mut guard) = probe_cache().lock() {
            *guard = Some(result.clone());
        }
        return result;
    }

    let missing = ClaudeCliProbeResult {
        installed: false,
        logged_in: false,
        binary_path: None,
        version: None,
        account_email: None,
        subscription_type: None,
        plan_tier: None,
        auth_method: None,
        stage2_note: "공식 Claude Code CLI 미설치 · 설치 후 `claude auth login`으로 구독 연결하거나, API 키 탭에서 Anthropic 키를 등록하세요.".to_string(),
    };
    if let Ok(mut guard) = probe_cache().lock() {
        *guard = Some(missing.clone());
    }
    missing
}

pub fn sanitize_claude_model(raw: &str) -> String {
    let trimmed = raw.trim();
    let valid = !trimmed.is_empty()
        && trimmed.len() <= 80
        && !trimmed.starts_with('-')
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'));
    if valid {
        trimmed.to_string()
    } else {
        "sonnet".to_string()
    }
}

pub fn build_claude_cli_args(
    model: &str,
    reasoning_effort: Option<&str>,
    system_prompt_file: &Path,
    mcp_config_file: &Path,
    web_search_enabled: bool,
) -> Vec<String> {
    let safe_model = sanitize_claude_model(model);
    let builtin_tools = if web_search_enabled { "WebSearch" } else { "" };
    let allowed_tools = if web_search_enabled {
        "mcp__wraeclast__*,WebSearch"
    } else {
        "mcp__wraeclast__*"
    };

    let mut args = vec![
        "-p".to_string(),
        "--output-format".to_string(),
        "stream-json".to_string(),
        "--verbose".to_string(),
        "--include-partial-messages".to_string(),
        "--setting-sources".to_string(),
        "".to_string(),
        "--disable-slash-commands".to_string(),
        "--no-session-persistence".to_string(),
        "--model".to_string(),
        safe_model,
        "--system-prompt-file".to_string(),
        system_prompt_file.to_string_lossy().to_string(),
        "--tools".to_string(),
        builtin_tools.to_string(),
        "--disallowedTools".to_string(),
        DISALLOWED_CLAUDE_TOOLS.to_string(),
        "--strict-mcp-config".to_string(),
        "--mcp-config".to_string(),
        mcp_config_file.to_string_lossy().to_string(),
        "--allowedTools".to_string(),
        allowed_tools.to_string(),
        "--permission-mode".to_string(),
        "dontAsk".to_string(),
        "--permission-prompts".to_string(),
        "none".to_string(),
        "--max-turns".to_string(),
        "8".to_string(),
    ];

    if let Some(effort) = reasoning_effort {
        if matches!(effort, "low" | "medium" | "high") {
            args.push("--effort".to_string());
            args.push(effort.to_string());
        }
    }
    args
}

pub fn format_conversation_prompt(messages: &[AiWireMessage]) -> String {
    let relevant: Vec<&AiWireMessage> = messages
        .iter()
        .filter(|m| matches!(m.role.as_str(), "user" | "assistant") && !m.content.trim().is_empty())
        .collect();
    if relevant.is_empty() {
        return String::new();
    }
    if relevant.len() == 1 {
        return relevant[0].content.clone();
    }
    let last_idx = relevant.len() - 1;
    let mut out = String::from("### 이전 대화 요약\n");
    for msg in &relevant[..last_idx] {
        let who = if msg.role == "user" {
            "유저"
        } else {
            "AI 빌드 코치"
        };
        let clipped: String = msg.content.chars().take(1600).collect();
        out.push_str(&format!("[{who}]\n{clipped}\n\n"));
    }
    out.push_str("### 현재 질문\n");
    out.push_str(&relevant[last_idx].content);
    out
}

#[derive(Default)]
pub struct ClaudeStreamJsonParser {
    emitted_any_delta: bool,
    saw_tool_since_text: bool,
}

impl ClaudeStreamJsonParser {
    pub fn process_line(&mut self, request_id: &str, line: &str) -> Vec<AiStreamEvent> {
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            return Vec::new();
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            return Vec::new();
        };
        let kind = val.get("type").and_then(Value::as_str).unwrap_or("");
        let mut out = Vec::new();

        match kind {
            "stream_event" => {
                if let Some(ev) = val.get("event") {
                    match ev.get("type").and_then(Value::as_str).unwrap_or("") {
                        "content_block_delta" => {
                            if let Some(delta) = ev.get("delta") {
                                if delta.get("type").and_then(Value::as_str) == Some("text_delta") {
                                    if let Some(txt) = delta.get("text").and_then(Value::as_str) {
                                        if !txt.is_empty() {
                                            if self.emitted_any_delta && self.saw_tool_since_text {
                                                out.push(AiStreamEvent::text_delta(
                                                    request_id, "\n\n",
                                                ));
                                            }
                                            self.emitted_any_delta = true;
                                            self.saw_tool_since_text = false;
                                            out.push(AiStreamEvent::text_delta(request_id, txt));
                                        }
                                    }
                                }
                            }
                        }
                        "content_block_start" => {
                            if let Some(block) = ev.get("content_block") {
                                if block.get("type").and_then(Value::as_str) == Some("tool_use") {
                                    if self.emitted_any_delta {
                                        self.saw_tool_since_text = true;
                                    }
                                    let raw_name =
                                        block.get("name").and_then(Value::as_str).unwrap_or("tool");
                                    let clean = raw_name
                                        .strip_prefix("mcp__wraeclast__")
                                        .unwrap_or(raw_name);
                                    let status_msg = if clean == "WebSearch" {
                                        "PoE 2 1.0 웹 검색 중…".to_string()
                                    } else {
                                        format!("PoE 2 MCP 도구 호출 · {clean}")
                                    };
                                    out.push(AiStreamEvent::status(request_id, &status_msg));
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            "result" => {
                let is_error = val
                    .get("is_error")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let subtype = val.get("subtype").and_then(Value::as_str).unwrap_or("");
                if is_error || (!subtype.is_empty() && subtype != "success") {
                    let msg = val
                        .get("result")
                        .and_then(Value::as_str)
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or("Claude CLI 실행 중 오류가 발생했습니다.");
                    out.push(AiStreamEvent::error(request_id, msg));
                } else {
                    if !self.emitted_any_delta {
                        if let Some(text) = val.get("result").and_then(Value::as_str) {
                            if !text.is_empty() {
                                self.emitted_any_delta = true;
                                out.push(AiStreamEvent::text_delta(request_id, text));
                            }
                        }
                    }
                    let usage = val.get("usage");
                    let input_tokens = usage
                        .and_then(|u| u.get("input_tokens"))
                        .and_then(Value::as_u64);
                    let output_tokens = usage
                        .and_then(|u| u.get("output_tokens"))
                        .and_then(Value::as_u64);
                    out.push(AiStreamEvent::done(request_id, input_tokens, output_tokens));
                }
            }
            _ => {}
        }
        out
    }
}

struct TempFilesGuard(Vec<PathBuf>);
impl Drop for TempFilesGuard {
    fn drop(&mut self) {
        for p in &self.0 {
            let _ = fs::remove_file(p);
        }
    }
}

fn app_ai_dirs() -> Result<(PathBuf, PathBuf), String> {
    let base = wraeclast_ctl::control_file_path()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| std::env::temp_dir().join("WraeclastLedger"));
    let sandbox_dir = base.join("ai-sandbox");
    let tmp_dir = base.join("ai-tmp");
    fs::create_dir_all(&sandbox_dir).map_err(|e| format!("AI 샌드박스 폴더 생성 실패: {e}"))?;
    fs::create_dir_all(&tmp_dir).map_err(|e| format!("AI 임시 폴더 생성 실패: {e}"))?;
    Ok((sandbox_dir, tmp_dir))
}

fn write_private_temp(path: &Path, content: &str) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let _ = fs::remove_file(path);
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(path)
            .map_err(|e| format!("임시 파일 생성 실패: {e}"))?;
        f.write_all(content.as_bytes())
            .map_err(|e| format!("임시 파일 기록 실패: {e}"))?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        fs::write(path, content).map_err(|e| format!("임시 파일 기록 실패: {e}"))
    }
}

pub async fn stream_claude_cli(
    app: &AppHandle,
    req: &AiChatRequest,
    pending_mcp_calls: PendingMcpCalls,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let probe = tokio::task::spawn_blocking(probe_claude_cli_cached)
        .await
        .map_err(|e| format!("Claude CLI 상태 확인 실패: {e}"))?;
    let bin_path = probe.binary_path.ok_or_else(|| {
        "로컬 PC에 공식 `claude` CLI가 설치되어 있지 않습니다. Claude Code CLI를 설치하고 `claude auth login`으로 로그인해 주세요.".to_string()
    })?;
    if !probe.logged_in {
        return Err(
            "공식 `claude` CLI가 로그인되어 있지 않습니다. 터미널에서 `claude auth login`을 완료한 뒤 다시 시도해 주세요.".to_string(),
        );
    }

    let (sandbox_dir, tmp_dir) = app_ai_dirs()?;
    let mcp_server = EphemeralMcpServer::start(
        app.clone(),
        req.request_id.clone(),
        req.tools.clone(),
        pending_mcp_calls,
        cancel.clone(),
    )
    .await?;

    let safe_req_tag: String = req
        .request_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(40)
        .collect();
    let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::SeqCst);
    let unique_tag = format!("{}-{}-{seq}", std::process::id(), safe_req_tag);
    let mcp_cfg_path = tmp_dir.join(format!("mcp-{unique_tag}.json"));
    let sys_prompt_path = tmp_dir.join(format!("sys-{unique_tag}.txt"));
    let _temp_guard = TempFilesGuard(vec![mcp_cfg_path.clone(), sys_prompt_path.clone()]);

    let mcp_cfg = json!({
        "mcpServers": {
            "wraeclast": {
                "type": "http",
                "url": mcp_server.mcp_url(),
                "headers": {
                    "Authorization": format!("Bearer {}", mcp_server.token)
                }
            }
        }
    });
    write_private_temp(&mcp_cfg_path, &mcp_cfg.to_string())?;
    write_private_temp(&sys_prompt_path, &req.system_prompt)?;

    let args = build_claude_cli_args(
        &req.model,
        req.reasoning_effort.as_deref(),
        &sys_prompt_path,
        &mcp_cfg_path,
        req.web_search_enabled,
    );

    let _ = app.emit(
        "ai-stream-event",
        AiStreamEvent::status(&req.request_id, "Claude CLI 샌드박스 시작 중…"),
    );

    let mut cmd = AsyncCommand::new(&bin_path);
    cmd.args(&args)
        .current_dir(&sandbox_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .env_remove("ANTHROPIC_API_KEY")
        .env_remove("OPENAI_API_KEY")
        .env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            invalidate_claude_cli_probe_cache();
            return Err(format!("Claude CLI 실행 실패 ({bin_path}): {e}"));
        }
    };

    // Pipe prompt over stdin in a background task so large prompts never deadlock against stdout.
    if let Some(mut stdin) = child.stdin.take() {
        let prompt_text = format_conversation_prompt(&req.messages);
        tokio::spawn(async move {
            let _ = stdin.write_all(prompt_text.as_bytes()).await;
            let _ = stdin.shutdown().await;
        });
    }

    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Claude CLI stdout 파이프를 열지 못했습니다.".to_string())?;
    let stderr_handle = child.stderr.take().map(|mut err_pipe| {
        tokio::spawn(async move {
            let mut buf = Vec::new();
            let _ = err_pipe.read_to_end(&mut buf).await;
            String::from_utf8_lossy(&buf).into_owned()
        })
    });

    let mut parser = ClaudeStreamJsonParser::default();
    let mut byte_buf: Vec<u8> = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let mut saw_terminal = false;

    loop {
        if cancel.load(Ordering::SeqCst) {
            let _ = child.kill().await;
            mcp_server.shutdown();
            let _ = app.emit("ai-stream-event", AiStreamEvent::cancelled(&req.request_id));
            return Ok(());
        }

        let read_step =
            tokio::time::timeout(Duration::from_millis(120), stdout.read(&mut chunk)).await;
        match read_step {
            Err(_) => continue, // timeout tick — re-check cancel flag
            Ok(Ok(0)) => break, // EOF
            Ok(Err(e)) => {
                let _ = child.kill().await;
                mcp_server.shutdown();
                return Err(format!("Claude CLI 출력 스트림 오류: {e}"));
            }
            Ok(Ok(n)) => {
                byte_buf.extend_from_slice(&chunk[..n]);
                for line in drain_complete_utf8_lines(&mut byte_buf) {
                    for ev in parser.process_line(&req.request_id, &line) {
                        if matches!(ev.kind.as_str(), "done" | "error" | "cancelled") {
                            saw_terminal = true;
                        }
                        let _ = app.emit("ai-stream-event", ev);
                    }
                }
            }
        }
    }

    if !byte_buf.is_empty() && !cancel.load(Ordering::SeqCst) {
        let tail = String::from_utf8_lossy(&byte_buf);
        for ev in parser.process_line(&req.request_id, tail.trim_end_matches('\r')) {
            if matches!(ev.kind.as_str(), "done" | "error" | "cancelled") {
                saw_terminal = true;
            }
            let _ = app.emit("ai-stream-event", ev);
        }
    }

    let exit_status = child.wait().await.ok();
    let stderr_text = match stderr_handle {
        Some(h) => h.await.unwrap_or_default(),
        None => String::new(),
    };
    mcp_server.shutdown();

    if cancel.load(Ordering::SeqCst) {
        let _ = app.emit("ai-stream-event", AiStreamEvent::cancelled(&req.request_id));
        return Ok(());
    }
    if !saw_terminal {
        invalidate_claude_cli_probe_cache();
        let detail = stderr_text.trim();
        let code_info = exit_status
            .and_then(|s| s.code())
            .map(|c| format!(" (종료 코드 {c})"))
            .unwrap_or_default();
        let snippet: String = detail.chars().take(280).collect();
        return Err(if snippet.is_empty() {
            format!("Claude CLI가 완료 결과 없이 종료되었습니다{code_info}.")
        } else {
            format!("Claude CLI 오류{code_info}: {snippet}")
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sandbox_args_enforce_all_security_invariants_with_and_without_web_search() {
        let sys_file = Path::new("/tmp/sys.txt");
        let mcp_file = Path::new("/tmp/mcp.json");

        let no_web = build_claude_cli_args("sonnet", Some("high"), sys_file, mcp_file, false);
        assert!(no_web.contains(&"-p".to_string()));
        assert!(no_web.contains(&"--strict-mcp-config".to_string()));
        assert!(no_web.contains(&"--disable-slash-commands".to_string()));
        assert!(no_web.contains(&"--no-session-persistence".to_string()));
        let tools_idx = no_web.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(no_web[tools_idx + 1], "");
        let allowed_idx = no_web.iter().position(|a| a == "--allowedTools").unwrap();
        assert_eq!(no_web[allowed_idx + 1], "mcp__wraeclast__*");
        let dis_idx = no_web
            .iter()
            .position(|a| a == "--disallowedTools")
            .unwrap();
        assert!(no_web[dis_idx + 1].contains("Bash"));
        assert!(no_web[dis_idx + 1].contains("Read"));
        assert!(no_web[dis_idx + 1].contains("Write"));
        assert!(no_web[dis_idx + 1].contains("Edit"));
        assert!(no_web.contains(&"--effort".to_string()));

        let with_web = build_claude_cli_args("opus", None, sys_file, mcp_file, true);
        let tools_idx2 = with_web.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(with_web[tools_idx2 + 1], "WebSearch");
        let allowed_idx2 = with_web.iter().position(|a| a == "--allowedTools").unwrap();
        assert_eq!(with_web[allowed_idx2 + 1], "mcp__wraeclast__*,WebSearch");
    }

    #[test]
    fn sanitizes_model_name_against_flag_injection() {
        assert_eq!(sanitize_claude_model("sonnet"), "sonnet");
        assert_eq!(sanitize_claude_model("claude-opus-5-5"), "claude-opus-5-5");
        assert_eq!(
            sanitize_claude_model("--dangerously-skip-permissions"),
            "sonnet"
        );
        assert_eq!(sanitize_claude_model("sonnet; rm -rf /"), "sonnet");
        assert_eq!(sanitize_claude_model(""), "sonnet");
    }

    #[test]
    fn parses_claude_auth_status_json_logged_in_and_out() {
        let logged = parse_claude_auth_status_json(
            r#"{"loggedIn":true,"email":"exile@wraeclast.kr","subscriptionType":"max","planTier":"max_20x","authMethod":"claude.ai"} B"#,
        );
        assert!(logged.logged_in);
        assert_eq!(logged.account_email.as_deref(), Some("exile@wraeclast.kr"));
        assert_eq!(logged.subscription_type.as_deref(), Some("max"));
        assert_eq!(logged.plan_tier.as_deref(), Some("max_20x"));
        assert_eq!(logged.auth_method.as_deref(), Some("claude.ai"));

        let out = parse_claude_auth_status_json(r#"{"loggedIn":false}"#);
        assert!(!out.logged_in);
    }

    #[test]
    fn parses_claude_stream_json_text_deltas_mcp_status_and_result() {
        let mut p = ClaudeStreamJsonParser::default();

        let s1 = p.process_line(
            "req-c1",
            r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"mcp__wraeclast__rank_passive_nodes"}}}"#,
        );
        assert_eq!(s1.len(), 1);
        assert_eq!(s1[0].kind, "status");
        assert!(s1[0]
            .text
            .as_deref()
            .unwrap()
            .contains("rank_passive_nodes"));

        let s2 = p.process_line(
            "req-c1",
            r#"{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"번개 화살 추천"}}}"#,
        );
        assert_eq!(s2.len(), 1);
        assert_eq!(s2[0].kind, "text_delta");
        assert_eq!(s2[0].text.as_deref(), Some("번개 화살 추천"));

        let s3 = p.process_line(
            "req-c1",
            r#"{"type":"result","subtype":"success","is_error":false,"result":"번개 화살 추천","usage":{"input_tokens":1200,"output_tokens":340}}"#,
        );
        // Should emit only `done` (not duplicate text since delta already streamed)
        assert_eq!(s3.len(), 1);
        assert_eq!(s3[0].kind, "done");
        assert_eq!(s3[0].input_tokens, Some(1200));
        assert_eq!(s3[0].output_tokens, Some(340));
    }

    #[test]
    fn parses_claude_stream_json_error_result() {
        let mut p = ClaudeStreamJsonParser::default();
        let evs = p.process_line(
            "req-err",
            r#"{"type":"result","subtype":"error_during_execution","is_error":true,"result":"Usage limit reached"}"#,
        );
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].kind, "error");
        assert_eq!(evs[0].text.as_deref(), Some("Usage limit reached"));
    }
}
