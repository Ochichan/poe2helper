import type { Pob2CalcBreakdown } from '../engine/buildCalcBreakdown';
import {
  calculatePob2Build,
  findAllocatedNodesInRadius,
  findShortestPassivePath,
} from '../engine/pob2Engine';
import { liveDivineRate } from '../engine/shopPlan';
import { classifyDroppedOrPastedInput } from '../engine/universalImport';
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
  type ProposalOp,
} from '../types/ai';
import type { GearSlotId } from '../types/pob2';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import { applyA2uiEnvelopes, extractA2uiFromMarkdown, isSurfaceRenderable } from './a2ui/processor';
import type { A2uiEnvelope, A2uiSurfaceState } from './a2ui/types';
import { buildAiContextBlock, buildPoE2SystemPrompt } from './contextBuilder';
import { runCoachSimulation, simulationIntent } from './coachSimulation';
import { shopIntent } from './shopTool';
import { runLocalBuildAuthoring } from './localBuildAuthoring';
import { AI_TOOL_DEFS, executeAiToolAsync, getAiToolLabelKo } from './toolRegistry';

const MAX_TOOL_ROUNDS = 10;

function listingObjective(text: string): 'dps' | 'ehp' | 'balanced' {
  // Give an explicit goal precedence over metrics mentioned as context.
  const metric = 'dps|화력|딜|ehp|생존|방어|balanced|균형|밸런스';
  const named = text.match(new RegExp(`(?:목표|우선순위)(?:는|로)?\\s*[:=]?\\s*(${metric})`))?.[1];
  const prioritized = text.match(new RegExp(`(${metric})(?:을|를|이|가)?\\s*(?:최?우선|위주|중심|최적화|최대화|극대화|높이|올리|높여|올려)`))?.[1];
  const goal = named ?? prioritized ?? text;
  const damage = /dps|화력|딜/.test(goal);
  const defense = /ehp|생존|방어/.test(goal);
  if (damage === defense || /balanced|균형|밸런스/.test(goal)) return 'balanced';
  return damage ? 'dps' : 'ehp';
}

function ensureProposalDiffSurfaces(
  surfaces: readonly A2uiSurfaceState[],
  createdProposals: readonly BuildProposal[],
): A2uiSurfaceState[] {
  if (createdProposals.length === 0) return [...surfaces];
  const coveredDiffIds = new Set<string>();
  const coveredAuditIds = new Set<string>();
  for (const surf of surfaces) {
    if (!isSurfaceRenderable(surf)) continue;
    for (const comp of Object.values(surf.components)) {
      const pid = comp.properties?.proposalId;
      if (typeof pid !== 'string' || !pid.trim()) continue;
      if (comp.componentType === 'BuildDiffCard') coveredDiffIds.add(pid.trim());
      if (comp.componentType === 'BuildAuditCard') coveredAuditIds.add(pid.trim());
    }
  }

  const childIds: string[] = [];
  const cardComponents: Array<{
    id: string;
    '@catalogId': 'wraeclast-poe2';
    componentType: 'BuildAuditCard' | 'BuildDiffCard';
    properties: { proposalId: string };
  }> = [];

  createdProposals.forEach((prop, idx) => {
    if (prop.audit && !coveredAuditIds.has(prop.id)) {
      const id = `audit_${idx}`;
      childIds.push(id);
      cardComponents.push({
        id,
        '@catalogId': 'wraeclast-poe2',
        componentType: 'BuildAuditCard',
        properties: { proposalId: prop.id },
      });
    }
    if (!coveredDiffIds.has(prop.id)) {
      const id = `diff_${idx}`;
      childIds.push(id);
      cardComponents.push({
        id,
        '@catalogId': 'wraeclast-poe2',
        componentType: 'BuildDiffCard',
        properties: { proposalId: prop.id },
      });
    }
  });

  if (childIds.length === 0) return [...surfaces];

  const components = [
    {
      id: 'root',
      componentType: 'Column',
      properties: { gap: 10 },
      children: childIds,
    },
    ...cardComponents,
  ];

  return applyA2uiEnvelopes(surfaces, [
    {
      protocolVersion: '1.0',
      agent_to_renderer: {
        type: 'createSurface',
        surfaceId: `auto-proposals-${Date.now()}`,
        supportedCatalogIds: ['basic', 'wraeclast-poe2'],
        components,
      },
    },
  ]);
}

export interface RunAiTurnParams {
  getStore?: () => AppStore;
  store: AppStore;
  settings: AiSettings;
  history: readonly AiChatMessage[];
  userText: string;
  signal?: AbortSignal;
  onUpdate: (patch: Partial<AiChatMessage>) => void;
  onRegisterProposal: (proposal: BuildProposal) => void;
}

export interface RunAiTurnResult {
  starterSimulation?: AiChatMessage['starterSimulation'];
  content: string;
  status: AiChatMessage['status'];
  toolTraces: AiToolTrace[];
  surfaces: A2uiSurfaceState[];
  proposalIds: string[];
  usage?: { inputTokens?: number; outputTokens?: number };
}

