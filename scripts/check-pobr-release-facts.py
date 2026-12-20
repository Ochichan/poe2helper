"""Compare the shipped 211 level curves to the international 1.0.0.1 PoBR/RePoE facts release."""
import argparse
import hashlib
import json
from pathlib import Path
import zipfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('archive', type=Path)
args = parser.parse_args()
expected = 'b0c68e7b01216fa328fae5050e31f5b75b6c9dc442bc94f969310e7d77536c1b'
if hashlib.sha256(args.archive.read_bytes()).hexdigest() != expected:
    raise ValueError('Unexpected PoBR/RePoE facts artifact')
root = Path(__file__).resolve().parent.parent
skills = json.loads((root / 'public/data/pob2/1_0/poe2-gems.json').read_text())['activeSkills']
modeled = [skill for skill in skills if skill.get('damageMultiplierByLevel')]
with zipfile.ZipFile(args.archive) as pack:
    def rows(name):
        return json.loads(pack.read('facts/tables/' + name + '.json'))['rows']
    effects = {r['values']['Id']: (r['_row'], r['values']['StatSet']) for r in rows('GrantedEffects')}
    coefficients = {(r['values']['StatSet'], r['values']['GemLevel']): r['values']['BaseMultiplier'] for r in rows('GrantedEffectStatSetsPerLevel')}
    speeds = {(r['values']['GrantedEffect'], r['values']['Level']): r['values']['AttackSpeedMultiplier'] for r in rows('GrantedEffectsPerLevel')}
checks = 0
for skill in modeled:
    effect, stat_set = effects[skill['id']]
    for level in range(1, 41):
        # DAT stores a percentage adjustment to baseline 100% in hundredths of a percent.
        if 100 + coefficients[stat_set, level] / 100 != skill['damageMultiplierByLevel'][str(level)]:
            raise ValueError(f"Different coefficient on {skill['id']} level {level}")
        if speeds[effect, level] != skill['attackSpeedModifierPct']:
            raise ValueError(f"Different speed on {skill['id']} level {level}")
        checks += 1
if checks != 8440:
    raise ValueError(f'Unexpected coverage count {checks}')
print(json.dumps({'sha256': expected, 'effects': len(modeled), 'levels': checks, 'coefficientMismatches': 0, 'speedMismatches': 0}))
