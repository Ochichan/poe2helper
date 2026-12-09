import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyA2uiEnvelopes } from '../src/ai/a2ui/processor';
import { A2uiSurfaceRenderer } from '../src/ai/a2ui/SurfaceRenderer';
import { fingerprintBuildState, simulateBuildProposal } from '../src/ai/proposalEngine';
import { AiProposalCard, AiProposalCompareMatrix } from '../src/components/AiProposalDeck';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { buildInitialAllocatedNodesForClass, calculatePob2Build } from '../src/engine/pob2Engine';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import { BuildComparePanel } from '../src/views/BuildComparePanels';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

function makeFixture() {
  const base = createInitialPob2State();
  const init = buildInitialAllocatedNodesForClass(bundle.tree, base.classId, base.ascendancyId);
  const pob2State = { ...base, allocatedNodeIds: init.allocatedNodeIds };
  const pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State);
  const notables = Object.values(bundle.tree.nodes)
    .filter((n) => n.kind === 'notable' && !n.asc && !pob2State.allocatedNodeIds.includes(n.id))
    .slice(0, 2);

  const p1 = simulateBuildProposal(bundle, pob2State, '공격 우선 2포인트안', '화력 중심 패시브 경로입니다.', [
    { kind: 'allocate_node_path', nodeId: notables[0].id },
  ]).proposal!;
  const p2 = simulateBuildProposal(bundle, pob2State, '1.0 규칙 미리보기안', '1.0 규칙과 생존 노드를 점검합니다.', [
    { kind: 'switch_patch_mode', mode: '1.0' },
    { kind: 'allocate_node_path', nodeId: notables[1].id },
  ]).proposal!;

  const store = {
    activeView: 'build',
    buildSubTab: 'compare',
    pob2Bundle: bundle,
    pob2State,
    pob2Report,
    savedBuilds: [],
    pob2CompareRef: {
      labelKo: `AI 제안 · ${p1.titleKo}`,
      state: p1.simulatedState!,
      proposalId: p1.id,
    },
    pob2CompareReport: calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, p1.simulatedState!),
    aiProposals: [p1, p2],
    previewAiProposalId: p1.id,
    canUndoProposalId: null,
    currentBuildFingerprint: fingerprintBuildState(pob2State),
    applyAiProposal: () => ({ ok: true }),
    rejectAiProposal: () => {},
    rebaseAiProposal: () => ({ ok: true }),
    setPreviewAiProposalId: () => {},
    setPob2CompareFromProposal: () => true,
    setPob2CompareFromCode: () => true,
    setPob2CompareFromPreset: () => true,
    setPob2CompareFromVault: () => true,
    pinPob2CompareFromCurrent: () => {},
    clearPob2Compare: () => {},
    dispatchA2uiAction: async () => ({ ok: true }),
  } as unknown as AppStore;

  return { store, p1, p2 };
}

describe('A2UI consultation form and AI Proposal readability / comparison UI', () => {
  it('renders a 3-envelope A2UI consultation form with ChoiceChips, Slider, and submit Button', () => {
    const surfaces = applyA2uiEnvelopes([], [
      { createSurface: { surfaceId: 'consult-form', rootId: 'root' } },
      {
        updateComponents: {
          surfaceId: 'consult-form',
          components: [
            {
              id: 'root',
              component: 'Card',
              title: 'PoE 2 1.0 새 빌드 상담 폼',
              subtitle: '조건을 선택하면 맞춤 1.0 빌드를 추천합니다.',
              child: 'col',
            },
            {
              id: 'col',
              component: 'Column',
              children: ['mode', 'priorities', 'budget', 'submit'],
            },
            {
              id: 'mode',
              component: 'ChoiceChips',
              label: '시작 방식',
              value: '@path:/mode',
              options: ['새 캐릭터', '현재 캐릭터 활용'],
            },
            {
              id: 'priorities',
              component: 'ChoiceChips',
              label: '우선순위',
              multiple: true,
              value: '@path:/priorities',
              options: ['방어', '맵 클리어', '보스', '기동력'],
            },
            {
              id: 'budget',
              component: 'Slider',
              label: '장비 예산',
              value: '@path:/budgetEx',
              min: 10,
              max: 500,
              unit: ' Ex',
            },
            {
              id: 'submit',
              component: 'Button',
              label: '1.0 빌드 추천 받기',
              variant: 'primary',
              action: { name: 'submitFormReply' },
            },
          ],
        },
      },
      {
        updateDataModel: {
          surfaceId: 'consult-form',
          dataModel: { mode: '새 캐릭터', priorities: ['방어', '보스'], budgetEx: 150 },
        },
      },
    ]);

    const html = renderToStaticMarkup(
      <A2uiSurfaceRenderer
        surface={surfaces[0]}
        proposals={[]}
        onDispatchAction={() => {}}
      />,
    );

    expect(html).toContain('PoE 2 1.0 새 빌드 상담 폼');
    expect(html).toContain('시작 방식');
    expect(html).toContain('우선순위');
    expect(html).toContain('150 Ex');
    expect(html).toContain('1.0 빌드 추천 받기');
    expect(html).toContain('aria-pressed="true"');
  });

  it('renders readable AiProposalCard with summary, KPI deltas, stale rebase CTA, and tree/compare actions', () => {
    const { store, p1 } = makeFixture();

    const freshHtml = renderToStaticMarkup(<AiProposalCard proposal={p1} store={store} />);
    expect(freshHtml).toContain(p1.titleKo);
    expect(freshHtml).toContain('화력 중심 패시브 경로입니다.');
    expect(freshHtml).toContain('유효 DPS');
    expect(freshHtml).toContain('트리 미리보기');
    expect(freshHtml).toContain('상세 비교');
    expect(freshHtml).toContain('적용');

    const staleStore = { ...store, currentBuildFingerprint: 'changed-fingerprint' } as unknown as AppStore;
    const staleHtml = renderToStaticMarkup(<AiProposalCard proposal={p1} store={staleStore} />);
    expect(staleHtml).toContain('기준 변경됨');
    expect(staleHtml).toContain('현재 빌드로 재계산');
  });

  it('renders side-by-side AiProposalCompareMatrix and directional AI proposal diff in BuildComparePanel', () => {
    const { store, p1, p2 } = makeFixture();

    const matrixHtml = renderToStaticMarkup(<AiProposalCompareMatrix store={store} />);
    expect(matrixHtml).toContain('현재 빌드');
    expect(matrixHtml).toContain(p1.titleKo);
    expect(matrixHtml).toContain(p2.titleKo);
    expect(matrixHtml).toContain('패시브 변화');
    expect(matrixHtml).toContain('세부 비교');

    const compareHtml = renderToStaticMarkup(<BuildComparePanel store={store} />);
    expect(compareHtml).toContain('AI 빌드 코치 제안 한눈에 비교 (2)');
    expect(compareHtml).toContain('AI 제안과 비교');
    expect(compareHtml).toContain('AI 제안 적용 후');
    expect(compareHtml).toContain('제안에서 추가되는 패시브');
  });
});
