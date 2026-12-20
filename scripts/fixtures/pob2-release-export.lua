-- Headless entry for PoB's own DAT reader and export scripts. Run with the
-- working directory set to the staging tree's src/Export, never the upstream checkout.
local source, exporter, raw, jsonData, script = unpack(arg)
package.path = source .. "/runtime/lua/?.lua;" .. package.path
local json = require("dkjson")
-- Common.lua imports these GUI libraries at startup. None of the export code
-- uses them; an attempted call must fail rather than alter the generated data.
for _, name in ipairs({"lcurl.safe", "xml", "base64", "sha1", "lua-utf8"}) do
  package.preload[name] = function()
    return setmetatable({}, {__index = function(_, key) error(name .. "." .. key .. " requires the GUI host") end})
  end
end
launch = {devMode = false}
ConPrintf = function(fmt, ...) print(string.format(fmt, ...)) end
printf = ConPrintf
dofile(source .. "/src/Modules/Common.lua")
main = {datSpecs = dofile("spec.lua")}
dofile(exporter .. "/Classes/Dat64File.lua")
main.datFileByName = setmetatable({}, {__index = function(tables, name)
  local file = io.open(raw .. "/" .. name .. ".datc64", "rb")
  if not file then return nil end
  local bytes = file:read("*a")
  file:close()
  local value = setmetatable({}, common.classes.Dat64File):Dat64File(name, bytes)
  if value.rowCount > 0 and value.specSize ~= value.rowSize then
    error(("invalid 1.0 layout for %s (%s/%s)"):format(name, value.specSize, value.rowSize))
  end
  rawset(tables, name, value)
  return value
end})
function dat(name) return assert(main.datFileByName[name:lower()], "missing table " .. name) end
-- The exporter's descriptor lookup only reads keyed stats and the parent
-- name. These files are the local 1.0 export, in PoB-data JSON form.
function PLoadModule(path)
  local rel = assert(path:match("^%.%./Data/(StatDescriptions/[%w_/%-]+)%.lua$"), path)
  local file = io.open(jsonData .. "/" .. rel .. ".min.json", "rb")
  if not file then return "missing descriptor " .. rel end
  local bytes = file:read("*a")
  file:close()
  local value, _, err = json.decode(bytes)
  assert(value, err)
  return nil, value
end
local file = assert(io.open(exporter .. "/Main.lua", "rb"))
local ui = file:read("*a")
file:close()
assert(loadstring(assert(ui:match("(GemTypes = {[^}]+})"))))()
assert(loadstring(assert(ui:match("(function processTemplateFile.-)\n\tfunction dat"))))()
if script == "bases" then
  function getFile(path)
    local f = io.open(arg[6] .. "/" .. path:lower():gsub("\\", "/"), "rb")
    if not f then return nil end
    local bytes = f:read("*a")
    f:close()
    return bytes
  end
  -- Follow the same item-template inheritance that the game uses. Counts with
  -- required level 9999 are disabled in release item data.
  local limits = {}
  function releaseSocketLimit(template)
    if not template or template == "nothing" then return nil end
    if limits[template] ~= nil then return limits[template] end
    local bytes = getFile(template .. ".it")
    if not bytes then return nil end
    local text = convertUTF16to8(bytes)
    local info = text:match('socket_info%s*=%s*"([^"]*)"')
    local limit = 0
    if info then
      for count, level in info:gmatch("(%d+):(%d+):%d+") do
        if tonumber(level) < 9999 then limit = math.max(limit, tonumber(count)) end
      end
    else
      limit = releaseSocketLimit(text:match('extends%s*"([^"]+)"')) or 0
    end
    limits[template] = limit
    return limit
  end
  dofile("bases-1.0.lua")
elseif script == "skills" then
  dofile("skills-1.0.lua")
elseif script == "miscdata" then
  -- PoB reads these two values from DefaultMonsterStats and PassiveSkills.
  -- The 1.0 schema exposes Stat1Value..Stat7Value on PassiveSkills.
  local leech = {}
  for row in dat("DefaultMonsterStats"):Rows() do
    leech[#leech + 1] = row.LeechResistance
  end
  local crit
  for row in dat("PassiveSkills"):Rows() do
    for i, stat in ipairs(row.Stats) do
      if stat.Id == "oracle_hits_eventually_crit_with_critical_strike_multiplier_+%_final_per_failed_roll" then
        local value = row["Stat" .. i .. "Value"]
        assert(crit == nil or value == crit, "conflicting Inevitable Crit values")
        crit = value
      end
    end
  end
  assert(#leech == 100 and crit ~= nil, "missing native 1.0 values")
  local out = assert(io.open("../Data/Misc.lua", "w"))
  out:write("return { monsterLeechResistanceTable = {", table.concat(leech, ","), "}, inevitableCritDamageBonusPerReroll = ", crit, " }\n")
  out:close()
else
  dofile(exporter .. "/Scripts/" .. script .. ".lua")
end
