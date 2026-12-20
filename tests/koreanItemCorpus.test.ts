import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createGearSlotFromPastedItem, guessGearSlotFromItemText } from '../src/data/poe2ItemCatalog';
import { parsePoe2ItemText } from '../src/engine/itemParser';
import { buildPobItemText, gearSlotFromPobItemText, parsePobItemText } from '../src/engine/pobItemText';
import { translateModLineToPob } from '../src/engine/pobKoToEn';
import { normalizePobbInRawUrl, parsePublicShareUrl } from '../src/services/buildUrlImport';
import type { GearSlotId } from '../src/types/pob2';
import type { ItemCategory } from '../src/types/poe2';

interface KoreanItemCase {
  label: string;
  expectedCategory: ItemCategory;
  expectedSlot: GearSlotId;
  rawText: string;
  expectedModCount: number;
}

const KOREAN_ITEM_CORPUS: KoreanItemCase[] = [
  {
    label: '1. 희귀 마법봉 (주문)',
    expectedCategory: 'wand',
    expectedSlot: 'weapon',
    expectedModCount: 5,
    rawText: `아이템 종류: 마법봉
아이템 희귀도: 희귀
폭풍의 지휘봉
조율 마법봉
--------
아이템 레벨: 82
--------
홈: S S
--------
모든 번개 주문 스킬 레벨 +4
주문 피해 96% 증가
시전 속도 24% 증가
주문 치명타 확률 62% 증가
피해의 18%를 추가 번개 피해로 획득`,
  },
  {
    label: '2. 희귀 활 (물리/번개)',
    expectedCategory: 'bow',
    expectedSlot: 'weapon',
    expectedModCount: 5,
    rawText: `아이템 종류: 활
아이템 희귀도: 희귀
질풍의 활시위
이중현 활
--------
물리 피해: 112-238
초당 공격 횟수: 1.48
--------
아이템 레벨: 83
--------
물리 피해 148% 증가
공격 시 번개 피해 18~215 추가
공격 속도 21% 증가
치명타 명중 확률 +3.8%
투사체 추가 발사 +1`,
  },
  {
    label: '3. 희귀 석궁 (치명타)',
    expectedCategory: 'crossbow',
    expectedSlot: 'weapon',
    expectedModCount: 4,
    rawText: `아이템 종류: 석궁
아이템 희귀도: 희귀
파열의 쇠뇌
폭격 석궁
--------
물리 피해: 95-210
재장전 시간: 0.85초
--------
아이템 레벨: 81
--------
물리 피해 132% 증가
공격 속도 16% 증가
치명타 피해 보너스 +42%
모든 투사체 스킬 레벨 +3`,
  },
  {
    label: '4. 희귀 창 (헌트리스)',
    expectedCategory: 'spear',
    expectedSlot: 'weapon',
    expectedModCount: 4,
    rawText: `아이템 종류: 창
아이템 희귀도: 희귀
번개 송곳니
사냥 창
--------
아이템 레벨: 80
--------
공격 시 번개 피해 14~190 추가
공격 속도 19% 증가
명중률 +280
모든 근접 스킬 레벨 +3`,
  },
  {
    label: '5. 희귀 육척봉 (몽크)',
    expectedCategory: 'quarterstaff',
    expectedSlot: 'weapon',
    expectedModCount: 4,
    rawText: `아이템 종류: 육척봉
아이템 희귀도: 희귀
폭풍 수도봉
고딕 육척봉
--------
아이템 레벨: 82
--------
물리 피해 140% 증가
공격 속도 20% 증가
치명타 확률 48% 증가
공격 시 물리 피해의 5%를 생명력으로 흡수`,
  },
  {
    label: '6. 희귀 양손 철퇴 (워리어)',
    expectedCategory: 'mace',
    expectedSlot: 'weapon',
    expectedModCount: 4,
    rawText: `아이템 종류: 양손 철퇴
아이템 희귀도: 희귀
용암 분쇄기
거대 철퇴
--------
아이템 레벨: 82
--------
물리 피해 155% 증가
공격 시 화염 피해 45~98 추가
모든 근접 스킬 레벨 +4
기절 축적 40% 증가`,
  },
  {
    label: '7. 희귀 지팡이 (주문)',
    expectedCategory: 'staff',
    expectedSlot: 'weapon',
    expectedModCount: 4,
    rawText: `아이템 종류: 지팡이
아이템 희귀도: 희귀
성좌의 지팡이
화산 지팡이
--------
아이템 레벨: 81
--------
모든 화염 주문 스킬 레벨 +5
화염 피해 115% 증가
시전 속도 26% 증가
최대 마나 +145`,
  },
  {
    label: '8. 희귀 셉터 (소환수)',
    expectedCategory: 'sceptre',
    expectedSlot: 'weapon',
    expectedModCount: 4,
    rawText: `아이템 종류: 셉터
아이템 희귀도: 희귀
지휘관의 홀
징조의 셉터
--------
정신력: 145
--------
아이템 레벨: 81
--------
정신력 42% 증가
존재 범위 내 아군 피해 38% 증가
소환수 공격 및 시전 속도 18% 증가
소환수 모든 원소 저항 +24%`,
  },
  {
    label: '9. 희귀 단검',
    expectedCategory: 'dagger',
    expectedSlot: 'weapon',
    expectedModCount: 4,
    rawText: `아이템 종류: 단검
아이템 희귀도: 희귀
그림자 송곳
의식용 단검
--------
아이템 레벨: 80
--------
카오스 피해 88% 증가
주문 치명타 확률 74% 증가
치명타 피해 보너스 +36%
중독 확률 25% 증가`,
  },
  {
    label: '10. 희귀 집중구 (보조 장비)',
    expectedCategory: 'focus',
    expectedSlot: 'offhand',
    expectedModCount: 4,
    rawText: `아이템 종류: 집중구
아이템 희귀도: 희귀
별빛의 결정
타살리오 집중구
--------
에너지 보호막: 340
--------
아이템 레벨: 81
--------
모든 주문 스킬 레벨 +2
최대 에너지 보호막 84% 증가
시전 속도 19% 증가
모든 원소 저항 +22%`,
  },
  {
    label: '11. 희귀 방패',
    expectedCategory: 'shield',
    expectedSlot: 'offhand',
    expectedModCount: 4,
    rawText: `아이템 종류: 방패
아이템 희귀도: 희귀
철벽의 수호자
탑 방패
--------
방어도: 980
막기 확률: 32%
--------
아이템 레벨: 82
--------
방어도 95% 증가
최대 생명력 +118
화염 저항 +41%
카오스 저항 +23%`,
  },
  {
    label: '12. 희귀 화살통',
    expectedCategory: 'quiver',
    expectedSlot: 'offhand',
    expectedModCount: 4,
    rawText: `아이템 종류: 화살통
아이템 희귀도: 희귀
천둥 깃털통
넓은 화살통
--------
아이템 레벨: 82
--------
공격 시 번개 피해 12~74 추가
투사체 피해 38% 증가
공격 속도 14% 증가
모든 투사체 스킬 레벨 +2`,
  },
  {
    label: '13. 희귀 투구 (ES/저항)',
    expectedCategory: 'helmet',
    expectedSlot: 'helmet',
    expectedModCount: 5,
    rawText: `아이템 종류: 투구
아이템 희귀도: 희귀
별무리 왕관
카마산 티아라
--------
에너지 보호막: 320
--------
아이템 레벨: 82
--------
최대 생명력 +92
최대 에너지 보호막 +88
지능 +34
냉기 저항 +38%
아이템 희귀도 24% 증가 (인챈트)`,
  },
  {
    label: '14. 희귀 갑옷 (하이브리드 + 정신력)',
    expectedCategory: 'body_armour',
    expectedSlot: 'body_armour',
    expectedModCount: 5,
    rawText: `아이템 종류: 갑옷
아이템 희귀도: 희귀
정복자의 예복
사악한 예복
--------
회피: 1240
에너지 보호막: 510
--------
아이템 레벨: 83
--------
회피 및 에너지 보호막 110% 증가
최대 생명력 +124
정신력 +52
모든 원소 저항 +26%
굴절 등급 24% 증가`,
  },
  {
    label: '15. 희귀 장갑 (공격/치명)',
    expectedCategory: 'gloves',
    expectedSlot: 'gloves',
    expectedModCount: 4,
    rawText: `아이템 종류: 장갑
아이템 희귀도: 희귀
질풍의 손아귀
정교한 장갑
--------
아이템 레벨: 81
--------
공격 시 냉기 피해 12~26 추가
공격 속도 15% 증가
최대 생명력 +78
번개 저항 +39%`,
  },
  {
    label: '16. 희귀 장화 (35% 이속)',
    expectedCategory: 'boots',
    expectedSlot: 'boots',
    expectedModCount: 4,
    rawText: `아이템 종류: 장화
아이템 희귀도: 희귀
번개 발걸음
세케마 샌들
--------
아이템 레벨: 82
--------
이동 속도 35% 증가 (분열)
최대 생명력 +88
화염 저항 +36%
카오스 저항 +21%`,
  },
  {
    label: '17. 희귀 목걸이 (스킬/정신력)',
    expectedCategory: 'amulet',
    expectedSlot: 'amulet',
    expectedModCount: 5,
    rawText: `아이템 종류: 목걸이
아이템 희귀도: 희귀
태양의 서약
태양 목걸이
--------
아이템 레벨: 82
--------
정신력 +15 (고정)
--------
모든 투사체 스킬 레벨 +3
정신력 +44
치명타 피해 보너스 +34%
모든 능력치 +28`,
  },
  {
    label: '18. 희귀 반지 1 (주문/마나)',
    expectedCategory: 'ring',
    expectedSlot: 'ring_1',
    expectedModCount: 5,
    rawText: `아이템 종류: 반지
아이템 희귀도: 희귀
폭풍 고리
사파이어 반지
--------
아이템 레벨: 81
--------
냉기 저항 +28% (고정)
--------
시전 속도 14% 증가
최대 마나 +112
마나 재생 속도 48% 증가
카오스 저항 +19%`,
  },
  {
    label: '19. 희귀 반지 2 (공격/흡수/타락)',
    expectedCategory: 'ring',
    expectedSlot: 'ring_1',
    expectedModCount: 4,
    rawText: `아이템 종류: 반지
아이템 희귀도: 희귀
피의 맹세
자수정 반지
--------
아이템 레벨: 82
--------
공격 시 물리 피해 11~22 추가
최대 생명력 +82
모든 원소 저항 +16%
공격 시 물리 피해의 4%를 마나로 흡수
--------
타락함`,
  },
  {
    label: '20. 희귀 허리띠 (생명력/힘/저항)',
    expectedCategory: 'belt',
    expectedSlot: 'belt',
    expectedModCount: 4,
    rawText: `아이템 종류: 허리띠
아이템 희귀도: 희귀
수호자의 띠
중량 허리띠
--------
아이템 레벨: 82
--------
최대 생명력 +115
힘 +42
화염 저항 +35%
플라스크 충전 획득 22% 증가`,
  },
];

