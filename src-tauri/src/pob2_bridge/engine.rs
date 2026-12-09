//! Owns the VM thread, the request queue, the deadlines and the poisoning logic.

use super::bundle;
use super::vm::{Deadline, Vm, VmConfig};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::oneshot;

pub const MAX_ARGS_BYTES: usize = 4 * 1024 * 1024;
/// VM threads that may exist at once. A thread the watchdog abandoned keeps its memory and may
/// keep a core busy until its script returns, so the engine stops starting new ones at this count.
pub const MAX_LIVE_VMS: usize = 3;

#[derive(Debug, Clone)]
pub struct EngineOptions {
    pub boot_deadline: Duration,
    pub call_deadline: Duration,
    /// Extra time the caller waits after a deadline before it abandons the VM thread.
    pub watchdog_grace: Duration,
    pub vm: VmConfig,
}

impl Default for EngineOptions {
    fn default() -> Self {
        EngineOptions {
            boot_deadline: Duration::from_secs(60),
            call_deadline: Duration::from_secs(30),
            watchdog_grace: Duration::from_secs(2),
            vm: VmConfig::default(),
        }
    }
}

type Reply = Result<String, String>;

struct Request {
    method: String,
    args_json: String,
    reply: oneshot::Sender<Reply>,
}

#[derive(Default)]
struct WorkerState {
    booted: AtomicBool,
    dead: AtomicBool,
    boot_ms: AtomicU64,
}

struct Worker {
    tx: Sender<Request>,
    generation: u64,
    state: Arc<WorkerState>,
}

#[derive(Default)]
struct Inner {
    worker: Option<Worker>,
    next_generation: u64,
    last_error: Option<String>,
    boot_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineStatus {
    pub booted: bool,
    pub boot_ms: Option<u64>,
    pub last_error: Option<String>,
}

pub struct Engine {
    opts: EngineOptions,
    inner: Arc<Mutex<Inner>>,
    /// VM threads that have started and not yet returned.
    live: Arc<AtomicUsize>,
}

/// Counts one VM thread for as long as it runs, including when it ends by a panic.
struct LiveGuard(Arc<AtomicUsize>);

impl Drop for LiveGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

impl Default for Engine {
    fn default() -> Self {
        Engine::new(EngineOptions::default())
    }
}

fn set_last_error(inner: &Mutex<Inner>, msg: String) {
    if let Ok(mut g) = inner.lock() {
        g.last_error = Some(msg);
    }
}

impl Engine {
    pub fn new(opts: EngineOptions) -> Engine {
        Engine {
            opts,
            inner: Arc::new(Mutex::new(Inner::default())),
            live: Arc::new(AtomicUsize::new(0)),
        }
    }

    /// VM threads still running, the current one and any the watchdog abandoned.
    pub fn live_vms(&self) -> usize {
        self.live.load(Ordering::Acquire)
    }

    /// Reports state without booting the VM.
    pub fn status(&self) -> EngineStatus {
        match self.inner.lock() {
            Ok(g) => EngineStatus {
                booted: g
                    .worker
                    .as_ref()
                    .is_some_and(|w| w.state.booted.load(Ordering::Acquire)),
                boot_ms: g.boot_ms,
                last_error: g.last_error.clone(),
            },
            Err(_) => EngineStatus {
                booted: false,
                boot_ms: None,
                last_error: Some("engine state is poisoned".into()),
            },
        }
    }

    /// Drops the worker without waiting for it. An idle VM thread exits on its own.
    pub fn shutdown(&self) {
        if let Ok(mut g) = self.inner.lock() {
            g.worker = None;
        }
    }

    /// Public entry: only methods from `POB2_METHODS` are accepted.
    pub async fn call(&self, method: String, args_json: String) -> Reply {
        if !super::POB2_METHODS.contains(&method.as_str()) {
            return Err(format!("unknown PoB2 method: {method}"));
        }
        self.run(method, args_json).await
    }

    /// Internal entry for tests and the self-test: skips the method list so private methods run.
    #[doc(hidden)]
    pub async fn call_internal(&self, method: String, args_json: String) -> Reply {
        self.run(method, args_json).await
    }

    async fn run(&self, method: String, args_json: String) -> Reply {
        if args_json.len() > MAX_ARGS_BYTES {
            return Err(format!(
                "arguments are {} bytes, over the {MAX_ARGS_BYTES} byte limit",
                args_json.len()
            ));
        }
        let (tx, generation, state) = self.worker_handle()?;
        let (reply_tx, reply_rx) = oneshot::channel();
        let req = Request {
            method,
            args_json,
            reply: reply_tx,
        };
        if tx.send(req).is_err() {
            self.retire(generation, "PoB2 engine thread stopped");
            return Err("PoB2 engine thread stopped; try again".into());
        }
        let mut limit = self.opts.call_deadline + self.opts.watchdog_grace;
        if !state.booted.load(Ordering::Acquire) {
            limit += self.opts.boot_deadline;
        }
        match tokio::time::timeout(limit, reply_rx).await {
            Ok(Ok(reply)) => reply,
            Ok(Err(_)) => {
                self.retire(generation, "PoB2 engine thread stopped");
                Err(self
                    .status()
                    .last_error
                    .unwrap_or_else(|| "PoB2 engine thread stopped".into()))
            }
            Err(_) => {
                let msg = format!(
                    "PoB2 did not answer within {} s; the engine was restarted",
                    limit.as_secs()
                );
                self.retire(generation, &msg);
                Err(msg)
            }
        }
    }

