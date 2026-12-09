#!/usr/bin/env node
// Generates tests/fixtures/pob2/*.xml by scripting PoB2 itself (dev runner + dev Lua builder).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSequence } from './pob2-run.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'fixtures', 'pob2');

const U = (slot, unique) => ({ slot, unique });
const R = (slot, rare) => ({ slot, rare });

// Each spec names real PoB2 database entries; keywords steer which passive nodes are picked.
const specs = [
  {
    file: 'witch-infernalist-fireball',
    build: {
      class: 'Witch', ascendancy: 'Infernalist', level: 92, nodes: 92, ascNodes: 5,
      keywords: { 'spell damage': 3, 'fire damage': 3, 'maximum life': 2, 'energy shield': 1, 'cast speed': 2, 'critical': 1, 'intelligence': 1 },
      gear: [
        R('Weapon 1', 'Fire Staff, Pyrophyte Staff'),
        R('Helmet', 'Energy Shield Helmet, Runeforged Ancestral Tiara'),
        R('Body Armour', 'Energy Shield Chest, Runeforged Vile Robe'),
        R('Gloves', 'Energy Shield Gloves, Runeforged Sirenscale Gloves'),
        R('Boots', 'Energy Shield Boots, Runeforged Sekhema Sandals'),
        R('Amulet', 'Energy Shield Amulet, Lunar Amulet'),
        R('Ring 1', 'Mana Ring, Lazuli Ring'),
        R('Ring 2', 'Chaos Resistance Ring, Amethyst Ring'),
        R('Belt', 'Belt, Heavy Belt'),
        R('Flask 1', 'Potent Ultimate Life Flask of the Distiller'),
      ],
      groups: [
        { active: 'Fireball', supports: ['Controlled Destruction', 'Fire Penetration I', 'Rapid Casting I', 'Elemental Focus'], fullDps: true },
        { active: 'Frost Wall', supports: [] },
      ],
      main: 1,
    },
  },
  {
    file: 'ranger-deadeye-lightningarrow',
    build: {
      class: 'Ranger', ascendancy: 'Deadeye', level: 90, nodes: 90, ascNodes: 5,
      keywords: { 'projectile damage': 3, 'bow': 3, 'attack speed': 2, 'lightning': 2, 'maximum life': 2, 'evasion': 1, 'dexterity': 1, 'critical': 1 },
      gear: [
        R('Weapon 1', '+4 Elemental Bow, Gemini Bow'),
        R('Weapon 2', '+2 Critical Quiver, Visceral Quiver'),
        R('Helmet', 'Evasion Helmet, Runeforged Freebooter Cap'),
        R('Body Armour', 'Evasion Chest, Runeforged Slipstrike Vest'),
        R('Gloves', 'Evasion Gloves, Runeforged Polished Bracers'),
        R('Boots', 'Evasion Boots, Runeforged Drakeskin Boots'),
        R('Amulet', 'Dexterity Amulet, Jade Amulet'),
        R('Ring 1', 'Mana Ring, Lazuli Ring'),
        R('Ring 2', 'Chaos Resistance Ring, Amethyst Ring'),
        R('Belt', 'Belt, Fine Belt'),
        R('Flask 1', 'Potent Ultimate Life Flask of the Distiller'),
      ],
      groups: [
        { active: 'Lightning Arrow', supports: ['Rapid Attacks I', 'Lightning Penetration', 'Chain I', 'Multishot I'], fullDps: true },
        { active: 'Rain of Arrows', supports: [] },
      ],
      main: 1,
    },
  },
  {
    file: 'warrior-titan-boneshatter',
    build: {
      class: 'Warrior', ascendancy: 'Titan', level: 90, nodes: 92, ascNodes: 5,
      keywords: { 'melee': 3, 'mace': 3, 'physical damage': 3, 'attack speed': 1, 'maximum life': 2, 'armour': 1, 'strength': 1, 'strike': 1 },
      gear: [
        R('Weapon 1', 'Physical 2H Mace, Massive Greathammer'),
        R('Helmet', 'Armour Helmet, Runeforged Imperial Greathelm'),
        R('Body Armour', 'Armour Chest, Runeforged Soldier Cuirass'),
        R('Gloves', 'Armour Gloves, Runeforged Massive Mitts'),
        R('Boots', 'Armour Boots, Runeforged Tasalian Greaves'),
        R('Amulet', 'Attribute Amulet, Stellar Amulet'),
        R('Ring 1', 'Mana Ring, Lazuli Ring'),
        R('Ring 2', 'Chaos Resistance Ring, Amethyst Ring'),
        R('Belt', 'Belt, Plate Belt'),
        R('Flask 1', 'Potent Ultimate Life Flask of the Distiller'),
      ],
      groups: [
        { active: 'Boneshatter', supports: ['Heavy Swing', 'Brutality I', 'Close Combat I', 'Fist of War I'], fullDps: true },
        { active: 'Leap Slam', supports: [] },
      ],
      main: 1,
    },
  },
  {
    file: 'witch-lich-skeletalwarrior',
    build: {
      class: 'Witch', ascendancy: 'Lich', level: 90, nodes: 90, ascNodes: 5,
      keywords: { 'minion damage': 6, 'minions deal': 6, 'minion': 3, 'minions': 3, 'spirit': 1, 'maximum life': 2, 'energy shield': 1, 'intelligence': 1 },
      gear: [
        R('Weapon 1', '+4 Minion Sceptre, Rattling Sceptre'),
        R('Weapon 2', '+2 Energy Shield, Hallowed Focus'),
        R('Helmet', 'Energy Shield Helmet, Runeforged Ancestral Tiara'),
        R('Body Armour', 'Energy Shield Chest, Runeforged Vile Robe'),
        R('Gloves', 'Energy Shield Gloves, Runeforged Sirenscale Gloves'),
        R('Boots', 'Energy Shield Boots, Runeforged Sekhema Sandals'),
        R('Amulet', 'Energy Shield Amulet, Lunar Amulet'),
        R('Ring 1', 'Mana Ring, Lazuli Ring'),
        R('Ring 2', 'Chaos Resistance Ring, Amethyst Ring'),
        R('Belt', 'Belt, Heavy Belt'),
        R('Flask 1', 'Potent Ultimate Life Flask of the Distiller'),
      ],
      groups: [
        { active: 'Skeletal Warrior', supports: ['Minion Pact I', 'Muster', 'Brutality I', 'Rageforged I', 'Ferocity'] },
        { active: 'Despair', supports: [] },
      ],
      main: 1,
    },
  },
  {
    file: 'witch-lich-essencedrain',
    build: {
      class: 'Witch', ascendancy: 'Abyssal Lich', level: 90, nodes: 90, ascNodes: 5,
      keywords: { 'chaos damage': 3, 'damage over time': 3, 'poison': 2, 'spell damage': 1, 'maximum life': 2, 'energy shield': 1, 'intelligence': 1, 'duration': 1 },
      gear: [
        R('Weapon 1', 'Chaos Wand, Withered Wand'),
        R('Weapon 2', '+2 Energy Shield, Hallowed Focus'),
        R('Helmet', 'Energy Shield Helmet, Runeforged Ancestral Tiara'),
        R('Body Armour', 'Energy Shield Chest, Runeforged Vile Robe'),
        R('Gloves', 'Energy Shield Gloves, Runeforged Sirenscale Gloves'),
        R('Boots', 'Energy Shield Boots, Runeforged Sekhema Sandals'),
        R('Amulet', 'Energy Shield Amulet, Lunar Amulet'),
        R('Ring 1', 'Mana Ring, Lazuli Ring'),
        R('Ring 2', 'Chaos Resistance Ring, Amethyst Ring'),
        R('Belt', 'Belt, Heavy Belt'),
        R('Flask 1', 'Potent Ultimate Life Flask of the Distiller'),
      ],
      groups: [
        { active: 'Essence Drain', supports: ['Swift Affliction I', 'Poison I', 'Chaos Mastery', 'Controlled Destruction'], fullDps: true },
        { active: 'Contagion', supports: [] },
      ],
      main: 1,
    },
  },
  {
    file: 'sorceress-stormweaver-spark-es',
    build: {
      class: 'Sorceress', ascendancy: 'Stormweaver', level: 92, nodes: 95, ascNodes: 5,
      keywords: { 'energy shield': 4, 'spell damage': 3, 'lightning': 2, 'cast speed': 2, 'intelligence': 2, 'mana': 1 },
      gear: [
        R('Weapon 1', 'Lightning Staff, Voltaic Staff'),
        R('Helmet', 'Energy Shield Helmet, Runeforged Ancestral Tiara'),
        R('Body Armour', 'Energy Shield Chest, Runeforged Vile Robe'),
        R('Gloves', 'Energy Shield Gloves, Runeforged Sirenscale Gloves'),
        R('Boots', 'Energy Shield Boots, Runeforged Sekhema Sandals'),
        R('Amulet', 'Energy Shield Amulet, Lunar Amulet'),
        R('Ring 1', 'Mana Ring, Lazuli Ring'),
        R('Ring 2', 'Chaos Resistance Ring, Amethyst Ring'),
        R('Belt', 'Belt, Heavy Belt'),
        R('Flask 1', 'Potent Ultimate Life Flask of the Distiller'),
      ],
      groups: [
        { active: 'Spark', supports: ['Lightning Penetration', 'Rapid Casting I', 'Controlled Destruction', 'Elemental Focus'], fullDps: true },
        { active: 'Ball Lightning', supports: [] },
      ],
      main: 1,
    },
  },
  {
    file: 'mercenary-tactician-explosiveshot',
    build: {
      class: 'Mercenary', ascendancy: 'Tactician', level: 90, nodes: 90, ascNodes: 5,
      keywords: { 'crossbow': 3, 'projectile damage': 3, 'attack speed': 2, 'fire': 2, 'maximum life': 2, 'armour': 1, 'evasion': 1 },
      gear: [
        R('Weapon 1', '+6 Elemental Crossbow, Gemini Crossbow'),
        R('Helmet', 'Armour/Evasion Helmet, Runeforged Gladiatorial Helm'),
        R('Body Armour', 'Armour/Evasion Chest, Runeforged Death Mail'),
        R('Gloves', 'Armour/Evasion Gloves, Runeforged Blacksteel Gauntlets'),
        R('Boots', 'Armour/Evasion Boots, Runeforged Blacksteel Sabatons'),
        R('Amulet', 'Attribute Amulet, Stellar Amulet'),
        R('Ring 1', 'Mana Ring, Lazuli Ring'),
        R('Ring 2', 'Chaos Resistance Ring, Amethyst Ring'),
        R('Belt', 'Belt, Plate Belt'),
        R('Flask 1', 'Potent Ultimate Life Flask of the Distiller'),
      ],
      groups: [
        { active: 'Explosive Shot', supports: ['Rapid Attacks I', 'Fire Penetration I', 'Multishot I', 'Elemental Armament I'], fullDps: true },
        { active: 'Crossbow Shot', supports: [] },
      ],
      main: 1,
    },
  },
];
const check = process.argv.includes('--check');
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));

