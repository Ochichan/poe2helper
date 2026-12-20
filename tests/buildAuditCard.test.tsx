import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyA2uiEnvelopes } from '../src/ai/a2ui/processor';
import { A2uiSurfaceRenderer } from '../src/ai/a2ui/SurfaceRenderer';
import type { BuildProposal, BuildProposalAudit } from '../src/types/ai';

function makeCompleteAudit(overrides?: Partial<BuildProposalAudit>): BuildProposalAudit {
  return {
    niche: 'temporal_rent',
    engineVerified: 'pob2',
    estimatedCostEx: 15,
    respecPointsUsed: 4,
    certificate: {
      configLock: {
        bossPreset: 'Pinnacle',
        bossPresetLabelKo: '우버/최상위 보스(Pinnacle)',
        resistPenaltyPct: -60,
        chargesForcedOff: true,
        flasksForcedOff: true,
        unprovenDebuffsForbidden: true,
        selfAppliedDebuffsKo: [{ debuffKo: '감전 15%', sourceKo: '주력 번개 스킬' }],
        customModsUntouched: true,
        disabledUserBuffsKo: ['격분 충전 체크 해제', '다이아몬드 플라스크 비활성화'],
      },
      feasible: true,
      budgetTier: 'budget_20ex',
      antiMetaBlockedKo: ['선구자의 손길', '명멸의 일격'],
      floors: [
        { id: 'physMaxHit', labelKo: '물리 최대 피격', requiredText: '≥ 9,000', actualText: '11,200', passed: true },
        { id: 'eleMaxHit', labelKo: '원소 최대 피격', requiredText: '≥ 22,000', actualText: '26,400', passed: true },
        { id: 'chaosMaxHit', labelKo: '카오스 최대 피격', requiredText: '≥ 7,500', actualText: '8,100', passed: true },
        { id: 'eleResCap', labelKo: '원소 저항 75%+', requiredText: '75%', actualText: '76%', passed: true },
        { id: 'resourceSustain', labelKo: '마나/생명력 유지', requiredText: '≥ 0/s', actualText: '+14.2/s', passed: true },
        { id: 'spiritAndAttr', labelKo: '정신력·능력치', requiredText: '충족', actualText: '여유 +12', passed: true },
        { id: 'moveSpeed', labelKo: '이동 속도', requiredText: '≥ +15%', actualText: '+24%', passed: true },
        { id: 'actionSpeed', labelKo: '행동 속도', requiredText: '≥ 1.80/s', actualText: '2.35/s', passed: true },
      ],
    },
    synergyInteractions: [
      {
        elementsKo: ['감전 증폭 노드', '번개 관통 보조'],
        metric: 'dps',
        soloDeltasPct: [11.4, 14.2],
        combinedDeltaPct: 33.8,
        synergyBonusPct: 8.2,
        topBreakdownDiffs: [
          'Spec: LightningPenetration +18%',
          'Calc: ShockEffect +25% (Effective +19%)',
        ],
      },
    ],
    playability: {
      grade: '실전 권장',
      netManaPerSec: 14.2,
      unbuffedRatioPct: 78,
      physMaxHitRatio: 0.24,
      actionsPerSec: 2.35,
      flags: [
        {
          severity: 'info',
          code: 'price_unknown',
          detailKo: '일부 주얼 매물은 리그 초반 가격 변동이 있습니다.',
        },
        {
          severity: 'warn',
          code: 'clunky_speed',
          detailKo: '회피 기동 중 시전 지연에 유의하세요.',
        },
      ],
    },
    temporalPlan: {
      currentLevel: 72,
      targetLevel: 90,
      rentNodeIds: ['101', '102', '103'],
      endgamePivotNodeIds: ['201', '202', '203', '204'],
    },
    ...overrides,
  };
}

