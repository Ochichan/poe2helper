import type { CampaignRewardStep } from '../types/poe2';

type Act = CampaignRewardStep['act'];
export interface CampaignZoneGuide {
  id: string;
  act: Act;
  zoneEn: string;
  zoneKo: string;
  route: string;
  quest: string | null;
  waypoint: string | null;
  boss: string | null;
  resistance: string | null;
  /** Can the entire area be skipped while advancing the story? null means unknown. */
  skippable: boolean | null;
  rewardIds: string[];
  sourceUrl: string | null;
  kind: 'verified' | 'custom';
}

const BOSS_GUIDE = 'https://raiddex.com/en/path-of-exile-2/guides/act-bosses';
const EXILECON_DAY_ONE = 'https://www.youtube.com/watch?v=8FKW2rKJyxA';
export const CAMPAIGN_PREVIEW_NOTES: Record<5 | 6, { text: string; sourceUrl: string }> = {
  5: { text: '출시 전 시연에서는 항구에서 빈민가와 저수조를 거쳐 광장에 도착했습니다. 이후 구역의 연결 순서와 공식 한글 지명은 출시 후 확인이 필요합니다.', sourceUrl: EXILECON_DAY_ONE + '&t=20245s' },
  6: { text: '1.0 패치 노트에서 6막이 이야기의 마지막 장이라고 발표했습니다. 개별 구역과 보스 공략은 출시 후 확인이 필요합니다.', sourceUrl: 'https://pathofexile2.com/fullrelease' },
};

