-- Item database and item crafting methods. The logic mirrors the Craft item, Edit item and Add
-- modifier popups of PoB2's Items tab, using PoB2's own Item class and data tables.

local json = wl.json
local null = json.null
local m_floor, m_max, m_min = math.floor, math.max, math.min
local t_insert, t_sort, t_concat = table.insert, table.sort, table.concat
local OBJECT = { __jsontype = "object" }
local MAX_ITEM_TEXT_BYTES = 65536
local MAX_LIST_LIMIT = 2000
local MAX_CUSTOM_LINES = 50
local MAX_CUSTOM_LINE_BYTES = 500
local MAX_ROLLS = 200

-- Conquerors Bloodmarked trigger suffixes require a companion implicit `Grants Skill: Level N <Name>`
-- line in PoB2 so ModParser.lua creates the ExtraSkill group on the weapon/belt.
local BLOODMARKED_TRIGGER_SKILL = {
	ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1 = { skillName = "Elemental Discharge", skillId = "TriggeredElementalDischargeOnConsumeIgnitePlayer" },
	ConquerorsGrantsTriggerAcceleratedGrowthOnDrench1 = { skillName = "Accelerated Growth", skillId = "TriggeredAcceleratedGrowthOnDrenchPlayer" },
	ConquerorsGrantsTriggerIceFragmentsOnHitVsFrozenEnemy1 = { skillName = "Ice Fragments", skillId = "IceFragmentsPlayer" },
	ConquerorsGrantsSpendPowerChargeToTriggerMoonbeamOnHit1 = { skillName = "Moonbeam", skillId = "TriggeredMoonbeamFromPowerChargePlayer" },
	ConquerorsGrantsSpendEnduranceChargeToTriggerCraterOnSlamLanding1 = { skillName = "Crater", skillId = "TriggeredCraterFromEnduranceChargePlayer" },
	ConquerorsGrantsTriggerSkitteringStoneOnSlam1 = { skillName = "Skittering Stone", skillId = "TriggeredSkitteringStoneOnSlamPlayer" },
	ConquerorsGrantsTriggerFleshChunksOnKill1 = { skillName = "Flesh Chunks", skillId = "TriggeredFleshChunksOnKillPlayer" },
	ConquerorsGrantsTriggerImpalingBladeOnHeavyStun1 = { skillName = "Impaling Blade", skillId = "TriggeredImpalingBladeOnStunPlayer" },
	ConquerorsGrantsTriggerToxicPustuleOnPoison1 = { skillName = "Poison Pustule", skillId = "TriggeredToxicPustuleOnPoisonPlayer" },
	ConquerorsSwordVampiricSandDisks1 = { skillName = "Blood Pool", skillId = "TriggeredSandDiskBloodGroundPlayer" },
	ConquerorsDaggerEngulfInDarknessChaosSkills1 = { skillName = "Grasp of Darkness", skillId = "EngulfedInDarknessFromHitWithChaosSkillsPlayer" },
	ConquerorsBeltGrantsTriggerBloodNovaOnUsingLifeFlask1 = { skillName = "Blood Nova", skillId = "TriggeredBloodNovaFromLifeFlaskPlayer" },
	ConquerorsGrantsTriggerBoneShrapnelOnPin1 = { skillName = "Bone Shrapnel", skillId = "TriggeredBoneShrapnelOnPinPlayer" },
	ConquerorsGrantsSpendFrenzyChargeToTriggerBuriedBladeOnHit1 = { skillName = "Buried Blade", skillId = "TriggeredBuriedBladeFromFrenzyChargePlayer" },
}

local function defaultGrantedSkillLevel(itemLevel)
	local ilvl = (type(itemLevel) == "number" and itemLevel == itemLevel and itemLevel > 0) and itemLevel or 82
	if ilvl >= 90 then return 20
	elseif ilvl >= 81 then return 19
	elseif ilvl >= 78 then return 18
	elseif ilvl >= 72 then return 17
	elseif ilvl >= 66 then return 16
	elseif ilvl >= 64 then return 15
	elseif ilvl >= 58 then return 14
	elseif ilvl >= 52 then return 13
	elseif ilvl >= 46 then return 12
	elseif ilvl >= 41 then return 11
	elseif ilvl >= 36 then return 10
	elseif ilvl >= 31 then return 9
	elseif ilvl >= 26 then return 8
	elseif ilvl >= 22 then return 7
	elseif ilvl >= 18 then return 6
	elseif ilvl >= 14 then return 5
	elseif ilvl >= 10 then return 4
	elseif ilvl >= 6 then return 3
	elseif ilvl >= 3 then return 2
	else return 1 end
end

local function isImplicitCustomLine(line)
	return line:match("^%s*[Gg]rants%s+[Ss]kill%s*:") ~= nil
		or line:match("^%s*{enchant}") ~= nil
		or line:match("^%s*{implicit}") ~= nil
end

local function num(v)
	if type(v) ~= "number" or v ~= v or v == math.huge or v == -math.huge then
		return nil
	end
	return v
end

local function round6(v)
	return m_floor(v * 1e6 + 0.5) / 1e6
end

local function sortedKeys(tbl)
	local keys = { }
	for k in pairs(tbl) do
		t_insert(keys, k)
	end
	t_sort(keys, function(a, b)
		return tostring(a) < tostring(b)
	end)
	return keys
end

local function copyNumbers(tbl)
	local out, any = { }, false
	for k, v in pairs(tbl) do
		if type(k) == "string" and num(v) then
			out[k] = v
			any = true
		end
	end
	return any and out or nil
end

local function copyList(list)
	local out = { }
	for i, v in ipairs(list or { }) do
		out[i] = v
	end
	return out
end

local function lower(s)
	return type(s) == "string" and s:lower() or ""
end

local function clampRoll(v, what)
	if type(v) ~= "number" or v ~= v then
		error(what .. " must be a number from 0 to 1", 0)
	end
	return m_max(0, m_min(1, v))
end

local function hasRange(line)
	return line and line:find("%(%-?%d+%.?%d*%-%-?%d+%.?%d*%)") ~= nil
end

-- A stand-in for an item set where every slot is empty. Used to ask PoB2 which slots a base fits
-- without depending on the build's equipped weapon.
local emptySet = setmetatable({ }, { __index = function() return { selItemId = 0 } end })
local neutralFlags = { giantsBlood = false, instrumentsOfPower = false, lordOfTheWilds = false }

local function itemsTab()
	return wl.build().itemsTab
end

local baseLabelById
local function labelOf(base)
	if not baseLabelById then
		baseLabelById = { }
		for _, list in pairs(data.itemBaseLists) do
			for _, entry in ipairs(list) do
				baseLabelById[entry.id] = entry.label
			end
		end
	end
	return baseLabelById[base.id]
end

