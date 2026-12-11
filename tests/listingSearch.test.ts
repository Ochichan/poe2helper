import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { applyProposalOperationsToClone } from '../src/ai/proposalEngine';
import {
  listingAnointNodeId,
  listingEquipText,
  prepareListingQuotes,
  searchListings,
  validateListing,
  type ListingCandidate,
  type ListingMetrics,
} from '../src/engine/listingSearch';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import { emptyGearSlot, gearSlotFromPobItemText } from '../src/engine/pobItemText';
import * as pob2DataLoader from '../src/services/pob2DataLoader';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { CraftDb } from '../src/types/craftDb';
import type { GearSlotId, Pob2BuildState } from '../src/types/pob2';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};
const craftDb: CraftDb = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-craft-db.json'), 'utf8'));

const base = (): Pob2BuildState => createAppStartupPob2State();

function rawItem(itemClass: string, name: string, baseType: string, mods: string[] = []): string {
  return [
    `Item Class: ${itemClass}`,
    'Rarity: RARE',
    name,
    baseType,
    'Item Level: 82',
    'Implicits: 0',
    ...mods,
  ].join('\n');
}

function listing(
  id: string,
  slotId: GearSlotId,
  rawText: string,
  priceEx = 1,
  league = 'Standard',
): ListingCandidate {
  return { id, league, slotId, rawText, priceEx, observedAt: '2026-12-11T00:00:00.000Z' };
}

function metrics(state: Pob2BuildState): ListingMetrics {
  const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state);
  return {
    dps: report.effectiveDps,
    ehp: report.overallEhp,
    eleResPct: Math.min(report.fireResPct, report.coldResPct, report.lightningResPct),
  };
}

