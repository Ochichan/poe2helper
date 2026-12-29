-- Core wl methods: build lifecycle, outputs, main skill, config options, export.

local json = wl.json
local null = json.null
local M = wl.methods
wl.nullArgs.setConfig = true

local function plain(s)
	s = string.gsub(s, "%^x%x%x%x%x%x%x", "")
	return (string.gsub(s, "%^%d", ""))
end
wl.plain = plain

local function num(v)
	if v ~= v or v == math.huge or v == -math.huge then
		return null
	end
	return v
end

local function scalar(v)
	local t = type(v)
	if t == "number" then
		return num(v)
	elseif t == "boolean" then
		return v
	elseif t == "string" then
		if #v <= 200 then
			return plain(v)
		end
	end
	return nil
end
wl.scalar = scalar

local function jsonval(v)
	local s = scalar(v)
	if s == nil then
		return null
	end
	return s
end
wl.jsonval = jsonval

local OBJECT = { __jsontype = "object" }

local function scalar_fields(tbl)
	local out = setmetatable({}, OBJECT)
	if type(tbl) ~= "table" then
		return out
	end
	for k, v in pairs(tbl) do
		if type(k) == "string" then
			local s = scalar(v)
			if s ~= nil then
				out[k] = s
			end
		end
	end
	return out
end

local function count(tbl)
	local n = 0
	for _ in pairs(tbl) do
		n = n + 1
	end
	return n
end

local function main_skill_name(b)
	local env = b.calcsTab and b.calcsTab.mainEnv
	local skill = env and env.player and env.player.mainSkill
	if skill and skill.activeEffect then
		return plain(b.calcsTab.calcs.getActiveSkillDisplayName(skill))
	end
	return null
end

local function has_build()
	local b = wl.build()
	return wl.buildLoaded and __mainObject__.main.mode == "BUILD" and b.calcsTab ~= nil and b.calcsTab.mainOutput ~= nil
end
wl.hasBuild = has_build

wl.noBuildMethods.status = true
wl.noBuildMethods.newBuild = true
wl.noBuildMethods.loadBuild = true

local function gem_support_flag(g)
	local effect = g.grantedEffect or (g.gemData and g.gemData.grantedEffect)
	return effect ~= nil and effect.support == true
end