local function findBase(name, id)
	if id then
		local base = data.itemBases[id]
		if not base then
			error("unknown base id '" .. tostring(id) .. "'", 0)
		end
		return base
	end
	if type(name) ~= "string" or name == "" then
		error("baseName is required", 0)
	end
	local list = data.itemBasesByName[name]
	if not list then
		local wanted = name:lower()
		for baseName, candidates in pairs(data.itemBasesByName) do
			if baseName:lower() == wanted then
				list = candidates
				break
			end
		end
	end
	if not list then
		error("unknown base '" .. name .. "'", 0)
	end
	return list[1]
end

local function baseEntry(base)
	local entry = {
		name = base.name,
		id = base.id,
		label = labelOf(base),
		type = base.type,
		subType = base.subType,
		levelReq = base.req and base.req.level or 1,
		strReq = base.req and base.req.str or 0,
		dexReq = base.req and base.req.dex or 0,
		intReq = base.req and base.req.int or 0,
		armour = base.armour and copyNumbers(base.armour) or nil,
		weapon = base.weapon and copyNumbers(base.weapon) or nil,
		implicitLines = copyList(base.implicitLines),
		socketLimit = base.socketLimit or 0,
		spirit = base.spirit,
		charmLimit = base.charmLimit,
		quality = base.quality,
		hidden = base.hidden and true or false,
	}
	local tags = { }
	for tag, on in pairs(base.tags or { }) do
		if on then
			t_insert(tags, tag)
		end
	end
	t_sort(tags)
	entry.tags = tags
	if base.flask then
		entry.flask = copyNumbers(base.flask)
		entry.flaskBuff = base.flask.buff and copyList(base.flask.buff) or nil
	end
	if base.charm then
		entry.charm = copyNumbers(base.charm)
		entry.charmBuff = base.charm.buff and copyList(base.charm.buff) or nil
	end
	return entry
end

local sortedBases
local function allBases()
	if not sortedBases then
		sortedBases = { }
		for _, base in pairs(data.itemBases) do
			t_insert(sortedBases, base)
		end
		t_sort(sortedBases, function(a, b)
			if a.type ~= b.type then
				return a.type < b.type
			end
			if (a.subType or "") ~= (b.subType or "") then
				return (a.subType or "") < (b.subType or "")
			end
			if (not a.hidden) ~= (not b.hidden) then
				return not a.hidden
			end
			local la, lb = a.req and a.req.level or 1, b.req and b.req.level or 1
			if la ~= lb then
				return la > lb
			end
			if a.name ~= b.name then
				return a.name < b.name
			end
			return a.id < b.id
		end)
	end
	return sortedBases
end

local function clampLimit(v)
	local n = num(v)
	if not n then
		return 400
	end
	return m_max(0, m_min(MAX_LIST_LIMIT, m_floor(n)))
end

local function typeMatches(base, wanted)
	if wanted == nil or wanted == "" then
		return true
	end
	if type(wanted) ~= "string" then
		error("type must be a string", 0)
	end
	wanted = wanted:lower()
	if base.type:lower() == wanted then
		return true
	end
	return base.subType ~= nil and (base.type .. ": " .. base.subType):lower() == wanted
end

-- Returns the PoB2 slot names an item (or a table shaped like one) is valid for. Tree jewel sockets
-- count only when checking against a real item set (not emptySet), and item jewel sockets only for jewels.
local function validSlotsFor(item, itemSet, flags)
	local tab = itemsTab()
	local spec = wl.build().spec
	local out = { }
	for _, slot in ipairs(tab.orderedSlots) do
		local name = slot.slotName
		local usable = true
		if slot.nodeId then
			usable = itemSet ~= emptySet and item.type == "Jewel" and spec and spec.allocNodes[slot.nodeId] ~= nil
		elseif name:find("Jewel Socket %d$") then
			usable = item.type == "Jewel" and not slot.inactive
		end
		if usable then
			local ok, valid = pcall(tab.IsItemValidForSlot, tab, item, name, itemSet, flags)
			if ok and valid then
				t_insert(out, name)
			end
		end
	end
	return out
end

local function probeFor(base)
	return { type = base.type, base = base, baseName = base.name, rarity = "RARE" }
end

local function slotsForBase(base)
	local slots = validSlotsFor(probeFor(base), emptySet, neutralFlags)
	if base.type == "Quiver" and #slots == 0 then
		-- PoB2 accepts a quiver only next to a bow, so an empty weapon 1 yields nothing.
		slots = { "Weapon 2", "Weapon 2 Swap" }
	end
	return slots
end

local function slotSignature(base)
	local tags = { }
	for tag, on in pairs(base.tags or { }) do
		if on then
			t_insert(tags, tag)
		end
	end
	t_sort(tags)
	return base.type .. "|" .. (base.subType or "") .. "|" .. t_concat(tags, ",")
end

function wl.methods.itemTypes(args)
	local byType, order = { }, { }
	local slotSeen = { }
	for _, base in ipairs(allBases()) do
		local info = byType[base.type]
		if not info then
			info = { type = base.type, subTypes = { }, count = 0, hiddenCount = 0, slots = { }, _sub = { }, _slots = { } }
			byType[base.type] = info
			t_insert(order, info)
		end
		info.count = info.count + 1
		if base.hidden then
			info.hiddenCount = info.hiddenCount + 1
		end
		if base.subType and not info._sub[base.subType] then
			info._sub[base.subType] = true
			t_insert(info.subTypes, base.subType)
		end
		local signature = slotSignature(base)
		if not slotSeen[signature] then
			slotSeen[signature] = true
			for _, name in ipairs(slotsForBase(base)) do
				info._slots[name] = true
			end
		end
	end
	local slotOrder = itemsTab().slotOrder
	for _, info in ipairs(order) do
		for name in pairs(info._slots) do
			t_insert(info.slots, name)
		end
		t_sort(info.slots, function(a, b)
			return (slotOrder[a] or 1e9) < (slotOrder[b] or 1e9)
		end)
		t_sort(info.subTypes)
		info._sub, info._slots = nil, nil
	end
	return order
end

function wl.methods.itemBases(args)
	local limit = clampLimit(args.limit)
	local query = args.query and lower(args.query) or nil
	local out, total = { }, 0
	for _, base in ipairs(allBases()) do
		if typeMatches(base, args.type) and (not query or query == "" or lower(base.name):find(query, 1, true)) then
			total = total + 1
			if #out < limit then
				t_insert(out, baseEntry(base))
			end
		end
	end
	return { total = total, bases = out }
end