function makeProposal(audit?: BuildProposalAudit): BuildProposal {
  return {
    id: 'prop-audit-1',
    titleKo: '임시 임대 감전 시너지 전환안',
    summaryKo: '72레벨 구간에서 임시 임대 노드로 보스 화력을 확보한 뒤 90레벨에 엔드게임 노드로 전환합니다.',
    status: 'pending',
    createdAt: 1700000000000,
    baseFingerprint: 'fp-base-1',
    operations: [
      {
        kind: 'respec_tree',
        removeNodeIds: ['11'],
        addNodeIds: ['101', '102', '103'],
        temporalTag: 'rent_temp',
      },
    ],
    changesKo: ['임시 임대 패시브 3P 배정'],
    deltas: [],
    audit,
  };
}

function renderAuditSurface(proposal: BuildProposal, opts?: { currentBuildFingerprint?: string; canUndoProposalId?: string | null }) {
  const surfaces = applyA2uiEnvelopes([], [
    {
      type: 'createSurface',
      surfaceId: 'audit-surface',
      rootId: 'audit-card',
      catalogId: 'wraeclast-poe2',
      components: [
        {
          id: 'audit-card',
          component: 'BuildAuditCard',
          '@catalogId': 'wraeclast-poe2',
          proposalId: proposal.id,
        },
      ],
    },
  ]);

  return renderToStaticMarkup(
    <A2uiSurfaceRenderer
      surface={surfaces[0]}
      proposals={[proposal]}
      currentBuildFingerprint={opts?.currentBuildFingerprint ?? proposal.baseFingerprint}
      canUndoProposalId={opts?.canUndoProposalId}
      onDispatchAction={() => {}}
    />,
  );
}

