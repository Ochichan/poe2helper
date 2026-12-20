-- Deterministic optimization, 2-way unique x keystone synergy scanning, batch candidate
-- evaluation, and causal ablation ("Why?") built on PoB2's embedded calculator.
-- Every method locks to a realistic Boss Baseline (charges/flasks/unproven debuffs OFF)
-- and restores the loaded build state losslessly before returning.

local json = wl.json
local null = json.null
local M = wl.methods
local m_abs, m_floor, m_max, m_min = math.abs, math.floor, math.max, math.min
local t_insert, t_sort, t_concat = table.insert, table.sort, table.concat

local OBJECT = { __jsontype = "object" }
local function obj(t)
	return setmetatable(t or {}, OBJECT)
end

local function plain(s)
	if type(s) ~= "string" then
		return ""
	end
	s = string.gsub(s, "%^x%x%x%x%x%x%x", "")
	return (string.gsub(s, "%^%d", ""))
end

local function lower(s)
	return type(s) == "string" and s:lower() or ""
end

local function finite(v)
	return type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge
end

local function now_ms()
	if wl and type(wl.nowMs) == "function" then
		return wl.nowMs()
	end
	return os.clock() * 1000
end

local function clamp(v, lo, hi, default)
	if type(v) ~= "number" or not finite(v) then
		return default
	end
	return m_max(lo, m_min(hi, v))
end

local function shallow_copy(t)
	local out = {}
	if type(t) ~= "table" then
		return out
	end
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

local function require_build()
	local b = wl.build()
	if not b or not b.calcsTab or not b.calcsTab.mainOutput or not b.calcsTab.miscCalculator then
		error("no build is loaded", 0)
	end
	return b
end

local FULL_STATS = {
	"CombinedDPS", "TotalDPS", "FullDPS", "TotalDot", "AverageDamage", "Speed", "CritChance",
	"CritMultiplier", "Life", "EnergyShield", "Mana", "Spirit", "SpiritUnreserved",
	"Armour", "Evasion", "TotalEHP",
	"PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken",
	"LightningMaximumHitTaken", "ChaosMaximumHitTaken",
	"FireResist", "ColdResist", "LightningResist", "ChaosResist",
	"Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt",
	"LifeRegenRecovery", "NetLifeRegen", "LifeLeechGainRate", "LifeCost", "LifePerSecondCost",
	"ManaRegenRecovery", "NetManaRegen", "ManaLeechGainRate", "ManaCost", "ManaPerSecondCost",
	"EffectiveMovementSpeedMod",
}

local DEFAULT_EQUIP_SLOTS = {
	"Weapon 1", "Weapon 2", "Helmet", "Body Armour", "Gloves", "Boots",
	"Amulet", "Ring 1", "Ring 2", "Belt",
}

local DEFAULT_BREAKDOWN_STATS = {
	"TotalEHP", "PhysicalMaximumHitTaken", "CombinedDPS", "EnergyShield", "Armour",
}

local CHARGE_VARS = {
	{ var = "usePowerCharges", override = "overridePowerCharges", label = "권능 충전" },
	{ var = "useFrenzyCharges", override = "overrideFrenzyCharges", label = "격분 충전" },
	{ var = "useEnduranceCharges", override = "overrideEnduranceCharges", label = "인내 충전" },
}

local function is_damage_stat(name)
	return name == "AverageDamage" or name == "TotalDot" or string.find(name, "DPS", 1, true) ~= nil
end

local function read_full_stats(b, output, withFullDps)
	local out = obj()
	if type(output) ~= "table" then
		return out
	end
	for _, name in ipairs(FULL_STATS) do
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

local function compare_full(base, new)
	local deltas, pct = obj(), obj()
	for _, name in ipairs(FULL_STATS) do
		local a, c = base[name], new[name]
		if a ~= nil or c ~= nil then
			a, c = a or 0, c or 0
			local d = c - a
			if m_abs(d) > 1e-9 * m_max(1, m_abs(a)) then
				deltas[name] = d
				if a ~= 0 then
					pct[name] = d / m_abs(a) * 100
				end
			end
		end
	end
	return deltas, pct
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

local function misc_calculator(b, gemSnap)
	local ok, calcFunc, calcBase = pcall(b.calcsTab.GetMiscCalculator, b.calcsTab)
	restore_granted_gems(gemSnap)
	if not ok then
		error(calcFunc, 0)
	end
	return wl.pactCalculator(b, calcFunc), calcBase
end

local function resolve_boss_preset(b, rawPreset)
	if rawPreset == "Boss" or rawPreset == "campaign_boss" then
		return "Boss"
	elseif rawPreset == "Pinnacle" or rawPreset == "pinnacle" or rawPreset == "map_boss" then
		return "Pinnacle"
	end
	if (b.characterLevel or 1) >= 80 then
		return "Pinnacle"
	end
	return "Boss"
end

-- Locks PoB2 config to Boss Baseline (charges OFF, flasks OFF, unproven conditions OFF,
-- customMods untouched), executes fn, and unconditionally restores exact prior state.
local function with_boss_baseline(b, args, fn)
	local configTab = b.configTab
	local cfgSet = configTab.configSets[configTab.activeConfigSetId]
	local input = cfgSet.input
	local savedInput = shallow_copy(input)
	local savedBuffMode = b.calcsTab.input.misc_buffMode
	local activeItemSet = b.itemsTab.activeItemSet
	local savedSlots = {}
	for _, slot in ipairs(b.itemsTab.orderedSlots or {}) do
		if slot.slotName and (slot.slotName:find("^Flask") or slot.slotName:find("^Charm")) then
			local setSlot = activeItemSet and activeItemSet[slot.slotName]
			local setActive = nil
			if setSlot ~= nil then
				setActive = setSlot.active
			end
			savedSlots[#savedSlots + 1] = {
				slot = slot,
				active = slot.active,
				setSlot = setSlot,
				setActive = setActive,
			}
		end
	end
	local gemSnap = snapshot_granted_gems(b)

	local bossPreset = resolve_boss_preset(b, args.bossPreset)
	local allowedConds = {}
	if type(args.allowedConditionVars) == "table" then
		for _, k in ipairs(args.allowedConditionVars) do
			if type(k) == "string" then
				allowedConds[k] = true
			end
		end
	end

	local disabledBuffs = {}
	local lockInfo = {
		bossPreset = bossPreset,
		chargesForcedOff = true,
		flasksForcedOff = true,
		unprovenDebuffsForbidden = true,
		customModsUntouched = true,
		disabledUserBuffsKo = disabledBuffs,
	}

	local ok, res = pcall(function()
		if args.skipConfigLock ~= true then
			input.enemyIsBoss = bossPreset

			for _, ch in ipairs(CHARGE_VARS) do
				if input[ch.var] == true then
					t_insert(disabledBuffs, ch.label .. " 강제 해제")
				end
				input[ch.var] = false
				if input[ch.override] ~= nil then
					input[ch.override] = nil
				end
			end

			for _, entry in ipairs(savedSlots) do
				if entry.slot.slotName:find("^Flask") then
					if entry.slot.active then
						t_insert(disabledBuffs, "플라스크 비활성 (" .. entry.slot.slotName .. ")")
					end
					entry.slot.active = false
					if entry.setSlot then
						entry.setSlot.active = false
					end
				end
			end

			if input.conditionUsingFlask == true then
				t_insert(disabledBuffs, "플라스크 효과 중 강제 해제")
			end
			input.conditionUsingFlask = false

			local condKeys = {}
			for k, v in pairs(input) do
				if type(k) == "string" and k:find("^condition") and k ~= "conditionUsingFlask" and v == true then
					if not allowedConds[k] then
						t_insert(condKeys, k)
					end
				end
			end
			t_sort(condKeys)
			for _, k in ipairs(condKeys) do
				input[k] = nil
				t_insert(disabledBuffs, k .. " 강제 해제")
			end

			configTab:UpdateControls()
			configTab:BuildModList()
			b.modFlag = true
			wl.recalc()
		end

		return fn(lockInfo, gemSnap)
	end)

	-- Unconditional rollback to exact prior build state.
	restore_fields(input, savedInput)
	for _, entry in ipairs(savedSlots) do
		entry.slot.active = entry.active
		if entry.setSlot then
			entry.setSlot.active = entry.setActive
		end
	end
	b.calcsTab.input.misc_buffMode = savedBuffMode
	restore_granted_gems(gemSnap)
	configTab:UpdateControls()
	configTab:BuildModList()
	b.modFlag = true
	pcall(wl.recalc)

	if not ok then
		error(res, 0)
	end
	return res
