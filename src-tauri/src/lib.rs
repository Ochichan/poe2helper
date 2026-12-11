mod agent_control;
mod ai_bridge;
pub mod pob2_bridge;

use serde::Serialize;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Position, RunEvent,
    Size, State, WebviewWindow,
};

const TAIL_READ_BYTES: u64 = 64 * 1024;

#[derive(Clone, Copy)]
struct WindowGeometry {
    size: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
    maximized: bool,
}

struct AppState {
    log_stop: Mutex<Option<Arc<AtomicBool>>>,
    // Window geometry from before compact HUD mode; `Some` only while compact.
    expanded_geometry: Mutex<Option<WindowGeometry>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            log_stop: Mutex::new(None),
            expanded_geometry: Mutex::new(None),
        }
    }
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TradeApiResponse {
    status: u16,
    body: String,
    headers: HashMap<String, String>,
}

fn candidate_log_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    #[cfg(target_os = "windows")]
    {
        for drive in ["C:", "D:", "E:", "F:"] {
            paths.push(PathBuf::from(format!(
                "{drive}\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt"
            )));
            paths.push(PathBuf::from(format!(
                "{drive}\\SteamLibrary\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt"
            )));
            paths.push(PathBuf::from(format!(
                "{drive}\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt"
            )));
            paths.push(PathBuf::from(format!(
                "{drive}\\Program Files\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt"
            )));
            paths.push(PathBuf::from(format!(
                "{drive}\\Daum Games\\Path of Exile 2\\logs\\Client.txt"
            )));
            paths.push(PathBuf::from(format!(
                "{drive}\\Games\\Path of Exile 2\\logs\\Client.txt"
            )));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(home) = std::env::var_os("HOME").filter(|home| !home.is_empty()) {
            paths.extend(mac_log_candidates(Path::new(&home)));
        }
    }
    paths
}

#[cfg(not(target_os = "windows"))]
const MAC_DATA_PARENTS: [&str; 3] = [
    "Library/Caches",
    "Library/Application Support",
    "Library/Application Support/Steam/steamapps/common",
];

/// Client.txt candidates within a macOS PoE 2 folder (Windows/PoE 1 layouts included for Steam/standalone parity).
#[cfg(not(target_os = "windows"))]
const MAC_LOG_SUBPATHS: [&str; 3] = [
    "Logs/Client.txt",
    "logs/Client.txt",
    "Cache/Logs/Client.txt",
];

/// True for "Path of Exile 2" and bundle ids such as "com.GGG.PathOfExile2", false for PoE 1.
#[cfg(not(target_os = "windows"))]
fn is_poe2_folder_name(name: &str) -> bool {
    let normalized: String = name
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    normalized.contains("pathofexile2")
}

#[cfg(not(target_os = "windows"))]
fn mac_log_candidates(home: &Path) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for parent in MAC_DATA_PARENTS {
        let Ok(entries) = fs::read_dir(home.join(parent)) else {
            continue;
        };
        let mut folders: Vec<PathBuf> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(is_poe2_folder_name)
                    && path.is_dir()
            })
            .collect();
        folders.sort();
        for folder in folders {
            for subpath in MAC_LOG_SUBPATHS {
                paths.push(folder.join(subpath));
            }
        }
    }
    paths
}

#[tauri::command(async)]
fn detect_client_log() -> Option<String> {
    candidate_log_paths()
        .into_iter()
        .find(|p| p.exists() && p.is_file())
        .map(|p| p.to_string_lossy().to_string())
}

/// Uses saved `preferred` folder if present; otherwise falls back to the Windows default (macOS returns `None` rather than guessing an uncreated path).
#[tauri::command(async)]
fn detect_build_planner_dir(preferred: Option<String>) -> Option<String> {
    if let Some(dir) = preferred.filter(|dir| !dir.trim().is_empty() && Path::new(dir).is_dir()) {
        return Some(dir);
    }
    let mut candidates = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            candidates.push(PathBuf::from(format!(
                "{profile}\\Documents\\My Games\\Path of Exile 2\\BuildPlanner"
            )));
            candidates.push(PathBuf::from(format!(
                "{profile}\\OneDrive\\Documents\\My Games\\Path of Exile 2\\BuildPlanner"
            )));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(home) = std::env::var("HOME") {
            // PoE 1 on macOS keeps its "My Games" files in Application Support.
            candidates.push(PathBuf::from(format!(
                "{home}/Library/Application Support/Path of Exile 2/BuildPlanner"
            )));
            candidates.push(PathBuf::from(format!(
                "{home}/Documents/My Games/Path of Exile 2/BuildPlanner"
            )));
        }
    }
    if let Some(found) = candidates.iter().find(|p| p.exists() && p.is_dir()) {
        return Some(found.to_string_lossy().to_string());
    }
    if cfg!(target_os = "windows") {
        candidates
            .into_iter()
            .next()
            .map(|p| p.to_string_lossy().to_string())
    } else {
        None
    }
}

