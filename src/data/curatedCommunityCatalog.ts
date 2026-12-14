import { buildPoe2Regex } from '../engine/regexEngine';
import type {
  CommunityBudgetTier,
  CommunityEntryMetrics,
  CommunityEntryRecord,
  CommunityMetaMedianMetrics,
  CommunityMetaSummary,
} from '../types/poe2';
import { BUILD_PRESETS, type BuildPreset } from './buildPresets';
import { STARTER_REGEX_PRESETS } from './regexData';

export const CLASS_NAME_KO: Record<string, string> = {
  Witch: '위치',
  Ranger: '레인저',
  Duelist: '듀얼리스트',
  Shadow: '쉐도우',
  Warrior: '워리어',
  Sorceress: '소서리스',
  Huntress: '헌트리스',
  Mercenary: '머서너리',
  Monk: '몽크',
  Druid: '드루이드',
};

export const ASCENDANCY_NAME_KO: Record<string, string> = {
  Infernalist: '인퍼널리스트',
  'Blood Mage': '블러드 메이지',
  Lich: '리치',
  'Abyssal Lich': '어비설 리치',
  Deadeye: '데드아이',
  Pathfinder: '패스파인더',
  'Master at Arms': '마스터 앳 암즈',
  Knight: '나이트',
  Assassin: '어쌔신',
  Infiltrator: '침투자',
  Titan: '타이탄',
  Warbringer: '워브링어',
  'Smith of Kitava': '키타바의 대장장이',
  Stormweaver: '스톰위버',
  Chronomancer: '크로노맨서',
  'Disciple of Varashta': '바라쉬타의 제자',
  Amazon: '아마존',
  'Spirit Walker': '스피릿 워커',
  Ritualist: '리추얼리스트',
  Tactician: '택티션',
  Witchhunter: '위치헌터',
  'Gemling Legionnaire': '젬링 리저네어',
  'Martial Artist': '마샬 아티스트',
  Invoker: '인보커',
  'Acolyte of Chayula': '차율라의 수행자',
  Oracle: '오라클',
  Shaman: '샤먼',
};

export function formatClassKo(classId: string): string {
  return CLASS_NAME_KO[classId] ?? classId;
}

export function formatAscendancyKo(ascendancyId: string): string {
  return ASCENDANCY_NAME_KO[ascendancyId] ?? ascendancyId;
}

interface PresetBenchmark {
  dps: number;
  ehp: number;
  life: number;
  es: number;
  eleResPct: number;
  chaosResPct: number;
  tags: string[];
  authorName: string;
}