describe('offline listing combination search', () => {
  it('matches an independent exhaustive mask search for a small product', async () => {
    const candidates = [
      listing('helmet-life', 'helmet', rawItem('Helmets', 'Vigil Crown', 'Imperial Greathelm', ['+120 to maximum Life']), 0.1),
      listing('gloves-speed', 'gloves', rawItem('Gloves', 'Fleet Grasp', 'Massive Mitts', ['20% increased Attack Speed']), 0.2),
    ];
    const state = base();
    const actual = await searchListings(bundle, state, candidates, { budgetEx: 0.3, objective: 'balanced' });

    const brute: ListingMetrics[] = [];
    for (let mask = 0; mask < 4; mask++) {
      const operations = candidates
        .filter((_, index) => (mask & (1 << index)) !== 0)
        .map((candidate) => ({
          kind: 'equip_pob_item' as const,
          slotId: candidate.slotId,
          rawText: candidate.rawText,
        }));
      brute.push(metrics(applyProposalOperationsToClone(bundle, state, operations).nextState));
    }

    expect(actual.complete).toBe(true);
    expect(actual.evaluated).toBe(4);
    expect(actual.top.map((row) => row.metrics).sort(byMetric)).toEqual(brute.sort(byMetric));
    expect(actual.top.some((row) => row.picks.length === 2 && row.costEx === 0.3)).toBe(true);
  });

  it('assigns ring listings to either ring without ever equipping the same listing twice', async () => {
    const rings = [
      listing('ring-a', 'ring_1', rawItem('Rings', 'Ember Circle', 'Ruby Ring', ['+40% to Fire Resistance'])),
      listing('ring-b', 'ring_2', rawItem('Rings', 'Frost Circle', 'Sapphire Ring', ['+40% to Cold Resistance'])),
    ];
    const result = await searchListings(bundle, base(), rings, { budgetEx: 2, objective: 'balanced' });

    expect(result.complete).toBe(true);
    expect(result.evaluated).toBe(7); // 3x3 assignments minus two duplicate-ID self-pairs.
    expect(result.top.some((row) => row.picks.length === 2)).toBe(true);
    for (const row of result.top) {
      expect(new Set(row.picks.map((pick) => pick.listingId)).size).toBe(row.picks.length);
    }
  });

  it('keeps the offline floor strict while exposing affordable near-misses for precise verification', async () => {
    const candidate = listing(
      'verify-me',
      'helmet',
      rawItem('Helmets', 'Verification Crown', 'Imperial Greathelm', ['+120 to maximum Life']),
    );
    const result = await searchListings(bundle, base(), [candidate], {
      budgetEx: 1,
      objective: 'ehp',
      minEleResPct: 1_000,
    });

    expect(result.top).toEqual([]);
    expect(result.precisionShortlist).toHaveLength(2);
    expect(result.precisionShortlist.some((row) => row.picks[0]?.listingId === 'verify-me')).toBe(true);
  });

  it('uses the weakest elemental resistance rather than the displayed average for its floor', async () => {
    const state = base();
    state.gear = { ...state.gear, ring_1: { ...state.gear.ring_1, modLines: ['+120% to Fire Resistance'] } };
    const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state);
    const weakest = Math.min(report.fireResPct, report.coldResPct, report.lightningResPct);
    expect(report.eleResPct).toBeGreaterThan(weakest);

    const result = await searchListings(bundle, state, [], {
      budgetEx: 0,
      objective: 'balanced',
      minEleResPct: weakest + 1,
    });
    expect(result.baseline.eleResPct).toBe(weakest);
    expect(result.top).toEqual([]);
  });

  it('normalizes supported Korean listings and rejects unsupported or mismatched input explicitly', () => {
    const korean = listing(
      'ko-ring',
      'ring_1',
      `아이템 종류: 반지
아이템 희귀도: 희귀
폭풍 고리
사파이어 반지
--------
아이템 레벨: 81
--------
냉기 저항 +28% (고정)
--------
시전 속도 14% 증가
최대 마나 +112`,
    );
    expect(() => validateListing(korean)).not.toThrow();
    const normalized = listingEquipText(korean);
    expect(normalized).toContain('Item Class: Rings');
    expect(normalized).toContain('Sapphire Ring');
    expect(normalized).toContain('+28% to Cold Resistance');
    expect(normalized).not.toMatch(/[가-힣]/);

    expect(() => validateListing({ ...korean, rawText: korean.rawText.replace('희귀', '마법') })).toThrow(/희귀 또는 고유/);
    expect(() => validateListing({ ...korean, slotId: 'boots' })).toThrow(/호환되지/);
    expect(() => listingEquipText({ ...korean, rawText: `${korean.rawText}\n해석 불가능한 옵션 777` })).toThrow(
      /정확히 변환할 수 없습니다/,
    );
  });

  it('loads the packaged craft dictionary only when lightweight normalization needs broader coverage', async () => {
    const loader = vi.spyOn(pob2DataLoader, 'loadCraftDb').mockResolvedValue(craftDb);
    try {
      const english = listing('english', 'helmet', rawItem('Helmets', 'Plain Crown', 'Imperial Greathelm'));
      const alreadyCanonical = await prepareListingQuotes([english]);
      expect(alreadyCanonical.listings).toEqual([english]);
      expect(alreadyCanonical.excluded).toEqual([]);
      expect(loader).not.toHaveBeenCalled();

      const broadRare = listing(
        'broad-rare',
        'weapon',
        `아이템 종류: 마법봉
아이템 희귀도: 희귀
징표술사의 지팡이
조율된 마법봉
--------
아이템 레벨: 82
--------
징표 스킬의 시전 속도 25% 증가`,
      );
      const broadUnique = listing(
        'broad-unique',
        'weapon',
        `아이템 종류: 마법봉
아이템 희귀도: 고유
생명의 가지
조율된 마법봉
--------
아이템 레벨: 20
--------
최대 마나 +15`,
      );
      const unsupported = listing(
        'unsupported',
        'weapon',
        broadRare.rawText.replace('징표 스킬의 시전 속도 25% 증가', '사전에 없는 완전히 새로운 효과 777%'),
      );
      const prepared = await prepareListingQuotes([broadRare, unsupported, broadUnique]);

      expect(loader).toHaveBeenCalledTimes(1);
      expect(prepared.listings.map((item) => item.id)).toEqual(['broad-rare', 'broad-unique']);
      expect(prepared.listings[0].rawText).toContain('Attuned Wand');
      expect(prepared.listings[0].rawText).toContain('Mark Skills have 25% increased Use Speed');
      expect(prepared.listings[1].rawText).toContain('Lifesprig');
      expect(prepared.listings[1].rawText).toContain('+15 to maximum Mana');
      expect(prepared.excluded).toEqual([
        { id: 'unsupported', reason: expect.stringContaining('정확히 변환할 수 없습니다') },
      ]);
    } finally {
      loader.mockRestore();
    }
  });

  it.each([
    ['14.3~24.05', '7.7~12.95'],
    ['14.3(12~16)~24.05(22~26)', '7.7(6~9)~12.95(11~13)'],
  ])('preserves Korean trap ranges %s and %s in English listing text', async (physical, fire) => {
    const release = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-release-craft-db.json'), 'utf8'));
    const loader = vi.spyOn(pob2DataLoader, 'loadCraftDb').mockResolvedValue(pob2DataLoader.mergeReleaseCraftDb(craftDb, release));
    try {
      const raw = `아이템 종류: 덫\n아이템 희귀도: 희귀\n시험용 덫\n화로 덫\n--------\n물리 피해: ${physical}\n화염 피해: ${fire}\n초당 공격 횟수: 1.65`;
      const result = await prepareListingQuotes([listing('brazier', 'weapon', raw)]);
      expect(result.excluded).toEqual([]);
      const text = result.listings[0].rawText;
      expect(text).toContain('Brazier Trap');
      expect(text).toContain('Fire Damage: 7.7-12.95');
      expect(gearSlotFromPobItemText('weapon', text)).toMatchObject({
        itemClass: 'TrapTool', physMin: 14.3, physMax: 24.05, eleMin: 7.7, eleMax: 12.95,
      });
    } finally {
      loader.mockRestore();
    }
  });

  it('excludes duplicate physical quote IDs instead of allowing the same item in both hands', async () => {
    const quote = listing('same-quote', 'weapon', rawItem('Wands', 'Only Wand', 'Attuned Wand'));
    const result = await prepareListingQuotes([quote, { ...quote, slotId: 'offhand' }]);
    expect(result.listings).toEqual([quote]);
    expect(result.excluded).toEqual([{ id: 'same-quote', reason: '중복된 매물 ID입니다: same-quote' }]);
  });

  it('uses actual equipped bases for weapon pairing: default wand+focus works, staff+focus is suppressed', async () => {
    const wand = listing('wand', 'weapon', rawItem('Wands', 'Bright Wand', 'Attuned Wand', ['80% increased Spell Damage']));
    const wandResult = await searchListings(bundle, base(), [wand], { budgetEx: 1, objective: 'dps' });
    expect(wandResult.evaluated).toBe(2);
    expect(wandResult.top.some((row) => row.picks.some((pick) => pick.listingId === 'wand'))).toBe(true);

    const staff = listing('staff', 'weapon', rawItem('Staves', 'Bright Staff', 'Volcanic Staff', ['80% increased Spell Damage']));
    const staffResult = await searchListings(bundle, base(), [staff], { budgetEx: 1, objective: 'dps' });
    expect(staffResult.evaluated).toBe(1);
    expect(staffResult.top.some((row) => row.picks.some((pick) => pick.listingId === 'staff'))).toBe(false);
  });

  it.each([
    ['claw', 'Claws', 'Razor Claw'],
    ['axe', 'One Hand Axes', 'Dull Hatchet'],
    ['sword', 'Two Hand Swords', 'Gothic Sword'],
    ['flail', 'Flails', 'Chain Flail'],
    ['talisman', 'Talismans', 'Ashbark Talisman'],
    ['trap', 'Trap Tools', 'Basic Trap Device'],
  ])('accepts pinned 1.0 %s listings instead of treating the item class as unknown', (_category, itemClass, baseType) => {
    const candidate = listing(`release-${_category}`, 'weapon', rawItem(itemClass, 'Release Rare', baseType));
    expect(() => validateListing(candidate)).not.toThrow();
    expect(listingEquipText(candidate)).toBe(candidate.rawText);
  });

  it('preserves Korean two-hand mace identity after canonicalization', async () => {
    const koreanMaul = listing(
      'korean-maul',
      'weapon',
      `아이템 종류: 양손 철퇴
아이템 희귀도: 희귀
용암 분쇄기
양손 철퇴
--------
아이템 레벨: 82
--------
물리 피해 155% 증가`,
    );
    const canonical = listingEquipText(koreanMaul);
    expect(canonical).toContain('Item Class: Two Hand Maces');
    expect(canonical).toContain('Ruination Maul');

    const normalized = { ...koreanMaul, rawText: canonical };
    const result = await searchListings(bundle, base(), [normalized], { budgetEx: 1, objective: 'dps' });
    expect(result.evaluated).toBe(1);
    expect(result.top.some((row) => row.picks.some((pick) => pick.listingId === normalized.id))).toBe(false);

    const koreanOneHand = listing(
      'korean-one-hand',
      'weapon',
      `아이템 종류: 한손 철퇴
아이템 희귀도: 희귀
작은 분쇄기
한손 철퇴 (Mace)
--------
아이템 레벨: 82
--------
물리 피해 100% 증가`,
    );
    const oneHandCanonical = listingEquipText(koreanOneHand);
    expect(oneHandCanonical).toContain('Item Class: One Hand Maces');
    const oneHandResult = await searchListings(
      bundle,
      base(),
      [{ ...koreanOneHand, rawText: oneHandCanonical }],
      { budgetEx: 1, objective: 'dps' },
    );
    expect(oneHandResult.evaluated).toBe(2);
  });

  it('uses pinned base handedness for persisted generic maces and ignores mixed-language display titles', async () => {
    const loader = vi.spyOn(pob2DataLoader, 'loadCraftDb').mockResolvedValue(craftDb);
    const shield = listing('new-shield', 'offhand', rawItem('Shields', 'Guard Wall', 'Omen Crest Shield'));
    try {
      const persisted = (baseType: string): Pob2BuildState => {
        const state = base();
        state.gear = {
          ...state.gear,
          weapon: {
            ...state.gear.weapon,
            nameKo: 'Two Hand 양손처럼 보이는 사용자 제목',
            baseType,
            runeSlotKeys: ['martial weapon', 'weapon'],
            rawText: undefined,
            rawTextKey: undefined,
          },
          offhand: emptyGearSlot('offhand', state.gear.offhand.runeSlotKeys),
        };
        return state;
      };

      const oneHand = await searchListings(bundle, persisted('Slim Mace'), [shield], { budgetEx: 1, objective: 'ehp' });
      expect(oneHand.evaluated).toBe(2);
      expect(oneHand.top.some((row) => row.picks.some((pick) => pick.listingId === shield.id))).toBe(true);

      const twoHand = await searchListings(bundle, persisted('대장간 대형 망치'), [shield], { budgetEx: 1, objective: 'ehp' });
      expect(twoHand.evaluated).toBe(1);
      expect(twoHand.top.some((row) => row.picks.some((pick) => pick.listingId === shield.id))).toBe(false);

      const genericTwoHandOffhand = listing(
        'generic-two-hand-offhand',
        'offhand',
        rawItem('Mace', 'Mislabelled Offhand', 'Aberrant Sledge'),
      );
      const offhandResult = await searchListings(bundle, base(), [genericTwoHandOffhand], { budgetEx: 1, objective: 'dps' });
      expect(offhandResult.evaluated).toBe(1);
      expect(offhandResult.top.some((row) => row.picks.some((pick) => pick.listingId === genericTwoHandOffhand.id))).toBe(false);

      const emptyMain = base();
      emptyMain.gear = {
        ...emptyMain.gear,
        weapon: emptyGearSlot('weapon', emptyMain.gear.weapon.runeSlotKeys),
        offhand: emptyGearSlot('offhand', emptyMain.gear.offhand.runeSlotKeys),
      };
      const shieldOnly = await searchListings(bundle, emptyMain, [shield], { budgetEx: 1, objective: 'ehp' });
      expect(shieldOnly.evaluated).toBe(2);
      expect(loader).toHaveBeenCalledTimes(3);
    } finally {
      loader.mockRestore();
    }
  });

  it('keeps spears one-handed according to every pinned Spear base', async () => {
    const spearBases = craftDb.bases.filter((item) => item.slot === 'Spear');
    expect(spearBases).toHaveLength(36);
    expect(spearBases.every((item) => item.tags.includes('one_hand_weapon') && !item.tags.includes('two_hand_weapon'))).toBe(true);

    const spear = listing('spear', 'weapon', rawItem('Spears', 'Hunting Point', 'Hunting Spear'));
    const shield = listing('spear-shield', 'offhand', rawItem('Shields', 'Guard Wall', 'Omen Crest Shield'));
    const result = await searchListings(bundle, base(), [spear, shield], { budgetEx: 2, objective: 'balanced' });
    expect(result.top.some((row) => row.picks.length === 2
      && row.picks.some((pick) => pick.listingId === spear.id)
      && row.picks.some((pick) => pick.listingId === shield.id))).toBe(true);
  });

  it('clears a replaced amulet anoint and resolves an explicit Allocates notable', async () => {
    const notable = Object.values(bundle.tree.nodes).find((node) => node.kind === 'notable' && !node.asc)!;
    const plain = listing('plain-amulet', 'amulet', rawItem('Amulets', 'Plain Star', 'Solar Amulet', ['+20 to all Attributes']));
    const allocatedRaw = rawItem('Amulets', 'Oiled Star', 'Solar Amulet', [`Allocates ${notable.name}`]);
    expect(listingAnointNodeId(allocatedRaw, bundle)).toBe(notable.id);
    expect(listingAnointNodeId(plain.rawText, bundle)).toBeNull();
    expect(() => listingAnointNodeId(allocatedRaw.replace(notable.name, 'Definitely Unknown Notable'), bundle)).toThrow(
      /찾을 수 없습니다/,
    );

    const state = { ...base(), anointedNodeId: notable.id };
    const result = await searchListings(bundle, state, [plain], { budgetEx: 1, objective: 'balanced' });
    const swapped = result.top.find((row) => row.picks.length === 1)!;
    const proposalState = applyProposalOperationsToClone(bundle, state, [
      { kind: 'equip_pob_item', slotId: 'amulet', rawText: plain.rawText },
    ]).nextState;
    proposalState.anointedNodeId = null;
    expect(swapped.metrics).toEqual(metrics(proposalState));
  });

  it('covers every single-slot substitution before a bounded whole-product sample', async () => {
    const slots: Array<[GearSlotId, string, string]> = [
      ['helmet', 'Helmets', 'Imperial Greathelm'],
      ['body_armour', 'Body Armours', 'Ornate Plate'],
      ['gloves', 'Gloves', 'Massive Mitts'],
      ['belt', 'Belts', 'Heavy Belt'],
    ];
    const candidates: ListingCandidate[] = [];
    for (const [slotId, itemClass, baseType] of slots) {
      for (let index = 0; index < 10; index++) {
        const isLastBelt = slotId === 'belt' && index === 9;
        candidates.push(
          listing(
            `${slotId}-${index}`,
            slotId,
            rawItem(itemClass, `${slotId} ${index}`, baseType, [isLastBelt ? '100000% increased Damage' : '+1 to maximum Life']),
            0,
            `isolated-${slotId}-${index}`,
          ),
        );
      }
    }

    const started = performance.now();
    const result = await searchListings(bundle, base(), candidates, { budgetEx: 0, objective: 'dps' });
    expect(result.complete).toBe(false); // 11^4 = 14,641 combinations, above the deterministic cap.
    expect(result.top[0].picks).toContainEqual({ listingId: 'belt-9', slotId: 'belt' });
    expect(result.evaluated).toBe(41); // baseline plus all 40 legal singles; mixed leagues reject multis.
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('honours cancellation before doing work', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(searchListings(bundle, base(), [], { budgetEx: 0, objective: 'balanced' }, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});

function byMetric(a: ListingMetrics, b: ListingMetrics): number {
  return a.dps - b.dps || a.ehp - b.ehp || a.eleResPct - b.eleResPct;
}
