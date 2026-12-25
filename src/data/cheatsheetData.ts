import bloodforged from './bloodforgedSuffixes.json';
import type { CheatEntry, CheatSheet } from '../types/cheatsheet';

type EntryOptions = Omit<CheatEntry, 'id' | 'nameKo' | 'text'>;

function row(id: string, nameKo: string, text: string, options: EntryOptions = {}): CheatEntry {
  return { id, nameKo, text, ...options };
}

const SRC = {
  conquerorsReveal: { label: 'GGG 1.0 발표', url: 'https://www.pathofexile.com/forum/view-thread/4013917/page/1' },
  conquerorsMaxroll: { label: 'Maxroll 1.0 신규 요소', url: 'https://maxroll.gg/poe2/news/everything-new-in-path-of-exile-2-1-0' },
  conquerorsVault: {
    label: 'PoE Vault 정복자 리그 해설',
    url: 'https://www.poe-vault.com/poe2/news/conquerors-of-wraeclast-explained-path-of-exile-2s-1-0-league-has-you-raise-an-army',
  },
  conquerorsDb: { label: 'poe2db 정복자 리그', url: 'https://poe2db.tw/kr/Conquerors_of_Wraeclast' },
  conquerorsGemsDb: { label: 'poe2db 1.0 신규 젬 (110종)', url: 'https://poe2db.tw/kr/Conquerors_of_Wraeclast_gems' },
  gemReshapingDb: { label: 'poe2db 젬 재가공', url: 'https://poe2db.tw/kr/Gem_Reshaping' },
  passive10: { label: 'GGG 1.0.0 패시브 트리', url: 'https://github.com/grindinggear/poe2-skilltree-export/releases/tag/1.0.0' },
  masterAtArmsMaxroll: {
    label: 'Maxroll 무기의 달인 공개',
    url: 'https://maxroll.gg/poe2/news/path-of-exile-2-the-master-at-arms-ascendancy-reveal',
  },
  assassinCoinMaxroll: {
    label: 'Maxroll 암살자·코인 기믹',
    url: 'https://maxroll.gg/poe2/news/poe-2s-assassin-more-gameplay-and-coin-mechanic-reveal',
  },
  patch050: { label: 'GGG 0.5.0 패치 노트', url: 'https://www.pathofexile.com/forum/view-thread/3932540' },
  patch055: { label: 'Maxroll 0.5.5 패치 노트', url: 'https://maxroll.gg/poe2/news/0-5-5-forbidden-rites-patch-notes' },
  patch100: { label: 'GGG 1.0.0 패치 노트', url: 'https://pathofexile2.com/community/post/683' },
  breachDb: { label: 'poe2db 균열', url: 'https://poe2db.tw/kr/Breach' },
  breachMaxroll: { label: 'Maxroll 균열', url: 'https://maxroll.gg/poe2/resources/breach' },
  xeshtMaxroll: { label: 'Maxroll 제쉬트', url: 'https://maxroll.gg/poe2/bosses/xesht' },
  twistedDomainDb: { label: 'poe2db 뒤틀린 영역', url: 'https://poe2db.tw/kr/Twisted_Domain' },
  ritualDb: { label: 'poe2db 의식', url: 'https://poe2db.tw/kr/Ritual' },
  ritualMaxroll: { label: 'Maxroll 의식', url: 'https://maxroll.gg/poe2/resources/ritual' },
  cruxDb: { label: 'poe2db 허무의 핵심', url: 'https://poe2db.tw/kr/Crux_of_Nothingness' },
  riteDb: { label: 'poe2db 이름 없는 자의 의례', url: 'https://poe2db.tw/us/Rite_of_the_Nameless' },
  deliriumDb: { label: 'poe2db 환영', url: 'https://poe2db.tw/kr/Delirium' },
  deliriumMaxroll: { label: 'Maxroll 환영', url: 'https://maxroll.gg/poe2/resources/delirium' },
  simulacrumDb: { label: 'poe2db 복제된 영토', url: 'https://poe2db.tw/us/Simulacrum' },
  ravenDb: { label: 'poe2db 큰까마귀 협잡꾼', url: 'https://poe2db.tw/kr/The_Raven_Trickster' },
  expeditionDb: { label: 'poe2db 탐험', url: 'https://poe2db.tw/kr/Expedition' },
  expeditionMaxroll: { label: 'Maxroll 탐험', url: 'https://maxroll.gg/poe2/resources/expedition' },
  olrothMaxroll: { label: 'Maxroll 올로스', url: 'https://maxroll.gg/poe2/bosses/olroth-origin-of-the-fall-boss-guide' },
  aldurDb: { label: 'poe2db 알두르의 룬', url: 'https://poe2db.tw/kr/Runes_of_Aldur' },
  abyssDb: { label: 'poe2db 심연', url: 'https://poe2db.tw/kr/Abyss' },
  abyssMaxroll: { label: 'Maxroll 심연', url: 'https://maxroll.gg/poe2/resources/abyss' },
  kulemakDb: { label: 'poe2db 쿨레막의 그릇', url: 'https://poe2db.tw/us/Vessel_of_Kulemak' },
  templeDb: { label: 'poe2db 앗지리의 사원', url: 'https://poe2db.tw/kr/Atziris_Temple' },
  templeMaxroll: { label: 'Maxroll 바알 사원 기초', url: 'https://maxroll.gg/poe2/resources/vaal-temple-basics' },
  bossLoot: { label: 'Maxroll 보스 드롭 표', url: 'https://maxroll.gg/poe2/resources/boss-loot-table-cheat-sheet' },
  waystonesDb: { label: 'poe2db 경로석', url: 'https://poe2db.tw/kr/Waystones' },
  tabletsDb: { label: 'poe2db 서판', url: 'https://poe2db.tw/us/Tablets' },
  atlasMaxroll: { label: 'Maxroll 아틀라스와 지도', url: 'https://maxroll.gg/poe2/resources/atlas-of-worlds-and-mapping' },
  sekhemasDb: { label: 'poe2db 세케마의 시련', url: 'https://poe2db.tw/kr/Trial_of_the_Sekhemas' },
  trialsMaxroll: { label: 'Maxroll 전직 시련', url: 'https://maxroll.gg/poe2/getting-started/trials-of-ascendancy' },
  chaosDb: { label: 'poe2db 결전', url: 'https://poe2db.tw/kr/Ultimatum' },
  ultimatumDb: { label: 'poe2db 새겨진 결전', url: 'https://poe2db.tw/us/Inscribed_Ultimatum' },
  chaosMaxroll: { label: 'Maxroll 혼돈의 시련', url: 'https://maxroll.gg/poe2/resources/trial-of-chaos' },
  trialmasterMaxroll: { label: 'Maxroll 시련의 대가', url: 'https://maxroll.gg/poe2/bosses/the-trialmaster-boss-guide' },
  defenceMaxroll: { label: 'Maxroll 방어 가이드', url: 'https://maxroll.gg/poe2/getting-started/defence-guide' },
  monsterModsDb: { label: 'poe2db 몬스터 속성', url: 'https://poe2db.tw/kr/Monster_Modifiers' },
  deathRecap: { label: 'GGG 사망 요약 발표', url: 'https://www.pathofexile.com/forum/view-thread/4021629' },
} as const;

const CONQUERORS: CheatSheet = {
  id: 'conquerors',
  nameKo: '레이클라스트의 정복자들',
  nameEn: 'Conquerors of Wraeclast',
  category: 'league',
  summaryKo:
    '1.0 출시 리그입니다. 세 세력 중 하나를 골라 성채를 짓고, 병력을 모아 캠페인 전투와 아틀라스 공성전을 치릅니다. 지휘관에게 병력과 경로석을 주면 지도를 대신 돌아 줍니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: [],
  keyFacts: [
    { label: '출시', value: '12월 12일 (한국 시간)' },
    { label: '세력', value: '카루이 · 에조미어 · 마라케스' },
    { label: '지휘관', value: '최대 3명' },
    { label: '아틀라스 성', value: '100개 이상' },
    { label: '캠페인 전투', value: '23회' },
    { label: '캠페인 거점', value: '70곳 이상' },
  ],
  sections: [
    {
      id: 'steps',
      titleKo: '진행 순서',
      kind: 'steps',
      entries: [
        row('pick-faction', '세력 선택', '카루이(섬 성채), 에조미어(강변 요새), 마라케스(사막 성벽) 중 하나를 고릅니다.', {
          note: '세력마다 건물과 업그레이드가 20개 이상 있습니다.',
        }),
        row('supplies', '보급품 수집', '캠페인 각 지역의 보급 상자에서 보급품을 모읍니다. 건물을 짓고 병력을 유지하는 데 씁니다.', {
          note: '상자는 몬스터가 지키고 있습니다. 보급품을 챙겨 돌아가면 다음 전투를 계획합니다.',
        }),
        row('recruit', '병력 모집과 배치', '골드로 병력을 모집하고, 전투 전에 지도 위에 직접 배치합니다.'),
        row('battles', '캠페인 전투', '전투 끝의 보스가 지휘관 보물고 열쇠를 떨어뜨립니다. 보물고에는 골드와 장비가 있습니다.', {
          note: '재련 재료는 점령한 성의 보물고에서 자주 나옵니다.',
        }),
        row('commanders', '지휘관 파견', '지휘관에게 병력과 경로석을 주면 실시간으로 지도를 돕니다. 걸리는 시간은 지도 난이도와 거리에 따라 달라집니다.', {
          note: '발견한 아이템은 플레이어가 받고, 골드는 지휘관이 가져갑니다.',
        }),
        row('siege', '성 공성전', '성 주변 지역을 먼저 점령한 뒤 대규모 공성전에서 이기면 성을 차지합니다. 성은 한 번에 한 세력만 보유합니다.', {
          note: 'PvP가 아닙니다. 다른 플레이어와 직접 싸우지 않습니다.',
        }),
      ],
    },
    {
      id: 'rules',
      titleKo: '핵심 규칙',
      kind: 'rules',
      entries: [
        row('commander-tablets', '지휘관 서판', '지휘관 한 명에게 서판을 최대 3개까지 줄 수 있습니다.'),
        row('territory', '점령지 보상', '점령한 지역은 아이템 희귀도 증가와 특수 사냥터 이용 권한을 줍니다.', {
          note: '성을 보유한 세력은 희귀도 보너스가 더 크고, 같은 세력의 다른 플레이어는 작은 보너스를 받습니다.',
        }),
        row('story', '리그 목표', '경쟁 세력 셋을 꺾은 뒤 고대 흡혈귀 군주 세베라의 요새를 공격합니다.'),
        row('global-siege', '세력 공성전 개방', '엔드게임 스토리를 끝내면 같은 세력의 모든 플레이어와 함께 성을 공략하는 공성전이 열립니다.'),
        row('launch-point', '아틀라스 출발점', '내 세력이 보유한 성에서 아틀라스 탐험을 시작할 수 있습니다.'),
        row('hardcore', '하드코어', '하드코어 정복자 리그에서 죽은 캐릭터는 스탠다드 정복자 리그에서 계속 플레이합니다.'),
      ],
    },
    {
      id: 'counters',
      titleKo: '병종 상성 (공개된 것만)',
      kind: 'table',
      table: {
        columns: ['상대', '유리한 병종'],
        rows: [
          ['언데드', '기사'],
          ['궁수', '방패병'],
        ],
      },
    },
    {
      id: 'forgemarks',
      titleKo: '재련 재료',
      kind: 'table',
      table: {
        columns: ['재료', '영문', '쓸 수 있는 장비', '최대 아이템 레벨'],
        rows: [
          ['진홍철', 'Crimson Iron', '희귀 무기, 화살통', '64'],
          ['다홍색 가죽', 'Scarlet Hide', '희귀 방어구, 허리띠', '64'],
          ['주홍빛 골드', 'Vermilion Gold', '희귀 장신구', '64'],
        ],
      },
    },
    {
      id: 'reforge',
      titleKo: '재련 규칙',
      kind: 'rules',
      entries: [
        row('mark', '재련 표식', '재련 재료를 쓰면 내가 고른 속성 하나가 재련 표식으로 바뀝니다.', { nameEn: 'Forgemark' }),
        row('bench', '재련대', '표식이 붙은 아이템을 재련하면 그 속성이 무작위 새 속성으로 바뀌고 분열 속성이 됩니다.', {
          nameEn: "Forgemaster's Bench",
          note: '분열 속성은 영구히 고정되어 이후 제작으로 바뀌지 않습니다. 영문 이름은 1.0.0에서 Reforging Bench에서 바뀌었습니다.',
        }),
        row('blood', '피 약병 4종 (코마키 · 엘드라 · 리트바 · 세비라)', `GGG 필터 목록에서 약병 네 종류를 확인했습니다. ${bloodforged.gameVersion} 제작 자료에는 혈흔 접미 후보 ${bloodforged.rows.length}개가 있습니다.`, {
          nameEn: 'Bloodvial of Komaki / Eldra / Rithva / Sevira',
          note: '코마키=카루이(무기), 엘드라=에조미어(방어구·방패·집중구·버클러, 1.0.1 확장), 리트바=마라케스(장신구), 세비라=흡혈귀 장신구 태그로 연결됩니다. 실제 등장 확률과 드롭률은 미확인입니다.',
        }),
      ],
    },
    {
      id: 'launch-1-0-updates',
      titleKo: '1.0 신규 클래스 · 편의성 (12/10 공개 반영)',
      kind: 'rules',
      entries: [
        row('duelist-knight', '듀얼리스트 — 나이트 (Knight)', '한손·양손 검, 5종 세력 깃발(마라케스·카루이·바알·에조미어·칼구르), 시종 소환(Summon Squire) 및 영광(Glory) 기믹에 특화된 전직입니다.', {
          nameEn: 'Duelist — Knight',
        }),
        row('duelist-master-at-arms', '듀얼리스트 — 마스터 앳 암즈 (Master at Arms)', '12월 10일 공개된 27개 선택지 노드의 최다 분기 전직입니다. 무기를 지면에 꽂아 화염·냉기·번개 원소 장판을 생성하는 Lessons in War와 강타/출혈/강한 기절 특화 경로를 제공합니다.', {
          nameEn: 'Duelist — Master at Arms',
        }),
        row('shadow-assassin', '쉐도우 — 암살자 (Assassin) & 코인 슬롯', '단검·은신(Stealth) 특화 전직입니다. Prospero\'s Blade 선택 시 고유 적이 타락 마법 코인을 드랍하며, 패시브 트리 암살자 초상화 슬롯(최대 2개)에 장착해 타 전직 노터블 하위 효과나 엔드게임 보스 전용 그림자 한도 +1 효과를 얻습니다.', {
          nameEn: "Shadow — Assassin (Prospero's Blade)",
        }),
        row('shadow-infiltrator', '쉐도우 — 침투자 (Infiltrator)', '다트 덫(Dart Traps)·클러스터 덫·분신(Scapegoat)과 은신 기반 함정 플레이에 특화된 쉐도우 전직입니다.', {
          nameEn: 'Shadow — Infiltrator',
        }),
        row('gem-reshaping', '젬 재가공 (Gem Reshaping)', '두건 쓴 자 구출 이후 골드를 사용해 이미 각인(cut)한 보조 젬을 미각인(uncut) 상태로 되돌릴 수 있습니다.', {
          nameEn: 'Gem Reshaping',
        }),
        row('tree-1-0-preview', '1.0 / 1.0.1 패시브 트리 개편', '주얼 소켓 60개가 클러스터 내부로 재배치되고 트리 전역의 치명타 확률·최대 충전 노드가 대폭 조정되었습니다. 1.0.1에서는 폭발물 전문가(Explosives Expert) 노터블 추가 및 스톰위버 폭풍·겨울의 형상자 통합 등이 반영되었습니다.', {
          note: '빌드의 전체 트리에서 GGG 1.0.1 패시브(5,459개 노드)와 감정 주입 레시피(963개)를 확인할 수 있습니다.',
        }),
        row('patch-1-0-1-highlights', '1.0.1 밸런스 · 콘텐츠 패치 (12/23~24 반영)', '석궁 스킬 마나 소모 대폭 감소, 회오리바람 기본 피해 +28%(23/72/190%), 덫 한도 5→7, 일반 노출 30% 상향, 엘드라 피 약병 방패·집중구·버클러 혈흔 4종 추가, 신규 보조 젬(맹독성 찌꺼기·흩어진 파편·자세 파괴) 및 박쥐 우상·풍부한 진홍색/혈석 목걸이가 반영되었습니다.', {
          nameEn: 'Patch 1.0.1 (Dec 23–24)',
          note: '내장 PoB2 0.28.1(cce19dd)과 ExileData 1.0.1.2.2 · GGG 1.0.1 공식 트리를 기준으로 계산 및 제작 데이터를 동기화했습니다.',
        }),
      ],
    },
    {
      id: 'unknown',
      titleKo: '1.0.0 패치 노트에 없는 것',
      kind: 'tips',
      entries: [
        row('unknown-names', '세력 이름과 수치', '패치 노트는 세력이 셋이라는 것만 적고 있습니다. 세력 이름, 지휘관 3명, 캠페인 전투 23회, 재련 재료 이름은 출시 전 발표 내용입니다.'),
        row('unknown-costs', '파견 시간과 비용', '지휘관 파견 시간, 골드 비용, 성채 단계별 지휘관 슬롯 수치는 발표되지 않았습니다.'),
        row('unknown-reforge', '재련 비용', '재련대 비용과 재료 드롭률은 발표되지 않았습니다.'),
        row('unknown-siege', '공성 병기', '전투 코끼리, 투석기, 공성 병기, 쌍두 키메라가 등장한다는 것만 공개되었습니다.'),
      ],
    },
  ],
  sources: [
    SRC.patch100,
    SRC.conquerorsReveal,
    SRC.conquerorsMaxroll,
    SRC.conquerorsVault,
    SRC.conquerorsDb,
    SRC.conquerorsGemsDb,
    SRC.gemReshapingDb,
    SRC.passive10,
    SRC.masterAtArmsMaxroll,
    SRC.assassinCoinMaxroll,
  ],
};