const PRESET_BENCHMARKS: Record<string, PresetBenchmark> = {
  'shaman-empty-charm-reactor': {
    dps: 285000,
    ehp: 42000,
    life: 2650,
    es: 2100,
    eleResPct: 75,
    chaosResPct: 48,
    tags: ['토템', '정신력 460', '겨울의 눈', '저자본', '보스', '1.0'],
    authorName: '레이클라스트 큐레이션',
  },
  'smith-white-armour-scarred-forge': {
    dps: 240000,
    ehp: 68000,
    life: 3250,
    es: 1850,
    eleResPct: 78,
    chaosResPct: 75,
    tags: ['흰 갑옷', '방어도', '화염 자동발동', '저자본', '생존 1티어', '1.0'],
    authorName: '레이클라스트 큐레이션',
  },
  'lich-frozen-lowlife-blackflame': {
    dps: 410000,
    ehp: 54000,
    life: 1650,
    es: 5400,
    eleResPct: 75,
    chaosResPct: 45,
    tags: ['카오스', '저생명력 34%', 'ES', '보스·매핑', '치명타', '1.0'],
    authorName: '레이클라스트 큐레이션',
  },
  'amazon-zero-evasion-accuracy-crit': {
    dps: 390000,
    ehp: 44000,
    life: 2450,
    es: 1750,
    eleResPct: 75,
    chaosResPct: 46,
    tags: ['창', '치명타', '명중률', '회피·ES', '매핑·보스', '1.0'],
    authorName: '레이클라스트 큐레이션',
  },
  'varashta-no-djinn-staff-focus': {
    dps: 360000,
    ehp: 58000,
    life: 1900,
    es: 4800,
    eleResPct: 75,
    chaosResPct: 52,
    tags: ['쌍수 지팡이', 'ES→방어도', '주문', '생존', '1.0'],
    authorName: '레이클라스트 큐레이션',
  },
  'chayula-twin-dreamer': {
    dps: 320000,
    ehp: 39000,
    life: 2150,
    es: 2800,
    eleResPct: 75,
    chaosResPct: 75,
    tags: ['차율라', '카오스', '근접', '꿈길', '1.0'],
    authorName: '레이클라스트 큐레이션',
  },
  'chayula-hollow-doppelganger': {
    dps: 375000,
    ehp: 51000,
    life: 1,
    es: 5200,
    eleResPct: 75,
    chaosResPct: 100,
    tags: ['CI', '맨손', '공허한 손바닥', '자폭', '카오스 면역', '1.0'],
    authorName: '레이클라스트 큐레이션',
  },
  'pathfinder-rank1-poison-racer': {
    dps: 335000,
    ehp: 47000,
    life: 2550,
    es: 850,
    eleResPct: 75,
    chaosResPct: 50,
    tags: ['활', '중독', '이속 레이서', '감속 면역', '스타터', '1.0'],
    authorName: '레이클라스트 큐레이션',
  },
  'lich-plants-entangle-vines': {
    dps: 295000,
    ehp: 52000,
    life: 2100,
    es: 4400,
    eleResPct: 75,
    chaosResPct: 55,
    tags: ['식물', '엉킴·덩굴', '도트·지속피해', '스타터', '1.0'],
    authorName: 'DEADRABB1T (큐레이션)',
  },
  'tactician-supporting-fire-statstack': {
    dps: 350000,
    ehp: 43000,
    life: 2850,
    es: 1200,
    eleResPct: 75,
    chaosResPct: 45,
    tags: ['소환·명령', '능력치 스태킹', '지원 사격', '매핑', '1.0'],
    authorName: 'Crouching_Tuna (큐레이션)',
  },
  'titan-shield-wall-supercharged-slam': {
    dps: 310000,
    ehp: 64000,
    life: 3650,
    es: 0,
    eleResPct: 76,
    chaosResPct: 52,
    tags: ['방패벽', '강타', '근접 국밥', '방어도', '스타터', '1.0'],
    authorName: '레이클라스트 큐레이션',
  },
};

function budgetTierForRating(budgetRating: number): CommunityBudgetTier {
  if (budgetRating >= 5) return 'starter';
  if (budgetRating === 4) return 'budget';
  if (budgetRating === 3) return 'mid';
  return 'endgame';
}

function buildEntryFromPreset(preset: BuildPreset, idx: number): CommunityEntryRecord {
  const bench = PRESET_BENCHMARKS[preset.id] ?? {
    dps: 260000,
    ehp: 40000,
    life: 2400,
    es: 2000,
    eleResPct: 75,
    chaosResPct: 40,
    tags: ['1.0', preset.ascendancyId],
    authorName: '레이클라스트 큐레이션',
  };
  const activeSkill = preset.skills.find((s) => s.id === preset.activeSkillSetupId) ?? preset.skills[0];
  const createdAt = new Date(Date.UTC(2026, 11, 12, 4, idx * 5, 0)).toISOString();
  const keystones = preset.passiveTargets.slice(0, 6);
  const gearSummary = Object.values(preset.gear)
    .filter((g) => g.nameKo && g.nameKo !== '비움')
    .map((g) => ({
      slotId: g.slotId,
      slotKo: g.slotKo,
      nameKo: g.nameKo,
      baseType: g.baseType,
      modLines: g.modLines.slice(0, 4),
    }));

  return {
    id: `curated-build-${preset.id}`,
    kind: 'build',
    league: 'Conquerors of Wraeclast',
    patch: '1.0.0',
    title: preset.nameKo,
    subtitle: preset.taglineKo,
    authorId: null,
    authorName: bench.authorName,
    classId: preset.classId,
    ascendancyId: preset.ascendancyId,
    mainSkill: activeSkill?.nameKo ?? '',
    tags: bench.tags,
    budgetTier: budgetTierForRating(preset.ratings.budget),
    metrics: {
      dps: bench.dps,
      ehp: bench.ehp,
      life: bench.life,
      es: bench.es,
      eleResPct: bench.eleResPct,
      chaosResPct: bench.chaosResPct,
      completeDpsAvailable: false,
    },
    payload: {
      presetId: preset.id,
      classId: preset.classId,
      classKo: formatClassKo(preset.classId),
      ascendancyId: preset.ascendancyId,
      ascendancyKo: formatAscendancyKo(preset.ascendancyId),
      mainSkill: activeSkill?.nameKo ?? '',
      keystones,
      strengthsKo: preset.strengthsKo,
      weaknessesKo: preset.weaknessesKo,
      gear: gearSummary,
      guide: preset.guide,
      ratings: preset.ratings,
    },
    forkedFromId: null,
    votesCount: Math.max(12, 86 - idx * 5),
    views: Math.max(180, 1240 - idx * 80),
    createdAt,
    updatedAt: createdAt,
    isCurated: true,
  };
}

