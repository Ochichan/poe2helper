import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createAppStartupPob2State, createInitialPob2State } from '../src/data/pob2Defaults';
import { comparePobPreciseOutputs } from '../src/engine/buildCompareEngine';
import { verifyListingShortlist, type FrozenPobBuildRunner } from '../src/engine/listingVerification';
import type { ListingBuild, ListingCandidate } from '../src/engine/listingSearch';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import {
  exportPob2XmlDetailed,
  parsePob2XmlDetailed,
  pob2VerificationBlockers,
} from '../src/engine/pob2XmlCodec';
import { setPob2Transport } from '../src/services/pob2Bridge';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import {
  isFatalPobLoadWarning,
  isNonFatalPobExportWarning,
  isPobEngineCompatible,
  resolveCalculationTrustTier,
  withPobBuildState,
} from '../src/store/usePobPrecise';
import type { Pob2BuildState } from '../src/types/pob2';
import type { PobOutputs, PobPreciseView } from '../src/types/pobPrecise';
import { BuildComparePanel } from '../src/views/BuildComparePanels';
import { BuildSkillsPanel } from '../src/views/BuildSkillsPanel';
import { CalculationCoverageNotice } from '../src/views/build/CalculationCoverageNotice';
import { PobStatBar } from '../src/views/build/PobStatBar';

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const bundle05: LoadedPob2Bundle = {
  tree: readJson('public/data/poe2-tree.json'),
  gems: readJson('public/data/poe2-gems.json'),
  socketables: readJson('public/data/poe2-socketables.json'),
};
const bundle10: LoadedPob2Bundle = {
  tree: readJson('public/data/pob2/1_0/poe2-tree.json'),
  gems: readJson('public/data/pob2/1_0/poe2-gems.json'),
  socketables: readJson('public/data/pob2/1_0/poe2-socketables.json'),
};

function makePobOutputs(patch: Partial<PobOutputs> = {}, playerPatch: Record<string, number> = {}): PobOutputs {
  return {
    player: {
      CombinedDPS: 18500,
      TotalDPS: 18500,
      FullDPS: 24200,
      AverageDamage: 4200,
      CritChance: 32.5,
      Speed: 4.4,
      Life: 3200,
      EnergyShield: 1450,
      Mana: 980,
      Spirit: 160,
      SpiritUnreserved: 40,
      Armour: 4800,
      Evasion: 6200,
      FireResist: 75,
      ColdResist: 76,
      LightningResist: 75,
      ChaosResist: 38,
      TotalEHP: 42000,
      PhysicalMaximumHitTaken: 12000,
      FireMaximumHitTaken: 35000,
      ColdMaximumHitTaken: 36000,
      LightningMaximumHitTaken: 35500,
      ChaosMaximumHitTaken: 16000,
      EffectiveMovementSpeedMod: 1.25,
      Str: 150,
      Dex: 180,
      Int: 120,
      ReqStr: 100,
      ReqDex: 110,
      ReqInt: 90,
      ...playerPatch,
    },
    minion: null,
    mainSkill: { socketGroup: 1, name: 'Spark', isMinion: false },
    socketGroups: [
      {
        index: 1,
        label: 'Main',
        slot: null,
        enabled: true,
        includeInFullDPS: true,
        count: 3,
        set1: true,
        set2: true,
        set3: false,
        mainActiveSkill: 1,
        part: 2,
        parts: [
          { index: 1, name: 'Initial Hit' },
          { index: 2, name: 'Projectile Nova' },
        ],
        statSet: 1,
        statSets: [
          { index: 1, label: 'All Projectiles' },
          { index: 2, label: 'Single Target' },
        ],
        displaySkillName: 'Spark',
        gems: [],
      },
    ],
    fullDps: { combinedDPS: 24200, skills: [{ name: 'Spark', dps: 24200, count: 3 }] },
    warnings: [],
    notCounted: [],
    ...patch,
  };
}

