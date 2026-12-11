#!/usr/bin/env node
// Generate compact 1.0.0.1 campaign, Atlas and catalog data from the pinned ExileData archive.
// Download the exact archive/manifest named below, then run:
// node scripts/sync-release-readiness.mjs --archive /path/to/poe2-1.0.0.1.zip --manifest /path/to/manifest.json
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const clientNames = JSON.parse(readFileSync(resolve(ROOT, 'scripts/data/release-client-names-ko.json'), 'utf8'));
const PIN = {
  gameVersion: '1.0.0.1',
  archiveUrl: 'https://data.exiledata.dev/poe2/1.0.0.1/poe2-1.0.0.1.zip',
  manifestUrl: 'https://data.exiledata.dev/poe2/1.0.0.1/manifest.json',
  archiveSha256: 'ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec',
  manifestSha256: '612865107b852d234889072c6e42c760f16acfb19c3757f26ef64577462d5fd0',
};

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  if (process.argv[i].startsWith('--') && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) {
    args.set(process.argv[i], process.argv[++i]);
  }
}
const archive = resolve(args.get('--archive') ?? process.env.EXILEDATA_ARCHIVE ?? 'poe2-1.0.0.1.zip');
const manifestPath = resolve(args.get('--manifest') ?? process.env.EXILEDATA_MANIFEST ?? 'exiledata-manifest.json');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function readPinned(path, expected, label) {
  const bytes = readFileSync(path);
  const actual = sha256(bytes);
  if (actual !== expected) throw new Error(`${label} SHA-256 mismatch: ${actual}`);
  return bytes;
}

const manifestBytes = readPinned(manifestPath, PIN.manifestSha256, 'manifest');
readPinned(archive, PIN.archiveSha256, 'archive');
const manifest = JSON.parse(manifestBytes);
if (manifest.gameVersion !== PIN.gameVersion || manifest.schemaVersion !== '0.2.0') {
  throw new Error(`Unexpected manifest version: ${manifest.gameVersion}/${manifest.schemaVersion}`);
}

function manifestFile(path) {
  const entry = manifest.files.find(file => file.path === path);
  if (!entry?.min?.path || !entry.min.sha256) throw new Error(`Missing pinned manifest entry: ${path}`);
  return entry;
}

function archiveJson(path) {
  const entry = manifestFile(path);
  const member = `poe2-${PIN.gameVersion}/${entry.min.path}`;
  const bytes = execFileSync('unzip', ['-p', archive, member], { maxBuffer: 32 * 1024 * 1024 });
  const actual = sha256(bytes);
  if (actual !== entry.min.sha256) throw new Error(`${member} SHA-256 mismatch: ${actual}`);
  return { data: JSON.parse(bytes), entry };
}

function buildUndirectedAdjacency(groups) {
  const adjacency = new Map();
  for (const group of Object.values(groups ?? {})) {
    for (const passive of group.passives ?? []) {
      const from = String(passive.hash);
      if (!adjacency.has(from)) adjacency.set(from, new Set());
      for (const rawTarget of passive.connections ?? []) {
        const target = String(rawTarget);
        if (!adjacency.has(target)) adjacency.set(target, new Set());
        adjacency.get(from).add(target);
        adjacency.get(target).add(from);
      }
    }
  }
  return adjacency;
}

const BRANCH_BY_ROOT = {
  '25703': 'atlas', '18887': 'ritual', '5477': 'breach', '30679': 'delirium',
  '63227': 'abyss', '14255': 'incursion', '25844': 'expedition',
};

