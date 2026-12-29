-- Path of Exile 2 Timeless Jewel (Heroic Tragedy & Undying Hate) runtime support:
-- 1. Registers the 25 Undying Hate Desecrated notable overrides (abyss_notable_override_1..25)
--    without modifying the pinned upstream PoB2 bundle.
-- 2. Applies persisted `<WlTimelessOverrides>` conquered notable mappings to PassiveSpec nodes
--    inside an active Timeless Jewel radius during BuildAllDependsAndPaths.
-- 3. Exposes `wl.methods.timelessProbe` for read-only linear DPS/EHP weight probing of the
--    notable pool, Desecrated overrides, conqueror keystones, and existing-node removal losses.

local json = wl.json
local null = json.null
local M = wl.methods

local OBJECT = { __jsontype = "object" }
local function obj(t)
	return setmetatable(t or {}, OBJECT)
end

local function finite(v)
	return type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge
end

local function round_int(v)
	if v >= 0 then
		return math.floor(v + 0.5)
	end
	return math.ceil(v - 0.5)
end

local function scale100(v)
	if not finite(v) then
		return nil
	end
	local scaled = round_int(v * 100)
	if math.abs(scaled) > 1e12 then
		return nil
	end
	return scaled
end

local function now_ms()
	if type(wl.nowMs) == "function" then
		return wl.nowMs()
	end
	return os.clock() * 1000
end

local function require_build()
	local b = wl.build()
	if not b or not b.calcsTab or not b.calcsTab.mainOutput or not b.calcsTab.miscCalculator then
		error("no build is loaded", 0)
	end
	return b
end