if (check) {
  const rows = [];
  for (const spec of specs) {
    const file = `tests/fixtures/pob2/${spec.file}.xml`;
    const { results, stderr } = runSequence([
      { method: 'loadBuild', args: { xmlFile: file } },
      { method: 'outputs' },
      { method: 'configOptions' },
      { method: 'exportXml' },
    ]);
    const [load, outs, cfg, exp] = results;
    if (![load, outs, cfg, exp].every((r) => r.ok)) {
      console.error(`${spec.file}: FAILED ${[load, outs, cfg, exp].find((r) => !r.ok).error}`);
      process.exitCode = 1;
      continue;
    }
    const p = outs.result.player;
    const ms = Object.fromEntries([...stderr.matchAll(/^call \d+ (\w+) (\d+) ms$/gm)].map((m) => [m[1], +m[2]]));
    rows.push({
      fixture: spec.file,
      class: load.result.summary.className,
      asc: load.result.summary.ascendClassName,
      level: load.result.summary.level,
      Life: Math.round(p.Life),
      ES: Math.round(p.EnergyShield),
      DPS: Math.round(outs.result.minion?.TotalDPS ?? p.TotalDPS),
      cfgShown: cfg.result.filter((o) => o.shown).length,
      notCounted: outs.result.notCounted.length,
      warnings: load.result.warnings.length + outs.result.warnings.length,
      loadMs: ms.loadBuild,
      outMs: ms.outputs,
    });
  }
  console.table(rows);
  process.exit(process.exitCode ?? 0);
}

mkdirSync(outDir, { recursive: true });
for (const spec of specs) {
  if (only.length && !only.includes(spec.file)) continue;
  const { results } = runSequence([
    { method: 'devMakeBuild', args: spec.build },
    { method: 'exportXml' },
    { method: 'outputs' },
  ]);
  const [made, exported, outs] = results;
  if (outs.ok) {
    const p = outs.result.player;
    const m = outs.result.minion;
    console.log(`  Life=${p.Life} ES=${p.EnergyShield} TotalDPS=${p.TotalDPS} minionDPS=${m?.TotalDPS}`);
  }
  if (!made.ok || !exported.ok) {
    console.error(`${spec.file}: FAILED ${made.error ?? exported.error}`);
    continue;
  }
  writeFileSync(join(outDir, spec.file + '.xml'), exported.result.xml);
  console.log(`${spec.file}: ${JSON.stringify(made.result.summary)} diag=${JSON.stringify(made.result.diag)}`);
}
