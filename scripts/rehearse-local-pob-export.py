"""Run the pinned upstream PoB exporter against an extracted PoE 2 1.0.0.1 GGPK.

--source is the PoB2 checkout; --exporter is src/Export from PR 2654.
--tables contains lowercase .datc64 files; --pob-data is ggpk-explorer's
export-pob --flat result. The output is for calculation rehearsals.
"""
import argparse
from collections import defaultdict
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
PINS = {
    "source/src/Export/Scripts/miscdata.lua": "152372ce40a6f33d633ea8fb650be14422c29557709ba9b113c30e5436837891",
    "source/src/Modules/Utils.lua": "cb3166ee3ae7f2c259e4892d6ba20d8dde6d9dcff569559e92099eddab28050c",
    "schema": "80aa7225c0a2d38b08867b482b159f5a787aa55d73005282fba0d1ba9b3f75d1",
    "source/src/Export/Scripts/bases.lua": "881b910157c10e9583763e9d30e219db18169eb8e6d4f00409ce49f859ae9946",
    "source/src/Export/statdesc.lua": "813aef8284c5616b466a6235938ef2b840d5bdb224f411546add8285246f0499",
    "source/src/Modules/Common.lua": "6bed04167fa4242d908348a923b164320b773dc791da92d9fee4822649129cf2",
    "source/src/Export/spec.lua": "4df9f94a1acc8fa8f4e505db7fc8a281e3e2f1b35a2d969e4f99ef1880d5ed4b",
    "exporter/Main.lua": "a1c1073fdf2f033358dc254d76521f026af83a3e0c9bf20bec217bad6d6a05f2",
    "exporter/Classes/Dat64File.lua": "0a79a2c979dc3eefe11990e7fd6c3be4c8f3530031ab48bc7ed571b2f32e0d13",
    "exporter/Scripts/skillGemList.lua": "84904691ee94a639166d66f5dde95f31d1dbab90ac5329402c4d9a4fa50bfd1c",
    "exporter/Scripts/skills.lua": "bda22e43616607a192cbb50c018594d8ab7ba3b7a4f868eb5b584b5c9ba6bfc3",
    "exporter/genspec.lua": "4f1759129de23aacf99f028e78c7d9044b88785d76fbadeb6985e3ed71b10931",
    "exporter/specOverrides.lua": "425c979e7425e8c0c9b3362b0809859f0232587b523f239bdcdf4f7e2c410456",
}
MODULES = ["act_str", "act_dex", "act_int", "other", "minion", "spectre", "sup_str", "sup_dex", "sup_int"]


def validate(args):
    for key, expected in PINS.items():
        base, _, relative = key.partition("/")
        path = getattr(args, base)
        if relative:
            path = path / relative
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(f"Unexpected input hash: {path}")
    curated = hashlib.sha256()
    for module in sorted(MODULES):
        path = args.source / "src/Export/Skills" / (module + ".txt")
        curated.update(path.name.encode() + b"\0" + path.read_bytes())
    if curated.hexdigest() != "d87b2fa321e5b317e2971f2584645a473bcab84c00d90ddcb34f0615c0a39cf6":
        raise ValueError("Upstream curated skill templates differ from the verified revision")
    evidence = json.loads((ROOT.parent / "docs/evidence/1.0-readiness/local-export.json").read_text())
    for directory, pattern, expected in [
        (args.tables, "*.datc64", evidence["bunExtractFile"]["tablesInventorySha256"]),
        (args.pob_data, "*", evidence["pobDataExport"]["filesInventorySha256"]),
    ]:
        inventory = hashlib.sha256()
        for path in sorted(directory.rglob(pattern)):
            if path.is_file():
                digest = hashlib.sha256(path.read_bytes()).hexdigest()
                inventory.update(f"{digest}  {path.relative_to(directory).as_posix()}\n".encode())
        if inventory.hexdigest() != expected:
            raise ValueError(f"Input inventory differs from the tested 1.0.0.1 extraction: {directory}")


SKILL_BLOCK = re.compile(r"^#skill\s+(\S+)[^\n]*\n(.*?)^#skillEnd", re.M | re.S)
SET_BLOCK = re.compile(r"^#set (\S+)[^\n]*\n(.*?)(?=^#set |\Z)", re.M | re.S)