#[tauri::command(async)]
fn list_build_files(dir: String) -> Result<Vec<String>, String> {
    let path = PathBuf::from(&dir);
    if !path.exists() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(&path).map_err(|e| e.to_string())?;
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() && p.extension().and_then(|e| e.to_str()) == Some("build") {
            files.push(p.to_string_lossy().to_string());
        }
    }
    files.sort();
    Ok(files)
}

#[tauri::command(async)]
fn read_build_file(path: String) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if target.extension().and_then(|e| e.to_str()) != Some("build") {
        return Err("Only official PoE 2 .build files may be read.".to_string());
    }
    fs::read_to_string(&target).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn write_build_file(path: String, content: String) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if target.extension().and_then(|e| e.to_str()) != Some("build") {
        return Err("Only official PoE 2 .build files may be written.".to_string());
    }
    serde_json::from_str::<serde_json::Value>(&content)
        .map_err(|e| format!("Invalid .build JSON: {e}"))?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&target, content).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Read complete lines in the trailing window, plus the offset for subsequent live appends.
fn read_tail_lines(file: &mut File, len: u64) -> std::io::Result<(Vec<String>, u64)> {
    let start = len.saturating_sub(TAIL_READ_BYTES);
    let from = start.saturating_sub(1);
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = vec![0; (len - from) as usize];
    file.read_exact(&mut bytes)?;
    let split_first = start > 0 && bytes[0] != b'\n';
    let bytes = &bytes[(start - from) as usize..];
    let complete = bytes.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1);
    let lines = String::from_utf8_lossy(&bytes[..complete])
        .split_terminator('\n')
        .skip(usize::from(split_first))
        .map(|line| line.trim_end_matches('\r'))
        .filter(|line| !line.trim().is_empty())
        .map(str::to_string)
        .collect();
    // If the whole window is a fragment of an earlier line, skip it until its newline arrives.
    let offset = if split_first && complete == 0 {
        len
    } else {
        start + complete as u64
    };
    Ok((lines, offset))
}

struct LogCursor {
    offset: u64,
    // A copy-truncated log can already be back to its old length between polls.
    anchor: Vec<u8>,
    skip_fragment: bool,
    created: Option<std::time::SystemTime>,
}

impl LogCursor {
    fn at(file: &mut File, offset: u64) -> std::io::Result<Self> {
        let mut anchor = vec![0; offset.min(128) as usize];
        file.seek(SeekFrom::Start(offset - anchor.len() as u64))?;
        file.read_exact(&mut anchor)?;
        Ok(Self {
            offset,
            skip_fragment: anchor.last().is_some_and(|b| *b != b'\n'),
            anchor,
            created: file.metadata()?.created().ok(),
        })
    }

    fn poll(
        &mut self,
        path: &Path,
        restore_context: impl FnOnce(Vec<String>),
    ) -> std::io::Result<String> {
        let mut file = File::open(path)?;
        let meta = file.metadata()?;
        let len = meta.len();
        let mut changed = len < self.offset || self.created != meta.created().ok();
        if !changed && !self.anchor.is_empty() {
            file.seek(SeekFrom::Start(self.offset - self.anchor.len() as u64))?;
            let mut previous = [0; 128];
            file.read_exact(&mut previous[..self.anchor.len()])?;
            changed = previous[..self.anchor.len()] != self.anchor;
        }
        if changed {
            if len > TAIL_READ_BYTES {
                let (lines, offset) = read_tail_lines(&mut file, len)?;
                *self = Self::at(&mut file, offset)?;
                restore_context(lines);
                return Ok(String::new());
            }
            *self = Self::at(&mut file, 0)?;
        }
        if len <= self.offset {
            return Ok(String::new());
        }
        file.seek(SeekFrom::Start(self.offset))?;
        let mut bytes = Vec::new();
        (&mut file)
            .take(len - self.offset)
            .read_to_end(&mut bytes)?;
        let Some(end) = bytes.iter().rposition(|&b| b == b'\n') else {
            return Ok(String::new());
        };
        let complete = &bytes[..=end];
        // Use the same bytes we emit as the next anchor, even if the writer is rotating the file now.
        if complete.len() >= 128 {
            self.anchor = complete[complete.len() - 128..].to_vec();
        } else {
            self.anchor.extend_from_slice(complete);
            self.anchor.drain(..self.anchor.len().saturating_sub(128));
        }
        self.offset += complete.len() as u64;
        let live = if std::mem::take(&mut self.skip_fragment) {
            complete
                .splitn(2, |&b| b == b'\n')
                .nth(1)
                .unwrap_or_default()
        } else {
            complete
        };
        Ok(String::from_utf8_lossy(live).into_owned())
    }
}

