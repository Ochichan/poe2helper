#!/usr/bin/env node
/**
 * Sync and compact PathOfBuilding-PoE2 game data into public/data/*.json.
 * Usage:
 *   node scripts/sync-pob2-data.mjs
 *   POB2_TREE_VERSION=1_0 node scripts/sync-pob2-data.mjs
 *   POB2_REPO=owner/fork POB2_COMMIT=<full-sha> POB2_TREE_VERSION=1_0 node scripts/sync-pob2-data.mjs
 */
import { shopBaseNames, shopNamesFile } from './generate-shop-base-names.mjs';
import { buildCraftDb, readReturnedTable } from './extract-pob2-craft-db.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishFileSet, withPublishLock } from './pob2-publish.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'data');
const PIN_PATH = path.join(ROOT, 'src-tauri', 'pob2', 'PIN.json');
const PUBLISH_LOCK_PATH = path.join(ROOT, '.pob2-publish.sqlite');
const OUTPUT_FILES = [
  { name: shopNamesFile, target: path.join(OUT_DIR, shopNamesFile) },
  { name: 'poe2-craft-db.json', target: path.join(OUT_DIR, 'poe2-craft-db.json') },
  { name: 'poe2-tree.json', target: path.join(OUT_DIR, 'poe2-tree.json') },
  { name: 'poe2-gems.json', target: path.join(OUT_DIR, 'poe2-gems.json') },
  { name: 'poe2-socketables.json', target: path.join(OUT_DIR, 'poe2-socketables.json') },
  { name: 'pob2CodecClasses.json', target: path.join(ROOT, 'src', 'data', 'pob2CodecClasses.json') },
];

export const DEFAULT_TREE_VERSION = '0_5';
const TREE_VERSION = process.env.POB2_TREE_VERSION || DEFAULT_TREE_VERSION;
if (!/^\d+_\d+$/.test(TREE_VERSION)) throw new Error(`invalid POB2_TREE_VERSION: ${TREE_VERSION}`);

export function resolvePob2Source(pin, env = process.env) {
  const repo = env.POB2_REPO || pin.repo;
  const commit = env.POB2_COMMIT || pin.commit;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error(`invalid PoB2 repository: ${repo}`);
  }
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error('PoB2 source must use a full 40-character commit SHA');
  }
  return { repo, commit };
}

let activeSource;
let baseRaw;
const CACHE_ROOT = path.resolve(process.env.POB2_CACHE_DIR || path.join(os.tmpdir(), 'poe2helper-pob2-cache'));

export function pob2CachePath(relUrl, source = activeSource, treeVersion = TREE_VERSION, cacheRoot = CACHE_ROOT) {
  if (!source) throw new Error('PoB2 source has not been selected');
  const normalized = path.posix.normalize(relUrl);
  if (normalized.startsWith('../') || normalized === '..' || path.posix.isAbsolute(normalized)) {
    throw new Error(`invalid PoB2 source path: ${relUrl}`);
  }
  const key = createHash('sha256').update(`${source.repo}\0${source.commit}\0${treeVersion}\0${normalized}`).digest('hex');
  return path.join(cacheRoot, source.repo, source.commit, treeVersion, `${key}-${path.posix.basename(normalized)}`);
}

async function fetchOrRead(relUrl) {
  const cachePath = pob2CachePath(relUrl);
  if (fs.existsSync(cachePath) && !process.env.FORCE_DOWNLOAD) {
    return fs.readFileSync(cachePath, 'utf8');
  }
  const url = `${baseRaw}/${relUrl}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to fetch ${url} (${resp.status})`);
  const text = await resp.text();
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  const stagingPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(stagingPath, text, 'utf8');
    fs.renameSync(stagingPath, cachePath);
  } finally {
    fs.rmSync(stagingPath, { force: true });
  }
  return text;
}

const CLASS_KO = {
  Ranger: { nameKo: '레인저', attr: '민첩', startNodeId: '50459', str: 7, dex: 15, int: 7 },
  Huntress: { nameKo: '헌트리스', attr: '민첩', startNodeId: '50459', str: 7, dex: 15, int: 7 },
  Warrior: { nameKo: '워리어', attr: '힘', startNodeId: '47175', str: 15, dex: 7, int: 7 },
  Mercenary: { nameKo: '머서너리', attr: '힘 · 민첩', startNodeId: '50986', str: 11, dex: 11, int: 7 },
  Druid: { nameKo: '드루이드', attr: '힘 · 지능', startNodeId: '61525', str: 11, dex: 7, int: 11 },
  Witch: { nameKo: '위치', attr: '지능', startNodeId: '54447', str: 7, dex: 7, int: 15 },
  Sorceress: { nameKo: '소서리스', attr: '지능', startNodeId: '54447', str: 7, dex: 7, int: 15 },
  Monk: { nameKo: '몽크', attr: '민첩 · 지능', startNodeId: '44683', str: 7, dex: 11, int: 11 },
  Duelist: { nameKo: '듀얼리스트' },
  Shadow: { nameKo: '쉐도우', attr: '민첩 · 지능', startNodeId: '44683', str: 7, dex: 11, int: 11 },
};

const ASC_KO = {
  Deadeye: '데드아이',
  Pathfinder: '패스파인더',
  Amazon: '아마존',
  'Spirit Walker': '영혼 방랑자',
  Ritualist: '의식술사',
  Titan: '타이탄',
  Warbringer: '워브링어',
  'Smith of Kitava': '키타바의 대장장이',
  Tactician: '전술가',
  Witchhunter: '위치헌터',
  'Gemling Legionnaire': '젬링 군단병',
  Oracle: '오라클',
  Shaman: '샤먼',
  Infernalist: '인퍼널리스트',
  'Blood Mage': '블러드 메이지',
  Lich: '리치',
  'Abyssal Lich': '심연의 리치',
  Stormweaver: '스톰위버',
  Chronomancer: '크로노맨서',
  'Disciple of Varashta': '바라쉬타의 제자',
  'Martial Artist': '무술가',
  Invoker: '인보커',
  'Acolyte of Chayula': '차율라의 수행사제',
  Knight: '나이트',
  'Master at Arms': '마스터 앳 암즈',
  Assassin: '어쌔신',
  Infiltrator: '인필트레이터',
};

