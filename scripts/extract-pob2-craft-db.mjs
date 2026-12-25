#!/usr/bin/env node
// Build an offline craft index from the pinned PoB2 data and committed dictionaries.
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncShopBaseNames } from './generate-shop-base-names.mjs';
import { unpackBundle } from './pob2-run.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(ROOT, 'public/data');
const read = file => readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const output = join(dataDir, 'poe2-craft-db.json');

// Only the literal table syntax in GGG's generated item data is accepted. Unknown syntax must
// fail a sync instead of executing upstream code or silently dropping a field.
function parseTable(source) {
  const scanner = /\s+|--[^\n]*|"(?:\\.|[^"\\])*"|\[\[[\s\S]*?\]\]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z_]\w*|[{}[\]=,]/gy;
  const tokens = [];
  for (let offset = 0; offset < source.length;) {
    const token = scanner.exec(source);
    if (!token) throw new Error('Unsupported Lua token at ' + source.slice(offset, offset + 60));
    offset = scanner.lastIndex;
    if (!/^\s|^--/.test(token[0])) tokens.push(token[0]);
  }
  let at = 0;
  function expect(token) {
    if (tokens[at++] !== token) throw new Error('Expected ' + token + ' near ' + tokens.slice(at - 3, at + 5).join(' '));
  }
  function value() {
    const token = tokens[at++];
    if (token === '{') {
      const table = Object.create(null);
      let index = 1;
      while (tokens[at] !== '}') {
        let key;
        if (tokens[at] === '[') {
          at++;
          key = value();
          expect(']');
          expect('=');
        } else if (tokens[at + 1] === '=') {
          key = tokens[at++];
          expect('=');
        } else {
          key = index++;
        }
        table[key] = value();
        if (tokens[at] !== '}') expect(',');
      }
      at++;
      return table;
    }
    if (token?.startsWith('"')) return JSON.parse(token);
    if (token?.startsWith('[[')) return token.slice(2, -2).replace(/^\r?\n/, '');
    if (token === 'true' || token === 'false') return token === 'true';
    if (/^-?\d/.test(token)) return Number(token);
    throw new Error('Unsupported Lua value ' + token);
  }
  const parsed = value();
  if (at !== tokens.length) throw new Error('Unexpected trailing Lua tokens');
  return parsed;
}

function entries(data, subdir) {
  return readdirSync(join(data, subdir)).filter(f => f.endsWith('.lua')).sort()
    .map(f => [basename(f, '.lua'), read(join(data, subdir, f))]);
}