local function newCraftItem(base, rarityName, title)
	local item = new("Item"):Item()
	item.name = base.name
	item.base = base
	item.baseName = base.name
	item.charmLimit = base.charmLimit
	item.buffModLines = { }
	item.enchantModLines = { }
	item.runeModLines = { }
	item.classRequirementModLines = { }
	item.implicitModLines = { }
	item.explicitModLines = { }
	item.sockets = { }
	item.runes = { }
	if base.quality then
		item.quality = 0
	end
	if base.socketLimit and (base.weapon or base.armour or base.tags.wand or base.tags.staff or base.tags.sceptre) then
		for _ = 1, base.socketLimit do
			t_insert(item.sockets, { group = 0 })
		end
		item.itemSocketCount = #item.sockets
	end
	local effective = rarityName
	if base.flask or base.type == "Charm" or (base.type == "Jewel" and base.subType == "Charm") then
		if effective == "RARE" then
			effective = "MAGIC"
		end
	end
	if base.type == "Transcendent Limb" then
		effective = "NORMAL"
	end
	if effective == "MAGIC" or effective == "RARE" then
		item.crafted = true
	end
	item.rarity = effective
	if effective == "RARE" then
		item.title = (title and title:match("%S")) and title or "New Item"
	end
	if base.implicit then
		local index = 1
		for line in base.implicit:gmatch("[^\n]+") do
			local modList, extra = modLib.parseMod(line)
			t_insert(item.implicitModLines, { line = line, extra = extra, modList = modList or { }, modTags = base.implicitModTypes and base.implicitModTypes[index] or { } })
			index = index + 1
		end
	end
	if base.variantList then
		item.variantList = copyList(base.variantList)
		item.variant = 1
		item.baseLines = { }
	end
	if base.type == "Jewel" and base.subType == "Radius" then
		item.jewelRadiusLabel = "Small"
	end
	item:NormaliseQuality()
	item:BuildAndParseRaw()
	return item, effective
end

local function parseRawItem(raw)
	if type(raw) ~= "string" or not raw:match("%S") then
		return nil, "item text is empty"
	end
	if #raw > MAX_ITEM_TEXT_BYTES then
		return nil, "item text is too long (limit " .. MAX_ITEM_TEXT_BYTES .. " bytes)"
	end
	local ok, item = pcall(function()
		return new("Item"):Item(raw)
	end)
	if not ok then
		return nil, "PoB2 could not read the item text: " .. tostring(item)
	end
	if not item.base then
		return nil, "no recognised item base in the text"
	end
	return item
end

local function lineText(modLine)
	if modLine.range or modLine.displayValueScalar then
		local valueScalar = modLine.displayValueScalar and (modLine.valueScalar or 1) * modLine.displayValueScalar or modLine.valueScalar
		local ok, text = pcall(itemLib.applyRange, modLine.line, modLine.range or main.defaultItemAffixQuality, valueScalar, modLine.corruptedRange)
		if ok and text then
			return text
		end
	end
	return modLine.line
end

local function itemDisplayName(item)
	if item.title then
		return item.title
	end
	return (item.namePrefix or "") .. (item.baseName or item.name or "") .. (item.nameSuffix or "")
end

local function collectLines(item, section)
	local sources
	if section == "implicit" then
		sources = { item.runeModLines, item.enchantModLines, item.implicitModLines }
	else
		sources = { item.explicitModLines }
	end
	local out = { }
	for _, source in ipairs(sources) do
		for _, modLine in ipairs(source or { }) do
			if item:CheckModLineVariant(modLine) then
				local text = lineText(modLine)
				if not (itemLib.isZeroValueLine and itemLib.isZeroValueLine(text)) then
					t_insert(out, { modLine = modLine, text = text, section = section })
				end
			end
		end
	end
	return out
end

-- Finds, for each crafted affix, the explicit line it produced. Craft writes the affix text with
-- the roll applied, so matching on that text recovers the link after a reparse.
local function affixLineIndex(item, explicit)
	local byLine = { }
	if not (item.crafted and item.affixes) then
		return byLine
	end
	local used = { }
	for _, listName in ipairs({ "prefixes", "suffixes" }) do
		for _, affix in ipairs(item[listName] or { }) do
			local mod = affix.modId and affix.modId ~= "None" and item.affixes[affix.modId]
			if mod then
				for _, line in ipairs(mod) do
					local ok, expected = pcall(itemLib.applyRange, line, affix.range or 0.5)
					if ok then
						for i, entry in ipairs(explicit) do
							if not used[i] and entry.modLine.line == expected then
								used[i] = true
								byLine[i] = { modId = affix.modId, mod = mod, range = affix.range, listName = listName }
								break
							end
						end
					end
				end
			end
		end
	end
	return byLine
end

local function tierOf(item, modId, mod)
	local rank, count = 1, 0
	for otherId, other in pairs(item.affixes) do
		if other.type == mod.type and other.group == mod.group and item:GetModSpawnWeight(other) > 0 then
			count = count + 1
			if other.level > mod.level or (other.level == mod.level and otherId < modId) then
				rank = rank + 1
			end
		end
	end
	return rank, count
end

local function describeLine(item, entry, affixInfo)
	local modLine = entry.modLine
	local out = {
		line = entry.text,
		supported = not modLine.extra and true or false,
	}
	if modLine.extra then
		out.unsupportedText = tostring(modLine.extra)
	end
	if hasRange(modLine.line) then
		out.rangeLine = modLine.line
		out.range = num(type(modLine.range) == "number" and round6(modLine.range) or nil)
	end
	if modLine.crafted then out.crafted = true end
	if modLine.fractured then out.fractured = true end
	if modLine.rune then out.rune = true end
	if modLine.enchant and not modLine.rune then out.enchant = true end
	if modLine.bonded then out.bonded = true end
	if modLine.desecrated then out.desecrated = true end
	if modLine.mutated then out.mutated = true end
	if modLine.custom then out.custom = true end
	if modLine.disabled then out.disabled = true end
	if modLine.unscalable then out.unscalable = true end
	if modLine.augmentType then out.augmentType = modLine.augmentType end
	if modLine.prefix then out.affix = "Prefix" elseif modLine.suffix then out.affix = "Suffix" end
	if modLine.modTags and #modLine.modTags > 0 then
		out.tags = copyList(modLine.modTags)
	end
	if affixInfo then
		out.modId = affixInfo.modId
		out.affixName = affixInfo.mod.affix
		out.modLevel = affixInfo.mod.level
		out.affix = out.affix or affixInfo.mod.type
		out.range = num(type(affixInfo.range) == "number" and round6(affixInfo.range) or nil)
		local ok, tier, tiers = pcall(tierOf, item, affixInfo.modId, affixInfo.mod)
		if ok then
			out.tier, out.tierCount = tier, tiers
		end
	end
	return out
end

local function describeDefence(item)
	if not (item.base.armour and item.armourData) then
		return nil
	end
	local a = item.armourData
	return setmetatable({
		Armour = num(a.Armour), Evasion = num(a.Evasion), EnergyShield = num(a.EnergyShield), Ward = num(a.Ward),
		BlockChance = num(a.BlockChance),
		ArmourBase = num(a.ArmourBase), EvasionBase = num(a.EvasionBase), EnergyShieldBase = num(a.EnergyShieldBase), WardBase = num(a.WardBase),
		MovementPenalty = num(item.base.armour.MovementPenalty),
	}, OBJECT)
end

local function describeWeapon(item)
	local w = item.weaponData and item.weaponData[1]
	if not (item.base.weapon and w) then
		return nil
	end
	local out = setmetatable(copyNumbers(w) or { }, OBJECT)
	out.Range = num(w.range)
	out.range = nil
	return out