describe('A2UI BuildAuditCard', () => {
  it('renders boss config lock, all 8 floors, PoB2 verified badge, anti-meta, temporal plan, synergy breakdown, playability flags, and action buttons', () => {
    const proposal = makeProposal(makeCompleteAudit());
    const html = renderAuditSurface(proposal);

    expect(html).toContain('a2ui-audit-card');
    expect(html).toContain('임시 임대 감전 시너지 전환안');
    expect(html).toContain('임시 임대→철거');
    expect(html).toContain('PoB2 정밀 검증');
    expect(html).toContain('예상 ~15 Ex');
    expect(html).toContain('리스펙 4P');

    // Boss baseline config lock + self-applied debuffs + disabled user buffs
    expect(html).toContain('우버/최상위 보스(Pinnacle) 고정');
    expect(html).toContain('저항 페널티 -60%');
    expect(html).toContain('충전/플라스크/미증명 디버프 OFF · customMods 보존');
    expect(html).toContain('자력 디버프 허용: 감전 15% (주력 번개 스킬)');
    expect(html).toContain('꺼진 사용자 버프 2건 보기');
    expect(html).toContain('격분 충전 체크 해제');
    expect(html).toContain('다이아몬드 플라스크 비활성화');

    // All 8 floors
    expect(html).toContain('8대 실전 하드 제약 (8/8 통과)');
    expect(html).toContain('>PASS<');
    expect(html).toContain('물리 최대 피격');
    expect(html).toContain('원소 최대 피격');
    expect(html).toContain('카오스 최대 피격');
    expect(html).toContain('원소 저항 75%+');
    expect(html).toContain('마나/생명력 유지');
    expect(html).toContain('정신력·능력치');
    expect(html).toContain('이동 속도');
    expect(html).toContain('행동 속도');

    // Anti-meta blocked items
    expect(html).toContain('반(反)메타 차단됨:');
    expect(html).toContain('선구자의 손길, 명멸의 일격');

    // Temporal rent plan
    expect(html).toContain('임시 임대 → 철거 계획: Lv.72 임시 임대 3P → Lv.90 엔드게임 전환 4P');

    // Why? synergy breakdown + PoB2 mod diffs
    expect(html).toContain('감전 증폭 노드 + 번개 관통 보조');
    expect(html).toContain('단독 +11.4% / +14.2%');
    expect(html).toContain('조합 +33.8%');
    expect(html).toContain('시너지 보너스 +8.2%');
    expect(html).toContain('Spec: LightningPenetration +18%');
    expect(html).toContain('Calc: ShockEffect +25% (Effective +19%)');

    // Playability audit strip
    expect(html).toContain('실전 권장');
    expect(html).toContain('+14.2/s');
    expect(html).toContain('2.35/s');
    expect(html).toContain('24%');
    expect(html).toContain('비버프(UNBUFFED) 비율');
    expect(html).toContain('78%');
    expect(html).toContain('일부 주얼 매물은 리그 초반 가격 변동이 있습니다.');
    expect(html).toContain('회피 기동 중 시전 지연에 유의하세요.');

    // Action buttons
    expect(html).toContain('트리에서 미리보기');
    expect(html).toContain('변경 사항 적용');
  });

  it('renders FAIL state cleanly when feasible is false and highlights failed floors', () => {
    const base = makeCompleteAudit({ niche: 'anti_meta_alien', engineVerified: 'ts_fast', estimatedCostEx: 0 });
    base.certificate.feasible = false;
    base.certificate.floors[0] = {
      id: 'physMaxHit',
      labelKo: '물리 최대 피격',
      requiredText: '≥ 9,000',
      actualText: '6,800',
      passed: false,
    };
    base.certificate.floors[3] = {
      id: 'eleResCap',
      labelKo: '원소 저항 75%+',
      requiredText: '75%',
      actualText: '68%',
      passed: false,
    };

    const html = renderAuditSurface(makeProposal(base));

    expect(html).toContain('반(反)메타 우회해');
    expect(html).toContain('고속 TS 엔진');
    expect(html).toContain('0 Ex (맨땅)');
    expect(html).toContain('8대 실전 하드 제약 (6/8 통과)');
    expect(html).toContain('FAIL · 무음 완화 없음');
    expect(html).toContain('a2ui-floor-pill fail');
    expect(html).toContain('6,800');
    expect(html).toContain('68%');
  });

  it('handles stale rebase, applied undo, missing audit fallback, and BuildDiffCard respec preview button', () => {
    const proposal = makeProposal(makeCompleteAudit());
    const staleHtml = renderAuditSurface(proposal, { currentBuildFingerprint: 'fp-changed' });
    expect(staleHtml).toContain('현재 빌드로 재계산');
    expect(staleHtml).not.toContain('변경 사항 적용');
    expect(staleHtml).toContain('제안 삭제');

    const appliedProposal: BuildProposal = { ...proposal, status: 'applied' };
    const undoHtml = renderAuditSurface(appliedProposal, { canUndoProposalId: appliedProposal.id });
    expect(undoHtml).toContain('실행 취소');
    expect(undoHtml).toContain('제안 삭제');

    const rejectedHtml = renderAuditSurface({ ...proposal, status: 'rejected' });
    expect(rejectedHtml).toContain('제안 삭제');

    const noAuditProposal = makeProposal(undefined);
    const fallbackHtml = renderAuditSurface(noAuditProposal);
    expect(fallbackHtml).toContain('감사 검증 데이터를 불러올 수 없습니다.');

    const diffSurfaces = applyA2uiEnvelopes([], [
      {
        type: 'createSurface',
        surfaceId: 'diff-surface',
        rootId: 'diff-card',
        components: [
          {
            id: 'diff-card',
            component: 'BuildDiffCard',
            proposalId: proposal.id,
          },
        ],
      },
    ]);
    const diffHtml = renderToStaticMarkup(
      <A2uiSurfaceRenderer
        surface={diffSurfaces[0]}
        proposals={[proposal]}
        onDispatchAction={() => {}}
      />,
    );
    expect(diffHtml).toContain('트리 미리보기');
  });
});