const SKILL_NAME_KO = {
  'Arc': '아크',
  'Spark': '스파크',
  'Ice Nova': '얼음 폭발',
  'Frostbolt': '서리구체',
  'Fireball': '화염구',
  'Comet': '혜성',
  'Flame Wall': '화염 벽',
  'Lightning Arrow': '번개 화살',
  'Lightning Rod': '피뢰침',
  'Gas Arrow': '독가스 화살',
  'Poisonburst Arrow': '독성 폭발 화살',
  'Ice Shot': '얼음 사격',
  'Galvanic Shards': '전격 파편',
  'Shockburst Rounds': '감전 폭발 탄환',
  'Explosive Grenade': '폭발 수류탄',
  'Rapid Shot': '속사',
  'Rolling Slam': '구르기 강타',
  'Leap Slam': '도약 강타',
  'Earthquake': '지진',
  'Sunder': '분쇄',
  'Hammer of the Gods': '신들의 망치',
  'Tempest Flurry': '폭풍 연타',
  'Ice Strike': '얼음 일격',
  'Falling Thunder': '낙뢰',
  'Charged Staff': '충전된 육척봉',
  'Whirling Assault': '회전 강습',
  'Essence Drain': '정수 흡수',
  'Contagion': '전염',
  'Detonate Dead': '시체 폭발',
  'Unearth': '발굴',
  'Bonestorm': '뼈 폭풍',
  'Skeletal Arsonist': '해골 방화범',
  'Skeletal Sniper': '해골 저격수',
  'Skeletal Frost Mage': '해골 냉기 마법사',
  'Skeletal Storm Mage': '해골 폭풍 마법사',
  'Raging Spirits': '격노의 유령',
  'Lightning Spear': '번개 창',
  'Rake': '할퀴기',
  'Twister': '회오리',
  'Glacial Lance': '빙하의 창',
  'Wind Dancer': '바람의 무희',
  'Herald of Ice': '얼음의 전령',
  'Herald of Thunder': '천둥의 전령',
  'Herald of Ash': '재의 전령',
  'Cast on Freeze': '동결 시 시전',
  'Cast on Shock': '감전 시 시전',
  'Cast on Critical': '치명타 시 시전',
  'Archmage': '대마법사',
  'Grim Feast': '음산한 연회',
  'Blink': '점멸',
  'Blasphemy': '신성 모독',
  'Volcanic Fissure': '화산 균열',
  'Vine Arrow': '덩굴 화살',
  'Tornado': '토네이도',
};

const SUPPORT_NAME_KO = {
  'Elemental Focus': '원소 집중',
  'Concentrated Area': '집중 효과 (범위)',
  'Concentrated Effect': '집중 효과',
  'Controlled Destruction': '제어된 파괴',
  'Rapid Casting I': '신속 시전 I',
  'Rapid Casting II': '신속 시전 II',
  'Rapid Casting III': '신속 시전 III',
  'Rapid Attacks I': '신속 공격 I',
  'Rapid Attacks II': '신속 공격 II',
  'Rapid Attacks III': '신속 공격 III',
  'Arcane Tempo': '비전 속도',
  'Martial Tempo': '무술 속도',
  'Brutality I': '포악성 I',
  'Brutality II': '포악성 II',
  'Brutality III': '포악성 III',
  'Heft': '육중함',
  'Primal Armament': '원시 무장',
  'Lightning Attunement': '번개 조율',
  'Cold Attunement': '냉기 조율',
  'Fire Attunement': '화염 조율',
  'Close Combat I': '근접 전투 I',
  'Close Combat II': '근접 전투 II',
  'Scattershot': '산탄',
  'Fork': '갈래',
  'Chain I': '연쇄 I',
  'Chain II': '연쇄 II',
  'Pierce I': '관통 I',
  'Pierce II': '관통 II',
  'Magnified Area I': '확대 효과 I',
  'Magnified Area II': '확대 효과 II',
  'Considerate Casting': '신중한 시전',
  'Supercritical': '초임계 치명타',
  'Inevitable Critical': '필연적 치명타',
  'Pinpoint Critical': '정밀 치명타',
  'Ambush': '매복',
  'Execute I': '처형 I',
  'Execute II': '처형 II',
  'Crescendo I': '크레센도 I',
  'Crescendo II': '크레센도 II',
  'Spell Echo': '주문 메아리',
  'Unleash': '해방',
  'Minion Mastery': '소환수 숙련',
  'Feeding Frenzy I': '포식 광란 I',
  'Feeding Frenzy II': '포식 광란 II',
  'Meat Shield': '고기 방패',
  'Inspiration': '영감',
  'Persistence': '지속성',
  'Swift Affliction I': '신속한 고통 I',
  'Swift Affliction II': '신속한 고통 II',
  'Deadly Poison I': '치명적 중독 I',
  'Deadly Poison II': '치명적 중독 II',
  'Chaos Mastery': '카오스 숙련',
  'Fire Penetration': '화염 관통',
  'Cold Penetration': '냉기 관통',
  'Lightning Penetration': '번개 관통',
  'Acceleration': '가속',
  'Hourglass': '모래시계',
  'Overcharge': '과충전',
  'Biting Frost': '매서운 서리',
  'Immolate': '화형',
  'Lacerate': '열상',
  'Ruthless': '무자비 (기절)',
  'Fist of War I': '전쟁의 주먹 I',
  'Fist of War II': '전쟁의 주먹 II',
  'Rising Tempest': '솟구치는 폭풍',
  'Considered Casting': '신중한 시전',
  "Zerphi's Infamy": '제르피의 악명',
  'Alignment I': '정렬 I',
  'Alignment II': '정렬 II',
  'Momentum': '추진력',
  'Exploit Weakness': '약점 공략',
  'Heavy Swing': '강타 휘두르기',
  'Long Fuse I': '긴 도화선 I',
  'Long Fuse II': '긴 도화선 II',
  'Retaliate I': '반격 I',
  'Retaliate II': '반격 II',
  'Combo Finisher I': '연계 마무리 I',
  'Combo Finisher II': '연계 마무리 II',
  'Urgent Totems I': '긴급 토템 I',
  'Urgent Totems II': '긴급 토템 II',
  'Urgent Totems III': '긴급 토템 III',
  'Overabundance': '과잉',
  'Arcane Surge': '비전 쇄도',
  'Spell Echo': '주문 메아리',
  'Unleash': '해방',
  'Inspiration': '영감',
  'Hourglass': '모래시계',
  'Execute': '처형',
  'Biting Frost': '혹한의 서리',
  'Immolate': '제물',
  'Innervate': '자극',
  'Deliberation': '심사숙고',
  'Wildshards': '야생 파편',
  'Ricochet': '도탄',
  'Conduction': '전도',
  'Glaciation': '빙결화',
  'Searing Flame': '타오르는 화염',
  'Ambush': '매복',
  'Deadly Poison': '치명적인 중독',
  'Upheaval': '격변',
  'Fist of War': '전쟁의 주먹',
  'Lightning Mastery': '번개 숙련',
  'Fire Mastery': '화염 숙련',
  'Cold Mastery': '냉기 숙련',
  'Physical Mastery': '물리 숙련',
  'Chaos Mastery': '카오스 숙련',
  'Minion Mastery': '소환수 숙련',
  'Minion Pact I': '소환수 서약 I',
  'Minion Pact II': '소환수 서약 II',
  'Longshot I': '원거리 사격 I',
  'Longshot II': '원거리 사격 II',
  'Rageforged I': '분노 벼림 I',
  'Rageforged II': '분노 벼림 II',
  'Window of Opportunity I': '기회의 창 I',
  'Window of Opportunity II': '기회의 창 II',
  'Bidding I': '명령 집행 I',
  'Bidding II': '명령 집행 II',
  'Bleed I': '출혈 I',
  'Bleed II': '출혈 II',
  'Bleed III': '출혈 III',
  'Bleed IV': '출혈 IV',
  'Bloodlust': '피의 갈망',
  'Crazed Minions': '광폭한 소환수',
  'Danse Macabre': '죽음의 무도',
  'Deadly Herald': '치명적인 전령',
  'Execute I': '처형 I',
  'Execute II': '처형 II',
  'Execute III': '처형 III',
  'Profanity I': '모독 I',
  'Profanity II': '모독 II',
  'Pursuit I': '추격 I',
  'Pursuit II': '추격 II',
  'Pursuit III': '추격 III',
  'Retreat I': '후퇴 사격 I',
  'Retreat II': '후퇴 사격 II',
  'Retreat III': '후퇴 사격 III',
  'Sacrificial Offering': '희생의 제물',
  'Zenith I': '정점 I',
  'Zenith II': '정점 II',
  'Fire Penetration I': '화염 관통 I',
  'Fire Penetration II': '화염 관통 II',
  'Cold Penetration I': '냉기 관통 I',
  'Cold Penetration II': '냉기 관통 II',
  'Lightning Penetration I': '번개 관통 I',
  'Lightning Penetration II': '번개 관통 II',
  'Elemental Armament I': '원소 무장 I',
  'Elemental Armament II': '원소 무장 II',
  'Elemental Armament III': '원소 무장 III',
  'Biting Frost I': '혹한의 서리 I',
  'Biting Frost II': '혹한의 서리 II',
  'Burgeon I': '발아 I',
  'Burgeon II': '발아 II',
  'Clash': '격돌',
  'Fluke': '요행',
  "Ixchel's Torment": '익셸의 고통',
  'Delayed Reaction': '지연 반응',
  "Rigwald's Ferocity": '리그월드의 흉포함',
  "Varashta's Blessing": '바라쉬타의 축복',
  "Arakaali's Lust": '아라칼리의 갈망',
  'Cadence': '운율',
  'Muster': '소집',
  'Culmination I': '절정 I',
  'Culmination II': '절정 II',
};