#[tauri::command(async)]
fn start_log_watcher(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if !target.exists() || !target.is_file() {
        return Err(format!("Client.txt 파일을 찾을 수 없습니다: {path}"));
    }

    let mut file = File::open(&target).map_err(|e| e.to_string())?;
    let len = file.metadata().map_err(|e| e.to_string())?.len();
    let (tail, offset) = read_tail_lines(&mut file, len).map_err(|e| e.to_string())?;
    let mut cursor = LogCursor::at(&mut file, offset).map_err(|e| e.to_string())?;
    let mut guard = state.log_stop.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = guard.take() {
        flag.store(true, Ordering::SeqCst);
    }
    let stop_flag = Arc::new(AtomicBool::new(false));
    *guard = Some(stop_flag.clone());

    let _ = app.emit("client-log-line", tail);

    let watch_path = target.clone();
    let app_handle = app.clone();
    thread::spawn(move || {
        while !stop_flag.load(Ordering::SeqCst) {
            if let Ok(text) = cursor.poll(&watch_path, |lines| {
                if !stop_flag.load(Ordering::SeqCst) {
                    let _ = app_handle.emit("client-log-line", lines);
                }
            }) {
                for line in text.split_terminator('\n') {
                    if stop_flag.load(Ordering::SeqCst) {
                        return;
                    }
                    let trimmed = line.trim_end_matches('\r');
                    if !trimmed.is_empty() {
                        let _ = app_handle.emit("client-log-line", trimmed);
                    }
                }
            }
            thread::sleep(Duration::from_millis(500));
        }
    });

    Ok(path)
}

#[tauri::command]
fn stop_log_watcher(state: State<'_, AppState>) -> Result<(), String> {
    if let Ok(mut guard) = state.log_stop.lock() {
        if let Some(flag) = guard.take() {
            flag.store(true, Ordering::SeqCst);
        }
    }
    Ok(())
}

// GGG 3.30.0 Policy Compliant: Manual single-shot clipboard access ONLY (no background polling)
#[tauri::command]
fn read_clipboard_text() -> Result<String, String> {
    let mut clip = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    clip.get_text().map_err(|e| e.to_string())
}

#[tauri::command]
fn write_clipboard_text(text: String) -> Result<(), String> {
    let mut clip = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    clip.set_text(text).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_compact_hud(
    window: WebviewWindow,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    let mut saved = state.expanded_geometry.lock().map_err(|e| e.to_string())?;
    window
        .set_always_on_top(enabled)
        .map_err(|e| e.to_string())?;
    if enabled {
        if saved.is_none() {
            // A maximized window ignores set_size on Windows, so leave that state first
            // and re-enter it when the HUD closes.
            let maximized = window.is_maximized().unwrap_or(false);
            if maximized {
                window.unmaximize().map_err(|e| e.to_string())?;
            }
            *saved = Some(WindowGeometry {
                size: window.inner_size().map_err(|e| e.to_string())?,
                position: window.outer_position().map_err(|e| e.to_string())?,
                maximized,
            });
        }
        window
            .set_size(Size::Logical(LogicalSize::new(980.0, 96.0)))
            .map_err(|e| e.to_string())?;
    } else if let Some(geometry) = *saved {
        if window.is_maximized().unwrap_or(false) {
            window.unmaximize().map_err(|e| e.to_string())?;
        }
        window
            .set_size(Size::Physical(geometry.size))
            .map_err(|e| e.to_string())?;
        window
            .set_position(Position::Physical(geometry.position))
            .map_err(|e| e.to_string())?;
        if geometry.maximized {
            window.maximize().map_err(|e| e.to_string())?;
        }
        *saved = None;
    } else {
        window
            .set_size(Size::Logical(LogicalSize::new(1380.0, 860.0)))
            .map_err(|e| e.to_string())?;
    }
    Ok(enabled)
}

const MAX_TRADE_API_RESPONSE_BYTES: usize = 2 * 1024 * 1024;

fn trade_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("WraeclastLedger/2.0.0 (https://github.com/Ochichan/poe2helper)")
        .build()
        .map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| client))
}

