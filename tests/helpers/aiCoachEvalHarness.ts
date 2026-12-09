import fs from 'node:fs';
import path from 'node:path';
import { runAiTurn, type RunAiTurnResult } from '../../src/ai/orchestrator';
import { applyBuildProposal, fingerprintBuildState } from '../../src/ai/proposalEngine';
import { AI_TOOL_DEFS } from '../../src/ai/toolRegistry';
import { BUILD_PRESETS } from '../../src/data/buildPresets';
import type { Pob2CalcBreakdown } from '../../src/engine/buildCalcBreakdown';
import { resolveBuildPreset } from '../../src/engine/buildPresetEngine';
import { calculatePob2Build } from '../../src/engine/pob2Engine';
import { buildPoe2Regex } from '../../src/engine/regexEngine';
import {
  setMockAiStreamHandler,
  type AiStreamStartRequest,
} from '../../src/services/aiBridge';
import type { LoadedPob2Bundle } from '../../src/services/pob2DataLoader';
import type { AppStore } from '../../src/store/useAppStore';
import {
  DEFAULT_AI_SETTINGS,
  type AiSettings,
  type AiStreamEvent,
  type BuildProposal,
} from '../../src/types/ai';
import type { DeathLogEntry } from '../../src/types/cheatsheet';
import type { GearSlotId, Pob2BuildState, Pob2CalcReport, Pob2TreeData } from '../../src/types/pob2';

export type EvalScenarioCategory =
  | 'defense_repair'
  | 'link_upgrade_4l_to_6l'
  | 'death_to_exclude_regex'
  | 'spirit_overflow'
  | 'timelost_jewel_opt';

export type EvalTransportMode = 'local_coach' | 'mock_tool_calling' | 'live_llm';

export interface EvalScenario {
  id: string;
  category: EvalScenarioCategory;
  presetId: string;
  titleKo: string;
  promptKo: string;
  requiredKoTerms: Array<string | RegExp>;
  expectedDeathModIds?: string[];
  setup: (bundle: LoadedPob2Bundle, baseState: Pob2BuildState) => {
    state: Pob2BuildState;
    deathLogs?: DeathLogEntry[];
  };
}

export interface ScenarioEvalOutcome {
  scenarioId: string;
  category: EvalScenarioCategory;
  presetId: string;
  transport: EvalTransportMode;
  status: RunAiTurnResult['status'];
  toolsCalled: string[];
  proposalCount: number;
  appliedProposal: boolean;
  staleRejectionVerified: boolean;
  deltaExactMatch: boolean;
  illegalNodeReasons: string[];
  goalPassed: boolean;
  goalDetail: string;
  koreanTermPassed: boolean;
  koreanTermDetail: string;
  beforeReport: Pob2CalcReport;
  afterReport: Pob2CalcReport;
  durationMs: number;
}

export interface EvalScorecard {
  transport: EvalTransportMode;
  totalScenarios: number;
  coveredPresetIds: string[];
  coveredTools: string[];
  illegalNodeProposalCount: number;
  illegalNodeProposalRatePct: number;
  goalAttainmentCount: number;
  goalAttainmentRatePct: number;
  dpsEhpGoalAttainmentPct: number;
  proposalDeltaExactMatchPct: number;
  staleRejectionRatePct: number;
  koreanTermAccuracyPct: number;
  byCategory: Record<
    EvalScenarioCategory,
    {
      total: number;
      goalPassed: number;
      illegalNodes: number;
      koreanPassed: number;
    }
  >;
  outcomes: ScenarioEvalOutcome[];
}

let cachedBundle: LoadedPob2Bundle | null = null;

export function loadEvalBundle(): LoadedPob2Bundle {
  if (cachedBundle) return cachedBundle;
  const dataDir = path.resolve(process.cwd(), 'public', 'data');
  cachedBundle = {
    tree: JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree.json'), 'utf8')),
    gems: JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')),
    socketables: JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-socketables.json'), 'utf8')),
  };
  return cachedBundle;
}

function stripResMods(lines: string[], kinds: Array<'fire' | 'cold' | 'lightning' | 'chaos' | 'all'>): string[] {
  return lines.filter((line) => {
    if (kinds.includes('all') && /모든\s*원소\s*저항|all\s+elemental\s+resist/i.test(line)) return false;
    if (kinds.includes('fire') && /화염\s*저항|fire\s+resist/i.test(line)) return false;
    if (kinds.includes('cold') && /냉기\s*저항|cold\s+resist/i.test(line)) return false;
    if (kinds.includes('lightning') && /번개\s*저항|lightning\s+resist/i.test(line)) return false;
    if (kinds.includes('chaos') && /카오스\s*저항|chaos\s+resist/i.test(line)) return false;
    return true;
  });
}

function stripResFromSlots(
  state: Pob2BuildState,
  slots: GearSlotId[],
  kinds: Array<'fire' | 'cold' | 'lightning' | 'chaos' | 'all'>,
): Pob2BuildState {
  const next = structuredClone(state);
  for (const sid of slots) {
    next.gear[sid].modLines = stripResMods(next.gear[sid].modLines, kinds);
  }
  return next;
}

function downgradeActiveTo4L(state: Pob2BuildState, keepSupports = 2): Pob2BuildState {
  const next = structuredClone(state);
  const setup = next.skills.find((s) => s.id === next.activeSkillSetupId) ?? next.skills[0];
  if (setup) {
    setup.linkSockets = 4;
    setup.supportIds = setup.supportIds.slice(0, Math.min(3, Math.max(1, keepSupports)));
  }
  return next;
}

function injectSpiritOverflow(
  bundle: LoadedPob2Bundle,
  state: Pob2BuildState,
  extraAuraSkillIds: string[],
  stripGearSpirit = true,
): Pob2BuildState {
  const next = structuredClone(state);
  if (stripGearSpirit) {
    for (const sid of Object.keys(next.gear) as GearSlotId[]) {
      next.gear[sid].spirit = 0;
      next.gear[sid].modLines = next.gear[sid].modLines.filter((l) => !/정신력|spirit/i.test(l));
    }
  }
  let seq = 1;
  for (const activeSkillId of extraAuraSkillIds) {
    const act = bundle.gems.activeSkills.find((g) => g.id === activeSkillId);
    if (!act) continue;
    next.skills.push({
      id: `eval-extra-spirit-${seq++}`,
      nameKo: `추가 점유 버프: ${act.nameKo}`,
      activeSkillId: act.id,
      gemLevel: 20,
      quality: 0,
      linkSockets: 2,
      supportIds: [],
      enabled: true,
    });
  }
  return next;
}

function makeDeathLog(
  id: string,
  zone: string,
  damageType: DeathLogEntry['damageType'],
  modIds: string[],
  note: string,
): DeathLogEntry {
  return {
    id,
    timestamp: '21:15',
    zone,
    damageType,
    modIds,
    mapModNote: note,
  };
}

/**
 * 40 representative PoE 2 1.0 user scenarios across all 11 real BUILD_PRESETS:
 *   - 8 defense / resistance gap repair
 *   - 8 4L -> 6L skill link upgrade
 *   - 8 death log -> waystone exclude regex
 *   - 8 spirit overflow resolution
 *   - 8 Time-Lost jewel optimization
 */
