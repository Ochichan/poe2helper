import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAiContextBlock, buildPoE2SystemPrompt } from '../src/ai/contextBuilder';
import * as toolRegistry from '../src/ai/toolRegistry';
import { runAiTurn } from '../src/ai/orchestrator';
import {
  applyBuildProposal,
  applyProposalOperationsToClone,
  fingerprintBuildState,
  previewProposalOnState,
  rebaseBuildProposal,
  simulateBuildProposal,
} from '../src/ai/proposalEngine';
import { AI_TOOL_DEFS, executeAiTool, executeAiToolAsync } from '../src/ai/toolRegistry';
import { setPob2Transport } from '../src/services/pob2Bridge';
import { createAppStartupPob2State, createInitialPob2State } from '../src/data/pob2Defaults';
import { POE2_UNIQUE_ITEMS } from '../src/data/poe2ItemCatalog';
import { SAMPLE_CLIPBOARD_ITEMS } from '../src/data/reforgeData';
import { buildInitialAllocatedNodesForClass, calculatePob2Build } from '../src/engine/pob2Engine';
import { setMockAiStreamHandler } from '../src/services/aiBridge';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { AppStore } from '../src/store/useAppStore';
import { AI_MODELS, DEFAULT_AI_SETTINGS, isValidModelId, supportsReasoningModel, type BuildProposal } from '../src/types/ai';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-socketables.json'), 'utf8')),
};

function makeMinimalStore(): AppStore {
  const base = createInitialPob2State();
  const init = buildInitialAllocatedNodesForClass(bundle.tree, base.classId, base.ascendancyId);
  const pob2State = { ...base, allocatedNodeIds: init.allocatedNodeIds };
  const pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State);

  return {
    activeView: 'ai',
    buildSubTab: 'tree',
    selectedLeague: 'Conquerors of Wraeclast',
    pob2Bundle: bundle,
    pob2State,
    pob2Report,
    deathLogs: [
      {
        id: 'd-1',
        timestamp: '15:10',
        zone: 'T15 정복자 요새',
        damageType: '카오스',
        mapModNote: '카오스 피해 추가',
      },
    ],
    deathAnalysis: { total: 1, unclassified: 0, deathsPerHour: 1.5, byDamage: [], byContent: [], byMod: [], gaps: [] },
    parsedItem: null,
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: 'test',
      updatedAt: '2026-12-09T00:00:00Z',
      items: [{ id: 'divine', nameKo: '신성한 오브', priceEx: 112, change24h: 4.2, volumeLevel: '높음', trend: [110, 112], category: 'currency' }],
    },
  } as unknown as AppStore;
}

afterEach(() => {
  setMockAiStreamHandler(null);
});

