import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { simulateBuildProposal } from '../src/ai/proposalEngine';
import { executeAiTool, executeAiToolAsync } from '../src/ai/toolRegistry';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { POE2_UNIQUE_ITEMS } from '../src/data/poe2ItemCatalog';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import {
  auditBuildProposal,
  auditBuildProposalAsync,
  decomposeProposalIntoGroups,
  evaluatePlayability,
} from '../src/engine/buildWhyAudit';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import type { Pob2CallFn } from '../src/engine/pob2SynergyBridge';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import type { Pob2GemsData, Pob2SocketablesData, Pob2TreeData } from '../src/types/pob2';
import type { PobAblateResult } from '../src/types/pobPrecise';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')) as Pob2TreeData,
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')) as Pob2GemsData,
  socketables: JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8'),
  ) as Pob2SocketablesData,
};

describe('PR 4 Causal "Why?" Ablation & Playability Audit Engine', () => {
  it('decomposes multi-op proposals into distinct causal groups and runs Leave-One-Out ablation under Boss Lock', () => {
    const base = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]).state;
    const unallocNotable = Object.values(bundle.tree.nodes).find(
      (n) => n.kind === 'notable' && !n.asc && !base.allocatedNodeIds.includes(n.id),
    )!;
    const unique = POE2_UNIQUE_ITEMS[0];

    const sim = simulateBuildProposal(bundle, base, '고유 + 패시브 테스트 제안', '시너지 검증', [
      { kind: 'equip_unique', slotId: unique.slotId, uniqueId: unique.id },
      { kind: 'allocate_node_path', nodeId: unallocNotable.id },
    ]);
    expect(sim.ok).toBe(true);
    const proposal = sim.proposal!;

    const groups = decomposeProposalIntoGroups(bundle, base, proposal);
    expect(groups.length).toBeGreaterThanOrEqual(2);
    expect(groups.some((g) => g.kind === 'unique')).toBe(true);
    expect(groups.some((g) => g.kind === 'passive_cluster')).toBe(true);

    const res = auditBuildProposal(bundle, base, proposal, { bossPreset: 'campaign_boss' });
    expect(res.audit.certificate.configLock.chargesForcedOff).toBe(true);
    expect(res.audit.certificate.configLock.flasksForcedOff).toBe(true);
    expect(res.audit.certificate.floors).toHaveLength(8);
    expect(res.groupAblations.length).toBe(groups.length);
    expect(res.audit.synergyInteractions.length).toBeGreaterThanOrEqual(1);
    expect(res.explanationFactsKo.length).toBeGreaterThanOrEqual(2);
  });

  it('flags playability warnings for oneshot_skew, conditional_gap, and clunky_speed', () => {
    const base = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]).state;
    const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, base);
    const skewedReport = {
      ...report,
      overallEhp: 80000,
      physMaxHit: 4000, // ratio 0.05 < 0.15
      baseSkillSpeed: 1.5,
      actionsPerSec: 1.1, // < 1.35 (90%)
    };
    const play = evaluatePlayability(skewedReport, {
      unbuffedRatioPct: 42,
      hasUnknownPriceUnique: true,
    });
    expect(play.grade).toBe('조작감 주의');
    expect(play.flags.some((f) => f.code === 'oneshot_skew')).toBe(true);
    expect(play.flags.some((f) => f.code === 'conditional_gap')).toBe(true);
    expect(play.flags.some((f) => f.code === 'clunky_speed')).toBe(true);
    expect(play.flags.some((f) => f.code === 'price_unknown')).toBe(true);
  });

  it('upgrades to engineVerified=pob2 and populates statBreakdown mod diffs via PoB2 ablateCandidate', async () => {
    const base = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]).state;
    const unallocNotable = Object.values(bundle.tree.nodes).find(
      (n) => n.kind === 'notable' && !n.asc && !base.allocatedNodeIds.includes(n.id),
    )!;
    const unique = POE2_UNIQUE_ITEMS[0];
    const sim = simulateBuildProposal(bundle, base, 'PoB2 어블레이션 테스트', '시너지 검증', [
      { kind: 'equip_unique', slotId: unique.slotId, uniqueId: unique.id },
      { kind: 'allocate_node_path', nodeId: unallocNotable.id },
    ]);
    const proposal = sim.proposal!;

    const mockAblate: PobAblateResult = {
      baseStats: { CombinedDPS: 10000, TotalEHP: 20000, PhysicalMaximumHitTaken: 5000 },
      combinedStats: {
        CombinedDPS: 16000,
        TotalEHP: 42000,
        PhysicalMaximumHitTaken: 9500,
        FireMaximumHitTaken: 24000,
        ColdMaximumHitTaken: 24000,
        LightningMaximumHitTaken: 24000,
        ChaosMaximumHitTaken: 7000,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 35,
        Str: 120,
        Dex: 120,
        Int: 180,
        ReqStr: 60,
        ReqDex: 60,
        ReqInt: 100,
        Spirit: 100,
        SpiritUnreserved: 40,
        ManaCost: 15,
        ManaPerSecondCost: 20,
        NetManaRegen: 35,
        EffectiveMovementSpeedMod: 1.2,
        Speed: 2.0,
      },
      combinedPct: { dpsPct: 60, ehpPct: 110, physMaxHitPct: 90, eleMaxHitPct: 85, chaosMaxHitPct: 40 },
      configLock: {
        bossPreset: 'Boss',
        chargesForcedOff: true,
        flasksForcedOff: true,
        unprovenDebuffsForbidden: true,
        customModsUntouched: true,
        disabledUserBuffsKo: [],
      },
      ablations: [
        {
          id: 'g1',
          label: `고유: ${unique.nameKo}`,
          kind: 'unique',
          soloDpsPct: 10,
          soloEhpPct: 25,
          soloPhysMaxHitPct: 20,
          marginalDpsPct: 20,
          marginalEhpPct: 70,
          marginalPhysMaxHitPct: 60,
          synergyDpsPct: 10,
          synergyEhpPct: 45,
          synergyPhysMaxHitPct: 40,
          synergyBonusPct: 32,
        },
      ],
      pairwiseSynergies: [
        {
          groupAId: 'g1',
          groupALabel: `고유: ${unique.nameKo}`,
          groupBId: 'g2',
          groupBLabel: '패시브 경로 확장',
          soloADpsPct: 10,
          soloAEhpPct: 25,
          soloAPhysMaxHitPct: 12,
          soloBDpsPct: 15,
          soloBEhpPct: 15,
          soloBPhysMaxHitPct: 18,
          combinedDpsPct: 45,
          combinedEhpPct: 95,
          combinedPhysMaxHitPct: 92,
          synergyDpsPct: 20,
          synergyEhpPct: 55,
          synergyPhysMaxHitPct: 62,
          synergyBonusPct: 40,
        },
      ],
      breakdownDiffs: [
        {
          stat: 'TotalEHP',
          label: 'Total EHP',
          modDiffs: [
            {
              change: 'added',
              displayValue: '+50%',
              value: 50,
              type: 'INC',
              source: 'Item',
              sourceName: unique.nameEn,
              name: 'EnergyShield',
              nodeId: null,
            },
          ],
        },
      ],
      evals: 5,
      timedOut: false,
      ms: 21,
    };

    const res = await auditBuildProposalAsync(bundle, base, proposal, {
      bossPreset: 'campaign_boss',
      withBuild: async <T>(job: (call: Pob2CallFn) => Promise<T>) =>
        job(async <R>(method: string): Promise<R> => {
          if (method === 'uniqueItem') return { raw: 'Rarity: UNIQUE\nTest\nIron Ring' } as R;
          if (method === 'ablateCandidate') return mockAblate as R;
          throw new Error(`unexpected ${method}`);
        }),
    });

    expect(res.audit.engineVerified).toBe('pob2');
    expect(res.audit.synergyInteractions[0].metric).toBe('maxHit');
    expect(res.audit.synergyInteractions[0].soloDeltasPct).toEqual([12, 18]);
    expect(res.audit.synergyInteractions[0].combinedDeltaPct).toBe(92);
    expect(res.audit.synergyInteractions[0].synergyBonusPct).toBe(62);
    expect(res.audit.synergyInteractions[0].topBreakdownDiffs.length).toBeGreaterThan(0);
    expect(res.audit.synergyInteractions[0].topBreakdownDiffs[0]).toContain('총 EHP');
    expect(res.breakdownDiffs).toHaveLength(1);
  });

  it('keeps engineVerified as ts_fast when PoB2 ablation times out or skips unsupported ops', async () => {
    const base = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]).state;
    const unallocNotable = Object.values(bundle.tree.nodes).find(
      (n) => n.kind === 'notable' && !n.asc && !base.allocatedNodeIds.includes(n.id),
    )!;
    const sim = simulateBuildProposal(bundle, base, '타임아웃/미지원 테스트', '부분 검증 확인', [
      { kind: 'allocate_node_path', nodeId: unallocNotable.id },
    ]);
    expect(sim.ok).toBe(true);
    const proposal = sim.proposal!;

    const timedOutAblate: PobAblateResult = {
      baseStats: { CombinedDPS: 10000, TotalEHP: 20000, PhysicalMaximumHitTaken: 5000 },
      combinedStats: {
        CombinedDPS: 15000,
        TotalEHP: 40000,
        PhysicalMaximumHitTaken: 10000,
        FireMaximumHitTaken: 20000,
        ColdMaximumHitTaken: 20000,
        LightningMaximumHitTaken: 20000,
        ChaosMaximumHitTaken: 8000,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 20,
      },
      combinedPct: { dpsPct: 50, ehpPct: 100, physMaxHitPct: 100, eleMaxHitPct: 50, chaosMaxHitPct: 20 },
      configLock: {
        bossPreset: 'campaign_boss',
        chargesForcedOff: true,
        flasksForcedOff: true,
        unprovenDebuffsForbidden: true,
        customModsUntouched: true,
        disabledUserBuffsKo: [],
      },
      ablations: [],
      pairwiseSynergies: [],
      breakdownDiffs: [],
      evals: 1,
      timedOut: true,
      ms: 5001,
    };

    const timedOutRes = await auditBuildProposalAsync(bundle, base, proposal, {
      bossPreset: 'campaign_boss',
      withBuild: async <T>(job: (call: Pob2CallFn) => Promise<T>) =>
        job(async <R>(method: string): Promise<R> => {
          if (method === 'ablateCandidate') return timedOutAblate as R;
          throw new Error(`unexpected ${method}`);
        }),
    });

    expect(timedOutRes.audit.engineVerified).toBe('ts_fast');
    expect(timedOutRes.explanationFactsKo.some((line) => line.includes('[부분 검증 안내]'))).toBe(true);

    // Unsupported op (update_skill_supports) must also prevent full PoB2 certification
    const activeSetup = base.skills[0];
    const supportProposal = {
      ...proposal,
      operations: [
        ...proposal.operations,
        {
          kind: 'update_skill_supports' as const,
          setupId: activeSetup.id,
          supportGemIds: activeSetup.supportIds,
        },
      ],
    };
    const partialRes = await auditBuildProposalAsync(bundle, base, supportProposal, {
      bossPreset: 'campaign_boss',
      withBuild: async <T>(job: (call: Pob2CallFn) => Promise<T>) =>
        job(async <R>(method: string): Promise<R> => {
          if (method === 'ablateCandidate') return { ...timedOutAblate, timedOut: false } as R;
          throw new Error(`unexpected ${method}`);
        }),
    });
    expect(partialRes.audit.engineVerified).toBe('ts_fast');
    expect(partialRes.explanationFactsKo.some((line) => line.includes('미지원 변경'))).toBe(true);
  });

  it('returns ok: false when audit_build_why receives an unknown proposalId', async () => {
    const base = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]).state;
    const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, base);
    const mockStore = {
      pob2Bundle: bundle,
      pob2State: base,
      pob2Report: report,
      aiProposals: [],
    } as unknown as AppStore;

    const syncRes = executeAiTool('audit_build_why', { proposalId: 'nonexistent-proposal-id' }, mockStore);
    expect(syncRes.ok).toBe(false);
    expect((syncRes.data as { error?: string }).error).toBe('proposal not found');

    const asyncRes = await executeAiToolAsync(
      'audit_build_why',
      { proposalId: 'nonexistent-proposal-id' },
      mockStore,
    );
    expect(asyncRes.ok).toBe(false);
    expect((asyncRes.data as { error?: string }).error).toBe('proposal not found');
  });
});