end

local function parse_item_for_slot(b, slotName, raw)
	local slot = b.itemsTab.slots[slotName]
	if not slot then
		return nil, "unknown slot '" .. tostring(slotName) .. "'"
	end
	if type(raw) ~= "string" or not string.find(raw, "%S") then
		return nil, "empty item raw text"
	end
	local ok, item = pcall(function()
		return new("Item"):Item(raw)
	end)
	if not ok or not item or not item.base then
		return nil, "could not parse item"
	end
	item:NormaliseQuality()
	item:BuildModList()
	if not b.itemsTab:IsItemValidForSlot(item, slotName) then
		return nil, "item does not fit slot '" .. slotName .. "'"
	end
	return item, nil
end

local function eval_with_overrides(b, calcFunc, gemSnap, itemSwaps, addNodes, removeNodes, withFull)
	local override = {}
	if addNodes and next(addNodes) ~= nil then
		override.addNodes = addNodes
	end
	if removeNodes and next(removeNodes) ~= nil then
		override.removeNodes = removeNodes
	end

	if not itemSwaps or #itemSwaps == 0 then
		local ok, output = pcall(calcFunc, override, withFull)
		restore_granted_gems(gemSnap)
		return ok, output
	end

	if #itemSwaps == 1 then
		local swap = itemSwaps[1]
		if not (swap.item.base and swap.item.base.type == "Sceptre" and string.match(swap.slotName, "^Weapon 1")) then
			override.repSlotName = swap.slotName
			override.repItem = swap.item
			local ok, output = pcall(calcFunc, override, withFull)
			restore_granted_gems(gemSnap)
			return ok, output
		end
	end

	-- Multi-item swap or Sceptre Weapon 1 swap via temporary negative item IDs.
	local activeSet = b.itemsTab.activeItemSet
	local saved = {}
	local savedTemps = {}
	local nextTempId = -1

	local function save_slot(slotName)
		if saved[slotName] then
			return saved[slotName]
		end
		local sl = b.itemsTab.slots[slotName]
		if not sl then
			return nil
		end
		local setSl = activeSet and activeSet[slotName]
		local rec = {
			slot = sl,
			origSel = sl.selItemId,
			setSlot = setSl,
			origSetSel = setSl and setSl.selItemId or nil,
		}
		saved[slotName] = rec
		return rec
	end

	for _, swap in ipairs(itemSwaps) do
		local rec = save_slot(swap.slotName)
		if rec then
			local tempId = nextTempId
			nextTempId = nextTempId - 1
			savedTemps[tempId] = b.itemsTab.items[tempId]
			b.itemsTab.items[tempId] = swap.item
			rec.slot.selItemId = tempId
			if rec.setSlot then
				rec.setSlot.selItemId = tempId
			end
			if swap.item.base and swap.item.base.type == "Sceptre" and string.match(swap.slotName, "^Weapon 1") then
				local offName = swap.slotName == "Weapon 1" and "Weapon 2"
					or (swap.slotName == "Weapon 1 Set 3" and "Weapon 2 Set 3" or "Weapon 2 Swap")
				local offRec = save_slot(offName)
				if offRec then
					local offItem = offRec.origSel and offRec.origSel ~= 0 and b.itemsTab.items[offRec.origSel]
					if offItem and offItem.base and offItem.base.type == "Quiver" then
						offRec.slot.selItemId = 0
						if offRec.setSlot then
							offRec.setSlot.selItemId = 0
						end
					end
				end
			end
		end
	end

	local ok, output = pcall(calcFunc, override, withFull)

	for _, rec in pairs(saved) do
		rec.slot.selItemId = rec.origSel
		if rec.setSlot then
			rec.setSlot.selItemId = rec.origSetSel
		end
	end
	for tempId, prev in pairs(savedTemps) do
		b.itemsTab.items[tempId] = prev
	end
	restore_granted_gems(gemSnap)
	return ok, output
end

local function stat_pct_delta(baseVal, newVal)
	local a = finite(baseVal) and baseVal or 0
	local c = finite(newVal) and newVal or 0
	if a <= 0 then
		if c > 0 then
			return 100
		end
		return 0
	end
	return (c - a) / m_abs(a) * 100
end

local function min_ele_max_hit(stats)
	local f = stats.FireMaximumHitTaken or 0
	local c = stats.ColdMaximumHitTaken or 0
	local l = stats.LightningMaximumHitTaken or 0
	return m_min(f, m_min(c, l))
end

local function primary_dps(stats)
	if finite(stats.FullDPS) and stats.FullDPS > 0 then
		return stats.FullDPS
	end
	if finite(stats.CombinedDPS) and stats.CombinedDPS > 0 then
		return stats.CombinedDPS
	end
	return stats.TotalDPS or 0
end

