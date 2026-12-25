//! In-app GitHub Releases auto-updater with strict URL allowlist and SHA-256 verification.
//!
//! Security & GGG ToS 3.30.0 compliance:
//! - Only fetches metadata from `api.github.com/repos/Ochichan/poe2helper/releases/latest`
//!   or `github.com/Ochichan/poe2helper/releases/(latest/download|download/<tag>)/...`.
//! - Never follows arbitrary redirects; validates every redirect hop against a strict allowlist.
//! - Verifies SHA-256 against release `SHA256SUMS.txt` / `latest-release.json` before execution.
//! - Zero clipboard, screen, process-memory, or input-injection APIs.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::fs::OpenOptions;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
#[cfg(any(target_os = "windows", target_os = "macos"))]
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
#[cfg(any(target_os = "windows", test))]
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use url::Url;

const GITHUB_API_LATEST_URL: &str =
    "https://api.github.com/repos/Ochichan/poe2helper/releases/latest";
const FALLBACK_LATEST_MANIFEST_URL: &str =
    "https://github.com/Ochichan/poe2helper/releases/latest/download/latest-release.json";
const RELEASES_PAGE_BASE: &str = "https://github.com/Ochichan/poe2helper/releases";

const ASSET_WINDOWS_SETUP: &str = "Wraeclast-Ledger-windows-x64-setup.exe";
const ASSET_WINDOWS_PORTABLE: &str = "Wraeclast-Ledger-windows-x64-portable.exe";
const ASSET_MACOS_DMG: &str = "Wraeclast-Ledger-macos-arm64.dmg";

const MAX_METADATA_BYTES: usize = 2 * 1024 * 1024;
const MAX_CHECKSUMS_BYTES: usize = 256 * 1024;
const MAX_UPDATE_ASSET_BYTES: u64 = 250 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;

