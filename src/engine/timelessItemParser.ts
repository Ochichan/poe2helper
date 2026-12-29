import type {
  TimelessCatalog,
  TimelessDesecratedOverrideCatalog,
  TimelessFamily,
  TimelessJewelParsed,
  TimelessLeader,
} from '../types/timeless';
import {
  TIMELESS_DESECRATED_MAX,
  TIMELESS_HATE_LEADERS,
  TIMELESS_HEROIC_LEADERS,
  isValidTimelessLeader,
  isValidTimelessSeed,
} from './timelessCatalog';

const LEADER_KO_TO_EN: Readonly<Record<string, TimelessLeader>> = {
  보라나: 'Vorana',
  메드베드: 'Medved',
  올로스: 'Olroth',
  아마나무: 'Amanamu',
  쿨레막: 'Kulemak',
  쿠르갈: 'Kurgal',
  테크로드: 'Tecrod',
  울라만: 'Ulaman',
};

const LEADER_EN_TO_KO: Readonly<Record<TimelessLeader, string>> = {
  Vorana: '보라나',
  Medved: '메드베드',
  Olroth: '올로스',
  Amanamu: '아마나무',
  Kulemak: '쿨레막',
  Kurgal: '쿠르갈',
  Tecrod: '테크로드',
  Ulaman: '울라만',
};

/** Built-in Desecrated 25-override dictionary so parser works synchronously even before catalog fetch. */
export const KNOWN_DESECRATED_OVERRIDES: ReadonlyArray<{
  id: string;
  hash: number;
  nameEn: string;
  nameKo: string;
}> = [
  { id: 'abyss_notable_override_1', hash: 32578, nameEn: 'Ephemeral Contact', nameKo: '덧없는 접촉' },
  { id: 'abyss_notable_override_2', hash: 50654, nameEn: 'Ancient Reserve', nameKo: '고대 저수지' },
  { id: 'abyss_notable_override_3', hash: 45061, nameEn: 'Unburdened Shadow', nameKo: '굴레를 벗은 그림자' },
  { id: 'abyss_notable_override_4', hash: 15375, nameEn: 'Unbuckling Resilience', nameKo: '휘청이지 않는 탄력성' },
  { id: 'abyss_notable_override_5', hash: 24389, nameEn: 'Uncompromising Efficacy', nameKo: '타협하지 않는 효력' },
  { id: 'abyss_notable_override_6', hash: 14833, nameEn: 'Unfettered Hysteria', nameKo: '제약 없는 발작' },
  { id: 'abyss_notable_override_7', hash: 11615, nameEn: 'Enduring Threats', nameKo: '인내의 위협' },
  { id: 'abyss_notable_override_8', hash: 9390, nameEn: 'Calloused Marrow', nameKo: '못 박인 골수' },
  { id: 'abyss_notable_override_9', hash: 26534, nameEn: 'Vainglorious', nameKo: '허영심' },
  { id: 'abyss_notable_override_10', hash: 63475, nameEn: 'Twisted Steel', nameKo: '뒤틀린 강철' },
  { id: 'abyss_notable_override_11', hash: 57206, nameEn: 'Grand Tribute', nameKo: '거창한 공물' },
  { id: 'abyss_notable_override_12', hash: 55477, nameEn: 'Toll of Agony', nameKo: '고통의 대가' },
  { id: 'abyss_notable_override_13', hash: 4617, nameEn: 'Deep Venom', nameKo: '깊은 독액' },
  { id: 'abyss_notable_override_14', hash: 11642, nameEn: 'Unrighteous Rally', nameKo: '부당한 집결' },
  { id: 'abyss_notable_override_15', hash: 38544, nameEn: 'Terse Curses', nameKo: '간결한 저주' },
  { id: 'abyss_notable_override_16', hash: 58943, nameEn: 'Heightened Shadows', nameKo: '고조된 그림자' },
  { id: 'abyss_notable_override_17', hash: 55791, nameEn: 'Stratified Wards', nameKo: '계층화된 수호' },
  { id: 'abyss_notable_override_18', hash: 58078, nameEn: 'Unsavored Feast', nameKo: '음미하지 못할 연회' },
  { id: 'abyss_notable_override_19', hash: 20452, nameEn: 'Certain Hand', nameKo: '어떤 손' },
  { id: 'abyss_notable_override_20', hash: 25341, nameEn: 'Diabolical Opportunity', nameKo: '극악무도한 기회' },
  { id: 'abyss_notable_override_21', hash: 46501, nameEn: 'Spiritkeeper', nameKo: '혼백수호자' },
  { id: 'abyss_notable_override_22', hash: 63656, nameEn: 'Grim Grit', nameKo: '근엄한 근성' },
  { id: 'abyss_notable_override_23', hash: 34953, nameEn: 'Lavish Soul', nameKo: '아낌없는 영혼' },
  { id: 'abyss_notable_override_24', hash: 64435, nameEn: 'Kingslayer', nameKo: '왕 처형자' },
  { id: 'abyss_notable_override_25', hash: 12628, nameEn: 'Twice Bled', nameKo: '두 번의 출혈' },
];