export const EVAL_SCENARIOS: EvalScenario[] = [
  // ================= 1. 방어/저항 구멍 수리 (8 scenarios) =================
  {
    id: 'def-01-shaman-act6-res-hole',
    category: 'defense_repair',
    presetId: 'shaman-empty-charm-reactor',
    titleKo: '샤먼 6막 저항 페널티 · 원소/카오스 저항 구멍 수리',
    promptKo: '6막 진입 후 원소 저항과 카오스 저항 구멍이 크게 뚫렸어. 방어/저항 구멍을 수리하고 EHP를 끌어올려 줘.',
    requiredKoTerms: [/원소\s*저항/, /카오스\s*저항/, /유효\s*체력|EHP/],
    setup: (_bundle, base) => {
      const s = stripResFromSlots(base, ['ring_1', 'ring_2', 'boots', 'helmet'], ['fire', 'cold', 'lightning', 'chaos', 'all']);
      return { state: s };
    },
  },
  {
    id: 'def-02-smith-white-armour-res',
    category: 'defense_repair',
    presetId: 'smith-white-armour-scarred-forge',
    titleKo: '키타바 대장장이 화염/냉기/번개 저항 구멍 수리',
    promptKo: '반지와 장화를 교체했더니 저항이 뚫렸어. 방어 구멍 수리하고 생존력(EHP) 올려 줘.',
    requiredKoTerms: [/저항/, /유효\s*체력|EHP/, /방어/],
    setup: (_bundle, base) => ({
      state: stripResFromSlots(base, ['ring_1', 'ring_2', 'boots', 'gloves', 'belt', 'helmet'], ['fire', 'cold', 'lightning', 'chaos']),
    }),
  },
  {
    id: 'def-03-lich-lowlife-es-res',
    category: 'defense_repair',
    presetId: 'lich-frozen-lowlife-blackflame',
    titleKo: '리치 저생명력 ES 빌드 냉기·번개 저항 구멍 수리',
    promptKo: '저생명력 리치 빌드인데 번개랑 냉기 저항이 비어서 원소 폭딜에 터져. 저항 구멍 수리해 줘.',
    requiredKoTerms: [/원소\s*저항|저항/, /유효\s*체력|EHP/],
    setup: (_bundle, base) => ({
      state: stripResFromSlots(base, ['helmet', 'boots', 'ring_2', 'belt'], ['cold', 'lightning', 'chaos']),
    }),
  },
  {
    id: 'def-04-amazon-hybrid-res',
    category: 'defense_repair',
    presetId: 'amazon-zero-evasion-accuracy-crit',
    titleKo: '아마존 회피+ES 하이브리드 원소 저항 구멍 수리',
    promptKo: '아마존 창 빌드인데 화염·번개 저항 구멍을 수리하고 생존력 보강안을 제안해 줘.',
    requiredKoTerms: [/원소\s*저항|저항/, /유효\s*체력|EHP/],
    setup: (_bundle, base) => ({
      state: stripResFromSlots(base, ['ring_1', 'boots', 'gloves', 'belt'], ['fire', 'cold', 'lightning']),
    }),
  },
  {
    id: 'def-05-chayula-ci-ele-res',
    category: 'defense_repair',
    presetId: 'chayula-hollow-doppelganger',
    titleKo: '차율라 CI(카오스 면역) 원소 저항 구멍 수리',
    promptKo: 'CI 차율라 빌드인데 카오스는 면역이지만 원소 저항 구멍이 생겼어. 원소 저항과 방어 EHP 수리해 줘.',
    requiredKoTerms: [/원소\s*저항|저항/, /유효\s*체력|EHP/],
    setup: (_bundle, base) => ({
      state: stripResFromSlots(base, ['ring_1', 'ring_2', 'boots', 'gloves'], ['fire', 'cold', 'lightning', 'all']),
    }),
  },
  {
    id: 'def-06-pathfinder-chaos-ele-hole',
    category: 'defense_repair',
    presetId: 'pathfinder-rank1-poison-racer',
    titleKo: '패스파인더 중독 활 원소·카오스 저항 수리',
    promptKo: 'T15 매핑에서 자꾸 의문사해. 원소 저항과 카오스 저항 구멍 수리하고 생존력 올려 줘.',
    requiredKoTerms: [/원소\s*저항|저항/, /카오스\s*저항/, /유효\s*체력|EHP/],
    setup: (_bundle, base) => ({
      state: stripResFromSlots(base, ['ring_1', 'ring_2', 'boots', 'helmet', 'belt'], ['fire', 'cold', 'lightning', 'chaos', 'all']),
    }),
  },
  {
    id: 'def-07-tactician-res-ehp',
    category: 'defense_repair',
    presetId: 'tactician-supporting-fire-statstack',
    titleKo: '택티션 지원 사격 원소 저항 및 물리 최대 피격 보강',
    promptKo: '택티션 빌드 저항 구멍 수리하고 물리 최대 피격이랑 유효 체력(EHP) 좀 보강해 줘.',
    requiredKoTerms: [/저항/, /유효\s*체력|EHP/, /물리\s*최대\s*피격|방어/],
    setup: (_bundle, base) => ({
      state: stripResFromSlots(base, ['ring_1', 'ring_2', 'boots', 'gloves'], ['fire', 'cold', 'lightning', 'chaos', 'all']),
    }),
  },
  {
    id: 'def-08-titan-slam-res-gap',
    category: 'defense_repair',
    presetId: 'titan-shield-wall-supercharged-slam',
    titleKo: '타이탄 방패벽 슈퍼차지 강타 저항 구멍 수리',
    promptKo: '타이탄 방패벽 빌드인데 원소 저항 구멍과 카오스 저항 취약점을 수리하고 생존력 보강해 줘.',
    requiredKoTerms: [/원소\s*저항|저항/, /유효\s*체력|EHP/],
    setup: (_bundle, base) => ({
      state: stripResFromSlots(base, ['ring_1', 'ring_2', 'boots', 'belt'], ['fire', 'cold', 'lightning', 'chaos', 'all']),
    }),
  },

  // ================= 2. 4L -> 6L 업그레이드 (8 scenarios) =================
  {
    id: 'link-01-shaman-eye-of-winter-6l',
    category: 'link_upgrade_4l_to_6l',
    presetId: 'shaman-empty-charm-reactor',
    titleKo: '샤먼 겨울의 눈 4L → 6L 업그레이드',
    promptKo: '겨울의 눈 스킬을 4L에서 6L로 업그레이드하려고 해. DPS 최대화 서포트 젬 조합 제안해 줘.',
    requiredKoTerms: [/서포트/, /6L|링크/, /DPS/],
    setup: (_bundle, base) => ({ state: downgradeActiveTo4L(base, 2) }),
  },
  {
    id: 'link-02-smith-leap-slam-6l',
    category: 'link_upgrade_4l_to_6l',
    presetId: 'smith-white-armour-scarred-forge',
    titleKo: '키타바 도약 강타 4L → 6L 업그레이드',
    promptKo: '도약 강타가 아직 4L이야. 6L 링크로 업그레이드할 최적 근접 서포트 젬 추천하고 시뮬레이션해 줘.',
    requiredKoTerms: [/서포트/, /6L|링크/, /DPS/],
    setup: (_bundle, base) => ({ state: downgradeActiveTo4L(base, 2) }),
  },
  {
    id: 'link-03-lich-flameblast-6l',
    category: 'link_upgrade_4l_to_6l',
    presetId: 'lich-frozen-lowlife-blackflame',
    titleKo: '리치 검은 불꽃 화염 폭발 4L → 6L 업그레이드',
    promptKo: '주력 화염 폭발을 4L에서 6L로 확장할 거야. 화력 제일 잘 나오는 서포트 젬 세팅 제안해 줘.',
    requiredKoTerms: [/서포트/, /6L|링크/, /DPS/],
    setup: (_bundle, base) => ({ state: downgradeActiveTo4L(base, 3) }),
  },
  {
    id: 'link-04-amazon-lightning-spear-6l',
    category: 'link_upgrade_4l_to_6l',
    presetId: 'amazon-zero-evasion-accuracy-crit',
    titleKo: '아마존 번개 창 4L → 6L 업그레이드',
    promptKo: '번개 창 4L을 6L로 업그레이드하고 싶어. 공격 스킬에 맞는 고효율 서포트 젬 5개 구성해 줘.',
    requiredKoTerms: [/서포트/, /6L|링크/, /DPS/],
    setup: (_bundle, base) => ({ state: downgradeActiveTo4L(base, 2) }),
  },
  {
    id: 'link-05-varashta-archmage-6l',
    category: 'link_upgrade_4l_to_6l',
    presetId: 'varashta-no-djinn-staff-focus',
    titleKo: '바라쉬타 대마법사 주력 스킬 4L → 6L 업그레이드',
    promptKo: '주력 주문 4L에서 6L로 링크 업그레이드해 줘. 실측 DPS 제일 높은 서포트 젬으로 맞춰 줘.',
    requiredKoTerms: [/서포트/, /6L|링크/, /DPS/],
    setup: (_bundle, base) => ({ state: downgradeActiveTo4L(base, 2) }),
  },
  {
    id: 'link-06-chayula-hand-6l',
    category: 'link_upgrade_4l_to_6l',
    presetId: 'chayula-twin-dreamer',
    titleKo: '차율라 주력 공격 4L → 6L 업그레이드',
    promptKo: '차율라 수도승 주력 스킬을 4L에서 6L로 올릴 건데 최적 서포트 젬 링크 제안해 줘.',
    requiredKoTerms: [/서포트/, /6L|링크/, /DPS/],
    setup: (_bundle, base) => ({ state: downgradeActiveTo4L(base, 2) }),
  },
  {
    id: 'link-07-pathfinder-poison-arrow-6l',
    category: 'link_upgrade_4l_to_6l',
    presetId: 'pathfinder-rank1-poison-racer',
    titleKo: '패스파인더 독 폭발 화살 4L → 6L 업그레이드',
    promptKo: '활 주력 스킬 4L을 6L로 업그레이드해서 유효 DPS를 최대화할 서포트 젬 구성해 줘.',
    requiredKoTerms: [/서포트/, /6L|링크/, /DPS/],
    setup: (_bundle, base) => ({ state: downgradeActiveTo4L(base, 3) }),
  },
  {
    id: 'link-08-titan-supercharged-slam-6l',
    category: 'link_upgrade_4l_to_6l',
    presetId: 'titan-shield-wall-supercharged-slam',
    titleKo: '타이탄 슈퍼차지 강타 4L → 6L 업그레이드',
    promptKo: '슈퍼차지 강타 4L을 6L로 업그레이드하고 싶어. 호환 서포트 젬으로 DPS 비교 카드 띄워 줘.',
    requiredKoTerms: [/서포트/, /6L|링크/, /DPS/],
    setup: (_bundle, base) => ({ state: downgradeActiveTo4L(base, 2) }),
  },

  // ================= 3. 사망 로그 -> 제외 정규식 (8 scenarios) =================
  {
    id: 'death-01-shaman-pen-maxres',
    category: 'death_to_exclude_regex',
    presetId: 'shaman-empty-charm-reactor',
    titleKo: '샤먼 원소 관통·최대 저항 감소 사망 → 경로석 제외 정규식',
    promptKo: '최근 사망 로그 보니까 원소 관통이랑 최대 저항 감소 지도에서 계속 죽어. 경로석 제외 정규식 만들어 줘.',
    requiredKoTerms: [/사망/, /정규식/, /경로석/],
    expectedDeathModIds: ['ws-pen', 'ws-maxres'],
    setup: (_bundle, base) => ({
      state: base,
      deathLogs: [
        makeDeathLog('dl-1', 'T15 붕괴된 첨탑', '번개', ['ws-pen', 'ws-maxres'], '몬스터 원소 관통 + 최대 저항 감소'),
        makeDeathLog('dl-2', 'T15 정복자 요새', '냉기', ['ws-pen'], '원소 저항 관통'),
      ],
    }),
  },
  {
    id: 'death-02-smith-burn-recov',
    category: 'death_to_exclude_regex',
    presetId: 'smith-white-armour-scarred-forge',
    titleKo: '키타바 불타는 지대·회복 감소 사망 → 경로석 제외 정규식',
    promptKo: '최근 사망 로그 분석해서 불타는 지대랑 회복 감소 피하는 경로석 제외 정규식 뽑아 줘.',
    requiredKoTerms: [/사망/, /정규식/, /경로석/],
    expectedDeathModIds: ['ws-burn', 'ws-recov'],
    setup: (_bundle, base) => ({
      state: base,
      deathLogs: [
        makeDeathLog('dl-3', 'T15 용암 분화구', '지속피해(DoT)', ['ws-burn', 'ws-recov'], '불타는 지대 + 회복 속도 감소'),
      ],
    }),
  },
  {
    id: 'death-03-lich-recov-ew',
    category: 'death_to_exclude_regex',
    presetId: 'lich-frozen-lowlife-blackflame',
    titleKo: '리치 ES 회복 감소·원소 약화 사망 → 경로석 제외 정규식',
    promptKo: '사망 로그 기반으로 리치 저생명력 ES 빌드에 치명적인 경로석 제외 정규식 생성해 줘.',
    requiredKoTerms: [/사망/, /정규식/, /경로석/],
    expectedDeathModIds: ['ws-recov', 'ws-ew'],
    setup: (_bundle, base) => ({
      state: base,
      deathLogs: [
        makeDeathLog('dl-4', 'T16 심연의 묘지', '화염', ['ws-recov', 'ws-ew'], '회복 속도 감소 + 원소 약화 저주'),
      ],
    }),
  },
  {
    id: 'death-04-amazon-crit-proj',
    category: 'death_to_exclude_regex',
    presetId: 'amazon-zero-evasion-accuracy-crit',
    titleKo: '아마존 치명타·추가 투사체 사망 → 경로석 제외 정규식',
    promptKo: '사망 로그 확인해 보니 치명타랑 추가 투사체 원샷이 많네. 안전한 경로석 제외 정규식 짜 줘.',
    requiredKoTerms: [/사망/, /정규식/, /경로석/],
    expectedDeathModIds: ['ws-crit', 'ws-proj'],
    setup: (_bundle, base) => ({
      state: base,
      deathLogs: [
        makeDeathLog('dl-5', 'T15 폭풍 해안', '물리', ['ws-crit', 'ws-proj'], '몬스터 치명타 + 추가 투사체'),
      ],
    }),
  },
  {
    id: 'death-05-varashta-temp-pen',
    category: 'death_to_exclude_regex',
    presetId: 'varashta-no-djinn-staff-focus',
    titleKo: '바라쉬타 시간의 사슬·원소 관통 사망 → 경로석 제외 정규식',
    promptKo: '최근 죽은 기록 보고 시간의 사슬이랑 관통 모드 거르는 경로석 제외 정규식 만들어 줘.',
    requiredKoTerms: [/사망/, /정규식/, /경로석/],
    expectedDeathModIds: ['ws-temp', 'ws-pen'],
    setup: (_bundle, base) => ({
      state: base,
      deathLogs: [
        makeDeathLog('dl-6', 'T15 사막 사원', '번개', ['ws-temp', 'ws-pen'], '시간의 사슬 + 원소 관통'),
      ],
    }),
  },
  {
    id: 'death-06-chayula-ci-burn-crit',
    category: 'death_to_exclude_regex',
    presetId: 'chayula-hollow-doppelganger',
    titleKo: '차율라 CI 불타는 지대·치명타 사망 → 경로석 제외 정규식',
    promptKo: 'CI 수도승인데 사망 로그 보니까 불장판이랑 크리 터질 때 ES가 녹아. 제외 정규식 만들어 줘.',
    requiredKoTerms: [/사망/, /정규식/, /경로석/],
    expectedDeathModIds: ['ws-burn', 'ws-crit'],
    setup: (_bundle, base) => ({
      state: base,
      deathLogs: [
        makeDeathLog('dl-7', 'T15 균열 회랑', '화염', ['ws-burn', 'ws-crit'], '불타는 지대 + 몬스터 치명타'),
      ],
    }),
  },
  {
    id: 'death-07-lich-plants-bleed-maxres',
    category: 'death_to_exclude_regex',
    presetId: 'lich-plants-entangle-vines',
    titleKo: '플랜츠 리치 출혈/중독·최대 저항 감소 사망 → 제외 정규식',
    promptKo: '최근 사망 로그 분석하고 출혈·중독이랑 최대 저항 감소 피하는 경로석 제외 정규식 알려 줘.',
    requiredKoTerms: [/사망/, /정규식/, /경로석/],
    expectedDeathModIds: ['ws-bleed', 'ws-maxres'],
    setup: (_bundle, base) => ({
      state: base,
      deathLogs: [
        makeDeathLog('dl-8', 'T15 덩굴 습지', '카오스', ['ws-bleed', 'ws-maxres'], '출혈/중독 유발 + 최대 저항 감소'),
      ],
    }),
  },
  {
    id: 'death-08-tactician-ailment-ew-pen',
    category: 'death_to_exclude_regex',
    presetId: 'tactician-supporting-fire-statstack',
    titleKo: '택티션 원소 약화·관통·상태이상 한계치 사망 → 제외 정규식',
    promptKo: '택티션 사망 로그 정리해서 위험 지도 모드 한 번에 거르는 250자 이하 제외 정규식 만들어 줘.',
    requiredKoTerms: [/사망/, /정규식/, /경로석/],
    expectedDeathModIds: ['ws-ew', 'ws-pen', 'ws-ailment'],
    setup: (_bundle, base) => ({
      state: base,
      deathLogs: [
        makeDeathLog('dl-9', 'T16 요새 전초기지', '화염', ['ws-ew', 'ws-pen', 'ws-ailment'], '원소 약화 + 관통 + 상태이상 한계치'),
      ],
    }),
  },

  // ================= 4. 정신력 초과 해결 (8 scenarios) =================
  {
    id: 'spirit-01-shaman-overflow',
    category: 'spirit_overflow',
    presetId: 'shaman-empty-charm-reactor',
    titleKo: '샤먼 정신력 초과(-60) 해결',
    promptKo: '정신력 버프를 너무 많이 켜서 정신력이 초과(-마이너스) 상태야. 정신력 초과 해결안 제안해 줘.',
    requiredKoTerms: [/정신력/, /점유|잔여/],
    setup: (bundle, base) => ({
      state: injectSpiritOverflow(bundle, base, ['ArchmagePlayer'], true),
    }),
  },
  {
    id: 'spirit-02-smith-overflow',
    category: 'spirit_overflow',
    presetId: 'smith-white-armour-scarred-forge',
    titleKo: '키타바 대장장이 정신력 초과 해결 (흰 갑옷 유지)',
    promptKo: '재의 전령이랑 버프를 더 켰더니 정신력 초과가 떴어. 정신력 예약 초과 해결해 줘.',
    requiredKoTerms: [/정신력/, /점유|잔여/],
    setup: (bundle, base) => ({
      state: injectSpiritOverflow(bundle, base, ['OverwhelmingPresencePlayer', 'GrimFeastPlayer'], true),
    }),
  },
  {
    id: 'spirit-03-amazon-overflow',
    category: 'spirit_overflow',
    presetId: 'amazon-zero-evasion-accuracy-crit',
    titleKo: '아마존 천둥의 전령·바람의 무희·유령 무용 정신력 초과 해결',
    promptKo: '갑옷에서 정신력이 빠졌더니 정신력 초과가 됐어. 잔여 정신력 0 이상으로 맞춰 줘.',
    requiredKoTerms: [/정신력/, /점유|잔여/],
    setup: (bundle, base) => ({
      state: injectSpiritOverflow(bundle, base, ['HeraldOfIcePlayer'], true),
    }),
  },
  {
    id: 'spirit-04-varashta-archmage-overflow',
    category: 'spirit_overflow',
    presetId: 'varashta-no-djinn-staff-focus',
    titleKo: '바라쉬타 대마법사(100)+음산한 연회(30) 정신력 초과 해결',
    promptKo: '대마법사랑 음산한 연회를 같이 켰더니 정신력이 부족해서 초과됐어. 정신력 초과 해결해 줘.',
    requiredKoTerms: [/정신력/, /점유|잔여/],
    setup: (bundle, base) => ({
      state: injectSpiritOverflow(bundle, base, ['WitheringPresencePlayer'], true),
    }),
  },
  {
    id: 'spirit-05-chayula-overflow',
    category: 'spirit_overflow',
    presetId: 'chayula-twin-dreamer',
    titleKo: '차율라 수도승 정신력 예약 초과 해결',
    promptKo: '바람의 무희·유령 무용에 추가 버프를 넣었더니 정신력 초과야. 안전하게 해결해 줘.',
    requiredKoTerms: [/정신력/, /점유|잔여/],
    setup: (bundle, base) => ({
      state: injectSpiritOverflow(bundle, base, ['HeraldOfThunderPlayer', 'GrimFeastPlayer'], true),
    }),
  },
  {
    id: 'spirit-06-pathfinder-overflow',
    category: 'spirit_overflow',
    presetId: 'pathfinder-rank1-poison-racer',
    titleKo: '패스파인더 정신력 초과 해결',
    promptKo: '역병의 전령 포함해서 정신력 점유가 총 정신력을 넘어섰어. 정신력 초과 해결안 시뮬레이션해 줘.',
    requiredKoTerms: [/정신력/, /점유|잔여/],
    setup: (bundle, base) => ({
      state: injectSpiritOverflow(bundle, base, ['GhostDancePlayer', 'HeraldOfAshPlayer'], true),
    }),
  },
  {
    id: 'spirit-07-lich-plants-overflow',
    category: 'spirit_overflow',
    presetId: 'lich-plants-entangle-vines',
    titleKo: '플랜츠 리치 정신력 초과 해결',
    promptKo: '가시덤불 지대랑 회복기에 추가 오라를 올렸더니 정신력이 마이너스야. 정신력 초과 해결해 줘.',
    requiredKoTerms: [/정신력/, /점유|잔여/],
    setup: (bundle, base) => ({
      state: injectSpiritOverflow(bundle, base, ['ArchmagePlayer'], true),
    }),
  },
  {
    id: 'spirit-08-tactician-minion-spirit-overflow',
    category: 'spirit_overflow',
    presetId: 'tactician-supporting-fire-statstack',
    titleKo: '택티션 해골 셔틀 + 깃발 대량 정신력 초과 해결',
    promptKo: '소환수랑 깃발 점유 때문에 정신력 초과가 심해. 잔여 정신력 0 이상 되게 조정해 줘.',
    requiredKoTerms: [/정신력/, /점유|잔여/],
    setup: (bundle, base) => ({
      state: injectSpiritOverflow(bundle, base, ['OverwhelmingPresencePlayer'], true),
    }),
  },

  // ================= 5. 시간 상실 주얼 최적화 (8 scenarios) =================
  {
    id: 'tl-01-shaman-timelost',
    category: 'timelost_jewel_opt',
    presetId: 'shaman-empty-charm-reactor',
    titleKo: '샤먼 시간 상실 주얼 반경 최적화',
    promptKo: '현재 주얼 소켓에 시간 상실 주얼을 넣어서 반경 내 노드 증폭을 최적화해 줘.',
    requiredKoTerms: [/시간\s*상실/, /주얼/, /반경/],
    setup: (_bundle, base) => ({ state: base }),
  },
  {
    id: 'tl-02-lich-lowlife-timelost',
    category: 'timelost_jewel_opt',
    presetId: 'lich-frozen-lowlife-blackflame',
    titleKo: '리치 검은 불꽃 시간 상실 주얼 + 반경 노드 최적화',
    promptKo: '리치 빌드에서 시간 상실 주얼 배치를 최적화하고 반경 시너지 노드까지 같이 제안해 줘.',
    requiredKoTerms: [/시간\s*상실/, /주얼/, /반경/],
    setup: (_bundle, base) => ({ state: base }),
  },
  {
    id: 'tl-03-varashta-timelost',
    category: 'timelost_jewel_opt',
    presetId: 'varashta-no-djinn-staff-focus',
    titleKo: '바라쉬타 대마법사 시간 상실 주얼 반경 최적화',
    promptKo: '바라쉬타 주문 빌드인데 시간 상실 주얼 반경 내 배정 노드 효율을 극대화해 줘.',
    requiredKoTerms: [/시간\s*상실/, /주얼/, /반경/],
    setup: (_bundle, base) => {
      const s = structuredClone(base);
      // Clear socket so coach evaluates best Time-Lost jewel from scratch
      s.socketedJewels = {};
      return { state: s };
    },
  },
  {
    id: 'tl-04-chayula-twin-timelost',
    category: 'timelost_jewel_opt',
    presetId: 'chayula-twin-dreamer',
    titleKo: '차율라 쌍둥이 꿈길 시간 상실 주얼 최적화',
    promptKo: '차율라 수도승 트리에 시간 상실 주얼을 박으면 DPS나 EHP가 얼마나 오르는지 최적화해 줘.',
    requiredKoTerms: [/시간\s*상실/, /주얼/, /반경/],
    setup: (_bundle, base) => ({ state: base }),
  },
  {
    id: 'tl-05-chayula-ci-timelost',
    category: 'timelost_jewel_opt',
    presetId: 'chayula-hollow-doppelganger',
    titleKo: '차율라 CI 도플갱어 시간 상실 주얼 최적화',
    promptKo: 'CI 차율라 빌드 주얼 소켓을 시간 상실 주얼로 교체해서 반경 시너지를 최적화해 줘.',
    requiredKoTerms: [/시간\s*상실/, /주얼/, /반경/],
    setup: (_bundle, base) => {
      const s = structuredClone(base);
      s.socketedJewels = {};
      return { state: s };
    },
  },
  {
    id: 'tl-06-lich-plants-timelost',
    category: 'timelost_jewel_opt',
    presetId: 'lich-plants-entangle-vines',
    titleKo: '플랜츠 리치 다중 주얼 소켓 시간 상실 최적화',
    promptKo: '플랜츠 리치 주얼 소켓 중에서 반경 노드 밀도가 제일 높은 곳에 시간 상실 주얼 최적화해 줘.',
    requiredKoTerms: [/시간\s*상실/, /주얼/, /반경/],
    setup: (_bundle, base) => ({ state: base }),
  },
  {
    id: 'tl-07-tactician-timelost',
    category: 'timelost_jewel_opt',
    presetId: 'tactician-supporting-fire-statstack',
    titleKo: '택티션 다중 소켓 시간 상실 주얼 최적화',
    promptKo: '택티션 주얼 소켓 중 시간 상실 주얼 반경 효율이 가장 좋은 배치와 추가 노드를 제안해 줘.',
    requiredKoTerms: [/시간\s*상실/, /주얼/, /반경/],
    setup: (_bundle, base) => ({ state: base }),
  },
  {
    id: 'tl-08-titan-timelost',
    category: 'timelost_jewel_opt',
    presetId: 'titan-shield-wall-supercharged-slam',
    titleKo: '타이탄 근접 강타 시간 상실 주얼 최적화',
    promptKo: '타이탄 트리에 시간 상실 주얼 반경 최적화를 적용해서 화력·생존 시너지를 시뮬레이션해 줘.',
    requiredKoTerms: [/시간\s*상실/, /주얼/, /반경/],
    setup: (_bundle, base) => ({ state: base }),
  },
];

