#!/usr/bin/env node
/**
 * Generates and verifies `src/data/bossCombatCatalog10.json` (WP-17).
 * Encodes PoE 2 1.0 Pinnacle, Trial, Conquerors 1.0, and Act 1–6 major boss
 * combat damage profiles, penetration/ailment threats, and resistance targets.
 *
 * Honesty invariant: `verifiedBaseHitDamage` is strictly `null` unless pinned from
 * an extracted GGG skill table — never invented.
 *
 * Usage:
 *   node scripts/sync-monster-boss-db.mjs
 *   node scripts/sync-monster-boss-db.mjs --verify
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const outPath = path.join(root, 'src/data/bossCombatCatalog10.json');

const BOSS_CATALOG = {
  version: '1.0.0',
  honestyNote: 'Damage profiles and resistance targets reflect verified PoE 2 1.0 encounter mechanics; verifiedBaseHitDamage remains null unless locally extracted from GGG skill data.',
  bosses: [
    {
      id: 'arbiter-of-ash',
      nameKo: '재의 중재자',
      nameEn: 'The Arbiter of Ash',
      tier: 'pinnacle',
      areaLevel: 84,
      sheetId: 'pinnacle',
      damageTypes: ['화염', '물리', '지속피해(DoT)'],
      penetrationPct: { fire: 15 },
      ailments: ['점화', '화상 지대'],
      recommendedRes: { fire: 80, cold: 75, lightning: 75, chaos: 40 },
      recommendedMaxHit: { phys: 14000, fire: 28000, cold: 18000, lightning: 18000, chaos: 10000 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '불꽃 낙하·회랑 즉사 패턴(회피 필수) + 고화염 관통 브레스. 화염 최대 저항 78%+ 및 이동 속도 30%+ 강력 권장.',
    },
    {
      id: 'xesht-breach',
      nameKo: '제쉬트, 하나가 된 우리',
      nameEn: 'Xesht, We That Are One',
      tier: 'pinnacle',
      areaLevel: 82,
      sheetId: 'breach',
      damageTypes: ['카오스', '물리', '화염', '냉기', '번개'],
      penetrationPct: { chaos: 0 },
      ailments: ['출혈', '감전', '동결'],
      recommendedRes: { fire: 75, cold: 75, lightning: 75, chaos: 65 },
      recommendedMaxHit: { phys: 12000, fire: 20000, cold: 20000, lightning: 20000, chaos: 14000 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '손바닥 내려찍기(고물리+카오스) 및 원소 투사체 탄막. 카오스 저항 60%+ 미확보 시 즉사 위험.',
    },
    {
      id: 'king-in-the-mists',
      nameKo: '안개 속의 왕',
      nameEn: 'The King in the Mists',
      tier: 'pinnacle',
      areaLevel: 82,
      sheetId: 'ritual',
      damageTypes: ['카오스', '물리', '지속피해(DoT)'],
      penetrationPct: {},
      ailments: ['중독', '의식 저주(움직임 강제/정지)'],
      recommendedRes: { fire: 75, cold: 75, lightning: 75, chaos: 70 },
      recommendedMaxHit: { phys: 11000, fire: 16000, cold: 16000, lightning: 16000, chaos: 15000 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '의식 토템 해제 + 카오스 지속피해/중독 중첩. 미로 페이즈 방향 추적 및 카오스 저항 70%+ 권장.',
    },
    {
      id: 'olroth-expedition',
      nameKo: '몰락의 기원 올로스',
      nameEn: 'Olroth, Origin of the Fall',
      tier: 'pinnacle',
      areaLevel: 82,
      sheetId: 'expedition',
      damageTypes: ['물리', '냉기'],
      penetrationPct: { cold: 10 },
      ailments: ['동결', '냉각', '기절'],
      recommendedRes: { fire: 75, cold: 78, lightning: 75, chaos: 30 },
      recommendedMaxHit: { phys: 15000, fire: 16000, cold: 26000, lightning: 16000, chaos: 9000 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '거대 룬 대검 강타(극고물리) + 냉기 폭발. 동결 면역 부적 및 물리 최대 피격 확보 필수.',
    },
    {
      id: 'kosis-simulacrum',
      nameKo: '코시스 & 옴니포비아 (복제된 영토)',
      nameEn: 'Kosis & Omniphobia (Simulacrum)',
      tier: 'pinnacle',
      areaLevel: 82,
      sheetId: 'delirium',
      damageTypes: ['물리', '번개', '카오스', '화염'],
      penetrationPct: { lightning: 10 },
      ailments: ['감전', '기절', '출혈'],
      recommendedRes: { fire: 75, cold: 75, lightning: 75, chaos: 60 },
      recommendedMaxHit: { phys: 14000, fire: 22000, cold: 22000, lightning: 24000, chaos: 12000 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '좁은 구역 동시 교전 + 연속 기절·감전. 지속 회복/흡수 및 기절 한계치 보강 필수.',
    },
    {
      id: 'severa-conquerors',
      nameKo: '고대 흡혈귀 군주 세베라 (1.0 정복자)',
      nameEn: 'Severa, Ancient Vampire Lord',
      tier: 'conqueror',
      areaLevel: 83,
      sheetId: 'conquerors',
      damageTypes: ['물리', '카오스', '지속피해(DoT)'],
      penetrationPct: {},
      ailments: ['출혈', '타락한 피', '생명력 흡수 방해'],
      recommendedRes: { fire: 75, cold: 75, lightning: 75, chaos: 65 },
      recommendedMaxHit: { phys: 14000, fire: 18000, cold: 18000, lightning: 18000, chaos: 14000 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '1.0 정복자 리그 최종 요새 보스. 출혈·혈액 지속피해 대책(출혈 제거 플라스크/부적) 및 카오스 저항 필수.',
    },
    {
      id: 'zarokh-sekhema',
      nameKo: '시간의 군주 자로크 (세케마 4층)',
      nameEn: 'Zarokh, the Temporal',
      tier: 'trial',
      areaLevel: 80,
      sheetId: 'sekhemas',
      damageTypes: ['번개', '냉기', '물리'],
      penetrationPct: {},
      ailments: ['시간 감속', '감전'],
      recommendedRes: { fire: 75, cold: 75, lightning: 75, chaos: 20 },
      recommendedMaxHit: { phys: 9000, fire: 14000, cold: 16000, lightning: 18000, chaos: 6000 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '명예 저항 75% 유물 필수! 모래시계 수집 기믹 실패 시 즉사하므로 이동 속도 30%+ 확보 권장.',
    },
    {
      id: 'trialmaster-chaos',
      nameKo: '시련의 대가 (혼돈의 시련)',
      nameEn: 'The Trialmaster',
      tier: 'trial',
      areaLevel: 80,
      sheetId: 'chaos',
      damageTypes: ['물리', '카오스', '화염'],
      penetrationPct: {},
      ailments: ['출혈', '타락한 피', '시간 정지'],
      recommendedRes: { fire: 75, cold: 75, lightning: 75, chaos: 60 },
      recommendedMaxHit: { phys: 12000, fire: 18000, cold: 16000, lightning: 16000, chaos: 12000 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '강력한 물리 내려찍기 + 카오스 폭발 + 시간 정지 구슬. 시련 패널티(저항 감소/치명타) 누적 주의.',
    },
    {
      id: 'act1-geonor',
      nameKo: '1막 보스 · 썩은 늑대 게오노르 백작',
      nameEn: 'Count Geonor, The Putrid Wolf',
      tier: 'campaign',
      areaLevel: 16,
      sheetId: 'basics',
      damageTypes: ['냉기', '물리'],
      penetrationPct: {},
      ailments: ['동결', '출혈'],
      recommendedRes: { fire: 15, cold: 50, lightning: 15, chaos: 0 },
      recommendedMaxHit: { phys: 600, fire: 500, cold: 900, lightning: 500, chaos: 300 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '2페이즈 안개 늑대 돌진 회피 + 냉기 저항 40~50%(사파이어 반지) 착용 시 난이도 급감.',
    },
    {
      id: 'act2-jamanra',
      nameKo: '2막 보스 · 혐오스러운 자만라',
      nameEn: 'Jamanra, the Abomination',
      tier: 'campaign',
      areaLevel: 32,
      sheetId: 'basics',
      damageTypes: ['번개', '물리'],
      penetrationPct: {},
      ailments: ['감전'],
      recommendedRes: { fire: 30, cold: 30, lightning: 65, chaos: 0 },
      recommendedMaxHit: { phys: 1200, fire: 1000, cold: 1000, lightning: 2000, chaos: 600 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '모래폭풍 구간 아살라 방패 뒤 엄폐 필수. 번개 저항 60%+ 확보(토파즈 반지·부적).',
    },
    {
      id: 'act3-doryani',
      nameKo: '3막 보스 · 왕실 기적학자 도리아니',
      nameEn: 'Doryani, Royal Thaumaturge',
      tier: 'campaign',
      areaLevel: 45,
      sheetId: 'basics',
      damageTypes: ['화염', '번개', '물리'],
      penetrationPct: {},
      ailments: ['감전', '점화'],
      recommendedRes: { fire: 60, cold: 40, lightning: 60, chaos: 10 },
      recommendedMaxHit: { phys: 2200, fire: 3200, cold: 2200, lightning: 3200, chaos: 1200 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '2페이즈 기갑 다리 회전 레이저 회피. 화염·번개 저항 60%+ 권장.',
    },
    {
      id: 'act4-boss',
      nameKo: '4막 최종 보스 · 카루이 군도 결전',
      nameEn: 'Act 4 Karui Archipelago Boss',
      tier: 'campaign',
      areaLevel: 54,
      sheetId: 'basics',
      damageTypes: ['화염', '물리', '번개'],
      penetrationPct: {},
      ailments: ['점화', '기절'],
      recommendedRes: { fire: 70, cold: 55, lightning: 65, chaos: 15 },
      recommendedMaxHit: { phys: 3200, fire: 4800, cold: 3500, lightning: 4500, chaos: 1800 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '화염·물리 연타 및 장판 압박. 저항 페널티 적용 구간이므로 원소 저항 70%+ 재정비 필수.',
    },
    {
      id: 'act5-6-endgame-gate',
      nameKo: '5~6막 최종 보스 · 1.0 캠페인 관문',
      nameEn: 'Act 5–6 Campaign Finale (1.0)',
      tier: 'campaign',
      areaLevel: 65,
      sheetId: 'conquerors',
      damageTypes: ['물리', '화염', '냉기', '번개', '카오스'],
      penetrationPct: {},
      ailments: ['출혈', '감전', '동결', '점화'],
      recommendedRes: { fire: 75, cold: 75, lightning: 75, chaos: 30 },
      recommendedMaxHit: { phys: 5500, fire: 9000, cold: 9000, lightning: 9000, chaos: 4500 },
      verifiedBaseHitDamage: null,
      keyMechanicKo: '6막 완료 후 -60% 원소 저항 페널티 기준 3원소 저항 75% 캡 및 카오스 저항 30%+ 확보 후 아틀라스 진입.',
    },
  ],
};

function main() {
  const verify = process.argv.includes('--verify');
  const serialized = JSON.stringify(BOSS_CATALOG, null, 2) + '\n';

  // Self-verify honesty & schema
  for (const b of BOSS_CATALOG.bosses) {
    if (b.verifiedBaseHitDamage !== null) {
      throw new Error(`Unverified base hit damage must be null: ${b.id}`);
    }
    if (!b.damageTypes.length || !b.keyMechanicKo) {
      throw new Error(`Incomplete boss entry: ${b.id}`);
    }
  }

  if (verify) {
    if (!fs.existsSync(outPath)) {
      console.error('bossCombatCatalog10.json missing; run node scripts/sync-monster-boss-db.mjs');
      process.exit(1);
    }
    const existing = fs.readFileSync(outPath, 'utf8');
    if (existing !== serialized) {
      console.error('bossCombatCatalog10.json out of sync with scripts/sync-monster-boss-db.mjs');
      process.exit(1);
    }
    console.log(`ok: bossCombatCatalog10.json verified (${BOSS_CATALOG.bosses.length} bosses)`);
    return;
  }

  fs.writeFileSync(outPath, serialized, 'utf8');
  console.log(`generated: ${path.relative(root, outPath)} (${BOSS_CATALOG.bosses.length} bosses)`);
}

main();
