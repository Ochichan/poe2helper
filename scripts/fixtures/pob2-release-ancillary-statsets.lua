-- Structural stat sets for exact 1.0 command-wrapper GrantedEffects.
--
-- Native data intentionally gives these player-facing command buttons levels and
-- costs but no direct stat set: the commanded companion owns the real skill and
-- damage. PoB requires a stat set to construct any active skill. Install a
-- disabled, empty set so the wrapper remains selectable/supportable without
-- inventing companion damage on the player action.
--
-- Hook: call apply(data, context) after Data/Skills loaders and before the
-- Modules/Data.lua loop that installs stat-map metatables.

local M = { }

local COMMANDS = {
	CommandFireDjinnFireRunesPlayer = 0.4,
	CommandFireDjinnMassFusillade = 0.4,
	CommandFireDjinnMeteorPlayer = 0.4,
	CommandSandDjinnExplosiveTeleportPlayer = 0.4,
	CommandSandDjinnHandSlamPlayer = 0.4,
	CommandWaterDjinnESRechargePlayer = 0.4,
	CommandWaterDjinnGroundBurstPlayer = 0.4,
	CommandWaterDjinnOasisPlayer = 0.4,
	CommandSquireLeapSlamPlayer = 1.4,
	CommandSquireShieldWallPlayer = 1,
	CommandSquireWarcryPlayer = 0.8,
}

local function fail(message)
	error("pob2 ancillary stat sets: " .. message, 3)
end

local function expect(actual, expected, description)
	if actual ~= expected then
		fail(description .. " changed (expected " .. tostring(expected) .. ", got " .. tostring(actual) .. ")")
	end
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

	local patched = { }
	for id, castTime in pairs(COMMANDS) do
		local skill = data.skills[id]
		if type(skill) ~= "table" then fail("missing exact command skill " .. id) end
		expect(skill.name, "Command: {0} ", id .. " name")
		expect(skill.baseTypeName, "Command: {0} ", id .. " base type")
		expect(skill.castTime, castTime, id .. " cast time")
		expect(#(skill.levels or { }), 40, id .. " level count")
		if skill.statSets ~= nil and #skill.statSets ~= 0 then
			fail(id .. " unexpectedly gained native stat sets")
		end
		skill.statSets = {
			{
				label = "Command wrapper (no direct calculation)",
				baseFlags = { disable = true },
				stats = { },
				levels = { { actorLevel = 1 } },
			},
		}
		patched[#patched + 1] = id
	end
	table.sort(patched)
	return { treeVersion = context.treeVersion, gameVersion = context.gameVersion, patched = patched }
end

return M