function buildAtlas(source, sourceSha256) {
  const rootIds = source.roots.map(String);
  const adjacency = buildUndirectedAdjacency(source.groups);
  const branchById = new Map();
  for (const rootId of rootIds) {
    const branch = BRANCH_BY_ROOT[rootId];
    if (!branch) throw new Error(`Unexpected Atlas root ${rootId}`);
    const queue = [rootId];
    branchById.set(rootId, branch);
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      for (const next of adjacency.get(queue[cursor]) ?? []) {
        const existing = branchById.get(next);
        if (existing && existing !== branch) throw new Error(`Atlas components overlap at ${next}`);
        if (!existing) {
          branchById.set(next, branch);
          queue.push(next);
        }
      }
    }
  }
  const nodes = {};
  for (const [rawId, passive] of Object.entries(source.passives)) {
    const id = String(rawId);
    const branch = branchById.get(id);
    if (!branch) throw new Error(`Atlas passive ${id} is not connected to a source root`);
    nodes[id] = {
      gameId: passive.id,
      name: passive.name,
      branch,
      kind: passive.is_atlas_root ? 'root' : passive.is_keystone ? 'keystone' : passive.is_notable ? 'notable' : 'small',
      stats: Array.isArray(passive.stat_text) ? passive.stat_text.map(String) : [],
      adj: [...(adjacency.get(id) ?? [])].sort((a, b) => Number(a) - Number(b)),
    };
  }
  const edgeCount = [...adjacency.values()].reduce((sum, next) => sum + next.size, 0) / 2;
  if (Object.keys(nodes).length !== 281 || rootIds.length !== 7 || edgeCount !== 300) {
    throw new Error(`Unexpected Atlas shape: ${Object.keys(nodes).length} nodes, ${rootIds.length} roots, ${edgeCount} edges`);
  }
  return {
    source: `${PIN.archiveUrl}#passive_skill_trees/Atlas.min.json`, manifest: PIN.manifestUrl,
    artifactSha256: PIN.archiveSha256, manifestSha256: PIN.manifestSha256, sourceSha256,
    gameVersion: PIN.gameVersion, nodeCount: Object.keys(nodes).length, edgeCount, rootIds, nodes,
  };
}

function buildCampaignFacts(world) {
  const playable = Object.fromEntries(Object.entries(world).filter(([id, area]) =>
    /^G[56]_(?:\d|town)/.test(id) && !area.name.startsWith('[DNT') && area.area_level > 0));
  const rows = Object.entries(playable).map(([id, area]) => ({
    id, act: area.act, name: area.name, level: area.area_level, waypoint: area.has_waypoint,
    exits: [...new Set(area.connections.filter(other => playable[other]).map(other => playable[other].name))],
    bosses: area.bosses, rewards: [],
  }));
  const areaCount = rows.filter(row => !world[row.id].is_town).length;
  if (areaCount !== 24 || rows.filter(row => row.act === 5).length !== 18 || rows.filter(row => row.act === 6).length !== 8) {
    throw new Error(`Unexpected campaign shape: ${rows.length} rows/${areaCount} playable areas`);
  }
  return rows;
}

const EQUIPMENT_CLASSES = new Set([
  'Body Armour', 'Helmet', 'Gloves', 'Boots', 'TowerShield', 'Buckler', 'Targe', 'CrestShield',
  'Focus', 'Quiver', 'Ring', 'Amulet', 'Belt', 'Jewel', 'Wand', 'Staff', 'Sceptre', 'Claw',
  'Dagger', 'Spear', 'Flail', 'Talisman', 'Bow', 'Crossbow', 'One Hand Sword', 'Two Hand Sword',
  'One Hand Axe', 'Two Hand Axe', 'One Hand Mace', 'Two Hand Mace', 'Warstaff', 'TrapTool',
]);

function buildCatalog(baseItems, uniqueDetails, files) {
  const bases = Object.entries(baseItems).filter(([, base]) =>
    base.release_state === 'released' && base.name && !base.name.startsWith('[DNT') && EQUIPMENT_CLASSES.has(base.item_class))
    .map(([id, base]) => ({ id, nameEn: base.name, itemClass: base.item_class, dropLevel: base.drop_level,
      tags: [...new Set(base.tags ?? [])].sort() }))
    .sort((a, b) => a.nameEn.localeCompare(b.nameEn) || a.id.localeCompare(b.id));
  const uniques = Object.entries(uniqueDetails).map(([id, item]) => ({
    id: `exiledata-unique-${id}`, nameEn: item.name, itemClass: item.item_class, origin: item.origin || null,
  })).sort((a, b) => a.nameEn.localeCompare(b.nameEn) || a.id.localeCompare(b.id));
  if (bases.length !== 1853 || uniques.length !== 517) {
    throw new Error(`Unexpected catalog shape: ${bases.length} bases/${uniques.length} uniques`);
  }
  return {
    source: { gameVersion: PIN.gameVersion, archiveUrl: PIN.archiveUrl, manifestUrl: PIN.manifestUrl,
      artifactSha256: PIN.archiveSha256, manifestSha256: PIN.manifestSha256,
      baseItemsSha256: files.baseItems.min.sha256, uniqueDetailsSha256: files.uniqueDetails.min.sha256,
      baseItemRecords: files.baseItems.records, uniqueRecords: files.uniqueDetails.records },
    bases, uniques,
  };
}

