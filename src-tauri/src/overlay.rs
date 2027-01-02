//! Native transparent click-through Craft Guide overlay window and opt-in global shortcuts.
//!
//! GGG ToS 3.30.0 invariants:
//! - Window presentation and focus/visibility control ONLY.
//! - Global shortcuts are opt-in (default OFF) and ONLY toggle overlay visibility or click-through.
//! - Zero clipboard reads, zero Trade2/network calls, zero screen capture/OCR, zero process memory
//!   access, and zero input injection to the game.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
#[cfg(not(target_os = "macos"))]
use tauri::WebviewWindowBuilder;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Position, Size, State, WebviewUrl,
    WebviewWindow, WindowEvent,
};
#[cfg(target_os = "macos")]
use tauri::{LogicalPosition, WebviewBuilder, WindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const OVERLAY_WINDOW_LABEL: &str = "craft-overlay";
pub const OVERLAY_STATE_EVENT: &str = "craft-overlay-state";
pub const OVERLAY_MAIN_ACTION_EVENT: &str = "craft-overlay-main-action";

pub const DEFAULT_TOGGLE_SHORTCUT: &str = "Ctrl+Shift+G";
pub const DEFAULT_CLICK_THROUGH_SHORTCUT: &str = "Ctrl+Shift+X";

pub const MIN_OVERLAY_WIDTH: f64 = 380.0;
pub const MAX_OVERLAY_WIDTH: f64 = 1280.0;
pub const DEFAULT_OVERLAY_WIDTH: f64 = 1040.0;

pub const MIN_OVERLAY_HEIGHT: f64 = 360.0;
pub const MAX_OVERLAY_HEIGHT: f64 = 1200.0;
pub const DEFAULT_OVERLAY_HEIGHT: f64 = 680.0;

pub const MIN_OVERLAY_OPACITY: f64 = 0.35;
pub const MAX_OVERLAY_OPACITY: f64 = 1.0;
pub const DEFAULT_OVERLAY_OPACITY: f64 = 0.94;

const CONFIG_FILE_NAME: &str = "craft-overlay.json";
const BOUNDS_SAVE_DEBOUNCE: Duration = Duration::from_millis(350);
const PHYSICAL_COORD_SPACE_VERSION: u8 = 2;
const SHORTCUT_DEFAULTS_VERSION: u8 = 2;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CraftOverlayConfig {
    #[serde(default)]
    pub click_through: bool,
    #[serde(default = "default_opacity")]
    pub opacity: f64,
    #[serde(default = "default_pinned_all_spaces")]
    pub pinned_all_spaces: bool,
    #[serde(default = "default_width")]
    pub width: f64,
    #[serde(default = "default_height")]
    pub height: f64,
    #[serde(default)]
    pub x: Option<i32>,
    #[serde(default)]
    pub y: Option<i32>,
    /// Coordinate-space version for `x`/`y` (v2 = physical pixels; older unversioned configs stored logical pixels).
    #[serde(default)]
    pub coord_space_version: u8,
    #[serde(default)]
    pub global_shortcuts_enabled: bool,
    #[serde(default = "default_toggle_shortcut")]
    pub toggle_shortcut: String,
    #[serde(default = "default_click_through_shortcut")]
    pub click_through_shortcut: String,
    /// Shortcut defaults schema version (v2 migrated untouched legacy Alt+Shift+G/X defaults to
    /// Alt-free Ctrl+Shift+G/X so PoE 2 never misses an Alt key-up and triggers Alt+Enter fullscreen).
    #[serde(default)]
    pub shortcut_defaults_version: u8,
}

fn default_opacity() -> f64 {
    DEFAULT_OVERLAY_OPACITY
}

fn default_pinned_all_spaces() -> bool {
    true
}

fn default_width() -> f64 {
    DEFAULT_OVERLAY_WIDTH
}

fn default_height() -> f64 {
    DEFAULT_OVERLAY_HEIGHT
}

fn default_toggle_shortcut() -> String {
    DEFAULT_TOGGLE_SHORTCUT.to_string()
}

fn default_click_through_shortcut() -> String {
    DEFAULT_CLICK_THROUGH_SHORTCUT.to_string()
}

impl Default for CraftOverlayConfig {
    fn default() -> Self {
        Self {
            click_through: false,
            opacity: DEFAULT_OVERLAY_OPACITY,
            pinned_all_spaces: true,
            width: DEFAULT_OVERLAY_WIDTH,
            height: DEFAULT_OVERLAY_HEIGHT,
            x: None,
            y: None,
            coord_space_version: PHYSICAL_COORD_SPACE_VERSION,
            global_shortcuts_enabled: false,
            toggle_shortcut: DEFAULT_TOGGLE_SHORTCUT.to_string(),
            click_through_shortcut: DEFAULT_CLICK_THROUGH_SHORTCUT.to_string(),
            shortcut_defaults_version: SHORTCUT_DEFAULTS_VERSION,
        }
    }
}

impl CraftOverlayConfig {
    pub fn sanitized(mut self) -> Self {
        self.opacity = if self.opacity.is_finite() {
            self.opacity.clamp(MIN_OVERLAY_OPACITY, MAX_OVERLAY_OPACITY)
        } else {
            DEFAULT_OVERLAY_OPACITY
        };
        self.width = if self.width.is_finite() {
            self.width.clamp(MIN_OVERLAY_WIDTH, MAX_OVERLAY_WIDTH)
        } else {
            DEFAULT_OVERLAY_WIDTH
        };
        self.height = if self.height.is_finite() {
            self.height.clamp(MIN_OVERLAY_HEIGHT, MAX_OVERLAY_HEIGHT)
        } else {
            DEFAULT_OVERLAY_HEIGHT
        };
        if validate_global_shortcut_combo(&self.toggle_shortcut).is_err() {
            self.toggle_shortcut = DEFAULT_TOGGLE_SHORTCUT.to_string();
        }
        if validate_global_shortcut_combo(&self.click_through_shortcut).is_err() {
            self.click_through_shortcut = DEFAULT_CLICK_THROUGH_SHORTCUT.to_string();
        }
        if canonical_shortcut_key(&self.toggle_shortcut)
            == canonical_shortcut_key(&self.click_through_shortcut)
        {
            self.toggle_shortcut = DEFAULT_TOGGLE_SHORTCUT.to_string();
            self.click_through_shortcut = DEFAULT_CLICK_THROUGH_SHORTCUT.to_string();
        }
        if self.shortcut_defaults_version < SHORTCUT_DEFAULTS_VERSION {
            // Migrate untouched legacy v1 defaults (Alt+Shift+G / Alt+Shift+X) once to Alt-free
            // Ctrl+Shift+G / Ctrl+Shift+X; preserve any explicit custom user bindings intact.
            if canonical_shortcut_key(&self.toggle_shortcut).as_deref() == Some("Alt+Shift+G")
                && canonical_shortcut_key(&self.click_through_shortcut).as_deref()
                    == Some("Alt+Shift+X")
            {
                self.toggle_shortcut = DEFAULT_TOGGLE_SHORTCUT.to_string();
                self.click_through_shortcut = DEFAULT_CLICK_THROUGH_SHORTCUT.to_string();
            }
            self.shortcut_defaults_version = SHORTCUT_DEFAULTS_VERSION;
        }
        if self.coord_space_version < PHYSICAL_COORD_SPACE_VERSION {
            // Legacy configs saved logical pixels; discard saved (x, y) once on upgrade so scaled
            // displays re-anchor cleanly onto the visible work area in physical pixels.
            self.x = None;
            self.y = None;
            self.coord_space_version = PHYSICAL_COORD_SPACE_VERSION;
        }
        self
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CraftOverlayUpdate {
    pub click_through: Option<bool>,
    pub opacity: Option<f64>,
    pub pinned_all_spaces: Option<bool>,
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub global_shortcuts_enabled: Option<bool>,
    pub toggle_shortcut: Option<String>,
    pub click_through_shortcut: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CraftOverlayStatus {
    pub open: bool,
    pub visible: bool,
    pub click_through: bool,
    pub opacity: f64,
    pub pinned_all_spaces: bool,
    pub width: f64,
    pub height: f64,
    pub global_shortcuts_enabled: bool,
    pub toggle_shortcut: String,
    pub click_through_shortcut: String,
    pub shortcut_error: Option<String>,
    pub platform: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CraftOverlayMainActionPayload {
    pub action: String,
    pub prompt: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorRect {
    /// Physical work-area origin X on the virtual desktop.
    pub x: i32,
    /// Physical work-area origin Y on the virtual desktop.
    pub y: i32,
    /// Physical work-area width.
    pub width: i32,
    /// Physical work-area height.
    pub height: i32,
    /// Monitor DPI scale factor (>= 0.5).
    pub scale_factor: f64,
}

struct OverlayInner {
    config: CraftOverlayConfig,
    shortcut_error: Option<String>,
    bounds_save_gen: u64,
    bounds_dirty: bool,
}

pub struct CraftOverlayState {
    inner: Mutex<OverlayInner>,
    /// Serializes overlay window creation, visibility, click-through, and bounds/config transitions
    /// so overlapping global shortcut presses and async Tauri commands never apply stale state out of order.
    window_op_lock: Mutex<()>,
    /// Serializes disk persistence so concurrent bounds/config updates always write the newest snapshot.
    persist_lock: Mutex<()>,
}

impl Default for CraftOverlayState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(OverlayInner {
                config: CraftOverlayConfig::default(),
                shortcut_error: None,
                bounds_save_gen: 0,
                bounds_dirty: false,
            }),
            window_op_lock: Mutex::new(()),
            persist_lock: Mutex::new(()),
        }
    }
}

pub const fn current_platform_name() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
}

/// Normalize modifier aliases so Windows (`Ctrl`/`Alt`) and macOS (`Cmd`/`Option`) combos parse consistently.
fn normalize_shortcut_tokens(raw: &str) -> Result<(Vec<&'static str>, String), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err("단축키 조합이 비어 있거나 너무 깁니다.".to_string());
    }
    let parts: Vec<&str> = trimmed
        .split('+')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect();
    if parts.len() < 3 {
        return Err(
            "게임 조작 및 복사/붙여넣기와 겹치지 않도록 보조키 2개 이상(예: Ctrl+Shift+G, Ctrl+Shift+F8)을 포함해야 합니다."
                .to_string(),
        );
    }

    let mut has_ctrl = false;
    let mut has_alt = false;
    let mut has_shift = false;
    let mut has_super = false;
    let mut key_token: Option<String> = None;

    for part in parts {
        let upper = part.to_ascii_uppercase();
        match upper.as_str() {
            "CTRL" | "CONTROL" => has_ctrl = true,
            "ALT" | "OPTION" => has_alt = true,
            "SHIFT" => has_shift = true,
            "CMD" | "COMMAND" | "META" | "SUPER" | "WIN" => has_super = true,
            _ => {
                if key_token.is_some() {
                    return Err(format!(
                        "단축키에는 일반 키를 하나만 지정할 수 있습니다: {trimmed}"
                    ));
                }
                let normalized_key = normalize_key_name(&upper).ok_or_else(|| {
                    format!(
                        "지원하지 않는 키입니다({part}). 영문 A~Z, 숫자 0~9, F1~F12 중 하나를 지정하세요."
                    )
                })?;
                key_token = Some(normalized_key);
            }
        }
    }

    let key = key_token.ok_or_else(|| {
        "보조키 외에 영문(A~Z), 숫자(0~9), 또는 기능키(F1~F12)를 지정하세요.".to_string()
    })?;

    let mut mods = Vec::new();
    if has_ctrl {
        mods.push("Ctrl");
    }
    if has_alt {
        mods.push("Alt");
    }
    if has_shift {
        mods.push("Shift");
    }
    if has_super {
        mods.push("Super");
    }

    if mods.len() < 2 {
        return Err(
            "게임 조작 및 OS 기본 단축키 보호를 위해 서로 다른 보조키를 2개 이상 조합하세요."
                .to_string(),
        );
    }

    Ok((mods, key))
}

fn normalize_key_name(upper: &str) -> Option<String> {
    let bytes = upper.as_bytes();
    if bytes.len() == 1 && (bytes[0].is_ascii_uppercase() || bytes[0].is_ascii_digit()) {
        return Some(upper.to_string());
    }
    if let Some(rest) = upper.strip_prefix('F') {
        if let Ok(num) = rest.parse::<u8>() {
            if (1..=12).contains(&num) {
                return Some(format!("F{num}"));
            }
        }
    }
    None
}

fn canonical_shortcut_key(raw: &str) -> Option<String> {
    normalize_shortcut_tokens(raw)
        .ok()
        .map(|(mods, key)| format!("{}+{key}", mods.join("+")))
}

/// Validates and parses a safe 2+ modifier global shortcut combo into a display string and Tauri `Shortcut`.
pub fn validate_global_shortcut_combo(raw: &str) -> Result<(String, Shortcut), String> {
    let (mods, key) = normalize_shortcut_tokens(raw)?;
    let display_mods: Vec<&str> = mods
        .iter()
        .map(|&m| {
            if m == "Super" && cfg!(target_os = "macos") {
                "Cmd"
            } else {
                m
            }
        })
        .collect();
    let display = format!("{}+{key}", display_mods.join("+"));
    let parse_str = format!("{}+{key}", mods.join("+"));
    let shortcut = parse_str
        .parse::<Shortcut>()
        .map_err(|err| format!("단축키 '{display}'을(를) 해석할 수 없습니다: {err}"))?;
    Ok((display, shortcut))
}

/// Computes a safe physical (x, y) position within available monitor work areas.
/// If saved coordinates are missing or fall off-screen (e.g. disconnected second monitor or
/// Windows minimized `-32000` sentinel), snaps neatly inside the primary monitor's work area
/// along the right edge so PoE 2's center view and the taskbar stay unobstructed.
pub fn clamp_bounds_to_monitors(
    saved: Option<(i32, i32)>,
    width_logical: f64,
    height_logical: f64,
    monitors: &[MonitorRect],
) -> Option<(i32, i32)> {
    let primary = *monitors.first()?;

    if let Some((sx, sy)) = saved {
        // Ignore OS sentinel minimized coordinates (e.g. Windows -32000).
        if sx > -16_000 && sy > -16_000 {
            let visible_on_any = monitors.iter().any(|m| {
                let scale = m.scale_factor.max(0.5);
                let w = (width_logical * scale).round() as i32;
                let h = (height_logical * scale).round() as i32;
                let min_overlap_x = (120.0 * scale).round() as i32;
                let min_overlap_y = (80.0 * scale).round() as i32;
                let overlap_x = (sx + w).min(m.x + m.width) - sx.max(m.x);
                let overlap_y = (sy + h).min(m.y + m.height) - sy.max(m.y);
                overlap_x >= min_overlap_x && overlap_y >= min_overlap_y
            });
            if visible_on_any {
                return Some((sx, sy));
            }
        }
    }

    let scale = primary.scale_factor.max(0.5);
    let w = (width_logical * scale).round() as i32;
    let h = (height_logical * scale).round() as i32;
    let margin_x = (24.0 * scale).round() as i32;
    let margin_y = (40.0 * scale).round() as i32;
    let max_x = primary.x + (primary.width - w - margin_x).max(0);
    let max_y = primary.y + (primary.height - h - margin_y).max(0);
    let default_x = max_x.max(primary.x);
    let default_y = (primary.y + margin_y).min(max_y).max(primary.y);
    Some((default_x, default_y))
}

fn config_file_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(CONFIG_FILE_NAME))
}