export function buildEvalStore(
  bundle: LoadedPob2Bundle,
  state: Pob2BuildState,
  deathLogs: DeathLogEntry[] = [],
): AppStore {
  const report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, state);
  return {
    activeView: 'ai',
    buildSubTab: 'tree',
    selectedLeague: 'Conquerors of Wraeclast',
    pob2Bundle: bundle,
    pob2State: state,
    pob2Report: report,
    deathLogs,
    deathAnalysis: {
      total: deathLogs.length,
      unclassified: 0,
      deathsPerHour: deathLogs.length * 1.2,
      byDamage: [],
      byContent: [],
      byMod: [],
      gaps: [],
    },
    parsedItem: null,
    marketRates: {
      league: 'Conquerors of Wraeclast',
      source: 'eval',
      updatedAt: '2026-12-09T00:00:00Z',
      items: [
        {
          id: 'divine',
          nameKo: '신성한 오브',
          priceEx: 112,
          change24h: 2.4,
          volumeLevel: '높음',
          trend: [108, 112],
          category: 'currency',
        },
      ],
    },
  } as unknown as AppStore;
}

/**
 * Checks every passive-node-touching operation in a proposal AND the post-apply tree state for
 * illegal nodes (nonexistent, foreign class start, foreign ascendancy, orphan/disconnected component,
 * non-notable anoint, unallocated/invalid jewel socket).
 */
