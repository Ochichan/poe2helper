mod agent_control;
mod ai_bridge;
mod build_downloads;
mod filter_downloads;
mod overlay;
mod planner;
pub mod pob2_bridge;
pub mod updater;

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
        for drive in ["C:", "D:", "E:", "F:", "G:", "H:"] {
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
                "{drive}\\KakaoGames\\Path of Exile 2\\logs\\Client.txt"
            )));
            paths.push(PathBuf::from(format!(
                "{drive}\\Program Files\\Epic Games\\PathOfExile2\\logs\\Client.txt"
            )));
            paths.push(PathBuf::from(format!(
                "{drive}\\Games\\Path of Exile 2\\logs\\Client.txt"
            )));
        }
        // Discover additional Steam library folders from libraryfolders.vdf (e.g. custom drives).
        for vdf in [
            "C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf",
            "D:\\Steam\\steamapps\\libraryfolders.vdf",
            "C:\\Steam\\steamapps\\libraryfolders.vdf",
        ] {
            if let Ok(content) = fs::read_to_string(vdf) {
                for line in content.lines() {
                    let trimmed = line.trim();
                    if let Some(rest) = trimmed.strip_prefix("\"path\"") {
                        let raw = rest.trim().trim_matches('"').replace("\\\\", "\\");
                        if !raw.is_empty() {
                            paths.push(
                                PathBuf::from(raw)
                                    .join("steamapps\\common\\Path of Exile 2\\logs\\Client.txt"),
                            );
                        }
                    }
                }
            }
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
fn detect_build_planner_dir(
    #[allow(unused_variables)] app: AppHandle,
    preferred: Option<String>,
) -> Option<String> {
    if let Some(dir) = preferred.filter(|dir| !dir.trim().is_empty() && Path::new(dir).is_dir()) {
        return Some(dir);
    }
    let mut candidates = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Ok(docs) = app.path().document_dir() {
            candidates.push(
                docs.join("My Games")
                    .join("Path of Exile 2")
                    .join("BuildPlanner"),
            );
        }
        for key in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
            if let Some(root) = std::env::var_os(key) {
                candidates.push(
                    PathBuf::from(root).join("Documents/My Games/Path of Exile 2/BuildPlanner"),
                );
            }
        }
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

#[derive(Serialize)]
#[serde(untagged)]
enum WrittenBuildFiles {
    Planner(String),
    Downloads(Vec<PathBuf>),
}

#[tauri::command(async)]
fn write_build_file(
    app: AppHandle,
    path: Option<String>,
    content: Option<String>,
    downloads: Option<Vec<build_downloads::GuideDownload>>,
    replace: Option<bool>,
) -> Result<WrittenBuildFiles, String> {
    if let Some(files) = downloads {
        if path.is_some() || content.is_some() {
            return Err("다운로드 내보내기에는 개별 파일 경로를 지정할 수 없습니다.".into());
        }
        let directory = app
            .path()
            .download_dir()
            .map_err(|e| format!("다운로드 폴더를 찾지 못했습니다: {e}"))?;
        return build_downloads::write_downloads(&directory, &files)
            .map(WrittenBuildFiles::Downloads);
    }
    let path = path.ok_or("Missing .build file path.")?;
    let content = content.ok_or("Missing .build file content.")?;
    planner::write_guide(Path::new(&path), content, replace.unwrap_or(false))
        .map(|written| WrittenBuildFiles::Planner(written.to_string_lossy().into_owned()))
}

fn pick_existing_dir(candidates: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    candidates.into_iter().find(|path| path.is_dir())
}

fn poe2_user_data_dir(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Ok(doc_dir) = app.path().document_dir() {
            candidates.push(doc_dir.join("My Games").join("Path of Exile 2"));
        }
        for env_key in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
            if let Ok(od) = std::env::var(env_key) {
                candidates.push(
                    PathBuf::from(&od)
                        .join("Documents")
                        .join("My Games")
                        .join("Path of Exile 2"),
                );
            }
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            candidates.push(PathBuf::from(format!(
                "{profile}\\Documents\\My Games\\Path of Exile 2"
            )));
            candidates.push(PathBuf::from(format!(
                "{profile}\\OneDrive\\Documents\\My Games\\Path of Exile 2"
            )));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        if let Ok(home) = std::env::var("HOME") {
            candidates.push(PathBuf::from(format!(
                "{home}/Library/Application Support/Path of Exile 2"
            )));
            candidates.push(PathBuf::from(format!(
                "{home}/Documents/My Games/Path of Exile 2"
            )));
        }
    }
    pick_existing_dir(candidates)
}

#[tauri::command(async)]
fn write_filter_download(
    app: AppHandle,
    request: filter_downloads::FilterDownload,
) -> Result<String, String> {
    if request.is_poe2_dir_target() {
        let directory = poe2_user_data_dir(&app).ok_or_else(|| {
            "PoE 2 게임 설정 폴더를 찾지 못했습니다. 게임을 한 번 실행했거나 일반 [.filter 다운로드] 버튼을 이용해 주세요."
                .to_string()
        })?;
        return filter_downloads::write_download_existing(&directory, &request)
            .map(|path| path.to_string_lossy().into_owned());
    }
    let directory = app
        .path()
        .download_dir()
        .map_err(|error| format!("다운로드 폴더를 찾지 못했습니다: {error}"))?;
    filter_downloads::write_download(&directory, &request)
        .map(|path| path.to_string_lossy().into_owned())
}

/// Returns the last `max_lines` non-blank lines within the first `len` bytes,
/// and the offset just past the last newline-terminated line.
fn read_tail_lines(path: &Path, len: u64, max_lines: usize) -> (Vec<String>, u64) {
    let start = len.saturating_sub(TAIL_READ_BYTES);
    let mut bytes = Vec::new();
    let read = File::open(path).and_then(|mut file| {
        file.seek(SeekFrom::Start(start))?;
        file.take(len - start).read_to_end(&mut bytes)
    });
    if read.is_err() {
        return (Vec::new(), len);
    }

    // An unterminated last line is still being written; the watcher emits it once complete.
    let complete = bytes.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1);
    let mut lines: Vec<String> = String::from_utf8_lossy(&bytes[..complete])
        .split_terminator('\n')
        .skip(usize::from(start > 0))
        .map(|line| line.trim_end_matches('\r'))
        .filter(|line| !line.trim().is_empty())
        .map(str::to_string)
        .collect();
    let tail = lines.split_off(lines.len().saturating_sub(max_lines));
    (tail, start + complete as u64)
}