fn load_config_from_path_with_migration(path: &Path) -> (CraftOverlayConfig, bool) {
    let Some(raw) = fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<CraftOverlayConfig>(&text).ok())
    else {
        return (CraftOverlayConfig::default(), false);
    };
    let clean = raw.clone().sanitized();
    let migrated = clean != raw;
    (clean, migrated)
}

#[cfg(test)]
fn load_config_from_path(path: &Path) -> CraftOverlayConfig {
    load_config_from_path_with_migration(path).0
}

fn save_config_to_path(path: &Path, config: &CraftOverlayConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let json = serde_json::to_string_pretty(config).map_err(|err| err.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|err| err.to_string())?;
    if fs::rename(&tmp, path).is_err() {
        fs::copy(&tmp, path).map_err(|err| err.to_string())?;
        let _ = fs::remove_file(&tmp);
    }
    Ok(())
}

fn persist_latest_config(app: &AppHandle) {
    let Some(path) = config_file_path(app) else {
        return;
    };
    let state = app.state::<CraftOverlayState>();
    // Acquire `persist_lock` before briefly locking `inner` so every disk write is serialized
    // and always captures the newest in-memory configuration without blocking state mutations during I/O.
    let _io_guard = match state.persist_lock.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    let latest = {
        let mut guard = match state.inner.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        guard.bounds_dirty = false;
        guard.config.clone()
    };
    let _ = save_config_to_path(&path, &latest);
}