pub const INSTALL_MODE_WINDOWS_NSIS: &str = "windows_nsis";
pub const INSTALL_MODE_WINDOWS_PORTABLE: &str = "windows_portable";
pub const INSTALL_MODE_MACOS_DMG: &str = "macos_dmg";
pub const INSTALL_MODE_UNSUPPORTED: &str = "unsupported";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
    pub published_at: Option<String>,
    pub release_notes: String,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub expected_sha256: Option<String>,
    pub install_mode: String,
    pub can_auto_install: bool,
    pub is_dev_build: bool,
    pub fallback_reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallUpdateRequest {
    pub version: String,
    pub tag: Option<String>,
    pub asset_name: String,
    pub asset_url: String,
    pub expected_sha256: String,
    pub install_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallUpdateResult {
    pub action: String,
    pub message_ko: String,
    pub file_path: String,
    pub verified_sha256: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attempt_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diagnostic_file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_pending: Option<bool>,
}

#[cfg(any(target_os = "windows", test))]
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct WindowsUpdateDiagnostic {
    schema_version: u8,
    attempt_id: String,
    previous_version: String,
    target_version: String,
    detected_mode: String,
    selected_mode: String,
    last_stage: String,
    elapsed_ms: u64,
    error_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowsUpdateStartupStatus {
    pub attempt_id: String,
    pub target_version: String,
    pub last_stage: String,
    pub error_code: Option<String>,
    pub backup_pending: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: u8,
    pub message_ko: String,
}

#[derive(Debug, Clone, Deserialize)]
struct GitHubReleaseApi {
    tag_name: String,
    published_at: Option<String>,
    body: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GitHubReleaseAssetApi>,
}

#[derive(Debug, Clone, Deserialize)]
struct GitHubReleaseAssetApi {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestReleaseManifest {
    pub version: String,
    pub tag: String,
    pub published_at: Option<String>,
    pub notes_url: String,
    pub assets: HashMap<String, ManifestAssetEntry>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestAssetEntry {
    pub sha256: String,
    pub size: u64,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PreId {
    Num(u64),
    Str(String),
}

impl Ord for PreId {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (PreId::Num(a), PreId::Num(b)) => a.cmp(b),
            (PreId::Num(_), PreId::Str(_)) => Ordering::Less,
            (PreId::Str(_), PreId::Num(_)) => Ordering::Greater,
            (PreId::Str(a), PreId::Str(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PreId {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Vec<PreId>,
}

impl SemVer {
    pub fn parse(raw: &str) -> Result<Self, String> {
        let trimmed = raw.trim();
        let without_v = trimmed
            .strip_prefix('v')
            .or_else(|| trimmed.strip_prefix('V'))
            .unwrap_or(trimmed);
        if without_v.is_empty() {
            return Err(format!("빈 버전 문자열입니다: {raw}"));
        }
        // Build metadata (`+...`) is ignored during SemVer ordering.
        let core_and_pre = without_v.split('+').next().unwrap_or(without_v);
        let (core, pre_str) = match core_and_pre.split_once('-') {
            Some((c, p)) => {
                if p.is_empty() {
                    return Err(format!("잘못된 프리릴리스 버전입니다: {raw}"));
                }
                (c, Some(p))
            }
            None => (core_and_pre, None),
        };
        let mut nums = core.split('.');
        let major = parse_core_num(nums.next(), raw)?;
        let minor = parse_core_num(nums.next(), raw)?;
        let patch = parse_core_num(nums.next(), raw)?;
        if nums.next().is_some() {
            return Err(format!("잘못된 SemVer 형식입니다: {raw}"));
        }

        let mut pre = Vec::new();
        if let Some(p) = pre_str {
            for part in p.split('.') {
                if part.is_empty() || !part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                {
                    return Err(format!("잘못된 프리릴리스 식별자입니다: {raw}"));
                }
                if part.bytes().all(|b| b.is_ascii_digit()) {
                    if part.len() > 1 && part.starts_with('0') {
                        return Err(format!("프리릴리스 숫자에 선행 0을 쓸 수 없습니다: {raw}"));
                    }
                    let n = part
                        .parse::<u64>()
                        .map_err(|_| format!("프리릴리스 숫자가 너무 큽니다: {raw}"))?;
                    pre.push(PreId::Num(n));
                } else {
                    pre.push(PreId::Str(part.to_string()));
                }
            }
        }

        Ok(Self {
            major,
            minor,
            patch,
            pre,
        })
    }

    pub fn is_prerelease(&self) -> bool {
        !self.pre.is_empty()
    }
}

fn parse_core_num(part: Option<&str>, raw: &str) -> Result<u64, String> {
    let s = part.ok_or_else(|| format!("잘못된 SemVer 형식입니다: {raw}"))?;
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!("잘못된 SemVer 숫자입니다: {raw}"));
    }
    if s.len() > 1 && s.starts_with('0') {
        return Err(format!("버전 숫자에 선행 0을 쓸 수 없습니다: {raw}"));
    }
    s.parse::<u64>()
        .map_err(|_| format!("버전 숫자가 너무 큽니다: {raw}"))
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (self.pre.is_empty(), other.pre.is_empty()) {
                (true, true) => Ordering::Equal,
                (true, false) => Ordering::Greater,
                (false, true) => Ordering::Less,
                (false, false) => self.pre.cmp(&other.pre),
            })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn to_lower_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub fn is_valid_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn is_valid_release_tag(tag: &str) -> bool {
    !tag.is_empty()
        && tag.len() <= 64
        && !tag.contains("..")
        && tag
            .chars()
            .next()
            .is_some_and(|c| c == 'v' || c == 'V' || c.is_ascii_digit())
        && tag
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

pub fn is_allowed_desktop_asset(name: &str) -> bool {
    matches!(
        name,
        ASSET_WINDOWS_SETUP | ASSET_WINDOWS_PORTABLE | ASSET_MACOS_DMG
    )
}

pub fn is_allowed_release_support_file(name: &str) -> bool {
    matches!(name, "SHA256SUMS.txt" | "latest-release.json")
}

fn has_suspicious_url_chars(raw: &str) -> bool {
    if raw.is_empty()
        || raw.len() > 2048
        || raw.contains("..")
        || raw.contains('\\')
        || raw.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return true;
    }
    let lower = raw.to_ascii_lowercase();
    lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c") || lower.contains("%00")
}

fn has_suspicious_redirect_chars(raw: &str) -> bool {
    if raw.is_empty()
        || raw.len() > 4096
        || raw.contains('\\')
        || raw.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return true;
    }
    raw.to_ascii_lowercase().contains("%00")
}

fn has_suspicious_path_chars(path: &str) -> bool {
    if path.contains("..") || path.contains('\\') {
        return true;
    }
    let lower = path.to_ascii_lowercase();
    lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c") || lower.contains("%00")
}

fn parse_clean_https_url(raw: &str) -> Result<Url, String> {
    if has_suspicious_url_chars(raw) {
        return Err("허용되지 않은 문자가 포함된 URL입니다.".to_string());
    }
    let parsed = Url::parse(raw).map_err(|e| format!("잘못된 URL 형식입니다: {e}"))?;
    if parsed.scheme() != "https"
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
        || parsed.fragment().is_some()
    {
        return Err("보안 정책상 HTTPS 기본 포트 URL만 허용됩니다.".to_string());
    }
    Ok(parsed)
}

pub fn validate_metadata_url(raw: &str) -> Result<Url, String> {
    let parsed = parse_clean_https_url(raw)?;
    if parsed.query().is_some() {
        return Err("메타데이터 URL에는 쿼리 파라미터를 사용할 수 없습니다.".to_string());
    }
    let host = parsed.host_str().unwrap_or("");
    let path = parsed.path();
    if host == "api.github.com" && path == "/repos/Ochichan/poe2helper/releases/latest" {
        return Ok(parsed);
    }
    if host == "github.com" {
        let segs: Vec<&str> = path.split('/').collect();
        match segs.as_slice() {
            ["", "Ochichan", "poe2helper", "releases", "latest", "download", file]
                if is_allowed_release_support_file(file) =>
            {
                return Ok(parsed);
            }
            ["", "Ochichan", "poe2helper", "releases", "download", tag, file]
                if is_valid_release_tag(tag) && is_allowed_release_support_file(file) =>
            {
                return Ok(parsed);
            }
            _ => {}
        }
    }
    Err(format!(
        "허용되지 않은 업데이트 메타데이터 URL입니다: {raw}"
    ))
}

pub fn validate_asset_download_url(raw: &str) -> Result<(Url, String, String), String> {
    let parsed = parse_clean_https_url(raw)?;
    if parsed.query().is_some() {
        return Err("에셋 다운로드 URL에는 쿼리 파라미터를 사용할 수 없습니다.".to_string());
    }
    if parsed.host_str() != Some("github.com") {
        return Err(format!("허용되지 않은 다운로드 호스트입니다: {raw}"));
    }
    let (tag_owned, file_owned) = {
        let segs: Vec<&str> = parsed.path().split('/').collect();
        match segs.as_slice() {
            ["", "Ochichan", "poe2helper", "releases", "download", tag, filename]
                if is_valid_release_tag(tag) && is_allowed_desktop_asset(filename) =>
            {
                ((*tag).to_string(), (*filename).to_string())
            }
            _ => return Err(format!("허용되지 않은 업데이트 파일 URL입니다: {raw}")),
        }
    };
    Ok((parsed, tag_owned, file_owned))
}

pub fn validate_redirect_url(current: &Url, location: &str) -> Result<Url, String> {
    if has_suspicious_redirect_chars(location) {
        return Err("리다이렉트 URL에 허용되지 않은 문자가 있습니다.".to_string());
    }
    let location_before_query = location.split(['?', '#']).next().unwrap_or(location);
    if has_suspicious_path_chars(location_before_query) {
        return Err("리다이렉트 경로에 허용되지 않은 문자가 있습니다.".to_string());
    }
    let resolved = current
        .join(location)
        .map_err(|e| format!("잘못된 리다이렉트 URL입니다: {e}"))?;
    if resolved.scheme() != "https"
        || !resolved.username().is_empty()
        || resolved.password().is_some()
        || resolved.port().is_some()
        || resolved.fragment().is_some()
    {
        return Err("리다이렉트 URL이 HTTPS 보안 요구사항을 충족하지 않습니다.".to_string());
    }
    let host = resolved.host_str().unwrap_or("");
    let path = resolved.path();
    if has_suspicious_path_chars(path) {
        return Err("리다이렉트 대상 경로가 안전하지 않습니다.".to_string());
    }
    let allowed = match host {
        "github.com" => path.starts_with("/Ochichan/poe2helper/releases/"),
        "objects.githubusercontent.com" | "release-assets.githubusercontent.com" => path.len() > 1,
        _ => false,
    };
    if !allowed {
        return Err(format!("허용되지 않은 리다이렉트 대상입니다: {host}"));
    }
    Ok(resolved)
}

pub fn parse_sha256sums(text: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let Some(hash) = parts.next() else {
            continue;
        };
        let Some(rest) = parts.next() else {
            continue;
        };
        if !is_valid_sha256_hex(hash) {
            continue;
        }
        let filename = rest.trim().trim_start_matches('*');
        if filename.is_empty()
            || filename.contains('/')
            || filename.contains('\\')
            || filename.contains("..")
        {
            continue;
        }
        map.insert(filename.to_string(), hash.to_ascii_lowercase());
    }
    map
}

pub fn parse_latest_release_manifest(text: &str) -> Result<LatestReleaseManifest, String> {
    let manifest: LatestReleaseManifest =
        serde_json::from_str(text).map_err(|e| format!("릴리스 매니페스트 JSON 파싱 실패: {e}"))?;
    if !is_valid_release_tag(&manifest.tag) {
        return Err(format!("유효하지 않은 릴리스 태그입니다: {}", manifest.tag));
    }
    let _ = SemVer::parse(&manifest.version)?;
    for (name, entry) in &manifest.assets {
        if !is_valid_sha256_hex(&entry.sha256) {
            return Err(format!("잘못된 SHA-256 형식입니다: {name}"));
        }
        if is_allowed_desktop_asset(name) {
            let (_, url_tag, url_name) = validate_asset_download_url(&entry.url)?;
            if url_tag != manifest.tag || url_name != *name {
                return Err(format!(
                    "매니페스트 URL이 에셋 정보와 일치하지 않습니다: {name}"
                ));
            }
        }
    }
    Ok(manifest)
}

fn updater_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(15))
                .timeout(Duration::from_secs(600))
                .redirect(reqwest::redirect::Policy::none())
                .user_agent(concat!(
                    "WraeclastLedger/",
                    env!("CARGO_PKG_VERSION"),
                    " (https://github.com/Ochichan/poe2helper)"
                ))
                .build()
                .map_err(|e| format!("업데이터 HTTP 클라이언트 초기화 실패: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

async fn send_get_with_allowlisted_redirects(
    initial_url: Url,
    accept: &str,
    timeout: Duration,
) -> Result<reqwest::Response, String> {
    let client = updater_http_client()?;
    let mut current = initial_url;
    for _ in 0..=MAX_REDIRECTS {
        let resp = client
            .get(current.clone())
            .header("Accept", accept)
            .timeout(timeout)
            .send()
            .await
            .map_err(|e| format!("네트워크 요청 실패: {e}"))?;
        let status = resp.status();
        if status.is_redirection() {
            let location = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "리다이렉트 응답에 Location 헤더가 없습니다.".to_string())?;
            current = validate_redirect_url(&current, location)?;
            continue;
        }
        return Ok(resp);
    }
    Err("업데이트 리다이렉트 횟수 제한을 초과했습니다.".to_string())
}

async fn read_bounded_bytes(mut resp: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    if let Some(len) = resp.content_length() {
        if len > limit as u64 {
            return Err("응답 크기가 보안 제한을 초과했습니다.".to_string());
        }
    }
    let mut buf = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("응답 수신 실패: {e}"))?
    {
        if buf.len().saturating_add(chunk.len()) > limit {
            return Err("응답 크기가 보안 제한을 초과했습니다.".to_string());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

async fn fetch_text_allowlisted(
    url: Url,
    accept: &str,
    limit: usize,
) -> Result<(u16, String), String> {
    let resp = send_get_with_allowlisted_redirects(url, accept, Duration::from_secs(20)).await?;
    let status = resp.status().as_u16();
    let bytes = read_bounded_bytes(resp, limit).await?;
    let text = String::from_utf8(bytes)
        .map_err(|_| "서버 응답이 올바른 UTF-8 텍스트가 아닙니다.".to_string())?;
    Ok((status, text))
}

pub fn normalize_windows_path(raw: &str) -> String {
    raw.replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

pub fn detect_windows_install_mode(
    exe_path: &Path,
    local_app_data: Option<&Path>,
    has_sibling_uninstall: bool,
) -> &'static str {
    if has_sibling_uninstall {
        return INSTALL_MODE_WINDOWS_NSIS;
    }
    if let Some(lad) = local_app_data {
        let exe_norm = normalize_windows_path(&exe_path.to_string_lossy());
        let nsis_dir_norm = format!(
            "{}/wraeclast ledger",
            normalize_windows_path(&lad.to_string_lossy())
        );
        if exe_norm.starts_with(&(nsis_dir_norm + "/")) {
            return INSTALL_MODE_WINDOWS_NSIS;
        }
    }
    INSTALL_MODE_WINDOWS_PORTABLE
}

pub fn extract_macos_app_bundle(exe_path: &Path) -> Option<PathBuf> {
    let macos_dir = exe_path.parent()?;
    if macos_dir.file_name()?.to_str()? != "MacOS" {
        return None;
    }
    let contents_dir = macos_dir.parent()?;
    if contents_dir.file_name()?.to_str()? != "Contents" {
        return None;
    }
    let bundle_dir = contents_dir.parent()?;
    if bundle_dir.extension()?.to_str()? != "app" {
        return None;
    }
    Some(bundle_dir.to_path_buf())
}

#[cfg(target_os = "macos")]
fn dir_is_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".wl-write-probe-{}", std::process::id()));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

#[cfg(target_os = "macos")]
fn is_writable_macos_bundle(bundle: &Path) -> bool {
    let Some(parent) = bundle.parent() else {
        return false;
    };
    bundle.join("Contents/Info.plist").is_file()
        && dir_is_writable(parent)
        && dir_is_writable(bundle)
}

pub fn current_install_mode(preferred_mode: Option<&str>) -> String {
    if cfg!(target_os = "windows") {
        if let Some(pref) = preferred_mode {
            if pref == INSTALL_MODE_WINDOWS_NSIS || pref == INSTALL_MODE_WINDOWS_PORTABLE {
                return pref.to_string();
            }
        }
        if let Ok(exe) = std::env::current_exe() {
            let has_uninstall = exe.parent().is_some_and(|dir| {
                dir.join("uninstall.exe").is_file() || dir.join("Uninstall.exe").is_file()
            });
            let lad = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
            return detect_windows_install_mode(&exe, lad.as_deref(), has_uninstall).to_string();
        }
        return INSTALL_MODE_WINDOWS_PORTABLE.to_string();
    }
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        return INSTALL_MODE_MACOS_DMG.to_string();
    }
    INSTALL_MODE_UNSUPPORTED.to_string()
}

pub fn asset_name_for_install_mode(mode: &str) -> Option<&'static str> {
    match mode {
        INSTALL_MODE_WINDOWS_NSIS => Some(ASSET_WINDOWS_SETUP),
        INSTALL_MODE_WINDOWS_PORTABLE => Some(ASSET_WINDOWS_PORTABLE),
        INSTALL_MODE_MACOS_DMG => Some(ASSET_MACOS_DMG),
        _ => None,
    }
}

pub fn validate_install_mode_asset(mode: &str, asset_name: &str) -> Result<(), String> {
    let expected = asset_name_for_install_mode(mode)
        .ok_or_else(|| format!("자동 설치를 지원하지 않는 설치 방식입니다: {mode}"))?;
    if asset_name != expected {
        return Err(format!(
            "선택한 설치 방식과 업데이트 파일이 일치하지 않습니다. ({mode} / {asset_name})"
        ));
    }
    Ok(())
}

pub fn validate_windows_mode_transition(
    detected_mode: &str,
    selected_mode: &str,
) -> Result<(), String> {
    let detected_is_windows = matches!(
        detected_mode,
        INSTALL_MODE_WINDOWS_NSIS | INSTALL_MODE_WINDOWS_PORTABLE
    );
    let selected_is_windows = matches!(
        selected_mode,
        INSTALL_MODE_WINDOWS_NSIS | INSTALL_MODE_WINDOWS_PORTABLE
    );
    if detected_is_windows && selected_is_windows && detected_mode != selected_mode {
        return Err(format!(
            "실행 중인 Windows 설치 방식({detected_mode})과 선택한 방식({selected_mode})이 다릅니다. 다른 복사본을 교체하지 않도록 자동 전환을 중단했습니다. 검증된 파일로 수동 전환해 주세요."
        ));
    }
    Ok(())
}

fn is_dev_runtime() -> bool {
    if cfg!(debug_assertions) {
        return true;
    }
    if cfg!(target_os = "macos") {
        return std::env::current_exe()
            .ok()
            .and_then(|exe| extract_macos_app_bundle(&exe))
            .is_none();
    }
    false
}

fn release_tag_url(tag: &str) -> String {
    if is_valid_release_tag(tag) {
        format!("{RELEASES_PAGE_BASE}/tag/{tag}")
    } else {
        format!("{RELEASES_PAGE_BASE}/latest")
    }
}

fn build_asset_url(tag: &str, asset_name: &str) -> Result<String, String> {
    let raw = format!("{RELEASES_PAGE_BASE}/download/{tag}/{asset_name}");
    let (validated, _, _) = validate_asset_download_url(&raw)?;
    Ok(validated.into())
}

async fn fetch_release_checksums(tag: &str) -> HashMap<String, String> {
    let sums_url_raw = format!("{RELEASES_PAGE_BASE}/download/{tag}/SHA256SUMS.txt");
    if let Ok(sums_url) = validate_metadata_url(&sums_url_raw) {
        if let Ok((status, body)) =
            fetch_text_allowlisted(sums_url, "text/plain", MAX_CHECKSUMS_BYTES).await
        {
            if (200..300).contains(&status) {
                let parsed = parse_sha256sums(&body);
                if !parsed.is_empty() {
                    return parsed;
                }
            }
        }
    }

    let manifest_url_raw = format!("{RELEASES_PAGE_BASE}/download/{tag}/latest-release.json");
    if let Ok(manifest_url) = validate_metadata_url(&manifest_url_raw) {
        if let Ok((status, body)) =
            fetch_text_allowlisted(manifest_url, "application/json", MAX_METADATA_BYTES).await
        {
            if (200..300).contains(&status) {
                if let Ok(manifest) = parse_latest_release_manifest(&body) {
                    return manifest
                        .assets
                        .into_iter()
                        .map(|(k, v)| (k, v.sha256.to_ascii_lowercase()))
                        .collect();
                }
            }
        }
    }

    HashMap::new()
}

async fn fetch_authoritative_sha256(tag: &str, asset_name: &str) -> Result<String, String> {
    let map = fetch_release_checksums(tag).await;
    map.get(asset_name)
        .filter(|h| is_valid_sha256_hex(h))
        .cloned()
        .ok_or_else(|| {
            format!("릴리스({tag})의 SHA256SUMS.txt에서 {asset_name} 해시를 찾지 못했습니다.")
        })
}

async fn check_via_github_api(
    current_version: &str,
    current_sv: &SemVer,
    install_mode: &str,
) -> Result<UpdateCheckResult, String> {
    let url = validate_metadata_url(GITHUB_API_LATEST_URL)?;
    let (status, body) =
        fetch_text_allowlisted(url, "application/vnd.github+json", MAX_METADATA_BYTES).await?;
    if status == 403 || status == 429 {
        return Err("GITHUB_API_RATE_LIMIT".to_string());
    }
    if !(200..300).contains(&status) {
        return Err(format!("GitHub API 응답 오류 (HTTP {status})"));
    }
    let rel: GitHubReleaseApi =
        serde_json::from_str(&body).map_err(|e| format!("GitHub 릴리스 JSON 파싱 실패: {e}"))?;
    if rel.draft || rel.prerelease {
        return Err("정식 릴리스가 아직 게시되지 않았습니다.".to_string());
    }
    if !is_valid_release_tag(&rel.tag_name) {
        return Err(format!("유효하지 않은 릴리스 태그입니다: {}", rel.tag_name));
    }
    let latest_sv = SemVer::parse(&rel.tag_name)?;
    if latest_sv.is_prerelease() {
        return Err("프리릴리스 버전은 자동 업데이트 대상에서 제외됩니다.".to_string());
    }
    let latest_version = format!(
        "{}.{}.{}",
        latest_sv.major, latest_sv.minor, latest_sv.patch
    );
    let update_available = latest_sv > *current_sv;
    let release_url = release_tag_url(&rel.tag_name);

    let chosen_asset_name = asset_name_for_install_mode(install_mode).map(str::to_string);
    let mut asset_url = None;
    let mut asset_size = None;
    let mut expected_sha256 = None;

    if let Some(ref wanted_name) = chosen_asset_name {
        if let Some(asset) = rel.assets.iter().find(|a| a.name == *wanted_name) {
            if let Ok((validated_url, url_tag, url_file)) =
                validate_asset_download_url(&asset.browser_download_url)
            {
                if url_tag == rel.tag_name && url_file == *wanted_name {
                    asset_url = Some(validated_url.to_string());
                    asset_size = Some(asset.size);
                }
            }
        }
        if asset_url.is_none() {
            if let Ok(fallback_asset_url) = build_asset_url(&rel.tag_name, wanted_name) {
                asset_url = Some(fallback_asset_url);
            }
        }
        let checksums = fetch_release_checksums(&rel.tag_name).await;
        expected_sha256 = checksums.get(wanted_name).cloned();
    }

    let can_auto_install = update_available
        && install_mode != INSTALL_MODE_UNSUPPORTED
        && asset_url.is_some()
        && expected_sha256.as_deref().is_some_and(is_valid_sha256_hex);

    Ok(UpdateCheckResult {
        current_version: current_version.to_string(),
        latest_version,
        update_available,
        release_url,
        published_at: rel.published_at,
        release_notes: rel.body.unwrap_or_default(),
        asset_name: chosen_asset_name,
        asset_url,
        asset_size,
        expected_sha256,
        install_mode: install_mode.to_string(),
        can_auto_install,
        is_dev_build: is_dev_runtime(),
        fallback_reason: None,
    })
}

async fn check_via_fallback_manifest(
    current_version: &str,
    current_sv: &SemVer,
    install_mode: &str,
    reason: String,
) -> Result<UpdateCheckResult, String> {
    let url = validate_metadata_url(FALLBACK_LATEST_MANIFEST_URL)?;
    let (status, body) =
        fetch_text_allowlisted(url, "application/json", MAX_METADATA_BYTES).await?;
    if !(200..300).contains(&status) {
        return Err(format!("업데이트 매니페스트 조회 실패 (HTTP {status})"));
    }
    let manifest = parse_latest_release_manifest(&body)?;
    let latest_sv = SemVer::parse(&manifest.version)?;
    if latest_sv.is_prerelease() {
        return Err("프리릴리스 매니페스트는 건너뜁니다.".to_string());
    }
    let latest_version = format!(
        "{}.{}.{}",
        latest_sv.major, latest_sv.minor, latest_sv.patch
    );
    let update_available = latest_sv > *current_sv;
    let release_url = release_tag_url(&manifest.tag);

    let chosen_asset_name = asset_name_for_install_mode(install_mode).map(str::to_string);
    let mut asset_url = None;
    let mut asset_size = None;
    let mut expected_sha256 = None;

    if let Some(ref wanted_name) = chosen_asset_name {
        if let Some(entry) = manifest.assets.get(wanted_name) {
            asset_url = Some(entry.url.clone());
            asset_size = Some(entry.size);
            expected_sha256 = Some(entry.sha256.to_ascii_lowercase());
        }
    }

    let can_auto_install = update_available
        && install_mode != INSTALL_MODE_UNSUPPORTED
        && asset_url.is_some()
        && expected_sha256.as_deref().is_some_and(is_valid_sha256_hex);

    Ok(UpdateCheckResult {
        current_version: current_version.to_string(),
        latest_version,
        update_available,
        release_url,
        published_at: manifest.published_at,
        release_notes: String::new(),
        asset_name: chosen_asset_name,
        asset_url,
        asset_size,
        expected_sha256,
        install_mode: install_mode.to_string(),
        can_auto_install,
        is_dev_build: is_dev_runtime(),
        fallback_reason: Some(reason),
    })
}

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    message_ko: &str,
) {
    let percent = match (stage, total_bytes) {
        ("verifying" | "installing", _) => 100,
        (_, Some(total)) if total > 0 => {
            ((downloaded_bytes.saturating_mul(100)) / total).min(100) as u8
        }
        _ => 0,
    };
    let _ = app.emit(
        "app-update-progress",
        UpdateProgressEvent {
            stage: stage.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
            message_ko: message_ko.to_string(),
        },
    );
}

fn sanitize_version_dir(version: &str) -> Result<String, String> {
    let trimmed = version.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || trimmed.contains("..")
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
    {
        return Err(format!("유효하지 않은 버전 경로 이름입니다: {version}"));
    }
    Ok(trimmed.to_string())
}

pub fn verify_file_sha256(path: &Path, expected_hex: &str) -> Result<String, String> {
    if !is_valid_sha256_hex(expected_hex) {
        return Err("예상 SHA-256 해시 형식이 올바르지 않습니다.".to_string());
    }
    let mut file = File::open(path).map_err(|e| format!("파일 열기 실패: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n =
            std::io::Read::read(&mut file, &mut buf).map_err(|e| format!("파일 읽기 실패: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let actual = to_lower_hex(&hasher.finalize());
    if actual != expected_hex.to_ascii_lowercase() {
        return Err(format!(
            "SHA-256 무결성 불일치 (기대: {}, 실제: {actual})",
            expected_hex.to_ascii_lowercase()
        ));
    }
    Ok(actual)
}

#[tauri::command]
pub async fn check_app_update(preferred_mode: Option<String>) -> Result<UpdateCheckResult, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let current_sv = SemVer::parse(&current_version)?;
    let install_mode = current_install_mode(preferred_mode.as_deref());

    match check_via_github_api(&current_version, &current_sv, &install_mode).await {
        Ok(res) => Ok(res),
        Err(api_err) => {
            let reason = if api_err == "GITHUB_API_RATE_LIMIT" {
                "GitHub API 요청 제한으로 릴리스 매니페스트(latest-release.json)로 확인했습니다."
                    .to_string()
            } else {
                format!("GitHub API 조회 실패로 릴리스 매니페스트로 전환했습니다: {api_err}")
            };
            match check_via_fallback_manifest(&current_version, &current_sv, &install_mode, reason)
                .await
            {
                Ok(res) => Ok(res),
                Err(fallback_err) => Err(format!(
                    "업데이트 확인에 실패했습니다. 네트워크 상태를 확인해 주세요. ({api_err} / {fallback_err})"
                )),
            }
        }
    }
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    request: InstallUpdateRequest,
) -> Result<InstallUpdateResult, String> {
    if !is_allowed_desktop_asset(&request.asset_name) {
        return Err(format!(
            "허용되지 않은 업데이트 파일입니다: {}",
            request.asset_name
        ));
    }
    if !is_valid_sha256_hex(&request.expected_sha256) {
        return Err("유효한 SHA-256 해시가 제공되지 않았습니다.".to_string());
    }
    let detected_mode = current_install_mode(None);
    let selected_mode = request.install_mode.as_deref().unwrap_or(&detected_mode);
    validate_install_mode_asset(selected_mode, &request.asset_name)?;
    if cfg!(target_os = "windows") {
        validate_windows_mode_transition(&detected_mode, selected_mode)?;
    }
    let (validated_url, url_tag, url_asset) = validate_asset_download_url(&request.asset_url)?;
    if url_asset != request.asset_name {
        return Err("요청한 파일명과 다운로드 URL이 일치하지 않습니다.".to_string());
    }
    if let Some(ref req_tag) = request.tag {
        if req_tag != &url_tag {
            return Err("요청한 태그와 다운로드 URL 태그가 일치하지 않습니다.".to_string());
        }
    }
    let requested_version = SemVer::parse(&request.version)?;
    let tagged_version = SemVer::parse(&url_tag)?;
    if requested_version != tagged_version {
        return Err(
            "요청한 대상 버전과 다운로드 URL의 릴리스 태그가 일치하지 않습니다.".to_string(),
        );
    }

    // Never trust client-supplied hash alone: re-verify against the release checksums file.
    let authoritative_sha256 = fetch_authoritative_sha256(&url_tag, &url_asset).await?;
    if authoritative_sha256 != request.expected_sha256.to_ascii_lowercase() {
        return Err(
            "클라이언트 해시와 릴리스 공식 SHA256SUMS.txt 해시가 일치하지 않아 다운로드를 중단했습니다."
                .to_string(),
        );
    }

    let safe_version = sanitize_version_dir(&request.version)?;
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("캐시 폴더 경로를 찾지 못했습니다: {e}"))?;
    let update_dir = cache_dir.join("updates").join(&safe_version);
    fs::create_dir_all(&update_dir).map_err(|e| format!("업데이트 작업 폴더 생성 실패: {e}"))?;

    let part_path = update_dir.join(format!("{url_asset}.part"));
    let final_path = update_dir.join(&url_asset);
    let _ = fs::remove_file(&part_path);

    emit_progress(
        &app,
        "downloading",
        0,
        None,
        "업데이트 파일을 다운로드하는 중입니다...",
    );

    let resp = send_get_with_allowlisted_redirects(
        validated_url,
        "application/octet-stream",
        Duration::from_secs(600),
    )
    .await
    .inspect_err(|e| {
        emit_progress(&app, "error", 0, None, e);
    })?;

    if !resp.status().is_success() {
        let msg = format!(
            "업데이트 파일 다운로드 실패 (HTTP {})",
            resp.status().as_u16()
        );
        emit_progress(&app, "error", 0, None, &msg);
        return Err(msg);
    }

    let total_bytes = resp.content_length();
    if let Some(declared) = total_bytes {
        if declared > MAX_UPDATE_ASSET_BYTES {
            let msg = "업데이트 파일 크기가 250 MiB 안전 제한을 초과했습니다.".to_string();
            emit_progress(&app, "error", 0, total_bytes, &msg);
            return Err(msg);
        }
    }

    let mut file =
        File::create(&part_path).map_err(|e| format!("임시 업데이트 파일 생성 실패: {e}"))?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    let mut resp = resp;

    while let Some(chunk) = resp.chunk().await.map_err(|e| {
        let _ = fs::remove_file(&part_path);
        let msg = format!("다운로드 스트림 오류: {e}");
        emit_progress(&app, "error", downloaded, total_bytes, &msg);
        msg
    })? {
        let next_total = downloaded.saturating_add(chunk.len() as u64);
        if next_total > MAX_UPDATE_ASSET_BYTES {
            drop(file);
            let _ = fs::remove_file(&part_path);
            let msg = "업데이트 파일 크기가 250 MiB 안전 제한을 초과해 중단했습니다.".to_string();
            emit_progress(&app, "error", downloaded, total_bytes, &msg);
            return Err(msg);
        }
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            let msg = format!("디스크 쓰기 실패: {e}");
            emit_progress(&app, "error", downloaded, total_bytes, &msg);
            return Err(msg);
        }
        hasher.update(&chunk);
        downloaded = next_total;

        if last_emit.elapsed() >= Duration::from_millis(120) || Some(downloaded) == total_bytes {
            emit_progress(
                &app,
                "downloading",
                downloaded,
                total_bytes,
                "업데이트 파일을 다운로드하는 중입니다...",
            );
            last_emit = Instant::now();
        }
    }

    file.flush()
        .map_err(|e| format!("임시 파일 플러시 실패: {e}"))?;
    drop(file);

    emit_progress(
        &app,
        "verifying",
        downloaded,
        total_bytes.or(Some(downloaded)),
        "SHA-256 무결성을 검증하는 중입니다...",
    );

    let actual_sha256 = to_lower_hex(&hasher.finalize());
    if actual_sha256 != authoritative_sha256 {
        let _ = fs::remove_file(&part_path);
        let msg = "다운로드한 업데이트 파일의 SHA-256 무결성 검증에 실패해 파일을 삭제했습니다."
            .to_string();
        emit_progress(&app, "error", downloaded, total_bytes, &msg);
        return Err(msg);
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path).map_err(|e| format!("검증된 파일 이동 실패: {e}"))?;

    // Double-check on disk after rename before executing or mounting.
    verify_file_sha256(&final_path, &authoritative_sha256)?;

    emit_progress(
        &app,
        "installing",
        downloaded,
        Some(downloaded),
        "업데이트를 적용하고 앱을 다시 시작하는 중입니다...",
    );

    // Re-detect immediately before execution so a stale UI choice cannot target another copy.
    let install_detected_mode = current_install_mode(None);
    validate_install_mode_asset(selected_mode, &request.asset_name)?;
    if cfg!(target_os = "windows") {
        validate_windows_mode_transition(&install_detected_mode, selected_mode)?;
    }

    apply_verified_update(
        &app,
        &update_dir,
        &final_path,
        &install_detected_mode,
        selected_mode,
        &request.version,
        &actual_sha256,
    )
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn schedule_app_exit(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(150));
        handle.exit(0);
    });
}