async function runLocalOfflineCoach(params: RunAiTurnParams): Promise<RunAiTurnResult> {
  const { store, userText, signal, onUpdate, onRegisterProposal } = params;
  const q = userText.toLowerCase();
  const traces: AiToolTrace[] = [];
  let surfaces: A2uiSurfaceState[] = [];
  const proposalIds: string[] = [];

  const runTool = async (name: string, args: Record<string, unknown>) => {
    const start = performance.now();
    const traceId = `tr-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const running: AiToolTrace = { id: traceId, name, labelKo: getAiToolLabelKo(name), status: 'running' };
    traces.push(running);
    onUpdate({ toolTraces: [...traces], statusNote: `${running.labelKo} 실행 중…` });

    const res = await executeAiToolAsync(name, args, params.getStore?.() ?? store, {
      getStore: params.getStore, signal,
      onProgress: (note) => onUpdate({ statusNote: note }),
    });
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

  const shopping = shopIntent(userText);
  if (shopping) {
    if (shopping.amount === undefined) {
      const slotHint = shopping.slot ? `${shopping.slot === 'weapon' ? '무기' : '장비'}` : '장비';
      const askBudget = [
        `어떤 예산으로 **${slotHint} 쇼핑 계획**을 세워 드릴까요?`,
        '- 예: `"5디바인으로 보스용 장비 맞춰줘"` 또는 `"80엑잘로 무기 바꿔줘"`',
        '- 좌측 **장비 쇼핑** 탭에서 예산을 입력하면 교체 우선순위와 공식 거래소 검색 링크를 한 번에 확인할 수 있습니다.',
      ].join('\n');
      onUpdate({
        content: askBudget,
        status: 'done',
        statusNote: undefined,
        toolTraces: [...traces],
        surfaces: [...surfaces],
        proposalIds: [...proposalIds],
      });
      return { content: askBudget, status: 'done', toolTraces: traces, surfaces, proposalIds };
    }
    const result = await runTool('plan_equipment_shopping', shopping);
    onUpdate({
      content: result.summaryKo,
      status: 'done',
      statusNote: undefined,
      toolTraces: [...traces],
      surfaces: [...surfaces],
      proposalIds: [...proposalIds],
    });
    return { content: result.summaryKo, status: 'done', toolTraces: traces, surfaces, proposalIds };
  }

  const authoring = await runLocalBuildAuthoring({ userText, history: params.history, runTool });
  if (authoring) {
    if (signal?.aborted) return { content: '', status: 'cancelled', toolTraces: traces, surfaces, proposalIds };
    onUpdate({
      content: authoring.content,
      status: 'done',
      statusNote: undefined,
      toolTraces: [...traces],
      surfaces: [...surfaces],
      proposalIds: [...proposalIds],
    });
    return { content: authoring.content, status: 'done', toolTraces: traces, surfaces, proposalIds };
  }

  let markdown = '';

  const wantsListingSearch = /매물/.test(q) && /조합|시뮬|최적|비교|추천/.test(q)
    && /저장|수집|후보|비교함|모아\s*둔|모은|담아\s*둔|담은/.test(q);
  const explicitRate = q.match(/환율\s*1\s*(?:div(?:ine)?|디바인?|딥)\s*=\s*([\d.,]+)\s*(?:ex(?:alted)?|엑잘|엑)(?=$|[\s·,.)\]~?!])/i);
  const explicitRateValue = (() => {
    if (!explicitRate) return null;
    const parsedRate = Number(explicitRate[1].replaceAll(',', ''));
    return Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : null;
  })();
  const promptForBudget = explicitRate ? q.replace(explicitRate[0], ' ') : q;
  const quotedEx = promptForBudget.match(
    /(?<![\d.,-])(-?(?:\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(?:\.\d+)?)\s*(?:ex(?:alted)?(?![a-z])|엑잘|엑(?=$|[\s,.?!~)]|으로|에|짜리|정도|이하|까지|만|쯤|씩))/i,
  );
  const quotedDiv = quotedEx
    ? null
    : promptForBudget.match(
        /(?<![\d.,-])(-?(?:\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(?:\.\d+)?)\s*(?:div(?:ine)?(?![a-z])|디바인|디바(?=$|[\s,.?!~)]|로|에|짜리|정도|이하|까지|만|쯤|씩)|딥(?=$|[\s,.?!~)]|으로|에|짜리|정도|이하|까지|만|쯤|씩)|신성한\s*오브)/i,
      );
  const activeDivineRate = (() => {
    if (explicitRateValue !== null) return explicitRateValue;
    return liveDivineRate(store.marketRates, store.selectedLeague);
  })();
  const budgetEx = quotedEx
    ? Number(quotedEx[1].replaceAll(',', ''))
    : quotedDiv && activeDivineRate !== null
      ? Number((Number(quotedDiv[1].replaceAll(',', '')) * activeDivineRate).toFixed(2))
      : undefined;
  async function explainDeaths() {
    const deathRes = await runTool('search_poe2_knowledge', { topic: 'deaths' });
    const bdRes = await runTool('get_calcs_breakdown', { section: 'defense' });
    const deathData = deathRes.data as {
      totalDeaths: number;
      recent: Array<{ zone: string; damageType: string; killer?: string; modIds?: string[] }>;
    };

    if (deathData.totalDeaths === 0) {
      const env: A2uiEnvelope = {
        protocolVersion: '1.0',
        agent_to_renderer: {
          type: 'createSurface',
          surfaceId: `death-survival-${Date.now()}`,
          supportedCatalogIds: ['basic', 'wraeclast-poe2'],
          components: [
            {
              id: 'root',
              '@catalogId': 'wraeclast-poe2',
              componentType: 'CheatsheetAlertCard',
              properties: {
                title: '보스 · 한방 사망 예방 생존 점검',
                sheetId: 'survival',
                tips: [
                  '1순위: 화염·냉기·번개 원소 저항 75% 캡을 먼저 맞추세요. 75% → 60%만 떨어져도 원소 피해가 60% 더 아픕니다.',
                  '2순위: 엔드게임 보스/균열/의식에서는 카오스 저항 최소 35~60%와 호신부(출혈/빙결/기절) 세팅이 핵심입니다.',
                  `현재 빌드 방어 지표(${bdRes.summaryKo})를 확인하고, [캠페인 · 맵핑 · 사망] 탭에서 사망 원인을 기록하면 맞춤형 위험 모드 제외 검색어를 자동 생성합니다.`,
                ],
              },
            },
          ],
        },
      };
      await runTool('render_a2ui_surface', { envelopes: [env] });
      markdown = [
        '아직 기록된 사망 로그는 없지만, **보스·맵핑 한방 사망 예방 핵심 점검**을 정리해 드립니다.',
        `- **현재 방어 현황:** ${bdRes.summaryKo}`,
        '- **원소 저항 75% 필수:** 저항이 15%만 비어도 받는 원소 피해가 1.6배로 급증합니다.',
        '- **호신부 & 카오스 저항:** 빙결·기절·출혈 호신부와 카오스 저항을 챙겨야 보스 연속 피격을 버팁니다.',
        '- 아래 **생존 치트시트 카드**를 눌러 보스별 최대 피격·기믹 대처법을 바로 확인해 보세요.',
      ].join('\n');
      return;
    }

    const regexRes = await runTool('generate_vendor_regex', { lang: 'ko', mode: 'waystone_exclude' });
    const regexData = regexRes.data as {
      regex: string;
      charCount?: number;
      selectedIds?: string[];
      reasonsKo?: string[];
    };
    const topZone = deathData.recent[0]?.zone ?? '현재 맵핑 구간';
    const topKind = deathData.recent[0]?.damageType ?? '원소/카오스 피해';
    const reasonSummary = (regexData.reasonsKo ?? []).slice(0, 4).join(', ') || '위험 경로석 모드';
    const charCount = regexData.charCount ?? (regexData.regex?.length ?? 0);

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
              sheetId: 'survival',
              tips: [
                `주요 위험 구간: ${topZone} · 피해 유형: ${topKind}`,
                `제외 대상 경로석 모드: ${reasonSummary}`,
                `현재 빌드 방어 지표(${bdRes.summaryKo}) 기준으로 원소 저항 75% 및 카오스 저항·물리 최대 피격을 점검하세요.`,
              ],
            },
          },
          {
            id: 'regex_card',
            '@catalogId': 'wraeclast-poe2',
            componentType: 'RegexCopyCard',
            properties: {
              title: `사망 로그 기반 경로석 제외 검색어·정규식 (${charCount}/250자)`,
              regex: regexData.regex || '"!관통|최대 원소 저항"',
              mode: 'waystone',
              clientLang: 'ko',
            },
          },
        ],
      },
    };
    await runTool('render_a2ui_surface', { envelopes: [env] });
    markdown = [
      `최근 사망 로그 **${deathData.totalDeaths}건**과 현재 빌드 방어 계산을 교차 분석해 **경로석 제외 검색어(정규식)**를 생성했습니다.`,
      `- **주요 위험 패턴:** ${topZone} (${topKind})`,
      `- **제외 대상 위험 모드:** ${reasonSummary}`,
      `- **방어 현황:** ${bdRes.summaryKo} (원소 저항 · 카오스 저항 · 실질 체력 기준)`,
      `- **경로석 제외 정규식 (${charCount}/250자):** \`${regexData.regex}\``,
      '- 아래 **검색어 복사 카드**를 바로 복사해 지도 보관함 검색창(Ctrl+F)에 붙여넣으세요.',
    ].join('\n');
  }

  async function explainCheatsheet() {
    const topicKeyword =
      /균열|breach/i.test(q) ? '균열'
      : /의식|ritual/i.test(q) ? '의식'
      : /환영|delirium/i.test(q) ? '환영'
      : /탐험|expedition/i.test(q) ? '탐험'
      : /심연|abyss/i.test(q) ? '심연'
      : /바알|사원|vaal/i.test(q) ? '바알'
      : /세케마|sekhema/i.test(q) ? '세케마'
      : /카오스\s*시련|울티마툼/i.test(q) ? '카오스'
      : /아틀라스|atlas/i.test(q) ? '아틀라스'
      : /생존|방어|저항/i.test(q) ? '생존'
      : /제작|화폐|크래프트/i.test(q) ? '제작'
      : /정복자|conqueror|보스|기믹/i.test(q) ? '정복자'
      : '';
    const kRes = await runTool('search_poe2_knowledge', { topic: 'cheatsheets', query: topicKeyword });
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
              title: first?.titleKo ?? 'PoE 2 1.0 정복자 핵심 요약',
              sheetId: first?.id ?? 'conquerors',
              tips,
            },
          },
        ],
      },
    };
    await runTool('render_a2ui_surface', { envelopes: [env] });
    markdown = `PoE 2 1.0 내장 치트시트에서 핵심 기믹 및 대처법을 조회했습니다.\n\n**${first?.titleKo ?? '1.0 가이드'}** 핵심 요약을 아래 카드로 정리해 드립니다. 필요하면 오른쪽 버튼으로 공략 치트시트 탭으로 바로 이동할 수 있습니다.`;
  }

  async function openConsultForm() {
    const presetRes = await runTool('search_gems_and_gear', { kind: 'preset', query: '', limit: 6 });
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
              badge: '맞춤 상담',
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
              options: ['생명력 + 방어도', '에너지 보호막 + 회피', 'CI (카오스 면역 — 생명력 1 대신 에너지 보호막)', '룬 수호 + 굴절'],
            },
          },
          {
            id: 'budget_slider',
            componentType: 'Slider',
            properties: {
              label: '예상 장비 예산 (엑잘)',
              value: '@path:/budgetEx',
              min: 10,
              max: 500,
              step: 10,
              unit: ' 엑잘',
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
              label: '이 조건으로 맞춤 빌드 제안 받기',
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
    await runTool('render_a2ui_surface', { envelopes: [formEnv] });
    markdown = [
      `현재 앱에 내장된 1.0 스타터 프리셋 **${presets.length}종**과 실시간 계산기를 바탕으로 맞춤 빌드를 설계할 수 있습니다.`,
      '아래 **맞춤 빌드 상담 카드**에서 목표·방어 스타일·예산을 선택한 뒤 버튼을 눌러 주세요.',
      presets.length > 0
        ? `- **추천 내장 프리셋:** ${presets.slice(0, 4).map((p) => p.nameKo).join(' · ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  const isItemPasteQuestion =
    /(?:Item Class:|Rarity:|아이템 종류:|아이템 희귀도:|희귀도:|방금 복사한.*아이템|현재 감정 중인)/.test(userText);
  const trimmedUser = userText.trim();
  const hasDomainIntent =
    /dps|ehp|생존|저항|방어|생명력|보호막|정신력|마나|돈|화폐|파밍|수익|패시브|노드|트리|스킬|보조\s*젬|링크|장비|무기|방어구|거래소|시세|업그레이드|사망|죽|데스|보스|기믹|정규식|필터|검색어|제작|크래프팅|비교|분석|진단|추천|최적화|치명타|화염|냉기|번개|카오스|레벨업|캠페인|액트|육성|상담|\b(?:resist|passive|skill|gem|gear|weapon|trade|boss|death|craft|filter|node|mana|crit)\b/i.test(
      trimmedUser,
    );
  const isGreetingOrGeneralHelp =
    !isItemPasteQuestion &&
    !hasDomainIntent &&
    trimmedUser.length <= 40 &&
    /^(?:안녕(?:하세요|하십니까)?|하이|헬로|ㅎㅇ|도와줘|도움(?:\s*좀)?|뭐\s*할\s*수|사용법|초보(?:인데|야|예요|에요)?|어디서부터|뭐부터|어떻게\s*(?:써|쓰|시작)|(?:hi|hello|hey|help)\b)/i.test(
      trimmedUser,
    );

  const hasExplicitHttpUrl = /https?:\/\/[^\s<>()]+/i.test(trimmedUser);
  const hasImportIntent = /가져와|불러와|임포트|import|열어\s*줘|적용해|변환해/i.test(trimmedUser);
  const pastedUrlCheck =
    !isItemPasteQuestion &&
    !q.startsWith('[저장 매물 조합]') &&
    !q.includes('[빌드 상담 선택 조건]')
      ? classifyDroppedOrPastedInput({ text: userText })
      : null;
  const isStandaloneOrImportUrl = (() => {
    const extractedUrl = pastedUrlCheck?.extractedUrl;
    if (!extractedUrl) return false;
    if (hasExplicitHttpUrl) {
      const withoutUrls = trimmedUser.replace(/https?:\/\/[^\s<>()]+/gi, '').trim();
      return withoutUrls.length === 0 || hasImportIntent || (!hasDomainIntent && withoutUrls.length <= 30);
    }
    try {
      const parsed = new URL(extractedUrl);
      if (parsed.pathname.length <= 1) return false;
      const bareWithoutScheme = extractedUrl.replace(/^https?:\/\//i, '');
      const bareNoWww = bareWithoutScheme.replace(/^www\./i, '');
      let remaining = trimmedUser;
      for (const variant of [bareWithoutScheme, bareNoWww]) {
        const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const stripped = remaining.replace(new RegExp(escaped, 'i'), '').trim();
        if (stripped.length < remaining.length) {
          remaining = stripped;
          break;
        }
      }
      if (remaining === trimmedUser) return false;
      remaining = remaining.replace(/^[<>[\]()]+|[<>[\]()]+$/g, '').trim();
      if (remaining.length === 0) return true;
      return hasImportIntent && !hasDomainIntent && remaining.length <= 24;
    } catch {
      return false;
    }
  })();
  const isBuildUrlPaste = Boolean(
    pastedUrlCheck &&
      isStandaloneOrImportUrl &&
      [
        'external_guide_url',
        'maxroll_planner_url',
        'pobb_or_share_url',
        'external_filter_site',
        'external_community_url',
        'external_trade_url',
      ].includes(pastedUrlCheck.kind),
  );

  const isTsComplete = store.pob2Report?.calculation.completeDpsAvailable === true;
  const isWeb10 =
    store.pob2Report?.calculation.completeDpsAvailable === false && !store.pobPrecise?.view.available;

  if (isItemPasteQuestion) {
    const hasRawItemBlock = /(?:Item Class:|Rarity:|아이템 종류:|아이템 희귀도:|희귀도:)/i.test(userText);
    const activeItemFallback =
      !hasRawItemBlock &&
      /현재 감정 중인/.test(userText) &&
      /(?:Item Class:|Rarity:|아이템 종류:|아이템 희귀도:|희귀도:)/i.test(store.activeItemText ?? '')
        ? store.activeItemText
        : null;
    const rawItemSource = hasRawItemBlock ? userText : activeItemFallback;
    const firstNonMetaLine = (rawItemSource ?? userText)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(
        (l) =>
          l &&
          !/^(?:\[복사 아이템 질문\]|방금 복사한|현재 감정 중인|Item Class:|Rarity:|아이템 종류:|아이템 희귀도:|희귀도:|```|---+)/i.test(
            l,
          ),
      );
    if (rawItemSource) {
      const cmpRes = await runTool('compare_item_text', { rawText: rawItemSource });
      if (cmpRes.ok) {
        markdown = [
          `복사하신 아이템(**${firstNonMetaLine ?? '아이템'}**)을 현재 빌드와 비교했습니다.`,
          `- **장착 비교 결과:** ${cmpRes.summaryKo}`,
          '- 거래소 시세 분포와 옵션별 가격 비교는 좌측 **감정 · 제작 · 시세** 탭에서 바로 조회할 수 있습니다.',
        ].join('\n');
      } else {
        markdown = [
          `복사하신 아이템(**${firstNonMetaLine ?? '아이템'}**)을 현재 빌드와 자동 비교하지 못했습니다.`,
          `- **사유:** ${cmpRes.summaryKo}`,
          '- 좌측 **감정 · 제작 · 시세** 탭에 붙여넣으면 옵션별 시세 분포와 PoB2 정밀 장착 비교를 직접 확인할 수 있습니다.',
        ].join('\n');
      }
    } else {
      markdown = [
        `복사하신 아이템(**${firstNonMetaLine ?? '아이템'}**)을 확인했습니다.`,
        '- 게임에서 아이템 위에 마우스를 올린 채 **Ctrl+C**로 복사한 원문을 여기에 붙여넣거나, 좌측 **감정 · 제작 · 시세** 탭에 붙여넣으면 **장착 전후 공격력·생존력 변화**와 **거래소 시세**를 바로 확인할 수 있습니다.',
      ].join('\n');
    }
  } else if (isBuildUrlPaste && pastedUrlCheck) {
    markdown = [
      `**${pastedUrlCheck.labelKo}**를 감지했습니다!`,
      `- 감지된 링크: \`${pastedUrlCheck.extractedUrl}\``,
      '- 상단 **빌드 가져오기** 버튼을 눌러 이 링크를 붙여넣으면 **패시브 트리 · 스킬 젬 · 장비 가이드**로 자동 변환해 내 빌드에 바로 열어드립니다.',
      pastedUrlCheck.actionGuideKo ? `- **참고:** ${pastedUrlCheck.actionGuideKo}` : '',
      '- 빌드를 불러온 뒤 여기서 다시 **"생존력 진단해 줘"** 또는 **"다음 패시브 추천해 줘"**라고 물어보시면 현재 빌드 기준으로 바로 분석해 드립니다.',
    ]
      .filter(Boolean)
      .join('\n');
  } else if (isGreetingOrGeneralHelp || (/(?:처음|입문|뉴비|초보)/.test(q) && /(?:뭐부터|어떻게\s*시작|해야\s*해|해야\s*되|알려)/.test(q) && !/화폐|돈|파밍|저항|dps|패시브/.test(q))) {
    markdown = [
      `안녕하세요! 현재 **무료 내장 코치**가 활성화되어 있습니다. (**${store.pob2State.buildName}** 기준)`,
      '',
      '**PoE 2 완전 처음이라면 이 4단계만 따라 하세요:**',
      '1. **스타터 빌드 고르기:** 아래 **스타터 자동 비교** 버튼이나 상단 **빌드 가져오기**에서 인기 1.0 스타터 1개를 고르세요.',
      '2. **1~6막 영구 보상 챙기기:** 좌측 **캠페인 · 맵핑 · 사망** 탭에서 막별 영구 패시브·정신력·저항 보상을 체크하며 진행하세요.',
      '3. **필터 켜기:** 좌측 **필터 · 상점 검색어** 탭에서 입문용 `.filter`를 설치하면 귀중한 화폐와 장비가 강조됩니다.',
      '4. **막힐 때 질문하기:** 아래 빠른 질문 버튼이나 `"보스한테 한방에 죽어"`, `"패시브 초기화 어떻게 해?"`, `"전직 언제 해?"`처럼 편하게 물어보세요.',
      '',
      '_자유로운 한국어 심층 상담을 원하시면 상단 **구독 · API 연결** 버튼에서 ChatGPT 또는 Claude를 연결해 보세요._',
    ].join('\n');
  } else if (/패시브.*(?:초기화|되돌리|잘못|지우|취소|환불)|(?:초기화|리스펙).*(?:어떻게|어디|골드|npc)/i.test(q) && !/무기\s*세트|최적화|탐색/.test(q)) {
    markdown = [
      '**PoE 2 패시브 포인트 초기화(리스펙) 방법**',
      '1. **마을의 "후드 쓴 자(The Hooded One)" NPC**에게 말을 걸어 **[패시브 스킬 환불]** 메뉴를 여세요. (1막 초반 퀘스트 완료 후 해금)',
      '2. **골드만으로 언제든 초기화 가능:** 후회의 오브가 필요 없으며, 레벨이 높을수록 노드당 골드 비용이 늘어납니다.',
      '3. **전직(어센던시) 노드도 환불 가능:** 일반 노드와 동일하게 골드로 환불할 수 있습니다. (단, 전직 클래스 자체 변경은 시련 재도전이 필요할 수 있음)',
      '4. **팁:** 골드가 부족하면 쓰지 않는 희귀 장비를 분해 대신 상점에 **골드로 판매**해 빠르게 모으세요.',
    ].join('\n');
  } else if (/(?:어센던시|전직).*(?:언제|어떻게|어디|방법|해요|하나요|포인트|시련)/.test(q)) {
    markdown = [
      '**PoE 2 전직(어센던시) 해금 및 8포인트 획득 순서**',
      '1. **1차 전직 (2포인트 · 2막 Lv.22+):** 2막 사막의 **세케마의 시련(Trial of the Sekhemas)** 1층을 클리어하면 첫 전직을 선택합니다.',
      '2. **2차 전직 (4포인트 · 3막 Lv.38+):** 3막의 **카오스의 시련(Trial of Chaos)** 4단계를 완료해 2포인트를 추가합니다.',
      '3. **3차 전직 (6포인트 · 엔드게임 Lv.60+):** 3층짜리 진(Djinn) 바르야(세케마) 또는 7~10단계 카오스의 시련을 클리어하세요.',
      '4. **4차 전직 (8포인트 · 엔드게임 Lv.75+):** 4층 세케마 시련(자로흐 보스) 또는 10단계 카오스 시련 + 운명의 수호자 보스를 처치하면 최종 8포인트가 완성됩니다.',
      '- 좌측 **공략 치트시트** 탭에서 세케마·카오스 시련 공략과 필수 유물 팁을 바로 볼 수 있습니다.',
    ].join('\n');
  } else if (/(?:스킬\s*젬|보조\s*젬|젬).*(?:어디서|얻|구하|끼우|장착|세공|홈|소켓|어떻게)/.test(q) && !/4l|5l|6l|링크\s*업|추천|최적화|비교/.test(q)) {
    markdown = [
      '**PoE 2 스킬 젬 · 보조 젬 장착 및 홈 늘리기**',
      '1. **미가공 젬(Uncut Gem) 사용:** 사냥 중 드롭되는 **미가공 스킬 젬 / 보조 젬 / 정신력 젬**을 우클릭하면 원하는 스킬을 직접 골라 만들 수 있습니다.',
      '2. **장비 홈이 아니라 스킬 자체에 보조 젬 장착:** PoE 2는 단축키 `G` 스킬 창에서 스킬 옆 빈 홈에 보조 젬을 바로 끼웁니다.',
      '3. **보조 젬 홈 늘리기 (최대 5개 = 6링크):** 기본 2홈에서 시작하며, **하급 / 상급 / 완벽한 세공사의 오브(Jeweller\'s Orb)**를 스킬 젬에 사용해 3 → 4 → 5홈으로 확장합니다.',
      '4. **주의:** 같은 이름의 보조 젬은 캐릭터 전체에서 원칙적으로 1개만 장착할 수 있습니다. (단, 젬링 리저네어 등 일부 예외)',
    ].join('\n');
  } else if (/거래소.*(?:어떻게|사용법|사는\s*법|사요|살\s*때|귓속말|즉시\s*구매)/.test(q)) {
    markdown = [
      '**PoE 2 공식 거래소 이용 방법 (초보자용)**',
      '1. **공식 거래소 접속:** 한국 서버는 `poe.kakaogames.com/trade2`, 글로벌은 `pathofexile.com/trade2`에서 로그인 후 검색합니다.',
      '2. **즉시 구매(비동기 거래소) 활용:** 즉시 구매 매물은 판매자가 오프라인이어도 골드 수수료를 내고 바로 구매할 수 있어 초보자에게 가장 편합니다.',
      '3. **귓속말 거래:** 일반 매물의 **[직접 귓속말]** 버튼을 누르면 게임 채팅으로 자동 전송되며, 파티 초대가 오면 판매자 은신처로 이동해 화폐(엑잘/디바인)와 교환하세요.',
      '4. **자동 검색 링크 만들기:** 좌측 **장비 쇼핑** 탭에서 예산과 부위만 고르면 내 빌드에 맞는 거래소 필터 링크를 1클릭으로 열어줍니다.',
    ].join('\n');
  } else if (/(?:디바인|신성한\s*오브|엑잘|카오스).*(?:비싸|시세|환율|가치|몇\s*엑잘|차이)/.test(q) && !/매물|조합|예산/.test(q)) {
    const mRes = await runTool('search_poe2_knowledge', { topic: 'market' });
    markdown = [
      '**PoE 2 주요 화폐 가치 · 실시간 시세 비교**',
      `- **현재 기준 시세:** ${mRes.summaryKo}`,
      '- **가치 서열 (일반적):** **신성한 오브(디바인)** > **카오스 오브** > **엑잘티드 오브(엑잘)** (리그 시점에 따라 변동)',
      '- 게임 내 **화폐 거래소(NPC 알바 등)**에서 골드 수수료만 내고 귓속말 없이 즉시 화폐끼리 환전할 수 있습니다.',
      '- 자세한 24시간 변동률과 환율 계산기는 좌측 **감정 · 제작 · 시세 > 실시간 시세 · 환산** 탭에서 확인하세요.',
    ].join('\n');
  } else if (/사망|죽|데스|death|제외\s*정규식|경로석\s*제외/.test(q)) {
    await explainDeaths();
  } else if (!q.includes('[빌드 상담 선택 조건]') && /새\s*빌드|빌드\s*상담|상담\s*폼|추천\s*빌드\s*고르|스타터\s*추천/.test(q)) {
    await openConsultForm();
  } else if (/필터|상점\s*검색어|창고\s*검색어/.test(q) && !/경로석\s*제외|사망/.test(q)) {
    markdown = [
      '**아이템 필터 · 상점 검색어**는 좌측 **필터 · 상점 검색어** 탭에서 1클릭으로 만들 수 있습니다.',
      '- **아이템 필터 만들기 (.filter):** 입문~초엄격 5단계 프리셋을 고른 뒤, 내 빌드 핵심 무기/장비 베이스를 자동으로 보호해 바로 설치할 수 있습니다.',
      '- **상점 · 창고 검색어:** 원하는 옵션을 체크해 복사한 뒤, 게임 내 상인/창고 검색창(`Ctrl+F`)에 그대로 붙여넣으면 일치하는 아이템만 반짝입니다.',
    ].join('\n');
  } else if (/마나|mana/i.test(q) && !/정신력|spirit/i.test(q) && !/dps|패시브\s*노드/i.test(q)) {
    markdown = [
      '**마나 부족 해결 체크리스트 (PoE 2)**',
      '1. **반지 · 목걸이 마나 재생 / 처치 시 마나 획득:** 초반~맵핑에서 가장 체감이 큰 옵션입니다.',
      '2. **보조 젬 배율 점검:** 보조 젬이 많을수록 스킬 마나 소모 배율이 커집니다. **영감(Inspiration)** 보조 젬이나 마나 소모 감소 패시브를 고려해 보세요.',
      '3. **정신력 버프(명상/명료함 등) & 마나 플라스크:** [내 빌드 > 장비] 탭에서 마나 플라스크 접두/접미를 "즉시 회복" 또는 "충전량 증가"로 맞추면 보스전에서 안정적입니다.',
    ].join('\n');
  } else if (/돈|화폐|파밍|수익|어떻게\s*벌|돈\s*벌/i.test(q) && !/거래소\s*검색|가중치/.test(q)) {
    const mRes = await runTool('search_poe2_knowledge', { topic: 'market' });
    markdown = [
      '**초보 · 중급자 PoE 2 화폐(엑잘/디바인) 파밍 가이드**',
      `- **현재 시세 요약:** ${mRes.summaryKo}`,
      '1. **감정 습관화:** 맵에서 주운 높은 아이템 레벨 희귀 무기·장신구는 게임에서 `Ctrl+C` 후 좌측 **감정 · 제작 · 시세** 탭에 붙여넣어 시세부터 확인하세요.',
      '2. **지휘관 파견 & 맵핑 기록:** [지휘관 · 거래 장부]와 [캠페인 · 맵핑 · 사망] 탭에서 시간당 수익이 잘 나오는 콘텐츠(균열·의식·정복자)를 집중 파밍하세요.',
      '3. **아이템 필터 단계 올리기:** 맵핑 속도가 붙으면 [필터 · 상점 검색어]에서 준엄격/엄격 프리셋으로 잡템을 줄이는 것이 수익 상승에 가장 효과적입니다.',
    ].join('\n');
  } else if (/레벨업|액트|캠페인|육성|초반\s*진행/.test(q) && !/dps|패시브\s*노드/.test(q)) {
    markdown = [
      '**캠페인 1~6막 빠른 육성 핵심 가이드**',
      '- 좌측 **캠페인 · 맵핑 · 사망** 탭에서 1~6막별 **영구 보상(패시브 포인트 · 정신력 · 영구 저항)**을 체크하면서 진행하세요.',
      '- Mobalytics·Maxroll에서 가져온 육성 가이드가 있다면 [내 빌드 > 가이드 · 가져오기] 탭에서 구간별 스킬·장비 체크리스트를 바로 볼 수 있습니다.',
      '- 막이 넘어갈 때마다 저항 페널티가 커지므로, 상인에게 이동 속도 장화와 저항 반지를 수시로 확인하세요.',
    ].join('\n');
  } else if (/치명타|치확|치피|\bcrit\b/i.test(q) && !/패시브\s*노드|보조\s*젬/.test(q)) {
    markdown = [
      '**치명타 확률 · 피해 올리는 핵심 순서**',
      '1. **무기 기본 치명타 확률이 1순위:** 무기에 붙은 `+X% 치명타 명중 확률`은 합연산으로 기본 치확을 올려줘 모든 치확 증가의 곱연산 기준이 됩니다.',
      '2. **치명타 확률 증가 + 치명타 피해 보너스 균형:** 투구·목걸이·반지·주얼에서 치확과 치피를 함께 챙기세요.',
      '3. **보조 젬 활용:** `초임계 치명타`·`불가피한 치명타` 등 치명타 보조 젬을 [내 빌드 > 스킬]에서 비교해 보세요.',
    ].join('\n');
  } else if (wantsListingSearch && quotedDiv && activeDivineRate === null) {
    markdown = [
      '현재 리그의 실시간 디바인 환율이 연동되지 않아 디바인 예산을 엑잘로 환산할 수 없습니다.',
      '- 채팅에 **`환율 1 div = 200 ex`**처럼 환율을 함께 적어 다시 요청해 주세요. (예: `"저장한 매물 3디바인으로 조합해줘 (환율 1 div = 200 ex)"`)',
      '- 또는 좌측 **[장비 쇼핑]** / **[감정 · 제작 · 시세]** 탭에서 **시세 갱신**을 눌러 최신 리그 환율을 먼저 연동해 주세요.',
    ].join('\n');
  } else if (q.startsWith('[저장 매물 조합]') || (wantsListingSearch && budgetEx !== undefined)) {
    const floor = q.match(/(?:최[소저]\s*원소\s*저항(?:은|을)?|원소\s*저항(?:은|을)?\s*최소)\s*(-?\d+(?:\.\d+)?)\s*%/)
      ?? q.match(/원소\s*저항(?:을|은)?\s*(-?\d+(?:\.\d+)?)\s*%\s*(?:유지|이상(?=\s*(?:$|[,.;·]|(?:으로\s*)?유지)))/);
    const chaosFloor = q.match(/(?:최[소저]\s*카오스\s*저항(?:은|을)?|카오스\s*저항(?:은|을)?\s*최소)\s*(-?\d+(?:\.\d+)?)\s*%/)
      ?? q.match(/카오스\s*저항(?:을|은)?\s*(-?\d+(?:\.\d+)?)\s*%\s*(?:유지|이상(?=\s*(?:$|[,.;·]|(?:으로\s*)?유지)))/);
    const spiritConstraint = /정신력\s*초과\s*허용/.test(q)
      ? false
      : /정신력\s*(?:여유\s*필수|부족\s*금지|≥\s*0|>=\s*0|유지)/.test(q)
        ? true
        : undefined;
    const objective = listingObjective(q);
    const result = await runTool('optimize_listing_combinations', {
      ...(explicitRateValue !== null ? { divineRate: explicitRateValue } : {}),
      budgetEx, objective,
      ...(floor ? { minEleResPct: Number(floor[1]) } : {}),
      ...(chaosFloor ? { minChaosResPct: Number(chaosFloor[1]) } : {}),
      ...(spiritConstraint !== undefined ? { requireSpiritNonNegative: spiritConstraint } : {}),
    });
    if (signal?.aborted) return { content: '', status: 'cancelled', toolTraces: traces, surfaces: [], proposalIds: [] };
    markdown = result.summaryKo;
    if (result.createdProposal) surfaces = ensureProposalDiffSurfaces(surfaces, [result.createdProposal]);
  } else if (q.includes('[빌드 상담 선택 조건]') && isWeb10) {
    const goalMatch = userText.match(/goal:\s*([^·—\n]+)/i);
    const defenseMatch = userText.match(/defense:\s*([^·—\n]+)/i);
    const budgetMatch = userText.match(/budgetEx:\s*(\d+)/i);
    const chosenGoal = goalMatch?.[1]?.trim() || '매핑+보스 밸런스';
    const chosenDefense = defenseMatch?.[1]?.trim() || '균형 방어';
    const budget = Math.max(10, Math.min(5000, Number(budgetMatch?.[1] ?? 80) || 80));
    markdown = [
      `선택하신 상담 조건(**${chosenGoal}** · **${chosenDefense}** · 예산 **${budget} 엑잘**)에 맞춘 **1.0 실행 가이드**를 정리했습니다.`,
      `- **1순위 (스타터/트리):** 상단 **스타터 자동 비교**에서 **${chosenGoal}**에 맞는 1.0 인기 스타터를 먼저 비교해 보세요.`,
      `- **2순위 (장비 쇼핑):** 좌측 **장비 쇼핑** 탭에서 예산 **${budget} 엑잘**을 입력하면 **${chosenDefense}** 중심의 공식 거래소 바로가기 검색 링크를 만들어 줍니다.`,
      '- **3순위 (방어 세팅):** 원소 저항 75% → 카오스 저항 35%+ → 호신부(빙결·출혈·기절) 순서로 챙기세요.',
      `- _실측 DPS·생존력 변화 비교를 원하시면 채팅창에 **"${budget}엑잘로 무기 맞춰줘"**처럼 입력해 바로 쇼핑 계획을 받아보세요._`,
    ].join('\n');
  } else if (isWeb10 && store.pob2Report) {
    if (/사망|죽|데스|death|제외\s*정규식|경로석\s*제외/.test(q)) {
      await explainDeaths();
    } else if (/치트|보스\s*기믹|정복자|콘텐츠|컨텐츠|균열|의식|탐험|환영|세케마|심연|바알|아틀라스|엔드게임|지도/.test(q)) {
      await explainCheatsheet();
    } else if (/정신력|spirit/i.test(q)) {
      const bd = await runTool('get_calcs_breakdown', { section: 'all' });
      markdown = [
        `**정신력 점검 (${store.pob2State.buildName})**`,
        `- ${bd.summaryKo}`,
        '- 1막·3막 캠페인 영구 정신력 보상을 모두 챙겼는지 [캠페인 · 맵핑 · 사망] 탭에서 확인하고, 갑옷·목걸이·셉터의 `+정신력` 옵션을 우선 확보하세요.',
      ].join('\n');
    } else if (/무기|장비|갑옷|투구|장갑|신발|반지|목걸이|허리띠/.test(q) && /추천|써야|업그레이드|교체|바꾸/.test(q)) {
      markdown = [
        '**장비 · 무기 업그레이드 추천 안내**',
        '- 좌측 **장비 쇼핑** 탭에서 예산을 입력하면 현재 빌드 기준으로 가장 효율 좋은 교체 부위와 **공식 거래소 바로가기 검색 링크**를 자동으로 만들어 줍니다.',
        '- 원하는 예산과 함께 `"5디바인으로 무기 맞춰줘"`처럼 물어보시면 바로 맞춤 검색 링크를 뽑아 드립니다.',
      ].join('\n');
    } else if (/(?:스킬|서포트\s*젬|보조\s*젬|링크).*(?:평가|최적화|추천|제안|비교|구성)|서포트\s*젬\s*링크/.test(q)) {
      const activeSetup = store.pob2State.skills.find((s) => s.id === store.pob2State.activeSkillSetupId) ?? store.pob2State.skills[0];
      const activeSkill = store.pob2Bundle?.gems.activeSkills.find((g) => g.id === activeSetup?.activeSkillId);
      const linkedSupports = (activeSetup?.supportIds ?? [])
        .map((id, idx) =>
          id && !activeSetup?.disabledSupportIndices?.includes(idx)
            ? store.pob2Bundle?.gems.supportGems.find((g) => g.id === id)?.nameKo
            : null,
        )
        .filter(Boolean);
      markdown = [
        `**1.0 스킬 · 보조 젬 링크 점검 (${activeSkill?.nameKo ?? activeSetup?.nameKo ?? '주력 스킬'})**`,
        `- **현재 연결 구성:** ${activeSetup ? `${activeSetup.linkSockets}링크 (${linkedSupports.length > 0 ? linkedSupports.join(' · ') : '연결된 보조 젬 없음'})` : '스킬 구성 없음'}`,
        '- **1.0 웹 모드 안내:** 1.0 보조 젬 전체 배율과 최종 DPS 비교는 **데스크톱 앱의 PoB2 1.0 정밀 엔진**에서 실측 계산됩니다.',
        '- 좌측 **[내 빌드 > 스킬]** 탭에서 검증된 주문 기본 적중·세공사의 오브 홈 단계와 보조 젬 구성을 직접 편집할 수 있으며, 데스크톱 앱에서는 보조 젬 교체별 실제 DPS 증감을 바로 확인할 수 있습니다.',
      ].join('\n');
    } else if (/(?:패시브|노드|트리).*(?:추천|찾아|경로|효율|최적화|제안|다음)|다음\s*패시브/.test(q)) {
      markdown = [
        `**1.0 다음 패시브 노드 · 경로 안내 (${store.pob2State.buildName})**`,
        `- **현재 배정된 패시브:** 총 **${store.pob2State.allocatedNodeIds.length}개** 노드 (Lv.${store.pob2State.level})`,
        '- **1.0 웹 모드 안내:** 노드별 포인트당 DPS/EHP 실측 효율 순위와 자동 경로 제안은 **데스크톱 앱의 PoB2 1.0 정밀 엔진**이 필요합니다.',
        '- 웹에서는 **[내 빌드 > 패시브 트리]**에서 직접 경로를 시뮬레이션하거나, 채팅 하단 **스타터 자동 비교**로 검증된 1.0 스타터 패시브 경로를 바로 비교해 보세요.',
      ].join('\n');
    } else if (/생명력|저항|\blife\b|resist/i.test(q) && !/방어도|회피|보호막|룬\s*수호/.test(q)) {
      markdown = (await runTool('get_calcs_breakdown', { section: /저항|resist/i.test(q) ? 'resists' : 'life' })).summaryKo;
    } else if (/방어|방어도|회피|보호막|룬\s*수호|최대\s*피격|생존|ehp|defen[cs]e/i.test(q)) {
      const defence = await runTool('get_calcs_breakdown', { section: 'defense' });
      markdown = `${defence.summaryKo}\n\n캐릭터 EHP와 최대 피격량은 현재 계산 범위 밖입니다.`;
    } else {
      const result = await runTool('get_calcs_breakdown', {});
      const calculation = store.pob2Report.calculation;
      const base = calculation.verifiedBaseMultiplierPct;
      const metric = calculation.scopedDps;
      const convertedTypeKo = calculation.primaryConvertedDamageType === 'lightning' ? '번개'
        : calculation.primaryConvertedDamageType === 'cold' ? '냉기'
          : calculation.primaryConvertedDamageType === 'fire' ? '화염'
            : calculation.primaryConvertedDamageType === 'chaos' ? '카오스' : '기타 유형';
      const split = calculation.primaryConvertedDps !== null && calculation.primaryConvertedDps > 0 && calculation.primaryPhysicalDps !== null
        ? `잔여 물리 ${calculation.primaryPhysicalDps.toLocaleString()} + 전환 ${convertedTypeKo} ${calculation.primaryConvertedDps.toLocaleString()} DPS입니다.`
        : '';
      const unlinked = metric.scope === 'verified_unlinked_primary_physical_rate' ||
        metric.scope === 'verified_unlinked_primary_weapon_origin_rate';
      const usedBrutality = metric.includesSupports && calculation.appliedVerifiedSupportIds.includes('SupportBrutalityPlayer');
      const scope = unlinked ? '연결된 보조 젬 효과를 제외했습니다.'
        : metric.scope === 'raw_weapon_physical_dps' ? '스킬 계수와 보조 젬 효과를 제외했습니다.' : '';
      markdown = [
        result.summaryKo + (usedBrutality ? ' (잔혹 I 적용)' : ''),
        split,
        base !== null ? `활성 스킬의 검증된 기본 적중 계수는 ${base}%입니다.` : '',
        result.data && typeof result.data === 'object' && 'spellIntrinsic' in result.data && result.data.spellIntrinsic
          ? '이 수치는 선택한 레벨에서 한 번 적중할 때의 기본 피해입니다. 전체 캐릭터 DPS는 검증되지 않았습니다.'
          : metric.value !== null ? [scope, '이 값은 전체 캐릭터 DPS가 아닙니다.'].filter(Boolean).join(' ') : '',
      ].filter(Boolean).join('\n\n');
    }
  } else if (/(?:무기\s*세트\s*(?:i{1,2}|1|2)?|무기\s*(?:i{1,2}|1|2)(?!\s*개|[0-9])(?:\b|만|쪽|은|는|을|를)|세트\s*(?:i{1,2}|1|2)|양쪽\s*무기|두\s*세트|weapon\s*set)/i.test(q)) {
    if (!isTsComplete) {
      const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
      markdown = [
        '**1.0 무기 세트 I/II 패시브 안내**',
        `- **현재 활성 무기 세트 기준(PoB2 정밀):** ${bdRes.summaryKo}`,
        '- 1.0 모드에서는 무기 세트 I/II 자동 분할 탐색이 지원되지 않으며, 현재 활성 세트의 공용 패시브만 정밀 검산합니다.',
        '- 좌측 **[내 빌드 > 패시브 트리]**에서 무기 세트 I/II를 전환하며 직접 노드를 배치하면 각 세트의 PoB2 정밀 DPS·EHP를 바로 비교할 수 있습니다.',
      ].join('\n');
    } else {
    const onlySet2 = /(?:ii|2)\s*(?:만|쪽만)|(?:무기|세트)\s*(?:ii|2)(?:는|을|를)?\s*(?:보스|수정|강화|최적)/i.test(q);
    const onlySet1 = /(?:^|\s)(?:i|1)\s*(?:만|쪽만)|(?:무기|세트)\s*(?:i|1)(?:은|는|을|를)?\s*(?:맵|수정|강화|최적)/i.test(q) && !onlySet2;
    const scope = onlySet2 ? 'set2' : onlySet1 ? 'set1' : 'both';
    const pointMatch = q.match(/(\d+)\s*(?:포인트|점|p)\s*(?:안|이내|까지|추가)?/i);
    const refundMatch = q.match(/환불\s*(?:비용|포인트)?\s*(\d+)/i);
    const maxAdditionalPoints = Math.max(0, Math.min(30, Number(pointMatch?.[1] ?? 6)));
    const set1Objective = /(?:i|1)[^\n]{0,20}(?:맵|mapping)/i.test(q) ? 'balanced' : /생존|방어|ehp/i.test(q) ? 'ehp' : 'balanced';
    const set2Objective = /(?:ii|2)[^\n]{0,24}(?:보스|boss|딜|dps|화력)/i.test(q) || /보스용/i.test(q)
      ? 'dps'
      : /생존|방어|ehp/i.test(q) ? 'ehp' : 'balanced';
    const result = await runTool('optimize_weapon_set_passives', {
      scope,
      maxAdditionalPoints,
      maxRespecPoints: Math.max(0, Math.min(150, Number(refundMatch?.[1] ?? 0))),
      set1Objective,
      set2Objective,
      ...(/(?:i|1)[^\n]{0,20}(?:맵|mapping)/i.test(q) ? { set1BossPreset: 'map_boss' } : {}),
      ...(/(?:ii|2)[^\n]{0,24}(?:보스|boss)/i.test(q) || /보스용/i.test(q) ? { set2BossPreset: 'pinnacle' } : {}),
      maxEvaluations: 384,
      budgetMs: 1800,
    });
    if (signal?.aborted) return { content: '', status: 'cancelled', toolTraces: traces, surfaces: [], proposalIds: [] };
    if (result.createdProposal) surfaces = ensureProposalDiffSurfaces(surfaces, [result.createdProposal]);
    const data = (result.data && typeof result.data === 'object' ? result.data : {}) as {
      candidates?: Array<{ set1?: { dps: number; ehp: number; skill: string }; set2?: { dps: number; ehp: number; skill: string } }>;
      evaluations?: number;
      timedOut?: boolean;
      partial?: boolean;
    };
    const partial = data.partial || data.timedOut;
    const best = data.candidates?.[0];
    markdown = best
      ? [
          `무기 ${scope === 'set1' ? 'I' : scope === 'set2' ? 'II' : 'I/II'} 범위를 일반 추가 지출 **${maxAdditionalPoints}P 이내**에서 역할별로 탐색했습니다.`,
          `- **무기 I:** ${best.set1?.skill ?? '현재 스킬'} · DPS ${(best.set1?.dps ?? 0).toLocaleString()} · EHP ${(best.set1?.ehp ?? 0).toLocaleString()}`,
          `- **무기 II:** ${best.set2?.skill ?? '현재 스킬'} · DPS ${(best.set2?.dps ?? 0).toLocaleString()} · EHP ${(best.set2?.ehp ?? 0).toLocaleString()}`,
          `- **탐색 범위:** ${data.evaluations ?? 0}회 평가${partial ? ' · 제한 도달(부분 탐색)' : ''}. 두 세트 DPS는 합산하지 않았습니다.`,
          result.ok && result.createdProposal
            ? '- 아래 Before/After 카드에서 공용/I/II 소속, 일반 추가 지출, 환불, 양쪽 수치를 확인한 뒤 한 번에 적용하세요.'
            : '',
        ].filter(Boolean).join('\n')
      : partial
        ? `${result.summaryKo}\n\n부분 탐색에서 확인한 후보만 비교했습니다. 아직 평가하지 않은 경로에 개선안이 있을 수 있습니다.`
        : result.summaryKo;
    }
  } else if (q.includes('[빌드 상담 선택 조건]')) {
    const goalMatch = userText.match(/goal:\s*([^·—\n]+)/i);
    const defenseMatch = userText.match(/defense:\s*([^·—\n]+)/i);
    const budgetMatch = userText.match(/budgetEx:\s*(\d+)/i);
    const chosenGoal = goalMatch?.[1]?.trim() || '매핑+보스 밸런스';
    const chosenDefense = defenseMatch?.[1]?.trim() || '균형 방어';
    const budgetEx = Math.max(10, Math.min(5000, Number(budgetMatch?.[1] ?? 80) || 80));

    const isOffenseGoal = /피나클\s*보스|고속\s*맵핑/.test(chosenGoal);
    const metric: 'dps' | 'ehp' | 'life' | 'es' = isOffenseGoal
      ? 'dps'
      : /에너지\s*보호막|ci|es/i.test(chosenDefense)
        ? 'es'
        : /생명력|방어도|룬\s*수호/i.test(chosenDefense)
          ? 'ehp'
          : 'ehp';
    const tradeObjective: 'balanced' | 'dps' | 'ehp' =
      metric === 'dps' ? 'dps' : /밸런스/i.test(chosenGoal) ? 'balanced' : 'ehp';
    const slotId = metric === 'dps' ? 'weapon' : 'body_armour';

    const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
    const rankRes = await runTool('rank_passive_nodes', { metric, limit: 3 });
    const tradeRes = await runTool('compute_trade_weights', { slotId, objective: tradeObjective, maxExalt: budgetEx });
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

    let topNode = ranked[0];
    let propRes: Awaited<ReturnType<typeof runTool>> | null = null;
    let lastRejectReason = '';
    for (const candidate of ranked) {
      const attempt = await runTool('propose_build_changes', {
        titleKo: `${chosenGoal} · ${chosenDefense} 맞춤 패시브 제안`,
        summaryKo: `선택하신 목표(${chosenGoal})·방어(${chosenDefense})·예산(${budgetEx} Ex) 기준으로 "${candidate.nameKo}" 경로를 시뮬레이션했습니다.`,
        operations: [{ kind: 'allocate_node_path', nodeId: candidate.nodeId }],
      });
      if (attempt.ok && attempt.createdProposal) {
        topNode = candidate;
        propRes = attempt;
        break;
      }
      if (attempt.summaryKo) lastRejectReason = attempt.summaryKo;
      propRes = attempt;
    }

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
    if (tradeRes.ok && Array.isArray(tradeData?.weights) && tradeData.weights.length > 0) {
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
      await runTool('render_a2ui_surface', {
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
      tradeRes.ok && Array.isArray(tradeData?.weights) && tradeData.weights.length > 0
        ? `- **예산 ${budgetEx} Ex 맞춤 거래 가중치:** **${tradeData.slotKo ?? '핵심 부위'}** 공식 거래소 필터를 함께 생성했습니다.`
        : `- **장비 탐색:** 좌측 **[장비 쇼핑]** 탭에서 예산 ${budgetEx} Ex 기준 공식 거래소 링크를 바로 열 수 있습니다.`,
      propRes?.ok && propRes.createdProposal
        ? '- 아래 **Before/After 비교 카드**에서 수치를 확인하고 **[변경 사항 적용]**으로 즉시 반영하세요.'
        : propRes && !propRes.ok
          ? `- **패시브 자동 적용 보류:** ${lastRejectReason || propRes.summaryKo}`
          : '',
    ].filter(Boolean).join('\n');
  } else if (/괴물|외계인|극효율|반메타|반\(반\)메타|슈타이너|임시\s*임대|예산\s*계층/.test(q)) {
    if (!isTsComplete) {
      const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
      const metric = /생존|탱|방어|ehp|최대\s*피격|원샷/i.test(q) ? 'ehp' : 'dps';
      const rankRes = await runTool('rank_passive_nodes', { metric, limit: 3 });
      const ranked = ((rankRes.data as { nodes?: Array<{ nameKo: string; pathCost: number; dpsGainPct: number; ehpGainPct: number }> })?.nodes ?? []);
      markdown = [
        '**1.0 정밀 모드 최적화 안내**',
        `- **현재 빌드(PoB2 정밀):** ${bdRes.summaryKo}`,
        '- 8대 하드 Floor 다중 변경 자동 탐색(외계인/반메타 최적화기)은 0.5 TS 계산기 전용이며, 1.0 모드에서는 PoB2 정밀 검산이 보장되는 **공용 패시브 효율 순위**와 **부위별 거래 가중치**를 제공합니다.',
        ...ranked.slice(0, 3).map(
          (n, i) =>
            `- **PoB2 실측 ${i + 1}순위 노드:** **${n.nameKo}** (+${n.pathCost}P, DPS ${n.dpsGainPct >= 0 ? '+' : ''}${n.dpsGainPct.toFixed(1)}% · EHP ${n.ehpGainPct >= 0 ? '+' : ''}${n.ehpGainPct.toFixed(1)}%)`,
        ),
        '- 다중 장비 조합 비교는 좌측 **[장비 쇼핑]** 또는 **[내 빌드 > 거래 · 매물]**에서 PoB2 정밀 비교를 사용해 주세요.',
      ].join('\n');
    } else {
    const objective = /생존|탱|방어|ehp/i.test(q)
      ? 'ehp'
      : /최대\s*피격|원샷|max\s*hit/i.test(q)
        ? 'max_hit'
        : /딜|화력|dps/i.test(q)
          ? 'dps'
          : 'balanced';
    const optRes = await runTool('optimize_build_search', {
      objective,
      runAntiMetaPass: true,
      budgetMs: 1800,
    });
    const optData = (optRes.data && typeof optRes.data === 'object' ? optRes.data : {}) as {
      error?: string;
      feasibleFound?: boolean;
      configLock?: { bossPresetLabelKo: string };
      candidates?: Array<{ titleKo: string; summaryKo: string; niche: string }>;
      bottlenecksKo?: string[];
      antiMetaBlockedKo?: string[];
    };
    const isSearchError = !optRes.ok || typeof optData.feasibleFound !== 'boolean';
    const childIds: string[] = [];
    const components: Array<Record<string, unknown>> = [];
    if (optRes.createdProposal) {
      if (optRes.createdProposal.audit) {
        childIds.push('audit_card');
        components.push({
          id: 'audit_card',
          '@catalogId': 'wraeclast-poe2',
          componentType: 'BuildAuditCard',
          properties: { proposalId: optRes.createdProposal.id },
        });
      }
      childIds.push('diff_card');
      components.push({
        id: 'diff_card',
        '@catalogId': 'wraeclast-poe2',
        componentType: 'BuildDiffCard',
        properties: { proposalId: optRes.createdProposal.id },
      });
    }
    if (isSearchError) {
      childIds.push('search_error_alert');
      components.push({
        id: 'search_error_alert',
        componentType: 'Alert',
        properties: {
          tone: 'amber',
          title: '최적화 탐색 실행 오류',
          message: optData.error || optRes.summaryKo || '빌드 최적화 탐색 결과를 받아오지 못했습니다.',
        },
      });
    } else if (optData.feasibleFound === false && (optData.bottlenecksKo?.length ?? 0) > 0) {
      childIds.push('bottleneck_alert');
      components.push({
        id: 'bottleneck_alert',
        componentType: 'Alert',
        properties: {
          tone: 'amber',
          title: '8대 하드 Floor 통과 해 0건 (무음 완화 금지)',
          message: optData.bottlenecksKo!.slice(0, 4).join(' · '),
        },
      });
    }
    if (childIds.length > 0) {
      await runTool('render_a2ui_surface', {
        envelopes: [
          {
            protocolVersion: '1.0',
            agent_to_renderer: {
              type: 'createSurface',
              surfaceId: `alien-opt-${Date.now()}`,
              supportedCatalogIds: ['basic', 'wraeclast-poe2'],
              components: [
                { id: 'root', componentType: 'Column', properties: { gap: 10 }, children: childIds },
                ...components,
              ] as never,
            },
          },
        ],
      });
    }
    markdown = isSearchError
      ? [
          '빌드 최적화 탐색 중 오류가 발생해 결과를 산출하지 못했습니다.',
          `- **원인:** ${optData.error || optRes.summaryKo || '최적화 도구 응답이 불완전합니다.'}`,
          '- PoB2 트리·젬 데이터가 정상 로드되었는지 확인한 뒤 다시 시도해 주세요.',
        ].join('\n')
      : optData.feasibleFound
        ? [
            `**${optData.configLock?.bossPresetLabelKo ?? '피너클 보스 기본 설정'}** (플라스크·충전·미증명 디버프 OFF) 기준으로 8대 하드 Floor를 모두 통과한 후보 **${optData.candidates?.length ?? 0}건**을 발굴했습니다.`,
            ...(optData.candidates ?? []).slice(0, 3).map((c) => `- **${c.titleKo}:** ${c.summaryKo}`),
            optData.antiMetaBlockedKo?.length
              ? `- **반(反)메타 패스 봉쇄 목록:** ${optData.antiMetaBlockedKo.slice(0, 4).join(', ')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n')
        : [
            `요청 조건(**${optData.configLock?.bossPresetLabelKo ?? '보스 기본 설정'}** · 플라스크 OFF) 안에서 **8대 하드 Floor**를 모두 통과하는 해를 찾지 못했습니다. (무음 완화 금지 원칙에 따라 임의로 기준을 낮추지 않았습니다.)`,
            `- **병목 하한선:** ${(optData.bottlenecksKo ?? []).slice(0, 4).join(' · ') || '장비 저항·최대 피격·마나 수지 부족'}`,
            '- 예산 계층을 올리거나 리스펙 허용치·장비 보강 후 다시 탐색해 보세요.',
          ].join('\n');
    }
  } else if (/사망|죽|데스|death|제외\s*정규식|경로석\s*제외/.test(q)) {
    await explainDeaths();
  } else if (/정신력|spirit|예약\s*초과/.test(q)) {
    if (!isTsComplete) {
      const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
      const bdData = bdRes.data as {
        pob2Precise?: { spirit?: number | null; spiritUnreserved?: number | null };
        player?: Record<string, unknown>;
      } | undefined;
      const precise = bdData?.pob2Precise;
      const pOut = bdData?.player ?? store.pobPrecise?.view.outputs?.player;
      const totalSpirit =
        precise?.spirit ?? (typeof pOut?.Spirit === 'number' && Number.isFinite(pOut.Spirit) ? pOut.Spirit : null);
      const freeSpirit =
        precise?.spiritUnreserved ??
        (typeof pOut?.SpiritUnreserved === 'number' && Number.isFinite(pOut.SpiritUnreserved)
          ? pOut.SpiritUnreserved
          : null);
      const reservedSpirit =
        totalSpirit !== null && freeSpirit !== null ? Math.max(0, Math.round(totalSpirit - freeSpirit)) : null;
      const spiritLine =
        totalSpirit !== null && freeSpirit !== null
          ? `총 **${Math.round(totalSpirit)}** · 점유 **${reservedSpirit}** · 잔여 **${Math.round(freeSpirit)}** (PoB2 정밀 실측)`
          : 'PoB2 정밀 계산 대기/오류 상태여서 저항·정신력을 아직 확인하지 못했습니다.';
      const shortage = freeSpirit !== null && freeSpirit < 0;
      markdown = [
        `**1.0 정신력(Spirit) 점검 (${store.pob2State.buildName})**`,
        `- **현재 정신력 현황:** ${spiritLine}`,
        freeSpirit === null
          ? '- **안내:** PoB2 정밀 계산 대기/오류 상태여서 저항·정신력을 아직 확인하지 못했습니다. 계산 완료 후 다시 질문하거나 **[내 빌드 > 스킬]**에서 정신력 점유를 확인해 주세요.'
          : shortage
            ? `- **주의:** 잔여 정신력이 **${Math.round(freeSpirit)}**로 부족합니다. **[내 빌드 > 스킬]**에서 우선순위가 낮은 정신력 버프를 끄거나, 갑옷·목걸이·셉터의 \`+정신력\` 옵션을 보강하세요.`
            : '- 현재 잔여 정신력이 확보되어 있습니다. 추가 오라·버프를 켤 때는 **[내 빌드 > 스킬]**에서 활성화하면 PoB2 정밀 수치가 즉시 갱신됩니다.',
        '- 1막·3막 캠페인 영구 정신력 보상을 모두 챙겼는지 **[캠페인 · 맵핑 · 사망]** 탭에서도 확인해 보세요.',
      ].join('\n');
    } else {
    const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
    const skRes = await runTool('evaluate_all_skills', {});
    const bdData = bdRes.data as {
      spirit?: Pob2CalcBreakdown['spirit'];
    };
    const bundle = store.pob2Bundle;
    const pob = store.pob2State;
    const ops: ProposalOp[] = [];
    const actionsKo: string[] = [];

    let propRes: Awaited<ReturnType<typeof runTool>> | null = null;
    if (bundle) {
      let working = structuredClone(pob);
      let rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, working);
      const beforeFree = rep.freeSpirit;

      if (rep.freeSpirit < 0) {
        let deficit = -rep.freeSpirit;
        const tryAddSpiritToSlot = (slotId: GearSlotId, addAmount: number) => {
          const slot = working.gear[slotId];
          if (!slot || slot.modLines.length >= 11) return false;
          // Preserve Smith of Kitava normal white body armour
          if (slotId === 'body_armour' && slot.modLines.length === 0 && /일반|흰/.test(slot.baseType + slot.nameKo)) {
            return false;
          }
          const line = `정신력 +${addAmount}`;
          const nextMods = [...slot.modLines, line];
          working = {
            ...working,
            gear: { ...working.gear, [slotId]: { ...slot, modLines: nextMods } },
          };
          ops.push({ kind: 'update_gear_mods', slotId, modLines: nextMods });
          actionsKo.push(`${slot.slotKo}에 "${line}" 보강`);
          rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, working);
          deficit = Math.max(0, -rep.freeSpirit);
          return true;
        };

        if (deficit <= 55) {
          tryAddSpiritToSlot('amulet', Math.min(60, deficit + 5));
        }

        if (rep.freeSpirit < 0) {
          const spiritSkills = working.skills
            .filter((sk) => sk.enabled && sk.id !== working.activeSkillSetupId)
            .map((sk) => ({
              sk,
              cost: bundle.gems.activeSkills.find((g) => g.id === sk.activeSkillId)?.spiritCost ?? 0,
            }))
            .filter((x) => x.cost > 0)
            .sort((a, b) => b.cost - a.cost);

          for (const item of spiritSkills) {
            if (rep.freeSpirit >= 0) break;
            working = {
              ...working,
              skills: working.skills.map((s) => (s.id === item.sk.id ? { ...s, enabled: false } : s)),
            };
            ops.push({ kind: 'toggle_skill', setupId: item.sk.id, enabled: false });
            actionsKo.push(`정신력 버프 "${item.sk.nameKo}" 비활성화 (-${item.cost} 점유)`);
            rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, working);
          }
        }

        if (rep.freeSpirit < 0) {
          for (const slotId of ['amulet', 'body_armour', 'helmet'] as GearSlotId[]) {
            if (rep.freeSpirit >= 0) break;
            const need = Math.min(120, Math.max(30, -rep.freeSpirit + 10));
            tryAddSpiritToSlot(slotId, need);
          }
        }
      } else {
        const amulet = working.gear.amulet;
        const nextMods = [...amulet.modLines.slice(0, 11), '정신력 +35'];
        ops.push({ kind: 'update_gear_mods', slotId: 'amulet', modLines: nextMods });
        actionsKo.push('목걸이에 "정신력 +35" 여유분 확보');
      }

      propRes =
        ops.length > 0
          ? await runTool('propose_build_changes', {
              titleKo: beforeFree < 0 ? '정신력 초과 해결 및 점유 균형 제안' : '정신력 여유 확보 제안',
              summaryKo: actionsKo.join(' · '),
              operations: ops,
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
      childIds.push('spirit_alert');
      components.push({
        id: 'spirit_alert',
        componentType: 'Alert',
        properties: {
          tone: beforeFree < 0 ? 'crimson' : 'jade',
          title: `정신력 수지 분석 (${bdData.spirit?.pool.final ?? 0} 총 / ${bdData.spirit?.reserved ?? 0} 점유 / 잔여 ${beforeFree})`,
          message: actionsKo.join(' · ') || '현재 잔여 정신력이 안정 범위입니다.',
        },
      });
      await runTool('render_a2ui_surface', {
        envelopes: [
          {
            protocolVersion: '1.0',
            agent_to_renderer: {
              type: 'createSurface',
              surfaceId: `spirit-fix-${Date.now()}`,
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

    const sp = bdData.spirit;
    markdown = [
      `현재 빌드의 **정신력** 수지(총 **${sp?.pool.final ?? 0}** · 점유 **${sp?.reserved ?? 0}** · 잔여 **${sp?.free ?? 0}**, 스킬 평가: ${skRes.summaryKo})를 분석했습니다.`,
      `- **조정 내역:** ${actionsKo.join(', ') || '잔여 정신력 안정화 완료'}`,
      propRes?.ok && propRes.createdProposal
        ? '- **잔여 정신력 ≥ 0**을 보장하는 시뮬레이션 결과를 아래 **Before/After 비교 카드**에서 확인한 뒤 적용하세요.'
        : '',
    ].filter(Boolean).join('\n');
    }
  } else if (/시간\s*상실|주얼|time-?lost|jewel|반경\s*최적화/.test(q)) {
    if (!isTsComplete) {
      const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
      const allocCount = store.pob2Bundle
        ? store.pob2Bundle.tree.jewelSocketIds.filter((id) => store.pob2State.allocatedNodeIds.includes(id)).length
        : 0;
      markdown = [
        `**1.0 주얼 · 시간 상실 주얼 배치 안내 (${store.pob2State.buildName})**`,
        `- **현재 빌드(PoB2 정밀):** ${bdRes.summaryKo} · 현재 할당된 주얼 소켓 **${allocCount}개**`,
        '- 1.0 모드에서는 시간 상실 주얼 반경 자동 스캔·자동 장착 제안이 지원되지 않습니다.',
        '- 좌측 **[내 빌드 > 패시브 트리]**에서 주얼 소켓을 선택해 주얼을 직접 장착하면, PoB2 정밀 엔진이 실제 DPS·생존력 변화를 즉시 계산해 줍니다.',
      ].join('\n');
    } else {
    const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
    const bundle = store.pob2Bundle;
    const pob = store.pob2State;
    const ops: ProposalOp[] = [];
    let chosenJewelNameKo = '시간 상실 주얼';
    let chosenSocketId = '';
    let radiusNodesSummary = '';
    let addedRadiusNode: {
      nodeId: string;
      nameKo: string;
      nameEn: string;
      pathCost: number;
      stats: string[];
      dpsGainPct: number;
      ehpGainPct: number;
    } | null = null;

    if (bundle) {
      const cls = bundle.tree.classes.find((c) => c.id === pob.classId) ?? bundle.tree.classes[0];
      const asc = cls?.ascendancies.find((a) => a.id === pob.ascendancyId);
      const classStartId = cls?.startNodeId ?? '';
      const ascStartId = asc?.startNodeId ?? null;
      const allocSet = new Set(pob.allocatedNodeIds);
      const beforeRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob);

      const timelostJewels = bundle.socketables.jewels.filter(
        (j) => j.id.includes('timelost') || j.rarity === 'timelost',
      );
      let candidateSockets = bundle.tree.jewelSocketIds.filter((id) => allocSet.has(id));
      let allocatedNewSocketPath: string[] = [];

      if (candidateSockets.length === 0) {
        let bestPath: string[] = [];
        for (const sid of bundle.tree.jewelSocketIds) {
          const p = findShortestPassivePath(bundle.tree, allocSet, sid, classStartId, ascStartId);
          if (p.length > 0 && (bestPath.length === 0 || p.length < bestPath.length)) {
            bestPath = p;
          }
        }
        if (bestPath.length > 0) {
          allocatedNewSocketPath = bestPath;
          candidateSockets = [bestPath[bestPath.length - 1]];
        }
      }

      const baseAllocAfterSocket = new Set([...pob.allocatedNodeIds, ...allocatedNewSocketPath]);

      interface CandidateEval {
        socketId: string;
        jewelId: string;
        jewelNameKo: string;
        radiusNodeId: string | null;
        radiusNodePathLen: number;
        smallCount: number;
        notableCount: number;
        score: number;
        dpsGainPct: number;
        ehpGainPct: number;
      }

      let best: CandidateEval | null = null;

      for (const sid of candidateSockets) {
        const sockNode = bundle.tree.nodes[sid];
        if (!sockNode) continue;
        for (const jewel of timelostJewels) {
          const inside = findAllocatedNodesInRadius(bundle.tree, baseAllocAfterSocket, sid, jewel.radius);
          const r2 = jewel.radius * jewel.radius;

          const sameJewel = pob.socketedJewels[sid] === jewel.id && allocatedNewSocketPath.length === 0;
          if (!sameJewel) {
            const testState = structuredClone(pob);
            testState.allocatedNodeIds = [...baseAllocAfterSocket];
            testState.socketedJewels = { ...testState.socketedJewels, [sid]: jewel.id };
            const afterRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, testState);
            const dpsGainPct =
              beforeRep.effectiveDps > 0
                ? ((afterRep.effectiveDps - beforeRep.effectiveDps) / beforeRep.effectiveDps) * 100
                : 0;
            const ehpGainPct =
              beforeRep.overallEhp > 0
                ? ((afterRep.overallEhp - beforeRep.overallEhp) / beforeRep.overallEhp) * 100
                : 0;
            const densityBonus = inside.notableCount * 2 + inside.smallCount * 0.5;
            const score = dpsGainPct * 1.2 + ehpGainPct * 0.8 + densityBonus;
            if (!best || score > best.score) {
              best = {
                socketId: sid,
                jewelId: jewel.id,
                jewelNameKo: jewel.nameKo,
                radiusNodeId: null,
                radiusNodePathLen: 0,
                smallCount: inside.smallCount,
                notableCount: inside.notableCount,
                score,
                dpsGainPct,
                ehpGainPct,
              };
            }
          }

          const nearbyUnallocNotables: Array<{ id: string; path: string[] }> = [];
          for (const n of Object.values(bundle.tree.nodes)) {
            if (n.asc || n.kind !== 'notable' || baseAllocAfterSocket.has(n.id)) continue;
            const dx = n.x - sockNode.x;
            const dy = n.y - sockNode.y;
            if (dx * dx + dy * dy > r2) continue;
            const path = findShortestPassivePath(bundle.tree, baseAllocAfterSocket, n.id, classStartId, ascStartId);
            if (path.length > 0 && path.length <= 3) {
              nearbyUnallocNotables.push({ id: n.id, path });
            }
          }
          for (const cand of nearbyUnallocNotables.slice(0, 6)) {
            const testAlloc = new Set([...baseAllocAfterSocket, ...cand.path]);
            const insideWithNode = findAllocatedNodesInRadius(bundle.tree, testAlloc, sid, jewel.radius);
            const testState = structuredClone(pob);
            testState.allocatedNodeIds = [...testAlloc];
            testState.socketedJewels = { ...testState.socketedJewels, [sid]: jewel.id };
            const afterRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, testState);
            const dpsGainPct =
              beforeRep.effectiveDps > 0
                ? ((afterRep.effectiveDps - beforeRep.effectiveDps) / beforeRep.effectiveDps) * 100
                : 0;
            const ehpGainPct =
              beforeRep.overallEhp > 0
                ? ((afterRep.overallEhp - beforeRep.overallEhp) / beforeRep.overallEhp) * 100
                : 0;
            const densityBonus = insideWithNode.notableCount * 2 + insideWithNode.smallCount * 0.5;
            const score = (dpsGainPct * 1.2 + ehpGainPct * 0.8) / Math.max(1, cand.path.length * 0.65) + densityBonus;
            if (!best || score > best.score) {
              best = {
                socketId: sid,
                jewelId: jewel.id,
                jewelNameKo: jewel.nameKo,
                radiusNodeId: cand.id,
                radiusNodePathLen: cand.path.length,
                smallCount: insideWithNode.smallCount,
                notableCount: insideWithNode.notableCount,
                score,
                dpsGainPct,
                ehpGainPct,
              };
            }
          }
        }
      }

      if (best) {
        chosenJewelNameKo = best.jewelNameKo;
        chosenSocketId = best.socketId;
        radiusNodesSummary = `소형 ${best.smallCount}개 · 주요 ${best.notableCount}개`;
        if (allocatedNewSocketPath.length > 0) {
          ops.push({ kind: 'allocate_node_path', nodeId: best.socketId });
        }
        if (pob.socketedJewels[best.socketId] !== best.jewelId) {
          ops.push({ kind: 'socket_jewel', socketNodeId: best.socketId, jewelId: best.jewelId });
        }
        if (best.radiusNodeId) {
          ops.push({ kind: 'allocate_node_path', nodeId: best.radiusNodeId });
          const rn = bundle.tree.nodes[best.radiusNodeId];
          if (rn) {
            addedRadiusNode = {
              nodeId: rn.id,
              nameKo: localizePoe2NodeNameKo(rn),
              nameEn: rn.name,
              pathCost: best.radiusNodePathLen,
              stats: rn.stats.slice(0, 4).map(localizePoe2StatKo),
              dpsGainPct: best.dpsGainPct,
              ehpGainPct: best.ehpGainPct,
            };
          }
        }
      }
    }

    const propRes =
      ops.length > 0
        ? await runTool('propose_build_changes', {
            titleKo: `시간 상실 주얼 반경 최적화 (${chosenJewelNameKo})`,
            summaryKo: `주얼 소켓(${chosenSocketId}) 반경 내 배정 노드(${radiusNodesSummary}) 밀도를 기준으로 시간 상실 주얼과 반경 노드를 시뮬레이션했습니다.`,
            operations: ops,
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
    if (addedRadiusNode) {
      childIds.push('pnode_radius');
      components.push({
        id: 'pnode_radius',
        '@catalogId': 'wraeclast-poe2',
        componentType: 'PassiveNodeCard',
        properties: {
          nodeId: addedRadiusNode.nodeId,
          nameKo: addedRadiusNode.nameKo,
          nameEn: addedRadiusNode.nameEn,
          dpsGainPct: addedRadiusNode.dpsGainPct,
          ehpGainPct: addedRadiusNode.ehpGainPct,
          pathCost: addedRadiusNode.pathCost,
          stats: addedRadiusNode.stats,
        },
      });
    }
    if (childIds.length > 0) {
      await runTool('render_a2ui_surface', {
        envelopes: [
          {
            protocolVersion: '1.0',
            agent_to_renderer: {
              type: 'createSurface',
              surfaceId: `timelost-opt-${Date.now()}`,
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
      `현재 빌드(${bdRes.summaryKo})의 **주얼 소켓** 반경 내 패시브 밀도를 스캔해 **시간 상실 주얼** 최적 배치를 시뮬레이션했습니다.`,
      `- **추천 시간 상실 주얼:** **${chosenJewelNameKo}** (소켓 ${chosenSocketId || '최단 소켓'} · 반경 내 배정 노드 ${radiusNodesSummary || '분석 완료'})`,
      addedRadiusNode
        ? `- **반경 추가 시너지 노드:** **${addedRadiusNode.nameKo}** (+${addedRadiusNode.pathCost}P)`
        : '- 기존 반경 내 배정 노드의 증폭 효율을 극대화했습니다.',
      propRes?.ok && propRes.createdProposal
        ? '- 아래 **Before/After 비교 카드**에서 유효 DPS·유효 체력(EHP) 변화를 확인하고 적용하세요.'
        : '',
    ].filter(Boolean).join('\n');
    }
  } else if (/4l|5l|6l|링크\s*업|스킬|서포트|보조\s*젬|젬|링크/.test(q)) {
    const bundle = store.pob2Bundle;
    const pob = store.pob2State;
    const activeSetup = pob.skills.find((s) => s.id === pob.activeSkillSetupId) ?? pob.skills[0];

    if (!isTsComplete) {
      const bdRes = await runTool('get_calcs_breakdown', { section: 'offense' });
      const activeName =
        bundle?.gems.activeSkills.find((g) => g.id === activeSetup?.activeSkillId)?.nameKo ??
        activeSetup?.nameKo ??
        '주력 스킬';
      const currentSupNames = (activeSetup?.supportIds ?? [])
        .map((id) => bundle?.gems.supportGems.find((g) => g.id === id)?.nameKo ?? id);
      markdown = [
        `**1.0 스킬 · 보조 젬 점검 (${activeName})**`,
        `- **PoB2 정밀 기준:** ${bdRes.summaryKo}`,
        `- **현재 연결된 보조 젬 (${currentSupNames.length}개):** ${currentSupNames.length > 0 ? currentSupNames.join(' · ') : '아직 없음'}`,
        '- 1.0에서는 좌측 **[내 빌드 > 스킬]** 탭에서 보조 젬을 추가·교체할 때마다 PoB2 정밀 엔진이 실제 DPS 변화를 즉시 계산해 줍니다.',
        '- 스킬 젬 홈은 **하급 → 상급 → 완벽한 세공사의 오브**로 최대 5보조(6링크)까지 늘릴 수 있습니다.',
      ].join('\n');
    } else {
    const skRes = await runTool('evaluate_all_skills', {});
    const supRes = await runTool('search_gems_and_gear', { kind: 'support', query: '', limit: 10 });
    const skData = skRes.data as {
      fullDps: number;
      rows: Array<{ setupId: string; nameKo: string; skillNameKo: string; effectiveDps: number }>;
    };
    let finalSupportIds: string[] = [];
    let finalSupportNamesKo: string[] = [];

    if (bundle && activeSetup) {
      const supportMap = new Map(bundle.gems.supportGems.map((g) => [g.id, g]));
      const activeSlotCap = Math.max(1, activeSetup.linkSockets - 1);
      const currentValidIds = activeSetup.supportIds
        .slice(0, activeSlotCap)
        .filter((id) => supportMap.has(id));

      const working = structuredClone(pob);
      const targetSetup = working.skills.find((s) => s.id === activeSetup.id)!;
      targetSetup.linkSockets = 6;
      targetSetup.supportIds = [...currentValidIds];

      while (targetSetup.supportIds.length < 5) {
        const rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, working);
        const used = new Set(targetSetup.supportIds);
        const pick =
          rep.topNextSupports.find((rec) => !used.has(rec.gem.id)) ??
          rep.topNextSupports[0];
        if (!pick) break;
        targetSetup.supportIds.push(pick.gem.id);
      }

      if (currentValidIds.length >= 5) {
        const baseRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, working);
        let bestDps = baseRep.effectiveDps;
        let bestIds = [...targetSetup.supportIds];
        const used = new Set(targetSetup.supportIds);
        const topCand = baseRep.topNextSupports.find((rec) => !used.has(rec.gem.id));
        if (topCand) {
          for (let i = 0; i < targetSetup.supportIds.length; i++) {
            const candidateIds = [...targetSetup.supportIds];
            candidateIds[i] = topCand.gem.id;
            const probe = structuredClone(working);
            probe.skills.find((s) => s.id === activeSetup.id)!.supportIds = candidateIds;
            const probeRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, probe);
            if (probeRep.effectiveDps > bestDps) {
              bestDps = probeRep.effectiveDps;
              bestIds = candidateIds;
            }
          }
        }
        targetSetup.supportIds = bestIds;
      }

      finalSupportIds = targetSetup.supportIds;
      finalSupportNamesKo = finalSupportIds.map((id) => supportMap.get(id)?.nameKo ?? id);
    } else {
      const sups = (Array.isArray(supRes.data) ? supRes.data : []) as Array<{
        id: string;
        nameKo: string;
        moreDmgPct: number;
      }>;
      const fallback = [...sups].sort((a, b) => b.moreDmgPct - a.moreDmgPct).slice(0, 5);
      finalSupportIds = fallback.map((s) => s.id);
      finalSupportNamesKo = fallback.map((s) => s.nameKo);
    }

    const fromLinks = activeSetup?.linkSockets ?? 4;
    const toLinks = Math.min(6, Math.max(2, finalSupportIds.length + 1));
    const propRes =
      finalSupportIds.length > 0
        ? await runTool('propose_build_changes', {
            titleKo:
              fromLinks < toLinks
                ? `주력 스킬 ${fromLinks}L → ${toLinks}L 서포트 젬 업그레이드`
                : '주력 스킬 고효율 6L 서포트 젬 구성 제안',
            summaryKo: `호환 서포트 젬(${finalSupportNamesKo.join(', ')})으로 링크를 최적화해 실측 유효 DPS를 시뮬레이션했습니다.`,
            operations: [
              {
                kind: 'update_skill_supports',
                setupId: activeSetup?.id,
                supportGemIds: finalSupportIds,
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
          skillNameKo: skData.rows.find((r) => r.setupId === activeSetup?.id)?.skillNameKo ?? skData.rows[0]?.skillNameKo ?? '주력 스킬',
          supports: finalSupportNamesKo,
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
    await runTool('render_a2ui_surface', {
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
    markdown = [
      `현재 주력 스킬(**${activeSetup?.nameKo ?? '주력 스킬'}**, ${fromLinks}L → **${toLinks}L**, Full DPS **${skData.fullDps.toLocaleString()}**)의 호환 보조 젬 조합을 실측 평가했습니다.`,
      `- **추천 보조 젬 (${finalSupportNamesKo.length}개):** ${finalSupportNamesKo.join(', ')}`,
      propRes?.ok && propRes.createdProposal
        ? '- 아래 **Before/After 비교 카드**에서 유효 DPS 상승폭을 확인한 뒤 1클릭으로 적용(및 언제든 실행 취소)하세요.'
        : '',
    ].filter(Boolean).join('\n');
    }
  } else if (/저항|방어|구멍|생존|ehp|생명력|취약|물리\s*최대\s*피격/.test(q)) {
    const bdRes = await runTool('get_calcs_breakdown', { section: isTsComplete ? 'all' : 'defense' });
    const rankRes = await runTool('rank_passive_nodes', { metric: 'ehp', limit: 3 });
    const ranked = ((rankRes.data as { nodes?: Array<Record<string, unknown>> })?.nodes ?? []) as Array<{
      nodeId: string;
      nameKo: string;
      nameEn: string;
      dpsGainPct: number;
      ehpGainPct: number;
      pathCost: number;
      stats: string[];
    }>;
    const pob = store.pob2State;

    if (!isTsComplete) {
      const bdData = bdRes.data as {
        pob2Precise?: {
          fireResist?: number | null;
          coldResist?: number | null;
          lightningResist?: number | null;
          chaosResist?: number | null;
          life?: number | null;
          energyShield?: number | null;
          totalEhp?: number | null;
          physMaxHit?: number | null;
        };
        player?: Record<string, unknown>;
      } | undefined;
      const precise = bdData?.pob2Precise;
      const pOut = bdData?.player ?? store.pobPrecise?.view.outputs?.player;
      const readRes = (preciseVal: number | null | undefined, playerKey: string): number | null => {
        if (typeof preciseVal === 'number' && Number.isFinite(preciseVal)) return preciseVal;
        const raw = pOut?.[playerKey];
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
      };
      const fire = readRes(precise?.fireResist, 'FireResist');
      const cold = readRes(precise?.coldResist, 'ColdResist');
      const light = readRes(precise?.lightningResist, 'LightningResist');
      const chaos = readRes(precise?.chaosResist, 'ChaosResist');
      const life = readRes(precise?.life, 'Life');
      const hasRes = fire !== null || cold !== null || light !== null;
      const isCI = life !== null && life <= 1 && (chaos ?? 0) >= 100;

      const gapsKo: string[] = [];
      if (fire !== null && fire < 75) gapsKo.push(`화염 저항 +${Math.ceil(75 - fire)}% 필요 (현재 ${Math.round(fire)}%)`);
      if (cold !== null && cold < 75) gapsKo.push(`냉기 저항 +${Math.ceil(75 - cold)}% 필요 (현재 ${Math.round(cold)}%)`);
      if (light !== null && light < 75) gapsKo.push(`번개 저항 +${Math.ceil(75 - light)}% 필요 (현재 ${Math.round(light)}%)`);
      if (!isCI && chaos !== null && chaos < 35) gapsKo.push(`카오스 저항 보강 권장 (현재 ${Math.round(chaos)}%)`);

      const topEhpNode = ranked[0];
      const propRes =
        topEhpNode && topEhpNode.ehpGainPct > 0
          ? await runTool('propose_build_changes', {
              titleKo: `생존력(EHP) 보강 패시브 제안 (${topEhpNode.nameKo})`,
              summaryKo: `PoB2 1.0 정밀 검산 1순위 생존 노드 "${topEhpNode.nameKo}" (+${topEhpNode.pathCost}P, EHP ${topEhpNode.ehpGainPct >= 0 ? '+' : ''}${topEhpNode.ehpGainPct.toFixed(1)}%) 경로입니다.`,
              operations: [{ kind: 'allocate_node_path', nodeId: topEhpNode.nodeId }],
            })
          : null;

      const childIds: string[] = [];
      const components: Array<Record<string, unknown>> = [];
      if (propRes?.ok && propRes.createdProposal) {
        childIds.push('diff_card');
        components.push({
          id: 'diff_card',
          '@catalogId': 'wraeclast-poe2',
          componentType: 'BuildDiffCard',
          properties: { proposalId: propRes.createdProposal.id },
        });
      }
      ranked.slice(0, 2).forEach((n, idx) => {
        const cid = `pnode_def_${idx}`;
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
        await runTool('render_a2ui_surface', {
          envelopes: [
            {
              protocolVersion: '1.0',
              agent_to_renderer: {
                type: 'createSurface',
                surfaceId: `def-10-${Date.now()}`,
                supportedCatalogIds: ['basic', 'wraeclast-poe2'],
                components: [
                  { id: 'root', componentType: 'Column', properties: { gap: 10 }, children: childIds },
                  ...components,
                ] as never,
              },
            },
          ],
        });
      }

      const resistSummary =
        hasRes || chaos !== null
          ? `화염 ${fire !== null ? `${Math.round(fire)}%` : '—'} / 냉기 ${cold !== null ? `${Math.round(cold)}%` : '—'} / 번개 ${light !== null ? `${Math.round(light)}%` : '—'} / 카오스 ${isCI ? '면역(CI)' : chaos !== null ? `${Math.round(chaos)}%` : '—'}`
          : null;

      markdown = [
        hasRes
          ? `현재 빌드(**${pob.buildName}**, ${bdRes.summaryKo})의 **1.0 PoB2 정밀 방어·저항**을 진단했습니다.`
          : `현재 빌드(**${pob.buildName}**)는 **PoB2 정밀 계산 대기/오류 상태여서 저항·정신력을 아직 확인하지 못했습니다.** (${bdRes.summaryKo})`,
        resistSummary ? `- **현재 저항(PoB2 실측):** ${resistSummary}` : '',
        !hasRes
          ? '- **저항 점검:** PoB2 정밀 계산 대기/오류 상태여서 저항·정신력을 아직 확인하지 못했습니다. 상단 정밀 계산이 완료된 뒤 다시 진단해 주세요.'
          : gapsKo.length > 0
            ? `- **우선 보강 구멍:** ${gapsKo.join(' · ')} → 좌측 **[장비 쇼핑]**에서 저항 유지 조건으로 교체 매물을 바로 찾을 수 있습니다.`
            : '- **저항 점검:** 주요 원소 저항이 안정 구간입니다. 최대 피격(물리·카오스) 및 호신부 구성을 함께 점검하세요.',
        topEhpNode
          ? `- **PoB2 실측 1순위 생존 노드:** **${topEhpNode.nameKo}** (+${topEhpNode.pathCost}P, EHP ${topEhpNode.ehpGainPct >= 0 ? '+' : ''}${topEhpNode.ehpGainPct.toFixed(1)}%)`
          : '',
        propRes?.ok && propRes.createdProposal
          ? '- 아래 **Before/After 비교 카드**에서 PoB2 정밀 검산 결과를 확인한 뒤 적용하세요.'
          : '',
      ].filter(Boolean).join('\n');
    } else {
    const bdData = bdRes.data as {
      pools?: { life: number; es: number; armour: number; evasion: number };
      resistances?: Pob2CalcBreakdown['resistances'];
    };

    const ops: ProposalOp[] = [];
    const repairNotesKo: string[] = [];

    const res = bdData.resistances;
    if (res) {
      const fireGap = Math.max(0, res.fire.capPct - res.fire.rawPct);
      const coldGap = Math.max(0, res.cold.capPct - res.cold.rawPct);
      const lightningGap = Math.max(0, res.lightning.capPct - res.lightning.rawPct);
      const isCI = res.chaos.immune || ((bdData.pools?.life ?? 100) <= 1 && res.chaos.effectivePct >= 100);
      const chaosGap = isCI ? 0 : Math.max(0, 35 - res.chaos.effectivePct);

      const pendingLines: string[] = [];
      const pushChunked = (label: string, gap: number, maxPerLine: number) => {
        let rem = Math.ceil(gap);
        while (rem > 0) {
          const chunk = Math.min(maxPerLine, Math.max(12, rem));
          pendingLines.push(`${label} +${chunk}%`);
          rem -= chunk;
        }
      };
      if (fireGap > 0) pushChunked('화염 저항', fireGap, 42);
      if (coldGap > 0) pushChunked('냉기 저항', coldGap, 42);
      if (lightningGap > 0) pushChunked('번개 저항', lightningGap, 42);
      if (chaosGap > 0) pushChunked('카오스 저항', chaosGap, 32);

      if (pendingLines.length === 0) {
        const esHeavy = isCI || (bdData.pools?.es ?? 0) > (bdData.pools?.life ?? 0);
        pendingLines.push(esHeavy ? '최대 에너지 보호막 +110' : '최대 생명력 +120');
      }

      const candidateSlots: GearSlotId[] = ['ring_1', 'ring_2', 'boots', 'belt', 'gloves', 'helmet'];
      const slotBuffers = new Map<GearSlotId, string[]>();
      let cursor = 0;
      for (const line of pendingLines) {
        let placed = false;
        for (let attempt = 0; attempt < candidateSlots.length; attempt++) {
          const sid = candidateSlots[(cursor + attempt) % candidateSlots.length];
          const existing = slotBuffers.get(sid) ?? [...pob.gear[sid].modLines];
          if (existing.length < 11) {
            existing.push(line);
            slotBuffers.set(sid, existing);
            cursor = (cursor + attempt + 1) % candidateSlots.length;
            placed = true;
            break;
          }
        }
        if (!placed) break;
      }

      for (const [sid, modLines] of slotBuffers.entries()) {
        ops.push({ kind: 'update_gear_mods', slotId: sid, modLines });
        repairNotesKo.push(`${pob.gear[sid].slotKo} 방어·저항 옵션 보강`);
      }
    }

    const topEhpNode = ranked[0];
    if (topEhpNode && topEhpNode.ehpGainPct > 0) {
      ops.push({ kind: 'allocate_node_path', nodeId: topEhpNode.nodeId });
      repairNotesKo.push(`방어 패시브 "${topEhpNode.nameKo}" (+${topEhpNode.pathCost}P, EHP +${topEhpNode.ehpGainPct.toFixed(1)}%)`);
    }

    const propRes =
      ops.length > 0
        ? await runTool('propose_build_changes', {
            titleKo: '방어·저항 구멍 수리 및 유효 체력(EHP) 보강 제안',
            summaryKo: repairNotesKo.join(' · '),
            operations: ops,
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
      const cid = `pnode_def_${idx}`;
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
      await runTool('render_a2ui_surface', {
        envelopes: [
          {
            protocolVersion: '1.0',
            agent_to_renderer: {
              type: 'createSurface',
              surfaceId: `def-repair-${Date.now()}`,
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
      `현재 빌드(**${pob.buildName}**, ${bdRes.summaryKo})의 **원소 저항·카오스 저항** 및 **유효 체력(EHP)** 취약 구멍을 진단하고 보강안을 시뮬레이션했습니다.`,
      res
        ? `- **현재 저항:** 화염 ${res.fire.effectivePct}% / 냉기 ${res.cold.effectivePct}% / 번개 ${res.lightning.effectivePct}% / 카오스 ${res.chaos.immune ? '면역(CI)' : `${res.chaos.effectivePct}%`}`
        : '- 현재 방어 지표를 분석했습니다.',
      `- **보강 내역:** ${repairNotesKo.join(' · ') || '핵심 생존 노드 보강'}`,
      propRes?.ok && propRes.createdProposal
        ? '- 아래 **Before/After 비교 카드**에서 원소 저항·물리 최대 피격·EHP 상승치를 확인한 뒤 적용하세요.'
        : '',
    ].filter(Boolean).join('\n');
    }
  } else if (/거래|매물|업그레이드|trade|가중치|장비\s*추천|(?:무기|갑옷|투구|장갑|신발|반지|목걸이|허리띠|방패|화살통|집중구|보조\s*무기).*(?:추천|써야|고르)/.test(q)) {
    const slotId: GearSlotId = /보조\s*무기|오프핸드|offhand|방패|화살통|집중구|shield|quiver|focus/i.test(q)
      ? 'offhand'
      : /투구|헬멧|helmet|머리/i.test(q)
        ? 'helmet'
        : /갑옷|body|갑주|흉갑|로브/i.test(q)
          ? 'body_armour'
          : /장갑|글러브|gloves/i.test(q)
            ? 'gloves'
            : /신발|장화|부츠|boots/i.test(q)
              ? 'boots'
              : /허리띠|벨트|belt/i.test(q)
                ? 'belt'
                : /목걸이|아뮬렛|amulet/i.test(q)
                  ? 'amulet'
                  : /(?:두\s*번째|2번|오른쪽)\s*반지|ring\s*2|ring_2/i.test(q)
                    ? 'ring_2'
                    : /반지|링|ring/i.test(q)
                      ? 'ring_1'
                      : /무기|weapon|지팡이|마법봉|활|석궁|철퇴|단검|육척봉|셉터|검|도끼|창/i.test(q)
                        ? 'weapon'
                        : 'weapon';
    const wRes = await runTool('compute_trade_weights', { slotId, objective: 'balanced', maxExalt: budgetEx ?? 80 });
    const wData = (wRes.data && typeof wRes.data === 'object' ? wRes.data : null) as {
      slotKo?: string;
      tradeUrlKr?: string;
      tradeUrlGlobal?: string;
      weights?: Array<{ labelKo: string; tradeWeight: number; dpsGainPct: number; ehpGainPct: number }>;
    } | null;
    if (!wRes.ok || !Array.isArray(wData?.weights)) {
      markdown = [
        '거래 가중치를 계산하지 못했습니다.',
        `- **사유:** ${wRes.summaryKo || '해당 부위의 옵션 가중치를 산출할 수 없습니다.'}`,
        '- 좌측 **[장비 쇼핑]** 탭에서 예산을 입력하면 공식 거래소 바로가기 검색 링크를 바로 열 수 있습니다.',
      ].join('\n');
    } else {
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
                slotKo: wData.slotKo ?? slotId,
                tradeUrlKr: wData.tradeUrlKr ?? '',
                tradeUrlGlobal: wData.tradeUrlGlobal ?? '',
                weights: wData.weights.slice(0, 5),
              },
            },
          ],
        },
      };
      await runTool('render_a2ui_surface', { envelopes: [env] });
      markdown = `현재 빌드 기준으로 **${wData.slotKo ?? slotId}** 부위의 옵션별 실측 DPS·EHP 가중치를 산출했습니다.\n\n가장 효율이 높은 옵션은 **${wData.weights[0]?.labelKo ?? '핵심 옵션'}**입니다. 아래 카드에서 공식 거래소 링크를 클릭하면 가중합 필터가 적용된 검색 페이지가 안전하게 열립니다.`;
    }
  } else if (/치트|보스|기믹|정복자|1\.0|컨텐츠|콘텐츠|균열|의식|탐험|환영|아틀라스|엔드게임|지도|세케마|시련|바알|심연/.test(q)) {
    await explainCheatsheet();
  } else {
    const metric = /생존|방어|ehp|생명력|취약/.test(q) ? 'ehp' : 'dps';
    const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
    const rankRes = await runTool('rank_passive_nodes', { metric, limit: 3 });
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
      ? await runTool('propose_build_changes', {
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
      await runTool('render_a2ui_surface', {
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
      propRes?.ok && propRes.createdProposal
        ? '- 아래 **비교 카드**에서 변경 전/후 수치를 확인하고 **변경 사항 적용** 버튼을 누르면 즉시 반영되며, 언제든 **실행 취소**로 되돌릴 수 있습니다.'
        : '',
      '\n_더 자유로운 PoE 2 1.0 심층 상담은 상단 **구독 · API 연결** 버튼에서 ChatGPT 계정 또는 API 키를 연결해 사용해 보세요._',
    ].filter(Boolean).join('\n');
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

  const simulation = simulationIntent(userText, settings.provider === 'local_coach');
  if (simulation) return runCoachSimulation(params, simulation);

  if (settings.provider === 'local_coach' || userText.startsWith('[저장 매물 조합]')) {
    return runLocalOfflineCoach(params);
  }

  const patchMode = store.pob2State.patchMode ?? '0.5';
  const systemPrompt = `${buildPoE2SystemPrompt(patchMode, settings.webSearchMode, store.pob2Report?.calculation.dataVersion)}\n\n### 실시간 앱 컨텍스트\n${buildAiContextBlock(store, settings.contextSlices)}`;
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
  const createdProposals: BuildProposal[] = [];
  let accumulatedText = '';
  let usage: { inputTokens?: number; outputTokens?: number } | undefined;

  // Local claude_cli runs its own MCP tool loop via ai-mcp-tool-request.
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
        const res = await executeAiToolAsync(mcpReq.name, parsedArgs, params.getStore?.() ?? store, {
          getStore: params.getStore, signal,
          onProgress: (note) => onUpdate({ statusNote: note }),
        });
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
          createdProposals.push(res.createdProposal);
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
    surfaces = ensureProposalDiffSurfaces(surfaces, createdProposals);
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

  let endedOnToolCalls = false;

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
      endedOnToolCalls = false;
      break;
    }

    endedOnToolCalls = true;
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

      const res = await executeAiToolAsync(tc.name, parsedArgs, params.getStore?.() ?? store, {
        getStore: params.getStore, signal,
        onProgress: (note) => onUpdate({ statusNote: note }),
      });
      traces[traces.length - 1] = {
        ...runningTrace,
        status: res.ok ? 'ok' : 'error',
        durationMs: Math.max(1, Math.round(performance.now() - start)),
        summaryKo: res.summaryKo,
      };
      if (res.createdProposal) {
        onRegisterProposal(res.createdProposal);
        proposalIds.push(res.createdProposal.id);
        createdProposals.push(res.createdProposal);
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

  // If tool rounds reached MAX_TOOL_ROUNDS with pending tool outputs and no final prose, run one final synthesis pass.
  if (endedOnToolCalls && !signal?.aborted) {
    onUpdate({ statusNote: '계산 및 제안 결과 요약 작성 중…' });
    const synthRequestId = `aireq-synth-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    let synthText = '';
    let synthCancelled = false;
    let synthErrorText: string | null = null;
    await runAiStreamRequest(
      {
        requestId: synthRequestId,
        provider: settings.provider,
        model: settings.model,
        systemPrompt: `${systemPrompt}\n\n(도구 호출 단계가 완료되었습니다. 더 이상 도구를 호출하지 말고, 지금까지 계산·생성된 빌드 제안과 장단점을 한국어로 가독성 좋게 정리해 주세요.)`,
        messages: wireMessages,
        tools: [],
        webSearchEnabled: false,
        reasoningEffort: effectiveReasoningEffort,
        reasoningSupported: supportsReasoning,
      },
      (ev) => {
        if (ev.kind === 'text_delta' && ev.text) {
          synthText += ev.text;
          const preview = extractA2uiFromMarkdown(accumulatedText ? `${accumulatedText}\n\n${synthText}` : synthText);
          onUpdate({
            content: preview.cleanText,
            statusNote: undefined,
            surfaces: preview.envelopes.length > 0 ? applyA2uiEnvelopes(surfaces, preview.envelopes) : surfaces,
          });
        } else if (ev.kind === 'done') {
          if (ev.inputTokens !== null && ev.inputTokens !== undefined) {
            usage = {
              inputTokens: (usage?.inputTokens ?? 0) + ev.inputTokens,
              outputTokens: (usage?.outputTokens ?? 0) + (ev.outputTokens ?? 0),
            };
          }
        } else if (ev.kind === 'error') {
          synthErrorText = ev.text || null;
        } else if (ev.kind === 'cancelled') {
          synthCancelled = true;
        }
      },
      signal,
    );
    if (synthCancelled || signal?.aborted) {
      onUpdate({ status: 'cancelled', statusNote: undefined });
      return { content: accumulatedText, status: 'cancelled', toolTraces: traces, surfaces, proposalIds, usage };
    }
    if (!synthErrorText && synthText.trim()) {
      accumulatedText = accumulatedText ? `${accumulatedText}\n\n${synthText}` : synthText;
    }
  }

  const parsedFinal = extractA2uiFromMarkdown(accumulatedText);
  if (parsedFinal.envelopes.length > 0) {
    surfaces = applyA2uiEnvelopes(surfaces, parsedFinal.envelopes);
  }
  surfaces = ensureProposalDiffSurfaces(surfaces, createdProposals);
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
