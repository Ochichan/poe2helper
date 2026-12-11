-- Dev-only, read-only probe for upstream multiple-choice passive variants.
-- Loaded by scripts/check-pob2-passive-variants.mjs through the existing sandbox host;
-- it is not part of the production bridge or vendored runtime.

local function count_entries(tbl)
	local count = 0
	for _ in pairs(tbl or { }) do
		count = count + 1
	end
	return count
end

local function copy_array(values)
	local out = { }
	for _, value in ipairs(values or { }) do
		out[#out + 1] = value
	end
	return out
end

local function skill_output(build, skill_name)
	local calcs = build.calcsTab.calcs
	local env = calcs.initEnv(build, "MAIN")
	local selected
	local available = { }
	for _, skill in ipairs(env.player.activeSkillList or { }) do
		local effect = skill.activeEffect and skill.activeEffect.grantedEffect
		if effect then
			available[#available + 1] = effect.name
			if effect.name == skill_name then
				selected = skill
			end
		end
	end
	if not selected then
		return available, nil
	end
	env.player.mainSkill = selected
	calcs.perform(env, true)
	local output = env.player.output or { }
	return available, {
		name = skill_name,
		grantedEffectId = selected.activeEffect.grantedEffect.id,
		fromTree = selected.activeEffect.grantedEffect.fromTree == true,
		averageHit = output.AverageHit,
		totalDps = output.TotalDPS,
		speed = output.Speed,
		fireDamage = output.FireDamage,
		coldDamage = output.ColdDamage,
		lightningDamage = output.LightningDamage,
		physicalDamage = output.PhysicalDamage,
	}
end

local function snapshot(parent_id, skill_name)
	local build = wl.build()
	local spec = build.spec
	local parent = spec.nodes[parent_id]
	local override = spec.hashOverrides[parent_id]
	local available, selected = skill_output(build, skill_name or "")
	return {
		treeVersion = spec.treeVersion,
		parentPresent = parent ~= nil,
		parentAllocated = parent and parent.alloc == true or false,
		selectedEffectId = override and override.variantEffectId or nil,
		selectedName = override and override.dn or nil,
		selectedStats = override and copy_array(override.sd) or { },
		itemCount = count_entries(build.itemsTab.items),
		availableSkills = available,
		selectedSkill = selected,
	}
end

function wl.methods.devNativeVariantCorpus(args)
	local spec = wl.build().spec
	local parents = { }
	for _, parent_id in ipairs(args.parentIds or { }) do
		local node = spec.tree.nodes[parent_id]
		if not node or not node.isMultipleChoiceVariant then
			error("missing multiple-choice variant parent " .. tostring(parent_id), 0)
		end
		local options = { }
		for _, option in ipairs(node.options or { }) do
			options[#options + 1] = {
				effectId = option.effectId,
				name = option.name,
				stats = copy_array(option.stats or option.sd),
			}
		end
		parents[#parents + 1] = {
			parentId = parent_id,
			name = node.name or node.dn,
			stats = copy_array(node.stats or node.sd),
			options = options,
		}
	end
	return { treeVersion = spec.treeVersion, parents = parents }
end

function wl.methods.devSelectNativeVariant(args)
	local build = wl.build()
	local spec = build.spec
	if not spec:SwitchVariantNode(args.parentId, args.effectId) then
		error("invalid native variant " .. tostring(args.parentId) .. ":" .. tostring(args.effectId), 0)
	end
	local parent = spec.nodes[args.parentId]
	if not parent.path then
		error("native variant parent has no allocation path", 0)
	end
	spec:AllocNode(parent)
	build.buildFlag = true
	wl.recalc()
	return snapshot(args.parentId, args.skillName)
end

function wl.methods.devNativeVariantSnapshot(args)
	wl.recalc()
	return snapshot(args.parentId, args.skillName)
end
