#!/usr/bin/env node
/**
 * Sync official Korean <-> English Path of Exile 2 Trade2 static item dictionary
 * (and optional stat template coverage audit) by joining stable IDs across:
 *   - https://www.pathofexile.com/api/trade2/data/static
 *   - https://poe.kakaogames.com/api/trade2/data/static
 *   - https://www.pathofexile.com/api/trade2/data/stats  (when --stats is passed)
 *   - https://poe.kakaogames.com/api/trade2/data/stats   (when --stats is passed)
 *
 * Usage:
 *   node scripts/sync-kakao-trade2-ko.mjs
 *   node scripts/sync-kakao-trade2-ko.mjs --stats
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_STATIC_PATH = path.join(ROOT, 'public', 'data', 'poe2-kakao-static-ko.json');

const HEADERS = {
  'User-Agent': 'WraeclastLedger/0.5.0 (official trade2 dictionary sync)',
  Accept: 'application/json',
};

async function fetchJson(url) {
  const resp = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15_000) });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} from ${url}`);
  }
  return resp.json();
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

export function joinTrade2StatTemplates(enPayload, krPayload) {
  const enById = new Map();
  for (const group of enPayload?.result ?? []) {
    for (const entry of group?.entries ?? []) {
      const id = String(entry?.id ?? '').trim();
      const text = String(entry?.text ?? '').trim();
      if (id && text) enById.set(id, text);
    }
  }

  const pairs = [];
  for (const group of krPayload?.result ?? []) {
    const groupId = String(group?.id ?? '').trim();
    for (const entry of group?.entries ?? []) {
      const id = String(entry?.id ?? '').trim();
      const textKo = String(entry?.text ?? '').trim();
      const textEn = enById.get(id);
      if (!id || !textKo || !textEn) continue;
      pairs.push({ id, group: groupId, textKo, textEn });
    }
  }
  return pairs;
}

async function main() {
  const includeStats = process.argv.includes('--stats');
  const [enStatic, krStatic] = await Promise.all([
    fetchJson('https://www.pathofexile.com/api/trade2/data/static'),
    fetchJson('https://poe.kakaogames.com/api/trade2/data/static'),
  ]);

  const items = joinTrade2StaticDictionaries(enStatic, krStatic);
  const categories = [...new Set(items.map((it) => it.category))];
  const payload = {
    source: 'pathofexile.com + poe.kakaogames.com (/api/trade2/data/static)',
    count: items.length,
    categories,
    items,
  };

  fs.mkdirSync(path.dirname(OUT_STATIC_PATH), { recursive: true });
  fs.writeFileSync(OUT_STATIC_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(
    `[sync-kakao-trade2-ko] wrote ${items.length} stable-ID Korean<->English static items across ${categories.length} categories -> ${path.relative(ROOT, OUT_STATIC_PATH)}`,
  );

  if (includeStats) {
    const [enStats, krStats] = await Promise.all([
      fetchJson('https://www.pathofexile.com/api/trade2/data/stats'),
      fetchJson('https://poe.kakaogames.com/api/trade2/data/stats'),
    ]);
    const pairs = joinTrade2StatTemplates(enStats, krStats);
    const byGroup = {};
    for (const p of pairs) {
      byGroup[p.group] = (byGroup[p.group] ?? 0) + 1;
    }
    console.log(`[sync-kakao-trade2-ko] joined ${pairs.length} official stat templates:`, byGroup);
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