fn read_complete_lines(path: &Path, offset: u64) -> Option<(String, u64)> {
    let mut file = File::open(path).ok()?;
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    let complete = bytes.iter().rposition(|&b| b == b'\n')? + 1;
    let text = String::from_utf8_lossy(&bytes[..complete]).into_owned();
    Some((text, complete as u64))
}

/// Resumes from 0 for short truncated logs, or skips existing lines for large rotated logs to avoid replaying old history.
fn offset_after_shrink(path: &Path, len: u64) -> u64 {
    if len <= TAIL_READ_BYTES {
        0
    } else {
        read_tail_lines(path, len, 0).1
    }
}

#[tauri::command(async)]
fn start_log_watcher(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if !target
        .file_name()
        .is_some_and(|name| name.eq_ignore_ascii_case("Client.txt"))
        || !target.is_file()
    {
        return Err(format!("Client.txt 파일을 찾을 수 없습니다: {path}"));
    }
    let len = File::open(&target)
        .and_then(|file| file.metadata())
        .map_err(|e| format!("게임 로그를 읽을 수 없습니다: {e}"))?
        .len();
    let (tail, mut offset) = read_tail_lines(&target, len, 25);
    {
        let mut guard = state
            .log_stop
            .lock()
            .map_err(|_| "게임 기록 읽기 상태를 변경할 수 없습니다.")?;
        if let Some(flag) = guard.take() {
            flag.store(true, Ordering::SeqCst);
        }
        let stop_flag = Arc::new(AtomicBool::new(false));
        *guard = Some(stop_flag.clone());

        for line in tail {
            let _ = app.emit("client-log-line", line);
        }

        let watch_path = target.clone();
        let app_handle = app.clone();
        thread::spawn(move || {
            while !stop_flag.load(Ordering::SeqCst) {
                if let Ok(meta) = fs::metadata(&watch_path) {
                    let len = meta.len();
                    if len < offset {
                        offset = offset_after_shrink(&watch_path, len);
                    }
                    if len > offset {
                        if let Some((text, consumed)) = read_complete_lines(&watch_path, offset) {
                            offset += consumed;
                            for line in text.split_terminator('\n') {
                                let trimmed = line.trim_end_matches('\r');
                                if !trimmed.is_empty() {
                                    let _ = app_handle.emit("client-log-line", trimmed);
                                }
                            }
                        }
                    }
                }
                thread::sleep(Duration::from_millis(500));
            }
        });
    }

    Ok(path)
}

#[tauri::command]
fn stop_log_watcher(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state
        .log_stop
        .lock()
        .map_err(|_| "게임 기록 읽기를 중지할 수 없습니다.")?;
    if let Some(flag) = guard.take() {
        flag.store(true, Ordering::SeqCst);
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
const MAX_GUIDE_PAGE_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

const APP_HTTP_USER_AGENT: &str = concat!(
    "WraeclastLedger/",
    env!("CARGO_PKG_VERSION"),
    " (https://github.com/Ochichan/poe2helper)"
);

fn trade_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(12))
        .user_agent(APP_HTTP_USER_AGENT)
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
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(APP_HTTP_USER_AGENT)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| client))
}

fn pobb_redirect_allows(previous_len: usize, target_url: &str) -> bool {
    // reqwest's `attempt.previous()` includes the original request URL,
    // so `previous_len <= 3` allows up to 3 redirect hops (matching `server/index.mjs`).
    previous_len <= 3 && is_allowed_pobb_in_raw_url(target_url)
}

fn pobb_redirect_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if pobb_redirect_allows(attempt.previous().len(), attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.stop()
        }
    });
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(12))
        .redirect(policy)
        .user_agent(APP_HTTP_USER_AGENT)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| client))
}

fn is_valid_pobb_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg.len() <= 48
        && !seg.starts_with('.')
        && !seg.ends_with('.')
        && !seg.contains("..")
        && seg
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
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
    let client = if is_pobb {
        pobb_redirect_client()?
    } else if is_exchange {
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

async fn bounded_response_text(resp: reqwest::Response) -> Result<String, String> {
    bounded_response_text_with_limit(resp, MAX_TRADE_API_RESPONSE_BYTES, "2 MiB").await
}

fn extract_charset_label(content_type: Option<&str>) -> Option<&str> {
    let ct = content_type?;
    for part in ct.split(';').skip(1) {
        let Some((key, val)) = part.split_once('=') else {
            continue;
        };
        if key.trim().eq_ignore_ascii_case("charset") {
            let value = val.trim().trim_matches('"').trim_matches('\'');
            if !value.is_empty() {
                return Some(value);
            }
        }
    }
    None
}

fn decode_response_bytes(bytes: &[u8], content_type: Option<&str>) -> String {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return encoding_rs::UTF_16LE
            .decode_without_bom_handling(&bytes[2..])
            .0
            .into_owned();
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return encoding_rs::UTF_16BE
            .decode_without_bom_handling(&bytes[2..])
            .0
            .into_owned();
    }
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    let mut declared_utf8 = false;
    if let Some(label) = extract_charset_label(content_type) {
        if let Some(enc) = encoding_rs::Encoding::for_label(label.as_bytes()) {
            if enc == encoding_rs::UTF_8 {
                declared_utf8 = true;
            } else {
                return enc.decode_without_bom_handling(bytes).0.into_owned();
            }
        }
    }
    if let Ok(valid_utf8) = std::str::from_utf8(bytes) {
        return valid_utf8.to_owned();
    }
    let utf8_lossy = String::from_utf8_lossy(bytes);
    let utf8_replacements = utf8_lossy.chars().filter(|&c| c == '\u{FFFD}').count();
    let (euc_kr, euc_kr_had_errors) = encoding_rs::EUC_KR.decode_without_bom_handling(bytes);
    if declared_utf8 {
        let utf8_len = utf8_lossy.chars().count();
        let massive_utf8_failure = (utf8_replacements >= 8
            && (utf8_replacements.saturating_mul(20) >= utf8_len || utf8_replacements >= 32))
            || (utf8_replacements >= 4 && utf8_replacements.saturating_mul(4) >= utf8_len);
        if massive_utf8_failure && !euc_kr_had_errors {
            return euc_kr.into_owned();
        }
        return utf8_lossy.into_owned();
    }
    if !euc_kr_had_errors {
        return euc_kr.into_owned();
    }
    let euc_replacements = euc_kr.chars().filter(|&c| c == '\u{FFFD}').count();
    if euc_replacements < utf8_replacements {
        euc_kr.into_owned()
    } else {
        utf8_lossy.into_owned()
    }
}