function stripPobTags(line: string): string {
  return line
    .replace(/^\{[^}]+\}\s*/g, '')
    .replace(/\s*[—-]\s*(?:Unscalable Value|변경이 불가능한 값)\s*$/i, '')
    .replace(/\s*\((?:desecrated|explicit|implicit|crafted|fractured|unveiled|훼손|고정)\)\s*$/gi, '')
    .replace(/(\d)\(\d+\s*[-—~]\s*\d+\)/g, '$1')
    .trim();
}

function resolveLeader(family: TimelessFamily, raw: string): TimelessLeader | null {
  const cleaned = raw.trim().replace(/\s*\([^)]*\)\s*$/, '').trim();
  const fromKo = LEADER_KO_TO_EN[cleaned];
  if (fromKo && isValidTimelessLeader(family, fromKo)) return fromKo;
  const list = family === 'heroic' ? TIMELESS_HEROIC_LEADERS : TIMELESS_HATE_LEADERS;
  const lower = cleaned.toLowerCase();
  return list.find((leader) => leader.toLowerCase() === lower) ?? null;
}

function resolveDesecratedOverrideId(
  nameOrId: string,
  catalogOverrides?: readonly TimelessDesecratedOverrideCatalog[],
): string | null {
  const cleaned = nameOrId
    .trim()
    .replace(/^['"‘’“”[\]]+|['"‘’“”[\]]+$/g, '')
    .replace(/(?:(?:\(으\))?으?로\s*(?:변경|변함|대체)|(?:이|가)\s*됨|됨)$/u, '')
    .trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  const list = catalogOverrides ?? KNOWN_DESECRATED_OVERRIDES;
  for (const entry of list) {
    if (
      entry.id === cleaned ||
      entry.nameEn.toLowerCase() === lower ||
      entry.nameKo.toLowerCase() === lower
    ) {
      return entry.id;
    }
  }
  return null;
}

/**
 * Parses an English or Korean Path of Exile 2 Timeless Jewel item text (Heroic Tragedy / Undying Hate).
 * Returns null if the text is not a valid PoE 2 Historic Timeless Jewel with an in-range seed and leader.
 */
export function parseTimelessJewelText(
  rawText: string,
  catalog?: TimelessCatalog | null,
): TimelessJewelParsed | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const lines = rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(stripPobTags)
    .filter(Boolean);

  let family: TimelessFamily | null = null;
  let seed: number | null = null;
  let leader: TimelessLeader | null = null;

  for (const line of lines) {
    // English Heroic Tragedy: Remembrancing 5112 songworthy deeds by the line of Vorana
    const enHeroic = /^Remembrancing\s+(\d+)\s+songworthy deeds by the line of\s+(.+)$/i.exec(line);
    if (enHeroic) {
      const parsedSeed = Number(enHeroic[1]);
      const parsedLeader = resolveLeader('heroic', enHeroic[2]);
      if (parsedLeader && isValidTimelessSeed('heroic', parsedSeed)) {
        family = 'heroic';
        seed = parsedSeed;
        leader = parsedLeader;
        break;
      }
    }

    // English Undying Hate: Glorifying the defilement of 12345 souls in tribute to Amanamu
    const enHate = /^Glorifying the defilement of\s+(\d+)\s+souls in tribute to\s+(.+)$/i.exec(line);
    if (enHate) {
      const parsedSeed = Number(enHate[1]);
      const parsedLeader = resolveLeader('hate', enHate[2]);
      if (parsedLeader && isValidTimelessSeed('hate', parsedSeed)) {
        family = 'hate';
        seed = parsedSeed;
        leader = parsedLeader;
        break;
      }
    }

    // Korean Heroic Tragedy: 보라나의 핏줄이 행한 노래로 남을 공적 5112개 추모
    const koHeroic = /^(.+?)의\s*핏줄이\s*행한\s*노래로\s*남을\s*공적\s*(\d+)개\s*추모$/u.exec(line);
    if (koHeroic) {
      const parsedSeed = Number(koHeroic[2]);
      const parsedLeader = resolveLeader('heroic', koHeroic[1]);
      if (parsedLeader && isValidTimelessSeed('heroic', parsedSeed)) {
        family = 'heroic';
        seed = parsedSeed;
        leader = parsedLeader;
        break;
      }
    }

    // Korean Undying Hate: 아마나무에게 바치는 영혼 12345개를 더럽힌 것을 찬미함
    const koHate = /^(.+?)에게\s*바치는\s*영혼\s*(\d+)개를\s*더럽힌\s*것을\s*찬미함$/u.exec(line);
    if (koHate) {
      const parsedSeed = Number(koHate[2]);
      const parsedLeader = resolveLeader('hate', koHate[1]);
      if (parsedLeader && isValidTimelessSeed('hate', parsedSeed)) {
        family = 'hate';
        seed = parsedSeed;
        leader = parsedLeader;
        break;
      }
    }
  }

  if (!family || seed === null || !leader) return null;

  const desecratedIds: string[] = [];
  const unknownDesecratedNames: string[] = [];

  if (family === 'hate') {
    const overrides = catalog?.desecratedOverrides;
    for (const line of lines) {
      const enOverride = /^One Conquered Notable Passive Skill becomes\s+(.+)$/i.exec(line);
      if (enOverride) {
        const id = resolveDesecratedOverrideId(enOverride[1], overrides);
        if (id) {
          if (desecratedIds.length < TIMELESS_DESECRATED_MAX) desecratedIds.push(id);
        } else {
          unknownDesecratedNames.push(enOverride[1].trim());
        }
        continue;
      }

      // Korean Desecrated notable override line variants
      const koOverride = /^(?:점거된|정복된)\s*주요\s*패시브\s*스킬\s*(?:하나가|1개가)\s*(.+?)(?:(?:\(으\))?으?로\s*(?:변경|변함|대체)|(?:이|가)\s*됨|됨)$/u.exec(
        line,
      );
      if (koOverride) {
        const id = resolveDesecratedOverrideId(koOverride[1], overrides);
        if (id) {
          if (desecratedIds.length < TIMELESS_DESECRATED_MAX) desecratedIds.push(id);
        } else {
          unknownDesecratedNames.push(koOverride[1].trim());
        }
      }
    }
  }

  return {
    family,
    seed,
    leader,
    desecratedIds,
    unknownDesecratedNames,
  };
}

export interface FormatTimelessItemTextOptions {
  family: TimelessFamily;
  seed: number;
  leader: TimelessLeader;
  desecratedIds?: readonly string[];
  catalog?: TimelessCatalog | null;
}

/**
 * Formats canonical English PoB2-compatible item text for Heroic Tragedy or Undying Hate.
 * Matches `src/Data/Uniques/jewel.lua` and `src/Modules/ModParser.lua` exactly.
 */
export function formatTimelessItemText(opts: FormatTimelessItemTextOptions): string {
  const { family, seed, leader } = opts;
  if (!isValidTimelessSeed(family, seed)) {
    throw new Error(`Invalid seed ${seed} for ${family}`);
  }
  if (!isValidTimelessLeader(family, leader)) {
    throw new Error(`Invalid leader ${leader} for ${family}`);
  }
  if (family === 'heroic') {
    return [
      'Rarity: UNIQUE',
      'Heroic Tragedy',
      'Timeless Jewel',
      'Limited to: 1 Historic',
      'Radius: Very Large',
      'Implicits: 0',
      `Remembrancing ${seed} songworthy deeds by the line of ${leader}`,
      'Passives in radius are Conquered by the Kalguur',
      'Historic',
    ].join('\n');
  }

  const overrides = opts.catalog?.desecratedOverrides ?? KNOWN_DESECRATED_OVERRIDES;
  const desecratedLines = (opts.desecratedIds ?? [])
    .slice(0, TIMELESS_DESECRATED_MAX)
    .map((id) => overrides.find((o) => o.id === id)?.nameEn)
    .filter((name): name is string => Boolean(name))
    .map((name) => `One Conquered Notable Passive Skill becomes ${name}`);

  return [
    'Rarity: UNIQUE',
    'Undying Hate',
    'Timeless Jewel',
    'Limited to: 1 Historic',
    'Radius: Very Large',
    'Implicits: 0',
    `Glorifying the defilement of ${seed} souls in tribute to ${leader}`,
    'Passives in radius are Conquered by the Abyssals',
    ...desecratedLines,
    'Desecration makes this item unstable',
    'Historic',
  ].join('\n');
}

/** Formats a Korean display summary of a PoE 2 Timeless Jewel matching the official Kakao client wording. */
export function formatTimelessItemTextKo(opts: FormatTimelessItemTextOptions): string {
  const { family, seed, leader } = opts;
  const leaderKo = LEADER_EN_TO_KO[leader] ?? leader;
  if (family === 'heroic') {
    return [
      '영웅적인 비극',
      '무궁한 주얼',
      '제한: 역사 1개',
      '반경: 매우 큼',
      `${leaderKo}의 핏줄이 행한 노래로 남을 공적 ${seed}개 추모`,
      '반경 내 패시브 스킬이 칼구르의 지배를 받음',
    ].join('\n');
  }

  const overrides = opts.catalog?.desecratedOverrides ?? KNOWN_DESECRATED_OVERRIDES;
  const desecratedLines = (opts.desecratedIds ?? [])
    .slice(0, TIMELESS_DESECRATED_MAX)
    .map((id) => overrides.find((o) => o.id === id)?.nameKo)
    .filter((name): name is string => Boolean(name))
    .map((name) => `점거된 주요 패시브 스킬 하나가 ${name}(으)로 변경`);

  return [
    '죽지 않는 증오',
    '무궁한 주얼',
    '제한: 역사 1개',
    '반경: 매우 큼',
    `${leaderKo}에게 바치는 영혼 ${seed}개를 더럽힌 것을 찬미함`,
    '반경 내 패시브 스킬이 심연의 존재들에게 정복됨',
    ...desecratedLines,
    '훼손 시 이 아이템이 불안정해짐',
  ].join('\n');
}
