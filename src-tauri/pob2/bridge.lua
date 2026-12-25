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
	-- True only after loadBuild or newBuild succeeds, so a restarted VM never answers for the blank character.
	buildLoaded = false,
	-- Methods that work on PoB2's data tables and need no build.
	noBuildMethods = {},
}
local json = wl.json

-- The pinned 1.0.1 data includes upstream stat mappings that read maximum Mana, require a
-- manual HighMana toggle, and round the doubled cost as two separate modifiers. Keep our
-- narrow pinned repair active on PACT_PIN so current/unreserved Mana, automatic 65% High
-- Mana, and single-rounded doubled cost stay exact while the normal PoB pipelines still do
-- conversion, ailment, trigger and rounding work. Any unpinned future commit falls back to
-- upstream mappings if both exist or advertises unsupported if absent/partial.
local PACT_DAMAGE_STAT = "pyromantic_pact_all_damage_%_to_gain_as_fire_to_grant_to_non_channelling_spells_per_100_current_mana"
local PACT_COST_STAT = "pyromantic_pact_max_mana_permyriad_to_add_to_non_channelled_spell_mana_cost"
local PACT_VERSION = "wl-pact-v1"
local PACT_PIN = "cce19dded62c037ef570ebbcb7080dc18adb83cb"
local pactSkill = data and data.skills and data.skills.PyromanticPactPlayer
local pactSet = pactSkill and pactSkill.statSets and pactSkill.statSets[1]
-- Normal indexing intentionally includes the shared SkillStatMap metatable. A future
-- generic upstream implementation must be treated exactly like a skill-local one.
local damageMap = pactSet and pactSet.statMap and pactSet.statMap[PACT_DAMAGE_STAT]
local costMap = pactSet and pactSet.statMap and pactSet.statMap[PACT_COST_STAT]

wl.pact = {
	capability = "unsupported-missing-data",
	damageStat = PACT_DAMAGE_STAT,
	costStat = PACT_COST_STAT,
}

if __wl_pin_commit == PACT_PIN and pactSet and pactSet.statMap then
	local damageCurrentTag = { type = "PerStat", stat = "ManaUnreserved", div = 100 }
	local damageHighTag = { type = "WLPactHighMana" }
	damageMap = {
		{
			name = "DamageGainAsFire",
			type = "BASE",
			value = nil,
			flags = 0,
			keywordFlags = 0,
			{ type = "GlobalEffect", effectType = "Buff", effectName = "Pyromantic Pact" },
			{ type = "SkillType", skillType = SkillType.Channel, neg = true },
			{ type = "SkillType", skillType = SkillType.Spell },
			damageCurrentTag,
			damageHighTag,
		},
		mult = 0,
	}
	local costHighTag = { type = "WLPactHighMana" }
	costMap = {
		{
			name = "ManaCostBase",
			type = "BASE",
			value = nil,
			flags = 0,
			keywordFlags = 0,
			{ type = "GlobalEffect", effectType = "Buff", effectName = "Pyromantic Pact" },
			{ type = "SkillType", skillType = SkillType.Channel, neg = true },
			{ type = "SkillType", skillType = SkillType.Spell },
			{ type = "PercentStat", stat = "Mana", percent = 1 },
			costHighTag,
		},
		mult = 0,
		div = 100,
	}
	pactSet.statMap[PACT_DAMAGE_STAT] = damageMap
	pactSet.statMap[PACT_COST_STAT] = costMap
	pactSkill.hasGlobalEffect = true
	wl.pact.capability = PACT_VERSION
	wl.pact.damageMap = damageMap
	wl.pact.costMap = costMap
	wl.pact.damageCurrentTag = damageCurrentTag
	wl.pact.highTags = { damageHighTag, costHighTag }

	-- PercentStat rounds after evaluating a modifier. Doubling one native modifier here
	-- therefore performs ceil(maximumMana * doubledRate), rather than summing two separately
	-- rounded costs. The hook is inert for every modifier without our private tag and works
	-- in CALCULATOR mode, which is used by item/node power and batch optimization.
	for _, className in ipairs({ "ModStore", "ModList", "ModDB" }) do
		local class = common.classes[className]
		if class and not class._wlPactEvalMod then
			local original = class.EvalMod
			class.EvalMod = function(self, mod, cfg, globalLimits)
				if mod.name ~= "DamageGainAsFire" and mod.name ~= "ManaCostBase" then
					return original(self, mod, cfg, globalLimits)
				end
				local highTag
				for _, tag in ipairs(mod) do
					if tag.type == "WLPactHighMana" then
						highTag = tag
						break
					end
				end
				if highTag then
					local maximum = tonumber(self:GetStat("Mana", cfg)) or 0
					local unreserved = math.max(0, tonumber(self:GetStat("ManaUnreserved", cfg)) or maximum)
					local current = highTag.currentMana == nil and unreserved or math.min(highTag.currentMana, unreserved)
					if maximum > 0 and current >= maximum * 0.65 then
						local doubled = {}
						for key, value in pairs(mod) do
							doubled[key] = value
						end
						doubled.value = mod.value * 2
						return original(self, doubled, cfg, globalLimits)
					end
				end
				return original(self, mod, cfg, globalLimits)
			end
			class._wlPactEvalMod = true
		end
	end
