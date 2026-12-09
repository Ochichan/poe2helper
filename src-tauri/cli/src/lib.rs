//! Shared by the desktop app (which writes the control file) and the `wl` CLI (which reads it).

pub mod mcp;

use std::env;
use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::time::{Duration, Instant};

/// Overrides the control file location for both the app and the CLI.
pub const CONTROL_FILE_ENV: &str = "WL_CONTROL_FILE";

const APP_DIR: &str = "WraeclastLedger";
const CONTROL_FILE_NAME: &str = "agent-control.json";

/// Where the running app publishes its local control port and access token.
/// The file lives in a per-user directory, so only the same OS user can read the token.
pub fn control_file_path() -> Option<PathBuf> {
    if let Some(custom) = env::var_os(CONTROL_FILE_ENV).filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(custom));
    }
    user_data_dir().map(|dir| dir.join(APP_DIR).join(CONTROL_FILE_NAME))
}

#[cfg(target_os = "windows")]
fn user_data_dir() -> Option<PathBuf> {
    env::var_os("LOCALAPPDATA")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            env::var_os("USERPROFILE")
                .filter(|v| !v.is_empty())
                .map(|home| PathBuf::from(home).join("AppData").join("Local"))
        })
}

#[cfg(target_os = "macos")]
fn user_data_dir() -> Option<PathBuf> {
    env::var_os("HOME").filter(|v| !v.is_empty()).map(|home| {
        PathBuf::from(home)
            .join("Library")
            .join("Application Support")
    })
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn user_data_dir() -> Option<PathBuf> {
    env::var_os("XDG_STATE_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            env::var_os("HOME")
                .filter(|v| !v.is_empty())
                .map(|home| PathBuf::from(home).join(".local").join("state"))
        })
}

/// The port and access token a running app published in its control file.
pub struct Endpoint {
    pub port: u16,
    pub token: String,
}

/// Reads the port and token out of the control file's JSON text.
pub fn parse_endpoint(raw: &str) -> Option<Endpoint> {
    let parsed: serde_json::Value = serde_json::from_str(raw).ok()?;
    let port = u16::try_from(parsed.get("port")?.as_u64()?).ok()?;
    let token = parsed.get("token")?.as_str()?.to_string();
    Some(Endpoint { port, token })
}

/// Largest reply accepted from the app. The biggest real reply, the full state, is well under 1 MiB.
const MAX_REPLY_BYTES: usize = 32 * 1024 * 1024;

/// Sends one authenticated request to the app and returns the HTTP status and body.
/// `timeout` bounds the whole exchange, not each read, so a peer that trickles bytes cannot hold the caller.
pub fn http_request(
    endpoint: &Endpoint,
    method: &str,
    path: &str,
    body: &str,
    timeout: Duration,
) -> io::Result<(u16, String)> {
    let deadline = Instant::now() + timeout;
    let address = SocketAddr::from(([127, 0, 0, 1], endpoint.port));
    let mut stream = TcpStream::connect_timeout(&address, timeout.min(Duration::from_secs(3)))?;
    stream.set_write_timeout(Some(timeout.min(Duration::from_secs(10))))?;

    // HTTP/1.0 with Connection: close, so the reply ends when the app closes the connection.
    let head = format!(
        "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\n\
         Content-Type: application/json\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n",
        port = endpoint.port,
        token = endpoint.token,
        length = body.len(),
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body.as_bytes())?;

    let mut raw = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "no complete reply in time",
            ));
        }
        stream.set_read_timeout(Some(remaining))?;
        match stream.read(&mut chunk)? {
            0 => break,
            count => raw.extend_from_slice(&chunk[..count]),
        }
        if raw.len() > MAX_REPLY_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "reply is too large",
            ));
        }
    }

    let malformed = || io::Error::new(io::ErrorKind::InvalidData, "malformed reply");
    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or_else(malformed)?;
    let status = String::from_utf8_lossy(&raw[..split])
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(malformed)?;
    Ok((
        status,
        String::from_utf8_lossy(&raw[split + 4..]).into_owned(),
    ))
}

/// True when the program listening on the endpoint is a Wraeclast Ledger app that accepts the token.
/// A control file left by a crashed run can point at a port that now belongs to something else.
pub fn is_wraeclast_ledger(endpoint: &Endpoint, timeout: Duration) -> bool {
    matches!(
        http_request(endpoint, "GET", "/v1/health", "", timeout),
        Ok((200, body)) if body.contains("wraeclast-ledger")
    )
}
