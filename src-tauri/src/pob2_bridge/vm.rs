//! One LuaJIT state with PoB2 booted inside it. A `Vm` lives on exactly one OS thread.

use super::bundle::{self, Bundle};
use mlua::{Function, HookTriggers, Lua, LuaOptions, StdLib, Table, Value, VmState};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const MAX_REPLY_BYTES: usize = 32 * 1024 * 1024;
/// Instructions between deadline checks. Measured overhead at this interval is 5 to 10 percent.
pub const DEFAULT_HOOK_INTERVAL: u32 = 100_000;

/// Lua heap limit of one VM. A booted engine with a build loaded uses about 300 MiB.
pub const DEFAULT_MEMORY_LIMIT: usize = 2 << 30;

/// A failed `wl.dispatch` call. `fatal` means the Lua state itself failed (out of memory, an error
/// outside the dispatcher's own `xpcall`), so the VM must not serve another call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DispatchError {
    pub message: String,
    pub fatal: bool,
}

/// Wall-clock limit read by the instruction-count hook inside the VM.
pub struct Deadline {
    base: Instant,
    // Nanoseconds after `base`; zero means no deadline.
    at: AtomicU64,
}

impl Deadline {
    pub fn new() -> Deadline {
        Deadline {
            base: Instant::now(),
            at: AtomicU64::new(0),
        }
    }

    pub fn set_in(&self, d: Duration) {
        let ns = self.base.elapsed().saturating_add(d).as_nanos();
        let ns = u64::try_from(ns).unwrap_or(u64::MAX).max(1);
        self.at.store(ns, Ordering::Release);
    }

    pub fn clear(&self) {
        self.at.store(0, Ordering::Release);
    }

    pub fn expired(&self) -> bool {
        let at = self.at.load(Ordering::Acquire);
        at != 0 && u64::try_from(self.base.elapsed().as_nanos()).unwrap_or(u64::MAX) >= at
    }
}

impl Default for Deadline {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Clone)]
pub struct VmConfig {
    /// Run with the LuaJIT compiler enabled. The instruction hook only works when this is false.
    pub jit: bool,
    /// Instruction count between deadline checks; `None` installs no hook.
    pub hook_interval: Option<u32>,
    /// Memory limit in bytes, when LuaJIT supports one.
    pub memory_limit: Option<usize>,
    /// Load the private test methods from `TEST_MODULE`. Never set by the Tauri commands.
    pub test_methods: bool,
}

impl Default for VmConfig {
    fn default() -> Self {
        VmConfig {
            jit: false,
            // A hook raises its error through Rust frames, which is sound only when the profile
            // unwinds. Both profiles of this workspace unwind; the check keeps a future
            // `panic = "abort"` build from aborting on the first expired deadline.
            hook_interval: if cfg!(panic = "unwind") {
                Some(DEFAULT_HOOK_INTERVAL)
            } else {
                None
            },
            memory_limit: Some(DEFAULT_MEMORY_LIMIT),
            test_methods: false,
        }
    }
}

/// Private methods used by tests and by the self-test example to exercise failure paths.
pub const TEST_MODULE: &str = r#"
local M = wl.methods
-- Spins forever and swallows every error, including the deadline error from the hook.
function M._spinForever()
	while true do
		pcall(function()
			for _ = 1, 1000000 do end
		end)
	end
end
-- Spins without catching errors, so the hook can stop it.
function M._spinPlain()
	local n = 0
	while true do n = n + 1 end
end
function M._bigReply()
	return string.rep("x", 33 * 1024 * 1024)
end
-- Allocates until the VM's memory limit stops it, outside any pcall of its own.
function M._eatMemory()
	local hoard = {}
	for i = 1, 1e9 do
		hoard[i] = string.rep(tostring(i), 4096)
	end
end
function M._requireMissing()
	return require("wl.does.not.exist")