async fn bounded_response_text_with_limit(
    mut resp: reqwest::Response,
    limit: usize,
    limit_label: &str,
) -> Result<String, String> {
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    if let Some(declared) = resp.content_length() {
        if declared > limit as u64 {
            return Err(format!("Response exceeded {limit_label} safety limit."));
        }
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len().saturating_add(chunk.len()) > limit {
            return Err(format!("Response exceeded {limit_label} safety limit."));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(decode_response_bytes(&bytes, content_type.as_deref()))
}

fn is_locale_segment(seg: &str) -> bool {
    let bytes = seg.as_bytes();
    match bytes.len() {
        2 => bytes.iter().all(u8::is_ascii_alphabetic),
        5 => {
            bytes[0].is_ascii_alphabetic()
                && bytes[1].is_ascii_alphabetic()
                && bytes[2] == b'-'
                && bytes[3].is_ascii_alphabetic()
                && bytes[4].is_ascii_alphabetic()
        }
        _ => false,
    }
}

fn valid_guide_segments(segments: &[&str]) -> bool {
    !segments.is_empty()
        && segments.iter().all(|segment| {
            if segment.is_empty() || *segment == "." || *segment == ".." {
                return false;
            }
            let lower = segment.to_ascii_lowercase();
            if lower.contains("%2e")
                || lower.contains("%2f")
                || lower.contains("%5c")
                || lower.contains("%00")
            {
                return false;
            }
            let bytes = segment.as_bytes();
            let mut i = 0;
            while i < bytes.len() {
                if bytes[i] == b'%' {
                    if i + 2 >= bytes.len()
                        || !bytes[i + 1].is_ascii_hexdigit()
                        || !bytes[i + 2].is_ascii_hexdigit()
                    {
                        return false;
                    }
                    i += 3;
                    continue;
                }
                i += 1;
            }
            segment.chars().all(|c| {
                !c.is_control()
                    && !c.is_whitespace()
                    && c != '\\'
                    && (c.is_alphanumeric()
                        || matches!(
                            c,
                            '-' | '_'
                                | '.'
                                | '%'
                                | '+'
                                | '='
                                | '~'
                                | '('
                                | ')'
                                | '\''
                                | ','
                                | ':'
                                | '@'
                                | '&'
                                | '!'
                                | ';'
                        ))
            })
        })
}

fn is_safe_raw_file_path(segments: &[&str]) -> bool {
    segments.len() >= 4
        && segments.last().is_some_and(|last| {
            let lower = last.to_ascii_lowercase();
            lower.ends_with(".build")
                || lower.ends_with(".filter")
                || lower.ends_with(".pob")
                || lower.ends_with(".xml")
                || lower.ends_with(".wlp2")
        })
}

const BANNED_GIST_RAW_EXTENSIONS: &[&str] = &[
    ".exe", ".dll", ".so", ".dylib", ".dmg", ".pkg", ".msi", ".zip", ".tar", ".gz", ".tgz", ".bz2",
    ".xz", ".7z", ".rar", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg", ".pdf",
    ".mp4", ".mov", ".avi", ".mkv", ".mp3", ".wav", ".bin", ".apk", ".jar", ".wasm", ".iso",
    ".bat", ".cmd", ".scr", ".ps1", ".vbs",
];

fn is_safe_gist_raw_filename(name: &str) -> bool {
    if !(1..=255).contains(&name.len())
        || name.starts_with('.')
        || name.ends_with('.')
        || name.contains("..")
    {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    if lower.contains("%2e")
        || lower.contains("%2f")
        || lower.contains("%5c")
        || lower.contains("%00")
    {
        return false;
    }
    let bytes = name.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len()
                || !bytes[i + 1].is_ascii_hexdigit()
                || !bytes[i + 2].is_ascii_hexdigit()
            {
                return false;
            }
            let hex = &name[i + 1..i + 3];
            let Ok(byte) = u8::from_str_radix(hex, 16) else {
                return false;
            };
            decoded.push(byte);
            i += 3;
            continue;
        }
        decoded.push(bytes[i]);
        i += 1;
    }
    if !name
        .chars()
        .all(|c| !c.is_control() && !matches!(c, '/' | '\\'))
    {
        return false;
    }
    let decoded_str = String::from_utf8_lossy(&decoded).to_ascii_lowercase();
    if decoded_str.is_empty()
        || decoded_str.starts_with('.')
        || decoded_str.ends_with('.')
        || decoded_str.contains("..")
        || decoded_str
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\'))
    {
        return false;
    }
    !BANNED_GIST_RAW_EXTENSIONS
        .iter()
        .any(|ext| lower.ends_with(ext) || decoded_str.ends_with(ext))
}

fn is_safe_gist_raw_tail(segments: &[&str]) -> bool {
    if segments.len() == 3 {
        return true;
    }
    if segments.len() == 4 {
        let is_hex = (16..=40).contains(&segments[3].len())
            && segments[3].bytes().all(|b| b.is_ascii_hexdigit());
        return is_hex || is_safe_gist_raw_filename(segments[3]);
    }
    if segments.len() == 5 {
        let rev_ok = (1..=64).contains(&segments[3].len())
            && segments[3]
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'));
        return rev_ok && is_safe_gist_raw_filename(segments[4]);
    }
    false
}

fn is_pobb_segment(segment: &str) -> bool {
    (1..=48).contains(&segment.len())
        && !segment.starts_with('.')
        && !segment.ends_with('.')
        && !segment.contains("..")
        && segment
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

fn is_rentry_slug(segment: &str) -> bool {
    (2..=64).contains(&segment.len())
        && segment
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn is_short_id_segment(segment: &str) -> bool {
    (3..=32).contains(&segment.len())
        && segment
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn is_safe_query_string(query: &str) -> bool {
    query.len() <= 512
        && !query.contains('\\')
        && !query.chars().any(|c| c.is_control() || c.is_whitespace())
        && !query.to_ascii_lowercase().contains("%00")
}

/// Accept only allowlisted HTTPS PoE 2 build, planner, PoB code, paste, guide, and forum hosts.
/// Validates raw path spelling before URL normalization; strips tracking query/fragment params
/// except on allowlisted API query endpoints (such as `poe.ninja/poe2/api/builds/...`).
fn guide_url(input: &str) -> Option<url::Url> {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 || trimmed.chars().any(char::is_whitespace) {
        return None;
    }
    let without_fragment = trimmed.split('#').next()?;
    let (path_part, raw_query) = match without_fragment.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (without_fragment, None),
    };
    if path_part.contains('\\') {
        return None;
    }
    let without_scheme = if path_part
        .get(..8)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("https://"))
    {
        &path_part[8..]
    } else if path_part.contains("://") {
        return None;
    } else {
        path_part
    };
    let slash = without_scheme.find('/')?;
    let host_raw = &without_scheme[..slash];
    if host_raw.is_empty()
        || host_raw.contains('@')
        || host_raw.contains(':')
        || !host_raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.'))
    {
        return None;
    }
    let host = host_raw.to_ascii_lowercase();
    let canonical_host = host.strip_prefix("www.").unwrap_or(host.as_str());
    let raw_path = &without_scheme[slash..];
    let segments: Vec<&str> = raw_path.trim_end_matches('/').split('/').skip(1).collect();
    if !valid_guide_segments(&segments) {
        return None;
    }

    let first_lower = segments[0].to_ascii_lowercase();
    let second_lower = segments.get(1).map(|s| s.to_ascii_lowercase());

    let (allowed, keep_query) = match canonical_host {
        "mobalytics.gg" | "app.mobalytics.gg" => (
            (first_lower == "poe-2" && segments.len() >= 2)
                || (segments.len() >= 3
                    && is_locale_segment(segments[0])
                    && second_lower.as_deref() == Some("poe-2")),
            false,
        ),
        "maxroll.gg" => (
            (first_lower == "poe2" && segments.len() >= 2)
                || (segments.len() >= 3
                    && is_locale_segment(segments[0])
                    && second_lower.as_deref() == Some("poe2")),
            false,
        ),
        "planners.maxroll.gg" => (
            segments.len() == 4
                && first_lower == "profiles"
                && second_lower.as_deref() == Some("load")
                && segments[2].eq_ignore_ascii_case("poe2"),
            false,
        ),
        "poe.ninja" => {
            let is_poe2 = first_lower == "poe2" && segments.len() >= 2;
            let is_pob = first_lower == "pob" && segments.len() >= 2;
            let is_api = is_poe2 && second_lower.as_deref() == Some("api");
            (is_poe2 || is_pob, is_api)
        }
        "poe2.ninja" => {
            let ok = (matches!(first_lower.as_str(), "builds" | "pob") && segments.len() >= 2)
                || (first_lower == "poe2"
                    && matches!(second_lower.as_deref(), Some("builds" | "pob"))
                    && segments.len() >= 3);
            (ok, false)
        }
        "pobb.in" => match segments.len() {
            1 if is_pobb_segment(segments[0]) => {
                return url::Url::parse(&format!("https://pobb.in/{}/raw", segments[0])).ok();
            }
            2 if is_pobb_segment(segments[0])
                && matches!(second_lower.as_deref(), Some("raw" | "pob" | "xml")) =>
            {
                return url::Url::parse(&format!("https://pobb.in/{}/raw", segments[0])).ok();
            }
            3 if first_lower == "u"
                && is_pobb_segment(segments[1])
                && is_pobb_segment(segments[2]) =>
            {
                return url::Url::parse(&format!(
                    "https://pobb.in/u/{}/{}/raw",
                    segments[1], segments[2]
                ))
                .ok();
            }
            4 if first_lower == "u"
                && is_pobb_segment(segments[1])
                && is_pobb_segment(segments[2])
                && matches!(
                    segments[3].to_ascii_lowercase().as_str(),
                    "raw" | "pob" | "xml"
                ) =>
            {
                return url::Url::parse(&format!(
                    "https://pobb.in/u/{}/{}/raw",
                    segments[1], segments[2]
                ))
                .ok();
            }
            _ => (false, false),
        },
        "pob.gg" => (
            (segments.len() == 1 && is_short_id_segment(segments[0]))
                || (segments.len() == 2
                    && first_lower == "raw"
                    && is_short_id_segment(segments[1]))
                || (segments.len() == 2
                    && is_short_id_segment(segments[0])
                    && matches!(second_lower.as_deref(), Some("raw" | "pob" | "xml"))),
            false,
        ),
        "pob.party" => (
            matches!(first_lower.as_str(), "share" | "raw")
                && segments.len() == 2
                && is_short_id_segment(segments[1]),
            false,
        ),
        "pobarchives.com" => (
            (matches!(first_lower.as_str(), "build" | "builds")
                && (2..=3).contains(&segments.len()))
                || (first_lower == "poe2" && (2..=4).contains(&segments.len())),
            false,
        ),
        "pob.cool" => (
            (segments.len() == 1 && is_short_id_segment(segments[0]))
                || (segments.len() == 2
                    && matches!(first_lower.as_str(), "poe2" | "raw" | "pob")
                    && is_short_id_segment(segments[1])),
            false,
        ),
        "pastebin.com" => {
            let id = match segments.len() {
                1 => Some(segments[0]),
                2 if first_lower == "raw" => Some(segments[1]),
                _ => None,
            };
            if let Some(id) = id.filter(|id| {
                (6..=16).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric())
            }) {
                return url::Url::parse(&format!("https://pastebin.com/raw/{id}")).ok();
            }
            (false, false)
        }
        "rentry.co" | "rentry.org" => {
            let slug = match segments.len() {
                1 => Some(segments[0]),
                2 if second_lower.as_deref() == Some("raw") => Some(segments[0]),
                _ => None,
            };
            if let Some(slug) = slug.filter(|slug| is_rentry_slug(slug)) {
                return url::Url::parse(&format!("https://{canonical_host}/{slug}/raw")).ok();
            }
            (false, false)
        }
        "gist.github.com" => {
            if segments.len() >= 2
                && !segments[0].is_empty()
                && segments[0].len() <= 39
                && !segments[0].starts_with('-')
                && segments[0]
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && (16..=40).contains(&segments[1].len())
                && segments[1].bytes().all(|b| b.is_ascii_hexdigit())
            {
                if segments.len() == 2
                    || (segments.len() == 3 && segments[2].eq_ignore_ascii_case("raw"))
                {
                    return url::Url::parse(&format!(
                        "https://gist.githubusercontent.com/{}/{}/raw",
                        segments[0], segments[1]
                    ))
                    .ok();
                }
                if segments.len() >= 4
                    && segments[2].eq_ignore_ascii_case("raw")
                    && is_safe_gist_raw_tail(&segments)
                {
                    return url::Url::parse(&format!(
                        "https://gist.githubusercontent.com/{}/{}/{}",
                        segments[0],
                        segments[1],
                        segments[2..].join("/")
                    ))
                    .ok();
                }
            }
            (false, false)
        }
        "gist.githubusercontent.com" => {
            let valid_gist = segments.len() >= 3
                && !segments[0].is_empty()
                && segments[0].len() <= 39
                && !segments[0].starts_with('-')
                && segments[0]
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && (16..=40).contains(&segments[1].len())
                && segments[1].bytes().all(|b| b.is_ascii_hexdigit())
                && segments[2].eq_ignore_ascii_case("raw");
            let ok = valid_gist && is_safe_gist_raw_tail(&segments);
            (ok, false)
        }
        "raw.githubusercontent.com" => (is_safe_raw_file_path(&segments), false),
        "github.com" => (
            segments.len() >= 6
                && segments[2].eq_ignore_ascii_case("releases")
                && segments[3].eq_ignore_ascii_case("download")
                && segments.last().is_some_and(|last| {
                    let lower = last.to_ascii_lowercase();
                    lower.ends_with(".filter") || lower.ends_with(".build")
                }),
            false,
        ),
        "poe2db.tw" | "poe2.poedb.tw" => (
            segments.len() >= 2
                && (is_locale_segment(segments[0])
                    || matches!(first_lower.as_str(), "builds" | "passive-skill-tree")),
            false,
        ),
        "poe2wiki.net" => (first_lower == "wiki" && segments.len() >= 2, false),
        "poe-vault.com" => (first_lower == "poe2" && segments.len() >= 2, false),
        "icy-veins.com" => (first_lower == "poe-2" && segments.len() >= 2, false),
        "poe2builds.cc" | "poe2builds.net" | "poe2build.com" => (
            matches!(first_lower.as_str(), "builds" | "build") && segments.len() >= 2,
            false,
        ),
        "poe2.app" => (
            matches!(first_lower.as_str(), "builds" | "build" | "planner") && segments.len() >= 2,
            false,
        ),
        "poeplanner.com" => (
            matches!(first_lower.as_str(), "poe2" | "b") && segments.len() >= 2,
            false,
        ),
        "pathofexile2.wiki.fextralife.com" => {
            (segments.len() == 1 && first_lower.contains("build"), false)
        }
        "poe2.inven.co.kr" | "m.poe2.inven.co.kr" => (
            (first_lower == "dataninfo" && segments.len() >= 2)
                || (first_lower == "board"
                    && second_lower.as_deref() == Some("poe2")
                    && segments.len() >= 4),
            first_lower == "dataninfo",
        ),
        "inven.co.kr" | "m.inven.co.kr" | "webzine.inven.co.kr" | "m.webzine.inven.co.kr" => (
            first_lower == "board"
                && second_lower.as_deref() == Some("poe2")
                && segments.len() >= 4,
            false,
        ),
        "poe.game.daum.net" => {
            if first_lower == "forum"
                && second_lower.as_deref() == Some("view-thread")
                && segments.len() >= 3
                && segments[2].bytes().all(|b| b.is_ascii_digit())
            {
                return url::Url::parse(&format!("https://poe.kakaogames.com{raw_path}")).ok();
            }
            (false, false)
        }
        "pathofexile.com" | "kr.pathofexile.com" | "jp.pathofexile.com" | "tw.pathofexile.com"
        | "de.pathofexile.com" | "fr.pathofexile.com" | "ru.pathofexile.com"
        | "br.pathofexile.com" | "es.pathofexile.com" | "th.pathofexile.com"
        | "poe.kakaogames.com" => (
            first_lower == "forum"
                && second_lower.as_deref() == Some("view-thread")
                && segments.len() >= 3
                && segments[2].bytes().all(|b| b.is_ascii_digit()),
            false,
        ),
        "pathofexile2.com" | "poe2.kakaogames.com" => (
            first_lower == "community"
                && second_lower.as_deref() == Some("post")
                && segments.len() == 3
                && segments[2].bytes().all(|b| b.is_ascii_digit()),
            false,
        ),
        _ => (false, false),
    };
    if !allowed {
        return None;
    }
    let assembled = if keep_query {
        if let Some(q) = raw_query.filter(|q| !q.is_empty() && is_safe_query_string(q)) {
            format!("https://{host}{raw_path}?{q}")
        } else {
            format!("https://{host}{raw_path}")
        }
    } else {
        format!("https://{host}{raw_path}")
    };
    url::Url::parse(&assembled).ok()
}

fn canonical_mobalytics_fallback(target: &url::Url) -> Option<url::Url> {
    let host = target.host_str()?.to_ascii_lowercase();
    let canonical = host.strip_prefix("www.").unwrap_or(host.as_str());
    if canonical != "mobalytics.gg" && canonical != "app.mobalytics.gg" {
        return None;
    }
    let segments: Vec<&str> = target.path().split('/').filter(|s| !s.is_empty()).collect();
    if segments.len() >= 3
        && is_locale_segment(segments[0])
        && segments[1].eq_ignore_ascii_case("poe-2")
    {
        let mut fallback = target.clone();
        fallback.set_path(&format!("/{}", segments[1..].join("/")));
        return Some(fallback);
    }
    None
}

fn guide_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() > 3 {
            attempt.stop()
        } else if guide_url(attempt.url().as_str()).is_some() {
            attempt.follow()
        } else {
            attempt.stop()
        }
    });
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .redirect(policy)
        .timeout(Duration::from_secs(18))
        .user_agent(APP_HTTP_USER_AGENT)
        .build()
        .map_err(|error| error.to_string())?;
    Ok(CLIENT.get_or_init(|| client))
}