const DEFAULT_VARASHTA_CURATED_ENTRY: CommunityEntryRecord = {
  id: 'curated-build-varashta-djinn-starter',
  kind: 'build',
  league: 'Conquerors of Wraeclast',
  patch: '1.0.0',
  title: '바라쉬타의 제자 (진 소환) 1.0 안정 스타터',
  subtitle: '무적 진 3인방 명령 교대 딜 + ES 60% 방어도 합산으로 캠페인~T15 무난 돌파.',
  authorId: null,
  authorName: '레이클라스트 큐레이션',
  classId: 'Sorceress',
  ascendancyId: 'Disciple of Varashta',
  mainSkill: '진 명령: 켈라리 · 루잔 교대 폭발',
  tags: ['소환수', '진 명령', 'ES방어', '스타터', '안전 1순위', '1.0'],
  budgetTier: 'starter',
  metrics: {
    dps: 275000,
    ehp: 56000,
    life: 1650,
    es: 4100,
    eleResPct: 75,
    chaosResPct: 42,
    completeDpsAvailable: false,
  },
  payload: {
    classId: 'Sorceress',
    classKo: '소서리스',
    ascendancyId: 'Disciple of Varashta',
    ascendancyKo: '바라쉬타의 제자',
    mainSkill: '진 명령: 켈라리 · 루잔 교대 폭발',
    keystones: ['Instruments of Power', 'Sacred Rituals', 'Pure Energy', 'Rapid Recharge'],
  },
  forkedFromId: null,
  votesCount: 94,
  views: 1580,
  createdAt: '2026-12-12T04:00:00.000Z',
  updatedAt: '2026-12-12T04:00:00.000Z',
  isCurated: true,
};