fn flush_dirty_bounds(app: &AppHandle) {
    let dirty = app
        .state::<CraftOverlayState>()
        .inner
        .lock()
        .map(|guard| guard.bounds_dirty)
        .unwrap_or(false);
    if dirty {
        persist_latest_config(app);
    }
}

fn collect_monitor_rects(app: &AppHandle) -> Vec<MonitorRect> {
    let mut out = Vec::new();
    if let Some(main_win) = app.get_webview_window("main") {
        if let Ok(Some(primary)) = main_win.primary_monitor() {
            out.push(monitor_to_physical_work_rect(&primary));
        }
        if let Ok(monitors) = main_win.available_monitors() {
            for monitor in monitors {
                let rect = monitor_to_physical_work_rect(&monitor);
                if !out.contains(&rect) {
                    out.push(rect);
                }
            }
        }
    }
    out
}

fn monitor_to_physical_work_rect(monitor: &tauri::Monitor) -> MonitorRect {
    let scale = monitor.scale_factor().max(0.5);
    let work = monitor.work_area();
    MonitorRect {
        x: work.position.x,
        y: work.position.y,
        width: work.size.width as i32,
        height: work.size.height as i32,
        scale_factor: scale,
    }
}

#[allow(dead_code)]
const fn effective_always_on_top(config: &CraftOverlayConfig) -> bool {
    if cfg!(target_os = "macos") {
        true
    } else {
        config.pinned_all_spaces
    }
}

#[cfg(target_os = "macos")]
mod macos_panel {
    use objc2::runtime::{AnyClass, AnyObject, Bool, NSObject};
    use objc2::{define_class, ClassType, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSFloatingWindowLevel, NSPanel, NSResponder, NSScreenSaverWindowLevel, NSWindow,
        NSWindowCollectionBehavior, NSWindowStyleMask,
    };
    use std::ffi::c_void;
    use std::sync::mpsc;
    use tauri::AppHandle;

    define_class!(
        #[unsafe(super(NSPanel, NSWindow, NSResponder, NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "WraeclastOverlayPanel"]
        pub(super) struct WraeclastOverlayPanel;

        impl WraeclastOverlayPanel {
            #[unsafe(method(canBecomeMainWindow))]
            fn can_become_main_window(&self) -> Bool {
                Bool::NO
            }

            #[unsafe(method(canBecomeKeyWindow))]
            fn can_become_key_window(&self) -> Bool {
                // Allow typing/pasting in interactive mode without activating the main app;
                // stay non-key while click-through is active.
                Bool::new(!self.ignoresMouseEvents())
            }
        }
    );

    pub(super) fn run_on_main_sync<F, R>(app: &AppHandle, f: F) -> Result<R, String>
    where
        F: FnOnce() -> R + Send + 'static,
        R: Send + 'static,
    {
        if MainThreadMarker::new().is_some() {
            return Ok(f());
        }
        let (tx, rx) = mpsc::channel();
        app.run_on_main_thread(move || {
            let _ = tx.send(f());
        })
        .map_err(|err| err.to_string())?;
        rx.recv().map_err(|err| err.to_string())
    }

