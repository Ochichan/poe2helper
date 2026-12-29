import * as nativeBridge from '../src/services/nativeBridge';
import * as craftLoader from '../src/services/pob2DataLoader';
import * as craftWorker from '../src/engine/craftSimWorker';
import { runCraftSimulation } from '../src/engine/craftSimEngine';
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAiTurn } from '../src/ai/orchestrator';
import { applyBuildProposal } from '../src/ai/proposalEngine';
import { AI_TOOL_DEFS } from '../src/ai/toolRegistry';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { SAMPLE_CLIPBOARD_ITEMS } from '../src/data/reforgeData';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import { setMockAiStreamHandler } from '../src/services/aiBridge';
import { DEFAULT_AI_SETTINGS, type BuildProposal } from '../src/types/ai';
import {
  EVAL_SCENARIOS,
  auditIllegalNodes,
  buildEvalStore,
  createLiveLlmEvalHandler,
  formatEvalScorecard,
  loadEvalBundle,
  runEvalSuite,
  type EvalScenarioCategory,
} from './helpers/aiCoachEvalHarness';

const bundle = loadEvalBundle();

afterEach(() => {
  setMockAiStreamHandler(null);
  vi.restoreAllMocks();
});

describe('AI Build Coach 40-Scenario Headless Eval Suite', () => {
  it('defines exactly 40 scenarios across all 5 categories covering every BUILD_PRESETS entry (11/11)', () => {
    expect(EVAL_SCENARIOS).toHaveLength(40);
    const categories: EvalScenarioCategory[] = [
      'defense_repair',
      'link_upgrade_4l_to_6l',
      'death_to_exclude_regex',
      'spirit_overflow',
      'timelost_jewel_opt',
    ];
    for (const cat of categories) {
      const count = EVAL_SCENARIOS.filter((s) => s.category === cat).length;
      expect(count, `category ${cat} should have 8 scenarios`).toBe(8);
    }
    const coveredPresets = new Set(EVAL_SCENARIOS.map((s) => s.presetId));
    for (const preset of BUILD_PRESETS) {
      expect(coveredPresets.has(preset.id), `missing preset ${preset.id} in EVAL_SCENARIOS`).toBe(true);
    }
    expect(new Set(EVAL_SCENARIOS.map((s) => s.id)).size).toBe(40);
  });

  it('exercises every tool in AI_TOOL_DEFS through a multi-turn tool-calling turn and proposal application', async () => {
    const preset = BUILD_PRESETS[0];
    const resolved = resolveBuildPreset(bundle.tree, preset);
    const store = buildEvalStore(bundle, resolved.state, [
      {
        id: 'full-tool-dl-1',
        timestamp: '22:00',
        zone: 'T15 정복자 요새',
        damageType: '번개',
        modIds: ['ws-pen', 'ws-maxres'],
        mapModNote: '원소 관통 + 최대 저항 감소',
      },
    ]);

    store.commanders = [];
    vi.spyOn(nativeBridge, 'downloadBuildFiles').mockResolvedValue({ destination: 'downloads', files: ['test.build'] });
    store.listingCandidates = [{ id: 'quoted-helmet', slotId: 'helmet', league: store.selectedLeague,
      rawText: 'Item Class: Helmets\nRarity: Unique\nGoldrim\nFelt Cap\n--------\n+30% to all Elemental Resistances',
      priceEx: 25, observedAt: '2026-12-11T00:00:00Z' }];
    vi.spyOn(craftLoader, 'loadCraftDb').mockResolvedValue(JSON.parse(fs.readFileSync('public/data/poe2-craft-db.json', 'utf8')));
    vi.spyOn(craftLoader, 'loadTimelessCatalog').mockResolvedValue(JSON.parse(fs.readFileSync('public/data/poe2-timeless-catalog.json', 'utf8')));
    vi.spyOn(craftWorker, 'runCraftSimulationInWorker').mockImplementation(async (db, plan) => runCraftSimulation(db, plan));
    const proposals: BuildProposal[] = [];
    let round = 0;

    setMockAiStreamHandler(async (req, emit) => {
      round++;
      const toolMsgs = req.messages
        .filter((m) => m.role === 'tool')
        .map((m) => JSON.parse(m.content) as { ok: boolean; data: Record<string, unknown> });

      if (round === 1) {
        const batch: Array<[string, Record<string, unknown>]> = [
          ['query_craft_db', { query: 'Attuned Wand', kind: 'base' }],
          ['simulate_craft_plan', {
            baseId: 'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand3', ilvl: 82,
            steps: [{ action: 'transmute' }], targetModIds: ['Intelligence1'], seed: 27, trials: 1000,
          }],
          ['get_calcs_breakdown', { section: 'all' }],
          ['rank_passive_nodes', { metric: 'dps', limit: 3 }],
          ['search_passive_nodes', { query: 'life', limit: 4 }],
          ['search_gems_and_gear', { kind: 'unique', query: 'headhunter', limit: 3 }],
          ['evaluate_all_skills', {}],
          ['optimize_support_links', { maxLinks: 6 }],
          ['optimize_build_search', { objective: 'balanced', budgetMs: 350, minPhysMaxHit: 1000, minEleMaxHit: 2000, minChaosMaxHit: 500 }],
          ['optimize_weapon_set_passives', { scope: 'set2', maxAdditionalPoints: 1, maxEvaluations: 4, budgetMs: 100 }],
          ['discover_unique_synergies', { objective: 'balanced', slots: ['helmet'] }],
          ['audit_build_why', { bossPreset: 'campaign_boss' }],
          ['plan_equipment_shopping', { amount: 5, currency: 'Div', objective: 'dps' }],
          ['compute_trade_weights', { slotId: 'weapon', objective: 'balanced', maxExalt: 80 }],
          ['optimize_listing_combinations', { budgetEx: 10 }],
          ['compare_item_text', { rawText: SAMPLE_CLIPBOARD_ITEMS[0].text }],
          ['generate_vendor_regex', { lang: 'ko', mode: 'waystone_exclude' }],
          ['generate_build_filter_preview', { strictness: 'semi-strict' }],
          ['advise_waystone_regex', { mode: 'waystone', lang: 'ko', compact: true }],
          ['evaluate_craft_program', { craftExpectedEx: 40, craftP50Ex: 30, craftP90Ex: 70, buyMarketEx: 60 }],
          ['simulate_party_synergy', { members: [{ name: '오라봇', role: 'aurabot', buffIds: ['sceptre-malice'] }] }],
          ['analyze_timeless_socket', { family: 'both', objective: 'dps', topNotables: 3 }],
          ['search_poe2_knowledge', { topic: 'deaths' }],
          ['list_build_actions', { prefix: 'build.skill' }],
          ['run_build_action', { action: 'build.class.list' }],
          ['export_build_guides', { guides: [{ guide: { name: '테스트 레인저', ascendancy: 'Ranger1' } }] }],
          ['analyze_craft_guide', { baseId: 'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand3', ilvl: 82 }],
        ];
        batch.forEach(([name, args], idx) => {
          emit({
            requestId: req.requestId,
            kind: 'tool_call',
            toolCall: { callId: `full-r1-${idx}`, name, argumentsJson: JSON.stringify(args) },
          });
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 600, outputTokens: 120 });
        return;
      }

      if (round === 2) {
        const rankedNodes = ((toolMsgs[1]?.data?.nodes ?? []) as Array<{ nodeId: string }>);
        const topNodeId = rankedNodes[0]?.nodeId;
        const allocSockets = bundle.tree.jewelSocketIds.filter((id) => resolved.state.allocatedNodeIds.includes(id));
        const ops: Array<Record<string, unknown>> = [];
        if (topNodeId) ops.push({ kind: 'allocate_node_path', nodeId: topNodeId });
        if (allocSockets[0]) {
          ops.push({ kind: 'socket_jewel', socketNodeId: allocSockets[0], jewelId: 'jewel-timelost-large' });
        }
        ops.push({ kind: 'set_notes', notes: '전체 11개 AI 도구 검증 완료' });

        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: 'full-r2-prop',
            name: 'propose_build_changes',
            argumentsJson: JSON.stringify({
              titleKo: '11개 전체 도구 통합 검증 제안',
              summaryKo: '모든 읽기/분석 도구를 거쳐 생성된 검증 제안입니다.',
              operations: ops,
            }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 950, outputTokens: 95 });
        return;
      }

      if (round === 3) {
        const propId = String(toolMsgs[toolMsgs.length - 1]?.data?.proposalId ?? '');
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: 'full-r3-ui',
            name: 'render_a2ui_surface',
            argumentsJson: JSON.stringify({
              envelopes: [
                {
                  protocolVersion: '1.0',
                  agent_to_renderer: {
                    type: 'createSurface',
                    surfaceId: 'full-11-tools-surface',
                    supportedCatalogIds: ['basic', 'wraeclast-poe2'],
                    components: [
                      {
                        id: 'root',
                        '@catalogId': 'wraeclast-poe2',
                        componentType: 'BuildDiffCard',
                        properties: { proposalId: propId },
                      },
                    ],
                  },
                },
              ],
            }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 1100, outputTokens: 80 });
        return;
      }

      emit({
        requestId: req.requestId,
        kind: 'text_delta',
        text: '11개 AI 코치 도구를 모두 실행해 빌드 계산, 시간 상실 주얼 배치, 경로석 제외 정규식, 패시브 경로 제안을 검증했습니다.',
      });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 1200, outputTokens: 60 });
    });

    const result = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'openai_api', model: 'gpt-5.4-eval-mock' },
      history: [],
      userText: '현재 빌드 전체 진단하고 최적화 제안해 줘',
      onUpdate: () => {},
      onRegisterProposal: (p) => proposals.push(p),
    });

    expect(result.status).toBe('done');
    expect(result.toolTraces.every((t) => t.status === 'ok')).toBe(true);
    const executedToolNames = [...new Set(result.toolTraces.map((t) => t.name))].sort();
    const expectedAllToolNames = AI_TOOL_DEFS.map((t) => t.name).sort();
    expect(executedToolNames).toEqual(expectedAllToolNames);

    expect(proposals.length).toBeGreaterThanOrEqual(1);
    const integratedProposal = proposals.find((proposal) => proposal.titleKo === '11개 전체 도구 통합 검증 제안')!;
    expect(integratedProposal).toBeDefined();
    const applied = applyBuildProposal(bundle, resolved.state, integratedProposal);
    expect(applied.ok).toBe(true);
    expect(applied.nextState).toBeDefined();

    const beforeRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, resolved.state);
    const afterRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, applied.nextState!);
    for (const d of integratedProposal.deltas) {
      expect(d.before).toBe(Number(beforeRep[d.key as keyof typeof beforeRep]));
      expect(d.after).toBe(Number(afterRep[d.key as keyof typeof afterRep]));
      expect(d.delta).toBe(d.after - d.before);
    }
    expect(auditIllegalNodes(bundle.tree, resolved.state, integratedProposal, applied.nextState!)).toEqual([]);
  });

  it('detects foreign class starts, foreign ascendancies, and orphan nodes in auditIllegalNodes', () => {
    const resolved = resolveBuildPreset(bundle.tree, BUILD_PRESETS[0]);
    const otherClassStart = bundle.tree.classes.find((c) => c.id !== 'Druid' && c.startNodeId)?.startNodeId;
    if (otherClassStart === undefined) throw new Error('eval fixture is missing a foreign class start');
    const foreignAscNode = Object.values(bundle.tree.nodes).find((n) => n.asc && n.asc !== 'Shaman')!.id;
    const orphanCandidate = Object.values(bundle.tree.nodes).find(
      (n) =>
        !n.asc &&
        n.kind === 'notable' &&
        !resolved.state.allocatedNodeIds.includes(n.id) &&
        n.adj.every((nb) => !resolved.state.allocatedNodeIds.includes(nb)),
    )!.id;

    const syntheticAfter = structuredClone(resolved.state);
    syntheticAfter.allocatedNodeIds = [
      ...syntheticAfter.allocatedNodeIds,
      otherClassStart,
      foreignAscNode,
      orphanCandidate,
    ];
    const syntheticProposal: BuildProposal = {
      id: 'bad-prop',
      titleKo: '불법 노드 테스트',
      summaryKo: '',
      status: 'pending',
      createdAt: Date.now(),
      baseFingerprint: 'x',
      operations: [
        { kind: 'allocate_node_path', nodeId: otherClassStart },
        { kind: 'allocate_node_path', nodeId: foreignAscNode },
      ],
      changesKo: [],
      deltas: [],
    };
    const reasons = auditIllegalNodes(bundle.tree, resolved.state, syntheticProposal, syntheticAfter);
    expect(reasons.some((r) => r.includes('foreign class start'))).toBe(true);
    expect(reasons.some((r) => r.includes('foreign ascendancy'))).toBe(true);
    expect(reasons.some((r) => r.includes('orphan'))).toBe(true);
  });

  it(
    'passes all 40 preset scenarios on local_coach with 0% illegal nodes, 100% goal attainment, 100% delta match, and 100% Korean accuracy',
    async () => {
      const card = await runEvalSuite({ transport: 'local_coach', bundle });
      const failures = card.outcomes.filter(
        (o) => !o.goalPassed || !o.koreanTermPassed || o.illegalNodeReasons.length > 0 || !o.deltaExactMatch || !o.staleRejectionVerified,
      );
      expect(failures, JSON.stringify(failures.map((f) => ({
        id: f.scenarioId,
        goalPassed: f.goalPassed,
        goalDetail: f.goalDetail,
        koPassed: f.koreanTermPassed,
        koDetail: f.koreanTermDetail,
        illegal: f.illegalNodeReasons,
        delta: f.deltaExactMatch,
        stale: f.staleRejectionVerified,
      })), null, 2)).toEqual([]);

      expect(card.totalScenarios).toBe(40);
      expect(card.coveredPresetIds).toHaveLength(BUILD_PRESETS.length);
      expect(card.illegalNodeProposalRatePct).toBe(0);
      expect(card.goalAttainmentRatePct).toBe(100);
      expect(card.dpsEhpGoalAttainmentPct).toBe(100);
      expect(card.proposalDeltaExactMatchPct).toBe(100);
      expect(card.staleRejectionRatePct).toBe(100);
      expect(card.koreanTermAccuracyPct).toBe(100);
    },
    30_000,
  );

  it(
    'passes all 40 preset scenarios with mock_tool_calling transport, 0% illegal nodes, and 100% goal attainment',
    async () => {
      const card = await runEvalSuite({ transport: 'mock_tool_calling', bundle });
      const failures = card.outcomes.filter(
        (o) => !o.goalPassed || !o.koreanTermPassed || o.illegalNodeReasons.length > 0 || !o.deltaExactMatch || !o.staleRejectionVerified,
      );
      expect(failures, JSON.stringify(failures.map((f) => ({
        id: f.scenarioId,
        goalPassed: f.goalPassed,
        goalDetail: f.goalDetail,
        koPassed: f.koreanTermPassed,
        koDetail: f.koreanTermDetail,
        illegal: f.illegalNodeReasons,
      })), null, 2)).toEqual([]);

      expect(card.totalScenarios).toBe(40);
      expect(card.coveredPresetIds).toHaveLength(BUILD_PRESETS.length);
      expect(card.illegalNodeProposalRatePct).toBe(0);
      expect(card.goalAttainmentRatePct).toBe(100);
      expect(card.dpsEhpGoalAttainmentPct).toBe(100);
      expect(card.proposalDeltaExactMatchPct).toBe(100);
      expect(card.staleRejectionRatePct).toBe(100);
      expect(card.koreanTermAccuracyPct).toBe(100);
    },
    30_000,
  );
});