function buildCuratedRegexEntries(): CommunityEntryRecord[] {
  const fromStarter = STARTER_REGEX_PRESETS.map((preset, idx) => {
    const builtKo = buildPoe2Regex({
      mode: preset.mode,
      clientLang: 'ko',
      selectedIds: preset.selectedIds,
      minPackSize: preset.minPackSize,
      minRarity: preset.minRarity,
      minWaystoneDrop: preset.minWaystoneDrop,
      customInclude: preset.customInclude,
      customExclude: preset.customExclude,
    });
    const ts = new Date(Date.UTC(2026, 11, 12, 5, idx * 5, 0)).toISOString();
    return {
      id: `curated-regex-${preset.id}`,
      kind: 'regex' as const,
      league: 'Conquerors of Wraeclast',
      patch: '1.0.0',
      title: preset.nameKo,
      subtitle: `${preset.mode === 'waystone' ? '경로석' : preset.mode === 'vendor' ? '상인' : '아틀라스 석판'} 1클릭 창고 정규식 (${builtKo.charCount}자)`,
      authorId: null,
      authorName: '레이클라스트 큐레이션',
      classId: '',
      ascendancyId: '',
      mainSkill: '',
      tags: ['한글 정규식', preset.mode, '1.0'],
      budgetTier: 'starter' as const,
      metrics: {},
      payload: {
        nameKo: preset.nameKo,
        mode: preset.mode,
        clientLang: 'ko',
        regex: builtKo.regex,
      },
      forkedFromId: null,
      votesCount: 58 - idx * 8,
      views: 640 - idx * 60,
      createdAt: ts,
      updatedAt: ts,
      isCurated: true,
    };
  });

  const extraVendor = buildPoe2Regex({
    mode: 'vendor',
    clientLang: 'ko',
    selectedIds: ['vd-ms', 'vd-life', 'vd-res', 'vd-spirit'],
    minPackSize: 0,
    minRarity: 0,
    minWaystoneDrop: 0,
    customInclude: '',
    customExclude: '',
  });

  return [
    ...fromStarter,
    {
      id: 'curated-regex-campaign-spirit-res',
      kind: 'regex',
      league: 'Conquerors of Wraeclast',
      patch: '1.0.0',
      title: '액트·앙쥬 상인 정신력+저항+이속 빠른 검색',
      subtitle: `상인/보관함에서 정신력·저항·생명력·이속 장비만 즉시 강조 (${extraVendor.charCount}자)`,
      authorId: null,
      authorName: '레이클라스트 큐레이션',
      classId: '',
      ascendancyId: '',
      mainSkill: '',
      tags: ['한글 정규식', 'vendor', '정신력', '저항'],
      budgetTier: 'starter',
      metrics: {},
      payload: {
        nameKo: '정신력·저항·이속 상인 체크',
        mode: 'vendor',
        clientLang: 'ko',
        regex: extraVendor.regex,
      },
      forkedFromId: null,
      votesCount: 41,
      views: 490,
      createdAt: '2026-12-12T05:25:00.000Z',
      updatedAt: '2026-12-12T05:25:00.000Z',
      isCurated: true,
    },
  ];
}

