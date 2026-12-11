-- Offline import for a previously exported official GGG Account Character detail response.
-- This calls the pinned PoB2 ImportTab implementation and never performs authentication or I/O.

local json = wl.json
local null = json.null
local M = wl.methods

local EQUIPMENT_SLOTS = {
	Weapon = "Weapon 1", Offhand = "Weapon 2", Weapon2 = "Weapon 1 Swap", Offhand2 = "Weapon 2 Swap",
	Helm = "Helmet", BodyArmour = "Body Armour", Gloves = "Gloves", Boots = "Boots", Amulet = "Amulet",
	Ring = "Ring 1", Ring2 = "Ring 2", Ring3 = "Ring 3", Belt = "Belt",
	IncursionArmLeft = "Arm 2", IncursionArmRight = "Arm 1", IncursionLegLeft = "Leg 2", IncursionLegRight = "Leg 1",
}

wl.noBuildMethods.importCharacter = true

local function array(value, field, limit)
	if type(value) ~= "table" then
		error(field .. " must be an array", 0)
	end
	local count = 0
	for key in pairs(value) do
		if type(key) ~= "number" or key < 1 or key ~= math.floor(key) then
			error(field .. " must be an array", 0)
		end
		count = count + 1
	end
	if count > limit then
		error(field .. " has more than " .. limit .. " entries", 0)
	end
	return value
end

local function validate_character(input)
	if type(input) ~= "table" then
		error("character must be an object", 0)
	end
	if type(input.name) ~= "string" or input.name == "" or #input.name > 200 then
		error("character.name must be a non-empty string", 0)
	end
	if type(input.class) ~= "string" or input.class == "" or #input.class > 100 then
		error("character.class must be a non-empty string", 0)
	end
	if type(input.level) ~= "number" or input.level ~= math.floor(input.level) or input.level < 1 or input.level > 100 then
		error("character.level must be an integer from 1 to 100", 0)
	end
	input.equipment = array(input.equipment or {}, "character.equipment", 100)
	input.skills = array(input.skills or {}, "character.skills", 100)
	input.jewels = array(input.jewels or {}, "character.jewels", 100)
	if type(input.passives) ~= "table" then
		error("character.passives must be an object", 0)
	end
	input.passives.hashes = array(input.passives.hashes or {}, "character.passives.hashes", 5000)
	input.passives.specialisations = input.passives.specialisations or {}
	input.passives.skill_overrides = input.passives.skill_overrides or {}
	input.passives.mastery_effects = input.passives.mastery_effects or {}
	input.passives.jewel_data = input.passives.jewel_data or {}
	input.passives.quest_stats = array(input.passives.quest_stats or {}, "character.passives.quest_stats", 500)
	for _, field in ipairs({ "specialisations", "skill_overrides", "mastery_effects", "jewel_data" }) do
		if type(input.passives[field]) ~= "table" then
			error("character.passives." .. field .. " must be an object", 0)
		end
	end
	local specialisedCount = 0
	for setName, nodes in pairs(input.passives.specialisations) do
		array(nodes, "character.passives.specialisations." .. tostring(setName), 5000)
		for _ in ipairs(nodes) do specialisedCount = specialisedCount + 1 end
		if next(nodes) and setName ~= "set1" and setName ~= "set2" and setName ~= "set3" then
			error("unsupported passive weapon set: " .. tostring(setName), 0)
		end
	end
	if specialisedCount > 5000 then
		error("character.passives.specialisations has more than 5000 entries", 0)
	end
	return input
end

local function restore(previous)
	wl.buildLoaded = false
	if previous then
		local prompt = wl.switchToBuild(previous.name, previous.xml)
		if prompt then
			error("could not restore the previous PoB2 build: " .. tostring(prompt), 0)
		end
		wl.recalc()
		wl.buildLoaded = true
	else
		local prompt = wl.blankBuild()
		if prompt then
			error("could not restore the blank PoB2 build: " .. tostring(prompt), 0)
		end
	end
end