    /// Promotes a bare `TaoWindow` (before attaching `WKWebView`, so zero `NSKVONotifying_*`
    /// subclasses exist yet) to `WraeclastOverlayPanel` (`NSPanel` subclass) so AppKit honors
    /// `NSWindowStyleMask::NonactivatingPanel` and lets the overlay float above native macOS
    /// Fullscreen Spaces without activating Wraeclast Ledger or forcing a Space switch.
    pub(super) fn promote_window_to_panel(raw_ptr: *mut c_void) -> bool {
        if raw_ptr.is_null() {
            return false;
        }
        if NSPanel::class().instance_size() != NSWindow::class().instance_size() {
            return false;
        }
        // SAFETY: Called synchronously on the main thread for a live TaoWindow before WKWebView attaches.
        let obj = unsafe { &*(raw_ptr as *const AnyObject) };
        let current_name = obj.class().name().to_string_lossy();
        if current_name.starts_with("NSKVONotifying_") {
            return false;
        }
        unsafe {
            AnyObject::set_class(obj, WraeclastOverlayPanel::class());
        }
        let panel = unsafe { &*(raw_ptr as *const NSPanel) };
        let mask = panel.styleMask() | NSWindowStyleMask::NonactivatingPanel;
        panel.setStyleMask(mask);
        panel.setFloatingPanel(true);
        panel.setBecomesKeyOnlyIfNeeded(false);
        panel.setWorksWhenModal(true);
        panel.setHidesOnDeactivate(false);
        panel.setCanHide(false);
        true
    }

    pub(super) fn is_subclass_of(mut cls: &AnyClass, target: &AnyClass) -> bool {
        loop {
            if std::ptr::eq(cls, target) {
                return true;
            }
            match cls.superclass() {
                Some(sup) => cls = sup,
                None => return false,
            }
        }
    }

    pub(super) fn apply_panel_flags(
        raw_ptr: *mut c_void,
        pinned_all_spaces: bool,
        click_through: bool,
        order_front: bool,
    ) {
        if raw_ptr.is_null() {
            return;
        }
        // SAFETY: Called synchronously on the main thread for a live overlay window/panel.
        let ns_window = unsafe { &*(raw_ptr as *const NSWindow) };
        let obj = unsafe { &*(raw_ptr as *const AnyObject) };
        if is_subclass_of(obj.class(), NSPanel::class()) {
            let panel = unsafe { &*(raw_ptr as *const NSPanel) };
            let mask = panel.styleMask();
            if !mask.contains(NSWindowStyleMask::NonactivatingPanel) {
                panel.setStyleMask(mask | NSWindowStyleMask::NonactivatingPanel);
            }
            panel.setFloatingPanel(true);
            panel.setWorksWhenModal(true);
        }

        // NSScreenSaverWindowLevel (1000) floats above CrossOver/Wine borderless fullscreen
        // (level 24-25), GeForce NOW, Steam, Dock, and Menu Bar. Unpinned uses NSFloatingWindowLevel.
        ns_window.setLevel(if pinned_all_spaces {
            NSScreenSaverWindowLevel
        } else {
            NSFloatingWindowLevel
        });
        ns_window.setHidesOnDeactivate(false);
        ns_window.setCanHide(false);
        ns_window.setIgnoresMouseEvents(click_through);

        // Clear mutually exclusive AppKit space/fullscreen flags before applying auxiliary
        // overlay flags so `[NSWindow setCollectionBehavior:]` never raises NSInvalidArgumentException.
        let mut behavior = ns_window.collectionBehavior();
        behavior &= !(NSWindowCollectionBehavior::MoveToActiveSpace
            | NSWindowCollectionBehavior::FullScreenPrimary
            | NSWindowCollectionBehavior::FullScreenNone);
        if pinned_all_spaces {
            behavior |= NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::IgnoresCycle;
        } else {
            behavior &= !(NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::Stationary);
        }
        ns_window.setCollectionBehavior(behavior);

        if order_front {
            // Present directly above the active game window without activating Wraeclast Ledger
            // or pulling macOS out of a native Fullscreen Space.
            ns_window.orderFrontRegardless();
        }
    }
}

#[cfg(target_os = "macos")]
fn apply_macos_overlay_flags_sync(
    app: &AppHandle,
    window: &WebviewWindow,
    config: &CraftOverlayConfig,
    order_front: bool,
) {
    let win = window.clone();
    let pinned = config.pinned_all_spaces;
    let click_through = config.click_through;
    let _ = macos_panel::run_on_main_sync(app, move || {
        if let Ok(raw_ptr) = win.ns_window() {
            macos_panel::apply_panel_flags(raw_ptr, pinned, click_through, order_front);
        }
    });
}

fn apply_window_overlay_flags(
    app: &AppHandle,
    window: &WebviewWindow,
    config: &CraftOverlayConfig,
) {
    #[cfg(target_os = "macos")]
    {
        apply_macos_overlay_flags_sync(app, window, config, false);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        let _ = window.set_always_on_top(effective_always_on_top(config));
        let _ = window.set_visible_on_all_workspaces(config.pinned_all_spaces);
        let _ = window.set_ignore_cursor_events(config.click_through);
        let _ = window.set_focusable(!config.click_through);
    }
}

fn current_status(app: &AppHandle, state: &CraftOverlayState) -> CraftOverlayStatus {
    let (config, shortcut_error) = match state.inner.lock() {
        Ok(guard) => (guard.config.clone(), guard.shortcut_error.clone()),
        Err(_) => (CraftOverlayConfig::default(), None),
    };
    let win = app.get_webview_window(OVERLAY_WINDOW_LABEL);
    let open = win.is_some();
    let visible = win
        .as_ref()
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    CraftOverlayStatus {
        open,
        visible,
        click_through: config.click_through,
        opacity: config.opacity,
        pinned_all_spaces: config.pinned_all_spaces,
        width: config.width,
        height: config.height,
        global_shortcuts_enabled: config.global_shortcuts_enabled,
        toggle_shortcut: config.toggle_shortcut,
        click_through_shortcut: config.click_through_shortcut,
        shortcut_error,
        platform: current_platform_name(),
    }
}

fn emit_status(app: &AppHandle) -> CraftOverlayStatus {
    let state = app.state::<CraftOverlayState>();
    let status = current_status(app, &state);
    let _ = app.emit(OVERLAY_STATE_EVENT, &status);
    status
}