const CURATED_CRAFT_AND_CHEAT_ENTRIES: CommunityEntryRecord[] = [
  {
    id: 'curated-craft-forgemark-bloodvial',
    kind: 'craft_recipe',
    league: 'Conquerors of Wraeclast',
    patch: '1.0.0',
    title: '1.0 진홍철·다홍가죽 + 피 약병(Bloodvial) 각인 재련 루트',
    subtitle: '진홍철/다홍가죽/주홍빛 골드와 진영별 피 약병 조합으로 혈흔 전용 옵션을 노리는 순서.',
    authorId: null,
    authorName: '레이클라스트 크래프팅 랩',
    classId: '',
    ascendancyId: '',
    mainSkill: '',
    tags: ['크래프팅', '각인 재료', '피 약병', '분열', '1.0'],
    budgetTier: 'mid',
    metrics: {},
    payload: {
      recipe: [
        '1) iLv 81+ 목표 베이스(무기=진홍철, 방어구=다홍가죽, 장신구=주홍빛 골드)를 확보합니다.',
        '2) 핵심 접두어/접미어 1줄을 확보한 뒤 분열의 오브(또는 분열 베이스)로 고정합니다.',
        '3) 재련 탭(ReforgeView)에서 목표 진영 피 약병(코마키/엘드라/리트바/세비라) 후보를 확인 후 각인합니다.',
        '4) 유효 옵션이 뜨면 빈 슬롯을 에센스·징조로 마무리합니다.',
      ].join('\n'),
      steps: [
        'iLv 81+ 목표 베이스 준비 (무기/방어구/장신구 구분)',
        '핵심 1옵션 확보 후 분열 고정 여부 결정',
        '재련 시뮬레이터에서 진영별 피 약병 후보 검증 후 각인 적용',
        '좌측/우측 소멸 징조 또는 에센스로 빈 슬롯 마감',
      ],
    },
    forkedFromId: null,
    votesCount: 64,
    views: 830,
    createdAt: '2026-12-12T06:00:00.000Z',
    updatedAt: '2026-12-12T06:00:00.000Z',
    isCurated: true,
  },
  {
    id: 'curated-craft-verisium-alloy',
    kind: 'craft_recipe',
    league: 'Conquerors of Wraeclast',
    patch: '1.0.0',
    title: '1.0 베리시움 합금(Verisium Alloy) & 액체 감정 주얼 제작 공식',
    subtitle: '부위별 베리시움 합금 접합과 액체 감정 주얼 접두/접미 이중 부여 루트.',
    authorId: null,
    authorName: '레이클라스트 크래프팅 랩',
    classId: '',
    ascendancyId: '',
    mainSkill: '',
    tags: ['베리시움 합금', '액체 감정', '주얼', '크래프팅', '1.0'],
    budgetTier: 'budget',
    metrics: {},
    payload: {
      recipe: [
        '1) 제작 DB(Reforge -> 제작 DB)에서 원하는 효과(주문+1/치확/룬 수호/정신력)의 베리시움 합금 번호를 조회합니다.',
        '2) 주얼 제작 시 루비/에메랄드/사파이어/다이아몬드 중 베이스에 맞는 액체 감정 3종을 조합합니다.',
        '3) 시간에 갇힌(Time-Lost) 주얼은 반경 내 소형/주요 노드에 추가 효과를 부여하므로 주얼 소켓 위치 먼저 확정하세요.',
      ].join('\n'),
      steps: [
        '제작 DB에서 목표 슬롯(무기/장화/장신구) 합금 효과 조회',
        '주얼 베이스(루비/에메랄드/사파이어/다이아몬드) 선택',
        '액체 감정은 일반 주얼용 / 고대 액체 감정은 반경 주얼용으로 구분 적용',
      ],
    },
    forkedFromId: null,
    votesCount: 53,
    views: 710,
    createdAt: '2026-12-12T06:15:00.000Z',
    updatedAt: '2026-12-12T06:15:00.000Z',
    isCurated: true,
  },
  {
    id: 'curated-craft-omen-whittling',
    kind: 'craft_recipe',
    league: 'Conquerors of Wraeclast',
    patch: '1.0.0',
    title: '고자본 종결: 깎아내기의 징조 + 좌/우측 소멸 징조 저격 크래프팅',
    subtitle: '저티어 잡옵션만 안전하게 지워 6유효 엔드게임 장비를 완성하는 징조 활용 순서.',
    authorId: null,
    authorName: '레이클라스트 크래프팅 랩',
    classId: '',
    ascendancyId: '',
    mainSkill: '',
    tags: ['징조', 'Omen of Whittling', '엔드게임', '크래프팅'],
    budgetTier: 'endgame',
    metrics: {},
    payload: {
      recipe: [
        '1) 접두 3옵션이 완성됐다면 좌측 찬미/소멸의 징조(Sinistral)로 접두를 보호하면서 접미어만 수정합니다.',
        '2) 가장 낮은 요구 레벨(iLvl)의 잡옵션이 붙었을 때는 카오스 오브 전에 깎아내기의 징조(Omen of Whittling)를 활성화해 노란색 하이라이트 대상을 확인하세요.',
        '3) 마지막 마감 전 축성의 징조(Omen of Sanctification) 여부를 결정합니다.',
      ].join('\n'),
      steps: [
        '접두/접미 한쪽 3옵션 완성 후 방향성 징조(좌측/우측)로 반대쪽만 작업',
        '카오스 오브 클릭 전 깎아내기의 징조 하이라이트 대상 반드시 육안 확인',
        '상위/완벽한 엑잘티드 오브와 동질화 징조로 마지막 유효 옵션 추가',
      ],
    },
    forkedFromId: null,
    votesCount: 47,
    views: 615,
    createdAt: '2026-12-12T06:30:00.000Z',
    updatedAt: '2026-12-12T06:30:00.000Z',
    isCurated: true,
  },
  {
    id: 'curated-cheat-act56-rewards',
    kind: 'cheat_note',
    league: 'Conquerors of Wraeclast',
    patch: '1.0.0',
    title: '5~6막 오리아스 필수 영구 보상 (정신력 +40 · 저항 · 패시브) 동선 메모',
    subtitle: '캠페인에서 놓치기 쉬운 5~6막 영구 스탯 보스 위치 요약.',
    authorId: null,
    authorName: '레이클라스트 수첩',
    classId: '',
    ascendancyId: '',
    mainSkill: '',
    tags: ['5막', '6막', '영구 보상', '정신력', '캠페인'],
    budgetTier: 'starter',
    metrics: {},
    payload: {
      sheetId: 'campaign',
      note: '5막 폐허가 된 대성당 경내(중앙 분수 1시) 지하 보스 처치 시 영구 정신력 +40! 4막 진입 전 원소 저항 75% 캡과 액트 4 앙쥬 상인 보관함 해금을 꼭 먼저 챙기세요.',
    },
    forkedFromId: null,
    votesCount: 72,
    views: 980,
    createdAt: '2026-12-12T06:45:00.000Z',
    updatedAt: '2026-12-12T06:45:00.000Z',
    isCurated: true,
  },
];

