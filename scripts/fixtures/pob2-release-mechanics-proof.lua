-- Source-driven proof for pob2-release-mechanics.lua.
-- Usage:
--   luajit scripts/fixtures/pob2-release-mechanics-proof.lua \
--     scripts/fixtures/pob2-release-mechanics.lua /path/to/native-export/rebuilt/Data

local mechanicsPath = arg[1] or "scripts/fixtures/pob2-release-mechanics.lua"
local dataRoot = assert(arg[2], "native generated Data directory is required")

local enumValue = 0
local function enum()
	return setmetatable({ }, {
		__index = function(values, name)
			enumValue = enumValue + 1
			rawset(values, name, enumValue)
			return enumValue
		end,
	})
end

-- Generated skill files only need stable enum identities for this structural proof.
SkillType = enum()
ModFlag = enum()
KeywordFlag = enum()
DamageType = enum()

local function makeSkillMod(name, kind, value, flags, keywordFlags, ...)
	local result = {
		name = name,
		type = kind,
		value = value,
		flags = flags or 0,
		keywordFlags = keywordFlags or 0,
	}
	for index, tag in ipairs({ ... }) do
		result[index] = tag
	end
	return result
end

local function makeFlagMod(name, ...)
	return makeSkillMod(name, "FLAG", true, 0, 0, ...)
end

local function makeSkillDataMod(key, value, ...)
	return makeSkillMod("SkillData", "LIST", { key = key, value = value }, 0, 0, ...)
end

local skills = { }
for _, name in ipairs({ "act_str.lua", "sup_str.lua", "act_int.lua" }) do
	local loader = assert(loadfile(dataRoot .. "/Skills/" .. name))()
	loader(skills, makeSkillMod, makeFlagMod, makeSkillDataMod)
end

local mechanics = assert(loadfile(mechanicsPath))()
local wrongVersionOk, wrongVersionError = pcall(mechanics.apply, { skills = skills }, {
	treeVersion = "0_5",
	gameVersion = "1.0.0.1",
	makeSkillMod = makeSkillMod,
})
assert(not wrongVersionOk and tostring(wrongVersionError):find("tree version", 1, true),
	"the patch must reject a non-1.0 dataset")

local result = mechanics.apply({ skills = skills }, {
	treeVersion = "1_0",
	gameVersion = "1.0.0.1",
	makeSkillMod = makeSkillMod,
})

local cyclone = skills.CyclonePlayer
assert(cyclone.statSets[1].baseFlags.attack)
assert(cyclone.statSets[1].baseFlags.melee)
assert(cyclone.statSets[1].baseFlags.area)
assert(not cyclone.statSets[2].baseFlags.attack, "only Cyclone's default stat set is in scope")

local brutalityMap = skills.SupportBrutalityPlayer.statSets[1].statMap
assert(brutalityMap["non_skill_base_all_damage_%_to_gain_as_physical"][1].name == "DamageGainAsPhysical")
local elemental = brutalityMap["support_steel_infusion_elemental_damage_+%_final"]
assert(#elemental == 3)
assert(elemental[1].name == "FireDamage" and elemental[1].type == "MORE")
assert(elemental[2].name == "ColdDamage" and elemental[2].type == "MORE")
assert(elemental[3].name == "LightningDamage" and elemental[3].type == "MORE")

local nullThrow = skills.NullTrapThrowPlayer.statSets[1]
assert(nullThrow.baseFlags.trap and not nullThrow.baseFlags.attack)
assert(nullThrow.statMap.base_deal_no_damage[1].name == "DealNoDamage")
assert(nullThrow.statMap.base_deal_no_damage[1].type == "FLAG")
local nullPayload = skills.NullTrapPlayer.statSets[1]
assert(nullPayload.baseFlags.attack and nullPayload.baseFlags.area and nullPayload.baseFlags.triggered)

local function near(actual, expected)
	assert(math.abs(actual - expected) < 0.0000001,
		("numeric oracle mismatch: expected %.8f, got %.8f"):format(expected, actual))
end

-- Independent arithmetic oracles over exact native constants. PoB CalcOffence uses
-- 1 + attackSpeedMultiplier/100; raw hit values are before accuracy, crit, armour,
-- resistance, and the engine's per-component rounding.
local swordPhysicalAverage = (12 + 22) / 2 -- Bastard Sword, 1.0.0.1
near(1.25 * (1 + cyclone.levels[1].attackSpeedMultiplier / 100), 4.125)
near(swordPhysicalAverage * cyclone.levels[1].baseMultiplier, 3.06)
near(swordPhysicalAverage * cyclone.levels[20].baseMultiplier, 9.52)
near(swordPhysicalAverage * cyclone.levels[40].baseMultiplier, 25.33)

local level20Physical = swordPhysicalAverage * cyclone.levels[20].baseMultiplier
local level20Fire = 20 * cyclone.levels[20].baseMultiplier
near(level20Physical + (level20Physical + level20Fire) * 0.25, 14.7)
near(level20Fire * 0.5, 5.6)
local trapPhysicalAverage = (18 + 33) / 2 -- Bladed Trap, 1.0.0.1
near(trapPhysicalAverage * skills.NullTrapPlayer.levels[20].baseMultiplier, 115.515)

print(table.concat(result.patched, "\n"))
print("oracle Cyclone APS: 4.125")
print("oracle Brutality L20 mixed hit: 14.7 Physical + 5.6 Fire")
print("oracle Bladed Trap L20 converted Chaos hit: 115.515")