#[cfg(any(target_os = "windows", test))]
fn windows_update_attempt_id() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    format!("win-{millis}-{}", std::process::id())
}

#[cfg(any(target_os = "windows", test))]
fn windows_update_diagnostic_path(current_exe: &Path) -> PathBuf {
    current_exe.with_extension("update-state.json")
}

#[cfg(any(target_os = "windows", test))]
fn windows_update_recovery_path(current_exe: &Path) -> PathBuf {
    current_exe.with_extension("update-recovery.txt")
}

#[cfg(any(target_os = "windows", test))]
fn windows_update_backup_path(current_exe: &Path, attempt_id: &str) -> Result<PathBuf, String> {
    if attempt_id.is_empty()
        || attempt_id.len() > 96
        || !attempt_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err("업데이트 시도 ID 형식이 올바르지 않습니다.".to_string());
    }
    let file_name = current_exe
        .file_name()
        .ok_or_else(|| "현재 실행 파일 이름을 확인하지 못했습니다.".to_string())?
        .to_string_lossy();
    Ok(current_exe.with_file_name(format!("{file_name}.{attempt_id}.bak")))
}

#[cfg(any(target_os = "windows", test))]
fn existing_portable_backup(exe: &Path) -> Result<Option<PathBuf>, String> {
    let parent = exe.parent().ok_or("실행 폴더를 찾을 수 없습니다.")?;
    let file_name = exe
        .file_name()
        .ok_or("실행 파일 이름을 찾을 수 없습니다.")?;
    let prefix = format!("{}.", file_name.to_string_lossy().to_lowercase());
    let scan_error = |e| format!("이전 업데이트 백업을 확인할 수 없어 교체를 중단했습니다. {e}");
    for entry in fs::read_dir(parent).map_err(scan_error)? {
        let entry = entry.map_err(scan_error)?;
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if let Some(suffix) = name.strip_prefix(&prefix) {
            if (suffix == "bak" || suffix.ends_with(".bak"))
                && !entry.file_type().map_err(scan_error)?.is_dir()
            {
                return Ok(Some(entry.path()));
            }
        }
    }
    Ok(None)
}

