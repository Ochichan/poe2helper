// Build compact ID joins, campaign facts, and waystone affixes from two immutable sources.
// REPOE_DATA_DIR accepts an offline copy of the same four upstream files.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { unpackBundle } from './pob2-run.mjs';
import { publishFileSet, withPublishLock } from './pob2-publish.mjs';
import { readReturnedTable } from './extract-pob2-craft-db.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const campaignRevision = '4eb0262760c83dde068921479bfa689bb9d576cd';
const hashes = {
  world_areas: '4fdf5ee3c6a3b283c0f23c7166954ef5f70672c93454b3d318f4de0e398c7802',
  skill_gems: '48b1c8fc2650d44ff73e58c85beb932fec72b71666fc63e1e90797257b740ca2',
  mods: '6e720d269d0ca64907400422f0a352795a03def7c1f90838c5d7a1c8a6a8748b',
  mods_by_base: '281b5258206d61aeeedb1f59d760fe5e5ea65587e9fb204dba95fde541c62880',
};
async function source(name) {
  let bytes;
  if (process.env.REPOE_DATA_DIR) {
    bytes = readFileSync(join(process.env.REPOE_DATA_DIR, name + '.json'));
  } else {
    const url = 'https://raw.githubusercontent.com/repoe-fork/poe2/' + campaignRevision + '/data/' + name + '.json';
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(name + ': ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(bytes).digest('hex') !== hashes[name]) throw new Error('Source checksum mismatch: ' + name);
  return JSON.parse(bytes);
}

function gemIndices(data, gemsLua, repoGems) {
  const skills = new Map([...data.activeSkills, ...data.supportGems].map(g => [g.id, g.name]));
  const candidates = new Map();
  for (const match of gemsLua.matchAll(/\["([^"]+)"\]\s*=\s*\{([\s\S]*?)\n\t\},/g)) {
    const field = name => new RegExp('^\\s*' + name + '\\s*=\\s*"([^"]+)"', 'm').exec(match[2])?.[1];
    const id = field('grantedEffectId');
    const metadata = field('gameId');
    if (metadata && id && skills.get(id) === field('name')) {
      if (!candidates.has(id)) candidates.set(id, new Set());
      candidates.get(id).add(metadata);
    }
  }
  const official = Object.fromEntries([...candidates].filter(([, ids]) => ids.size === 1)
    .map(([id, ids]) => [id, [...ids][0]]));
  const supportsByMeta = new Map(data.supportGems.filter(g => official[g.id]).map(g => [official[g.id], g.id]));
  const recommendations = {};
  for (const g of data.activeSkills) {
    const row = repoGems[official[g.id]];
    if (row?.base_item?.display_name !== g.name || !row.grants_skills?.includes(g.id)) continue;
    const found = (row.recommended_supports ?? []).map(k => supportsByMeta.get(k)).filter(Boolean);
    if (found.length) recommendations[g.id] = [...new Set(found)];
  }
  return { official, recommendations };
}

function campaignIndex(world, quests) {
  const playable = Object.fromEntries(Object.entries(world).filter(([id, a]) =>
    /^G[1-4]_(?:\d|town)/i.test(id) && a.act >= 1 && a.act <= 4 && a.area_level > 0 && a.name));
  const simplify = name => name.toLowerCase().replace(/^the /, '');
  return Object.entries(playable).map(([id, area]) => {
    const rewards = Object.values(quests).filter(q => q.Description === 'Act ' + area.act &&
      simplify(q.Area) === simplify(area.name)).map(q => ({ name: q.Info,
      choices: q.Stat ? [q.Stat] : Object.values(q.Options ?? {}) }));
    return { id, act: area.act, name: area.name, level: area.area_level, waypoint: area.has_waypoint,
      exits: [...new Set(area.connections.filter(other => playable[other]).map(other => playable[other].name))],
      bosses: area.bosses, rewards };
  });
}

function waystones(byBase, mods) {
  const tagsByMod = new Map();
  for (const group of Object.values(byBase.Waystones)) {
    for (const side of ['prefix', 'suffix']) {
      for (const series of Object.values(group.mods[side] ?? {})) {
        for (const [id, weight] of Object.entries(series)) {
          if (!(weight > 0)) continue;
          if (!tagsByMod.has(id)) tagsByMod.set(id, new Set());
          for (const base of group.bases) tagsByMod.get(id).add(base.split('/').pop());
        }
      }
    }
  }
  return [...tagsByMod].map(([id, bases]) => {
    const m = mods[id];
    if (!m?.text || !['prefix', 'suffix'].includes(m.generation_type)) throw new Error('Unknown waystone affix: ' + id);
    return { id, affix: m.name, text: m.text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/[\[\]]/g, ''),
      level: m.required_level, type: m.generation_type === 'prefix' ? 'Prefix' : 'Suffix',
      group: m.groups.join(' / '), tags: [...bases] };
  });
}

const [world, gems, mods, byBase] = await Promise.all(['world_areas','skill_gems','mods','mods_by_base'].map(source));
await withPublishLock(join(root,'.pob2-publish.sqlite'), async () => {
  const temp = mkdtempSync(join(tmpdir(), 'wl-external-data-'));
  try {
    const archive = join(root, 'src-tauri/pob2/pob2-bundle.bin');
    const pin = JSON.parse(readFileSync(join(root, 'src-tauri/pob2/PIN.json')));
    if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== pin.bundleSha256) throw new Error('PoB2 pin mismatch');
    unpackBundle(archive, temp);
    const lua = name => readFileSync(join(temp, 'src/Data', name + '.lua'), 'utf8');
    const localGems = JSON.parse(readFileSync(join(root, 'public/data/poe2-gems.json')));
    const { official, recommendations } = gemIndices(localGems, lua('Gems'), gems);
    // Map exactly the known crafting currency base items, including their distinct grades.
    const baseItems = JSON.parse(readFileSync(join(root, 'scripts/data/craft-base-levels.json'))).entries;
    const currencyName = /^(?:(?:Greater |Perfect )?(?:Exalted Orb|Chaos Orb|Regal Orb|Orb of (?:Transmutation|Augmentation))|Divine Orb|Vaal Orb|Orb of Annulment|(?:Lesser |Greater |Perfect )?Essence of .+|Omen of .+)$/;
    const currencies = Object.fromEntries(Object.entries(baseItems)
      .filter(([id, [name]]) => id.startsWith('Metadata/Items/Currency/') && currencyName.test(name))
      .map(([id, [name]]) => [id, name]));
    if (new Set(Object.values(currencies)).size !== Object.keys(currencies).length) throw new Error('Ambiguous currency names');
    const results = {
      'src/data/exchangeCurrencyIds.json': currencies,
      'src/data/officialGemIds.json': official,
      'src/data/recommendedSupports.json': recommendations,
      'src/data/campaignAreaFacts.json': campaignIndex(world, readReturnedTable(lua('QuestRewards'))),
      'scripts/data/waystone-mods.json': waystones(byBase, mods),
    };
    const files = [];
    for (const [path, result] of Object.entries(results)) {
      if (!Object.keys(result).length) throw new Error('Empty output: ' + path);
      const bytes = JSON.stringify(result) + '\n';
      const target = join(root, path);
      if (process.argv.includes('--verify')) {
        if (readFileSync(target, 'utf8') !== bytes) throw new Error('Stale data: ' + path);
      } else {
        const source = join(temp, path.split('/').pop());
        writeFileSync(source, bytes);
        files.push({ source, target });
      }
      console.log(path, Object.keys(result).length);
    }
    if (files.length) publishFileSet(files, { prepareRoot: root });
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