// The 1.0 export is a literal Lua table. Convert only sequence fields to
// zero-based arrays; group and passive IDs must keep their original keys.
export function readPobTreeLua(raw) {
  const tree = readReturnedTable(raw);
  const sequence = table => {
    const keys = Object.keys(table);
    if (!keys.every((key, i) => key === String(i + 1))) throw new Error('Sparse PoB2 tree sequence');
    return Object.values(table);
  };
  tree.classes = sequence(tree.classes);
  for (const cls of tree.classes) cls.ascendancies = sequence(cls.ascendancies);
  for (const node of Object.values(tree.nodes)) {
    for (const field of ['connections', 'stats', 'classesStart']) {
      if (node[field]) node[field] = sequence(node[field]);
    }
  }
  const c = tree.constants;
  c.orbitRadii = sequence(c.orbitRadii);
  c.skillsPerOrbit = sequence(c.skillsPerOrbit);
  c.orbitAnglesByOrbit = sequence(c.orbitAnglesByOrbit).map(sequence);
  return tree;
}

export function compactTree(t, treeVersion) {
  const orbitRadii = t.constants.orbitRadii;
  const skillsPerOrbit = t.constants.skillsPerOrbit;
  const orbitAnglesByOrbit = t.constants.orbitAnglesByOrbit;

  // PoB2 Lua tables are 1-indexed; when exported as a JSON array, group ID `g` lives at `t.groups[g - 1]`!
  const groupById = new Map();
  if (Array.isArray(t.groups)) {
    for (let i = 0; i < t.groups.length; i++) {
      const g = t.groups[i];
      if (g && typeof g.x === 'number') groupById.set(String(i + 1), g);
    }
  } else {
    for (const [gid, g] of Object.entries(t.groups)) {
      if (g && typeof g.x === 'number') groupById.set(String(gid), g);
    }
  }

  const nodes = {};
  const edgeSet = new Set();
  const edges = [];

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

  for (const [id, n] of Object.entries(t.nodes)) {
    if (id === 'root') continue;
    const grp = groupById.get(String(n.group));
    if (!grp) continue;
    const orbit = n.orbit ?? 0;
    const orbitIndex = n.orbitIndex ?? 0;
    const r = orbitRadii[orbit] ?? 0;
    const angles = orbitAnglesByOrbit[orbit];
    const angle = angles && angles[orbitIndex] !== undefined
      ? angles[orbitIndex]
      : (2 * Math.PI * orbitIndex) / Math.max(1, skillsPerOrbit[orbit] || 1);

    const x = Math.round(grp.x + r * Math.sin(angle));
    const y = Math.round(grp.y - r * Math.cos(angle));

    let kind = 'small';
    if (n.classesStart && n.classesStart.length) kind = 'start';
    else if (n.isKeystone) kind = 'keystone';
    else if (n.isJewelSocket) kind = 'jewel';
    else if (n.isAscendancyStart) kind = 'ascStart';
    else if (n.ascendancyName && n.isNotable) kind = 'ascNotable';
    else if (n.ascendancyName) kind = 'ascSmall';
    else if (n.isNotable) kind = 'notable';

    if (!n.ascendancyName) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    nodes[id] = {
      id,
      name: n.name || (kind === 'jewel' ? 'Jewel Socket' : 'Passive'),
      x,
      y,
      kind,
      asc: n.ascendancyName || undefined,
      ...Object.fromEntries(['containJewelSocket', 'isFreeAllocate', 'isMultipleChoiceOption', 'isMultipleChoice', 'isOnlyImage']
        .filter(flag => n[flag]).map(flag => [flag, true])),
      stats: Array.isArray(n.stats) ? n.stats : [],
      adj: [],
      group: n.group,
      orbit,
      orbitIndex,
    };
  }

  // Build undirected adjacency and unique same-layer visual edges matching official PoB2 PassiveTree:BuildConnector
  for (const [id, n] of Object.entries(t.nodes)) {
    if (!nodes[id] || !Array.isArray(n.connections)) continue;
    for (const conn of n.connections) {
      const targetId = String(conn.id);
      if (!nodes[targetId] || targetId === id) continue;
      const aNode = nodes[id];
      const bNode = nodes[targetId];
      if (!aNode.adj.includes(targetId)) aNode.adj.push(targetId);
      if (!bNode.adj.includes(id)) bNode.adj.push(id);

      // Official PoB2 rule: never draw visual connectors across ascendancy boundaries
      if ((aNode.asc || '') !== (bNode.asc || '')) continue;

      const pairKey = id < targetId ? `${id}:${targetId}` : `${targetId}:${id}`;
      if (!edgeSet.has(pairKey)) {
        edgeSet.add(pairKey);
        const connOrbit = Number(conn.orbit || 0);
        if (connOrbit !== 0 && orbitRadii[Math.abs(connOrbit)]) {
          // Signed inter-group / highway orbit arc (preserve directed [id, targetId] order for sign!)
          edges.push([id, targetId, 0, connOrbit]);
        } else if (aNode.group === bNode.group && aNode.orbit === bNode.orbit && aNode.orbit > 0 && connOrbit === 0) {
          // Same-group circular orbit arc around groupCenters[group]
          edges.push([id, targetId, aNode.group, aNode.orbit]);
        } else {
          edges.push([id, targetId]);
        }
      }
    }
  }

  const groupCenters = {};
  for (const [gid, g] of groupById.entries()) {
    groupCenters[gid] = [Math.round(g.x), Math.round(g.y)];
  }

  const classes = buildClassRecords(t, nodes, treeVersion);

  // Prune disconnected proxy/hidden nodes (e.g., Sinister Jewel Socket / anoint-only placeholders with 0 edges)
  for (const [id, nd] of Object.entries(nodes)) {
    if (nd.adj.length === 0 && nd.kind !== 'start' && nd.kind !== 'ascStart') {
      delete nodes[id];
    }
  }

  const jewelSocketIds = Object.values(nodes)
    .filter((n) => n.kind === 'jewel' && n.adj.length > 0)
    .map((n) => n.id);

  for (const cls of classes) {
    if (!nodes[cls.startNodeId] || ![cls.baseStr, cls.baseDex, cls.baseInt].every((v) => Number.isFinite(v) && v > 0)) {
      throw new Error(`Missing class start or base attributes for ${cls.name} in ${treeVersion}`);
    }
  }
  if (!classes.length || !edges.length) throw new Error('Parsed tree has no classes or edges');
  return {
    version: treeVersion,
    bounds: { minX, maxX, minY, maxY },
    orbitRadii,
    classes,
    jewelSocketIds,
    groupCenters,
    nodes,
    edges,
  };
}

