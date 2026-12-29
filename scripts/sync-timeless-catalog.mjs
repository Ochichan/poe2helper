#!/usr/bin/env node
/**
 * Generates public/data/poe2-timeless-catalog.json deterministically from local pinned sources:
 *   - src-tauri/pob2/pob2-bundle.bin (LegionPassives.lua, Misc.lua, Data.lua)
 *   - src-tauri/pob2/PIN.json
 *   - public/data/pob2/1_0/poe2-tree.json (1_0 tree, 60 jewel sockets)
 *   - public/data/poe2-tree.json (0_5 tree, 12 jewel sockets)
 *   - public/data/poe2-kakao-stats-ko-current.json (stat_3418580811|21..28)
 *   - scripts/data/timeless-ko-overrides.json (PoE2 1.0.1 official Korean names + 25 Desecrated overrides)
 *
 * Usage:
 *   node scripts/sync-timeless-catalog.mjs
 *   node scripts/sync-timeless-catalog.mjs --verify
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pinPath = join(root, 'src-tauri', 'pob2', 'PIN.json');
const bundlePath = join(root, 'src-tauri', 'pob2', 'pob2-bundle.bin');
const tree10Path = join(root, 'public', 'data', 'pob2', '1_0', 'poe2-tree.json');
const tree05Path = join(root, 'public', 'data', 'poe2-tree.json');
const kakaoStatsPath = join(root, 'public', 'data', 'poe2-kakao-stats-ko-current.json');
const koOverridesPath = join(root, 'scripts', 'data', 'timeless-ko-overrides.json');
const outPath = join(root, 'public', 'data', 'poe2-timeless-catalog.json');

const HEROIC_LEADERS = [
  { id: 1, nameEn: 'Vorana', nameKo: '보라나', keystoneId: 'kalguur_keystone_1', tradeStatId: 'explicit.stat_3418580811|21' },
  { id: 2, nameEn: 'Medved', nameKo: '메드베드', keystoneId: 'kalguur_keystone_2', tradeStatId: 'explicit.stat_3418580811|22' },
  { id: 3, nameEn: 'Olroth', nameKo: '올로스', keystoneId: 'kalguur_keystone_3', tradeStatId: 'explicit.stat_3418580811|23' },
];

const HATE_LEADERS = [
  { id: 1, nameEn: 'Amanamu', nameKo: '아마나무', keystoneId: 'abyss_keystone_1', tradeStatId: 'explicit.stat_3418580811|24' },
  { id: 2, nameEn: 'Kulemak', nameKo: '쿨레막', keystoneId: 'abyss_keystone_2', tradeStatId: 'explicit.stat_3418580811|25' },
  { id: 3, nameEn: 'Kurgal', nameKo: '쿠르갈', keystoneId: 'abyss_keystone_3', tradeStatId: 'explicit.stat_3418580811|26' },
  { id: 4, nameEn: 'Tecrod', nameKo: '테크로드', keystoneId: 'abyss_keystone_4', tradeStatId: 'explicit.stat_3418580811|27' },
  { id: 5, nameEn: 'Ulaman', nameKo: '울라만', keystoneId: 'abyss_keystone_5', tradeStatId: 'explicit.stat_3418580811|28' },
];

// abyss_notable_22 (Buried Animosity) has spawn_weight = 0 in PoE 2 1.0.1 timeless_jewels.json.
const UNROLLABLE_NOTABLE_IDS = new Set(['abyss_notable_22']);

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function readBundleFiles(gzBuf, wantedPaths) {
  const raw = gunzipSync(gzBuf);
  if (raw.subarray(0, 6).toString('ascii') !== 'WLPK1\n') {
    throw new Error('Invalid pob2-bundle.bin WLPK1 magic');
  }
  const count = raw.readUInt32LE(6);
  let off = 10;
  const out = new Map();
  for (let i = 0; i < count; i += 1) {
    const plen = raw.readUInt16LE(off);
    off += 2;
    const rel = raw.subarray(off, off + plen).toString('utf8');
    off += plen;
    const dlen = raw.readUInt32LE(off);
    off += 4;
    if (wantedPaths.has(rel)) {
      out.set(rel, raw.subarray(off, off + dlen).toString('utf8'));
    }
    off += dlen;
  }
  return out;
}

function parseLegionPassivesLua(src) {
  const nodesStart = src.indexOf('["nodes"]');
  if (nodesStart < 0) throw new Error('LegionPassives.lua missing ["nodes"] table');
  const nodesPart = src.slice(nodesStart);
  const blocks = nodesPart.split(/\n\t\t\},\n\t\t\{/);
  const nodes = [];
  for (const block of blocks) {
    const idMatch = /\["id"\]\s*=\s*"([^"]+)"/.exec(block);
    const dnMatch = /\["dn"\]\s*=\s*"([^"]+)"/.exec(block);
    if (!idMatch || !dnMatch) continue;
    const id = idMatch[1];
    if (!id.startsWith('kalguur_') && !id.startsWith('abyss_')) continue;
    const sdMatch = /\["sd"\]\s*=\s*\{([\s\S]*?)\n\t\t\t\},/.exec(block);
    const sd = sdMatch ? [...sdMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
    const isKeystone = /\["ks"\]\s*=\s*true/.test(block);
    const isNotable = /\["not"\]\s*=\s*true/.test(block);
    nodes.push({ id, nameEn: dnMatch[1], statsEn: sd, isKeystone, isNotable });
  }
  return nodes;
}

function numericSuffix(id) {
  const m = /(\d+)$/.exec(id);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

function isAttributeSmallNode(node) {
  if (node.kind !== 'small') return false;
  if (/^(Attribute|Strength|Dexterity|Intelligence)$/i.test(node.name)) return true;
  return node.stats.some((s) => /^\+\d+ to (?:any Attribute|Strength|Dexterity|Intelligence)$/i.test(s.trim()));
}

function buildSocketMap(tree, effectiveRadius) {
  const r2 = effectiveRadius * effectiveRadius;
  const sockets = {};
  const allNodes = Object.values(tree.nodes);
  for (const socketId of tree.jewelSocketIds) {
    const center = tree.nodes[socketId];
    if (!center) continue;
    const notableIds = [];
    const keystoneIds = [];
    const smallIds = [];
    const attributeSmallIds = [];
    let nearestNotableId = null;
    let nearestDist2 = Infinity;

    for (const nd of allNodes) {
      if (nd.asc || nd.isOnlyImage || nd.id === socketId) continue;
      const dx = nd.x - center.x;
      const dy = nd.y - center.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      if (nd.kind === 'notable') {
        notableIds.push(nd.id);
        if (d2 < nearestDist2) {
          nearestDist2 = d2;
          nearestNotableId = nd.id;
        }
      } else if (nd.kind === 'keystone') {
        keystoneIds.push(nd.id);
      } else if (nd.kind === 'small') {
        if (isAttributeSmallNode(nd)) attributeSmallIds.push(nd.id);
        else smallIds.push(nd.id);
      }
    }

    const numSort = (a, b) => Number(a) - Number(b);
    notableIds.sort(numSort);
    keystoneIds.sort(numSort);
    smallIds.sort(numSort);
    attributeSmallIds.sort(numSort);

    sockets[socketId] = {
      socketId,
      nearNotableId: nearestNotableId,
      notableIds,
      keystoneIds,
      smallIds,
      attributeSmallIds,
    };
  }
  return sockets;
}

export function generateTimelessCatalog() {
  const pin = JSON.parse(readFileSync(pinPath, 'utf8'));
  const bundleGz = readFileSync(bundlePath);
  const koOverridesRaw = readFileSync(koOverridesPath);
  const koOverrides = JSON.parse(koOverridesRaw.toString('utf8'));
  const kakaoStatsRaw = readFileSync(kakaoStatsPath, 'utf8');
  const kakaoStats = JSON.parse(kakaoStatsRaw);
  const statPairs = Array.isArray(kakaoStats) ? kakaoStats : kakaoStats.pairs ?? [];
  const tradeStatById = new Map(statPairs.map((entry) => [entry.id, entry]));

  const luaFiles = readBundleFiles(
    bundleGz,
    new Set([
      'src/Data/TimelessJewelData/LegionPassives.lua',
      'src/Data/Misc.lua',
      'src/Modules/Data.lua',
    ]),
  );

  const legionLua = luaFiles.get('src/Data/TimelessJewelData/LegionPassives.lua');
  const miscLua = luaFiles.get('src/Data/Misc.lua');
  const dataLua = luaFiles.get('src/Modules/Data.lua');
  if (!legionLua || !miscLua || !dataLua) {
    throw new Error('Missing required Lua files inside pob2-bundle.bin');
  }

  const multMatch = /\["PassiveTreeJewelDistanceMultiplier"\]\s*=\s*([0-9.]+)/.exec(miscLua);
  const veryLargeMatch = /outer\s*=\s*(\d+)[^}\n]*label\s*=\s*"Very Large"/.exec(dataLua);
  if (!multMatch || !veryLargeMatch) {
    throw new Error('Could not read Very Large jewel radius or distance multiplier from PoB2 bundle');
  }
  const distanceMultiplier = Number(multMatch[1]);
  const veryLargeBaseRadius = Number(veryLargeMatch[1]);
  const veryLargeEffectiveRadius = Math.round(veryLargeBaseRadius * distanceMultiplier * 1000) / 1000;

  const parsedNodes = parseLegionPassivesLua(legionLua);
  const byId = new Map(parsedNodes.map((n) => [n.id, n]));
  const koMap = koOverrides.koreanByNameEn ?? {};

  const localizeNode = (node) => {
    const ko = koMap[node.nameEn];
    return {
      id: node.id,
      nameEn: node.nameEn,
      nameKo: ko?.nameKo ?? node.nameEn,
      statsEn: node.statsEn,
      statsKo: ko?.statsKo?.length ? ko.statsKo : node.statsEn,
    };
  };

  const heroicNotables = parsedNodes
    .filter((n) => n.id.startsWith('kalguur_notable'))
    .sort((a, b) => numericSuffix(a.id) - numericSuffix(b.id))
    .map((n) => ({ ...localizeNode(n), rollable: !UNROLLABLE_NOTABLE_IDS.has(n.id) }));

  const hateNotables = parsedNodes
    .filter((n) => n.id.startsWith('abyss_notable_'))
    .sort((a, b) => numericSuffix(a.id) - numericSuffix(b.id))
    .map((n) => ({ ...localizeNode(n), rollable: !UNROLLABLE_NOTABLE_IDS.has(n.id) }));

  if (heroicNotables.length !== 37) {
    throw new Error(`Expected 37 Kalguur notables, got ${heroicNotables.length}`);
  }
  const rollableHate = hateNotables.filter((n) => n.rollable);
  if (rollableHate.length !== 29) {
    throw new Error(`Expected 29 rollable Abyss notables, got ${rollableHate.length}`);
  }

  const buildLeaders = (defs) =>
    defs.map((leader) => {
      const ks = byId.get(leader.keystoneId);
      if (!ks || !ks.isKeystone) {
        throw new Error(`Missing keystone ${leader.keystoneId} in LegionPassives.lua`);
      }
      const tradeEntry = tradeStatById.get(leader.tradeStatId);
      if (!tradeEntry) {
        throw new Error(`Missing trade stat ${leader.tradeStatId} in poe2-kakao-stats-ko-current.json`);
      }
      return {
        id: leader.id,
        nameEn: leader.nameEn,
        nameKo: leader.nameKo,
        tradeStatId: leader.tradeStatId,
        tradeTextEn: tradeEntry.textEn,
        tradeTextKo: tradeEntry.textKo,
        keystone: localizeNode(ks),
      };
    });

  const desecratedOverrides = (koOverrides.desecratedOverrides ?? []).map((item) => ({
    id: item.id,
    hash: item.hash,
    nameEn: item.nameEn,
    nameKo: item.nameKo,
    statsEn: item.statsEn,
    statsKo: item.statsKo,
  }));
  if (desecratedOverrides.length !== 25) {
    throw new Error(`Expected 25 Desecrated overrides, got ${desecratedOverrides.length}`);
  }

  const tree10 = JSON.parse(readFileSync(tree10Path, 'utf8'));
  const tree05 = JSON.parse(readFileSync(tree05Path, 'utf8'));

  return {
    schemaVersion: 1,
    provenance: {
      generatedBy: 'scripts/sync-timeless-catalog.mjs',
      pob2Repo: pin.repo,
      pob2Commit: pin.commit,
      pob2BundleSha256: pin.bundleSha256,
      koOverridesSha256: sha256(koOverridesRaw),
      veryLargeBaseRadius,
      distanceMultiplier,
      veryLargeEffectiveRadius,
    },
    families: {
      heroic: {
        id: 'heroic',
        nameEn: 'Heroic Tragedy',
        nameKo: '영웅적인 비극',
        baseTypeEn: 'Timeless Jewel',
        baseTypeKo: '무궁한 주얼',
        conquerorGroupEn: 'Kalguur',
        conquerorGroupKo: '칼구르',
        seedMin: 100,
        seedMax: 8000,
        radiusLabel: 'Very Large',
        effectiveRadius: veryLargeEffectiveRadius,
        supportsTribute: false,
        supportsDesecrated: false,
        leaders: buildLeaders(HEROIC_LEADERS),
        notables: heroicNotables,
      },
      hate: {
        id: 'hate',
        nameEn: 'Undying Hate',
        nameKo: '죽지 않는 증오',
        baseTypeEn: 'Timeless Jewel',
        baseTypeKo: '무궁한 주얼',
        conquerorGroupEn: 'Abyssals',
        conquerorGroupKo: '심연의 존재들',
        seedMin: 79,
        seedMax: 30977,
        radiusLabel: 'Very Large',
        effectiveRadius: veryLargeEffectiveRadius,
        supportsTribute: true,
        supportsDesecrated: true,
        tributePerSmall: 5,
        tributePerAttribute: 3,
        leaders: buildLeaders(HATE_LEADERS),
        notables: hateNotables,
      },
    },
    desecratedOverrides,
    sockets: {
      '1_0': buildSocketMap(tree10, veryLargeEffectiveRadius),
      '0_5': buildSocketMap(tree05, veryLargeEffectiveRadius),
    },
  };
}

function main() {
  const verify = process.argv.includes('--verify');
  const catalog = generateTimelessCatalog();
  const serialized = JSON.stringify(catalog, null, 2) + '\n';

  if (verify) {
    if (!existsSync(outPath)) {
      console.error('Missing public/data/poe2-timeless-catalog.json; run: node scripts/sync-timeless-catalog.mjs');
      process.exit(1);
    }
    const existing = readFileSync(outPath, 'utf8');
    if (existing !== serialized) {
      console.error('public/data/poe2-timeless-catalog.json is out of sync with pinned sources; run: node scripts/sync-timeless-catalog.mjs');
      process.exit(1);
    }
    const s10 = Object.keys(catalog.sockets['1_0']).length;
    const s05 = Object.keys(catalog.sockets['0_5']).length;
    console.log(
      `ok: poe2-timeless-catalog.json verified (heroic=${catalog.families.heroic.notables.length}, hate=${catalog.families.hate.notables.length}, overrides=${catalog.desecratedOverrides.length}, sockets 1_0=${s10} / 0_5=${s05}, r=${catalog.provenance.veryLargeEffectiveRadius})`,
    );
    return;
  }

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, serialized, 'utf8');
  const s10 = Object.keys(catalog.sockets['1_0']).length;
  const n10 = Object.values(catalog.sockets['1_0']).reduce((sum, s) => sum + s.notableIds.length, 0);
  const s05 = Object.keys(catalog.sockets['0_5']).length;
  console.log(
    `wrote: public/data/poe2-timeless-catalog.json (heroic=${catalog.families.heroic.notables.length}, hate=${catalog.families.hate.notables.length}, overrides=${catalog.desecratedOverrides.length}, 1_0=${s10} sockets / ${n10} notables, 0_5=${s05} sockets, r=${catalog.provenance.veryLargeEffectiveRadius})`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