#[tauri::command]
async fn fetch_guide_page(url: String) -> Result<String, String> {
    let target = guide_url(&url).ok_or(
        "지원하는 PoE 2 빌드 사이트(Mobalytics · Maxroll · poe.ninja · pobb.in · Pastebin · PoE2DB · PoE-Vault · Icy Veins · 인벤 등) 주소를 입력하세요.",
    )?;
    let client = guide_client()?;
    let mut response = client
        .get(target.clone())
        .header(
            "Accept",
            "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8",
        )
        .header("Accept-Language", "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7")
        .send()
        .await
        .map_err(|_| {
            "사이트에 연결하지 못했습니다. 인터넷 연결을 확인하거나 페이지 글을 복사해 붙여넣어 주세요."
                .to_string()
        })?;
    if !response.status().is_success() {
        if let Some(fallback) = canonical_mobalytics_fallback(&target) {
            if let Ok(alt) = client
                .get(fallback)
                .header(
                    "Accept",
                    "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8",
                )
                .header("Accept-Language", "en-US,en;q=0.9")
                .send()
                .await
            {
                if alt.status().is_success() {
                    response = alt;
                }
            }
        }
    }
    if !response.status().is_success() {
        return Err(format!(
            "사이트에서 응답을 거부했습니다 (HTTP {}). 브라우저에서 열어 글을 복사해 붙여넣거나 .build 파일을 끌어다 놓아 주세요.",
            response.status().as_u16()
        ));
    }
    bounded_response_text_with_limit(response, MAX_GUIDE_PAGE_RESPONSE_BYTES, "8 MiB")
        .await
        .map_err(|_| {
            "페이지 용량이 너무 커서 자동으로 읽지 못했습니다. 필요한 구간만 복사해 붙여넣거나 .build 파일을 넣어 주세요."
                .to_string()
        })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState::default())
        .manage(agent_control::AgentControl::default())
        .manage(ai_bridge::AiBridgeState::default())
        .manage(overlay::CraftOverlayState::default())
        .manage(pob2_bridge::Pob2State::default())
        .setup(|app| {
            overlay::init_overlay(app.handle());
            if let Some(main_win) = app.get_webview_window("main") {
                let handle = app.handle().clone();
                main_win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { .. } = event {
                        overlay::shutdown_overlay(&handle);
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            detect_client_log,
            detect_build_planner_dir,
            planner::choose_build_planner_dir,
            planner::open_build_planner_dir,
            planner::build_planner_dir_exists,
            list_build_files,
            read_build_file,
            write_build_file,
            write_filter_download,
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
            overlay::craft_overlay_get_state,
            overlay::craft_overlay_toggle,
            overlay::craft_overlay_set_open,
            overlay::craft_overlay_update_config,
            overlay::craft_overlay_reset_bounds,
            overlay::craft_overlay_focus_main,
            pob2_bridge::pob2_status,
            pob2_bridge::pob2_call,
            updater::confirm_windows_update_started,
            updater::check_app_update,
            updater::download_and_install_update
        ])
        .build(tauri::generate_context!())
        .expect("error while running Wraeclast Ledger")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                overlay::shutdown_overlay(app);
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

        let (lines, offset) = read_tail_lines(&path, original.len() as u64, 25);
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

        // 3-hop pobb.in redirect chain matches server/index.mjs (previous() includes initial URL).
        assert!(super::pobb_redirect_allows(1, "https://pobb.in/hop1/raw"));
        assert!(super::pobb_redirect_allows(2, "https://pobb.in/hop2/raw"));
        assert!(super::pobb_redirect_allows(3, "https://pobb.in/hop3/raw"));
        assert!(!super::pobb_redirect_allows(4, "https://pobb.in/hop4/raw"));
        assert!(!super::pobb_redirect_allows(
            1,
            "https://evil.example.com/raw"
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
        assert_eq!(
            guide_url(
                "https://mobalytics.gg/ko/poe-2/builds/waggle-impale-daggers-infiltrator?weaponSet=set1&ws-ngf5-f7d82102-7e77-4a44-ad24-33b67e8ae7bf=activeVariantId%2Cdefault-variant"
            )
            .unwrap()
            .as_str(),
            "https://mobalytics.gg/ko/poe-2/builds/waggle-impale-daggers-infiltrator"
        );
        assert_eq!(
            guide_url("mobalytics.gg/ko/poe-2/builds/test")
                .unwrap()
                .as_str(),
            "https://mobalytics.gg/ko/poe-2/builds/test"
        );
        assert_eq!(
            guide_url("https://poe.ninja/poe2/builds/conquerors/character/test")
                .unwrap()
                .as_str(),
            "https://poe.ninja/poe2/builds/conquerors/character/test"
        );
        assert_eq!(
            guide_url("https://poe2.ninja/builds/conquerors")
                .unwrap()
                .as_str(),
            "https://poe2.ninja/builds/conquerors"
        );
        assert_eq!(
            guide_url("https://poe2db.tw/kr/Spark").unwrap().as_str(),
            "https://poe2db.tw/kr/Spark"
        );
        assert_eq!(
            guide_url("https://poe2db.tw/KR/%EB%B2%88%EA%B0%9C")
                .unwrap()
                .as_str(),
            "https://poe2db.tw/KR/%EB%B2%88%EA%B0%9C"
        );
        assert_eq!(
            guide_url("https://mobalytics.gg/pt-BR/poe-2/builds/spark")
                .unwrap()
                .as_str(),
            "https://mobalytics.gg/pt-BR/poe-2/builds/spark"
        );
        assert_eq!(
            guide_url("https://planners.maxroll.gg/profiles/load/poe2/abc123")
                .unwrap()
                .as_str(),
            "https://planners.maxroll.gg/profiles/load/poe2/abc123"
        );
        assert_eq!(
            guide_url("https://pastebin.com/raw/AbCd1234")
                .unwrap()
                .as_str(),
            "https://pastebin.com/raw/AbCd1234"
        );
        assert_eq!(
            guide_url("https://pob.party/raw/build123")
                .unwrap()
                .as_str(),
            "https://pob.party/raw/build123"
        );
        assert_eq!(
            guide_url("https://poe-vault.com/poe2/warrior/titan-guide")
                .unwrap()
                .as_str(),
            "https://poe-vault.com/poe2/warrior/titan-guide"
        );
        assert_eq!(
            guide_url("https://www.icy-veins.com/poe-2/spark-build")
                .unwrap()
                .as_str(),
            "https://www.icy-veins.com/poe-2/spark-build"
        );
        assert_eq!(
            guide_url("https://poe2.inven.co.kr/board/poe2/6211/1234")
                .unwrap()
                .as_str(),
            "https://poe2.inven.co.kr/board/poe2/6211/1234"
        );
        assert_eq!(
            guide_url("https://raw.githubusercontent.com/user/repo/main/my.build")
                .unwrap()
                .as_str(),
            "https://raw.githubusercontent.com/user/repo/main/my.build"
        );
        assert!(guide_url("https://raw.githubusercontent.com/user/repo/main/evil.exe").is_none());
        assert!(guide_url("https://raw.githubusercontent.com/user/repo/main/data.json").is_none());
        assert_eq!(
            guide_url("https://poeplanner.com/poe2/abc123")
                .unwrap()
                .as_str(),
            "https://poeplanner.com/poe2/abc123"
        );
        assert!(guide_url("https://poeplanner.com/other").is_none());
        assert_eq!(
            guide_url("https://pathofexile2.wiki.fextralife.com/Monk+Builds")
                .unwrap()
                .as_str(),
            "https://pathofexile2.wiki.fextralife.com/Monk+Builds"
        );
        assert!(guide_url("https://pathofexile2.wiki.fextralife.com/About").is_none());
        assert_eq!(
            guide_url("https://pob.cool/poe2/AbCd1234")
                .unwrap()
                .as_str(),
            "https://pob.cool/poe2/AbCd1234"
        );
        assert!(guide_url("https://pob.cool/a/b/c").is_none());
        for v3_valid in [
            "https://pobb.in/u/Mr.Waggle/AbCd1234/raw",
            "https://app.mobalytics.gg/poe-2/builds/spark",
            "https://poe2.poedb.tw/kr/Spark",
            "https://www.inven.co.kr/board/poe2/6255/1234",
            "https://m.inven.co.kr/board/poe2/6255/1234",
            "https://poe2db.tw/us/Atziri's_Disdain",
            "https://raw.githubusercontent.com/user/repo/main/my.xml",
        ] {
            assert_eq!(guide_url(v3_valid).unwrap().as_str(), v3_valid);
        }
        assert_eq!(
            super::canonical_mobalytics_fallback(
                &guide_url(
                    "https://mobalytics.gg/ko/poe-2/builds/waggle-impale-daggers-infiltrator"
                )
                .unwrap()
            )
            .unwrap()
            .as_str(),
            "https://mobalytics.gg/poe-2/builds/waggle-impale-daggers-infiltrator"
        );
        assert_eq!(
            super::canonical_mobalytics_fallback(
                &guide_url("https://app.mobalytics.gg/ko/poe-2/builds/spark").unwrap()
            )
            .unwrap()
            .as_str(),
            "https://app.mobalytics.gg/poe-2/builds/spark"
        );
        // v4: GitHub Gist rewrite & typed raw file allowlist + poe2wiki + maxroll api/pob
        let gist_id = "0123456789abcdef0123456789abcdef";
        assert_eq!(
            guide_url(&format!("https://gist.github.com/waggle/{gist_id}"))
                .unwrap()
                .as_str(),
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw")
        );
        assert_eq!(
            guide_url(&format!(
                "https://gist.githubusercontent.com/waggle/{gist_id}/raw"
            ))
            .unwrap()
            .as_str(),
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw")
        );
        assert_eq!(
            guide_url(&format!(
                "https://gist.githubusercontent.com/waggle/{gist_id}/raw/rev1/char.build"
            ))
            .unwrap()
            .as_str(),
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw/rev1/char.build")
        );
        assert_eq!(
            guide_url("https://www.poe2wiki.net/wiki/Spirit")
                .unwrap()
                .as_str(),
            "https://www.poe2wiki.net/wiki/Spirit"
        );
        assert_eq!(
            guide_url("https://maxroll.gg/poe2/api/pob/abc12345")
                .unwrap()
                .as_str(),
            "https://maxroll.gg/poe2/api/pob/abc12345"
        );
        assert_eq!(
            guide_url("https://rentry.co/poe2spark").unwrap().as_str(),
            "https://rentry.co/poe2spark/raw"
        );
        assert_eq!(
            guide_url("https://pob.gg/abc12345").unwrap().as_str(),
            "https://pob.gg/abc12345"
        );
        assert_eq!(
            guide_url("https://pob.gg/abc12345/raw").unwrap().as_str(),
            "https://pob.gg/abc12345/raw"
        );
        assert_eq!(
            guide_url("https://pobb.in/AbCd1234").unwrap().as_str(),
            "https://pobb.in/AbCd1234/raw"
        );
        assert_eq!(
            guide_url("https://poe.kakaogames.com/forum/view-thread/12345")
                .unwrap()
                .as_str(),
            "https://poe.kakaogames.com/forum/view-thread/12345"
        );
        assert_eq!(
            guide_url("https://poe2build.com/builds/spark")
                .unwrap()
                .as_str(),
            "https://poe2build.com/builds/spark"
        );
        assert_eq!(
            guide_url("https://poe2.app/builds/spark").unwrap().as_str(),
            "https://poe2.app/builds/spark"
        );
        // v6: www. stripping, case-insensitive HTTPS://, 3-char PoB IDs, Gist raw .txt, official community posts
        assert_eq!(
            guide_url("HTTPS://maxroll.gg/poe2/build-guides/spark")
                .unwrap()
                .as_str(),
            "https://maxroll.gg/poe2/build-guides/spark"
        );
        assert_eq!(
            guide_url("https://www.poe2.poedb.tw/kr/Spark")
                .unwrap()
                .as_str(),
            "https://www.poe2.poedb.tw/kr/Spark"
        );
        assert_eq!(
            guide_url(&format!("https://www.gist.github.com/waggle/{gist_id}"))
                .unwrap()
                .as_str(),
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw")
        );
        assert_eq!(
            guide_url("https://www.app.mobalytics.gg/poe-2/builds/spark")
                .unwrap()
                .as_str(),
            "https://www.app.mobalytics.gg/poe-2/builds/spark"
        );
        assert_eq!(
            guide_url("https://www.planners.maxroll.gg/profiles/load/poe2/abc123")
                .unwrap()
                .as_str(),
            "https://www.planners.maxroll.gg/profiles/load/poe2/abc123"
        );
        assert_eq!(
            guide_url("https://poe.ninja/poe2/pob/abc")
                .unwrap()
                .as_str(),
            "https://poe.ninja/poe2/pob/abc"
        );
        assert_eq!(
            guide_url("https://pob.gg/abc").unwrap().as_str(),
            "https://pob.gg/abc"
        );
        assert_eq!(
            guide_url("https://pathofexile2.com/community/post/1420")
                .unwrap()
                .as_str(),
            "https://pathofexile2.com/community/post/1420"
        );
        assert_eq!(
            guide_url(&format!(
                "https://gist.githubusercontent.com/waggle/{gist_id}/raw/rev1/gistfile1.txt"
            ))
            .unwrap()
            .as_str(),
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw/rev1/gistfile1.txt")
        );
        for invalid in [
            "http://maxroll.gg/poe2/test",
            "HTTP://maxroll.gg/poe2/test",
            "https://maxroll.gg/poe/test",
            "https://maxroll.gg:8443/poe2/test",
            "https://maxroll.gg@example.org/poe2/test",
            "https://mobalytics.gg.evil.example/poe-2/test",
            "https://maxroll.gg/poe2/../other",
            "https://maxroll.gg/poe2/%2e%2e/other",
            "https://maxroll.gg/poe2/",
            "https://maxroll.gg/poe2/x%2fy",
            "https://maxroll.gg/poe2/foo\\bar",
            "https://poe2.ninja/api/internal",
            "https://poe2db.tw/admin/status",
            "https://gist.githubusercontent.com/user/id/raw/file.txt",
            &format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw/evil.exe"),
            &format!("https://gist.github.com/-baduser/{gist_id}"),
            &format!("https://gist.githubusercontent.com/-baduser/{gist_id}/raw"),
            "https://gist.github.com/waggle/not-a-hex-gist-id",
            "https://pathofexile2.com/community/post/not-digits",
            "https://m.inven.co.kr/board/poe2/6211",
        ] {
            assert!(guide_url(invalid).is_none(), "{invalid}");
        }
        assert_eq!(
            super::decode_response_bytes(&[0xFF, 0xFE, b'A', 0x00, b'B', 0x00], None),
            "AB"
        );
        assert_eq!(
            super::decode_response_bytes(&[0xFF, 0xFE, b'A', 0x00, 0x42], None),
            "A\u{FFFD}"
        );
        assert_eq!(
            super::decode_response_bytes(&[0xFE, 0xFF, 0x00, b'A', 0x00, b'B'], None),
            "AB"
        );
        assert_eq!(
            super::decode_response_bytes(&[0xEF, 0xBB, 0xBF, b'O', b'K'], None),
            "OK"
        );
        // EUC-KR ("가나다") via Content-Type charset and via BOM-less UTF-8 fallback
        let euc_kr_korean = [0xB0, 0xA1, 0xB3, 0xAA, 0xB4, 0xD9];
        assert_eq!(
            super::decode_response_bytes(&euc_kr_korean, Some("text/html; charset=euc-kr")),
            "가나다"
        );
        assert_eq!(super::decode_response_bytes(&euc_kr_korean, None), "가나다");
        // v8: Gist .md/.json/extensionless raw redirects, localized PoE forums, Inven board index rejection,
        // GitHub release downloads, Daum forum migration, charset= with spaces & non-ASCII safety, and URL punctuation.
        for v8_valid in [
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw/0123456789abcdef/guide.md"),
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw/0123456789abcdef/build.json"),
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw/0123456789abcdef/spark"),
            "https://m.poe2.inven.co.kr/board/poe2/6255/1234".to_string(),
            "https://webzine.inven.co.kr/board/poe2/6255/1234".to_string(),
            "https://m.webzine.inven.co.kr/board/poe2/6255/1234".to_string(),
            "https://kr.pathofexile.com/forum/view-thread/3612345".to_string(),
            "https://jp.pathofexile.com/forum/view-thread/3612345".to_string(),
            "https://github.com/NeverSinkDev/Filter/releases/download/v1.0/strict.filter".to_string(),
            "https://github.com/user/repo/releases/download/v1.0/spark.build".to_string(),
            "https://poe2.app/planner/spark-1-0".to_string(),
            "https://poe2.ninja/poe2/builds/conquerors".to_string(),
            "https://pobarchives.com/poe2/spark".to_string(),
            "https://poe2wiki.net/wiki/Cast_on_Crit!@&;test".to_string(),
        ] {
            assert_eq!(guide_url(&v8_valid).unwrap().as_str(), v8_valid);
        }
        assert_eq!(
            guide_url("https://poe.game.daum.net/forum/view-thread/12345")
                .unwrap()
                .as_str(),
            "https://poe.kakaogames.com/forum/view-thread/12345"
        );
        for v8_invalid in [
            "https://poe2.inven.co.kr/board/poe2/6255".to_string(),
            "https://m.poe2.inven.co.kr/board/poe2/6255".to_string(),
            "https://webzine.inven.co.kr/board/poe2/6255".to_string(),
            "https://github.com/user/repo/releases/download/v1.0/malware.exe".to_string(),
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw/0123456789abcdef/archive.zip"),
            format!("https://gist.githubusercontent.com/waggle/{gist_id}/raw/0123456789abcdef/photo.png"),
        ] {
            assert!(guide_url(&v8_invalid).is_none(), "{v8_invalid}");
        }
        // Safe charset parsing with spaces around `=` and non-ASCII header parameter (no UTF-8 slice panic)
        assert_eq!(
            super::extract_charset_label(Some("text/html; 한글=값; charset = euc-kr")),
            Some("euc-kr")
        );
        // Declared UTF-8 with 1 stray invalid byte stays UTF-8 instead of turning Korean UTF-8 into EUC-KR mojibake
        let mut mostly_utf8 = "스톰위버 번개 빌드 가이드입니다.".as_bytes().to_vec();
        mostly_utf8.push(0xFF);
        let decoded_utf8 =
            super::decode_response_bytes(&mostly_utf8, Some("text/html; charset=utf-8"));
        assert!(decoded_utf8.starts_with("스톰위버 번개 빌드 가이드입니다."));

        assert!(super::pick_existing_dir([std::path::PathBuf::from(
            "/nonexistent-poe2-dir-check"
        )])
        .is_none());
    }
}
