"""Extract localized 1.0.0.1 item names from the installed and CDN BaseItemTypes tables."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct

parser = argparse.ArgumentParser(description=__doc__)
for name in ('english', 'korean', 'cdn-korean', 'base-items', 'korean-skills', 'cdn-korean-skills'):
    parser.add_argument('--' + name, type=Path, required=True)
parser.add_argument('--verify', action='store_true')
args = parser.parse_args()


def checked(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f'Unexpected source SHA-256: {path.name}')
    return data


def names(data, rows=5921, width=365, name_offset=32):
    count, = struct.unpack_from('<I', data)
    strings = data.index(b'\xbb' * 8, 4)
    stride, remainder = divmod(strings - 4, count)
    if (count, stride, remainder) != (rows, width, 0):
        raise ValueError('Unexpected BaseItemTypes layout')
    def read(row, column):
        start = strings + struct.unpack_from('<Q', data, row + column)[0]
        end = start
        while end + 2 <= len(data) and data[end:end + 2] != b'\0\0':
            end += 2
        if end + 2 > len(data):
            raise ValueError('Invalid item string offset')
        return data[start:end].decode('utf-16le')
    result = {}
    for i in range(count):
        row = 4 + stride * i
        item_id = read(row, 0)
        if item_id in result:
            raise ValueError('Duplicate base ID ' + item_id)
        result[item_id] = read(row, name_offset)
    return result


ko_hash = 'd5f5e75a4d75b8ab997656706b6bc2e9b80ab079e6937b39ad49be1b0a77b77c'
ko = names(checked(args.korean, ko_hash))
checked(args.cdn_korean, ko_hash)
en = names(checked(args.english, '97c20ec978a1ae67864b4cfa4755a0e60de1d043f2dad906b5f06e966874dee0'))
bases = json.loads(checked(args.base_items, 'e3472c921881e9b78f6ecaf7475fbb79d654afc1adc4480afb788247a90ab637'))
if en.keys() != ko.keys() or en.keys() != bases.keys():
    raise ValueError('Localized item ID sets differ from the release archive')
translated = {}
for key, base in sorted(bases.items()):
    if base['release_state'] != 'released' or not re.search('[가-힣]', ko[key]):
        continue
    if en[key] != base['name']:
        raise ValueError('English item mismatch ' + key)
    translated[key] = ko[key]
skill_hash = 'f36d65641e412ddb9cf6d39ee51996807d791954750c49dafb2e079218d560fa'
checked(args.cdn_korean_skills, skill_hash)
skills = names(checked(args.korean_skills, skill_hash), rows=1430, width=348, name_offset=8)
skill_names = {k: v for k, v in sorted(skills.items()) if re.search('[가-힣]', v)}
target = Path(__file__).resolve().parent / 'data/release-client-names-ko.json'
output = json.dumps({'sourceSha256': ko_hash, 'names': translated, 'activeSkillsSha256': skill_hash, 'activeSkills': skill_names}, ensure_ascii=False, separators=(',', ':')) + '\n'
if args.verify:
    if target.read_text() != output:
        raise ValueError('Committed Korean names differ from the pinned release')
else:
    target.write_text(output)
print(len(translated), 'localized release items')