end

local function describeSockets(item)
	local runes = { }
	for i = 1, item.itemSocketCount or 0 do
		local name = item.runes and item.runes[i]
		runes[i] = (name and name ~= "None") and name or null
	end
	return { runeSockets = item.itemSocketCount or 0, jewelSockets = item.jewelSocketCount or 0, runes = runes }
end

local function describeCraftState(item)
	if not (item.crafted and item.affixes) then
		return nil
	end
	local out = { prefixes = { }, suffixes = { } }
	for _, listName in ipairs({ "prefixes", "suffixes" }) do
		for _, affix in ipairs(item[listName] or { }) do
			if affix.modId and affix.modId ~= "None" then
				t_insert(out[listName], {
					modId = affix.modId,
					roll = type(affix.range) == "number" and round6(affix.range) or nil,
					fractured = affix.fractured and true or nil,
				})
			end
		end
	end
	local prefixLimit = item.prefixes and item.prefixes.limit or (item.affixLimit or 0) / 2
	local suffixLimit = item.suffixes and item.suffixes.limit or (item.affixLimit or 0) / 2
	out.maxPrefixes, out.maxSuffixes = prefixLimit, suffixLimit
	return out
end

-- The shape shared by parseItem, craftItem, uniqueItem and equippedItems.
local function describe(item, raw)
	local out = {
		ok = true,
		raw = raw,
		name = itemDisplayName(item),
		baseName = item.baseName,
		baseId = item.base.id,
		type = item.type,
		subType = item.base.subType,
		rarity = item.rarity,
		quality = num(item.quality),
		itemLevel = num(item.itemLevel),
		corrupted = item.corrupted and true or false,
		mirrored = item.mirrored and true or nil,
		sanctified = item.sanctified and true or nil,
		requirements = setmetatable({
			level = num(item.requirements and item.requirements.level),
			str = num(item.requirements and item.requirements.str),
			dex = num(item.requirements and item.requirements.dex),
			int = num(item.requirements and item.requirements.int),
		}, OBJECT),
		sockets = describeSockets(item),
		defence = describeDefence(item),
		weapon = describeWeapon(item),
		spirit = num(item.spiritValue),
		charmSlots = num(item.charmLimit),
		league = item.league,
		classRestriction = item.classRestriction,
		crafted = describeCraftState(item),
		catalyst = (item.catalyst and item.catalyst > 0) and { index = item.catalyst, quality = num(item.catalystQuality) } or nil,
		variants = item.variantList and copyList(item.variantList) or nil,
		variant = item.variantList and item.variant or nil,
		versions = item.versionList and copyList(item.versionList) or nil,
		version = item.selectedVersion,
	}
	if item.variantList and item:HasVariantGroups() then
		out.variantGroups = { }
		for groupId in pairsSortByKey(item.variantGroups) do
			local options = item:GetVariantGroupOptions(groupId, false)
			if #options > 0 then
				local labels = { }
				for _, variantId in ipairs(options) do
					t_insert(labels, item.variantList[variantId])
				end
				t_insert(out.variantGroups, { id = groupId, options = labels, selected = item.variantGroupSelections[groupId] })
			end
		end
	end
	if item.flaskData then
		out.flask = copyNumbers(item.flaskData)
	end
	if item.charmData then
		out.charm = copyNumbers(item.charmData)
	end
	local buff = { }
	for _, modLine in ipairs(item.buffModLines or { }) do
		t_insert(buff, modLine.line)
	end
	if #buff > 0 then
		out.buffLines = buff
	end
	local implicit = collectLines(item, "implicit")
	out.implicitLines = { }
	for i, entry in ipairs(implicit) do
		out.implicitLines[i] = describeLine(item, entry)
	end
	local explicit = collectLines(item, "explicit")
	local affixByLine = affixLineIndex(item, explicit)
	out.explicitLines = { }
	for i, entry in ipairs(explicit) do
		out.explicitLines[i] = describeLine(item, entry, affixByLine[i])
	end
	local unsupported = 0
	for _, list in ipairs({ out.implicitLines, out.explicitLines }) do
		for _, line in ipairs(list) do
			if not line.supported then
				unsupported = unsupported + 1
			end
		end
	end
	out.unsupportedCount = unsupported
	if item.grantedSkills and #item.grantedSkills > 0 then
		out.grantedSkills = { }
		for _, g in ipairs(item.grantedSkills) do
			local skill = data.skills and data.skills[g.skillId]
			t_insert(out.grantedSkills, {
				skillId = g.skillId,
				name = skill and skill.name or g.skillId,
				level = num(g.level) or 1,
				noSupports = g.noSupports and true or false,
			})
		end
	end
	local ok, slots = pcall(validSlotsFor, item, nil, nil)
	out.validSlots = ok and slots or { }
	return out, implicit, explicit, affixByLine
end

local function describeRaw(raw)
	local item, err = parseRawItem(raw)
	if not item then
		return { ok = false, error = err }
	end
	local okRaw, normalised = pcall(item.BuildRaw, item)
	local out = describe(item, okRaw and normalised or raw)
	return out, item
end

function wl.methods.parseItem(args)
	local out = describeRaw(args.raw)
	return out
end

local function listingEntry(item, key)
	return {
		name = item.title or item.name,
		key = key,
		baseName = item.baseName,
		type = item.type,
		subType = item.base and item.base.subType,
		league = item.league,
		variants = item.variantList and copyList(item.variantList) or nil,
		versions = item.versionList and copyList(item.versionList) or nil,
		levelReq = num(item.requirements and item.requirements.level),
	}
end

local function listFromDb(db, args)
	local query = args.query and lower(args.query) or nil
	local typeWanted = args.type and lower(args.type) or nil
	local limit = clampLimit(args.limit)
	local keys = sortedKeys(db.list)
	local out, total = { }, 0
	for _, key in ipairs(keys) do
		local item = db.list[key]
		local pass = true
		if typeWanted and typeWanted ~= "" and lower(item.type) ~= typeWanted and not typeMatches(item.base, args.type) then
			pass = false
		end
		if pass and query and query ~= "" then
			pass = lower(item.title or item.name):find(query, 1, true) ~= nil or lower(item.baseName):find(query, 1, true) ~= nil
		end
		if pass and args.slot and args.slot ~= "" then
			local ok, slots = pcall(validSlotsFor, item, emptySet, neutralFlags)
			pass = false
			if ok then
				for _, name in ipairs(slots) do
					if name == args.slot then
						pass = true
						break
					end
				end
			end
		end
		if pass then
			total = total + 1
			if #out < limit then
				t_insert(out, listingEntry(item, key))
			end
		end
	end
	return total, out
end