const BREACH: CheatSheet = {
  id: 'breach',
  nameKo: '균열',
  nameEn: 'Breach',
  category: 'mechanic',
  summaryKo:
    '균열의 손을 밟아 불안정한 균열을 열고, 시간 안에 몬스터를 충분히 잡아 안정화합니다. 얻은 벌레집 피와 생명의 결실은 기원의 나무에서 장신구와 화폐로 바꿉니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['breachdomain', 'twisted domain', '뒤틀린 영역'],
  keyFacts: [
    { label: '최종 보스', value: '하나인 우리, 제쉬트' },
    { label: '뒤틀린 영역', value: '지역 레벨 79' },
    { label: '시작 제한 시간', value: '45초' },
    { label: '보스 난이도', value: '4단계' },
  ],
  sections: [
    {
      id: 'steps',
      titleKo: '진행 순서',
      kind: 'steps',
      entries: [
        row('open', '균열 열기', '지도에서 균열의 손 위를 지나가면 불안정한 균열이 열립니다.'),
        row('stabilise', '안정화', '제한 시간이 끝나기 전에 몬스터를 충분히 잡으면 균열이 안정화됩니다.'),
        row('close', '균열 닫기', '안정화된 균열에서 희귀 몬스터나 제쉬트의 총사령관을 잡으면 균열이 닫히고 전리품이 한꺼번에 떨어집니다.', {
          note: '생명의 결실과 벌레집 피가 여기서 나옵니다.',
        }),
        row('hive', '균열 벌레집', '벽을 태워 길을 열고, 아일리트가 벌레집을 파괴하는 동안 지킵니다.', {
          nameEn: 'Breach Hive',
          note: '아일리트가 죽으면 벌레집이 남습니다. 보상은 생명의 결실 위주입니다.',
        }),
        row('tree', '기원의 나무', '벌레집 피를 쓰고 생명의 결실을 부화시켜 장신구, 화폐, 균열석을 만듭니다.', { nameEn: 'Genesis Tree' }),
      ],
    },
    {
      id: 'boss',
      titleKo: '제쉬트 위험 패턴',
      kind: 'bosses',
      entries: [
        row('hand-smash', '손 내려찍기', '전투에서 가장 아픈 공격입니다.', {
          nameEn: 'Hand Smash',
          severity: 'fatal',
          damage: ['물리'],
          note: '손 그림자를 보고 손 옆으로 구릅니다. 이동 속도 신발이 도움이 됩니다.',
        }),
        row('tul', '툴 소환 (얼음 투사체)', '맞으면 냉각되고 동결됩니다.', {
          nameEn: 'Tul Summon',
          severity: 'danger',
          damage: ['냉기'],
          note: '해동 호신부를 준비합니다. 얼음 벽으로 막을 수 있습니다.',
        }),
        row('esh', '에쉬 소환 (번개 고리)', '번개 충격파가 고리 모양으로 퍼집니다.', {
          nameEn: 'Esh Summon',
          severity: 'danger',
          damage: ['번개'],
          note: '손 쪽으로 파고들거나 고리 바깥에 섭니다.',
        }),
        row('burrow', '잠복 추격', '보스가 무적 상태로 쫓아온 뒤 바닥을 가릅니다.', {
          nameEn: 'Burrow',
          severity: 'caution',
          note: '경기장 안쪽 가장자리를 따라 크게 원을 그리며 뜁니다.',
        }),
        row('arm-smash', '2페이즈 팔 내려찍기', '체력 50% 부근에서 2페이즈로 넘어가면 다른 공격과 겹쳐 나옵니다.', {
          nameEn: 'Arm Smashes',
          severity: 'danger',
          note: '난이도가 오를수록 빨라지고 차원문이 늘어납니다. 난이도 4에서 최대 4개입니다.',
        }),
      ],
    },
    {
      id: 'rules',
      titleKo: '뒤틀린 영역 규칙',
      kind: 'rules',
      entries: [
        row('timer', '제한 시간', '45초로 시작하고 몬스터를 잡으면 시간이 늘어납니다. 시간을 채우면 경기장으로 걸어 들어갑니다.'),
        row('no-splinter', '파편 미드롭', '뒤틀린 영역 안의 몬스터는 균열 파편을 떨어뜨리지 않습니다.'),
        row('points', '균열 패시브 포인트', '제쉬트를 잡을 때마다 균열 아틀라스 패시브 포인트 3점을 받습니다.', {
          note: '1.0.0 이전에는 6점이었습니다.',
        }),
        row('frost-wall', '얼음 벽 활용', '얼음 벽은 삼연속 폭발을 막지만 손가락 사격은 막지 못합니다.', { nameEn: 'Frost Wall' }),
      ],
    },
    {
      id: 'rewards',
      titleKo: '보상과 쓰임새',
      kind: 'rewards',
      entries: [
        row('hiveblood', '벌레집 피', '기원의 나무에서 쓰는 화폐입니다.', { nameEn: 'Hiveblood' }),
        row('wombgift', '생명의 결실', '기원의 나무에서 부화시켜 아이템으로 바꿉니다.', { nameEn: 'Wombgift' }),
        row('breachstone', '균열석', '뒤틀린 영역을 엽니다. 기원의 나무에서 벌레집 피로 만들 수 있습니다.', { nameEn: 'Breachstone' }),
        row('ring', '균열 반지', '기폭제로 품질을 최대 50%까지 올릴 수 있습니다.', { nameEn: 'Breach Ring' }),
        row('tablet', '균열 서판', '지도에 균열을 추가합니다. 10회 사용할 수 있습니다.', { nameEn: 'Breach Tablet' }),
      ],
    },
  ],
  sources: [SRC.breachDb, SRC.breachMaxroll, SRC.xeshtMaxroll, SRC.twistedDomainDb, SRC.patch100],
};

const RITUAL: CheatSheet = {
  id: 'ritual',
  nameKo: '의식',
  nameEn: 'Ritual',
  category: 'mechanic',
  summaryKo:
    '제단 원 안에서 죽은 몬스터가 제단을 발동하면 되살아납니다. 다시 잡아 공물 점수를 모으고 헌정품을 삽니다. 남은 공물은 왕에게 바쳐 왕 알현으로 바꿀 수 있습니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['ritualleagueboss', 'crux of nothingness', '허무의 핵심'],
  keyFacts: [
    { label: '지도당 제단', value: '3~4개' },
    { label: '공물 점수', value: '다음 지도로 이월 안 됨' },
    { label: '보상', value: '고유 아이템, 징조' },
    { label: '허무의 핵심', value: '지역 레벨 80, 경로석 14티어 이상' },
  ],
  sections: [
    {
      id: 'steps',
      titleKo: '진행 순서',
      kind: 'steps',
      entries: [
        row('kill-in-circle', '원 안에서 처치', '제단 원 안에서 죽인 몬스터를 제단이 흡수합니다.'),
        row('activate', '제단 발동', '제단을 발동하면 흡수된 몬스터가 되살아납니다. 다시 잡으면 공물 점수를 얻습니다.'),
        row('spend', '헌정품 구매', '지도의 모든 제단을 끝낸 뒤 공물 점수로 헌정품을 삽니다.', {
          note: '공물 점수는 다음 의식 지도로 넘어가지 않으니 남기지 않습니다.',
        }),
      ],
    },
    {
      id: 'favours',
      titleKo: '헌정품 창에서 할 수 있는 것',
      kind: 'rules',
      entries: [
        row('take', '획득', '공물 점수를 내고 아이템을 가져갑니다. 대부분 고유 아이템과 징조입니다.'),
        row('defer', '보류', '가격의 일부만 내고 미룹니다. 나중에 더 낮은 가격으로 반드시 다시 나옵니다.', {
          note: '지금 점수로 못 사는 비싼 징조에 씁니다.',
        }),
        row('reroll', '재설정', '공물 점수를 내고 목록을 다시 뽑습니다.'),
        row('offer', '왕에게 바치기', '남은 공물 점수를 바쳐 왕 알현을 얻습니다.', { nameEn: 'An Audience with the King' }),
      ],
    },
    {
      id: 'boss',
      titleKo: '연무 속의 왕 위험 패턴',
      kind: 'bosses',
      entries: [
        row('dance-meditation', '춤의 의식과 명상의 의식', '보라색은 춤, 붉은색은 명상입니다. 춤은 가만히 서 있으면, 명상은 많이 움직이면 긴 기절과 속박에 걸립니다.', {
          nameEn: 'Ritual of Dance / Meditation',
          severity: 'fatal',
          note: '색을 먼저 확인합니다. 보라색이면 계속 움직이고 붉은색이면 멈춥니다.',
        }),
        row('maze', '야생숲 미로', '체력이 25% 부근일 때 미로로 순간 이동됩니다. 늦으면 무리에 삼켜집니다.', {
          nameEn: 'Wildwood Maze',
          severity: 'danger',
          note: '도깨비불을 따라 달립니다.',
        }),
        row('totem', '고통 토템', '토템이 살아 있는 동안 지속 피해가 점점 커집니다.', {
          nameEn: 'Affliction Totem',
          severity: 'danger',
          damage: ['카오스', '지속피해(DoT)'],
          note: '토템을 먼저 부숩니다.',
        }),
        row('tornado', '피의 회오리', '플레이어를 쫓아오며 방어구 파괴를 겁니다.', {
          nameEn: 'Blood Tornado',
          severity: 'caution',
          damage: ['물리'],
          buildTags: ['armour'],
          note: '회오리와 거리를 유지합니다.',
        }),
      ],
    },
    {
      id: 'pinnacle',
      titleKo: '최종 보스로 가는 길',
      kind: 'rules',
      entries: [
        row('audience', '왕 알현', '왕 알현을 세계관문에 넣으면 허무의 핵심이 열리고 연무 속의 왕과 싸웁니다.'),
        row('head', '왕의 머리', '연무 속의 왕이 떨어뜨립니다. 캐어 타르스의 허수아비에 써서 이름 없는 자의 의례를 시작합니다.', {
          nameEn: 'Head of the King',
        }),
        row('rite', '이름 없는 자의 의례', '의식 제단과 지도 보스가 있는 지도 묶음입니다. 제단을 끝내면 허수아비 조각이 나옵니다.', {
          nameEn: 'Rite of the Nameless',
          note: '연무 속의 왕을 잡아야 의례와 보닥 전투가 열립니다.',
        }),
        row('bodach', '보닥', '좌우로 쓸고 가는 광선, 바닥에 피해 지대를 남기는 붉은 구체, 2페이즈 순간 이동 내려찍기를 씁니다.', {
          nameEn: 'The Bodach',
          note: '내려찍기 전에 원 밖으로 나가고, 중간 구간에서는 초록색 길을 따라갑니다.',
        }),
      ],
    },
    {
      id: 'tablets',
      titleKo: '서판',
      kind: 'rewards',
      entries: [
        row('tablet', '의식 서판', '지도에 의식 제단을 추가합니다. 10회 사용할 수 있습니다.', { nameEn: 'Ritual Tablet' }),
        row('freedom', '신념의 자유', '고유 의식 서판입니다. 헌정품 가격이 오르는 대신 재설정 횟수가 늘어납니다.', { nameEn: 'Freedom of Faith' }),
      ],
    },
  ],
  sources: [SRC.ritualDb, SRC.ritualMaxroll, SRC.cruxDb, SRC.riteDb],
};