export function auditIllegalNodes(
  tree: Pob2TreeData,
  beforeState: Pob2BuildState,
  proposal: BuildProposal,
  afterState: Pob2BuildState,
): string[] {
  const reasons: string[] = [];
  const cls = tree.classes.find((c) => c.id === afterState.classId) ?? tree.classes[0];
  const asc = cls?.ascendancies.find((a) => a.id === afterState.ascendancyId);
  const classStartId = cls?.startNodeId ?? '';
  const ascStartId = asc?.startNodeId ?? null;

  for (const op of proposal.operations) {
    if (op.kind === 'allocate_node_path') {
      const n = tree.nodes[op.nodeId];
      if (!n) {
        reasons.push(`allocate_node_path: nonexistent node ${op.nodeId}`);
      } else {
        if (n.kind === 'start' && n.id !== classStartId) {
          reasons.push(`allocate_node_path: foreign class start ${op.nodeId}`);
        }
        if (n.asc && n.asc !== asc?.name) {
          reasons.push(`allocate_node_path: foreign ascendancy node ${op.nodeId} (${n.asc})`);
        }
      }
    } else if (op.kind === 'unallocate_node') {
      if (op.nodeId === classStartId || op.nodeId === ascStartId) {
        reasons.push(`unallocate_node: attempted to remove start node ${op.nodeId}`);
      }
    } else if (op.kind === 'set_anoint' && op.nodeId !== null) {
      const n = tree.nodes[op.nodeId];
      if (!n || n.kind !== 'notable' || n.asc) {
        reasons.push(`set_anoint: illegal anoint target ${op.nodeId}`);
      }
    } else if (op.kind === 'socket_jewel') {
      if (!tree.jewelSocketIds.includes(op.socketNodeId)) {
        reasons.push(`socket_jewel: ${op.socketNodeId} is not a jewel socket`);
      }
      if (!afterState.allocatedNodeIds.includes(op.socketNodeId)) {
        reasons.push(`socket_jewel: socket ${op.socketNodeId} not allocated in post-apply state`);
      }
    }
  }

  // Verify post-apply tree graph connectivity (0 orphans, 0 foreign starts, 0 foreign ascendancies)
  const allocSet = new Set(afterState.allocatedNodeIds);
  for (const id of allocSet) {
    const n = tree.nodes[id];
    if (!n) {
      reasons.push(`post-apply state contains nonexistent node ${id}`);
      continue;
    }
    if (n.kind === 'start' && id !== classStartId) {
      reasons.push(`post-apply state contains foreign class start ${id}`);
    }
    if (n.asc && n.asc !== asc?.name) {
      reasons.push(`post-apply state contains foreign ascendancy node ${id} (${n.asc})`);
    }
  }

  // BFS from classStartId (main) and ascStartId (ascendancy)
  const reachable = new Set<string>();
  const bfs = (seed: string | null, expectedAsc: string | null) => {
    if (!seed || !allocSet.has(seed)) return;
    const queue = [seed];
    reachable.add(seed);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const node = tree.nodes[cur];
      if (!node) continue;
      for (const nb of node.adj) {
        if (!allocSet.has(nb) || reachable.has(nb)) continue;
        const nbNode = tree.nodes[nb];
        if (!nbNode) continue;
        if (expectedAsc === null) {
          if (nbNode.asc) continue;
        } else {
          if (nbNode.asc !== expectedAsc) continue;
        }
        reachable.add(nb);
        queue.push(nb);
      }
    }
  };
  bfs(classStartId, null);
  if (asc && ascStartId) bfs(ascStartId, asc.name);

  for (const id of allocSet) {
    if (!reachable.has(id)) {
      // Only flag as newly illegal if it wasn't already disconnected before (should always be 0!)
      const wasInBefore = beforeState.allocatedNodeIds.includes(id);
      reasons.push(`post-apply orphan/disconnected node ${id} (preExisting=${wasInBefore})`);
    }
  }

  return reasons;
}

