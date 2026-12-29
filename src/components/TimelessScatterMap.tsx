import { useId, useMemo, useRef, useState } from 'react';
import { findTimelessNotableById } from '../engine/timelessCatalog';
import type { TimelessCatalog, TimelessScatterPoint } from '../types/timeless';

export interface TimelessScatterMapProps {
  points: readonly TimelessScatterPoint[];
  catalog: TimelessCatalog;
  selectedSeed: number | null;
  pickedSeeds: ReadonlySet<number>;
  onSelectSeed: (seed: number) => void;
  onBoxPickSeeds: (seeds: number[], additive: boolean) => void;
}

const WIDTH = 480;
const HEIGHT = 286;
const PAD = { top: 20, right: 20, bottom: 38, left: 52 };
const PLOT_W = WIDTH - PAD.left - PAD.right;
const PLOT_H = HEIGHT - PAD.top - PAD.bottom;

function fmtPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  if (Math.abs(v) < 0.05) return '0.0%';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(1)}%`;
}

function deltaColor(v: number, pct?: number | null): string {
  if (pct !== undefined && (pct === null || !Number.isFinite(pct) || Math.abs(pct) < 0.05)) {
    return 'var(--text-muted)';
  }
  if (v > 0.001) return 'var(--jade)';
  if (v < -0.001) return 'var(--crimson)';
  return 'var(--text-muted)';
}

function buildNiceTicks(min: number, max: number, targetCount = 4): number[] {
  const span = Math.max(0.5, max - min);
  const rawStep = span / targetCount;
  const pow10 = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / pow10;
  const niceNorm = norm <= 1.2 ? 1 : norm <= 2.5 ? 2 : norm <= 5.5 ? 5 : 10;
  const step = niceNorm * pow10;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 1e-6; v += step) {
    const clean = Math.abs(v) < 1e-6 ? 0 : Math.round(v * 100) / 100;
    ticks.push(clean);
    if (ticks.length > 8) break;
  }
  if (min <= 0 && max >= 0 && !ticks.some((t) => Math.abs(t) < 1e-6)) {
    ticks.push(0);
    ticks.sort((a, b) => a - b);
  }
  return ticks;
}

export function TimelessScatterMap({
  points,
  catalog,
  selectedSeed,
  pickedSeeds,
  onSelectSeed,
  onBoxPickSeeds,
}: TimelessScatterMapProps) {
  const uid = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hovered, setHovered] = useState<{ point: TimelessScatterPoint; cx: number; cy: number } | null>(null);
  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    additive: boolean;
  } | null>(null);

  const bounds = useMemo(() => {
    let minX = -2;
    let maxX = 5;
    let minY = -2;
    let maxY = 5;
    for (const p of points) {
      const x = p.ehpPct ?? p.ehpDelta;
      const y = p.dpsPct ?? p.dpsDelta;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    return {
      minX: minX - spanX * 0.08,
      maxX: maxX + spanX * 0.08,
      minY: minY - spanY * 0.08,
      maxY: maxY + spanY * 0.08,
    };
  }, [points]);

  const toSvgX = (val: number) =>
    PAD.left + ((val - bounds.minX) / Math.max(1e-6, bounds.maxX - bounds.minX)) * PLOT_W;
  const toSvgY = (val: number) =>
    PAD.top + PLOT_H - ((val - bounds.minY) / Math.max(1e-6, bounds.maxY - bounds.minY)) * PLOT_H;

  const originX = Math.min(PAD.left + PLOT_W, Math.max(PAD.left, toSvgX(0)));
  const originY = Math.min(PAD.top + PLOT_H, Math.max(PAD.top, toSvgY(0)));

  const projected = useMemo(
    () =>
      points.map((p) => {
        const xVal = p.ehpPct ?? p.ehpDelta;
        const yVal = p.dpsPct ?? p.dpsDelta;
        return {
          point: p,
          xVal,
          yVal,
          cx: toSvgX(xVal),
          cy: toSvgY(yVal),
          r: Math.min(8.2, 3.6 + Math.log2(Math.max(1, p.count)) * 1.45),
          isBothPos: xVal >= 0 && yVal >= 0,
        };
      }),
    [points, bounds],
  );

  // Pareto-optimal frontier connecting non-dominated (higher DPS & EHP) seeds
  const paretoPath = useMemo(() => {
    if (projected.length < 2) return '';
    const sorted = [...projected].sort((a, b) => b.xVal - a.xVal || b.yVal - a.yVal);
    const frontier: Array<{ cx: number; cy: number }> = [];
    let bestY = -Infinity;
    for (const item of sorted) {
      if (item.yVal > bestY + 1e-6) {
        bestY = item.yVal;
        frontier.push({ cx: item.cx, cy: item.cy });
      }
    }
    if (frontier.length < 2) return '';
    frontier.reverse();
    return frontier.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.cx.toFixed(1)},${pt.cy.toFixed(1)}`).join(' ');
  }, [projected]);

  const dragHitCount = useMemo(() => {
    if (!dragBox) return 0;
    const x1 = Math.min(dragBox.startX, dragBox.curX);
    const x2 = Math.max(dragBox.startX, dragBox.curX);
    const y1 = Math.min(dragBox.startY, dragBox.curY);
    const y2 = Math.max(dragBox.startY, dragBox.curY);
    if (x2 - x1 < 6 || y2 - y1 < 6) return 0;
    let count = 0;
    for (const item of projected) {
      if (item.cx >= x1 && item.cx <= x2 && item.cy >= y1 && item.cy <= y2) count += 1;
    }
    return count;
  }, [dragBox, projected]);

  const clientToSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: ((clientX - rect.left) / rect.width) * WIDTH,
      y: ((clientY - rect.top) / rect.height) * HEIGHT,
    };
  };

  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const { x, y } = clientToSvgCoords(e.clientX, e.clientY);
    if (x < PAD.left || x > PAD.left + PLOT_W || y < PAD.top || y > PAD.top + PLOT_H) return;
    setDragBox({ startX: x, startY: y, curX: x, curY: y, additive: e.shiftKey });
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!dragBox) return;
    const { x, y } = clientToSvgCoords(e.clientX, e.clientY);
    setDragBox((prev) => (prev ? { ...prev, curX: x, curY: y } : null));
  };

  const finishDrag = () => {
    if (!dragBox) return;
    const x1 = Math.min(dragBox.startX, dragBox.curX);
    const x2 = Math.max(dragBox.startX, dragBox.curX);
    const y1 = Math.min(dragBox.startY, dragBox.curY);
    const y2 = Math.max(dragBox.startY, dragBox.curY);
    if (x2 - x1 >= 6 && y2 - y1 >= 6) {
      const hitSeeds: number[] = [];
      for (const item of projected) {
        if (item.cx >= x1 && item.cx <= x2 && item.cy >= y1 && item.cy <= y2) {
          hitSeeds.push(item.point.seed);
        }
      }
      if (hitSeeds.length > 0) {
        onBoxPickSeeds(hitSeeds, dragBox.additive);
      }
    }
    setDragBox(null);
  };

  const xTicks = useMemo(() => buildNiceTicks(bounds.minX, bounds.maxX, 4), [bounds.minX, bounds.maxX]);
  const yTicks = useMemo(() => buildNiceTicks(bounds.minY, bounds.maxY, 4), [bounds.minY, bounds.maxY]);
  const q1GradId = `tl-q1-${uid}`;

  // Place tooltip on the opposite horizontal side of the hovered seed so it never obscures optimal Q1 dots
  const tooltipOnLeft = hovered !== null && hovered.cx > PAD.left + PLOT_W * 0.52;

  return (
    <div className="tl-scatter-wrap">
      <div className="tl-scatter-legend">
        <span className="tl-scatter-legend-item">
          <i className="tl-dot tl-dot-both" /> +DPS &amp; +EHP
        </span>
        <span className="tl-scatter-legend-item">
          <i className="tl-dot tl-dot-tradeoff" /> 상쇄/단일
        </span>
        <span className="tl-scatter-legend-item">
          <i className="tl-dot tl-dot-picked" /> 선택됨 ({pickedSeeds.size})
        </span>
        <span className="tl-scatter-hint">드래그 박스 선택 · Shift+드래그 누적</span>
      </div>

      <div className="tl-scatter-frame">
        <svg
          ref={svgRef}
          className="tl-scatter-svg"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          role="img"
          aria-label="군단주얼 시드 DPS 대 EHP 2D 산점도"
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={finishDrag}
          onMouseLeave={finishDrag}
        >
          <defs>
            <linearGradient id={q1GradId} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#58db96" stopOpacity="0.03" />
              <stop offset="100%" stopColor="#58db96" stopOpacity="0.14" />
            </linearGradient>
          </defs>

          <rect
            x={PAD.left}
            y={PAD.top}
            width={PLOT_W}
            height={PLOT_H}
            fill="#090c12"
            stroke="rgba(148, 163, 184, 0.16)"
            rx={6}
          />

          {/* Quadrant 1 (+DPS & +EHP) optimal zone highlight */}
          {originX < PAD.left + PLOT_W && originY > PAD.top && (
            <>
              <rect
                x={originX}
                y={PAD.top}
                width={Math.max(0, PAD.left + PLOT_W - originX)}
                height={Math.max(0, originY - PAD.top)}
                fill={`url(#${q1GradId})`}
              />
              {PAD.left + PLOT_W - originX > 88 && originY - PAD.top > 24 && (
                <text
                  x={PAD.left + PLOT_W - 8}
                  y={PAD.top + 14}
                  textAnchor="end"
                  fill="rgba(88, 219, 150, 0.56)"
                  fontSize={9.5}
                  fontWeight={600}
                >
                  최적 구간 (+DPS · +EHP)
                </text>
              )}
            </>
          )}

          {/* Subtle background gridlines */}
          {xTicks.map((v, idx) => {
            const x = toSvgX(v);
            if (Math.abs(v) < 1e-6) return null;
            return (
              <line
                key={`gx-${idx}`}
                x1={x}
                y1={PAD.top}
                x2={x}
                y2={PAD.top + PLOT_H}
                stroke="rgba(148, 163, 184, 0.08)"
                strokeWidth={1}
              />
            );
          })}
          {yTicks.map((v, idx) => {
            const y = toSvgY(v);
            if (Math.abs(v) < 1e-6) return null;
            return (
              <line
                key={`gy-${idx}`}
                x1={PAD.left}
                y1={y}
                x2={PAD.left + PLOT_W}
                y2={y}
                stroke="rgba(148, 163, 184, 0.08)"
                strokeWidth={1}
              />
            );
          })}

          {/* Origin axes */}
          <line
            x1={originX}
            y1={PAD.top}
            x2={originX}
            y2={PAD.top + PLOT_H}
            stroke="rgba(239, 191, 101, 0.36)"
            strokeDasharray="3 4"
          />
          <line
            x1={PAD.left}
            y1={originY}
            x2={PAD.left + PLOT_W}
            y2={originY}
            stroke="rgba(239, 191, 101, 0.36)"
            strokeDasharray="3 4"
          />

          {/* Pareto optimal efficiency frontier */}
          {paretoPath && (
            <path
              d={paretoPath}
              fill="none"
              stroke="rgba(88, 219, 150, 0.42)"
              strokeWidth={1.3}
              strokeDasharray="4 3"
              pointerEvents="none"
            />
          )}

          {/* Axis ticks & labels */}
          {xTicks.map((v, idx) => (
            <text
              key={`x-${idx}`}
              x={toSvgX(v)}
              y={HEIGHT - 19}
              textAnchor="middle"
              fill={v === 0 ? '#efbf65' : '#7f8da6'}
              fontSize={9.8}
              fontWeight={v === 0 ? 600 : 400}
            >
              {v === 0 ? '0%' : `${v > 0 ? '+' : ''}${Number.isInteger(v) ? v : v.toFixed(1)}%`}
            </text>
          ))}
          {yTicks.map((v, idx) => (
            <text
              key={`y-${idx}`}
              x={PAD.left - 8}
              y={toSvgY(v) + 3.5}
              textAnchor="end"
              fill={v === 0 ? '#efbf65' : '#7f8da6'}
              fontSize={9.8}
              fontWeight={v === 0 ? 600 : 400}
            >
              {v === 0 ? '0%' : `${v > 0 ? '+' : ''}${Number.isInteger(v) ? v : v.toFixed(1)}%`}
            </text>
          ))}
          <text x={PAD.left + PLOT_W / 2} y={HEIGHT - 4} textAnchor="middle" fill="#a8b4c9" fontSize={10.5} fontWeight={500}>
            예상 EHP 변화 (%)
          </text>
          <text
            x={14}
            y={PAD.top + PLOT_H / 2}
            textAnchor="middle"
            fill="#a8b4c9"
            fontSize={10.5}
            fontWeight={500}
            transform={`rotate(-90 14 ${PAD.top + PLOT_H / 2})`}
          >
            예상 DPS 변화 (%)
          </text>

          {/* Origin marker ("현재 빌드") */}
          <circle cx={originX} cy={originY} r={5.5} fill="rgba(239, 191, 101, 0.2)" />
          <circle cx={originX} cy={originY} r={2.8} fill="#efbf65" stroke="#090c12" strokeWidth={1.1} />

          {/* Seed points */}
          {projected.map(({ point, cx, cy, r, isBothPos }) => {
            const isSelected = selectedSeed === point.seed;
            const isPicked = pickedSeeds.has(point.seed);
            const isHov = hovered?.point.seed === point.seed;
            const fill = isPicked ? '#549bff' : isBothPos ? '#58db96' : '#efbf65';
            return (
              <g key={point.signature}>
                {(isSelected || isHov) && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r + 5.5}
                    fill={isPicked ? 'rgba(84, 155, 255, 0.2)' : isBothPos ? 'rgba(88, 219, 150, 0.22)' : 'rgba(239, 191, 101, 0.22)'}
                    pointerEvents="none"
                  />
                )}
                <circle
                  data-testid={`scatter-seed-${point.seed}`}
                  cx={cx}
                  cy={cy}
                  r={isSelected ? r + 1.8 : isHov ? r + 1.2 : r}
                  fill={fill}
                  fillOpacity={isSelected || isPicked || isHov ? 0.96 : 0.76}
                  stroke={isSelected ? '#ffffff' : isPicked ? '#cfe2ff' : '#090c12'}
                  strokeWidth={isSelected ? 2 : 1.1}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHovered({ point, cx, cy })}
                  onMouseLeave={() => setHovered((cur) => (cur?.point.seed === point.seed ? null : cur))}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSeed(point.seed);
                  }}
                />
              </g>
            );
          })}

          {/* Active box selection overlay */}
          {dragBox && (
            <g pointerEvents="none">
              <rect
                x={Math.min(dragBox.startX, dragBox.curX)}
                y={Math.min(dragBox.startY, dragBox.curY)}
                width={Math.abs(dragBox.curX - dragBox.startX)}
                height={Math.abs(dragBox.curY - dragBox.startY)}
                fill="rgba(84, 155, 255, 0.16)"
                stroke="#549bff"
                strokeWidth={1.2}
                strokeDasharray="3 3"
                rx={2}
              />
              {dragHitCount > 0 && (
                <text
                  x={Math.min(dragBox.startX, dragBox.curX) + 5}
                  y={Math.min(dragBox.startY, dragBox.curY) - 5}
                  fill="#cfe2ff"
                  fontSize={10}
                  fontWeight={600}
                >
                  {dragHitCount}개 선택
                </text>
              )}
            </g>
          )}
        </svg>

        {hovered && (
          <div className={`tl-scatter-tooltip ${tooltipOnLeft ? 'left' : 'right'}`}>
            <div className="tl-scatter-tooltip-head">
              <strong className="num" style={{ color: '#f5f2ec' }}>시드 #{hovered.point.seed}</strong>
              {hovered.point.count > 1 && <span className="tl-micro-pill">동등 {hovered.point.count}개</span>}
            </div>
            <div className="tl-scatter-tooltip-metrics num">
              <span>
                DPS{' '}
                <strong style={{ color: deltaColor(hovered.point.dpsDelta, hovered.point.dpsPct) }}>
                  {fmtPct(hovered.point.dpsPct)}
                </strong>
              </span>
              <span className="tl-sep-dot">·</span>
              <span>
                EHP{' '}
                <strong style={{ color: deltaColor(hovered.point.ehpDelta, hovered.point.ehpPct) }}>
                  {fmtPct(hovered.point.ehpPct)}
                </strong>
              </span>
            </div>
            {hovered.point.topLegionIds.length > 0 && (
              <div className="tl-scatter-tooltip-mods">
                {hovered.point.topLegionIds.map((lid) => {
                  const n = findTimelessNotableById(catalog, lid);
                  return (
                    <span key={lid} className="tl-micro-chip">
                      {n?.nameKo ?? lid}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