it('reads the rarity value after the Korean rarity header', () => {
  for (const [value, expected] of [['희귀', 'Rare'], ['고유', 'Unique'], ['마법', 'Magic'], ['일반', 'Normal']]) {
    expect(parsePoe2ItemText(`아이템 종류: 반지\n아이템 희귀도: ${value}\n꿈의 조각\n사파이어 반지`)?.rarity).toBe(expected);
  }
});

it('uses the rolled values in an advanced game copy and exports its original English text', () => {
  const raw = [
    'Item Class: Sceptres', 'Rarity: Rare', 'Test Sceptre', 'Stoic Sceptre',
    '--------', 'Item Level: 84', '--------', 'Grants Skill: Level 19 Discipline', '--------',
    '{ Prefix Modifier — Spirit }', '72(50-75)% increased Spirit',
    '{ Suffix Modifier }', '+9(6-12) to all Attributes',
    'Allies in your Presence Regenerate 95.7(50-100) Life per second',
    'You can have any number of Companions of different types — Unscalable Value',
  ].join('\r\n');
  const expected = [
    '72% increased Spirit', '+9 to all Attributes', 'Allies in your Presence Regenerate 95.7 Life per second',
    'You can have any number of Companions of different types',
  ];
  const parsed = parsePoe2ItemText(raw)!;
  expect(parsed.mods.map(m => m.text).slice(1)).toEqual(expected);
  expect(parsed.mods.slice(1).map(m => m.numericValues)).toEqual([[72], [9], [95.7], []]);
  const gear = gearSlotFromPobItemText('weapon', raw);
  expect(gear.modLines.slice(1)).toEqual(expected);
  expect(buildPobItemText(gear)).toBe(raw);
});

