-- Lua 5.4 (wasmoon WASM) sandbox shim for Path of Building 2.
-- Mirrors src-tauri/pob2/sandbox.lua security invariants (read-only VFS via __wl_read,
-- zero filesystem/network/process/bytecode access) and bridges Lua 5.1/LuaJIT APIs to Lua 5.4.

local read_bundle = __wl_read
local read_bundle_chunk = __wl_read_chunk
assert(read_bundle or read_bundle_chunk, "host must provide __wl_read or __wl_read_chunk")

-- Safe optional chaining helpers used by transpiled `a?.b` / `a?.[k]` / `a?.:m(...)` expressions.
function __wl_opt(t, k)
	if t ~= nil then
		return t[k]
	end
	return nil
end
function __wl_optcall(t, k, ...)
	if t ~= nil then
		local fn = t[k]
		if fn ~= nil then
			return fn(t, ...)
		end
	end
	return nil
end
local raw_load = load
local string_, table_, math_, os_ = string, table, math, os
local type_, pairs_, ipairs_, tostring_, tonumber_, select_ = type, pairs, ipairs, tostring, tonumber, select
local pcall_, error_, setmetatable_, getmetatable_ = pcall, error, setmetatable, getmetatable
local real_debug = rawget(_G, "debug")

-- Lua 5.1 compatibility globals
unpack = table_.unpack
if not math_.pow then
	math_.pow = function(a, b)
		return a ^ b
	end
end
if not math_.atan2 then
	math_.atan2 = math_.atan
end
if not math_.log10 then
	math_.log10 = function(x)
		return math_.log(x, 10)
	end
end
if not table_.getn then
	table_.getn = function(t)
		return #t
	end
end
if not table_.maxn then
	table_.maxn = function(t)
		local m = 0
		for k in pairs_(t) do
			if type_(k) == "number" and k > m then
				m = k
			end
		end
		return m
	end
end

-- Lua 5.1/LuaJIT formats integer-valued doubles without trailing ".0" (`tostring(169.0) == "169"`),
-- whereas Lua 5.4 formats floats as "169.0", which breaks PoB2's ItemTools/ModParser integer regexes.
local raw_tostring = tostring_
local function normalize_num_for_str(v)
	if type_(v) == "number" and math_.type(v) == "float" then
		local iv = math_.tointeger(v)
		if iv ~= nil then
			return iv
		end
	end
	return v
end
tostring = function(v)
	return raw_tostring(normalize_num_for_str(v))
end
tostring_ = tostring

-- Also normalize integer-valued floats returned from string.gsub replacements.
local raw_gsub = string_.gsub
string_.gsub = function(s, pattern, repl, n)
	if type_(repl) == "number" then
		return raw_gsub(s, pattern, raw_tostring(normalize_num_for_str(repl)), n)
	elseif type_(repl) == "function" then
		return raw_gsub(s, pattern, function(...)
			local r = repl(...)
			if type_(r) == "number" then
				return raw_tostring(normalize_num_for_str(r))
			end
			return r
		end, n)
	end
	return raw_gsub(s, pattern, repl, n)
end

-- Lua 5.1/LuaJIT `string.format` truncates non-integer floats for %d/%i/%u/%x/%X/%o,
-- whereas Lua 5.4 throws "number has no integer representation". Normalize integer specifiers & %s.
local raw_format = string_.format
string_.format = function(fmt, ...)
	if type_(fmt) ~= "string" then
		return raw_format(fmt, ...)
	end
	local argc = select_("#", ...)
	if argc == 0 then
		return raw_format(fmt)
	end
	local args = { ... }
	local argIdx = 0
	local i = 1
	local len = #fmt
	while i <= len do
		local c = string_.sub(fmt, i, i)
		if c == "%" then
			local nextC = string_.sub(fmt, i + 1, i + 1)
			if nextC == "%" then
				i = i + 2
			else
				local s, e, spec = string_.find(fmt, "^%%[%-%+ #0]*%d*%.?%d*([cdiouxXeEfgGaAqsp])", i)
				if s then
					argIdx = argIdx + 1
					if spec == "d" or spec == "i" or spec == "u" or spec == "x" or spec == "X" or spec == "o" or spec == "c" then
						local v = args[argIdx]
						if type_(v) == "number" and math_.type(v) == "float" then
							if v ~= v or v == math_.huge or v == -math_.huge then
								args[argIdx] = 0
							else
								local iv = v >= 0 and math_.floor(v) or math_.ceil(v)
								args[argIdx] = iv
							end
						end
					elseif spec == "s" then
						args[argIdx] = normalize_num_for_str(args[argIdx])
					end
					i = e + 1
				else
					i = i + 1
				end
			end
		else
			i = i + 1
		end
	end
	return raw_format(fmt, table_.unpack(args, 1, argc))
