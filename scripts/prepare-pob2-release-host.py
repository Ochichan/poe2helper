"""Assemble a headless 1.0 calculation rehearsal from a PoB checkout and local exports.

Input source directories are read-only. Output includes the pinned PoB implementation,
locally regenerated data and reviewed per-effect rules. This produces a testing host,
not a replacement for the installed 0.5 engine.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import struct
import tempfile

HERE = Path(__file__).resolve().parent


def lua_string(s):
    return '"' + re.sub(r'[\x00-\x1f\\"]', lambda m: '\\%03d' % ord(m[0]), s) + '"'


def lua_value(value):
    if value is None:
        return 'nil'
    if isinstance(value, bool):
        return 'true' if value else 'false'
    if isinstance(value, str):
        return lua_string(value)
    if isinstance(value, (int, float)):
        if not math.isfinite(value):
            raise ValueError("Nonfinite Lua value")
        return str(value)
    if isinstance(value, list):
        return '{' + ','.join(lua_value(item) for item in value) + '}'
    fields = []
    for key, item in value.items():
        # pob-data encodes mixed Lua tables as JSON objects with decimal index keys.
        k = key if re.fullmatch(r'0|[1-9][0-9]*', key) else lua_string(key)
        fields.append(f'[{k}]={lua_value(item)}')
    return '{' + ','.join(fields) + '}'


def active_types(table):
    count, = struct.unpack_from('<I', table)
    base = table.index(b'\xbb' * 8, 4)
    size, rem = divmod(base - 4, count)
    if count != 320 or size != 24 or rem:
        raise ValueError('Unexpected 1.0.0.1 ActiveSkillType row layout')
    names = {}
    for i in range(count):
        start = base + struct.unpack_from('<Q', table, 4 + i * size)[0]
        end = start
        while end + 2 <= len(table) and table[end:end + 2] != b'\0\0':
            end += 2
        if end + 2 > len(table):
            raise ValueError('Unterminated ActiveSkillType ID')
        name = table[start:end].decode('utf-16le')
        if not name or name in names:
            raise ValueError(f'Invalid ActiveSkillType ID {name!r}')
        names[name] = i + 1
    return names


def build(args, stage):
    for name, expected in {
        'src/Data/Global.lua': 'bf094f459ca595dc444f38fccc9a8905155b246f60857559554f072f3cd47592',
        'src/Modules/Data.lua': 'a171c0d23311dd73dbf52a50f26042f7b437c30587afdf4065baed793984decb',
        'src/Modules/CalcSetup.lua': '94be2416991ab63502e9f34da606521971e0e939077206e2f835f758ec4c98b3',
    }.items():
        if hashlib.sha256((args.source / name).read_bytes()).hexdigest() != expected:
            raise ValueError(f'Unexpected PoB source revision: {name}')
    for directory in ['src', 'runtime/lua']:
        base = args.source / directory
        for path in base.rglob('*'):
            relative = path.relative_to(args.source)
            if 'Export' in relative.parts or path.is_symlink() or path.suffix.lower() not in {'.lua', '.txt', '.csv', '.json'}:
                continue
            if path.is_file():
                out = stage / relative
                out.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, out)
    shutil.copyfile(args.source / 'LICENSE.md', stage / 'LICENSE.md')
    data = stage / 'src/Data'
    generated = args.generated / 'src/Data'
    if len(list((generated / 'Bases').glob('*.lua'))) != 28:
        raise ValueError('Run the native exporter with --raw-files to include release equipment')
    shutil.copytree(generated, data, dirs_exist_ok=True)
    # Only direct data tables use this conversion. Minions and spectres have
    # handwritten callbacks in the PoB sources and need their own numerical validation.
    for path in sorted(args.pob_data.rglob('*.min.json')):
        logical = path.relative_to(args.pob_data).as_posix().removesuffix('.min.json')
        if (generated / (logical + '.lua')).is_file() or logical.startswith(('Bases/', 'Skills/')) or logical in {'Gems', 'Minions', 'Spectres', 'WorldAreas'}:
            continue
        out = data / (logical + '.lua')
        if not (logical.startswith('StatDescriptions/') or logical == 'Misc' or
                (out.is_file() and re.search(r'^return\s*\{', out.read_text(), re.M))):
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text('return ' + lua_value(json.loads(path.read_text())) + '\n')
    supplement = data / 'LocalMiscSupplement.lua'
    if not supplement.is_file():
        raise ValueError('Run the native exporter with actor files for the release constants')
    misc_file = data / 'Misc.lua'
    returned = misc_file.read_text().removeprefix('return ')
    misc_file.write_text('local data = ' + returned + '\nfor k, v in pairs(LoadModule("Data/LocalMiscSupplement")) do data[k] = v end\nreturn data\n')
    # Traps now share a limit defined in GameConstants rather than Character.ot.
    misc = json.loads((args.pob_data / 'Misc.min.json').read_text())
    if misc['gameConstants'].get('TrapBaseLimit') != 5 or 'base_number_of_traps_allowed' in misc['characterConstants']:
        raise ValueError('Unexpected trap limit data for 1.0.0.1')
    setup = stage / 'src/Modules/CalcSetup.lua'
    code = setup.read_text()
    old_limit = 'data.characterConstants["base_number_of_traps_allowed"]'
    if code.count(old_limit) != 1:
        raise ValueError('Cannot locate upstream base trap limit')
    mine = 'modDB:NewMod("ActiveMineLimit", "BASE", data.characterConstants["base_number_of_remote_mines_allowed"], "Base")'
    if code.count(mine) != 1 or 'base_number_of_remote_mines_allowed' in misc['characterConstants']:
        raise ValueError('Unexpected base remote mine modifier')
    # There is no character-wide remote mine limit modifier in the release template.
    setup.write_text(code.replace(old_limit, 'data.gameConstants["TrapBaseLimit"]').replace(mine, ''))
    global_file = data / 'Global.lua'
    source = global_file.read_text()
    old = re.search(r'^SkillType = \{.*?^\}', source, re.M | re.S)
    if not old:
        raise ValueError('Cannot locate upstream active skill types')
    types = active_types((args.tables / 'activeskilltype.datc64').read_bytes())
    trap_bit = '0x0000000080000000'
    # The upstream weapon-type field reserves bit 31 between Talisman and WeaponMelee.
    source = source[:old.start()] + 'SkillType = ' + lua_value(types) + source[old.end():]
    source = source.replace('ModFlag.WeaponMask = 0x0000000F5FFF0000', 'ModFlag.TrapTool = ' + trap_bit + '\nModFlag.WeaponMask = 0x0000000FDFFF0000')
    if 'ModFlag.TrapTool = ' not in source:
        raise ValueError('Unexpected upstream weapon-mask layout')
    global_file.write_text(source)
    # Old source omitted the TrapTool family and consequently rejected native trap equipment.
    modules = stage / 'src/Modules/Data.lua'
    code = modules.read_text()
    if 'itemBases["' not in (data / 'Bases/traptool.lua').read_text():
        raise ValueError('No weapon bases were generated for TrapTool')
    class_line = '["Crossbow"] = { oneHand = false, melee = false, flag = "Crossbow" },'
    if code.count(class_line) != 1 or code.count('\n\t"crossbow",') != 1:
        raise ValueError('Unexpected upstream ranged-weapon registry')
    code = code.replace(class_line, class_line + '\n\t["TrapTool"] = { oneHand = false, melee = false, flag = "TrapTool", label = "Trap" },')
    code = code.replace('\n\t"crossbow",', '\n\t"crossbow",\n\t"traptool",')
    vaal = "local loc, _ = gemId:find('Vaal')\n\tif loc then"
    hook = 'for skillId, grantedEffect in pairs(data.skills) do'
    if code.count(vaal) != 1 or code.count(hook) != 1:
        raise ValueError('Unrecognised gem-loader revision')
    # Vaal can occur in a primary skill name. A secondary effect ID is required
    # by the reverse index, and an unrelated Vaal-named skill has no such key.
    code = code.replace(vaal, "if gem.vaalGem and gem.secondaryGrantedEffectId then")
    context = '{ treeVersion = "1_0", gameVersion = "1.0.0.1", makeSkillMod = makeSkillMod }'
    release_hooks = []
    for name, fixture in [('LocalReleaseMechanics', 'pob2-release-mechanics.lua'),
                          ('LocalAncillaryStatSets', 'pob2-release-ancillary-statsets.lua')]:
        shutil.copyfile(HERE / 'fixtures' / fixture, data / (name + '.lua'))
        release_hooks.append(f'LoadModule("Data/{name}").apply(data, {context})')
    modules.write_text(code.replace(hook, '\n'.join([*release_hooks, hook])))
    print(f'Restored {len(types)} current skill types and release skill/gear data')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ['source', 'generated', 'tables', 'pob-data', 'output']:
        parser.add_argument('--' + key, type=lambda p: Path(p).resolve(), required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error('Choose a new output directory')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent) as tmp:
        destination = Path(tmp) / 'engine'
        build(args, destination)
        destination.rename(args.output)
