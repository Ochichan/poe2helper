export interface AscendancyPreview {
  name: string;
  className: string;
  nameKo: string;
  sourceUrl: string;
  treeImages: string[];
  nodes: Array<{
    name: string;
    sheet: number;
    effectKo: string;
  }>;
}

const officialPatchNotes = 'https://pathofexile2.com/community/post/683';
const imageRoot = '/data/ascendancy-preview';

export const ascendancyPreviews: AscendancyPreview[] = [
  {
    name: 'Knight',
    className: 'Duelist',
    nameKo: '나이트',
    sourceUrl: officialPatchNotes,
    treeImages: [`${imageRoot}/knight-1.webp`, `${imageRoot}/knight-2.webp`],
    nodes: [
      {
        name: 'Honourbound',
        sheet: 1,
        effectKo:
          "'Honourbound Blade'를 부여한다. 존재 범위에 희귀 또는 고유 몬스터가 있으면 2초마다 기백(Valour) 4를, 영광 10을 소모할 때마다 기백 4를 획득한다. 최대 기백에서 Honourbound가 된다. 이 상태에서는 기백을 얻을 수 없고 최대치로 간주되며, 타격이 기백 5를 소모해 Waves of Justice를 발동한다.",
      },
      {
        name: 'Oathsworn',
        sheet: 1,
        effectKo: 'Honourbound 상태가 될 때 비피해 신단 버프 1개를 무작위로 20초 동안 획득한다.',
      },
      {
        name: 'Righteous Bastion',
        sheet: 1,
        effectKo: '막은 피해의 25%와 같은 가호를 4초 동안 획득한다.',
      },
      {
        name: 'Lead the Crusade',
        sheet: 1,
        effectKo:
          '영광을 필요로 하는 스킬이 2초마다 영광 3을 생성한다. 두 묶음 중 하나를 선택한다. 1) 단일 희귀·고유 적이 존재 범위에 있을 때 주는 피해 15% 증폭 + 둘러싸였을 때 받는 피해 15% 감폭. 2) 둘러싸였을 때 주는 피해 15% 증폭 + 단일 희귀·고유 적이 존재 범위에 있을 때 받는 피해 15% 감폭.',
      },
      {
        name: 'Glorious Entrance',
        sheet: 1,
        effectKo: "'Liberator’s Chariot'를 부여한다. 공개된 15레벨 기준 사용에 영광 100이 필요하다. 공격 명중 시 몬스터 위세의 100%를 영광으로 얻고 고유 몬스터에게서 얻는 영광은 50% 감폭된다. 돌진 중 이동 속도는 30% 증가하고, 깃발은 재사용 대기시간 회복 속도가 100% 증가한 상태로 발동한다.",
      },
      {
        name: 'Esteemed Mentor',
        sheet: 1,
        effectKo: "'종자 소환(Summon Squire)' 스킬을 부여한다. 공개된 15레벨 종자는 모든 능력치가 90이고, 지난 8초 동안 사용한 서로 다른 스킬마다 주는 피해가 20% 증폭되며, 받는 피해 80% 감폭과 모든 원소 저항 30%를 가진다.",
      },
      {
        name: 'Bannerlord',
        sheet: 2,
        effectKo:
          'Maraketh, Karui, Vaal, Ezomyte, Kalguuran Standard 중 하나를 선택해 스킬로 부여한다.',
      },
      {
        name: 'Maraketh Standard',
        sheet: 2,
        effectKo: '깃발 설치 시 Whirlwind 3개를 생성하고 2.2초마다 추가로 생성한다. 설치된 깃발은 범위 안 Whirlwind에 1초마다 단계 1을 추가한다.',
      },
      {
        name: 'Karui Standard',
        sheet: 2,
        effectKo: '깃발 설치 시 Earthen Protrusion 3개를 생성하고 1.4초마다 추가로 생성한다.',
      },
      {
        name: 'Vaal Standard',
        sheet: 2,
        effectKo: '깃발 설치 시 Blood Field 2개를 생성하고 8초마다 추가로 생성한다.',
      },
      {
        name: 'Ezomyte Standard',
        sheet: 2,
        effectKo: '깃발 오라가 장착한 저주를 반경 안 적에게 적용하며, 보조 대상 저주의 강도가 20% 감폭된다.',
      },
      {
        name: 'Kalguuran Standard',
        sheet: 2,
        effectKo: '깃발 설치 시 Runemark 6개를 생성하고 0.75초마다 추가로 생성한다.',
      },
    ],
  },
  {
    name: 'Master at Arms',
    className: 'Duelist',
    nameKo: '마스터 앳 암즈',
    sourceUrl: officialPatchNotes,
    treeImages: [
      `${imageRoot}/master-at-arms-1.webp`,
      `${imageRoot}/master-at-arms-2.webp`,
      `${imageRoot}/master-at-arms-3.webp`,
      `${imageRoot}/master-at-arms-4.webp`,
      `${imageRoot}/master-at-arms-5.webp`,
    ],
    nodes: [
      {
        name: 'Lessons in War',
        sheet: 1,
        effectKo:
          "'녹은 자의 대장간(Forge of the Molten One)', '눈 덮인 산봉우리의 폭풍(Tempest of the Snowy Peaks)', '폭풍의 바다 도관(Conduit of the Stormy Seas)' 중 하나를 선택한다. 선택한 스킬과 연결된 패시브 묶음이 열린다.",
      },
      {
        name: 'Conduit of the Stormy Seas',
        sheet: 1,
        effectKo: '공개된 15레벨 스킬은 재사용 대기시간 6초, 도관 기본 내구도 10, Brinerot Arc 발동 간격 0.15초를 가진다. 무기를 회수하기 전에는 해당 무기로 공격할 수 없다.',
      },
      {
        name: 'Deadly Current',
        sheet: 1,
        effectKo: 'Brinerot Arc가 1회 추가 연쇄하고, 도관을 1개 추가 생성한다.',
      },
      {
        name: 'Lightning Strikes',
        sheet: 1,
        effectKo: '도관 반경 안에서 사용한 타격 스킬이 도관의 Brinerot Arc도 발동시킨다.',
      },
      {
        name: 'The Storm Lord',
        sheet: 1,
        effectKo:
          '명중의 번개 피해가 감전 확률에 기여하지 않고 감전사 축적에 기여한다. 감전사시킨 대상은 감전된다.',
      },
      {
        name: "Tsoatha's Blessing",
        sheet: 1,
        effectKo: '던진 무기의 번개 피해의 30%와 같은 양을 추가 번개 공격 피해로 획득한다.',
      },
      {
        name: 'Forged in Pain',
        sheet: 2,
        effectKo: 'Molten Eruption이 명중하면 Redblade-Forged를 부여한다.',
      },
      {
        name: 'Forge of the Molten One',
        sheet: 2,
        effectKo: '공개된 15레벨 스킬은 재사용 대기시간 6초, Molten Sphere 기본 내구도 6, 지속시간 10초를 가진다. 3미터 안에서 0.6초마다 Redblade-Forged를 주고, 타격이 Redblade-Forged를 소모해 Flare를 발동한다.',
      },
      {
        name: 'Heat Mirage',
        sheet: 2,
        effectKo: 'Redblade-Forged를 소모하면 Forged Mirage가 해당 타격을 반복한다.',
      },
      {
        name: 'From the Ashes',
        sheet: 2,
        effectKo: '유발한 점화가 1.5미터 안에 0.5초 동안 머무는 다른 적에게 퍼진다.',
      },
      {
        name: 'Molten Offering',
        sheet: 2,
        effectKo: '던진 무기의 화염 피해의 30%와 같은 양을 추가 화염 공격 피해로 획득한다.',
      },
      {
        name: 'Myriad Flurry',
        sheet: 3,
        effectKo: '내구도가 40% 감폭된 폭풍을 3개 생성하며, 폭풍은 더 이상 투사체를 복제하지 않는다.',
      },
      {
        name: 'Tempest of the Snowy Peaks',
        sheet: 3,
        effectKo: '공개된 15레벨 스킬은 재사용 대기시간 6초, Tempest 기본 내구도 10, 지속시간 10초를 가진다. 강타는 내구도를 2, 투사체는 1 줄이고, Icy Slam이 4미터 안 적을 노린다.',
      },
      {
        name: 'Avalanche',
        sheet: 3,
        effectKo: '투사체에 파괴된 폭풍이 반경 안 적의 발아래에 Icy Slam을 발동시킨다.',
      },
      {
        name: 'One with Winter',
        sheet: 3,
        effectKo: '유발한 동결이 제거되기 전에 1회 추가로 소모될 수 있다.',
      },
      {
        name: "Mountain's Favour",
        sheet: 3,
        effectKo: '던진 무기의 냉기 피해의 30%와 같은 양을 추가 냉기 공격 피해로 획득한다.',
      },
      {
        name: 'Formative Years',
        sheet: 4,
        effectKo: "'Blades of the Blackguard', 'Blood of the Arena', 'Sand of the Dunes' 중 하나를 선택해 스킬로 부여한다.",
      },
      {
        name: 'Blades of the Blackguard',
        sheet: 4,
        effectKo: '공개된 13레벨 스킬은 강타 시 2.5㎡당 칼날 1개(최대 5개)를 생성한다. 폭발 반경 1미터, 칼날 지속 8초, 번개 광선으로 명중 시 충전 4초, 동시에 활성화할 수 있는 칼날 한도 10개다.',
      },
      {
        name: 'Blood of the Arena',
        sheet: 4,
        effectKo: '공개된 15레벨 스킬은 명중 물리 피해의 20%를 혈액 손실로 유발한다. 마무리 일격 시 적의 혈액 손실량의 32%를, 혈액 손실 소모 시 18%를 생명력으로 흡수한다.',
      },
      {
        name: 'Sand of the Dunes',
        sheet: 4,
        effectKo: '공개된 15레벨 스킬은 적을 기절시킬 수 없고, Disk가 기본 지속시간에 걸쳐 효과 범위가 최대 150%까지 증폭된다. 명중 간격은 0.15초, 지속시간은 1.4초다.',
      },
      {
        name: 'Traditions of Combat',
        sheet: 4,
        effectKo:
          '바알, 마라케스, 카루 문화 중 하나를 선택한다. 선택한 문화에 해당하는 패시브 효과를 연다.',
      },
      {
        name: 'Vaal Artefacts',
        sheet: 4,
        effectKo:
          '공격 명중 시 10% 확률로 대상의 출혈을 가중하고, 무기 능력치 요구량이 30% 감소한다. 생명력 흡수가 물리 피해와 화염 피해를 기준으로 회복한다.',
      },
      {
        name: 'Maraketh Artefacts',
        sheet: 4,
        effectKo:
          '명중의 냉기 피해가 화염 취약성과 점화 강도에도 기여하고, Sand Disk 명중이 Wind Blade 1개를 유발한다. 힘이 15% 증가한다.',
      },
      {
        name: 'Karui Artefacts',
        sheet: 4,
        effectKo:
          '최대 생명력 +200. 공격이 생명력 소모량의 15%와 같은 추가 물리 피해를 획득한다. 마나 플라스크 사용 시 회복량의 100%와 같은 가호를 4초 동안 획득한다.',
      },
      {
        name: 'Defensive Styles',
        sheet: 4,
        effectKo:
          '격노 1당 명중 생명력 손실 0.5% 방지(최대 50%) 후 방지량을 4초에 걸쳐 잃고 격노 효과 30% 감폭, 최대 생명력 초과 생명력 흡수 허용 및 생명력이 가득 찬 동안 흡수량 80% 감폭, 최근 튕겨내지 않았다면 다음 명중을 튕겨내고 그 명중으로 격분 충전 1개 획득 중 하나를 선택한다.',
      },
      {
        name: 'Manifold Master',
        sheet: 5,
        effectKo:
          '무기 세트를 1개 추가하고 세트마다 무료 Weapon Mastery 1개를 선택한다. 무기 능력치 요구량이 20% 감소하며, 패시브 포인트 6개가 무기 세트 포인트로 바뀐다.',
      },
      {
        name: 'Weapon Mastery: Pinpoint',
        sheet: 5,
        effectKo: '점화 지속시간 20% 증폭, 재사용 대기시간 회복 속도 20% 증가, 이동 중 스킬 사용의 이동 속도 페널티 20% 감폭.',
      },
      {
        name: 'Weapon Mastery: Ruin',
        sheet: 5,
        effectKo: '타격이 범위 피해를 주고, 적 처치 시 영광 1을 생성하며, 함성이 공격을 1회 추가로 강화한다.',
      },
      {
        name: 'Weapon Mastery: Conviction',
        sheet: 5,
        effectKo:
          '마무리 일격 시 적의 혈액 손실량의 20%를 생명력으로 흡수하고, 명중의 물리 피해가 행운의 영향을 받으며, 마지막 타격을 연속 2회 수행할 수 있다.',
      },
      {
        name: 'Weapon Mastery: Malice',
        sheet: 5,
        effectKo: '강화된 공격 명중이 꿰뚫기를 유발하고, 기습 명중이 피해의 30%와 같은 타락한 피를 유발한다. 최대 Darkness +5.',
      },
      {
        name: 'Weapon Mastery: Consideration',
        sheet: 5,
        effectKo: '막기 확률 +15%, 정신력 10% 증가, 균열이 1회 추가로 갈라진다.',
      },
      {
        name: 'Weapon Mastery: Bombardment',
        sheet: 5,
        effectKo:
          '반복 가능한 공격이 20% 확률로 1회 추가 반복되고, 투사체가 연쇄할 확률이 50% 추가되며, 대상에게 적용할 수 있는 중독 최대치가 +1 된다.',
      },
      {
        name: 'Weapon Mastery: Determination',
        sheet: 5,
        effectKo:
          '적 처치 시 존재 범위의 적을 위협하고, Parried 디버프 지속시간이 1초 증가하며, 타격이 6초마다 Vampirically Boosted 상태가 된다.',
      },
    ],
  },
  {
    name: 'Assassin',
    className: 'Shadow',
    nameKo: '어쌔신',
    sourceUrl: officialPatchNotes,
    treeImages: [`${imageRoot}/assassin-1.webp`, `${imageRoot}/assassin-2.webp`],
    nodes: [
      {
        name: "Reaper's Touch",
        sheet: 1,
        effectKo:
          "처치한 희귀·고유 적의 위세 1당 Reaper's Touch 1을 획득하고, 고유 적에게 주는 피해가 15% 증폭된다. 최대 100이다. 일반·마법 대상 명중 시 1을 소모해 해당 명중에 Culling Strike와 무한 Culling Strike 한계치를 부여하며, 10초 동안 획득하지 않으면 전부 잃는다.",
      },
      {
        name: 'Soul Collector',
        sheet: 1,
        effectKo:
          "처치한 적의 위세 1당 Killstreak 1을 획득한다. 달성한 보상은 해당 지역에서 유지되며, 8초간 처치하지 않으면 마지막으로 달성한 단계까지 내려간다. 25: 회피·에너지 보호막 15% 증폭. 60: Reaper's Touch 20 획득(지역당 1회). 100: Opening Blow 시 생명력 5 획득. 150: 존재 범위의 적 Haunted. 250: 스킬 속도 8% 증가. 400: 처치 시 존재 범위의 적 위협. 600: 초당 치명타 확률 5% 증가(최대 40%, 치명타 시 초기화). 800: Opening Blow 한계치 50% 증가. 1000: 고유 적에게 Culling Strike 및 Culling Strike 한계치 100% 증가.",
      },
      {
        name: "Prospero's Blade",
        sheet: 1,
        effectKo:
          'Soul Contract를 열고, 고유 보스를 처치하면 Prospero\'s Coin이 떨어지게 한다. 코인을 최대 2개 장착할 수 있다.',
      },
      {
        name: 'Lethal Venom',
        sheet: 1,
        effectKo:
          '유발한 중독이 피해를 30% 빠르게 준다. 비-괴사성 중독에 걸린 대상에게 다른 비-괴사성 중독을 유발할 수 없다. 유발한 비-괴사성 중독이 끝날 때 20% 확률로 지속시간이 20초로 고정된 괴사성 중독으로 다시 유발된다.',
      },
      {
        name: 'Elusive Shade',
        sheet: 1,
        effectKo: "'Into the Shadows'를 부여하고, 은신 상태에서 모든 명중을 튕겨낸다.",
      },
      {
        name: 'Veil of Night',
        sheet: 1,
        effectKo: "'Into the Shadows'를 부여하고, 튕겨낸 명중이 은신을 해제하지 않는다. 공개된 18레벨 스킬은 은신 진입 후 2초 동안 탐지되지 않고, 10미터 안 적의 감각을 둔화시킨다.",
      },
      {
        name: 'First Blood',
        sheet: 2,
        effectKo: "'Bloodstalker'를 부여한다. 공개된 18레벨 스킬은 Shade 최대 생명력 1,433, Deathtouch 반경 10미터, 은신 중 이동 속도 10% 증가, Prey 지속시간 8초, Prey 처치 시 최대 생명력의 15% 회복 효과를 가진다.",
      },
      {
        name: 'Dark Fortune',
        sheet: 2,
        effectKo: '초당 Darkness 3을 재생하고, 생성한 Darkness Remnant가 Shadowcloak 5중첩도 부여한다.',
      },
      {
        name: 'Marked for Death',
        sheet: 2,
        effectKo: "'Assassin\'s Mark'를 부여한다. 공개된 18레벨 스킬은 표식 대상에 대한 이동 불가 축적을 34% 늘린다. 표식 대상이 해당 디버프 예비 상태에서 명중당하면 그 디버프에 해당하는 동결·감전사·기절·고정 중 하나가 걸리고, 활성화 시 크기가 42% 증가한 Critical Weakness 10을 유발한다. 표식 지속시간은 4초다.",
      },
    ],
  },
  {
    name: 'Infiltrator',
    className: 'Shadow',
    nameKo: '인필트레이터',
    sourceUrl: officialPatchNotes,
    treeImages: [`${imageRoot}/infiltrator-1.webp`, `${imageRoot}/infiltrator-2.webp`],
    nodes: [
      {
        name: 'Stolen Sight',
        sheet: 1,
        effectKo:
          '플레이어가 실명시킨 적의 치명타 확률이 30% 감소한다. 실명된 적이 존재 범위에 있으면 정확도·회피 20% 증폭, 치명타 확률 30% 증가 버프를 획득한다. 유발하는 실명 크기 보정이 Stolen Sight에도 적용된다.',
      },
      {
        name: 'Leave No Trace',
        sheet: 1,
        effectKo: '비-지속 범위 화염 스킬이 기폭 스킬이 되고, 기폭된 스킬의 피해가 20% 증폭된다.',
      },
      {
        name: 'Expert Planning',
        sheet: 1,
        effectKo: '재사용 대기시간 회복 속도가 30% 증가하고, 비-즉시 스킬의 재사용 횟수가 +1 된다.',
      },
      {
        name: 'Perfect Crime',
        sheet: 1,
        effectKo:
          "'Scapegoat'를 부여하고, 명중으로 받는 피해의 20%를 플레이어 대신 가장 가까운 Shade의 생명력에서 먼저 받는다. 공개된 18레벨 Scapegoat의 재사용 대기시간은 3초이고 Shade 최대 생명력은 1,433이다.",
      },
      {
        name: "Target: Maligaro's Workshop",
        sheet: 1,
        effectKo:
          '유발하는 꿰뚫기가 Spectral Impale로 바뀌고, 꿰뚫기를 추출할 때 준 범위 카오스 피해가 Neurotoxin을 유발한다. Spectral Impale 추출 폭발은 저장 피해의 60%와 같은 조정 불가 카오스 피해를 1.5미터 범위에 준다. Neurotoxin은 100%에서 5초 이동 불가와 받는 카오스 피해 20% 증가를 유발하며, 효과 종료 후 12초간 신경독 면역을 얻는다. 플레이어에게는 이동 불가 대신 이동 속도 70% 감속과 3초간 행동 불가가 적용된다.',
      },
      {
        name: "Target: The Lord's Labyrinth",
        sheet: 2,
        effectKo:
          "'Dart Traps'를 부여하고 플레이어의 위험 요소가 기폭될 때 발동시킨다. 공개된 18레벨 스킬은 재사용 0.40초(5회), 공격 피해 120%, 명중 시 중독·Maim 유발, 원형으로 투사체 4개 발사 효과를 가진다.",
      },
      {
        name: "Target: Cadigan's Forge",
        sheet: 2,
        effectKo:
          '장착한 갑옷의 방어도·회피 5당 최대 룬 수호 +1, 에너지 보호막 5당 +2를 획득한다. 예약이 없고 룬 수호 비용 효율이 100% 증가한 Leylines, Remnants of Kalguur, Conductive Runes, Fragments of the Past 중 하나를 선택한다.',
      },
      {
        name: 'The Grand Heist',
        sheet: 2,
        effectKo:
          "Maligaro's Perfection, Izaro's Prototype, Cadigan's Masterwork 중 하나를 선택한다. Cadigan's Masterwork는 룬 속성 1/2/3개를 얻을 확률이 각각 52%/35%/13%이다.",
      },
      {
        name: "Maligaro's Perfection",
        sheet: 2,
        effectKo: "1레벨 'Maligaro's Extraction'을 부여하고, 명중 시 꿰뚫기를 1개 추가로 추출한다.",
      },
      {
        name: "Izaro's Prototype",
        sheet: 2,
        effectKo: '토템 지속시간 10초, 한도 1개, 모든 원소 저항 +55%, 카오스 저항 +25%다. 반경 4미터에 2초마다 펄스를 발생시켜 모든 위험 요소를 기폭하고 다시 무장시킨다.',
      },
      {
        name: "Cadigan's Masterwork",
        sheet: 2,
        effectKo: '임의의 Runic Modifier 1개를 얻을 확률 52%, 2개 35%, 3개 13%인 지속 버프다.',
      },
    ],
  },
];