it('imports the two implicits from an advanced Darkness Enthroned copy', () => {
  // PoB2 dcfa74d, spec/System/TestItemParse_spec.lua, helmet-augment clipboard fixture.
  const raw = readFileSync('tests/fixtures/pob2/darkness-enthroned-advanced.txt', 'utf8').trimEnd();
  const expected = ['Flasks gain 0.17 charges per Second', 'Has 1 Charm Slot'];
  const appraisal = parsePoe2ItemText(raw)!;
  const pob = parsePobItemText(raw);
  expect(appraisal.mods.filter(m => m.kind === 'implicit').map(m => m.text)).toEqual(expected);
  expect(pob.implicitLines).toEqual(expected);
  expect(appraisal.mods.map(m => m.text)).not.toContainEqual(expect.stringMatching(/^\{/));
  expect(pob.modLines).not.toContainEqual(expect.stringMatching(/^\{/));
  expect(pob.explicitLines).toContain('61% increased effect of Socketed Augment Items');
  expect(buildPobItemText(gearSlotFromPobItemText('belt', raw))).toBe(raw);
});

it('keeps modifier origins across multiple lines and clears them at the next header or divider', () => {
  const raw = [
    'Item Class: Rings', 'Rarity: Rare', 'Test Ring', 'Gold Ring', '--------',
    '{ Fractured Suffix Modifier "of the Fox" }', '+7(5-9) to Dexterity', '+3 to Dexterity (fractured)',
    '{ Desecrated Prefix Modifier "Frigid" (Tier: 6) - Damage }', 'Adds 8(7-8) to 13(12-14) Cold damage to Attacks',
    '{ 고정 속성 }', '+4 to maximum Life', '--------', '+5 to Intelligence',
  ].join('\n');
  const appraisal = parsePoe2ItemText(raw)!;
  expect(appraisal.mods.map(m => [m.kind, m.text])).toEqual([
    ['fractured', '+7 to Dexterity'], ['fractured', '+3 to Dexterity'],
    ['explicit', 'Adds 8 to 13 Cold damage to Attacks'], ['implicit', '+4 to maximum Life'],
    ['explicit', '+5 to Intelligence'],
  ]);
  expect(parsePobItemText(raw).implicitLines).toEqual(['+4 to maximum Life']);
});

it('reads signed and decimal rolls in Korean copies and preserves editable PoB ranges', () => {
  const raw = '아이템 종류: 반지\n아이템 희귀도: 희귀\n시험용 반지\n황금 반지\n--------\n아이템 레벨: 84\n--------\n냉기 저항 -12(-15~-10)%\n초당 생명력 19.5(10.5~20.5) 재생';
  expect(parsePoe2ItemText(raw)?.mods.map(m => m.text)).toEqual(['냉기 저항 -12%', '초당 생명력 19.5 재생']);
  const buildText = 'Rarity: RARE\nTest Ring\nGold Ring\nImplicits: 0\n{range:0.75}+(4-12) to Intelligence';
  expect(parsePobItemText(buildText).modLines).toEqual(['+10 to Intelligence']);
});

it.each([
  ['Item Class: Traps\nRarity: Normal\nBrazier Trap', 'Physical Damage: 14.3-24.05\nFire Damage: 7.7-12.95\nAttacks per Second: 1.65'],
  ['아이템 종류: 덫\n아이템 희귀도: 일반\n화로 덫', '물리 피해: 14.3~24.05\n화염 피해: 7.7~12.95\n초당 공격 횟수: 1.65'],
])('imports the displayed Brazier Trap damage from %s', (header, properties) => {
  const text = [header, properties].join('\n--------\n');
  const parsed = parsePoe2ItemText(text)!;
  expect(parsed).toMatchObject({ category: 'trap', physDps: 32, eleDps: 17, totalDps: 49, mods: [] });
  expect(createGearSlotFromPastedItem('weapon', text, parsed)).toMatchObject({
    itemClass: 'TrapTool', physMin: 14.3, physMax: 24.05, eleMin: 7.7, eleMax: 12.95, attacksPerSec: 1.65,
  });
});

it.each([
  ['Cold Damage: 1.5–3.5\nLightning Damage: 2.25–5.25', 3.75, 8.75],
  ['Fire Damage: 1-2\nElemental Damage: 1-2, 3.5-4.5\nCold Damage: 3.5-4.5', 4.5, 6.5],
])('reads elemental properties once, keeping chaos separate', (properties, eleMin, eleMax) => {
  const text = `Item Class: Bows\nRarity: Normal\nCrude Bow\n--------\n${properties}\nChaos Damage: 3-6\nAttacks per Second: 2`;
  const parsed = parsePoe2ItemText(text)!;
  expect(createGearSlotFromPastedItem('weapon', text, parsed)).toMatchObject({ eleMin, eleMax });
  expect(parsed.eleDps).toBe(Math.round(eleMin + eleMax));
});

describe('Kakao Korean PoE 2 item corpus (20 slots/classes)', () => {
  it('parses all 20 realistic Korean items, detects category & gear slot, and translates every mod line to PoB2 English', () => {
    expect(KOREAN_ITEM_CORPUS).toHaveLength(20);
    for (const tc of KOREAN_ITEM_CORPUS) {
      const parsed = parsePoe2ItemText(tc.rawText);
      expect(parsed, tc.label).not.toBeNull();
      expect(parsed!.category, tc.label).toBe(tc.expectedCategory);
      expect(guessGearSlotFromItemText(tc.rawText), tc.label).toBe(tc.expectedSlot);
      expect(parsed!.mods.length, tc.label).toBe(tc.expectedModCount);

      for (const mod of parsed!.mods) {
        const res = translateModLineToPob(mod.text);
        expect(res.translated, `${tc.label} :: "${mod.text}"`).toBe(true);
      }
    }
  });

  it('does not mis-map increased resistance as flat or percent life recovery as recovery rate', () => {
    expect(translateModLineToPob('모든 원소 저항 10% 증가').translated).toBe(false);
    expect(translateModLineToPob('최대 생명력 5% 회복').translated).toBe(false);
    expect(translateModLineToPob('생명력 회복 속도 15% 증가')).toEqual({
      text: '15% increased Life Recovery rate',
      translated: true,
    });
  });
});

describe('buildUrlImport URL normalization & safety', () => {
  it('normalizes valid pobb.in links to canonical /raw HTTPS endpoints', () => {
    expect(normalizePobbInRawUrl('https://pobb.in/eQVFNoqVZrza')).toBe('https://pobb.in/eQVFNoqVZrza/raw');
    expect(normalizePobbInRawUrl('https://pobb.in/eQVFNoqVZrza/')).toBe('https://pobb.in/eQVFNoqVZrza/raw');
    expect(normalizePobbInRawUrl('https://pobb.in/eQVFNoqVZrza/raw')).toBe('https://pobb.in/eQVFNoqVZrza/raw');
    expect(normalizePobbInRawUrl('pobb.in/u/Subtractem/abc_123')).toBe('https://pobb.in/u/Subtractem/abc_123/raw');
    expect(normalizePobbInRawUrl('https://pobb.in/u/exile-1/build_2/raw')).toBe('https://pobb.in/u/exile-1/build_2/raw');
  });

  it('rejects unsafe, spoofed, or non-pobb.in URLs', () => {
    expect(normalizePobbInRawUrl('https://pobb.in.evil.com/abc/raw')).toBeNull();
    expect(normalizePobbInRawUrl('https://pobb.in/abc?token=1')).toBeNull();
    expect(normalizePobbInRawUrl('https://pobb.in/abc#hash')).toBeNull();
    expect(normalizePobbInRawUrl('https://pobb.in/../etc/raw')).toBeNull();
    expect(normalizePobbInRawUrl('WLP2:eyJ0ZXN0IjoxfQ==')).toBeNull();
  });

  it('parses Wraeclast Ledger short share links (/b/<id>)', () => {
    expect(parsePublicShareUrl('https://ledger.example.com/b/AbCd1234')).toEqual({
      origin: 'https://ledger.example.com',
      shareId: 'AbCd1234',
    });
    expect(parsePublicShareUrl('/b/AbCd1234', 'https://ledger.example.com/')).toEqual({
      origin: 'https://ledger.example.com',
      shareId: 'AbCd1234',
    });
    expect(parsePublicShareUrl('https://ledger.example.com/b/../evil')).toBeNull();
  });
});
