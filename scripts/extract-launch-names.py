"""Extract display names from pinned EN/KO 1.0.0.1 DAT slices.

Input directory contains enBaseItemTypes.bin, koBaseItemTypes.bin,
enPassiveSkills.bin and koPassiveSkills.bin. Source bundle slices and hashes
are documented in docs/evidence/1.0-readiness/README.md. Use --unique-items
with enWords.bin, koWords.bin and layout.bin for unique equipment.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct

ROOT = Path(__file__).resolve().parent.parent
TABLES = {
    "enPassiveSkills": (10948, 500, "3ece6afe59f5b29835404d2a99b1ad4e5c05d8883b43882626976eb57dfb5837"),
    "koPassiveSkills": (10948, 500, "4de7897226b105e4dc5d9a6aee1f31b7c25485b19e0d6f00bcc153333928b38d"),
    "enBaseItemTypes": (5921, 365, "97c20ec978a1ae67864b4cfa4755a0e60de1d043f2dad906b5f06e966874dee0"),
    "koBaseItemTypes": (5921, 365, "d5f5e75a4d75b8ab997656706b6bc2e9b80ab079e6937b39ad49be1b0a77b77c"),
    "enWords": (3340, 64, "45bd464c146bb9d70a527850a81801a2ecebee18f52e4ef7b70cebcb7f300722"),
    "koWords": (3340, 64, "8c94f9d2656f89c089e97576f2ad39abc0468536ffe2b6cd980b413cfab36b61"),
    "layout": (517, 83, "24b9645065cb02049ecbeea86e68a77fc3b4ae74375faf107278dc13a979e3a8"),
}


def read_table(directory, table):
    count, width, expected = TABLES[table]
    data = (directory / (table + ".bin")).read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"Unexpected client data in {table}")
    return data, count, width


def read_names(directory, table):
    data, count, width = read_table(directory, table)
    variable = 4 + width * count

    def read_string(column):
        start = variable + struct.unpack_from("<Q", data, column)[0]
        end = start
        while data[end:end + 2] != b"\x00\x00":
            if end + 2 > len(data):
                raise ValueError(f"Unterminated string in {table}")
            end += 2
        return data[start:end].decode("utf-16le")

    passive = table.endswith("PassiveSkills")
    names = {}
    for row in range(count):
        offset = 4 + width * row
        if table.endswith("Words"):
            # Words.Text2 holds the localized display name. Text is the internal name.
            names[row] = read_string(offset + 48)
            continue
        key = read_string(offset)
        if passive:
            key = (key, struct.unpack_from("<H", data, offset + 48)[0])
        names[key] = read_string(offset + (50 if passive else 32))
    return names


def visible(name):
    return re.sub(r"\[([^\]|]+)(?:\|([^\]]+))?\]", lambda m: m[2] or m[1], name)


def extract(directory):
    en = read_names(directory, "enPassiveSkills")
    ko = read_names(directory, "koPassiveSkills")
    tree = json.loads((ROOT / "public/data/poe2-tree-1-0.json").read_text())
    overrides = json.loads((ROOT / "src/data/launchTreeClassOverrides.json").read_text())
    nodes = {}
    for rows in (tree["nodes"], overrides["skills"]):
        for graph_id, entry in rows.items():
            passive_id = entry["officialPassiveId"]
            key = (passive_id, int(graph_id))
            if visible(en[key]) == entry["name"] and ko[key].strip():
                nodes[passive_id] = visible(ko[key])
    items_en = read_names(directory, "enBaseItemTypes")
    items_ko = read_names(directory, "koBaseItemTypes")
    catalog = json.loads((ROOT / "src/data/officialLaunchBaseTypes.json").read_text())
    gems = {}
    for category in catalog["categories"]:
        if category["section"] == "Build Guide Information":
            for item in category["entries"]:
                key = item["id"]
                gems[key] = {"en": items_en[key], "ko": items_ko[key]}
    return {"public/data/poe2-launch-node-names-ko.json": nodes,
            "src/data/launchGemNames.json": gems}


def extract_unique_names(directory):
    en = read_names(directory, "enWords")
    ko = read_names(directory, "koWords")
    layout, count, width = read_table(directory, "layout")
    catalog = json.loads((ROOT / "src/data/poe2ReleaseCatalog.json").read_text())
    catalog_names = {item["id"]: item["nameEn"] for item in catalog["uniques"]}
    if len(catalog_names) != count:
        raise ValueError("Launch catalog and UniqueStashLayout row counts differ")
    names = {}
    for row in range(count):
        word, = struct.unpack_from("<Q", layout, 4 + width * row)
        english, korean = en[word], ko[word]
        if english != catalog_names[f"exiledata-unique-{row}"] or not korean.strip():
            raise ValueError(f"Unique equipment name mismatch at row {row}")
        if names.setdefault(english, korean) != korean:
            raise ValueError(f"Conflicting Korean names for {english}")
    return {"src/data/launchUniqueNames.json": names}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--unique-items", action="store_true")
    args = parser.parse_args()
    results = extract_unique_names(args.directory) if args.unique_items else extract(args.directory)
    for path, values in results.items():
        output = ROOT / path
        encoded = json.dumps(values, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
        if args.verify:
            if output.read_text() != encoded:
                raise SystemExit(f"Out of date: {path}")
        else:
            output.write_text(encoded)
        print(f"{path}: {len(values)} {'names' if args.unique_items else 'IDs'}")
