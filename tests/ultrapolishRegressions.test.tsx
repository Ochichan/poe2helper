import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CraftValueLadderCard } from '../src/components/CraftValueLadderCard';
import {
  getSavedOnboardingTopic,
  ONBOARDING_STATE_KEY,
} from '../src/components/onboardingGuides';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { adviseRegexForBuild } from '../src/engine/buildRegexAdvisor';
import {
  buildGuidedCraftPlan,
  computeCraftSpecCeiling,
  inspectCraftGuideItem,
  type ValueLadderStage,
} from '../src/engine/craftGuideEngine';
import {
  loadCraftOverlayMarketSnapshot,
  saveCraftOverlayMarketSnapshot,
} from '../src/services/craftOverlaySync';
import { localizeCraftCurrencyKo } from '../src/services/craftPrices';
import {
  DEFAULT_APP_SHORTCUT_CONFIG,
  matchFocusShortcutAction,
} from '../src/services/appShortcutManager';
import { DEFAULT_CRAFT_OVERLAY_STATUS, type CraftOverlayStatus } from '../src/services/nativeBridge';
import { mergeReleaseCraftDb } from '../src/services/pob2DataLoader';
import type { TradeStatDictionaryPayload } from '../src/services/tradeStatDictionary';
import type { AppStore } from '../src/store/useAppStore';
import type { CraftDb, ReleaseCraftDb } from '../src/types/craftDb';
import type { PobOutputs } from '../src/types/pobPrecise';
import { CraftOverlayView } from '../src/views/CraftOverlayView';
import { fmtSigned } from '../src/views/build/pobFormat';

const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const DB: CraftDb = mergeReleaseCraftDb(
  readJson<CraftDb>('public/data/poe2-craft-db.json'),
  readJson<ReleaseCraftDb>('public/data/poe2-release-craft-db.json'),
  readJson<TradeStatDictionaryPayload>('public/data/poe2-kakao-stats-ko-current.json'),
);

function withMockWindowStorage(fn: (bag: Map<string, string>) => void): void {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prevWindow = (globalThis as { window?: unknown }).window;
  const bag = new Map<string, string>();
  const storage = {
    getItem: (k: string) => bag.get(k) ?? null,
    setItem: (k: string, v: string) => {
      bag.set(k, v);
    },
    removeItem: (k: string) => {
      bag.delete(k);
    },
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: storage,
      dispatchEvent: () => true,
    },
  });
  try {
    fn(bag);
  } finally {
    if (hadWindow) {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: prevWindow,
      });
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
}

function makeStubStore(overrides?: Partial<AppStore>): AppStore {
  return {
    isDesktop: true,
    selectedLeague: 'Conquerors of Wraeclast',
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: 'test',
      updatedAt: '2026-12-25T00:00:00Z',
      isLive: true,
      items: [
        {
          id: 'divine',
          nameKo: '신성한 오브',
          nameEn: 'Divine Orb',
          priceEx: 112,
          change24h: 0,
          volumeLevel: '높음',
          trend: [112],
          category: 'currency',
        },
      ],
    },
    craftExchange: null,
    pob2State: createAppStartupPob2State(),
    pob2Bundle: null,
    pobPrecise: undefined,
    pushToast: () => {},
    sendAiMessage: async () => {},
    ...overrides,
  } as unknown as AppStore;
}

