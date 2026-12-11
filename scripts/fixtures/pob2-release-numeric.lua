function wl.methods.devEquipReleaseWeapon(args)
	assert(args.base == "Bastard Sword" or args.base == "Bladed Trap")
	local b = wl.build()
	local item = new("Item"):Item(table.concat({
		"Rarity: RARE",
		"Oracle Edge",
		args.base,
		"--------",
		"Adds 20 to 20 Fire Damage",
	}, "\n"))
	b.itemsTab:AddItem(item, true)
	b.itemsTab.slots["Weapon 1"]:SetSelItemId(item.id)
	b.itemsTab:PopulateSlots()
	b.modFlag = true
	wl.recalc()
	return { name = item.base.name, weapon = item.base.weapon, modList = item.modList }
end

function wl.methods.devActiveEffects()
	local b = wl.build()
	local out = { }
	for index, active in ipairs(b.calcsTab.mainEnv.player.activeSkillList or { }) do
		out[index] = {
			id = active.activeEffect and active.activeEffect.grantedEffect and active.activeEffect.grantedEffect.id,
			name = active.activeEffect and active.activeEffect.grantedEffect and active.activeEffect.grantedEffect.name,
			showAverage = active.skillData and active.skillData.showAverage,
			triggered = active.skillData and active.skillData.triggered,
			baseFlags = active.activeEffect and active.activeEffect.grantedEffect and active.activeEffect.grantedEffect.baseFlags,
			skillFlags = active.activeEffect and active.activeEffect.statSet and active.activeEffect.statSet.skillFlags,
		}
	end
	return out
end

function wl.methods.devSelectSkillPart(args)
	local b = wl.build()
	local group = assert(b.skillsTab.socketGroupList[b.mainSocketGroup])
	group.mainActiveSkill = assert(args.index)
	group.mainActiveSkillCalcs = args.index
	b.modFlag = true
	wl.recalc()
	return args.index
end

function wl.methods.devSetGemLevel(args)
	local b = wl.build()
	local group = assert(b.skillsTab.socketGroupList[b.mainSocketGroup])
	group.gemList[1].level = assert(args.level)
	b.skillsTab:ProcessSocketGroup(group)
	b.modFlag = true
	wl.recalc()
	return group.gemList[1].level
end

-- Exact 1.0.0.1 ActiveSkills.dat restrictions for the 26 skills whose
-- primary weapon-physical rate is exposed by the bounded browser model.
-- Generated PoB data collapses Warstaff to Staff, so the proof retains the
-- source restriction and checks the item base's subType explicitly.
local rateRestrictions = {
	ArmourBreakerPlayer = { "One Hand Mace", "Two Hand Mace" },
	BloodHuntPlayer = { "Spear" },
	CullTheWeakPlayer = { "Spear" },
	CyclonePlayer = { "One Hand Sword", "Two Hand Sword" },
	DisengagePlayer = { "Spear" },
	EarthquakePlayer = { "One Hand Mace", "Two Hand Mace" },
	EngagePlayer = { "One Hand Sword", "Two Hand Sword" },
	FlickerStrikePlayer = { "Warstaff" },
	GlacialCascadePlayer = { "Warstaff" },
	HaemorrhagePlayer = { "One Hand Sword", "Two Hand Sword" },
	HandOfChayulaPlayer = { "Warstaff" },
	IceStrikePlayer = { "Warstaff" },
	KillingPalmPlayer = { "Warstaff" },
	LeapSlamPlayer = { "One Hand Mace", "Two Hand Mace" },
	LightningArrowPlayer = { "Bow" },
	LunarAssaultPlayer = { "Talisman" },
	PrimalStrikesPlayer = { "Spear" },
	RakePlayer = { "Spear" },
	ShatteringSpitePlayer = { "Spear" },
	SiphoningStrikePlayer = { "Warstaff" },
	SkewerPlayer = { "One Hand Sword", "Two Hand Sword" },
	StormWavePlayer = { "Warstaff" },
	ThunderousLeapPlayer = { "Spear" },
	WaveOfFrostPlayer = { "Warstaff" },
	GaleStrikePlayer = { "Warstaff" },
	WingBlastPlayer = { "Talisman" },
}

local function restrictionId(base)
	if base.subType == "Warstaff" then return "Warstaff" end
	return base.type
end

local function exactPairAllowed(skillId, base)
	local actual = restrictionId(base)
	if skillId == "CyclonePlayer" and actual ~= "Two Hand Sword" then
		return false, actual
	end
	for _, allowed in ipairs(assert(rateRestrictions[skillId], "unknown rate skill " .. tostring(skillId))) do
		if actual == allowed then return true, actual end
	end
	return false, actual
end

local function equipNormalBase(baseName)
	local b = wl.build()
	for _, slotName in ipairs({ "Weapon 1", "Weapon 2" }) do
		local slot = b.itemsTab.slots[slotName]
		if slot then slot:SetSelItemId(0) end
	end
	local item = new("Item"):Item(table.concat({
		"Rarity: NORMAL",
		baseName,
		"--------",
		"Item Level: 82",
	}, "\n"))
	b.itemsTab:AddItem(item, true)
	b.itemsTab.slots["Weapon 1"]:SetSelItemId(item.id)
	b.itemsTab:PopulateSlots()
	b.modFlag = true
	wl.recalc()
	return item
end

local function finite(value)
	return type(value) == "number" and value == value and value ~= math.huge and value ~= -math.huge and value or nil
