import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ShopWeapon } from '../src/components/ShopWeapon';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { compareShopWeapons } from '../src/engine/shopWeapon';
import type { ListingCandidate } from '../src/engine/listingSearch';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import type { EquippedGearSlot, Pob2BuildState } from '../src/types/pob2';

const DATA = path.resolve(process.cwd(), 'public', 'data', 'pob2', '1_0');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-socketables.json'), 'utf8')),
};

function emptyOffhand(source: EquippedGearSlot): EquippedGearSlot {
  return { ...source, nameKo: '비움', baseType: '', itemClass: '', modLines: [], socketedIds: [] };
}

function cycloneOnSet2(): Pob2BuildState {
  const base = createInitialPob2State();
  const gear = structuredClone(base.gear);
  for (const item of Object.values(gear)) {
    item.modLines = [];
    item.socketedIds = [];
  }
  gear.offhand = emptyOffhand(gear.offhand);
  Object.assign(gear.weapon, {
    baseType: 'Bastard Sword', itemClass: 'Two Hand Sword',
    physMin: 1, physMax: 2, attacksPerSec: 1,
  });
  const activeWeapon: EquippedGearSlot = {
    ...gear.weapon,
    nameKo: '현재 세트 II 검',
    physMin: 100,
    physMax: 200,
    attacksPerSec: 1,
  };
  return {
    ...base,
    patchMode: '1.0',
    treeVersion: '1_0',
    classId: 'Duelist',
    ascendancyId: 'Knight',
    allocatedNodeIds: [],
    socketedJewels: {},
    gear,
    activeWeaponSet: 2,
    weaponSet2: { weapon: activeWeapon, offhand: emptyOffhand(gear.offhand) },
    weaponSet2Shared: { weapon: false, offhand: false },
    skills: [{
      id: 'cyclone',
      nameKo: '회오리바람',
      activeSkillId: 'CyclonePlayer',
      gemLevel: 20,
      quality: 0,
      linkSockets: 2,
      supportIds: [],
      enabled: true,
    }],
    activeSkillSetupId: 'cyclone',
  };
}

function weaponText({
  name = 'Measured Upgrade',
  itemClass = 'Two Hand Swords',
  base = 'Bastard Sword',
  physical = '200-400',
  aps = '1.00',
}: Partial<{ name: string; itemClass: string; base: string; physical: string; aps: string }> = {}): string {
  return [
    `Item Class: ${itemClass}`,
    'Rarity: Rare',
    name,
    base,
    '--------',
    `Physical Damage: ${physical}`,
    `Attacks per Second: ${aps}`,
    '--------',
    'Implicits: 0',
  ].join('\n');
}

function quote(
  id: string,
  rawText = weaponText(),
  overrides: Partial<ListingCandidate> = {},
): ListingCandidate {
  return {
    id,
    league: 'Conquerors of Wraeclast',
    slotId: 'weapon',
    rawText,
    priceEx: 25,
    observedAt: '2026-12-13T09:00:00.000Z',
    ...overrides,
  };
}