#[cfg(any(target_os = "windows", test))]
fn write_windows_update_diagnostic(
    path: &Path,
    diagnostic: &WindowsUpdateDiagnostic,
) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(diagnostic)
        .map_err(|e| format!("업데이트 진단 정보 직렬화 실패: {e}"))?;
    fs::write(path, json).map_err(|e| format!("업데이트 진단 정보 기록 실패: {e}"))
}

#[cfg(any(target_os = "windows", test))]
fn read_windows_update_diagnostic(path: &Path) -> Result<WindowsUpdateDiagnostic, String> {
    let bytes = fs::read(path).map_err(|e| format!("업데이트 진단 정보를 읽지 못했습니다: {e}"))?;
    let bytes = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&bytes);
    serde_json::from_slice(bytes).map_err(|e| format!("업데이트 진단 정보 파싱 실패: {e}"))
}

#[cfg(target_os = "windows")]
fn wait_for_windows_helper_ready(
    child: &mut std::process::Child,
    path: &Path,
    attempt_id: &str,
    timeout: Duration,
) -> Result<(), String> {
    let started = Instant::now();
    while started.elapsed() < timeout {
        if let Ok(diagnostic) = read_windows_update_diagnostic(path) {
            if diagnostic.attempt_id == attempt_id && diagnostic.last_stage == "waiting_for_exit" {
                return Ok(());
            }
        }
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!(
                "업데이트 도우미가 준비 전 종료되었습니다(코드: {:?}). 기존 앱을 유지하고 검증된 파일 위치를 열었습니다.",
                status.code()
            ));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Err("업데이트 도우미가 제한 시간(15초) 내에 준비 상태를 확인하지 못해 기존 앱을 유지하고 검증된 파일 위치를 열었습니다.".to_string())
}

#[cfg(any(target_os = "windows", test))]
fn windows_startup_status(
    diagnostic: &WindowsUpdateDiagnostic,
    backup_pending: bool,
) -> WindowsUpdateStartupStatus {
    WindowsUpdateStartupStatus {
        attempt_id: diagnostic.attempt_id.clone(),
        target_version: diagnostic.target_version.clone(),
        last_stage: diagnostic.last_stage.clone(),
        error_code: diagnostic.error_code.clone(),
        backup_pending,
    }
}

#[cfg(any(target_os = "windows", test))]
fn windows_nsis_helper_script() -> &'static str {
    r#"$ErrorActionPreference = 'Stop'
$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
$failureCode = 'helper_initialization_failed'
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Write-State([string]$stage, [string]$errorCode) {
  $payload = [ordered]@{
    schemaVersion = 1
    attemptId = $env:WL_ATTEMPT_ID
    previousVersion = $env:WL_PREVIOUS_VERSION
    targetVersion = $env:WL_TARGET_VERSION
    detectedMode = $env:WL_DETECTED_MODE
    selectedMode = $env:WL_SELECTED_MODE
    lastStage = $stage
    elapsedMs = [uint64]$stopwatch.ElapsedMilliseconds
    errorCode = $(if ($errorCode) { $errorCode } else { $null })
  }
  [System.IO.File]::WriteAllText($env:WL_STATE_FILE, ($payload | ConvertTo-Json -Compress), $utf8)
}
function Write-Recovery {
  $text = "Wraeclast Ledger update did not finish.`r`nRun the verified installer shown in Explorer again, or download it from the official GitHub release.`r`nDiagnostic: $env:WL_ATTEMPT_ID / $failureCode"
  [System.IO.File]::WriteAllText($env:WL_RECOVERY_FILE, $text, $utf8)
}
function Test-TargetVersion([string]$actual, [string]$target) {
  if ([string]::IsNullOrWhiteSpace($actual)) { return $false }
  $actualCore = ($actual -split '[ +\-]')[0]
  $targetCore = ($target -split '[ +\-]')[0]
  return ($actualCore -eq $targetCore -or $actualCore -eq ($targetCore + '.0'))
}
function Test-StartupConfirmed {
  try {
    $state = Get-Content -LiteralPath $env:WL_STATE_FILE -Raw | ConvertFrom-Json
    return ($state.lastStage -eq 'startup_confirmed')
  } catch { return $false }
}
try {
  Write-State 'waiting_for_exit' $null
  $targetPid = [int]$env:WL_PID
  $exited = $false
  for ($i = 0; $i -lt 150; $i++) {
    if (-not (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) { $exited = $true; break }
    Start-Sleep -Milliseconds 200
  }
  if (-not $exited) {
    $failureCode = 'process_exit_timeout'
    throw 'The running app did not exit before the safety timeout.'
  }

  $failureCode = 'installer_start_failed'
  Write-State 'running_installer' $null
  $installerArgs = @('/S', ('/D=' + $env:WL_TARGET_DIR))
  $proc = Start-Process -FilePath $env:WL_INSTALLER -ArgumentList $installerArgs -Wait -PassThru
  if ($proc.ExitCode -ne 0) {
    $failureCode = 'installer_exit_nonzero'
    throw "Installer exit code: $($proc.ExitCode)"
  }

  $failureCode = 'installed_target_missing'
  if (-not (Test-Path -LiteralPath $env:WL_TARGET_EXE -PathType Leaf)) {
    throw 'The installed executable was not found at the running app target.'
  }
  $failureCode = 'installed_version_mismatch'
  $actualVersion = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:WL_TARGET_EXE).ProductVersion
  if (-not (Test-TargetVersion $actualVersion $env:WL_TARGET_VERSION)) {
    throw "Installed version did not match target: $actualVersion"
  }

  $failureCode = 'relaunch_failed'
  # Hand off the state file before starting the app. Only the app writes success.
  Write-State 'awaiting_startup_confirmation' $null
  $launched = Start-Process -FilePath $env:WL_TARGET_EXE -PassThru
  Start-Sleep -Seconds 3
  if ($launched.HasExited -and -not (Test-StartupConfirmed)) { throw 'The updated app exited before startup confirmation.' }
  exit 0
} catch {
  try { Write-State 'failed' $failureCode } catch {}
  try { Write-Recovery } catch {}
  try { Start-Process explorer.exe -ArgumentList '/select,', ('"' + $env:WL_INSTALLER + '"') } catch {}
  exit 1
}
"#
}

#[cfg(any(target_os = "windows", test))]
fn windows_portable_helper_script() -> &'static str {
    r#"$ErrorActionPreference = 'Stop'
