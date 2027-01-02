/**
 * One-Paste Waystone & Precursor Tablet Parser (WP-13).
 * Parses KO/EN PoE 2 Ctrl+C item blocks for Waystones and Precursor Tablets,
 * evaluates build-specific lethal hazards against Phase 1's 150-option regex catalog
 * and `adviseRegexForBuild`, and amortizes multi-use tablet costs into `MapRunCost`.
 */
import { REGEX_OPTIONS } from '../data/regexData';
import type { MapRunCost } from '../types/poe2';
import type { Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';
import { adviseRegexForBuild } from './buildRegexAdvisor';

export interface ParsedWaystoneOrTablet {
  kind: 'waystone' | 'tablet';
  name: string;
  tier: number | null;
  rarity: 'Normal' | 'Magic' | 'Rare' | 'Unique';
  corrupted: boolean;
  packSizePct: number;
  itemRarityPct: number;
  itemQuantityPct: number;
  waystoneDropPct: number;
  /** Remaining map uses on a Precursor Tablet (typically 5–10). */
  remainingUses: number | null;
  mods: string[];
  hazards: Array<{
    optionId: string;
    labelKo: string;
    severity: 'high' | 'medium';
    buildSpecific: boolean;
    reasonKo: string;
    matchedLine: string;
  }>;
  safeForBuild: boolean;
  strategyTags: string[];
}

function extractPercent(text: string, patterns: RegExp[]): number {
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) return n;
    }
  }
  return 0;
}