local function score_delta(base, stats, objective)
	local dpsPct = stat_pct_delta(primary_dps(base), primary_dps(stats))
	local ehpPct = stat_pct_delta(base.TotalEHP, stats.TotalEHP)
	local physPct = stat_pct_delta(base.PhysicalMaximumHitTaken, stats.PhysicalMaximumHitTaken)
	local elePct = stat_pct_delta(min_ele_max_hit(base), min_ele_max_hit(stats))
	local chaosPct = stat_pct_delta(base.ChaosMaximumHitTaken, stats.ChaosMaximumHitTaken)
	local score
	if objective == "dps" then
		score = dpsPct * 0.8 + ehpPct * 0.1 + physPct * 0.1
	elseif objective == "ehp" then
		score = ehpPct * 0.55 + physPct * 0.25 + elePct * 0.15 + dpsPct * 0.05
	elseif objective == "max_hit" then
		score = physPct * 0.45 + elePct * 0.3 + chaosPct * 0.15 + dpsPct * 0.1
	else
		score = dpsPct * 0.45 + ehpPct * 0.25 + physPct * 0.2 + elePct * 0.1
	end
	return score, dpsPct, ehpPct, physPct, elePct, chaosPct
end

local function round2(v)
	if not finite(v) then
		return 0
	end
	return m_floor(v * 100 + 0.5) / 100
end