fn no_redirect_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("WraeclastLedger/2.0.0 (https://github.com/Ochichan/poe2helper)")
        .build()
        .map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| client))
}

fn is_valid_pobb_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg.len() <= 48
        && seg
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Strictly matches GET-only raw PoB export endpoints on pobb.in:
/// - `https://pobb.in/<id>/raw`
/// - `https://pobb.in/u/<username>/<id>/raw`
pub(crate) fn is_allowed_pobb_in_raw_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://pobb.in/") else {
        return false;
    };
    let parts: Vec<&str> = rest.split('/').collect();
    match parts.as_slice() {
        [id, "raw"] => is_valid_pobb_segment(id),
        ["u", user, id, "raw"] => is_valid_pobb_segment(user) && is_valid_pobb_segment(id),
        _ => false,
    }
}

const EXCHANGE_PREFIX: &str = "https://web.poecdn.com/api/currency-exchange/poe2/";

fn is_exchange_hour_url(url: &str) -> bool {
    let Some(hour) = url.strip_prefix(EXCHANGE_PREFIX) else {
        return false;
    };
    !hour.is_empty()
        && hour.len() <= 11
        && hour.bytes().all(|byte| byte.is_ascii_digit())
        && hour.parse::<u64>().is_ok_and(|value| value % 3600 == 0)
}

pub(crate) fn is_allowed_trade_or_market_url(url: &str, method: &str) -> bool {
    if url.contains("..") || url.contains('\\') || url.chars().any(char::is_whitespace) {
        return false;
    }
    let lower = url.to_ascii_lowercase();
    if lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c") {
        return false;
    }
    let Ok(parsed) = url::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https"
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
    {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let path = parsed.path();
    let no_query_or_frag = parsed.query().is_none() && parsed.fragment().is_none();
    let is_get = method.eq_ignore_ascii_case("GET");

    (host == "www.pathofexile.com" && path.starts_with("/api/trade2/"))
        || (host == "poe.kakaogames.com" && path.starts_with("/api/trade2/"))
        || (is_get && host == "poe2scout.com" && path.starts_with("/api/"))
        || (is_get
            && host == "api.poe2scout.com"
            && (path.starts_with("/poe2/") || (path == "/Realms" && no_query_or_frag)))
        || (is_get
            && host == "poe.ninja"
            && (path.starts_with("/poe2/api/economy/")
                || (path == "/poe2/api/data/index-state" && no_query_or_frag)))
        || (is_get && (is_exchange_hour_url(url) || is_allowed_pobb_in_raw_url(url)))
}

#[tauri::command]
async fn fetch_trade_api(
    url: String,
    method: String,
    body: Option<String>,
) -> Result<TradeApiResponse, String> {
    if !is_allowed_trade_or_market_url(&url, &method) {
        return Err(
            "Only official PoE 2 Trade, public market, or pobb.in raw build endpoints are permitted."
                .to_string(),
        );
    }

    let is_pobb = is_allowed_pobb_in_raw_url(&url);
    let is_exchange = is_exchange_hour_url(&url);
    let client = if is_pobb || is_exchange {
        no_redirect_client()?
    } else {
        trade_client()?
    };

    let mut req = match method.to_uppercase().as_str() {
        "POST" => client.post(&url),
        _ => client.get(&url),
    };
    if is_exchange {
        if body.is_some() {
            return Err("Public currency history requests do not accept a body.".to_owned());
        }
        req = req.header(
            "User-Agent",
            concat!(
                "WraeclastLedger/",
                env!("CARGO_PKG_VERSION"),
                " (contact: https://github.com/Ochichan/poe2helper/issues)"
            ),
        );
    }
    req = req.header(
        "Accept",
        if is_pobb {
            "text/plain, */*"
        } else {
            "application/json"
        },
    );
    if let Some(payload) = body {
        req = req.header("Content-Type", "application/json").body(payload);
    }

    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let mut headers = HashMap::new();
    for key in [
        "x-rate-limit-ip",
        "x-rate-limit-ip-state",
        "x-rate-limit-rules",
        "retry-after",
    ] {
        if let Some(val) = resp.headers().get(key).and_then(|v| v.to_str().ok()) {
            headers.insert(key.to_string(), val.to_string());
        }
    }
    let body_text = bounded_response_text(resp).await?;
    Ok(TradeApiResponse {
        status,
        body: body_text,
        headers,
    })
}

