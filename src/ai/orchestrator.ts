import type { Pob2CalcBreakdown } from '../engine/buildCalcBreakdown';
import {
  calculatePob2Build,
  findAllocatedNodesInRadius,
  findShortestPassivePath,
} from '../engine/pob2Engine';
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
    const result = await runTool('plan_equipment_shopping', shopping);
    return { content: result.summaryKo, status: 'done', toolTraces: traces, surfaces, proposalIds };
  }

  const authoring = await runLocalBuildAuthoring({ userText, history: params.history, runTool });
  if (authoring) {
    if (signal?.aborted) return { content: '', status: 'cancelled', toolTraces: traces, surfaces, proposalIds };
    return { content: authoring.content, status: 'done', toolTraces: traces, surfaces, proposalIds };
  }

  let markdown = '';

  const wantsListingSearch = /매물/.test(q) && /조합|시뮬|최적|비교|추천/.test(q)
    && /저장|수집|후보|비교함|모아\s*둔|모은|담아\s*둔|담은/.test(q);
  const quotedEx = q.match(/(?<![\d.,-])(-?(?:\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(?:\.\d+)?)\s*(?:ex(?:alted)?\b|엑잘)/i);
  const budgetEx = quotedEx ? Number(quotedEx[1].replaceAll(',', '')) : undefined;
  async function explainDeaths() {
    const deathRes = await runTool('search_poe2_knowledge', { topic: 'deaths' });
    const bdRes = await runTool('get_calcs_breakdown', { section: 'defense' });
    const regexRes = await runTool('generate_vendor_regex', { lang: 'ko', mode: 'waystone_exclude' });
    const regexData = regexRes.data as {
      regex: string;
      charCount?: number;
      selectedIds?: string[];
      reasonsKo?: string[];
    };
    const deathData = deathRes.data as {
      totalDeaths: number;
      recent: Array<{ zone: string; damageType: string; killer?: string; modIds?: string[] }>;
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
              sheetId: 'pinnacle-bosses',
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
              title: `사망 로그 기반 경로석 제외 정규식 (${charCount}/250자)`,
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
      `최근 사망 로그 **${deathData.totalDeaths}건**과 현재 빌드 방어 계산을 교차 분석해 **경로석 제외 정규식**을 생성했습니다.`,
      `- **주요 위험 패턴:** ${topZone} (${topKind})`,
      `- **제외 대상 위험 모드:** ${reasonSummary}`,
      `- **방어 현황:** ${bdRes.summaryKo} (원소 저항 · 카오스 저항 · 유효 체력 기준)`,
      `- **경로석 제외 정규식 (${charCount}/250자):** \`${regexData.regex}\``,
      '- 아래 **정규식 복사 카드**를 바로 복사해 지도 보관함 필터에 붙여넣으세요.',
    ].join('\n');
  }

  async function explainCheatsheet() {
    const kRes = await runTool('search_poe2_knowledge', { topic: 'cheatsheets', query: '' });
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
    await runTool('render_a2ui_surface', { envelopes: [env] });
    markdown = `PoE 2 1.0 내장 치트시트에서 핵심 기믹 및 대처법을 조회했습니다.\n\n**${first?.titleKo ?? '1.0 가이드'}** 핵심 요약을 아래 인터랙티브 카드로 정리해 드립니다. 필요하면 오른쪽 버튼으로 치트시트 상세 탭으로 바로 이동할 수 있습니다.`;
  }

  const isItemPasteQuestion =
    /(?:Item Class:|Rarity:|아이템 종류:|아이템 희귀도:|방금 복사한.*아이템|현재 감정 중인)/.test(userText);
  const trimmedUser = userText.trim();
  const hasDomainIntent =
    /dps|ehp|생존|저항|방어|생명력|보호막|정신력|패시브|노드|트리|스킬|보조\s*젬|링크|장비|무기|방어구|거래소|시세|업그레이드|사망|죽|데스|보스|기믹|정규식|필터|제작|크래프팅|비교|분석|진단|추천|최적화|치명타|화염|냉기|번개|카오스|\b(?:resist|passive|skill|gem|gear|weapon|trade|boss|death|craft|filter|node)\b/i.test(
      trimmedUser,
    );
  const isGreetingOrGeneralHelp =
    !isItemPasteQuestion &&
    !hasDomainIntent &&
    trimmedUser.length <= 40 &&
    /^(?:안녕(?:하세요|하십니까)?|하이|헬로|ㅎㅇ|도와줘|도움(?:\s*좀)?|뭐\s*할\s*수|사용법|초보(?:인데|야|예요|에요)?|어디서부터|뭐부터|어떻게\s*(?:써|쓰|시작)|(?:hi|hello|hey|help)\b)/i.test(
      trimmedUser,
    );

  if (isItemPasteQuestion) {
    const firstNonMetaLine = userText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !/^(?:방금 복사한|Item Class:|Rarity:|아이템 종류:|아이템 희귀도:|---+)/i.test(l));
    markdown = [
      `복사하신 아이템(**${firstNonMetaLine ?? '아이템'}**)을 확인했습니다.`,
      '- 무료 내장 코치는 패시브·스킬·저항·사망 분석과 거래소 가중치 계산을 담당합니다.',
      '- 이 아이템의 **장착 전후 DPS·생존 변화**와 **거래소 시세**를 바로 확인하려면 좌측 메뉴 **감정 · 제작 · 시세** 탭에 그대로 붙여넣어(Ctrl+V) 보세요.',
      '- 자유로운 대화형 아이템 평가는 상단 **구독 · API 연결** 버튼에서 ChatGPT 또는 Claude를 연결하면 바로 이용할 수 있습니다.',
    ].join('\n');
  } else if (isGreetingOrGeneralHelp) {
    markdown = [
      `안녕하세요! 현재 **무료 내장 코치**가 활성화되어 있습니다. (**${store.pob2State.buildName}** 기준)`,
      '',
      '지금 바로 아래처럼 물어보시거나 빠른 질문 버튼을 눌러 보세요:',
      '- **생존력 진단**: "저항과 생존 취약점을 분석해 줘"',
      '- **다음 패시브 추천**: "다음에 찍을 DPS 패시브 노드 추천해 줘"',
      '- **스킬 링크 최적화**: "주력 스킬 보조 젬 추천해 줘"',
      '- **장비 업그레이드**: "무기 업그레이드 거래소 검색 조건 알려줘"',
      '- **사망 기록 분석 / 보스 공략**: "최근 사망 원인 분석해 줘" 또는 "정복자 보스 기믹 알려줘"',
      '- **해외 빌드 가져오기**: 상단 **빌드 가져오기** 버튼에 Mobalytics·Maxroll·poe.ninja·pobb.in 링크나 `.build` 파일을 놓으면 자동 변환됩니다.',
      '',
      '_자유로운 한국어 대화를 원하시면 상단 **구독 · API 연결** 버튼에서 ChatGPT 또는 Claude를 연결해 보세요._',
    ].join('\n');
  } else if (store.pob2Report?.calculation.completeDpsAvailable === false) {
    if (/사망|죽|데스|death|제외\s*정규식|경로석\s*제외/.test(q)) {
      await explainDeaths();
    } else if (/치트|보스\s*기믹|정복자|콘텐츠|컨텐츠|균열|의식|탐험|환영/.test(q)) {
      await explainCheatsheet();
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
        result.summaryKo + (usedBrutality ? ' (Brutality I 적용)' : ''),
        split,
        base !== null ? `활성 스킬의 검증된 기본 적중 계수는 ${base}%입니다.` : '',
        result.data && typeof result.data === 'object' && 'spellIntrinsic' in result.data && result.data.spellIntrinsic
          ? '이 수치는 선택한 레벨에서 한 번 적중할 때의 기본 피해입니다. 전체 캐릭터 DPS는 검증되지 않았습니다.'
          : metric.value !== null ? [scope, '이 값은 전체 캐릭터 DPS가 아닙니다.'].filter(Boolean).join(' ') : '',
      ].filter(Boolean).join('\n\n');
    }
  } else if (q.startsWith('[저장 매물 조합]') || (wantsListingSearch && budgetEx !== undefined)) {
    const floor = q.match(/(?:최[소저]\s*원소\s*저항(?:은|을)?|원소\s*저항(?:은|을)?\s*최소)\s*(-?\d+(?:\.\d+)?)\s*%/)
      ?? q.match(/원소\s*저항(?:을|은)?\s*(-?\d+(?:\.\d+)?)\s*%\s*(?:유지|이상(?=\s*(?:$|[,.;·]|(?:으로\s*)?유지)))/);
    const objective = listingObjective(q);
    const rate = q.startsWith('[저장 매물 조합]') ? q.match(/환율 1 div = ([\d.]+) ex$/) : null;
    const result = await runTool('optimize_listing_combinations', {
      ...(rate ? { divineRate: Number(rate[1]) } : {}),
      budgetEx, objective,
      ...(floor ? { minEleResPct: Number(floor[1]) } : {}),
    });
    if (signal?.aborted) return { content: '', status: 'cancelled', toolTraces: traces, surfaces: [], proposalIds: [] };
    markdown = result.summaryKo;
    if (result.createdProposal) surfaces = ensureProposalDiffSurfaces(surfaces, [result.createdProposal]);
  } else if (/(?:무기\s*(?:i{1,2}|1|2)|세트\s*(?:i{1,2}|1|2)|양쪽\s*무기|두\s*세트|weapon\s*set)/i.test(q)) {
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
          '- 아래 Before/After 카드에서 공용/I/II 소속, 일반 추가 지출, 환불, 양쪽 수치를 확인한 뒤 한 번에 적용하세요.',
        ].join('\n')
      : partial
        ? `${result.summaryKo}\n\n부분 탐색에서 확인한 후보만 비교했습니다. 아직 평가하지 않은 경로에 개선안이 있을 수 있습니다.`
        : result.summaryKo;
  } else if (q.includes('[빌드 상담 선택 조건]')) {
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

    const topNode = ranked[0];
    const propRes = topNode
      ? await runTool('propose_build_changes', {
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
      `- **예산 ${budgetEx} Ex 맞춤 거래 가중치:** **${tradeData?.slotKo ?? '핵심 부위'}** 공식 거래소 필터를 함께 생성했습니다.`,
      '- 아래 **Before/After 비교 카드**에서 수치를 확인하고 **[변경 사항 적용]**으로 즉시 반영하세요.',
    ].join('\n');
  } else if (/괴물|외계인|극효율|반메타|반\(반\)메타|슈타이너|임시\s*임대|예산\s*계층/.test(q)) {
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
  } else if (/새\s*빌드|빌드\s*상담|상담\s*폼|추천\s*빌드\s*고르|스타터\s*추천/.test(q)) {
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
    await runTool('render_a2ui_surface', { envelopes: [formEnv] });
    markdown = `현재 앱에 내장된 1.0 스타터 프리셋 **${presets.length}종**과 실시간 계산기를 바탕으로 맞춤 빌드를 설계할 수 있습니다.\n\n아래 **A2UI 상담 카드**에서 목표·방어 계층·예산을 선택한 뒤 버튼을 누르면, 해당 조건에 맞춘 패시브·장비 제안을 바로 시뮬레이션해 드립니다.`;
  } else if (/사망|죽|데스|death|제외\s*정규식|경로석\s*제외/.test(q)) {
    await explainDeaths();
  } else if (/정신력|spirit|예약\s*초과/.test(q)) {
    const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
    const skRes = await runTool('evaluate_all_skills', {});
    const bdData = bdRes.data as {
      spirit?: Pob2CalcBreakdown['spirit'];
    };
    const bundle = store.pob2Bundle;
    const pob = store.pob2State;
    const ops: ProposalOp[] = [];
    const actionsKo: string[] = [];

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

      const propRes =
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
      '- **잔여 정신력 ≥ 0**을 보장하는 시뮬레이션 결과를 아래 **Before/After 비교 카드**에서 확인한 뒤 적용하세요.',
    ].join('\n');
  } else if (/시간\s*상실|주얼|time-?lost|jewel|반경\s*최적화/.test(q)) {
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
          dpsGainPct: 0,
          ehpGainPct: 0,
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
      '- 아래 **Before/After 비교 카드**에서 유효 DPS·유효 체력(EHP) 변화를 확인하고 적용하세요.',
    ].join('\n');
  } else if (/4l|5l|6l|링크\s*업|스킬|서포트|젬|링크/.test(q)) {
    const skRes = await runTool('evaluate_all_skills', {});
    const supRes = await runTool('search_gems_and_gear', { kind: 'support', query: '', limit: 10 });
    const skData = skRes.data as {
      fullDps: number;
      rows: Array<{ setupId: string; nameKo: string; skillNameKo: string; effectiveDps: number }>;
    };
    const bundle = store.pob2Bundle;
    const pob = store.pob2State;
    const activeSetup = pob.skills.find((s) => s.id === pob.activeSkillSetupId) ?? pob.skills[0];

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
      `현재 주력 스킬(**${activeSetup?.nameKo ?? '주력 스킬'}**, ${fromLinks}L → **${toLinks}L**, Full DPS **${skData.fullDps.toLocaleString()}**)의 호환 서포트 젬 조합을 실측 평가했습니다.`,
      `- **추천 서포트 젬 (${finalSupportNamesKo.length}개):** ${finalSupportNamesKo.join(', ')}`,
      '- 아래 **Before/After 비교 카드**에서 유효 DPS 상승폭을 확인한 뒤 1클릭으로 적용(및 언제든 실행 취소)하세요.',
    ].join('\n');
  } else if (/저항|방어|구멍|생존|ehp|생명력|취약|물리\s*최대\s*피격/.test(q)) {
    const bdRes = await runTool('get_calcs_breakdown', { section: 'all' });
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
    const bdData = bdRes.data as {
      pools?: { life: number; es: number; armour: number; evasion: number };
      resistances?: Pob2CalcBreakdown['resistances'];
    };

    const pob = store.pob2State;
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
      '- 아래 **Before/After 비교 카드**에서 원소 저항·물리 최대 피격·EHP 상승치를 확인한 뒤 적용하세요.',
    ].join('\n');
  } else if (/거래|매물|업그레이드|trade|가중치|장비\s*추천/.test(q)) {
    const slotId = /무기|weapon|지팡이|마법봉|활/.test(q)
      ? 'weapon'
      : /갑옷|body|갑주/.test(q)
        ? 'body_armour'
        : /목걸이|amulet/.test(q)
          ? 'amulet'
          : /반지|ring/.test(q)
            ? 'ring_1'
            : 'weapon';
    const wRes = await runTool('compute_trade_weights', { slotId, objective: 'balanced', maxExalt: budgetEx ?? 80 });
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
    await runTool('render_a2ui_surface', { envelopes: [env] });
    markdown = `현재 빌드 기준으로 **${wData.slotKo}** 부위의 옵션별 실측 DPS·EHP 가중치를 산출했습니다.\n\n가장 효율이 높은 옵션은 **${wData.weights[0]?.labelKo ?? '핵심 옵션'}**입니다. 아래 카드에서 공식 거래소 링크를 클릭하면 가중합 필터가 적용된 검색 페이지가 안전하게 열립니다.`;
  } else if (/치트|보스|기믹|정복자|1\.0|컨텐츠|콘텐츠|균열|의식|탐험|환영/.test(q)) {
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
      '- 아래 **비교 카드**에서 변경 전/후 수치를 확인하고 **변경 사항 적용** 버튼을 누르면 즉시 반영되며, 언제든 **실행 취소**로 되돌릴 수 있습니다.',
      '\n_더 자유로운 PoE 2 1.0 심층 상담은 상단 **구독 · API 연결** 버튼에서 ChatGPT 계정 또는 API 키를 연결해 사용해 보세요._',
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