export function parseWaystoneOrTablet(
  rawText: string,
  buildCtx?: {
    state: Pob2BuildState;
    report?: Pob2CalcReport | null;
    preciseOutputs?: PobOutputs | null;
  },
): ParsedWaystoneOrTablet | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const isTablet =
    /Precursor Tablet|Ritual Tablet|Breach Tablet|Delirium Tablet|Expedition Tablet|Overseer.*Tablet|선구자\s*(?:서판|석판)|(?:의식|균열|환영|탐험|감독관)\s*(?:서판|석판)|Item Class:\s*Tablets?|아이템 종류:\s*(?:서판|석판)/i.test(
      trimmed,
    );
  const isWaystone = /Waystone|경로석/i.test(trimmed);
  if (!isTablet && !isWaystone) return null;

  const kind: 'waystone' | 'tablet' = isTablet ? 'tablet' : 'waystone';
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const rarityRaw = (trimmed.match(/^(?:Rarity|아이템 희귀도):\s*(.+)$/mi)?.[1] ?? '').toLowerCase();
  const rarity: ParsedWaystoneOrTablet['rarity'] =
    rarityRaw.includes('unique') || rarityRaw.includes('고유')
      ? 'Unique'
      : rarityRaw.includes('rare') || rarityRaw.includes('희귀')
        ? 'Rare'
        : rarityRaw.includes('magic') || rarityRaw.includes('마법')
          ? 'Magic'
          : 'Normal';

  const rarityIdx = lines.findIndex((l) => /^(?:Rarity|아이템 희귀도):/i.test(l));
  const sepIdx = lines.findIndex((l, i) => i > rarityIdx && /^-{4,}$/.test(l));
  const headerLines =
    rarityIdx >= 0
      ? lines.slice(rarityIdx + 1, sepIdx > rarityIdx ? sepIdx : Math.min(lines.length, rarityIdx + 3))
      : lines.slice(0, 2);
  const name = headerLines.join(' · ') || (kind === 'tablet' ? 'Precursor Tablet' : 'Waystone');

  const tierMatch =
    trimmed.match(/^(?:Waystone Tier|경로석\s*(?:티어|등급)):\s*(\d+)/mi) ??
    trimmed.match(/Waystone\s*\(Tier\s*(\d+)\)/i) ??
    trimmed.match(/경로석\s*\((\d+)\s*(?:티어|등급)\)/i);
  const tier = tierMatch ? Number(tierMatch[1]) : null;

  const usesMatch =
    trimmed.match(/(\d+)\s+Maps?\s+in\s+Range/i) ??
    trimmed.match(/(\d+)\s+uses?\s+remaining/i) ??
    trimmed.match(/Remaining Uses:\s*(\d+)/i) ??
    trimmed.match(/범위 내 지도\s*(\d+)개/i) ??
    trimmed.match(/남은 사용 횟수:\s*(\d+)/i);
  const remainingUses = usesMatch ? Math.max(1, Number(usesMatch[1])) : kind === 'tablet' ? 6 : null;

  const packSizePct = extractPercent(trimmed, [
    /Monster Pack Size:\s*\+?(\d+)%/i,
    /(\d+)%\s+increased\s+Pack Size/i,
    /몬스터 무리 규모:\s*\+?(\d+)%/i,
    /무리 규모\s*\+?(\d+)%\s*증가/i,
  ]);
  const itemRarityPct = extractPercent(trimmed, [
    /Item Rarity:\s*\+?(\d+)%/i,
    /(\d+)%\s+increased\s+Rarity of Items/i,
    /아이템 희귀도:\s*\+?(\d+)%/i,
    /아이템 희귀도\s*\+?(\d+)%\s*증가/i,
  ]);
  const itemQuantityPct = extractPercent(trimmed, [
    /Item Quantity:\s*\+?(\d+)%/i,
    /(\d+)%\s+increased\s+Quantity of Items/i,
    /아이템 수량:\s*\+?(\d+)%/i,
    /아이템 수량\s*\+?(\d+)%\s*증가/i,
  ]);
  const waystoneDropPct = extractPercent(trimmed, [
    /Waystone Drop Chance:\s*\+?(\d+)%/i,
    /경로석 발견 확률:\s*\+?(\d+)%/i,
  ]);
  const corrupted = /^Corrupted$|^타락$/mi.test(trimmed);

  // Extract explicit mod lines (after metadata sections)
  const sections = trimmed.split(/\r?\n-{4,}\r?\n/);
  const mods = sections
    .slice(1)
    .flatMap((sec) => sec.split(/\r?\n/).map((l) => l.trim()))
    .filter(
      (l) =>
        l.length > 3 &&
        !/^(?:Item Level|아이템 레벨|Waystone Tier|경로석\s*(?:티어|등급)|Monster Pack Size|몬스터 무리 규모|Item Rarity|아이템 희귀도|Item Quantity|아이템 수량|Waystone Drop Chance|경로석 발견 확률|Corrupted|타락|Mirrored|복제됨|Can be used|사용 가능)/i.test(
          l,
        ),
    );

  // Detect strategy tags automatically from tablet/waystone mods
  const strategyTags: string[] = [];
  if (/Breach|균열/i.test(trimmed)) strategyTags.push('균열');
  if (/Delirium|환영/i.test(trimmed)) strategyTags.push('환영');
  if (/Ritual|의식/i.test(trimmed)) strategyTags.push('의식');
  if (/Expedition|탐험/i.test(trimmed)) strategyTags.push('탐험');
  if (/Irradiated|방사능|Map Boss|지도 보스/i.test(trimmed)) strategyTags.push('보스·방사능');
  if (tier && tier >= 15) strategyTags.push(`T${tier}`);

  // Build-specific hazard checking using Phase 1's 150-option catalog + build advisor
  const buildAdvice = buildCtx
    ? adviseRegexForBuild({
        mode: kind === 'waystone' ? 'waystone' : 'tablet',
        state: buildCtx.state,
        report: buildCtx.report,
        preciseOutputs: buildCtx.preciseOutputs,
      })
    : null;
  const buildReasonById = new Map(buildAdvice?.reasons.map((r) => [r.optionId, r.reasonKo]) ?? []);

  const dangerOpts = REGEX_OPTIONS.filter((o) => o.mode === kind && o.kind === 'exclude');
  const hazards: ParsedWaystoneOrTablet['hazards'] = [];
  for (const opt of dangerOpts) {
    const reEn = new RegExp(opt.token, 'i');
    const reKo = new RegExp(opt.tokenKo ?? opt.token, 'i');
    const matchedLine = mods.find((line) => reEn.test(line) || reKo.test(line));
    if (!matchedLine) continue;
    const buildReason = buildReasonById.get(opt.id);
    hazards.push({
      optionId: opt.id,
      labelKo: opt.labelKo,
      severity: opt.severity === 'high' || Boolean(buildReason) ? 'high' : 'medium',
      buildSpecific: Boolean(buildReason),
      reasonKo: buildReason ?? `${opt.labelKo} 위험 옵션이 감지되었습니다.`,
      matchedLine,
    });
  }

  return {
    kind,
    name,
    tier,
    rarity,
    corrupted,
    packSizePct,
    itemRarityPct,
    itemQuantityPct,
    waystoneDropPct,
    remainingUses,
    mods,
    hazards,
    safeForBuild: !hazards.some((h) => h.severity === 'high'),
    strategyTags,
  };
}

/**
 * Converts a parsed Waystone or multi-use Precursor Tablet into a properly amortized `MapRunCost`.
 * E.g. a 30 Ex Breach Tablet with 10 remaining uses contributes 3.00 Ex/map (`quantity: 0.1` or unit `3.00`).
 */
export function buildAmortizedMapCost(
  parsed: ParsedWaystoneOrTablet,
  totalPurchasePriceEx: number,
): MapRunCost {
  const cleanPrice = Number.isFinite(totalPurchasePriceEx) && totalPurchasePriceEx > 0 ? totalPurchasePriceEx : 0;
  const uses = parsed.kind === 'tablet' ? Math.max(1, parsed.remainingUses ?? 1) : 1;
  const perMapEx = Number((cleanPrice / uses).toFixed(2));
  return {
    id: `cost-${parsed.kind}-${Date.now()}`,
    name: parsed.kind === 'tablet' ? `${parsed.name} (${uses}회 분할)` : parsed.name,
    kind: parsed.kind,
    quantity: 1,
    unitPriceEx: perMapEx,
    priceSource: 'manual',
  };
}