type Details = Partial<Pick<CampaignZoneGuide, 'quest' | 'waypoint' | 'boss' | 'resistance' | 'skippable' | 'rewardIds' | 'sourceUrl'>>;
function area(act: Act, zoneEn: string, zoneKo: string, route: string, details: Details = {}): CampaignZoneGuide {
  return {
    id: zoneEn.toLowerCase().replace(/'/g, '').replace(/\s+/g, '-'), act, zoneEn, zoneKo, route,
    waypoint: null, quest: null, boss: null, resistance: null, skippable: false, rewardIds: [],
    sourceUrl: 'https://poe2db.tw/kr/Act_' + act, kind: 'verified', ...details,
  };
}

// Acts 1–4 follow the published 0.5 campaign. The order within Act 2's horn quests and
// Act 4's island visits is a suggested itinerary. Areas are not compass directions on procedural maps.
export const CAMPAIGN_ZONE_GUIDES: CampaignZoneGuide[] = [
  area(1, 'The Riverbank', '강둑', '강을 따라 불어 터진 방아꾼을 처치하고 클리어펠 야영지로 들어가세요.'),
  area(1, 'Clearfell Encampment', '클리어펠 야영지', '야영지 밖 클리어펠로 나가세요. 퀘스트 보상을 받을 때 이곳으로 돌아옵니다.', { waypoint: '야영지 거점을 열어 두세요.' }),
  area(1, 'Clearfell', '클리어펠', '그렐우드로 이어지는 출구를 찾으세요. 진흙 토굴과 베이라는 선택 목표입니다.', {
    waypoint: '클리어펠 거점을 활성화하세요.', quest: '베이라를 처치하고 겨울 늑대의 머리를 사용하면 냉기 저항을 얻습니다.', rewardIds: ['a1-beira'],
  }),
  area(1, 'Mud Burrow', '진흙 토굴', '포식자를 쓰러뜨리고 야영지의 렌리에게 돌아가세요.', { skippable: true }),
  area(1, 'The Grelwood', '그렐우드', '영혼의 나무에서 우나를 부른 뒤 붉은 계곡으로 가세요.', { waypoint: '영혼의 나무로 돌아올 수 있게 거점을 열어 두세요.' }),
  area(1, 'The Red Vale', '붉은 계곡', '현장에 있는 오벨리스크를 작동시키고 조각을 모아 야영지의 렌리에게 가져가세요.'),
  area(1, 'The Grim Tangle', '으스스한 덩굴', '그렐우드에서 들어와 영원한 자의 공동묘지로 나가세요.'),
  area(1, 'Cemetery of the Eternals', '영원한 자의 공동묘지', '집정관의 능묘와 배우자의 무덤을 방문한 뒤 중앙 기념물에 돌아오세요.', { quest: '두 증표로 기념물을 열고 라클란과 싸우세요.' }),
  area(1, 'Mausoleum of the Praetor', '집정관의 능묘', '드레이븐을 쓰러뜨리고 증표를 회수해 공동묘지로 돌아가세요.'),
  area(1, 'Tomb of the Consort', '배우자의 무덤', '아시니아를 쓰러뜨리고 증표를 회수해 공동묘지로 돌아가세요.'),
  area(1, 'The Hunting Grounds', '사냥터', '오검 농지로 가세요. 프레이쏜은 정신력 보상을 얻는 샛길입니다.', {
    quest: '까마귀종을 쓰러뜨리고 전문화의 서를 사용하세요.', rewardIds: ['a1-crowbell'],
  }),
  area(1, 'Freythorn', '프레이쏜', '의식 제단을 차례로 끝낸 뒤 마지막 제단으로 가세요.', { skippable: true, quest: '연무 속의 왕을 처치하고 보상 해골을 사용하세요.', rewardIds: ['a1-king'] }),
  area(1, 'Ogham Farmlands', '오검 농지', '오두막에서 우나의 류트를 챙긴 뒤 오검 마을로 가세요.', { quest: '류트를 야영지의 우나에게 돌려주세요.', rewardIds: ['a1-lute'] }),
  area(1, 'Ogham Village', '오검 마을', '렌리의 작업장을 들른 뒤 사형 집행자를 처치하고 저택 성벽으로 이동하세요.', {
    quest: '대장장이 도구를 렌리에게 반납하면 분해 작업대를 사용할 수 있습니다.', rewardIds: ['a1-salvage'],
  }),
  area(1, 'Manor Ramparts', '저택 성벽', '교수대를 지나 오검 저택 입구로 가세요.'),
  area(1, 'Ogham Manor', '오검 저택', '저택 안쪽 투기장에서 지오너 백작을 처치하세요.', {
    quest: '가는 길에 살아있는 의례 양초덩어리를 잡고 최대 생명력 보상을 챙기세요.', rewardIds: ['a1-candlemass'],
    boss: '안개 속에서는 계속 이동하고, 검 주위에 퍼지는 서리 원에서 벗어나세요.', resistance: '냉기', sourceUrl: BOSS_GUIDE,
  }),

  area(2, 'Vastiri Outskirts', '바스티리 외곽', '토성파괴자를 쓰러뜨리고 아르듀라 카라반에 합류하세요.'),
  area(2, 'The Ardura Caravan', '아르듀라 카라반', '사막 지도에서 현재 퀘스트의 목적지를 선택한 뒤 카라반에서 내리세요.', { waypoint: '다른 갈래의 퀘스트로 바꿀 때 카라반 거점으로 돌아오세요.' }),
  area(2, 'Mawdun Quarry', '모둔 채석장', '채석장 안에서 광산 입구를 찾으세요.'),
  area(2, 'Mawdun Mine', '모둔 광산', '룻자를 처치한 뒤 카라반으로 돌아가 배반자의 통로로 이동하세요.'),
  area(2, "Traitor's Passage", '배반자의 통로', '할라니 관문으로 가세요. 전직을 원하면 발바라의 감옥에 들르세요.', { quest: '발바라의 바랴로 세케마의 시련에 입장할 수 있습니다.' }),
  area(2, 'Trial of the Sekhemas', '세케마의 시련', '바랴를 제단에 놓고 시련을 시작하세요. 전직 후에도 본편으로 돌아갈 수 있습니다.', { skippable: true, quest: '명예가 바닥나지 않게 방을 통과하고 전직 제단을 사용하세요.', rewardIds: ['a2-sekhemas'] }),
  area(2, 'The Halani Gates', '할라니 관문', '아살라와 관문을 통과한 뒤 모래폭풍 앞에서 카라반으로 돌아가세요.', { quest: '사막 지도에서 바스티리의 뿔피리 재료를 구하는 퀘스트들을 진행하세요.' }),
  area(2, 'Keth', '케스', '잃어버린 도시 입구로 가세요. 위압자 여왕 카발라는 선택 보스입니다.', { rewardIds: ['a2-kabala'], quest: '카발라가 떨어뜨린 전문화의 서를 사용하세요.' }),
  area(2, 'The Lost City', '잃어버린 도시', '폐허를 통과해 묻힌 성소로 내려가세요.'),
  area(2, 'Buried Shrines', '묻힌 성소', '아자리안을 쓰러뜨린 뒤 석관에서 퀘스트를 진행하세요.'),
  area(2, 'Mastodon Badlands', '마스토돈 불모지', '뼈 구덩이 입구를 찾아 상아를 추적하세요.'),
  area(2, 'The Bone Pits', '뼈 구덩이', '에크밥을 쓰러뜨리고 퀘스트 상아를 카라반으로 가져가세요.'),
  area(2, 'Valley of the Titans', '거신의 계곡', '세 봉인을 작동시키고 열린 문으로 거신 석굴에 들어가세요.', { waypoint: '거점 근처 메달리온은 두 부족 유물을 끼우는 곳입니다.' }),
  area(2, 'The Titan Grotto', '거신 석굴', '잘마라트를 쓰러뜨리고 화염 루비를 자르카에게 가져가세요.'),
  area(2, 'Deshar', '데샤르', '쓰러진 데카라에게서 마지막 편지를 챙긴 뒤 통곡의 길로 가세요.', { quest: '카라반의 샴브린에게 편지를 건네세요.', rewardIds: ['a2-deshar'] }),
  area(2, 'Path of Mourning', '통곡의 길', '통곡의 길 끝에서 데샤르의 첨탑으로 건너가세요.'),
  area(2, 'The Spires of Deshar', '데샤르의 첨탑', '가루칸의 자매들 기념물을 활성화한 뒤 첨탑의 토르 굴을 처치하세요.', { quest: '기념물에서 영구 번개 저항을 챙기세요.' }),
  area(2, 'The Dreadnought', '드레드노트', '연결된 수레를 따라 선두로 가서 흉물 자만라와 싸우세요.', { boss: '모래폭풍이 일면 아살라가 만든 방벽 뒤로 들어가세요.', resistance: '번개', sourceUrl: BOSS_GUIDE }),

  area(3, 'Sandswept Marsh', '모래에 휩쓸린 습지', '습지를 건너 지구라트 야영지를 찾으세요.'),
  area(3, 'Ziggurat Encampment', '지구라트 야영지', '두건 쓴 자와 대화하고 밀림 유적으로 출발하세요.', { waypoint: '세르비나 오스왈드에게 보상을 받을 때 야영지 거점으로 돌아오세요.' }),
  area(3, 'Jungle Ruins', '밀림 유적', '돌 제단에서 알바를 부르고 들끓는 불모지로 가세요.', { quest: '강력한 은빛주먹이 떨어뜨리는 전문화의 서를 사용하세요.', rewardIds: ['a3-silverfist'] }),
  area(3, 'The Venom Crypts', '독액 지하실', '뱀 여사제의 소굴에서 시신을 조사하고 세르비에게 돌아가세요.', { skippable: true, quest: '독을 건네고 원하는 영약을 고르세요.', rewardIds: ['a4-venom'] }),
  area(3, 'Infested Barrens', '들끓는 불모지', '키메랄 습지대로 이어지는 출구를 찾으세요.'),
  area(3, 'Chimeral Wetlands', '키메랄 습지대', '키메라 자이클루시언을 처치한 뒤 지콰니의 기계실로 가세요.', { quest: '혼돈의 시련에 쓸 새겨진 결전도 챙기세요.' }),
  area(3, 'The Temple of Chaos', '혼돈의 사원', '입구 제단에 새겨진 결전을 놓고 시련 방을 진행하세요.', { skippable: true, quest: '마지막 방을 마친 뒤 전직 제단을 확인하세요.', rewardIds: ['a3-chaos'] }),
  area(3, "Jiquani's Machinarium", '지콰니의 기계실', '작은 영혼 핵으로 제단을 작동시켜 지콰니의 지성소로 가세요.', { quest: '옆방의 검은턱이 주는 화염 핵을 사용하세요.', rewardIds: ['a4-blackjaw'] }),
  area(3, "Jiquani's Sanctum", '지콰니의 지성소', '양쪽 발전기를 작동시키고 핵의 간수를 처치하세요.', { quest: '큰 영혼 핵을 밀림 유적의 제단으로 가져가세요.' }),
  area(3, 'The Matlan Waterways', '마틀란 수로', '수로의 발판을 밟으며 전진하고 마지막 지렛대를 당겨 물을 빼세요.'),
  area(3, 'The Azak Bog', '아자크 습지대', '습지 깊은 곳에서 이그나그두크를 찾아 처치하세요.', { skippable: true, quest: '보상 해골을 직접 사용하면 정신력이 오릅니다.', rewardIds: ['a3-azak'] }),
  area(3, 'The Drowned City', '물에 잠긴 도시', '오물의 정점으로 가세요. 재련 작업대를 열려면 녹아내린 금고로 갈라지세요.'),
  area(3, 'The Molten Vault', '녹아내린 금고', '메크툴을 처치하고 카마사의 망치를 야영지의 오스왈드에게 건네세요.', { skippable: true, quest: '망치를 반납해 재련 작업대를 여세요.', rewardIds: ['a3-molten'] }),
  area(3, 'Apex of Filth', '오물의 정점', '오물의 여왕을 처치하고 사원 문을 열 우상을 회수하세요.'),
  area(3, 'Temple of Kopec', '코펙의 사원', '사원 위층에서 태양의 고위 사제 케출리를 처치하고 의식을 진행하세요.'),
  area(3, 'Utzaal', '웃자알', '바이퍼 나푸앗지를 쓰러뜨리고 아고라트로 이동하세요.'),
  area(3, 'Aggorat', '아고라트', '희생의 심장을 얻었다면 희생 제단을 들른 뒤 검은 내실로 가세요.', { quest: '심장을 제단에 올리고 단검을 사용하세요.', rewardIds: ['a4-aggorat'] }),
  area(3, 'The Black Chambers', '검은 내실', '도리아니와 전투를 끝낸 뒤 야영지에서 대화를 이어가세요.', { boss: '기계가 광선을 돌리면 정면을 피해 뒤쪽으로 이동하세요.', resistance: '화염 · 번개 · 냉기', sourceUrl: BOSS_GUIDE }),

  area(4, 'Kingsmarch', '킹스마치', '로그의 용선 증서를 마코루에게 가져가고 배에서 섬을 선택하세요.', { waypoint: '섬에서 얻은 퀘스트 아이템은 킹스마치로 가져오세요.' }),
  area(4, 'Kedge Bay', '닻의 만', '여정의 끝으로 향하세요. 보물 지도를 모으려면 망자의 상자를 찾으세요.', { skippable: null }),
  area(4, "Journey's End", '여정의 끝', '하틀린 선장을 만난 뒤 투젠의 검은 안개 퀘스트를 이어가세요.', { skippable: null }),
  area(4, 'Whakapanu Island', '와카파누 섬', '노래하는 암굴의 입구를 찾으세요.', { skippable: true }),
  area(4, 'Singing Caverns', '노래하는 암굴', '디아모라가 있는 동굴과 해안선 은신처 입구를 찾으세요.', { skippable: true }),
  area(4, 'Abandoned Prison', '버려진 감옥', '예배당 열쇠가 있다면 정의의 여신상에 들른 뒤 독방 감금실로 가세요.', { skippable: true, quest: '여신상에서 생명력 또는 마나 플라스크 회복 보상을 고르세요.' }),
  area(4, 'Solitary Confinement', '독방 감금실', '강화된 문을 열고 포로를 처치한 뒤 배로 돌아가세요.', { skippable: true }),
  area(4, 'Shrike Island', '때까치 섬', '하늘의 재앙을 처치한 뒤 다음 항해를 준비하세요.'),
  area(4, 'Isle of Kin', '혈족의 섬', '화산 땅굴로 들어가 혈족의 군주를 추적하세요.'),
  area(4, 'Volcanic Warrens', '화산 땅굴', '혈족의 군주 크루톡을 처치한 뒤 마코루의 배로 돌아가세요.'),
  area(4, 'Eye of Hinekora', '히네코라의 눈', '마티키와 대화하고 시련을 거쳐 죽음의 전당으로 가세요.', { quest: '나발리의 휴식처에서 최대 마나 보상을 받으세요.', skippable: null }),
  area(4, 'Halls of the Dead', '죽음의 전당', '나발리와 대화한 뒤 하얀 야마를 쓰러뜨리고 은화를 챙기세요.', { quest: '선조의 문신을 원하면 각 시험에 들르세요.', rewardIds: ['a4-tattoo'], skippable: null }),
  area(4, 'Arastas', '아라스타스', '황혼의 교단 구역을 지나 발굴터로 가세요.'),
  area(4, 'The Excavation', '발굴터', '발굴터 안쪽에서 베네딕투스를 처치하고 퀘스트 대화를 진행하세요.'),
  area(4, 'Ngakanu', '응가카누', '마을을 지나 부족의 심장부로 향하세요.'),
  area(4, 'Heart of the Tribe', '부족의 심장부', '회관에서 부족장 타바카이의 마지막 전투를 진행하세요.', { boss: '마지막 변신 뒤에는 바닥에 남는 공격을 피해 이동할 공간을 확보하세요.', resistance: '화염 · 냉기', sourceUrl: BOSS_GUIDE }),

  area(5, 'Oriath Harbour', '오리아스 항구', '항구에서 경비대장 오디그를 지나 빈민가 쪽으로 가세요.', {
    boss: '오디그를 때리면 방패에서 불이 뿜어져 나옵니다. 불붙은 바닥을 가로지르는 돌진을 피하세요.', resistance: '화염',
    sourceUrl: EXILECON_DAY_ONE + '&t=20245s', skippable: null,
  }),
  area(5, 'The Slums', '빈민가', '빈민가에서 다음 성벽 아래의 저수조로 내려가세요.', { boss: '우르세아와 싸울 때는 몸에서 분리한 소환수도 살피세요.', sourceUrl: EXILECON_DAY_ONE + '&t=21160s', skippable: null }),
  area(5, 'The Cisterns', '저수조', '하수도를 통과해 후원자의 광장으로 올라가세요.', {
    boss: '쥐 떼가 다가오면 무리 속으로 물러서지 마세요. 떼가 빠지는 쪽에 후퇴할 공간이 생깁니다.', sourceUrl: EXILECON_DAY_ONE + '&t=21931s', skippable: null,
  }),
  area(5, 'Plaza of Patrons', '후원자의 광장', '저수조를 지나 도착하는 광장입니다. 검은 점액에 잠식된 석상이 움직이므로 석상 사이를 지날 때 퇴로를 남겨 두세요.', { sourceUrl: 'https://karuipolska.pl/poe2/newsy/exilecon-2026-path-of-exile-2-gameplay-showcase', skippable: null }),
  area(5, 'Den of Pleasure', '덴 오브 플레저', '상류층 연회장에서 안쪽의 공연장으로 이동하세요.', { boss: '공연장 안쪽의 보스는 아르만도입니다.', sourceUrl: EXILECON_DAY_ONE + '&t=8609s', skippable: null }),
  area(5, 'Grand Arena', '대투기장', '투기장 안에서 외눈박이 검투사 트락스와 맞섭니다.', { sourceUrl: EXILECON_DAY_ONE + '&t=24985s', skippable: null }),
];

const ADDITIONAL_NAMES: Record<string, string[]> = {
  'the-ardura-caravan': ['아르두라 카라반'],
  'jungle-ruins': ['정글 폐허'], 'jiquanis-machinarium': ['지쿠아니의 기계실'],
  'the-azak-bog': ['아자크 늪지대'], 'the-venom-crypts': ['맹독 납골당'], 'the-molten-vault': ['용암 금고'],
  'halls-of-the-dead': ['망자의 전당'], 'oriath-harbour': ['Oriath Harbor'],
  'the-slums': ['Slums of Theopolis'], 'grand-arena': ['그랜드 아레나'],
};

function normalizeZone(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase().replace(/^the\s+/, '')
    .replace(/['’‘]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function matches(zone: CampaignZoneGuide, key: string): boolean {
  return [zone.zoneEn, zone.zoneKo, ...(ADDITIONAL_NAMES[zone.id] ?? [])].some(n => normalizeZone(n) === key);
}

function zonesWithNotes(steps: readonly CampaignRewardStep[]): CampaignZoneGuide[] {
  const byAct = new Map<Act, Map<string, number>>();
  const zones = CAMPAIGN_ZONE_GUIDES.slice();
  function indexZone(zone: CampaignZoneGuide, index: number, aliases: string[]) {
    const names = byAct.get(zone.act) ?? new Map<string, number>();
    for (const name of aliases) {
      const key = normalizeZone(name);
      if (key) names.set(key, index);
    }
    byAct.set(zone.act, names);
  }
  zones.forEach((zone, i) => indexZone(zone, i, [zone.zoneEn, zone.zoneKo, ...(ADDITIONAL_NAMES[zone.id] ?? [])]));
  for (const step of steps) {
    // These are the two ID formats created by useAppStore for local and party POIs.
    if ((step.act !== 5 && step.act !== 6) || !/^poi-(?:sh-)?\d+$/.test(step.id) || !step.zoneKo.trim()) continue;
    const names = byAct.get(step.act);
    const index = names?.get(normalizeZone(step.zoneKo)) ?? names?.get(normalizeZone(step.zoneEn));
    if (index !== undefined) {
      const zone = zones[index];
      zones[index] = { ...zone, rewardIds: [...new Set([...zone.rewardIds, step.id])] };
    } else {
      const zone: CampaignZoneGuide = {
        id: step.id, act: step.act, zoneEn: step.zoneEn, zoneKo: step.zoneKo, route: step.userNote || step.detailKo || step.titleKo,
        quest: step.titleKo, boss: null, resistance: null, waypoint: null, skippable: null, sourceUrl: null, kind: 'custom', rewardIds: [step.id],
      };
      indexZone(zone, zones.length, [step.zoneKo, step.zoneEn]);
      zones.push(zone);
    }
  }
  return zones;
}

export function findCampaignZone(name: string | null | undefined, steps: readonly CampaignRewardStep[] = []): CampaignZoneGuide | null {
  if (!name?.trim()) return null;
  const key = normalizeZone(name);
  if (!key) return null;
  const zones = steps.length ? zonesWithNotes(steps) : CAMPAIGN_ZONE_GUIDES;
  const found = zones.filter(zone => matches(zone, key));
  // Legacy notes entered on another act tab could be saved as Act 5. A hand-entered
  // duplicate must not suppress the known Client.txt zone. Keep the note browsable in its act.
  return found.find(zone => zone.kind === 'verified') ?? (found.length === 1 ? found[0] : null);
}

export function campaignZonesForAct(act: Act, steps: readonly CampaignRewardStep[] = []): CampaignZoneGuide[] {
  return (steps.length ? zonesWithNotes(steps) : CAMPAIGN_ZONE_GUIDES).filter(zone => zone.act === act);
}