const DELIRIUM: CheatSheet = {
  id: 'delirium',
  nameKo: '환영',
  nameEn: 'Delirium',
  category: 'mechanic',
  summaryKo:
    '환영 거울을 지나면 안개가 퍼지고, 안개 안의 몬스터가 강해지면서 보상이 늘어납니다. 환영도가 100%인 지도는 복제된 영토로 바꿀 수 있습니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['simulacrum', '복제된 영토', 'withered willow', '시든 버드나무'],
  keyFacts: [
    { label: '안개 밖 유예', value: '4초' },
    { label: '복제된 영토 파편', value: '300개로 1개 제작' },
    { label: '복제된 영토', value: '7웨이브, 환영도 100% 이상 지도' },
    { label: '최종 보스', value: '큰까마귀 협잡꾼' },
  ],
  sections: [
    {
      id: 'steps',
      titleKo: '진행 순서',
      kind: 'steps',
      entries: [
        row('mirror', '거울 통과', '지도 시작 지점의 환영 거울을 지나가면 안개가 퍼지기 시작합니다.'),
        row('stay', '안개 안에 머물기', '안개 밖에 4초 넘게 있으면 환영이 끝납니다.', {
          note: '거울에서 멀어질수록 몬스터가 단단해집니다.',
        }),
        row('fracture', '분열의 거울', '분열의 거울 근처에서 싸우면 추가 몬스터 무리가 나옵니다.', { nameEn: 'Fracturing Mirror' }),
        row('simulacrum', '복제된 영토', '파편 300개를 합친 복제된 영토를 환영도 100% 이상인 지도에 사용합니다.', { nameEn: 'Simulacrum' }),
        row('raven', '큰까마귀의 투영', '복제된 영토 7웨이브를 끝내면 얻습니다. 시든 버드나무의 깨진 거울에 넣으면 큰까마귀 협잡꾼과 싸웁니다.', {
          nameEn: "Raven's Reflection",
        }),
      ],
    },
    {
      id: 'boss',
      titleKo: '위험 요소',
      kind: 'bosses',
      entries: [
        row('kosis', '계시자 코시스의 배 광선', '복제된 영토에서 가장 어려운 보스입니다. 마지막 웨이브에 가까울수록 등장 확률이 오릅니다.', {
          nameEn: 'Kosis, The Revelation',
          severity: 'fatal',
          note: '기술마다 예고 동작이 뚜렷합니다. 광선이 나오는 방향에서 벗어납니다.',
        }),
        row('omniphobia', '두려움의 현신 옴니포비아', '근접 공격으로 거리를 좁혀 옵니다.', {
          nameEn: 'Omniphobia, Fear Manifest',
          severity: 'danger',
          damage: ['물리'],
          buildTags: ['melee'],
          note: '공격을 구르기로 피하거나 거리를 유지합니다.',
        }),
        row('tangmazu', '큰까마귀 협잡꾼', '물리, 화염, 냉기, 번개, 카오스 기술을 모두 씁니다. 기둥 낙하는 물리 기본 피해 2,117~3,175입니다.', {
          nameEn: 'Tangmazu, the Raven Trickster',
          severity: 'danger',
          damage: ['물리', '화염', '냉기', '번개', '카오스'],
          note: '한 속성만 막아서는 안 됩니다. 원소 저항과 카오스 저항을 모두 올리고 갑니다.',
        }),
        row('mods', '웨이브 부정 속성', '복제된 영토는 환영도 100%에서 시작해 200%까지 오르고, 웨이브마다 무작위 부정 속성이 붙습니다.', {
          severity: 'caution',
        }),
      ],
    },
    {
      id: 'rewards',
      titleKo: '보상과 쓰임새',
      kind: 'rewards',
      entries: [
        row('splinter', '복제된 영토 파편', '환영 몬스터가 떨어뜨립니다. 300개를 합치면 복제된 영토 1개가 됩니다.', {
          nameEn: 'Simulacrum Splinter',
          note: '1.0.0부터 환영 조우가 끝날 때까지 미뤄지지 않고 바로 떨어집니다.',
        }),
        row('emotion', '액체 감정', '지도의 환영도를 정하고, 목걸이에 주요 패시브를 주입합니다.', { nameEn: 'Liquid Emotions' }),
        row('tablet', '환영 서판', '지도에 환영 거울을 추가합니다. 10회 사용할 수 있습니다.', { nameEn: 'Delirium Tablet' }),
        row('clear-skies', '맑은 하늘', '고유 환영 서판입니다. 안개가 사라지지 않습니다.', { nameEn: 'Clear Skies' }),
        row('points', '환영 패시브 포인트', '환영 지도를 완료할 때마다 환영 아틀라스 패시브 포인트 1점을 받습니다.'),
      ],
    },
    {
      id: 'grand-mirror',
      titleKo: '웅장한 거울',
      kind: 'rules',
      entries: [
        row('spawn', '등장 조건', '환영 거울을 완료하다 보면 근처 아틀라스 지도에 웅장한 거울이 생길 수 있습니다.', { nameEn: 'Grand Mirror' }),
        row('double-boss', '보스 복제', '웅장한 거울 지도에서는 지도 보스가 둘이 됩니다. 둘 다 잡으면 광기의 시련이 열립니다.', {
          nameEn: 'Trial of Madness',
          note: '광기의 시련은 환영도 10%에서 시작해 200%까지 오르고, 100%에서 복제된 영토가 열립니다.',
        }),
      ],
    },
  ],
  sources: [SRC.deliriumDb, SRC.deliriumMaxroll, SRC.simulacrumDb, SRC.ravenDb, SRC.patch050, SRC.patch100],
};

const EXPEDITION: CheatSheet = {
  id: 'expedition',
  nameKo: '탐험',
  nameEn: 'Expedition',
  category: 'mechanic',
  summaryKo:
    '폭약을 깔아 유물, 룬 몬스터, 상자를 파냅니다. 유물의 룬 하나마다 몬스터 웨이브가 하나씩 늘어나니, 감당할 수 있는 만큼만 터뜨립니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['obscure island', '후미진 섬', 'verisium crater'],
  keyFacts: [
    { label: '유물 룬', value: '최소 3개, 룬당 웨이브 1개' },
    { label: '대탐험 폭약', value: '15개' },
    { label: '대탐험 조건', value: '경로석 6티어 이상' },
    { label: '전용 아틀라스 트리', value: '없음' },
  ],
  sections: [
    {
      id: 'steps',
      titleKo: '진행 순서',
      kind: 'steps',
      entries: [
        row('place', '폭약 배치', '스킬 창 왼쪽 버튼이나 단축키로 폭약을 놓습니다. 커서의 초록색 원 안에 있는 것이 파내집니다.'),
        row('choose', '유물 보상 선택', '터뜨리기 전에 비어 있는 유물에서 받을 보상을 고릅니다.', {
          note: '보라색으로 미리 채워진 슬롯은 대체로 보상이 더 좋습니다.',
        }),
        row('detonate', '기폭 장치', '기폭 장치를 누르면 도화선을 따라 차례로 터집니다. 앞 폭약에서 나온 몬스터가 거의 죽어야 다음 폭약이 터집니다.'),
        row('loot', '상자와 유물 회수', '몬스터를 정리한 뒤 파낸 상자와 유물을 모두 클릭합니다.'),
      ],
    },
    {
      id: 'avoid',
      titleKo: '위험 요소',
      kind: 'avoid',
      entries: [
        row('too-many-runes', '룬이 많은 유물 연속 기폭', '룬 하나마다 웨이브가 하나 늘고, 웨이브마다 몬스터에 룬 속성이 붙습니다.', {
          severity: 'fatal',
          note: '도화선 초반에 약한 유물을 두어 빌드가 버티는지 먼저 확인합니다.',
        }),
        row('remnant-order', '유물 순서', '베리시움 유물의 속성은 그 유물을 부순 폭약 뒤에 파내는 몬스터와 상자에 적용됩니다.', {
          severity: 'danger',
          note: '위험한 속성의 유물은 도화선 끝에 둡니다.',
        }),
        row('olroth-cold', '올로스 냉기 광역', '냉각 내려찍기와 별불 광선이 냉각 지대를 남깁니다. 냉각되면 구르기가 느려집니다.', {
          nameEn: 'Olroth: Chilling Slam, Starfire Beam',
          severity: 'danger',
          damage: ['냉기'],
        }),
        row('olroth-boomerang', '올로스 별똥별 부메랑', '저지를 걸고 올로스 주변에서 냉기로 폭발합니다.', {
          nameEn: 'Starfall Boomerang',
          severity: 'danger',
          damage: ['냉기'],
          note: '근접은 올로스를 지나쳐 구른 뒤 폭발이 끝날 때까지 물러나 있습니다. 원거리는 옆으로 구릅니다.',
        }),
        row('olroth-impale', '올로스 돌진 찌르기', '돌진한 뒤 넓게 호를 그리며 벱니다.', {
          nameEn: 'Impale',
          severity: 'caution',
          damage: ['물리'],
          note: '돌진 도중에 구릅니다.',
        }),
        row('aberration', '변이의 마지막 구간', '변이는 체력이 3분의 1 남으면 피해 감소가 크게 오르고 경기장을 거미줄로 덮습니다.', {
          nameEn: 'The Aberration',
          severity: 'danger',
        }),
      ],
    },
    {
      id: 'grand',
      titleKo: '대탐험과 바다',
      kind: 'rules',
      entries: [
        row('start', '시작 위치', '아틀라스 시작 지점 남동쪽 해안의 킹스마치 유적에서 첫 탐험 일지를 사용합니다.'),
        row('ocean', '바다 지도', '바다의 지도마다 작은 탐험이 있습니다. 위험한 보스를 잡으면 바다를 넓히는 일지가 나옵니다.'),
        row('grand', '대탐험', '기본 몬스터가 없고 폭약 15개가 주어집니다. 아틀라스에서 테두리가 들쭉날쭉한 지도입니다.', { nameEn: 'Grand Expedition' }),
        row('skip', '가치 없는 대탐험', '쓸 만한 유물이 없으면 시작 지점 근처에 폭약 하나만 터뜨리고 넘어갑니다.'),
        row('olroth-path', '올로스와 변이', '올로스는 후미진 섬에 있고 산산이 조각난 트리스켈리온을 반드시 떨어뜨립니다. 베리시움 모루에서 재련해 변이와 싸웁니다.', {
          nameEn: 'Shattered Triskelion',
          note: '올로스는 한 번 죽으면 체력 약 70%로 되살아납니다.',
        }),
      ],
    },
    {
      id: 'rewards',
      titleKo: '보상과 쓰임새',
      kind: 'rewards',
      entries: [
        row('remnant-loot', '유물 보상', '화폐, 룬 스킬 젬, 합금, 사가 중에서 고릅니다.', {
          note: '패시브 포인트 +1을 주는 일회성 영구 보상이 나올 수 있는 유일한 엔드게임 콘텐츠입니다.',
        }),
        row('verisium', '베리시움 합금', '희귀 아이템의 무작위 속성 하나를 지우고 정해진 속성 하나를 붙입니다.', { nameEn: 'Verisium Alloy' }),
        row('liquid', '액체 베리시움', '쓰는 즉시 무작위 룬 문양으로 룬 유물 전투를 시작합니다.', { nameEn: 'Liquid Verisium' }),
        row('tablet', '탐험 서판', '2개면 베리시움 유물 1개와 탐험 밀도 35% 증가, 4개면 유물이 하나 더 붙습니다.', {
          nameEn: 'Expedition Tablet',
          note: '알두르의 룬 리그에서는 얻을 수 없었습니다.',
        }),
      ],
    },
  ],
  sources: [SRC.expeditionDb, SRC.expeditionMaxroll, SRC.olrothMaxroll, SRC.aldurDb, SRC.patch050, SRC.patch055],
};