-- Canonical PoE 2 1.0.1 Undying Hate Desecrated notable overrides (25 entries).
-- Kept synchronized with scripts/data/timeless-ko-overrides.json (verified by automated tests).
local DESECRATED_OVERRIDES = {
	{ id = "abyss_notable_override_1", hash = 32578, dn = "Ephemeral Contact", sd = { "+1% to all maximum Resistances if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_2", hash = 50654, dn = "Ancient Reserve", sd = { "Non-Instant skills with Cooldowns have +1 Cooldown use if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_3", hash = 45061, dn = "Unburdened Shadow", sd = { "Ignore all Movement Penalties from Armour if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_4", hash = 15375, dn = "Unbuckling Resilience", sd = { "+1 to Maximum Endurance Charges if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_5", hash = 24389, dn = "Uncompromising Efficacy", sd = { "+1 to Maximum Power Charges if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_6", hash = 14833, dn = "Unfettered Hysteria", sd = { "+1 to Maximum Frenzy Charges if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_7", hash = 11615, dn = "Enduring Threats", sd = { "Warcries Empower an additional Attack if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_8", hash = 9390, dn = "Calloused Marrow", sd = { "5% increased maximum Life if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_9", hash = 26534, dn = "Vainglorious", sd = { "40% increased Glory generation if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_10", hash = 63475, dn = "Twisted Steel", sd = { "+40% of Armour also applies to Elemental Damage if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_11", hash = 57206, dn = "Grand Tribute", sd = { "Remnants can be collected from 80% further away if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_12", hash = 55477, dn = "Toll of Agony", sd = { "5% of Thorns Damage Leeched as Life if you have at least 100 Tribute", "25% chance for Thorns to Retaliate against Non-Melee Hits if you have at least 200 Tribute" } },
	{ id = "abyss_notable_override_13", hash = 4617, dn = "Deep Venom", sd = { "Targets can be affected by +1 of your Poisons at the same time if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_14", hash = 11642, dn = "Unrighteous Rally", sd = { "Minions Revive 20% faster if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_15", hash = 38544, dn = "Terse Curses", sd = { "50% increased Curse Duration if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_16", hash = 58943, dn = "Heightened Shadows", sd = { "15% increased Aura Magnitudes if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_17", hash = 55791, dn = "Stratified Wards", sd = { "Charms gain 1 charges per Second if you have at least 200 Tribute", "+1 Charm Slot if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_18", hash = 58078, dn = "Unsavored Feast", sd = { "Leech Life 35% faster if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_19", hash = 20452, dn = "Certain Hand", sd = { "20% increased Block chance if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_20", hash = 25341, dn = "Diabolical Opportunity", sd = { "5% increased Maximum Mana if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_21", hash = 46501, dn = "Spiritkeeper", sd = { "8% increased Spirit if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_22", hash = 63656, dn = "Grim Grit", sd = { "5% increased maximum Life if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_23", hash = 34953, dn = "Lavish Soul", sd = { "5% increased Maximum Mana if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_24", hash = 64435, dn = "Kingslayer", sd = { "50% increased Damage with Hits against Rare and Unique Enemies if you have at least 100 Tribute" } },
	{ id = "abyss_notable_override_25", hash = 12628, dn = "Twice Bled", sd = { "20% of Physical Damage prevented Recouped as Life if you have at least 100 Tribute" } },
}

local HEROIC_LEADERS = {
	{ leader = "Vorana", id = "kalguur_keystone_1" },
	{ leader = "Medved", id = "kalguur_keystone_2" },
	{ leader = "Olroth", id = "kalguur_keystone_3" },
}

local HATE_LEADERS = {
	{ leader = "Amanamu", id = "abyss_keystone_1" },
	{ leader = "Kulemak", id = "abyss_keystone_2" },
	{ leader = "Kurgal", id = "abyss_keystone_3" },
	{ leader = "Tecrod", id = "abyss_keystone_4" },
	{ leader = "Ulaman", id = "abyss_keystone_5" },
}

-- `abyss_notable_22` (Buried Animosity) has spawn_weight = 0 in PoE 2 1.0.1.
local UNROLLABLE_NOTABLES = {
	abyss_notable_22 = true,
}

local MAX_LOSS_NODES = 128

local function copy_array(list)
	local out = {}
	for i = 1, #list do
		out[i] = list[i]
	end
	return out
end

local function numeric_suffix(id)
	local n = string.match(id, "(%d+)$")
	return n and tonumber(n) or 999999
end

local function process_desecrated_node(tree, def)
	local node = {
		id = def.id,
		dn = def.dn,
		["not"] = true,
		type = "Notable",
		sd = copy_array(def.sd),
	}
	tree:ProcessStats(node)
	-- PoB2's ModParser only attaches trailing "if you have at least N Tribute" tags to standard
	-- modNameList entries, not specialModList entries (e.g. Deep Venom, Unsavored Feast,
	-- Unburdened Shadow, Enduring Threats, Unrighteous Rally). Fallback-parse the base clause
	-- and wrap cloned mods with the exact StatThreshold Tribute tag without mutating modLib's cache.
	local repaired = false
	for i, line in ipairs(node.sd) do
		local entry = node.mods and node.mods[i]
		local failed = not entry or not entry.list or (entry.extra and entry.extra ~= "")
		if failed then
			local baseClause, thresholdStr = string.match(line, "^(.-)%s+[Ii]f you have at least (%d+) [Tt]ribute$")
			local threshold = thresholdStr and tonumber(thresholdStr)
			if baseClause and threshold then
				local baseList, baseExtra = modLib.parseMod(baseClause)
				if baseList and #baseList > 0 and (not baseExtra or baseExtra == "") then
					local tagged = {}
					for _, rawMod in ipairs(baseList) do
						local cloned = copyTable(rawMod, true)
						cloned[#cloned + 1] = { type = "StatThreshold", stat = "Tribute", threshold = threshold }
						tagged[#tagged + 1] = cloned
					end
					node.mods[i] = { list = tagged }
					repaired = true
				end
			end
		end
	end
	if repaired then
		node.modKey = ""
		node.modList = new("ModList"):ModList()
		node.unknown = nil
		node.extra = nil
		for _, entry in ipairs(node.mods) do
			if entry and entry.list and (not entry.extra or entry.extra == "") then
				for _, m in ipairs(entry.list) do
					node.modKey = node.modKey .. "[" .. modLib.formatMod(m) .. "]"
					node.modList:AddMod(modLib.setSource(m, "Tree:" .. node.id))
				end
			elseif entry and entry.extra then
				node.extra = true
			else
				node.unknown = true
			end
		end
	end
	return node
end

local function ensure_legion_index(tree)
	if not tree or not tree.legion or not tree.legion.nodes then
		return {}, {}, {}
	end
	if tree._wlLegionById then
		return tree._wlLegionById, tree._wlHeroicNotables, tree._wlHateNotables
	end
	local byId = {}
	local heroicList = {}
	local hateList = {}
	for _, node in ipairs(tree.legion.nodes) do
		if type(node) == "table" and type(node.id) == "string" then
			byId[node.id] = node
			if string.sub(node.id, 1, 15) == "kalguur_notable" then
				heroicList[#heroicList + 1] = node
			elseif string.sub(node.id, 1, 14) == "abyss_notable_" and not UNROLLABLE_NOTABLES[node.id] then
				hateList[#hateList + 1] = node
			end
		end
	end
	table.sort(heroicList, function(a, b)
		return numeric_suffix(a.id) < numeric_suffix(b.id)
	end)
	table.sort(hateList, function(a, b)
		return numeric_suffix(a.id) < numeric_suffix(b.id)
	end)
	for _, def in ipairs(DESECRATED_OVERRIDES) do
		if not byId[def.id] then
			byId[def.id] = process_desecrated_node(tree, def)
		end
	end
	tree._wlLegionById = byId
	tree._wlHeroicNotables = heroicList
	tree._wlHateNotables = hateList
	return byId, heroicList, hateList
end

local function normalize_override_map(raw)
	if type(raw) ~= "table" then
		return nil
	end
	local out = {}
	local hasAny = false
	for socketKey, entry in pairs(raw) do
		local socketId = tonumber(socketKey)
		if socketId and socketId == math.floor(socketId) and type(entry) == "table" then
			local notables = {}
			local notableCount = 0
			local rawNotables = entry.conqueredNotables
			if type(rawNotables) == "table" then
				for nodeKey, legionId in pairs(rawNotables) do
					local nodeId = tonumber(nodeKey)
					if nodeId and nodeId == math.floor(nodeId) and type(legionId) == "string" and legionId ~= "" then
						notables[nodeId] = legionId
						notableCount = notableCount + 1
					end
				end
			end
			local tributeOverride = nil
			if
				entry.family == "hate"
				and type(entry.tributeOverride) == "number"
				and finite(entry.tributeOverride)
				and entry.tributeOverride >= 0
				and entry.tributeOverride <= 1000
			then
				tributeOverride = round_int(entry.tributeOverride)
			end
			if notableCount > 0 or tributeOverride ~= nil then
				out[socketId] = {
					family = entry.family,
					seed = entry.seed,
					leader = entry.leader,
					conqueredNotables = notables,
					tributeOverride = tributeOverride,
				}
				hasAny = true
			end
		end
	end
	return hasAny and out or nil
end

local function extract_overrides_from_doc(doc)
	if type(doc) ~= "table" or type(doc[1]) ~= "table" then
		return nil
	end
	local root = doc[1]
	local treeElem
	for _, child in ipairs(root) do
		if type(child) == "table" and child.elem == "Tree" then
			treeElem = child
			break
		end
	end
	if not treeElem then
		return nil
	end
	local activeSpec = tonumber(treeElem.attrib and treeElem.attrib.activeSpec) or 1
	local specs = {}
	for _, child in ipairs(treeElem) do
		if type(child) == "table" and child.elem == "Spec" then
			specs[#specs + 1] = child
		end
	end
	local spec = specs[activeSpec] or specs[1]
	if not spec then
		return nil
	end
	local overridesElem
	for _, child in ipairs(spec) do
		if type(child) == "table" and child.elem == "WlTimelessOverrides" then
			overridesElem = child
			break
		end
	end
	if not overridesElem then
		return nil
	end
	local raw = {}
	for _, sock in ipairs(overridesElem) do
		if type(sock) == "table" and sock.elem == "TimelessSocket" and sock.attrib then
			local socketId = tonumber(sock.attrib.socketId)
			if socketId then
				local conquered = {}
				for _, notable in ipairs(sock) do
					if type(notable) == "table" and notable.elem == "Notable" and notable.attrib then
						local nodeId = tonumber(notable.attrib.nodeId)
						local legionId = notable.attrib.legionId
						if nodeId and type(legionId) == "string" and legionId ~= "" then
							conquered[nodeId] = legionId
						end
					end
				end
				raw[socketId] = {
					family = sock.attrib.family,
					seed = tonumber(sock.attrib.seed),
					leader = sock.attrib.leader,
					conqueredNotables = conquered,
					tributeOverride = tonumber(sock.attrib.tributeOverride),
				}
			end
		end
	end
	return normalize_override_map(raw)
end

wl.timeless = {
	active = nil,
	desecratedCount = #DESECRATED_OVERRIDES,
	extractFromDoc = extract_overrides_from_doc,
	normalizeOverrides = normalize_override_map,
}

local function apply_to_spec(spec)
	spec._wlTimelessApplied = nil
	local active = wl.timeless.active
	if not active or not spec or not spec.nodes or not spec.jewels or not spec.build or not spec.build.itemsTab then
		return
	end
	local byId = ensure_legion_index(spec.tree)
	local items = spec.build.itemsTab.items
	local socketIds = {}
	for socketId in pairs(spec.jewels) do
		socketIds[#socketIds + 1] = socketId
	end
	table.sort(socketIds)

	local applied = {}
	local appliedCount = 0
	for _, socketId in ipairs(socketIds) do
		local itemId = spec.jewels[socketId]
		local item = itemId and itemId ~= 0 and items[itemId]
		local override = active[socketId]
		local isActiveTimeless = override ~= nil
			and spec.allocNodes[socketId] ~= nil
			and item ~= nil
			and item.jewelData ~= nil
			and item.jewelData.conqueredBy ~= nil
			and not item.jewelData.limitDisabled
		if isActiveTimeless then
			local jewelConquered = item.jewelData.conqueredBy
			local expectedType = jewelConquered.conqueror and jewelConquered.conqueror.type
			local nodeIds = {}
			for nodeId in pairs(override.conqueredNotables) do
				nodeIds[#nodeIds + 1] = nodeId
			end
			table.sort(nodeIds)
			for _, nodeId in ipairs(nodeIds) do
				local legionId = override.conqueredNotables[nodeId]
				local node = spec.nodes[nodeId]
				local legionNode = byId[legionId]
				local familyOk = (expectedType == "kalguur" and string.sub(legionId, 1, 8) == "kalguur_")
					or (expectedType == "abyss" and string.sub(legionId, 1, 6) == "abyss_")
				if
					node
					and node.type == "Notable"
					and node.conqueredBy == jewelConquered
					and legionNode
					and familyOk
				then
					spec:ReplaceNode(node, legionNode)
					applied[tostring(nodeId)] = { id = legionId, name = legionNode.dn }
					appliedCount = appliedCount + 1
				end
			end

			if expectedType == "abyss" and override.tributeOverride ~= nil then
				local socketNode = spec.nodes[socketId]
				if socketNode then
					local naturalTribute = 0
					for allocId, allocNode in pairs(spec.allocNodes) do
						if allocId ~= socketId and allocNode and allocNode.modList then
							naturalTribute = naturalTribute + allocNode.modList:Sum("BASE", nil, "Tribute")
						end
					end
					local delta = override.tributeOverride - naturalTribute
					if delta ~= 0 then
						local nextModList = new("ModList"):ModList()
						if socketNode.modList then
							nextModList:AddList(socketNode.modList)
						end
						local tributeMod = modLib.createMod("Tribute", "BASE", delta, "Tree:WlTimelessTributeOverride")
						nextModList:AddMod(tributeMod)
						local sign = delta > 0 and "+" or ""
						local line = sign .. tostring(delta) .. " to Tribute"
						local nextSd = copy_array(socketNode.sd or {})
						nextSd[#nextSd + 1] = line
						spec:ReplaceNode(socketNode, {
							overlay = socketNode.overlay,
							icon = socketNode.icon,
							dn = socketNode.dn,
							sd = nextSd,
							mods = socketNode.mods,
							modKey = (socketNode.modKey or "") .. "[" .. modLib.formatMod(tributeMod) .. "]",
							modList = nextModList,
							keystoneMod = socketNode.keystoneMod,
							activeEffectImage = socketNode.activeEffectImage,
							reminderText = socketNode.reminderText,
						})
					end
				end
			end
		end
	end
	if appliedCount > 0 then
		spec._wlTimelessApplied = setmetatable(applied, OBJECT)
	end
end

wl.timeless.applyToSpec = apply_to_spec

-- Hook PassiveSpecClass:BuildAllDependsAndPaths once so conquered notable overrides are applied
-- automatically right after PoB2 resolves radius conqueredBy flags, keystones, and Tribute smalls.
if common and common.classes and common.classes.PassiveSpec and not common.classes.PassiveSpec._wlTimelessHooked then
	local specClass = common.classes.PassiveSpec
	local originalBuild = specClass.BuildAllDependsAndPaths
	specClass.BuildAllDependsAndPaths = function(self, ...)
		local res = originalBuild(self, ...)
		apply_to_spec(self)
		return res
	end
	specClass._wlTimelessHooked = true
end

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

local function read_dps(b, output, metric)
	local present = output[metric] ~= nil or (type(output.Minion) == "table" and output.Minion[metric] ~= nil)
	if not present then
		return nil
	end
	local v = b.data.powerStatList.GetFromOutput(output, { stat = metric })
	if finite(v) then
		return v
	end
	return nil
end

local function read_ehp(output)
	local v = output and output.TotalEHP
	if finite(v) then
		return v
	end
	return nil
end

local function node_is_parsed(legionNode)
	if not legionNode or not legionNode.sd or #legionNode.sd == 0 then
		return true
	end
	if not legionNode.mods or #legionNode.mods == 0 then
		return false
	end
	local parsedAny = false
	for _, entry in ipairs(legionNode.mods) do
		if entry and entry.list and #entry.list > 0 then
			parsedAny = true
		end
		if entry and entry.extra and entry.extra ~= "" then
			return false
		end
	end
	return parsedAny
end

local function has_repeat_nonlinear_mod(legionNode)
	if not legionNode or not legionNode.sd then
		return false
	end
	for _, line in ipairs(legionNode.sd) do
		if string.match(line, "^Gain %d+ Rage on Melee Hit$") then
			return true
		end
	end
	return false
end

local function make_synthetic_node(id, legionNode)
	return {
		id = id,
		type = legionNode.type or "Notable",
		dn = legionNode.dn or "",
		name = legionNode.dn or "",
		sd = legionNode.sd or {},
		mods = legionNode.mods or {},
		modKey = legionNode.modKey or "",
		modList = legionNode.modList,
		keystoneMod = legionNode.keystoneMod,
		allocMode = 0,
	}
end

local function make_tribute_node(tree, amount)
	local node = {
		id = -900000,
		type = "Normal",
		dn = "WL Probed Tribute",
		name = "WL Probed Tribute",
		sd = { "+" .. tostring(amount) .. " to Tribute" },
		allocMode = 0,
	}
	tree:ProcessStats(node)
	return node
end

function M.timelessProbe(args)
	local b = require_build()
	local family = args.family
	if family ~= "heroic" and family ~= "hate" then
		error("timelessProbe needs family 'heroic' or 'hate'", 0)
	end
	local extraTribute = 0
	if family == "hate" and args.extraTribute ~= nil then
		if type(args.extraTribute) ~= "number" or not finite(args.extraTribute) or args.extraTribute < 0 or args.extraTribute > 1000 then
			error("extraTribute must be a number between 0 and 1000", 0)
		end
		extraTribute = round_int(args.extraTribute)
	end
	local includeKeystones = args.includeKeystones ~= false
	local withFull = args.fullDps ~= false
	local lossIds = args.lossNodeIds
	if lossIds ~= nil then
		if type(lossIds) ~= "table" or #lossIds > MAX_LOSS_NODES then
			error("lossNodeIds must be an array of at most " .. MAX_LOSS_NODES .. " node ids", 0)
		end
		for i, nid in ipairs(lossIds) do
			if type(nid) ~= "number" or not finite(nid) or nid ~= math.floor(nid) then
				error("lossNodeIds[" .. i .. "] must be an integer", 0)
			end
		end
	end

	local desecratedIds = {}
	if family == "hate" then
		if args.includeAllDesecrated == true then
			for _, def in ipairs(DESECRATED_OVERRIDES) do
				desecratedIds[#desecratedIds + 1] = def.id
			end
		elseif type(args.desecratedIds) == "table" then
			local seen = {}
			for _, did in ipairs(args.desecratedIds) do
				if type(did) == "string" and not seen[did] and #desecratedIds < #DESECRATED_OVERRIDES then
					seen[did] = true
					desecratedIds[#desecratedIds + 1] = did
				end
			end
		end
	end

	local started = now_ms()
	local byId, heroicList, hateList = ensure_legion_index(b.spec.tree)
	local pool = family == "heroic" and heroicList or hateList

	local gemSnap = snapshot_granted_gems(b)
	local okCalc, rawCalcFunc, calcBase = pcall(b.calcsTab.GetMiscCalculator, b.calcsTab)
	restore_granted_gems(gemSnap)
	if not okCalc then
		error(rawCalcFunc, 0)
	end
	local calcFunc = type(wl.pactCalculator) == "function" and wl.pactCalculator(b, rawCalcFunc) or rawCalcFunc
	local calcs = 0

	local baseTribute = finite(calcBase.Tribute) and calcBase.Tribute or 0
	local tributeNode = nil
	local baselineOut = calcBase
	if extraTribute > 0 then
		tributeNode = make_tribute_node(b.spec.tree, extraTribute)
		local okBase, out = pcall(calcFunc, { addNodes = { [tributeNode] = true } }, withFull)
		restore_granted_gems(gemSnap)
		if not okBase then
			error(out, 0)
		end
		baselineOut = out
		calcs = calcs + 1
	end

	local probedTribute = finite(baselineOut.Tribute) and baselineOut.Tribute or baseTribute
	local fullVal = withFull and read_dps(b, baselineOut, "FullDPS") or nil
	local dpsMetric = (fullVal ~= nil and fullVal > 0) and "FullDPS" or "CombinedDPS"
	local baseDps = dpsMetric == "FullDPS" and fullVal or read_dps(b, baselineOut, "CombinedDPS")
	if baseDps ~= nil and baseDps <= 0 then
		baseDps = nil
	end
	local baseEhp = read_ehp(baselineOut)
	if baseEhp ~= nil and baseEhp <= 0 then
		baseEhp = nil
	end

	local unparsed = {}
	local function probe_one(legionNode, checkRepeat)
		local parsed = node_is_parsed(legionNode)
		if not parsed then
			unparsed[#unparsed + 1] = legionNode.dn or legionNode.id
		end
		if not legionNode.modList or #legionNode.modList == 0 then
			return {
				id = legionNode.id,
				name = legionNode.dn or legionNode.id,
				parsed = parsed,
				dpsDelta100 = parsed and 0 or null,
				ehpDelta100 = parsed and 0 or null,
			}
		end
		local synth1 = make_synthetic_node(-900001, legionNode)
		local addSet = { [synth1] = true }
		if tributeNode then
			addSet[tributeNode] = true
		end
		local ok1, out1 = pcall(calcFunc, { addNodes = addSet }, withFull)
		restore_granted_gems(gemSnap)
		if not ok1 then
			return {
				id = legionNode.id,
				name = legionNode.dn or legionNode.id,
				parsed = false,
				dpsDelta100 = null,
				ehpDelta100 = null,
			}
		end
		calcs = calcs + 1
		local dps1 = baseDps and read_dps(b, out1, dpsMetric) or nil
		local ehp1 = baseEhp and read_ehp(out1) or nil
		local dpsDelta = (baseDps and dps1) and scale100(dps1 - baseDps) or nil
		local ehpDelta = (baseEhp and ehp1) and scale100(ehp1 - baseEhp) or nil

		local entry = {
			id = legionNode.id,
			name = legionNode.dn or legionNode.id,
			parsed = parsed,
			dpsDelta100 = dpsDelta ~= nil and dpsDelta or null,
			ehpDelta100 = ehpDelta ~= nil and ehpDelta or null,
		}

		if checkRepeat and has_repeat_nonlinear_mod(legionNode) then
			local synth2 = make_synthetic_node(-900002, legionNode)
			local addSet2 = { [synth1] = true, [synth2] = true }
			if tributeNode then
				addSet2[tributeNode] = true
			end
			local ok2, out2 = pcall(calcFunc, { addNodes = addSet2 }, withFull)
			restore_granted_gems(gemSnap)
			if ok2 then
				calcs = calcs + 1
				local dps2 = (baseDps and dps1) and read_dps(b, out2, dpsMetric) or nil
				local ehp2 = (baseEhp and ehp1) and read_ehp(out2) or nil
				local repDps = (dps1 and dps2) and scale100(dps2 - dps1) or nil
				local repEhp = (ehp1 and ehp2) and scale100(ehp2 - ehp1) or nil
				if repDps ~= nil and repDps ~= dpsDelta then
					entry.repeatDpsDelta100 = repDps
				end
				if repEhp ~= nil and repEhp ~= ehpDelta then
					entry.repeatEhpDelta100 = repEhp
				end
			end
		end

		return entry
	end

	local notableResults = {}
	for _, legionNode in ipairs(pool) do
		notableResults[#notableResults + 1] = probe_one(legionNode, true)
	end

	local desecratedResults = {}
	for _, did in ipairs(desecratedIds) do
		local dNode = byId[did]
		if dNode then
			desecratedResults[#desecratedResults + 1] = probe_one(dNode, false)
		end
	end

	local keystoneResults = {}
	if includeKeystones then
		local leaderDefs = family == "heroic" and HEROIC_LEADERS or HATE_LEADERS
		for _, ld in ipairs(leaderDefs) do
			local ksNode = byId[ld.id]
			if ksNode then
				local entry = probe_one(ksNode, false)
				entry.leader = ld.leader
				keystoneResults[#keystoneResults + 1] = entry
			end
		end
	end

	local lostDps100 = obj()
	local lostEhp100 = obj()
	if lossIds and #lossIds > 0 then
		local nodes = b.spec.nodes
		for _, nid in ipairs(lossIds) do
			local node = nodes[nid]
			if node and node.alloc == true then
				local override = { removeNodes = { [node] = true } }
				if tributeNode then
					override.addNodes = { [tributeNode] = true }
				end
				local okR, outR = pcall(calcFunc, override, withFull)
				restore_granted_gems(gemSnap)
				if okR then
					calcs = calcs + 1
					if baseDps and baseDps > 0 then
						local afterDps = read_dps(b, outR, dpsMetric)
						local delta = afterDps and scale100(baseDps - afterDps) or nil
						if delta ~= nil then
							lostDps100[tostring(nid)] = delta
						end
					end
					if baseEhp and baseEhp > 0 then
						local afterEhp = read_ehp(outR)
						local delta = afterEhp and scale100(baseEhp - afterEhp) or nil
						if delta ~= nil then
							lostEhp100[tostring(nid)] = delta
						end
					end
				end
			end
		end
	end

	return {
		family = family,
		dpsMetric = dpsMetric,
		baseDps = baseDps ~= nil and baseDps or null,
		baseEhp = baseEhp ~= nil and baseEhp or null,
		baseTribute = baseTribute,
		probedTribute = probedTribute,
		notables = notableResults,
		desecrated = desecratedResults,
		keystones = keystoneResults,
		lostDps100 = lostDps100,
		lostEhp100 = lostEhp100,
		unparsedNotables = unparsed,
		ms = now_ms() - started,
		calcs = calcs,
	}
end
