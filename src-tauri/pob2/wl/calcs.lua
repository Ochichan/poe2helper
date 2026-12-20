-- Calcs sheet methods: the Calcs tab layout, per-cell breakdowns, the Calcs skill picker and the
-- sidebar stat breakdown. Visibility and number formatting come from PoB2's own code.

local json = wl.json
local null = json.null
local M = wl.methods

local COLOUR_DIGITS = {
	["0"] = "#000000",
	["1"] = "#FF0000",
	["2"] = "#00FF00",
	["3"] = "#0000FF",
	["4"] = "#FFFF00",
	["5"] = "#FF00FF",
	["6"] = "#00FFFF",
	["7"] = "#FFFFFF",
	["8"] = "#C0C0C0",
	["9"] = "#808080",
}

local MAX_MODS = 200
local OBJECT = { __jsontype = "object" }

local function plain(s)
	s = string.gsub(s, "%^x%x%x%x%x%x%x", "")
	return (string.gsub(s, "%^%d", ""))
end

local function finite(v)
	return v == v and v ~= math.huge and v ~= -math.huge
end

local function text_of(v)
	local t = type(v)
	if t == "string" then
		return plain(v)
	elseif t == "number" then
		if not finite(v) then
			return ""
		end
		return tostring(v)
	end
	return ""
end

local function hex_colour(code)
	if type(code) ~= "string" then
		return "#FFFFFF"
	end
	local hex = code:match("^%^x(%x%x%x%x%x%x)")
	if hex then
		return "#" .. string.upper(hex)
	end
	return COLOUR_DIGITS[code:match("^%^(%d)") or ""] or "#FFFFFF"
end

local function require_build()
	local b = wl.build()
	if not b or not b.calcsTab or not b.calcsTab.calcsEnv or not b.calcsTab.mainEnv then
		error("no build is loaded", 0)
	end
	return b, b.calcsTab
end

local function calcs_actor(calcsTab)
	local env = calcsTab.calcsEnv
	return calcsTab.input.showMinion and env.minion or env.player
end

-- Returns the section, subsection, row and cell tables an id such as "HitDamage/1/2/3" names.
local function resolve_cell(calcsTab, id)
	local sid, si, ri, ci = string.match(id, "^([^/]+)/(%d+)/(%d+)/(%d+)$")
	if not sid then
		error("breakdown id '" .. id .. "' is not of the form <section>/<subsection>/<row>/<cell>", 0)
	end
	for _, section in ipairs(calcsTab.sectionList) do
		if section.id == sid then
			local sub = section.subSection[tonumber(si)]
			local row = sub and sub.data[tonumber(ri)]
			local cell = row and row[tonumber(ci)]
			if not cell then
				error("breakdown id '" .. id .. "' does not match a cell", 0)
			end
			return section, sub, row, cell
		end
	end
	error("breakdown id '" .. id .. "' names an unknown section", 0)
end

local function table_cell(row, key)
	return text_of(row[key])
end

local function mod_entry(row)
	local mod = row.mod or {}
	local value = row.value
	local vt = type(value)
	if vt == "number" then
		if not finite(value) then
			value = null
		end
	elseif vt == "boolean" then
		-- booleans pass through as they are
	elseif vt == "string" then
		value = plain(value)
	else
		value = null
	end
	local source = text_of(row.source)
	local source_name = text_of(row.sourceName)
	if source_name == "" and type(mod.source) == "string" then
		source_name = plain(mod.source:match("^[^:]*:(.*)$") or "")
	end
	local node_id = type(mod.source) == "string" and mod.source:match("^Tree:(%d+)")
	return {
		value = value,
		displayValue = text_of(row.displayValue),
		type = text_of(mod.type),
		source = source,
		sourceName = source_name,
		slot = type(mod.sourceSlot) == "string" and mod.sourceSlot or null,
		nodeId = node_id and tonumber(node_id) or null,
		name = text_of(mod.name),
		flags = text_of(row.flags),
		tags = text_of(row.tags),
	}