end

-- LuaJIT-compatible 32-bit two's-complement `bit` library implemented with Lua 5.4 native bitwise ops.
local function tobit32(x)
	local n = tonumber_(x) or 0
	if n ~= n or n == math_.huge or n == -math_.huge then
		return 0
	end
	local iv = n >= 0 and math_.floor(n) or math_.ceil(n)
	local u = iv & 0xFFFFFFFF
	if u >= 0x80000000 then
		return u - 0x100000000
	end
	return u
end

local function tou32(x)
	return tobit32(x) & 0xFFFFFFFF
end

local bit_lib = {}
bit_lib.tobit = tobit32
function bit_lib.bnot(x)
	return tobit32(~tou32(x))
end
function bit_lib.band(a, ...)
	local acc = tou32(a)
	for i = 1, select_("#", ...) do
		acc = acc & tou32(select_(i, ...))
	end
	return tobit32(acc)
end
function bit_lib.bor(a, ...)
	local acc = tou32(a)
	for i = 1, select_("#", ...) do
		acc = acc | tou32(select_(i, ...))
	end
	return tobit32(acc)
end
function bit_lib.bxor(a, ...)
	local acc = tou32(a)
	for i = 1, select_("#", ...) do
		acc = acc ~ tou32(select_(i, ...))
	end
	return tobit32(acc)
end
function bit_lib.lshift(x, n)
	return tobit32((tou32(x) << (tou32(n) & 31)) & 0xFFFFFFFF)
end
function bit_lib.rshift(x, n)
	return tobit32((tou32(x) >> (tou32(n) & 31)) & 0xFFFFFFFF)
end
function bit_lib.arshift(x, n)
	local shift = tou32(n) & 31
	local s = tobit32(x)
	if shift == 0 then
		return s
	end
	if s < 0 then
		local u = s & 0xFFFFFFFF
		local mask = ((0xFFFFFFFF << (32 - shift)) & 0xFFFFFFFF)
		return tobit32((u >> shift) | mask)
	end
	return tobit32((s & 0xFFFFFFFF) >> shift)
end
function bit_lib.rol(x, n)
	local s = tou32(n) & 31
	local u = tou32(x)
	if s == 0 then
		return tobit32(u)
	end
	return tobit32(((u << s) | (u >> (32 - s))) & 0xFFFFFFFF)
end
function bit_lib.ror(x, n)
	local s = tou32(n) & 31
	local u = tou32(x)
	if s == 0 then
		return tobit32(u)
	end
	return tobit32(((u >> s) | (u << (32 - s))) & 0xFFFFFFFF)
end
function bit_lib.bswap(x)
	local u = tou32(x)
	return tobit32(
		((u & 0x000000FF) << 24)
			| ((u & 0x0000FF00) << 8)
			| ((u & 0x00FF0000) >> 8)
			| ((u & 0xFF000000) >> 24)
	)
