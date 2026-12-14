import { useMemo } from 'react';
import type { MarketHistoryPoint } from '../services/marketHistory';

interface MarketHistoryChartProps {
  series: readonly MarketHistoryPoint[];
  /** Gap threshold in hours above which the chart draws a dashed non-interpolated gap indicator. */
  gapThresholdHours?: number;
}

export interface ChartSegmentSummary {
  solidSegments: string[];
  gapSegments: string[];
  ma7Path: string;
  minPrice: number;
  maxPrice: number;
  gapCount: number;
}

export function buildMarketChartGeometry(
  series: readonly MarketHistoryPoint[],
  width = 520,
  height = 140,
  gapThresholdHours = 18,
): ChartSegmentSummary | null {
  if (series.length < 2) return null;
  const padX = 16;
  const padY = 14;
  const times = series.map((p) => Date.parse(p.observedAt));
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  const tSpan = Math.max(1, maxT - minT);

  const prices = series.map((p) => p.priceEx);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const pSpan = Math.max(1e-6, maxPrice - minPrice);

  const xOf = (t: number) => padX + ((t - minT) / tSpan) * (width - padX * 2);
  const yOf = (price: number) => height - padY - ((price - minPrice) / pSpan) * (height - padY * 2);

  const gapMs = gapThresholdHours * 3_600_000;
  const solidSegments: string[] = [];
  const gapSegments: string[] = [];
  let currentSolid: string[] = [];

  for (let i = 0; i < series.length; i += 1) {
    const x = xOf(times[i]).toFixed(1);
    const y = yOf(prices[i]).toFixed(1);
    if (i === 0) {
      currentSolid.push(`M${x},${y}`);
      continue;
    }
    const dt = times[i] - times[i - 1];
    if (dt > gapMs) {
      if (currentSolid.length >= 2) solidSegments.push(currentSolid.join(' '));
      const px = xOf(times[i - 1]).toFixed(1);
      const py = yOf(prices[i - 1]).toFixed(1);
      gapSegments.push(`M${px},${py} L${x},${y}`);
      currentSolid = [`M${x},${y}`];
    } else {
      currentSolid.push(`L${x},${y}`);
    }
  }
  if (currentSolid.length >= 2) solidSegments.push(currentSolid.join(' '));

  // 7-point moving average (computed strictly over observed points)
  const maPts: string[] = [];
  for (let i = 0; i < series.length; i += 1) {
    const start = Math.max(0, i - 6);
    let sum = 0;
    for (let j = start; j <= i; j += 1) sum += prices[j];
    const ma = sum / (i - start + 1);
    maPts.push(`${i === 0 ? 'M' : 'L'}${xOf(times[i]).toFixed(1)},${yOf(ma).toFixed(1)}`);
  }

  return {
    solidSegments,
    gapSegments,
    ma7Path: maPts.join(' '),
    minPrice,
    maxPrice,
    gapCount: gapSegments.length,
  };
}

export function MarketHistoryChart({ series, gapThresholdHours = 18 }: MarketHistoryChartProps) {
  const geom = useMemo(
    () => buildMarketChartGeometry(series, 520, 140, gapThresholdHours),
    [series, gapThresholdHours],
  );

  if (!geom) {
    return (
      <div className="panel-hint" style={{ fontSize: 12 }}>
        2개 이상의 관측 시점이 쌓이면 가격 추이·MA7·미관측 구간(점선) 차트가 표시됩니다.
      </div>
    );
  }

  return (
    <div className="sub-card" style={{ padding: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, marginBottom: 4, flexWrap: 'wrap', gap: 6 }}>
        <span>
          <strong>시세 추이 SVG 차트</strong> · 실선: 관측가 · 파란선: MA7 · 점선: 미관측 공백(보간 없음)
        </span>
        <span className="mono panel-hint">
          최저 {geom.minPrice.toLocaleString('ko-KR', { maximumFractionDigits: 2 })} Ex ~ 최고 {geom.maxPrice.toLocaleString('ko-KR', { maximumFractionDigits: 2 })} Ex
          {geom.gapCount > 0 ? ` · 미관측 공백 ${geom.gapCount}구간` : ''}
        </span>
      </div>
      <svg viewBox="0 0 520 140" style={{ width: '100%', height: 140, display: 'block' }} role="img" aria-label="가격 이력 추이 차트">
        <path d={geom.ma7Path} fill="none" stroke="rgba(56, 189, 248, 0.7)" strokeWidth="1.5" />
        {geom.gapSegments.map((d, idx) => (
          <path key={`g-${idx}`} d={d} fill="none" stroke="rgba(148, 163, 184, 0.45)" strokeWidth="1.4" strokeDasharray="4 4" />
        ))}
        {geom.solidSegments.map((d, idx) => (
          <path key={`s-${idx}`} d={d} fill="none" stroke="#eab308" strokeWidth="2.2" />
        ))}
      </svg>
    </div>
  );
}