async function buildTree(outputDir) {
  const treeDir = `TreeData/${TREE_VERSION}`;
  const tree = TREE_VERSION === '1_0'
    ? readPobTreeLua(await fetchOrRead(`${treeDir}/tree.lua`))
    : JSON.parse(await fetchOrRead(`${treeDir}/tree.json`));
  const output = compactTree(tree, TREE_VERSION);
  const outPath = path.join(outputDir, 'poe2-tree.json');
  fs.writeFileSync(outPath, JSON.stringify(output), 'utf8');
  fs.writeFileSync(path.join(outputDir, 'pob2CodecClasses.json'), JSON.stringify(buildCodecClasses(tree, TREE_VERSION)), 'utf8');
  console.log(`[tree] version=${TREE_VERSION} nodes=${Object.keys(output.nodes).length} edges=${output.edges.length} classes=${output.classes.length} sockets=${output.jewelSocketIds.length}`);
}

export function buildCodecClasses(tree, treeVersion) {
  const classes = {};
  for (const cls of tree.classes || []) {
    if (!cls.name || !Number.isInteger(cls.integerId) || cls.integerId <= 0) {
      throw new Error(`Missing PoB2 XML class name or integerId for ${cls.name || '<unnamed>'} in ${treeVersion}`);
    }
    if (classes[cls.name]) throw new Error(`Duplicate PoB2 XML class ${cls.name} in ${treeVersion}`);
    const ascendancies = {};
    for (const [offset, asc] of (cls.ascendancies || []).entries()) {
      const name = asc.name || asc.id;
      if (!name || !asc.internalId) {
        throw new Error(`Missing PoB2 XML ascendancy name or internalId for ${cls.name} at index ${offset + 1} in ${treeVersion}`);
      }
      if (ascendancies[name]) throw new Error(`Duplicate PoB2 XML ascendancy ${cls.name}/${name} in ${treeVersion}`);
      ascendancies[name] = { index: offset + 1, internalId: asc.internalId };
    }
    classes[cls.name] = { id: cls.integerId, ascendancies };
  }
  if (!Object.keys(classes).length) throw new Error(`Parsed no PoB2 XML classes for ${treeVersion}`);
  return { version: treeVersion, classes };
}

function classAttribute(baseStr, baseDex, baseInt) {
  const max = Math.max(baseStr, baseDex, baseInt);
  if (max <= 0) return '';
  const labels = [];
  if (baseStr === max) labels.push('힘');
  if (baseDex === max) labels.push('민첩');
  if (baseInt === max) labels.push('지능');
  return labels.join(' · ');
}

export function buildClassRecords(tree, nodes, treeVersion) {
  const classes = (tree.classes || []).map((c) => {
    const meta = CLASS_KO[c.name];
    const legacyMeta = treeVersion === '0_5' ? meta : undefined;
    const baseStr = Number(c.base_str ?? legacyMeta?.str ?? 0);
    const baseDex = Number(c.base_dex ?? legacyMeta?.dex ?? 0);
    const baseInt = Number(c.base_int ?? legacyMeta?.int ?? 0);
    const classStartNode = Object.entries(tree.nodes || {}).find(([, node]) => node.classesStart?.includes(c.name));
    const ascendancies = (c.ascendancies || []).map((a) => {
      const startNode = Object.values(nodes).find((nd) => nd.asc === a.name && nd.kind === 'ascStart');
      return {
        id: a.id || a.name,
        name: a.name,
        nameKo: ASC_KO[a.name] || a.name,
        startNodeId: startNode?.id || null,
      };
    });
    return {
      id: c.name,
      name: c.name,
      nameKo: meta?.nameKo || c.name,
      attr: classAttribute(baseStr, baseDex, baseInt) || meta?.attr || '',
      startNodeId: classStartNode?.[0] || (treeVersion === '0_5' ? meta?.startNodeId : null) || null,
      baseStr,
      baseDex,
      baseInt,
      ascendancies,
    };
  });

  // The 0.5 UI shipped a Shadow preview before upstream had a Shadow class record.
  // Keep that legacy dataset stable, but never invent the class for later trees.
  if (treeVersion === '0_5' && !classes.some((c) => c.id === 'Shadow')) {
    classes.push({
      id: 'Shadow',
      name: 'Shadow',
      nameKo: '쉐도우 (1.0)',
      attr: '민첩 · 지능',
      startNodeId: '44683',
      baseStr: 7,
      baseDex: 11,
      baseInt: 11,
      ascendancies: [
        { id: 'Assassin', name: 'Assassin', nameKo: '암살자 (1.0)', startNodeId: null },
        { id: 'Infiltrator', name: 'Infiltrator', nameKo: '침투자 (1.0)', startNodeId: null },
      ],
    });
  }
  return classes;
}

