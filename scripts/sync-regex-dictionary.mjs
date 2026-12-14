/**
 * Builds and verifies `src/data/regexCatalog10.json` (PoE 2 1.0 full regex catalog)
 * against the pinned official Global + Kakao Trade2 stat dictionary
 * (`public/data/poe2-kakao-stats-ko-current.json`).
 *
 * Usage:
 *   node scripts/sync-regex-dictionary.mjs          # write src/data/regexCatalog10.json
 *   node scripts/sync-regex-dictionary.mjs --verify # verify without modifying files
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const statsPath = resolve(root, 'public/data/poe2-kakao-stats-ko-current.json');
const outPath = resolve(root, 'src/data/regexCatalog10.json');
const verifyOnly = process.argv.includes('--verify');

const statsJson = JSON.parse(readFileSync(statsPath, 'utf8'));
const statById = new Map(statsJson.pairs.map((p) => [p.id, p]));

/**
 * Curated PoE2 1.0 catalog covering 5 modes (waystone, relic, tablet, vendor, stash).
 * Entries with `statId` cross-check against `poe2-kakao-stats-ko-current.json` so
 * official KO/EN wording is guaranteed to match the live client.
 */
const RAW_ENTRIES = [
  // ==================== WAYSTONE (46 options) ====================
  // Existing 14 IDs preserved verbatim for backwards compatibility
  { id: 'ws-pen', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 원소 저항 관통', labelEn: 'Elemental Penetration', token: 'pene', tokenKo: '관통', severity: 'high', statId: 'explicit.stat_2101383955', sampleEn: 'Monsters Penetrate 25% Elemental Resistances', sampleKo: '몬스터의 피해가 25%의 원소 저항 관통' },
  { id: 'ws-maxres', mode: 'waystone', kind: 'exclude', labelKo: '플레이어 최대 저항 감소', labelEn: '-Max Resistances', token: 'mum.*re', tokenKo: '최대.*저항|저항 최대치', severity: 'high', statId: 'desecrated.stat_3376488707', sampleEn: '-12% maximum Player Resistances', sampleKo: '플레이어 저항 최대치 -12%' },
  { id: 'ws-recov', mode: 'waystone', kind: 'exclude', labelKo: '생명력·보호막 회복 속도 감소', labelEn: 'Less Life/ES Recovery', token: 'less rec', tokenKo: '회복 속도', severity: 'high', statId: 'desecrated.stat_4181072906', sampleEn: 'Players have 40% less Recovery Rate of Life and Energy Shield', sampleKo: '플레이어의 생명력 및 에너지 보호막 회복 속도 40% 감폭' },
  { id: 'ws-temp', mode: 'waystone', kind: 'exclude', labelKo: '시간의 사슬 저주', labelEn: 'Temporal Chains', token: 'temporal', tokenKo: '시간의 사슬', severity: 'medium', statId: 'desecrated.stat_1629357380', sampleEn: 'Players are periodically Cursed with Temporal Chains', sampleKo: '지역이 시간의 사슬 저주에 걸림' },
  { id: 'ws-ew', mode: 'waystone', kind: 'exclude', labelKo: '원소 약화 저주', labelEn: 'Elemental Weakness', token: 'weakn', tokenKo: '원소 약화', severity: 'medium', statId: 'desecrated.stat_554690751', sampleEn: 'Players are periodically Cursed with Elemental Weakness', sampleKo: '지역이 원소 약화 저주에 걸림' },
  { id: 'ws-burn', mode: 'waystone', kind: 'exclude', labelKo: '불타는 지대 생성', labelEn: 'Burning Ground', token: 'burnin', tokenKo: '불타는 지대', severity: 'high', sampleEn: 'Area has patches of Burning Ground', sampleKo: '지역에 불타는 지대 존재' },
  { id: 'ws-crit', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 치명타 확률/배율', labelEn: 'Monster Crit Chance/Bonus', token: 'crit', tokenKo: '치명타', severity: 'medium', sampleEn: 'Monsters have 300% increased Critical Hit Chance', sampleKo: '몬스터의 치명타 명중 확률 300% 증가' },
  { id: 'ws-proj', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 추가 투사체', labelEn: 'Extra Projectiles', token: 'nal proj', tokenKo: '투사체.*추가|추가 투사체', severity: 'medium', statId: 'desecrated.stat_1309819744', sampleEn: 'Monsters fire 2 additional Projectiles', sampleKo: '몬스터가 투사체 2개 추가 발사' },
  { id: 'ws-bleed', mode: 'waystone', kind: 'exclude', labelKo: '명중 시 출혈/중독 유발', labelEn: 'Poison / Bleed on Hit', token: 'pois|blee', tokenKo: '출혈|중독', severity: 'medium', sampleEn: 'Monsters Poison on Hit', sampleKo: '몬스터가 명중 시 중독 유발' },
  { id: 'ws-ailment', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 상태이상 한계치 증가', labelEn: 'Increased Ailment Threshold', token: 'ailment t', tokenKo: '상태.*한계', severity: 'medium', sampleEn: 'Monsters have 60% increased Ailment Threshold', sampleKo: '몬스터의 상태 이상 한계치 60% 증가' },
  { id: 'ws-inc-rare', mode: 'waystone', kind: 'include', labelKo: '희귀 몬스터 수 증가', labelEn: 'Increased Rare Monsters', token: 'rare m', tokenKo: '희귀 몬스터', severity: 'value', statId: 'desecrated.stat_3793155082', sampleEn: 'Map has 35% increased number of Rare Monsters', sampleKo: '지도에 희귀 몬스터 수 35% 증가' },
  { id: 'ws-inc-magic', mode: 'waystone', kind: 'include', labelKo: '마법 몬스터 무리 증가', labelEn: 'Magic Pack Size', token: 'magic m', tokenKo: '마법 몬스터', severity: 'value', sampleEn: 'Map has 40% increased number of Magic Monsters', sampleKo: '지도에 마법 몬스터 수 40% 증가' },
  { id: 'ws-inc-deli', mode: 'waystone', kind: 'include', labelKo: '환영 도포됨', labelEn: 'Delirious Layer', token: 'delir', tokenKo: '환영', severity: 'value', statId: 'enchant.stat_1715784068', sampleEn: 'Players in Area are 30% Delirious', sampleKo: '해당 지역 플레이어에게 나타나는 환영의 강도 30%' },
  { id: 'ws-inc-boss', mode: 'waystone', kind: 'include', labelKo: '지도 보스 · 방사능 구역', labelEn: 'Map Boss / Irradiated', token: 'boss|irrad', tokenKo: '지도 보스|방사능', severity: 'value', sampleEn: 'Area contains an additional Map Boss', sampleKo: '지역에 지도 보스 추가 등장' },

  // Expanded 1.0 Waystone Dangers (22 new)
  { id: 'ws-enfeeble', mode: 'waystone', kind: 'exclude', labelKo: '쇠약화 저주', labelEn: 'Enfeeble Curse', token: 'enfeeb', tokenKo: '쇠약화', severity: 'medium', statId: 'desecrated.stat_2029171424', sampleEn: 'Players are periodically Cursed with Enfeeble', sampleKo: '지역이 쇠약화 저주에 걸림' },
  { id: 'ws-vuln', mode: 'waystone', kind: 'exclude', labelKo: '취약성 저주', labelEn: 'Vulnerability Curse', token: 'vulner', tokenKo: '취약성', severity: 'medium', sampleEn: 'Players are periodically Cursed with Vulnerability', sampleKo: '지역이 취약성 저주에 걸림' },
  { id: 'ws-shock-gnd', mode: 'waystone', kind: 'exclude', labelKo: '감전 지대 존재', labelEn: 'Shocked Ground', token: 'shocked g', tokenKo: '감전 지대', severity: 'high', statId: 'desecrated.stat_3477720557', sampleEn: 'Area has patches of Shocked Ground', sampleKo: '지역에 감전 지대 존재' },
  { id: 'ws-chill-gnd', mode: 'waystone', kind: 'exclude', labelKo: '얼음 지대 존재', labelEn: 'Chilled Ground', token: 'chilled g', tokenKo: '얼음 지대', severity: 'medium', statId: 'desecrated.stat_349586058', sampleEn: 'Area has patches of Chilled Ground', sampleKo: '지역에 얼음 지대 존재' },
  { id: 'ws-extra-fire', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 추가 화염 피해', labelEn: 'Extra Fire Damage', token: 'extra fire', tokenKo: '추가 화염 피해', severity: 'high', sampleEn: 'Monsters gain 35% of Damage as Extra Fire Damage', sampleKo: '몬스터가 피해의 35%를 추가 화염 피해로 획득' },
  { id: 'ws-extra-cold', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 추가 냉기 피해', labelEn: 'Extra Cold Damage', token: 'extra cold', tokenKo: '추가 냉기 피해', severity: 'high', sampleEn: 'Monsters gain 35% of Damage as Extra Cold Damage', sampleKo: '몬스터가 피해의 35%를 추가 냉기 피해로 획득' },
  { id: 'ws-extra-light', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 추가 번개 피해', labelEn: 'Extra Lightning Damage', token: 'extra light', tokenKo: '추가 번개 피해', severity: 'high', sampleEn: 'Monsters gain 35% of Damage as Extra Lightning Damage', sampleKo: '몬스터가 피해의 35%를 추가 번개 피해로 획득' },
  { id: 'ws-extra-chaos', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 추가 카오스 피해', labelEn: 'Extra Chaos Damage', token: 'extra chao', tokenKo: '추가 카오스 피해', severity: 'high', sampleEn: 'Monsters gain 30% of Damage as Extra Chaos Damage', sampleKo: '몬스터가 피해의 30%를 추가 카오스 피해로 획득' },
  { id: 'ws-mon-dmg', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 피해 증가', labelEn: 'Monster Damage', token: 'monsters deal', tokenKo: '몬스터가 주는 피해', severity: 'high', sampleEn: 'Monsters deal 35% increased Damage', sampleKo: '몬스터가 주는 피해 35% 증가' },
  { id: 'ws-mon-speed', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 공격·시전·이동 속도 증가', labelEn: 'Monster Attack/Cast/Move Speed', token: 'and move', tokenKo: '공격, 시전 및 이동 속도', severity: 'high', sampleEn: 'Monsters have 25% increased Attack, Cast and Movement Speed', sampleKo: '몬스터의 공격, 시전 및 이동 속도 25% 증가' },
  { id: 'ws-mon-life', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 최대 생명력 증가', labelEn: 'More Monster Life', token: 'more mon', tokenKo: '몬스터 생명력', severity: 'medium', sampleEn: '50% more Monster Life', sampleKo: '몬스터 생명력 50% 증폭' },
  { id: 'ws-mon-es', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 추가 에너지 보호막', labelEn: 'Monster Extra Energy Shield', token: 'as extra max', tokenKo: '추가 에너지 보호막', severity: 'medium', sampleEn: 'Monsters gain 35% of Maximum Life as Extra Maximum Energy Shield', sampleKo: '몬스터가 최대 생명력의 35%를 추가 에너지 보호막 최대치로 획득' },
  { id: 'ws-mon-res', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 원소 저항 증가', labelEn: 'Monster Elemental Resistances', token: 'to mon.*elem', tokenKo: '몬스터 원소 저항', severity: 'medium', sampleEn: '+40% to Monster Elemental Resistances', sampleKo: '몬스터 원소 저항 +40%' },
  { id: 'ws-armour-break', mode: 'waystone', kind: 'exclude', labelKo: '플레이어 방어도 감소', labelEn: 'Less Armour', token: 'less arm', tokenKo: '방어도.*감폭', severity: 'high', sampleEn: 'Players have 40% less Armour', sampleKo: '플레이어의 방어도 40% 감폭' },
  { id: 'ws-evasion-less', mode: 'waystone', kind: 'exclude', labelKo: '플레이어 회피 감소', labelEn: 'Less Evasion', token: 'less eva', tokenKo: '회피.*감폭', severity: 'high', sampleEn: 'Players have 40% less Evasion Rating', sampleKo: '플레이어의 회피 40% 감폭' },
  { id: 'ws-cooldown', mode: 'waystone', kind: 'exclude', labelKo: '플레이어 재사용 대기시간 회복 감폭', labelEn: 'Less Cooldown Recovery', token: 'less cool', tokenKo: '재사용 대기시간.*감폭', severity: 'medium', sampleEn: 'Players have 30% less Cooldown Recovery Rate', sampleKo: '플레이어의 재사용 대기시간 회복 속도 30% 감폭' },
  { id: 'ws-flask-less', mode: 'waystone', kind: 'exclude', labelKo: '플라스크 충전량 획득 감소', labelEn: 'Reduced Flask Charges', token: 'flask ch', tokenKo: '플라스크 충전', severity: 'medium', sampleEn: 'Players gain 40% reduced Flask Charges', sampleKo: '플레이어의 플라스크 충전량 획득 40% 감소' },
  { id: 'ws-steal-chg', mode: 'waystone', kind: 'exclude', labelKo: '몬스터가 명중 시 충전 강탈', labelEn: 'Steal Charges on Hit', token: 'steal pow', tokenKo: '충전 강탈', severity: 'medium', sampleEn: 'Monsters steal Power, Frenzy and Endurance charges on Hit', sampleKo: '몬스터가 명중 시 권능, 격분, 인내 충전 강탈' },
  { id: 'ws-stun-thresh', mode: 'waystone', kind: 'exclude', labelKo: '몬스터 기절 한계치 증가', labelEn: 'Monster Stun Threshold', token: 'stun thres', tokenKo: '기절 한계치', severity: 'medium', sampleEn: 'Monsters have 60% increased Stun Threshold', sampleKo: '몬스터의 기절 한계치 60% 증가' },
  { id: 'ws-rare-extra-mod', mode: 'waystone', kind: 'exclude', labelKo: '희귀 몬스터 속성 추가 보유', labelEn: 'Rare Extra Modifier', token: 'additional mod', tokenKo: '속성 부여.*추가 보유', severity: 'high', statId: 'desecrated.stat_2550456553', sampleEn: 'Rare Monsters have 1 additional Modifier', sampleKo: '희귀 몬스터가 속성 부여 1개 추가 보유' },
  { id: 'ws-soul-eater', mode: 'waystone', kind: 'exclude', labelKo: '희귀 몬스터 영혼 포식', labelEn: 'Rare Soul Eater', token: 'eat the s', tokenKo: '영혼 포식', severity: 'high', statId: 'desecrated.stat_1266185101', sampleEn: 'Natural Rare Monsters in Area Eat the Souls of slain Monsters in their Presence', sampleKo: '지역 내 자연 생성 희귀 몬스터가 접근해 있는 처치한 몬스터의 영혼 포식' },
  { id: 'ws-abyss-mod', mode: 'waystone', kind: 'exclude', labelKo: '희귀 몬스터 심연 속성 추가', labelEn: 'Rare Extra Abyssal Mod', token: 'abyssal m', tokenKo: '추가 심연 속성', severity: 'medium', statId: 'desecrated.stat_1168851547', sampleEn: 'Natural Rare Monsters in Area have 1 extra Abyssal Modifier', sampleKo: '지역 내 자연 생성 희귀 몬스터에게 추가 심연 속성 1개 부여' },

  // Expanded 1.0 Waystone Rewards (10 new)
  { id: 'ws-inc-quant', mode: 'waystone', kind: 'include', labelKo: '아이템 수량 증가', labelEn: 'Item Quantity', token: 'quantity of items', tokenKo: '아이템 수량', severity: 'value', sampleEn: '30% increased Quantity of Items found in this Area', sampleKo: '이 지역에서 발견하는 아이템 수량 30% 증가' },
  { id: 'ws-inc-rarity', mode: 'waystone', kind: 'include', labelKo: '아이템 희귀도 증가', labelEn: 'Item Rarity', token: 'rarity of items', tokenKo: '아이템 희귀도', severity: 'value', sampleEn: '80% increased Rarity of Items found in this Area', sampleKo: '이 지역에서 발견하는 아이템 희귀도 80% 증가' },
  { id: 'ws-inc-pack', mode: 'waystone', kind: 'include', labelKo: '무리 규모 증가', labelEn: 'Pack Size', token: 'pack size', tokenKo: '무리 규모', severity: 'value', statId: 'enchant.stat_2017682521', sampleEn: '25% increased Pack Size in Map', sampleKo: '지도 내 무리 규모 25% 증가' },
  { id: 'ws-inc-wsdrop', mode: 'waystone', kind: 'include', labelKo: '경로석 발견 확률 증가', labelEn: 'Waystone Drop Chance', token: 'waystone drop', tokenKo: '경로석 발견', severity: 'value', sampleEn: '150% increased Waystone Drop Chance', sampleKo: '경로석 발견 확률 150% 증가' },
  { id: 'ws-inc-gold', mode: 'waystone', kind: 'include', labelKo: '골드 발견량 증가', labelEn: 'Gold Found', token: 'gold found', tokenKo: '골드', severity: 'value', sampleEn: '45% increased Gold found in this Area', sampleKo: '이 지역에서 발견하는 골드 45% 증가' },
  { id: 'ws-inc-breach', mode: 'waystone', kind: 'include', labelKo: '균열 포함', labelEn: 'Contains Breach', token: 'breach', tokenKo: '균열', severity: 'value', sampleEn: 'Area contains an additional Breach', sampleKo: '지역에 균열 추가 등장' },
  { id: 'ws-inc-ritual', mode: 'waystone', kind: 'include', labelKo: '의식 제단 포함', labelEn: 'Contains Ritual', token: 'ritual', tokenKo: '의식', severity: 'value', sampleEn: 'Area contains Ritual Altars', sampleKo: '지역에 의식 제단 등장' },
  { id: 'ws-inc-exp', mode: 'waystone', kind: 'include', labelKo: '탐험 포함', labelEn: 'Contains Expedition', token: 'expedition', tokenKo: '탐험', severity: 'value', sampleEn: 'Area contains an Expedition Encounter', sampleKo: '지역에 탐험 인카운터 등장' },
  { id: 'ws-inc-essence', mode: 'waystone', kind: 'include', labelKo: '에센스 몬스터 포함', labelEn: 'Contains Essence', token: 'essence', tokenKo: '에센스', severity: 'value', sampleEn: 'Area contains an additional Essence', sampleKo: '지역에 에센스 추가 등장' },
  { id: 'ws-inc-strongbox', mode: 'waystone', kind: 'include', labelKo: '금고 포함', labelEn: 'Contains Strongbox', token: 'strongbox', tokenKo: '금고', severity: 'value', sampleEn: 'Area contains an additional Strongbox', sampleKo: '지역에 금고 추가 등장' },

  // ==================== RELIC / SEKHEMA (36 options — official sanctum stats!) ====================
  // Existing 5 IDs preserved
  { id: 'rl-spirit', mode: 'relic', kind: 'include', labelKo: '정신력', labelEn: 'Spirit', token: 'spirit', tokenKo: '정신력', severity: 'value', sampleEn: '+20 to Spirit', sampleKo: '정신력 +20' },
  { id: 'rl-level', mode: 'relic', kind: 'include', labelKo: '유물 레벨', labelEn: 'Relic Level', token: 'level', tokenKo: '유물 레벨', severity: 'value', sampleEn: 'Relic Level: 80', sampleKo: '유물 레벨: 80' },
  { id: 'rl-chaos', mode: 'relic', kind: 'include', labelKo: '카오스 저항', labelEn: 'Chaos Resistance', token: 'chaos res', tokenKo: '카오스 저항', severity: 'value', sampleEn: '+15% to Chaos Resistance', sampleKo: '카오스 저항 +15%' },
  { id: 'rl-life', mode: 'relic', kind: 'include', labelKo: '최대 생명력', labelEn: 'Maximum Life', token: 'maximum life', tokenKo: '최대 생명력', severity: 'value', statId: 'sanctum.stat_1200789871', sampleEn: '12% increased maximum Life', sampleKo: '최대 생명력 12% 증가' },
  { id: 'rl-no-curse', mode: 'relic', kind: 'exclude', labelKo: '저주 효과 제외', labelEn: 'Exclude Curse Effect', token: 'curse effect', tokenKo: '저주 효과', severity: 'medium', sampleEn: '20% increased Curse Effect on you', sampleKo: '플레이어에 대한 저주 효과 20% 증가' },

  // Official 1.0 Sekhema Relic Includes (22 new)
  { id: 'rl-honour-res', mode: 'relic', kind: 'include', labelKo: '명예 저항', labelEn: 'Honour Resistance', token: 'to honour r', tokenKo: '명예 저항', severity: 'value', statId: 'sanctum.stat_2287831219', sampleEn: '+35% to Honour Resistance', sampleKo: '명예 저항 +35%' },
  { id: 'rl-max-honour-res', mode: 'relic', kind: 'include', labelKo: '최대 명예 저항', labelEn: 'Maximum Honour Resistance', token: 'maximum honour r', tokenKo: '최대 명예 저항', severity: 'value', statId: 'sanctum.stat_3096543632', sampleEn: '+3% to Maximum Honour Resistance', sampleKo: '최대 명예 저항 +3%' },
  { id: 'rl-max-honour', mode: 'relic', kind: 'include', labelKo: '최대 명예 증가', labelEn: 'Increased Maximum Honour', token: 'increased maximum hon', tokenKo: '최대 명예.*증가', severity: 'value', statId: 'sanctum.stat_3970123360', sampleEn: '25% increased maximum Honour', sampleKo: '최대 명예 25% 증가' },
  { id: 'rl-honour-restored', mode: 'relic', kind: 'include', labelKo: '명예 회복량 증가', labelEn: 'Honour Restored', token: 'honour rest', tokenKo: '명예 회복량', severity: 'value', statId: 'sanctum.stat_1583320325', sampleEn: '20% increased Honour restored', sampleKo: '명예 회복량 20% 증가' },
  { id: 'rl-honour-room', mode: 'relic', kind: 'include', labelKo: '방 완료 시 명예 회복', labelEn: 'Restore Honour on Room', token: 'on room comp', tokenKo: '방 완료 시 명예', severity: 'value', statId: 'sanctum.stat_2114314842', sampleEn: 'Restore 40 Honour on room completion', sampleKo: '방 완료 시 명예 40 회복' },
  { id: 'rl-honour-boss', mode: 'relic', kind: 'include', labelKo: '보스 처치 시 명예 회복', labelEn: 'Restore Honour on Boss', token: 'killing a boss', tokenKo: '보스 처치 시 명예', severity: 'value', statId: 'sanctum.stat_3865020351', sampleEn: 'Restore 120 Honour on killing a Boss', sampleKo: '보스 처치 시 명예 120 회복' },
  { id: 'rl-merchant-choice', mode: 'relic', kind: 'include', labelKo: '상인 선택지 추가 보유', labelEn: 'Merchant Additional Choice', token: 'additional choice', tokenKo: '상인이 선택지', severity: 'value', statId: 'sanctum.stat_290775436', sampleEn: 'The Merchant has an additional Choice', sampleKo: '상인이 선택지 1개 추가 보유' },
  { id: 'rl-relic-quant', mode: 'relic', kind: 'include', labelKo: '유물 드롭 수량 증가', labelEn: 'Quantity of Relics Dropped', token: 'quantity of rel', tokenKo: '유물의 수량', severity: 'value', statId: 'sanctum.stat_1680962389', sampleEn: '18% increased quantity of Relics dropped by Monsters', sampleKo: '몬스터가 떨어뜨리는 유물의 수량 18% 증가' },
  { id: 'rl-key-quant', mode: 'relic', kind: 'include', labelKo: '열쇠 드롭 수량 증가', labelEn: 'Quantity of Keys Dropped', token: 'quantity of key', tokenKo: '열쇠의 수량', severity: 'value', statId: 'sanctum.stat_729354668', sampleEn: '15% increased quantity of Keys dropped by Monsters', sampleKo: '몬스터가 떨어뜨리는 열쇠의 수량 15% 증가' },
  { id: 'rl-key-upgrade', mode: 'relic', kind: 'include', labelKo: '층 완료 시 열쇠 업그레이드', labelEn: 'Keys Upgrade on Floor', token: 'keys to upgr', tokenKo: '열쇠가.*업그레이드', severity: 'value', statId: 'sanctum.stat_2155917449', sampleEn: '15% chance for each of your Keys to upgrade on completing a Floor', sampleKo: '층 완료 시 각각의 열쇠가 15% 확률로 업그레이드' },
  { id: 'rl-water-start', mode: 'relic', kind: 'include', labelKo: '시련 시작 시 신성한 물 획득', labelEn: 'Sacred Water at Start', token: 'start of the t', tokenKo: '시련 시작 시 신성한 물', severity: 'value', statId: 'sanctum.stat_2393318075', sampleEn: 'Gain 100 Sacred Water at the start of the Trial', sampleKo: '시련 시작 시 신성한 물 100 획득' },
  { id: 'rl-water-room', mode: 'relic', kind: 'include', labelKo: '방 완료 시 신성한 물 획득', labelEn: 'Sacred Water on Room', token: 'complete a room', tokenKo: '방 완료 시 신성한 물', severity: 'value', statId: 'sanctum.stat_4057192895', sampleEn: 'Gain 30 Sacred Water when you complete a Room', sampleKo: '방 완료 시 신성한 물 30 획득' },
  { id: 'rl-water-double', mode: 'relic', kind: 'include', labelKo: '몬스터 신성한 물 2배 확률', labelEn: 'Double Sacred Water', token: 'double sacred', tokenKo: '신성한 물을 2배', severity: 'value', statId: 'sanctum.stat_231205265', sampleEn: 'Monsters have 15% chance to drop double Sacred Water', sampleKo: '몬스터가 15%의 확률로 신성한 물을 2배로 떨어뜨림' },
  { id: 'rl-boss-taken', mode: 'relic', kind: 'include', labelKo: '보스가 받는 피해 증가', labelEn: 'Bosses Take Increased Damage', token: 'bosses take', tokenKo: '보스가 받는 피해', severity: 'value', statId: 'sanctum.stat_3226329527', sampleEn: 'Bosses take 20% increased Damage', sampleKo: '보스가 받는 피해 20% 증가' },
  { id: 'rl-rare-taken', mode: 'relic', kind: 'include', labelKo: '희귀 몬스터 받는 피해 증가', labelEn: 'Rare Monsters Take Increased Damage', token: 'rare monsters take', tokenKo: '희귀 몬스터가 받는 피해', severity: 'value', statId: 'sanctum.stat_408585189', sampleEn: 'Rare Monsters take 18% increased Damage', sampleKo: '희귀 몬스터가 받는 피해 18% 증가' },
  { id: 'rl-move-speed', mode: 'relic', kind: 'include', labelKo: '이동 속도 증가', labelEn: 'Movement Speed', token: 'movement speed', tokenKo: '이동 속도', severity: 'value', statId: 'sanctum.stat_1416455556', sampleEn: '8% increased Movement Speed', sampleKo: '이동 속도 8% 증가' },
  { id: 'rl-dodge-dist', mode: 'relic', kind: 'include', labelKo: '회피 구르기 거리 증가', labelEn: 'Dodge Roll Distance', token: 'dodge roll', tokenKo: '회피 구르기 거리', severity: 'value', statId: 'sanctum.stat_1040593638', sampleEn: '+0.4 metre to Dodge Roll distance', sampleKo: '회피 구르기 거리 +0.4미터' },
  { id: 'rl-avoid-affliction', mode: 'relic', kind: 'include', labelKo: '고난 획득 긴급회피', labelEn: 'Avoid Gaining Affliction', token: 'avoid gaining', tokenKo: '고난을 획득해야 할 때', severity: 'value', statId: 'sanctum.stat_1960517795', sampleEn: '12% chance to Avoid gaining an Affliction', sampleKo: '고난을 획득해야 할 때 12%의 확률로 긴급회피' },
  { id: 'rl-reveal-room', mode: 'relic', kind: 'include', labelKo: '시련 지도 방 추가 드러남', labelEn: 'Additional Room Revealed', token: 'room is rev', tokenKo: '방 1개가 추가로 드러남', severity: 'value', statId: 'sanctum.stat_386901949', sampleEn: 'An additional Room is revealed on the Trial Map', sampleKo: '시련 지도에서 방 1개가 추가로 드러남' },
  { id: 'rl-defences', mode: 'relic', kind: 'include', labelKo: '방어도·회피·에너지 보호막 증가', labelEn: 'Armour/Evasion/ES', token: 'armour, evasion', tokenKo: '방어도, 회피, 에너지 보호막', severity: 'value', statId: 'sanctum.stat_1016362888', sampleEn: '20% increased Armour, Evasion and Energy Shield', sampleKo: '방어도, 회피, 에너지 보호막 20% 증가' },
  { id: 'rl-all-res', mode: 'relic', kind: 'include', labelKo: '모든 저항 · 최대 저항', labelEn: 'All Resistances', token: 'all res|all max', tokenKo: '모든 저항', severity: 'value', statId: 'sanctum.stat_3128852541', sampleEn: '+10% to All Resistances', sampleKo: '모든 저항 +10%' },
  { id: 'rl-zarokh-uniques', mode: 'relic', kind: 'include', labelKo: '자로크 고유 유물(템포랄리스·어둠 저항 등)', labelEn: 'Zarokh Unique Relic Drops', token: 'temporalis|against the d|sandstorm|sekhema\'s res|blessed b', tokenKo: '템포랄리스|어둠 저항|모래 폭풍의 얼굴|세케마의 결의|축복받은 유대', severity: 'value', statId: 'sanctum.stat_2469854926', sampleEn: 'Zarokh, the Temporal drops Temporalis', sampleKo: '영원한 자 자로크가 템포랄리스를 떨어뜨림' },

  // Official 1.0 Sekhema Relic Excludes (9 new)
  { id: 'rl-no-restore', mode: 'relic', kind: 'exclude', labelKo: '명예 회복 불가 제외', labelEn: 'Cannot Restore Honour', token: 'cannot restore', tokenKo: '명예 회복 불가', severity: 'high', statId: 'sanctum.stat_2545161750', sampleEn: 'Cannot restore Honour', sampleKo: '명예 회복 불가' },
  { id: 'rl-no-boons', mode: 'relic', kind: 'exclude', labelKo: '은혜 획득 불가 제외', labelEn: 'Cannot Have Boons', token: 'cannot have b', tokenKo: '은혜 획득 불가', severity: 'high', statId: 'sanctum.stat_2283325632', sampleEn: 'Cannot have Boons', sampleKo: '은혜 획득 불가' },
  { id: 'rl-unknown-rooms', mode: 'relic', kind: 'exclude', labelKo: '방 확인 불가 제외', labelEn: 'Rooms Are Unknown', token: 'rooms are unk', tokenKo: '방을 확인할 수 없음', severity: 'high', statId: 'sanctum.stat_3237367570', sampleEn: 'Rooms are unknown on the Trial Map', sampleKo: '시련 지도에서 방을 확인할 수 없음' },
  { id: 'rl-zero-def', mode: 'relic', kind: 'exclude', labelKo: '방어·회피·보호막 0 제외', labelEn: 'Defences Are Zero', token: 'are zero', tokenKo: '에너지 보호막 0', severity: 'high', statId: 'sanctum.stat_698936647', sampleEn: 'Your Armour, Evasion and Energy Shield are zero', sampleKo: '플레이어의 방어도, 회피, 에너지 보호막 0' },
  { id: 'rl-max-honour-1', mode: 'relic', kind: 'exclude', labelKo: '최대 명예 1 제외', labelEn: 'Maximum Honour Is 1', token: 'honour is 1', tokenKo: '최대 명예가 1', severity: 'high', statId: 'sanctum.stat_4191312223', sampleEn: 'Maximum Honour is 1', sampleKo: '최대 명예가 1' },
  { id: 'rl-traps-dmg', mode: 'relic', kind: 'exclude', labelKo: '덫 피해 증가 제외', labelEn: 'Traps Deal Increased Damage', token: 'traps deal', tokenKo: '덫이 주는 피해', severity: 'medium', statId: 'sanctum.stat_3554921410', sampleEn: 'Traps deal 30% increased Damage', sampleKo: '덫이 주는 피해 30% 증가' },
  { id: 'rl-boss-dmg', mode: 'relic', kind: 'exclude', labelKo: '보스/자로크 피해 증가 제외', labelEn: 'Bosses/Zarokh Deal More Damage', token: 'bosses deal|zarokh.*deals', tokenKo: '보스가 주는 피해|자로크가 주는 피해', severity: 'high', statId: 'sanctum.stat_2207905451', sampleEn: 'Bosses deal 25% increased Damage', sampleKo: '보스가 주는 피해 25% 증가' },
  { id: 'rl-merchant-price', mode: 'relic', kind: 'exclude', labelKo: '상인 가격 증가 제외', labelEn: 'Increased Merchant Prices', token: 'merchant prices', tokenKo: '상인 가격', severity: 'medium', statId: 'sanctum.stat_3096446459', sampleEn: '50% increased Merchant Prices', sampleKo: '상인 가격 50% 증가' },
  { id: 'rl-destroyed', mode: 'relic', kind: 'exclude', labelKo: '1회용 파괴 유물 제외', labelEn: 'Destroyed When Applied', token: 'destroyed when', tokenKo: '적용되면 파괴됨', severity: 'medium', statId: 'sanctum.stat_3182333322', sampleEn: 'This item is destroyed when applied to a Trial', sampleKo: '이 아이템은 시련에 적용되면 파괴됨' },

  // ==================== TABLET (24 options) ====================
  // Existing 7 IDs preserved
  { id: 'tb-quant', mode: 'tablet', kind: 'include', labelKo: '아이템 수량 증가', labelEn: 'Item Quantity', token: 'quant', tokenKo: '수량', severity: 'value', sampleEn: '7% increased Quantity of Items found in your Maps', sampleKo: '지도에서 발견하는 아이템 수량 7% 증가' },
  { id: 'tb-rarity', mode: 'tablet', kind: 'include', labelKo: '아이템 희귀도 증가', labelEn: 'Item Rarity', token: 'rarit', tokenKo: '희귀도', severity: 'value', sampleEn: '18% increased Rarity of Items found in your Maps', sampleKo: '지도에서 발견하는 아이템 희귀도 18% 증가' },
  { id: 'tb-rare', mode: 'tablet', kind: 'include', labelKo: '희귀 몬스터 추가', labelEn: 'Additional Rare Monsters', token: 'rare m', tokenKo: '희귀 몬스터', severity: 'value', sampleEn: '25% increased number of Rare Monsters in your Maps', sampleKo: '지도 내 희귀 몬스터 수 25% 증가' },
  { id: 'tb-pack', mode: 'tablet', kind: 'include', labelKo: '무리 규모 증가', labelEn: 'Pack Size', token: 'pack s', tokenKo: '무리 규모', severity: 'value', sampleEn: '8% increased Pack Size in your Maps', sampleKo: '지도 내 무리 규모 8% 증가' },
  { id: 'tb-breach', mode: 'tablet', kind: 'include', labelKo: '균열 추가', labelEn: 'Additional Breach', token: 'breach', tokenKo: '균열', severity: 'value', sampleEn: 'Breaches in your Maps contain 1 additional Clasped Hand', sampleKo: '지도 내 균열에 쥐어진 손 1개 추가' },
  { id: 'tb-boss', mode: 'tablet', kind: 'include', labelKo: '지도 보스 · 방사능', labelEn: 'Map Boss / Irradiated', token: 'irrad|boss', tokenKo: '방사능|지도 보스', severity: 'value', sampleEn: 'Maps in Range are Irradiated', sampleKo: '범위 내 지도가 방사능에 오염됨' },
  { id: 'tb-gold', mode: 'tablet', kind: 'include', labelKo: '골드 획득량 증가', labelEn: 'Gold Found', token: 'gold', tokenKo: '골드', severity: 'value', sampleEn: '20% increased Gold found in your Maps', sampleKo: '지도에서 발견하는 골드 20% 증가' },

  // Expanded 1.0 Tablet options (17 new)
  { id: 'tb-magic', mode: 'tablet', kind: 'include', labelKo: '마법 몬스터 수 증가', labelEn: 'Magic Monsters', token: 'magic m', tokenKo: '마법 몬스터', severity: 'value', sampleEn: '30% increased Magic Monsters in your Maps', sampleKo: '지도 내 마법 몬스터 30% 증가' },
  { id: 'tb-exp', mode: 'tablet', kind: 'include', labelKo: '경험치 획득량 증가', labelEn: 'Experience Gain', token: 'experien', tokenKo: '경험치', severity: 'value', sampleEn: '8% increased Experience gain in your Maps', sampleKo: '지도 내 경험치 획득량 8% 증가' },
  { id: 'tb-ws-drop', mode: 'tablet', kind: 'include', labelKo: '경로석 발견 확률 증가', labelEn: 'Waystones Found', token: 'waystone', tokenKo: '경로석', severity: 'value', sampleEn: '20% increased Waystones found in your Maps', sampleKo: '지도에서 발견하는 경로석 20% 증가' },
  { id: 'tb-breach-density', mode: 'tablet', kind: 'include', labelKo: '균열 몬스터 밀도·반경', labelEn: 'Breach Density / Radius', token: 'breach.*dens|breaches exp', tokenKo: '균열.*밀도|균열이 반경', severity: 'value', statId: 'explicit.stat_1217651243', sampleEn: 'Breaches expand to at least 15 metre in radius', sampleKo: '균열이 반경 15미터 이상으로 확대' },
  { id: 'tb-breach-splinter', mode: 'tablet', kind: 'include', labelKo: '균열 파편 수량 증가', labelEn: 'Breach Splinters', token: 'splinter', tokenKo: '파편', severity: 'value', sampleEn: '15% increased quantity of Breach Splinters dropped', sampleKo: '균열 파편 수량 15% 증가' },
  { id: 'tb-ritual-reroll', mode: 'tablet', kind: 'include', labelKo: '의식 헌정품 재굴림 추가', labelEn: 'Ritual Reroll', token: 'reroll', tokenKo: '다시 굴릴 수 있음|재굴림', severity: 'value', sampleEn: 'Favours at Ritual Altars can be rerolled an additional time', sampleKo: '의식 제단의 헌정품을 1회 추가로 다시 굴릴 수 있음' },
  { id: 'tb-ritual-tribute', mode: 'tablet', kind: 'include', labelKo: '의식 공물 획득/비용', labelEn: 'Ritual Tribute', token: 'tribute', tokenKo: '공물 점수', severity: 'value', statId: 'explicit.stat_1228222525', sampleEn: 'Favours at Ritual Altars in Area costs 10% reduced Tribute', sampleKo: '지역 내 의식 제단의 헌정품 공물 점수 비용 10% 감소' },
  { id: 'tb-ritual-omen', mode: 'tablet', kind: 'include', labelKo: '의식 징조(오멘) 출현 확률', labelEn: 'Ritual Omen Chance', token: 'omen', tokenKo: '징조', severity: 'value', sampleEn: 'Ritual Altars have 40% increased chance to contain Omens', sampleKo: '의식 제단에 징조가 등장할 확률 40% 증가' },
  { id: 'tb-deli-mirror', mode: 'tablet', kind: 'include', labelKo: '환영 거울·파편', labelEn: 'Delirium Mirror / Simulacrum', token: 'delir|simulac', tokenKo: '환영|복제된 영토', severity: 'value', sampleEn: 'Delirium Mirrors in your Maps drop 15% increased Simulacrum Splinters', sampleKo: '환영 거울에서 복제된 영토 파편 15% 증가' },
  { id: 'tb-exp-radius', mode: 'tablet', kind: 'include', labelKo: '탐험 폭발 반경·범위', labelEn: 'Expedition Explosive Radius', token: 'explos', tokenKo: '폭발물', severity: 'value', sampleEn: '15% increased Explosive Radius in your Maps', sampleKo: '지도 내 폭발물 반경 15% 증가' },
  { id: 'tb-exp-logbook', mode: 'tablet', kind: 'include', labelKo: '탐험 일지·유물 수량', labelEn: 'Expedition Logbooks / Artifacts', token: 'logbook|artifact', tokenKo: '탐험 일지|유물', severity: 'value', sampleEn: '20% increased quantity of Expedition Logbooks dropped', sampleKo: '탐험 일지 수량 20% 증가' },
  { id: 'tb-exp-verisium', mode: 'tablet', kind: 'include', labelKo: '탐험 베리시움 보초·바알 유물', labelEn: 'Verisium Sentry / Vaal Relic', token: 'verisium|vaal relic', tokenKo: '베리시움 보초|바알 유물', severity: 'value', statId: 'explicit.stat_1109460697', sampleEn: 'Expeditions contain 1 Additional Verisium Sentry in Map', sampleKo: '지도 내 탐험에 베리시움 보초 1마리 추가 등장' },
  { id: 'tb-exp-ice-boss', mode: 'tablet', kind: 'include', labelKo: '탐험 얼음 보스·묻힌 금고', labelEn: 'Ice Boss / Buried Strongbox', token: 'encased in ice|buried strongbox', tokenKo: '얼음에 뒤덮인 보스|묻힌 금고', severity: 'value', statId: 'explicit.stat_1183698646', sampleEn: 'Expeditions contain 1 Additional Boss encased in ice in Map', sampleKo: '지도 내 탐험에 얼음에 뒤덮인 보스 1마리 추가 등장' },
  { id: 'tb-essence', mode: 'tablet', kind: 'include', labelKo: '추가 에센스 등장', labelEn: 'Additional Essence', token: 'essence', tokenKo: '에센스', severity: 'value', sampleEn: 'Your Maps contain an additional Essence', sampleKo: '지도에 에센스 1개 추가 등장' },
  { id: 'tb-strongbox', mode: 'tablet', kind: 'include', labelKo: '추가 금고 등장', labelEn: 'Additional Strongbox', token: 'strongbox', tokenKo: '금고', severity: 'value', sampleEn: 'Your Maps contain an additional Strongbox', sampleKo: '지도에 금고 1개 추가 등장' },
  { id: 'tb-shrine', mode: 'tablet', kind: 'include', labelKo: '추가 성소 등장', labelEn: 'Additional Shrine', token: 'shrine', tokenKo: '성소', severity: 'value', sampleEn: 'Your Maps contain an additional Shrine', sampleKo: '지도에 성소 1개 추가 등장' },
  { id: 'tb-no-low-uses', mode: 'tablet', kind: 'exclude', labelKo: '낮은 사용 횟수 제외', labelEn: 'Exclude Low Uses', token: '1 uses|2 uses', tokenKo: '남은 사용 횟수: [12]$', severity: 'medium', sampleEn: '2 uses remaining', sampleKo: '남은 사용 횟수: 2' },

  // ==================== VENDOR / ACT GEAR (26 options) ====================
  // Existing 9 IDs preserved
  { id: 'vd-ms', mode: 'vendor', kind: 'include', labelKo: '이동 속도 신발', labelEn: 'Movement Speed Boots', token: 'ent sp', tokenKo: '이동 속도', severity: 'value', statId: 'crafted.stat_2250533757', sampleEn: '25% increased Movement Speed', sampleKo: '이동 속도 25% 증가' },
  { id: 'vd-sock', mode: 'vendor', kind: 'include', labelKo: '홈 있는 장비 (분해용)', labelEn: 'Socketed (Salvage)', token: 'sockets:', tokenKo: '홈:', severity: 'value', sampleEn: 'Sockets: S S', sampleKo: '홈: S S' },
  { id: 'vd-qual', mode: 'vendor', kind: 'include', labelKo: '퀄리티 장비 (분해용)', labelEn: 'Superior / Quality (Salvage)', token: 'superior', tokenKo: '고급', severity: 'value', sampleEn: 'Superior Expert Dualstring Bow', sampleKo: '고급 숙련가 이중시위 활' },
  { id: 'vd-skills', mode: 'vendor', kind: 'include', labelKo: '스킬 레벨 +옵션', labelEn: '+Level of Skills', token: 'level of', tokenKo: '스킬 레벨', severity: 'value', statId: 'crafted.stat_124131830', sampleEn: '+2 to Level of all Spell Skills', sampleKo: '모든 주문 스킬 레벨 +2' },
  { id: 'vd-life', mode: 'vendor', kind: 'include', labelKo: '최대 생명력 · 에너지 보호막', labelEn: 'Max Life / Energy Shield', token: 'm li|m en', tokenKo: '최대 생명|에너지 보', severity: 'value', sampleEn: '+85 to maximum Life', sampleKo: '최대 생명력 +85' },
  { id: 'vd-res', mode: 'vendor', kind: 'include', labelKo: '원소 저항', labelEn: 'Elemental Resistance', token: 'resi', tokenKo: '저항', severity: 'value', statId: 'crafted.stat_1671376347', sampleEn: '+32% to Lightning Resistance', sampleKo: '번개 저항 +32%' },
  { id: 'vd-spirit', mode: 'vendor', kind: 'include', labelKo: '정신력 증가 장비', labelEn: '+Spirit Gear', token: 'to spir', tokenKo: '정신력', severity: 'value', sampleEn: '+42 to Spirit', sampleKo: '정신력 +42' },
  { id: 'vd-bow', mode: 'vendor', kind: 'include', labelKo: '활 · 석궁 · 창 베이스', labelEn: 'Bow / Crossbow / Spear', token: 'bow|sbo|spear', tokenKo: '활|석궁|창', severity: 'value', sampleEn: 'Expert Dualstring Bow', sampleKo: '숙련가 이중시위 활' },
  { id: 'vd-no-quiver', mode: 'vendor', kind: 'exclude', labelKo: '화살통 제외', labelEn: 'Exclude Quivers', token: 'quiver', tokenKo: '화살통', severity: 'medium', sampleEn: 'Broadhead Quiver', sampleKo: '넓은촉 화살통' },

  // Expanded 1.0 Vendor options (17 new)
  { id: 'vd-spell-lvl', mode: 'vendor', kind: 'include', labelKo: '+주문 스킬 레벨', labelEn: '+Level of Spell Skills', token: 'all spell', tokenKo: '모든 주문 스킬', severity: 'value', statId: 'crafted.stat_124131830', sampleEn: '+3 to Level of all Spell Skills', sampleKo: '모든 주문 스킬 레벨 +3' },
  { id: 'vd-minion-lvl', mode: 'vendor', kind: 'include', labelKo: '+소환수 스킬 레벨', labelEn: '+Level of Minion Skills', token: 'all minion', tokenKo: '모든 소환수 스킬', severity: 'value', statId: 'crafted.stat_2162097452', sampleEn: '+2 to Level of all Minion Skills', sampleKo: '모든 소환수 스킬 레벨 +2' },
  { id: 'vd-proj-lvl', mode: 'vendor', kind: 'include', labelKo: '+투사체 스킬 레벨', labelEn: '+Level of Projectile Skills', token: 'projectile sk', tokenKo: '투사체 스킬', severity: 'value', sampleEn: '+2 to Level of all Projectile Skills', sampleKo: '모든 투사체 스킬 레벨 +2' },
  { id: 'vd-melee-lvl', mode: 'vendor', kind: 'include', labelKo: '+근접 스킬 레벨', labelEn: '+Level of Melee Skills', token: 'melee sk', tokenKo: '근접 스킬', severity: 'value', sampleEn: '+2 to Level of all Melee Skills', sampleKo: '모든 근접 스킬 레벨 +2' },
  { id: 'vd-phys-dmg', mode: 'vendor', kind: 'include', labelKo: '물리 피해 증가·추가', labelEn: 'Physical Damage', token: 'physical d', tokenKo: '물리 피해', severity: 'value', statId: 'crafted.stat_1509134228', sampleEn: '120% increased Physical Damage', sampleKo: '물리 피해 120% 증가' },
  { id: 'vd-elem-add', mode: 'vendor', kind: 'include', labelKo: '화염·냉기·번개 추가 피해', labelEn: 'Added Elemental Damage', token: 'adds.*fire|adds.*cold|adds.*light', tokenKo: '(화염|냉기|번개) 피해.*추가', severity: 'value', statId: 'crafted.stat_1037193709', sampleEn: 'Adds 20 to 40 Cold Damage', sampleKo: '냉기 피해 20~40 추가' },
  { id: 'vd-atk-spd', mode: 'vendor', kind: 'include', labelKo: '공격 속도 증가', labelEn: 'Attack Speed', token: 'attack sp', tokenKo: '공격 속도', severity: 'value', statId: 'crafted.stat_210067635', sampleEn: '18% increased Attack Speed', sampleKo: '공격 속도 18% 증가' },
  { id: 'vd-cast-spd', mode: 'vendor', kind: 'include', labelKo: '시전 속도 증가', labelEn: 'Cast Speed', token: 'cast sp', tokenKo: '시전 속도', severity: 'value', statId: 'crafted.stat_2891184298', sampleEn: '20% increased Cast Speed', sampleKo: '시전 속도 20% 증가' },
  { id: 'vd-crit', mode: 'vendor', kind: 'include', labelKo: '치명타 확률 · 피해 보너스', labelEn: 'Critical Hit / Bonus', token: 'critical', tokenKo: '치명타', severity: 'value', statId: 'crafted.stat_2194114101', sampleEn: '30% increased Critical Hit Chance', sampleKo: '치명타 명중 확률 30% 증가' },
  { id: 'vd-chaos-res', mode: 'vendor', kind: 'include', labelKo: '카오스 저항', labelEn: 'Chaos Resistance', token: 'chaos res', tokenKo: '카오스 저항', severity: 'value', statId: 'crafted.stat_2923486259', sampleEn: '+22% to Chaos Resistance', sampleKo: '카오스 저항 +22%' },
  { id: 'vd-all-attr', mode: 'vendor', kind: 'include', labelKo: '모든 능력치', labelEn: 'All Attributes', token: 'all attrib', tokenKo: '모든 능력치', severity: 'value', statId: 'crafted.stat_2897413282', sampleEn: '+18 to all Attributes', sampleKo: '모든 능력치 +18' },
  { id: 'vd-rarity', mode: 'vendor', kind: 'include', labelKo: '아이템 희귀도 증가', labelEn: 'Item Rarity', token: 'rarity of items', tokenKo: '아이템 희귀도', severity: 'value', sampleEn: '25% increased Rarity of Items found', sampleKo: '아이템 희귀도 25% 증가' },
  { id: 'vd-sword-dagger', mode: 'vendor', kind: 'include', labelKo: '검 · 단검 (1.0 듀얼리스트·쉐도우)', labelEn: 'Sword / Dagger (1.0)', token: 'sword|dagger', tokenKo: '검|단검', severity: 'value', sampleEn: 'Expert Broadsword', sampleKo: '숙련가 대검' },
  { id: 'vd-wand-staff', mode: 'vendor', kind: 'include', labelKo: '마법봉 · 지팡이 · 집중구 · 셉터', labelEn: 'Wand / Staff / Focus / Sceptre', token: 'wand|staff|focus|sceptre', tokenKo: '마법봉|지팡이|집중구|셉터', severity: 'value', sampleEn: 'Attuned Wand', sampleKo: '조율된 마법봉' },
  { id: 'vd-mace-axe', mode: 'vendor', kind: 'include', labelKo: '철퇴 · 망치 · 도끼 · 육척봉', labelEn: 'Mace / Hammer / Axe / Quarterstaff', token: 'mace|hammer|axe|quarterstaff', tokenKo: '철퇴|망치|도끼|육척봉', severity: 'value', sampleEn: 'Expert Cultist Greathammer', sampleKo: '숙련가 광신도 대형 망치' },
  { id: 'vd-mana-regen', mode: 'vendor', kind: 'include', labelKo: '마나 최대치 · 마나 재생', labelEn: 'Max Mana / Mana Regen', token: 'maximum mana|mana regen', tokenKo: '마나 최대치|마나 재생', severity: 'value', statId: 'crafted.stat_1050105434', sampleEn: '+90 to maximum Mana', sampleKo: '마나 최대치 +90' },
  { id: 'vd-no-shield', mode: 'vendor', kind: 'exclude', labelKo: '방패 제외', labelEn: 'Exclude Shields', token: 'shield|buckler', tokenKo: '방패|버클러', severity: 'medium', sampleEn: 'Tower Shield', sampleKo: '타워 방패' },

  // ==================== STASH / CRAFTING (18 options — new 5th mode!) ====================
  { id: 'st-fractured', mode: 'stash', kind: 'include', labelKo: '분열된 아이템', labelEn: 'Fractured Item', token: 'fractured', tokenKo: '분열됨', severity: 'value', sampleEn: 'Fractured Item', sampleKo: '분열됨' },
  { id: 'st-corrupted', mode: 'stash', kind: 'include', labelKo: '타락 아이템', labelEn: 'Corrupted', token: 'corrupted', tokenKo: '타락', severity: 'value', sampleEn: 'Corrupted', sampleKo: '타락' },
  { id: 'st-no-corrupt', mode: 'stash', kind: 'exclude', labelKo: '타락 제외 (제작 가능만)', labelEn: 'Exclude Corrupted', token: 'corrupted', tokenKo: '타락', severity: 'medium', sampleEn: 'Corrupted', sampleKo: '타락' },
  { id: 'st-unid', mode: 'stash', kind: 'include', labelKo: '미확인 아이템', labelEn: 'Unidentified', token: 'unidentified', tokenKo: '미확인', severity: 'value', sampleEn: 'Unidentified', sampleKo: '미확인' },
  { id: 'st-unique', mode: 'stash', kind: 'include', labelKo: '고유 등급', labelEn: 'Unique Rarity', token: 'rarity: unique', tokenKo: '희귀도: 고유', severity: 'value', sampleEn: 'Rarity: Unique', sampleKo: '아이템 희귀도: 고유' },
  { id: 'st-rare', mode: 'stash', kind: 'include', labelKo: '희귀 등급', labelEn: 'Rare Rarity', token: 'rarity: rare', tokenKo: '희귀도: 희귀', severity: 'value', sampleEn: 'Rarity: Rare', sampleKo: '아이템 희귀도: 희귀' },
  { id: 'st-ilvl82', mode: 'stash', kind: 'include', labelKo: '아이템 레벨 82+ (최고 티어 베이스)', labelEn: 'Item Level 82+', token: 'item level: (8[2-9]|9|100)', tokenKo: '아이템 레벨: (8[2-9]|9|100)', severity: 'value', sampleEn: 'Item Level: 82', sampleKo: '아이템 레벨: 82' },
  { id: 'st-ilvl80', mode: 'stash', kind: 'include', labelKo: '아이템 레벨 80+', labelEn: 'Item Level 80+', token: 'item level: (8|9|100)', tokenKo: '아이템 레벨: (8|9|100)', severity: 'value', sampleEn: 'Item Level: 80', sampleKo: '아이템 레벨: 80' },
  { id: 'st-qual20', mode: 'stash', kind: 'include', labelKo: '퀄리티 20%+', labelEn: 'Quality 20%+', token: 'quality: \\+2', tokenKo: '퀄리티: \\+2', severity: 'value', sampleEn: 'Quality: +20%', sampleKo: '퀄리티: +20%' },
  { id: 'st-sockets', mode: 'stash', kind: 'include', labelKo: '홈 있음', labelEn: 'Has Sockets', token: 'sockets:', tokenKo: '홈:', severity: 'value', sampleEn: 'Sockets: S S', sampleKo: '홈: S S' },
  { id: 'st-skills', mode: 'stash', kind: 'include', labelKo: '+스킬 레벨 보유', labelEn: '+Level of Skills', token: 'to level of', tokenKo: '스킬 레벨', severity: 'value', sampleEn: '+3 to Level of all Lightning Spell Skills', sampleKo: '모든 번개 주문 스킬 레벨 +3' },
  { id: 'st-spirit', mode: 'stash', kind: 'include', labelKo: '+정신력 보유', labelEn: '+Spirit', token: 'to spirit', tokenKo: '정신력', severity: 'value', sampleEn: '+50 to Spirit', sampleKo: '정신력 +50' },
  { id: 'st-ms30', mode: 'stash', kind: 'include', labelKo: '이동 속도 30%+', labelEn: '30%+ Movement Speed', token: '3[0-9]%.*movement sp', tokenKo: '이동 속도 3[0-9]%', severity: 'value', sampleEn: '35% increased Movement Speed', sampleKo: '이동 속도 35% 증가' },
  { id: 'st-chaos-res', mode: 'stash', kind: 'include', labelKo: '카오스 저항 보유', labelEn: 'Chaos Resistance', token: 'chaos res', tokenKo: '카오스 저항', severity: 'value', sampleEn: '+25% to Chaos Resistance', sampleKo: '카오스 저항 +25%' },
  { id: 'st-double-res', mode: 'stash', kind: 'include', labelKo: '모든 원소 저항', labelEn: 'All Elemental Resistances', token: 'all elem', tokenKo: '모든 원소 저항', severity: 'value', sampleEn: '+14% to all Elemental Resistances', sampleKo: '모든 원소 저항 +14%' },
  { id: 'st-crit', mode: 'stash', kind: 'include', labelKo: '치명타 확률 · 피해', labelEn: 'Critical Strike', token: 'critical', tokenKo: '치명타', severity: 'value', sampleEn: '35% increased Critical Damage Bonus', sampleKo: '치명타 피해 보너스 35% 증가' },
  { id: 'st-extra-dmg', mode: 'stash', kind: 'include', labelKo: '추가 속성 피해 획득', labelEn: 'Gain Extra Damage', token: 'as extra', tokenKo: '추가.*피해로 획득', severity: 'value', sampleEn: 'Gain 15% of Damage as Extra Cold Damage', sampleKo: '피해의 15%를 추가 냉기 피해로 획득' },
  { id: 'st-rarity-find', mode: 'stash', kind: 'include', labelKo: '아이템 희귀도 (매찬)', labelEn: 'Item Rarity (MF)', token: 'rarity of items', tokenKo: '아이템 희귀도', severity: 'value', sampleEn: '28% increased Rarity of Items found', sampleKo: '아이템 희귀도 28% 증가' },
];

// Verify all entries: unique IDs, valid regexes, positive sample match, and statId existence
const seen = new Set();
let verifiedStatCount = 0;
const errors = [];

const entries = RAW_ENTRIES.map((e) => {
  if (seen.has(e.id)) errors.push(`duplicate id: ${e.id}`);
  seen.add(e.id);
  const enRe = new RegExp(e.token, 'i');
  const koRe = new RegExp(e.tokenKo, 'i');
  if (!enRe.test(e.sampleEn)) errors.push(`${e.id}: token /${e.token}/ did not match sampleEn "${e.sampleEn}"`);
  if (!koRe.test(e.sampleKo)) errors.push(`${e.id}: tokenKo /${e.tokenKo}/ did not match sampleKo "${e.sampleKo}"`);

  let officialEn;
  let officialKo;
  if (e.statId) {
    const stat = statById.get(e.statId);
    if (!stat) {
      errors.push(`${e.id}: statId ${e.statId} missing in poe2-kakao-stats-ko-current.json`);
    } else {
      verifiedStatCount += 1;
      officialEn = stat.textEn;
      officialKo = stat.textKo;
    }
  }
  return {
    id: e.id,
    mode: e.mode,
    kind: e.kind,
    labelKo: e.labelKo,
    labelEn: e.labelEn,
    token: e.token,
    tokenKo: e.tokenKo,
    severity: e.severity,
    ...(e.statId ? { statId: e.statId, officialEn, officialKo } : {}),
    sampleEn: e.sampleEn,
    sampleKo: e.sampleKo,
  };
});

if (errors.length > 0) {
  console.error('sync-regex-dictionary errors:\n' + errors.join('\n'));
  process.exit(1);
}

const byMode = {};
for (const e of entries) byMode[e.mode] = (byMode[e.mode] ?? 0) + 1;

const payload = {
  version: '1.0.0',
  sourceStatsSha256: statsJson.canonicalSha256,
  totalCount: entries.length,
  verifiedStatCount,
  countsByMode: byMode,
  entries,
};

const serialized = JSON.stringify(payload, null, 2) + '\n';

if (verifyOnly) {
  const existing = readFileSync(outPath, 'utf8');
  if (existing !== serialized) {
    console.error('src/data/regexCatalog10.json is out of date. Run: node scripts/sync-regex-dictionary.mjs');
    process.exit(1);
  }
  console.log(`regex-dictionary verified: ${entries.length} options (${verifiedStatCount} stat-pinned)`, byMode);
} else {
  writeFileSync(outPath, serialized, 'utf8');
  console.log(`wrote ${outPath}: ${entries.length} options (${verifiedStatCount} stat-pinned)`, byMode);
}