const ABYSS: CheatSheet = {
  id: 'abyss',
  nameKo: '심연',
  nameEn: 'Abyss',
  category: 'mechanic',
  summaryKo:
    '구덩이 주변의 약해진 몬스터를 잡아 균열을 닫으면 구덩이가 열리고 심연 몬스터가 쏟아집니다. 뼈로 장비에 훼손된 속성을 붙이는 제작이 핵심 보상입니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['well of souls', '영혼의 우물', 'abyssal depths', '심연 지하'],
  keyFacts: [
    { label: '최종 보스', value: '쿨레막의 그릇' },
    { label: '보스 조건', value: '심연 지하 보스 3종 처치' },
    { label: '심연 징조', value: '지역 레벨 65 미만 미드롭' },
    { label: '훼손', value: '세 속성 중 하나 선택' },
  ],
  sections: [
    {
      id: 'steps',
      titleKo: '진행 순서',
      kind: 'steps',
      entries: [
        row('fissures', '균열 닫기', '구덩이 근처의 약해진 몬스터를 잡으면 균열이 하나씩 닫힙니다.'),
        row('pit', '구덩이 열림', '균열이 모두 닫히면 구덩이가 열리고 심연 몬스터가 나옵니다. 모두 잡으면 구덩이가 봉인되고 심연 보관함이 남습니다.', {
          note: '구덩이에서 나오는 몬스터는 균열을 닫을 때 무엇을 잡았는지에 따라 달라집니다.',
        }),
        row('depths', '심연 지하', '아틀라스의 심연을 완료하면 반드시 보스가 있는 심연 지하가 열립니다.', { nameEn: 'Abyssal Depths' }),
        row('kulemak', '쿨레막의 그릇', '타스굴, 반드로트, 이그룰로그를 모두 잡으면 영혼의 우물 깊은 곳이 열립니다. 쿨레막의 초대를 써서 들어갑니다.', {
          nameEn: 'Vessel of Kulemak',
        }),
      ],
    },
    {
      id: 'boss',
      titleKo: '쿨레막의 그릇 위험 패턴',
      kind: 'bosses',
      entries: [
        row('teleport-slam', '순간 이동 내려찍기', '회피와 막기가 통하지 않는 공격입니다.', {
          nameEn: 'Teleport Slam',
          severity: 'fatal',
          damage: ['물리'],
          buildTags: ['evasion'],
          note: '회피에 기대는 빌드도 이 공격은 그대로 맞습니다. 물리 한 방을 버틸 총량이 필요합니다.',
        }),
        row('beam', '토템 광선과 거대 광선', '번개 피해를 주고 감전을 겁니다.', {
          nameEn: 'Totem Laser, Mega Beam',
          severity: 'danger',
          damage: ['번개'],
        }),
        row('cleave', '가르기', '일반 가르기는 냉기, 초록 가르기는 물리와 냉기 피해입니다.', {
          nameEn: 'Cleave, Green Cleave',
          severity: 'danger',
          damage: ['냉기', '물리'],
        }),
        row('ground', '불안정한 지대', '밟고 있는 동안 물리 지속 피해를 줍니다.', {
          nameEn: 'Volatile Ground',
          severity: 'caution',
          damage: ['물리', '지속피해(DoT)'],
          note: '지대 위에 서서 싸우지 않습니다.',
        }),
      ],
    },
    {
      id: 'bones',
      titleKo: '훼손에 쓰는 뼈',
      kind: 'table',
      table: {
        columns: ['뼈', '영문', '쓸 수 있는 장비'],
        rows: [
          ['턱뼈', 'Jawbone', '무기, 화살통'],
          ['갈비뼈', 'Rib', '방어구'],
          ['빗장뼈', 'Collarbone', '목걸이, 반지, 허리띠'],
          ['두개골', 'Cranium', '주얼'],
          ['등골', 'Vertebrae', '경로석'],
        ],
      },
    },
    {
      id: 'desecration',
      titleKo: '훼손 규칙',
      kind: 'rules',
      entries: [
        row('well', '영혼의 우물', '뼈를 쓴 아이템을 영혼의 우물에 넣으면 속성 세 개가 공개되고 그중 하나를 고릅니다.'),
        row('grades', '뼈 등급', '갉힌 뼈는 아이템 레벨 64 이하에만 쓸 수 있습니다. 고대 뼈는 속성 레벨 40 이상만 나옵니다.'),
        row('omen-light', '빛의 징조', '소멸의 오브가 훼손된 속성만 제거하게 합니다.', { nameEn: 'Omen of Light' }),
        row('omen-echoes', '심연의 메아리의 징조', '공개된 세 속성을 한 번 다시 뽑습니다.', { nameEn: 'Omen of Abyssal Echoes' }),
        row('omen-necromancy', '좌측과 우측 강령술의 징조', '다음 훼손을 접두어 또는 접미어로 제한합니다.', { nameEn: 'Omen of Sinistral / Dextral Necromancy' }),
        row('omen-lich', '군주, 군왕, 검은 피의 징조', '다음 무기나 장신구 훼손에 울라만, 아마나무, 쿠르갈 속성을 보장합니다.'),
        row('omen-drop', '징조 드롭 확률', '1.0.0부터 심연 징조는 기본 드롭 확률이 낮아지고 아이템 수량 속성의 영향을 받습니다.', {
          note: "확정으로 나오던 Amanamu's Void의 징조도 확률 드롭으로 바뀌었습니다.",
        }),
      ],
    },
    {
      id: 'atlas',
      titleKo: '아틀라스와 서판',
      kind: 'tips',
      entries: [
        row('ravine', '심연 협곡', '아틀라스에 큰 심연 협곡이 나타날 수 있습니다. 협곡 위의 지도는 심연이 보장되고, 닫을 때마다 다음 지도에 보너스가 붙습니다.', {
          nameEn: 'Abyssal Ravine',
        }),
        row('invitation', '쿨레막의 초대', '항상 지도 주인에게 배정됩니다. 파티로 돌 때 누가 지도를 여는지 정해 둡니다.', { nameEn: "Kulemak's Invitation" }),
      ],
    },
  ],
  sources: [SRC.abyssDb, SRC.abyssMaxroll, SRC.kulemakDb, SRC.patch050, SRC.patch055, SRC.patch100],
};

const VAAL_TEMPLE: CheatSheet = {
  id: 'vaal-temple',
  nameKo: '앗지리의 사원',
  nameEn: "Atziri's Temple",
  category: 'mechanic',
  summaryKo:
    '바알 원에서 몬스터를 잡아 활성 수정을 모으고, 사원 조작판에 방을 놓아 사원을 설계합니다. 나갈 때 불안정화로 배치 일부가 사라지므로 지킬 방을 정해 두어야 합니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['incursiontemple', "atziri's temple", '앗지리의 사원', 'vaal ruins'],
  keyFacts: [
    { label: '조작판 칸', value: '80칸' },
    { label: '입장 수정', value: '6개' },
    { label: '수정 보관 한도', value: '60개' },
    { label: '메달리온 한도', value: '6개' },
    { label: '방 최고 등급', value: '4단계' },
  ],
  sections: [
    {
      id: 'steps',
      titleKo: '진행 순서',
      kind: 'steps',
      entries: [
        row('crystals', '활성 수정 수집', '바알 원 안에서 몬스터를 잡아 활성 수정을 모읍니다. 6개가 모이면 바알 폐허로 가는 차원문이 열립니다.', {
          note: '리라 바알의 지도에는 활성 수정이 항상 나옵니다.',
        }),
        row('place', '방 배치', '조작판에 방을 놓습니다. 방 위에서 ALT를 누르면 그 방이 무엇을 강화하는지 보입니다.'),
        row('royal', '왕실 전실 연결', '왕실 전실을 사원 꼭대기까지 연결해야 앗지리의 문이 열립니다.', { nameEn: 'Royal Access Chamber' }),
        row('destabilise', '불안정화', '나갈 때 배치 일부가 사라집니다.'),
      ],
    },
    {
      id: 'avoid',
      titleKo: '배치를 날리는 실수',
      kind: 'avoid',
      entries: [
        row('kill-boss', '건축가나 앗지리 처치', '건축가나 앗지리를 잡으면 불안정화가 훨씬 심해집니다.', {
          severity: 'fatal',
          note: '건축가의 위치를 먼저 잡아 둔 뒤, 배치를 지키려면 둘 다 건너뜁니다.',
        }),
        row('restricted', '제한된 방', '제한된 방은 나갈 때 반드시 불안정화됩니다.', {
          nameEn: 'Restricted Rooms',
          severity: 'danger',
          note: '건축가를 잡아야 놓을 수 있습니다. 오래 유지할 배치의 중심에 두지 않습니다.',
        }),
        row('unprotected-chain', '보호하지 않은 연결', '방은 정해진 방하고만 이어지고, 이어진 방을 강화합니다. 중간 방이 사라지면 뒤쪽 강화가 끊깁니다.', {
          severity: 'danger',
          note: '후아탈로틀리의 메달리온은 방 하나를 불안정화에서 잠급니다. 연결의 끝 방에 씁니다.',
        }),
        row('no-power', '동력 없는 방', '일부 방은 근처 발전기의 동력이 있어야 작동합니다.', {
          severity: 'caution',
          note: '발전기를 먼저 놓고 그 주변에 동력이 필요한 방을 둡니다.',
        }),
      ],
    },
    {
      id: 'adjacency',
      titleKo: '확인된 인접 강화',
      kind: 'table',
      table: {
        columns: ['조합', '결과'],
        rows: [
          ['주둔지 + 첩보 책임자', '군단 병영으로 바뀜'],
          ['주둔지 + 지휘관의 방', '지휘관의 방 효과 2배'],
          ['대장간 + 무기고', '무기고 효과 2배'],
        ],
      },
    },
    {
      id: 'rewards',
      titleKo: '보상과 쓰임새',
      kind: 'rewards',
      entries: [
        row('medallion-lock', '후아탈로틀리의 메달리온', '방 하나를 불안정화에서 잠급니다.', { nameEn: "Juatalotli's Medallion" }),
        row('medallion-up', '퀴폴라틀의 메달리온', '방 하나를 한 단계 올립니다. 3단계까지 올릴 수 있습니다.', { nameEn: "Quipolatl's Medallion" }),
        row('tier4', '4단계 방', '사원 아틀라스 트리에서 방을 4단계까지 올릴 수 있게 됩니다.'),
        row('infuser', '주입기', '품질 20% 이상인 장비에 씁니다. 방어구, 무기, 마법 무기, 장신구용이 따로 있습니다.', { nameEn: 'Infuser' }),
        row('tablet', '사원 서판', '지도에 바알 신호기를 보장합니다.', { nameEn: 'Temple Precursor Tablet' }),
      ],
    },
  ],
  sources: [SRC.templeDb, SRC.templeMaxroll, SRC.patch050],
};

