-- Glue between the host and Path of Building 2. Boots HeadlessWrapper.lua through the sandbox,
-- then exposes the global `wl` table. Methods live in wl/*.lua and register in wl.methods.

local boot_start = os.clock()
dofile("HeadlessWrapper.lua")

wl = {
	methods = {},
	-- Methods that need JSON null kept in their decoded args (arg keys set to json.null).
	nullArgs = {},
	json = require("dkjson"),
	bootMs = 0,
	-- True only after loadBuild or newBuild succeeds. PoB2 boots into a blank character, and a
	-- fresh VM after a restart must not answer for that character as if it were the caller's build.
	buildLoaded = false,
	-- Methods that work on PoB2's data tables and need no build.
	noBuildMethods = {},
}
local json = wl.json

if not build then
	error("PoB2 headless boot failed: " .. tostring(launch and launch.promptMsg or "no build object"))
end
wl.bootMs = (os.clock() - boot_start) * 1000

function wl.build()
	return __mainObject__.main.modes["BUILD"]
end

-- PoB2 reports script errors by raising a modal prompt. Take the text and clear it so the
-- next call is not blocked by a stale prompt.
function wl.takePrompt()
	local msg = launch.promptMsg
	if msg then
		launch.promptMsg = nil
		launch.promptFunc = nil
		msg = string.gsub(msg, "%^x%x%x%x%x%x%x", "")
		msg = string.gsub(msg, "%^%d", "")
		return msg
	end
end

-- Forces a full recalculation the way the headless wrapper does and refreshes mainOutput.
function wl.recalc()
	local b = wl.build()
	b.buildFlag = true
	runCallback("OnFrame")
	local prompt = wl.takePrompt()
	if prompt then
		error(prompt, 0)
	end
	if b.buildFlag or not (b.calcsTab and b.calcsTab.mainOutput) then
		b.buildFlag = false
		b.calcsTab:BuildOutput()
		b:RefreshStatList()
		b.configTab.calcFunc, b.configTab.calcBase = b.calcsTab:GetMiscCalculator()
	end
	return b
end

local function strip_nulls(v)
	if type(v) ~= "table" then
		return v
	end
	if v == json.null then
		return nil
	end
	local out = {}
	for k, x in pairs(v) do
		if x ~= json.null then
			out[k] = strip_nulls(x)
		end
	end
	return out
end

local function decode_args(method, argsJson)
	if argsJson == nil or argsJson == "" then
		return {}
	end
	local val, _, err = json.decode(argsJson, 1, json.null)
	if err then
		error("invalid JSON arguments: " .. tostring(err), 0)
	end
	if val == nil or val == json.null then
		return {}
	end
	if type(val) ~= "table" then
		error("arguments must be a JSON object", 0)
	end
	if wl.nullArgs[method] then
		return val
	end
	return strip_nulls(val)
end

local function encode(tbl)
	local ok, s = pcall(json.encode, tbl)
	if ok then
		return s
	end
	return '{"ok":false,"error":"result could not be encoded"}'
end

-- Runs one method and returns a JSON string. Never throws.
function wl.dispatch(method, argsJson)
	local ok, res = xpcall(function()
		local fn = type(method) == "string" and rawget(wl.methods, method)
		if type(fn) ~= "function" then
			error("unknown method: " .. tostring(method), 0)
		end
		if not wl.buildLoaded and not wl.noBuildMethods[method] and string.sub(method, 1, 1) ~= "_" then
			error("no build is loaded", 0)
		end
		local args = decode_args(method, argsJson)
		return fn(args)
	end, function(e)
		return { msg = type(e) == "string" and e or tostring(e), trace = debug.traceback("", 2) }
	end)
	if ok then
		if res == nil then
			res = json.null
		end
		return encode({ ok = true, result = res })
	end
	-- A failed call can leave a modal prompt behind; clear it so the VM stays usable.
	pcall(wl.takePrompt)
	return encode({ ok = false, error = res.msg, trace = res.trace })
end
