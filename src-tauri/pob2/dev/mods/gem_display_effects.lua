-- Dev-only input to scripts/extract-pob2-gem-display.mjs. CalcSetup builds the
-- displayed skill list from these resolved effects, in engine order.
function wl.methods._gemDisplayEffects()
	local data = wl.build().data
	local layouts = {}
	local function record(key, effects)
		local slots = {}
		for index, effect in ipairs(effects) do
			if not effect.support and not effect.hideFromSideBar then
				-- Negative positions depend on the XML enableGlobalN switch.
				table.insert(slots, effect.hasGlobalEffect and -index or index)
			end
		end
		local signature = table.concat(slots, ",")
		layouts[signature] = layouts[signature] or {}
		table.insert(layouts[signature], key)
	end
	local function gemEffects(gem)
		return gem.grantedEffect.hideFromSideBar and {} or gem.grantedEffectList
	end
	for id, effect in pairs(data.skills) do
		local gem = data.gems[data.gemForSkill[effect]]
		record("s:" .. id, gem and gemEffects(gem) or {effect})
	end
	local names = {}
	for _, gem in pairs(data.gems) do
		if not gem.uniqueTriggered then
			local name = gem.name:lower()
			if names[name] == nil then names[name] = gem else names[name] = false end
		end
	end
	for name, gem in pairs(names) do
		if gem then record("n:" .. name, gemEffects(gem)) end
	end
	for gameId, variants in pairs(data.gemsByGameId) do
		local firstKey, first = next(variants)
		record("g:" .. gameId, gemEffects(first))
		if next(variants, firstKey) then
			for variant, gem in pairs(variants) do
				record("g:" .. gameId .. "#" .. variant, gemEffects(gem))
			end
		end
	end
	return layouts
end
