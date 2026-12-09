import { runAiStreamRequest } from '../services/aiBridge';
import type { AppStore } from '../store/useAppStore';
import {
  supportsReasoningModel,
  type AiChatMessage,
  type AiSettings,
  type AiToolCallPayload,
  type AiToolTrace,
  type AiWireMessage,
  type BuildProposal,
} from '../types/ai';
import { applyA2uiEnvelopes, extractA2uiFromMarkdown } from './a2ui/processor';
import type { A2uiEnvelope, A2uiSurfaceState } from './a2ui/types';
import { buildAiContextBlock, buildPoE2SystemPrompt } from './contextBuilder';
import { AI_TOOL_DEFS, executeAiTool, getAiToolLabelKo } from './toolRegistry';

const MAX_TOOL_ROUNDS = 6;

export interface RunAiTurnParams {
  store: AppStore;
  settings: AiSettings;
  history: readonly AiChatMessage[];
  userText: string;
  signal?: AbortSignal;
  onUpdate: (patch: Partial<AiChatMessage>) => void;
  onRegisterProposal: (proposal: BuildProposal) => void;
}

export interface RunAiTurnResult {
  content: string;
  status: AiChatMessage['status'];
  toolTraces: AiToolTrace[];
  surfaces: A2uiSurfaceState[];
  proposalIds: string[];
  usage?: { inputTokens?: number; outputTokens?: number };
}

/**
 * Deterministic offline PoE 2 coach powered by the real local PoB2 calculator, node-power ranker,
 * trade weights engine, cheatsheets, and A2UI v1.0 surfaces. Lets users experience the full
 * A2UI + Before/After proposal workflow without external credentials (and powers E2E verification).
 */
