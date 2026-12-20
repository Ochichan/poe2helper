/**
 * Bayesian Affix Weight Calibration, Shareable Craft Program Codec, and
 * Craft Expected/P50/P90 vs Buy Decision Evaluator (WP-19 & WP-20).
 */
import type { CraftCondition, CraftProgramNode } from './craftProgramEngine';
import type { CraftAction, CraftStep } from './craftSimEngine';
import { binomialWilsonInterval, type ProbabilityInterval } from './craftStatistics';

const VALID_CRAFT_ACTIONS = new Set<CraftAction>([
  'transmute',
  'augment',
  'regal',
  'exalt',
  'chaos',
  'annul',
  'divine',
  'vaal',
  'essence',
  'forgemark',
  'fracture',
]);
const VALID_CRAFT_TIERS = new Set(['normal', 'greater', 'perfect']);
const VALID_CRAFT_OMENS = new Set(['prefix', 'suffix', 'whittling']);
const VALID_BLOODVIALS = new Set(['none', 'komaki', 'eldra', 'rithva', 'sevira']);
const VALID_CRAFT_RARITIES = new Set(['Normal', 'Magic', 'Rare']);
const MAX_PROGRAM_DEPTH = 12;

function isValidCraftStep(raw: unknown): raw is CraftStep {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const step = raw as Record<string, unknown>;
  if (typeof step.action !== 'string' || !VALID_CRAFT_ACTIONS.has(step.action as CraftAction)) return false;
  if (step.tier !== undefined && (typeof step.tier !== 'string' || !VALID_CRAFT_TIERS.has(step.tier))) return false;
  if (step.omen !== undefined && (typeof step.omen !== 'string' || !VALID_CRAFT_OMENS.has(step.omen))) return false;
  if (step.essenceId !== undefined && typeof step.essenceId !== 'string') return false;
  if (step.vial !== undefined && (typeof step.vial !== 'string' || !VALID_BLOODVIALS.has(step.vial))) return false;
  if (step.markedModId !== undefined && typeof step.markedModId !== 'string') return false;
  return true;
}

function isValidCraftCondition(raw: unknown): raw is CraftCondition {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const cond = raw as Record<string, unknown>;
  switch (cond.type) {
    case 'has_all_targets':
    case 'has_fractured_target':
      return true;
    case 'has_any_target':
      return typeof cond.minCount === 'number' && Number.isFinite(cond.minCount) && cond.minCount >= 0;
    case 'has_mod':
      return typeof cond.modId === 'string' && cond.modId.trim().length > 0;
    case 'rarity_is':
      return typeof cond.rarity === 'string' && VALID_CRAFT_RARITIES.has(cond.rarity);
    case 'prefix_count_lt':
    case 'suffix_count_lt':
    case 'mod_count_lt':
      return typeof cond.count === 'number' && Number.isFinite(cond.count) && cond.count >= 0;
    default:
      return false;
  }
}