$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
$failureCode = 'helper_initialization_failed'
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Write-State([string]$stage, [string]$errorCode) {
  $payload = [ordered]@{
    schemaVersion = 1
    attemptId = $env:WL_ATTEMPT_ID
    previousVersion = $env:WL_PREVIOUS_VERSION
    targetVersion = $env:WL_TARGET_VERSION
    detectedMode = $env:WL_DETECTED_MODE
    selectedMode = $env:WL_SELECTED_MODE
    lastStage = $stage
    elapsedMs = [uint64]$stopwatch.ElapsedMilliseconds
    errorCode = $(if ($errorCode) { $errorCode } else { $null })
  }
  [System.IO.File]::WriteAllText($env:WL_STATE_FILE, ($payload | ConvertTo-Json -Compress), $utf8)
}
function Write-Recovery {
  $text = "Wraeclast Ledger portable update was rolled back or needs manual recovery.`r`nKeep the .bak file until the original app is running.`r`nDiagnostic: $env:WL_ATTEMPT_ID / $failureCode"
  [System.IO.File]::WriteAllText($env:WL_RECOVERY_FILE, $text, $utf8)
}
$backedUp = $false
function Test-TargetVersion([string]$actual, [string]$target) {
  if ([string]::IsNullOrWhiteSpace($actual)) { return $false }
  $actualCore = ($actual -split '[ +\-]')[0]
  $targetCore = ($target -split '[ +\-]')[0]
  return ($actualCore -eq $targetCore -or $actualCore -eq ($targetCore + '.0'))
}
function Test-StartupConfirmed {
  try {
    $state = Get-Content -LiteralPath $env:WL_STATE_FILE -Raw | ConvertFrom-Json
    return ($state.lastStage -eq 'startup_confirmed')
  } catch { return $false }
}
try {
  Write-State 'waiting_for_exit' $null
  $targetPid = [int]$env:WL_PID
  $exited = $false
  for ($i = 0; $i -lt 150; $i++) {
    if (-not (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) { $exited = $true; break }
    Start-Sleep -Milliseconds 200
  }
  if (-not $exited) {
    $failureCode = 'process_exit_timeout'
    throw 'The running app did not exit before the safety timeout.'
  }

  $failureCode = 'portable_version_mismatch'
  $actualVersion = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:WL_NEW_EXE).ProductVersion
  if (-not (Test-TargetVersion $actualVersion $env:WL_TARGET_VERSION)) {
    throw "Portable version did not match target: $actualVersion"
  }
  $failureCode = 'backup_already_exists'
  $prefix = [IO.Path]::GetFileName($env:WL_TARGET_EXE) + '.'
  $dir = [IO.Path]::GetDirectoryName($env:WL_TARGET_EXE)
  $leftover = Get-ChildItem -LiteralPath $dir -File -Force | Where-Object {
    $_.Name.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -and
      $_.Name.EndsWith('.bak', [StringComparison]::OrdinalIgnoreCase)
  } | Select-Object -First 1
  if ($leftover) {
    throw 'A previous update backup still exists.'
  }

  function Invoke-WithRetry([scriptblock]$Action, [int]$Attempts = 10, [int]$DelayMs = 250) {
    for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
      try {
        & $Action
        return
      } catch {
        if ($attempt -ge $Attempts) { throw }
        Start-Sleep -Milliseconds $DelayMs
      }
    }
  }

  $failureCode = 'portable_backup_failed'
  Invoke-WithRetry { Move-Item -LiteralPath $env:WL_TARGET_EXE -Destination $env:WL_BAK_EXE }
  $backedUp = $true
  $failureCode = 'portable_replace_failed'
  Invoke-WithRetry { Move-Item -LiteralPath $env:WL_NEW_EXE -Destination $env:WL_TARGET_EXE }
  $failureCode = 'relaunch_failed'
  # Hand off the state file before starting the app. Only the app writes success.
  Write-State 'awaiting_startup_confirmation' $null
  $launched = Start-Process -FilePath $env:WL_TARGET_EXE -PassThru
  Start-Sleep -Seconds 5
  if ($launched.HasExited -and -not (Test-StartupConfirmed)) { throw 'The updated portable app exited before startup confirmation.' }
  exit 0
} catch {
  try {
    if ($backedUp -and (Test-Path -LiteralPath $env:WL_BAK_EXE)) {
      if (Test-Path -LiteralPath $env:WL_TARGET_EXE) {
        Invoke-WithRetry { Remove-Item -LiteralPath $env:WL_TARGET_EXE -Force }
      }
      Invoke-WithRetry { Move-Item -LiteralPath $env:WL_BAK_EXE -Destination $env:WL_TARGET_EXE }
      Start-Process -FilePath $env:WL_TARGET_EXE
    }
  } catch { $failureCode = 'rollback_failed' }
  try { Write-State 'failed' $failureCode } catch {}
  try { Write-Recovery } catch {}
  try { Start-Process explorer.exe -ArgumentList '/select,', ('"' + $env:WL_RECOVERY_FILE + '"') } catch {}
  exit 1
}
"#
}

#[tauri::command]
pub fn confirm_windows_update_started() -> Result<Option<WindowsUpdateStartupStatus>, String> {
    #[cfg(target_os = "windows")]
    {
        let current_exe = std::env::current_exe()
            .map_err(|e| format!("현재 실행 파일 경로를 확인하지 못했습니다: {e}"))?;
        let state_path = windows_update_diagnostic_path(&current_exe);
        if !state_path.is_file() {
            return Ok(None);
        }
        let mut diagnostic = read_windows_update_diagnostic(&state_path)?;
        let backup_pending = diagnostic.selected_mode == INSTALL_MODE_WINDOWS_PORTABLE
            && existing_portable_backup(&current_exe)?.is_some();
        if !matches!(
            diagnostic.last_stage.as_str(),
            "relaunch_started" | "awaiting_startup_confirmation"
        ) || diagnostic.target_version != env!("CARGO_PKG_VERSION")
        {
            return Ok(Some(windows_startup_status(&diagnostic, backup_pending)));
        }
        if diagnostic.selected_mode == INSTALL_MODE_WINDOWS_PORTABLE {
            let backup = windows_update_backup_path(&current_exe, &diagnostic.attempt_id)?;
            if backup.exists() {
                fs::remove_file(&backup)
                    .map_err(|e| format!("확인된 업데이트 백업 정리 실패: {e}"))?;
            }
        }
        diagnostic.last_stage = "startup_confirmed".to_string();
        diagnostic.error_code = None;
        write_windows_update_diagnostic(&state_path, &diagnostic)?;
        let _ = fs::remove_file(windows_update_recovery_path(&current_exe));
        return Ok(Some(windows_startup_status(&diagnostic, false)));
    }
    #[cfg(not(target_os = "windows"))]
    Ok(None)
}

#[cfg(target_os = "windows")]
fn apply_verified_update(
    app: &AppHandle,
    update_dir: &Path,
    verified_file: &Path,
    detected_mode: &str,
    selected_mode: &str,
    target_version: &str,
    verified_sha256: &str,
) -> Result<InstallUpdateResult, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const DETACHED_PROCESS: u32 = 0x0000_0008;

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("현재 실행 파일 경로를 확인하지 못했습니다: {e}"))?;
    let pid = std::process::id().to_string();
    let attempt_id = windows_update_attempt_id();
    let state_path = windows_update_diagnostic_path(&current_exe);
    let recovery_path = windows_update_recovery_path(&current_exe);
    let diagnostic = WindowsUpdateDiagnostic {
        schema_version: 1,
        attempt_id: attempt_id.clone(),
        previous_version: env!("CARGO_PKG_VERSION").to_string(),
        target_version: target_version.to_string(),
        detected_mode: detected_mode.to_string(),
        selected_mode: selected_mode.to_string(),
        last_stage: "helper_prepared".to_string(),
        elapsed_ms: 0,
        error_code: None,
    };
    if let Err(err) = write_windows_update_diagnostic(&state_path, &diagnostic) {
        let _ = Command::new("explorer.exe")
            .arg("/select,")
            .arg(verified_file)
            .spawn();
        return Err(format!(
            "업데이트 진단 파일을 현재 실행 폴더에 기록하지 못해 자동 교체를 중단했습니다({err}). 기존 앱은 그대로이며 검증된 파일 위치를 열었습니다."
        ));
    }

    if selected_mode == INSTALL_MODE_WINDOWS_NSIS {
        let target_dir = current_exe
            .parent()
            .ok_or_else(|| "현재 NSIS 설치 폴더를 확인하지 못했습니다.".to_string())?;
        let script_path = update_dir.join("apply-nsis-update.ps1");
        fs::write(&script_path, windows_nsis_helper_script())
            .map_err(|e| format!("업데이트 스크립트 생성 실패: {e}"))?;

        let spawn_result = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(&script_path)
            .env("WL_PID", &pid)
            .env("WL_INSTALLER", verified_file)
            .env("WL_TARGET_EXE", &current_exe)
            .env("WL_TARGET_DIR", target_dir)
            .env("WL_ATTEMPT_ID", &attempt_id)
            .env("WL_PREVIOUS_VERSION", env!("CARGO_PKG_VERSION"))
            .env("WL_TARGET_VERSION", target_version)
            .env("WL_DETECTED_MODE", detected_mode)
            .env("WL_SELECTED_MODE", selected_mode)
            .env("WL_STATE_FILE", &state_path)
            .env("WL_RECOVERY_FILE", &recovery_path)
            .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        let mut child = match spawn_result {
            Ok(child) => child,
            Err(err) => {
                let mut failed = diagnostic;
                failed.last_stage = "failed".to_string();
                failed.error_code = Some("helper_spawn_failed".to_string());
                let _ = write_windows_update_diagnostic(&state_path, &failed);
                let _ = Command::new("explorer.exe")
                    .arg("/select,")
                    .arg(verified_file)
                    .spawn();
                return Err(format!(
                    "NSIS 설치 도우미 실행 실패: {err}. 검증된 설치 파일 위치를 열었습니다."
                ));
            }
        };
        if let Err(err) = wait_for_windows_helper_ready(
            &mut child,
            &state_path,
            &attempt_id,
            Duration::from_secs(15),
        ) {
            let _ = child.kill();
            let mut failed = diagnostic;
            failed.last_stage = "failed".to_string();
            failed.error_code = Some("helper_not_ready".to_string());
            let _ = write_windows_update_diagnostic(&state_path, &failed);
            let _ = Command::new("explorer.exe")
                .arg("/select,")
                .arg(verified_file)
                .spawn();
            return Err(err);
        }

        schedule_app_exit(app);
        return Ok(InstallUpdateResult {
            action: "relaunching".to_string(),
            message_ko: "SHA-256 검증을 마쳤고 설치 도우미에 전달했습니다. 실제 설치와 재시작은 다음 실행에서 확인됩니다.".to_string(),
            file_path: verified_file.to_string_lossy().into_owned(),
            verified_sha256: verified_sha256.to_string(),
            attempt_id: Some(attempt_id),
            diagnostic_file_name: state_path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned()),
            backup_pending: Some(false),
        });
    }

    let staged_new = current_exe.with_extension("exe.new");
    let backup_exe = windows_update_backup_path(&current_exe, &attempt_id)?;
    if let Some(leftover) = existing_portable_backup(&current_exe)? {
        let mut failed = diagnostic;
        failed.last_stage = "failed".to_string();
        failed.error_code = Some("backup_already_exists".to_string());
        let _ = write_windows_update_diagnostic(&state_path, &failed);
        let _ = Command::new("explorer.exe")
            .arg("/select,")
            .arg(&leftover)
            .spawn();
        return Err("이전 업데이트 백업이 남아 있어 원본 보존을 위해 교체를 중단했습니다. 열린 폴더에서 선택된 .bak 파일과 실행 상태를 확인해 주세요.".to_string());
    }
    if let Err(err) = fs::copy(verified_file, &staged_new) {
        let mut failed = diagnostic;
        failed.last_stage = "failed".to_string();
        failed.error_code = Some("target_not_writable".to_string());
        let _ = write_windows_update_diagnostic(&state_path, &failed);
        let _ = Command::new("explorer.exe")
            .arg("/select,")
            .arg(verified_file)
            .spawn();
        return Err(format!(
            "현재 실행 폴더에 쓰기 권한이 없어 자동 교체를 건너뛰었습니다({err}). 다운로드한 파일 위치를 열었습니다."
        ));
    }

    let script_path = update_dir.join("apply-portable-update.ps1");
    fs::write(&script_path, windows_portable_helper_script())
        .map_err(|e| format!("포터블 교체 스크립트 생성 실패: {e}"))?;

    let spawn_result = Command::new("powershell.exe")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script_path)
        .env("WL_PID", &pid)
        .env("WL_TARGET_EXE", &current_exe)
        .env("WL_NEW_EXE", &staged_new)
        .env("WL_BAK_EXE", &backup_exe)
        .env("WL_ATTEMPT_ID", &attempt_id)
        .env("WL_PREVIOUS_VERSION", env!("CARGO_PKG_VERSION"))
        .env("WL_TARGET_VERSION", target_version)
        .env("WL_DETECTED_MODE", detected_mode)
        .env("WL_SELECTED_MODE", selected_mode)
        .env("WL_STATE_FILE", &state_path)
        .env("WL_RECOVERY_FILE", &recovery_path)
        .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let mut child = match spawn_result {
        Ok(child) => child,
        Err(err) => {
            let _ = fs::remove_file(&staged_new);
            let mut failed = diagnostic;
            failed.last_stage = "failed".to_string();
            failed.error_code = Some("helper_spawn_failed".to_string());
            let _ = write_windows_update_diagnostic(&state_path, &failed);
            let _ = Command::new("explorer.exe")
                .arg("/select,")
                .arg(verified_file)
                .spawn();
            return Err(format!(
                "포터블 교체 도우미 실행 실패: {err}. 기존 앱은 그대로이며 검증된 파일 위치를 열었습니다."
            ));
        }
    };
    if let Err(err) = wait_for_windows_helper_ready(
        &mut child,
        &state_path,
        &attempt_id,
        Duration::from_secs(15),
    ) {
        let _ = child.kill();
        let _ = fs::remove_file(&staged_new);
        let mut failed = diagnostic;
        failed.last_stage = "failed".to_string();
        failed.error_code = Some("helper_not_ready".to_string());
        let _ = write_windows_update_diagnostic(&state_path, &failed);
        let _ = Command::new("explorer.exe")
            .arg("/select,")
            .arg(verified_file)
            .spawn();
        return Err(err);
    }

    schedule_app_exit(app);
    Ok(InstallUpdateResult {
        action: "relaunching".to_string(),
        message_ko: "SHA-256 검증을 마쳤고 교체 도우미에 전달했습니다. 새 앱 시작 확인 전까지 원본 백업을 보존합니다.".to_string(),
        file_path: verified_file.to_string_lossy().into_owned(),
        verified_sha256: verified_sha256.to_string(),
        attempt_id: Some(attempt_id),
        diagnostic_file_name: state_path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned()),
        backup_pending: Some(true),
    })
}

