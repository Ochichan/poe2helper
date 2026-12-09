//! Local control endpoint for AI agents and scripts.
//!
//! The `wl` CLI sends one JSON command per HTTP request to 127.0.0.1. This module checks the
//! caller, forwards the command to the webview (which owns all app state), and returns its reply.
//! The port and access token are published in a per-user file, so only programs running as the
//! same OS user can connect.
//!
//! The HTTP handling is written here on purpose instead of using a server crate: every limit
//! (header size, body size, time per connection) has to hold before the caller is authenticated,
//! because any local program can open the port.

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

const MAX_HEAD_BYTES: usize = 16 * 1024;
const MAX_BODY_BYTES: usize = 1024 * 1024;
/// Connections whose caller is not authenticated yet. Separate from the cap on accepted
/// requests, so slow strangers and long waits of the real caller do not crowd each other out.
const MAX_UNAUTHENTICATED: usize = 32;
const MAX_IN_FLIGHT: usize = 16;
/// The CLI and curl send the whole head in one write, so a head that takes longer is not theirs.
const HEAD_DEADLINE: Duration = Duration::from_secs(3);
const BODY_DEADLINE: Duration = Duration::from_secs(10);
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
const WEBVIEW_REPLY_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_WAIT_MS: u64 = 60_000;
const RETRY_INTERVAL: Duration = Duration::from_millis(400);

#[derive(Default)]
pub struct AgentControl {
    shared: Arc<Shared>,
    running: Mutex<Option<Running>>,
}

#[derive(Default)]
struct Shared {
    pending: Mutex<HashMap<u64, mpsc::Sender<String>>>,
    next_id: AtomicU64,
    unauthenticated: AtomicUsize,
    in_flight: AtomicUsize,
}

/// Holds one place under a connection cap and gives it back when dropped, on every return path.
struct Slot<'a>(&'a AtomicUsize);