const ATLAS: CheatSheet = {
  id: 'atlas-endgame',
  nameKo: '아틀라스와 최종 보스',
  nameEn: 'Atlas, Pinnacle Bosses',
  category: 'pinnacle',
  summaryKo:
    '0.5에서 엔드게임은 선도자 요새, 아틀라스의 주인들, 고대 속성, 서판 규칙을 중심으로 다시 짜였습니다. 최종 보스마다 정해진 입장 재료가 있고, 1.0.0에서 핵심 아틀라스 트리는 75포인트면 전부 찍도록 줄었습니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['mapfortress', 'origin tower', '기원의 탑', 'burning monolith', '불타는 거석'],
  keyFacts: [
    { label: '최상위 보스', value: '신성의 중재자' },
    { label: '입장 재료', value: '기원 핵 (전기불꽃 + 요람)' },
    { label: '성채 입장', value: '경로석 15티어 이상' },
    { label: '고대 속성', value: '40종 이상' },
    { label: '핵심 아틀라스 트리', value: '75포인트로 완성' },
  ],
  sections: [
    {
      id: 'access',
      titleKo: '최종 보스 입장 재료',
      kind: 'table',
      table: {
        columns: ['보스', '장소', '입장 재료'],
        rows: [
          ['재의 중재자', '불타는 거석 (선도자 요새 안)', '고대, 빛바랜, 풍화된 위기 조각'],
          ['신성의 중재자', '기원의 탑', '기원 핵 (기원 전기불꽃 + 기원 요람)'],
          ['하나인 우리, 제쉬트', '뒤틀린 영역', '균열석'],
          ['연무 속의 왕', '허무의 핵심', '왕 알현'],
          ['보닥', '캐어 타르스', '그림자의 부름 5개 (퀘스트는 허수아비 조각 5개)'],
          ['큰까마귀 협잡꾼', '시든 버드나무', '큰까마귀의 투영 (복제된 영토 7웨이브)'],
          ['변이', '킹스마치의 폐허', '재련된 트리스켈리온 (올로스 드롭을 재련)'],
          ['시간의 자로크', '세케마의 시련', '진 바리야 75레벨 이상, 시련 4개'],
          ['시련의 대가', '혼돈의 시련', '새겨진 결전 75레벨 이상, 10라운드 + 운명 3종'],
        ],
      },
    },
    {
      id: 'arbiter',
      titleKo: '신성의 중재자로 가는 길',
      kind: 'steps',
      entries: [
        row('fortress', '선도자 요새', '첫 탑을 완료하면 선도자 요새가 솟아오릅니다. 요새 안에서 아이콘이 붙은 지도와 퀘스트 목표가 핵심 아틀라스 포인트를 줍니다.', {
          nameEn: 'Precursor Fortress',
        }),
        row('halls', '가부장과 가모장의 전당', '전당 보스가 기원 전기불꽃과 기원 요람을 떨어뜨립니다.', {
          nameEn: 'Patriarch / Matriarch Halls',
          note: '1.0.0부터 서판의 경로석 증가 속성은 전기불꽃, 요람, 위기 조각의 드롭 확률을 올리지 않습니다. 경로석 자체의 경로석 확률 속성만 적용됩니다.',
        }),
        row('core', '기원 핵 제작', '기원의 탑에서 전기불꽃과 요람을 합쳐 기원 핵을 만듭니다.', { nameEn: 'Origin Core' }),
        row('fight', '신성의 중재자', '승강기를 타고 올라가 기원 핵을 씁니다.', {
          nameEn: 'Arbiter of Divinity',
          note: '요새 지도를 대신 완료해 포인트를 주던 기능은 1.0.0에서 없어졌습니다.',
        }),
      ],
    },
    {
      id: 'rules',
      titleKo: '최종 보스 공통 규칙',
      kind: 'rules',
      entries: [
        row('quest-version', '퀘스트판과 반복판', '모든 최종 보스에는 확정으로 갈 수 있는 퀘스트판과 더 어려운 반복판이 있습니다.'),
        row('citadel', '성채', '철의 성채, 돌의 성채, 구리의 성채는 경로석 15티어 이상이 필요합니다. 성채 보스가 위기 조각을 떨어뜨립니다.', {
          nameEn: 'Citadels',
        }),
        row('calamity', '대재난 조각', '1차, 2차, 3차 대재난 조각은 더 이상 얻을 수 없습니다.'),
        row('difficulty', '보스 난이도', '아틀라스 패시브의 보스 전용 노드를 찍으면 지역 레벨이 1 오르고 보스가 강해집니다.', {
          note: '시련의 대가와 자로크는 해당하지 않습니다.',
        }),
        row('league-points', '리그 최종 보스 포인트', '리그 최종 보스를 잡으면 그 리그의 아틀라스 패시브 포인트 3점을 받습니다. 탐험은 예외입니다.', {
          note: '1.0.0 이전에는 6점이었습니다.',
        }),
        row('cap-first', '도전 전 확인', '원소 저항을 75%까지 채운 뒤 도전합니다.'),
      ],
    },
    {
      id: 'resists',
      titleKo: '중재자 속성 (0.5.5)',
      kind: 'table',
      table: {
        columns: ['보스', '저항', '약점'],
        rows: [
          ['신성의 중재자', '번개', '화염'],
          ['재의 중재자', '화염', '냉기'],
        ],
      },
    },
    {
      id: 'tablets',
      titleKo: '경로석과 서판 규칙',
      kind: 'rules',
      entries: [
        row('tier', '티어와 지역 레벨', '지역 레벨은 64에 경로석 티어를 더한 값입니다. 1티어는 65, 15티어는 79입니다.', {
          note: '16티어는 15티어 경로석을 바알 오브로 타락시켜야만 얻습니다.',
        }),
        row('mod-count', '속성 수', '경로석은 속성을 최대 6개, 서판은 최대 4개까지 가질 수 있습니다.'),
        row('combine', '같은 종류 합산', '같은 종류의 서판을 여러 개 넣으면 그 콘텐츠가 더 커지거나 더 많이 나옵니다.'),
        row('empty-slot', '빈 슬롯', '비워 둔 서판 슬롯마다 서판에 없는 리그 콘텐츠가 무작위로 붙습니다. 슬롯을 다 채우면 서판 콘텐츠만 나옵니다.'),
        row('identify', '감정 필수', '경로석은 감정해야 지도 장치에 넣을 수 있습니다.'),
        row('failed-map', '실패한 지도', '실패한 지도는 다시 돌 수 있지만 추가 콘텐츠가 없고 서판을 쓸 수 없습니다.', {
          note: '1.0.0부터 The Jade Isles, Sacred Reservoir, Derelict Mansion, Sealed Vault, 가부장의 전당, 가모장의 전당도 실패할 수 있습니다. 죽으면 다시 시도할 수 없습니다.',
        }),
        row('boss-waystone', '상위 경로석', '강한 지도 보스는 한 티어 높은 경로석을 자주 떨어뜨립니다.'),
      ],
    },
    {
      id: 'masters',
      titleKo: '아틀라스의 주인들',
      kind: 'rules',
      entries: [
        row('active', '한 명만 활성', '자도, 힐다, 도리아니 중 한 명을 활성화하고 자유롭게 바꿀 수 있습니다.', { nameEn: 'Jado, Hilda, Doryani' }),
        row('doryani', '도리아니', '지도에서 부활 횟수를 한 번 더 받을 수 있습니다.'),
        row('ancient', '고대 속성', '요새 밖의 지도에 붙습니다. 콘텐츠를 추가하는 속성이 붙으면 그 콘텐츠가 지도에 나옵니다.', {
          nameEn: 'Ancient Modifiers',
          note: '1.0.0부터 도시 생물 군계에는 붙지 않습니다.',
        }),
      ],
    },
    {
      id: 'v1',
      titleKo: '1.0.0에서 바뀐 것',
      kind: 'tips',
      entries: [
        row('tree', '핵심 아틀라스 트리 축소', '기존 보너스를 훨씬 적은 노드로 합쳤고, 전부 찍는 데 75포인트가 듭니다.', {
          note: '난이도를 올리던 노드 일부는 여러 선택지 중 하나를 고르는 노드가 되어 난이도 상승을 피할 수 있습니다.',
        }),
        row('points', '포인트 획득', '요새 안에서 아이콘이 붙은 지도와 퀘스트 목표만 포인트를 줍니다. 필요한 75점보다 많이 나오므로 대부분은 건너뛰어도 됩니다.', {
          note: '요새의 최종 보스를 잡을 즈음 트리가 완성되도록 맞춰져 있습니다.',
        }),
        row('hubs', '콘텐츠 거점 이동', '리그 콘텐츠 거점으로 바로 이동할 수 있습니다.', {
          note: '출시 전 발표 내용이고 1.0.0 패치 노트에는 없습니다.',
        }),
        row('maps', '새 지도', '엔드게임 지도 25종이 추가됩니다.', {
          note: '출시 전 발표 내용이고 1.0.0 패치 노트에는 없습니다.',
        }),
      ],
    },
  ],
  sources: [SRC.patch100, SRC.patch050, SRC.patch055, SRC.bossLoot, SRC.waystonesDb, SRC.tabletsDb, SRC.atlasMaxroll, SRC.conquerorsMaxroll],
};

const SEKHEMAS: CheatSheet = {
  id: 'sekhemas',
  nameKo: '세케마의 시련',
  nameEn: 'Trial of the Sekhemas',
  category: 'trial',
  summaryKo:
    '명예가 0이 되면 실패하는 로그라이크 전직 시련입니다. 명예는 플라스크, 재생, 흡수로 회복되지 않으므로 맞지 않는 것이 전부입니다. 방마다 은혜와 고난이 쌓입니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['g2_13', 'sanctum_', 'trial of the sekhemas', '세케마의 시련'],
  keyFacts: [
    { label: '명예', value: '생명력 + 에너지 보호막 기준' },
    { label: '명예 저항 상한', value: '75%' },
    { label: '층', value: '4층, 층마다 보스' },
    { label: '전직 5~6점', value: '진 바리야 60레벨 이상, 3층' },
    { label: '전직 7~8점', value: '75레벨 이상, 4층 + 자로크' },
  ],
  sections: [
    {
      id: 'avoid',
      titleKo: '피해야 할 고난',
      kind: 'avoid',
      entries: [
        row('corrosive', '부식성 혼합물', '방어도, 회피, 에너지 보호막이 사라집니다.', {
          nameEn: 'Corrosive Concoction',
          severity: 'fatal',
          buildTags: ['es', 'armour', 'evasion'],
          note: '명예가 에너지 보호막을 기준으로 잡히기 때문에 에너지 보호막 빌드에 가장 치명적입니다.',
        }),
        row('shattered-shield', '조각난 방패', '에너지 보호막이 크게 줄어듭니다.', {
          nameEn: 'Shattered Shield',
          severity: 'fatal',
          buildTags: ['es'],
          note: '수치는 출처에 따라 50% 감폭 또는 전부 제거로 다르게 적혀 있습니다.',
        }),
        row('chiselled', '깎아놓은 돌', '몬스터에게 맞으면 석화됩니다.', {
          nameEn: 'Chiselled Stone',
          severity: 'fatal',
          note: '석화된 동안 이어지는 공격을 그대로 맞습니다.',
        }),
        row('negation', '부정의 구슬', '고유가 아닌 유물이 효과를 내지 않습니다.', {
          nameEn: 'Orb of Negation',
          severity: 'fatal',
          note: '유물로 채운 명예 저항과 최대 명예가 사라집니다. 2층 이상은 유물을 전제로 맞춰져 있습니다.',
        }),
        row('forgotten', '잊힌 전통', '고유가 아닌 유물의 효과가 50% 감소합니다.', { nameEn: 'Forgotten Traditions', severity: 'fatal' }),
        row('scythe', '무시무시한 낫', '명예를 잃는 순간 시련이 끝납니다. 방 1~3개를 지나면 사라집니다.', {
          nameEn: 'Ghastly Scythe',
          severity: 'fatal',
          note: '걸린 동안에는 함정 방과 보스 방을 피합니다.',
        }),
        row('snare', '치명적인 올가미', '함정이 3배 피해를 줍니다.', {
          nameEn: 'Deadly Snare',
          severity: 'danger',
          note: '함정 통로 방을 피합니다. 어두운 구덩이(함정 피해 100% 증가)와 겹치면 한 번에 명예가 날아갑니다.',
        }),
        row('claws', '날카로운 발톱', '몬스터가 30% 더 많은 피해를 줍니다. 보스에게도 적용됩니다.', { nameEn: 'Honed Claws', severity: 'danger' }),
        row('wings', '마귀 날개', '몬스터의 행동 속도를 기본 아래로 늦출 수 없고, 공격·시전·이동 속도가 25% 증가합니다.', {
          nameEn: 'Fiendish Wings',
          severity: 'danger',
          note: '보스전이 크게 어려워집니다.',
        }),
        row('sandals', '낡은 샌들', '최근에 맞았으면 이동 속도가 감소합니다.', {
          nameEn: 'Worn Sandals',
          severity: 'danger',
          note: '자로크의 시간 정지 구간을 통과하지 못하게 될 수 있습니다. 4층에 갈 때는 반드시 피합니다.',
        }),
        row('mirror', '기만하는 거울', '고른 방으로 항상 가지는 않습니다.', {
          nameEn: 'Deceptive Mirror',
          severity: 'danger',
          note: '경로를 통제할 수 없게 됩니다.',
        }),
        row('veiled', '가려진 눈', '시련 지도에서 방 종류가 보이지 않습니다.', { nameEn: 'Veiled Sight', severity: 'danger' }),
        row('glass', '유리 파편', '다음에 얻는 은혜가 무작위 하급 고난으로 바뀝니다.', { nameEn: 'Glass Shard', severity: 'danger' }),
        row('flesh', '약화된 살점', '최대 명예가 25% 줄어듭니다.', { nameEn: 'Weakened Flesh', severity: 'danger' }),
        row('brick', '겸손한 친구', '은혜를 더 얻을 수 없습니다.', {
          nameEn: 'Unassuming Brick',
          severity: 'danger',
          note: '초반에 걸리면 이후 진행이 막힙니다.',
        }),
        row('thirst', '채워지지 않는 갈증', '신성한 물을 얻을 수 없습니다.', {
          nameEn: 'Unquenched Thirst',
          severity: 'danger',
          note: '상인에게서 은혜를 살 수 없게 됩니다.',
        }),
        row('branded', '낙인 찍힌 발바라크', '명예를 회복할 수 없습니다.', { nameEn: 'Branded Balbalakh', severity: 'danger' }),
        row('fangs', '굶주린 송곳니', '맞을 때마다 생명력, 마나, 에너지 보호막의 5%를 잃습니다.', {
          nameEn: 'Hungry Fangs',
          severity: 'caution',
          buildTags: ['es'],
          note: '자잘한 공격을 많이 맞는 방에서 위험합니다.',
        }),
      ],
    },
    {
      id: 'take',
      titleKo: '잡아야 할 은혜',
      kind: 'take',
      entries: [
        row('lacquer', '빛나는 광택제', '방어도, 회피, 에너지 보호막이 50% 늘어납니다.', {
          nameEn: 'Lustrous Lacquer',
          severity: 'best',
          buildTags: ['es', 'armour', 'evasion'],
        }),
        row('cloak', '세케마의 망토', '명예가 0이 되면 한 번, 명예를 가득 채우고 되살아납니다.', { nameEn: "Sekhema's Cloak", severity: 'best' }),
        row('statuette', '오발라 조각상', '최대 명예가 25% 늘어납니다.', { nameEn: 'Orbala Statuette', severity: 'best' }),
        row('hare', '산토끼 발', '이동 속도가 40% 증가합니다.', {
          nameEn: 'Hare Foot',
          severity: 'best',
          note: '자로크의 시간 정지 구간에 필요합니다.',
        }),
        row('dagger', '화려한 단검', '나와 소환수가 50% 더 많은 피해를 줍니다.', { nameEn: 'Ornate Dagger', severity: 'best', buildTags: ['minion'] }),
        row('vial', '핏빛 시약', '몬스터의 최대 생명력이 30% 줄어듭니다.', { nameEn: 'Sanguine Vial', severity: 'best' }),
        row('mask', '섬뜩한 가면', '몬스터가 20% 적은 피해를 줍니다.', { nameEn: 'Fright Mask', severity: 'best' }),
        row('ichor', '점성 있는 영액', '몬스터의 행동 속도가 15% 감소합니다.', { nameEn: 'Viscous Ichor', severity: 'best' }),
        row('crystal', '수정구', '시련 지도에서 방을 하나 더 멀리 봅니다.', {
          nameEn: 'Scrying Crystal',
          severity: 'good',
          note: '1층에서 고르기 좋습니다.',
        }),
        row('garukhan', '가루칸의 총애', '방마다 처음 맞는 피해를 무시합니다.', { nameEn: "Garukhan's Favour", severity: 'good' }),
        row('ahkeli', '아켈리의 수호', '맞은 뒤 1초 동안 피해를 받지 않습니다.', { nameEn: "Ahkeli's Guard", severity: 'good' }),
        row('peace', '찰나의 평화', '다음 방을 끝낼 때까지 피해를 받지 않습니다.', {
          nameEn: "Moment's Peace",
          severity: 'good',
          note: '보스 방 직전에 씁니다. 자로크의 시간 정지 실패는 막지 못합니다.',
        }),
        row('seal', '제국의 인장', '함정이 작동하지 않습니다.', { nameEn: 'Imperial Seal', severity: 'good' }),
      ],
    },
    {
      id: 'bosses',
      titleKo: '층별 보스',
      kind: 'bosses',
      entries: [
        row('rattlecage', '1층 대지 분쇄자, 덜컹거리는 창살', '느리고 큰 내려찍기를 쓰고, 체력이 낮아지면 화염 비를 약 1분 동안 뿌립니다.', {
          nameEn: 'Rattlecage, the Earthbreaker',
          severity: 'caution',
          damage: ['화염'],
          note: '냉기에 약합니다. 화염 비가 시작되기 전에 몰아서 잡습니다. 1.0.0부터 처음 잡으면 미가공 정신력 젬을 떨어뜨립니다.',
        }),
        row('twins', '2층 불타는 강의 하디, 얼어붙은 샘의 라피크', '한쪽이 먼저 죽으면 석상이 강해지고, 남은 쪽이 10초 뒤 회복합니다.', {
          nameEn: 'Hadi, Rafiq',
          severity: 'danger',
          damage: ['화염', '냉기'],
          note: '둘의 체력을 맞춰 동시에 잡습니다. 화염과 냉기 저항을 모두 채웁니다.',
        }),
        row('ashar', '3층 모래 어미 아샤르', '큰 꼬리 내려찍기와 독 공격을 쓰고, 잠수 구간에는 독침 함정이 깔립니다.', {
          nameEn: 'Ashar, the Sand Mother',
          severity: 'danger',
          damage: ['물리', '카오스'],
          note: '꼬리는 준비 동작을 보고 구릅니다. 잠수 구간에는 원을 그리며 뜁니다. 해독 호신부가 도움이 됩니다.',
        }),
        row('zarokh', '4층 시간의 자로크', '시간 정지 구간에 느려진 상태로 시간 구슬을 모두 모아야 합니다. 실패하면 명예와 상관없이 즉사합니다.', {
          nameEn: 'Zarokh, the Temporal',
          severity: 'fatal',
          damage: ['번개'],
          note: '이 구간에서는 구르지 않습니다. 이동 속도 유물과 산토끼 발을 준비하고 낡은 샌들을 피합니다.',
        }),
      ],
    },
    {
      id: 'rules',
      titleKo: '명예 규칙',
      kind: 'rules',
      entries: [
        row('honour-bar', '명예', '생명력, 에너지 보호막, 룬 수호에 피해를 받으면 명예도 함께 깎입니다. 0이 되면 시련이 끝납니다.', {
          note: '룬 수호가 받은 피해는 1.0.0부터 명예를 깎습니다.',
        }),
        row('no-restore', '회복 불가', '플라스크, 재생, 흡수로는 명예가 회복되지 않습니다. 유물, 은혜, 방 보상 성소로만 회복합니다.'),
        row('resistance', '명예 저항', '맞을 때 잃는 명예를 줄입니다. 75%면 피해 100에 명예 25를 잃습니다.', {
          note: '유물에서 가장 먼저 채울 수치입니다.',
        }),
        row('ward', '룬 수호', '최대 룬 수호가 시련 시작 명예에 더해집니다.'),
        row('keys', '열쇠', '열쇠는 마지막 보상 방에서 같은 금속의 상자 하나를 엽니다. 시련에 실패하면 들고 있던 열쇠가 사라집니다.'),
        row('water', '신성한 물', '상인에게서 은혜와 유물을 삽니다. 남은 물은 케스 대장간에서 열쇠로 바꿉니다.'),
      ],
    },
    {
      id: 'points',
      titleKo: '전직 포인트',
      kind: 'table',
      table: {
        columns: ['포인트', '조건'],
        rows: [
          ['1~2점', '발바라의 바리야 (2막 퀘스트)'],
          ['3~4점', '혼돈의 시련 3막 퀘스트 (키메랄 새겨진 결전)'],
          ['5~6점', '진 바리야 60레벨 이상, 시련 3개 (3층). 혼돈의 시련 10라운드로 대체 가능'],
          ['7~8점', '진 바리야 75레벨 이상, 시련 4개 (4층) + 자로크. 시련의 대가 처치로 대체 가능'],
        ],
      },
    },
    {
      id: 'tips',
      titleKo: '준비 요령',
      kind: 'tips',
      entries: [
        row('relic-order', '유물 우선순위', '명예 저항 75%, 최대 명예, 생명력과 방어, 이동 속도 순으로 맞춥니다.'),
        row('gold-key', '금 열쇠', '4층에서 장대한 파장 은닉함을 열 금 열쇠를 하나 남겨 둡니다.'),
        row('merchant', '상인 활용', '신성한 물로 은혜를 쌓습니다.'),
        row('late-afflictions', '후반에 받아도 되는 고난', '층의 마지막에는 물이나 상인에 관한 고난을 받아도 손해가 적습니다. 보스를 잡으면 층이 끝납니다.'),
      ],
    },
  ],
  sources: [SRC.sekhemasDb, SRC.trialsMaxroll, SRC.bossLoot, SRC.patch050, SRC.patch100],
};