function isValidCraftProgramNode(raw: unknown, depth = 0): raw is CraftProgramNode {
  if (depth > MAX_PROGRAM_DEPTH || !raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const node = raw as Record<string, unknown>;
  if (node.kind === 'step') {
    return isValidCraftStep(node.step);
  }
  if (node.kind === 'repeat_until') {
    return (
      isValidCraftCondition(node.condition) &&
      typeof node.maxIterations === 'number' &&
      Number.isFinite(node.maxIterations) &&
      node.maxIterations >= 0 &&
      Array.isArray(node.body) &&
      node.body.every((child) => isValidCraftProgramNode(child, depth + 1))
    );
  }
  if (node.kind === 'if_else') {
    return (
      isValidCraftCondition(node.condition) &&
      Array.isArray(node.thenBody) &&
      node.thenBody.every((child) => isValidCraftProgramNode(child, depth + 1)) &&
      (node.elseBody === undefined ||
        (Array.isArray(node.elseBody) &&
          node.elseBody.every((child) => isValidCraftProgramNode(child, depth + 1))))
    );
  }
  return false;
}

export interface AffixCalibrationInput {
  modId: string;
  priorWeight: number;
  totalPoolWeight: number;
  /** Effective prior strength (pseudo-trials, default 20) controlling how fast user logs move posterior. */
  priorStrength?: number;
  observedHits: number;
  observedTrials: number;
}

export interface AffixCalibrationResult {
  modId: string;
  priorProb: number;
  observedProb: number | null;
  posteriorProb: number;
  priorWeight: number;
  calibratedWeight: number;
  deltaPct: number;
  confidence95: ProbabilityInterval;
  observedTrials: number;
}

/**
 * Beta-Binomial conjugate update for an affix's spawn weight from user craft trial logs:
 *   Prior: Beta(alpha0 = p0 * k, beta0 = (1 - p0) * k)
 *   Posterior mean: (alpha0 + hits) / (k + trials)
 * Converts posterior probability back into an equivalent affix pool weight keeping other mods fixed.
 */
export function calibrateAffixWeightFromTrials(input: AffixCalibrationInput): AffixCalibrationResult {
  const k = Math.max(1, input.priorStrength ?? 20);
  const priorWeight = Math.max(1e-4, Number.isFinite(input.priorWeight) ? input.priorWeight : 1);
  const poolWeight = Math.max(priorWeight + 1e-4, Number.isFinite(input.totalPoolWeight) ? input.totalPoolWeight : priorWeight + 1);
  const otherWeight = poolWeight - priorWeight;
  const priorProb = priorWeight / poolWeight;

  const trials = Math.max(0, Math.floor(input.observedTrials));
  const hits = Math.max(0, Math.min(trials, Math.floor(input.observedHits)));
  const alpha0 = priorProb * k;
  const posteriorProb = Math.min(0.999, Math.max(0.0001, (alpha0 + hits) / (k + trials)));

  // Convert posterior probability back to equivalent weight: w / (w + otherWeight) = p => w = otherWeight * p / (1 - p)
  // Preserve sub-unit precision for [0.09, 1.0] heuristic decay weights while keeping integer rounding for >=10 scale weights.
  const rawCalibrated = (otherWeight * posteriorProb) / (1 - posteriorProb);
  const calibratedWeight =
    priorWeight >= 10
      ? Math.max(1, Math.round(rawCalibrated))
      : Math.max(0.0001, Number(rawCalibrated.toFixed(4)));
  const deltaPct = Number((((calibratedWeight - priorWeight) / priorWeight) * 100).toFixed(1));

  return {
    modId: input.modId,
    priorProb: Number(priorProb.toFixed(6)),
    observedProb: trials > 0 ? Number((hits / trials).toFixed(6)) : null,
    posteriorProb: Number(posteriorProb.toFixed(6)),
    priorWeight,
    calibratedWeight,
    deltaPct,
    confidence95: trials > 0 ? binomialWilsonInterval(hits, trials) : { low: priorProb, high: priorProb, halfWidth: 0 },
    observedTrials: trials,
  };
}

export interface CraftProgramSharePayload {
  v: 1;
  titleKo: string;
  baseId: string;
  ilvl: number;
  targetModIds: string[];
  program: CraftProgramNode[];
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(code: string): string {
  const padded = code.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((code.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeCraftProgramCode(payload: CraftProgramSharePayload): string {
  return `WLCRAFT1:${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeCraftProgramCode(code: string): CraftProgramSharePayload | null {
  const trimmed = code.trim();
  if (!trimmed.startsWith('WLCRAFT1:')) return null;
  try {
    const parsed = JSON.parse(
      fromBase64Url(trimmed.slice('WLCRAFT1:'.length)),
    ) as Partial<CraftProgramSharePayload> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.v !== 1 ||
      typeof parsed.baseId !== 'string' ||
      !parsed.baseId.trim() ||
      !Array.isArray(parsed.program) ||
      parsed.program.length === 0 ||
      !parsed.program.every((node) => isValidCraftProgramNode(node, 0)) ||
      !Array.isArray(parsed.targetModIds) ||
      !parsed.targetModIds.every((id): id is string => typeof id === 'string') ||
      typeof parsed.ilvl !== 'number' ||
      !Number.isFinite(parsed.ilvl) ||
      parsed.ilvl < 1 ||
      parsed.ilvl > 100
    ) {
      return null;
    }
    return {
      v: 1,
      titleKo: typeof parsed.titleKo === 'string' ? parsed.titleKo : '',
      baseId: parsed.baseId,
      ilvl: Math.trunc(parsed.ilvl),
      targetModIds: parsed.targetModIds,
      program: parsed.program,
    };
  } catch {
    return null;
  }
}

export interface CraftVsBuyComparison {
  verdict: 'craft_clear' | 'craft_risky' | 'buy_clear' | 'insufficient_data';
  headlineKo: string;
  expectedSavingsEx: number | null;
  p90OverrunEx: number | null;
  dpsGainPerExCraft: number | null;
  dpsGainPerExBuy: number | null;
}

export function evaluateCraftVsBuyDecision(input: {
  craftExpectedEx: number | null;
  craftP50Ex: number | null;
  craftP90Ex: number | null;
  buyMarketEx: number | null;
  pobDpsGainPct?: number | null;
}): CraftVsBuyComparison {
  const { craftExpectedEx, craftP90Ex, buyMarketEx, pobDpsGainPct } = input;
  if (
    craftExpectedEx === null ||
    buyMarketEx === null ||
    !Number.isFinite(craftExpectedEx) ||
    !Number.isFinite(buyMarketEx) ||
    buyMarketEx <= 0
  ) {
    return {
      verdict: 'insufficient_data',
      headlineKo: '제작 기대 비용과 거래소 매물가를 모두 입력하면 손익을 판정합니다.',
      expectedSavingsEx: null,
      p90OverrunEx: null,
      dpsGainPerExCraft: null,
      dpsGainPerExBuy: null,
    };
  }

  const expectedSavingsEx = Number((buyMarketEx - craftExpectedEx).toFixed(1));
  const p90OverrunEx = craftP90Ex !== null ? Number((craftP90Ex - buyMarketEx).toFixed(1)) : null;
  const dpsGainPerExCraft =
    pobDpsGainPct && craftExpectedEx > 0 ? Number((pobDpsGainPct / craftExpectedEx).toFixed(3)) : null;
  const dpsGainPerExBuy =
    pobDpsGainPct && buyMarketEx > 0 ? Number((pobDpsGainPct / buyMarketEx).toFixed(3)) : null;

  if (expectedSavingsEx > buyMarketEx * 0.12 && (p90OverrunEx === null || p90OverrunEx <= buyMarketEx * 0.35)) {
    return {
      verdict: 'craft_clear',
      headlineKo: `직접 제작 우위 — 평균 ${expectedSavingsEx} Ex 절감 (P90 리스크 양호)`,
      expectedSavingsEx,
      p90OverrunEx,
      dpsGainPerExCraft,
      dpsGainPerExBuy,
    };
  }
  if (expectedSavingsEx > 0) {
    const p90Detail =
      p90OverrunEx === null
        ? 'P90 분산 정보 미확인'
        : p90OverrunEx <= 0
          ? `P90 최악 시에도 매물가보다 ${Math.abs(Math.round(p90OverrunEx))} Ex 저렴`
          : `P90 최악 시 매물가 대비 +${p90OverrunEx} Ex 초과 위험`;
    return {
      verdict: 'craft_risky',
      headlineKo: `평균은 제작이 ${expectedSavingsEx} Ex 저렴하나, ${p90Detail}`,
      expectedSavingsEx,
      p90OverrunEx,
      dpsGainPerExCraft,
      dpsGainPerExBuy,
    };
  }
  return {
    verdict: 'buy_clear',
    headlineKo: `거래소 즉시 구매 우위 — 직접 제작이 평균 ${Math.abs(expectedSavingsEx)} Ex 더 비쌈`,
    expectedSavingsEx,
    p90OverrunEx,
    dpsGainPerExCraft,
    dpsGainPerExBuy,
  };
}