fn ensure_overlay_window_locked(
    app: &AppHandle,
    config: &CraftOverlayConfig,
) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        apply_window_overlay_flags(app, &existing, config);
        return Ok(existing);
    }

    let monitors = collect_monitor_rects(app);
    let saved = config.x.zip(config.y);
    let placement = clamp_bounds_to_monitors(saved, config.width, config.height, &monitors);

    #[cfg(target_os = "macos")]
    let window = {
        let base_window = WindowBuilder::new(app, OVERLAY_WINDOW_LABEL)
            .title("레이클라스트 수첩 · 제작 가이드 오버레이")
            .inner_size(config.width, config.height)
            .min_inner_size(MIN_OVERLAY_WIDTH, MIN_OVERLAY_HEIGHT)
            .max_inner_size(MAX_OVERLAY_WIDTH, MAX_OVERLAY_HEIGHT)
            .decorations(false)
            .transparent(true)
            .always_on_top(false)
            .shadow(false)
            .skip_taskbar(true)
            .visible_on_all_workspaces(false)
            .resizable(true)
            .maximizable(false)
            .focused(false)
            .visible(false)
            .build()
            .map_err(|err| format!("오버레이 창을 생성하지 못했습니다: {err}"))?;

        // Promote bare TaoWindow to NSPanel BEFORE WKWebView attaches KVO observers.
        let win_for_promote = base_window.clone();
        let pinned = config.pinned_all_spaces;
        let click_through = config.click_through;
        macos_panel::run_on_main_sync(app, move || {
            if let Ok(raw_ptr) = win_for_promote.ns_window() {
                let _ = macos_panel::promote_window_to_panel(raw_ptr);
                macos_panel::apply_panel_flags(raw_ptr, pinned, click_through, false);
            }
        })?;

        let webview_builder = WebviewBuilder::new(
            OVERLAY_WINDOW_LABEL,
            WebviewUrl::App("index.html?window=craft-overlay".into()),
        )
        .transparent(true)
        .auto_resize();

        if let Err(err) = base_window.add_child(
            webview_builder,
            LogicalPosition::new(0.0, 0.0),
            LogicalSize::new(config.width, config.height),
        ) {
            let _ = base_window.destroy();
            return Err(format!("오버레이 웹뷰를 생성하지 못했습니다: {err}"));
        }

        app.get_webview_window(OVERLAY_WINDOW_LABEL)
            .ok_or_else(|| "오버레이 창 핸들을 찾지 못했습니다.".to_string())?
    };

    #[cfg(not(target_os = "macos"))]
    let window = WebviewWindowBuilder::new(
        app,
        OVERLAY_WINDOW_LABEL,
        WebviewUrl::App("index.html?window=craft-overlay".into()),
    )
    .title("레이클라스트 수첩 · 제작 가이드 오버레이")
    .inner_size(config.width, config.height)
    .min_inner_size(MIN_OVERLAY_WIDTH, MIN_OVERLAY_HEIGHT)
    .max_inner_size(MAX_OVERLAY_WIDTH, MAX_OVERLAY_HEIGHT)
    .decorations(false)
    .transparent(true)
    .always_on_top(effective_always_on_top(config))
    .shadow(false)
    .skip_taskbar(true)
    .visible_on_all_workspaces(config.pinned_all_spaces)
    .resizable(true)
    .maximizable(false)
    .focused(!config.click_through)
    .visible(false)
    .build()
    .map_err(|err| format!("오버레이 창을 생성하지 못했습니다: {err}"))?;

    if let Some((x, y)) = placement {
        let _ = window.set_position(Position::Physical(PhysicalPosition::new(x, y)));
    }

    apply_window_overlay_flags(app, &window, config);

    let app_handle = app.clone();
    let win_for_events = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            // Keep WebView warm and simply hide so global shortcut re-open is instantaneous.
            api.prevent_close();
            flush_dirty_bounds(&app_handle);
            let _ = win_for_events.hide();
            emit_status(&app_handle);
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if !win_for_events.is_visible().unwrap_or(false) {
                return;
            }
            let scale = win_for_events.scale_factor().unwrap_or(1.0).max(0.5);
            let pos = win_for_events.outer_position().ok();
            let size = win_for_events.inner_size().ok();
            let state = app_handle.state::<CraftOverlayState>();
            let scheduled_gen = if let Ok(mut guard) = state.inner.lock() {
                if let Some(p) = pos {
                    if p.x > -16_000 && p.y > -16_000 {
                        guard.config.x = Some(p.x);
                        guard.config.y = Some(p.y);
                    }
                }
                if let Some(s) = size {
                    let lw = f64::from(s.width) / scale;
                    let lh = f64::from(s.height) / scale;
                    if lw >= MIN_OVERLAY_WIDTH && lh >= MIN_OVERLAY_HEIGHT {
                        guard.config.width = lw.clamp(MIN_OVERLAY_WIDTH, MAX_OVERLAY_WIDTH);
                        guard.config.height = lh.clamp(MIN_OVERLAY_HEIGHT, MAX_OVERLAY_HEIGHT);
                    }
                }
                guard.bounds_dirty = true;
                guard.bounds_save_gen = guard.bounds_save_gen.wrapping_add(1);
                Some(guard.bounds_save_gen)
            } else {
                None
            };
            // Trailing-edge debounce: persist once dragging/resizing settles so the final resting bounds are never dropped.
            if let Some(gen) = scheduled_gen {
                let app_for_save = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(BOUNDS_SAVE_DEBOUNCE).await;
                    let should_flush = app_for_save
                        .state::<CraftOverlayState>()
                        .inner
                        .lock()
                        .map(|guard| guard.bounds_dirty && guard.bounds_save_gen == gen)
                        .unwrap_or(false);
                    if should_flush {
                        persist_latest_config(&app_for_save);
                    }
                });
            }
        }
        _ => {}
    });

    Ok(window)
}

fn lock_window_ops(state: &CraftOverlayState) -> std::sync::MutexGuard<'_, ()> {
    match state.window_op_lock.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    }
}

fn show_or_hide_overlay_locked(app: &AppHandle, show: bool) -> Result<CraftOverlayStatus, String> {
    let config = {
        let state = app.state::<CraftOverlayState>();
        let guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.config.clone()
    };

    if show {
        let win = ensure_overlay_window_locked(app, &config)?;
        // Re-clamp existing hidden windows in case an external monitor was disconnected while hidden.
        let monitors = collect_monitor_rects(app);
        if let Ok(pos) = win.outer_position() {
            if let Some((cx, cy)) = clamp_bounds_to_monitors(
                Some((pos.x, pos.y)),
                config.width,
                config.height,
                &monitors,
            ) {
                if cx != pos.x || cy != pos.y {
                    let _ = win.set_position(Position::Physical(PhysicalPosition::new(cx, cy)));
                }
            }
        }
        #[cfg(target_os = "macos")]
        {
            apply_macos_overlay_flags_sync(app, &win, &config, true);
        }
        #[cfg(not(target_os = "macos"))]
        {
            apply_window_overlay_flags(app, &win, &config);
            win.show().map_err(|err| err.to_string())?;
            let _ = win.set_always_on_top(effective_always_on_top(&config));
            if !config.click_through {
                let _ = win.set_focus();
            }
        }
    } else if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        flush_dirty_bounds(app);
        let _ = win.hide();
    }

    Ok(emit_status(app))
}

fn show_or_hide_overlay(app: &AppHandle, show: bool) -> Result<CraftOverlayStatus, String> {
    let state = app.state::<CraftOverlayState>();
    let _op_guard = lock_window_ops(&state);
    show_or_hide_overlay_locked(app, show)
}

fn toggle_overlay_visibility(app: &AppHandle) -> Result<CraftOverlayStatus, String> {
    let state = app.state::<CraftOverlayState>();
    let _op_guard = lock_window_ops(&state);
    let currently_visible = app
        .get_webview_window(OVERLAY_WINDOW_LABEL)
        .and_then(|win| win.is_visible().ok())
        .unwrap_or(false);
    show_or_hide_overlay_locked(app, !currently_visible)
}

