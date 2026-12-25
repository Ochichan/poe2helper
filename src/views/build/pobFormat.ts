import type { PobOutputMap, PobOutputs, PobScalar } from '../../types/pobPrecise';

export function offenceOutput(
  outputs: Pick<PobOutputs, 'player' | 'minion' | 'mainSkill'> | null | undefined,
): PobOutputMap | null {
  if (!outputs) return null;
  return outputs.mainSkill?.isMinion && outputs.minion ? outputs.minion : outputs.player;
}

export function pobNum(map: PobOutputMap | null | undefined, key: string): number | null {
  const v: PobScalar | undefined = map?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Whole numbers with separators. Values under 100 keep one decimal so small rates stay readable. */
export function fmtInt(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 100 || Number.isInteger(v)) return Math.round(v).toLocaleString('ko-KR');
  return v.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
}

/** Large damage numbers shortened to 만 and 억, the units Korean players read. */
export function fmtCompact(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1e8) return `${(v / 1e8).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}억`;
  if (abs >= 1e6) return `${(v / 1e4).toLocaleString('ko-KR', { maximumFractionDigits: 0 })}만`;
  if (abs >= 1e5) return `${(v / 1e4).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}만`;
  return fmtInt(v);
}

export function fmtPct(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toLocaleString('ko-KR', { maximumFractionDigits: digits })}%`;
}

export function fmtSigned(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return '—';
  const text = Math.abs(v).toLocaleString('ko-KR', { maximumFractionDigits: digits });
  if (v > 0) return `+${text}`;
  if (v < 0) return `−${text}`;
  return '0';
}

/** The headline damage figure, in the order Path of Building 2 itself prefers. */
export function headlineDps(
  player: PobOutputMap | null | undefined,
  minion: PobOutputMap | null | undefined,
): { value: number | null; labelKo: string; stat?: string } {
  const full = pobNum(player, 'FullDPS');
  if (full && full > 0) return { value: full, labelKo: 'Full DPS', stat: 'FullDPS' };
  const minionDps = pobNum(minion, 'CombinedDPS') ?? pobNum(minion, 'TotalDPS');
  if (minionDps && minionDps > 0) return { value: minionDps, labelKo: '소환수 DPS' };
  const combined = pobNum(player, 'CombinedDPS');
  if (combined && combined > 0) return { value: combined, labelKo: 'DPS', stat: 'CombinedDPS' };
  return { value: pobNum(player, 'TotalDPS'), labelKo: 'DPS', stat: 'TotalDPS' };
}