end
function M._readBad()
	return { type(__wl_read(nil)), type(__wl_read(12)), type(__wl_read("../etc/passwd")), type(__wl_read("/etc/hosts")) }
end
"#;

pub struct Vm {
    lua: Lua,
    dispatch: Function,
    deadline: Arc<Deadline>,
    memory_limit: Option<usize>,
    pub boot_ms: u64,
}

fn lua_err(context: &str, e: mlua::Error) -> String {
    format!("{context}: {e}")
}

fn run_chunk(lua: &Lua, name: &str, src: &str) -> Result<(), String> {
    lua.load(src)
        .set_name(format!("@{name}"))
        .set_mode(mlua::chunk::ChunkMode::Text)
        .exec()
        .map_err(|e| lua_err(name, e))
}

// The host closes the same doors the dev host closes before sandbox.lua runs.
const LOCKDOWN: &str = r#"
io = nil
debug = nil
arg = nil
package.loaded.ffi, package.preload.ffi = nil, nil
os.execute, os.remove, os.rename, os.exit, os.tmpname, os.getenv = nil, nil, nil, nil, nil, nil
package.loadlib = nil
"#;

impl Vm {
    pub fn boot(
        bundle: Arc<Bundle>,
        cfg: &VmConfig,
        deadline: Arc<Deadline>,
    ) -> Result<Vm, String> {
        let started = Instant::now();
        // The safe constructor, and only these libraries: no io, debug or ffi.
        let libs = StdLib::TABLE
            | StdLib::STRING
            | StdLib::MATH
            | StdLib::BIT
            | StdLib::OS
            | StdLib::PACKAGE
            | StdLib::JIT;
        let lua = Lua::new_with(libs, LuaOptions::default()).map_err(|e| lua_err("Lua init", e))?;
        if let Some(limit) = cfg.memory_limit {
            // Some LuaJIT builds cannot meter memory. The watchdog still bounds the run time.
            let _ = lua.set_memory_limit(limit);
        }

        let reader_bundle = Arc::clone(&bundle);
        let read = lua
            .create_function(move |lua, path: Value| {
                // Every failure maps to nil; a host callback must not raise.
                let found = match &path {
                    Value::String(s) => std::str::from_utf8(&s.as_bytes())
                        .ok()
                        .and_then(|p| reader_bundle.read(p))
                        .and_then(|bytes| lua.create_string(bytes).ok()),
                    _ => None,
                };
                Ok(found.map_or(Value::Nil, Value::String))
            })
            .map_err(|e| lua_err("__wl_read", e))?;
        let globals = lua.globals();
        globals
            .set("__wl_read", read)
            .map_err(|e| lua_err("__wl_read", e))?;
        globals
            .set("__wl_pin_commit", bundle.pin.commit.as_str())
            .map_err(|e| lua_err("__wl_pin_commit", e))?;

        if !cfg.jit {
            run_chunk(&lua, "jit-off", "jit.off()")?;
        }
        if let Some(n) = cfg.hook_interval {
            let hook_deadline = Arc::clone(&deadline);
            lua.set_global_hook(HookTriggers::new().every_nth_instruction(n), move |_, _| {
                if hook_deadline.expired() {
                    Err(mlua::Error::runtime("pob2 deadline exceeded"))
                } else {
                    Ok(VmState::Continue)
                }
            })
            .map_err(|e| lua_err("hook", e))?;
        }

        run_chunk(&lua, "lockdown", LOCKDOWN)?;
        run_chunk(&lua, "sandbox.lua", bundle::SANDBOX_LUA)?;
        run_chunk(&lua, "bridge.lua", bundle::BRIDGE_LUA)?;
        let wl: Table = globals.get("wl").map_err(|e| lua_err("wl table", e))?;
        let clock_deadline = Arc::clone(&deadline);
        let now_ms = lua
            .create_function(move |_, ()| Ok(clock_deadline.base.elapsed().as_secs_f64() * 1000.0))
            .map_err(|e| lua_err("wl.nowMs", e))?;
        wl.set("nowMs", now_ms)
            .map_err(|e| lua_err("wl.nowMs", e))?;
        for (name, src) in bundle::WL_MODULES {
            run_chunk(&lua, name, src)?;
        }
        if cfg.test_methods {
            run_chunk(&lua, "test-module", TEST_MODULE)?;
        }

        let dispatch: Function = wl.get("dispatch").map_err(|e| lua_err("wl.dispatch", e))?;
        Ok(Vm {
            lua,
            dispatch,
            deadline,
            memory_limit: cfg.memory_limit,
            boot_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        })
    }

