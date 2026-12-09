-- Dev host: runs the sandboxed PoB2 engine in plain LuaJIT, the same way the Rust host does.
-- Usage: luajit host.lua <bundleDir> <pob2Dir> <seqFile> <pinCommit> [devMod.lua ...]
-- Output: one JSON array of dispatch results on stdout.

local bundle_dir, pob2_dir, seq_file, pin_commit = arg[1], arg[2], arg[3], arg[4]

-- Capture everything that must stay out of reach of PoB2 before it is removed.
local real_open = io.open
local real_stdin = io.stdin
local real_stdout = io.stdout
local real_stderr = io.stderr
local real_exit = os.exit
local real_loadstring = loadstring
local real_getenv = os.getenv
local real_clock = os.clock

local function slurp(path)
	local f, err = real_open(path, "rb")
	if not f then
		error("cannot read " .. path .. ": " .. tostring(err))
	end
	local s = f:read("*a")
	f:close()
	return s
end

local sandbox_src = slurp(pob2_dir .. "/sandbox.lua")
local bridge_src = slurp(pob2_dir .. "/bridge.lua")
local modules = {}
for i = 5, #arg do
	modules[#modules + 1] = { name = arg[i], src = slurp(arg[i]) }
end
-- "--serve" in place of a sequence file keeps the VM alive and answers one call per stdin line.
local serve = seq_file == "--serve"
local seq_src = serve and "[]" or slurp(seq_file)

local trace_reads = real_getenv("WL_TRACE_READS") ~= nil
local read_log = {}

function __wl_read(path)
	if type(path) ~= "string" or path:find("..", 1, true) or path:sub(1, 1) == "/" then
		return nil
	end
	local f = real_open(bundle_dir .. "/" .. path, "rb")
	if not f then
		return nil
	end
	local s = f:read("*a")
	f:close()
	if trace_reads then
		read_log[#read_log + 1] = path
	end
	return s
end
__wl_pin_commit = pin_commit

-- Lock the globals exactly as the production host does, then run the sandbox.
-- The production VM has no stock io or debug library and no ffi.
io = nil
debug = nil
arg = nil
package.loaded.ffi, package.preload.ffi = nil, nil
if real_getenv("WL_JIT_OFF") then
	jit.off()
end
os.execute, os.remove, os.rename, os.exit, os.tmpname, os.getenv = nil, nil, nil, nil, nil, nil
package.loadlib = nil

local function run(name, src)
	local fn, err = real_loadstring(src, "@" .. name)
	if not fn then
		error(err, 0)
	end
	return fn()
end

run("sandbox.lua", sandbox_src)
run("bridge.lua", bridge_src)
local mod_count = 0
for _, m in ipairs(modules) do
	run(m.name, m.src)
	mod_count = mod_count + 1
end

if serve then
	-- Line protocol for scripts/pob2-dev-server.mjs: a request line is the method name, a tab, and
	-- the JSON arguments. The reply is one line of dispatch JSON. dkjson escapes control characters,
	-- so a reply never contains a raw newline.
	real_stdout:write(string.format('{"ready":true,"bootMs":%d}\n', wl.bootMs or 0))
	real_stdout:flush()
	for line in real_stdin:lines() do
		local tab = line:find("\t", 1, true)
		local method = tab and line:sub(1, tab - 1) or line
		local argsJson = tab and line:sub(tab + 1) or "{}"
		real_stdout:write(wl.dispatch(method, argsJson), "\n")
		real_stdout:flush()
	end
	real_exit(0)
end

local seq = wl.json.decode(seq_src, 1, wl.json.null)
local out = {}
for i, call in ipairs(seq) do
	local args = call.args
	local argsJson = args and wl.json.encode(args) or "{}"
	local t0 = real_clock()
	out[i] = wl.dispatch(call.method, argsJson)
	real_stderr:write(string.format("call %d %s %.0f ms\n", i, tostring(call.method), (real_clock() - t0) * 1000))
end

real_stdout:write("[", table.concat(out, ","), "]\n")
if trace_reads then
	local f = real_stderr
	for _, p in ipairs(read_log) do
		f:write("READ ", p, "\n")
	end
end
real_stderr:write(string.format("host: boot %.0f ms, log lines %d\n", wl.bootMs, #__wl_log))
real_exit(0)
