"""Compare native PoB bases against ggpk-explorer's release export for all hand equipment."""
import argparse
from collections import Counter, defaultdict
import json
import os
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
for option in ('source', 'generated', 'pob-data'):
    parser.add_argument('--' + option, type=Path, required=True)
args = parser.parse_args()
base_files = sorted((args.generated / 'src/Data/Bases').glob('*.lua'))
env = dict(os.environ, LUA_PATH=str(args.source.resolve() / 'runtime/lua/?.lua') + ';;')
lua = '''
local bases = {}
for i = 1, #arg do dofile(arg[i])(bases) end
print(require("dkjson").encode(bases))
os.exit()
'''
native = json.loads(subprocess.check_output(['luajit', '-e', lua, os.devnull, *base_files], env=env))
by_name = defaultdict(list)
for base in native.values():
    by_name[base['name']].append(base)

# The flat exporter labels three same-name Shrine Sceptres with their aura.
# Check the metadata ID and compare the grant text to the matching native item.
shrine_variants = {
    'Shrine Sceptre (Purity of Fire)': 'FourSceptre6a',
    'Shrine Sceptre (Purity of Cold)': 'FourSceptre6b',
    'Shrine Sceptre (Purity of Lighting)': 'FourSceptre6c',
}
numeric = ('PhysicalMin', 'PhysicalMax', 'AttackRateBase', 'CritChanceBase', 'Range')
totals = Counter()
for file in sorted((args.pob_data / 'Bases').glob('*.min.json')):
    for name, base in json.loads(file.read_text()).items():
        if 'weapon' not in base and base['type'] not in {'Wand', 'Staff', 'Sceptre', 'Quiver', 'Shield', 'Focus'}:
            continue
        candidates = by_name[name]
        if name in shrine_variants:
            candidates = [native['Metadata/Items/Weapons/OneHandWeapons/Sceptres/' + shrine_variants[name]]]
            if candidates[0].get('implicit') != base.get('implicit'):
                raise ValueError(f'Grant mismatch: {name}')
        def matches(item):
            return base['type'] == item['type'] and base.get('socketLimit') == item.get('socketLimit') and all(
                base.get('weapon', {}).get(key) == item.get('weapon', {}).get(key) for key in numeric
            )
        if not any(matches(item) for item in candidates):
            raise ValueError(f'Base name, weapon stats or socket count differ: {name}')
        totals[base['type']] += 1
print(json.dumps({'matched': sum(totals.values()), 'families': dict(sorted(totals.items()))}, sort_keys=True))