function M.scanUniqueSynergies(args)
	local b = require_build()
	local started = now_ms()
	local budgetMs = clamp(args.budgetMs, 200, 12000, 4000)
	local objective = type(args.objective) == "string" and args.objective or "balanced"
	local maxBudgetEx = clamp(args.maxBudgetEx, 0, 1000000, 100000)
	local maxUniqueScan = m_floor(clamp(args.maxUniqueScan, 1, 400, 120))
	local topSinglesLimit = m_floor(clamp(args.topSingles, 1, 50, 20))
	local topSynergiesLimit = m_floor(clamp(args.topSynergies, 1, 40, 15))

	local targetSlots = {}
	local slotFilter = {}
	if type(args.slots) == "table" and #args.slots > 0 then
		for _, s in ipairs(args.slots) do
			if type(s) == "string" and b.itemsTab.slots[s] then
				t_insert(targetSlots, s)
				slotFilter[s] = true
			end
		end
	end
	if #targetSlots == 0 then
		for _, s in ipairs(DEFAULT_EQUIP_SLOTS) do
			if b.itemsTab.slots[s] then
				t_insert(targetSlots, s)
				slotFilter[s] = true
			end
		end
	end

	local priceMap = {}
	local hasPrices = false
	if type(args.priceMapEx) == "table" then
		for k, v in pairs(args.priceMapEx) do
			if type(k) == "string" and finite(v) and v >= 0 then
				priceMap[lower(k)] = v
				hasPrices = true
			end
		end
	end
	local includeUnknownPrice
	if type(args.includeUnknownPrice) == "boolean" then
		includeUnknownPrice = args.includeUnknownPrice
	else
		includeUnknownPrice = not hasPrices
	end

	local tabooSet = {}
	if type(args.tabooUniques) == "table" then
		for _, u in ipairs(args.tabooUniques) do
			if type(u) == "string" and u ~= "" then
				tabooSet[lower(u)] = true
			end
		end
	end

	local budgetTiersEx = {}
	if type(args.budgetTiersEx) == "table" then
		for _, t in ipairs(args.budgetTiersEx) do
			if finite(t) and t >= 0 then
				t_insert(budgetTiersEx, t)
			end
		end
		t_sort(budgetTiersEx)
	end

	return with_boss_baseline(b, args, function(lockInfo, gemSnap)
		local calcFunc, calcBase = misc_calculator(b, gemSnap)
		local baseStats = read_full_stats(b, calcBase, true)
		local charLevel = b.characterLevel or 100
		local evals = 0
		local timedOut = false

		-- Collect eligible uniques from main.uniqueDB.list.
		local pool = {}
		local dbList = main and main.uniqueDB and main.uniqueDB.list or {}
		local keys = {}
		for k in pairs(dbList) do
			t_insert(keys, k)
		end
		t_sort(keys)

		for _, key in ipairs(keys) do
			local dbItem = dbList[key]
			if dbItem and dbItem.raw and dbItem.base then
				local lvlReq = dbItem.requirements and dbItem.requirements.level or 0
				if lvlReq <= charLevel then
					local name = plain(dbItem.title or dbItem.name or key)
					local priceEx = priceMap[lower(name)]
					local priceOk = (priceEx ~= nil and priceEx <= maxBudgetEx) or (priceEx == nil and includeUnknownPrice)
					if priceOk then
						local matchedSlot = nil
						for _, slotName in ipairs(targetSlots) do
							local okValid, valid = pcall(b.itemsTab.IsItemValidForSlot, b.itemsTab, dbItem, slotName)
							if okValid and valid then
								matchedSlot = slotName
								break
							end
						end
						if matchedSlot then
							t_insert(pool, {
								key = key,
								name = name,
								baseName = plain(dbItem.baseName or ""),
								type = dbItem.type or "",
								slot = matchedSlot,
								priceEx = priceEx,
								isTaboo = tabooSet[lower(name)] == true,
								raw = dbItem.raw,
							})
						end
					end
				end
			end
		end

		-- Prioritize priced items (cheapest first) so lower budget tiers get dense coverage.
		t_sort(pool, function(a, c)
			local ap = a.priceEx ~= nil
			local cp = c.priceEx ~= nil
			if ap ~= cp then
				return ap
			end
			if ap and a.priceEx ~= c.priceEx then
				return a.priceEx < c.priceEx
			end
			return a.key < c.key
		end)

		local pass1Deadline = started + budgetMs * 0.65
		local singles = {}
		local parsedCache = {}
		local uniqueScanned = 0

		for _, entry in ipairs(pool) do
			if uniqueScanned >= maxUniqueScan then
				break
			end
			if now_ms() >= pass1Deadline then
				timedOut = true
				break
			end
			local item = parse_item_for_slot(b, entry.slot, entry.raw)
			if item then
				uniqueScanned = uniqueScanned + 1
				local okEval, output = eval_with_overrides(b, calcFunc, gemSnap, {
					{ slotName = entry.slot, item = item },
				}, nil, nil, true)
				evals = evals + 1
				if okEval and output then
					local stats = read_full_stats(b, output, true)
					local score, dpsPct, ehpPct, physPct, elePct, chaosPct = score_delta(baseStats, stats, objective)
					parsedCache[entry.key] = item
					t_insert(singles, {
						key = entry.key,
						name = entry.name,
						baseName = entry.baseName,
						type = entry.type,
						slot = entry.slot,
						priceEx = entry.priceEx ~= nil and entry.priceEx or null,
						priceNum = entry.priceEx,
						isTaboo = entry.isTaboo,
						score = round2(score),
						dpsPct = round2(dpsPct),
						ehpPct = round2(ehpPct),
						physMaxHitPct = round2(physPct),
						eleMaxHitPct = round2(elePct),
						chaosMaxHitPct = round2(chaosPct),
						stats = stats,
						raw = entry.raw,
					})
				end
			end
		end

		t_sort(singles, function(a, c)
			if a.score ~= c.score then
				return a.score > c.score
			end
			return a.key < c.key
		end)

		-- Slice Pass-1 results by budget tiers in memory (single-pass efficiency).
		local byTier = {}
		for _, capEx in ipairs(budgetTiersEx) do
			local tierTop = {}
			for _, s in ipairs(singles) do
				if s.priceNum ~= nil and s.priceNum <= capEx then
					t_insert(tierTop, {
						key = s.key,
						name = s.name,
						slot = s.slot,
						priceEx = s.priceEx,
						score = s.score,
						dpsPct = s.dpsPct,
						ehpPct = s.ehpPct,
						physMaxHitPct = s.physMaxHitPct,
					})
					if #tierTop >= 5 then
						break
					end
				end
			end
			t_insert(byTier, { maxEx = capEx, top = tierTop })
		end

		-- Pass 2: 2-way Unique x Keystone/Node synergy detection.
		-- Pick a diverse shortlist: top overall + top defensive/phys + top non-taboo uniques.
		local topUniques = {}
		local seenU = {}
		local function add_unique(u)
			if u and not seenU[u.key] and #topUniques < 10 then
				seenU[u.key] = true
				t_insert(topUniques, u)
			end
		end
		for i = 1, m_min(5, #singles) do
			add_unique(singles[i])
		end
		local byDef = shallow_copy(singles)
		t_sort(byDef, function(a, c)
			return (a.physMaxHitPct + a.ehpPct) > (c.physMaxHitPct + c.ehpPct)
		end)
		for i = 1, m_min(3, #byDef) do
			add_unique(byDef[i])
		end
		for _, s in ipairs(singles) do
			if not s.isTaboo then
				add_unique(s)
			end
			if #topUniques >= 10 then
				break
			end
		end

		-- Gather candidate nodes (explicit list or unallocated Keystones).
		local nodes = b.spec and b.spec.nodes or {}
		local candNodes = {}
		local seenNode = {}
		if type(args.candidateNodeIds) == "table" and #args.candidateNodeIds > 0 then
			for _, nid in ipairs(args.candidateNodeIds) do
				local id = tonumber(nid)
				local node = id and nodes[id]
				if node and not node.alloc and not seenNode[id] and #candNodes < 24 then
					seenNode[id] = true
					t_insert(candNodes, { id = id, node = node, name = plain(node.dn or node.name or tostring(id)), type = node.type or "" })
				end
			end
		else
			local ksIds = {}
			for id, node in pairs(nodes) do
				if type(id) == "number" and node.type == "Keystone" and not node.alloc and not node.ascendancyName then
					t_insert(ksIds, id)
				end
			end
			t_sort(ksIds)
			for _, id in ipairs(ksIds) do
				local node = nodes[id]
				t_insert(candNodes, { id = id, node = node, name = plain(node.dn or node.name or tostring(id)), type = node.type or "" })
				if #candNodes >= 24 then
					break
				end
			end
		end

		local soloNodes = {}
		for _, cn in ipairs(candNodes) do
			if now_ms() - started >= budgetMs then
				timedOut = true
				break
			end
			local okEval, output = eval_with_overrides(b, calcFunc, gemSnap, nil, { [cn.node] = true }, nil, true)
			evals = evals + 1
			if okEval and output then
				local stats = read_full_stats(b, output, true)
				local score, dpsPct, ehpPct, physPct, elePct, chaosPct = score_delta(baseStats, stats, objective)
				soloNodes[cn.id] = {
					id = cn.id,
					node = cn.node,
					name = cn.name,
					type = cn.type,
					score = score,
					dpsPct = dpsPct,
					ehpPct = ehpPct,
					physPct = physPct,
					elePct = elePct,
					chaosPct = chaosPct,
				}
			end
		end

		local synergies = {}
		local antiMetaSynergies = {}
		for _, u in ipairs(topUniques) do
			local item = parsedCache[u.key]
			if item then
				for _, cn in ipairs(candNodes) do
					if now_ms() - started >= budgetMs then
						timedOut = true
						break
					end
					local sn = soloNodes[cn.id]
					if sn then
						local okEval, output = eval_with_overrides(
							b,
							calcFunc,
							gemSnap,
							{ { slotName = u.slot, item = item } },
							{ [cn.node] = true },
							nil,
							true
						)
						evals = evals + 1
						if okEval and output then
							local stats = read_full_stats(b, output, true)
							local cScore, cDps, cEhp, cPhys = score_delta(baseStats, stats, objective)
							local synScore = cScore - u.score - sn.score
							local synDps = cDps - u.dpsPct - sn.dpsPct
							local synEhp = cEhp - u.ehpPct - sn.ehpPct
							local synPhys = cPhys - u.physMaxHitPct - sn.physPct
							if synScore > 1.0 or synEhp > 4.0 or synDps > 4.0 or synPhys > 4.0 then
								local row = {
									uniqueKey = u.key,
									uniqueName = u.name,
									slot = u.slot,
									priceEx = u.priceEx,
									isTaboo = u.isTaboo,
									nodeId = sn.id,
									nodeName = sn.name,
									nodeType = sn.type,
									soloUniqueDpsPct = u.dpsPct,
									soloUniqueEhpPct = u.ehpPct,
									soloNodeDpsPct = round2(sn.dpsPct),
									soloNodeEhpPct = round2(sn.ehpPct),
									combinedDpsPct = round2(cDps),
									combinedEhpPct = round2(cEhp),
									combinedPhysMaxHitPct = round2(cPhys),
									synergyDpsPct = round2(synDps),
									synergyEhpPct = round2(synEhp),
									synergyPhysMaxHitPct = round2(synPhys),
									synergyBonusPct = round2(synScore),
									raw = u.raw,
								}
								t_insert(synergies, row)
								if not u.isTaboo then
									t_insert(antiMetaSynergies, row)
								end
							end
						end
					end
				end
			end
			if timedOut then
				break
			end
		end

		local function syn_cmp(a, c)
			if a.synergyBonusPct ~= c.synergyBonusPct then
				return a.synergyBonusPct > c.synergyBonusPct
			end
			return a.uniqueKey < c.uniqueKey
		end
		t_sort(synergies, syn_cmp)
		t_sort(antiMetaSynergies, syn_cmp)

		local trimmedSingles = {}
		for i = 1, m_min(topSinglesLimit, #singles) do
			local s = singles[i]
			trimmedSingles[i] = {
				key = s.key,
				name = s.name,
				baseName = s.baseName,
				type = s.type,
				slot = s.slot,
				priceEx = s.priceEx,
				isTaboo = s.isTaboo,
				score = s.score,
				dpsPct = s.dpsPct,
				ehpPct = s.ehpPct,
				physMaxHitPct = s.physMaxHitPct,
				eleMaxHitPct = s.eleMaxHitPct,
				chaosMaxHitPct = s.chaosMaxHitPct,
				raw = s.raw,
			}
		end
		local trimmedSyn = {}
		for i = 1, m_min(topSynergiesLimit, #synergies) do
			trimmedSyn[i] = synergies[i]
		end
		local trimmedAnti = {}
		for i = 1, m_min(topSynergiesLimit, #antiMetaSynergies) do
			trimmedAnti[i] = antiMetaSynergies[i]
		end

		return {
			baseStats = baseStats,
			configLock = lockInfo,
			singles = trimmedSingles,
			byTier = byTier,
			synergies = trimmedSyn,
			antiMetaSynergies = trimmedAnti,
			uniqueScanned = uniqueScanned,
			evals = evals,
			timedOut = timedOut,
			ms = round2(now_ms() - started),
		}
	end)
end

function M.batchEvaluateCandidates(args)
	local b = require_build()
	local candidates = args.candidates
	if type(candidates) ~= "table" then
		error("batchEvaluateCandidates needs a candidates array", 0)
	end
	if #candidates > 24 then
		error("batchEvaluateCandidates accepts at most 24 candidates, got " .. #candidates, 0)
	end

	local started = now_ms()
	local budgetMs = clamp(args.budgetMs, 200, 14000, 6000)
	local includeUnbuffed = args.includeUnbuffed ~= false

	return with_boss_baseline(b, args, function(lockInfo, gemSnap)
		local calcFunc, calcBase = misc_calculator(b, gemSnap)
		local baseStats = read_full_stats(b, calcBase, true)
		local env = b.calcsTab.mainEnv
		local isMinion = env and env.player and env.player.mainSkill ~= nil and env.player.mainSkill.minion ~= nil or false

		local baseUnbuffedRatioPct = null
		if includeUnbuffed then
			local prevMode = b.calcsTab.input.misc_buffMode
			b.calcsTab.input.misc_buffMode = "UNBUFFED"
			b.modFlag = true
			local okU = pcall(wl.recalc)
			if okU and b.calcsTab.calcsOutput then
				local uStats = read_full_stats(b, b.calcsTab.calcsOutput, true)
				local effDps = primary_dps(baseStats)
				local unbDps = primary_dps(uStats)
				if effDps > 0 and unbDps >= 0 then
					baseUnbuffedRatioPct = round2(unbDps / effDps * 100)
				end
			end
			b.calcsTab.input.misc_buffMode = prevMode
			b.modFlag = true
			pcall(wl.recalc)
			calcFunc, calcBase = misc_calculator(b, gemSnap)
		end

		local nodes = b.spec and b.spec.nodes or {}
		local results = {}
		local pendingUnbuffed = {}
		local evals = 0
		local timedOut = false

		-- Pass 1: fast effective-stat evaluation for every candidate via calcFunc.
		for idx, cand in ipairs(candidates) do
			if now_ms() - started >= budgetMs then
				timedOut = true
				break
			end
			if type(cand) == "table" then
				local cid = tostring(cand.id or ("cand-" .. idx))
				local addNodes, removeNodes = {}, {}
				if type(cand.addNodeIds) == "table" then
					for _, nid in ipairs(cand.addNodeIds) do
						local node = nodes[tonumber(nid)]
						if node and not node.alloc then
							addNodes[node] = true
						end
					end
				end
				if cand.anointNodeId ~= nil then
					local anode = nodes[tonumber(cand.anointNodeId)]
					if anode and not anode.alloc then
						addNodes[anode] = true
					end
				end
				if type(cand.removeNodeIds) == "table" then
					for _, nid in ipairs(cand.removeNodeIds) do
						local node = nodes[tonumber(nid)]
						if node and node.alloc then
							removeNodes[node] = true
						end
					end
				end

				local swaps = {}
				local parseErr = nil
				if type(cand.items) == "table" then
					for _, it in ipairs(cand.items) do
						if type(it) == "table" and type(it.slot) == "string" and type(it.raw) == "string" then
							local parsed, err = parse_item_for_slot(b, it.slot, it.raw)
							if not parsed then
								parseErr = err
								break
							end
							t_insert(swaps, { slotName = it.slot, item = parsed })
						end
					end
				end

				if parseErr then
					t_insert(results, {
						id = cid,
						ok = false,
						error = parseErr,
					})
				else
					local okEval, output = eval_with_overrides(b, calcFunc, gemSnap, swaps, addNodes, removeNodes, true)
					evals = evals + 1
					if okEval and output then
						local stats = read_full_stats(b, output, true)
						local deltas, pct = compare_full(baseStats, stats)
						local row = {
							id = cid,
							ok = true,
							stats = stats,
							deltas = deltas,
							pct = pct,
							unbuffedRatioPct = null,
						}
						t_insert(results, row)
						local effDps = primary_dps(stats)
						if includeUnbuffed and effDps > 0 then
							t_insert(pendingUnbuffed, {
								row = row,
								effDps = effDps,
								swaps = swaps,
								addNodes = addNodes,
								removeNodes = removeNodes,
							})
						end
					else
						t_insert(results, {
							id = cid,
							ok = false,
							error = tostring(output),
						})
					end
				end
			end
		end

		-- Pass 2: optional per-candidate UNBUFFED ratio using a single save/restore cycle.
		if includeUnbuffed and #pendingUnbuffed > 0 then
			if now_ms() - started >= budgetMs then
				timedOut = true
			else
				local spec = b.spec
				local savedAlloc = {}
				for nid, nd in pairs(spec.allocNodes or {}) do
					savedAlloc[nid] = nd
				end
				local activeSet = b.itemsTab.activeItemSet
				local prevMode = b.calcsTab.input.misc_buffMode
				local touchedSlots = {}
				local savedTemps = {}
				local nextTempId = -201

				local function save_slot_once(slotName)
					if touchedSlots[slotName] then
						return touchedSlots[slotName]
					end
					local sl = b.itemsTab.slots[slotName]
					if not sl then
						return nil
					end
					local setSl = activeSet and activeSet[slotName]
					local rec = {
						slot = sl,
						origSel = sl.selItemId,
						setSlot = setSl,
						origSetSel = setSl and setSl.selItemId or nil,
					}
					touchedSlots[slotName] = rec
					return rec
				end

				local function reset_to_base_in_memory()
					for nid, nd in pairs(spec.allocNodes or {}) do
						if not savedAlloc[nid] then
							nd.alloc = false
							spec.allocNodes[nid] = nil
						end
					end
					for nid, nd in pairs(savedAlloc) do
						nd.alloc = true
						spec.allocNodes[nid] = nd
					end
					for _, rec in pairs(touchedSlots) do
						rec.slot.selItemId = rec.origSel
						if rec.setSlot then
							rec.setSlot.selItemId = rec.origSetSel
						end
					end
				end

				pcall(function()
					b.calcsTab.input.misc_buffMode = "UNBUFFED"
					for _, entry in ipairs(pendingUnbuffed) do
						if now_ms() - started >= budgetMs then
							timedOut = true
							break
						end
						reset_to_base_in_memory()
						for nd in pairs(entry.addNodes) do
							nd.alloc = true
							spec.allocNodes[nd.id] = nd
						end
						for nd in pairs(entry.removeNodes) do
							nd.alloc = false
							spec.allocNodes[nd.id] = nil
						end
						for _, sw in ipairs(entry.swaps) do
							local rec = save_slot_once(sw.slotName)
							if rec then
								local tempId = nextTempId
								nextTempId = nextTempId - 1
								savedTemps[tempId] = b.itemsTab.items[tempId]
								b.itemsTab.items[tempId] = sw.item
								rec.slot.selItemId = tempId
								if rec.setSlot then
									rec.setSlot.selItemId = tempId
								end
								if sw.item.base and sw.item.base.type == "Sceptre" and string.match(sw.slotName, "^Weapon 1") then
									local offName = sw.slotName == "Weapon 1" and "Weapon 2" or "Weapon 2 Swap"
									local offRec = save_slot_once(offName)
									if offRec then
										local offItem = offRec.origSel and offRec.origSel ~= 0 and b.itemsTab.items[offRec.origSel]
										if offItem and offItem.base and offItem.base.type == "Quiver" then
											offRec.slot.selItemId = 0
											if offRec.setSlot then
												offRec.setSlot.selItemId = 0
											end
										end
									end
								end
							end
						end
						spec:BuildAllDependsAndPaths()
						b.modFlag = true
						local okRecalc = pcall(wl.recalc)
						restore_granted_gems(gemSnap)
						if okRecalc and b.calcsTab.calcsOutput then
							local cuStats = read_full_stats(b, b.calcsTab.calcsOutput, true)
							local unbDps = primary_dps(cuStats)
							if unbDps >= 0 then
								entry.row.unbuffedRatioPct = round2(unbDps / entry.effDps * 100)
							end
						end
					end
				end)

				-- Unconditional single restore back to baseline state.
				reset_to_base_in_memory()
				for tempId, prev in pairs(savedTemps) do
					b.itemsTab.items[tempId] = prev
				end
				b.calcsTab.input.misc_buffMode = prevMode
				spec:BuildAllDependsAndPaths()
				b.modFlag = true
				pcall(wl.recalc)
				restore_granted_gems(gemSnap)
			end
		end

		return {
			baseStats = baseStats,
			baseUnbuffedRatioPct = baseUnbuffedRatioPct,
			isMinion = isMinion,
			configLock = lockInfo,
			results = results,
			evals = evals,
			timedOut = timedOut,
			ms = round2(now_ms() - started),
		}
	end)
end

local function mod_signature(m)
	return tostring(m.name or "") .. "|" .. tostring(m.type or "") .. "|" .. tostring(m.source or "") .. "|" .. tostring(m.sourceName or "") .. "|" .. tostring(m.nodeId or "")
end

local function diff_breakdowns(beforeMap, afterMap)
	local diffs = {}
	for _, statName in ipairs(beforeMap._order or {}) do
		local bData = beforeMap[statName]
		local aData = afterMap[statName]
		if aData and aData.found then
			-- Group before/after mods into multiset buckets by signature so multiple
			-- lines sharing name/type/source never overwrite each other.
			local bBuckets = {}
			local aBuckets = {}
			local sigOrder = {}
			local sigSeen = {}

			local function record_sig(sig)
				if not sigSeen[sig] then
					sigSeen[sig] = true
					t_insert(sigOrder, sig)
				end
			end

			for _, m in ipairs(aData.mods or {}) do
				local sig = mod_signature(m)
				record_sig(sig)
				local list = aBuckets[sig]
				if not list then
					list = {}
					aBuckets[sig] = list
				end
				t_insert(list, m)
			end
			if bData and bData.found and type(bData.mods) == "table" then
				for _, m in ipairs(bData.mods) do
					local sig = mod_signature(m)
					record_sig(sig)
					local list = bBuckets[sig]
					if not list then
						list = {}
						bBuckets[sig] = list
					end
					t_insert(list, m)
				end
			end

			local added = {}
			local changed = {}
			local removed = {}

			for _, sig in ipairs(sigOrder) do
				local bList = bBuckets[sig] or {}
				local aList = aBuckets[sig] or {}
				local bMatched = {}
				local aMatched = {}

				-- Step 1: cancel identical (signature + displayValue) occurrences 1-to-1.
				for ai, am in ipairs(aList) do
					local aDisp = tostring(am.displayValue or "")
					for bi, bm in ipairs(bList) do
						if not bMatched[bi] and tostring(bm.displayValue or "") == aDisp then
							aMatched[ai] = true
							bMatched[bi] = true
							break
						end
					end
				end

				local aUnmatched = {}
				for ai, am in ipairs(aList) do
					if not aMatched[ai] then
						t_insert(aUnmatched, am)
					end
				end
				local bUnmatched = {}
				for bi, bm in ipairs(bList) do
					if not bMatched[bi] then
						t_insert(bUnmatched, bm)
					end
				end

				-- Step 2: pair unmatched lines with the same signature as changed;
				-- leftovers are added or removed.
				local pairCount = m_min(#aUnmatched, #bUnmatched)
				for k = 1, pairCount do
					local bm = bUnmatched[k]
					local am = aUnmatched[k]
					t_insert(changed, {
						change = "changed",
						beforeValue = bm.displayValue or "",
						displayValue = am.displayValue or "",
						value = am.value,
						type = am.type or "",
						source = am.source or "",
						sourceName = am.sourceName or "",
						name = am.name or "",
						nodeId = am.nodeId,
					})
				end
				for k = pairCount + 1, #aUnmatched do
					local am = aUnmatched[k]
					t_insert(added, {
						change = "added",
						displayValue = am.displayValue or "",
						value = am.value,
						type = am.type or "",
						source = am.source or "",
						sourceName = am.sourceName or "",
						name = am.name or "",
						nodeId = am.nodeId,
					})
				end
				for k = pairCount + 1, #bUnmatched do
					local bm = bUnmatched[k]
					t_insert(removed, {
						change = "removed",
						displayValue = bm.displayValue or "",
						value = bm.value,
						type = bm.type or "",
						source = bm.source or "",
						sourceName = bm.sourceName or "",
						name = bm.name or "",
						nodeId = bm.nodeId,
					})
				end
			end

			local combined = {}
			for _, list in ipairs({ added, changed, removed }) do
				for _, row in ipairs(list) do
					if #combined < 8 then
						t_insert(combined, row)
					end
				end
			end
			if #combined > 0 then
				t_insert(diffs, {
					stat = statName,
					label = aData.label or statName,
					modDiffs = combined,
				})
			end
		end
	end
	return diffs
end

function M.ablateCandidate(args)
	local b = require_build()
	local rawGroups = args.groups
	if type(rawGroups) ~= "table" or #rawGroups == 0 then
		error("ablateCandidate needs a non-empty groups array", 0)
	end
	if #rawGroups > 12 then
		error("ablateCandidate accepts at most 12 groups, got " .. #rawGroups, 0)
	end

	local started = now_ms()
	local budgetMs = clamp(args.budgetMs, 200, 12000, 5000)
	local objective = type(args.objective) == "string" and args.objective or "balanced"
	local breakdownStats = {}
	if type(args.breakdownStats) == "table" and #args.breakdownStats > 0 then
		for i = 1, m_min(6, #args.breakdownStats) do
			if type(args.breakdownStats[i]) == "string" and args.breakdownStats[i] ~= "" then
				t_insert(breakdownStats, args.breakdownStats[i])
			end
		end
	else
		for _, s in ipairs(DEFAULT_BREAKDOWN_STATS) do
			t_insert(breakdownStats, s)
		end
	end

	return with_boss_baseline(b, args, function(lockInfo, gemSnap)
		local calcFunc, calcBase = misc_calculator(b, gemSnap)
		local baseStats = read_full_stats(b, calcBase, true)
		local nodes = b.spec and b.spec.nodes or {}
		local evals = 0
		local timedOut = false

		-- Parse all change groups once.
		local groups = {}
		for idx, g in ipairs(rawGroups) do
			if type(g) == "table" then
				local parsedGroup = {
					id = tostring(g.id or ("group-" .. idx)),
					label = tostring(g.label or ("Group " .. idx)),
					kind = tostring(g.kind or "passive_cluster"),
					addNodes = {},
					removeNodes = {},
					swaps = {},
				}
				if type(g.addNodeIds) == "table" then
					for _, nid in ipairs(g.addNodeIds) do
						local node = nodes[tonumber(nid)]
						if node and not node.alloc then
							parsedGroup.addNodes[node] = true
						end
					end
				end
				if g.anointNodeId ~= nil then
					local anode = nodes[tonumber(g.anointNodeId)]
					if anode and not anode.alloc then
						parsedGroup.addNodes[anode] = true
					end
				end
				if type(g.removeNodeIds) == "table" then
					for _, nid in ipairs(g.removeNodeIds) do
						local node = nodes[tonumber(nid)]
						if node and node.alloc then
							parsedGroup.removeNodes[node] = true
						end
					end
				end
				if type(g.items) == "table" then
					for _, it in ipairs(g.items) do
						if type(it) ~= "table" or type(it.slot) ~= "string" or type(it.raw) ~= "string" then
							error("ablateCandidate group '" .. parsedGroup.id .. "' has invalid item entry", 0)
						end
						local parsed, err = parse_item_for_slot(b, it.slot, it.raw)
						if not parsed then
							error(
								"ablateCandidate group '"
									.. parsedGroup.id
									.. "' item parse failed ("
									.. tostring(it.slot)
									.. "): "
									.. tostring(err),
								0
							)
						end
						t_insert(parsedGroup.swaps, { slotName = it.slot, item = parsed })
					end
				end
				t_insert(groups, parsedGroup)
			end
		end

		local function merge_groups(skipIdx, onlyPairA, onlyPairB)
			local addN, remN, swaps = {}, {}, {}
			local slotMap = {}
			for i, g in ipairs(groups) do
				local include = true
				if skipIdx ~= nil and i == skipIdx then
					include = false
				elseif onlyPairA ~= nil then
					include = (i == onlyPairA) or (onlyPairB ~= nil and i == onlyPairB)
				end
				if include then
					for n in pairs(g.addNodes) do
						addN[n] = true
					end
					for n in pairs(g.removeNodes) do
						remN[n] = true
					end
					for _, sw in ipairs(g.swaps) do
						slotMap[sw.slotName] = sw
					end
				end
			end
			for _, sw in pairs(slotMap) do
				t_insert(swaps, sw)
			end
			return swaps, addN, remN
		end

		-- Full combined evaluation.
		local allSwaps, allAdd, allRem = merge_groups(nil)
		local okAll, outAll = eval_with_overrides(b, calcFunc, gemSnap, allSwaps, allAdd, allRem, true)
		evals = evals + 1
		local combinedStats = (okAll and outAll) and read_full_stats(b, outAll, true) or baseStats
		local combScore, combDps, combEhp, combPhys, combEle, combChaos = score_delta(baseStats, combinedStats, objective)

		-- Solo + Leave-One-Out ablations.
		local soloResults = {}
		local ablations = {}
		for i, g in ipairs(groups) do
			if now_ms() - started >= budgetMs * 0.7 then
				timedOut = true
				break
			end
			local sSwaps, sAdd, sRem = merge_groups(nil, i, nil)
			local okS, outS = eval_with_overrides(b, calcFunc, gemSnap, sSwaps, sAdd, sRem, true)
			evals = evals + 1
			local sStats = (okS and outS) and read_full_stats(b, outS, true) or baseStats
			local sScore, sDps, sEhp, sPhys = score_delta(baseStats, sStats, objective)
			soloResults[i] = { score = sScore, dpsPct = sDps, ehpPct = sEhp, physPct = sPhys }

			local marginalDps, marginalEhp, marginalPhys, marginalScore = sDps, sEhp, sPhys, sScore
			local synDps, synEhp, synPhys, synScore = 0, 0, 0, 0
			if #groups >= 2 then
				local wSwaps, wAdd, wRem = merge_groups(i)
				local okW, outW = eval_with_overrides(b, calcFunc, gemSnap, wSwaps, wAdd, wRem, true)
				evals = evals + 1
				if okW and outW then
					local wStats = read_full_stats(b, outW, true)
					local wScore, wDps, wEhp, wPhys = score_delta(baseStats, wStats, objective)
					marginalDps = combDps - wDps
					marginalEhp = combEhp - wEhp
					marginalPhys = combPhys - wPhys
					marginalScore = combScore - wScore
					synDps = marginalDps - sDps
					synEhp = marginalEhp - sEhp
					synPhys = marginalPhys - sPhys
					synScore = marginalScore - sScore
				end
			end

			t_insert(ablations, {
				id = g.id,
				label = g.label,
				kind = g.kind,
				soloDpsPct = round2(sDps),
				soloEhpPct = round2(sEhp),
				soloPhysMaxHitPct = round2(sPhys),
				marginalDpsPct = round2(marginalDps),
				marginalEhpPct = round2(marginalEhp),
				marginalPhysMaxHitPct = round2(marginalPhys),
				synergyDpsPct = round2(synDps),
				synergyEhpPct = round2(synEhp),
				synergyPhysMaxHitPct = round2(synPhys),
				synergyBonusPct = round2(synScore),
			})
		end

		-- Pairwise 2-way synergy detection when #groups is compact.
		local pairwiseSynergies = {}
		if #groups >= 2 and #groups <= 6 and not timedOut then
			for i = 1, #groups - 1 do
				for j = i + 1, #groups do
					if now_ms() - started >= budgetMs * 0.85 then
						timedOut = true
						break
					end
					local si, sj = soloResults[i], soloResults[j]
					if si and sj then
						local pSwaps, pAdd, pRem = merge_groups(nil, i, j)
						local okP, outP = eval_with_overrides(b, calcFunc, gemSnap, pSwaps, pAdd, pRem, true)
						evals = evals + 1
						if okP and outP then
							local pStats = read_full_stats(b, outP, true)
							local pScore, pDps, pEhp, pPhys = score_delta(baseStats, pStats, objective)
							local synScore = pScore - si.score - sj.score
							local synDps = pDps - si.dpsPct - sj.dpsPct
							local synEhp = pEhp - si.ehpPct - sj.ehpPct
							local synPhys = pPhys - si.physPct - sj.physPct
							if m_abs(synScore) >= 1.0 or m_abs(synEhp) >= 3.0 or m_abs(synDps) >= 3.0 then
								t_insert(pairwiseSynergies, {
									groupAId = groups[i].id,
									groupALabel = groups[i].label,
									groupBId = groups[j].id,
									groupBLabel = groups[j].label,
									soloADpsPct = round2(si.dpsPct),
									soloAEhpPct = round2(si.ehpPct),
									soloAPhysMaxHitPct = round2(si.physPct),
									soloBDpsPct = round2(sj.dpsPct),
									soloBEhpPct = round2(sj.ehpPct),
									soloBPhysMaxHitPct = round2(sj.physPct),
									combinedDpsPct = round2(pDps),
									combinedEhpPct = round2(pEhp),
									combinedPhysMaxHitPct = round2(pPhys),
									synergyDpsPct = round2(synDps),
									synergyEhpPct = round2(synEhp),
									synergyPhysMaxHitPct = round2(synPhys),
									synergyBonusPct = round2(synScore),
								})
							end
						end
					end
				end
				if timedOut then
					break
				end
			end
			t_sort(pairwiseSynergies, function(a, c)
				return m_abs(a.synergyBonusPct) > m_abs(c.synergyBonusPct)
			end)
		end

		-- Exact PoB2 sidebar statBreakdown mod diffs (before vs after full candidate).
		local breakdownDiffs = {}
		if not timedOut and now_ms() - started < budgetMs and type(M.statBreakdown) == "function" then
			local beforeMap = { _order = breakdownStats }
			for _, statName in ipairs(breakdownStats) do
				local okB, resB = pcall(M.statBreakdown, { stat = statName })
				if okB and type(resB) == "table" then
					beforeMap[statName] = resB
				end
			end

			-- Temporarily apply full candidate to active spec/items to read after-breakdowns,
			-- then restore exact prior allocations & slots unconditionally.
			local spec = b.spec
			local savedAlloc = {}
			for id, node in pairs(spec.allocNodes or {}) do
				savedAlloc[id] = node
			end
			local activeSet = b.itemsTab.activeItemSet
			local savedSlots = {}
			local savedTemps = {}
			local nextTempId = -101

			local afterMap = { _order = breakdownStats }
			local okAfter = pcall(function()
				for node in pairs(allAdd) do
					node.alloc = true
					spec.allocNodes[node.id] = node
				end
				for node in pairs(allRem) do
					node.alloc = false
					spec.allocNodes[node.id] = nil
				end
				for _, sw in ipairs(allSwaps) do
					local sl = b.itemsTab.slots[sw.slotName]
					if sl then
						local setSl = activeSet and activeSet[sw.slotName]
						savedSlots[sw.slotName] = {
							slot = sl,
							origSel = sl.selItemId,
							setSlot = setSl,
							origSetSel = setSl and setSl.selItemId or nil,
						}
						local tempId = nextTempId
						nextTempId = nextTempId - 1
						savedTemps[tempId] = b.itemsTab.items[tempId]
						b.itemsTab.items[tempId] = sw.item
						sl.selItemId = tempId
						if setSl then
							setSl.selItemId = tempId
						end
					end
				end
				spec:BuildAllDependsAndPaths()
				b.modFlag = true
				wl.recalc()
				for _, statName in ipairs(breakdownStats) do
					local okA, resA = pcall(M.statBreakdown, { stat = statName })
					if okA and type(resA) == "table" then
						afterMap[statName] = resA
					end
				end
			end)

			-- Unconditionally restore spec allocations & item slots.
			for id, node in pairs(spec.allocNodes or {}) do
				if not savedAlloc[id] then
					node.alloc = false
					spec.allocNodes[id] = nil
				end
			end
			for id, node in pairs(savedAlloc) do
				node.alloc = true
				spec.allocNodes[id] = node
			end
			for _, rec in pairs(savedSlots) do
				rec.slot.selItemId = rec.origSel
				if rec.setSlot then
					rec.setSlot.selItemId = rec.origSetSel
				end
			end
			for tempId, prev in pairs(savedTemps) do
				b.itemsTab.items[tempId] = prev
			end
			spec:BuildAllDependsAndPaths()
			b.modFlag = true
			pcall(wl.recalc)

			if okAfter then
				breakdownDiffs = diff_breakdowns(beforeMap, afterMap)
			end
		end

		return {
			baseStats = baseStats,
			combinedStats = combinedStats,
			combinedPct = {
				dpsPct = round2(combDps),
				ehpPct = round2(combEhp),
				physMaxHitPct = round2(combPhys),
				eleMaxHitPct = round2(combEle),
				chaosMaxHitPct = round2(combChaos),
			},
			configLock = lockInfo,
			ablations = ablations,
			pairwiseSynergies = pairwiseSynergies,
			breakdownDiffs = breakdownDiffs,
			evals = evals,
			timedOut = timedOut,
			ms = round2(now_ms() - started),
		}
	end)
end
