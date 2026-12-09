-- Dev only. Lists what PoB2's databases offer so fixture specs can name real things.
function wl.methods.devExplore(args)
	local b = wl.build()
	local out = {}
	if args.what == "classes" then
		for id, c in pairs(b.spec.tree.classes) do
			local asc = {}
			for aid, a in pairs(c.classes or {}) do
				asc[#asc + 1] = { id = aid, name = a.name }
			end
			out[#out + 1] = { id = id, name = c.name, asc = asc }
		end
	elseif args.what == "gems" then
		for id, g in pairs(b.data.gems) do
			local ge = g.grantedEffect
			out[#out + 1] = {
				name = g.name,
				support = ge.support and true or false,
				tags = g.tagString,
				natMax = g.naturalMaxLevel,
				req = g.reqStr .. "/" .. g.reqDex .. "/" .. g.reqInt,
				minion = ge.minionList and true or nil,
			}
		end
		table.sort(out, function(a, b) return a.name < b.name end)
	elseif args.what == "rares" then
		for name, it in pairs(main.rareDB.list) do
			out[#out + 1] = { name = name, type = it.type, base = it.baseName }
		end
		table.sort(out, function(a, b) return a.name < b.name end)
	elseif args.what == "uniques" then
		for name, it in pairs(main.uniqueDB.list) do
			if not args.type or it.type == args.type then
				out[#out + 1] = { name = name, type = it.type, base = it.baseName }
			end
		end
		table.sort(out, function(a, b) return a.name < b.name end)
	elseif args.what == "slots" then
		for _, s in ipairs(b.itemsTab.orderedSlots) do
			out[#out + 1] = s.slotName
		end
	end
	return out
end
