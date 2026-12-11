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
const RELEASE_AREAS = 'https://data.exiledata.dev/poe2/1.0.0.1/world_areas.min.json';
export const CAMPAIGN_PREVIEW_NOTES: Record<5 | 6, { text: string; sourceUrl: string }> = {
  5: { text: '1.0.0.1 클라이언트에서 마을을 제외한 17개 구역과 연결·레벨·거점을 확인했습니다. 절차 생성 지형의 방위와 실제 선택 보상 UI는 플레이 확인 전까지 단정하지 않습니다.', sourceUrl: RELEASE_AREAS },
  6: { text: '1.0.0.1 클라이언트에서 마지막 7개 구역과 꿈 4갈래, 야수 영역으로 이어지는 연결을 확인했습니다. 보스 공략과 최종 보상 지급 시점은 플레이 확인이 필요합니다.', sourceUrl: RELEASE_AREAS },
};

type Details = Partial<Pick<CampaignZoneGuide, 'quest' | 'waypoint' | 'boss' | 'resistance' | 'skippable' | 'rewardIds' | 'sourceUrl'>>;
function area(act: Act, zoneEn: string, zoneKo: string, route: string, details: Details = {}): CampaignZoneGuide {
  return {
    id: zoneEn.toLowerCase().replace(/'/g, '').replace(/\s+/g, '-'), act, zoneEn, zoneKo, route,
    waypoint: null, quest: null, boss: null, resistance: null, skippable: false, rewardIds: [],
    sourceUrl: 'https://poe2db.tw/kr/Act_' + act, kind: 'verified', ...details,
  };
}

function releaseArea(act: 5 | 6, zoneEn: string, zoneKo: string, route: string, details: Details = {}): CampaignZoneGuide {
  return area(act, zoneEn, zoneKo, route, { sourceUrl: RELEASE_AREAS, skippable: null, ...details });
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

  releaseArea(5, 'Oriath Harbour', '오리아스 항구', '지역 데이터상 은신처 마을로 이어지는 시작 구역입니다.', {
    boss: '오디그를 때리면 방패에서 불이 뿜어져 나옵니다. 불붙은 바닥을 가로지르는 돌진을 피하세요.', resistance: '화염',
    sourceUrl: EXILECON_DAY_ONE + '&t=20245s',
  }),
  releaseArea(5, 'The Hideaway', '은신처', '오리아스 항구와 테오폴리스 빈민가를 잇는 5막 마을입니다.', {
    waypoint: '마을 거점을 활성화하세요.', skippable: false,
  }),
  releaseArea(5, 'Slums of Theopolis', '테오폴리스 빈민가', '은신처에서 저수조로 이어집니다.', {
    boss: '우르세아와 싸울 때는 몸에서 분리한 소환수도 살피세요.', sourceUrl: EXILECON_DAY_ONE + '&t=21160s',
  }),
  releaseArea(5, 'The Cisterns', '저수조', '테오폴리스 빈민가와 후원자의 광장을 잇습니다.', {
    quest: '보급 복구 보상으로 수수께끼의 약병이 연결되어 있습니다.', rewardIds: ['a5-restoring-supply'],
    waypoint: '클라이언트 데이터에 거점이 기록되어 있습니다.',
    boss: '쥐 떼가 다가오면 무리 속으로 물러서지 마세요. 떼가 빠지는 쪽에 후퇴할 공간이 생깁니다.', sourceUrl: EXILECON_DAY_ONE + '&t=21931s',
  }),
  releaseArea(5, 'Plaza of Patrons', '후원자의 광장', '저수조에서 도착하며 대투기장과 영원한 판테온으로 갈라집니다.', {
    sourceUrl: 'https://karuipolska.pl/poe2/newsy/exilecon-2026-path-of-exile-2-gameplay-showcase',
  }),
  releaseArea(5, 'The Grand Arena', '대투기장', '후원자의 광장에서 이어지는 막다른 갈래입니다.', {
    quest: '친애하는 베로니카 퀘스트의 전문화의 서를 챙기세요.', rewardIds: ['a5-dear-veronica'],
    sourceUrl: EXILECON_DAY_ONE + '&t=24985s',
  }),
  releaseArea(5, 'Eternal Pantheon', '영원한 판테온', '후원자의 광장과 신성한 무덤을 잇습니다.'),
  releaseArea(5, 'The Hallowed Tombs', '신성한 무덤', '영원한 판테온에서 들어와 역병 걸린 지하 묘지 또는 세실리아의 정원으로 갈라집니다.'),
  releaseArea(5, 'Blighted Crypt', '역병 걸린 지하 묘지', '신성한 무덤에서 이어지는 막다른 갈래입니다.', {
    quest: '역병 퀘스트의 아이템 레벨 58 미가공 스킬 젬 보상을 확인하세요.', rewardIds: ['a5-blighted'],
  }),
  releaseArea(5, 'Gardens of Cecilia', '세실리아의 정원', '신성한 무덤과 몰락한 영지를 잇습니다.'),
  releaseArea(5, 'Fallen Estates', '몰락한 영지', '세실리아의 정원에서 들어와 대사제의 영지와 쾌락의 소굴로 갈라집니다.', {
    quest: '고립 퀘스트에서 아이템 레벨 44 장화 6종 중 하나를 고릅니다.', rewardIds: ['a5-pinned-down'],
  }),
  releaseArea(5, 'Estate of the High Templar', '대사제의 영지', '몰락한 영지와 지하실을 잇습니다.'),
  releaseArea(5, 'The Undercroft', '지하실', '대사제의 영지에서 들어와 쾌락의 소굴 또는 아홉의 요람으로 이어집니다.'),
  releaseArea(5, 'Den of Pleasure', '쾌락의 소굴', '몰락한 영지와 지하실 양쪽에서 들어갈 수 있는 갈래입니다.', {
    quest: '쾌락과 고통 퀘스트의 전문화의 서를 사용하세요.', rewardIds: ['a5-pleasure-pain'],
    boss: '출시 전 시연의 공연장 보스는 아르만도입니다.', sourceUrl: EXILECON_DAY_ONE + '&t=8609s',
  }),
  releaseArea(5, 'Cradle of the Nine', '아홉의 요람', '지하실에서 행렬 회랑으로 이어집니다.'),
  releaseArea(5, 'The Procession Hall', '행렬 회랑', '아홉의 요람과 귀족 테라스를 잇습니다.'),
  releaseArea(5, 'Noble Terraces', '귀족 테라스', '행렬 회랑에서 구원자의 광장으로 이어집니다.'),
  releaseArea(5, 'Square of the Saviour', '구원자의 광장', '귀족 테라스에서 도착하는 5막 마지막 구역이며 6막 마을로 연결됩니다.'),

  releaseArea(6, 'All That Remains', '남겨진 모든 것', '구원자의 광장과 타락한 광야를 잇는 6막 마을입니다.', {
    waypoint: '마을 거점을 활성화하세요.', skippable: false,
  }),
  releaseArea(6, 'Corrupted Expanse', '타락한 광야', '마을에서 들어와 아살라·도리아니·타바카이·오리아나의 꿈 네 갈래로 이어집니다.'),
  releaseArea(6, "Asala's Dream", '아살라의 꿈', '타락한 광야로 되돌아오는 꿈 갈래입니다.', {
    quest: '신성한 세케마를 구하기 위해 아살라를 상대하는 퀘스트가 연결됩니다.',
  }),
  releaseArea(6, "Doryani's Dream", '도리아니의 꿈', '타락한 광야로 되돌아오는 꿈 갈래입니다.', {
    quest: '천재를 구하기 위해 도리아니를 상대하는 퀘스트가 연결됩니다.',
  }),
  releaseArea(6, "Tavakai's Dream", '타바카이의 꿈', '타락한 광야로 되돌아오는 꿈 갈래입니다.', {
    quest: '족장을 구하기 위해 타바카이를 상대하는 퀘스트가 연결됩니다.',
  }),
  releaseArea(6, "Oriana's Dream", '오리아나의 꿈', '타락한 광야에서 야수의 영역으로 이어지는 꿈 갈래입니다.'),
  releaseArea(6, 'Domain of the Beast', '야수의 영역', '오리아나의 꿈과 악몽의 연결점을 잇습니다.'),
  releaseArea(6, 'Nexus of Nightmare', '악몽의 연결점', '야수의 영역에서 도착하며 엔드게임 마을로 연결됩니다.', {
    quest: '망각의 끝 퀘스트에는 전문화의 서 오퍼가 있으나 실제 지급 시점은 아직 플레이로 확인되지 않았습니다.',
    rewardIds: ['a6-beast-book'],
  }),
];

const ADDITIONAL_NAMES: Record<string, string[]> = {
  'the-ardura-caravan': ['아르두라 카라반'],
  'jungle-ruins': ['정글 폐허'], 'jiquanis-machinarium': ['지쿠아니의 기계실'],
  'the-azak-bog': ['아자크 늪지대'], 'the-venom-crypts': ['맹독 납골당'], 'the-molten-vault': ['용암 금고'],
  'halls-of-the-dead': ['망자의 전당'], 'oriath-harbour': ['Oriath Harbor'],
  'slums-of-theopolis': ['The Slums', '빈민가'], 'the-grand-arena': ['Grand Arena', '그랜드 아레나'],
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