-- Warnings: the lines PoB2 shows under the stat box, plus gems it could not resolve.
local function collect_warnings()
	local b = wl.build()
	local out, seen = {}, {}
	local function add(s)
		s = plain(tostring(s))
		if not seen[s] then
			seen[s] = true
			out[#out + 1] = s
		end
	end
	if b.controls and b.controls.warnings and b.controls.warnings.lines then
		for _, line in pairs(b.controls.warnings.lines) do
			add(line)
		end
	end
	for i, group in ipairs(b.skillsTab.socketGroupList) do
		for _, gem in ipairs(group.gemList) do
			if gem.errMsg then
				add("Socket group " .. i .. ": " .. gem.errMsg)
			end
		end
	end
	return out
end

local function summary()
	local b = wl.build()
	local spec = b.spec
	local allocated = 0
	for _, node in pairs(spec.allocNodes) do
		if node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
			allocated = allocated + 1
		end
	end
	return {
		className = spec.curClassName,
		ascendClassName = spec.curAscendClassName,
		level = b.characterLevel,
		treeVersion = spec.treeVersion,
		mainSocketGroup = b.mainSocketGroup,
		mainSkillName = main_skill_name(b),
		itemCount = count(b.itemsTab.items),
		socketGroupCount = #b.skillsTab.socketGroupList,
		allocatedNodes = allocated,
	}
end
wl.summary = summary

local function switch_to_build(name, xml)
	if GlobalCache and GlobalCache.cachedData then
		wipeGlobalCache()
	end
	wl.takePrompt()
	__mainObject__.main:SetMode("BUILD", false, name or "", xml)
	runCallback("OnFrame")
	return wl.takePrompt()
end
wl.switchToBuild = switch_to_build

local function blank_build()
	return switch_to_build("Unnamed build")
end
wl.blankBuild = blank_build
wl.collectWarnings = collect_warnings

function M.newBuild()
	wl.buildLoaded = false
	if wl.timeless then
		wl.timeless.active = nil
	end
	local err = blank_build()
	if err then
		error(err, 0)
	end
	wl.recalc()
	wl.buildLoaded = true
	return { summary = summary(), warnings = collect_warnings() }
end

local function missing_node_warning(doc, b)
	local root = doc[1]
	for _, child in ipairs(root) do
		if type(child) == "table" and child.elem == "Tree" then
			local active = tonumber(child.attrib and child.attrib.activeSpec) or 1
			local idx = 0
			for _, spec in ipairs(child) do
				if type(spec) == "table" and spec.elem == "Spec" then
					idx = idx + 1
					if idx == active then
						local missing = 0
						for id in string.gmatch(spec.attrib.nodes or "", "%d+") do
							if not b.spec.nodes[tonumber(id)] then
								missing = missing + 1
							end
						end
						if missing > 0 then
							return string.format(
								"%d passive nodes in the build do not exist in tree version %s",
								missing,
								tostring(b.spec.treeVersion)
							)
						end
					end
				end
			end
		end
	end
end

function M.loadBuild(args)
	local xml = args.xml
	if type(xml) ~= "string" or not string.find(xml, "%S") then
		error("loadBuild needs a non-empty xml string", 0)
	end
	-- Validate before touching the engine: a failed load inside PoB2 closes the build mode.
	local doc, perr = require("xml").ParseXML(xml)
	if perr then
		error("malformed build XML: " .. tostring(perr), 0)
	end
	if not doc or not doc[1] or doc[1].elem ~= "PathOfBuilding2" then
		error("malformed build XML: 'PathOfBuilding2' root element missing", 0)
	end
	-- Elements that PoB2 expands into whole tabs. Walk the parsed XML tree so self-closing forms
	-- like <Spec/> cannot slip past the cap.
	local caps = {
		Spec = { limit = 64, label = "passive tree specs" },
		ItemSet = { limit = 64, label = "item sets" },
		SkillSet = { limit = 64, label = "skill sets" },
		ConfigSet = { limit = 64, label = "config sets" },
		Item = { limit = 2000, label = "items" },
	}
	local counts = {}
	local stack = { doc[1] }
	while #stack > 0 do
		local node = stack[#stack]
		stack[#stack] = nil
		if type(node) == "table" then
			local cap = caps[node.elem]
			if cap then
				local n = (counts[node.elem] or 0) + 1
				if n > cap.limit then
					error(string.format("the build has more than %d %s, over the limit of %d", cap.limit, cap.label, cap.limit), 0)
				end
				counts[node.elem] = n
			end
			for i = 1, #node do
				if type(node[i]) == "table" then
					stack[#stack + 1] = node[i]
				end
			end
		end
	end
	wl.buildLoaded = false
	if wl.timeless then
		if args.timelessOverrides ~= nil then
			wl.timeless.active = wl.timeless.normalizeOverrides(args.timelessOverrides)
		else
			wl.timeless.active = wl.timeless.extractFromDoc(doc)
		end
	end
	local err = switch_to_build(args.name or "Unnamed build", xml)
	local b = wl.build()
	if err or __mainObject__.main.mode ~= "BUILD" or not b.calcsTab or not b.calcsTab.mainOutput then
		if wl.timeless then
			wl.timeless.active = nil
		end
		blank_build()
		error("PoB2 could not load the build: " .. tostring(err or "build mode was closed"), 0)
	end
	wl.recalc()
	wl.buildLoaded = true
	local warnings = collect_warnings()
	local missing = missing_node_warning(doc, b)
	if missing then
		warnings[#warnings + 1] = missing
	end
	return { summary = summary(), warnings = warnings }
end

function M.exportXml()
	local b = wl.build()
	if not has_build() then
		error("no build is loaded", 0)
	end
	local xml = b:SaveDB("export")
	local prompt = wl.takePrompt()
	if not xml then
		error(prompt or "PoB2 could not compose the build XML", 0)
	end
	return { xml = xml }
end

function M.status()
	local tv = {}
	for i, v in ipairs(treeVersionList) do
		tv[i] = v
	end
	return {
		pobCommit = __wl_pin_commit or "unknown",
		latestTreeVersion = latestTreeVersion,
		treeVersions = tv,
		bootMs = wl.bootMs,
		hasBuild = has_build(),
	}
end

-- Equipped mod lines the parser did not understand carry modLine.extra (the same flag
-- ItemsTab uses to colour a line red). Custom lines are checked with modLib.parseMod.
local MOD_LINE_FIELDS = { "implicitModLines", "explicitModLines", "enchantModLines", "runeModLines", "buffModLines" }

local function item_source(item)
	if item.type == "Jewel" then
		return "jewel"
	elseif item.base and item.base.flask then
		return "flask"
	elseif item.base and item.base.charm then
		return "charm"
	end
	return "item"
end

local function not_counted()
	local b = wl.build()
	local out = {}
	local tab = b.itemsTab
	local activeSet = (tab.activeItemSet and tab.activeItemSet.weaponSet)
		or (tab.activeItemSet and tab.activeItemSet.useSecondWeaponSet and 2)
		or 1
	for _, slot in ipairs(tab.orderedSlots) do
		local skip = slot.inactive
			or (slot.weaponSet ~= nil and slot.weaponSet ~= activeSet)
		local item = not skip and slot.selItemId and slot.selItemId ~= 0 and tab.items[slot.selItemId]
		if item then
			for _, field in ipairs(MOD_LINE_FIELDS) do
				for _, modLine in ipairs(item[field] or {}) do
					if modLine.extra and item:CheckModLineVariant(modLine) then
						out[#out + 1] = {
							source = item_source(item),
							slot = slot.slotName,
							itemName = plain(item.name or ""),
							line = plain(modLine.line or tostring(modLine.extra)),
						}
					end
				end
			end
		end
	end
	local cfg = b.configTab.configSets[b.configTab.activeConfigSetId]
	local function check_custom(title, text)
		for line in string.gmatch(text, "([^\n]*)\n?") do
			local stripped = StripEscapes(line):match("^%s*(.-)%s*$")
			if stripped ~= "" then
				local mods, extra = modLib.parseMod(stripped)
				if not mods or extra then
					out[#out + 1] = { source = "custom", slot = title, itemName = null, line = stripped }
				end
			end
		end
	end
	local hasBlockText = false
	for _, block in ipairs(cfg.customModsList or {}) do
		if block.enabled ~= false and block.text and #block.text > 0 then
			hasBlockText = true
			check_custom(block.title or "Default", block.text)
		end
	end
	if not hasBlockText and cfg.input.customMods and #cfg.input.customMods > 0 then
		check_custom("Custom", cfg.input.customMods)
	end
	return out
end

local function socket_groups()
	local b = wl.build()
	local out = {}
	for i, group in ipairs(b.skillsTab.socketGroupList) do
		local gems = {}
		for _, g in ipairs(group.gemList) do
			gems[#gems + 1] = {
				nameSpec = plain(g.nameSpec or ""),
				level = g.level or null,
				quality = g.quality or null,
				enabled = g.enabled ~= false,
				count = g.count or 1,
				isSupport = gem_support_flag(g),
			}
		end
		local list = group.displaySkillList
		local activeSkill = list and list[group.mainActiveSkill or 1]
		local effect = activeSkill and activeSkill.activeEffect
		local ge = effect and effect.grantedEffect
		local src = effect and effect.srcInstance
		if effect then
			display = plain(b.calcsTab.calcs.getActiveSkillDisplayName(activeSkill))
		elseif group.displayLabel then
			display = plain(group.displayLabel)
		end
		local parts = {}
		local part = null
		if ge and ge.parts and #ge.parts > 1 then
			for pi, p in ipairs(ge.parts) do
				parts[#parts + 1] = { index = pi, name = plain(p.name or "") }
			end
			part = (src and src.skillPart) or 1
		end
		local statSets = {}
		local statSet = null
		if ge and ge.statSets and #ge.statSets > 1 then
			for si, s in ipairs(ge.statSets) do
				statSets[#statSets + 1] = { index = si, label = plain(s.label or "") }
			end
			statSet = (src and src.statSet and src.statSet[ge.id]) or 1
		end
		out[#out + 1] = {
			index = i,
			label = plain(group.label or ""),
			slot = group.slot or null,
			enabled = group.enabled == true,
			includeInFullDPS = group.includeInFullDPS == true,
			count = group.groupCount or 1,
			set1 = group.set1 ~= false,
			set2 = group.set2 ~= false,
			set3 = group.set3 == true,
			mainActiveSkill = group.mainActiveSkill or 1,
			part = part,
			parts = parts,
			statSet = statSet,
			statSets = statSets,
			gems = gems,
			displaySkillName = display,
		}
	end
	return out
end

local function full_dps(output)
	local skills = output.SkillDPS
	if type(skills) ~= "table" or #skills == 0 then
		return null
	end
	local list = {}
	for _, s in ipairs(skills) do
		list[#list + 1] = scalar_fields(s)
	end
	return {
		combinedDPS = num(output.FullDPS or 0),
		dotDPS = num(output.FullDotDPS or 0),
		skills = list,
	}
end

local function passive_ownership(spec)
	local modes = setmetatable({}, OBJECT)
	for id, node in pairs(spec.allocNodes) do
		modes[tostring(id)] = node.allocMode or 0
	end
	return modes
end

function M.outputs()
	if not has_build() then
		error("no build is loaded", 0)
	end
	local b = wl.build()
	local output = b.calcsTab.mainOutput
	local env = b.calcsTab.mainEnv
	local result = {
		player = scalar_fields(output),
		pactVersion = wl.pact.capability,
		weaponSet = env.weaponSet,
		passiveOwnership = passive_ownership(b.spec),
		minion = output.Minion and scalar_fields(output.Minion) or null,
		mainSkill = {
			socketGroup = b.mainSocketGroup,
			name = main_skill_name(b),
			isMinion = env.player.mainSkill ~= nil and env.player.mainSkill.minion ~= nil,
			skillId = env.player.mainSkill and env.player.mainSkill.activeEffect and env.player.mainSkill.activeEffect.grantedEffect.id or null,
		},
		socketGroups = socket_groups(),
		fullDps = full_dps(output),
		calcMode = b.calcsTab.input.misc_buffMode,
		warnings = collect_warnings(),
		notCounted = not_counted(),
	}
	local pact = wl.pactOutput()
	if pact then
		result.pact = pact
	end
	if b.spec and b.spec._wlTimelessApplied then
		result.timelessConquered = b.spec._wlTimelessApplied
	end
	return result
end

local function group_at(index)
	local b = wl.build()
	local group = type(index) == "number" and b.skillsTab.socketGroupList[index]
	if not group then
		error("socketGroup " .. tostring(index) .. " does not exist", 0)
	end
	return group
end

local function main_skill_info()
	local b = wl.build()
	return { socketGroup = b.mainSocketGroup, name = main_skill_name(b) }
end

function M.setMainSkill(args)
	local b = wl.build()
	local group = group_at(args.socketGroup)
	local prevGroup = b.mainSocketGroup
	local prevActive = group.mainActiveSkill
	local function rollback()
		b.mainSocketGroup = prevGroup
		group.mainActiveSkill = prevActive
		b.modFlag = true
		pcall(wl.recalc)
	end
	b.mainSocketGroup = args.socketGroup
	if args.activeSkill ~= nil then
		if type(args.activeSkill) ~= "number" or args.activeSkill ~= math.floor(args.activeSkill) then
			rollback()
			error("activeSkill " .. tostring(args.activeSkill) .. " must be an integer", 0)
		end
		group.mainActiveSkill = args.activeSkill
	end
	b.modFlag = true
	local ok1, err1 = pcall(wl.recalc)
	if not ok1 then
		rollback()
		error(err1, 0)
	end
	local list = group.displaySkillList or {}
	if args.activeSkill ~= nil and not list[args.activeSkill] then
		rollback()
		error("activeSkill " .. tostring(args.activeSkill) .. " does not exist in socket group " .. args.socketGroup, 0)
	end
	if args.statSet ~= nil or args.part ~= nil then
		local active = list[group.mainActiveSkill or 1]
		local effect = active and active.activeEffect
		local ge = effect and effect.grantedEffect
		local statSets = ge and ge.statSets
		local parts = ge and ge.parts
		local src = effect and effect.srcInstance
		if args.statSet ~= nil then
			if not effect or not ge or not statSets or not src or type(args.statSet) ~= "number" or args.statSet ~= math.floor(args.statSet) or not statSets[args.statSet] then
				rollback()
				error("statSet " .. tostring(args.statSet) .. " does not exist for the main skill", 0)
			end
		end
		if args.part ~= nil then
			local count = parts and #parts or 0
			if not effect or not ge or not src or type(args.part) ~= "number" or args.part ~= math.floor(args.part) or args.part < 1 or args.part > count or count < 2 then
				rollback()
				error("part " .. tostring(args.part) .. " does not exist for the main skill", 0)
			end
		end
		local prevStatSet = src.statSet
		local prevVal = prevStatSet and prevStatSet[ge.id]
		local prevPart = src.skillPart
		if args.statSet ~= nil then
			-- Same write the sidebar statSet dropdown performs.
			src.statSet = src.statSet or {}
			src.statSet[ge.id] = args.statSet
		end
		if args.part ~= nil then
			src.skillPart = args.part
		end
		b.modFlag = true
		local ok2, err2 = pcall(wl.recalc)
		if not ok2 then
			if prevStatSet == nil then
				src.statSet = nil
			else
				prevStatSet[ge.id] = prevVal
			end
			src.skillPart = prevPart
			rollback()
			error(err2, 0)
		end
	end
	return main_skill_info()
end

function M.setFullDps(args)
	local group = group_at(args.socketGroup)
	if args.count ~= nil then
		if type(args.count) ~= "number" or args.count ~= args.count or args.count == math.huge or args.count == -math.huge or args.count < 1 then
			error("count must be a finite number of at least 1", 0)
		end
		group.groupCount = args.count
	end
	group.includeInFullDPS = args.include == true
	wl.build().modFlag = true
	wl.recalc()
	return { socketGroup = args.socketGroup, includeInFullDPS = group.includeInFullDPS, count = group.groupCount or 1 }
end

local CALC_MODES = { UNBUFFED = true, BUFFED = true, COMBAT = true, EFFECTIVE = true }

-- The mode only changes the Calcs tab output (calcsTab.calcsOutput). PoB2 always computes
-- the main output, and so outputs(), in EFFECTIVE mode.
function M.setCalcMode(args)
	if not CALC_MODES[args.mode] then
		error("mode must be one of UNBUFFED, BUFFED, COMBAT, EFFECTIVE", 0)
	end
	local b = wl.build()
	b.calcsTab.input.misc_buffMode = args.mode
	b.modFlag = true
	wl.recalc()
	return { mode = args.mode }
end

local config_vars
local function var_table()
	if not config_vars then
		config_vars = {}
		for _, varData in ipairs(require("Modules.ConfigOptions")) do
			if varData.var then
				config_vars[varData.var] = varData
			end
		end
	end
	return config_vars
end

local NUMERIC = { count = true, integer = true, countAllowZero = true, float = true }

-- Evaluates PoB2's own gating (the control.shown closures built by ConfigTab).
local function with_all_sections_open(configTab, showAll, fn)
	local saved = {}
	for _, section in ipairs(configTab.sectionList) do
		saved[#saved + 1] = { section = section, was = section.collapsed }
		section.collapsed = false
	end
	local toggle = configTab.toggleConfigs
	configTab.toggleConfigs = showAll == true
	local ok, err = pcall(fn)
	configTab.toggleConfigs = toggle
	for _, entry in ipairs(saved) do
		entry.section.collapsed = entry.was
	end
	if not ok then
		error(err, 0)
	end
end

function M.configOptions(args)
	if not has_build() then
		error("no build is loaded", 0)
	end
	local b = wl.build()
	local configTab = b.configTab
	local input = configTab.configSets[configTab.activeConfigSetId].input
	local out = {}
	with_all_sections_open(configTab, args.showAll, function()
		local section = ""
		for _, varData in ipairs(require("Modules.ConfigOptions")) do
			if varData.section then
				section = plain(varData.section)
			elseif varData.var then
				local control = configTab.varControls[varData.var]
				local shown = false
				if control and control.shown then
					local ok, res = pcall(type(control.shown) == "function" and control.shown or function()
						return control.shown
					end)
					shown = ok and res and true or false
				end
				local cur = input[varData.var]
				local default = configTab:GetDefaultState(varData.var, type(cur))
				local list = null
				if varData.type == "list" and varData.list then
					list = {}
					for _, entry in ipairs(varData.list) do
						list[#list + 1] = { val = scalar(entry.val), label = plain(tostring(entry.label)) }
					end
				end
				out[#out + 1] = {
					section = section,
					var = varData.var,
					type = varData.type,
					label = plain(varData.label or varData.var),
					tooltip = type(varData.tooltip) == "string" and plain(varData.tooltip) or null,
					list = list,
					value = jsonval(cur),
					default = jsonval(default),
					shown = shown,
				}
			end
		end
	end)
	return out
end

local function coerce(varData, v)
	local t = varData.type
	if t == "check" then
		if type(v) ~= "boolean" then
			error(varData.var .. " expects true or false", 0)
		end
		return v
	elseif NUMERIC[t] then
		local n = tonumber(v)
		if not n or n ~= n or n == math.huge or n == -math.huge then
			error(varData.var .. " expects a finite number", 0)
		end
		return n
	elseif t == "list" then
		for _, entry in ipairs(varData.list or {}) do
			if entry.val == v or tostring(entry.val) == tostring(v) then
				return entry.val
			end
		end
		error(varData.var .. " has no list value " .. tostring(v), 0)
	elseif t == "text" then
		return tostring(v)
	end
	error(varData.var .. " has an unsupported type " .. tostring(t), 0)
end

function M.setConfig(args)
	local values = args.values
	if type(values) ~= "table" then
		error("setConfig needs a values object", 0)
	end
	local vars = var_table()
	local b = wl.build()
	local configTab = b.configTab
	local input = configTab.configSets[configTab.activeConfigSetId].input
	-- Validate everything first so a bad entry changes nothing.
	local plan = {}
	local customText
	for var, v in pairs(values) do
		local varData = vars[var]
		if var == "customMods" then
			-- Not a ConfigOptions entry: PoB2 keeps custom modifier text in customModsList blocks.
			if v ~= null and type(v) ~= "string" then
				error("customMods expects a string or null", 0)
			end
			customText = v == null and "" or v
		elseif not varData then
			error("unknown config option: " .. tostring(var), 0)
		elseif var == "wlCurrentMana" and v ~= null then
			local n = tonumber(v)
			if not n or n ~= n or n == math.huge or n == -math.huge or n < 0 then
				error("wlCurrentMana expects a finite non-negative number", 0)
			end
		end
		if var == "customMods" then
			-- handled below
		elseif v == null then
			plan[var] = { clear = true }
		else
			plan[var] = { value = coerce(varData, v) }
		end
	end
	local changed = 0
	if customText ~= nil then
		local cfg = configTab.configSets[configTab.activeConfigSetId]
		local old = cfg.customModsList and cfg.customModsList[1] and cfg.customModsList[1].text or ""
		if old ~= customText then
			changed = changed + 1
		end
		cfg.customModsList = { { title = "Default", enabled = true, text = customText } }
		configTab:UpdateCustomModsControls()
	end
	for var, step in pairs(plan) do
		local old = input[var]
		if step.clear then
			if old ~= nil then
				changed = changed + 1
			end
			input[var] = nil
		else
			if old ~= step.value then
				changed = changed + 1
			end
			input[var] = step.value
		end
	end
	configTab:UpdateControls()
	configTab:BuildModList()
	b.modFlag = true
	wl.recalc()
	return { changed = changed }
end

-- Sandbox self-check. The Rust host calls this in its own test and compares the globals.
function M._sandboxProbe()
	local function fails(f, ...)
		local ok, res = pcall(f, ...)
		return not ok or res == nil or res == false
	end
	local globals = {}
	for k in pairs(_G) do
		globals[#globals + 1] = tostring(k)
	end
	table.sort(globals)
	return {
		ffiUnavailable = fails(require, "ffi"),
		ioPopenNil = io.popen == nil,
		osExecuteNil = os.execute == nil,
		osRemoveNil = os.remove == nil,
		packageLoadlibNil = package.loadlib == nil,
		stringDumpNil = string.dump == nil,
		debugSethookNil = debug.sethook == nil,
		bytecodeChunkRejected = (function()
			if loadstring("\27Lua") ~= nil or load("\27Lua") ~= nil then
				return false
			end
			if loadstring("\239\187\191\27Lua") ~= nil or load("\239\187\191\27Lua") ~= nil then
				return false
			end
			local chunks = { "\239\187", "\191\27Lua" }
			local idx = 0
			return load(function()
				idx = idx + 1
				return chunks[idx]
			end) == nil
		end)(),
		etcHostsNil = io.open("/etc/hosts", "r") == nil,
		writeOpenNil = io.open("x.txt", "w") == nil,
		cpathEmpty = package.cpath == "",
		moduleNil = rawget(_G, "module") == nil and package.seeall == nil,
		fenvNil = rawget(_G, "getfenv") == nil and rawget(_G, "setfenv") == nil,
		newproxyNil = rawget(_G, "newproxy") == nil,
		jitOnInert = (function()
			local before = jit.status and jit.status()
			jit.on()
			return (jit.status and jit.status()) == before
		end)(),
		loadedIsTrimmed = package.loaded.os == os and package.loaded.io == io and package.loaded.jit == jit and package.loaded.ffi == nil and package.loaded.debug == nil,
		globals = globals,
	}
end