function M.importCharacter(args)
	local character = validate_character(copyTable(args.character or args))
	local set3 = character.passives.specialisations.set3
	-- The pinned PoB2 importer supports only sets I/II. Do not let a third-set node
	-- fall back to shared ownership inside PoB; the TypeScript caller retains set3.
	character.passives.specialisations.set3 = nil
	if set3 and next(set3) then
		local excluded = {}
		for _, id in ipairs(set3) do excluded[id] = true end
		local function supported(nodes)
			local kept = {}
			for _, id in ipairs(nodes) do
				if not excluded[id] then kept[#kept + 1] = id end
			end
			return kept
		end
		character.passives.hashes = supported(character.passives.hashes)
		for key, nodes in pairs(character.passives.specialisations) do
			character.passives.specialisations[key] = supported(nodes)
		end
	end
	local previous
	if wl.hasBuild() then
		local current = wl.build()
		local xml = current:SaveDB("export")
		if not xml then
			error(wl.takePrompt() or "could not snapshot the current PoB2 build", 0)
		end
		previous = { name = current.buildName or "Previous build", xml = xml }
	end

	local ok, result = xpcall(function()
		wl.buildLoaded = false
		local prompt = wl.switchToBuild(character.name)
		if prompt then error(prompt, 0) end
		local build = wl.build()
		build.importTab.controls.charImportTreeClearJewels.state = true
		build.importTab.controls.charImportItemsClearSkills.state = true
		build.importTab.controls.charImportItemsClearItems.state = true
		build.importTab.controls.charImportItemsIgnoreWeaponSwap.state = false
		build.importTab:ImportPassiveTreeAndJewels(character)
		build.importTab:ImportItemsAndSkills(character)
		wl.recalc()
		local importedSummary = wl.summary()
		local limitations = {}
		if set3 and next(set3) then
			limitations[#limitations + 1] = string.format(
				"preserved %d set3 passive hashes outside pinned PoB2 verification",
				#set3
			)
		end
		local importedCharacterGroups = 0
		for _, group in ipairs(build.skillsTab.socketGroupList) do
			if not group.source then importedCharacterGroups = importedCharacterGroups + 1 end
		end
		if importedCharacterGroups < #character.skills then
			limitations[#limitations + 1] = string.format(
				"PoB2 resolved %d of %d skill groups",
				importedCharacterGroups,
				#character.skills
			)
		end
		local missingPassives = 0
		for _, nodeId in ipairs(character.passives.hashes) do
			if not build.spec.allocNodes[nodeId] then missingPassives = missingPassives + 1 end
		end
		if missingPassives > 0 then
			limitations[#limitations + 1] = string.format("PoB2 could not allocate %d passive hashes", missingPassives)
		end
		for _, nodes in pairs(character.passives.specialisations) do
			for _, nodeId in ipairs(nodes) do
				if not build.spec.allocNodes[nodeId] then
					limitations[#limitations + 1] = "PoB2 could not allocate specialised passive " .. tostring(nodeId)
				end
			end
		end
		for _, item in ipairs(character.equipment) do
			local slotName = EQUIPMENT_SLOTS[item.inventoryId]
			if item.inventoryId == "Flask" and type(item.x) == "number" then
				slotName = item.x > 1 and "Charm " .. tostring(item.x - 1) or "Flask " .. tostring(item.x + 1)
			end
			local slot = slotName and build.itemsTab.slots[slotName]
			if item.inventoryId ~= "Chakra" and (not slot or not slot.selItemId or slot.selItemId == 0) then
				limitations[#limitations + 1] = string.format(
					"PoB2 did not import equipment %s (%s)",
					tostring(item.typeLine or item.baseType or "unknown"),
					tostring(item.inventoryId or "unknown slot")
				)
			end
		end
		local xml = build:SaveDB("export")
		if not xml then error(wl.takePrompt() or "PoB2 could not export the imported character", 0) end
		return {
			xml = xml,
			summary = importedSummary,
			warnings = wl.collectWarnings(),
			limitations = limitations,
		}
	end, function(err)
		return { message = type(err) == "string" and err or tostring(err), trace = debug.traceback("", 2) }
	end)

	local restored, restoreError = pcall(restore, previous)
	if not restored then
		error(tostring(restoreError), 0)
	end
	if not ok then
		error(result.message .. "\n" .. result.trace, 0)
	end
	return result
end