fn toggle_overlay_click_through(app: &AppHandle) -> Result<CraftOverlayStatus, String> {
    let state = app.state::<CraftOverlayState>();
    let _op_guard = lock_window_ops(&state);
    let next_config = {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        guard.config.click_through = !guard.config.click_through;
        guard.config.clone()
    };
    persist_latest_config(app);
    if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        #[cfg(target_os = "macos")]
        {
            let visible = win.is_visible().unwrap_or(false);
            apply_macos_overlay_flags_sync(app, &win, &next_config, visible);
        }
        #[cfg(not(target_os = "macos"))]
        {
            apply_window_overlay_flags(app, &win, &next_config);
            if !next_config.click_through && win.is_visible().unwrap_or(false) {
                let _ = win.set_focus();
            }
        }
    }
    Ok(emit_status(app))
}

fn sync_global_shortcuts(app: &AppHandle, config: &CraftOverlayConfig) -> Option<String> {
    let _ = app.global_shortcut().unregister_all();
    if !config.global_shortcuts_enabled {
        return None;
    }

    let (_, toggle_sc) = match validate_global_shortcut_combo(&config.toggle_shortcut) {
        Ok(parsed) => parsed,
        Err(err) => return Some(err),
    };
    let (_, click_sc) = match validate_global_shortcut_combo(&config.click_through_shortcut) {
        Ok(parsed) => parsed,
        Err(err) => return Some(err),
    };
    if toggle_sc == click_sc {
        return Some("표시/숨김 단축키와 클릭 통과 단축키가 서로 달라야 합니다.".to_string());
    }

    // GGG ToS 3.30.0: Global shortcuts ONLY toggle overlay visibility or click-through.
    // Never touch clipboard, network, screen capture, or game input here.
    // Trigger on Key Release (`ShortcutState::Released`) rather than Press so held modifier keys
    // finish releasing cleanly inside PoE 2 before toggling overlay focus/visibility (prevents
    // missed Alt key-up causing Enter chat to trigger Alt+Enter fullscreen toggle, and avoids
    // key-repeat flicker while holding a combo).
    // Offload to spawn_blocking so first-time WebviewWindowBuilder::build() never deadlocks
    // Windows WebView2 COM initialization on the main UI thread.
    if let Err(err) =
        app.global_shortcut()
            .on_shortcut(toggle_sc, move |handle, _shortcut, event| {
                if event.state == ShortcutState::Released {
                    let app_clone = handle.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let _ = toggle_overlay_visibility(&app_clone);
                    });
                }
            })
    {
        let _ = app.global_shortcut().unregister_all();
        return Some(format!(
            "오버레이 표시 단축키('{}')를 등록하지 못했습니다 (다른 앱과 충돌 가능): {err}",
            config.toggle_shortcut
        ));
    }

    if let Err(err) =
        app.global_shortcut()
            .on_shortcut(click_sc, move |handle, _shortcut, event| {
                if event.state == ShortcutState::Released {
                    let app_clone = handle.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let _ = toggle_overlay_click_through(&app_clone);
                    });
                }
            })
    {
        let _ = app.global_shortcut().unregister_all();
        return Some(format!(
            "클릭 통과 단축키('{}')를 등록하지 못했습니다 (다른 앱과 충돌 가능): {err}",
            config.click_through_shortcut
        ));
    }

    None
}

/// Initializes persisted overlay config during Tauri setup. Global shortcuts are only registered
/// if the player previously opted in.
pub fn init_overlay(app: &AppHandle) {
    let (loaded, migrated) = config_file_path(app)
        .map(|path| load_config_from_path_with_migration(&path))
        .unwrap_or_else(|| (CraftOverlayConfig::default(), false));
    let shortcut_error = sync_global_shortcuts(app, &loaded);
    let state = app.state::<CraftOverlayState>();
    if let Ok(mut guard) = state.inner.lock() {
        guard.config = loaded;
        guard.shortcut_error = shortcut_error;
    };
    if migrated {
        persist_latest_config(app);
    }
}

/// Tears down global shortcuts and destroys the overlay window cleanly on main-window close / exit.
pub fn shutdown_overlay(app: &AppHandle) {
    flush_dirty_bounds(app);
    let _ = app.global_shortcut().unregister_all();
    if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        let _ = win.destroy();
    }
}

#[tauri::command]
pub fn craft_overlay_get_state(
    app: AppHandle,
    state: State<'_, CraftOverlayState>,
) -> CraftOverlayStatus {
    current_status(&app, &state)
}

