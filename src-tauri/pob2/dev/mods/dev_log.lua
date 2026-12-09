-- Dev only. Returns the bounded print log.
function wl.methods.devLog()
	local lines = {}
	for i, l in ipairs(__wl_log) do
		lines[i] = l
	end
	return lines
end