function parseSkillBlocks(luaText) {
  const blocks = new Map();
  const re = /^skills\["([^"]+)"\]\s*=\s*\{([\s\S]*?)^\}/gm;
  let m;
  while ((m = re.exec(luaText)) !== null) {
    blocks.set(m[1], m[2]);
  }
  return blocks;
}

function extractSupportStats(block, desc) {
  let moreDmgPct = 0;
  let incDmgPct = 0;
  let moreSpeedPct = 0;
  let incSpeedPct = 0;
  let critChancePct = 0;
  let critChanceMorePct = 0;
  let critMultiPct = 0;
  let penPct = 0;
  let extraDmgPct = 0;
  let manaMult = 100;
  let spiritAdd = 0;

  // PoE 2 Lua stores manaMultiplier = 20 meaning +20% (120% total) or costMultiplier = 120
  const mm = block.match(/manaMultiplier\s*=\s*(-?\d+)/);
  if (mm) manaMult = 100 + Number(mm[1]);
  const cm = block.match(/costMultiplier\s*=\s*(\d+)/);
  if (cm) manaMult = Number(cm[1]);
  const sp = block.match(/Spirit\s*=\s*(\d+)/);
  if (sp) spiritAdd = Number(sp[1]);

  const NON_DMG_KEY = /(stun|freeze|shock|chill|electrocute|buildup|duration|area_of_effect|curse|cooldown|armour_break|bleed_chance|poison_chance|ignite_chance|taken|life_cost|mana_cost|knockback|blind|daze|pin|cull|wither|threshold|range|radius|chain|fork|pierce|projectile_speed)/;

  const csBlock = block.match(/constantStats\s*=\s*\{([\s\S]*?)\n\t\t\t\}/);
  if (csBlock) {
    const lineRe = /\{\s*"([^"]+)"\s*,\s*(-?\d+(?:\.\d+)?)\s*\}/g;
    let sm;
    while ((sm = lineRe.exec(csBlock[1])) !== null) {
      const key = sm[1].toLowerCase();
      const val = Number(sm[2]);

      if (key.includes('reduce_enemy_') && key.includes('resistance_%')) {
        penPct = Math.max(penPct, val);
      } else if (key.includes('gain') && key.includes('as_extra') && key.includes('damage')) {
        extraDmgPct += val;
      } else if (key.includes('critical_strike_chance_+%_final')) {
        critChanceMorePct += val;
      } else if (key.includes('critical_strike_chance_+%')) {
        critChancePct += val;
      } else if (key.includes('critical_strike_multiplier') || key.includes('critical_damage_+%')) {
        critMultiPct += val;
      } else if ((key.includes('attack_speed_+%_final') || key.includes('cast_speed_+%_final') || key.includes('action_speed_+%_final')) && !key.includes('movement')) {
        moreSpeedPct += val;
      } else if ((key.includes('attack_speed_+%') || key.includes('cast_speed_+%')) && !key.includes('movement')) {
        incSpeedPct += val;
      } else if (!NON_DMG_KEY.test(key) && (key.includes('damage_+%_final') || key.includes('more_damage'))) {
        // Clamp extreme per-condition triggers to realistic average contribution
        if (val >= -80 && val <= 80) moreDmgPct += val;
      } else if (!NON_DMG_KEY.test(key) && key.includes('damage_+%')) {
        if (val >= -100 && val <= 150) incDmgPct += val;
      }
    }
  }

  if (
    moreDmgPct === 0 &&
    moreSpeedPct === 0 &&
    critMultiPct === 0 &&
    critChancePct === 0 &&
    penPct === 0 &&
    extraDmgPct === 0 &&
    desc
  ) {
    const dm = desc.match(/(\d+)%\s+more\s+(?:[A-Za-z\s]+)?Damage/i);
    if (dm && Number(dm[1]) <= 80) moreDmgPct = Number(dm[1]);
    const lm = desc.match(/(\d+)%\s+less\s+(?:[A-Za-z\s]+)?Damage/i);
    if (lm && Number(lm[1]) <= 80) moreDmgPct -= Number(lm[1]);
    const spm = desc.match(/(\d+)%\s+more\s+(?:Attack|Cast|Skill)\s+Speed/i);
    if (spm && Number(spm[1]) <= 80) moreSpeedPct = Number(spm[1]);
    const slm = desc.match(/(\d+)%\s+less\s+(?:Attack|Cast|Skill)\s+Speed/i);
    if (slm && Number(slm[1]) <= 80) moreSpeedPct -= Number(slm[1]);
    const cmDesc = desc.match(/(\d+)%\s+increased\s+Critical\s+Hit\s+Chance/i);
    if (cmDesc) critChancePct = Number(cmDesc[1]);
    const cdDesc = desc.match(/\+?(\d+)%\s+(?:to|more|increased)\s+Critical\s+Damage/i);
    if (cdDesc) critMultiPct = Number(cdDesc[1]);
  }

  return {
    moreDmgPct: Math.round(moreDmgPct),
    incDmgPct: Math.round(incDmgPct),
    moreSpeedPct: Math.round(moreSpeedPct),
    incSpeedPct: Math.round(incSpeedPct),
    critChancePct: Math.round(critChancePct),
    critChanceMorePct: Math.round(critChanceMorePct),
    critMultiPct: Math.round(critMultiPct),
    penPct: Math.round(penPct),
    extraDmgPct: Math.round(extraDmgPct),
    manaMult,
    spiritAdd,
  };
}