local function resolveDbItem(db, args, what)
	local name = args.name
	if type(name) ~= "string" or name == "" then
		error(what .. " name is required", 0)
	end
	if db.list[name] then
		return db.list[name], name
	end
	local matches = { }
	for key, item in pairs(db.list) do
		if (item.title == name or item.name == name) and (not args.baseName or item.baseName == args.baseName) then
			t_insert(matches, key)
		end
	end
	t_sort(matches)
	if #matches == 0 then
		error("unknown " .. what .. " '" .. name .. "'", 0)
	elseif #matches > 1 then
		error("ambiguous " .. what .. " '" .. name .. "', use one of: " .. t_concat(matches, "; "), 0)
	end
	return db.list[matches[1]], matches[1]
end

function wl.methods.uniques(args)
	local total, list = listFromDb(main.uniqueDB, args)
	return { total = total, uniques = list }
end

-- Resolves a variant given as a 1-based index or a label (exact, or a unique substring).
local function resolveLabel(labels, value)
	if type(value) == "number" then
		local index = m_floor(value)
		if labels[index] then
			return index
		end
	else
		local wanted = lower(tostring(value))
		for i, label in ipairs(labels) do
			if lower(label) == wanted then
				return i
			end
		end
		local partial
		for i, label in ipairs(labels) do
			if lower(label):find(wanted, 1, true) then
				if partial then
					partial = false
					break
				end
				partial = i
			end
		end
		if partial then
			return partial
		end
	end
	error("unknown selection '" .. tostring(value) .. "', available: " .. t_concat(labels, "; "), 0)
end

local altFields = { "variantAlt", "variantAlt2", "variantAlt3", "variantAlt4", "variantAlt5" }

