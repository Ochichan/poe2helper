"""Verify 1.0.0.3.3 against ExileData and the 1.0.0.2 GGG DAT baseline."""
import argparse
from collections import Counter, defaultdict
import hashlib
import re
from functools import cache
import json
from pathlib import Path
import struct
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "1.0.0.3.3"
OFFHAND_EXCLUSIONS = {
    "ConquerorsBodyArmourAvoidArmourBreak1", "ConquerorsBodyArmourDexAppliesToEle1",
    "ConquerorsBodyArmourManaRecoupFromEle1",
}
ARCHIVE_SHA = "97077cd5037ab1e3c96ed29e5b99525c4381fe57fd93fc37e5b46a094256ab88"
# Byte widths are specific to these exact GGG data/balance/*.datc64 files.
TABLES = {
    "Mods": (693, "dcc1ba5dd7e31273935ce27d11a7100b6b951a35b7bb0d7f2f4cf265fc7621d8"),
    "Tags": (44, "b3a457d99b81f9a170823166010d94a0716c1c6ad87096d1f5648a9129b99f4e"),
    "Stats": (106, "6081a3933d128b9f87033231096690cd598701c89b2527a250fae111c7f3975d"),
    "ModFamily": (8, "6a2d6da2f4ea497fabbadae036767021c950900b312ba26750c0ff7a59d82db6"),
    "BaseItemTypes": (365, "97c20ec978a1ae67864b4cfa4755a0e60de1d043f2dad906b5f06e966874dee0"),
}
STAT_COLUMNS = [(30, 126), (46, 134), (62, 142), (78, 150), (302, 294), (406, 398), (479, 471), (495, 511)]
NULL_ROW = 0xFEFEFEFE
TEMPLATE_SHA = "c3e52ef944d2d9da687c658a60539971d9e5e3f6d5004dcdddd7189c47481199"
CURRENCY_SHA = "685d52d3ed8be9d9658c7a37050d62eb392f691c87208ccb1430851152fd8ce3"
STATUS_AFFIXES = {f"{family}{tier}" for family in ("FreezeDamageIncrease", "ShockChanceIncrease", "IgniteChanceIncrease")
                  for tier in (1, 2, 3)}


def same(actual, expected, field):
    if actual != expected:
        raise ValueError(f"{field} differs: {actual!r} != {expected!r}")


class Dat:
    def __init__(self, directory, name):
        self.width, digest = TABLES[name]
        self.raw = (directory / (name + ".bin")).read_bytes()
        same(hashlib.sha256(self.raw).hexdigest(), digest, name)
        self.count, = struct.unpack_from("<I", self.raw)
        self.variable = 4 + self.width * self.count
        same(self.raw[self.variable:self.variable + 8], b"\xbb" * 8, name + " row boundary")
        self.names = [self.string(i) for i in range(self.count)]

    def fields(self, row, offset, fmt):
        return struct.unpack_from("<" + fmt, self.raw, 4 + row * self.width + offset)

    def string(self, row, column=0):
        offset, = self.fields(row, column, "Q")
        start = end = self.variable + offset
        while end + 1 < len(self.raw) and self.raw[end:end + 2] != b"\0\0":
            end += 2
        return self.raw[start:end].decode("utf-16-le")

    def array(self, row, offset, stride):
        length, pointer = self.fields(row, offset, "QQ")
        start = self.variable + pointer
        return [struct.unpack_from("<I", self.raw, start + index * stride)[0] for index in range(length)]


def verify_currency(directory, bases, exported_bases):
    raw = (directory / "ConquerorsCurrencyTypes.bin").read_bytes()
    same(hashlib.sha256(raw).hexdigest(), CURRENCY_SHA, "ConquerorsCurrencyTypes")
    count, = struct.unpack_from("<I", raw)
    variable = 4 + count * 77
    same(raw[variable:variable + 8], b"\xbb" * 8, "ConquerorsCurrencyTypes row boundary")
    classes = {bases.fields(i, 8, "I")[0]: exported_bases[key]["item_class"]
               for i, key in enumerate(bases.names) if key in exported_bases}
    allowed = {}
    limits = {}
    for i in range(count):
        row = 4 + i * 77
        base, = struct.unpack_from("<I", raw, row)
        key = bases.names[base].rsplit("/", 1)[-1]
        length, pointer, limits[key] = struct.unpack_from("<QQi", raw, row + 16)
        allowed[key] = {classes[struct.unpack_from("<I", raw, variable + pointer + j * 16)[0]] for j in range(length)}
    for material in ("WeaponLow", "ArmourLow", "JewelleryLow"):
        same(limits["ConquerorsReforge" + material], 64, material + " maximum item level")
    same(allowed["ConquerorsReforgeKarui"], allowed["ConquerorsReforgeWeaponLow"] - {"Quiver"}, "Komaki targets")
    same("Sceptre" in allowed["ConquerorsReforgeKarui"], True, "Komaki accepts the Sceptre item class")
    same(allowed["ConquerorsReforgeEzomyte"], allowed["ConquerorsReforgeArmourLow"] - {"Belt"}, "Eldra targets")
    same(allowed["ConquerorsReforgeMaraketh"], {"Amulet", "Ring"}, "Rithva targets")
    same(allowed["ConquerorsReforgeVampireJewellery"], {"Amulet", "Belt"}, "Sevira jewellery targets")


