import { BUILD_PRESETS } from '../data/buildPresets';
import { calculatePassivePointUsage } from '../engine/buildTreeExtras';
import { computeTopNodePower } from '../engine/pob2Engine';
import { loadPob2TreeData } from '../services/pob2DataLoader';
import type { BuildProposal } from '../types/ai';
import type { RunAiTurnParams, RunAiTurnResult } from './orchestrator';
import { fingerprintBuildState, simulateBuildProposal } from './proposalEngine';
import { simulateStarters, starterGoals, type StarterGoal } from './starterSimulation';

export const classSimulationPrompt = '내 직업에 맞는 1.0 스타터를 자동 비교해 줘.';
export const simulationModel = '내장 시뮬레이터';
export const currentSimulationPrompt = '내 빌드의 공격과 생존 경로를 자동 비교해 줘.';
export const starterPrompt = (goal: StarterGoal, classKo = '') =>
  `1.0 스타터 자동 비교 · ${starterGoals[goal]}${classKo ? ' · ' + classKo : ''}`;

export function simulationIntent(text: string, local: boolean): StarterGoal | 'current' | null {
  if (text === classSimulationPrompt) return 'easy';
  if (text === currentSimulationPrompt) return 'current';
  for (const goal of Object.keys(starterGoals) as StarterGoal[]) {
    if (text === starterPrompt(goal) || text.startsWith(starterPrompt(goal) + ' · ')) return goal;
  }
  if (!local || /상담|매물|저장|내보내|적용|하지\s*마|말고|설명만|\.build|[{}`]/i.test(text)) return null;
  if (/(?:현재|내)\s*빌드/.test(text) && /자동\s*(?:시뮬|비교)/.test(text)) return 'current';
  if (!/(?:초보|처음|입문|스타터|첫\s*빌드|새\s*빌드|빌드\s*자동)/.test(text)
    || !/추천|골라|고르|비교|시뮬|뭘|뭐가/.test(text) || !/빌드|스타터/.test(text)) return null;
  if (/생존|죽|방어|튼튼/.test(text)) return 'survival';
  if (/보스/.test(text)) return 'boss';
  if (/사냥|매핑|맵핑|파밍/.test(text)) return 'mapping';
  return 'easy';
}

async function compareCurrent({ store, getStore, signal, onUpdate }: RunAiTurnParams) {
  const { pob2State: base, pob2Bundle: bundle, pob2Report: report } = store;
  const stop = (content: string) => ({ content, proposals: [] as BuildProposal[] });
  if (!bundle || !report) return stop('빌드 데이터를 불러온 뒤 다시 비교해 주세요.');
  if (!report.calculation.completeDpsAvailable || bundle.tree.version !== '0_5') {
    return stop('1.0은 전체 공격력과 생존력을 검증할 수 없어요. ‘스타터 자동 비교’에서 패시브 경로와 필요한 포인트를 비교해 보세요.');
  }
  if (!report.activeSkill || !report.activeSetup?.enabled || report.effectiveDps <= 0) {
    return stop('빌드 화면의 스킬 탭에서 주력 공격이나 주문을 선택하고 활성화한 뒤 다시 비교해 주세요.');
  }
  const before = calculatePassivePointUsage(bundle.tree, base);
  const cap = Math.min(5, before.ordinaryBudget === null ? 5 : before.ordinaryBudget - before.ordinarySpent);
  if (cap < 1) return stop('입력된 일반 패시브 포인트를 모두 썼어요. 다음 레벨에 포인트를 얻으면 다시 비교해 보세요.');
  const ids = new Set<string>();
  for (const metric of ['dps', 'ehp'] as const) {
    onUpdate({ statusNote: metric === 'dps' ? '공격 경로 탐색 중…' : '생존 경로 탐색 중…' });
    await new Promise(resolve => setTimeout(resolve, 0));
    if (signal?.aborted) return stop('');
    const top = computeTopNodePower(bundle.tree, bundle.gems, bundle.socketables, base, 80, metric);
    const nearby = top.filter(n => !bundle.tree.nodes[n.nodeId]?.asc && n.pathLen <= cap);
    for (const node of nearby.slice(0, 12)) ids.add(node.nodeId);
  }

  const choices: Array<{ proposal: BuildProposal; attack: number; survival: number; points: number }> = [];
  let checked = 0;
  for (const [index, nodeId] of [...ids].entries()) {
    if (index % 4 === 0) {
      onUpdate({ statusNote: `변경 전후 계산 중 · ${index + 1}/${ids.size}` });
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (signal?.aborted) return stop('');
    const sim = simulateBuildProposal(bundle, base, '공용 패시브', '', [{ kind: 'allocate_node_path', nodeId }]);
    const proposal = sim.proposal;
    if (!proposal?.simulatedState || sim.warningsKo.length || proposal.passiveChanges?.some(c => c.action !== 'add')) continue;
    const points = calculatePassivePointUsage(bundle.tree, proposal.simulatedState).ordinarySpent - before.ordinarySpent;
    if (points < 1 || points > cap) continue;
    checked++;
    const gain = (key: string) => proposal.deltas.find(d => d.key === key)?.deltaPct ?? 0;
    if (proposal.deltas.some(d => d.delta < 0 && (d.key !== 'netManaPerSec' || d.after < 0))) continue;
    choices.push({ proposal, attack: gain('effectiveDps'), survival: gain('overallEhp'), points });
  }
  if (fingerprintBuildState(getStore?.().pob2State ?? base) !== fingerprintBuildState(base)) {
    return stop('계산 중 빌드가 바뀌었어요. 새 빌드에서 다시 비교해 주세요.');
  }
  const proposals: BuildProposal[] = [];
  const reasons: string[] = [];
  const prioritizeSurvival = report.survivalGrade !== '안정';
  const order = prioritizeSurvival ? ['survival', 'attack'] as const : ['attack', 'survival'] as const;
  for (const key of order) {
    const best = choices.filter(c => c[key] > 0).sort((a, b) => b[key] / b.points - a[key] / a.points || a.points - b.points)[0];
    if (!best || proposals.includes(best.proposal)) continue;
    const { proposal, attack, survival, points } = best;
    const name = key === 'attack' ? '빠르게 처치' : '더 오래 버티기';
    proposal.titleKo = `${name} · 일반 ${points}포인트`;
    proposal.summaryKo = `초당 피해 ${attack ? '+' + attack + '%' : '유지'} · 유효 체력 ${survival ? '+' + survival + '%' : '유지'}`;
    reasons.push(`- **${proposal.titleKo}** — ${proposal.summaryKo}`);
    proposals.push(proposal);
  }
  if (!proposals.length) return stop(`일반 ${cap}포인트 안에서 다른 주요 수치를 떨어뜨리지 않는 개선 경로를 찾지 못했어요. 지금은 기존 배치를 유지하세요.`);
  const budget = before.ordinaryBudget === null ? ' 남은 포인트가 확인되지 않아 적용 전에 확인이 필요해요.'
    : base.passivePointBudget?.source === 'assumed_endgame' ? ' 퀘스트를 모두 마쳤다고 가정했어요.' : '';
  return { proposals, content: [
    `**${base.buildName}**의 공용 패시브 경로 ${checked}개를 0.5 간편 계산기로 비교했어요. 포인트당 증가율이 가장 큰 경로를 골랐어요.${budget}`,
    ...(proposals.length > 1 ? [prioritizeSurvival
      ? `생존 등급이 **${report.survivalGrade}**라서 먼저 버티는 힘을 키우는 쪽을 추천해요.`
      : '생존 등급이 **안정**이라서 먼저 초당 피해를 올리는 쪽을 추천해요.'] : []),
    ...reasons,
    '유효 체력은 피해를 얼마나 견딜 수 있는지 나타내는 추정치예요. 아래에서 원하는 제안 하나를 적용하면 돼요. 장비는 바뀌지 않아요.',
  ].join('\n\n') };
}

export async function runCoachSimulation(
  params: RunAiTurnParams, goal: StarterGoal | 'current',
): Promise<RunAiTurnResult> {
  const { signal, onUpdate, onRegisterProposal } = params;
  const result: RunAiTurnResult = { content: '', status: 'done', surfaces: [], proposalIds: [], toolTraces: [] };
  onUpdate({ provider: 'local_coach', model: simulationModel, statusNote: '비교 준비 중…' });
  if (goal === 'current') {
    const { proposals, content } = await compareCurrent(params);
    if (!signal?.aborted) {
      result.content = content;
      for (const proposal of proposals) {
        onRegisterProposal(proposal);
        result.proposalIds.push(proposal.id);
      }
    }
  } else if (!signal?.aborted) {
    const tree = params.store.pob2Bundle?.tree.version === '1_0'
      ? params.store.pob2Bundle.tree : await loadPob2TreeData('1_0');
    const comparison = await simulateStarters(tree, goal, signal, statusNote => onUpdate({ statusNote }));
    if (comparison) {
      const preferred = /(?:내|현재)\s*직업/.test(params.userText)
        ? tree.classes.find(cls => cls.id === params.store.pob2State.classId)
        : tree.classes.find(cls => cls.nameKo && params.userText.includes(cls.nameKo));
      const match = comparison.candidates.find(c => c.classKo === preferred?.nameKo);
      if (match) comparison.preferredClassKo = match.classKo;
      const first = match ?? comparison.candidates[0];
      const fallback = preferred && !match ? `${preferred.nameKo}에 맞는 스타터가 없어 전체 직업에서 골랐어요. ` : '';
      result.content = first
        ? `${fallback}**${starterGoals[goal]}** 기준으로 스타터 ${BUILD_PRESETS.length}종의 패시브 경로를 ${comparison.attempted}회 계산했어요. 첫 후보는 **${first.classKo} · ${first.ascendancyKo}**예요. 일반 ${first.points}점과 전직 ${first.ascendancyPoints}점이 필요해요.`
        : '포인트와 연결 조건을 만족하는 스타터가 없어요. 현재 빌드를 유지하세요.';
      if (first) result.starterSimulation = comparison;
    }
  }
  if (signal?.aborted) result.status = 'cancelled';
  onUpdate({ ...result, statusNote: undefined });
  return result;
}