export function readReturnedTable(source) {
  const start = source.match(/^return\s+(?=\{)/m);
  if (!start) throw new Error('Missing returned table');
  return parseTable(source.slice(start.index + start[0].length));
}

function readBaseTable(source) {
  // Convert a generated series of itemBases["..."] = { ... } statements to one literal table.
  const wrapper = /^\s*return function\s*\(itemBases\)\s*([\s\S]*?)\s*end\s*$/m;
  const body = source.match(wrapper)?.[1];
  if (body === undefined) throw new Error('Unknown base table wrapper');
  return parseTable('{' + body.replace(/^itemBases\[/gm, '[').replace(/^}/gm, '},') + '}');
}

function addTiers(bases, mods) {
  const observed = new Map(mods.map(mod => [mod.id, new Set()]));
  const tagSets = new Set(bases.filter(b => !['Charm', 'Flask', 'Jewel', 'Transcendent Limb'].includes(b.slot))
    .map(base => JSON.stringify(base.tags)));
  for (const tagSet of tagSets) {
    const tags = new Set(JSON.parse(tagSet));
    const bySeries = new Map();
    for (const mod of mods) {
      const pos = mod.weightKey.findIndex(tag => tags.has(tag));
      if (!(mod.weightVal[pos] > 0)) continue;
      const series = mod.type + '/' + mod.statOrder.join(',');
      if (!bySeries.has(series)) bySeries.set(series, []);
      bySeries.get(series).push(mod);
    }
    for (const series of bySeries.values()) {
      series.sort((a, b) => b.level - a.level);
      for (const [i, mod] of series.entries()) {
        // Same-level variants do not define a reproducible ordering in PoB2.
        const tied = series[i - 1]?.level === mod.level || series[i + 1]?.level === mod.level;
        observed.get(mod.id).add(tied ? null : i + 1);
      }
    }
  }
  for (const mod of mods) {
    const tiers = observed.get(mod.id);
    mod.tier = tiers.size === 1 ? tiers.values().next().value : null;
  }
}

function extract(data, pin, names, templates, verifiedItems) {
  const dropLevels = json(join(ROOT, 'scripts/data/craft-base-levels.json')).entries;
  function nameFields(nameEn, kind) {
    if (kind && Object.hasOwn(verifiedItems[kind], nameEn)) {
      return { nameEn, nameKo: verifiedItems[kind][nameEn], nameKoSource: 'trade2-items' };
    }
    const match = names.get(nameEn);
    return { nameEn, nameKo: match?.nameKo ?? null, nameKoSource: match?.source ?? null };
  }
  const bases = [];
  for (const [, file] of entries(data, 'Bases')) {
    for (const [id, base] of Object.entries(readBaseTable(file))) {
      bases.push({
        id, ...nameFields(base.name, 'bases'), slot: base.type,
        dropLevel: dropLevels[id]?.[0] === base.name ? dropLevels[id][1] : null, subType: base.subType ?? null,
        tags: Object.keys(base.tags).filter(k => base.tags[k]).sort(), requirements: base.req,
        hidden: base.hidden ?? false, implicit: base.implicit ?? '', weapon: base.weapon ?? {},
        armour: base.armour ?? {}, socketLimit: base.socketLimit ?? 0,
      });
    }
  }

  function makeMod(id, mod) {
    const weightKey = Object.values(mod.weightKey);
    const weightVal = Object.values(mod.weightVal);
    if (weightKey.length !== weightVal.length) {
      throw new Error('Invalid mod fields for ' + id);
    }
    const stats = Object.entries(mod.tradeHashes).map(([tradeHash, lines]) => {
      const template = templates.get('explicit.stat_' + tradeHash);
      return { tradeHash, textEn: template?.textEn ?? null, textKo: template?.textKo ?? null, lines: Object.values(lines) };
    });
    return {
      id, type: mod.type ?? null, affix: mod.affix, group: mod.group, level: mod.level, tier: null,
      statOrder: Object.values(mod.statOrder), weightKey, weightVal, modTags: Object.values(mod.modTags),
      lines: Object.keys(mod).filter(k => /^\d+$/.test(k)).map(k => mod[k]), stats,
    };
  }
  const corruptionMods = Object.entries(readReturnedTable(read(join(data, 'ModCorrupted.lua')))).map(([id, mod]) => ({
    id, level: mod.level, weightKey: Object.values(mod.weightKey), weightVal: Object.values(mod.weightVal),
    lines: Object.keys(mod).filter(key => /^\d+$/.test(key)).map(key => mod[key]),
  }));
  const mods = Object.entries(readReturnedTable(read(join(data, 'ModItem.lua')))).map(([id, mod]) => makeMod(id, mod));
  if (mods.some(mod => !['Prefix', 'Suffix'].includes(mod.type))) throw new Error('Unknown equipment affix type');
  addTiers(bases, mods);
  // Keep special pools separate: their eligibility tags and affix limits differ from equipment.
  const specialMods = [];
  for (const [slot, file] of [['Jewel', 'ModJewel'], ['Flask', 'ModFlask'], ['Charm', 'ModCharm']]) {
    const source = readReturnedTable(read(join(data, file + '.lua')));
    for (const [id, value] of Object.entries(source)) {
      specialMods.push({ ...makeMod(slot + '/' + id, value), slot });
    }
  }
  const waystones = json(join(ROOT, 'scripts/data/waystone-mods.json'));
  const waystoneIds = [...new Set(waystones.flatMap(m => m.tags))].sort();
  for (const tag of waystoneIds) {
    const id = 'Metadata/Items/Maps/' + tag;
    const level = dropLevels[id];
    if (!level) throw new Error('Missing waystone base: ' + id);
    bases.push({ id, ...nameFields(level[0], 'bases'), slot: 'Waystone', subType: null, dropLevel: level[1],
      tags: [tag], requirements: {}, hidden: false, implicit: '', weapon: {}, armour: {}, socketLimit: 0 });
  }
  for (const mod of waystones) {
    // RePoE resolves the source weights by base. The group is the only published series key here.
    const series = waystones.findIndex(other => other.group === mod.group && other.type === mod.type);
    specialMods.push({ id: 'Waystone/' + mod.id, slot: 'Waystone', type: mod.type, affix: mod.affix, group: mod.group,
      level: mod.level, tier: null, weightKey: mod.tags, weightVal: mod.tags.map(() => 1),
      statOrder: [series], modTags: [], lines: mod.text.split('\n'), stats: [] });
  }
  const essences = Object.entries(readReturnedTable(read(join(data, 'Essence.lua')))).map(([id, essence]) => ({
    id, ...nameFields(essence.name), type: essence.type, tierLevel: essence.tierLevel, mods: essence.mods,
  }));
  const known = new Set(mods.map(mod => mod.id));
  const exclusive = readReturnedTable(read(join(data, 'ModItemExclusive.lua')));
  const referenced = new Set(essences.flatMap(essence => Object.values(essence.mods)));
  const essenceOnlyMods = [];
  const unresolvedEssenceModIds = [];
  for (const id of referenced) {
    if (known.has(id)) continue;
    if (exclusive[id]) essenceOnlyMods.push(makeMod(id, exclusive[id]));
    // PoB2 skips unrepresented passive_hash mods such as EssenceGrantedPassive.
    else unresolvedEssenceModIds.push(id);
  }
  const uniques = [];
  const baseSlots = new Map(bases.map(base => [base.nameEn, base.slot]));
  for (const [category, file] of entries(data, 'Uniques')) {
    for (const raw of Object.values(readReturnedTable(file))) {
      const rawText = raw.trim();
      const [nameEn, ...lines] = rawText.split(/\r?\n/);
      const variants = lines.filter(line => line.startsWith('Variant: '));
      const currentVariant = variants.indexOf('Variant: Current') + 1;
      const versions = lines.filter(line => line.startsWith('Version: '));
      const currentVersion = versions.indexOf('Version: Current') + 1;
      const candidates = lines.flatMap(line => {
        const tag = /^\{(variant|version):([\d,]+)\}/.exec(line);
        const name = tag ? line.slice(tag[0].length) : line;
        return baseSlots.has(name) ? [{ name, kind: tag?.[1], ids: tag?.[2].split(',').map(Number) }] : [];
      });
      if (!nameEn || !candidates.length) throw new Error('Unknown unique base: ' + nameEn);
      const baseNames = [...new Set(candidates.map(base => base.name))];
      const baseName = candidates.find(base =>
        !base.ids || (base.kind === 'version' ? base.ids.includes(currentVersion) : base.ids.includes(currentVariant))
      )?.name ?? null;
      const slot = baseSlots.get(baseName ?? baseNames[0]);
      const id = [category, nameEn, baseNames.join('|')].join('/');
      uniques.push({ id, ...nameFields(nameEn, 'uniques'), baseName, baseNames, slot, rawText });
    }
  }
  for (const list of [bases, [...mods, ...specialMods], essences, uniques]) {
    if (!list.length || new Set(list.map(row => row.id)).size !== list.length) throw new Error('Empty data or duplicate IDs: ' + list[0]?.id);
  }
  return { schemaVersion: 1, pob2Commit: pin.commit, bases, mods, specialMods, corruptionMods, essences, essenceOnlyMods, unresolvedEssenceModIds, uniques };
}

export function buildCraftDb() {
  const archive = join(ROOT, 'src-tauri/pob2/pob2-bundle.bin');
  const pin = json(join(ROOT, 'src-tauri/pob2/PIN.json'));
  if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== pin.bundleSha256) {
    throw new Error('PoB2 bundle does not match the pinned SHA-256');
  }
  const names = new Map();
  // This curated catalog predates Trade2 sync. Keep provenance distinct in the output.
  const catalog = read(join(ROOT, 'src/data/poe2ItemCatalog.ts'));
  for (const match of catalog.matchAll(/nameKo: '([^'\n]+)',\s*nameEn: (['"])(.*?)\2,/g)) {
    names.set(match[3].replace(/\\'/g, "'"), { nameKo: match[1], source: 'catalog' });
  }
  for (const item of json(join(dataDir, 'poe2-kakao-static-ko.json')).items) {
    names.set(item.nameEn, { nameKo: item.nameKo, source: 'trade2' });
  }
  const templates = new Map(json(join(dataDir, 'poe2-kakao-stats-ko.json')).pairs.map(row => [row.id, row]));
  const tmp = mkdtempSync(join(tmpdir(), 'wl-craft-db-'));
  try {
    unpackBundle(archive, tmp);
    return extract(join(tmp, 'src/Data'), pin, names, templates, json(join(ROOT, 'scripts/data/craft-item-names.json')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = buildCraftDb();
  const bytes = JSON.stringify(db) + '\n';
  if (process.argv.includes('--verify')) {
    if (read(output) !== bytes) throw new Error('Stale craft DB. Run node scripts/extract-pob2-craft-db.mjs');
  } else {
    writeFileSync(output, bytes);
  }
  syncShopBaseNames({ legacy: db });
  console.log(`craft-db: ${db.bases.length} bases, ${db.mods.length} mods, ${db.essences.length} essences, ${db.uniques.length} uniques`);
}
