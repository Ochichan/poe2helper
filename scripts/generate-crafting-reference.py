"""Generate or verify the offline 1.0 crafting lookup from the pinned ExileData ZIP."""

import argparse
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZipFile

VERSION = "1.0.0.3.3"
SHA256 = "97077cd5037ab1e3c96ed29e5b99525c4381fe57fd93fc37e5b46a094256ab88"
DATA = Path(__file__).resolve().parents[1] / "src/data"


def generate(archive):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
        raise SystemExit("ExileData archive SHA-256 mismatch")

    names = json.loads((DATA / "exchangeItems10.json").read_text(encoding="utf-8"))
    with ZipFile(archive) as source:
        def read(table):
            return json.loads(source.read(f"poe2-{VERSION}/{table}.min.json"))

        mods = read("mods")
        essences = read("essences")
        liquid_emotions = read("liquid_emotions")

    effects = {}

    def effect(mod_id):
        text = mods[mod_id]["text"]
        if not text.strip():
            raise ValueError(f"Missing effect text for {mod_id}")
        effects[mod_id] = re.sub(r"\[([^\[\]|]+)(?:\|([^\[\]]+))?\]", lambda m: m[2] or m[1], text)
        return mod_id

    alloys = []
    for item_id, item in sorted(essences.items()):
        if item_id not in names or not item_id.rsplit("/", 1)[-1].startswith("CurrencyVerisiumAlloy"):
            continue
        options = []
        for option in item["mods"]:
            if option["outcomes"] or not option["item_classes"]:
                raise ValueError(f"Unexpected alloy option for {item_id}")
            options.append({"slots": option["item_classes"], "effect": effect(option["mod"])})
        alloys.append({"itemId": item_id, "options": options})

    emotions = []
    for item_id, item in sorted(liquid_emotions.items()):
        if item_id not in names:
            continue
        jewels = {}
        for jewel, modifiers in item["mods"].items():
            if modifiers:
                jewels[jewel] = {affix: effect(mod_id) for affix, mod_id in modifiers.items()}
        emotions.append({"itemId": item_id, "radiusJewel": item["radius_jewel"], "jewels": jewels})

    return {"version": VERSION, "sourceSha256": SHA256, "alloys": alloys, "emotions": emotions, "effects": effects}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    result = json.dumps(generate(args.archive), ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
    output = DATA / "craftingReference10.json"
    if args.verify:
        if output.read_bytes() != result.encode("utf-8"):
            raise SystemExit("craftingReference10.json differs from pinned inputs")
        print("Verified craftingReference10.json")
    else:
        output.write_bytes(result.encode("utf-8"))


if __name__ == "__main__":
    main()