elseif __wl_pin_commit ~= PACT_PIN and damageMap == nil and costMap == nil then
	wl.pact.capability = "unsupported-unpinned"
elseif damageMap ~= nil and costMap ~= nil then
	wl.pact.capability = "upstream"
else
	wl.pact.capability = "unsupported-partial-upstream"
end

-- wlCurrentMana is intentionally an absolute amount. It has no direct ConfigOptions
-- modifier: wl.recalc first obtains the fresh mana pool, then updates the repaired native
-- mappings and recalculates once. Zero is a meaningful explicit value.
local configOptions = require("Modules.ConfigOptions")
local hasCurrentManaOption = false
for _, option in ipairs(configOptions) do
	if option.var == "wlCurrentMana" then
		hasCurrentManaOption = true
		break
	end
end
if not hasCurrentManaOption then
	configOptions[#configOptions + 1] = {
		var = "wlCurrentMana",
		type = "countAllowZero",
		label = "Current Mana (Wraeclast Ledger):",
		tooltip = "Absolute current Mana used by the Pyromantic Pact calculation.",
	}
end

local function active_pact_effect(b)
	if not b.spec or b.spec.treeVersion ~= "1_0" then
		return nil
	end
	local env = b.calcsTab and b.calcsTab.mainEnv
	for _, activeSkill in ipairs(env and env.player and env.player.activeSkillList or {}) do
		local effect = activeSkill.activeEffect
		if effect and effect.grantedEffect and effect.grantedEffect.id == "PyromanticPactPlayer" then
			return effect
		end
	end
	return nil
end

function wl.refreshPact(b)
	if wl.pact.capability ~= PACT_VERSION then
		return false
	end
	local output = b.calcsTab and b.calcsTab.mainOutput or {}
	local effect = active_pact_effect(b)
	local input = b.configTab.configSets[b.configTab.activeConfigSetId].input
	local rawExplicit = input.wlCurrentMana
	local explicit = tonumber(rawExplicit)
	if explicit then
		explicit = math.max(0, explicit)
	end
	local maximum = tonumber(output.Mana) or 0
	local unreserved = math.max(0, tonumber(output.ManaUnreserved) or maximum)
	local current = explicit == nil and unreserved or math.min(explicit, unreserved)
	local high = effect ~= nil and maximum > 0 and current >= maximum * 0.65
	local factor = high and 2 or 1
	local extraFirePct = effect and math.floor(current / 100) * 4 * factor or 0
	local enabled = b.spec.treeVersion == "1_0" and 1 or 0
	local currentLimit = explicit and math.floor(explicit / 100) or nil
	local changed = damageMap.mult ~= enabled or costMap.mult ~= enabled
	if wl.pact.damageCurrentTag.limit ~= currentLimit then
		changed = true
		wl.pact.damageCurrentTag.limit = currentLimit
	end
	for _, tag in ipairs(wl.pact.highTags) do
		if tag.currentMana ~= explicit then
			changed = true
			tag.currentMana = explicit
		end
	end
	damageMap.mult = enabled
	costMap.mult = enabled
	wl.pact.state = effect and {
		effect = effect,
		currentMana = current,
		maximumMana = maximum,
		highMana = high,
		extraFirePct = extraFirePct,
		assumed = rawExplicit == nil or explicit == nil,
	} or nil
	return changed
end

function wl.pactOutput()
	local state = wl.pact.state
	if not state then
		return nil
	end
	local effect = state.effect
	local set = effect.grantedEffect.statSets[effect.statSet and effect.statSet.index or 1] or effect.grantedEffect.statSets[1]
	local stats = calcLib.buildSkillInstanceStats(effect, effect.grantedEffect, set, false)
	local factor = state.highMana and 2 or 1
	return {
		currentMana = state.currentMana,
		maximumMana = state.maximumMana,
		highMana = state.highMana,
		extraFirePct = state.extraFirePct,
		extraCostPct = (tonumber(stats[PACT_COST_STAT]) or 0) / 100 * factor,
		assumed = state.assumed,
		version = PACT_VERSION,
	}
end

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

local function recalc_once()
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

function wl.recalc()
	local b = recalc_once()
	if wl.refreshPact(b) then
		if GlobalCache and GlobalCache.cachedData then
			wipeGlobalCache()
		end
		b.modFlag = true
		b = recalc_once()
		-- Preserve metadata from the final output (the mapping values are already stable).
		wl.refreshPact(b)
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