async fn bounded_response_text(mut resp: reqwest::Response) -> Result<String, String> {
    if let Some(declared) = resp.content_length() {
        if declared > MAX_TRADE_API_RESPONSE_BYTES as u64 {
            return Err("Response exceeded 2 MiB safety limit.".to_string());
        }
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len().saturating_add(chunk.len()) > MAX_TRADE_API_RESPONSE_BYTES {
            return Err("Response exceeded 2 MiB safety limit.".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Accept only literal HTTPS guide paths. Validate the spelling before URL normalization.
fn guide_url(input: &str) -> Option<url::Url> {
    if input.len() > 2048 || input.chars().any(char::is_whitespace) {
        return None;
    }
    let path_url = input.split(['?', '#']).next()?;
    let path = path_url
        .strip_prefix("https://mobalytics.gg/poe-2/")
        .or_else(|| path_url.strip_prefix("https://maxroll.gg/poe2/"))?;
    if path.is_empty()
        || !path.trim_end_matches('/').split('/').all(|segment| {
            !segment.is_empty()
                && segment
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
    {
        return None;
    }
    // Fragments and tracking parameters are not part of the guide path.
    url::Url::parse(path_url).ok()
}

#[tauri::command]
async fn fetch_guide_page(url: String) -> Result<String, String> {
    let target = guide_url(&url)
        .ok_or("지원하는 Mobalytics 또는 Maxroll PoE 2 가이드 주소를 입력하세요.")?;
    let response = no_redirect_client()?
        .get(target)
        .header("Accept", "text/html,application/json")
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "사이트 응답 {}. 본문을 복사해 붙여넣으세요.",
            response.status()
        ));
    }
    bounded_response_text(response).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .manage(agent_control::AgentControl::default())
        .manage(ai_bridge::AiBridgeState::default())
        .manage(pob2_bridge::Pob2State::default())
        .invoke_handler(tauri::generate_handler![
            detect_client_log,
            detect_build_planner_dir,
            list_build_files,
            read_build_file,
            write_build_file,
            start_log_watcher,
            stop_log_watcher,
            read_clipboard_text,
            write_clipboard_text,
            set_compact_hud,
            fetch_trade_api,
            fetch_guide_page,
            agent_control::agent_control_start,
            agent_control::agent_control_stop,
            agent_control::agent_control_reply,
            ai_bridge::ai_auth_status,
            ai_bridge::ai_claude_cli_probe,
            ai_bridge::ai_openai_siwc_login,
            ai_bridge::ai_auth_save_api_key,
            ai_bridge::ai_auth_disconnect,
            ai_bridge::ai_fetch_models,
            ai_bridge::ai_open_external_url,
            ai_bridge::ai_chat_start,
            ai_bridge::ai_chat_cancel,
            ai_bridge::ai_mcp_tool_reply,
            pob2_bridge::pob2_status,
            pob2_bridge::pob2_call
        ])
        .build(tauri::generate_context!())
        .expect("error while running Wraeclast Ledger")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<agent_control::AgentControl>().shutdown();
                app.state::<ai_bridge::AiBridgeState>().shutdown();
                app.state::<pob2_bridge::Pob2State>().shutdown();
            }
        });
}

#[cfg(all(test, not(target_os = "windows")))]
mod tests {
    use super::*;

    fn scratch_home(name: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!("wl-mac-log-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        home
    }

    fn touch(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "").unwrap();
    }

    fn detected(home: &Path) -> Option<PathBuf> {
        mac_log_candidates(home)
            .into_iter()
            .find(|path| path.is_file())
            .map(|path| fs::canonicalize(path).unwrap())
    }