    /// Returns the live worker, starting a fresh VM thread when there is none.
    fn worker_handle(&self) -> Result<(Sender<Request>, u64, Arc<WorkerState>), String> {
        let mut g = self
            .inner
            .lock()
            .map_err(|_| "engine state is poisoned".to_string())?;
        if let Some(w) = g.worker.as_ref() {
            if !w.state.dead.load(Ordering::Acquire) {
                return Ok((w.tx.clone(), w.generation, Arc::clone(&w.state)));
            }
        }
        g.worker = None;
        if self.live.load(Ordering::Acquire) >= MAX_LIVE_VMS {
            let msg = format!(
                "{MAX_LIVE_VMS} PoB2 calculations are still running after their deadline; \
                 restart the app to use the precise engine again"
            );
            g.last_error = Some(msg.clone());
            return Err(msg);
        }
        let generation = g.next_generation;
        g.next_generation += 1;
        let (tx, rx) = channel();
        let state = Arc::new(WorkerState::default());
        let thread_state = Arc::clone(&state);
        let inner = Arc::clone(&self.inner);
        let opts = self.opts.clone();
        self.live.fetch_add(1, Ordering::AcqRel);
        let guard = LiveGuard(Arc::clone(&self.live));
        std::thread::Builder::new()
            .name("pob2-vm".into())
            .stack_size(16 * 1024 * 1024)
            .spawn(move || {
                let _guard = guard;
                worker_main(rx, thread_state, inner, opts)
            })
            .map_err(|e| format!("cannot start the PoB2 thread: {e}"))?;
        g.worker = Some(Worker {
            tx: tx.clone(),
            generation,
            state: Arc::clone(&state),
        });
        Ok((tx, generation, state))
    }

    /// Abandons the worker of `generation` and records why. A stuck thread is left behind.
    fn retire(&self, generation: u64, why: &str) {
        if let Ok(mut g) = self.inner.lock() {
            if g.worker
                .as_ref()
                .is_some_and(|w| w.generation == generation)
            {
                g.worker = None;
            }
            g.last_error = Some(why.to_string());
        }
    }
}

fn worker_main(
    rx: Receiver<Request>,
    state: Arc<WorkerState>,
    inner: Arc<Mutex<Inner>>,
    opts: EngineOptions,
) {
    let deadline = Arc::new(Deadline::new());
    deadline.set_in(opts.boot_deadline);
    let vm = bundle::shared().and_then(|b| Vm::boot(b, &opts.vm, Arc::clone(&deadline)));
    deadline.clear();
    let vm = match vm {
        Ok(vm) => vm,
        Err(msg) => {
            let msg = format!("PoB2 failed to boot: {msg}");
            set_last_error(&inner, msg.clone());
            state.dead.store(true, Ordering::Release);
            while let Ok(req) = rx.try_recv() {
                let _ = req.reply.send(Err(msg.clone()));
            }
            return;
        }
    };
    state.boot_ms.store(vm.boot_ms, Ordering::Release);
    if let Ok(mut g) = inner.lock() {
        g.boot_ms = Some(vm.boot_ms);
        g.last_error = None;
    }
    state.booted.store(true, Ordering::Release);

    while let Ok(req) = rx.recv() {
        deadline.set_in(opts.call_deadline);
        let reply = vm.dispatch(&req.method, &req.args_json);
        deadline.clear();
        // Why this VM must stop serving calls, when it must.
        let retire = match reply {
            Ok(text) => {
                let _ = req.reply.send(Ok(text));
                None
            }
            Err(e) if !e.fatal => {
                let _ = req.reply.send(Err(e.message));
                None
            }
            Err(e) => {
                // The Lua state failed outside the dispatcher (out of memory, for example). It
                // may hold a half-built character.
                let msg = format!("{}; the PoB2 engine was restarted", e.message);
                let _ = req.reply.send(Err(msg.clone()));
                Some(msg)
            }
        };
        let retire = retire.or_else(|| {
            vm.over_memory_budget().then(|| {
                "the PoB2 engine ran low on memory and was restarted; load the build again"
                    .to_string()
            })
        });
        if let Some(msg) = retire {
            // This thread ends here, and the next call boots a fresh VM.
            set_last_error(&inner, msg.clone());
            state.dead.store(true, Ordering::Release);
            while let Ok(queued) = rx.try_recv() {
                let _ = queued.reply.send(Err(msg.clone()));
            }
            return;
        }
    }
}

impl Engine {
    /// Runs a future to completion on a throwaway runtime. For tests and the self-test only.
    #[doc(hidden)]
    pub fn block_on<F: std::future::Future>(fut: F) -> Result<F::Output, String> {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .map_err(|e| format!("runtime: {e}"))?;
        Ok(rt.block_on(fut))
    }
}
