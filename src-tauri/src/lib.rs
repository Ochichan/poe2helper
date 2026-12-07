use serde::Serialize;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, LogicalSize, Size, State, WebviewWindow};

struct AppState {
    log_stop: Mutex<Option<Arc<AtomicBool>>>,
    clip_stop: Mutex<Option<Arc<AtomicBool>>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            log_stop: Mutex::new(None),
            clip_stop: Mutex::new(None),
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
        return Err(format!("Client.txt file not found: {path}"));
    }

    // Stop any previous watcher
    if let Ok(mut guard) = state.log_stop.lock() {
        if let Some(flag) = guard.take() {
            flag.store(true, Ordering::SeqCst);
        }
        let stop_flag = Arc::new(AtomicBool::new(false));
        *guard = Some(stop_flag.clone());

        // Emit recent tail context so initial zone is synced immediately
        for line in read_tail_lines(&target, 25) {
            let _ = app.emit("client-log-line", line);
        }

        let watch_path = target.clone();
        let app_handle = app.clone();
        thread::spawn(move || {
            let mut offset = std::fs::metadata(&watch_path).map(|m| m.len()).unwrap_or(0);
            while !stop_flag.load(Ordering::SeqCst) {
                if let Ok(meta) = std::fs::metadata(&watch_path) {
                    let len = meta.len();
                    if len < offset {
                        // Log rotated or truncated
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
                thread::sleep(Duration::from_millis(400));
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

fn looks_like_poe2_item(text: &str) -> bool {
    let head = text.trim_start();
    (head.starts_with("Item Class:") || head.starts_with("아이템 종류:"))
        && text.contains("--------")
}

#[tauri::command]
fn set_clipboard_watcher(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    if let Ok(mut guard) = state.clip_stop.lock() {
        if let Some(flag) = guard.take() {
            flag.store(true, Ordering::SeqCst);
        }
        if !enabled {
            return Ok(false);
        }
        let stop_flag = Arc::new(AtomicBool::new(false));
        *guard = Some(stop_flag.clone());

        let app_handle = app.clone();
        thread::spawn(move || {
            let mut last_seen = String::new();
            if let Ok(mut clip) = arboard::Clipboard::new() {
                if let Ok(initial) = clip.get_text() {
                    last_seen = initial;
                }
            }
            while !stop_flag.load(Ordering::SeqCst) {
                if let Ok(mut clip) = arboard::Clipboard::new() {
                    if let Ok(text) = clip.get_text() {
                        if text != last_seen {
                            last_seen = text.clone();
                            if looks_like_poe2_item(&text) {
                                let _ = app_handle.emit("clipboard-item", text);
                            }
                        }
                    }
                }
                thread::sleep(Duration::from_millis(450));
            }
        });
    }
    Ok(true)
}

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
        || url.starts_with("https://poe.game.daum.net/api/trade2/");
    if !allowed {
        return Err("Only official PoE 2 Trade API endpoints are permitted.".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("WraeclastLedger/0.1.0 (https://github.com/Ochichan/poe2helper)")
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
            start_log_watcher,
            stop_log_watcher,
            set_clipboard_watcher,
            read_clipboard_text,
            write_clipboard_text,
            set_compact_hud,
            fetch_trade_api
        ])
        .run(tauri::generate_context!())
        .expect("error while running Wraeclast Ledger");
}