describe('PoB2 1.0 calc parity', () => {
  it('evaluates engine compatibility, trust tiers, and fatal vs non-fatal warnings', async () => {
    expect(isPobEngineCompatible('1_0', '1_0', '1.0')).toBe(true);
    expect(isPobEngineCompatible('1_0', '0_5', '0.5')).toBe(true);
    expect(isPobEngineCompatible('0_5', '1_0', '1.0')).toBe(false);

    expect(resolveCalculationTrustTier({ completeDpsAvailable: true, hasPreciseOutputs: false })).toBe('cross_verified');
    expect(resolveCalculationTrustTier({ completeDpsAvailable: false, hasPreciseOutputs: true })).toBe('pob2_native');
    expect(resolveCalculationTrustTier({ completeDpsAvailable: false, hasPreciseOutputs: false })).toBe('scoped_only');

    expect(isNonFatalPobExportWarning('PoB2가 읽지 못하는 줄 1개를 제외했습니다.')).toBe(true);
    expect(isFatalPobLoadWarning('Unrecognised mod line on Helmet')).toBe(false);
    expect(isFatalPobLoadWarning('Malformed XML document')).toBe(true);

    const state10: Pob2BuildState = {
      ...createInitialPob2State(),
      patchMode: '1.0',
      treeVersion: '1_0',
      classId: 'Duelist',
      ascendancyId: 'Master at Arms',
      allocatedNodeIds: ['50042'],
      charms: Array.from({ length: 6 }, (_, i) => ({
        id: `charm_${i + 1}`,
        nameKo: `호신부 ${i + 1}`,
        baseType: 'Thawing Charm',
        enabled: true,
        triggerKo: '',
        modLines: [],
      })),
    };

    const statusOk = {
      available: true,
      installed: true,
      running: true,
      booted: true,
      bootMs: 50,
      pobRepo: 'PathOfBuildingCommunity/PathOfBuilding-PoE2',
      pobCommit: '868135ae',
      calculationTreeVersion: '1_0',
      lastError: null,
    };
    setPob2Transport({
      status: async () => statusOk,
      call: async (method) => {
        if (method === 'loadBuild') {
          return JSON.stringify({
            ok: true,
            result: {
              summary: { buildName: state10.buildName },
              warnings: ['Unrecognised line: +1% custom test mod'],
            },
          });
        }
        if (method === 'outputs') return JSON.stringify({ ok: true, result: makePobOutputs() });
        throw new Error(`unexpected ${method}`);
      },
    });

    try {
      const out = await withPobBuildState(state10, bundle10, (call) => call<PobOutputs>('outputs'));
      expect(out.player.CombinedDPS).toBe(18500);

      // Fatal warning still aborts
      setPob2Transport({
        status: async () => statusOk,
        call: async () =>
          JSON.stringify({ ok: true, result: { summary: {}, warnings: ['Malformed XML tree element'] } }),
      });
      await expect(
        withPobBuildState({ ...state10, level: state10.level + 1 }, bundle10, (call) => call('outputs')),
      ).rejects.toThrow(/Malformed XML/);
    } finally {
      setPob2Transport(null);
    }
  });

  it('round-trips 1.0 XML with includeInFullDPS, dpsCount, skillPart, statSet, Weapon Set III, and 6 charms', () => {
    const base = createInitialPob2State();
    const state: Pob2BuildState = {
      ...base,
      patchMode: '1.0',
      treeVersion: '1_0',
      classId: 'Duelist',
      ascendancyId: 'Master at Arms',
      allocatedNodeIds: ['50042'],
      activeWeaponSet: 3,
      weaponSetNodes: { set1: [], set2: [], set3: ['40721'] },
      skills: [
        {
          ...base.skills[0],
          includeInFullDps: true,
          dpsCount: 4,
          count: 4,
          skillPart: 2,
          statSet: 2,
        },
      ],
      charms: Array.from({ length: 6 }, (_, i) => ({
        id: `charm_${i + 1}`,
        nameKo: `Thawing Charm ${i + 1}`,
        baseType: 'Thawing Charm',
        enabled: i < 4,
        triggerKo: '',
        modLines: [],
      })),
    };

    expect(pob2VerificationBlockers(state)).toEqual([]);
    const exported = exportPob2XmlDetailed(state, bundle10);
    expect(exported.xml).toContain('treeVersion="1_0"');
    expect(exported.xml).toContain('includeInFullDPS="true"');
    expect(exported.xml).toContain('groupCount="4"');
    expect(exported.xml).toContain('skillPart="2"');
    expect(exported.xml).toContain('index="2"');
    expect(exported.xml).toContain('<WeaponSet3 nodes="40721"');
    expect(exported.xml).toContain('name="Charm 6"');

    const parsed = parsePob2XmlDetailed(exported.xml, bundle10)!;
    expect(parsed).not.toBeNull();
    expect(parsed.state.treeVersion).toBe('1_0');
    expect(parsed.state.patchMode).toBe('1.0');
    expect(parsed.state.skills[0].includeInFullDps).toBe(true);
    expect(parsed.state.skills[0].dpsCount).toBe(4);
    expect(parsed.state.skills[0].skillPart).toBe(2);
    expect(parsed.state.skills[0].statSet).toBe(2);
    expect(parsed.state.charms).toHaveLength(6);
    expect(parsed.state.weaponSetNodes?.set3).toEqual(['40721']);
    expect(pob2VerificationBlockers(parsed.state)).toEqual([]);
  });

  it.each([false, true])('keeps non-fatal listing warnings and respects a zero Full DPS when checked=%s', async (checked) => {
    const base = createAppStartupPob2State();
    const helmetRaw = `Item Class: Helmets\nRarity: RARE\nTest Crown\nImperial Greathelm\nItem Level: 80\nArmour: 300\nImplicits: 0\n+80 to maximum Life\n+20% to Fire Resistance`;
    const listing: ListingCandidate = {
      id: 'h1',
      rawText: helmetRaw,
      priceEx: 5,
      league: 'Standard',
      slotId: 'helmet',
      observedAt: '2026-12-14T00:00:00Z',
    };
    const candidate: ListingBuild = {
      picks: [{ listingId: 'h1', slotId: 'helmet' }],
      costEx: 5,
      metrics: { dps: 1, ehp: 1, eleResPct: 1 },
    };

    let callIdx = 0;
    const runner: FrozenPobBuildRunner = async (_state, job) => {
      const idx = callIdx++;
      const out = makePobOutputs(
        idx === 0
          ? { notCounted: [], fullDps: null }
          : {
              fullDps: null,
              notCounted: [
                { source: 'item', slot: 'Helmet', itemName: 'Test Crown', line: 'Unrecognised flavour line' },
              ],
            },
        idx === 0
          ? { CombinedDPS: 1000, FullDPS: 0, TotalEHP: 5000, FireResist: 75, ColdResist: 75, LightningResist: 75 }
          : { CombinedDPS: 1200, FullDPS: 0, TotalEHP: 5500, FireResist: 75, ColdResist: 75, LightningResist: 75 },
      );
      out.socketGroups[0].includeInFullDPS = checked;
      out.socketGroups[0].enabled = !checked;
      return job(async <R,>(method: string) => {
        if (method === 'outputs') return out as R;
        if (method === 'parseItem') {
          return {
            ok: true,
            raw: helmetRaw,
            name: 'Test Crown',
            baseId: 'Imperial Greathelm',
            quality: 0,
            itemLevel: 80,
            unsupportedCount: 0,
            validSlots: ['Helmet'],
            requirements: { level: 1, str: 0, dex: 0, int: 0 },
          } as R;
        }
        if (method === 'equippedItems') {
          return (idx === 0 ? [] : [{ slot: 'Helmet', raw: helmetRaw }]) as R;
        }
        throw new Error(`unexpected ${method}`);
      });
    };

    const result = await verifyListingShortlist(runner, base, bundle05, [listing], [candidate], {
      budgetEx: 10,
      objective: 'balanced',
    });

    expect(result.rejected).toEqual([]);
    expect(result.verified).toBe(1);
    expect(result.top[0].metrics.dps).toBe(checked ? 0 : 1200);
    expect(result.top[0].warnings).toEqual([
      'PoB2 미적용 줄(Helmet): Unrecognised flavour line',
    ]);
    expect(result.warnings).toEqual([
      'PoB2 미적용 줄(Helmet): Unrecognised flavour line',
    ]);
  });

  it('renders 3-tier trust badge, Full DPS chip, enabled Skill Full DPS/Part/StatSet controls, and PoB2 BuildComparePanel', () => {
    const state10: Pob2BuildState = {
      ...createInitialPob2State(),
      patchMode: '1.0',
      treeVersion: '1_0',
      classId: 'Duelist',
      ascendancyId: 'Master at Arms',
      allocatedNodeIds: ['50042'],
      skills: [
        {
          ...createInitialPob2State().skills[0],
          includeInFullDps: true,
          dpsCount: 3,
          count: 3,
          skillPart: 2,
          statSet: 1,
        },
      ],
      weaponSetNodes: { set1: [], set2: [], set3: ['40721'] },
    };
    const report10 = calculatePob2Build(bundle10.tree, bundle10.gems, bundle10.socketables, state10);
    expect(report10.calculation.completeDpsAvailable).toBe(false);

    const outputs = makePobOutputs();
    const preciseReady: PobPreciseView = {
      engine: 'pob2',
      state: 'ready',
      available: true,
      stale: false,
      outputs,
      summary: {
        className: 'Duelist',
        ascendClassName: 'Master at Arms',
        level: state10.level,
        treeVersion: '1_0',
        mainSocketGroup: 1,
        mainSkillName: 'Spark',
        itemCount: 0,
        socketGroupCount: 1,
        allocatedNodes: 1,
      },
      loadWarnings: [],
      error: null,
      calcMs: 42,
      pobCommit: '868135ae474',
      calculationTreeVersion: '1_0',
      epoch: 1,
    };

    // 1. CalculationCoverageNotice & PobStatBar: pob2_native vs scoped_only
    const scopedHtml = renderToStaticMarkup(<CalculationCoverageNotice report={report10} precise={null} />);
    expect(scopedHtml).toContain('data-trust-tier="scoped_only"');
    expect(scopedHtml).toContain('전체 캐릭터 DPS 검증 불가');

    const nativeHtml = renderToStaticMarkup(
      <CalculationCoverageNotice
        report={report10}
        precise={{
          ...preciseReady,
          outputs: makePobOutputs({
            notCounted: [{ source: 'item', slot: 'Ring 1', itemName: 'Ring', line: 'test mod' }],
            warnings: ['minor warning'],
          }),
        }}
      />,
    );
    expect(nativeHtml).toContain('data-trust-tier="pob2_native"');
    expect(nativeHtml).toContain('PoB2 1.0 정밀 계산');
    expect(nativeHtml).toContain('계산 제외 1줄');
    expect(nativeHtml).toContain('경고 1건');
    expect(nativeHtml).not.toContain('전체 캐릭터 DPS 검증 불가');

    const mockStore = {
      pob2Bundle: bundle10,
      pob2State: state10,
      pob2Report: report10,
      pob2CompareRef: { labelKo: '기준', state: state10, savedAt: Date.now() },
      pob2CompareReport: report10,
      pob2Vault: [],
      savedBuilds: [],
      pob2History: { past: [], future: [] },
      pob2RedoCount: 0,
      currentBuildFingerprint: 'fp-1',
      aiProposals: [],
      pobPrecise: {
        view: preciseReady,
        withBuild: vi.fn(async () => outputs),
        refresh: vi.fn(),
      },
      updatePob2SkillSetup: vi.fn(),
      setPob2State: vi.fn(),
      reorderPob2SkillSetup: vi.fn(),
      addPob2SkillSetup: vi.fn(),
      duplicatePob2SkillSetup: vi.fn(),
      removePob2SkillSetup: vi.fn(),
    } as unknown as AppStore;

    const statBarHtml = renderToStaticMarkup(<PobStatBar store={mockStore} report={report10} />);
    expect(statBarHtml).toContain('data-trust-tier="pob2_native"');
    expect(statBarHtml).toContain('PoB2 1.0 정밀 계산');
    expect(statBarHtml).toContain('1.0 트리');
    expect(statBarHtml).toContain('합산 Full DPS');
    expect(statBarHtml).not.toContain('1.0 프리뷰 규칙 미반영');
    expect(statBarHtml).not.toContain('제한 ');

    // 2. BuildSkillsPanel: Full DPS toggle enabled + count stepper + part/statSet selects + summary strip
    const skillsHtml = renderToStaticMarkup(<BuildSkillsPanel store={mockStore} />);
    expect(skillsHtml).toContain('PoB2 주력 유효 DPS');
    expect(skillsHtml).toContain('합산 Full DPS');
    expect(skillsHtml).toContain('value="3"');
    expect(skillsHtml).toContain('스킬 파트');
    expect(skillsHtml).toContain('스탯 세트');
    expect(skillsHtml).not.toMatch(/Full DPS 포함[^>]*disabled=""/);

    // 3. comparePobPreciseOutputs (20 metrics) + BuildComparePanel Set I/II/III summary
    const diffRows = comparePobPreciseOutputs(
      makePobOutputs({}, { CombinedDPS: 22000, EffectiveMovementSpeedMod: 1.3 }),
      makePobOutputs({}, { CombinedDPS: 18500, EffectiveMovementSpeedMod: 1.2 }),
    );
    expect(diffRows).toHaveLength(20);
    expect(diffRows.find((r) => r.key === 'CombinedDPS')?.delta).toBe(3500);
    expect(diffRows.find((r) => r.key === 'EffectiveMovementSpeedMod')?.delta).toBeCloseTo(10, 4);

    const compareHtml = renderToStaticMarkup(<BuildComparePanel store={mockStore} />);
    expect(compareHtml).toContain('무기 세트 I / II / III PoB2 정밀 비교');
    expect(compareHtml).toContain('PoB2 1.0 정밀 계산');
  });
});
