import type { MapRunRecord, MarketRatesPayload } from '../types/poe2';
import type { MapRunLoot } from '../types/poe2';

export interface MapRunProfit {
  costEx: number;
  estimatedGrossEx: number;
  currentGrossEx: number;
  realizedGrossEx: number;
  estimatedNetEx: number;
  currentNetEx: number;
  realizedNetEx: number;
  estimatedPerHourEx: number | null;
  currentPerHourEx: number | null;
  unpricedCount: number;
}

const rounded = (value: number) => Math.round(value * 100) / 100;

export function calculateMapRunProfit(run: MapRunRecord): MapRunProfit {
  const costEx = (run.costs ?? []).reduce(
    (sum, item) => sum + Math.max(0, item.quantity) * Math.max(0, item.unitPriceEx),
    0,
  );
  let estimatedGrossEx = 0;
  let currentGrossEx = 0;
  let realizedGrossEx = 0;
  let unpricedCount = 0;
  for (const item of run.loot ?? []) {
    const quantity = Math.max(0, item.quantity);
    if (item.soldTotalEx !== null) {
      const sold = Math.max(0, item.soldTotalEx);
      estimatedGrossEx += sold;
      currentGrossEx += sold;
      realizedGrossEx += sold;
      continue;
    }
    if (item.snapshotUnitPriceEx === null) unpricedCount += 1;
    else estimatedGrossEx += quantity * Math.max(0, item.snapshotUnitPriceEx);
    const currentUnit = item.currentUnitPriceEx ?? item.snapshotUnitPriceEx;
    if (currentUnit !== null) currentGrossEx += quantity * Math.max(0, currentUnit);
  }
  const cycleSec = Math.max(0, run.durationSec) + Math.max(0, run.hideoutBeforeSec);
  const estimatedNetEx = estimatedGrossEx - costEx;
  const currentNetEx = currentGrossEx - costEx;
  return {
    costEx: rounded(costEx),
    estimatedGrossEx: rounded(estimatedGrossEx),
    currentGrossEx: rounded(currentGrossEx),
    realizedGrossEx: rounded(realizedGrossEx),
    estimatedNetEx: rounded(estimatedNetEx),
    currentNetEx: rounded(currentNetEx),
    realizedNetEx: rounded(realizedGrossEx - costEx),
    estimatedPerHourEx: cycleSec > 0 ? rounded(estimatedNetEx * 3600 / cycleSec) : null,
    currentPerHourEx: cycleSec > 0 ? rounded(currentNetEx * 3600 / cycleSec) : null,
    unpricedCount,
  };
}

export function snapshotMarketPrice(
  rates: MarketRatesPayload,
  itemId: string,
): { unitPriceEx: number; updatedAt: string } | null {
  const item = rates.items.find(entry => entry.id === itemId);
  if (!item || !Number.isFinite(item.priceEx)) return null;
  return { unitPriceEx: item.priceEx, updatedAt: rates.updatedAt };
}

/** Parses user-pasted CSV/TSV rows: name, quantity, snapshot unit Ex, optional sold total Ex. */
export function parseLootBulkText(raw: string): { items: MapRunLoot[]; errors: string[] } {
  const items: MapRunLoot[] = [];
  const errors: string[] = [];
  raw.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const parts = line.includes('\t') ? line.split('\t') : line.split(',');
    const [nameRaw, quantityRaw = '1', snapshotRaw = '', soldRaw = ''] = parts.map(value => value.trim());
    const quantity = Number(quantityRaw);
    const snapshot = snapshotRaw === '' ? null : Number(snapshotRaw);
    const sold = soldRaw === '' ? null : Number(soldRaw);
    if (!nameRaw || !Number.isFinite(quantity) || quantity <= 0 || (snapshot !== null && (!Number.isFinite(snapshot) || snapshot < 0)) || (sold !== null && (!Number.isFinite(sold) || sold < 0))) {
      errors.push(`${index + 1}행: 이름, 양수 수량, 0 이상 가격을 확인하세요.`);
      return;
    }
    items.push({
      id: crypto.randomUUID(), name: nameRaw, quantity,
      snapshotUnitPriceEx: snapshot, currentUnitPriceEx: snapshot, soldTotalEx: sold,
    });
  });
  return { items, errors };
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function exportMapRunsCsv(runs: readonly MapRunRecord[]): string {
  const header = [
    '회차 ID', '지도', '티어', '리그', '시작 시각', '사냥 시간 (초)', '준비 시간 (초)', '사망',
    '투자비 (Ex)', '평가 순이익 (Ex)', '실현 순이익 (Ex)', '시간당 평가 순이익 (Ex)', '미평가 전리품', '현재가 순이익 (Ex)',
  ];
  const rows = runs.map(run => {
    const profit = calculateMapRunProfit(run);
    return [
      run.id, run.zone, run.tier, run.league ?? '', run.startedAt, run.durationSec, run.hideoutBeforeSec,
      run.deaths, profit.costEx, profit.estimatedNetEx, profit.realizedNetEx,
      profit.estimatedPerHourEx ?? '', profit.unpricedCount, profit.currentNetEx,
    ].map(csvCell).join(',');
  });
  return `\uFEFF${[header.map(csvCell).join(','), ...rows].join('\n')}`;
}

export function exportMapRunsJson(runs: readonly MapRunRecord[]): string {
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), runs }, null, 2);
}