def verify(directory, archive):
    same(hashlib.sha256(archive.read_bytes()).hexdigest(), ARCHIVE_SHA, "ExileData ZIP")
    with zipfile.ZipFile(archive) as pack:
        exported = json.loads(pack.read(f"poe2-{VERSION}/mods.min.json"))
        grouped = json.loads(pack.read(f"poe2-{VERSION}/mods_by_base.min.json"))
        exported_bases = json.loads(pack.read(f"poe2-{VERSION}/base_items.min.json"))
    shipped = json.loads((ROOT / "public/data/poe2-release-craft-db.json").read_text())
    blood = json.loads((ROOT / "src/data/bloodforgedSuffixes.json").read_text())
    same(shipped["source"]["gameVersion"], VERSION, "craft version")
    same(blood["gameVersion"], VERSION, "bloodforged version")
    normal = {r["id"]: r for r in shipped["mods"]}
    special = {r["id"]: r for r in blood["rows"]}
    mods, tags, stats, families, bases = [Dat(directory, k) for k in ("Mods", "Tags", "Stats", "ModFamily", "BaseItemTypes")]
    verify_currency(directory, bases, exported_bases)
    same(set(mods.names), set(exported), "Mods IDs")
    blood_ids = set()
    stat_count = 0
    for row, key in enumerate(mods.names):
        implicit = [tags.names[i] for i in mods.array(row, 523, 16)]
        factions = [tag for tag in implicit if tag.startswith("conquerors_") and tag.endswith("_mod")]
        if factions:
            blood_ids.add(key)
        if key not in normal and key not in special:
            continue
        definition = exported[key]
        level, = mods.fields(row, 26, "i")
        side = {1: "prefix", 2: "suffix"}[mods.fields(row, 106, "i")[0]]
        group_names = [families.names[i] for i in mods.array(row, 110, 16)]
        weight_tags = [tags.names[i] for i in mods.array(row, 158, 16)]
        weights = mods.array(row, 677, 4)
        ordered = [{"tag": tag, "weight": weight} for tag, weight in zip(weight_tags, weights, strict=True)]
        # Only these three ordered weight lists differ from the pinned 1.0.0.2 DAT.
        if key in OFFHAND_EXCLUSIONS:
            ordered = [{"tag": "shield", "weight": 0}, {"tag": "focus", "weight": 0}] + ordered
        for field, observed in (("required_level", level), ("generation_type", side), ("groups", group_names),
                                ("implicit_tags", implicit), ("spawn_weights", ordered)):
            same(observed, definition[field], f"{key} {field}")
        effects = []
        for stat_column, range_column in STAT_COLUMNS:
            index, = mods.fields(row, stat_column, "I")
            if index != NULL_ROW:
                low, high = mods.fields(row, range_column, "ii")
                effects.append({"id": stats.names[index], "min": low, "max": high})
        same(effects, definition["stats"], key + " stat ranges")
        stat_count += len(effects)
        if key in normal:
            r = normal[key]
            same((r["level"], r["type"].lower(), r["group"], r["weightKey"], r["weightVal"], r["modTags"]),
                 (level, side, group_names[0], weight_tags, weights, implicit), key + " shipped equipment mod")
        if key in special:
            r = special[key]
            same((mods.fields(row, 94, "i")[0], side, mods.array(row, 366, 4)), (30, "suffix", []), key + " bloodforged rules")
            same((r["level"], r["groups"], r["factionTags"], r["spawnWeights"], r.get("text")),
                 (level, group_names, factions, ordered, definition.get("text")), key + " shipped bloodforged mod")
    same(blood_ids, set(special), "complete bloodforged set")
    # The 1.0.0.2 item class and the two suffixes reference different native tag IDs.
    same((tags.names.index("sceptre"), tags.names.index("scepter")), (37, 115), "distinct sceptre tag IDs")
    for key in ("ConquerorsSceptreAlliesGainRage1", "ConquerorsSceptrePuppetMasterEffect1"):
        same(special[key]["spawnWeights"], [{"tag": "scepter", "weight": 1}, {"tag": "default", "weight": 0}],
             key + " ordered weights")
    sceptres = [base for base in shipped["bases"] if base["itemClass"] == "Sceptre"]
    same(len(sceptres), 16, "released Sceptre bases")
    for sceptre in sceptres:
        same(set(sceptre["tags"]) & {"sceptre", "scepter"}, {"sceptre"}, sceptre["id"] + " native tag")

    base_index = {key: i for i, key in enumerate(bases.names)}
    template_hashes = {}
    expected_pools = defaultdict(set)
    for groups in grouped.values():
        for group in groups.values():
            mod_ids = {mod_id for side in ("prefix", "suffix")
                       for series in group["mods"].get(side, {}).values()
                       for mod_id, level in series.items() if level > 0
                       and exported[mod_id].get("text") and exported[mod_id]["groups"]
                       and exported[mod_id]["generation_type"] in ("prefix", "suffix")}
            for base_id in group["bases"]:
                expected_pools[base_id].update(mod_ids)

    @cache
    def template_tags(name):
        path = name.lower() + ".it"
        if not re.fullmatch(r"metadata/items/(?:[a-z0-9_]+/)*[a-z0-9_]+\.it", path):
            raise ValueError(f"Unexpected item template path: {path}")
        data = (directory / path).read_bytes()
        template_hashes[path] = hashlib.sha256(data).hexdigest()
        source = data.decode("utf-16")
        own = set(re.findall(r'^\s*tag\s*=\s*"([^"]+)"', source, re.M))
        parent = re.search(r'^\s*extends\s+"([^"]+)"', source, re.M)
        if parent and parent[1].lower() != "nothing":
            own |= template_tags(parent[1])
        return own

    checked_pairs = 0
    projected_names = defaultdict(set)
    relevant_tags = {"two_hand_weapon"} | {w["tag"] for mod in special.values() for w in mod["spawnWeights"]}
    faction_pairs = Counter()
    for base in shipped["bases"]:
        base_tags = set(base["tags"])
        row = base_index[base["id"]]
        same(bases.fields(row, 48, "i")[0], base["dropLevel"], base["id"] + " drop level")
        raw_tags = {tags.names[i] for i in bases.array(row, 104, 16)} | template_tags(bases.string(row, 40))
        raw_tags.add("default")
        same(base_tags, raw_tags, base["id"] + " base tags")
        signature = tuple(sorted(raw_tags & relevant_tags))
        projected_names[signature].add(base["nameEn"])
        if base["nameKo"]:
            projected_names[signature].add(base["nameKo"])
        for key in special:
            definition = exported[key]
            if next((w["weight"] for w in definition["spawn_weights"] if w["tag"] in raw_tags), 0) > 0:
                faction_pairs.update(special[key]["factionTags"])
        pool = set(shipped["pools"][base["poolKey"]])
        same(pool, expected_pools[base["id"]], base["id"] + " complete prefix and suffix pool")
        for key in STATUS_AFFIXES:
            allowed = next((w["weight"] for w in exported[key]["spawn_weights"] if w["tag"] in raw_tags), 0) > 0
            same(key in pool, allowed, base["id"] + " " + key)
        for key in pool:
            weights = exported[key]["spawn_weights"]
            first = next((w["weight"] for w in weights if w["tag"] in base_tags), 0)
            if first <= 0:
                raise ValueError(f'{base["id"]} cannot roll {key}')
            checked_pairs += 1
    template_pin = "".join(f"{name}\n{template_hashes[name]}\n" for name in sorted(template_hashes)).encode()
    same(hashlib.sha256(template_pin).hexdigest(), TEMPLATE_SHA, "GGG item templates")
    same({tuple(group["tags"]): set(group["names"]) for group in blood["baseTagGroups"]}, dict(projected_names),
         "appraisal base name and tag groups")
    same(dict(faction_pairs), {"conquerors_karui_mod": 1681, "conquerors_maraketh_mod": 296,
                              "conquerors_vampire_mod": 290, "conquerors_ezomyte_mod": 4235},
         "eligible base/mod pairs per Bloodvial faction")
    print(f"{VERSION}: {len(normal)} equipment mods, {len(special)} bloodforged suffixes, {stat_count} stat ranges, "
          f"{len(base_index)} raw bases, {len(shipped['bases'])} shipped bases, {checked_pairs} eligible base/mod pairs; "
          f"{len(template_hashes)} item templates, {len(projected_names)} appraisal tag groups, "
          f"{sum(faction_pairs.values())} eligible Bloodvial/base/mod combinations")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tables", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    verify(args.tables, args.archive)