impl<'a> Slot<'a> {
    fn take(counter: &'a AtomicUsize, max: usize) -> Option<Self> {
        if counter.fetch_add(1, Ordering::SeqCst) >= max {
            counter.fetch_sub(1, Ordering::SeqCst);
            return None;
        }
        Some(Slot(counter))
    }
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

struct Running {
    port: u16,
    token: String,
    control_file: PathBuf,
    stop: Arc<AtomicBool>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentControlInfo {
    port: u16,
    control_file: String,
}

impl AgentControl {
    /// Stops the listener and removes the control file. Safe to call when nothing is running.
    pub fn shutdown(&self) {
        let Ok(mut running) = self.running.lock() else {
            return;
        };
        if let Some(current) = running.take() {
            current.stop.store(true, Ordering::SeqCst);
            // The accept loop is blocked waiting for a caller; a connection of our own wakes it.
            let _ = TcpStream::connect(("127.0.0.1", current.port));
            remove_control_file(&current.control_file, &current.token);
        }
    }
}

// Async so the check for another running instance, which waits on the network, stays off the UI thread.
#[tauri::command(async)]
pub fn agent_control_start(
    app: AppHandle,
    state: State<'_, AgentControl>,
) -> Result<AgentControlInfo, String> {
    let mut running = state.running.lock().map_err(|e| e.to_string())?;
    if let Some(current) = running.as_ref() {
        return Ok(AgentControlInfo {
            port: current.port,
            control_file: current.control_file.to_string_lossy().to_string(),
        });
    }

    let control_file = wraeclast_ctl::control_file_path()
        .ok_or_else(|| "cannot locate the user data directory".to_string())?;
    if another_instance_answers(&control_file) {
        // Taking over the control file would cut that window off from the CLI when this one closes.
        return Err(
            "another Wraeclast Ledger window is already connected to the wl CLI".to_string(),
        );
    }

    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("cannot open a local port: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = new_token()?;
    write_control_file(&control_file, port, &token)?;
    let stop = Arc::new(AtomicBool::new(false));

    let shared = state.shared.clone();
    let stop_flag = stop.clone();
    let thread_token = token.clone();
    thread::Builder::new()
        .name("agent-control-accept".into())
        .spawn(move || serve(listener, app, shared, thread_token, port, stop_flag))
        .map_err(|e| format!("cannot start the listener thread: {e}"))?;

    let info = AgentControlInfo {
        port,
        control_file: control_file.to_string_lossy().to_string(),
    };
    *running = Some(Running {
        port,
        token,
        control_file,
        stop,
    });
    Ok(info)
}

#[tauri::command]
pub fn agent_control_stop(state: State<'_, AgentControl>) {
    state.shutdown();
}

/// The webview answers a forwarded request with the JSON text to send back to the caller.
#[tauri::command]
pub fn agent_control_reply(state: State<'_, AgentControl>, id: u64, body: String) {
    let sender = state
        .shared
        .pending
        .lock()
        .ok()
        .and_then(|mut pending| pending.remove(&id));
    if let Some(sender) = sender {
        let _ = sender.send(body);
    }
}

fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("cannot generate an access token: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// True when the control file left on disk belongs to a Wraeclast Ledger process that still answers.
fn another_instance_answers(control_file: &Path) -> bool {
    let Some(endpoint) = fs::read_to_string(control_file)
        .ok()
        .and_then(|raw| wraeclast_ctl::parse_endpoint(&raw))
    else {
        return false;
    };
    wraeclast_ctl::is_wraeclast_ledger(&endpoint, Duration::from_millis(800))
}

fn write_control_file(path: &Path, port: u16, token: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = json!({
        "port": port,
        "token": token,
        "url": format!("http://127.0.0.1:{port}"),
        "pid": std::process::id(),
        "version": env!("CARGO_PKG_VERSION"),
    })
    .to_string();
    write_private(path, &body).map_err(|e| format!("cannot write {}: {e}", path.display()))
}

#[cfg(unix)]
fn write_private(path: &Path, body: &str) -> std::io::Result<()> {
    use std::os::unix::fs::OpenOptionsExt;
    // A file left by an earlier run keeps its old mode, so replace it instead of reusing it.
    // create_new also refuses to write through a link placed at this path.
    let _ = fs::remove_file(path);
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(body.as_bytes())
}

#[cfg(not(unix))]
fn write_private(path: &Path, body: &str) -> std::io::Result<()> {
    // %LOCALAPPDATA% is already restricted to the current Windows user.
    fs::write(path, body)
}

fn remove_control_file(path: &Path, token: &str) {
    let ours = fs::read_to_string(path).is_ok_and(|raw| raw.contains(token));
    if ours {
        let _ = fs::remove_file(path);
    }
}

fn serve(
    listener: TcpListener,
    app: AppHandle,
    shared: Arc<Shared>,
    token: String,
    port: u16,
    stop: Arc<AtomicBool>,
) {
    let token = Arc::new(token);
    for stream in listener.incoming() {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        let Ok(mut stream) = stream else {
            // Out of file descriptors or a reset during accept: give the system a moment.
            thread::sleep(Duration::from_millis(50));
            continue;
        };
        let _ = stream.set_write_timeout(Some(WRITE_TIMEOUT));
        let app = app.clone();
        let shared = shared.clone();
        let token = token.clone();
        // Builder::spawn reports a failure to start a thread instead of panicking, which under
        // this profile would abort the app. The connection is then dropped unanswered.
        let _ = thread::Builder::new()
            .name("agent-control".into())
            .spawn(move || {
                let reply = match Slot::take(&shared.unauthenticated, MAX_UNAUTHENTICATED) {
                    Some(slot) => handle(&mut stream, slot, &app, &shared, &token, port),
                    None => failure(
                        429,
                        "busy",
                        "too many connections; try again in a few seconds",
                    ),
                };
                respond(stream, &reply);
            });
    }
}

type Reply = (u16, String);

fn failure(status: u16, code: &str, message: &str) -> Reply {
    (
        status,
        json!({ "ok": false, "error": { "code": code, "message": message } }).to_string(),
    )
}

fn encode((status, body): &Reply) -> Vec<u8> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        411 => "Length Required",
        413 => "Payload Too Large",
        429 => "Too Many Requests",
        431 => "Request Header Fields Too Large",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "Internal Server Error",
    };
    format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\n\
         Content-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .into_bytes()
}

fn respond(mut stream: TcpStream, reply: &Reply) {
    if stream.write_all(&encode(reply)).is_err() {
        return;
    }
    // A rejected request may still have unread bytes on the way. Closing now would reset the
    // connection before the caller reads the reply, so take what arrives for a short moment.
    let _ = stream.shutdown(Shutdown::Write);
    let _ = stream.set_read_timeout(Some(Duration::from_millis(250)));
    let deadline = Instant::now() + Duration::from_secs(1);
    let mut sink = [0u8; 4096];
    while Instant::now() < deadline {
        match stream.read(&mut sink) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
    }
}

struct Head {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    /// Body bytes that arrived in the same read as the end of the head.
    body_start: Vec<u8>,
}

impl Head {
    fn values<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a str> {
        self.headers
            .iter()
            .filter(move |(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }

    /// The header's value when it appears exactly once.
    fn single<'a>(&'a self, name: &'a str) -> Option<&'a str> {
        let mut values = self.values(name);
        let first = values.next()?;
        values.next().is_none().then_some(first)
    }
}

/// Reads once, waiting no longer than the time left until `deadline`.
fn read_before(stream: &mut TcpStream, deadline: Instant, buffer: &mut [u8]) -> Option<usize> {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() || stream.set_read_timeout(Some(remaining)).is_err() {
        return None;
    }
    stream.read(buffer).ok().filter(|count| *count > 0)
}

fn read_head(stream: &mut TcpStream) -> Result<Head, Reply> {
    let deadline = Instant::now() + HEAD_DEADLINE;
    let mut buffer = Vec::with_capacity(1024);
    let mut chunk = [0u8; 2048];
    let end = loop {
        if let Some(position) = buffer.windows(4).position(|window| window == b"\r\n\r\n") {
            break position;
        }
        if buffer.len() > MAX_HEAD_BYTES {
            return Err(failure(
                431,
                "too_large",
                "request headers are larger than 16 KiB",
            ));
        }
        match read_before(stream, deadline, &mut chunk) {
            Some(count) => buffer.extend_from_slice(&chunk[..count]),
            None => {
                return Err(failure(
                    400,
                    "bad_request",
                    "the request head did not arrive in time",
                ))
            }
        }
    };

    let bad = || failure(400, "bad_request", "malformed HTTP request");
    let text = std::str::from_utf8(&buffer[..end]).map_err(|_| bad())?;
    let mut lines = text.split("\r\n");
    let mut request_line = lines.next().unwrap_or("").split(' ');
    let (Some(method), Some(target), Some(version), None) = (
        request_line.next(),
        request_line.next(),
        request_line.next(),
        request_line.next(),
    ) else {
        return Err(bad());
    };
    if !version.starts_with("HTTP/1.") {
        return Err(bad());
    }
    let mut headers = Vec::new();
    for line in lines {
        let (name, value) = line.split_once(':').ok_or_else(bad)?;
        headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
    }
    Ok(Head {
        method: method.to_string(),
        path: target.split('?').next().unwrap_or("").to_string(),
        headers,
        body_start: buffer[end + 4..].to_vec(),
    })
}

fn read_body(stream: &mut TcpStream, head: Head) -> Result<Vec<u8>, Reply> {
    if head.values("transfer-encoding").next().is_some() {
        return Err(failure(
            400,
            "bad_request",
            "chunked bodies are not supported; send Content-Length",
        ));
    }
    let length = match head.single("content-length") {
        Some(value) => value
            .parse::<usize>()
            .map_err(|_| failure(400, "bad_request", "Content-Length is not a number"))?,
        None if head.values("content-length").next().is_some() => {
            return Err(failure(
                400,
                "bad_request",
                "more than one Content-Length header",
            ));
        }
        None => return Err(failure(411, "bad_request", "Content-Length is required")),
    };
    // Checked before anything is allocated or read for the body.
    if length > MAX_BODY_BYTES {
        return Err(failure(
            413,
            "too_large",
            "request body is larger than 1 MiB",
        ));
    }
    if head
        .values("expect")
        .any(|value| value.eq_ignore_ascii_case("100-continue"))
    {
        let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
    }

    let mut body = head.body_start;
    body.truncate(length);
    let deadline = Instant::now() + BODY_DEADLINE;
    let mut chunk = [0u8; 8192];
    while body.len() < length {
        let want = (length - body.len()).min(chunk.len());
        match read_before(stream, deadline, &mut chunk[..want]) {
            Some(count) => body.extend_from_slice(&chunk[..count]),
            None => {
                return Err(failure(
                    400,
                    "bad_request",
                    "the request body did not arrive in full",
                ))
            }
        }
    }
    Ok(body)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn handle(
    stream: &mut TcpStream,
    unauthenticated: Slot<'_>,
    app: &AppHandle,
    shared: &Shared,
    token: &str,
    port: u16,
) -> Reply {
    let head = match read_head(stream) {
        Ok(head) => head,
        Err(reply) => return reply,
    };

    // A web page must not drive the app: browsers attach Origin to cross-site requests, and a
    // page that resolves its own domain to 127.0.0.1 still sends its own Host.
    if head.values("origin").next().is_some() {
        return failure(403, "forbidden", "requests from web pages are not accepted");
    }
    let host_ok = head.single("host").is_some_and(|host| {
        host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}")
    });
    if !host_ok {
        return failure(403, "forbidden", "unexpected Host header");
    }
    let authorized = head
        .single("authorization")
        .and_then(|value| value.strip_prefix("Bearer "))
        .is_some_and(|given| constant_time_eq(given.as_bytes(), token.as_bytes()));
    if !authorized {
        return failure(401, "unauthorized", "missing or wrong access token");
    }
    // From here the caller holds the token. Free the stranger's place and count a real request.
    drop(unauthenticated);
    let Some(_in_flight) = Slot::take(&shared.in_flight, MAX_IN_FLIGHT) else {
        return failure(429, "busy", "too many requests in progress");
    };

    match (head.method.as_str(), head.path.as_str()) {
        ("GET", "/v1/health") => (
            200,
            json!({ "ok": true, "result": { "app": "wraeclast-ledger", "version": env!("CARGO_PKG_VERSION") } })
                .to_string(),
        ),
        ("POST", "/v1/call") => match read_body(stream, head) {
            Ok(body) => call(&body, app, shared),
            Err(reply) => reply,
        },
        _ => failure(404, "not_found", "use POST /v1/call or GET /v1/health"),
    }
}

fn call(body: &[u8], app: &AppHandle, shared: &Shared) -> Reply {
    let payload = match serde_json::from_slice::<Value>(body) {
        Ok(value) if value.is_object() => value,
        _ => return failure(400, "bad_request", "the request body must be a JSON object"),
    };

    // Waiting happens here and not in the webview: a hidden window delays its own timers, but it
    // still answers forwarded requests at once.
    let wait_ms = payload
        .get("waitMs")
        .and_then(Value::as_u64)
        .unwrap_or(0)
        .min(MAX_WAIT_MS);
    let deadline = Instant::now() + Duration::from_millis(wait_ms);
    loop {
        let reply = match ask_webview(app, shared, &payload) {
            Ok(reply) => reply,
            Err(reply) => return reply,
        };
        let wants_retry = Instant::now() < deadline
            && serde_json::from_str::<Value>(&reply)
                .ok()
                .and_then(|value| value.get("retry").and_then(Value::as_bool))
                .unwrap_or(false);
        if !wants_retry {
            return (200, reply);
        }
        thread::sleep(RETRY_INTERVAL);
    }
}

fn ask_webview(app: &AppHandle, shared: &Shared, payload: &Value) -> Result<String, Reply> {
    let id = shared.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    let (sender, receiver) = mpsc::channel();
    match shared.pending.lock() {
        Ok(mut pending) => pending.insert(id, sender),
        Err(_) => return Err(failure(500, "internal", "request table is unavailable")),
    };

    let outcome = if app
        .emit("agent-request", json!({ "id": id, "request": payload }))
        .is_ok()
    {
        receiver.recv_timeout(WEBVIEW_REPLY_TIMEOUT).map_err(|_| {
            failure(
                504,
                "timeout",
                "the app window did not answer in time. The command may still finish, so read the state before sending it again",
            )
        })
    } else {
        Err(failure(503, "unavailable", "the app window is not ready"))
    };
    if let Ok(mut pending) = shared.pending.lock() {
        pending.remove(&id);
    }
    outcome
}