const CHAOS_TRIAL: CheatSheet = {
  id: 'chaos-trial',
  nameKo: '혼돈의 시련',
  nameEn: 'Trial of Chaos',
  category: 'trial',
  summaryKo:
    '라운드마다 부정 속성 셋 중 하나를 골라 끝까지 안고 가는 전직 시련입니다. 같은 속성을 다시 고르면 단계가 오릅니다. 내 빌드의 약점을 건드리는 속성을 피하는 것이 전부입니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['g3_10', 'trial of chaos', 'temple of chaos', '혼돈의 시련', '혼돈의 사원'],
  keyFacts: [
    { label: '라운드', value: '4 / 7 / 10 (지역 레벨 1 / 60 / 75)' },
    { label: '보스 라운드', value: '4, 7, 10' },
    { label: '보상', value: '화폐, 영혼 핵' },
    { label: '시련의 대가', value: '운명 3종 필요' },
  ],
  sections: [
    {
      id: 'avoid',
      titleKo: '피해야 할 속성',
      kind: 'avoid',
      entries: [
        row('res', '저항 감소', '원소 저항이 단계별로 15, 25, 35, 45, 55% 줄어듭니다. 3단계부터 최대 저항도 깎입니다.', {
          nameEn: 'Reduced Resistances',
          severity: 'fatal',
          damage: ['화염', '냉기', '번개'],
          buildTags: ['es', 'life'],
          note: '5단계는 최대 저항이 15% 내려가 받는 원소 피해가 두 배를 넘습니다.',
        }),
        row('defences', '무너진 방어', '방어도, 회피, 에너지 보호막이 20, 35, 50, 65, 80% 줄어듭니다.', {
          nameEn: 'Damaged Defences',
          severity: 'fatal',
          buildTags: ['es', 'armour', 'evasion'],
          note: '에너지 보호막 빌드는 총량이 그대로 깎입니다.',
        }),
        row('recovery', '회복 감소', '생명력, 마나, 에너지 보호막 회복 속도가 20, 35, 50, 65, 80% 감소합니다.', {
          nameEn: 'Reduced Recovery',
          severity: 'fatal',
          buildTags: ['life', 'es'],
          note: '어떤 빌드든 고르지 않는 것이 좋습니다.',
        }),
        row('volatile', '일촉즉발의 마귀들', '몬스터가 죽을 때 10~50% 확률로 치명적인 폭발체를 남깁니다. 희귀 몬스터는 더 큰 것을 남깁니다.', {
          nameEn: 'Volatile Fiends',
          severity: 'fatal',
          buildTags: ['melee'],
          note: '한꺼번에 여러 개가 생깁니다. 무리를 한 번에 터뜨리는 근접 빌드가 특히 위험합니다.',
        }),
        row('doom', '임박한 멸망', '바닥에 멸망의 고리가 자라나 물리 피해로 폭발합니다.', {
          nameEn: 'Impending Doom',
          severity: 'fatal',
          damage: ['물리'],
          note: '2단계부터 피합니다.',
        }),
        row('shade', '뒤를 쫓는 그늘', '무적인 그늘이 파탄을 겁니다. 파탄이 7이 되면 시련에 실패합니다.', {
          nameEn: 'Stalking Shade',
          severity: 'fatal',
          note: '파탄은 시련이 끝날 때까지 쌓인 채로 남습니다.',
        }),
        row('enraged', '격앙된 보스', '보스의 강인함이 30, 60, 100%, 피해가 10, 20, 30% 증가합니다.', {
          nameEn: 'Enraged Bosses',
          severity: 'danger',
          note: '보스를 오래 잡는 빌드는 피합니다.',
        }),
        row('deadly', '치명적인 몬스터', '몬스터의 치명타 확률이 100~500% 증가합니다.', { nameEn: 'Deadly Monsters', severity: 'danger', buildTags: ['life'] }),
        row('chaotic', '혼돈의 몬스터', '몬스터가 피해의 5, 11, 17, 23, 29%를 추가 카오스 피해로 얻습니다.', {
          nameEn: 'Chaotic Monsters',
          severity: 'danger',
          damage: ['카오스'],
          note: '카오스 저항이 낮으면 피합니다. 카오스 면역 빌드는 무시해도 됩니다.',
        }),
        row('toxic', '맹독성 몬스터', '몬스터가 10~50% 확률로 출혈이나 중독을 겁니다.', {
          nameEn: 'Toxic Monsters',
          severity: 'danger',
          damage: ['지속피해(DoT)'],
          buildTags: ['life'],
          note: '카오스 면역 빌드는 무시해도 됩니다.',
        }),
        row('escalating', '받는 피해 점증', '방마다 받는 피해가 2.5, 1.75, 1초에 1%씩, 최대 50%까지 증가합니다.', {
          nameEn: 'Escalating Damage Taken',
          severity: 'danger',
          note: '방을 빨리 끝내지 못하는 빌드는 피합니다.',
        }),
        row('drought', '가뭄', '몬스터가 주는 플라스크와 호신부 충전이 20~100% 감소합니다.', {
          nameEn: 'Drought',
          severity: 'danger',
          note: '보스 라운드 전에는 플라스크 우물이 다시 채워집니다.',
        }),
        row('petrify', '석화의 조각상', '조각상의 시선 안에 서 있으면 석화됩니다.', { nameEn: 'Petrification Statues', severity: 'danger' }),
        row('vines', '얽어매는 몬스터', '맞으면 이동 속도를 크게 줄이는 덩굴이 붙습니다.', {
          nameEn: 'Entangling Monsters',
          severity: 'danger',
          buildTags: ['melee'],
        }),
        row('omnitect', '바알 종합체', '경기장 중앙의 바알 기계가 근처 침입자를 공격합니다.', {
          nameEn: 'Vaal Omnitect',
          severity: 'danger',
          note: '보스 공격과 겹칩니다.',
        }),
        row('paradox', '시간 역설', '버프가 50, 100, 200% 빨리 끝나고 디버프가 25, 50, 100% 오래 갑니다.', {
          nameEn: 'Time Paradox',
          severity: 'caution',
          note: '출혈, 중독, 기절, 석화가 길어집니다.',
        }),
        row('impotence', '간헐적 무기력', '8초마다 2초 동안 나와 소환수가 피해를 주지 못합니다.', { nameEn: 'Occasional Impotence', severity: 'caution' }),
      ],
    },
    {
      id: 'take',
      titleKo: '골라도 되는 속성',
      kind: 'take',
      entries: [
        row('reach', '거리 감폭', '효과 범위와 투사체 속도가 20~80% 줄어듭니다.', {
          nameEn: 'Lessened Reach',
          severity: 'good',
          note: '위험하지는 않고 처치가 느려집니다.',
        }),
        row('shielding', '방어하는 몬스터', '몬스터가 최대 생명력의 10~50%를 에너지 보호막으로 얻습니다.', { nameEn: 'Shielding Monsters', severity: 'good' }),
        row('prismatic', '분광 몬스터', '몬스터가 피해의 10~30%를 무작위 원소 추가 피해로 얻습니다.', {
          nameEn: 'Prismatic Monsters',
          severity: 'good',
          note: '원소 저항 75%가 전제입니다.',
        }),
        row('globules', '핏방울', '핏방울이 따라와 떨어지며 물리 피해를 줍니다.', {
          nameEn: 'Blood Globules',
          severity: 'good',
          note: '떨어지기 전에 구릅니다.',
        }),
        row('turrets', '불타는 포탑, 감전 포탑', '포탑이 화염 또는 번개 투사체를 쏩니다.', {
          nameEn: 'Burning / Shocking Turrets',
          severity: 'good',
          note: '원소 저항 75%면 감당할 수 있습니다.',
        }),
        row('rares', '치명적인 희귀 몬스터', '희귀 몬스터가 30, 60, 100% 늘어납니다.', {
          nameEn: 'Lethal Rare Monsters',
          severity: 'good',
          note: '전리품이 늘고 보스 라운드에는 영향이 없습니다.',
        }),
        row('future', '미래의 내기', '제시되는 속성이 한 단계씩 오르는 대신 화폐 보상 묶음이 두 배가 됩니다.', {
          nameEn: 'Wager of the Future',
          severity: 'best',
          note: '시련 후반에 고릅니다.',
        }),
      ],
    },
    {
      id: 'rules',
      titleKo: '진행 규칙',
      kind: 'rules',
      entries: [
        row('pick', '속성 선택', '라운드마다 부정 속성 셋 중 하나를 고릅니다. 고른 속성은 시련이 끝날 때까지 유지됩니다.'),
        row('chest', '보상 상자', '방이 끝날 때마다 보상 상자가 나와, 죽어도 보상을 전부 잃지는 않습니다.'),
        row('resume', '나갔다 돌아오기', '시련 도중에 나갔다가 나중에 이어서 할 수 있습니다.'),
        row('continue', '이어 하기', '10라운드 뒤 화폐를 건 내기로 두 번 더 이어 갈 수 있습니다. 성공할 때마다 다른 운명을 받습니다.'),
        row('well', '플라스크 우물', '보스 라운드 전에 플라스크 우물이 다시 채워집니다.'),
        row('stop', '멈출 때', '제시된 속성 셋이 모두 위험하고 좋은 보상을 들고 있으면 거기서 멈춥니다.'),
      ],
    },
    {
      id: 'trialmaster',
      titleKo: '시련의 대가 위험 패턴',
      kind: 'bosses',
      entries: [
        row('fates', '입장', '10라운드 보스 셋이 비겁한 운명, 치명적인 운명, 승리의 운명을 하나씩 떨어뜨립니다. 셋을 모두 모아야 탑이 열립니다.', {
          nameEn: 'Cowardly / Deadly / Victorious Fate',
        }),
        row('sunder', '갈래 분쇄', '준비 동작 뒤 바닥을 여러 갈래로 가릅니다.', {
          nameEn: 'Branching Sunder',
          severity: 'danger',
          damage: ['물리'],
          note: '준비 동작이 끝난 뒤에 구릅니다.',
        }),
        row('eruption', '피 분출', '소리 신호와 함께 바닥이 터집니다.', {
          nameEn: 'Blood Eruption',
          severity: 'danger',
          damage: ['물리'],
          note: '소리가 들리면 자리를 뜹니다.',
        }),
        row('spear', '혼돈의 창', '꽂힌 자리에서 물리 지속 피해 지대가 퍼집니다.', {
          nameEn: 'Chaos Spear',
          severity: 'danger',
          damage: ['물리', '지속피해(DoT)'],
          note: '지대 위에 서 있지 않습니다.',
        }),
        row('orbs', '피 구슬', '맞으면 방어구가 파괴됩니다.', { nameEn: 'Blood Orbs', severity: 'caution', damage: ['물리'], buildTags: ['armour'] }),
      ],
    },
    {
      id: 'rounds',
      titleKo: '새겨진 결전 지역 레벨과 라운드',
      kind: 'table',
      table: {
        columns: ['지역 레벨', '라운드', '전직 포인트'],
        rows: [
          ['1 이상', '4', '3~4점 (3막 퀘스트)'],
          ['60 이상', '7', ''],
          ['75 이상', '10', '5~6점. 운명 3종으로 시련의 대가를 잡으면 7~8점'],
        ],
      },
    },
    {
      id: 'tips',
      titleKo: '보상과 변경 예정',
      kind: 'tips',
      entries: [
        row('soul-core', '영혼 핵', '4, 7, 10라운드는 영혼 핵을 반드시 제시합니다.', { nameEn: 'Soul Core' }),
        row('quality', '속성과 보상', '속성을 고를수록 드롭 품질이 함께 오릅니다.'),
        row('v1', '1.0 개편', '1.0에서 혼돈의 시련이 개편된다는 보도가 있습니다. 세부 내용은 패치 노트에서 확인해야 합니다.'),
      ],
    },
  ],
  sources: [SRC.chaosDb, SRC.ultimatumDb, SRC.chaosMaxroll, SRC.trialmasterMaxroll, SRC.patch055],
};