def curated_directives(source, wanted):
    """Carry forward flags and keyed stat translations, never stat values or level curves."""
    result = {}
    for module in MODULES:
        text = (source / "src/Export/Skills" / (module + ".txt")).read_text()
        for effect, block in SKILL_BLOCK.findall(text):
            for stat_set, body in SET_BLOCK.findall(block):
                if (effect, stat_set) not in wanted:
                    continue
                flags = re.search(r"^#flags([^\n]*)$", body, re.M)
                mapping = re.search(r"^statMap\s*=\s*\{.*?^\},[ \t]*$", body, re.M | re.S)
                rules = (flags.group() if flags else "", mapping.group() if mapping else "")
                if not any(rules):
                    continue
                key = (effect, stat_set)
                if key in result and result[key] != rules:
                    raise ValueError(f"Conflicting upstream mechanics for {key}")
                result[key] = rules
    return result


def emit_templates(folder, source):
    # skillGemList writes human-readable headings. Generate one definition per
    # granted-effect ID even when different items grant the same effect.
    groups = re.split(r"^\s*--------- (Active|Support|Potentially Disabled) (Strength|Dexterity|Intelligence|Other) ---------\s*$",
                      (folder / "SkillGemsExport.txt").read_text(), flags=re.M)
    wanted = {(effect, stat_set) for effect, block in SKILL_BLOCK.findall((folder / "SkillGemsExport.txt").read_text())
              for stat_set, _ in SET_BLOCK.findall(block)}
    curated = curated_directives(source, wanted)
    copied = set()
    seen = {}
    modules = defaultdict(list)
    for kind, attr, text in zip(groups[1::3], groups[2::3], groups[3::3]):
        suffix = {"Strength": "str", "Dexterity": "dex", "Intelligence": "int"}.get(attr)
        module = ("sup_" if kind == "Support" else "act_") + suffix if suffix and kind != "Potentially Disabled" else "other"
        for block in re.findall(r"^#skill\s+\S+.*?^#skillEnd", text, flags=re.M | re.S):
            key = block.split()[1]
            if key in seen:
                if seen[key] != block:
                    raise ValueError(f"Conflicting directives for {key}")
                continue
            seen[key] = block
            lines = []
            rules = ("", "")
            for line in block.splitlines():
                if line.startswith("#set "):
                    pair = (key, line.split()[1])
                    rules = curated.get(pair, ("", ""))
                    if any(rules):
                        copied.add(pair)
                if line == "#flags" and rules[0]:
                    line = rules[0]
                if line == "#mods" and rules[1]:
                    lines.append(rules[1])
                lines.append(line)
            modules[module].append("\n".join(lines))
    for module in MODULES:
        body = "\n\n".join(modules[module])
        (folder / (module + ".txt")).write_text("return function(skills, mod, flag, skill)\n" + body + "\nend\n")
    return len(seen), len(copied)