    /// Calls `wl.dispatch` with the method and the JSON arguments as plain string arguments.
    ///
    /// `wl.dispatch` catches every error a method raises and reports it inside its JSON reply. An
    /// `Err` from the call itself therefore means the state is no longer trustworthy, and the
    /// caller must drop this VM.
    pub fn dispatch(&self, method: &str, args_json: &str) -> Result<String, DispatchError> {
        let reply: mlua::LuaString =
            self.dispatch
                .call((method, args_json))
                .map_err(|e| DispatchError {
                    message: if self.deadline.expired() {
                        "PoB2 call exceeded its deadline".to_string()
                    } else {
                        lua_err("dispatch", e)
                    },
                    fatal: true,
                })?;
        let bytes = reply.as_bytes();
        if bytes.len() > MAX_REPLY_BYTES {
            return Err(DispatchError {
                message: format!(
                    "PoB2 reply is {} bytes, over the {MAX_REPLY_BYTES} byte limit",
                    bytes.len()
                ),
                fatal: false,
            });
        }
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    #[cfg(test)]
    pub(super) fn eval_for_test(&self, src: &str) -> Result<String, String> {
        self.lua
            .load(src)
            .eval::<String>()
            .map_err(|e| lua_err("eval", e))
    }

    /// Names of the entries in the registry's `_LOADED` table, which `require` in C code reads.
    #[cfg(test)]
    pub(super) fn registry_loaded(&self) -> Result<Vec<(String, bool)>, String> {
        let loaded: Table = self
            .lua
            .named_registry_value("_LOADED")
            .map_err(|e| lua_err("_LOADED", e))?;
        let globals = self.lua.globals();
        let mut out = Vec::new();
        for pair in loaded.pairs::<String, Value>() {
            let (name, value) = pair.map_err(|e| lua_err("_LOADED entry", e))?;
            // True when the registry entry is the same object the sandbox exposes as a global.
            let same = globals
                .get::<Value>(name.as_str())
                .map(|g| g == value)
                .unwrap_or(false);
            out.push((name, same));
        }
        out.sort();
        Ok(out)
    }

    pub fn method_names(&self) -> Result<Vec<String>, String> {
        let names: Table = self
            .lua
            .load(
                "local t = {} for k, v in pairs(wl.methods) do \
                 if type(v) == 'function' then t[#t + 1] = tostring(k) end end return t",
            )
            .eval()
            .map_err(|e| lua_err("method names", e))?;
        let mut out: Vec<String> = names
            .sequence_values::<String>()
            .filter_map(|v| v.ok())
            .collect();
        out.sort();
        Ok(out)
    }

    pub fn used_memory(&self) -> usize {
        self.lua.used_memory()
    }

    /// True when the heap stays above three quarters of its limit after a full collection. Such a
    /// VM would fail the next call with an out-of-memory error, so the caller drops it instead.
    pub fn over_memory_budget(&self) -> bool {
        let Some(limit) = self.memory_limit else {
            return false;
        };
        let budget = limit / 4 * 3;
        if self.lua.used_memory() <= budget {
            return false;
        }
        // Two passes, because the first one only queues objects that have finalizers.
        let _ = self.lua.gc_collect();
        let _ = self.lua.gc_collect();
        self.lua.used_memory() > budget
    }
}