#[cfg(target_os = "macos")]
fn apply_verified_update(
    app: &AppHandle,
    update_dir: &Path,
    verified_file: &Path,
    _detected_mode: &str,
    _selected_mode: &str,
    _target_version: &str,
    verified_sha256: &str,
) -> Result<InstallUpdateResult, String> {
    let exe_path = std::env::current_exe().ok();
    let target_bundle = exe_path
        .as_deref()
        .and_then(extract_macos_app_bundle)
        .filter(|bundle| is_writable_macos_bundle(bundle));

    let Some(target_app) = target_bundle else {
        Command::new("open")
            .arg(verified_file)
            .spawn()
            .map_err(|e| format!("검증된 DMG를 열지 못했습니다: {e}"))?;
        return Ok(InstallUpdateResult {
            action: "opened_dmg".to_string(),
            message_ko: "검증된 DMG 파일을 열었습니다. 앱 아이콘을 응용 프로그램 폴더로 끌어다 덮어써 주세요."
                .to_string(),
            file_path: verified_file.to_string_lossy().into_owned(),
            verified_sha256: verified_sha256.to_string(),
            attempt_id: None,
            diagnostic_file_name: None,
            backup_pending: None,
        });
    };

    let script_path = update_dir.join("apply-macos-update.sh");
    let mount_dir = update_dir.join("mnt");
    // Place backup alongside target_app on the same volume so `mv` uses atomic rename(2).
    let backup_app = target_app
        .parent()
        .map(|parent| {
            parent.join(format!(
                ".Wraeclast-Ledger-backup-{}.app",
                std::process::id()
            ))
        })
        .unwrap_or_else(|| update_dir.join("Wraeclast-Ledger-backup.app"));
    let log_path = update_dir.join("apply-macos-update.log");
    let pid = std::process::id().to_string();

    let sh_script = r#"#!/bin/sh
set -eu
exec > "$WL_LOG_PATH" 2>&1
UPDATED=0
SWAPPED=0
i=0
while kill -0 "$WL_PID" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 150 ]; then
    exit 1
  fi
  sleep 0.2
