import { useMemo, useRef, useState } from 'react';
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

const WIDTH = 440;
const HEIGHT = 270;
const PAD = { top: 18, right: 18, bottom: 34, left: 48 };
const PLOT_W = WIDTH - PAD.left - PAD.right;
const PLOT_H = HEIGHT - PAD.top - PAD.bottom;

function fmtPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(1)}%`;
}

export function TimelessScatterMap({
  points,
  catalog,
  selectedSeed,
  pickedSeeds,
  onSelectSeed,
  onBoxPickSeeds,
}: TimelessScatterMapProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hovered, setHovered] = useState<TimelessScatterPoint | null>(null);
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
          cx: toSvgX(xVal),
          cy: toSvgY(yVal),
          r: Math.min(8.5, 3.8 + Math.log2(Math.max(1, p.count)) * 1.5),
          isBothPos: xVal >= 0 && yVal >= 0,
        };
      }),
    [points, bounds],
  );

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

  const xTicks = [bounds.minX, 0, bounds.maxX].filter((v, idx, arr) => idx === 0 || Math.abs(v - arr[idx - 1]) > 0.25);
  const yTicks = [bounds.minY, 0, bounds.maxY].filter((v, idx, arr) => idx === 0 || Math.abs(v - arr[idx - 1]) > 0.25);

  return (
    <div className="tl-scatter-wrap">
      <div className="tl-scatter-legend">
        <span><i className="tl-dot tl-dot-both" /> +DPS &amp; +EHP</span>
        <span><i className="tl-dot tl-dot-tradeoff" /> 상쇄/단일</span>
        <span><i className="tl-dot tl-dot-picked" /> 선택됨 ({pickedSeeds.size})</span>
        <span className="tl-scatter-hint">드래그 박스 선택 · Shift+드래그 누적</span>
      </div>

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
        <rect x={PAD.left} y={PAD.top} width={PLOT_W} height={PLOT_H} fill="#0c1017" stroke="#293040" rx={4} />

        {/* Quadrant 1 (+DPS & +EHP) highlight */}
        {originX < PAD.left + PLOT_W && originY > PAD.top && (
          <rect
            x={originX}
            y={PAD.top}
            width={Math.max(0, PAD.left + PLOT_W - originX)}
            height={Math.max(0, originY - PAD.top)}
            fill="rgba(71, 201, 148, 0.08)"
          />
        )}

        {/* Origin axes */}
        <line
          x1={originX}
          y1={PAD.top}
          x2={originX}
          y2={PAD.top + PLOT_H}
          stroke="rgba(212, 168, 83, 0.35)"
          strokeDasharray="4 4"
        />
        <line
          x1={PAD.left}
          y1={originY}
          x2={PAD.left + PLOT_W}
          y2={originY}
          stroke="rgba(212, 168, 83, 0.35)"
          strokeDasharray="4 4"
        />

        {/* Axis labels */}
        {xTicks.map((v, idx) => (
          <text key={`x-${idx}`} x={toSvgX(v)} y={HEIGHT - 16} textAnchor="middle" fill="#98a6bf" fontSize={10}>
            {v === 0 ? '0%' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`}
          </text>
        ))}
        {yTicks.map((v, idx) => (
          <text key={`y-${idx}`} x={PAD.left - 6} y={toSvgY(v) + 3} textAnchor="end" fill="#98a6bf" fontSize={10}>
            {v === 0 ? '0%' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`}
          </text>
        ))}
        <text x={PAD.left + PLOT_W / 2} y={HEIGHT - 3} textAnchor="middle" fill="#cfd8e8" fontSize={10.5}>
          예상 EHP 변화 (%)
        </text>
        <text
          x={12}
          y={PAD.top + PLOT_H / 2}
          textAnchor="middle"
          fill="#cfd8e8"
          fontSize={10.5}
          transform={`rotate(-90 12 ${PAD.top + PLOT_H / 2})`}
        >
          예상 DPS 변화 (%)
        </text>

        {/* Origin marker ("현재 빌드") */}
        <circle cx={originX} cy={originY} r={3.5} fill="#d4a853" stroke="#0c1017" strokeWidth={1.2} />

        {/* Seed points */}
        {projected.map(({ point, cx, cy, r, isBothPos }) => {
          const isSelected = selectedSeed === point.seed;
          const isPicked = pickedSeeds.has(point.seed);
          const fill = isPicked ? '#38bdf8' : isBothPos ? '#47c994' : '#d4a853';
          return (
            <circle
              key={point.signature}
              data-testid={`scatter-seed-${point.seed}`}
              cx={cx}
              cy={cy}
              r={isSelected ? r + 2 : r}
              fill={fill}
              fillOpacity={isSelected || isPicked ? 0.95 : 0.72}
              stroke={isSelected ? '#f5f2ec' : isPicked ? '#bae6fd' : '#0c1017'}
              strokeWidth={isSelected ? 2 : 1}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHovered(point)}
              onMouseLeave={() => setHovered((cur) => (cur?.seed === point.seed ? null : cur))}
              onClick={(e) => {
                e.stopPropagation();
                onSelectSeed(point.seed);
              }}
            />
          );
        })}

        {/* Active box selection overlay */}
        {dragBox && (
          <rect
            x={Math.min(dragBox.startX, dragBox.curX)}
            y={Math.min(dragBox.startY, dragBox.curY)}
            width={Math.abs(dragBox.curX - dragBox.startX)}
            height={Math.abs(dragBox.curY - dragBox.startY)}
            fill="rgba(56, 189, 248, 0.16)"
            stroke="#38bdf8"
            strokeDasharray="3 3"
          />
        )}
      </svg>

      {hovered && (
        <div className="tl-scatter-tooltip">
          <div className="tl-scatter-tooltip-head">
            <strong className="num">시드 #{hovered.seed}</strong>
            {hovered.count > 1 && <span className="tag tag-quiet">동등 {hovered.count}개</span>}
          </div>
          <div className="num" style={{ fontSize: 11.5 }}>
            DPS <strong style={{ color: hovered.dpsDelta >= 0 ? 'var(--jade)' : 'var(--crimson)' }}>{fmtPct(hovered.dpsPct)}</strong>
            {' · '}
            EHP <strong style={{ color: hovered.ehpDelta >= 0 ? 'var(--jade)' : 'var(--crimson)' }}>{fmtPct(hovered.ehpPct)}</strong>
          </div>
          {hovered.topLegionIds.length > 0 && (
            <div className="tl-scatter-tooltip-mods">
              {hovered.topLegionIds.map((lid) => {
                const n = findTimelessNotableById(catalog, lid);
                return (
                  <span key={lid} className="meta-chip">
                    {n?.nameKo ?? lid}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