async function runLocalOfflineCoach(params: RunAiTurnParams): Promise<RunAiTurnResult> {
  const { store, userText, onUpdate, onRegisterProposal } = params;
  const q = userText.toLowerCase();
  const traces: AiToolTrace[] = [];
  let surfaces: A2uiSurfaceState[] = [];
  const proposalIds: string[] = [];

  const runTool = (name: string, args: Record<string, unknown>) => {
    const start = performance.now();
    const traceId = `tr-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const running: AiToolTrace = { id: traceId, name, labelKo: getAiToolLabelKo(name), status: 'running' };
    traces.push(running);
    onUpdate({ toolTraces: [...traces], statusNote: `${running.labelKo} 실행 중…` });

    const res = executeAiTool(name, args, store);
    const done: AiToolTrace = {
      ...running,
      status: res.ok ? 'ok' : 'error',
      durationMs: Math.max(1, Math.round(performance.now() - start)),
      summaryKo: res.summaryKo,
    };
    traces[traces.length - 1] = done;
    if (res.createdProposal) {
      onRegisterProposal(res.createdProposal);
      proposalIds.push(res.createdProposal.id);
    }
    if (res.a2uiEnvelopes && res.a2uiEnvelopes.length > 0) {
      surfaces = applyA2uiEnvelopes(surfaces, res.a2uiEnvelopes);
    }
    onUpdate({ toolTraces: [...traces], surfaces: [...surfaces], proposalIds: [...proposalIds] });
    return res;
  };

  let markdown = '';

  // 0) Submitted A2UI Consultation Form reply — drive a tailored proposal + trade search instead of re-showing the form!
  if (q.includes('[빌드 상담 선택 조건]')) {
    const goalMatch = userText.match(/goal:\s*([^·—\n]+)/i);
    const defenseMatch = userText.match(/defense:\s*([^·—\n]+)/i);
    const budgetMatch = userText.match(/budgetEx:\s*(\d+)/i);
    const chosenGoal = goalMatch?.[1]?.trim() || '매핑+보스 밸런스';
    const chosenDefense = defenseMatch?.[1]?.trim() || '균형 방어';
    const budgetEx = Math.max(10, Math.min(5000, Number(budgetMatch?.[1] ?? 80) || 80));

    const metric: 'dps' | 'ehp' | 'life' | 'es' = /에너지\s*보호막|ci|es/i.test(chosenDefense)
      ? 'es'
      : /생명력|방어도|룬\s*수호/i.test(chosenDefense)
        ? 'ehp'
        : /보스|고속\s*맵핑/i.test(chosenGoal)
          ? 'dps'
          : 'ehp';
    const tradeObjective: 'balanced' | 'dps' | 'ehp' =
      metric === 'dps' ? 'dps' : /밸런스/i.test(chosenGoal) ? 'balanced' : 'ehp';
    const slotId = metric === 'dps' ? 'weapon' : 'body_armour';

    const bdRes = runTool('get_calcs_breakdown', { section: 'all' });
    const rankRes = runTool('rank_passive_nodes', { metric, limit: 3 });
    const tradeRes = runTool('compute_trade_weights', { slotId, objective: tradeObjective, maxExalt: budgetEx });
    const ranked = ((rankRes.data as { nodes?: Array<Record<string, unknown>> })?.nodes ?? []) as Array<{
      nodeId: string;
      nameKo: string;
      nameEn: string;
      dpsGainPct: number;
      ehpGainPct: number;
      pathCost: number;
      stats: string[];
    }>;
    const tradeData = tradeRes.data as {
      slotKo: string;
      tradeUrlKr: string;
      tradeUrlGlobal: string;
      weights: Array<{ labelKo: string; tradeWeight: number; dpsGainPct: number; ehpGainPct: number }>;
    };

    const topNode = ranked[0];
    const propRes = topNode
      ? runTool('propose_build_changes', {
          titleKo: `${chosenGoal} · ${chosenDefense} 맞춤 패시브 제안`,
          summaryKo: `선택하신 목표(${chosenGoal})·방어(${chosenDefense})·예산(${budgetEx} Ex) 기준으로 효율 1위 "${topNode.nameKo}" 경로를 시뮬레이션했습니다.`,
          operations: [{ kind: 'allocate_node_path', nodeId: topNode.nodeId }],
        })
      : null;

    const childIds: string[] = [];
    const components: Array<Record<string, unknown>> = [];
    if (propRes?.createdProposal) {
      childIds.push('diff_card');
      components.push({
        id: 'diff_card',
        '@catalogId': 'wraeclast-poe2',
        componentType: 'BuildDiffCard',
        properties: { proposalId: propRes.createdProposal.id },
      });
    }
    if (topNode) {
      childIds.push('pnode_top');
      components.push({
        id: 'pnode_top',
        '@catalogId': 'wraeclast-poe2',
        componentType: 'PassiveNodeCard',
        properties: {
          nodeId: topNode.nodeId,
          nameKo: topNode.nameKo,
          nameEn: topNode.nameEn,
          dpsGainPct: topNode.dpsGainPct,
          ehpGainPct: topNode.ehpGainPct,
          pathCost: topNode.pathCost,
          stats: topNode.stats,
        },
      });
    }
    if (tradeData?.weights?.length) {
      childIds.push('trade_card');
      components.push({
        id: 'trade_card',
        '@catalogId': 'wraeclast-poe2',
        componentType: 'TradeSearchCard',
        properties: {
          slotKo: `${tradeData.slotKo} (예산 ${budgetEx} Ex)`,
          tradeUrlKr: tradeData.tradeUrlKr,
          tradeUrlGlobal: tradeData.tradeUrlGlobal,
          weights: tradeData.weights.slice(0, 5),
        },
      });
    }

    if (childIds.length > 0) {
      runTool('render_a2ui_surface', {
        envelopes: [
          {
            protocolVersion: '1.0',
            agent_to_renderer: {
              type: 'createSurface',
              surfaceId: `consult-result-${Date.now()}`,
              supportedCatalogIds: ['basic', 'wraeclast-poe2'],
              components: [
                {
                  id: 'root',
                  componentType: 'Column',
                  properties: { gap: 10 },
                  children: childIds,
                },
                ...components,
              ] as never,
            },
          },
        ],
      });
    }

    markdown = [
      `선택하신 상담 조건(**${chosenGoal}** · **${chosenDefense}** · 예산 **${budgetEx} Ex**)에 맞춰 현재 빌드(${bdRes.summaryKo}) 최적화안을 시뮬레이션했습니다.`,
      topNode
        ? `- **1순위 패시브 제안:** **${topNode.nameKo}** (${topNode.pathCost}P, DPS ${topNode.dpsGainPct >= 0 ? '+' : ''}${topNode.dpsGainPct.toFixed(1)}% · EHP ${topNode.ehpGainPct >= 0 ? '+' : ''}${topNode.ehpGainPct.toFixed(1)}%)`
        : '- 현재 트리 기준 핵심 보강 노드를 확인했습니다.',
      `- **예산 ${budgetEx} Ex 맞춤 거래 가중치:** **${tradeData?.slotKo ?? '핵심 부위'}** 공식 거래소 필터를 함께 생성했습니다.`,
      '- 아래 **Before/After 비교 카드**에서 수치를 확인하고 **[변경 사항 적용]**으로 즉시 반영하세요.',
    ].join('\n');
  } else if (/새\s*빌드|빌드\s*상담|상담\s*폼|추천\s*빌드\s*고르|스타터\s*추천/.test(q)) {
    const presetRes = runTool('search_gems_and_gear', { kind: 'preset', query: '', limit: 6 });
    const presets = Array.isArray(presetRes.data) ? (presetRes.data as Array<{ id: string; nameKo: string }>) : [];
    const formEnv: A2uiEnvelope = {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'createSurface',
        surfaceId: `consult-form-${Date.now()}`,
        supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        dataModel: {
          goal: '매핑+보스 밸런스',
          defense: '에너지 보호막 + 회피',
          budgetEx: 80,
          playstyle: '원거리 주문/투사체',
        },
        components: [
          {
            id: 'root',
            componentType: 'Card',
            properties: {
              title: 'PoE 2 1.0 맞춤 빌드 상담 폼',
              subtitle: '조건을 선택하면 실측 계산기 기반으로 패시브·장비·스킬 변경안을 제안합니다.',
              badge: 'A2UI v1.0',
              tone: 'gold',
            },
            children: ['form_col'],
          },
          {
            id: 'form_col',
            componentType: 'Column',
            properties: { gap: 10 },
            children: ['goal_chips', 'def_chips', 'budget_slider', 'submit_row'],
          },
          {
            id: 'goal_chips',
            componentType: 'ChoiceChips',
            properties: {
              label: '주력 콘텐츠 목표',
              value: '@path:/goal',
              options: ['고속 맵핑', '매핑+보스 밸런스', '피나클 보스 특화', '1.0 정복자 요새 파밍'],
            },
          },
          {
            id: 'def_chips',
            componentType: 'ChoiceChips',
            properties: {
              label: '선호 방어 계층',
              value: '@path:/defense',
              options: ['생명력 + 방어도', '에너지 보호막 + 회피', 'CI (카오스 면역 ES)', '룬 수호 + 굴절'],
            },
          },
          {
            id: 'budget_slider',
            componentType: 'Slider',
            properties: {
              label: '목표 예산 (엑잘티드 오브)',
              value: '@path:/budgetEx',
              min: 10,
              max: 500,
              step: 10,
              unit: ' Ex',
            },
          },
          {
            id: 'submit_row',
            componentType: 'Row',
            properties: { gap: 8, justify: 'flex-end' },
            children: ['submit_btn'],
          },
          {
            id: 'submit_btn',
            componentType: 'Button',
            properties: {
              label: '이 조건으로 빌드 제안 받기',
              variant: 'primary',
              '@call': {
                function: 'submitFormReply',
                arguments: {
                  goal: '@path:/goal',
                  defense: '@path:/defense',
                  budgetEx: '@path:/budgetEx',
                },
              },
            },
          },
        ],
      },
    };
    runTool('render_a2ui_surface', { envelopes: [formEnv] });
    markdown = `현재 앱에 내장된 1.0 스타터 프리셋 **${presets.length}종**과 실시간 계산기를 바탕으로 맞춤 빌드를 설계할 수 있습니다.\n\n아래 **A2UI 상담 카드**에서 목표·방어 계층·예산을 선택한 뒤 버튼을 누르면, 해당 조건에 맞춘 패시브·장비 제안을 바로 시뮬레이션해 드립니다.`;
  } else if (/사망|죽|데스|death/.test(q)) {
    const deathRes = runTool('search_poe2_knowledge', { topic: 'deaths' });
    const bdRes = runTool('get_calcs_breakdown', { section: 'defense' });
    const regexRes = runTool('generate_vendor_regex', { lang: 'ko' });
    const regexData = regexRes.data as { regex: string; reasonsKo?: string[] };
    const deathData = deathRes.data as { totalDeaths: number; recent: Array<{ zone: string; damageType: string; killer: string }> };
    const topZone = deathData.recent[0]?.zone ?? '현재 맵핑 구간';
    const topKind = deathData.recent[0]?.damageType ?? '원소/카오스 피해';

    const env: A2uiEnvelope = {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'createSurface',
        surfaceId: `death-diag-${Date.now()}`,
        supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        components: [
          {
            id: 'root',
            componentType: 'Column',
            properties: { gap: 10 },
            children: ['alert_card', 'regex_card'],
          },
          {
            id: 'alert_card',
            '@catalogId': 'wraeclast-poe2',
            componentType: 'CheatsheetAlertCard',
            properties: {
              title: `사망 취약점 분석 (${deathData.totalDeaths}건 기반)`,
              sheetId: 'pinnacle-bosses',
              tips: [
                `주요 위험 구간: ${topZone} · 피해 유형: ${topKind}`,
                `현재 빌드 방어 지표(${bdRes.summaryKo}) 기준으로 취약 저항·물리 최대 피격을 우선 보강하세요.`,
                '1.0 6막(-60% 저항 페널티) 진입 전 모든 원소 저항 75% 및 카오스 저항 30%+ 확보를 권장합니다.',
              ],
            },
          },
          {
            id: 'regex_card',
            '@catalogId': 'wraeclast-poe2',
            componentType: 'RegexCopyCard',
            properties: {
              title: '취약점 보강용 상점/장비 검색 정규식',
              regex: regexData.regex || '"저항|생명력"',
              mode: 'vendor',
              clientLang: 'ko',
            },
          },
        ],
      },
    };
    runTool('render_a2ui_surface', { envelopes: [env] });
    markdown = `최근 사망 로그 **${deathData.totalDeaths}건**과 현재 빌드 방어 계산을 교차 분석했습니다.\n\n- **주요 위험 패턴:** ${topZone} (${topKind})\n- **계산기 방어 현황:** ${bdRes.summaryKo}\n- 아래 **치트시트 대응 카드**와 **맞춤 정규식 카드**를 바로 복사해 장비 보강에 활용하세요.`;
  } else if (/거래|업그레이드|trade|가중치|장비\s*추천/.test(q)) {
    const slotId = /무기|weapon|지팡이|마법봉|활/.test(q)
      ? 'weapon'
      : /갑옷|body|갑주/.test(q)
        ? 'body_armour'
        : /목걸이|amulet/.test(q)
          ? 'amulet'
          : /반지|ring/.test(q)
            ? 'ring_1'
            : 'weapon';
    const wRes = runTool('compute_trade_weights', { slotId, objective: 'balanced', maxExalt: 80 });
    const wData = wRes.data as {
      slotKo: string;
      tradeUrlKr: string;
      tradeUrlGlobal: string;
      weights: Array<{ labelKo: string; tradeWeight: number; dpsGainPct: number; ehpGainPct: number }>;
    };
    const env: A2uiEnvelope = {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'createSurface',
        surfaceId: `trade-weights-${Date.now()}`,
        supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        components: [
          {
            id: 'root',
            '@catalogId': 'wraeclast-poe2',
            componentType: 'TradeSearchCard',
            properties: {
              slotKo: wData.slotKo,
              tradeUrlKr: wData.tradeUrlKr,
              tradeUrlGlobal: wData.tradeUrlGlobal,
              weights: wData.weights.slice(0, 5),
            },
          },
        ],
      },
    };
    runTool('render_a2ui_surface', { envelopes: [env] });
    markdown = `현재 빌드 기준으로 **${wData.slotKo}** 부위의 옵션별 실측 DPS·EHP 가중치를 산출했습니다.\n\n가장 효율이 높은 옵션은 **${wData.weights[0]?.labelKo ?? '핵심 옵션'}**입니다. 아래 카드에서 공식 거래소 링크를 클릭하면 가중합 필터가 적용된 검색 페이지가 안전하게 열립니다.`;
  } else if (/치트|보스|기믹|정복자|1\.0|컨텐츠|콘텐츠|균열|의식|탐험|환영/.test(q)) {
    const kRes = runTool('search_poe2_knowledge', { topic: 'cheatsheets', query: '' });
    const kData = kRes.data as {
      sheets: Array<{ id: string; titleKo: string; subtitleKo: string; entries: Array<{ titleKo: string; counterplayKo: string }> }>;
    };
    const first = kData.sheets[0];
    const tips = first
      ? first.entries.slice(0, 4).map((e) => `${e.titleKo}: ${e.counterplayKo}`)
      : ['1.0 정복자 리그에서는 6막 저항 페널티(-60%)와 호신부 6칸 구성을 먼저 점검하세요.'];
    const env: A2uiEnvelope = {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'createSurface',
        surfaceId: `cheatsheet-qa-${Date.now()}`,
        supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        components: [
          {
            id: 'root',
            '@catalogId': 'wraeclast-poe2',
            componentType: 'CheatsheetAlertCard',
            properties: {
              title: first?.titleKo ?? 'PoE 2 1.0 콘텐츠 핵심 요약',
              sheetId: first?.id ?? 'basics',
              tips,
            },
          },
        ],
      },
    };
    runTool('render_a2ui_surface', { envelopes: [env] });
    markdown = `PoE 2 1.0 내장 치트시트에서 핵심 기믹 및 대처법을 조회했습니다.\n\n**${first?.titleKo ?? '1.0 가이드'}** 핵심 요약을 아래 인터랙티브 카드로 정리해 드립니다. 필요하면 오른쪽 버튼으로 치트시트 상세 탭으로 바로 이동할 수 있습니다.`;
  } else if (/스킬|서포트|젬|링크/.test(q)) {
    const skRes = runTool('evaluate_all_skills', {});
    const supRes = runTool('search_gems_and_gear', { kind: 'support', query: '', limit: 12 });
    const skData = skRes.data as {
      fullDps: number;
      rows: Array<{ setupId: string; nameKo: string; skillNameKo: string; effectiveDps: number }>;
    };
    const sups = (Array.isArray(supRes.data) ? supRes.data : []) as Array<{
      id: string;
      nameKo: string;
      moreDmgPct: number;
    }>;
    const topSupports = [...sups].sort((a, b) => b.moreDmgPct - a.moreDmgPct).slice(0, 5);
    const propRes =
      topSupports.length > 0
        ? runTool('propose_build_changes', {
            titleKo: '주력 스킬 고효율 서포트 젬 구성 제안',
            summaryKo: '증폭 배율 상위 서포트 젬으로 링크를 재구성해 DPS 변화를 시뮬레이션했습니다.',
            operations: [
              {
                kind: 'update_skill_supports',
                supportGemIds: topSupports.map((s) => s.id),
              },
            ],
          })
        : null;

    const components: Array<Record<string, unknown>> = [
      {
        id: 'root',
        componentType: 'Column',
        properties: { gap: 10 },
        children: propRes?.createdProposal ? ['skill_card', 'diff_card'] : ['skill_card'],
      },
      {
        id: 'skill_card',
        '@catalogId': 'wraeclast-poe2',
        componentType: 'SkillLinkCard',
        properties: {
          skillNameKo: skData.rows[0]?.skillNameKo ?? '주력 스킬',
          supports: topSupports.map((s) => s.nameKo),
          dpsText: `Full DPS ${skData.fullDps.toLocaleString()}`,
        },
      },
    ];
    if (propRes?.createdProposal) {
      components.push({
        id: 'diff_card',
        '@catalogId': 'wraeclast-poe2',
        componentType: 'BuildDiffCard',
        properties: { proposalId: propRes.createdProposal.id },
      });
    }
    runTool('render_a2ui_surface', {
      envelopes: [
        {
          protocolVersion: '1.0',
          agent_to_renderer: {
            type: 'createSurface',
            surfaceId: `skill-opt-${Date.now()}`,
            supportedCatalogIds: ['basic', 'wraeclast-poe2'],
            components: components as never,
          },
        },
      ],
    });
    markdown = `현재 스킬 세팅(**${skData.rows.length}개**, Full DPS **${skData.fullDps.toLocaleString()}**)을 실측 평가했습니다.\n\n고효율 서포트 젬 조합을 가상 시뮬레이션했으니, 아래 **Before/After 비교 카드**에서 수치를 확인한 뒤 원하시면 1클릭으로 적용(및 언제든 실행 취소)하세요.`;
  } else {
    // Default flagship flow: Vulnerability + Top Passive Nodes + Verified Proposal BuildDiffCard!
    const metric = /생존|방어|ehp|생명력|취약/.test(q) ? 'ehp' : 'dps';
    const bdRes = runTool('get_calcs_breakdown', { section: 'all' });
    const rankRes = runTool('rank_passive_nodes', { metric, limit: 3 });
    const ranked = ((rankRes.data as { nodes?: Array<Record<string, unknown>> })?.nodes ?? []) as Array<{
      nodeId: string;
      nameKo: string;
      nameEn: string;
      dpsGainPct: number;
      ehpGainPct: number;
      pathCost: number;
      stats: string[];
    }>;

    const topNode = ranked[0];
    const propRes = topNode
      ? runTool('propose_build_changes', {
          titleKo: `${metric === 'ehp' ? '생존력(EHP)' : '화력(DPS)'} 최적 패시브 경로 제안`,
          summaryKo: `실측 효율 1위 노드 "${topNode.nameKo}"까지의 최단 경로를 시뮬레이션했습니다.`,
          operations: [{ kind: 'allocate_node_path', nodeId: topNode.nodeId }],
        })
      : null;

    const childIds: string[] = [];
    const components: Array<Record<string, unknown>> = [];
    if (propRes?.createdProposal) {
      childIds.push('diff_card');
      components.push({
        id: 'diff_card',
        '@catalogId': 'wraeclast-poe2',
        componentType: 'BuildDiffCard',
        properties: { proposalId: propRes.createdProposal.id },
      });
    }
    ranked.slice(0, 2).forEach((n, idx) => {
      const cid = `pnode_${idx}`;
      childIds.push(cid);
      components.push({
        id: cid,
        '@catalogId': 'wraeclast-poe2',
        componentType: 'PassiveNodeCard',
        properties: {
          nodeId: n.nodeId,
          nameKo: n.nameKo,
          nameEn: n.nameEn,
          dpsGainPct: n.dpsGainPct,
          ehpGainPct: n.ehpGainPct,
          pathCost: n.pathCost,
          stats: n.stats,
        },
      });
    });

    if (childIds.length > 0) {
      runTool('render_a2ui_surface', {
        envelopes: [
          {
            protocolVersion: '1.0',
            agent_to_renderer: {
              type: 'createSurface',
              surfaceId: `build-opt-${Date.now()}`,
              supportedCatalogIds: ['basic', 'wraeclast-poe2'],
              components: [
                {
                  id: 'root',
                  componentType: 'Column',
                  properties: { gap: 10 },
                  children: childIds,
                },
                ...components,
              ] as never,
            },
          },
        ],
      });
    }

    markdown = [
      `현재 빌드(**${store.pob2State.buildName}**, ${bdRes.summaryKo})를 실시간 계산기로 분석했습니다.`,
      topNode
        ? `- **추천 1순위 노드:** **${topNode.nameKo}** (${topNode.nameEn}) — DPS ${topNode.dpsGainPct >= 0 ? '+' : ''}${topNode.dpsGainPct.toFixed(1)}% · EHP ${topNode.ehpGainPct >= 0 ? '+' : ''}${topNode.ehpGainPct.toFixed(1)}% (경로 ${topNode.pathCost}P)`
        : '- 현재 할당 가능한 상위 효율 노드를 확인했습니다.',
      '- 아래 **A2UI 비교 카드**에서 Before/After 실측 수치를 확인하고 **[변경 사항 적용]**을 누르면 즉시 반영되며, 언제든 **[실행 취소]**로 되돌릴 수 있습니다.',
      '\n*(더 자유로운 PoE 2 1.0 심층 상담은 상단 **연결 설정**에서 ChatGPT 구독 OAuth 또는 API 키를 연결해 사용해 보세요.)*',
    ].join('\n');
  }

  onUpdate({
    content: markdown,
    status: 'done',
    statusNote: undefined,
    toolTraces: [...traces],
    surfaces: [...surfaces],
    proposalIds: [...proposalIds],
  });

  return {
    content: markdown,
    status: 'done',
    toolTraces: traces,
    surfaces,
    proposalIds,
  };
}

export async function runAiTurn(params: RunAiTurnParams): Promise<RunAiTurnResult> {
  const { store, settings, history, userText, signal, onUpdate, onRegisterProposal } = params;

  if (settings.provider === 'local_coach') {
    return runLocalOfflineCoach(params);
  }

  const patchMode = store.pob2State.patchMode ?? '0.5';
  const systemPrompt = `${buildPoE2SystemPrompt(patchMode, settings.webSearchMode)}\n\n### 실시간 앱 컨텍스트\n${buildAiContextBlock(store, settings.contextSlices)}`;
  const catalogEntry = store.aiModels?.find(
    (m) => m.provider === settings.provider && m.id === settings.model,
  );
  const supportsReasoning =
    catalogEntry?.supportsReasoningEffort ??
    supportsReasoningModel(settings.provider, settings.model);
  const effectiveReasoningEffort = supportsReasoning ? settings.reasoningEffort : undefined;

  const wireMessages: AiWireMessage[] = history
    .filter((m) => m.status === 'done' && (m.role === 'user' || m.role === 'assistant'))
    .slice(-12)
    .map((m) => ({
      role: m.role,
      content: m.content,
    }));
  wireMessages.push({ role: 'user', content: userText });

  const traces: AiToolTrace[] = [];
  let surfaces: A2uiSurfaceState[] = [];
  const proposalIds: string[] = [];
  let accumulatedText = '';
  let usage: { inputTokens?: number; outputTokens?: number } | undefined;

  // Sandboxed local official `claude` CLI runs its own internal multi-turn MCP tool loop via our
  // ephemeral Bearer-authenticated read/simulate/propose MCP server (`ai-mcp-tool-request`).
  if (settings.provider === 'claude_cli') {
    if (signal?.aborted) {
      onUpdate({ status: 'cancelled', statusNote: undefined });
      return { content: '', status: 'cancelled', toolTraces: traces, surfaces, proposalIds };
    }
    const requestId = `aicli-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    let cancelled = false;
    let streamErrorText: string | null = null;

    await runAiStreamRequest(
      {
        requestId,
        provider: 'claude_cli',
        model: settings.model,
        systemPrompt,
        messages: wireMessages,
        tools: AI_TOOL_DEFS,
        webSearchEnabled: settings.webSearchMode !== 'off',
        reasoningEffort: effectiveReasoningEffort,
        reasoningSupported: supportsReasoning,
      },
      (ev) => {
        if (ev.kind === 'text_delta' && ev.text) {
          accumulatedText += ev.text;
          const preview = extractA2uiFromMarkdown(accumulatedText);
          onUpdate({
            content: preview.cleanText,
            statusNote: undefined,
            surfaces:
              preview.envelopes.length > 0
                ? applyA2uiEnvelopes(surfaces, preview.envelopes)
                : surfaces,
          });
        } else if (ev.kind === 'status' && ev.text) {
          onUpdate({ statusNote: ev.text });
        } else if (ev.kind === 'done') {
          if (ev.inputTokens !== null && ev.inputTokens !== undefined) {
            usage = {
              inputTokens: ev.inputTokens,
              outputTokens: ev.outputTokens ?? undefined,
            };
          }
        } else if (ev.kind === 'error') {
          streamErrorText = ev.text || 'Claude CLI 실행 중 오류가 발생했습니다.';
        } else if (ev.kind === 'cancelled') {
          cancelled = true;
        }
      },
      signal,
      async (mcpReq) => {
        const start = performance.now();
        const traceId = `tr-${mcpReq.callId}`;
        const runningTrace: AiToolTrace = {
          id: traceId,
          name: mcpReq.name,
          labelKo: getAiToolLabelKo(mcpReq.name),
          status: 'running',
        };
        traces.push(runningTrace);
        onUpdate({ toolTraces: [...traces], statusNote: `${runningTrace.labelKo} (MCP) 실행 중…` });

        const parsedArgs =
          mcpReq.arguments && typeof mcpReq.arguments === 'object' && !Array.isArray(mcpReq.arguments)
            ? mcpReq.arguments
            : {};
        const res = executeAiTool(mcpReq.name, parsedArgs, store);
        const idx = traces.findIndex((t) => t.id === traceId);
        if (idx >= 0) {
          traces[idx] = {
            ...runningTrace,
            status: res.ok ? 'ok' : 'error',
            durationMs: Math.max(1, Math.round(performance.now() - start)),
            summaryKo: res.summaryKo,
          };
        }
        if (res.createdProposal) {
          onRegisterProposal(res.createdProposal);
          proposalIds.push(res.createdProposal.id);
        }
        if (res.a2uiEnvelopes && res.a2uiEnvelopes.length > 0) {
          surfaces = applyA2uiEnvelopes(surfaces, res.a2uiEnvelopes);
        }
        onUpdate({
          toolTraces: [...traces],
          surfaces: [...surfaces],
          proposalIds: [...proposalIds],
        });

        return {
          resultJson: JSON.stringify({ ok: res.ok, summaryKo: res.summaryKo, data: res.data }),
          isError: !res.ok,
        };
      },
    );

    if (streamErrorText) {
      throw new Error(streamErrorText);
    }
    if (cancelled || signal?.aborted) {
      onUpdate({ status: 'cancelled', statusNote: undefined });
      return { content: accumulatedText, status: 'cancelled', toolTraces: traces, surfaces, proposalIds, usage };
    }

    const parsedFinal = extractA2uiFromMarkdown(accumulatedText);
    if (parsedFinal.envelopes.length > 0) {
      surfaces = applyA2uiEnvelopes(surfaces, parsedFinal.envelopes);
    }
    const finalContent = parsedFinal.cleanText || 'MCP 도구 실행 결과를 A2UI 카드로 정리했습니다.';
    onUpdate({
      content: finalContent,
      status: 'done',
      statusNote: undefined,
      toolTraces: [...traces],
      surfaces: [...surfaces],
      proposalIds: [...proposalIds],
      usage,
    });
    return {
      content: finalContent,
      status: 'done',
      toolTraces: traces,
      surfaces,
      proposalIds,
      usage,
    };
  }

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (signal?.aborted) {
      onUpdate({ status: 'cancelled', statusNote: undefined });
      return { content: accumulatedText, status: 'cancelled', toolTraces: traces, surfaces, proposalIds, usage };
    }

    const requestId = `aireq-${Date.now()}-${round}-${Math.floor(Math.random() * 10000)}`;
    let roundText = '';
    const roundToolCalls: AiToolCallPayload[] = [];
    let cancelled = false;
    let streamErrorText: string | null = null;

    await runAiStreamRequest(
      {
        requestId,
        provider: settings.provider,
        model: settings.model,
        systemPrompt,
        messages: wireMessages,
        tools: AI_TOOL_DEFS,
        webSearchEnabled: settings.webSearchMode !== 'off',
        reasoningEffort: effectiveReasoningEffort,
        reasoningSupported: supportsReasoning,
      },
      (ev) => {
        if (ev.kind === 'text_delta' && ev.text) {
          roundText += ev.text;
          const preview = extractA2uiFromMarkdown(accumulatedText + roundText);
          onUpdate({
            content: preview.cleanText,
            statusNote: undefined,
            surfaces: preview.envelopes.length > 0 ? applyA2uiEnvelopes(surfaces, preview.envelopes) : surfaces,
          });
        } else if (ev.kind === 'status' && ev.text) {
          onUpdate({ statusNote: ev.text });
        } else if (ev.kind === 'tool_call' && ev.toolCall) {
          roundToolCalls.push(ev.toolCall);
        } else if (ev.kind === 'done') {
          if (ev.inputTokens !== null && ev.inputTokens !== undefined) {
            usage = {
              inputTokens: (usage?.inputTokens ?? 0) + ev.inputTokens,
              outputTokens: (usage?.outputTokens ?? 0) + (ev.outputTokens ?? 0),
            };
          }
        } else if (ev.kind === 'error') {
          streamErrorText = ev.text || 'AI 응답 중 오류가 발생했습니다.';
        } else if (ev.kind === 'cancelled') {
          cancelled = true;
        }
      },
      signal,
    );

    if (streamErrorText) {
      throw new Error(streamErrorText);
    }

    if (cancelled || signal?.aborted) {
      onUpdate({ status: 'cancelled', statusNote: undefined });
      return { content: accumulatedText, status: 'cancelled', toolTraces: traces, surfaces, proposalIds, usage };
    }

    if (roundText) {
      accumulatedText = accumulatedText ? `${accumulatedText}\n\n${roundText}` : roundText;
    }

    if (roundToolCalls.length === 0) {
      break;
    }

    wireMessages.push({
      role: 'assistant',
      content: roundText,
      toolCalls: roundToolCalls,
    });

    for (const tc of roundToolCalls) {
      const start = performance.now();
      const traceId = `tr-${tc.callId || Date.now()}`;
      const runningTrace: AiToolTrace = {
        id: traceId,
        name: tc.name,
        labelKo: getAiToolLabelKo(tc.name),
        status: 'running',
      };
      traces.push(runningTrace);
      onUpdate({ toolTraces: [...traces], statusNote: `${runningTrace.labelKo} 실행 중…` });

      let parsedArgs: Record<string, unknown> = {};
      try {
        const raw = JSON.parse(tc.argumentsJson || '{}');
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          parsedArgs = raw as Record<string, unknown>;
        }
      } catch {
        parsedArgs = {};
      }

      const res = executeAiTool(tc.name, parsedArgs, store);
      traces[traces.length - 1] = {
        ...runningTrace,
        status: res.ok ? 'ok' : 'error',
        durationMs: Math.max(1, Math.round(performance.now() - start)),
        summaryKo: res.summaryKo,
      };
      if (res.createdProposal) {
        onRegisterProposal(res.createdProposal);
        proposalIds.push(res.createdProposal.id);
      }
      if (res.a2uiEnvelopes && res.a2uiEnvelopes.length > 0) {
        surfaces = applyA2uiEnvelopes(surfaces, res.a2uiEnvelopes);
      }
      onUpdate({
        toolTraces: [...traces],
        surfaces: [...surfaces],
        proposalIds: [...proposalIds],
      });

      wireMessages.push({
        role: 'tool',
        toolCallId: tc.callId,
        content: JSON.stringify({ ok: res.ok, summaryKo: res.summaryKo, data: res.data }),
      });
    }
  }

  const parsedFinal = extractA2uiFromMarkdown(accumulatedText);
  if (parsedFinal.envelopes.length > 0) {
    surfaces = applyA2uiEnvelopes(surfaces, parsedFinal.envelopes);
  }
  const finalContent = parsedFinal.cleanText || '도구 실행 결과를 A2UI 카드로 정리했습니다.';

  onUpdate({
    content: finalContent,
    status: 'done',
    statusNote: undefined,
    toolTraces: [...traces],
    surfaces: [...surfaces],
    proposalIds: [...proposalIds],
    usage,
  });

  return {
    content: finalContent,
    status: 'done',
    toolTraces: traces,
    surfaces,
    proposalIds,
    usage,
  };
}