export const CURATED_COMMUNITY_ENTRIES: CommunityEntryRecord[] = [
  DEFAULT_VARASHTA_CURATED_ENTRY,
  ...BUILD_PRESETS.map((preset, idx) => buildEntryFromPreset(preset, idx)),
  ...buildCuratedRegexEntries(),
  ...CURATED_CRAFT_AND_CHEAT_ENTRIES,
];

function medianOf(nums: number[]): number | null {
  const valid = nums.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) return Math.round(valid[mid] * 10) / 10;
  return Math.round(((valid[mid - 1] + valid[mid]) / 2) * 10) / 10;
}

function computeMedianMetrics(list: CommunityEntryMetrics[]): CommunityMetaMedianMetrics {
  const pick = (key: keyof CommunityEntryMetrics) =>
    list.map((m) => m?.[key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return {
    dps: medianOf(pick('dps')),
    ehp: medianOf(pick('ehp')),
    life: medianOf(pick('life')),
    es: medianOf(pick('es')),
    eleResPct: medianOf(pick('eleResPct')),
  };
}

export function computeCommunityMetaFromEntries(
  entries: readonly CommunityEntryRecord[],
  league = 'all',
): CommunityMetaSummary {
  const filtered =
    league && league !== 'all'
      ? entries.filter((e) => e.league.toLowerCase() === league.toLowerCase())
      : [...entries];
  const builds = filtered.filter((e) => e.kind === 'build');
  const totalBuilds = builds.length;

  const byAsc = new Map<string, { ascendancyId: string; classId: string; count: number; metricsList: CommunityEntryMetrics[] }>();
  const bySkill = new Map<string, number>();
  const byTag = new Map<string, number>();

  for (const b of builds) {
    const ascKey = b.ascendancyId || b.classId || '미지정';
    const bucket = byAsc.get(ascKey) ?? { ascendancyId: ascKey, classId: b.classId || '', count: 0, metricsList: [] };
    bucket.count += 1;
    bucket.metricsList.push(b.metrics);
    byAsc.set(ascKey, bucket);

    if (b.mainSkill) {
      bySkill.set(b.mainSkill, (bySkill.get(b.mainSkill) ?? 0) + 1);
    }
  }

  for (const e of filtered) {
    for (const tag of e.tags) {
      byTag.set(tag, (byTag.get(tag) ?? 0) + 1);
    }
  }

  const pct = (count: number, denom: number) => (denom > 0 ? Math.round((count / denom) * 1000) / 10 : 0);

  return {
    league,
    totalBuilds,
    totalEntries: filtered.length,
    ascendancyShares: [...byAsc.values()]
      .map((b) => ({
        ascendancyId: b.ascendancyId,
        classId: b.classId,
        count: b.count,
        sharePct: pct(b.count, totalBuilds),
        medianMetrics: computeMedianMetrics(b.metricsList),
      }))
      .sort((a, b) => b.count - a.count || a.ascendancyId.localeCompare(b.ascendancyId)),
    skillShares: [...bySkill.entries()]
      .map(([mainSkill, count]) => ({ mainSkill, count, sharePct: pct(count, totalBuilds) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15),
    tagDistribution: [...byTag.entries()]
      .map(([tag, count]) => ({ tag, count, sharePct: pct(count, filtered.length) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20),
    overallMedianMetrics: computeMedianMetrics(builds.map((b) => b.metrics)),
  };
}