end
function bit_lib.tohex(x, n)
	local u = tou32(x)
	n = n or 8
	local upper = n < 0
	if upper then
		n = -n
	end
	if n > 8 then
		n = 8
	end
	if n < 1 then
		n = 1
	end
	local fmt = upper and ("%0" .. n .. "X") or ("%0" .. n .. "x")
	local hex = raw_format(fmt, u)
	if #hex > n then
		hex = string_.sub(hex, #hex - n + 1)
	end
	return hex
end
bit = bit_lib
package.loaded.bit = bit_lib

-- Bounded in-memory log (identical to desktop sandbox)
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

local overlay = {
	["src/UpdateCheck.lua"] = "return nil",
}

local function bundle_get(path)
	local v = overlay[path]
	if v ~= nil then
		return v
	end
	if read_bundle_chunk then
		local first = read_bundle_chunk(path, 0)
		if first == nil then
			return nil
		end
		local second = read_bundle_chunk(path, 1)
		if second == nil then
			return first
		end
		local parts = { first, second }
		local idx = 2
		while true do
			local chunk = read_bundle_chunk(path, idx)
			if chunk == nil then
				break
			end
			parts[#parts + 1] = chunk
			idx = idx + 1
		end
		return table_.concat(parts)
	end
	return read_bundle(path)
end

local function resolve_read(path)
	if type_(path) ~= "string" then
		return nil, "bad path"
	end
	path = string_.gsub(path, "\\", "/")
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

local BYTECODE_ERR = "loading precompiled bytecode is not allowed"

local function strip_bom(src)
	while string_.sub(src, 1, 3) == "\239\187\191" do
		src = string_.sub(src, 4)
	end
	return src
end

local function compile(src, chunkname, env)
	src = strip_bom(src)
	if string_.byte(src, 1) == 27 then
		return nil, BYTECODE_ERR
	end
	if string_.sub(src, 1, 1) == "#" then
		src = "--" .. src
	end
	if env ~= nil then
		return raw_load(src, chunkname, "t", env)
	end
	return raw_load(src, chunkname, "t")
end

function loadstring(src, chunkname)
	if type_(src) ~= "string" then
		error_("bad argument #1 to 'loadstring' (string expected)", 2)
	end
	src = strip_bom(src)
	if string_.byte(src, 1) == 27 then
		return nil, BYTECODE_ERR
	end
	return raw_load(src, chunkname, "t")
end

function load(chunk, chunkname, _mode, env)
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
	if type_(chunk) ~= "string" then
		error_("bad argument #1 to 'load' (string expected)", 2)
	end
	return compile(chunk, chunkname, env)
end
string.dump = nil

function loadfile(path, _mode, env)
	local data, rel = resolve_read(path)
	if data == nil then
		return nil, rel
	end
	return compile(data, "@" .. path, env)
end

function dofile(path)
	local fn, err = loadfile(path)
	if not fn then
		error_(err, 2)
	end
	return fn()
end

local SEARCH = { "src/?.lua", "src/?/init.lua", "runtime/lua/?.lua", "runtime/lua/?/init.lua" }

local keep_loaded = {}
for _, k in ipairs_({ "_G", "string", "table", "math", "coroutine", "bit", "package", "utf8" }) do
	keep_loaded[k] = package.loaded[k]
end
local loaded = package.loaded
for k in pairs_(loaded) do
	loaded[k] = nil
end
for k, v in pairs_(keep_loaded) do
	loaded[k] = v
end
package.preload = {}
package.loadlib = nil
package.cpath = ""
package.path = table_.concat(SEARCH, ";")
package.loaders, package.searchers, package.searchpath = nil, nil, nil

package.preload["lcurl.safe"] = function()
	return {}
end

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
	local loadedMod = package.loaded[name]
	if loadedMod ~= nil then
		if loadedMod == SENTINEL then
			error_("loop or previous error loading module '" .. name .. "'", 2)
		end
		return loadedMod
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
		local num = e and tonumber_(string_.sub(data, s, e))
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
			return table_.unpack(out, 1, i)
		end
	end
	return table_.unpack(out, 1, n)
end

function File:lines(...)
	local fmts = { ... }
	return function()
		if #fmts == 0 then
			return self:read("*l")
		end
		return self:read(table_.unpack(fmts))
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
	if getmetatable_(v) == "file" then
		return v._closed and "closed file" or "file"
	end
	return nil
end
local null_stream = new_file("")
sandbox_io.stdout, sandbox_io.stderr, sandbox_io.stdin = null_stream, null_stream, null_stream
io = sandbox_io

os = {
	clock = os_ and os_.clock or function()
		return 0
	end,
	time = os_ and os_.time or function()
		return 0
	end,
	date = os_ and os_.date or function()
		return ""
	end,
	difftime = os_ and os_.difftime or function(a, b)
		return a - b
	end,
	getenv = function()
		return nil
	end,
}

if real_debug and real_debug.traceback then
	debug = { traceback = real_debug.traceback }
else
	debug = {
		traceback = function(msg)
			return msg
		end,
	}
end

jit = {
	opt = { start = function() end },
	on = function() end,
	off = function() end,
	status = function()
		return false
	end,
	flush = function() end,
}

package.loaded.os, package.loaded.io, package.loaded.jit = os, io, jit

module, getfenv, setfenv, newproxy = nil, nil, nil, nil
package.seeall = nil
arg = {}