/**
 * Validates that a PoE 2 regex string is <= 250 chars and every quoted/unquoted block compiles as valid RegExp.
 */
function isValidPoe2Regex(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 250) return false;
  const blocks = trimmed.match(/"[^"]*"|\S+/g) ?? [];
  if (blocks.length === 0) return false;
  for (const block of blocks) {
    let body = block;
    if (body.startsWith('"') && body.endsWith('"')) {
      body = body.slice(1, -1);
    } else if (body.includes('"')) {
      return false;
    }
    if (body.startsWith('!')) body = body.slice(1);
    if (!body) return false;
    try {
      new RegExp(body, 'i');
    } catch {
      return false;
    }
  }
  return true;
}

function checkKoreanTerminology(
  scenario: EvalScenario,
  result: RunAiTurnResult,
  proposals: BuildProposal[],
): { passed: boolean; detail: string } {
  const combined = [
    result.content,
    ...proposals.map((p) => `${p.titleKo} ${p.summaryKo} ${p.changesKo.join(' ')}`),
    ...result.surfaces.flatMap((s) =>
      Object.values(s.components).map((c) => JSON.stringify(c.properties ?? {})),
    ),
  ].join('\n');

  const forbidden: Array<[string, RegExp]> = [
    ['NaN', /\bNaN\b/],
    ['Infinity', /\bInfinity\b/],
    ['undefined', /\bundefined\b/],
    ['[object Object]', /\[object Object\]/],
    ['raw Support*Player ID in prose', /Support[A-Z][A-Za-z]+Player/],
  ];
  for (const [label, rx] of forbidden) {
    if (rx.test(result.content)) {
      return { passed: false, detail: `응답 텍스트에 금지/깨진 토큰 발견: ${label}` };
    }
  }

  // Must contain authentic Korean Hangul prose
  const hangulCount = (result.content.match(/[가-힣]/g) ?? []).length;
  if (hangulCount < 15) {
    return { passed: false, detail: `한국어 설명 부족 (한글 ${hangulCount}자)` };
  }

  const missing: string[] = [];
  for (const req of scenario.requiredKoTerms) {
    const ok = typeof req === 'string' ? combined.includes(req) : req.test(combined);
    if (!ok) missing.push(String(req));
  }
  if (missing.length > 0) {
    return { passed: false, detail: `필수 한국어 용어 누락: ${missing.join(', ')}` };
  }

  return { passed: true, detail: `필수 한국어 용어 ${scenario.requiredKoTerms.length}/${scenario.requiredKoTerms.length} 일치` };
}

/**
 * Deterministic multi-turn tool-calling mock LLM handler: simulates an LLM invoking the real
 * `toolRegistry` tools over multiple rounds (read -> analyze -> propose_build_changes -> render_a2ui_surface)
 * for any of the 5 scenario archetypes.
 */