const SURVIVAL: CheatSheet = {
  id: 'survival',
  nameKo: '사망 원인과 방어 기본기',
  nameEn: 'Defence basics',
  category: 'basics',
  summaryKo:
    '지도의 몬스터 피해는 저항 75%를 전제로 맞춰져 있습니다. 죽었다면 저항, 한 방을 버티는 총량, 지도 속성 순서로 확인합니다. 1.0의 사망 요약은 받은 피해를 속성별로 보여 줍니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: [],
  keyFacts: [
    { label: '저항 상한', value: '75% (최대 90%)' },
    { label: '저항 페널티', value: '65레벨부터 -60%' },
    { label: '방어도 상한', value: '피해 감소 90%' },
    { label: '튕겨내기', value: '피해 40% 방지' },
    { label: '희귀 몬스터 속성', value: '기본 최대 4개' },
  ],
  sections: [
    {
      id: 'resist',
      titleKo: '저항',
      kind: 'rules',
      entries: [
        row('cap', '상한 75%', '저항은 0%에서 시작하고 기본 상한은 75%입니다. 최대 저항 속성으로 90%까지 올릴 수 있습니다.'),
        row('half', '저항 50%의 의미', '화염 저항이 50%면 75%일 때보다 화염 피해를 두 배로 받습니다.', {
          severity: 'danger',
          damage: ['화염', '냉기', '번개'],
        }),
        row('chaos', '카오스 저항', '0%에서 시작하고 상한은 같은 75%입니다.', { damage: ['카오스'] }),
        row('overcap', '초과분', '저주와 노출에 대비해 75%를 넘겨 여유분을 둡니다.', {
          note: '노출은 1.0.0부터 기본으로 원소 저항을 30% 깎습니다. 이전에는 20%였습니다.',
        }),
      ],
    },
    {
      id: 'penalty',
      titleKo: '레벨별 저항 페널티',
      kind: 'table',
      table: {
        columns: ['지역 레벨', '원소 저항 페널티'],
        rows: [
          ['1', '0%'],
          ['16', '-10%'],
          ['33', '-20%'],
          ['45', '-30%'],
          ['54', '-40%'],
          ['60', '-50%'],
          ['65', '-60%'],
        ],
      },
    },
    {
      id: 'layers',
      titleKo: '방어 수단 한 줄 요약',
      kind: 'rules',
      entries: [
        row('armour', '방어도', '피해 감소 = 방어도 / (방어도 + 12 x 피해). 상한은 90%입니다.', {
          buildTags: ['armour'],
          damage: ['물리'],
          note: '자잘한 공격에 강하고 큰 한 방에는 약합니다.',
        }),
        row('evasion', '회피', '타격과 투사체를 완전히 피할 확률을 줍니다. 공격자의 명중에 따라 달라집니다.', { buildTags: ['evasion'] }),
        row('es', '에너지 보호막', '출혈과 중독을 뺀 모든 피해를 생명력 대신 받습니다. 피해를 받지 않으면 재충전됩니다.', {
          buildTags: ['es'],
          damage: ['카오스'],
          note: '카오스 피해는 에너지 보호막을 두 배로 깎습니다.',
        }),
        row('ward', '룬 수호', '죽을 피해를 받으면 생명력이 1로 남고 나머지를 룬 수호가 받습니다. 기본으로 초당 5% 재생합니다.'),
        row('charms', '호신부 슬롯', '1.0.0부터 호신부 슬롯을 최대 6개까지 늘릴 수 있습니다. 이전 상한은 3개였습니다.', { nameEn: 'Charm Slots' }),
        row('corrupted-blood', '타락한 피', '1.0.0에서 피해를 받을 때 생명력을 추가로 잃게 하는 디버프로 바뀌었습니다. 최대 생명력의 절반까지만 쌓입니다.', {
          nameEn: 'Corrupted Blood',
          buildTags: ['life'],
          note: '피해로 생명력을 잃으면 같은 양의 타락한 피가 사라지면서 잃는 생명력이 두 배가 됩니다. 넘치는 생명력 회복은 타락한 피를 없앱니다.',
        }),
        row('block', '막기', '피해를 완전히 막지만 기절은 걸릴 수 있습니다. 붉게 빛나고 소리 신호가 나는 보스 기술은 막을 수 없습니다.'),
        row('deflect', '튕겨내기', '튕겨내면 타격 피해의 40%를 막습니다.', { buildTags: ['evasion'] }),
        row('dodge', '구르기', '동작의 약 80% 동안 타격과 투사체를 피합니다. 범위 피해는 피하지 못합니다.', {
          severity: 'caution',
          note: '장판과 폭발은 구르기가 아니라 자리를 벗어나야 합니다.',
        }),
        row('ailments', '상태 이상', '감전되면 받는 피해가 20% 증가합니다. 출혈은 움직이는 동안 두 배가 됩니다.', {
          damage: ['번개', '지속피해(DoT)'],
          note: '1.0.0에서 출혈 기본 피해가 맞은 물리 피해의 초당 15%에서 30%로, 중독 기본 지속 시간이 2초에서 4초로, 점화가 4초에서 5초로 늘었습니다.',
        }),
      ],
    },
    {
      id: 'waystone',
      titleKo: '위험한 경로석 속성',
      kind: 'avoid',
      entries: [
        row('max-res', '플레이어 최대 저항 감소', '플레이어의 최대 저항이 8~10% 내려갑니다.', {
          severity: 'fatal',
          damage: ['화염', '냉기', '번개'],
          note: '저항 상한 자체가 내려가므로 초과분으로 메울 수 없습니다.',
        }),
        row('pen', '원소 저항 관통', '몬스터 피해가 원소 저항을 14~16% 관통합니다.', {
          severity: 'danger',
          damage: ['화염', '냉기', '번개'],
        }),
        row('recovery', '회복 속도 감소', '생명력과 에너지 보호막 회복 속도가 36~40% 줄어듭니다.', { severity: 'danger', buildTags: ['life', 'es'] }),
        row('crit', '몬스터 치명타', '치명타 확률이 260~300% 증가하고 치명타 피해 보너스가 26~30% 붙습니다.', { severity: 'danger', buildTags: ['life'] }),
        row('extra', '추가 원소 또는 카오스 피해', '몬스터가 피해의 20~24%를 추가 화염, 냉기, 번개, 카오스 피해로 줍니다.', {
          severity: 'danger',
          damage: ['화염', '냉기', '번개', '카오스'],
        }),
        row('armour-break', '방어구 파괴', '몬스터가 준 물리 피해의 30~45%만큼 방어구를 파괴합니다.', {
          severity: 'danger',
          damage: ['물리'],
          buildTags: ['armour'],
        }),
        row('cycling', '피해 불가 주기', '10초 중 3초 동안 플레이어와 소환수가 피해를 주지 못합니다.', { severity: 'caution' }),
        row('ailment', '중독과 출혈', '몬스터가 34~40% 확률로 중독을 겁니다.', { severity: 'caution', damage: ['지속피해(DoT)'], buildTags: ['es'] }),
      ],
    },
    {
      id: 'rare',
      titleKo: '위험한 희귀 몬스터 속성',
      kind: 'avoid',
      entries: [
        row('rare-extra', '추가 화염, 냉기, 번개, 카오스 피해', '피해의 40%를 해당 속성 추가 피해로 얻습니다.', {
          severity: 'danger',
          damage: ['화염', '냉기', '번개', '카오스'],
          note: '카오스 저항이 낮으면 추가 카오스 피해가 가장 아픕니다.',
        }),
        row('rare-crit', '추가 치명타', '치명타 확률이 300% 증가합니다.', { severity: 'danger', buildTags: ['life'] }),
        row('rare-haste', '가속', '이동 속도와 공격·시전 속도가 30% 증가합니다.', { severity: 'danger' }),
        row('rare-proj', '추가 투사체', '스킬이 투사체를 4개 더 쏩니다.', { severity: 'danger', buildTags: ['evasion'] }),
        row('rare-aoe', '효과 범위 증가', '효과 범위가 100% 늘어납니다.', { severity: 'danger' }),
        row('rare-break', '방어구 파괴', '준 물리 피해의 1000%만큼 방어구를 파괴합니다.', { severity: 'danger', damage: ['물리'], buildTags: ['armour'] }),
        row('rare-ailment', '항상 중독 유발, 항상 출혈 유발', '맞으면 반드시 중독이나 출혈이 걸립니다.', {
          severity: 'danger',
          damage: ['지속피해(DoT)'],
          buildTags: ['es'],
          note: '중독과 출혈은 에너지 보호막을 건너뛰고 생명력을 깎습니다.',
        }),
        row('rare-flask', '플라스크 충전 착취', '플라스크 충전이 초당 0.05씩 줄어듭니다.', { severity: 'caution' }),
        row('rare-death', '사망 시 폭발', '죽을 때 화염, 냉기, 번개 폭발을 일으킵니다.', {
          severity: 'caution',
          damage: ['화염', '냉기', '번개'],
          buildTags: ['melee'],
          note: '잡은 뒤 시체 위에 서 있지 않습니다.',
        }),
      ],
    },
    {
      id: 'revive',
      titleKo: '부활 횟수',
      kind: 'rules',
      entries: [
        row('mods-revive', '속성이 많을수록 줄어듦', '경로석의 속성 수가 많을수록 지도에서 허용되는 부활 횟수가 줄어듭니다.'),
        row('failed', '실패한 지도', '부활을 다 쓰면 그 지도의 추가 콘텐츠가 사라지고 다시 돌아야 합니다.'),
        row('quest-areas', '퀘스트 지역', '킹스마치의 폐허, 캐어 타르스, 시든 버드나무는 부활 횟수에 제한이 없습니다.'),
      ],
    },
    {
      id: 'recap',
      titleKo: '1.0 사망 요약',
      kind: 'tips',
      entries: [
        row('recap-what', '보여 주는 것', '받은 피해를 속성별로 나누고 속성마다 몇 %를 막았는지 보여 줍니다.', { nameEn: 'Death Recap' }),
        row('recap-use', '이 앱에서 쓰는 법', '가장 큰 비중의 속성을 사망 분석 탭에서 고르면 빌드 수치와 대조해 부족분을 알려 줍니다.'),
      ],
    },
  ],
  sources: [SRC.defenceMaxroll, SRC.waystonesDb, SRC.monsterModsDb, SRC.deathRecap, SRC.patch100],
};