describe('AI shop main-hand comparison', () => {
  it('uses the real 1.0 runtime and the actual active weapon set for a same-scope before/after rate', async () => {
    const result = await compareShopWeapons({
      bundle,
      state: cycloneOnSet2(),
      listings: [quote('upgrade')],
      league: 'Conquerors of Wraeclast',
      budgetEx: 30,
    });

    expect(result).toMatchObject({
      dataVersion: '1_0',
      gameVersion: '1.0.1.2.2',
      activeWeaponSet: 2,
      baselineScope: 'verified_linked_primary_physical_rate',
      baselineRate: 356.4,
    });
    expect(result?.quotes[0]).toMatchObject({
      id: 'upgrade',
      name: 'Measured Upgrade',
      available: true,
      scope: 'verified_linked_primary_physical_rate',
      beforeRate: 356.4,
      afterRate: 712.8,
      deltaRate: 356.4,
      deltaPct: 100,
    });
  });

  it('uses only saved same-league main-hand quotes and keeps over-budget or invalid hand scopes explicit', async () => {
    const oneHand = quote('one-hand', weaponText({
      name: 'Unsupported One Hand', itemClass: 'One Hand Swords', base: 'Gothic Sword',
    }));
    const result = await compareShopWeapons({
      bundle,
      state: cycloneOnSet2(),
      listings: [
        oneHand,
        quote('over-budget', weaponText({ name: 'Too Expensive' }), { priceEx: 80 }),
        quote('other-league', weaponText({ name: 'Wrong League' }), { league: 'Standard' }),
        quote('offhand', weaponText({ name: 'Wrong Slot' }), { slotId: 'offhand' }),
      ],
      league: 'Conquerors of Wraeclast',
      budgetEx: 30,
    });

    expect(result?.quotes.map((entry) => entry.id)).toEqual(['one-hand', 'over-budget']);
    expect(result?.quotes[0]).toMatchObject({
      available: false,
      beforeRate: null,
      afterRate: null,
    });
    expect(result?.quotes[0].reason).toContain('skill requires both hands');
    expect(result?.quotes[1]).toMatchObject({
      available: false,
      reason: '예산 30 Ex를 초과합니다.',
    });
  });

  it('compares the verified support-free primary rate when linked supports are outside coverage', async () => {
    const state = cycloneOnSet2();
    state.skills = [{ ...state.skills[0], supportIds: ['SupportBrutalityPlayerTwo'] }];
    const result = await compareShopWeapons({
      bundle,
      state,
      listings: [quote('unlinked-upgrade')],
      league: 'Conquerors of Wraeclast',
      budgetEx: null,
    });

    expect(result).toMatchObject({
      baselineScope: 'verified_unlinked_primary_physical_rate',
      baselineRate: 356.4,
    });
    expect(result?.quotes[0]).toMatchObject({
      available: true,
      scope: 'verified_unlinked_primary_physical_rate',
      beforeRate: 356.4,
      afterRate: 712.8,
    });
  });

  it('fails closed when the baseline has no verified primary rate and never exposes raw or whole-build numbers', async () => {
    const state = cycloneOnSet2();
    state.skills = [{ ...state.skills[0], activeSkillId: 'LeapSlamPlayer', nameKo: '도약 강타' }];
    const result = await compareShopWeapons({
      bundle,
      state,
      listings: [quote('candidate')],
      league: 'Conquerors of Wraeclast',
      budgetEx: null,
    });

    expect(result?.baselineScope).toBeNull();
    expect(result?.baselineRate).toBeNull();
    expect(result?.baselineReason).toContain('verified weapon restrictions');
    expect(result?.quotes[0]).toMatchObject({
      available: false,
      scope: null,
      beforeRate: null,
      afterRate: null,
      deltaRate: null,
    });
  });

  it('returns no result for 0.5 state, mismatched runtime data, or no matching weapon quote', async () => {
    const state05 = { ...cycloneOnSet2(), patchMode: '0.5' as const, treeVersion: '0_5' };
    await expect(compareShopWeapons({
      bundle, state: state05, listings: [quote('candidate')], league: 'Conquerors of Wraeclast', budgetEx: null,
    })).resolves.toBeNull();

    const mismatched = { ...bundle, socketables: { ...bundle.socketables, version: '0_5' } };
    await expect(compareShopWeapons({
      bundle: mismatched, state: cycloneOnSet2(), listings: [quote('candidate')],
      league: 'Conquerors of Wraeclast', budgetEx: null,
    })).resolves.toBeNull();

    await expect(compareShopWeapons({
      bundle, state: cycloneOnSet2(), listings: [quote('other', undefined, { league: 'Standard' })],
      league: 'Conquerors of Wraeclast', budgetEx: null,
    })).resolves.toBeNull();
  });

  it('renders nothing outside 1.0 or without weapon quotes, and identifies the scoped 1.0 comparison otherwise', () => {
    const baseStore = {
      pob2Bundle: bundle,
      pob2State: cycloneOnSet2(),
      selectedLeague: 'Conquerors of Wraeclast',
      listingCandidates: [quote('candidate')],
    } as unknown as AppStore;

    expect(renderToStaticMarkup(<ShopWeapon store={{
      ...baseStore,
      pob2State: { ...baseStore.pob2State, patchMode: '0.5', treeVersion: '0_5' },
    }} budgetEx={30} />)).toBe('');
    expect(renderToStaticMarkup(<ShopWeapon store={{
      ...baseStore,
      listingCandidates: [quote('offhand', undefined, { slotId: 'offhand' })],
    }} budgetEx={30} />)).toBe('');

    const html = renderToStaticMarkup(<ShopWeapon store={baseStore} budgetEx={30} />);
    expect(html).toContain('AI 상점 · 주 무기 피해율 비교');
    expect(html).toContain('PoE 2 1.0 전용');
    expect(html).toContain('캐릭터 전체 피해나 방어 수치는 포함하지 않습니다.');
  });
});