describe('AI Build Coach Context, Tools, Proposal Simulation, and Multi-Turn Orchestrator', () => {
  it('builds PoE 2 1.0 system prompt and respects context slice toggles', () => {
    const store = makeMinimalStore();
    const prompt = buildPoE2SystemPrompt('1.0', 'auto');
    expect(prompt).toContain('1.0');
    expect(prompt).toContain('propose_build_changes');
    expect(prompt).toContain('render_a2ui_surface');

    const fullCtx = buildAiContextBlock(store, {
      buildSummary: true,
      gearAndGaps: true,
      recentDeaths: true,
      appraisedItem: false,
    });
    expect(fullCtx).toContain('[현재 빌드 요약]');
    expect(fullCtx).toContain('[장비 요약 & 결손]');
    expect(fullCtx).toContain('[최근 사망 로그');

    const slimCtx = buildAiContextBlock(store, {
      buildSummary: false,
      gearAndGaps: false,
      recentDeaths: false,
      appraisedItem: false,
    });
    expect(slimCtx).not.toContain('[현재 빌드 요약]');
    expect(slimCtx).not.toContain('[최근 사망 로그');
  });

  it.each(['거래 매물 추천해줘', '예산 1.5 Divine으로 거래 매물 추천해줘', '25 Ex 거래 매물 추천해줘'])(
    'preserves ordinary trade advice with saved listings: %s', async (userText) => {
      const store = makeMinimalStore();
      store.listingCandidates = [{ id: 'wand', slotId: 'weapon', league: store.selectedLeague, priceEx: 18,
        rawText: SAMPLE_CLIPBOARD_ITEMS[0].text, observedAt: '2026-12-11T05:30:00Z' }];
      const result = await runAiTurn({ store, userText, history: [], settings: DEFAULT_AI_SETTINGS,
        onUpdate: () => {}, onRegisterProposal: () => {} });
      expect(result.toolTraces.map(trace => trace.name)).toContain('compute_trade_weights');
    },
  );

  it.each([
    ['저장한 매물 조합 25 Ex, 방어도 고려하되 DPS 우선. 화염 저항 90% 옵션', { objective: 'dps' }],
    ['저장 매물 비교 25 Ex, 원소 저항 25% 이상 붙은 장갑 옵션', { objective: 'balanced' }],
    ['후보 매물 비교 25 Ex, 딜도 보되 목표 생존, 원소 저항 65% 이상', { objective: 'ehp', minEleResPct: 65 }],
    ['[저장 매물 조합] 예산 25 Ex · 목표 balanced · 최소 원소 저항 0%', { objective: 'balanced', minEleResPct: 0 }],
  ] as const)('passes the requested goal and explicit elemental floor: %s', async (userText, expected) => {
    const tool = vi.spyOn(toolRegistry, 'executeAiToolAsync');
    try {
      await runAiTurn({ store: makeMinimalStore(), userText, history: [], settings: DEFAULT_AI_SETTINGS,
        onUpdate: () => {}, onRegisterProposal: () => {} });
      expect(tool.mock.calls[0]?.slice(0, 2)).toEqual(['optimize_listing_combinations', { budgetEx: 25, ...expected }]);
    } finally {
      tool.mockRestore();
    }
  });

  it('compares only saved quotes in the selected league and applies the exact quoted item on approval', async () => {
    const store = makeMinimalStore();
    store.pob2State = createAppStartupPob2State();
    const rawText = 'Item Class: Wands\nRarity: Rare\nStorm Sovereign\nAttuned Wand\n--------\n+5 to Level of all Spell Skills\n118% increased Spell Damage\n26% increased Cast Speed\n52% increased Critical Hit Chance\n+44% to Critical Damage Bonus\nGain 24% of Damage as Extra Elemental Damage';
    const quote = { id: 'wand', league: store.selectedLeague, slotId: 'weapon' as const, priceEx: 18, rawText,
      observedAt: '2026-12-11T05:30:00Z' };
    store.listingCandidates = [quote, { ...quote, league: 'Standard', priceEx: 1, id: 'other-league' }];
    const params = { store, history: [], settings: DEFAULT_AI_SETTINGS, onUpdate: () => {} };
    const proposals: BuildProposal[] = [];
    const result = await runAiTurn({ ...params, userText: '[저장 매물 조합] 예산 18 Ex · 목표 dps',
      onRegisterProposal: p => proposals.push(p) });
    expect(result.content).toContain('후보 매물 1개');
    expect(result.content).toContain('전체 탐색 2조합');
    expect(result.content).toContain(quote.observedAt);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].operations).toEqual([expect.objectContaining({ rawText, priceEx: 18 })]);
    const applied = applyBuildProposal(bundle, store.pob2State, proposals[0]);
    expect(applied.nextState?.gear.weapon.rawText).toBe(rawText);
    expect(store.pob2State.gear.weapon.rawText).not.toBe(rawText);
    const cheaperOnly = await executeAiToolAsync('optimize_listing_combinations', { budgetEx: 5 }, store);
    expect(cheaperOnly.summaryKo).toContain('현재 장비 유지');
    expect(cheaperOnly.createdProposal).toBeUndefined();
    const noSolution = await executeAiToolAsync('optimize_listing_combinations', { budgetEx: 18, minEleResPct: 150 }, store);
    expect(noSolution.createdProposal).toBeUndefined();
    expect(noSolution.summaryKo).toContain('조건을 충족한 결과가 없습니다');
  });

  it('simulates declarative build proposals with verified Before/After deltas and rejects invalid ops safely', () => {
    const store = makeMinimalStore();
    const notable = Object.values(bundle.tree.nodes).find(
      (n) => n.kind === 'notable' && !n.asc && !store.pob2State.allocatedNodeIds.includes(n.id),
    )!;
    const headhunter = POE2_UNIQUE_ITEMS.find((u) => u.id === 'uniq-headhunter')!;

    const sim = simulateBuildProposal(
      bundle,
      store.pob2State,
      '성유 + 고유 허리띠 업그레이드',
      '생존력과 DPS 변화를 검증했습니다.',
      [
        { kind: 'set_anoint', nodeId: notable.id },
        { kind: 'equip_unique', slotId: 'belt', uniqueId: headhunter.id },
        { kind: 'set_notes', notes: '검증 메모' },
      ],
    );

    expect(sim.ok).toBe(true);
    expect(sim.proposal).toBeDefined();
    expect(sim.proposal!.changesKo).toHaveLength(3);
    expect(sim.proposal!.deltas.length).toBeGreaterThanOrEqual(2);
    expect(sim.proposal!.baseFingerprint).toBe(fingerprintBuildState(store.pob2State));
    expect(sim.proposal!.simulatedState?.notes).toBe('검증 메모');
    expect(simulateBuildProposal(bundle, store.pob2State, '패치 전환', '', [{ kind: 'switch_patch_mode', mode: '1.0' }]).ok).toBe(false);
    expect(sim.proposal!.simulatedState?.anointedNodeId).toBe(notable.id);
    expect(sim.proposal!.simulatedState?.gear.belt.nameKo).toContain('헤드헌터');

    const reapplied = applyProposalOperationsToClone(bundle, store.pob2State, sim.proposal!.operations);
    expect(reapplied.nextState.anointedNodeId).toBe(notable.id);

    const bad = simulateBuildProposal(bundle, store.pob2State, '잘못된 제안', '', [
      { kind: 'allocate_node_path', nodeId: 'nonexistent-node-999999' },
    ]);
    expect(bad.ok).toBe(false);
    expect(bad.errorKo).toBeTruthy();
  });

  it('executes every curated read/compute/proposal/A2UI tool cleanly against live PoE 2 data', () => {
    const store = makeMinimalStore();
    expect(executeAiTool('get_calcs_breakdown', { section: 'all' }, store).ok).toBe(true);
    expect(executeAiTool('rank_passive_nodes', { metric: 'dps', limit: 4 }, store).ok).toBe(true);
    expect(executeAiTool('search_passive_nodes', { query: 'chaos', limit: 4 }, store).ok).toBe(true);
    expect(executeAiTool('search_gems_and_gear', { kind: 'unique', query: 'headhunter' }, store).ok).toBe(true);
    expect(executeAiTool('search_gems_and_gear', { kind: 'support', query: 'lightning' }, store).ok).toBe(true);
    expect(executeAiTool('evaluate_all_skills', {}, store).ok).toBe(true);
    expect(executeAiTool('compute_trade_weights', { slotId: 'weapon', objective: 'dps' }, store).ok).toBe(true);
    expect(executeAiTool('compare_item_text', { rawText: SAMPLE_CLIPBOARD_ITEMS[0].text }, store).ok).toBe(true);
    expect(executeAiTool('generate_vendor_regex', { lang: 'ko' }, store).ok).toBe(true);
    expect(executeAiTool('search_poe2_knowledge', { topic: 'cheatsheets' }, store).ok).toBe(true);
    expect(executeAiTool('search_poe2_knowledge', { topic: 'deaths' }, store).ok).toBe(true);
    expect(executeAiTool('search_poe2_knowledge', { topic: 'atlas' }, store).ok).toBe(true);
    expect(executeAiTool('search_poe2_knowledge', { topic: 'market' }, store).ok).toBe(true);
  });

  it('runs a full multi-turn tool-calling + A2UI + BuildProposal streaming turn via mock LLM transport', async () => {
    const store = makeMinimalStore();
    const proposals: BuildProposal[] = [];
    let turnCount = 0;

    setMockAiStreamHandler(async (req, emit) => {
      turnCount++;
      if (turnCount === 1) {
        emit({ requestId: req.requestId, kind: 'status', text: '패시브 효율 계산 중…' });
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: 'call_rank_1',
            name: 'rank_passive_nodes',
            argumentsJson: JSON.stringify({ metric: 'dps', limit: 3 }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 320, outputTokens: 45 });
        return;
      }
      if (turnCount === 2) {
        const lastToolMsg = [...req.messages].reverse().find((m) => m.role === 'tool');
        const parsed = JSON.parse(lastToolMsg!.content);
        const topNodeId = parsed.data.nodes[0].nodeId as string;
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: 'call_prop_2',
            name: 'propose_build_changes',
            argumentsJson: JSON.stringify({
              titleKo: '실측 1순위 패시브 경로',
              summaryKo: 'DPS 최상위 노드를 할당합니다.',
              operations: [{ kind: 'allocate_node_path', nodeId: topNodeId }],
            }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 610, outputTokens: 70 });
        return;
      }
      const propToolMsg = [...req.messages].reverse().find((m) => m.role === 'tool');
      const propId = JSON.parse(propToolMsg!.content).data.proposalId as string;
      emit({
        requestId: req.requestId,
        kind: 'text_delta',
        text: '실측 계산기 기준으로 가장 효율이 높은 패시브 경로를 시뮬레이션했습니다.\n\n```a2ui\n' +
          JSON.stringify({
            protocolVersion: '1.0',
            agent_to_renderer: {
              type: 'createSurface',
              surfaceId: 'mock-diff-surface',
              components: [
                {
                  id: 'root',
                  '@catalogId': 'wraeclast-poe2',
                  componentType: 'BuildDiffCard',
                  properties: { proposalId: propId },
                },
              ],
            },
          }) +
          '\n```',
      });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 820, outputTokens: 110 });
    });

    const result = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'openai_siwc', model: 'gpt-5.4' },
      history: [],
      userText: 'DPS 가장 많이 오르는 다음 패시브 추천하고 제안해 줘',
      onUpdate: () => {},
      onRegisterProposal: (p) => proposals.push(p),
    });

    expect(turnCount).toBe(3);
    expect(result.status).toBe('done');
    expect(result.toolTraces).toHaveLength(2);
    expect(proposals).toHaveLength(1);
    expect(result.proposalIds).toEqual([proposals[0].id]);
    expect(result.surfaces).toHaveLength(1);
    expect(result.surfaces[0].components.root.componentType).toBe('BuildDiffCard');
    expect(result.content).toContain('실측 계산기 기준');
    expect(result.content).not.toContain('```a2ui');
    expect(result.usage?.inputTokens).toBe(320 + 610 + 820);
  });

  it('runs built-in local_coach across consultation form, death analysis, trade weights, and passive proposal intents', async () => {
    const store = makeMinimalStore();
    const prompts = [
      '새 빌드 상담 폼 열어 줘',
      '최근 사망 로그 분석해 줘',
      '무기 업그레이드 거래 가중치 계산해 줘',
      '1.0 정복자 보스 치트시트 알려 줘',
      '서포트 젬 링크 최적화해 줘',
      '다음 패시브 포인트 DPS 효율 추천해 줘',
    ];
    for (const prompt of prompts) {
      const registered: BuildProposal[] = [];
      const res = await runAiTurn({
        store,
        settings: DEFAULT_AI_SETTINGS,
        history: [],
        userText: prompt,
        onUpdate: () => {},
        onRegisterProposal: (p) => registered.push(p),
      });
      expect(res.status).toBe('done');
      expect(res.surfaces.length).toBeGreaterThan(0);
      expect(res.toolTraces.length).toBeGreaterThan(0);
    }
  });

  it('detects single-node swaps and in-place gear mod edits in fingerprintBuildState', () => {
    const store = makeMinimalStore();
    const fpBase = fingerprintBuildState(store.pob2State);

    const swappedNodes = structuredClone(store.pob2State);
    const otherNode = Object.keys(bundle.tree.nodes).find(
      (id) => !swappedNodes.allocatedNodeIds.includes(id),
    )!;
    swappedNodes.allocatedNodeIds[swappedNodes.allocatedNodeIds.length - 1] = otherNode;
    expect(fingerprintBuildState(swappedNodes)).not.toBe(fpBase);

    const editedMod = structuredClone(store.pob2State);
    editedMod.gear.weapon.modLines = [...editedMod.gear.weapon.modLines];
    editedMod.gear.weapon.modLines[0] = '+999 to maximum Life';
    expect(fingerprintBuildState(editedMod)).not.toBe(fpBase);
  });

  it('turns submitted consultation form conditions into a simulated BuildDiffCard instead of re-displaying the form', async () => {
    const store = makeMinimalStore();
    const proposals: BuildProposal[] = [];
    const res = await runAiTurn({
      store,
      settings: DEFAULT_AI_SETTINGS,
      history: [],
      userText:
        '[빌드 상담 선택 조건] goal: 피나클 보스 특화 · defense: 에너지 보호막 + 회피 · budgetEx: 150 — 이 조건에 맞춰 현재 빌드 최적화 제안을 시뮬레이션해 줘.',
      onUpdate: () => {},
      onRegisterProposal: (p) => proposals.push(p),
    });
    expect(res.status).toBe('done');
    expect(proposals.length).toBeGreaterThan(0);
    const compTypes = Object.values(res.surfaces[0].components).map((c) => c.componentType);
    expect(compTypes).toContain('BuildDiffCard');
    expect(compTypes).toContain('TradeSearchCard');
    expect(compTypes).not.toContain('ChoiceChips');
    expect(res.content).toContain('150 Ex');
  });

  it('rejects runAiTurn when an in-band stream error event arrives', async () => {
    const store = makeMinimalStore();
    setMockAiStreamHandler(async (req, emit) => {
      emit({ requestId: req.requestId, kind: 'text_delta', text: '부분 텍스트' });
      emit({ requestId: req.requestId, kind: 'error', text: 'Upstream quota exceeded' });
    });

    await expect(
      runAiTurn({
        store,
        settings: { ...DEFAULT_AI_SETTINGS, provider: 'openai_siwc', model: 'gpt-5.4' },
        history: [],
        userText: '테스트 오류 확인',
        onUpdate: () => {},
        onRegisterProposal: () => {},
      }),
    ).rejects.toThrow('Upstream quota exceeded');
  });

  it('runs a claude_cli sandboxed MCP turn with tool traces, BuildProposal, and A2UI BuildDiffCard', async () => {
    const store = makeMinimalStore();
    const proposals: BuildProposal[] = [];

    setMockAiStreamHandler(async (req, emit, invokeMcpTool) => {
      expect(req.provider).toBe('claude_cli');
      expect(invokeMcpTool).toBeDefined();

      emit({ requestId: req.requestId, kind: 'status', text: 'PoE 2 MCP 도구 호출 · rank_passive_nodes' });
      const rankReply = await invokeMcpTool!('rank_passive_nodes', { metric: 'dps', limit: 3 });
      expect(rankReply.isError).toBe(false);
      const rankData = JSON.parse(rankReply.resultJson);
      const topNodeId = rankData.data.nodes[0].nodeId as string;

      const propReply = await invokeMcpTool!('propose_build_changes', {
        titleKo: 'Claude CLI MCP 1순위 노드 제안',
        summaryKo: '샌드박스 MCP 시뮬레이션 결과입니다.',
        operations: [{ kind: 'allocate_node_path', nodeId: topNodeId }],
      });
      expect(propReply.isError).toBe(false);
      const propId = JSON.parse(propReply.resultJson).data.proposalId as string;

      const uiReply = await invokeMcpTool!('render_a2ui_surface', {
        envelopes: [
          {
            protocolVersion: '1.0',
            agent_to_renderer: {
              type: 'createSurface',
              surfaceId: 'claude-mcp-diff',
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
      });
      expect(uiReply.isError).toBe(false);

      emit({ requestId: req.requestId, kind: 'text_delta', text: 'Claude 구독 샌드박스 MCP로 검증한 최적 노드입니다.' });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 1180, outputTokens: 210 });
    });

    const result = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'claude_cli', model: 'sonnet' },
      history: [],
      userText: 'Claude 구독으로 다음 DPS 패시브 최적화해 줘',
      onUpdate: () => {},
      onRegisterProposal: (p) => proposals.push(p),
    });

    expect(result.status).toBe('done');
    expect(result.toolTraces).toHaveLength(3);
    expect(result.toolTraces.map((t) => t.name)).toEqual([
      'rank_passive_nodes',
      'propose_build_changes',
      'render_a2ui_surface',
    ]);
    expect(proposals).toHaveLength(1);
    expect(result.proposalIds).toEqual([proposals[0].id]);
    expect(result.surfaces).toHaveLength(1);
    expect(result.surfaces[0].components.root.componentType).toBe('BuildDiffCard');
    expect(result.usage).toEqual({ inputTokens: 1180, outputTokens: 210 });
  });

  it('keeps Rust wraeclast_ctl::mcp::ALLOWED_MCP_TOOLS strictly in sync with TypeScript AI_TOOL_DEFS', () => {
    const mcpRs = fs.readFileSync(
      path.resolve(process.cwd(), 'src-tauri', 'cli', 'src', 'mcp.rs'),
      'utf8',
    );
    const match = mcpRs.match(/pub const ALLOWED_MCP_TOOLS:\s*&\[&str\]\s*=\s*&\[([\s\S]*?)\];/);
    expect(match).not.toBeNull();
    const rustTools = [...match![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const authoring = mcpRs.match(/pub const BUILD_AUTHORING_TOOLS:\s*&\[&str\]\s*=\s*&\[([\s\S]*?)\];/);
    expect(authoring).not.toBeNull();
    const editTools = [...authoring![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(editTools).toEqual(['list_build_actions', 'run_build_action', 'export_build_guides']);
    expect([...editTools, ...rustTools]).toEqual(AI_TOOL_DEFS.map((t) => t.name));
  });

  it('includes GPT-6 fallback models and validates reasoning support and model IDs', () => {
    const siwcIds = AI_MODELS.filter((m) => m.provider === 'openai_siwc').map((m) => m.id);
    expect(siwcIds).toContain('gpt-6.2-astra');
    expect(siwcIds).toContain('gpt-6.2-sol');
    expect(siwcIds).toContain('gpt-6-luna');

    expect(supportsReasoningModel('openai_siwc', 'gpt-6.2-astra')).toBe(true);
    expect(supportsReasoningModel('openai_api', 'gpt-7-preview')).toBe(true);
    expect(supportsReasoningModel('openai_api', 'o5-mini')).toBe(true);
    expect(supportsReasoningModel('openai_api', 'codex-mini')).toBe(true);
    expect(supportsReasoningModel('openai_api', 'gpt-4.1')).toBe(false);
    expect(supportsReasoningModel('openai_api', 'gpt-4o')).toBe(false);
    expect(supportsReasoningModel('claude_cli', 'sonnet')).toBe(true);
    expect(supportsReasoningModel('claude_cli', 'haiku')).toBe(false);
    expect(supportsReasoningModel('local_coach', 'poe2-local-coach')).toBe(false);

    expect(isValidModelId('gpt-6.2-astra')).toBe(true);
    expect(isValidModelId('o5-mini')).toBe(true);
    expect(isValidModelId('ft:gpt-4.1:org:v1')).toBe(true);
    expect(isValidModelId('')).toBe(false);
    expect(isValidModelId('bad model')).toBe(false);
    expect(isValidModelId('openai_siwc::gpt-6')).toBe(false);
    expect(isValidModelId('--flag-injection')).toBe(false);
    expect(isValidModelId('claude/invalid')).toBe(false);
    expect(isValidModelId('한글모델')).toBe(false);
    expect(isValidModelId('a'.repeat(81))).toBe(false);
  });

  it('rejects unrenderable render_a2ui_surface envelopes so the model gets immediate error feedback', () => {
    const store = makeMinimalStore();
    const bad = executeAiTool('render_a2ui_surface', {
      envelopes: [{ unknownKey: { foo: 'bar' } }, { createSurface: { surfaceId: 'empty-only' } }],
    }, store);
    expect(bad.ok).toBe(false);
    expect((bad.data as { rendered: number; error: string }).rendered).toBe(0);
    expect((bad.data as { error: string }).error).toContain('createSurface');

    const good = executeAiTool('render_a2ui_surface', {
      envelopes: [
        { createSurface: { surfaceId: 'consult-3env', rootId: 'card' } },
        {
          updateComponents: {
            surfaceId: 'consult-3env',
            components: [
              { id: 'card', component: 'Card', title: '1.0 상담 폼', child: 'chips' },
              { id: 'chips', component: 'ChoiceChips', label: '목표', value: '@path:/goal', options: ['맵핑', '보스'] },
            ],
          },
        },
        { updateDataModel: { surfaceId: 'consult-3env', dataModel: { goal: '보스' } } },
      ],
    }, store);
    expect(good.ok).toBe(true);
    expect((good.data as { rendered: number }).rendered).toBe(1);

    const dataModelOnly = executeAiTool('render_a2ui_surface', {
      envelopes: [
        {
          protocolVersion: '1.0',
          agent_to_renderer: {
            type: 'updateDataModel',
            surfaceId: 'consult-3env',
            path: '/budgetEx',
            value: 200,
          },
        },
      ],
    }, store);
    expect(dataModelOnly.ok).toBe(true);
    expect(dataModelOnly.a2uiEnvelopes).toHaveLength(1);

    const deleteOnly = executeAiTool('render_a2ui_surface', {
      envelopes: [
        {
          protocolVersion: '1.0',
          agent_to_renderer: {
            type: 'deleteSurface',
            surfaceId: 'consult-3env',
          },
        },
      ],
    }, store);
    expect(deleteOnly.ok).toBe(true);
    expect(deleteOnly.a2uiEnvelopes).toHaveLength(1);

    // Mixed batch: deleting surface 'b' must NOT exempt broken createSurface for surface 'a'
    const brokenRenderWithOtherDelete = executeAiTool('render_a2ui_surface', {
      envelopes: [
        { createSurface: { surfaceId: 'a', components: [] } },
        { deleteSurface: { surfaceId: 'b' } },
      ],
    }, store);
    expect(brokenRenderWithOtherDelete.ok).toBe(false);
    expect(brokenRenderWithOtherDelete.a2uiEnvelopes).toBeUndefined();
    expect((brokenRenderWithOtherDelete.data as { failedSurfaceIds?: string[] }).failedSurfaceIds).toEqual(['a']);

    // Chronological order: deleting 'a' BEFORE a broken createSurface('a') must still fail
    const deleteThenBrokenCreateSameId = executeAiTool('render_a2ui_surface', {
      envelopes: [
        { deleteSurface: { surfaceId: 'a' } },
        { createSurface: { surfaceId: 'a', components: [] } },
      ],
    }, store);
    expect(deleteThenBrokenCreateSameId.ok).toBe(false);
    expect((deleteThenBrokenCreateSameId.data as { failedSurfaceIds?: string[] }).failedSurfaceIds).toEqual(['a']);

    // Partial failure: one valid surface + one broken surface must reject the whole batch and report rendered: 0
    const partialBroken = executeAiTool('render_a2ui_surface', {
      envelopes: [
        { createSurface: { surfaceId: 'ok-s', components: [{ id: 'root', component: 'Text', text: 'hi' }] } },
        { createSurface: { surfaceId: 'bad-s', components: [] } },
      ],
    }, store);
    expect(partialBroken.ok).toBe(false);
    expect(partialBroken.a2uiEnvelopes).toBeUndefined();
    expect((partialBroken.data as { rendered: number }).rendered).toBe(0);
    expect((partialBroken.data as { failedSurfaceIds?: string[] }).failedSurfaceIds).toEqual(['bad-s']);

    // Same-surface create then delete is exempt, and delete old + valid create new succeeds
    const createThenDeleteSameId = executeAiTool('render_a2ui_surface', {
      envelopes: [
        { createSurface: { surfaceId: 'temp', components: [] } },
        { deleteSurface: { surfaceId: 'temp' } },
      ],
    }, store);
    expect(createThenDeleteSameId.ok).toBe(true);

    const replaceOldWithValidNew = executeAiTool('render_a2ui_surface', {
      envelopes: [
        { deleteSurface: { surfaceId: 'old' } },
        { createSurface: { surfaceId: 'new', components: [{ id: 'root', component: 'Text', text: 'ready' }] } },
      ],
    }, store);
    expect(replaceOldWithValidNew.ok).toBe(true);
    expect((replaceOldWithValidNew.data as { rendered: number; surfaceIds: string[] }).rendered).toBe(1);
    expect((replaceOldWithValidNew.data as { surfaceIds: string[] }).surfaceIds).toEqual(['new']);

    // Dispatch parity: unrecognized v1 type falls through to keyed createSurface identically in apply & inspect
    const fallthroughEnvelope = executeAiTool('render_a2ui_surface', {
      envelopes: [
        {
          type: 'unknownCustomType',
          surfaceId: 'ignored',
          createSurface: {
            surfaceId: 'fallback-s',
            components: [{ id: 'root', component: 'Text', text: 'ok' }],
          },
        },
      ],
    }, store);
    expect(fallthroughEnvelope.ok).toBe(true);
    expect((fallthroughEnvelope.data as { surfaceIds: string[] }).surfaceIds).toEqual(['fallback-s']);
  });

  it('previews and rebases stale sibling proposals cleanly without weakening stale apply rejection', () => {
    const store = makeMinimalStore();
    const unallocNotables = Object.values(bundle.tree.nodes)
      .filter((n) => n.kind === 'notable' && !n.asc && !store.pob2State.allocatedNodeIds.includes(n.id))
      .slice(0, 2);
    expect(unallocNotables.length).toBe(2);

    const simA = simulateBuildProposal(bundle, store.pob2State, '1안', '첫 번째 경로', [
      { kind: 'allocate_node_path', nodeId: unallocNotables[0].id },
    ]);
    const simB = simulateBuildProposal(bundle, store.pob2State, '2안', '두 번째 경로', [
      { kind: 'allocate_node_path', nodeId: unallocNotables[1].id },
    ]);
    expect(simA.ok && simA.proposal).toBeTruthy();
    expect(simB.ok && simB.proposal).toBeTruthy();

    // Apply proposal A -> current build changes -> proposal B becomes stale
    const afterA = applyBuildProposal(bundle, store.pob2State, simA.proposal!);
    expect(afterA.ok && afterA.nextState).toBeTruthy();
    const staleTryB = applyBuildProposal(bundle, afterA.nextState!, simB.proposal!);
    expect(staleTryB.ok).toBe(false);
    expect(staleTryB.stale).toBe(true);

    // Live preview still computes accurate tree diff and stats on the new build
    const previewB = previewProposalOnState(bundle, afterA.nextState!, simB.proposal!);
    expect(previewB.isStale).toBe(true);
    expect(previewB.addedNodeIds).toContain(unallocNotables[1].id);
    expect(previewB.focusNodeId).toBe(unallocNotables[1].id);

    // Explicit rebase updates baseFingerprint and lets proposal B apply cleanly
    const rebasedB = rebaseBuildProposal(bundle, afterA.nextState!, simB.proposal!);
    expect(rebasedB.ok && rebasedB.proposal).toBeTruthy();
    expect(rebasedB.proposal!.id).toBe(simB.proposal!.id);
    expect(rebasedB.proposal!.baseFingerprint).toBe(fingerprintBuildState(afterA.nextState!));
    const appliedB = applyBuildProposal(bundle, afterA.nextState!, rebasedB.proposal!);
    expect(appliedB.ok && appliedB.nextState).toBeTruthy();

    // Already-applied and rejected proposals must never be revived via rebase
    const appliedProposal: BuildProposal = { ...simA.proposal!, status: 'applied' };
    const rejectedProposal: BuildProposal = { ...simB.proposal!, status: 'rejected' };
    expect(rebaseBuildProposal(bundle, afterA.nextState!, appliedProposal).ok).toBe(false);
    expect(rebaseBuildProposal(bundle, afterA.nextState!, rejectedProposal).ok).toBe(false);
  });

  it('auto-attaches BuildDiffCard surfaces and runs a final synthesis pass when tool rounds are exhausted', async () => {
    const store = makeMinimalStore();
    const proposals: BuildProposal[] = [];
    let callCount = 0;

    setMockAiStreamHandler(async (req, emit) => {
      callCount++;
      if (req.tools.length === 0) {
        emit({
          requestId: req.requestId,
          kind: 'text_delta',
          text: '시뮬레이션 결과를 종합해 핵심 변경안을 정리했습니다.',
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 100, outputTokens: 40 });
        return;
      }
      if (callCount === 1) {
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: 'call_p1',
            name: 'propose_build_changes',
            argumentsJson: JSON.stringify({
              titleKo: '빌드 메모 제안',
              summaryKo: '빌드에 검증 메모를 남깁니다.',
              operations: [{ kind: 'set_notes', notes: '검증 메모' }],
            }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 100, outputTokens: 20 });
        return;
      }
      // Keep calling read tools until MAX_TOOL_ROUNDS triggers the synthesis pass
      emit({
        requestId: req.requestId,
        kind: 'tool_call',
        toolCall: {
          callId: `call_read_${callCount}`,
          name: 'get_calcs_breakdown',
          argumentsJson: JSON.stringify({ section: 'all' }),
        },
      });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 80, outputTokens: 15 });
    });

    const result = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'openai_siwc', model: 'gpt-6.2-sol' },
      history: [],
      userText: '여러 빌드 비교안을 만들어 줘',
      onUpdate: () => {},
      onRegisterProposal: (p) => proposals.push(p),
    });

    expect(result.status).toBe('done');
    expect(result.content).toContain('시뮬레이션 결과를 종합해');
    expect(proposals).toHaveLength(1);
    const hasAutoDiffCard = result.surfaces.some((s) =>
      s.ready && Object.values(s.components).some((c) => c.componentType === 'BuildDiffCard'),
    );
    expect(hasAutoDiffCard).toBe(true);
  });

  it('supports optimize_support_links, atomic respec_tree, equip_pob_item, and async PoB2 enrichment', async () => {
    const store = makeMinimalStore();

    // 1. optimize_support_links returns exact 2L-6L optimal support progression
    const optRes = executeAiTool('optimize_support_links', { maxLinks: 6 }, store);
    expect(optRes.ok).toBe(true);
    const optData = optRes.data as { steps: Array<{ links: number; dps: number }> };
    expect(optData.steps.length).toBeGreaterThanOrEqual(4);
    expect(optData.steps[optData.steps.length - 1].dps).toBeGreaterThanOrEqual(optData.steps[0].dps);

    // 2. Atomic respec_tree removes leaves, adds connected path, and prunes any orphans cleanly
    const cls = bundle.tree.classes.find((c) => c.id === store.pob2State.classId)!;
    const allocSet = new Set(store.pob2State.allocatedNodeIds);
    const removable = store.pob2State.allocatedNodeIds.find(
      (id) => id !== cls.startNodeId && !bundle.tree.nodes[id]?.asc,
    )!;
    const frontier = Object.values(bundle.tree.nodes).find(
      (n) => !n.asc && !allocSet.has(n.id) && n.adj.some((nb) => allocSet.has(nb) && nb !== removable),
    )!;
    const respecProp = executeAiTool(
      'propose_build_changes',
      {
        titleKo: '원자적 리스펙 + PoB2 원문 장착 검증',
        summaryKo: '연결성을 보존한 채 노드를 교체하고 PoB2 원문 고유 장비를 장착합니다.',
        operations: [
          {
            kind: 'respec_tree',
            removeNodeIds: [removable],
            addNodeIds: [frontier.id],
            temporalTag: 'rent_temp',
          },
          {
            kind: 'equip_pob_item',
            slotId: 'boots',
            labelKo: 'Wanderlust',
            priceEx: 1,
            rawText: [
              'Rarity: UNIQUE',
              'Wanderlust',
              'Wrapped Sandals',
              'Energy Shield: 32',
              '20% increased Movement Speed',
              '+20 to maximum Energy Shield',
            ].join('\n'),
          },
        ],
      },
      store,
    );
    expect(respecProp.ok).toBe(true);
    expect(respecProp.createdProposal).toBeDefined();
    const applied = applyBuildProposal(bundle, store.pob2State, respecProp.createdProposal!);
    expect(applied.ok).toBe(true);
    expect(applied.nextState!.allocatedNodeIds).toContain(frontier.id);
    expect(applied.nextState!.allocatedNodeIds).not.toContain(removable);
    expect(applied.nextState!.gear.boots.rawText).toContain('Wanderlust');
    expect(applied.nextState!.gear.boots.nameKo).toContain('Wanderlust');

    // 3. executeAiToolAsync respects AbortSignal
    const ac = new AbortController();
    ac.abort();
    const aborted = await executeAiToolAsync('get_calcs_breakdown', { section: 'all' }, store, {
      signal: ac.signal,
    });
    expect(aborted.ok).toBe(false);

    // 4. executeAiToolAsync enriches with embedded PoB2 precise outputs when available
    setPob2Transport({
      status: async () => ({ available: true, booted: true, pobCommit: 'test', bootMs: 10, lastError: null }),
      call: async () => JSON.stringify({ ok: true, result: {} }),
    });
    try {
      const storeWithPrecise = {
        ...store,
        pobPrecise: {
          view: { available: true, state: 'ready', stale: false, outputs: null, summary: null, loadWarnings: [], error: null, calcMs: 5, pobCommit: 'test', epoch: 1, engine: 'pob2' },
          refresh: () => {},
          withBuild: async <T,>(job: (call: <R>(method: string, args?: unknown) => Promise<R>) => Promise<T>) =>
            job(async <R,>(method: string) => {
              if (method === 'outputs') {
                return {
                  calcMode: 'EFFECTIVE',
                  player: {
                    CombinedDPS: 123456,
                    TotalEHP: 45678,
                    PhysicalMaximumHitTaken: 11200,
                    ChaosMaximumHitTaken: 9500,
                    NetManaRegen: 22.5,
                    EffectiveMovementSpeedMod: 1.2,
                  },
                  minion: null,
                  mainSkill: { socketGroup: 1, name: 'Spark', isMinion: false },
                  socketGroups: [],
                  fullDps: null,
                  warnings: [],
                  notCounted: [],
                } as unknown as R;
              }
              return { base: {}, results: [], skipped: [], errors: [], ms: 1, calcs: 0, msPerNode: 0 } as unknown as R;
            }),
        },
      } as unknown as AppStore;

      const preciseRes = await executeAiToolAsync('get_calcs_breakdown', { section: 'all' }, storeWithPrecise);
      expect(preciseRes.ok).toBe(true);
      const data = preciseRes.data as { engineVerified?: string; pob2Precise?: { combinedDps: number; physMaxHit: number } };
      expect(data.engineVerified).toBe('pob2');
      expect(data.pob2Precise?.combinedDps).toBe(123456);
      expect(data.pob2Precise?.physMaxHit).toBe(11200);
    } finally {
      setPob2Transport(null);
    }
  });

  it('PR #35 리뷰 수정: 외계인 빌드 숏컷에서 최적화 도구가 실패하면 8대 Floor 미달 대신 탐색 오류를 보고한다', async () => {
    const brokenStore = makeMinimalStore();
    // Remove bundle so optimize_build_search returns an error payload (ok: false, no feasibleFound).
    (brokenStore as unknown as { pob2Bundle: null }).pob2Bundle = null;

    const result = await runAiTurn({
      store: brokenStore,
      settings: {
        ...DEFAULT_AI_SETTINGS,
        provider: 'local_coach',
      },
      history: [],
      userText: '외계인 극효율 빌드 찾아줘',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });

    expect(result.status).toBe('done');
    expect(result.content).toContain('오류가 발생');
    expect(result.content).not.toContain('8대 하드 Floor');
    expect(result.content).not.toContain('무음 완화 금지');
  });

  it('무료 내장 코치 인사 매처는 실제 빌드/DPS/저항 질문을 삼키지 않는다', async () => {
    const store = makeMinimalStore();
    const greeting = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: '안녕 초보인데 뭐부터 하면 돼?',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(greeting.content).toContain('무료 내장 코치');

    const highDps = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: 'high dps passive?',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(highDps.content).not.toContain('안녕하세요! 현재 **무료 내장 코치**가 활성화되어 있습니다');
    expect(highDps.toolTraces.length).toBeGreaterThan(0);

    const beginnerResist = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: '초보 저항 분석해 줘',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(beginnerResist.content).not.toContain('안녕하세요! 현재 **무료 내장 코치**가 활성화되어 있습니다');
    expect(beginnerResist.toolTraces.length).toBeGreaterThan(0);
  });

  it('v3: answers everyday non-tech gamer questions (mana, farming, leveling, crit, filter, topic cheatsheet) even in 1.0 partial mode', async () => {
    const store = makeMinimalStore();
    if (store.pob2Report) {
      store.pob2Report = {
        ...store.pob2Report,
        calculation: { ...store.pob2Report.calculation, completeDpsAvailable: false },
      };
    }

    const mana = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: '마나가 너무 부족해요 어떻게 해결해요?',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(mana.content).toContain('마나');
    expect(mana.content).not.toContain('전체 캐릭터 DPS가 아닙니다');

    const farming = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: '초보인데 화폐 파밍 어떻게 해요?',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(farming.content).toContain('파밍');

    const breach = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: '균열 기믹 알려줘',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(breach.surfaces.length).toBeGreaterThan(0);

    // 0-death survival card returns real survival checklist instead of fabricated waystone regex
    store.deathLogs = [];
    const zeroDeath = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: '자꾸 죽어요 사망 분석해줘',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(zeroDeath.content).toContain('아직 기록된 사망 로그는 없지만');
    expect(zeroDeath.surfaces.length).toBeGreaterThan(0);

    // Bugbot fix: pasted item passes rawText and honestly distinguishes ok vs failed comparison
    const okStore = makeMinimalStore();
    const okItemTurn = await runAiTurn({
      store: okStore,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: `방금 복사한 아이템 비교해줘\n${SAMPLE_CLIPBOARD_ITEMS[0].text}`,
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(okItemTurn.toolTraces[0]?.name).toBe('compare_item_text');
    expect(okItemTurn.toolTraces[0]?.status).toBe('ok');
    expect(okItemTurn.content).toContain('현재 빌드와 비교했습니다');

    const partialItemTurn = await runAiTurn({
      store,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: `방금 복사한 아이템 비교해줘\n${SAMPLE_CLIPBOARD_ITEMS[0].text}`,
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(partialItemTurn.toolTraces[0]?.name).toBe('compare_item_text');
    expect(partialItemTurn.toolTraces[0]?.status).toBe('error');
    expect(partialItemTurn.content).toContain('자동 비교하지 못했습니다');
    expect(partialItemTurn.content).not.toContain('현재 빌드와 비교했습니다');

    // PR #88 Bugbot fix: mentioning a bare URL in a normal question must NOT hijack into build import guidance
    const bareMentionTurn = await runAiTurn({
      store: okStore,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: 'poe.ninja/poe2/economy에서 요즘 화폐 시세랑 파밍 어떻게 봐?',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(bareMentionTurn.content).not.toContain('상단 **빌드 가져오기** 버튼을 눌러');

    // Standalone bare build link paste still triggers import guidance
    const standaloneBareTurn = await runAiTurn({
      store: okStore,
      settings: { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' },
      history: [],
      userText: 'pobb.in/AbCd1234',
      onUpdate: () => {},
      onRegisterProposal: () => {},
    });
    expect(standaloneBareTurn.content).toContain('빌드 가져오기');
  });
});