const APP_WORKFLOW_SHORTCUTS: CheatSheet = {
  id: 'app-workflow-shortcuts',
  nameKo: '앱 단축키 · 인게임 워크플로 치트시트',
  nameEn: 'App Shortcuts & In-Game Workflow Cheatsheet',
  category: 'basics',
  summaryKo:
    '레이클라스트 수첩의 모든 단축키, GGG ToS 3.30.0 안전 규칙, 그리고 매핑→덤프 정산→감정→빌드 업그레이드까지 가장 빠른 실전 동선을 한눈에 정리했습니다.',
  patch: '1.0.0',
  verification: 'verified',
  zoneKeywords: [],
  keyFacts: [
    { label: '빠른 검색', value: 'Ctrl / ⌘ + K' },
    { label: 'AI 코치 옆창', value: 'Ctrl+L (앱) / Alt+L (웹)' },
    { label: '빌드 실행 취소', value: 'Ctrl / ⌘ + Z / Y' },
    { label: '퀵 치트시트', value: '? 키 (입력창 밖)' },
    { label: '화면 전환 단축키', value: '기본 꺼짐 (설정에서 켜기)' },
    { label: 'ToS 원칙', value: '클립보드 자동 감시·게임 입력 0건' },
  ],
  sections: [
    {
      id: 'shortcut-table',
      titleKo: '단축키 한눈에 보기',
      kind: 'table',
      table: {
        columns: ['단축키', '기능', '활성 조건', 'ToS 안전 비고'],
        rows: [
          ['Ctrl / ⌘ + K', '빠른 검색 열기/닫기', '항상 활성 (앱 창 포커스 시)', '앱 내부 화면·빌드·노드 탐색 전용'],
          ['Ctrl + L (앱) / Alt + L (웹)', 'AI 빌드 코치 옆창 열기/닫기', '항상 활성 (입력창 외부)', '클립보드·거래소 자동 접근 없음'],
          ['Ctrl / ⌘ + Z / Y', '빌드 변경 실행 취소 / 다시 실행', '빌드 화면 포커스 시 (입력창 외부)', '패시브·장비·스킬 변경 즉시 복원'],
          ['?', '1.0 퀵 치트시트 열기/닫기', '입력창 외부 포커스 시', '보스 생존 · 단축키 · 제작 즉시 확인'],
          ['Alt + Shift + A', '아이템 감정 · 시세 화면 전환', '상단 [설정]에서 단축키 켠 경우', '자동 복사 없음 · Ctrl+V 수동 붙여넣기'],
          ['Alt + Shift + R', '친절한 제작 가이드 화면 전환', '상단 [설정]에서 단축키 켠 경우', '스펙 천장·가치 사다리·단계별 레시피'],
          ['Alt + Shift + H', '미니 창 (HUD) 전환 (데스크톱 전용)', '데스크톱 앱 · [설정]에서 단축키 켠 경우', '세컨드 모니터 한 줄 요약 HUD'],
          ['Alt + Shift + C', '1.0 공략 치트시트 화면 이동', '상단 [설정]에서 단축키 켠 경우', '화면 이동 전용'],
          ['Alt + Shift + M', '맵 파밍 수익 기록 화면 이동', '상단 [설정]에서 단축키 켠 경우', '경로석·석판·덤프 정산 즉시 접근'],
          ['Alt + Shift + G', '제작 가이드 투명 오버레이 표시/숨김', '데스크톱 앱 · 글로벌 단축키 켠 경우(기본 꺼짐)', '창 표시 전용 · 게임 입력/클립보드 없음'],
          ['Alt + Shift + X', '제작 오버레이 클릭 통과 켜기/해제', '데스크톱 앱 · 글로벌 단축키 켠 경우(기본 꺼짐)', '메인 창 [클릭 통과 해제] 버튼 항상 지원'],
        ],
      },
    },
    {
      id: 'workflow-steps',
      titleKo: '실전 4단계 파밍 · 성장 루프',
      kind: 'steps',
      entries: [
        row('wf-1', '1단계 · 검색어 & 1.0 필터 준비', '필터·검색 탭에서 [내 빌드 맞춤 선택]과 [250자 압축]으로 경로석 위험 모드를 제외하고, 5단계 추천 필터 + 시세 자동 등급 반영으로 .filter 파일을 받습니다.'),
        row('wf-2', '2단계 · 경로석·석판 원-페이스트', '캠페인·맵핑 탭의 수익 대시보드에 경로석/선구자 석판을 붙여넣어 빌드 위험 여부와 다회 석판 분할 원가를 자동 기록합니다.'),
        row('wf-3', '3단계 · 덤프 일괄 정산 & 6단계 감정 큐', '파밍 후 덤프 탭 아이템을 한 번에 붙여넣어 잭팟 분리 시간당 수익(엑잘/시간)을 집계하고, 6단계 분류 큐(신성급/고가/중가/업그레이드/재련/상점행)로 정리합니다.'),
        row('wf-4', '4단계 · PoB2 예산 맞춤 업그레이드 & 공식 거래소 검색', '장비 쇼핑 및 빌드 거래소 탭에서 부족 저항·공격력 가중치를 반영한 공식 거래소 직행 링크를 열어 매물을 비교하고 장착합니다.'),
      ],
    },
  ],
  sources: [SRC.patch100, SRC.defenceMaxroll],
};

const CRAFT_CURRENCY_MATRIX_10: CheatSheet = {
  id: 'craft-currency-matrix-10',
  nameKo: '1.0 제작 화폐 · 징조(오멘) · 에센스 퀵 매트릭스',
  nameEn: '1.0 Crafting Currency, Omen & Essence Quick Matrix',
  category: 'league',
  summaryKo:
    'PoE 2 1.0 제작 시 가장 자주 참조하는 핵심 오브·징조(Omen)·에센스·액체감정·분열·재조합·정복자 약병의 역할과 최적 사용 시점을 요약했습니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: [],
  keyFacts: [
    { label: '최상위 베이스', value: 'iLv 81~82+ 확인' },
    { label: '분열(Fracture)', value: '희귀 4모드 이상 고정 시도' },
    { label: '징조(Omen)', value: '소지품 보관 상태에서 자동 발동' },
    { label: '재조합(Recomb)', value: '접두/접미 분리 후 합성' },
  ],
  sections: [
    {
      id: 'craft-table',
      titleKo: '1.0 핵심 제작 수단 매트릭스',
      kind: 'table',
      table: {
        columns: ['분류', '대표 아이템', '핵심 효과', '최적 사용 타이밍'],
        rows: [
          ['기본 승급', '진화 · 증강 · 제왕의 오브', '일반→마법(1~2줄)→희귀(3줄)', 'iLv 81+ 고티어 1~2옵션 베이스 출발 시'],
          ['타깃 추가', '에센스 · 상급 에센스', '특정 태그(생명/속도/원소 등) 확정 부여', '마법→희귀 승급 시 원하는 핵심 1줄 고정'],
          ['접사 고정', '분열의 오브 (Fracturing Orb)', '희귀(4줄+) 속성 중 1줄을 영구 고정', 'T1 물리%/+스킬/이속35% 확보 후 안전 제작 시작'],
          ['안전 제거', '소멸의 오브 + 좌/우측 소멸 징조', '접두 또는 접미 측에서만 무작위 1줄 제거', '한쪽(접두/접미)이 완성된 상태에서 반대쪽 정리'],
          ['저티어 교체', '카오스 오브 + 깎아내기 징조 (Whittling)', '아이템 레벨 요구치가 가장 낮은 모드를 우선 교체', '고티어 4~5줄이 완성되고 최하위 1줄만 바꿀 때'],
          ['이중 추가', '엑잘티드 오브 + 대승급 징조', '엑잘 1회 사용으로 접사 2줄 동시 추가', '빈 접사가 2줄 이상이고 엑잘 단가가 높을 때'],
          ['성유/목걸이', '액체 감정 (Distilled Emotions)', '목걸이에 패시브 주요 노드 1개 성유 부여', '트리 경로가 먼 핵심 주요 노드 절약'],
          ['1.0 정복자', '정복자 혈액 약병 · 재련', '혈액 벼림(Bloodforged) 특수 접미사 부여', '엔드게임 최종 슬롯 마감 단계'],
        ],
      },
    },
    {
      id: 'craft-tips',
      titleKo: '손해 줄이는 제작 체크리스트',
      kind: 'tips',
      entries: [
        row('cr-ilvl', '항상 iLv 먼저 확인', '목표 T1 접사가 열리는 최소 아이템 레벨(주로 iLv 81~82)을 먼저 확인하세요. 레벨이 부족하면 1,000번 돌려도 나오지 않습니다.', { severity: 'fatal' }),
        row('cr-buy', 'P90 비용 vs 거래소 매물가 비교', '평균(기대값)은 제작이 싸 보여도 P90 최악 비용이 거래소 매물가의 1.35배를 넘으면 즉시 구매가 안전합니다.', { severity: 'best' }),
      ],
    },
  ],
  sources: [SRC.patch100, SRC.conquerorsDb, SRC.ritualDb],
};

const ENDGAME_WAYSTONE_TABLET_10: CheatSheet = {
  id: 'endgame-waystone-tablet-10',
  nameKo: '1.0 경로석 · 석판 · 세케마 유물 퀵 치트시트',
  nameEn: '1.0 Waystone, Tablet & Sekhema Relic Quick Cheatsheet',
  category: 'mechanic',
  summaryKo:
    'T15+ 경로석에서 반드시 걸러야 할 치명 모드, 1.0 지도 장치 3슬롯 석판 조합, 세케마 4층 명예 저항 세팅을 30초 안에 확인합니다.',
  patch: '1.0.0',
  verification: 'partial',
  zoneKeywords: ['waystone', 'tablet', 'sekhema', '경로석', '석판', '세케마'],
  keyFacts: [
    { label: '경로석 1순위 제외', value: '저항 관통 · -최대저항 · 회복감폭' },
    { label: '1.0 석판 슬롯', value: '0~2모드 1슬롯 / 3~5모드 2슬롯 / 6모드 3슬롯' },
    { label: '세케마 필수 캡', value: '명예 저항 75% (유물 합산)' },
    { label: '정규식 한도', value: 'PoE 2 검색창 최대 250자' },
  ],
  sections: [
    {
      id: 'ws-danger-table',
      titleKo: '빌드별 경로석 즉시 회피(리롤) 모드',
      kind: 'table',
      table: {
        columns: ['경로석 위험 모드', '가장 치명적인 빌드', '정규식 제외 키워드(KO / EN)'],
        rows: [
          ['몬스터 원소 저항 관통', '모든 빌드 (특히 저항 상한 의존)', '!관통 / !penetr'],
          ['플레이어 최대 저항 -%', '모든 빌드 (원소 피해 1.5~2배 급증)', '!최대.*저항 / !mum.*re'],
          ['생명력·ES 회복 속도 감폭', 'ES 재충전·재생·흡수 빌드', '!회복 속도 / !less recovery'],
          ['불타는 지대 (Burning Ground)', '에너지 보호막(ES) 재충전 빌드', '!불타는 지대 / !burning ground'],
          ['플레이어 방어도 감폭', '방어도 중심 워리어·타이탄', '!방어도.*감폭 / !less armour'],
          ['플레이어 회피 감폭', '회피 중심 레인저·몽크', '!회피.*감폭 / !less evasion'],
          ['몬스터 상태이상 한계치 증가', '중독·출혈·점화·동결 주력 빌드', '!상태 이상 한계 / !ailment threshold'],
        ],
      },
    },
    {
      id: 'sekhema-quick',
      titleKo: '세케마 4층(자로크) 유물 & 은혜 우선순위',
      kind: 'take',
      entries: [
        row('sek-hres', '명예 저항 75% 캡 최우선', '유물 옵션으로 명예 저항을 75%까지 먼저 채우면 1~4층 명예 피해가 1/4로 줄어듭니다.', { severity: 'best' }),
        row('sek-merchant', '상인 선택지 + 성수 할인 조합', '상인 선택지 추가 유물 + 은혜 50% 할인 조합은 3~4층에서 피해 +50%/이동속도 +40% 은혜를 안정적으로 확보합니다.', { severity: 'good' }),
        row('sek-avoid', '절대 금지 고통(Affliction)', '명예 회복 불가, 은혜 획득 불가, 방어/회피/ES 0, 무작위 방 이동은 보스전 실패의 1순위 원인입니다.', { severity: 'fatal' }),
      ],
    },
  ],
  sources: [SRC.waystonesDb, SRC.tabletsDb, SRC.sekhemasDb, SRC.patch100],
};

export const CHEAT_SHEETS: CheatSheet[] = [
  APP_WORKFLOW_SHORTCUTS,
  CONQUERORS,
  CRAFT_CURRENCY_MATRIX_10,
  ENDGAME_WAYSTONE_TABLET_10,
  BREACH,
  RITUAL,
  DELIRIUM,
  EXPEDITION,
  ABYSS,
  VAAL_TEMPLE,
  SEKHEMAS,
  CHAOS_TRIAL,
  ATLAS,
  SURVIVAL,
];

