// Derived search and guide indices only. Run through sync-release-readiness.mjs with --coin-data.
import { strict as assert } from 'node:assert';

function recommendations(gems, runtime) {
  const ids = runtime.guideGemIds;
  const visibleIds = skills => new Set(skills.filter(skill => skill.name && !skill.name.includes('[DNT')).map(skill => skill.id));
  const active = visibleIds(runtime.activeSkills);
  const supports = visibleIds(runtime.supportGems);
  const supportByItem = new Map();
  for (const [item, gem] of Object.entries(gems)) {
    if (gem.base_item.release_state !== 'released' || gem.gem_type !== 'support') continue;
    const effects = gem.grants_skills.filter(id => supports.has(id) && ids[id] === item);
    // Several gems grant both a support and a triggered skill. Never guess which to link.
    if (effects.length === 1) supportByItem.set(item, effects[0]);
  }
  const result = {};
  for (const [item, gem] of Object.entries(gems)) {
    if (gem.base_item.release_state !== 'released' || !['active', 'spirit'].includes(gem.gem_type)) continue;
    if (!gem.grants_skills?.some(id => active.has(id) && ids[id] === item)) continue;
    const found = (gem.recommended_supports ?? []).map(id => supportByItem.get(id)).filter(Boolean);
    if (found.length) result[item] = [...new Set(found)];
  }
  assert.equal(Object.keys(result).length, 585);
  return result;
}

function uniqueNames(rows) {
  const unique = new Map();
  for (const [name, value] of rows) {
    if (name) unique.set(name, unique.has(name) ? null : value);
  }
  return unique;
}

function exchangeItems(bases, dictionary, skillGems, guideGemNames) {
  const ids = uniqueNames(Object.entries(bases).map(([id, base]) => [base.name, id]));
  const labels = uniqueNames(dictionary.items.map(item => [item.nameEn, item.nameKo]));
  const result = {};
  for (const [nameEn, nameKo] of labels) {
    const id = ids.get(nameEn);
    if (id && nameKo) result[id] = { nameEn, nameKo };
  }
  // Live Trade2 /data/static removed LineageSupportGems in 1.0.1; keep released lineage
  // support gems mapped via ExileData skill_gems + Kakao Trade2 guideGemNames.
  for (const [id, gem] of Object.entries(skillGems ?? {})) {
    if (result[id] || !gem?.is_lineage || gem.base_item?.release_state !== 'released') continue;
    const nameEn = gem.base_item?.display_name;
    const nameKo = nameEn ? guideGemNames?.[nameEn] : null;
    if (bases[id] && nameEn && nameKo) result[id] = { nameEn, nameKo };
  }
  return result;
}

const objectives = new Map([
  ['Place Explosives & Activate the Detonator', '폭발물을 설치하고 기폭기 작동'],
  ['Clear out all monsters in the Hideout', '은신처의 모든 몬스터 처치'],
  ['Activate the Precursor Beacon', '선대의 신호기 활성화'],
  ['Find and activate the Precursor Beacon', '선대의 신호기를 찾아 활성화'],
  ['Activate the Corrupted Precursor Beacon.', '타락한 선대의 신호기 활성화'],
  ['Defeat the enemy Forces', '적 병력 처치'],
  ['Defeat the enemy Commander', '적 지휘관 처치'],
  ['Sit on the Throne to claim the Castle', '왕좌에 앉아 성 점령'],
  ['Find and use the Rotten Satchel Charge', '썩은 가방 폭탄을 찾아 사용'],
  ["Open Kamasa's Treasury", '카마사의 보물고 열기'],
  ['Explore the Dark Mists', '어두운 안개 탐색'],
  ['Defeat the Imprisoned Boss', '갇힌 보스 처치'],
  ['Destroy the Breach and Escape', '균열을 파괴하고 탈출'],
  ['Activate the Fragmented Mirror', '조각난 거울 활성화'],
  ['Activate Runed Megaliths and complete the Boss Gauntlet', '룬 거석을 활성화하고 보스 연전 완료'],
  ['Take an Item from the Nameless Seer', '이름 없는 예언자에게서 아이템 받기'],
  ['Take an Item from the Elder Madox', '장로 매독스에게서 아이템 받기'],
  ['Take an Item from the Kaladi, the Water Priestess', '물의 여사제 칼라디에게서 아이템 받기'],
]);

function endgameMaps(maps, world, monsters) {
  const result = [];
  for (const [id, map] of Object.entries(maps)) {
    const area = world[id];
    if (!area.name || area.name.includes('[DNT')) continue;
    const bosses = area.bosses.map(key => monsters[key].name).filter(name => name && !name.includes('[DNT'));
    const goal = map.objective_description?.replace('<<endgame_objective_bullet_point>> ', '');
    if (goal) assert.ok(objectives.has(goal), 'Unknown map objective: ' + goal);
    if (goal || bosses.length) {
      result.push({ id, name: area.name, bosses: [...new Set(bosses)], goal, goalKo: objectives.get(goal) });
    }
  }
  assert.equal(result.length, 217);
  return result;
}

function coinOptions(mods, lua, trade, cleanText) {
  const explicit = new Map(trade.pairs.filter(row => row.group === 'explicit').map(row => [row.id, row]));
  const shape = text => cleanText(text).toLowerCase().replace(/\(?[+-]?\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?\)?/g, '#')
    .replace(/\+#/g, '#').replace(/\s+/g, ' ').trim();
  const result = [];
  for (const line of lua.split('\n')) {
    const match = /^\s*\["([^"]+)"\] = \{ type = "(Prefix|Suffix)".*? level = (\d+),.*?tradeHashes = \{ (.*)/.exec(line);
    if (!match) continue;
    const [, id, side, level, hashes] = match;
    const mod = mods[id];
    assert.equal(mod.domain, 'assassin_coin');
    assert.equal(mod.generation_type, side.toLowerCase());
    assert.equal(mod.required_level, Number(level));
    assert.ok(mod.text);
    const text = cleanText(mod.text);
    const stats = [...hashes.matchAll(/\[(\d+)\] = /g)].map(([, hash]) => explicit.get('explicit.stat_' + hash));
    // A translated trade template is only a label. Keep all original numeric ranges visible.
    const ko = stats.length && stats.every(Boolean) && shape(stats.map(s => s.textEn).join(' ')) === shape(text)
      ? stats.map(s => s.textKo).join(' / ') : null;
    result.push({ id, side, level: mod.required_level, text, ko });
  }
  assert.equal(new Set(result.map(row => row.id)).size, 329);
  return result;
}

export function launchSupplements(source, bases, mods, coinLua, readJson, cleanText) {
  const data = file => source.archiveJson(file + '.json').data;
  const runtime = readJson('public/data/pob2/1_0/poe2-gems.json');
  const trade = readJson('public/data/poe2-kakao-stats-ko-current.json');
  const dictionary = readJson('public/data/poe2-kakao-static-ko.json');
  const guideGemNames = readJson('src/data/guideGemNames.json');
  const skillGems = data('skill_gems');
  return {
    'src/data/guideSupports10.json': recommendations(skillGems, runtime),
    'src/data/exchangeItems10.json': exchangeItems(bases, dictionary, skillGems, guideGemNames),
    'src/data/launchReferences.json': {
      gameVersion: source.pin.gameVersion,
      coins: coinOptions(mods, coinLua, trade, cleanText),
      areas: endgameMaps(data('endgame_maps'), data('world_areas'), data('monsters')),
    },
  };
}
