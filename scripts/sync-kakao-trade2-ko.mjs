#!/usr/bin/env node
/**
 * Sync official Korean <-> English Path of Exile 2 Trade2 static item dictionary
 * (and optional bilingual stat templates) by joining stable IDs across:
 *   - https://www.pathofexile.com/api/trade2/data/static
 *   - https://poe.kakaogames.com/api/trade2/data/static
 *   - https://www.pathofexile.com/api/trade2/data/stats  (when --stats is passed)
 *   - https://poe.kakaogames.com/api/trade2/data/stats   (when --stats is passed)
 *
 * Usage:
 *   node scripts/sync-kakao-trade2-ko.mjs
 *   node scripts/sync-kakao-trade2-ko.mjs --stats
 *   node scripts/sync-kakao-trade2-ko.mjs --stats-current \
 *     --stats-en=/path/to/global.json --stats-ko=/path/to/kakao.json \
 *     --verified-at=2026-12-11T15:51:24Z
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { parseArgs } from 'node:util';
import { publishFileSet, withPublishLock } from './pob2-publish.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_STATIC_PATH = path.join(ROOT, 'public', 'data', 'poe2-kakao-static-ko.json');

const HEADERS = {
  'User-Agent': 'WraeclastLedger/0.5.0 (official trade2 dictionary sync)',
  Accept: 'application/json',
};

export function parseTrade2SyncOptions(args) {
  const { values } = parseArgs({
    args,
    options: {
      stats: { type: 'boolean' },
      'stats-current': { type: 'boolean' },
      'stats-en': { type: 'string' },
      'stats-ko': { type: 'string' },
      'verified-at': { type: 'string' },
    },
  });
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === 'string' && !value.trim()) throw new Error(`--${name} requires a value.`);
  }
  return values;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function fetchJson(url) {
  const resp = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15_000) });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} from ${url}`);
  }
  return resp.json();
}

async function loadStatSource(inputPath, url) {
  if (inputPath) {
    const resolved = path.resolve(inputPath);
    const bytes = fs.readFileSync(resolved);
    return { payload: JSON.parse(bytes), sha256: sha256(bytes), file: path.basename(resolved) };
  }
  const resp = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15_000) });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} from ${url}`);
  const bytes = Buffer.from(await resp.arrayBuffer());
  return { payload: JSON.parse(bytes), sha256: sha256(bytes), file: null };
}

export function joinTrade2StaticDictionaries(enPayload, krPayload) {
  const enById = new Map();
  for (const group of enPayload?.result ?? []) {
    const category = String(group?.id ?? '').trim();
    for (const entry of group?.entries ?? []) {
      const id = String(entry?.id ?? '').trim();
      const text = String(entry?.text ?? '').trim();
      if (id && text && !enById.has(id)) {
        enById.set(id, { id, category, nameEn: text });
      }
    }
  }

  const items = [];
  const seen = new Set();
  for (const group of krPayload?.result ?? []) {
    const category = String(group?.id ?? '').trim();
    for (const entry of group?.entries ?? []) {
      const id = String(entry?.id ?? '').trim();
      const nameKo = String(entry?.text ?? '').trim();
      if (!id || !nameKo || seen.has(id)) continue;
      const en = enById.get(id);
      if (!en) continue;
      seen.add(id);
      items.push({
        id,
        category: en.category || category,
        nameKo,
        nameEn: en.nameEn,
      });
    }
  }

  items.sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
  return items;
}

// Some hashes describe both maps and areas with different wording. The API
// provides no variant key across locales. Exclude those IDs instead of pairing
// translations by their response order.
function indexStatTemplates(payload) {
  const byId = new Map();
  for (const group of payload?.result ?? []) {
    for (const entry of group?.entries ?? []) {
      const id = String(entry?.id ?? '').trim();
      const text = String(entry?.text ?? '').trim();
      const groupId = String(group.id ?? '').trim();
      if (!id || !text) continue;
      if (!byId.has(id)) byId.set(id, { text, group: groupId });
      else if (byId.get(id)?.text !== text || byId.get(id)?.group !== groupId) byId.set(id, null);
    }
  }
  return byId;
}

export function joinTrade2StatTemplates(enPayload, krPayload) {
  const enById = indexStatTemplates(enPayload);
  const koById = indexStatTemplates(krPayload);
  const pairs = [];
  for (const [id, ko] of koById) {
    const en = enById.get(id);
    if (en && ko && en.group === ko.group) {
      pairs.push({ id, group: ko.group, textKo: ko.text, textEn: en.text });
    }
  }
  return pairs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

async function main() {
  const options = parseTrade2SyncOptions(process.argv.slice(2));
  const writeCurrentStats = options['stats-current'];
  const includeStats = options.stats || writeCurrentStats;
  const enStatsInput = options['stats-en'];
  const koStatsInput = options['stats-ko'];
  if (Boolean(enStatsInput) !== Boolean(koStatsInput)) {
    throw new Error('--stats-en and --stats-ko must be passed together.');
  }
  if ((enStatsInput || koStatsInput) && !includeStats) {
    throw new Error('Local stat sources require --stats or --stats-current.');
  }
  // Current stats are an independently versioned release asset. Never let that
  // command rewrite the static item dictionary as a side effect.
  const statsOnly = writeCurrentStats || Boolean(enStatsInput && koStatsInput);
  const outputs = new Map();
  let items = [];
  let categories = [];
  if (!statsOnly) {
    const [enStatic, krStatic] = await Promise.all([
      fetchJson('https://www.pathofexile.com/api/trade2/data/static'),
      fetchJson('https://poe.kakaogames.com/api/trade2/data/static'),
    ]);
    items = joinTrade2StaticDictionaries(enStatic, krStatic);
    categories = [...new Set(items.map((it) => it.category))];
    if (!items.length) throw new Error('No matching static items in the two API responses.');
    outputs.set(OUT_STATIC_PATH, JSON.stringify({
      source: 'pathofexile.com + poe.kakaogames.com (/api/trade2/data/static)',
      count: items.length,
      categories,
      items,
    }, null, 2) + '\n');
  }
  if (includeStats) {
    const [enStats, krStats] = await Promise.all([
      loadStatSource(enStatsInput, 'https://www.pathofexile.com/api/trade2/data/stats'),
      loadStatSource(koStatsInput, 'https://poe.kakaogames.com/api/trade2/data/stats'),
    ]);
    const pairs = joinTrade2StatTemplates(enStats.payload, krStats.payload);
    if (!pairs.length) throw new Error('No matching stat templates in the two API responses.');
    const output = path.join(ROOT, 'public', 'data', writeCurrentStats
      ? 'poe2-kakao-stats-ko-current.json'
      : 'poe2-kakao-stats-ko.json');
    const canonical = {
      source: 'pathofexile.com + poe.kakaogames.com (/api/trade2/data/stats)',
      count: pairs.length,
      pairs,
    };
    const stats = writeCurrentStats ? {
      source: canonical.source,
      verifiedAt: options['verified-at'] ?? new Date().toISOString(),
      globalSha256: enStats.sha256,
      kakaoSha256: krStats.sha256,
      canonicalSha256: sha256(`${JSON.stringify(canonical)}\n`),
      snapshotSha256: sha256(`${JSON.stringify(canonical, null, 2)}\n`),
      ...(enStats.file && krStats.file ? {
        globalSourceFile: enStats.file,
        kakaoSourceFile: krStats.file,
      } : {}),
      count: canonical.count,
      pairs: canonical.pairs,
    } : canonical;
    outputs.set(output, JSON.stringify(stats) + '\n');
    console.log(`[sync-kakao-trade2-ko] joined ${pairs.length} matched stat templates -> ${path.relative(ROOT, output)}`);
  }
  const staging = fs.mkdtempSync(path.join(tmpdir(), 'wl-trade2-'));
  try {
    const files = Array.from(outputs, ([target, bytes]) => {
      const source = path.join(staging, path.basename(target));
      fs.writeFileSync(source, bytes);
      return { source, target };
    });
    await withPublishLock(path.join(ROOT, '.pob2-publish.sqlite'), () => publishFileSet(files, { prepareRoot: ROOT }));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  if (!statsOnly) {
    console.log(
      `[sync-kakao-trade2-ko] wrote ${items.length} stable-ID Korean<->English static items across ${categories.length} categories -> ${path.relative(ROOT, OUT_STATIC_PATH)}`,
    );
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error('[sync-kakao-trade2-ko] failed:', err);
    process.exit(1);
  });
}