local function selectVariants(item, args)
	local wantsSelection = args.variant ~= nil or args.version ~= nil or args.variantGroups ~= nil or args.altVariants ~= nil
	if not wantsSelection then
		return
	end
	if not item.variantList and not item.versionList then
		error("this item has no variants", 0)
	end
	if args.version ~= nil then
		if not item.versionList then
			error("this item has no versions", 0)
		end
		item.selectedVersion = resolveLabel(item.versionList, args.version)
	end
	if args.variant ~= nil then
		if not item.variantList then
			error("this item has no variants", 0)
		end
		if item:HasVariantGroups() then
			error("this item chooses variants per group, use variantGroups", 0)
		end
		item.variant = resolveLabel(item.variantList, args.variant)
	end
	if args.variantGroups ~= nil then
		if type(args.variantGroups) ~= "table" then
			error("variantGroups must be an object", 0)
		end
		if not item.variantList or not item:HasVariantGroups() then
			error("this item has no variant groups", 0)
		end
		for groupId, value in pairs(args.variantGroups) do
			local id = tonumber(groupId)
			if not (id and item.variantGroups[id]) then
				error("unknown variant group '" .. tostring(groupId) .. "'", 0)
			end
			item.variantGroupSelections[id] = resolveLabel(item.variantList, value)
		end
	end
	if args.altVariants ~= nil then
		if type(args.altVariants) ~= "table" then
			error("altVariants must be an array", 0)
		end
		if not item.variantList then
			error("this item has no alternate variants", 0)
		end
		for i, value in ipairs(args.altVariants) do
			local field = altFields[i]
			local flag = field and "hasAltVariant" .. field:sub(#"variantAlt" + 1)
			if not (flag and item[flag]) then
				error("this item has no alternate variant " .. i, 0)
			end
			item[field] = resolveLabel(item.variantList, value)
		end
	end
	if item:UsesVersionedOrGroupedVariants() then
		item:NormaliseVariantSelections()
	end
end

local function finishDbItem(item)
	item:NormaliseQuality()
	item:BuildAndParseRaw()
	local raw = item:BuildRaw()
	local parsed = describeRaw(raw)
	return { raw = raw, parsed = parsed }
end

function wl.methods.uniqueItem(args)
	local dbItem = resolveDbItem(main.uniqueDB, args, "unique")
	local item = new("Item"):Item(dbItem.raw)
	if not item.base then
		error("PoB2 could not build this unique", 0)
	end
	selectVariants(item, args)
	return finishDbItem(item)
end

function wl.methods.rareTemplates(args)
	local total, list = listFromDb(main.rareDB, args)
	return { total = total, templates = list }
end

function wl.methods.rareTemplate(args)
	local dbItem = resolveDbItem(main.rareDB, args, "rare template")
	local item = new("Item"):Item(dbItem.raw, "RARE", true)
	if not item.base then
		error("PoB2 could not build this template", 0)
	end
	if item.crafted then
		if item.base.implicit and #item.implicitModLines == 0 then
			local index = 1
			for line in item.base.implicit:gmatch("[^\n]+") do
				t_insert(item.implicitModLines, { line = line, modTags = item.base.implicitModTypes and item.base.implicitModTypes[index] or { } })
				index = index + 1
			end
		end
		item:Craft()
	end
	return finishDbItem(item)
end

local craftProbeCache = { }
local familyCache = { }

local function probeItem(base)
	local cached = craftProbeCache[base.id]
	if not cached then
		local item, effective = newCraftItem(base, "RARE", nil)
		cached = { item = item, rarity = effective }
		craftProbeCache[base.id] = cached
	end
	return cached.item, cached.rarity
end

local function statOrderKey(mod)
	return t_concat(mod.statOrder or { }, ",")
end

local function lessStatOrder(a, b)
	for i = 1, m_max(#a, #b) do
		if a[i] ~= b[i] then
			if not a[i] then return true end
			if not b[i] then return false end
			return a[i] < b[i]
		end
	end
	return false
end

-- Groups the spawnable affixes of a base into families the way the craft popup does: one family per
-- stat order list, tiers from the highest level down.
local function baseFamilies(base)
	local cached = familyCache[base.id]
	if cached then
		return cached
	end
	local item = probeItem(base)
	local families = { Prefix = { }, Suffix = { } }
	local byKey = { }
	for modId, mod in pairs(item.affixes or { }) do
		if mod.type == "Prefix" or mod.type == "Suffix" then
			local weight = item:GetModSpawnWeight(mod)
			if weight > 0 then
				local key = mod.type .. "|" .. statOrderKey(mod)
				local family = byKey[key]
				if not family then
					family = { statOrder = mod.statOrder or { }, type = mod.type, mods = { } }
					byKey[key] = family
					t_insert(families[mod.type], family)
				end
				t_insert(family.mods, { modId = modId, mod = mod, weight = weight })
			end
		end
	end
	for _, list in pairs(families) do
		for _, family in ipairs(list) do
			t_sort(family.mods, function(a, b)
				if a.mod.level ~= b.mod.level then
					return a.mod.level > b.mod.level
				end
				return a.modId < b.modId
			end)
		end
		t_sort(list, function(a, b)
			if lessStatOrder(a.statOrder, b.statOrder) then return true end
			if lessStatOrder(b.statOrder, a.statOrder) then return false end
			return a.mods[1].modId < b.mods[1].modId
		end)
	end
	familyCache[base.id] = families
	return families
end

local function familyEntry(family, itemLevel)
	local tiers = { }
	for index, entry in ipairs(family.mods) do
		local mod = entry.mod
		if not itemLevel or (mod.level or 1) <= itemLevel then
			t_insert(tiers, {
				modId = entry.modId,
				tier = index,
				affix = mod.affix,
				level = mod.level,
				lines = copyList(mod),
				weight = entry.weight,
				tags = mod.modTags and #mod.modTags > 0 and copyList(mod.modTags) or nil,
			})
		end
	end
	if #tiers == 0 then
		return nil
	end
	local top = tiers[1]
	return {
		group = family.mods[1].mod.group,
		label = t_concat(top.lines, "/"),
		source = "affix",
		tierCount = #family.mods,
		tiers = tiers,
	}
end

function wl.methods.itemAffixes(args)
	local base
	if args.raw then
		local item, err = parseRawItem(args.raw)
		if not item then
			error(err, 0)
		end
		base = item.base
	else
		base = findBase(args.baseName, args.baseId)
	end
	local itemLevel = num(args.itemLevel)
	local probe, rarity = probeItem(base)
	local families = baseFamilies(base)
	local out = { baseName = base.name, baseId = base.id, type = base.type, rarity = rarity, prefixes = { }, suffixes = { }, bloodmarked = { } }
	out.maxPrefixes = probe.crafted and (probe.prefixes.limit or probe.affixLimit / 2) or 0
	out.maxSuffixes = probe.crafted and (probe.suffixes.limit or probe.affixLimit / 2) or 0
	for _, family in ipairs(families.Prefix) do
		local entry = familyEntry(family, itemLevel)
		if entry then t_insert(out.prefixes, entry) end
	end
	for _, family in ipairs(families.Suffix) do
		local entry = familyEntry(family, itemLevel)
		if entry then t_insert(out.suffixes, entry) end
	end
	local bmTable = data and data.itemMods and data.itemMods.Bloodmarked
	if bmTable then
		for modId, mod in pairs(bmTable) do
			local weight = probe:GetModSpawnWeight(mod)
			if weight > 0 and (not itemLevel or (mod.level or 1) <= itemLevel) then
				local trig = BLOODMARKED_TRIGGER_SKILL[modId]
				local lines = copyList(mod)
				local directGrantName
				if not trig then
					for _, rawLine in ipairs(lines) do
						local name = rawLine:match("^Grants Skill:%s*Level%s+%d+%s+(.+)$")
							or rawLine:match("^Grants Skill:%s*(.+)$")
						if name and name ~= "" then
							directGrantName = name
							break
						end
					end
				end
				t_insert(out.bloodmarked, {
					modId = modId,
					affix = mod.affix or "of Blood",
					level = mod.level or 65,
					lines = lines,
					weight = weight,
					tags = mod.modTags and #mod.modTags > 0 and copyList(mod.modTags) or nil,
					grantedSkillName = (trig and trig.skillName) or directGrantName or nil,
					grantedSkillId = trig and trig.skillId or nil,
				})
			end
		end
		t_sort(out.bloodmarked, function(a, b)
			local at = a.grantedSkillName ~= nil
			local bt = b.grantedSkillName ~= nil
			if at ~= bt then return at end
			return a.modId < b.modId
		end)
	end
	return out
end

local function runeLevel(slots)
	local level = 0
	for _, rune in pairs(slots) do
		level = m_max(level, rune.levelReq or 0)
	end
	return level
end

local function runeAcceptor(item)
	local socketedType
	if item.baseModList then
		if item.baseModList:Flag(nil, "SocketedSoulCoresOnly") then
			socketedType = "SoulCore"
		elseif item.baseModList:Flag(nil, "SocketedRunesOnly") then
			socketedType = "Rune"
		end
	end
	local baseType, specificType = item:GetSocketedAugmentTypes()
	local unique = item.rarity == "UNIQUE" or item.rarity == "RELIC"
	local jewellery = item.type == "Ring" or item.type == "Amulet" or item.type == "Belt"
	return function(slotType, rune)
		return (slotType == baseType or slotType == specificType or (rune.type == "SoulCore" and item.socketedSoulCoreTypes and item.socketedSoulCoreTypes[slotType]))
			and (not socketedType or rune.type == socketedType)
			and (not unique or rune.canSocketInUniqueItems)
			and (not jewellery or rune.canSocketInJewellery)
	end
end

local function runeEntry(name, slots, accepts)
	local lines, bonded, slotTypes = { }, { }, { }
	local matched
	for _, slotType in ipairs(sortedKeys(slots)) do
		local rune = slots[slotType]
		if not accepts or accepts(slotType, rune) then
			matched = matched or rune
			t_insert(slotTypes, slotType)
			for _, line in ipairs(rune) do
				t_insert(lines, line)
			end
			for _, line in ipairs(rune.bonded or { }) do
				t_insert(bonded, line)
			end
		end
	end
	if not matched then
		return nil
	end
	return {
		name = name,
		kind = matched.type,
		levelReq = runeLevel(slots),
		lines = lines,
		bondedLines = #bonded > 0 and bonded or nil,
		limit = matched.limit,
		slotTypes = slotTypes,
		socketBound = matched.isSocketBound and true or nil,
	}
end

function wl.methods.socketables(args)
	local accepts
	if args.baseName or args.baseId or args.type then
		local base
		if args.baseName or args.baseId then
			base = findBase(args.baseName, args.baseId)
		else
			for _, candidate in ipairs(allBases()) do
				if not candidate.hidden and typeMatches(candidate, args.type) then
					base = candidate
					break
				end
			end
			if not base then
				error("unknown item type '" .. tostring(args.type) .. "'", 0)
			end
		end
		local item = probeItem(base)
		accepts = runeAcceptor(item)
	end
	local out = { }
	for _, name in ipairs(sortedKeys(data.itemMods.Runes)) do
		local entry = runeEntry(name, data.itemMods.Runes[name], accepts)
		if entry then
			t_insert(out, entry)
		end
	end
	t_sort(out, function(a, b)
		if a.kind ~= b.kind then
			return a.kind < b.kind
		end
		if a.levelReq ~= b.levelReq then
			return a.levelReq < b.levelReq
		end
		return a.name < b.name
	end)
	return { runes = out }
end

local rarityNames = { NORMAL = true, MAGIC = true, RARE = true }

local function checkAffixList(item, list, kind, limit, itemLevel, seenGroups, allMods)
	if list == nil then
		return { }
	end
	if type(list) ~= "table" then
		error(kind:lower() .. "es must be an array", 0)
	end
	if #list > limit then
		error("too many " .. kind:lower() .. "es: this " .. item.rarity:lower() .. " item allows " .. limit .. " and " .. #list .. " were given", 0)
	end
	local out = { }
	for i, entry in ipairs(list) do
		if type(entry) ~= "table" or type(entry.modId) ~= "string" then
			error(kind:lower() .. " " .. i .. " needs a modId", 0)
		end
		local mod = item.affixes[entry.modId]
		if not mod then
			error("unknown modId '" .. entry.modId .. "' for " .. item.baseName, 0)
		end
		if mod.type ~= kind then
			error("modId '" .. entry.modId .. "' is a " .. tostring(mod.type):lower() .. ", not a " .. kind:lower(), 0)
		end
		if item:GetModSpawnWeight(mod) <= 0 then
			error("modId '" .. entry.modId .. "' cannot spawn on " .. item.baseName, 0)
		end
		if itemLevel and (mod.level or 1) > itemLevel then
			error("modId '" .. entry.modId .. "' needs item level " .. mod.level .. " and the item level is " .. itemLevel, 0)
		end
		if mod.group then
			if seenGroups[mod.group] then
				error("modId '" .. entry.modId .. "' and '" .. seenGroups[mod.group] .. "' are in the same modifier group '" .. mod.group .. "'", 0)
			end
			seenGroups[mod.group] = entry.modId
		end
		local roll = entry.roll == nil and (main.defaultItemAffixQuality or 0.5) or clampRoll(entry.roll, "roll for '" .. entry.modId .. "'")
		out[i] = { modId = entry.modId, range = roll, fractured = entry.fractured and true or nil }
		t_insert(allMods, mod)
	end
	return out
end

local function applyRunes(item, runes)
	if runes == nil then
		return
	end
	if type(runes) ~= "table" then
		error("runes must be an array", 0)
	end
	local count = 0
	for i in pairs(runes) do
		if type(i) ~= "number" then
			error("runes must be an array", 0)
		end
		count = m_max(count, i)
	end
	local sockets = item.itemSocketCount or 0
	if count > sockets then
		error("item has " .. sockets .. " rune sockets and " .. count .. " runes were given", 0)
	end
	local accepts = runeAcceptor(item)
	for i = 1, sockets do
		local name = runes[i]
		if name == nil or name == null or name == "" or name == "None" then
			item.runes[i] = "None"
		else
			local slots = data.itemMods.Runes[name]
			if not slots then
				error("unknown rune '" .. tostring(name) .. "'", 0)
			end
			local fits = false
			for slotType, rune in pairs(slots) do
				if accepts(slotType, rune) then
					fits = true
					break
				end
			end
			if not fits then
				error("rune '" .. name .. "' cannot be socketed in " .. item.baseName, 0)
			end
			item.runes[i] = name
		end
	end
	item:UpdateRunes()
end

function wl.methods.craftItem(args)
	local base = findBase(args.baseName, args.baseId)
	local rarityName = type(args.rarity) == "string" and args.rarity:upper() or "RARE"
	if not rarityNames[rarityName] then
		error("rarity must be NORMAL, MAGIC or RARE", 0)
	end
	local item, effective = newCraftItem(base, rarityName, args.name)
	local warnings = { }
	if effective ~= rarityName then
		t_insert(warnings, base.type .. " items cannot be " .. rarityName:lower() .. ", crafted as " .. effective:lower())
	end
	local itemLevel = num(args.itemLevel)
	if itemLevel then
		item.itemLevel = m_floor(m_max(1, m_min(100, itemLevel)))
	end
	if args.quality ~= nil then
		if base.quality then
			local q = num(tonumber(args.quality))
			if not q then
				error("quality must be a number", 0)
			end
			local maxQuality = args.patchMode == "1.0" and 50 or 40
			item.quality = m_floor(m_max(0, m_min(maxQuality, q)))
		else
			t_insert(warnings, base.name .. " has no quality, quality ignored")
		end
	end
	if args.sockets ~= nil then
		local count = num(tonumber(args.sockets))
		if not count or count ~= m_floor(count) then
			error("sockets must be a whole number", 0)
		end
		if count < 0 or count > (base.socketLimit or 0) then
			error("sockets must be 0 to " .. (base.socketLimit or 0) .. " for " .. base.name, 0)
		end
		item.itemSocketCount = count
	end
	if args.corrupted then
		item.corrupted = true
	end

	local hasAffixes = (args.prefixes and #args.prefixes > 0) or (args.suffixes and #args.suffixes > 0)
	if item.crafted then
		local prefixLimit = item.prefixes.limit or (item.affixLimit / 2)
		local suffixLimit = item.suffixes.limit or (item.affixLimit / 2)
		local seenGroups, allMods = { }, { }
		local prefixes = checkAffixList(item, args.prefixes, "Prefix", prefixLimit, item.itemLevel, seenGroups, allMods)
		local suffixes = checkAffixList(item, args.suffixes, "Suffix", suffixLimit, item.itemLevel, seenGroups, allMods)
		for i = 1, prefixLimit do
			item.prefixes[i] = prefixes[i] or { modId = "None" }
		end
		for i = 1, suffixLimit do
			item.suffixes[i] = suffixes[i] or { modId = "None" }
		end
	elseif hasAffixes then
		error("a " .. rarityName:lower() .. " item cannot have prefixes or suffixes", 0)
	end
	applyRunes(item, args.runes)

	if item.crafted then
		item:Craft()
	else
		item:BuildAndParseRaw()
	end
	local needsRebuild = false
	if args.bloodmarked ~= nil then
		if type(args.bloodmarked) ~= "table" then
			error("bloodmarked must be an array", 0)
		end
		local bmTable = data and data.itemMods and data.itemMods.Bloodmarked or { }
		for i, entry in ipairs(args.bloodmarked) do
			if type(entry) ~= "table" or type(entry.modId) ~= "string" then
				error("bloodmarked " .. i .. " needs a modId", 0)
			end
			local mod = bmTable[entry.modId]
			if not mod then
				error("unknown bloodmarked modId '" .. entry.modId .. "'", 0)
			end
			if item:GetModSpawnWeight(mod) <= 0 then
				error("bloodmarked modId '" .. entry.modId .. "' cannot spawn on " .. item.baseName, 0)
			end
			local roll = entry.roll == nil and (main.defaultItemAffixQuality or 0.5) or clampRoll(entry.roll, "roll for '" .. entry.modId .. "'")
			for _, rawLine in ipairs(mod) do
				local text = rawLine
				if hasRange(rawLine) then
					local ok, applied = pcall(itemLib.applyRange, rawLine, roll)
					if ok and applied then text = applied end
				end
				t_insert(item.explicitModLines, { line = text, modTags = mod.modTags and copyList(mod.modTags) or { }, fractured = true, custom = true })
			end
			local trig = BLOODMARKED_TRIGGER_SKILL[entry.modId]
			if trig then
				local skillLevel = defaultGrantedSkillLevel(item.itemLevel)
				if entry.skillLevel ~= nil then
					local n = num(tonumber(entry.skillLevel))
					if not n then error("skillLevel for '" .. entry.modId .. "' must be a number", 0) end
					skillLevel = m_floor(m_max(1, m_min(20, n)))
				end
				local grantLine = "Grants Skill: Level " .. skillLevel .. " " .. trig.skillName
				local alreadyPresent = false
				local needle = trig.skillName:lower()
				for _, imp in ipairs(item.implicitModLines) do
					if imp.line and imp.line:lower():find(needle, 1, true) then
						alreadyPresent = true
						break
					end
				end
				if not alreadyPresent then
					t_insert(item.implicitModLines, { line = grantLine })
				end
			end
			needsRebuild = true
		end
	end
	if args.customLines ~= nil then
		if type(args.customLines) ~= "table" then
			error("customLines must be an array", 0)
		end
		if #args.customLines > MAX_CUSTOM_LINES then
			error("too many customLines (limit " .. MAX_CUSTOM_LINES .. ")", 0)
		end
		if #args.customLines > 0 then
			for _, line in ipairs(args.customLines) do
				if type(line) == "string" and line:match("%S") then
					if #line > MAX_CUSTOM_LINE_BYTES then
						error("customLine is too long (limit " .. MAX_CUSTOM_LINE_BYTES .. " bytes)", 0)
					end
					if isImplicitCustomLine(line) then
						t_insert(item.implicitModLines, { line = line, custom = true })
					else
						t_insert(item.explicitModLines, { line = line, custom = true })
					end
				end
			end
			needsRebuild = true
		end
	end
	if needsRebuild then
		item:BuildAndParseRaw()
	end
	local raw = item:BuildRaw()
	local parsed = describeRaw(raw)
	local out = { raw = raw, parsed = parsed }
	if #warnings > 0 then
		out.warnings = warnings
	end
	return out
end

function wl.methods.setItemRolls(args)
	if type(args.rolls) ~= "table" or #args.rolls == 0 then
		error("rolls must be a non-empty array", 0)
	end
	if #args.rolls > MAX_ROLLS then
		error("too many rolls (limit " .. MAX_ROLLS .. ")", 0)
	end
	local item, err = parseRawItem(args.raw)
	if not item then
		error(err, 0)
	end
	local implicit = collectLines(item, "implicit")
	local explicit = collectLines(item, "explicit")
	local affixByLine = affixLineIndex(item, explicit)
	local affixModLines = { }
	for idx in pairs(affixByLine) do
		affixModLines[explicit[idx].modLine] = true
	end
	local editedExplicit = { }
	local needsCraft, needsBuild = false, false
	for i, roll in ipairs(args.rolls) do
		if type(roll) ~= "table" then
			error("roll " .. i .. " must be an object", 0)
		end
		local value = clampRoll(roll.roll, "roll " .. i)
		if roll.modId then
			local found
			for _, listName in ipairs({ "prefixes", "suffixes" }) do
				for _, affix in ipairs(item[listName] or { }) do
					if affix.modId == roll.modId then
						found = affix
					end
				end
			end
			if not (item.crafted and found) then
				error("the item has no crafted modifier '" .. tostring(roll.modId) .. "'", 0)
			end
			found.range = value
			needsCraft = true
		elseif roll.lineIndex then
			local index = m_floor(tonumber(roll.lineIndex) or 0)
			local isImplicit = roll.section == "implicit"
			local entry = (isImplicit and implicit or explicit)[index]
			if not entry then
				error("there is no " .. (isImplicit and "implicit" or "explicit") .. " line " .. tostring(roll.lineIndex), 0)
			end
			local info = (not isImplicit) and affixByLine[index] or nil
			if info then
				for _, listName in ipairs({ "prefixes", "suffixes" }) do
					for _, affix in ipairs(item[listName] or { }) do
						if affix.modId == info.modId then
							affix.range = value
						end
					end
				end
				needsCraft = true
			elseif hasRange(entry.modLine.line) then
				entry.modLine.range = value
				if not isImplicit then
					editedExplicit[entry.modLine] = true
				end
				needsBuild = true
			else
				error("line " .. index .. " has no variable numbers", 0)
			end
		else
			error("roll " .. i .. " needs a lineIndex or a modId", 0)
		end
	end
	if needsCraft then
		local preservedExplicit = { }
		for _, modLine in ipairs(item.explicitModLines or { }) do
			if not modLine.custom and (editedExplicit[modLine] or (not affixModLines[modLine] and hasRange(modLine.line))) then
				t_insert(preservedExplicit, modLine)
			end
		end
		item:Craft()
		if #preservedExplicit > 0 then
			for _, modLine in ipairs(preservedExplicit) do
				t_insert(item.explicitModLines, modLine)
			end
			item:BuildAndParseRaw()
		end
	elseif needsBuild then
		item:BuildAndParseRaw()
	end
	local raw = item:BuildRaw()
	return { raw = raw, parsed = describeRaw(raw) }
end

local function slotKind(slot)
	local name = slot.slotName
	if slot.nodeId then
		return "treeJewel"
	elseif name:find("Jewel Socket %d$") then
		return "jewelSocket"
	elseif name:find("^Flask") then
		return "flask"
	elseif name:find("^Charm") then
		return "charm"
	end
	return "equipment"
end

function wl.methods.slotNames(args)
	local tab = itemsTab()
	local spec = wl.build().spec
	local activeSet = (tab.activeItemSet and tab.activeItemSet.weaponSet)
		or (tab.activeItemSet and tab.activeItemSet.useSecondWeaponSet and 2)
		or 1
	local out = { }
	for _, slot in ipairs(tab.orderedSlots) do
		local kind = slotKind(slot)
		local include = true
		if kind == "treeJewel" then
			include = spec and spec.allocNodes[slot.nodeId] ~= nil
		elseif slot.inactive then
			include = false
		end
		if include then
			local item = slot.selItemId and slot.selItemId ~= 0 and tab.items[slot.selItemId] or nil
			local setActive = slot.weaponSet == nil or slot.weaponSet == activeSet
			local active = setActive
			if kind == "flask" or kind == "charm" then
				active = setActive and (slot.active and true or false) and item ~= nil
			end
			local okShown, shown = pcall(slot.IsShown, slot)
			t_insert(out, {
				name = slot.slotName,
				label = slot.label,
				kind = kind,
				weaponSet = slot.weaponSet,
				nodeId = slot.nodeId,
				itemName = item and itemDisplayName(item) or nil,
				itemId = item and item.id or nil,
				active = active,
				shown = okShown and shown and true or false,
			})
		end
	end
	return out
end

function wl.methods.equippedItems(args)
	local tab = itemsTab()
	local out = { }
	for _, slot in ipairs(tab.orderedSlots) do
		local itemId = slot.selItemId
		local item = itemId and itemId ~= 0 and tab.items[itemId] or nil
		if item and item.base then
			local okRaw, raw = pcall(item.BuildRaw, item)
			local parsed = describe(item, okRaw and raw or item.raw)
			parsed.slot = slot.slotName
			parsed.nodeId = slot.nodeId
			parsed.itemId = item.id
			t_insert(out, parsed)
		end
	end
	return out
end

-- These read PoB2's item data without requiring a loaded build (describe still checks validSlots
-- against the current build if loaded).
for _, name in ipairs({ "itemTypes", "itemBases", "parseItem", "uniques", "uniqueItem", "rareTemplates", "rareTemplate", "itemAffixes", "socketables", "craftItem", "setItemRolls" }) do
	wl.noBuildMethods[name] = true
end