    #[test]
    fn finds_client_txt_in_the_poe2_cache_folder() {
        let home = scratch_home("cache");
        let log = home.join("Library/Caches/com.GGG.PathOfExile2/Logs/Client.txt");
        touch(&log);
        touch(&home.join("Library/Caches/com.GGG.PathOfExile/Logs/Client.txt"));

        assert_eq!(detected(&home), Some(fs::canonicalize(&log).unwrap()));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn finds_client_txt_in_the_steam_install_folder() {
        let home = scratch_home("steam");
        let log = home.join(
            "Library/Application Support/Steam/steamapps/common/Path of Exile 2/logs/Client.txt",
        );
        touch(&log);

        assert_eq!(detected(&home), Some(fs::canonicalize(&log).unwrap()));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_home_without_poe2_has_no_candidates() {
        let home = scratch_home("empty");
        touch(&home.join("Library/Caches/com.GGG.PathOfExile/Logs/Client.txt"));
        touch(&home.join("Library/Application Support/dev.ochichan.poe2helper/Logs/Client.txt"));

        assert_eq!(mac_log_candidates(&home), Vec::<PathBuf>::new());
        fs::remove_dir_all(&home).unwrap();
    }
}

#[cfg(test)]
mod client_txt_is_read_only {
    use super::read_tail_lines;
    use std::fs::File;
    use std::io::Write;

    /// The log watcher uses `File::open`, which is read-only. Tailing must not
    /// change Client.txt, and a handle opened the same way must refuse writes.
    #[test]
    fn log_tail_reads_client_txt_without_writing() {
        let path = std::env::temp_dir().join(format!(
            "wl-client-txt-ro-{}-{}.txt",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let original = b"2024/01/01 00:00:00 1 a [INFO Client 1] : You have entered Hideout.\n";
        std::fs::write(&path, original).unwrap();

        let (lines, offset) =
            read_tail_lines(&mut File::open(&path).unwrap(), original.len() as u64).unwrap();
        assert!(lines.iter().any(|line| line.contains("Hideout")));
        assert!(offset > 0);
        assert_eq!(std::fs::read(&path).unwrap(), original);

        let mut file = File::open(&path).unwrap();
        assert!(
            file.write_all(b"x").is_err(),
            "Client.txt is opened read-only; a write on that handle must fail"
        );
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn reads_current_context_from_a_large_equal_size_replacement() {
        use super::{LogCursor, TAIL_READ_BYTES};
        use std::fs;
        let path =
            std::env::temp_dir().join(format!("wl-large-rotation-{}.txt", std::process::id()));
        let mut new_log = "historical chat line\n".repeat(TAIL_READ_BYTES as usize / 16);
        new_log.push_str("You have entered The Grelwood.\n");
        new_log.push_str(&"ordinary chat\n".repeat(35));
        new_log.push_str("You have entered ");
        fs::write(&path, vec![b'x'; new_log.len()]).unwrap();
        let mut cursor =
            LogCursor::at(&mut File::open(&path).unwrap(), new_log.len() as u64).unwrap();
        fs::write(&path, &new_log).unwrap();
        let mut tail = Vec::new();
        assert!(cursor.poll(&path, |lines| tail = lines).unwrap().is_empty());
        assert!(tail
            .iter()
            .any(|line| line == "You have entered The Grelwood."));
        assert!(!tail.iter().any(|line| line == "You have entered "));
        let mut writer = fs::OpenOptions::new().append(true).open(&path).unwrap();
        writer.write_all(b"Clearfell.\n").unwrap();
        assert_eq!(
            cursor
                .poll(&path, |_| panic!("context emitted twice"))
                .unwrap(),
            "You have entered Clearfell.\n"
        );
        drop(writer);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn resumes_after_equal_size_replacement_and_copy_truncate_without_splitting_utf8() {
        use super::LogCursor;
        use std::fs;
        let dir = std::env::temp_dir().join(format!("wl-log-rotation-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("Client.txt");
        fs::write(&path, b"old log\n").unwrap();
        let mut cursor = LogCursor::at(&mut File::open(&path).unwrap(), 8).unwrap();
        let replacement = dir.join("next.txt");
        fs::write(&replacement, b"new log\n").unwrap();
        fs::remove_file(&path).unwrap();
        fs::rename(&replacement, &path).unwrap();
        assert_eq!(
            cursor
                .poll(&path, |_| panic!("unexpected history"))
                .unwrap(),
            "new log\n"
        );
        fs::write(&path, b"longer replacement\n").unwrap();
        assert_eq!(
            cursor
                .poll(&path, |_| panic!("unexpected history"))
                .unwrap(),
            "longer replacement\n"
        );
        let mut writer = fs::OpenOptions::new().append(true).open(&path).unwrap();
        let line = "클리어펠\r\n".as_bytes();
        writer.write_all(&line[..1]).unwrap();
        assert!(cursor
            .poll(&path, |_| panic!("unexpected history"))
            .unwrap()
            .is_empty());
        writer.write_all(&line[1..]).unwrap();
        assert_eq!(
            cursor
                .poll(&path, |_| panic!("unexpected history"))
                .unwrap()
                .as_bytes(),
            line
        );
        assert!(cursor
            .poll(&path, |_| panic!("unexpected history"))
            .unwrap()
            .is_empty());
        drop(writer);
        fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(test)]
mod trade_allowlist_tests {
    use super::{is_allowed_pobb_in_raw_url, is_allowed_trade_or_market_url};

    #[test]
    fn allows_valid_pobb_in_raw_get_urls_only() {
        assert!(is_allowed_pobb_in_raw_url(
            "https://pobb.in/abc123XYZ_-/raw"
        ));
        assert!(is_allowed_pobb_in_raw_url(
            "https://pobb.in/u/exile_1/build-9/raw"
        ));
        assert!(is_allowed_trade_or_market_url(
            "https://pobb.in/abc123/raw",
            "GET"
        ));

        // Must reject POST, non-raw, query strings, fragments, traversal, and spoofed hosts.
        assert!(!is_allowed_trade_or_market_url(
            "https://pobb.in/abc123/raw",
            "POST"
        ));
        assert!(!is_allowed_pobb_in_raw_url("https://pobb.in/abc123"));
        assert!(!is_allowed_pobb_in_raw_url(
            "https://pobb.in/abc123/raw?x=1"
        ));
        assert!(!is_allowed_pobb_in_raw_url(
            "https://pobb.in/abc123/raw#frag"
        ));
        assert!(!is_allowed_pobb_in_raw_url("https://pobb.in/../secret/raw"));
        assert!(!is_allowed_pobb_in_raw_url(
            "https://pobb.in.evil.com/abc/raw"
        ));
        assert!(!is_allowed_pobb_in_raw_url("http://pobb.in/abc123/raw"));
    }

    #[test]
    fn currency_history_accepts_only_public_poe2_hourly_gets() {
        let sample = "https://web.poecdn.com/api/currency-exchange/poe2/1796860800";
        assert!(is_allowed_trade_or_market_url(sample, "GET"));
        assert!(!is_allowed_trade_or_market_url(sample, "POST"));
        for bad in [
            "https://web.poecdn.com/api/currency-exchange/poe1/1796860800",
            "https://web.poecdn.com/api/currency-exchange/poe2/1796860801",
            "https://web.poecdn.com/api/currency-exchange/poe2/",
            "https://web.poecdn.com/api/currency-exchange/poe2/1796860800?league=Standard",
            "https://web.poecdn.com/api/currency-exchange/poe2/1796860800#fragment",
            "https://web.poecdn.com.other.invalid/api/currency-exchange/poe2/1796860800",
        ] {
            assert!(!is_allowed_trade_or_market_url(bad, "GET"), "{bad}");
        }
    }

    #[tokio::test]
    #[ignore = "explicit live GGG CDN verification"]
    async fn official_exchange_hour_through_desktop_transport() {
        let sample = "https://web.poecdn.com/api/currency-exchange/poe2/1796860800";
        let reply = super::fetch_trade_api(sample.into(), "GET".into(), None)
            .await
            .expect("public GGG exchange response");
        assert_eq!(reply.status, 200);
        let data: serde_json::Value = serde_json::from_str(&reply.body).expect("GGG JSON");
        assert_eq!(data["next_change_id"], 1796864400);
        let markets = data["markets"].as_array().expect("markets");
        let ex = "Metadata/Items/Currency/CurrencyAddModToRare";
        let div = "Metadata/Items/Currency/CurrencyModValues";
        let pair = markets
            .iter()
            .find(|row| {
                row["league"] == "Standard"
                    && row["volume_traded"].get(ex).is_some()
                    && row["volume_traded"].get(div).is_some()
            })
            .expect("Standard Exalted / Divine pair");
        assert_eq!(pair["volume_traded"][ex], 160485);
        assert_eq!(pair["volume_traded"][div], 89);
        println!("{} markets, 160485 Exalted / 89 Divine", markets.len());
    }

    #[test]
    fn allows_migrated_kakao_and_updated_market_api_endpoints() {
        assert!(is_allowed_trade_or_market_url(
            "https://poe.kakaogames.com/api/trade2/data/leagues",
            "GET"
        ));
        assert!(is_allowed_trade_or_market_url(
            "https://poe.kakaogames.com/api/trade2/search/poe2/Standard",
            "POST"
        ));
        assert!(!is_allowed_trade_or_market_url(
            "https://poe.game.daum.net/api/trade2/data/leagues",
            "GET"
        ));
        assert!(is_allowed_trade_or_market_url(
            "https://poe.ninja/poe2/api/economy/exchange/current/overview?league=Standard&type=Currency",
            "GET"
        ));
        assert!(is_allowed_trade_or_market_url(
            "https://poe.ninja/poe2/api/data/index-state",
            "GET"
        ));
        assert!(is_allowed_trade_or_market_url(
            "https://api.poe2scout.com/poe2/Leagues",
            "GET"
        ));
        assert!(is_allowed_trade_or_market_url(
            "https://api.poe2scout.com/poe2/Leagues/Standard/Currencies/ByCategory?category=currency",
            "GET"
        ));
        assert!(!is_allowed_trade_or_market_url(
            "https://api.poe2scout.com/poe2/Leagues",
            "POST"
        ));
        assert!(!is_allowed_trade_or_market_url(
            "https://api.poe2scout.com/poe2/../admin",
            "GET"
        ));
        assert!(!is_allowed_trade_or_market_url(
            "https://api.poe2scout.com/poe2/%2e%2e/admin",
            "GET"
        ));
        assert!(!is_allowed_trade_or_market_url(
            "https://api.poe2scout.com/poe2/%2E%2E/admin",
            "GET"
        ));
        assert!(!is_allowed_trade_or_market_url(
            "https://api.poe2scout.com:8443/poe2/Leagues",
            "GET"
        ));
        assert!(!is_allowed_trade_or_market_url(
            "https://user@api.poe2scout.com/poe2/Leagues",
            "GET"
        ));
        assert!(!is_allowed_trade_or_market_url(
            "https://poe.ninja/poe2/api/data/index-state?evil=1",
            "GET"
        ));
        assert!(!is_allowed_trade_or_market_url(
            "https://poe.ninja/poe2/api/data/index-state#frag",
            "GET"
        ));
    }
}

#[cfg(test)]
mod guide_tests {
    use super::{bounded_response_text, guide_url, MAX_TRADE_API_RESPONSE_BYTES};

    #[tokio::test]
    async fn accepts_exact_size_and_rejects_oversized_guide_content() {
        for size in [
            MAX_TRADE_API_RESPONSE_BYTES,
            MAX_TRADE_API_RESPONSE_BYTES + 1,
        ] {
            let response = tauri::http::Response::builder()
                .body(vec![b'g'; size])
                .unwrap();
            let body = bounded_response_text(reqwest::Response::from(response)).await;
            if size == MAX_TRADE_API_RESPONSE_BYTES {
                assert_eq!(body.unwrap().len(), size);
            } else {
                assert!(body.unwrap_err().contains("2 MiB"));
            }
        }
    }

    #[test]
    fn requests_only_guide_paths_without_tracking_or_redirect_targets() {
        for source in [
            "https://mobalytics.gg/poe-2/builds/spark",
            "https://maxroll.gg/poe2/build-guides/arc/",
        ] {
            assert_eq!(
                guide_url(&format!("{source}?utm=test#level"))
                    .unwrap()
                    .as_str(),
                source
            );
        }
        for invalid in [
            "http://maxroll.gg/poe2/test",
            "https://maxroll.gg/poe/test",
            "https://maxroll.gg:8443/poe2/test",
            "https://maxroll.gg@example.org/poe2/test",
            "https://mobalytics.gg.evil.example/poe-2/test",
            "https://maxroll.gg/poe2/../other",
            "https://maxroll.gg/poe2/%2e%2e/other",
            "https://maxroll.gg/poe2/",
            "https://maxroll.gg/poe2/x%2fy",
            "https://maxroll.gg/poe2/foo\\bar",
        ] {
            assert!(guide_url(invalid).is_none(), "{invalid}");
        }
    }
}