const SLOT_BY_ITEM_CLASS = {
  TowerShield: 'Shield', CrestShield: 'Shield', Targe: 'Shield', Buckler: 'Shield',
  Warstaff: 'Staff', TrapTool: 'Trap',
};

function cleanModText(text) {
  return String(text ?? '').replace(/\[([^|\]]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
}

function midpoint(value) {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && Number.isFinite(value.min) && Number.isFinite(value.max)) {
    return (value.min + value.max) / 2;
  }
  return null;
}

function buildReleaseCraftDb(baseItems, mods, modsByBase, files) {
  const pools = new Map();
  for (const groups of Object.values(modsByBase)) {
    for (const group of Object.values(groups)) {
      const ids = [];
      for (const side of ['prefix', 'suffix']) {
        for (const series of Object.values(group.mods?.[side] ?? {})) {
          for (const [id, enabled] of Object.entries(series)) {
            const mod = mods[id];
            if (enabled > 0 && mod?.text && mod.groups?.length
              && ['prefix', 'suffix'].includes(mod.generation_type) && !ids.includes(id)) ids.push(id);
          }
        }
      }
      if (!ids.length) continue;
      for (const id of group.bases ?? []) {
        const pool = pools.get(id) ?? new Set();
        for (const modId of ids) pool.add(modId);
        pools.set(id, pool);
      }
    }
  }

  const compactPools = {};
  function compactPool(id) {
    const ids = [...pools.get(id)].sort();
    const key = `pool-${sha256(ids.join('\n')).slice(0, 16)}`;
    compactPools[key] ??= ids;
    return key;
  }
  const bases = Object.entries(baseItems).filter(([id, base]) =>
    base.release_state === 'released' && base.name && !base.name.startsWith('[DNT')
      && EQUIPMENT_CLASSES.has(base.item_class) && pools.has(id))
    .map(([id, base]) => {
      const properties = base.properties ?? {};
      const weapon = Object.fromEntries([
        ['PhysicalDamageMin', midpoint(properties.physical_damage_min)],
        ['PhysicalDamageMax', midpoint(properties.physical_damage_max)],
        ['AttackTimeMs', midpoint(properties.attack_time)],
        ['CriticalStrikeChanceBasisPoints', midpoint(properties.critical_strike_chance)],
        ['Range', midpoint(properties.range)],
      ].filter(([, value]) => value !== null));
      const armour = Object.fromEntries([
        ['Armour', midpoint(properties.armour)], ['Evasion', midpoint(properties.evasion)],
        ['EnergyShield', midpoint(properties.energy_shield)], ['Block', midpoint(properties.block)],
      ].filter(([, value]) => value !== null));
      return {
        id, nameEn: base.name, nameKo: clientNames.names[id] ?? null,
        nameKoSource: clientNames.names[id] ? 'game-client' : null,
        slot: SLOT_BY_ITEM_CLASS[base.item_class] ?? base.item_class,
        itemClass: base.item_class, dropLevel: base.drop_level, subType: base.item_class === 'Warstaff' ? 'Warstaff' : null,
        tags: [...new Set(base.tags ?? [])].sort(), requirements: base.requirements ?? {}, hidden: false,
        implicit: (base.implicit_text ?? []).filter(Boolean).join('\n'), weapon, armour,
        socketLimit: properties.socket_limit ?? 0, dataVersion: PIN.gameVersion,
        probabilityModel: 'unavailable', calculatorSupported: false,
        poolKey: compactPool(id),
      };
    }).sort((a, b) => a.nameEn.localeCompare(b.nameEn) || a.id.localeCompare(b.id));
  const usedModIds = new Set(Object.values(compactPools).flat());
  const releaseMods = [...usedModIds].map(id => {
    const mod = mods[id];
    const type = mod.generation_type === 'prefix' ? 'Prefix' : mod.generation_type === 'suffix' ? 'Suffix' : null;
    if (!type || !mod.text || !mod.groups?.length) throw new Error(`Incomplete release equipment mod: ${id}`);
    return {
      id, type, affix: mod.name ?? '', group: mod.groups[0], level: mod.required_level, tier: null,
      statOrder: [], weightKey: mod.spawn_weights.map(row => row.tag),
      weightVal: mod.spawn_weights.map(row => row.weight), modTags: mod.implicit_tags ?? [],
      lines: [cleanModText(mod.text)], stats: [], dataVersion: PIN.gameVersion,
    };
  }).sort((a, b) => a.id.localeCompare(b.id));
  if (bases.length !== 1852 || releaseMods.length !== 1628 || Object.keys(compactPools).length !== 79) {
    throw new Error(`Unexpected release craft shape: ${bases.length} bases/${releaseMods.length} mods/${Object.keys(compactPools).length} pools`);
  }
  return {
    schemaVersion: 1,
    source: { gameVersion: PIN.gameVersion, archiveUrl: PIN.archiveUrl, manifestUrl: PIN.manifestUrl,
      artifactSha256: PIN.archiveSha256, manifestSha256: PIN.manifestSha256,
      baseItemsSha256: files.baseItems.min.sha256, modsSha256: files.mods.min.sha256,
      modsByBaseSha256: files.modsByBase.min.sha256 },
    bases, pools: compactPools, mods: releaseMods,
  };
}

function buildBloodforgedSuffixes(mods) {
  const rows = Object.entries(mods).filter(([, mod]) =>
    mod.implicit_tags.some(tag => tag.startsWith('conquerors_') && tag.endsWith('_mod')))
    .map(([id, mod]) => ({
      id, level: mod.required_level, text: mod.text, groups: mod.groups,
      factionTags: mod.implicit_tags.filter(tag => tag.startsWith('conquerors_') && tag.endsWith('_mod')),
      spawnWeights: mod.spawn_weights,
    })).sort((a, b) => a.id.localeCompare(b.id));
  if (rows.length !== 67 || rows.some(row => row.level !== 65)) {
    throw new Error(`Unexpected bloodforged suffix shape: ${rows.length}`);
  }
  return {
    source: `${PIN.archiveUrl}#mods.min.json`, gameVersion: PIN.gameVersion,
    artifactSha256: PIN.archiveSha256, manifestSha256: PIN.manifestSha256,
    sourceSha256: manifestFile('mods.json').min.sha256,
    probabilityAvailable: false,
    rows,
  };
}

const atlasFile = archiveJson('passive_skill_trees/Atlas.json');
const worldFile = archiveJson('world_areas.json');
const baseItemsFile = archiveJson('base_items.json');
const uniqueDetailsFile = archiveJson('unique_details.json');
const modsFile = archiveJson('mods.json');
const modsByBaseFile = archiveJson('mods_by_base.json');
const generated = {
  'src/data/poe2AtlasSource.json': buildAtlas(atlasFile.data, atlasFile.entry.min.sha256),
  'src/data/campaignAreaFacts10.json': buildCampaignFacts(worldFile.data),
  'src/data/poe2ReleaseCatalog.json': buildCatalog(baseItemsFile.data, uniqueDetailsFile.data, {
    baseItems: baseItemsFile.entry, uniqueDetails: uniqueDetailsFile.entry,
  }),
  'src/data/bloodforgedSuffixes.json': buildBloodforgedSuffixes(modsFile.data),
  'public/data/poe2-release-craft-db.json': buildReleaseCraftDb(
    baseItemsFile.data, modsFile.data, modsByBaseFile.data,
    { baseItems: baseItemsFile.entry, mods: modsFile.entry, modsByBase: modsByBaseFile.entry },
  ),
};

for (const [relative, value] of Object.entries(generated)) {
  const target = join(ROOT, relative);
  const bytes = `${JSON.stringify(value)}\n`;
  if (process.argv.includes('--verify')) {
    if (readFileSync(target, 'utf8') !== bytes) throw new Error(`Stale release data: ${relative}`);
  } else {
    writeFileSync(target, bytes);
  }
  console.log(`${process.argv.includes('--verify') ? 'verified' : 'wrote'} ${relative}`);
}