// Async so overlay window creation and serialized state transitions run off the main UI thread
// (prevents Windows WebView2 COM deadlock and serializes overlapping toggle/config calls).
#[tauri::command]
pub async fn craft_overlay_toggle(app: AppHandle) -> Result<CraftOverlayStatus, String> {
    tauri::async_runtime::spawn_blocking(move || toggle_overlay_visibility(&app))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn craft_overlay_set_open(
    app: AppHandle,
    open: bool,
) -> Result<CraftOverlayStatus, String> {
    tauri::async_runtime::spawn_blocking(move || show_or_hide_overlay(&app, open))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn craft_overlay_update_config(
    app: AppHandle,
    update: CraftOverlayUpdate,
) -> Result<CraftOverlayStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<CraftOverlayState>();
        let _op_guard = lock_window_ops(&state);
        let (next_config, shortcuts_changed, unlocked_click_through, resized) = {
            let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
            let prev_click_through = guard.config.click_through;
            let had_shortcut_error = guard.shortcut_error.is_some();
            let mut candidate = guard.config.clone();
            let mut sc_changed = false;
            let mut touched_shortcut_field = false;
            let mut size_changed = false;

            if let Some(click_through) = update.click_through {
                candidate.click_through = click_through;
            }
            if let Some(opacity) = update.opacity {
                if opacity.is_finite() {
                    candidate.opacity = opacity.clamp(MIN_OVERLAY_OPACITY, MAX_OVERLAY_OPACITY);
                }
            }
            if let Some(pinned) = update.pinned_all_spaces {
                candidate.pinned_all_spaces = pinned;
            }
            if let Some(width) = update.width {
                if width.is_finite() {
                    candidate.width = width.clamp(MIN_OVERLAY_WIDTH, MAX_OVERLAY_WIDTH);
                    size_changed = true;
                }
            }
            if let Some(height) = update.height {
                if height.is_finite() {
                    candidate.height = height.clamp(MIN_OVERLAY_HEIGHT, MAX_OVERLAY_HEIGHT);
                    size_changed = true;
                }
            }
            if let Some(enabled) = update.global_shortcuts_enabled {
                touched_shortcut_field = true;
                if candidate.global_shortcuts_enabled != enabled {
                    sc_changed = true;
                }
                candidate.global_shortcuts_enabled = enabled;
            }
            if let Some(raw_toggle) = update.toggle_shortcut {
                touched_shortcut_field = true;
                let (display, _) = validate_global_shortcut_combo(&raw_toggle)?;
                if candidate.toggle_shortcut != display {
                    sc_changed = true;
                }
                candidate.toggle_shortcut = display;
            }
            if let Some(raw_click) = update.click_through_shortcut {
                touched_shortcut_field = true;
                let (display, _) = validate_global_shortcut_combo(&raw_click)?;
                if candidate.click_through_shortcut != display {
                    sc_changed = true;
                }
                candidate.click_through_shortcut = display;
            }
            // Allow retrying registration with the same combo after resolving an external shortcut conflict.
            if had_shortcut_error && touched_shortcut_field {
                sc_changed = true;
            }

            if canonical_shortcut_key(&candidate.toggle_shortcut)
                == canonical_shortcut_key(&candidate.click_through_shortcut)
            {
                return Err(
                    "오버레이 표시 단축키와 클릭 통과 단축키는 서로 달라야 합니다.".to_string(),
                );
            }

            guard.config = candidate.clone();
            let unlocked = prev_click_through && !candidate.click_through;
            (candidate, sc_changed, unlocked, size_changed)
        };

        if shortcuts_changed {
            let sc_err = sync_global_shortcuts(&app, &next_config);
            if let Ok(mut guard) = state.inner.lock() {
                guard.shortcut_error = sc_err;
            }
        }

        persist_latest_config(&app);

        if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
            if resized {
                let _ = win.set_size(Size::Logical(LogicalSize::new(
                    next_config.width,
                    next_config.height,
                )));
            }
            #[cfg(target_os = "macos")]
            {
                let visible = win.is_visible().unwrap_or(false);
                apply_macos_overlay_flags_sync(&app, &win, &next_config, visible);
                let _ = unlocked_click_through;
            }
            #[cfg(not(target_os = "macos"))]
            {
                apply_window_overlay_flags(&app, &win, &next_config);
                // Only focus the overlay when explicitly unlocking click-through so dragging opacity or
                // toggling settings inside SettingsModal never steals focus away from the main window.
                if unlocked_click_through && win.is_visible().unwrap_or(false) {
                    let _ = win.set_focus();
                }
            }
        }

        Ok(emit_status(&app))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn craft_overlay_reset_bounds(app: AppHandle) -> Result<CraftOverlayStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<CraftOverlayState>();
        let _op_guard = lock_window_ops(&state);
        let monitors = collect_monitor_rects(&app);
        let placement = clamp_bounds_to_monitors(
            None,
            DEFAULT_OVERLAY_WIDTH,
            DEFAULT_OVERLAY_HEIGHT,
            &monitors,
        );
        let next_config = {
            let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
            guard.config.width = DEFAULT_OVERLAY_WIDTH;
            guard.config.height = DEFAULT_OVERLAY_HEIGHT;
            guard.config.x = placement.map(|(x, _)| x);
            guard.config.y = placement.map(|(_, y)| y);
            guard.config.coord_space_version = PHYSICAL_COORD_SPACE_VERSION;
            guard.config.click_through = false;
            guard.bounds_save_gen = guard.bounds_save_gen.wrapping_add(1);
            guard.config.clone()
        };
        persist_latest_config(&app);

        if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
            let _ = win.set_size(Size::Logical(LogicalSize::new(
                next_config.width,
                next_config.height,
            )));
            if let Some((x, y)) = placement {
                let _ = win.set_position(Position::Physical(PhysicalPosition::new(x, y)));
            }
            apply_window_overlay_flags(&app, &win, &next_config);
        }

        Ok(emit_status(&app))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn craft_overlay_focus_main(
    app: AppHandle,
    action: Option<String>,
    prompt: Option<String>,
) -> Result<(), String> {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
    if let Some(act) = action.filter(|s| !s.trim().is_empty()) {
        let _ = app.emit(
            OVERLAY_MAIN_ACTION_EVENT,
            CraftOverlayMainActionPayload {
                action: act,
                prompt,
            },
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_safe_global_shortcut_combos_and_rejects_unsafe_ones() {
        assert_eq!(DEFAULT_TOGGLE_SHORTCUT, "Ctrl+Shift+G");
        assert_eq!(DEFAULT_CLICK_THROUGH_SHORTCUT, "Ctrl+Shift+X");
        assert!(!DEFAULT_TOGGLE_SHORTCUT.contains("Alt"));
        assert!(!DEFAULT_CLICK_THROUGH_SHORTCUT.contains("Alt"));

        for ok in [
            "Ctrl+Shift+G",
            "Ctrl+Shift+X",
            "Ctrl+Shift+F8",
            "Ctrl+Shift+F9",
            "Alt+Shift+G",
            "Alt+Shift+X",
            "Ctrl+Alt+G",
            "Ctrl+Alt+X",
            "Option+Shift+G",
            "Cmd+Shift+G",
        ] {
            let (display, _sc) =
                validate_global_shortcut_combo(ok).unwrap_or_else(|e| panic!("{ok} failed: {e}"));
            assert!(!display.is_empty());
        }

        for bad in [
            "",
            "G",
            "F1",
            "Ctrl+C",
            "Ctrl+V",
            "Cmd+C",
            "Alt+Tab",
            "Alt+F4",
            "Alt+Shift",
            "Ctrl+Alt+G+X",
            "Alt+Shift+Space",
        ] {
            assert!(
                validate_global_shortcut_combo(bad).is_err(),
                "expected '{bad}' to be rejected"
            );
        }
    }

    #[test]
    fn clamps_overlay_bounds_into_visible_monitors_and_recovers_offscreen() {
        // Mixed-DPI setup: 100% 1080p primary (work area minus 40px taskbar) + 150% 4K secondary.
        let monitors = vec![
            MonitorRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
                scale_factor: 1.0,
            },
            MonitorRect {
                x: 1920,
                y: 0,
                width: 3840,
                height: 2100,
                scale_factor: 1.5,
            },
        ];

        // Valid saved physical position on mixed-DPI second monitor is preserved intact.
        assert_eq!(
            clamp_bounds_to_monitors(Some((2100, 120)), 480.0, 820.0, &monitors),
            Some((2100, 120))
        );

        // Windows minimized sentinel (-32000, -32000) snaps cleanly to primary work-area right edge.
        assert_eq!(
            clamp_bounds_to_monitors(Some((-32000, -32000)), 480.0, 820.0, &monitors),
            Some((1416, 40))
        );

        // Disconnected third monitor coordinates recover onto primary right edge.
        assert_eq!(
            clamp_bounds_to_monitors(Some((7000, 100)), 480.0, 820.0, &monitors),
            Some((1416, 40))
        );

        // 1080p @ 125% DPI (work area height 1030px, 820*1.25 = 1025px) stays inside work area above taskbar.
        let high_dpi_1080p = vec![MonitorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1030,
            scale_factor: 1.25,
        }];
        let (dx, dy) =
            clamp_bounds_to_monitors(None, 480.0, 820.0, &high_dpi_1080p).expect("placement");
        assert!(dx >= 0 && dx + 600 <= 1920);
        assert!(dy >= 0 && dy + 1025 <= 1030);
    }

    #[test]
    fn sanitizes_and_persists_overlay_config_roundtrip() {
        let dir = std::env::temp_dir().join(format!("wl-overlay-cfg-test-{}", std::process::id()));
        let path = dir.join("craft-overlay.json");
        let _ = fs::remove_dir_all(&dir);

        let dirty = CraftOverlayConfig {
            click_through: true,
            opacity: 0.05,
            pinned_all_spaces: false,
            width: 50.0,
            height: 9999.0,
            x: Some(300),
            y: Some(120),
            coord_space_version: PHYSICAL_COORD_SPACE_VERSION,
            global_shortcuts_enabled: false,
            toggle_shortcut: "Ctrl+C".to_string(),
            click_through_shortcut: "Ctrl+Shift+X".to_string(),
            shortcut_defaults_version: SHORTCUT_DEFAULTS_VERSION,
        };
        let clean = dirty.sanitized();
        assert_eq!(clean.opacity, MIN_OVERLAY_OPACITY);
        assert_eq!(clean.width, MIN_OVERLAY_WIDTH);
        assert_eq!(clean.height, MAX_OVERLAY_HEIGHT);
        assert_eq!(clean.x, Some(300));
        assert_eq!(clean.y, Some(120));
        assert_eq!(clean.coord_space_version, PHYSICAL_COORD_SPACE_VERSION);
        assert_eq!(clean.shortcut_defaults_version, SHORTCUT_DEFAULTS_VERSION);
        assert_eq!(clean.toggle_shortcut, DEFAULT_TOGGLE_SHORTCUT);
        assert_eq!(clean.click_through_shortcut, DEFAULT_CLICK_THROUGH_SHORTCUT);

        save_config_to_path(&path, &clean).expect("save config");
        let loaded = load_config_from_path(&path);
        assert_eq!(loaded, clean);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn discards_legacy_logical_coordinates_once_on_upgrade() {
        let dir = std::env::temp_dir().join(format!("wl-overlay-legacy-{}", std::process::id()));
        let path = dir.join("craft-overlay.json");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("mkdir");

        // Pre-v2 config saved logical pixels without coordSpaceVersion.
        let legacy_json = r#"{
            "clickThrough": false,
            "opacity": 0.9,
            "pinnedAllSpaces": true,
            "width": 480.0,
            "height": 820.0,
            "x": 960,
            "y": 40,
            "globalShortcutsEnabled": true,
            "toggleShortcut": "Alt+Shift+G",
            "clickThroughShortcut": "Alt+Shift+X"
        }"#;
        fs::write(&path, legacy_json).expect("write legacy config");

        let loaded = load_config_from_path(&path);
        assert_eq!(loaded.x, None);
        assert_eq!(loaded.y, None);
        assert_eq!(loaded.coord_space_version, PHYSICAL_COORD_SPACE_VERSION);
        assert_eq!(loaded.shortcut_defaults_version, SHORTCUT_DEFAULTS_VERSION);
        assert_eq!(loaded.toggle_shortcut, DEFAULT_TOGGLE_SHORTCUT);
        assert_eq!(
            loaded.click_through_shortcut,
            DEFAULT_CLICK_THROUGH_SHORTCUT
        );
        assert!(loaded.global_shortcuts_enabled);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn migrates_legacy_alt_shift_defaults_once_while_preserving_custom_shortcuts() {
        let dir =
            std::env::temp_dir().join(format!("wl-overlay-sc-migrate-{}", std::process::id()));
        let path = dir.join("craft-overlay.json");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("mkdir");

        // 1. Pre-v2 untouched Alt+Shift+G/X defaults upgrade once to Alt-free Ctrl+Shift+G/X.
        fs::write(
            &path,
            r#"{
                "coordSpaceVersion": 2,
                "globalShortcutsEnabled": true,
                "toggleShortcut": "Alt+Shift+G",
                "clickThroughShortcut": "Alt+Shift+X"
            }"#,
        )
        .expect("write v1 defaults");
        let (migrated_cfg, migrated) = load_config_from_path_with_migration(&path);
        assert!(migrated);
        assert_eq!(migrated_cfg.toggle_shortcut, "Ctrl+Shift+G");
        assert_eq!(migrated_cfg.click_through_shortcut, "Ctrl+Shift+X");
        assert_eq!(
            migrated_cfg.shortcut_defaults_version,
            SHORTCUT_DEFAULTS_VERSION
        );

        // 2. Pre-v2 custom shortcuts (e.g. Ctrl+Alt+G/X) are preserved verbatim.
        fs::write(
            &path,
            r#"{
                "coordSpaceVersion": 2,
                "globalShortcutsEnabled": true,
                "toggleShortcut": "Ctrl+Alt+G",
                "clickThroughShortcut": "Ctrl+Alt+X"
            }"#,
        )
        .expect("write v1 custom");
        let (custom_cfg, custom_migrated) = load_config_from_path_with_migration(&path);
        assert!(custom_migrated);
        assert_eq!(custom_cfg.toggle_shortcut, "Ctrl+Alt+G");
        assert_eq!(custom_cfg.click_through_shortcut, "Ctrl+Alt+X");
        assert_eq!(
            custom_cfg.shortcut_defaults_version,
            SHORTCUT_DEFAULTS_VERSION
        );

        // 3. Post-v2 explicit Alt+Shift+G/X choice is respected without re-migrating.
        fs::write(
            &path,
            r#"{
                "coordSpaceVersion": 2,
                "shortcutDefaultsVersion": 2,
                "globalShortcutsEnabled": true,
                "toggleShortcut": "Alt+Shift+G",
                "clickThroughShortcut": "Alt+Shift+X"
            }"#,
        )
        .expect("write v2 explicit alt");
        let (explicit_cfg, explicit_migrated) = load_config_from_path_with_migration(&path);
        assert!(!explicit_migrated);
        assert_eq!(explicit_cfg.toggle_shortcut, "Alt+Shift+G");
        assert_eq!(explicit_cfg.click_through_shortcut, "Alt+Shift+X");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn effective_always_on_top_matches_platform_pin_semantics() {
        let mut cfg = CraftOverlayConfig {
            pinned_all_spaces: false,
            ..Default::default()
        };
        assert_eq!(effective_always_on_top(&cfg), cfg!(target_os = "macos"));

        cfg.pinned_all_spaces = true;
        assert!(effective_always_on_top(&cfg));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_overlay_panel_class_inherits_nspanel_with_matching_size() {
        use objc2::ClassType;
        use objc2_app_kit::{NSPanel, NSWindow};

        assert_eq!(
            NSPanel::class().instance_size(),
            NSWindow::class().instance_size()
        );
        assert!(macos_panel::is_subclass_of(
            macos_panel::WraeclastOverlayPanel::class(),
            NSPanel::class()
        ));
    }
}
