-- Native-host coverage methods, loaded only by the reproducible release probe.

local function sortedKeys(values)
	local keys = { }
	for key in pairs(values) do keys[#keys + 1] = key end
	table.sort(keys)
	return keys
end

local function trueKeys(values)
	local keys = { }
	for key, enabled in pairs(values or { }) do
		if enabled then keys[#keys + 1] = key end
	end
	table.sort(keys)
	return keys
end

local function gemInstance(gemId)
	local gem = assert(data.gems[gemId], "unknown native gem " .. tostring(gemId))
	return {
		nameSpec = gem.name, gemId = gemId, skillId = gem.grantedEffectId,
		level = 1, quality = 0, enabled = true, count = 1, new = true, enableGlobal1 = true,
	}
end

local function canSupport(support, active)
	if active.cannotBeSupported then return false end
	local types = active.skillTypes or { }
	if support.excludeSkillTypes[1] and calcLib.doesTypeExpressionMatch(support.excludeSkillTypes, types) then
		return false
	end
	return not support.requireSkillTypes[1] or calcLib.doesTypeExpressionMatch(support.requireSkillTypes, types)
end

local function carrierCandidates(support, activeGemIds)
	local candidates = { }
	local exactCarrier = ({
		SupportMinionMeleeSplashPlayer = "Metadata/Items/Gems/SkillGemSkeletalWarrior",
		SupportMinionMeleeSplashPlayerTwo = "Metadata/Items/Gems/SkillGemSkeletalWarrior",
	})[support.id]
	if exactCarrier and data.gems[exactCarrier] then
		local gem = data.gems[exactCarrier]
		candidates[#candidates + 1] = {
			gemId = exactCarrier, grantedEffectId = gem.grantedEffectId,
			weaponTypes = trueKeys(gem.grantedEffect.weaponTypes),
		}
	end
	for _, gemId in ipairs(activeGemIds) do
		local gem = data.gems[gemId]
		if gemId ~= exactCarrier and gem.grantedEffect and canSupport(support, gem.grantedEffect) then
			candidates[#candidates + 1] = {
				gemId = gemId, grantedEffectId = gem.grantedEffectId,
				weaponTypes = trueKeys(gem.grantedEffect.weaponTypes),
			}
			if #candidates == 8 then break end
		end
	end
	return candidates
end

function wl.methods.devCoverageCatalog()
	local activeGemIds = { }
	for _, gemId in ipairs(sortedKeys(data.gems)) do
		local effect = data.gems[gemId].grantedEffect
		if effect and not effect.support then activeGemIds[#activeGemIds + 1] = gemId end
	end
	local entries = { }
	for _, gemId in ipairs(sortedKeys(data.gems)) do
		local gem = data.gems[gemId]
		local effect = gem.grantedEffect
		local additional = { }
		for _, extra in ipairs(gem.additionalGrantedEffects or { }) do additional[#additional + 1] = extra.id end
		entries[#entries + 1] = {
			gemId = gemId, name = gem.name, grantedEffectId = gem.grantedEffectId,
			additionalGrantedEffectIds = additional,
			kind = effect and effect.support and "support" or "active",
			weaponTypes = effect and trueKeys(effect.weaponTypes) or { },
			carrierCandidates = effect and effect.support and carrierCandidates(effect, activeGemIds) or { },
		}
	end
	return entries
end

local function equip(args)
	local b = wl.build()
	for _, slotName in ipairs({ "Weapon 1", "Weapon 2" }) do
		local slot = b.itemsTab.slots[slotName]
		if slot then slot:SetSelItemId(0) end
	end
	local equipped = { }
	for index, raw in ipairs(args.itemRaws or { }) do
		local item = new("Item"):Item(raw)
		b.itemsTab:AddItem(item, true)
		b.itemsTab.slots["Weapon " .. index]:SetSelItemId(item.id)
		equipped[#equipped + 1] = item.base and item.base.name or "unknown"
	end
	b.itemsTab:PopulateSlots()
	return equipped
end

local function finite(value)
	return type(value) == "number" and value == value and value ~= math.huge and value ~= -math.huge and value or nil
end

local function groupEffects(env, group)
	local effects, supportAttached = { }, false
	for _, active in ipairs(env.player.activeSkillList or { }) do
		if active.socketGroup == group then
			local effect = active.activeEffect and active.activeEffect.grantedEffect
			if effect then effects[#effects + 1] = effect.id end
			for _, applied in ipairs(active.effectList or { }) do
				if applied.grantedEffect and applied.grantedEffect.support then supportAttached = true end
			end
		end
	end
	table.sort(effects)
	return effects, supportAttached
end

function wl.methods.devCoverageProbe(args)
	local ok, result = pcall(function()
		wl.methods.newBuild({ })
		local b = wl.build()
		b.characterLevel, b.characterLevelAutoMode = 100, false
		b.controls.characterLevel:SetText(100)
		local equipped = equip(args)
		local target = assert(data.gems[args.gemId], "unknown native gem " .. tostring(args.gemId))
		local isSupport = target.grantedEffect.support
		if isSupport and not args.carrierGemId then
			return { status = "unsupported", stage = "carrier", error = "no compatible native carrier", equipped = equipped }
		end
		local gems = isSupport and { gemInstance(args.carrierGemId), gemInstance(args.gemId) }
			or { gemInstance(args.gemId) }
		local group = {
			label = target.name, enabled = true, includeInFullDPS = false,
			mainActiveSkill = 1, mainActiveSkillCalcs = 1, gemList = gems,
		}
		b.skillsTab:ProcessSocketGroup(group)
		local errors = { }
		for _, gem in ipairs(gems) do if gem.errMsg then errors[#errors + 1] = gem.errMsg end end
		local groups = b.skillsTab.socketGroupList
		for index = #groups, 1, -1 do groups[index] = nil end
		groups[1], b.mainSocketGroup = group, 1
		b.skillsTab:SetDisplayGroup(group)
		b.configTab:BuildModList()
		b.modFlag = true
		wl.recalc()
		local env, output = b.calcsTab.mainEnv, b.calcsTab.mainOutput or { }
		local effects, supportAttached = groupEffects(env, group)
		if isSupport and not supportAttached then
			local present = { }
			for _, id in ipairs(effects) do present[id] = true end
			for _, additional in ipairs(target.additionalGrantedEffects or { }) do
				if present[additional.id] then supportAttached = true break end
			end
		end
		local status, stage, message = "ok", nil, nil
		if #errors > 0 then
			status, stage, message = "failed", "gem_resolution", table.concat(errors, "; ")
		elseif isSupport and not supportAttached then
			status, stage, message = "unsupported", "support_attachment", "support did not attach to selected carrier"
		elseif #effects == 0 then
			status, stage, message = "unsupported", "active_effect", "gem produced no active effect"
		end
		local mainSkill = env.player.mainSkill
		return {
			status = status, stage = stage, error = message, equipped = equipped,
			resolvedGemId = gems[isSupport and 2 or 1].gemId,
			activeEffectIds = effects, supportAttached = isSupport and supportAttached or nil,
			mainSkillId = mainSkill and mainSkill.activeEffect and mainSkill.activeEffect.grantedEffect.id or nil,
			output = {
				CombinedDPS = finite(output.CombinedDPS), AverageDamage = finite(output.AverageDamage),
				TotalDPS = finite(output.TotalDPS), Speed = finite(output.Speed),
				TrapThrowingSpeed = finite(output.TrapThrowingSpeed),
			},
		}
	end)
	if ok then return result end
	pcall(wl.takePrompt)
	return { status = "failed", stage = "exception", error = tostring(result):gsub("%^x%x%x%x%x%x%x", ""):gsub("%^%d", "") }
end