describe('Pre-release ultrapolish regression suite', () => {
  it('treats Unique items as non-craftable in CraftGuideEngine with zero affix slots and dedicated guidance', () => {
    const uniqueText = `Item Class: Bows
Rarity: Unique
Widowhail
Crude Bow
--------
Item Level: 80
--------
238% increased bonuses gained from Equipped Quiver`;

    const inspected = inspectCraftGuideItem(DB, { rawText: uniqueText });
    expect(inspected.rarity).toBe('Unique');
    expect(inspected.currentMaxPerSide).toBe(0);
    expect(inspected.openPrefixes).toBe(0);
    expect(inspected.openSuffixes).toBe(0);

    const plan = buildGuidedCraftPlan(DB, inspected, [], {
      'exalted orb': 1,
      'divine orb': 110,
    });
    expect(plan.headlineKo).toContain('고유(유니크) 아이템');
    expect(plan.steps).toHaveLength(2);
    expect(plan.steps[1].titleKo).toContain('일반 화폐 제작 불가');
    expect(plan.steps[1].materials.some((m) => m.nameEn === 'Divine Orb')).toBe(true);
  });

  it('uses actual qualityCeiling rather than hardcoded 20% in computeCraftSpecCeiling headline', () => {
    const bow = DB.bases.find((b) => b.nameEn === 'Dualstring Bow') ?? DB.bases[0];
    const inspected = inspectCraftGuideItem(DB, {
      baseId: bow.id,
      ilvl: 84,
      quality: 26,
    });
    const ceiling = computeCraftSpecCeiling(DB, inspected, []);
    expect(ceiling.qualityCeiling).toBe(26);
    expect(ceiling.headlineKo).toContain('품질 26% 기준');
    expect(ceiling.headlineKo).not.toContain('품질 20% 기준');
  });

  it('localizes Trade2 currency slugs and craft orb/omen keys cleanly into Korean', () => {
    expect(localizeCraftCurrencyKo('exalted')).toBe('엑잘');
    expect(localizeCraftCurrencyKo('exalted orb')).toBe('엑잘티드 오브');
    expect(localizeCraftCurrencyKo('divine')).toBe('디바인');
    expect(localizeCraftCurrencyKo('divine orb')).toBe('신성한 오브');
    expect(localizeCraftCurrencyKo('chaos')).toBe('카오스');
    expect(localizeCraftCurrencyKo('orb of annulment')).toBe('소멸의 오브');
    expect(localizeCraftCurrencyKo('omen of whittling')).toBe('깎아내기의 징조');
    expect(localizeCraftCurrencyKo('  exalted  ')).toBe('엑잘');
  });

  it('roundtrips craftExchange inside craft overlay market snapshot', () => {
    withMockWindowStorage(() => {
      const sampleExchange = {
        epoch: 1700000000,
        league: 'Conquerors of Wraeclast',
        fetchedAt: '2026-12-25T00:00:00Z',
        source: 'test',
        pairs: {
          'divine|exalted': {
            pair: 'divine|exalted',
            left: 'divine',
            right: 'exalted',
            rate: 118,
            volume: 200,
            confidence: 'high',
          },
        },
      };
      saveCraftOverlayMarketSnapshot(
        'Conquerors of Wraeclast',
        makeStubStore().marketRates,
        sampleExchange as unknown as NonNullable<AppStore['craftExchange']>,
      );
      const loaded = loadCraftOverlayMarketSnapshot();
      expect(loaded?.craftExchange).toEqual(sampleExchange);
    });
  });

  it('hides global shortcut footer and renders alert banner when shortcut registration fails in CraftOverlayView', () => {
    const brokenShortcutStatus: CraftOverlayStatus = {
      ...DEFAULT_CRAFT_OVERLAY_STATUS,
      open: true,
      visible: true,
      clickThrough: true,
      globalShortcutsEnabled: true,
      toggleShortcut: 'Alt+Shift+G',
      clickThroughShortcut: 'Alt+Shift+X',
      shortcutError: 'Alt+Shift+X 단축키가 다른 앱과 충돌합니다.',
      platform: 'windows',
    };
    const html = renderToStaticMarkup(<CraftOverlayView initialDb={DB} initialStatus={brokenShortcutStatus} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('단축키가 다른 앱과 충돌합니다.');
    expect(html).toContain('메인 창 우상단 [클릭 통과 해제] 버튼');
    // Shortcut footer should NOT claim Alt+Shift+G is actively listening when shortcutError is set.
    expect(html).not.toContain('토글 <kbd>Alt+Shift+G</kbd>');
  });

  it('disables live lookup on unmapped CraftValueLadderCard stages and keeps external Trade button on Desktop', () => {
    const emptyQuery = { query: { status: { option: 'securable' as const } }, sort: { price: 'asc' as const } };
    const unmappedStage: ValueLadderStage = {
      id: 'stage-target-1',
      stageIndex: 0,
      titleKo: '목표 1: 매핑 불가 옵션',
      subtitleKo: '거래소 필터 ID 없음',
      mods: [DB.mods[0]],
      mappedFilterCount: 0,
      unmappedModCount: 1,
      cappedModCount: 0,
      isPartialFilter: true,
      queryKakao: emptyQuery,
      queryGlobal: emptyQuery,
    };

    const html = renderToStaticMarkup(
      <CraftValueLadderCard
        store={makeStubStore({ isDesktop: true })}
        stages={[unmappedStage]}
        expectedCostEx={120}
        p90CostEx={250}
        securableOnly
        onChangeSecurableOnly={() => {}}
      />,
    );
    expect(html).toContain('거래소 열기');
    expect(html).toContain('공식 거래소 스탯 ID가 없어');
    expect(html).toContain('disabled=""');
  });

  it('includes focus_craft_guide shortcut off by default and matches Alt+Shift+R when enabled', () => {
    expect(DEFAULT_APP_SHORTCUT_CONFIG.enabled).toBe(false);
    expect(DEFAULT_APP_SHORTCUT_CONFIG.bindings.focus_craft_guide).toBe('Alt+Shift+R');

    const evt = {
      altKey: true,
      shiftKey: true,
      ctrlKey: false,
      metaKey: false,
      key: 'R',
      code: 'KeyR',
    } as KeyboardEvent;

    expect(matchFocusShortcutAction(DEFAULT_APP_SHORTCUT_CONFIG, evt)).toBeNull();
    expect(
      matchFocusShortcutAction(
        {
          ...DEFAULT_APP_SHORTCUT_CONFIG,
          enabled: true,
        },
        evt,
      ),
    ).toBe('focus_craft_guide');
  });

  it('clears saved onboarding topic once onboarding status is completed', () => {
    withMockWindowStorage((bag) => {
      bag.set(ONBOARDING_STATE_KEY, JSON.stringify({ status: 'in-progress', topic: 'item' }));
      expect(getSavedOnboardingTopic()).toBe('item');

      bag.set(ONBOARDING_STATE_KEY, JSON.stringify({ status: 'completed', topic: 'item' }));
      expect(getSavedOnboardingTopic()).toBeNull();
    });
  });

  it('uses uncapped overcap resistances and active weapon set in adviseRegexForBuild', () => {
    const baseState = createAppStartupPob2State();
    const state = {
      ...baseState,
      activeWeaponSet: 2 as const,
      skills: [],
      gear: {
        ...baseState.gear,
        weapon: {
          ...baseState.gear.weapon,
          baseType: 'Attuned Wand',
          nameKo: '마법봉',
          rawText: 'Rarity: Rare\nAttuned Wand\n+4 to Level of all Spell Skills',
        },
      },
      weaponSet2: {
        weapon: {
          ...baseState.gear.weapon,
          baseType: 'Dualstring Bow',
          nameKo: '이중현 활',
          rawText: 'Rarity: Rare\nDualstring Bow\n150% increased Physical Damage',
        },
        offhand: baseState.gear.offhand,
      },
    };

    const overcappedOutputs = {
      player: {
        Life: 2800,
        EnergyShield: 200,
        Armour: 800,
        Evasion: 6000,
        FireResist: 75,
        FireResistOverCap: 30,
        ColdResist: 75,
        ColdResistOverCap: 25,
        LightningResist: 75,
        LightningResistOverCap: 25,
        ChaosResist: 40,
      },
    } as unknown as PobOutputs;

    const waystoneAdvice = adviseRegexForBuild({
      mode: 'waystone',
      state,
      preciseOutputs: overcappedOutputs,
    });
    // Effective uncapped resistance is >= 100%, so Elemental Weakness should NOT be falsely flagged.
    expect(waystoneAdvice.recommendedIds).not.toContain('ws-eleweak');

    const vendorAdvice = adviseRegexForBuild({
      mode: 'vendor',
      state,
      preciseOutputs: overcappedOutputs,
    });
    expect(vendorAdvice.recommendedIds).toContain('vd-bow');
    expect(vendorAdvice.recommendedIds).not.toContain('vd-wand-staff');
  });

  it('guards NaN and Infinity cleanly in fmtSigned', () => {
    expect(fmtSigned(Number.NaN)).toBe('—');
    expect(fmtSigned(Number.POSITIVE_INFINITY)).toBe('—');
    expect(fmtSigned(Number.NEGATIVE_INFINITY)).toBe('—');
    expect(fmtSigned(12.34)).toBe('+12.3');
    expect(fmtSigned(-4.56)).toBe('−4.6');
  });
});
