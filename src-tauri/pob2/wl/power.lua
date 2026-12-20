-- What-if evaluation methods built on PoB2's misc calculator: passive node power, item swaps and
-- gem swaps. None of them changes the build; each reads the base calculation and compares.

local json = wl.json
local null = json.null
local M = wl.methods

local STATS = {
	"CombinedDPS", "TotalDPS", "FullDPS", "TotalDot", "AverageDamage", "Speed", "CritChance",
	"CritMultiplier", "Life", "EnergyShield", "Mana", "Spirit", "SpiritUnreserved", "Armour",
	"Evasion", "TotalEHP", "PhysicalMaximumHitTaken", "FireMaximumHitTaken",
	"ColdMaximumHitTaken", "LightningMaximumHitTaken", "ChaosMaximumHitTaken", "FireResist",
	"ColdResist", "LightningResist", "ChaosResist", "Str", "Dex", "Int", "ReqStr", "ReqDex",
	"ReqInt", "LifeRegenRecovery", "LifeLeechGainRate", "EffectiveMovementSpeedMod",
}

local MAX_NODE_IDS = 1000
local MAX_ITEM_TEXT_BYTES = 65536

local function plain(s)
	s = string.gsub(s, "%^x%x%x%x%x%x%x", "")
	return (string.gsub(s, "%^%d", ""))
end

-- Marks a table as a JSON object so that an empty map encodes as {} and not [].
local OBJECT = { __jsontype = "object" }
local function obj(t)
	return setmetatable(t or {}, OBJECT)
end

local function finite(v)
	return type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge
end

local function require_build()
	local b = wl.build()
	if not b or not b.calcsTab or not b.calcsTab.mainOutput or not b.calcsTab.miscCalculator then
		error("no build is loaded", 0)
	end
	return b
end

local function is_damage_stat(name)
	return name == "AverageDamage" or name == "TotalDot" or string.find(name, "DPS", 1, true) ~= nil
end

local function read_stats(b, output, withFullDps)
	local out = obj()
	for _, name in ipairs(STATS) do
		if name ~= "FullDPS" or (withFullDps and output.FullDPS ~= nil) then
			if is_damage_stat(name) then
				local present = output[name] ~= nil
					or (type(output.Minion) == "table" and output.Minion[name] ~= nil)
				if present then
					local v = b.data.powerStatList.GetFromOutput(output, { stat = name })
					if finite(v) then
						out[name] = v
					end
				end
			else
				local v = output[name]
				if finite(v) then
					out[name] = v
				elseif b.data and b.data.powerStatList and b.data.powerStatList.GetFromOutput then
					local ok, pv = pcall(b.data.powerStatList.GetFromOutput, output, { stat = name })
					if ok and finite(pv) then
						out[name] = pv
					end
				end
			end
		end
	end
	return out
end

local function compare(base, new)
	local deltas, pct = obj(), obj()
	for _, name in ipairs(STATS) do
		local a, c = base[name], new[name]
		if a ~= nil or c ~= nil then
			a, c = a or 0, c or 0
			local d = c - a
			if math.abs(d) > 1e-9 * math.max(1, math.abs(a)) then
				deltas[name] = d
				if a ~= 0 then
					pct[name] = d / math.abs(a) * 100
				end
			end
		end
	end
	return deltas, pct
end

local function now_ms()
	return os.clock() * 1000
end