function extractActiveStats(block, gemTags) {
  const castMatch = block.match(/castTime\s*=\s*(\d+(?:\.\d+)?)/);
  const castTime = castMatch ? Number(castMatch[1]) : 1.0;

  const critMatch = block.match(/critChance\s*=\s*(\d+(?:\.\d+)?)/);
  const baseCrit = critMatch ? Number(critMatch[1]) : gemTags.includes('spell') ? 8 : 6;

  const lv20 = block.match(/\[20\]\s*=\s*\{([^\n]+)\}/) || block.match(/\[10\]\s*=\s*\{([^\n]+)\}/) || block.match(/\[1\]\s*=\s*\{([^\n]+)\}/);
  let manaCost = 24;
  let spiritCost = 0;
  let dmgMultLv20 = 0;
  if (lv20) {
    const mm = lv20[1].match(/Mana\s*=\s*(\d+)/);
    if (mm) manaCost = Number(mm[1]);
    const sm = lv20[1].match(/Spirit\s*=\s*(\d+)/) || lv20[1].match(/spiritReservationFlat\s*=\s*(\d+)/);
    if (sm) spiritCost = Number(sm[1]);
    const dm = lv20[1].match(/baseMultiplier\s*=\s*(\d+(?:\.\d+)?)/);
    if (dm) dmgMultLv20 = Math.round(Number(dm[1]) * 100);
  }
  if (spiritCost === 0) {
    const spAny = block.match(/spiritReservationFlat\s*=\s*(\d+)/);
    if (spAny) spiritCost = Number(spAny[1]);
  }

  let baseMinLv20 = 0;
  let baseMaxLv20 = 0;
  const statSetMatch = block.match(/statSets\s*=\s*\{[\s\S]*?stats\s*=\s*\{([\s\S]*?)\}[\s\S]*?levels\s*=\s*\{([\s\S]*?)\n\t\t\t\}/);
  if (statSetMatch) {
    const statNames = [...statSetMatch[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    const minIdx = statNames.findIndex((s) => s.includes('minimum_base') && s.includes('damage'));
    const maxIdx = statNames.findIndex((s) => s.includes('maximum_base') && s.includes('damage'));
    if (minIdx >= 0 && maxIdx >= 0) {
      const lvLine = statSetMatch[2].match(/\[20\]\s*=\s*\{\s*([^a-zA-Z}]+)/) || statSetMatch[2].match(/\[1\]\s*=\s*\{\s*([^a-zA-Z}]+)/);
      if (lvLine) {
        const nums = lvLine[1]
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => !Number.isNaN(n));
        if (nums[minIdx] > 0 && nums[maxIdx] > 0) {
          baseMinLv20 = Math.round(nums[minIdx]);
          baseMaxLv20 = Math.round(nums[maxIdx]);
        }
      }
    }
  }

  const isAttack = gemTags.includes('attack') && !gemTags.includes('spell');
  const isBuff = gemTags.includes('buff') || gemTags.includes('aura') || gemTags.includes('persistent') || spiritCost > 0;
  if (isAttack && dmgMultLv20 === 0) {
    dmgMultLv20 = 215; // Typical PoE 2 lvl 20 attack skill multiplier (%)
  }
  if (!isAttack && !isBuff && baseMinLv20 === 0) {
    baseMinLv20 = 520;
    baseMaxLv20 = 860;
  }

  return {
    castTime: castTime > 0 ? castTime : 0.85,
    baseCrit,
    manaCost,
    spiritCost,
    isAttack,
    isBuff,
    dmgMultLv20,
    baseMinLv20,
    baseMaxLv20,
  };
}

async function buildGems(outputDir, craftBases) {
  const [gemsLua, actStr, actDex, actInt, supStr, supDex, supInt, minionLua] = await Promise.all([
    fetchOrRead('Data/Gems.lua'),
    fetchOrRead('Data/Skills/act_str.lua'),
    fetchOrRead('Data/Skills/act_dex.lua'),
    fetchOrRead('Data/Skills/act_int.lua'),
    fetchOrRead('Data/Skills/sup_str.lua'),
    fetchOrRead('Data/Skills/sup_dex.lua'),
    fetchOrRead('Data/Skills/sup_int.lua'),
    fetchOrRead('Data/Skills/minion.lua'),
  ]);

  const skillBlocks = new Map([
    ...parseSkillBlocks(actStr),
    ...parseSkillBlocks(actDex),
    ...parseSkillBlocks(actInt),
    ...parseSkillBlocks(supStr),
    ...parseSkillBlocks(supDex),
    ...parseSkillBlocks(supInt),
    ...parseSkillBlocks(minionLua),
  ]);

  const activeSkills = [];
  const supportGems = [];
  const seenActive = new Set();
  const seenSupport = new Set();

  const entryRe = /\["([^"]+)"\]\s*=\s*\{([\s\S]*?)\n\t\},/g;
  let m;
  while ((m = entryRe.exec(gemsLua)) !== null) {
    const body = m[2];
    const name = body.match(/name\s*=\s*"([^"]+)"/)?.[1];
    const grantedId = body.match(/grantedEffectId\s*=\s*"([^"]+)"/)?.[1];
    if (!name || !grantedId) continue;

    const tagsBlock = body.match(/tags\s*=\s*\{([\s\S]*?)\}/)?.[1] || '';
    const tags = [...tagsBlock.matchAll(/(\w+)\s*=\s*true/g)].map((x) => x[1]);
    const isSupport = tags.includes('support');
    const gemType = body.match(/gemType\s*=\s*"([^"]+)"/)?.[1] || (isSupport ? 'Support' : 'Skill');
    const tagString = body.match(/tagString\s*=\s*"([^"]+)"/)?.[1] || '';
    const reqStr = Number(body.match(/reqStr\s*=\s*(\d+)/)?.[1] || 0);
    const reqDex = Number(body.match(/reqDex\s*=\s*(\d+)/)?.[1] || 0);
    const reqInt = Number(body.match(/reqInt\s*=\s*(\d+)/)?.[1] || 0);
    const attr = reqStr >= reqDex && reqStr >= reqInt ? 'str' : reqDex >= reqInt ? 'dex' : 'int';

    const skillBlock = skillBlocks.get(grantedId) || '';
    const desc = skillBlock.match(/description\s*=\s*"([^"]*)"/)?.[1] || '';

    if (isSupport) {
      if (seenSupport.has(name)) continue;
      seenSupport.add(name);
      const st = extractSupportStats(skillBlock, desc);
      supportGems.push({
        id: grantedId,
        name,
        nameKo: SUPPORT_NAME_KO[name] || name,
        attr,
        tagString,
        tags: tags.filter((t) => !['support', 'strength', 'dexterity', 'intelligence'].includes(t)),
        ...st,
        desc: desc.slice(0, 140),
      });
    } else {
      if (seenActive.has(name)) continue;
      seenActive.add(name);
      const st = extractActiveStats(skillBlock, tags);
      const allowedWeapons = skillBlock.match(/weaponTypes\s*=\s*\{([^}]*)\}/)?.[1] ?? '';
      const weaponTypes = [...allowedWeapons.matchAll(/\["([^"]+)"\]\s*=\s*true/g)].map(match => match[1]);
      activeSkills.push({
        id: grantedId,
        name,
        nameKo: SKILL_NAME_KO[name] || name,
        attr,
        gemType,
        tagString,
        ...(weaponTypes.length ? { weaponTypes } : {}),
        tags: tags.filter((t) => !['grants_active_skill', 'strength', 'dexterity', 'intelligence'].includes(t)),
        ...st,
        desc: desc.slice(0, 140),
      });
    }
  }

  // Add signature 1.0 launch active skills if not yet in 0_5 Gems.lua
  const LAUNCH_1_0_SKILLS = [
    {
      id: 'VarashtaKelariCommand10',
      name: 'Kelari Djinn Command',
      nameKo: '진 명령: 켈라리 폭발 (1.0)',
      attr: 'int',
      gemType: 'Minion / Spell',
      tagString: 'Spell, Minion, AoE, Critical, Command',
      tags: ['spell', 'minion', 'area', 'command'],
      castTime: 0.72,
      baseCrit: 12,
      manaCost: 42,
      spiritCost: 0,
      isAttack: false,
      isBuff: false,
      dmgMultLv20: 0,
      baseMinLv20: 680,
      baseMaxLv20: 1120,
      desc: '바라쉬타의 제자 1.0 주력 명령 스킬: 치명타 약점 중첩과 함께 광역 폭발 피해.',
    },
    {
      id: 'ShadowIzaroTrap10',
      name: 'Izaro Prototype Trap',
      nameKo: '이자로 프로토타입 덫 (1.0)',
      attr: 'dex',
      gemType: 'Trap / Dagger',
      tagString: 'Trap, Dagger, AoE, Chaos, Critical',
      tags: ['attack', 'trap', 'area', 'chaos'],
      castTime: 0.65,
      baseCrit: 10,
      manaCost: 26,
      spiritCost: 0,
      isAttack: true,
      isBuff: false,
      dmgMultLv20: 265,
      baseMinLv20: 0,
      baseMaxLv20: 0,
      desc: '쉐도우 침투자 1.0 주력 덫 스킬: 반복 기폭으로 다단 폭발 피해 및 고속 보스 처리.',
    },
  ];
  for (const s of LAUNCH_1_0_SKILLS) {
    if (TREE_VERSION === '0_5' && !seenActive.has(s.name)) activeSkills.unshift(s);
  }

  activeSkills.sort((a, b) => Number(b.nameKo !== b.name) - Number(a.nameKo !== a.name) || a.nameKo.localeCompare(b.nameKo));
  supportGems.sort(
    (a, b) =>
      Number(b.nameKo !== b.name) - Number(a.nameKo !== a.name) ||
      b.moreDmgPct - a.moreDmgPct ||
      a.nameKo.localeCompare(b.nameKo),
  );

  if (!seenActive.size || !supportGems.length) throw new Error('Parsed no active or support gems');
  const outPath = path.join(outputDir, 'poe2-gems.json');
  const weaponTypesByBase = {};
  for (const item of craftBases) {
    if (!item.id.startsWith('Metadata/Items/Weapons/') && !['Shield', 'Focus', 'Quiver'].includes(item.slot)) continue;
    for (const name of [item.nameEn, item.nameKo]) if (name) weaponTypesByBase[name.toLowerCase()] = item.slot;
  }
  fs.writeFileSync(outPath, JSON.stringify({ version: TREE_VERSION, activeSkills, supportGems, weaponTypesByBase }), 'utf8');
  console.log(
    `[gems] active=${activeSkills.length} supports=${supportGems.length} size=${(fs.statSync(outPath).size / 1024).toFixed(1)}KB`,
  );
}