end

local function sort_key(entry)
	local v = entry.value
	if type(v) == "number" then
		return math.abs(v)
	end
	return 0
end

local function read_breakdown(control, label)
	local lines, tables, mods = {}, {}, {}
	for _, section in ipairs(control.sectionList or {}) do
		if section.type == "TEXT" then
			for _, line in ipairs(section.lines) do
				lines[#lines + 1] = text_of(line)
			end
		elseif section.type == "TABLE" then
			local cols = section.colList or {}
			if cols[1] and cols[1].key == "displayValue" then
				for _, row in ipairs(section.rowList) do
					local entry = mod_entry(row)
					entry.group = section.label and plain(section.label) or null
					mods[#mods + 1] = entry
				end
			else
				local columns, rows = {}, {}
				for _, col in ipairs(cols) do
					columns[#columns + 1] = { key = col.key, label = text_of(col.label) }
				end
				for _, row in ipairs(section.rowList) do
					local out = setmetatable({}, OBJECT)
					for _, col in ipairs(cols) do
						out[col.key] = table_cell(row, col.key)
					end
					rows[#rows + 1] = out
				end
				tables[#tables + 1] = {
					label = section.label and plain(section.label) or null,
					footer = section.footer and plain(section.footer) or null,
					columns = columns,
					rows = rows,
				}
			end
		end
	end
	for i, m in ipairs(mods) do
		m.order = i
	end
	table.sort(mods, function(a, b)
		local ka, kb = sort_key(a), sort_key(b)
		if ka ~= kb then
			return ka > kb
		end
		return a.order < b.order
	end)
	for i = #mods, MAX_MODS + 1, -1 do
		mods[i] = nil
	end
	for _, m in ipairs(mods) do
		m.order = nil
	end
	return { label = label, lines = lines, tables = tables, mods = mods }
end

local function build_breakdown(control, displayData, pinned, actorName)
	control:SetBreakdownData()
	control:SetBreakdownData(displayData, pinned, actorName)
	return control.sectionList ~= nil and control.shown == true and #control.sectionList > 0
end

local function reset_control(control)
	control:SetBreakdownData()
	control.sectionList = nil
end

local function skill_info(calcsTab)
	local b = calcsTab.build
	local player = calcsTab.calcsEnv.player
	local main = player and player.mainSkill
	local info = { socketGroup = calcsTab.input.skill_number, name = null, part = null, statSet = null, partName = null, statSetName = null }
	if not main then
		return info
	end
	info.name = plain(calcsTab.calcs.getActiveSkillDisplayName(main))
	local effect = main.activeEffect
	if effect and effect.grantedEffect then
		local src = effect.srcInstance or {}
		local ge = effect.grantedEffect
		local setIndex = src.statSetCalcs and src.statSetCalcs[ge.id] or 1
		info.statSet = setIndex
		local set = ge.statSets and ge.statSets[setIndex]
		info.statSetName = set and set.label and plain(set.label) or null
		if ge.parts and #ge.parts > 1 then
			local part = src.skillPartCalcs or 1
			info.part = part
			info.partName = ge.parts[part] and plain(ge.parts[part].name or "") or null
		end
	end
	return info
end

function M.calcsSheet(args)
	local b, calcsTab = require_build()
	local actor = calcs_actor(calcsTab)
	local control = calcsTab.controls.breakdown

	-- PoB2 hides the rows of a collapsed subsection. Expand everything while reading so the sheet
	-- lists every row the build has, and restore the collapse flags afterwards (preserving nil).
	local saved = {}
	local was_collapsed = {}
	for _, section in ipairs(calcsTab.sectionList) do
		for _, sub in ipairs(section.subSection) do
			saved[#saved + 1] = { sub = sub, was = sub.collapsed }
			was_collapsed[sub] = sub.collapsed == true
			sub.collapsed = false
		end
	end

	local sections = {}
	local ok, err = pcall(function()
		for _, section in ipairs(calcsTab.sectionList) do
			section:UpdateSize()
			if section.enabled then
				local subs = {}
				for si, sub in ipairs(section.subSection) do
					local rows = {}
					for ri, rowData in ipairs(sub.data) do
						if rowData.enabled then
							local cells = {}
							local any = false
							for ci, colData in ipairs(rowData) do
								if colData.control then
									-- Skill pickers are served by calcsSkillOptions.
									cells = nil
									break
								end
								local text = ""
								if colData.format and calcsTab:CheckFlag(colData) then
									local good, res = pcall(formatCalcStr, colData.format, actor, colData)
									text = good and text_of(res) or ""
								end
								local breakdownId = null
								if colData[1] and calcsTab:CheckFlag(colData) then
									control.sourceData = nil
									local has = build_breakdown(control, colData, false)
									if has then
										breakdownId = section.id .. "/" .. si .. "/" .. ri .. "/" .. ci
									end
								end
								if text ~= "" or breakdownId ~= null then
									any = true
								end
								cells[#cells + 1] = { text = text, breakdownId = breakdownId }
							end
							if cells and (any or rowData.label) then
								rows[#rows + 1] = { label = rowData.label and plain(rowData.label) or "", cells = cells }
							end
						end
					end
					if #rows > 0 then
						local extra = null
						if sub.data.extra then
							local good, res = pcall(formatCalcStr, sub.data.extra, actor, nil)
							extra = good and text_of(res) or null
						end
						subs[#subs + 1] = {
							label = plain(sub.label or ""),
							extra = extra,
							collapsed = was_collapsed[sub] == true,
							rows = rows,
						}
					end
				end
				if #subs > 0 then
					sections[#sections + 1] = {
						id = section.id,
						group = section.group,
						label = subs[1].label,
						color = hex_colour(section.colour),
						collapsed = was_collapsed[section.subSection[1]] == true,
						subSections = subs,
					}
				end
			end
		end
	end)
	reset_control(control)
	for _, entry in ipairs(saved) do
		entry.sub.collapsed = entry.was
	end
	for _, section in ipairs(calcsTab.sectionList) do
		section:UpdateSize()
	end
	if not ok then
		error(err, 0)
	end

	return {
		buffMode = calcsTab.input.misc_buffMode,
		showMinion = calcsTab.input.showMinion == true,
		skill = skill_info(calcsTab),
		sections = sections,
	}
end

function M.calcsBreakdown(args)
	local b, calcsTab = require_build()
	if type(args.id) ~= "string" or args.id == "" then
		error("calcsBreakdown needs an id string such as 'HitDamage/1/2/3'", 0)
	end
	local section, sub, row, cell = resolve_cell(calcsTab, args.id)
	local control = calcsTab.controls.breakdown
	local label = row.label and plain(row.label) or ""
	if label == "" and type(cell.format) == "string" then
		label = plain(cell.format)
	end
	local result
	local ok, err = pcall(function()
		if not build_breakdown(control, cell, false) then
			result = { label = label, lines = {}, tables = {}, mods = {} }
		else
			result = read_breakdown(control, label)
		end
	end)
	reset_control(control)
	if not ok then
		error(err, 0)
	end
	return result
end

function M.statBreakdown(args)
	local b, calcsTab = require_build()
	if type(args.stat) ~= "string" or args.stat == "" then
		error("statBreakdown needs a stat string such as 'Life'", 0)
	end
	local stat = args.stat
	local actor = "player"
	if args.actor == "minion" then
		if not (calcsTab.mainEnv and calcsTab.mainEnv.minion) then
			return { found = false }
		end
		actor = "minion"
	end
	local actorEnv = calcsTab.mainEnv and calcsTab.mainEnv[actor]
	local skillFlags = actorEnv
		and actorEnv.mainSkill
		and actorEnv.mainSkill.activeEffect
		and actorEnv.mainSkill.activeEffect.statSet
		and actorEnv.mainSkill.activeEffect.statSet.skillFlags
	local output = actorEnv and actorEnv.output
	local function matches_entry(s)
		if s.flag and not (skillFlags and skillFlags[s.flag]) then
			return false
		end
		if s.condFunc then
			if not output then
				return false
			end
			local val = output[s.stat]
			if val == nil then
				return false
			end
			local okCond, passed = pcall(s.condFunc, val, output)
			if not (okCond and passed) then
				return false
			end
		end
		return true
	end
	local function find_stat(list)
		local fallback
		for _, s in ipairs(list or {}) do
			if s.stat == stat and not s.childStat then
				if matches_entry(s) then
					return s
				end
				if not fallback then
					fallback = s
				end
			end
		end
		return fallback
	end
	local statList = actor == "minion" and (b.minionDisplayStats or b.displayStats) or b.displayStats
	local statData = find_stat(statList)
	if not statData and actor == "minion" then
		statData = find_stat(b.displayStats)
	end
	local key = statData and b:GetStatBreakdownKey(statData, actor) or stat
	local modNames = statData and statData.modNames
	if actor == "minion" and stat == "Speed" and (not modNames or #modNames == 0) then
		modNames = { "Speed" }
	end
	local ignored
	if statData and statData.ignoredSections then
		ignored = {}
		for _, name in ipairs(statData.ignoredSections) do
			ignored[name] = true
		end
	end
	local control = b.controls.breakdown
	local result = { found = false }
	local ok, err = pcall(function()
		local display = b:GetSidebarBreakdown(key, modNames, ignored, actor)
		if build_breakdown(control, display, false, actor) then
			result = read_breakdown(control, statData and plain(statData.label or stat) or stat)
			result.found = true
		end
	end)
	reset_control(control)
	b.breakdownInputs = nil
	if not ok then
		error(err, 0)
	end
	return result
end

local function skill_options()
	local b, calcsTab = require_build()
	local groups = {}
	for i, g in ipairs(b.skillsTab.socketGroupList) do
		groups[#groups + 1] = { index = i, label = plain(g.displayLabel or g.label or "") }
	end
	local out = {
		socketGroups = groups,
		socketGroup = calcsTab.input.skill_number,
		activeSkills = {},
		activeSkill = null,
		parts = {},
		part = null,
		statSets = {},
		statSet = null,
		showMinion = calcsTab.input.showMinion == true,
	}
	local group = b.skillsTab.socketGroupList[calcsTab.input.skill_number]
	if not group then
		return out
	end
	local list = group.displaySkillListCalcs or {}
	for i, skill in ipairs(list) do
		out.activeSkills[#out.activeSkills + 1] = { index = i, name = plain(calcsTab.calcs.getActiveSkillDisplayName(skill)) }
	end
	local active = group.mainActiveSkillCalcs or 1
	local skill = list[active]
	if not skill then
		return out
	end
	out.activeSkill = active
	local effect = skill.activeEffect
	if effect and effect.grantedEffect then
		local src = effect.srcInstance or {}
		local ge = effect.grantedEffect
		for i, set in ipairs(ge.statSets or {}) do
			out.statSets[#out.statSets + 1] = { index = i, label = plain(set.label or "") }
		end
		out.statSet = src.statSetCalcs and src.statSetCalcs[ge.id] or 1
		if ge.parts and #ge.parts > 1 then
			for i, part in ipairs(ge.parts) do
				out.parts[#out.parts + 1] = { index = i, name = plain(part.name or "") }
			end
			out.part = src.skillPartCalcs or 1
		end
	end
	return out
end

function M.calcsSkillOptions(args)
	return skill_options()
end

local function check_index(name, value, count)
	if type(value) ~= "number" or value ~= math.floor(value) or value < 1 or value > count then
		error(name .. " " .. tostring(value) .. " is out of range (1 to " .. count .. ")", 0)
	end
end

function M.setCalcsSkill(args)
	local b, calcsTab = require_build()
	local groupList = b.skillsTab.socketGroupList
	if args.socketGroup == nil then
		error("setCalcsSkill needs a socketGroup number (1 to " .. #groupList .. ")", 0)
	end
	check_index("socketGroup", args.socketGroup, #groupList)
	local previous = {
		skill_number = calcsTab.input.skill_number,
	}
	local group = groupList[args.socketGroup]
	previous.active = group.mainActiveSkillCalcs
	local prevSrc, prevGeId, prevStatSetTbl, prevStatSetVal, prevPart
	local hasSrcSnapshot = false
	local function rollback()
		calcsTab.input.skill_number = previous.skill_number
		group.mainActiveSkillCalcs = previous.active
		if hasSrcSnapshot then
			if prevStatSetTbl == nil then
				prevSrc.statSetCalcs = nil
			else
				prevStatSetTbl[prevGeId] = prevStatSetVal
				prevSrc.statSetCalcs = prevStatSetTbl
			end
			prevSrc.skillPartCalcs = prevPart
		end
		b.buildFlag = true
		pcall(wl.recalc)
	end

	if args.activeSkill ~= nil then
		local list = group.displaySkillListCalcs or {}
		if type(args.activeSkill) ~= "number" or args.activeSkill ~= math.floor(args.activeSkill) or not list[args.activeSkill] then
			error("activeSkill " .. tostring(args.activeSkill) .. " does not exist in socket group " .. args.socketGroup, 0)
		end
	end
	calcsTab.input.skill_number = args.socketGroup
	if args.activeSkill ~= nil then
		group.mainActiveSkillCalcs = args.activeSkill
	end
	b.buildFlag = true
	local ok1, err1 = pcall(wl.recalc)
	if not ok1 then
		rollback()
		error(err1, 0)
	end

	if args.part ~= nil or args.statSet ~= nil then
		local list = group.displaySkillListCalcs or {}
		local skill = list[group.mainActiveSkillCalcs or 1]
		local effect = skill and skill.activeEffect
		if not effect or not effect.grantedEffect or not effect.srcInstance then
			rollback()
			error("socket group " .. args.socketGroup .. " has no active skill to set a part or stat set on", 0)
		end
		local ge, src = effect.grantedEffect, effect.srcInstance
		if args.statSet ~= nil then
			local count = #(ge.statSets or {})
			if type(args.statSet) ~= "number" or args.statSet < 1 or args.statSet > count or args.statSet ~= math.floor(args.statSet) then
				rollback()
				error("statSet " .. tostring(args.statSet) .. " is out of range (1 to " .. count .. ")", 0)
			end
		end
		if args.part ~= nil then
			local count = ge.parts and #ge.parts or 0
			if type(args.part) ~= "number" or args.part < 1 or args.part > count or args.part ~= math.floor(args.part) or count < 2 then
				rollback()
				error("part " .. tostring(args.part) .. " is out of range (the skill has " .. count .. " parts)", 0)
			end
		end
		hasSrcSnapshot = true
		prevSrc, prevGeId = src, ge.id
		prevStatSetTbl = src.statSetCalcs
		prevStatSetVal = prevStatSetTbl and prevStatSetTbl[ge.id]
		prevPart = src.skillPartCalcs
		if args.statSet ~= nil then
			src.statSetCalcs = src.statSetCalcs or {}
			src.statSetCalcs[ge.id] = args.statSet
		end
		if args.part ~= nil then
			src.skillPartCalcs = args.part
		end
		b.buildFlag = true
		local ok2, err2 = pcall(wl.recalc)
		if not ok2 then
			rollback()
			error(err2, 0)
		end
	end
	return skill_options()
end
