-- Sandbox shim for the embedded Path of Building 2 engine.
-- Assumes one host function, __wl_read(path) -> string | nil, which returns the bytes of a
-- bundle path (repo-root-relative, forward slashes). After this file runs, PoB2 code has no
-- route to the real filesystem, the network or other processes.

local read_bundle = assert(__wl_read, "host must provide __wl_read")
local loadstring_, setfenv_ = loadstring, setfenv
local string_, table_, math_, os_ = string, table, math, os
local type_, pairs_, ipairs_, tostring_, select_ = type, pairs, ipairs, tostring, select
local pcall_, error_, setmetatable_ = pcall, error, setmetatable
local real_jit = rawget(_G, "jit")
local real_debug = rawget(_G, "debug")

-- Log -------------------------------------------------------------------------------------
-- The production host has no console, so print goes to a bounded in-memory log.
__wl_log = {}
local LOG_MAX = 200
local function log_line(s)
	local log = __wl_log
	log[#log + 1] = s
	if #log > LOG_MAX then
		table_.remove(log, 1)
	end
end
function print(...)
	local n = select_("#", ...)
	local parts = {}
	for i = 1, n do
		parts[i] = tostring_((select_(i, ...)))
	end
	log_line(table_.concat(parts, "\t"))
end

-- Path handling ---------------------------------------------------------------------------
-- PoB2 runs as if the working directory were src/, so relative paths resolve under src/.
-- Returns a normalised repo-root-relative path, or nil when the path leaves the repo.
local function collapse(path)
	local out = {}
	for seg in string_.gmatch(path, "[^/]+") do
		if seg == ".." then
			if #out == 0 then
				return nil
			end
			out[#out] = nil
		elseif seg ~= "." then
			out[#out + 1] = seg
		end
	end
	return table_.concat(out, "/")
end

-- Files PoB2 expects to find that the bundle intentionally omits. UpdateCheck.lua is read
-- (never run, because LaunchSubScript does nothing headless) by launch:CheckForUpdate.
local overlay = {
	["src/UpdateCheck.lua"] = "return nil",
}

local function bundle_get(path)
	local v = overlay[path]
	if v ~= nil then
		return v
	end
	return read_bundle(path)
end

-- Returns (data, resolvedPath) for a path as PoB2 spells it, or (nil, reason).
local function resolve_read(path)
	if type_(path) ~= "string" then
		return nil, "bad path"
	end
	path = string_.gsub(path, "\\", "/")
	-- The message keeps "No such file or directory" because PoB2 matches on it to tell a
	-- missing optional file (Settings.xml) from a real read error.
	local outside = "read-only sandbox: " .. path .. ": No such file or directory"
	if string_.sub(path, 1, 1) == "/" or string_.match(path, "^%a:") then
		return nil, outside
	end
	local rel = collapse("src/" .. path)
	if not rel then
		return nil, outside
	end
	local data = bundle_get(rel)
	if data == nil then
		-- Host-style paths that already carry the repo prefix.
		local direct = collapse(path)
		if direct and (string_.sub(direct, 1, 4) == "src/" or string_.sub(direct, 1, 8) == "runtime/") then
			data = bundle_get(direct)
			rel = direct
		end
	end
	if data == nil then
		return nil, path .. ": No such file or directory"
	end
	return data, rel
end

-- Compiling -------------------------------------------------------------------------------
local BYTECODE_ERR = "loading precompiled bytecode is not allowed"

local function compile(src, chunkname)
	if string_.byte(src, 1) == 27 then
		return nil, BYTECODE_ERR
	end
	if string_.sub(src, 1, 3) == "\239\187\191" then
		src = string_.sub(src, 4)
	end
	if string_.sub(src, 1, 1) == "#" then
		src = "--" .. src
	end
	return loadstring_(src, chunkname)
end

-- Source text only: a chunk starting with ESC is LuaJIT bytecode, which skips the parser.
function loadstring(src, chunkname)
	if type_(src) ~= "string" then
		error_("bad argument #1 to 'loadstring' (string expected)", 2)
	end
	if string_.byte(src, 1) == 27 then
		return nil, BYTECODE_ERR
	end
	return loadstring_(src, chunkname)
end

function load(chunk, chunkname)
	if type_(chunk) == "function" then
		local parts = {}
		while true do
			local piece = chunk()
			if piece == nil or piece == "" then
				break
			end
			parts[#parts + 1] = piece
		end
		chunk = table_.concat(parts)
	end
	return loadstring(chunk, chunkname)
end
string.dump = nil

function loadfile(path, mode, env)
	local data, rel = resolve_read(path)
	if data == nil then
		return nil, rel
	end
	local fn, err = compile(data, "@" .. path)
	if fn and env then
		setfenv_(fn, env)
	end
	return fn, err
end

function dofile(path)
	local fn, err = loadfile(path)
	if not fn then
		error_(err, 2)
	end
	return fn()
end

-- require ---------------------------------------------------------------------------------
-- Same candidate order PoB2 would use with its runtime LUA_PATH.
local SEARCH = { "src/?.lua", "src/?/init.lua", "runtime/lua/?.lua", "runtime/lua/?/init.lua" }

-- Only these libraries stay reachable through package.loaded. os, io and jit are added
-- below once the trimmed versions exist.
local keep_loaded = {}
for _, k in ipairs_({ "_G", "string", "table", "math", "coroutine", "bit", "package" }) do
	keep_loaded[k] = package.loaded[k]
end
-- package.loaded is the registry's _LOADED table, which the C library also reads. Emptying it in
-- place, instead of pointing package.loaded at a new table, leaves no second copy that still holds
-- the stock os, io or jit libraries.
local loaded = package.loaded
for k in pairs_(loaded) do
	loaded[k] = nil
end
for k, v in pairs_(keep_loaded) do
	loaded[k] = v
end
-- LuaJIT pre-registers ffi and jit.util here, so start from an empty table.
package.preload = {}
package.loadlib = nil
package.cpath = ""
package.path = table_.concat(SEARCH, ";")
package.loaders, package.searchers, package.searchpath = nil, nil, nil

package.preload["lcurl.safe"] = function()
	return {}
end

-- Fallbacks that are exact for ASCII and never throw on UTF-8 input.
package.preload["lua-utf8"] = function()
	local u = {}
	for k, v in pairs_(string_) do
		u[k] = v
	end
	local CP = "[%z\1-\127\194-\244][\128-\191]*"
	function u.reverse(s)
		local cps = {}
		for c in string_.gmatch(s, CP) do
			cps[#cps + 1] = c
		end
		local n = #cps
		for i = 1, math_.floor(n / 2) do
			cps[i], cps[n - i + 1] = cps[n - i + 1], cps[i]
		end
		return table_.concat(cps)
	end
	function u.len(s)
		local _, n = string_.gsub(s, CP, "")
		return n
	end
	-- Moves i by n bytes, the same as the real call for single-byte text.
	function u.next(s, i, n)
		return i + (n or 1)
	end
	return u
end

local SENTINEL = {}
function require(name)
	if type_(name) ~= "string" then
		error_("bad argument #1 to 'require' (string expected)", 2)
	end
	local loaded = package.loaded[name]
	if loaded ~= nil then
		if loaded == SENTINEL then
			error_("loop or previous error loading module '" .. name .. "'", 2)
		end
		return loaded
	end
	local loader, where
	local pre = package.preload[name]
	if pre then
		loader, where = pre, ":preload:"
	else
		local fname = string_.gsub(name, "%.", "/")
		local tried = {}
		for _, tmpl in ipairs_(SEARCH) do
			local p = string_.gsub(tmpl, "%?", fname)
			local data = bundle_get(p)
			if data ~= nil then
				local fn, err = compile(data, "@" .. p)
				if not fn then
					error_("error loading module '" .. name .. "' from file '" .. p .. "':\n\t" .. err, 2)
				end
				loader, where = fn, p
				break
			end
			tried[#tried + 1] = "\n\tno file '" .. p .. "'"
		end
		if not loader then
			error_("module '" .. name .. "' not found:" .. table_.concat(tried), 2)
		end
	end
	package.loaded[name] = SENTINEL
	local ok, res = pcall_(loader, name, where)
	if not ok then
		package.loaded[name] = nil
		error_(res, 0)
	end
	if res ~= nil then
		package.loaded[name] = res
	elseif package.loaded[name] == SENTINEL then
		package.loaded[name] = true
	end
	return package.loaded[name]
end

-- Read-only io ----------------------------------------------------------------------------
local File = {}
File.__index = File
File.__metatable = "file"
File.__tostring = function(self)
	return self._closed and "file (closed)" or "file (sandbox)"
end

local function new_file(data)
	return setmetatable_({ _data = data, _pos = 1, _closed = false }, File)
end

local function read_one(self, fmt)
	local data, pos = self._data, self._pos
	if type_(fmt) == "number" then
		if fmt == 0 then
			return pos <= #data and "" or nil
		end
		if pos > #data then
			return nil
		end
		local s = string_.sub(data, pos, pos + fmt - 1)
		self._pos = pos + #s
		return s
	end
	fmt = string_.gsub(tostring_(fmt), "^%*", "")
	local c = string_.sub(fmt, 1, 1)
	if c == "a" then
		self._pos = #data + 1
		return string_.sub(data, pos)
	elseif c == "l" or c == "L" then
		if pos > #data then
			return nil
		end
		local nl = string_.find(data, "\n", pos, true)
		local line
		if nl then
			line = string_.sub(data, pos, c == "L" and nl or nl - 1)
			self._pos = nl + 1
		else
			line = string_.sub(data, pos)
			self._pos = #data + 1
		end
		return line
	elseif c == "n" then
		local s, e = string_.find(data, "^%s*[%+%-]?%d*%.?%d*[eE]?[%+%-]?%d*", pos)
		local num = e and tonumber(string_.sub(data, s, e))
		if num then
			self._pos = e + 1
		end
		return num
	end
	error_("bad argument #1 to 'read' (invalid format)", 3)
end

function File:read(...)
	if self._closed then
		error_("attempt to use a closed file", 2)
	end
	local n = select_("#", ...)
	if n == 0 then
		return read_one(self, "*l")
	end
	local out = {}
	for i = 1, n do
		local v = read_one(self, (select_(i, ...)))
		out[i] = v
		if v == nil then
			return unpack(out, 1, i)
		end
	end
	return unpack(out, 1, n)
end

function File:lines(...)
	local fmts = { ... }
	return function()
		if #fmts == 0 then
			return self:read("*l")
		end
		return self:read(unpack(fmts))
	end
end

function File:seek(whence, offset)
	whence, offset = whence or "cur", offset or 0
	local base
	if whence == "set" then
		base = 0
	elseif whence == "cur" then
		base = self._pos - 1
	elseif whence == "end" then
		base = #self._data
	else
		error_("bad argument #1 to 'seek' (invalid option '" .. tostring_(whence) .. "')", 2)
	end
	local p = base + offset
	if p < 0 then
		return nil, "Invalid argument"
	end
	self._pos = p + 1
	return p
end

function File:close()
	self._closed = true
	return true
end
function File:write()
	return nil, "read-only sandbox"
end
function File:flush()
	return self
end
function File:setvbuf()
	return true
end

local sandbox_io = {}

function sandbox_io.open(path, mode)
	mode = mode or "r"
	if type_(mode) ~= "string" or string_.find(mode, "[wa+]") then
		return nil, "read-only sandbox"
	end
	local data, why = resolve_read(path)
	if data == nil then
		return nil, why
	end
	return new_file(data)
end

function sandbox_io.lines(path, ...)
	local f, err = sandbox_io.open(path, "r")
	if not f then
		error_(err, 2)
	end
	return f:lines(...)
end

function sandbox_io.write()
	return nil
end
function sandbox_io.read()
	return nil
end
function sandbox_io.close() end
function sandbox_io.type(v)
	if getmetatable(v) == "file" then
		return v._closed and "closed file" or "file"
	end
	return nil
end
local null_stream = new_file("")
sandbox_io.stdout, sandbox_io.stderr, sandbox_io.stdin = null_stream, null_stream, null_stream

io = sandbox_io

-- os, debug, jit --------------------------------------------------------------------------
os = {
	clock = os_.clock,
	time = os_.time,
	date = os_.date,
	difftime = os_.difftime,
	getenv = function()
		return nil
	end,
}

-- The production VM has no stock debug library; only traceback is offered either way.
if real_debug and real_debug.traceback then
	debug = { traceback = real_debug.traceback }
else
	debug = {
		traceback = function(msg)
			return msg
		end,
	}
end

-- Launch.lua calls jit.opt.start; nothing else of the jit table is exposed.
if real_jit then
	jit = {
		opt = { start = real_jit.opt and real_jit.opt.start or function() end },
		version = real_jit.version,
		version_num = real_jit.version_num,
		os = real_jit.os,
		arch = real_jit.arch,
		-- The host decides whether the compiler runs. Its deadline hook only fires in the interpreter.
		on = function() end,
		off = real_jit.off,
		status = real_jit.status,
		flush = real_jit.flush,
	}
else
	jit = { opt = { start = function() end } }
end

package.loaded.os, package.loaded.io, package.loaded.jit = os, io, jit

-- PoB2 uses none of these. module() and package.seeall hand out libraries by name, getfenv and
-- setfenv reach the environment of other functions, and newproxy makes userdata.
module, getfenv, setfenv, newproxy = nil, nil, nil, nil
package.seeall = nil

-- Main.lua reads arg[1] for a build link; there are no command-line arguments here.
arg = {}
