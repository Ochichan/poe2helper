-- Dev only. Builds a complete PoB2 build by driving the same objects the UI drives.
-- spec = { class, ascendancy, level, nodes, ascNodes, keywords = { [text] = weight },
--          gear = { { slot, rare | unique } },
--          groups = { { label, active, activeSkillId?, activeGemId?, supports, fullDps } },
--          main, config = { var = value } }

local function node_text(node)
	local parts = { node.dn or "" }
	for _, line in ipairs(node.sd or {}) do
		parts[#parts + 1] = line
	end
	return string.lower(table.concat(parts, " "))
end

local function score_node(node, keywords)
	if node.type == "Mastery" or node.type == "ClassStart" or node.type == "AscendClassStart" then
		return 0
	end
	local text = node_text(node)
	local s = 0
	for kw, w in pairs(keywords) do
		if string.find(text, kw, 1, true) then
			s = s + w
		end
	end
	if node.type == "Notable" then
		s = s * 2
	elseif node.type == "Keystone" then
		s = 0
	end
	return s
end

local function allocated_count(spec)
	local n = 0
	for _, node in pairs(spec.allocNodes) do
		if node.type ~= "ClassStart" and node.type ~= "AscendClassStart" and not node.ascendancyName then
			n = n + 1
		end
	end
	return n
end

local function grow(spec, target, keywords, ascName)
	local guard = 0
	while guard < 400 do
		guard = guard + 1
		local have = 0
		if ascName then
			for _, node in pairs(spec.allocNodes) do
				if node.ascendancyName == ascName and node.type ~= "AscendClassStart" then
					have = have + 1
				end
			end
		else
			have = allocated_count(spec)
		end
		if have >= target then
			return have
		end
		local best, bestScore
		for _, node in pairs(spec.nodes) do
			local eligible = not node.alloc and node.path and node.pathDist and node.pathDist <= 7
				and node.type ~= "Socket" and node.type ~= "Mastery" and node.type ~= "Keystone"
				and not node.isMultipleChoice and not node.isMultipleChoiceOption
				and ((ascName and node.ascendancyName == ascName) or (not ascName and not node.ascendancyName))
			if eligible then
				local total, len = 0, 0
				for _, p in ipairs(node.path) do
					if not p.alloc then
						len = len + 1
						total = total + score_node(p, keywords)
					end
				end
				if len == 0 then
					len = 1
				end
				local sc = total / len - len * 0.05
				if not bestScore or sc > bestScore or (sc == bestScore and node.id < best.id) then
					best, bestScore = node, sc
				end
			end
		end
		if not best then
			return have
		end
		spec:AllocNode(best)
	end
end

local function add_item(b, entry)
	local src = entry.rare and main.rareDB.list[entry.rare] or entry.unique and main.uniqueDB.list[entry.unique]
	if not src then
		return "missing item " .. tostring(entry.rare or entry.unique)
	end
	local item = new("Item"):Item(src.raw)
	item:NormaliseQuality()
	b.itemsTab:AddItem(item, true)
	local slot = b.itemsTab.slots[entry.slot]
	if not slot then
		return "missing slot " .. entry.slot
	end
	slot:SetSelItemId(item.id)
	return nil
end

function wl.methods.devMakeBuild(args)
	local diag = {}
	wl.methods.newBuild({})
	local b = wl.build()
	local spec = b.spec
	local classId, ascId
	for id, c in pairs(spec.tree.classes) do
		if c.name == args.class then
			classId = id
			for aid, a in pairs(c.classes or {}) do
				if a.name == args.ascendancy then
					ascId = aid
				end
			end
		end
	end
	if not classId or not ascId then
		error("unknown class/ascendancy " .. tostring(args.class) .. "/" .. tostring(args.ascendancy), 0)
	end
	spec:SelectClass(classId)
	spec:SelectAscendClass(ascId)
	b.characterLevel = args.level
	b.characterLevelAutoMode = false
	b.controls.characterLevel:SetText(args.level)
	grow(spec, args.nodes, args.keywords or {}, nil)
	if args.ascNodes and args.ascNodes > 0 then
		grow(spec, args.ascNodes, args.keywords or {}, args.ascendancy)
	end
	for _, entry in ipairs(args.gear or {}) do
		local err = add_item(b, entry)
		if err then
			diag[#diag + 1] = err
		end
	end
	b.itemsTab:PopulateSlots()
	local groups = b.skillsTab.socketGroupList
	for i = #groups, 1, -1 do
		groups[i] = nil
	end
	for _, g in ipairs(args.groups or {}) do
		local gems = { {
			nameSpec = g.active,
			skillId = g.activeSkillId,
			gemId = g.activeGemId,
			level = 20,
			quality = 0,
			enabled = true,
			count = 1,
			new = true,
			enableGlobal1 = true,
		} }
		for _, name in ipairs(g.supports or {}) do
			gems[#gems + 1] = { nameSpec = name, level = 20, quality = 0, enabled = true, count = 1, new = true, enableGlobal1 = true }
		end
		local group = { label = g.label or g.active, enabled = true, includeInFullDPS = g.fullDps == true, mainActiveSkill = 1, mainActiveSkillCalcs = 1, gemList = gems }
		b.skillsTab:ProcessSocketGroup(group)
		for _, gem in ipairs(gems) do
			if gem.errMsg then
				diag[#diag + 1] = gem.errMsg
			end
		end
		if g.activeSkillId and gems[1].skillId ~= g.activeSkillId then
			diag[#diag + 1] = "active skill ID mismatch: expected " .. g.activeSkillId .. ", got " .. tostring(gems[1].skillId)
		end
		if g.activeGemId and gems[1].gemId ~= g.activeGemId then
			diag[#diag + 1] = "active game gem ID mismatch: expected " .. g.activeGemId .. ", got " .. tostring(gems[1].gemId)
		end
		groups[#groups + 1] = group
	end
	b.mainSocketGroup = args.main or 1
	b.skillsTab:SetDisplayGroup(groups[1])
	b.configTab:BuildModList()
	b.modFlag = true
	wl.recalc()
	if args.config then
		local values = {}
		for k, v in pairs(args.config) do
			values[k] = v
		end
		wl.methods.setConfig({ values = values })
	end
	-- Report supports that PoB2 did not attach to any skill of their group.
	local env = b.calcsTab.mainEnv
	for gi, group in ipairs(groups) do
		local attached = {}
		for _, skill in ipairs(env.player.activeSkillList) do
			if skill.socketGroup == group then
				for _, sup in ipairs(skill.supportList or {}) do
					attached[sup.grantedEffect.name] = true
				end
			end
		end
		for i, gem in ipairs(group.gemList) do
			if i > 1 and gem.gemData and not attached[gem.gemData.grantedEffect.name] then
				diag[#diag + 1] = "group " .. gi .. ": support not applied: " .. gem.nameSpec
			end
		end
	end
	return { diag = diag, summary = wl.summary() }
end