def run(args):
    validate(args)
    if args.output.exists():
        raise ValueError(f"Output path already exists: {args.output}")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent) as tmp:
        stage = Path(tmp) / "stage"
        export = stage / "src/Export"
        skills = export / "Skills"
        skills.mkdir(parents=True)
        (stage / "src/Data/Skills").mkdir(parents=True)
        shutil.copyfile(args.source / "src/Export/spec.lua", export / "spec.lua")
        shutil.copyfile(args.exporter / "specOverrides.lua", export / "specOverrides.lua")
        env = dict(os.environ, LUA_PATH=str(args.source / "runtime/lua/?.lua") + ";;")
        subprocess.run(["luajit", args.exporter / "genspec.lua", args.schema, "spec.lua"], cwd=export, env=env, check=True)
        base = ["luajit", ROOT / "fixtures/pob2-release-export.lua", args.source, args.exporter, args.tables, args.pob_data]
        subprocess.run(base + ["skillGemList"], cwd=export, check=True)
        count, modeled_sets = emit_templates(skills, args.source)
        skill_script = (args.exporter / "Scripts/skills.lua").read_text()
        anchor = 'local weaponClassMap = {'
        if skill_script.count(anchor) != 1:
            raise ValueError("Unexpected weapon class dictionary")
        (export / "skills-1.0.lua").write_text(skill_script.replace(anchor, anchor + '\n\t["TrapTool"] = "TrapTool",'))
        with (stage / "skills.log").open("w") as log:
            subprocess.run(base + ["skills"], cwd=export, stdout=log, stderr=subprocess.STDOUT, check=True)
        if args.raw_files:
            inputs = sorted(f for f in args.raw_files.rglob("*") if f.suffix in (".csd", ".it"))
            h = hashlib.sha256()
            for f in inputs:
                h.update(f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.relative_to(args.raw_files).as_posix()}\n".encode())
            if h.hexdigest() != "6ed8abe83a3ee271269661b6409520f52704cfcafe8d3088d327569f78c86e57":
                raise ValueError("Item templates and stat descriptions differ from 1.0.0.1")
            shutil.copytree(args.source / "src/Export/Bases", export / "Bases")
            trap_template = export / "Bases/traptool.txt"
            old_path = "Metadata/Items/TrapTools/AbstractTrapTool"
            current_path = "Metadata/Items/Weapons/TwoHandWeapons/TwoHandTraps/AbstractTrapTool"
            old_text = trap_template.read_text()
            if old_text.count(old_path) != 1 or not (args.raw_files / (current_path.lower() + ".it")).is_file():
                raise ValueError("Release trap base template mismatch")
            trap_template.write_text(old_text.replace(old_path, current_path))
            shutil.copyfile(args.source / "src/Export/statdesc.lua", export / "statdesc.lua")
            (stage / "src/Data/Bases").mkdir()
            script = (args.source / "src/Export/Scripts/bases.lua").read_text()
            shield = export / "Bases/shield.txt"
            shield.write_text(shield.read_text().replace("#base Metadata/Items/Armours/Shields/ShieldDemigods",
                "#base Metadata/Items/Armours/Shields/ShieldDemigods\n#base Metadata/Items/Armours/Shields/FourShieldDemigod"))
            script = script.replace("skillGem.IsSupport", "(skillGem.GemType == GemTypes.Support)")
            script = script.replace("if state.socketLimit then", "local socketLimit = releaseSocketLimit(baseItemType.BaseType)\n\tif socketLimit and socketLimit > 0 then")
            script = script.replace(", state.socketLimit,", ", socketLimit,")
            (export / "bases-1.0.lua").write_text(script)

            subprocess.run(base + ["bases", args.raw_files], cwd=export, check=True)
        if args.actor_files:
            misc = json.loads((args.pob_data / "Misc.min.json").read_text())
            for name, digest in [
                ("metadata/characters/character.ot", "00b034ffba1097335eaa0ee370c0aeec4b2f7acea91f8c55ab313788dc30a40b"),
                ("metadata/monsters/monster.ot", "b3d038cfec761b236ecf68883607478aaa134bd97093bd6c6491612025ce5762"),
            ]:
                raw = (args.actor_files / name).read_bytes()
                if hashlib.sha256(raw).hexdigest() != digest:
                    raise ValueError(f"Unexpected 1.0.0.1 actor template: {name}")
                character = name.endswith("/character.ot")
                blocks = "Stats|Pathfinding" if character else "Stats"
                values = {}
                for section in re.finditer(r"^(?:" + blocks + r")\s*\{([^}]+)\}", raw.decode("utf-16"), re.M):
                    for key, literal in re.findall(r"^\s*([^\s=/]+)\s*=\s*(true|false|-?[\d.]+)\s*$", section[1], re.M):
                        values[key] = json.loads(literal)
                if values != misc["characterConstants" if character else "monsterConstants"]:
                    raise ValueError(f"Flat export and installed actor constants differ: {name}")
            subprocess.run(base + ["miscdata"], cwd=export, check=True)
            (stage / "src/Data/Misc.lua").rename(stage / "src/Data/LocalMiscSupplement.lua")
        lua_files = sorted((stage / "src/Data").rglob("*.lua"))
        for path in lua_files:
            subprocess.run(["luajit", "-b", path, os.devnull], check=True)
        print(f"{count} granted effects, {modeled_sets} matched upstream stat sets, {len(lua_files)} compiled Lua sources; diagnostics in skills.log")
        stage.rename(args.output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["source", "exporter", "schema", "tables", "pob-data", "output"]:
        parser.add_argument("--" + key, type=lambda p: Path(p).resolve(), required=True)
    parser.add_argument("--raw-files", type=lambda p: Path(p).resolve(), help="root containing data/statdescriptions and metadata/items for native equipment export")
    parser.add_argument("--actor-files", type=Path, help="root containing the character and monster .ot files")
    run(parser.parse_args())
