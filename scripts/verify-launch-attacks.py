"""Verify ExileData primary attack stat sets and speed modifiers against GGG 1.0.0.1.

Run with the path to the extracted .bin tables and to the unmodified ExileData ZIP.
Output contains granted effect IDs for which all 40 explicit primary multipliers agree.
"""
import argparse
from collections import defaultdict
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import struct
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE_SHA = "ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec"


def table(directory, name, width, digests):
    raw = (directory / (name + ".bin")).read_bytes()
    if hashlib.sha256(raw).hexdigest() != digests[name]["sha256"]:
        raise ValueError(f"{name}: unexpected source hash")
    count, = struct.unpack_from("<I", raw)
    variable = 4 + width * count
    if raw[variable:variable + 8] != b"\xbb" * 8:
        raise ValueError(f"{name}: unexpected row layout")
    return raw, count, variable


def string(raw, pos):
    end = pos
    while end < len(raw) and raw[end:end + 2] != b"\0\0":
        end += 2
    return raw[pos:end].decode("utf-16le")


def effect_ids(directory, table_name, width, digests):
    raw, count, variable = table(directory, table_name, width, digests)
    return [string(raw, variable + struct.unpack_from("<Q", raw, 4 + i * width)[0])
            for i in range(count)]


def level_values(directory, table_name, width, value_offset, digests):
    raw, count, _ = table(directory, table_name, width, digests)
    result = defaultdict(dict)
    for i in range(count):
        row = 4 + width * i
        index, = struct.unpack_from("<I", raw, row)
        level, = struct.unpack_from("<I", raw, row + 16)
        value, = struct.unpack_from("<i", raw, row + value_offset)
        if level in result[index]:
            raise ValueError(f"{table_name}: duplicate level {index}/{level}")
        result[index][level] = value
    return result


def verify(directory, archive):
    digests = json.loads((ROOT / "docs/evidence/1.0.0.1-gems-reforge/sources.json").read_text())["tables"]
    if hashlib.sha256(archive.read_bytes()).hexdigest() != ARCHIVE_SHA:
        raise ValueError("Unexpected ExileData archive")
    with zipfile.ZipFile(archive) as z:
        gems = json.loads(z.read("poe2-1.0.0.1/skill_gems.min.json"))
        skills = json.loads(z.read("poe2-1.0.0.1/skills.min.json"))
    effects, count, _ = table(directory, "GrantedEffects", 298, digests)
    ids = effect_ids(directory, "GrantedEffects", 298, digests)
    sets = effect_ids(directory, "GrantedEffectStatSets", 125, digests)
    multipliers = level_values(directory, "GrantedEffectStatSetsPerLevel", 180, 176, digests)
    speed = level_values(directory, "GrantedEffectsPerLevel", 120, 56, digests)
    granted = {key for gem in gems.values() if gem["gem_type"] != "support"
               for key in gem.get("grants_skills", [])}
    output = []
    for index in range(count):
        key = ids[index]
        if key not in granted:
            continue
        skill = skills.get(key, {})
        if "Attack" not in skill.get("active_skill", {}).get("types", []):
            continue
        set_index, = struct.unpack_from("<I", effects, 4 + index * 298 + 169)
        primary = next((s for s in skill.get("stat_sets", []) if s["id"] == sets[set_index]), None)
        if not primary or set_index not in multipliers:
            continue
        for level in range(1, 41):
            exported = primary["per_level"].get(str(level), {}).get("damage_multiplier")
            if exported is None or level not in multipliers[set_index] or level not in speed[index]:
                break
            encoded = Decimal(multipliers[set_index][level]) / 100 + 100
            exported_speed = skill.get("per_level", {}).get(str(level), {}).get(
                "attack_speed_multiplier", skill.get("static", {}).get("attack_speed_multiplier", 0))
            if Decimal(str(exported)) != encoded or exported_speed != speed[index][level]:
                break
        else:
            output.append({"id": key, "statSet": sets[set_index]})
    return sorted(output, key=lambda row: row["id"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tables", type=Path)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    rows = verify(args.tables, args.archive)
    destination = ROOT / "scripts/data/verified-launch-attacks.json"
    encoded = json.dumps(rows, indent=2) + "\n"
    if args.verify:
        if destination.read_text() != encoded:
            raise SystemExit("Verified coverage differs from the checked-in dataset.")
    else:
        destination.write_text(encoded)
    print(f"{len(rows)} primary attack stat sets, {len(rows) * 40} level multiplier and speed pairs")