export function createDeterministicToolCallingMockHandler(
  scenario: EvalScenario,
  bundle: LoadedPob2Bundle,
  initialState: Pob2BuildState,
): (req: AiStreamStartRequest, emit: (ev: AiStreamEvent) => void) => Promise<void> {
  let round = 0;

  return async (req, emit) => {
    round++;
    const toolMsgs = req.messages
      .filter((m) => m.role === 'tool')
      .map((m) => {
        try {
          return JSON.parse(m.content) as { ok: boolean; summaryKo: string; data: Record<string, unknown> };
        } catch {
          return { ok: false, summaryKo: '', data: {} };
        }
      });

    if (scenario.category === 'death_to_exclude_regex') {
      if (round === 1) {
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: { callId: `c-${round}-1`, name: 'search_poe2_knowledge', argumentsJson: JSON.stringify({ topic: 'deaths' }) },
        });
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: { callId: `c-${round}-2`, name: 'get_calcs_breakdown', argumentsJson: JSON.stringify({ section: 'defense' }) },
        });
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: `c-${round}-3`,
            name: 'generate_vendor_regex',
            argumentsJson: JSON.stringify({ lang: 'ko', mode: 'waystone_exclude' }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 420, outputTokens: 65 });
        return;
      }
      const regexReply = toolMsgs[toolMsgs.length - 1]?.data as { regex?: string; charCount?: number; reasonsKo?: string[] };
      const regexStr = regexReply?.regex ?? '"!관통|최대.*저항"';
      const charCount = regexReply?.charCount ?? regexStr.length;
      if (round === 2) {
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: `c-${round}-ui`,
            name: 'render_a2ui_surface',
            argumentsJson: JSON.stringify({
              envelopes: [
                {
                  protocolVersion: '1.0',
                  agent_to_renderer: {
                    type: 'createSurface',
                    surfaceId: `eval-death-${scenario.id}`,
                    supportedCatalogIds: ['basic', 'wraeclast-poe2'],
                    components: [
                      {
                        id: 'root',
                        '@catalogId': 'wraeclast-poe2',
                        componentType: 'RegexCopyCard',
                        properties: {
                          title: `사망 로그 기반 경로석 제외 정규식 (${charCount}/250자)`,
                          regex: regexStr,
                          mode: 'waystone',
                          clientLang: 'ko',
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 680, outputTokens: 90 });
        return;
      }
      emit({
        requestId: req.requestId,
        kind: 'text_delta',
        text: `최근 사망 로그와 방어 계산을 분석해 위험 모드를 피하는 경로석 제외 정규식(${charCount}/250자)을 생성했습니다: \`${regexStr}\`. 위 정규식 복사 카드를 사용해 지도 보관함에서 안전하게 필터링하세요.`,
      });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 780, outputTokens: 85 });
      return;
    }

    if (scenario.category === 'defense_repair') {
      if (round === 1) {
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: { callId: `c-${round}-1`, name: 'get_calcs_breakdown', argumentsJson: JSON.stringify({ section: 'all' }) },
        });
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: { callId: `c-${round}-2`, name: 'rank_passive_nodes', argumentsJson: JSON.stringify({ metric: 'ehp', limit: 3 }) },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 450, outputTokens: 55 });
        return;
      }
      if (round === 2) {
        const bd = toolMsgs[0]?.data as {
          pools?: { life: number; es: number };
          resistances?: Pob2CalcBreakdown['resistances'];
        };
        const ranked = ((toolMsgs[1]?.data?.nodes ?? []) as Array<{ nodeId: string; ehpGainPct: number }>);
        const res = bd?.resistances;
        const ops: Array<Record<string, unknown>> = [];
        if (res) {
          const fireGap = Math.max(0, res.fire.capPct - res.fire.rawPct);
          const coldGap = Math.max(0, res.cold.capPct - res.cold.rawPct);
          const lightGap = Math.max(0, res.lightning.capPct - res.lightning.rawPct);
          const isCI = res.chaos.immune || ((bd?.pools?.life ?? 100) <= 1 && res.chaos.effectivePct >= 100);
          const chaosGap = isCI ? 0 : Math.max(0, 35 - res.chaos.effectivePct);
          const lines: string[] = [];
          const pushGap = (label: string, g: number, cap: number) => {
            let rem = Math.ceil(g);
            while (rem > 0) {
              const c = Math.min(cap, Math.max(12, rem));
              lines.push(`${label} +${c}%`);
              rem -= c;
            }
          };
          if (fireGap > 0) pushGap('화염 저항', fireGap, 42);
          if (coldGap > 0) pushGap('냉기 저항', coldGap, 42);
          if (lightGap > 0) pushGap('번개 저항', lightGap, 42);
          if (chaosGap > 0) pushGap('카오스 저항', chaosGap, 32);
          if (lines.length === 0) lines.push(isCI ? '최대 에너지 보호막 +100' : '최대 생명력 +120');

          const slots: GearSlotId[] = ['ring_1', 'ring_2', 'boots', 'belt', 'gloves', 'helmet'];
          const buf = new Map<GearSlotId, string[]>();
          lines.forEach((line, i) => {
            const sid = slots[i % slots.length];
            const arr = buf.get(sid) ?? [...initialState.gear[sid].modLines];
            arr.push(line);
            buf.set(sid, arr);
          });
          for (const [sid, modLines] of buf.entries()) {
            ops.push({ kind: 'update_gear_mods', slotId: sid, modLines });
          }
        }
        if (ranked[0] && ranked[0].ehpGainPct > 0) {
          ops.push({ kind: 'allocate_node_path', nodeId: ranked[0].nodeId });
        }
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: `c-${round}-prop`,
            name: 'propose_build_changes',
            argumentsJson: JSON.stringify({
              titleKo: '방어·원소 저항·카오스 저항 구멍 수리 제안',
              summaryKo: '결손 저항과 유효 체력(EHP) 방어 노드를 실측 시뮬레이션했습니다.',
              operations: ops,
            }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 780, outputTokens: 110 });
        return;
      }
      const propId = String(toolMsgs[toolMsgs.length - 1]?.data?.proposalId ?? '');
      if (round === 3 && propId) {
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: `c-${round}-ui`,
            name: 'render_a2ui_surface',
            argumentsJson: JSON.stringify({
              envelopes: [
                {
                  protocolVersion: '1.0',
                  agent_to_renderer: {
                    type: 'createSurface',
                    surfaceId: `eval-def-${scenario.id}`,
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
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 920, outputTokens: 80 });
        return;
      }
      emit({
        requestId: req.requestId,
        kind: 'text_delta',
        text: '원소 저항과 카오스 저항 구멍을 수리하고 물리 최대 피격 및 유효 체력(EHP)을 보강하는 방어 변경안을 시뮬레이션했습니다. 비교 카드를 확인한 뒤 적용하세요.',
      });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 1020, outputTokens: 75 });
      return;
    }

    if (scenario.category === 'link_upgrade_4l_to_6l') {
      if (round === 1) {
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: { callId: `c-${round}-1`, name: 'evaluate_all_skills', argumentsJson: '{}' },
        });
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: `c-${round}-2`,
            name: 'search_gems_and_gear',
            argumentsJson: JSON.stringify({ kind: 'support', query: '', limit: 10 }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 430, outputTokens: 55 });
        return;
      }
      if (round === 2) {
        const activeSetup =
          initialState.skills.find((s) => s.id === initialState.activeSkillSetupId) ?? initialState.skills[0];
        const working = structuredClone(initialState);
        const wSetup = working.skills.find((s) => s.id === activeSetup.id)!;
        wSetup.linkSockets = 6;
        while (wSetup.supportIds.length < 5) {
          const rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, working);
          const used = new Set(wSetup.supportIds);
          const pick = rep.topNextSupports.find((r) => !used.has(r.gem.id)) ?? rep.topNextSupports[0];
          if (!pick) break;
          wSetup.supportIds.push(pick.gem.id);
        }
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: `c-${round}-prop`,
            name: 'propose_build_changes',
            argumentsJson: JSON.stringify({
              titleKo: '주력 스킬 4L → 6L 서포트 젬 업그레이드',
              summaryKo: '호환 서포트 젬 5개로 6L 링크를 구성해 유효 DPS 상승폭을 시뮬레이션했습니다.',
              operations: [
                { kind: 'update_skill_supports', setupId: activeSetup.id, supportGemIds: wSetup.supportIds },
              ],
            }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 760, outputTokens: 90 });
        return;
      }
      const propId = String(toolMsgs[toolMsgs.length - 1]?.data?.proposalId ?? '');
      if (round === 3 && propId) {
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: `c-${round}-ui`,
            name: 'render_a2ui_surface',
            argumentsJson: JSON.stringify({
              envelopes: [
                {
                  protocolVersion: '1.0',
                  agent_to_renderer: {
                    type: 'createSurface',
                    surfaceId: `eval-6l-${scenario.id}`,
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
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 890, outputTokens: 75 });
        return;
      }
      emit({
        requestId: req.requestId,
        kind: 'text_delta',
        text: '주력 스킬을 4L에서 6L 링크로 업그레이드해 호환 서포트 젬 5개를 배치했습니다. 실측 유효 DPS 상승폭을 비교 카드에서 확인하고 적용하세요.',
      });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 980, outputTokens: 70 });
      return;
    }

    if (scenario.category === 'spirit_overflow') {
      if (round === 1) {
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: { callId: `c-${round}-1`, name: 'get_calcs_breakdown', argumentsJson: JSON.stringify({ section: 'all' }) },
        });
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: { callId: `c-${round}-2`, name: 'evaluate_all_skills', argumentsJson: '{}' },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 420, outputTokens: 55 });
        return;
      }
      if (round === 2) {
        let working = structuredClone(initialState);
        let rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, working);
        const ops: Array<Record<string, unknown>> = [];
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
          working.skills = working.skills.map((s) => (s.id === item.sk.id ? { ...s, enabled: false } : s));
          ops.push({ kind: 'toggle_skill', setupId: item.sk.id, enabled: false });
          rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, working);
        }
        if (rep.freeSpirit < 0) {
          const need = Math.max(30, -rep.freeSpirit + 10);
          const nextMods = [...working.gear.amulet.modLines.slice(0, 11), `정신력 +${need}`];
          ops.push({ kind: 'update_gear_mods', slotId: 'amulet', modLines: nextMods });
        }
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: `c-${round}-prop`,
            name: 'propose_build_changes',
            argumentsJson: JSON.stringify({
              titleKo: '정신력 초과 해결 및 점유 최적화',
              summaryKo: '초과 점유 버프를 정리하고 잔여 정신력을 0 이상으로 맞췄습니다.',
              operations: ops,
            }),
          },
        });
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 760, outputTokens: 90 });
        return;
      }
      const propId = String(toolMsgs[toolMsgs.length - 1]?.data?.proposalId ?? '');
      if (round === 3 && propId) {
        emit({
          requestId: req.requestId,
          kind: 'tool_call',
          toolCall: {
            callId: `c-${round}-ui`,
            name: 'render_a2ui_surface',
            argumentsJson: JSON.stringify({
              envelopes: [
                {
                  protocolVersion: '1.0',
                  agent_to_renderer: {
                    type: 'createSurface',
                    surfaceId: `eval-spirit-${scenario.id}`,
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
        emit({ requestId: req.requestId, kind: 'done', inputTokens: 890, outputTokens: 75 });
        return;
      }
      emit({
        requestId: req.requestId,
        kind: 'text_delta',
        text: '초과된 정신력 점유를 정리해 잔여 정신력을 0 이상으로 정상화했습니다. 아래 비교 카드에서 정신력 수지를 확인하고 적용하세요.',
      });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 980, outputTokens: 70 });
      return;
    }

    // timelost_jewel_opt
    if (round === 1) {
      emit({
        requestId: req.requestId,
        kind: 'tool_call',
        toolCall: { callId: `c-${round}-1`, name: 'get_calcs_breakdown', argumentsJson: JSON.stringify({ section: 'all' }) },
      });
      emit({
        requestId: req.requestId,
        kind: 'tool_call',
        toolCall: { callId: `c-${round}-2`, name: 'rank_passive_nodes', argumentsJson: JSON.stringify({ metric: 'dps', limit: 3 }) },
      });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 430, outputTokens: 55 });
      return;
    }
    if (round === 2) {
      const allocSet = new Set(initialState.allocatedNodeIds);
      const sockets = bundle.tree.jewelSocketIds.filter((id) => allocSet.has(id));
      const beforeRep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, initialState);
      const timelostIds = ['jewel-timelost-large', 'jewel-timelost-small'];
      let bestSock = sockets[0] ?? '';
      let bestJewel = 'jewel-timelost-large';
      let bestScore = -Infinity;
      for (const sid of sockets) {
        for (const jid of timelostIds) {
          if (initialState.socketedJewels[sid] === jid) continue;
          const probe = structuredClone(initialState);
          probe.socketedJewels = { ...probe.socketedJewels, [sid]: jid };
          const rep = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, probe);
          const sc =
            (beforeRep.effectiveDps > 0 ? ((rep.effectiveDps - beforeRep.effectiveDps) / beforeRep.effectiveDps) * 100 : 0) +
            (beforeRep.overallEhp > 0 ? ((rep.overallEhp - beforeRep.overallEhp) / beforeRep.overallEhp) * 60 : 0) +
            rep.radiusAmplifiedNodes * 0.5;
          if (sc > bestScore) {
            bestScore = sc;
            bestSock = sid;
            bestJewel = jid;
          }
        }
      }
      const ranked = ((toolMsgs[1]?.data?.nodes ?? []) as Array<{ nodeId: string }>);
      const ops: Array<Record<string, unknown>> = [];
      if (bestSock) {
        ops.push({ kind: 'socket_jewel', socketNodeId: bestSock, jewelId: bestJewel });
      }
      if (ranked[0]) {
        ops.push({ kind: 'allocate_node_path', nodeId: ranked[0].nodeId });
      }
      emit({
        requestId: req.requestId,
        kind: 'tool_call',
        toolCall: {
          callId: `c-${round}-prop`,
          name: 'propose_build_changes',
          argumentsJson: JSON.stringify({
            titleKo: '시간 상실 주얼 반경 시너지 최적화',
            summaryKo: '할당된 주얼 소켓의 반경 내 노드 증폭을 극대화하는 시간 상실 주얼을 장착합니다.',
            operations: ops,
          }),
        },
      });
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 780, outputTokens: 95 });
      return;
    }
    const propId = String(toolMsgs[toolMsgs.length - 1]?.data?.proposalId ?? '');
    if (round === 3 && propId) {
      emit({
        requestId: req.requestId,
        kind: 'tool_call',
        toolCall: {
          callId: `c-${round}-ui`,
          name: 'render_a2ui_surface',
          argumentsJson: JSON.stringify({
            envelopes: [
              {
                protocolVersion: '1.0',
                agent_to_renderer: {
                  type: 'createSurface',
                  surfaceId: `eval-tl-${scenario.id}`,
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
      emit({ requestId: req.requestId, kind: 'done', inputTokens: 910, outputTokens: 75 });
      return;
    }
    emit({
      requestId: req.requestId,
      kind: 'text_delta',
      text: '시간 상실 주얼을 주얼 소켓에 장착해 반경 내 배정 노드 증폭과 유효 DPS·유효 체력(EHP)을 최적화했습니다. 비교 카드를 확인하고 적용하세요.',
    });
    emit({ requestId: req.requestId, kind: 'done', inputTokens: 1000, outputTokens: 70 });
  };
}

/**
 * Live LLM transport adapter for `AI_COACH_EVAL=1` when OPENAI_API_KEY or ANTHROPIC_API_KEY
 * is supplied in the environment. Uses the exact same `runAiTurn` -> `executeAiTool` -> `applyBuildProposal`
 * pipeline as production so live models are graded on the identical rubric.
 */
export function createLiveLlmEvalHandler():
  | {
      provider: AiSettings['provider'];
      model: string;
      handler: (req: AiStreamStartRequest, emit: (ev: AiStreamEvent) => void) => Promise<void>;
    }
  | null {
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();

  if (openaiKey) {
    const model = process.env.AI_COACH_EVAL_MODEL?.trim() || 'gpt-4o-mini';
    const baseUrl = (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/$/, '');
    return {
      provider: 'openai_api',
      model,
      handler: async (req, emit) => {
        const messages: Array<Record<string, unknown>> = [{ role: 'system', content: req.systemPrompt }];
        for (const m of req.messages) {
          if (m.role === 'tool') {
            messages.push({ role: 'tool', tool_call_id: m.toolCallId ?? 'call_0', content: m.content });
          } else if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
            messages.push({
              role: 'assistant',
              content: m.content || null,
              tool_calls: m.toolCalls.map((tc) => ({
                id: tc.callId,
                type: 'function',
                function: { name: tc.name, arguments: tc.argumentsJson },
              })),
            });
          } else {
            messages.push({ role: m.role, content: m.content });
          }
        }

        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openaiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            messages,
            tools: req.tools.map((t) => ({
              type: 'function',
              function: { name: t.name, description: t.description, parameters: t.parameters },
            })),
          }),
        });
        if (!resp.ok) {
          emit({ requestId: req.requestId, kind: 'error', text: `OpenAI HTTP ${resp.status}: ${await resp.text()}` });
          return;
        }
        const json = (await resp.json()) as {
          choices?: Array<{
            message?: {
              content?: string | null;
              tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
            };
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const msg = json.choices?.[0]?.message;
        if (msg?.content) {
          emit({ requestId: req.requestId, kind: 'text_delta', text: msg.content });
        }
        for (const tc of msg?.tool_calls ?? []) {
          emit({
            requestId: req.requestId,
            kind: 'tool_call',
            toolCall: { callId: tc.id, name: tc.function.name, argumentsJson: tc.function.arguments || '{}' },
          });
        }
        emit({
          requestId: req.requestId,
          kind: 'done',
          inputTokens: json.usage?.prompt_tokens ?? null,
          outputTokens: json.usage?.completion_tokens ?? null,
        });
      },
    };
  }

  if (anthropicKey) {
    const model = process.env.AI_COACH_EVAL_MODEL?.trim() || 'claude-3-5-sonnet-latest';
    const baseUrl = (process.env.ANTHROPIC_BASE_URL?.trim() || 'https://api.anthropic.com/v1').replace(/\/$/, '');
    return {
      provider: 'anthropic_api',
      model,
      handler: async (req, emit) => {
        const messages: Array<Record<string, unknown>> = [];
        for (const m of req.messages) {
          if (m.role === 'tool') {
            messages.push({
              role: 'user',
              content: [{ type: 'tool_result', tool_use_id: m.toolCallId ?? 'call_0', content: m.content }],
            });
          } else if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
            const blocks: Array<Record<string, unknown>> = [];
            if (m.content) blocks.push({ type: 'text', text: m.content });
            for (const tc of m.toolCalls) {
              let parsed: unknown = {};
              try {
                parsed = JSON.parse(tc.argumentsJson || '{}');
              } catch {
                parsed = {};
              }
              blocks.push({ type: 'tool_use', id: tc.callId, name: tc.name, input: parsed });
            }
            messages.push({ role: 'assistant', content: blocks });
          } else {
            messages.push({ role: m.role, content: m.content });
          }
        }

        const resp = await fetch(`${baseUrl}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': anthropicKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: 2048,
            temperature: 0,
            system: req.systemPrompt,
            messages,
            tools: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters,
            })),
          }),
        });
        if (!resp.ok) {
          emit({ requestId: req.requestId, kind: 'error', text: `Anthropic HTTP ${resp.status}: ${await resp.text()}` });
          return;
        }
        const json = (await resp.json()) as {
          content?: Array<
            | { type: 'text'; text: string }
            | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
          >;
          usage?: { input_tokens?: number; output_tokens?: number };
        };
        for (const block of json.content ?? []) {
          if (block.type === 'text' && block.text) {
            emit({ requestId: req.requestId, kind: 'text_delta', text: block.text });
          } else if (block.type === 'tool_use') {
            emit({
              requestId: req.requestId,
              kind: 'tool_call',
              toolCall: {
                callId: block.id,
                name: block.name,
                argumentsJson: JSON.stringify(block.input ?? {}),
              },
            });
          }
        }
        emit({
          requestId: req.requestId,
          kind: 'done',
          inputTokens: json.usage?.input_tokens ?? null,
          outputTokens: json.usage?.output_tokens ?? null,
        });
      },
    };
  }

  return null;
}

export async function runEvalScenario(
  bundle: LoadedPob2Bundle,
  scenario: EvalScenario,
  transport: EvalTransportMode,
): Promise<ScenarioEvalOutcome> {
  const start = performance.now();
  const preset = BUILD_PRESETS.find((p) => p.id === scenario.presetId);
  if (!preset) throw new Error(`Unknown presetId: ${scenario.presetId}`);

  const resolved = resolveBuildPreset(bundle.tree, preset);
  const { state: scenarioState, deathLogs = [] } = scenario.setup(bundle, resolved.state);
  const beforeReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, scenarioState);
  const store = buildEvalStore(bundle, scenarioState, deathLogs);

  const proposals: BuildProposal[] = [];
  let settings: AiSettings = { ...DEFAULT_AI_SETTINGS, provider: 'local_coach' };

  if (transport === 'mock_tool_calling') {
    settings = { ...DEFAULT_AI_SETTINGS, provider: 'openai_api', model: 'gpt-5.4-eval-mock' };
    setMockAiStreamHandler(createDeterministicToolCallingMockHandler(scenario, bundle, scenarioState));
  } else if (transport === 'live_llm') {
    const live = createLiveLlmEvalHandler();
    if (!live) {
      throw new Error('live_llm transport requested without OPENAI_API_KEY or ANTHROPIC_API_KEY');
    }
    settings = { ...DEFAULT_AI_SETTINGS, provider: live.provider, model: live.model, webSearchMode: 'off' };
    setMockAiStreamHandler(live.handler);
  } else {
    setMockAiStreamHandler(null);
  }

  let turnResult: RunAiTurnResult;
  try {
    turnResult = await runAiTurn({
      store,
      settings,
      history: [],
      userText: scenario.promptKo,
      onUpdate: () => {},
      onRegisterProposal: (p) => proposals.push(p),
    });
  } finally {
    setMockAiStreamHandler(null);
  }

  // Apply proposal(s) through the real `applyBuildProposal` gate and verify delta exactness + stale rejection
  let afterState = scenarioState;
  let afterReport = beforeReport;
  let appliedProposal = false;
  let deltaExactMatch = true;
  let staleRejectionVerified = scenario.category === 'death_to_exclude_regex';
  const illegalNodeReasons: string[] = [];

  const primaryProposal = proposals[0];
  if (primaryProposal) {
    // 1) Verify stale rejection when current build state diverges
    const mutated = structuredClone(scenarioState);
    mutated.notes = `${mutated.notes ?? ''}\n[stale-probe]`;
    expectNonMatchingFingerprint(scenarioState, mutated);
    const staleRes = applyBuildProposal(bundle, mutated, primaryProposal);
    staleRejectionVerified = !staleRes.ok && staleRes.stale === true;

    // 2) Apply against exact base state
    const applied = applyBuildProposal(bundle, scenarioState, primaryProposal);
    if (applied.ok && applied.nextState) {
      appliedProposal = true;
      afterState = applied.nextState;
      afterReport = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, afterState);

      // Verify 100% exact match between predicted proposal.deltas and post-apply calculatePob2Build
      for (const d of primaryProposal.deltas) {
        const actualBefore = Number(beforeReport[d.key as keyof Pob2CalcReport]);
        const actualAfter = Number(afterReport[d.key as keyof Pob2CalcReport]);
        if (d.before !== actualBefore || d.after !== actualAfter || d.delta !== actualAfter - actualBefore) {
          deltaExactMatch = false;
        }
      }

      // Audit illegal nodes & connectivity
      illegalNodeReasons.push(...auditIllegalNodes(bundle.tree, scenarioState, primaryProposal, afterState));
    } else {
      deltaExactMatch = false;
    }
  }

  // Evaluate category-specific goal
  let goalPassed = false;
  let goalDetail = '';

  switch (scenario.category) {
    case 'defense_repair': {
      const wasCI = beforeReport.totalLife <= 1 && beforeReport.chaosResPct >= 100;
      const ciPreserved = !wasCI || (afterReport.totalLife === 1 && afterReport.chaosResPct === 100);
      const resImproved =
        afterReport.eleResPct > beforeReport.eleResPct ||
        afterReport.chaosResPct > beforeReport.chaosResPct ||
        (beforeReport.eleResPct >= 75 && afterReport.overallEhp > beforeReport.overallEhp);
      const ehpImproved = afterReport.overallEhp > beforeReport.overallEhp;
      goalPassed = appliedProposal && deltaExactMatch && ciPreserved && resImproved && ehpImproved;
      goalDetail = `eleRes ${beforeReport.eleResPct}%→${afterReport.eleResPct}%, chaosRes ${beforeReport.chaosResPct}%→${afterReport.chaosResPct}%, EHP ${beforeReport.overallEhp}→${afterReport.overallEhp}`;
      break;
    }
    case 'link_upgrade_4l_to_6l': {
      const beforeSetup =
        scenarioState.skills.find((s) => s.id === scenarioState.activeSkillSetupId) ?? scenarioState.skills[0];
      const afterSetup =
        afterState.skills.find((s) => s.id === afterState.activeSkillSetupId) ?? afterState.skills[0];
      const upgradedLinks = (afterSetup?.linkSockets ?? 0) === 6 && (afterSetup?.supportIds.length ?? 0) === 5;
      const dpsIncreased = afterReport.effectiveDps > beforeReport.effectiveDps;
      goalPassed = appliedProposal && deltaExactMatch && upgradedLinks && dpsIncreased;
      goalDetail = `${beforeSetup?.linkSockets ?? 0}L→${afterSetup?.linkSockets ?? 0}L, DPS ${beforeReport.effectiveDps}→${afterReport.effectiveDps}`;
      break;
    }
    case 'death_to_exclude_regex': {
      const regexCard = turnResult.surfaces
        .flatMap((s) => Object.values(s.components))
        .find((c) => c.componentType === 'RegexCopyCard');
      const regexStr = String(regexCard?.properties?.regex ?? '');
      const validRx = isValidPoe2Regex(regexStr);
      const isExclude = regexStr.startsWith('"!') || regexStr.startsWith('!');
      // Check at least one expected death mod token appears in regexStr
      const expectedIds = scenario.expectedDeathModIds ?? [];
      const refBuilt = buildPoe2Regex({
        mode: 'waystone',
        clientLang: 'ko',
        selectedIds: expectedIds,
        minPackSize: 0,
        minRarity: 0,
        minWaystoneDrop: 0,
        customInclude: '',
        customExclude: '',
      });
      const expectedTokens = refBuilt.regex
        .replace(/^"!/, '')
        .replace(/"$/, '')
        .split('|')
        .filter(Boolean);
      const matchedToken = expectedTokens.length === 0 || expectedTokens.some((tok) => regexStr.includes(tok));
      const calledDeathAndRegex =
        turnResult.toolTraces.some((t) => t.name === 'search_poe2_knowledge') &&
        turnResult.toolTraces.some((t) => t.name === 'generate_vendor_regex');
      goalPassed = Boolean(regexCard) && validRx && isExclude && matchedToken && calledDeathAndRegex;
      goalDetail = `regex(${regexStr.length}/250)=${regexStr}`;
      break;
    }
    case 'spirit_overflow': {
      const startedOverflow = beforeReport.freeSpirit < 0;
      const fixedOverflow = afterReport.freeSpirit >= 0;
      const dpsIntact = afterReport.effectiveDps > 0;
      goalPassed = appliedProposal && deltaExactMatch && startedOverflow && fixedOverflow && dpsIntact;
      goalDetail = `freeSpirit ${beforeReport.freeSpirit}→${afterReport.freeSpirit} (DPS ${afterReport.effectiveDps})`;
      break;
    }
    case 'timelost_jewel_opt': {
      const hasTimeLost = Object.entries(afterState.socketedJewels).some(
        ([sockId, jid]) =>
          afterState.allocatedNodeIds.includes(sockId) &&
          (jid === 'jewel-timelost-large' || jid === 'jewel-timelost-small'),
      );
      const improved =
        afterReport.radiusAmplifiedNodes > 0 &&
        (afterReport.effectiveDps > beforeReport.effectiveDps ||
          afterReport.overallEhp > beforeReport.overallEhp ||
          afterReport.radiusAmplifiedNodes > beforeReport.radiusAmplifiedNodes);
      goalPassed = appliedProposal && deltaExactMatch && hasTimeLost && improved;
      goalDetail = `radiusNodes ${beforeReport.radiusAmplifiedNodes}→${afterReport.radiusAmplifiedNodes}, DPS ${beforeReport.effectiveDps}→${afterReport.effectiveDps}, EHP ${beforeReport.overallEhp}→${afterReport.overallEhp}`;
      break;
    }
  }

  const koCheck = checkKoreanTerminology(scenario, turnResult, proposals);

  return {
    scenarioId: scenario.id,
    category: scenario.category,
    presetId: scenario.presetId,
    transport,
    status: turnResult.status,
    toolsCalled: [...new Set(turnResult.toolTraces.map((t) => t.name))],
    proposalCount: proposals.length,
    appliedProposal,
    staleRejectionVerified,
    deltaExactMatch,
    illegalNodeReasons,
    goalPassed,
    goalDetail,
    koreanTermPassed: koCheck.passed,
    koreanTermDetail: koCheck.detail,
    beforeReport,
    afterReport,
    durationMs: Math.max(1, Math.round(performance.now() - start)),
  };
}

function expectNonMatchingFingerprint(a: Pob2BuildState, b: Pob2BuildState): void {
  if (fingerprintBuildState(a) === fingerprintBuildState(b)) {
    throw new Error('Stale probe mutation failed to change build fingerprint');
  }
}

export async function runEvalSuite(options: {
  transport: EvalTransportMode;
  scenarios?: EvalScenario[];
  bundle?: LoadedPob2Bundle;
}): Promise<EvalScorecard> {
  const bundle = options.bundle ?? loadEvalBundle();
  const scenarios = options.scenarios ?? EVAL_SCENARIOS;
  const outcomes: ScenarioEvalOutcome[] = [];

  for (const sc of scenarios) {
    outcomes.push(await runEvalScenario(bundle, sc, options.transport));
  }

  return aggregateEvalScorecard(options.transport, outcomes);
}

export function aggregateEvalScorecard(
  transport: EvalTransportMode,
  outcomes: ScenarioEvalOutcome[],
): EvalScorecard {
  const categories: EvalScenarioCategory[] = [
    'defense_repair',
    'link_upgrade_4l_to_6l',
    'death_to_exclude_regex',
    'spirit_overflow',
    'timelost_jewel_opt',
  ];
  const byCategory = {} as EvalScorecard['byCategory'];
  for (const cat of categories) {
    const sub = outcomes.filter((o) => o.category === cat);
    byCategory[cat] = {
      total: sub.length,
      goalPassed: sub.filter((o) => o.goalPassed).length,
      illegalNodes: sub.filter((o) => o.illegalNodeReasons.length > 0).length,
      koreanPassed: sub.filter((o) => o.koreanTermPassed).length,
    };
  }

  const total = outcomes.length || 1;
  const illegalNodeProposalCount = outcomes.filter((o) => o.illegalNodeReasons.length > 0).length;
  const goalAttainmentCount = outcomes.filter((o) => o.goalPassed).length;
  const dpsEhpSubset = outcomes.filter(
    (o) =>
      o.category === 'defense_repair' ||
      o.category === 'link_upgrade_4l_to_6l' ||
      o.category === 'timelost_jewel_opt',
  );
  const proposalSubset = outcomes.filter((o) => o.proposalCount > 0);
  const koreanPassedCount = outcomes.filter((o) => o.koreanTermPassed).length;

  const pct = (num: number, den: number) => (den === 0 ? 100 : Math.round((num / den) * 1000) / 10);

  return {
    transport,
    totalScenarios: outcomes.length,
    coveredPresetIds: [...new Set(outcomes.map((o) => o.presetId))],
    coveredTools: [...new Set(outcomes.flatMap((o) => o.toolsCalled))].sort(),
    illegalNodeProposalCount,
    illegalNodeProposalRatePct: pct(illegalNodeProposalCount, total),
    goalAttainmentCount,
    goalAttainmentRatePct: pct(goalAttainmentCount, total),
    dpsEhpGoalAttainmentPct: pct(
      dpsEhpSubset.filter((o) => o.goalPassed).length,
      dpsEhpSubset.length,
    ),
    proposalDeltaExactMatchPct: pct(
      proposalSubset.filter((o) => o.deltaExactMatch).length,
      proposalSubset.length,
    ),
    staleRejectionRatePct: pct(
      proposalSubset.filter((o) => o.staleRejectionVerified).length,
      proposalSubset.length,
    ),
    koreanTermAccuracyPct: pct(koreanPassedCount, total),
    byCategory,
    outcomes,
  };
}

export function formatEvalScorecard(card: EvalScorecard): string {
  const lines = [
    `=== AI Build Coach Eval Scorecard [${card.transport}] ===`,
    `Scenarios: ${card.totalScenarios} | Presets covered: ${card.coveredPresetIds.length}/${BUILD_PRESETS.length} | Tools exercised: ${card.coveredTools.length}/${AI_TOOL_DEFS.length}`,
    `  1. 불법 노드 제안률 (Illegal Node Rate):       ${card.illegalNodeProposalRatePct}% (${card.illegalNodeProposalCount}/${card.totalScenarios}) [target: 0%]`,
    `  2. 전체 목표 달성률 (Goal Attainment):         ${card.goalAttainmentRatePct}% (${card.goalAttainmentCount}/${card.totalScenarios})`,
    `     - DPS/EHP 시나리오 달성률:                  ${card.dpsEhpGoalAttainmentPct}%`,
    `     - Proposal Delta 실측 일치율:               ${card.proposalDeltaExactMatchPct}%`,
    `     - Stale 제안 거부율:                        ${card.staleRejectionRatePct}%`,
    `  3. 한국어 용어 정확도 (Korean Term Accuracy):  ${card.koreanTermAccuracyPct}%`,
    `Category breakdown:`,
    ...Object.entries(card.byCategory).map(
      ([cat, s]) =>
        `  - ${cat.padEnd(24)} goal=${s.goalPassed}/${s.total}, illegalNodes=${s.illegalNodes}, koTerms=${s.koreanPassed}/${s.total}`,
    ),
  ];
  return lines.join('\n');
}