done
cleanup() {
  hdiutil detach "$WL_MOUNT_DIR" -quiet 2>/dev/null || hdiutil detach "$WL_MOUNT_DIR" -force -quiet 2>/dev/null || true
  if [ "$UPDATED" -ne 1 ]; then
    if [ "$SWAPPED" -eq 1 ] && [ -d "$WL_BACKUP_APP" ] && [ ! -d "$WL_TARGET_APP" ]; then
      mv "$WL_BACKUP_APP" "$WL_TARGET_APP" || true
    fi
    if [ -d "$WL_TARGET_APP" ] && ! kill -0 "$WL_PID" 2>/dev/null; then
      open -n "$WL_TARGET_APP" || true
    fi
    open "$WL_DMG_PATH" || true
  fi
}
trap cleanup EXIT
rm -rf "$WL_MOUNT_DIR"
mkdir -p "$WL_MOUNT_DIR"
hdiutil attach -nobrowse -readonly -mountpoint "$WL_MOUNT_DIR" "$WL_DMG_PATH"
SRC_APP=""
for candidate in "$WL_MOUNT_DIR"/*.app; do
  if [ -d "$candidate" ]; then
    SRC_APP="$candidate"
    break
  fi
done
if [ -z "$SRC_APP" ]; then
  exit 1
fi
codesign --verify --deep --strict "$SRC_APP"
rm -rf "$WL_BACKUP_APP"
mv "$WL_TARGET_APP" "$WL_BACKUP_APP"
SWAPPED=1
if ditto "$SRC_APP" "$WL_TARGET_APP"; then
  UPDATED=1
  rm -rf "$WL_BACKUP_APP" || true
else
  rm -rf "$WL_TARGET_APP" || true
  mv "$WL_BACKUP_APP" "$WL_TARGET_APP" || true
  exit 1
fi
hdiutil detach "$WL_MOUNT_DIR" -quiet 2>/dev/null || hdiutil detach "$WL_MOUNT_DIR" -force -quiet 2>/dev/null || true
trap - EXIT
open -n "$WL_TARGET_APP"
"#;

    fs::write(&script_path, sh_script)
        .map_err(|e| format!("macOS 업데이트 스크립트 생성 실패: {e}"))?;

    Command::new("/bin/sh")
        .arg(&script_path)
        .env("WL_PID", &pid)
        .env("WL_DMG_PATH", verified_file)
        .env("WL_TARGET_APP", &target_app)
        .env("WL_MOUNT_DIR", &mount_dir)
        .env("WL_BACKUP_APP", &backup_app)
        .env("WL_LOG_PATH", &log_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("macOS 업데이트 도우미 실행 실패: {e}"))?;

    schedule_app_exit(app);
    Ok(InstallUpdateResult {
        action: "relaunching".to_string(),
        message_ko: "SHA-256 및 코드 서명 검증 후 앱을 교체하고 다시 시작합니다.".to_string(),
        file_path: verified_file.to_string_lossy().into_owned(),
        verified_sha256: verified_sha256.to_string(),
        attempt_id: None,
        diagnostic_file_name: None,
        backup_pending: None,
    })
}

#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
fn apply_verified_update(
    _app: &AppHandle,
    _update_dir: &Path,
    _verified_file: &Path,
    _detected_mode: &str,
    _selected_mode: &str,
    _target_version: &str,
    _verified_sha256: &str,
) -> Result<InstallUpdateResult, String> {
    Err("현재 운영체제에서는 자동 설치를 지원하지 않습니다. GitHub 릴리스 페이지에서 직접 내려받아 주세요.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_parses_and_compares_versions_and_prereleases() {
        let v103 = SemVer::parse("v1.0.3").unwrap();
        let v104 = SemVer::parse("1.0.4").unwrap();
        let v104_rc1 = SemVer::parse("v1.0.4-rc.1").unwrap();
        let v104_rc2 = SemVer::parse("1.0.4-rc.2").unwrap();
        let v104_alpha = SemVer::parse("1.0.4-alpha").unwrap();
        let v104_alpha1 = SemVer::parse("1.0.4-alpha.1").unwrap();
        let v104_num = SemVer::parse("1.0.4-1").unwrap();
        let v104_build = SemVer::parse("1.0.4+build.99").unwrap();

        assert!(v104 > v103);
        assert!(v104 > v104_rc1);
        assert!(v104_rc2 > v104_rc1);
        assert!(v104_alpha1 > v104_alpha);
        assert!(v104_alpha > v104_num);
        assert_eq!(v104, v104_build);
        assert!(v104_rc1.is_prerelease());
        assert!(!v104.is_prerelease());

        assert!(SemVer::parse("").is_err());
        assert!(SemVer::parse("1.0").is_err());
        assert!(SemVer::parse("01.0.0").is_err());
        assert!(SemVer::parse("1.0.4-").is_err());
        assert!(SemVer::parse("1.0.4-01").is_err());
    }

    #[test]
    fn parses_sha256sums_txt_and_ignores_invalid_lines() {
        let sample = format!(
            "# comment\n{}  Wraeclast-Ledger-macos-arm64.dmg\n{} *Wraeclast-Ledger-windows-x64-setup.exe\nbadhash  foo.exe\n{}  ../evil.exe\n",
            "A".repeat(64),
            "b".repeat(64),
            "c".repeat(64),
        );
        let parsed = parse_sha256sums(&sample);
        assert_eq!(
            parsed
                .get("Wraeclast-Ledger-macos-arm64.dmg")
                .map(String::as_str),
            Some("a".repeat(64).as_str())
        );
        assert_eq!(
            parsed
                .get("Wraeclast-Ledger-windows-x64-setup.exe")
                .map(String::as_str),
            Some("b".repeat(64).as_str())
        );
        assert!(!parsed.contains_key("foo.exe"));
        assert!(!parsed.contains_key("../evil.exe"));
    }

    #[test]
    fn parses_latest_release_manifest_json() {
        let digest = "d".repeat(64);
        let json = format!(
            r#"{{
              "version": "1.0.4",
              "tag": "v1.0.4",
              "publishedAt": "2026-12-14T00:00:00Z",
              "notesUrl": "https://github.com/Ochichan/poe2helper/releases/tag/v1.0.4",
              "assets": {{
                "Wraeclast-Ledger-macos-arm64.dmg": {{
                  "sha256": "{digest}",
                  "size": 12345678,
                  "url": "https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/Wraeclast-Ledger-macos-arm64.dmg"
                }}
              }}
            }}"#
        );
        let manifest = parse_latest_release_manifest(&json).unwrap();
        assert_eq!(manifest.version, "1.0.4");
        assert_eq!(manifest.tag, "v1.0.4");
        assert_eq!(
            manifest
                .assets
                .get("Wraeclast-Ledger-macos-arm64.dmg")
                .unwrap()
                .sha256,
            digest
        );
    }

    #[test]
    fn rejects_spoofed_urls_and_allows_exact_ochichan_release_urls() {
        assert!(validate_metadata_url(
            "https://api.github.com/repos/Ochichan/poe2helper/releases/latest"
        )
        .is_ok());
        assert!(validate_metadata_url(
            "https://github.com/Ochichan/poe2helper/releases/latest/download/latest-release.json"
        )
        .is_ok());
        assert!(validate_metadata_url(
            "https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/SHA256SUMS.txt"
        )
        .is_ok());

        // Reject HTTP, other repos, query strings, traversal, port, credentials
        assert!(validate_metadata_url(
            "http://api.github.com/repos/Ochichan/poe2helper/releases/latest"
        )
        .is_err());
        assert!(validate_metadata_url(
            "https://api.github.com/repos/Attacker/poe2helper/releases/latest"
        )
        .is_err());
        assert!(validate_metadata_url(
            "https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/SHA256SUMS.txt?x=1"
        )
        .is_err());

        assert!(validate_asset_download_url(
            "https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/Wraeclast-Ledger-windows-x64-setup.exe"
        )
        .is_ok());
        assert!(validate_asset_download_url(
            "https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/Wraeclast-Ledger-macos-arm64.dmg"
        )
        .is_ok());

        assert!(validate_asset_download_url(
            "https://github.com/Other/poe2helper/releases/download/v1.0.4/Wraeclast-Ledger-macos-arm64.dmg"
        )
        .is_err());
        assert!(validate_asset_download_url(
            "https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/arbitrary.exe"
        )
        .is_err());
        assert!(validate_asset_download_url(
            "https://github.com/Ochichan/poe2helper/releases/download/..%2f/Wraeclast-Ledger-macos-arm64.dmg"
        )
        .is_err());
        assert!(validate_asset_download_url(
            "http://github.com/Ochichan/poe2helper/releases/download/v1.0.4/Wraeclast-Ledger-macos-arm64.dmg"
        )
        .is_err());
    }

    #[test]
    fn validates_redirect_allowlist_strictly() {
        let origin = Url::parse(
            "https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/Wraeclast-Ledger-macos-arm64.dmg",
        )
        .unwrap();

        assert!(validate_redirect_url(
            &origin,
            "https://objects.githubusercontent.com/github-production-release-asset-2e65be/12345"
        )
        .is_ok());
        assert!(validate_redirect_url(
            &origin,
            "https://release-assets.githubusercontent.com/github-production-release-asset/12345?sig=abc"
        )
        .is_ok());
        // Real GitHub Releases 302 redirect shape includes URL-encoded `%2F` in query params
        // (e.g. `rsct=application%2Foctet-stream` and base64 SAS `sig=...%2F...`).
        assert!(validate_redirect_url(
            &origin,
            "https://release-assets.githubusercontent.com/github-production-release-asset/1486849989/847f9d2e-3fc5-43aa-b7a3-a5e448e09ffe?sp=r&sv=2018-11-09&rsct=application%2Foctet-stream&sig=y1F26J4bxi1751ym3RuHpYA7h07o17k%2F6Bre%2Fj0x0l4%3D&response-content-disposition=attachment%3B%20filename%3DWraeclast-Ledger-macos-arm64.dmg&response-content-type=application%2Foctet-stream"
        )
        .is_ok());
        assert!(validate_redirect_url(
            &origin,
            "https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/Wraeclast-Ledger-macos-arm64.dmg"
        )
        .is_ok());

        // Path traversal / encoded slashes in path and null bytes in query remain rejected.
        assert!(validate_redirect_url(
            &origin,
            "https://github.com/Ochichan/poe2helper/releases/../evil"
        )
        .is_err());
        assert!(validate_redirect_url(
            &origin,
            "https://release-assets.githubusercontent.com/github-production-release-asset/..%2fsecret"
        )
        .is_err());
        assert!(validate_redirect_url(
            &origin,
            "https://release-assets.githubusercontent.com/asset/1?x=%00"
        )
        .is_err());

        assert!(
            validate_redirect_url(&origin, "http://objects.githubusercontent.com/file").is_err()
        );
        assert!(validate_redirect_url(&origin, "https://evil.example.com/payload.dmg").is_err());
        assert!(validate_redirect_url(
            &origin,
            "https://github.com/other/repo/releases/download/v1/x"
        )
        .is_err());
        assert!(validate_redirect_url(
            &origin,
            "https://user:pass@objects.githubusercontent.com/a"
        )
        .is_err());
        assert!(
            validate_redirect_url(&origin, "https://objects.githubusercontent.com:8443/a").is_err()
        );
    }

    #[test]
    fn detects_windows_install_modes_and_macos_bundles() {
        let local_app_data = Path::new(r"C:\Users\Exile\AppData\Local");
        assert_eq!(
            detect_windows_install_mode(
                Path::new(r"C:\Users\Exile\AppData\Local\Wraeclast Ledger\poe2helper.exe"),
                Some(local_app_data),
                false
            ),
            INSTALL_MODE_WINDOWS_NSIS
        );
        assert_eq!(
            detect_windows_install_mode(
                Path::new(r"D:\Games\Wraeclast\poe2helper.exe"),
                Some(local_app_data),
                true
            ),
            INSTALL_MODE_WINDOWS_NSIS
        );
        assert_eq!(
            detect_windows_install_mode(
                Path::new(r"D:\Downloads\Wraeclast-Ledger-windows-x64-portable.exe"),
                Some(local_app_data),
                false
            ),
            INSTALL_MODE_WINDOWS_PORTABLE
        );

        assert_eq!(
            extract_macos_app_bundle(Path::new(
                "/Applications/Wraeclast Ledger.app/Contents/MacOS/poe2helper"
            )),
            Some(PathBuf::from("/Applications/Wraeclast Ledger.app"))
        );
        assert_eq!(
            extract_macos_app_bundle(Path::new(
                "/Users/ochi/repo/src-tauri/target/debug/poe2helper"
            )),
            None
        );
    }

    #[test]
    fn rejects_install_assets_and_windows_targets_that_do_not_match() {
        assert!(
            validate_install_mode_asset(INSTALL_MODE_WINDOWS_PORTABLE, ASSET_WINDOWS_PORTABLE)
                .is_ok()
        );
        assert!(
            validate_install_mode_asset(INSTALL_MODE_WINDOWS_NSIS, ASSET_WINDOWS_PORTABLE).is_err()
        );
        assert!(validate_install_mode_asset(INSTALL_MODE_MACOS_DMG, ASSET_MACOS_DMG).is_ok());
        assert!(validate_windows_mode_transition(
            INSTALL_MODE_WINDOWS_PORTABLE,
            INSTALL_MODE_WINDOWS_PORTABLE
        )
        .is_ok());
        assert!(validate_windows_mode_transition(
            INSTALL_MODE_WINDOWS_PORTABLE,
            INSTALL_MODE_WINDOWS_NSIS
        )
        .is_err());
    }

    #[test]
    fn windows_helpers_abort_on_exit_timeout_and_preserve_backup_until_confirmation() {
        let nsis = windows_nsis_helper_script();
        let portable = windows_portable_helper_script();

        assert!(nsis.contains("process_exit_timeout"));
        assert!(nsis.contains("if (-not $exited)"));
        assert!(nsis.contains("installer_exit_nonzero"));
        assert!(nsis.contains("installed_version_mismatch"));
        assert!(nsis.contains("('/D=' + $env:WL_TARGET_DIR)"));
        assert!(nsis.contains("Test-TargetVersion"));
        assert!(!nsis.contains("actualVersion.StartsWith"));
        assert!(nsis.contains("awaiting_startup_confirmation"));

        assert!(portable.contains("process_exit_timeout"));
        assert!(portable.contains("portable_version_mismatch"));
        assert!(portable.contains("backup_already_exists"));
        assert!(portable.contains("$backedUp = $true"));
        assert!(portable.contains("if ($backedUp -and"));
        assert!(portable
            .contains("Move-Item -LiteralPath $env:WL_BAK_EXE -Destination $env:WL_TARGET_EXE"));
        assert!(portable.contains("awaiting_startup_confirmation"));

        assert!(!portable.contains("Remove-Item -LiteralPath $env:WL_BAK_EXE"));
    }

    #[test]
    fn windows_helpers_cannot_overwrite_the_apps_confirmation_after_launch() {
        for script in [
            windows_nsis_helper_script(),
            windows_portable_helper_script(),
        ] {
            let (before, after) = script
                .split_once("$launched = Start-Process -FilePath $env:WL_TARGET_EXE")
                .unwrap();
            assert!(before
                .trim_end()
                .ends_with("Write-State 'awaiting_startup_confirmation' $null"));
            let success = after.split_once("exit 0").unwrap().0;
            assert!(!success.contains("Write-State"));
            assert!(success.contains("Test-StartupConfirmed"));
            assert!(success.contains("$launched.HasExited"));
        }
    }

    #[test]
    fn previous_attempt_and_legacy_backups_block_portable_replacement() {
        let dir = std::env::temp_dir().join(format!("수첩 백업 {}", windows_update_attempt_id()));
        fs::create_dir(&dir).unwrap();
        let exe = dir.join("Ledger [test].exe");
        let other = dir.join("other.exe.first.bak");
        fs::write(&other, b"other").unwrap();
        fs::write(dir.join("Ledger [test].exe.new"), b"stage").unwrap();
        fs::write(dir.join("Ledger [test].exe.bak.txt"), b"note").unwrap();
        assert_eq!(existing_portable_backup(&exe).unwrap(), None);
        for prior in [
            windows_update_backup_path(&exe, "win-123-456").unwrap(),
            dir.join("Ledger [test].exe.bak"),
            dir.join("LEDGER [TEST].EXE.earlier.BAK"),
        ] {
            fs::write(&prior, b"original").unwrap();
            assert_eq!(existing_portable_backup(&exe).unwrap(), Some(prior.clone()));
            assert_eq!(fs::read(&prior).unwrap(), b"original");
            fs::remove_file(prior).unwrap();
        }
        fs::remove_dir_all(&dir).unwrap();
        assert!(existing_portable_backup(&exe).is_err());
    }

    #[test]
    fn windows_diagnostic_contains_only_bounded_metadata() {
        let diagnostic = WindowsUpdateDiagnostic {
            schema_version: 1,
            attempt_id: windows_update_attempt_id(),
            previous_version: "1.0.6".to_string(),
            target_version: "1.0.7".to_string(),
            detected_mode: INSTALL_MODE_WINDOWS_PORTABLE.to_string(),
            selected_mode: INSTALL_MODE_WINDOWS_PORTABLE.to_string(),
            last_stage: "helper_prepared".to_string(),
            elapsed_ms: 0,
            error_code: None,
        };
        let json = serde_json::to_string(&diagnostic).unwrap();
        assert!(json.contains("\"targetVersion\":\"1.0.7\""));
        assert!(!json.contains("Users"));
        assert!(!json.contains("github.com"));
        assert!(!json.contains("token"));

        let path = windows_update_diagnostic_path(Path::new(
            r"C:\Users\Exile\한글 폴더\Wraeclast Ledger.exe",
        ));
        assert!(normalize_windows_path(&path.to_string_lossy())
            .ends_with("/wraeclast ledger.update-state.json"));
        let backup = windows_update_backup_path(
            Path::new(r"C:\Users\Exile\한글 폴더\Wraeclast Ledger.exe"),
            &diagnostic.attempt_id,
        )
        .unwrap();
        assert!(normalize_windows_path(&backup.to_string_lossy()).contains(&diagnostic.attempt_id));
        assert!(windows_update_backup_path(Path::new("app.exe"), "../escape").is_err());

        let temp_dir =
            std::env::temp_dir().join(format!("wl-updater-diagnostic-test-{}", std::process::id()));
        fs::create_dir_all(&temp_dir).unwrap();
        let temp_exe = temp_dir.join("dummy.exe");
        let temp_state = windows_update_diagnostic_path(&temp_exe);
        write_windows_update_diagnostic(&temp_state, &diagnostic).unwrap();
        let round_trip = read_windows_update_diagnostic(&temp_state).unwrap();
        assert_eq!(round_trip, diagnostic);
        assert_eq!(
            windows_startup_status(&round_trip, true).last_stage,
            "helper_prepared"
        );
        assert!(windows_update_recovery_path(&temp_exe).ends_with("dummy.update-recovery.txt"));
        let _ = fs::remove_dir_all(temp_dir);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn powershell_accepts_both_windows_helper_scripts() {
        for script in [
            windows_nsis_helper_script(),
            windows_portable_helper_script(),
        ] {
            let output = Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "$null = [ScriptBlock]::Create($env:WL_SCRIPT)",
                ])
                .env("WL_SCRIPT", script)
                .output()
                .expect("powershell.exe should parse updater helper");
            assert!(
                output.status.success(),
                "PowerShell parser rejected updater helper: {}",
                String::from_utf8_lossy(&output.stderr)
            );
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn portable_helper_rolls_back_a_dummy_application_after_relaunch_failure() {
        let temp_dir = std::env::temp_dir().join(format!(
            "wl updater 한글 path rollback {}",
            windows_update_attempt_id()
        ));
        fs::create_dir(&temp_dir).unwrap();
        let target_exe = temp_dir.join("dummy app.exe");
        let new_exe = temp_dir.join("dummy app.exe.new");
        // The previous executable is never started. System executables may rely
        // on localized resources that are not present when a copy is renamed.
        fs::copy(std::env::var_os("ComSpec").unwrap(), &target_exe).unwrap();
        let target_version = if let Some(app) = std::env::var_os("WL_PR_PORTABLE") {
            // Test the exact artifact and version that will also be used for startup.
            fs::copy(app, &new_exe).unwrap();
            env!("CARGO_PKG_VERSION").to_string()
        } else {
            // A local Windows unit-test run may not have a packaged Tauri build.
            let output = Command::new("powershell.exe")
                .args([
                    "-NoProfile", "-NonInteractive", "-Command",
                    "$ErrorActionPreference = 'Stop'; $file = [object].Assembly.Location; [IO.File]::Copy($file, $env:WL_NEW_EXE); [Diagnostics.FileVersionInfo]::GetVersionInfo($file).ProductVersion",
                ])
                .env("WL_NEW_EXE", &new_exe)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8_lossy(&output.stdout).trim().to_owned()
        };
        assert!(!target_version.is_empty());
        let original = fs::read(&target_exe).unwrap();
        assert!(fs::read(&new_exe).unwrap() != original);

        let attempt_id = "win-functional-rollback";
        let backup_exe = windows_update_backup_path(&target_exe, attempt_id).unwrap();
        let state_path = windows_update_diagnostic_path(&target_exe);
        let recovery_path = windows_update_recovery_path(&target_exe);
        let script_path = temp_dir.join("portable rollback test.ps1");
        let script = windows_portable_helper_script()
            .replace(
                "  $launched = Start-Process -FilePath $env:WL_TARGET_EXE -PassThru",
                "  [IO.File]::WriteAllText($env:WL_REACHED_RELAUNCH, 'relaunch'); throw 'injected relaunch failure'",
            )
            .replace(
                "      Start-Process -FilePath $env:WL_TARGET_EXE",
                "      $null = $true",
            )
            .replace(
                "  try { Start-Process explorer.exe -ArgumentList '/select,', ('\"' + $env:WL_RECOVERY_FILE + '\"') } catch {}",
                "",
            );
        assert!(script.contains("injected relaunch failure"));
        assert!(!script.contains("$launched = Start-Process"));
        assert!(!script.contains("Start-Process explorer.exe"));
        assert!(!script.contains("Start-Process -FilePath $env:WL_TARGET_EXE"));
        fs::write(&script_path, script).unwrap();

        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(&script_path)
            .env("WL_PID", i32::MAX.to_string())
            .env("WL_REACHED_RELAUNCH", temp_dir.join("relaunch.marker"))
            .env("WL_TARGET_EXE", &target_exe)
            .env("WL_NEW_EXE", &new_exe)
            .env("WL_BAK_EXE", &backup_exe)
            .env("WL_ATTEMPT_ID", attempt_id)
            .env("WL_PREVIOUS_VERSION", &target_version)
            .env("WL_TARGET_VERSION", &target_version)
            .env("WL_DETECTED_MODE", INSTALL_MODE_WINDOWS_PORTABLE)
            .env("WL_SELECTED_MODE", INSTALL_MODE_WINDOWS_PORTABLE)
            .env("WL_STATE_FILE", &state_path)
            .env("WL_RECOVERY_FILE", &recovery_path)
            .output()
            .unwrap();

        let report = fs::read_to_string(&state_path).unwrap_or_default();
        eprintln!(
            "rollback helper {:?}: {report} {}",
            output.status,
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(!output.status.success());
        let diagnostic = read_windows_update_diagnostic(&state_path).unwrap();
        assert_eq!(diagnostic.last_stage, "failed");
        assert_eq!(diagnostic.error_code.as_deref(), Some("relaunch_failed"));
        assert!(temp_dir.join("relaunch.marker").is_file());
        assert_eq!(fs::read(&target_exe).unwrap(), original);
        assert!(!backup_exe.exists());
        assert!(!new_exe.exists());
        assert!(recovery_path.is_file());
        let _ = fs::remove_dir_all(temp_dir);
    }

    // Tauri stamps the bundle type into the copy embedded in the NSIS installer.
    // Require exactly one stamp and compare every byte on both sides of it.
    fn nsis_matches_portable(installed: &[u8], portable: &[u8]) -> bool {
        const ORIGINAL: &[u8] = b"__TAURI_BUNDLE_TYPE_VAR_UNK";
        const STAMPED: &[u8] = b"__TAURI_BUNDLE_TYPE_VAR_NSS";
        let mut offsets = portable
            .windows(ORIGINAL.len())
            .enumerate()
            .filter_map(|(i, bytes)| (bytes == ORIGINAL).then_some(i));
        let Some(start) = offsets.next() else {
            return false;
        };
        let end = start + ORIGINAL.len();
        installed.len() == portable.len()
            && offsets.next().is_none()
            && installed[..start] == portable[..start]
            && &installed[start..end] == STAMPED
            && installed[end..] == portable[end..]
    }

    #[test]
    fn nsis_requires_only_the_tauri_bundle_stamp_to_change() {
        let portable = b"MZ__TAURI_BUNDLE_TYPE_VAR_NSS__TAURI_BUNDLE_TYPE_VAR_UNK!";
        let installed = b"MZ__TAURI_BUNDLE_TYPE_VAR_NSS__TAURI_BUNDLE_TYPE_VAR_NSS!";
        assert!(nsis_matches_portable(installed, portable));
        assert!(!nsis_matches_portable(portable, portable));
        assert!(!nsis_matches_portable(installed, installed));
        assert!(!nsis_matches_portable(&installed[..2], portable));
        for i in [0, installed.len() - 2, installed.len() - 1] {
            let mut corrupted = *installed;
            corrupted[i] ^= 1;
            assert!(!nsis_matches_portable(&corrupted, portable));
        }
        let duplicate = b"MZ__TAURI_BUNDLE_TYPE_VAR_UNK__TAURI_BUNDLE_TYPE_VAR_UNK!";
        assert!(!nsis_matches_portable(portable, duplicate));
    }

    // Only on a disposable GitHub-hosted Windows runner. Launches this PR's built
    // Tauri binaries, never a release fetched from the network or a user's app.
    #[cfg(target_os = "windows")]
    #[test]
    #[ignore = "requires an isolated Windows runner and the PR release artifacts"]
    fn built_windows_apps_confirm_startup() {
        assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
        assert_eq!(
            std::env::var("WL_RUNNER_ENVIRONMENT").as_deref(),
            Ok("github-hosted")
        );
        let assets = PathBuf::from(std::env::var_os("WL_PR_ASSETS").unwrap());
        let installer = assets.join(ASSET_WINDOWS_SETUP);
        let portable = assets.join(ASSET_WINDOWS_PORTABLE);
        assert!(installer.is_file() && portable.is_file());
        for (mode, script) in [
            (
                INSTALL_MODE_WINDOWS_PORTABLE,
                windows_portable_helper_script(),
            ),
            (INSTALL_MODE_WINDOWS_NSIS, windows_nsis_helper_script()),
        ] {
            let attempt = windows_update_attempt_id();
            let dir = std::env::temp_dir().join(format!("수첩 시작 확인 {mode} {attempt}"));
            fs::create_dir(&dir).unwrap();
            let exe = dir.join("poe2helper.exe");
            let new = dir.join("poe2helper.exe.new");
            let backup = windows_update_backup_path(&exe, &attempt).unwrap();
            let state = windows_update_diagnostic_path(&exe);
            let helper = dir.join("apply.ps1");
            fs::write(&helper, script).unwrap();
            if mode == INSTALL_MODE_WINDOWS_PORTABLE {
                fs::write(&exe, b"previous portable placeholder").unwrap();
                fs::copy(&portable, &new).unwrap();
            }
            let result = Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                ])
                .arg(&helper)
                .env("WL_PID", i32::MAX.to_string())
                .env("WL_INSTALLER", &installer)
                .env("WL_TARGET_DIR", &dir)
                .env("WL_TARGET_EXE", &exe)
                .env("WL_NEW_EXE", &new)
                .env("WL_BAK_EXE", &backup)
                .env("WL_ATTEMPT_ID", &attempt)
                .env("WL_PREVIOUS_VERSION", "0.0.0")
                .env("WL_TARGET_VERSION", env!("CARGO_PKG_VERSION"))
                .env("WL_DETECTED_MODE", mode)
                .env("WL_SELECTED_MODE", mode)
                .env("WL_STATE_FILE", &state)
                .env("WL_RECOVERY_FILE", windows_update_recovery_path(&exe))
                .status()
                .unwrap();
            let start = Instant::now();
            while result.success() && start.elapsed() < Duration::from_secs(45) {
                if read_windows_update_diagnostic(&state)
                    .is_ok_and(|d| d.last_stage == "startup_confirmed")
                {
                    break;
                }
                std::thread::sleep(Duration::from_millis(250));
            }
            let report = fs::read_to_string(&state).unwrap_or_default();
            println!(
                "{mode} startup {report} (backup present: {}, staged file present: {})",
                backup.exists(),
                new.exists()
            );
            let stopped = Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command",
                    "$apps = @(Get-Process -Name poe2helper -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:WL_TARGET_EXE }); $apps | Stop-Process -Force; if ($apps.Count -ne 1) { exit 1 }"])
                .env("WL_TARGET_EXE", &exe).status().unwrap();
            assert!(
                result.success() && stopped.success(),
                "{mode} failed or did not start exactly once"
            );
            let diagnostic = read_windows_update_diagnostic(&state).unwrap();
            assert_eq!(diagnostic.attempt_id, attempt);
            assert_eq!(diagnostic.last_stage, "startup_confirmed");
            assert!(!backup.exists());
            let actual = fs::read(&exe).unwrap();
            let expected = fs::read(&portable).unwrap();
            if mode == INSTALL_MODE_WINDOWS_NSIS {
                assert!(
                    nsis_matches_portable(&actual, &expected),
                    "unexpected NSIS payload"
                );
            } else {
                assert!(actual == expected, "portable executable differs");
            }
        }
    }

    #[test]
    fn verifies_sha256_pass_and_fail() {
        let tmp =
            std::env::temp_dir().join(format!("wl-updater-sha-test-{}.bin", std::process::id()));
        fs::write(&tmp, b"wraeclast-ledger-update-payload").unwrap();

        let mut hasher = Sha256::new();
        hasher.update(b"wraeclast-ledger-update-payload");
        let expected = to_lower_hex(&hasher.finalize());

        assert_eq!(verify_file_sha256(&tmp, &expected).unwrap(), expected);
        assert!(verify_file_sha256(&tmp, &"0".repeat(64)).is_err());
        assert!(verify_file_sha256(&tmp, "not-a-sha").is_err());

        let _ = fs::remove_file(&tmp);
    }

    #[tokio::test]
    #[ignore = "live network verification against GitHub Releases"]
    async fn live_github_release_check_fetches_sha256() {
        let res = check_app_update(None)
            .await
            .expect("live check_app_update failed");
        println!("live check_app_update result: {res:#?}");
        assert!(!res.latest_version.is_empty());
        assert!(res.asset_name.is_some());
        assert!(res.asset_url.is_some());
        assert!(
            res.expected_sha256
                .as_deref()
                .is_some_and(is_valid_sha256_hex),
            "expected_sha256 must be fetched through real GitHub 302 redirect: {res:#?}"
        );
    }
}