const SOUL_CORE_KO = {
  Azcapa: '아즈카파',
  Citaqualotl: '시타쿠알로틀',
  Tacati: '타카티',
  Opiloti: '오필로티',
  Jiquani: '지쿠아니',
  Zalatl: '잘라틀',
  Zantipi: '잔티피',
  Topotante: '토포탄테',
  Ticaba: '티카바',
  Atmohua: '아트모후아',
  Cholotl: '촐로틀',
  Puhuarte: '푸후아르테',
  Tzamoto: '차모토',
  Xopec: '쇼펙',
  Quipolatl: '키폴라틀',
};

function localizeRuneName(name) {
  const scMatch = name.match(/^Soul Core of (\w+)$/i);
  if (scMatch && SOUL_CORE_KO[scMatch[1]]) {
    return `${SOUL_CORE_KO[scMatch[1]]} 영혼 핵`;
  }
  return name
    .replace(/^Greater /, '상급 ')
    .replace(/^Lesser /, '하급 ')
    .replace(/Soul Core of /, '영혼 핵: ')
    .replace(/Soul Core/, '영혼 핵')
    .replace(/Iron Rune/, '강철 룬')
    .replace(/Glacial Rune/, '빙하 룬')
    .replace(/Desert Rune/, '사막 룬')
    .replace(/Storm Rune/, '폭풍 룬')
    .replace(/Body Rune/, '신체 룬')
    .replace(/Mind Rune/, '정신 룬')
    .replace(/Rebirth Rune/, '재생 룬')
    .replace(/Inspiration Rune/, '영감 룬')
    .replace(/Stone Rune/, '암석 룬')
    .replace(/Vision Rune/, '시야 룬')
    .replace(/Rune/, '룬')
    .replace(/Talisman/, '탈리스만')
    .replace(/Idol/, '우상');
}

