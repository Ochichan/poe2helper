-- Offline rehearsal helper. It evaluates a granted skill from an allocated passive choice.
-- The adapter path creates an in-memory passive node from exact GGG-provided stats; it never
-- creates or equips an item and never changes the upstream source tree.

local function count_entries(tbl)
	local count = 0
	for _ in pairs(tbl or { }) do
		count = count + 1
	end
	return count
end

local function add_exact_choice_node(spec, effect)
	local node = {
		id = effect.id,
		dn = effect.name,
		name = effect.name,
		sd = effect.stats,
		type = "Notable",
		ascendancyName = "Pathfinder",
		isMultipleChoiceOption = true,
		alloc = true,
		allocMode = 0,
		grantedSkills = { },
	}
	spec.tree:ProcessStats(node)
	if node.unknown or node.extra or not node.modList or #node.modList == 0 then
		error("PoB2 could not parse the exact passive choice stats", 0)
	end
	spec.allocNodes[effect.id] = node
	return node
end

local function skill_output(build, skill_name)
	local calcs = build.calcsTab.calcs
	local env = calcs.initEnv(build, "MAIN")
	local selected
	local skills = { }
	for _, skill in ipairs(env.player.activeSkillList or { }) do
		local effect = skill.activeEffect and skill.activeEffect.grantedEffect
		if effect then
			skills[#skills + 1] = effect.name
			if effect.name == skill_name then
				selected = skill
			end
		end
	end
	if not selected then
		return skills, nil
	end
	env.player.mainSkill = selected
	calcs.perform(env, true)
	local output = env.player.output or { }
	return skills, {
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

function wl.methods.devPassiveVariantProbe(args)
	local build = wl.build()
	local spec = build.spec
	local effect = args.effect
	local parent = spec.nodes[57141]
	if not parent then
		error("upstream tree is missing Brew Concoction (57141)", 0)
	end
	-- Match upstream's own passive-granted-skill test: allocate the real parent and the one
	-- selected option directly, independent of pathfinding for the disconnected ascendancy group.
	parent.alloc = true
	parent.allocMode = 0
	spec.allocNodes[parent.id] = parent
	local selected
	if args.selected == true then
		if type(effect.id) ~= "number" or type(effect.name) ~= "string" or type(effect.stats) ~= "table" then
			error("effect needs numeric id, name, and exact stats", 0)
		end
		if args.adapter == true then
			if spec.nodes[effect.id] then
				error("adapter refused to replace an upstream passive node", 0)
			end
			selected = add_exact_choice_node(spec, effect)
		else
			selected = spec.nodes[effect.id]
			if selected then
				selected.alloc = true
				selected.allocMode = 0
				spec.allocNodes[selected.id] = selected
			end
		end
	end
	build.buildFlag = true
	wl.recalc()
	local skills, selected_output = skill_output(build, effect and effect.name or "")
	local allocated_choice_effect_ids = { }
	for _, effect_id in ipairs(args.choiceEffectIds or { }) do
		if spec.allocNodes[effect_id] then
			allocated_choice_effect_ids[#allocated_choice_effect_ids + 1] = effect_id
		end
	end
	local report = {
		treeVersion = spec.treeVersion,
		parentPresent = parent ~= nil,
		parentAllocated = parent and parent.alloc == true or false,
		selectedNodePresent = selected ~= nil,
		selectedNodeAllocated = selected and selected.alloc == true or false,
		adapterApplied = args.adapter == true,
		itemCount = count_entries(build.itemsTab.items),
		availableSkills = skills,
		selectedSkill = selected_output,
		selection = selected and { parentId = parent.id, effectId = selected.id } or nil,
		allocatedChoiceEffectIds = allocated_choice_effect_ids,
	}
	-- The adapter is a calculation rehearsal only. Remove its transient node before PoB2 saves
	-- the current build while loading the next control case.
	if args.adapter == true and effect then
		spec.allocNodes[effect.id] = nil
	end
	return report
end
