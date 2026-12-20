-- Focused PoE 2 1.0.0.1 mechanics missing from the native generated skill data.
--
-- Build-stage ABI:
--   local mechanics = LoadModule(".../pob2-release-mechanics")
--   mechanics.apply(data, {
--     treeVersion = "1_0",
--     gameVersion = "1.0.0.1",
--     makeSkillMod = makeSkillMod,
--   })
--
-- Call this after Data/Skills/*.lua populated data.skills, but before Modules/Data.lua
-- installs stat-map metatables and processes the skill modifiers. This is deliberately
-- version-, skill-, and stat-set-specific: a changed native export must fail the build
-- instead of inheriting guessed mechanics.

local M = { }

local function fail(message)
	error("pob2 release mechanics: " .. message, 3)
end

local function expect(value, expected, description)
	if value ~= expected then
		fail(description .. " changed (expected " .. tostring(expected) .. ", got " .. tostring(value) .. ")")
	end
end

local function expectSkill(data, id, name, statSetCount)
	local skill = data.skills[id]
	if type(skill) ~= "table" then
		fail("missing exact skill " .. id)
	end
	expect(skill.name, name, id .. " name")
	if type(skill.statSets) ~= "table" then
		fail(id .. " has no stat sets")
	end
	expect(#skill.statSets, statSetCount, id .. " stat-set count")
	return skill
end

local function expectLevel(skill, level, baseMultiplier, attackSpeedMultiplier)
	local values = skill.levels and skill.levels[level]
	if type(values) ~= "table" then
		fail(skill.name .. " is missing level " .. level)
	end
	expect(values.baseMultiplier, baseMultiplier, skill.name .. " level " .. level .. " base multiplier")
	if attackSpeedMultiplier then
		expect(values.attackSpeedMultiplier, attackSpeedMultiplier,
			skill.name .. " level " .. level .. " attack-speed multiplier")
	end
end

local function expectStatSet(statSet, label, scope)
	expect(statSet.label, label, label .. " stat-set label")
	expect(statSet.statDescriptionScope, scope, label .. " stat-set scope")
	if type(statSet.baseFlags) ~= "table" then
		fail(label .. " stat set has no baseFlags table")
	end
	if statSet.statMap ~= nil and type(statSet.statMap) ~= "table" then
		fail(label .. " statMap is not a table")
	end
end

local function hasStat(statSet, wanted)
	for _, stat in ipairs(statSet.stats or { }) do
		if stat == wanted then
			return true
		end
	end
	return false
end

local function constantValue(statSet, wanted)
	for _, stat in ipairs(statSet.constantStats or { }) do
		if stat[1] == wanted then
			return stat[2]
		end
	end
	return nil
end

local function installFlag(statSet, name)
	if statSet.baseFlags[name] == false then
		fail(statSet.label .. " explicitly disables base flag " .. name)
	end
	statSet.baseFlags[name] = true
end

local function installMap(statSet, stat, mods)
	statSet.statMap = statSet.statMap or { }
	if statSet.statMap[stat] ~= nil then
		fail(statSet.label .. " already maps " .. stat)
	end
	statSet.statMap[stat] = mods
end

function M.apply(data, context)
	if type(data) ~= "table" or type(data.skills) ~= "table" then
		fail("data.skills must already be populated")
	end
	if type(context) ~= "table" then
		fail("context is required")
	end
	expect(context.treeVersion, "1_0", "tree version")
	expect(context.gameVersion, "1.0.0.1", "game version")
	if type(context.makeSkillMod) ~= "function" then
		fail("context.makeSkillMod is required")
	end

	-- Native GrantedEffectsPerLevel has 230 here. PoB stores that field as a
	-- additive percentage over the base attack rate: CalcOffence uses 1 + 230/100,
	-- so the 1.25 APS Bastard Sword oracle becomes 4.125 APS before other modifiers.
	-- It is not a direct 2.30x multiplier. The missing generated-data
	-- piece is the attack/melee/area base flags used to admit weapon damage.
	local cyclone = expectSkill(data, "CyclonePlayer", "Cyclone", 3)
	expectLevel(cyclone, 1, 0.18, 230)
	expectLevel(cyclone, 20, 0.56, 230)
	expectLevel(cyclone, 40, 1.49, 230)
	expect(cyclone.weaponTypes["One Hand Sword"], true, "Cyclone one-hand sword requirement")
	expect(cyclone.weaponTypes["Two Hand Sword"], true, "Cyclone two-hand sword requirement")
	local cycloneDefault = cyclone.statSets[1]
	expectStatSet(cycloneDefault, "Cyclone", "cyclone_statset_0")
	expect(constantValue(cycloneDefault, "main_channelling_action_sustains_every_%_of_attack_time"), 600,
		"Cyclone sustain interval")
	installFlag(cycloneDefault, "attack")
	installFlag(cycloneDefault, "melee")
	installFlag(cycloneDefault, "area")

	-- In 1.0.0.1 Brutality I changed from the old +25% more Physical / no
	-- Elemental or Chaos form. Its exact native stats are now 25% of all damage
	-- gained as Physical and 50% less Fire, Cold, and Lightning damage. The
	-- generic SkillStatMap at the pinned engine commit has no non-skill Physical
	-- gain entry and does not know support_steel_infusion_elemental_damage_+%_final.
	local brutality = expectSkill(data, "SupportBrutalityPlayer", "Brutality I", 1)
	expect(brutality.support, true, "Brutality I support marker")
	local brutalitySet = brutality.statSets[1]
	expectStatSet(brutalitySet, "Brutality I", "gem_stat_descriptions")
	expect(constantValue(brutalitySet, "non_skill_base_all_damage_%_to_gain_as_physical"), 25,
		"Brutality I gain-as-Physical value")
	expect(constantValue(brutalitySet, "support_steel_infusion_elemental_damage_+%_final"), -50,
		"Brutality I less Elemental value")
	local mod = context.makeSkillMod
	installMap(brutalitySet, "non_skill_base_all_damage_%_to_gain_as_physical", {
		mod("DamageGainAsPhysical", "BASE", nil),
	})
	installMap(brutalitySet, "support_steel_infusion_elemental_damage_+%_final", {
		mod("FireDamage", "MORE", nil),
		mod("ColdDamage", "MORE", nil),
		mod("LightningDamage", "MORE", nil),
	})

	-- The granted effect on the gem is only the trap throw/meta action and has
	-- base_deal_no_damage. The first additional granted effect is the triggered
	-- hit: 125% at level 1, full Physical-to-Chaos conversion, and an explicit
	-- request to show Average Hit instead of DPS. The throw receives only its trap
	-- classification and an explicit no-damage flag; only the payload receives
	-- damage base flags, so the visible action cannot double count the hit.
	local nullThrow = expectSkill(data, "NullTrapThrowPlayer", "Null Trap", 1)
	local nullThrowSet = nullThrow.statSets[1]
	expectStatSet(nullThrowSet, "Throw", "trap_throw")
	if not hasStat(nullThrowSet, "base_deal_no_damage") then
		fail("Null Trap throw no longer has base_deal_no_damage")
	end
	if nullThrowSet.baseFlags.attack or nullThrowSet.baseFlags.area or nullThrowSet.baseFlags.melee then
		fail("Null Trap throw unexpectedly has damage base flags")
	end
	installFlag(nullThrowSet, "trap")
	installMap(nullThrowSet, "base_deal_no_damage", {
		mod("DealNoDamage", "FLAG", true),
	})

	local nullPayload = expectSkill(data, "NullTrapPlayer", "Null Trap", 1)
	expect(nullPayload.hidden, true, "Null Trap payload hidden marker")
	expectLevel(nullPayload, 1, 1.25)
	expectLevel(nullPayload, 20, 4.53)
	expectLevel(nullPayload, 40, 16.45)
	local nullPayloadSet = nullPayload.statSets[1]
	expectStatSet(nullPayloadSet, "Null Trap", "null_trap")
	expect(constantValue(nullPayloadSet, "active_skill_base_physical_damage_%_to_convert_to_chaos"), 100,
		"Null Trap Physical-to-Chaos conversion")
	if not hasStat(nullPayloadSet, "base_skill_show_average_damage_instead_of_dps") then
		fail("Null Trap payload no longer requests Average Hit")
	end
	installFlag(nullPayloadSet, "attack")
	installFlag(nullPayloadSet, "area")
	installFlag(nullPayloadSet, "triggered")

	return {
		treeVersion = context.treeVersion,
		gameVersion = context.gameVersion,
		patched = {
			"CyclonePlayer:cyclone_statset_0",
			"SupportBrutalityPlayer:gem_stat_descriptions",
			"NullTrapThrowPlayer:trap_throw",
			"NullTrapPlayer:null_trap",
		},
	}
end

return M