end

function wl.methods.devReleaseRateCase(args)
	local made = wl.methods.devMakeBuild({
		class = "Warrior", ascendancy = "Titan", level = 85, nodes = 0, ascNodes = 0,
		groups = { {
			active = assert(args.active), activeSkillId = assert(args.skillId),
			activeGemId = assert(args.gemId), supports = { }, fullDps = true,
		} },
		main = 1,
	})
	assert(#made.diag == 0, table.concat(made.diag, "; "))
	local item = equipNormalBase(assert(args.base))
	local allowed, actual = exactPairAllowed(args.skillId, item.base)
	local output = wl.build().calcsTab.mainOutput or { }
	return {
		skillId = args.skillId, base = item.base.name, baseType = item.base.type,
		baseSubType = item.base.subType, restrictionId = actual, allowed = allowed,
		physicalMin = item.base.weapon and item.base.weapon.PhysicalMin,
		physicalMax = item.base.weapon and item.base.weapon.PhysicalMax,
		attackRate = item.base.weapon and item.base.weapon.AttackRateBase,
		output = {
			PhysicalDamage = finite(output.PhysicalDamage), ColdDamage = finite(output.ColdDamage),
			PhysicalStoredCombinedAvg = finite(output.PhysicalStoredCombinedAvg),
			ColdStoredCombinedAvg = finite(output.ColdStoredCombinedAvg),
			CombinedAvg = finite(output.CombinedAvg),
			AverageDamage = finite(output.AverageDamage), CombinedDPS = finite(output.CombinedDPS),
			Speed = finite(output.Speed), TotalDPS = finite(output.TotalDPS),
		},
	}
end

function wl.methods.devRateRestrictionMap()
	return rateRestrictions
end

local function near(actual, expected, label)
	assert(type(actual) == "number" and math.abs(actual - expected) < 0.0000001,
		string.format("%s: expected %.12g, got %s", label, expected, tostring(actual)))
end

function wl.methods.devVerifyReleaseRateCases()
	local cases = {
		cycloneSword = wl.methods.devReleaseRateCase({
			active = "Cyclone", skillId = "CyclonePlayer",
			gemId = "Metadata/Items/Gems/SkillGemCyclone", base = "Bastard Sword",
		}),
		cycloneMace = wl.methods.devReleaseRateCase({
			active = "Cyclone", skillId = "CyclonePlayer",
			gemId = "Metadata/Items/Gems/SkillGemCyclone", base = "Akoyan Club",
		}),
		armourBreakerMace = wl.methods.devReleaseRateCase({
			active = "Armour Breaker", skillId = "ArmourBreakerPlayer",
			gemId = "Metadata/Items/Gems/SkillGemArmourBreaker", base = "Akoyan Club",
		}),
		glacialQuarterstaff = wl.methods.devReleaseRateCase({
			active = "Glacial Cascade", skillId = "GlacialCascadePlayer",
			gemId = "Metadata/Items/Gems/SkillGemGlacialCascade", base = "Gothic Quarterstaff",
		}),
		glacialCasterStaff = wl.methods.devReleaseRateCase({
			active = "Glacial Cascade", skillId = "GlacialCascadePlayer",
			gemId = "Metadata/Items/Gems/SkillGemGlacialCascade", base = "Ashen Staff",
		}),
		glacialSword = wl.methods.devReleaseRateCase({
			active = "Glacial Cascade", skillId = "GlacialCascadePlayer",
			gemId = "Metadata/Items/Gems/SkillGemGlacialCascade", base = "Gothic Sword",
		}),
	}

	assert(cases.cycloneSword.allowed, "Cyclone + two-hand sword must be allowed")
	near(cases.cycloneSword.output.PhysicalStoredCombinedAvg, 9.52, "Cyclone physical hit")
	near(cases.cycloneSword.output.Speed, 4.125, "Cyclone action rate")
	assert(not cases.cycloneMace.allowed and cases.cycloneMace.output.CombinedDPS == 0,
		"Cyclone + mace must fail closed")

	assert(cases.armourBreakerMace.allowed, "Armour Breaker + mace must be allowed")
	near(cases.armourBreakerMace.output.PhysicalStoredCombinedAvg, 125.079, "Armour Breaker physical hit")
	near(cases.armourBreakerMace.output.Speed, 1.4, "Armour Breaker action rate")

	assert(cases.glacialQuarterstaff.allowed, "Glacial Cascade + Warstaff must be allowed")
	near(cases.glacialQuarterstaff.output.PhysicalStoredCombinedAvg, 5.494, "Glacial Cascade physical remainder")
	near(cases.glacialQuarterstaff.output.ColdStoredCombinedAvg, 23.0748, "Glacial Cascade converted cold")
	near(cases.glacialQuarterstaff.output.Speed, 1.04, "Glacial Cascade action rate")
	assert(not cases.glacialCasterStaff.allowed and cases.glacialCasterStaff.output.CombinedDPS == 0,
		"Glacial Cascade + caster Staff must fail closed")
	assert(not cases.glacialSword.allowed and cases.glacialSword.output.CombinedDPS == 0,
		"Glacial Cascade + sword must fail closed")

	local restrictionCount = 0
	for _ in pairs(rateRestrictions) do restrictionCount = restrictionCount + 1 end
	assert(restrictionCount == 26, "rate restriction census must contain 26 skills")
	return { verified = true, restrictionCount = restrictionCount, cases = cases }
end