async function buildSocketables(outputDir) {
  const runesLua = await fetchOrRead('Data/ModRunes.lua');
  const socketables = [];

  const itemRe = /^\t\["([^"]+)"\]\s*=\s*\{([\s\S]*?)^\t\},/gm;
  let m;
  while ((m = itemRe.exec(runesLua)) !== null) {
    const name = m[1];
    const body = m[2];
    const slots = {};
    let kind = 'Rune';
    let levelReq = 1;

    const slotRe = /\t\t\["([^"]+)"\]\s*=\s*\{([\s\S]*?)\n\t\t\},/g;
    let sm;
    while ((sm = slotRe.exec(body)) !== null) {
      const slotName = sm[1];
      const slotBody = sm[2];
      const typeMatch = slotBody.match(/type\s*=\s*"([^"]+)"/);
      if (typeMatch) kind = typeMatch[1];
      const lvlMatch = slotBody.match(/levelReq\s*=\s*(\d+)/);
      if (lvlMatch) levelReq = Math.max(levelReq, Number(lvlMatch[1]));

      const mods = [];
      for (const line of slotBody.split('\n')) {
        const trimmed = line.trim();
        const modMatch = trimmed.match(/^"([^"]+)",?$/);
        if (modMatch) mods.push(modMatch[1]);
      }
      if (mods.length > 0) slots[slotName] = mods;
    }

    if (Object.keys(slots).length > 0) {
      socketables.push({
        id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name,
        nameKo: localizeRuneName(name),
        kind,
        levelReq,
        slots,
      });
    }
  }

  const jewels = [
    {
      id: 'jewel-ruby-dmg',
      nameKo: '루비 주얼 (물리·근접·생명력)',
      nameEn: 'Ruby Jewel (Physical & Life)',
      rarity: 'rare',
      radius: 0,
      stats: ['공격 피해 18% 증가', '방어도 14% 증가', '최대 생명력 +45', '화염 저항 +12%'],
    },
    {
      id: 'jewel-emerald-crit',
      nameKo: '에메랄드 주얼 (1.0 치명타·공속·회피)',
      nameEn: 'Emerald Jewel (Crit & Speed)',
      rarity: 'rare',
      radius: 0,
      stats: ['치명타 확률 18% 증가', '치명타 피해 보너스 +22%', '공격 속도 6% 증가', '회피 14% 증가'],
    },
    {
      id: 'jewel-sapphire-es',
      nameKo: '사파이어 주얼 (주문·ES·시전속도)',
      nameEn: 'Sapphire Jewel (Spell & ES)',
      rarity: 'rare',
      radius: 0,
      stats: ['주문 피해 20% 증가', '에너지 보호막 16% 증가', '시전 속도 6% 증가', '치명타 피해 보너스 +18%'],
    },
    {
      id: 'jewel-sapphire-minion',
      nameKo: '사파이어 주얼 (소환수·치명타 배율·정신력)',
      nameEn: 'Sapphire Jewel (Minion & Crit)',
      rarity: 'rare',
      radius: 0,
      stats: ['소환수 피해 22% 증가', '치명타 피해 보너스 +24%', '에너지 보호막 14% 증가', '모든 원소 저항 +10%'],
    },
    {
      id: 'jewel-timelost-small',
      nameKo: '시간 상실 사파이어 (중형 반경 · 노드당 주문/ES 증폭)',
      nameEn: 'Time-Lost Sapphire (Medium Radius)',
      rarity: 'timelost',
      radius: 1300,
      perAllocatedSmall: '주문 피해 4% 증가',
      perAllocatedNotable: '에너지 보호막 8% 증가',
      stats: ['반경 내 배정 소형 노드당 주문 피해 +4%', '반경 내 배정 주요 노드당 최대 ES +8%', '치명타 피해 보너스 +12%'],
    },
    {
      id: 'jewel-timelost-large',
      nameKo: '시간 상실 에메랄드 (대형 반경 · 노드당 치확/속도)',
      nameEn: 'Time-Lost Emerald (Large Radius)',
      rarity: 'timelost',
      radius: 1750,
      perAllocatedSmall: '공격 및 시전 속도 2% 증가',
      perAllocatedNotable: '치명타 확률 15% 증가',
      stats: ['반경 내 배정 소형 노드당 공속/시속 +2%', '반경 내 배정 주요 노드당 치명타 확률 +15%', '회피 15% 증가'],
    },
    {
      id: 'jewel-prism-belief',
      nameKo: '프리즘 오브 빌리프 (주력 스킬 +3 레벨)',
      nameEn: 'Prism of Belief (+3 Skill Level)',
      rarity: 'unique',
      radius: 0,
      skillLevelBonus: 3,
      stats: ['스킬 젬 레벨 +3', '모든 피해 15% 증가'],
    },
    {
      id: 'jewel-against-darkness',
      nameKo: '어둠에 맞서 (대형 반경 · 주요 노드당 정신력 +12 & 원소 4%)',
      nameEn: 'Against the Darkness (Large Radius)',
      rarity: 'unique',
      radius: 1750,
      perAllocatedNotable: '정신력 +12',
      perAllocatedSmall: '원소 피해 4% 증가',
      stats: ['반경 내 배정 주요 노드당 정신력 +12', '반경 내 배정 소형 노드당 원소 피해 +4%', '카오스 저항 +12%'],
    },
    {
      id: 'jewel-controlled-meta',
      nameKo: '제어된 변태 (대형 링 반경 · 치명타 배율 & 저항)',
      nameEn: 'Controlled Metamorphosis (Large Ring)',
      rarity: 'unique',
      radius: 1750,
      perAllocatedNotable: '치명타 피해 보너스 +14%',
      stats: ['대형 반경 내 주요 노드당 치명타 배율 +14%', '모든 원소 저항 -8%', '치명타 확률 20% 증가'],
    },
  ];

  if (!socketables.length) throw new Error('Parsed no socketables');
  const outPath = path.join(outputDir, 'poe2-socketables.json');
  fs.writeFileSync(outPath, JSON.stringify({ version: TREE_VERSION, socketables, jewels }), 'utf8');
  console.log(
    `[socketables] runes_cores=${socketables.length} jewels=${jewels.length} size=${(fs.statSync(outPath).size / 1024).toFixed(1)}KB`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (TREE_VERSION === '1_0' && DEFAULT_TREE_VERSION === '0_5' && !process.argv.includes('--verify')) {
    throw new Error('Tree-only preview: run scripts/check-pob2-1-0-tree.mjs. Select the 1_0 default in the release checkout after verifying the game data dump.');
  }
  await withPublishLock(PUBLISH_LOCK_PATH, async () => {
    activeSource = resolvePob2Source(JSON.parse(fs.readFileSync(PIN_PATH, 'utf8')));
    baseRaw = `https://raw.githubusercontent.com/${activeSource.repo}/${activeSource.commit}/src`;
    console.log(`pob2-source: ${activeSource.repo}@${activeSource.commit} tree=${TREE_VERSION}`);
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'poe2helper-sync-'));
    try {
      const craft = buildCraftDb();
      if (craft.pob2Commit !== activeSource.commit) {
        throw new Error('Vendor the selected PoB2 revision before syncing its craft database.');
      }
      fs.writeFileSync(path.join(staging, 'poe2-craft-db.json'), JSON.stringify(craft) + '\n');
      fs.writeFileSync(path.join(staging, shopNamesFile), JSON.stringify(shopBaseNames({ legacy: craft })) + '\n');
      await buildTree(staging);
      await buildGems(staging, craft.bases);
      await buildSocketables(staging);
      const files = OUTPUT_FILES.map(({ name, target }) => ({ source: path.join(staging, name), target }));
      if (process.argv.includes('--verify')) {
        for (const { source, target } of files) {
          if (!fs.readFileSync(target).equals(fs.readFileSync(source))) {
            throw new Error(`${path.basename(target)} differs from the generated output for ${activeSource.repo}@${activeSource.commit}`);
          }
        }
      } else {
        publishFileSet(files, { prepareRoot: ROOT });
      }
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  });
}