describe.runIf(process.env.AI_COACH_EVAL === '1')('AI_COACH_EVAL=1 Scoring Benchmark & Live LLM Runner', () => {
  it(
    'prints scored benchmark summary (and runs live LLM evaluation when OPENAI_API_KEY or ANTHROPIC_API_KEY is configured)',
    async () => {
      const limit = Number(process.env.AI_COACH_EVAL_LIMIT || '0');
      const selectedScenarios = limit > 0 ? EVAL_SCENARIOS.slice(0, limit) : EVAL_SCENARIOS;

      const localCard = await runEvalSuite({ transport: 'local_coach', scenarios: selectedScenarios, bundle });
      const mockCard = await runEvalSuite({ transport: 'mock_tool_calling', scenarios: selectedScenarios, bundle });

      console.log('\n' + formatEvalScorecard(localCard));
      console.log('\n' + formatEvalScorecard(mockCard));

      const reportPayload: Record<string, unknown> = {
        generatedAt: new Date().toISOString(),
        local_coach: localCard,
        mock_tool_calling: mockCard,
      };

      const liveConfig = createLiveLlmEvalHandler();
      if (liveConfig) {
        console.log(`\nRunning live LLM eval (${liveConfig.provider} · ${liveConfig.model}) on ${selectedScenarios.length} scenario(s)...`);
        const liveCard = await runEvalSuite({ transport: 'live_llm', scenarios: selectedScenarios, bundle });
        console.log('\n' + formatEvalScorecard(liveCard));
        reportPayload.live_llm = liveCard;

        expect(liveCard.illegalNodeProposalRatePct).toBe(0);
        expect(liveCard.proposalDeltaExactMatchPct).toBe(100);
        expect(liveCard.staleRejectionRatePct).toBe(100);
        expect(liveCard.goalAttainmentRatePct).toBeGreaterThanOrEqual(80);
        expect(liveCard.koreanTermAccuracyPct).toBeGreaterThanOrEqual(85);
      } else {
        console.log(
          '\n[AI_COACH_EVAL] OPENAI_API_KEY / ANTHROPIC_API_KEY 미설정 — 결정적 local_coach 및 mock_tool_calling 40-시나리오 채점 완료. 실제 LLM 채점은 OPENAI_API_KEY=... AI_COACH_EVAL=1 npm run eval:ai 로 실행하세요.',
        );
      }

      const outPath = process.env.AI_COACH_EVAL_OUT?.trim();
      if (outPath) {
        fs.writeFileSync(outPath, JSON.stringify(reportPayload, null, 2), 'utf8');
      }

      expect(localCard.illegalNodeProposalRatePct).toBe(0);
      expect(mockCard.illegalNodeProposalRatePct).toBe(0);
      expect(localCard.goalAttainmentRatePct).toBe(100);
      expect(mockCard.goalAttainmentRatePct).toBe(100);
    },
    180_000,
  );
});
