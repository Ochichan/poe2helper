use serde::Serialize;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, LogicalSize, Size, State, WebviewWindow};

struct AppState {
    log_stop: Mutex<Option<Arc<AtomicBool>>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            log_stop: Mutex::new(None),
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
        if let Ok(home) = std::env::var("HOME") {
            paths.push(PathBuf::from(format!(
                "{home}/Library/Application Support/Steam/steamapps/common/Path of Exile 2/logs/Client.txt"
            )));
            paths.push(PathBuf::from(format!(
                "{home}/Library/Application Support/Path of Exile 2/logs/Client.txt"
            )));
        }
    }
    paths
}

#[tauri::command]
fn detect_client_log() -> Option<String> {
    candidate_log_paths()
        .into_iter()
        .find(|p| p.exists() && p.is_file())
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn detect_build_planner_dir() -> Option<String> {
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
            candidates.push(PathBuf::from(format!(
                "{home}/Documents/My Games/Path of Exile 2/BuildPlanner"
            )));
        }
    }
    if let Some(found) = candidates.iter().find(|p| p.exists() && p.is_dir()) {
        return Some(found.to_string_lossy().to_string());
    }
    candidates.into_iter().next().map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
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

#[tauri::command]
fn read_build_file(path: String) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if target.extension().and_then(|e| e.to_str()) != Some("build") {
        return Err("Only official PoE 2 .build files may be read.".to_string());
    }
    fs::read_to_string(&target).map_err(|e| e.to_string())
}

#[tauri::command]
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

fn read_tail_lines(path: &Path, max_lines: usize) -> Vec<String> {
    let Ok(file) = File::open(path) else {
        return Vec::new();
    };
    let reader = BufReader::new(file);
    let mut ring: Vec<String> = Vec::new();
    for line in reader.lines().map_while(Result::ok) {
        if !line.trim().is_empty() {
            ring.push(line);
            if ring.len() > max_lines {
                ring.remove(0);
            }
        }
    }
    ring
}

#[tauri::command]
fn start_log_watcher(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if !target.exists() || !target.is_file() {
        return Err(format!("Client.txt 파일을 찾을 수 없습니다: {path}"));
    }

    if let Ok(mut guard) = state.log_stop.lock() {
        if let Some(flag) = guard.take() {
            flag.store(true, Ordering::SeqCst);
        }
        let stop_flag = Arc::new(AtomicBool::new(false));
        *guard = Some(stop_flag.clone());

        for line in read_tail_lines(&target, 25) {
            let _ = app.emit("client-log-line", line);
        }

        let watch_path = target.clone();
        let app_handle = app.clone();
        thread::spawn(move || {
            let mut offset = fs::metadata(&watch_path).map(|m| m.len()).unwrap_or(0);
            while !stop_flag.load(Ordering::SeqCst) {
                if let Ok(meta) = fs::metadata(&watch_path) {
                    let len = meta.len();
                    if len < offset {
                        offset = 0;
                    }
                    if len > offset {
                        if let Ok(mut file) = File::open(&watch_path) {
                            if file.seek(SeekFrom::Start(offset)).is_ok() {
                                let mut reader = BufReader::new(file);
                                let mut line = String::new();
                                while let Ok(bytes) = reader.read_line(&mut line) {
                                    if bytes == 0 {
                                        break;
                                    }
                                    offset += bytes as u64;
                                    let trimmed = line.trim_end_matches(&['\r', '\n'][..]).to_string();
                                    if !trimmed.is_empty() {
                                        let _ = app_handle.emit("client-log-line", trimmed);
                                    }
                                    line.clear();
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
fn set_compact_hud(window: WebviewWindow, enabled: bool) -> Result<bool, String> {
    window
        .set_always_on_top(enabled)
        .map_err(|e| e.to_string())?;
    if enabled {
        window
            .set_size(Size::Logical(LogicalSize::new(980.0, 96.0)))
            .map_err(|e| e.to_string())?;
    } else {
        window
            .set_size(Size::Logical(LogicalSize::new(1380.0, 860.0)))
            .map_err(|e| e.to_string())?;
    }
    Ok(enabled)
}

#[tauri::command]
async fn fetch_trade_api(
    url: String,
    method: String,
    body: Option<String>,
) -> Result<TradeApiResponse, String> {
    let allowed = url.starts_with("https://www.pathofexile.com/api/trade2/")
        || url.starts_with("https://poe.game.daum.net/api/trade2/")
        || url.starts_with("https://poe2scout.com/api/");
    if !allowed {
        return Err("Only official PoE 2 Trade or public market endpoints are permitted.".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("WraeclastLedger/2.0.0 (https://github.com/Ochichan/poe2helper)")
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = match method.to_uppercase().as_str() {
        "POST" => client.post(&url),
        _ => client.get(&url),
    };
    req = req.header("Accept", "application/json");
    if let Some(payload) = body {
        req = req
            .header("Content-Type", "application/json")
            .body(payload);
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
    let body_text = resp.text().await.map_err(|e| e.to_string())?;
    Ok(TradeApiResponse {
        status,
        body: body_text,
        headers,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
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
            fetch_trade_api
        ])
        .run(tauri::generate_context!())
        .expect("error while running Wraeclast Ledger");
}