local function slot_names(b)
	local names = {}
	for _, slot in ipairs(b.itemsTab.orderedSlots) do
		-- Jewel sockets are many and named by node id; leave them out of the hint.
		if not string.find(slot.slotName, "Jewel", 1, true) then
			names[#names + 1] = slot.slotName
		end
	end
	return names
end

-- CalcSetup updates item-granted gem levels on the persistent socket group during CALCULATOR runs.
-- Save and restore those fields so what-if calls never mutate the loaded build.
local function snapshot_granted_gems(b)
	local snap = {}
	for _, group in ipairs(b.skillsTab.socketGroupList or {}) do
		for _, g in ipairs(group.gemList or {}) do
			if g and g.fromItem then
				snap[#snap + 1] = {
					gem = g,
					level = g.level,
					reqLevel = g.reqLevel,
					reqStr = g.reqStr,
					reqDex = g.reqDex,
					reqInt = g.reqInt,
				}
			end
		end
	end
	return snap
end

local function restore_granted_gems(snap)
	for _, s in ipairs(snap) do
		local g = s.gem
		g.level = s.level
		g.reqLevel = s.reqLevel
		g.reqStr = s.reqStr
		g.reqDex = s.reqDex
		g.reqInt = s.reqInt
	end
end

-- CALCULATOR changes the passive modifiers but only MAIN generates/removes the
-- granted group. Give the preview its own group list, preserving the user's
-- cached grant settings and restoring the live list even on calculation errors.
function wl.pactCalculator(b, calculate)
	local node = b.spec.nodes[34419]
	if not node or b.spec.treeVersion ~= "1_0" or not wl.pact.damageMap then
		return calculate
	end
	local tab = b.skillsTab
	local function newGrant()
		local skill = data.skills.PyromanticPactPlayer
		local level = data.gems[data.gemForSkill[skill]].naturalMaxLevel
		while level > 1 and skill.levels[level].levelRequirement > b.characterLevel do
			level = level - 1
		end
		local removed = tab.skillSets[tab.activeSkillSetId].removedSocketGroupList
		local cached = removed["Tree:34419\0\0PyromanticPactPlayer"]
		local group = cached and copyTable(cached, true) or { label = "", enabled = true }
		group.source, group.sourceNode = "Tree:34419", node
		local gems = { {
			skillId = skill.id, nameSpec = skill.name, fromTree = true, level = level,
			quality = 0, enabled = true, count = 1, enableGlobal1 = true, enableGlobal2 = true,
		} }
		for _, gem in ipairs(group.gemList or {}) do
			gems[#gems + 1] = copyTable(gem, true)
		end
		group.gemList = gems
		tab:ProcessSocketGroup(group)
		return group
	end
	return function(override, ...)
		local add = override and override.addNodes and override.addNodes[node]
		local remove = override and override.removeNodes and override.removeNodes[node]
		if not add and not remove then
			return calculate(override, ...)
		end
		local live, trial = tab.socketGroupList, {}
		local found = false
		for i, group in ipairs(live) do
			if group.source == "Tree:34419" then
				found = true
				if remove and i == b.mainSocketGroup then
					error("select a main skill other than the removed Pyromantic Pact", 0)
				end
				trial[i] = remove and { enabled = false, gemList = {} } or group
			else
				trial[i] = group
			end
		end
		if add and not found then
			trial[#trial + 1] = newGrant()
		end
		tab.socketGroupList = trial
		local ok, output = pcall(calculate, override, ...)
		tab.socketGroupList = live
		if not ok then error(output, 0) end
		return output
	end
end

local function misc_calculator(b, gemSnap)
	local ok, calcFunc, calcBase = pcall(b.calcsTab.GetMiscCalculator, b.calcsTab)
	restore_granted_gems(gemSnap)
	if not ok then
		error(calcFunc, 0)
	end
	return wl.pactCalculator(b, calcFunc), calcBase
end

local function radius_affected_nodes(b)
	local affected = {}
	local spec = b.spec
	local nodes = spec and spec.nodes or {}
	for socketId, itemId in pairs(spec and spec.jewels or {}) do
		local socketNode = nodes[socketId]
		local item = itemId and itemId ~= 0 and b.itemsTab.items[itemId]
		if socketNode and socketNode.alloc and item and item.jewelRadiusIndex and socketNode.nodesInRadius then
			local radIdx = (spec.GetJewelRadiusIndex and spec:GetJewelRadiusIndex(item)) or item.jewelRadiusIndex
			local inRadius = socketNode.nodesInRadius[radIdx]
			if inRadius then
				for affectedId in pairs(inRadius) do
					affected[affectedId] = true
				end
			end
		end
	end
	return affected
end

function M.powerBase(args)
	local b = require_build()
	local gemSnap = snapshot_granted_gems(b)
	local _, calcBase = misc_calculator(b, gemSnap)
	return { stats = read_stats(b, calcBase, true) }
end

function M.nodePower(args)
	local b = require_build()
	local ids = args.nodeIds
	if type(ids) ~= "table" or #ids == 0 then
		error("nodePower needs nodeIds, a non-empty array of passive node ids", 0)
	end
	if #ids > MAX_NODE_IDS then
		error("nodePower takes at most " .. MAX_NODE_IDS .. " node ids per call, got " .. #ids, 0)
	end
	local mode = args.mode or "add"
	if mode ~= "add" and mode ~= "remove" then
		error("mode must be 'add' or 'remove', got '" .. tostring(mode) .. "'", 0)
	end
	local withFull = args.fullDps == true
	for i, id in ipairs(ids) do
		if type(id) ~= "number" or not finite(id) or id ~= math.floor(id) then
			error("nodeIds[" .. i .. "] is not a whole number", 0)
		end
	end

	local started = now_ms()
	local gemSnap = snapshot_granted_gems(b)
	local calcFunc, calcBase = misc_calculator(b, gemSnap)
	local base = read_stats(b, calcBase, withFull)
	local granted = b.calcsTab.mainEnv.grantedPassives or {}
	local nodes = b.spec.nodes
	local radiusAffected = radius_affected_nodes(b)
	local cache = {}
	local results, skipped, errors = {}, {}, {}
	local calcs = 0

	for _, id in ipairs(ids) do
		local node = nodes[id]
		local wantAlloc = mode == "remove"
		if not node or (node.alloc == true) ~= wantAlloc or granted[id] then
			skipped[#skipped + 1] = id
		else
			local deltas, pct = obj(), obj()
			local good = true
			if node.modKey ~= "" then
				-- Nodes inside an allocated jewel radius can receive extra stats, so bypass modKey sharing for them.
				local key = (radiusAffected[id] and ("_node_" .. id) or node.modKey) .. (wantAlloc and "_remove" or "")
				local stats = cache[key]
				if not stats then
					local override
					if wantAlloc then
						override = { removeNodes = { [node] = true } }
					else
						override = { addNodes = { [node] = true } }
					end
					local ok, output = pcall(calcFunc, override, withFull)
					restore_granted_gems(gemSnap)
					if ok then
						stats = read_stats(b, output, withFull)
						cache[key] = stats
						calcs = calcs + 1
					else
						good = false
						errors[#errors + 1] = { id = id, message = tostring(output) }
					end
				end
				if good then
					deltas, pct = compare(base, stats)
				end
			end
			if good then
				local pathDist = null
				if not wantAlloc then
					local dist = node.pathDist or 1000
					for _, leap in ipairs(node.intuitiveLeapLikesAffecting or {}) do
						if leap.alloc then
							dist = math.max(math.min(leap.pathDist or 1000, dist), 1)
						end
					end
					if dist < 1000 then
						pathDist = dist
					end
				end
				results[#results + 1] = {
					id = id,
					name = plain(node.dn or node.name or ""),
					type = node.type or "",
					allocated = node.alloc == true,
					pathDist = pathDist,
					deltas = deltas,
					pct = pct,
				}
			end
		end
	end

	local ms = now_ms() - started
	return {
		base = base,
		results = results,
		skipped = skipped,
		errors = errors,
		ms = ms,
		calcs = calcs,
		msPerNode = #results > 0 and ms / #results or null,
	}
end

local function unsupported_lines(item)
	local out = {}
	for _, listName in ipairs({ "classRequirementModLines", "buffModLines", "enchantModLines", "runeModLines", "implicitModLines", "explicitModLines" }) do
		for _, modLine in ipairs(item[listName] or {}) do
			if modLine.extra then
				out[#out + 1] = plain(modLine.line or "")
			end
		end
	end
	return out
end

function M.itemSwapPower(args)
	local b = require_build()
	if type(args.slot) ~= "string" or args.slot == "" then
		error("itemSwapPower needs slot, a PoB2 slot name such as 'Weapon 1' or 'Ring 1'", 0)
	end
	if type(args.raw) ~= "string" or not string.find(args.raw, "%S") then
		error("itemSwapPower needs raw, the item text in PoB2 format", 0)
	end
	if #args.raw > MAX_ITEM_TEXT_BYTES then
		error("item text is too long (limit " .. MAX_ITEM_TEXT_BYTES .. " bytes)", 0)
	end
	local slot = b.itemsTab.slots[args.slot]
	if not slot then
		error("unknown slot '" .. args.slot .. "'. Valid slots: " .. table.concat(slot_names(b), ", "), 0)
	end
	local ok, item = pcall(function()
		return new("Item"):Item(args.raw)
	end)
	if not ok then
		error("PoB2 could not parse the item: " .. tostring(item), 0)
	end
	if not item.base then
		error("PoB2 could not find an item base in the text", 0)
	end
	-- A simulated craft carries its exact rolled quality. PoB's preview default
	-- otherwise raises even an explicit 0% to the user's default item quality.
	if args.preserveQuality ~= true then
		item:NormaliseQuality()
	end
	item:BuildModList()
	if not b.itemsTab:IsItemValidForSlot(item, args.slot) then
		error("a " .. tostring(item.type) .. " does not fit slot '" .. args.slot .. "'", 0)
	end

	local started = now_ms()
	local gemSnap = snapshot_granted_gems(b)
	local calcFunc, calcBase = misc_calculator(b, gemSnap)
	local okCalc, output
	if item.base.type == "Sceptre" and string.match(args.slot, "^Weapon 1") then
		-- CalcSetup treats any override item missing from data.weaponTypeInfo (which omits Sceptre)
		-- as two-handed and drops Weapon 2. Swap via selItemId instead and unequip a quiver if any.
		local tempId = -1
		local prevTemp = b.itemsTab.items[tempId]
		local origSel = slot.selItemId
		local offName = args.slot == "Weapon 1" and "Weapon 2"
			or (args.slot == "Weapon 1 Set 3" and "Weapon 2 Set 3" or "Weapon 2 Swap")
		local offSlot = b.itemsTab.slots[offName]
		local origOffSel = offSlot and offSlot.selItemId
		local offItem = origOffSel and origOffSel ~= 0 and b.itemsTab.items[origOffSel]
		b.itemsTab.items[tempId] = item
		slot.selItemId = tempId
		if offSlot and offItem and offItem.base and offItem.base.type == "Quiver" then
			offSlot.selItemId = 0
		end
		okCalc, output = pcall(calcFunc, {})
		slot.selItemId = origSel
		if offSlot then
			offSlot.selItemId = origOffSel
		end
		b.itemsTab.items[tempId] = prevTemp
	else
		okCalc, output = pcall(calcFunc, { repSlotName = args.slot, repItem = item })
	end
	restore_granted_gems(gemSnap)
	if not okCalc then
		error(output, 0)
	end
	local base = read_stats(b, calcBase, true)
	local with = read_stats(b, output, true)
	local deltas, pct = compare(base, with)
	local equipped = b.itemsTab.items[slot.selItemId]
	return {
		base = base,
		with = with,
		deltas = deltas,
		pct = pct,
		parsed = {
			name = plain(item.name or ""),
			baseName = plain(item.baseName or ""),
			type = item.type or "",
		},
		equipped = equipped and plain(equipped.name or "") or null,
		unsupportedLines = unsupported_lines(item),
		ms = now_ms() - started,
	}
end

local function shallow_copy(t)
	local out = {}
	for k, v in pairs(t) do
		out[k] = v
	end
	return out
end

local function restore_fields(target, snapshot)
	for k in pairs(target) do
		if snapshot[k] == nil then
			target[k] = nil
		end
	end
	for k, v in pairs(snapshot) do
		target[k] = v
	end
end

function M.gemSwapPower(args)
	local b = require_build()
	local groups = b.skillsTab.socketGroupList
	if type(args.socketGroup) ~= "number" or not groups[args.socketGroup] then
		error("socketGroup " .. tostring(args.socketGroup) .. " does not exist (the build has " .. #groups .. " groups)", 0)
	end
	local group = groups[args.socketGroup]
	local count = #group.gemList
	local index = args.gemIndex
	if type(index) ~= "number" or index ~= math.floor(index) or index < 1 or index > count + 1 then
		error("gemIndex must be a whole number from 1 to " .. (count + 1) .. " (" .. (count + 1) .. " adds a gem), got " .. tostring(index), 0)
	end
	if type(args.nameSpec) ~= "string" or args.nameSpec == "" then
		error("gemSwapPower needs nameSpec, a gem name such as 'Controlled Destruction'", 0)
	end
	for _, field in ipairs({ "level", "quality" }) do
		local v = args[field]
		if v ~= nil and (type(v) ~= "number" or v < 0 or v ~= math.floor(v)) then
			error(field .. " must be a non-negative whole number", 0)
		end
	end
	local errMsg, gemData = b.skillsTab:FindSkillGem(args.nameSpec)
	if not gemData then
		error(errMsg or ("unrecognised gem name '" .. args.nameSpec .. "'"), 0)
	end

	-- Level comes from the user's default-level setting when the caller gives none. That lookup
	-- writes two fields on the skills tab, so keep them.
	local savedCorruptLevel, savedCorruptState = b.skillsTab.defaultCorruptionLevel, b.skillsTab.defaultCorruptionState
	local level = args.level or b.skillsTab:ProcessGemLevel(gemData)
	b.skillsTab.defaultCorruptionLevel, b.skillsTab.defaultCorruptionState = savedCorruptLevel, savedCorruptState

	local replaced = group.gemList[index]
	local enabled = true
	if replaced and replaced.enabled == false then
		enabled = false
	end
	local newGem = {
		nameSpec = gemData.name,
		gemId = gemData.id,
		skillId = gemData.grantedEffectId,
		level = level,
		quality = args.quality or b.skillsTab.defaultGemQuality or 0,
		enabled = enabled,
		count = 1,
		enableGlobal1 = true,
		enableGlobal2 = true,
	}

	local originalList = group.gemList
	local snapshot = shallow_copy(group)
	local trial = {}
	for i, g in ipairs(originalList) do
		trial[i] = shallow_copy(g)
	end
	trial[index] = newGem

	local started = now_ms()
	local gemSnap = snapshot_granted_gems(b)
	local calcFunc, calcBase = misc_calculator(b, gemSnap)
	local base = read_stats(b, calcBase, true)
	local ok, output = pcall(function()
		group.gemList = trial
		b.skillsTab:ProcessSocketGroup(group)
		if newGem.errMsg or not newGem.gemData then
			error(newGem.errMsg or ("gem '" .. gemData.name .. "' cannot be used here"), 0)
		end
		return calcFunc(nil, true)
	end)
	local with, resolvedLevel
	if ok then
		with = read_stats(b, output, true)
		resolvedLevel = newGem.level
	end
	restore_fields(group, snapshot)
	restore_granted_gems(gemSnap)
	b.buildFlag = true
	wl.recalc()
	if not ok then
		error(output, 0)
	end

	local deltas, pct = compare(base, with)
	return {
		base = base,
		with = with,
		deltas = deltas,
		pct = pct,
		gem = {
			nameSpec = gemData.name,
			level = resolvedLevel,
			quality = newGem.quality,
			isSupport = gemData.grantedEffect.support == true,
			replaced = replaced and plain(replaced.nameSpec or "") or null,
		},
		ms = now_ms() - started,
	}
end
