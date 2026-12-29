import { useId, useMemo, useState } from 'react';
import { findTimelessNotableById } from '../engine/timelessCatalog';
import type { Pob2TreeData, Pob2TreeNode } from '../types/pob2';
import type {
  TimelessCatalog,
  TimelessFamily,
  TimelessLeader,
  TimelessNodeImpact,
  TimelessSocketCatalog,
} from '../types/timeless';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';

export interface TimelessRadiusPreviewProps {
  tree: Pob2TreeData;
  catalog: TimelessCatalog;
  socket: TimelessSocketCatalog;
  family: TimelessFamily;
  leader: TimelessLeader | null;
  allocatedNodeIds: ReadonlySet<string>;
  countedNotableIds: ReadonlySet<string>;
  countedSmallIds: ReadonlySet<string>;
  conqueredNotables: Readonly<Record<string, string>>;
  nodeImpacts?: readonly TimelessNodeImpact[];
  onToggleNotable: (nodeId: string) => void;
  onToggleSmall: (nodeId: string) => void;
  onApplyPreset: (preset: 'allocated' | 'all' | 'clear') => void;
  /** Optional callback when clicking a notable in manual inspection mode to focus its editor row. */
  onFocusNotableEditor?: (nodeId: string) => void;
}

const VIEW_SIZE = 320;
const HALF = VIEW_SIZE / 2;
const MARGIN = 22;

function fmtDelta(v: number): string {
  if (Math.abs(v) < 0.5) return '0';
  const sign = v > 0 ? '+' : '';
  return `${sign}${Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v)}`;
}

function deltaToneColor(v: number): string {
  if (Math.abs(v) < 0.5) return 'var(--text-muted)';
  if (v > 0) return 'var(--jade)';
  return 'var(--crimson)';
}

function octagonPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    const ang = (i * Math.PI) / 4 + Math.PI / 8;
    pts.push(`${(cx + Math.cos(ang) * r).toFixed(1)},${(cy + Math.sin(ang) * r).toFixed(1)}`);
  }
  return pts.join(' ');
}

/** BFS shortest point distance in tree graph from any allocated node to each in-radius notable. */
function computePointDistances(
  tree: Pob2TreeData,
  allocated: ReadonlySet<string>,
  targets: readonly string[],
): Map<string, number> {
  const dist = new Map<string, number>();
  const targetSet = new Set(targets);
  let remaining = targetSet.size;
  const queue: string[] = [];
  for (const id of allocated) {
    dist.set(id, 0);
    queue.push(id);
    if (targetSet.has(id)) remaining -= 1;
  }
  let head = 0;
  while (head < queue.length && remaining > 0) {
    const cur = queue[head++];
    const d = dist.get(cur) ?? 0;
    if (d >= 25) continue;
    const node = tree.nodes[cur];
    if (!node) continue;
    for (const nextId of node.adj) {
      if (dist.has(nextId)) continue;
      dist.set(nextId, d + 1);
      if (targetSet.has(nextId)) remaining -= 1;
      queue.push(nextId);
    }
  }
  return dist;
}

export function TimelessRadiusPreview({
  tree,
  catalog,
  socket,
  family,
  leader,
  allocatedNodeIds,
  countedNotableIds,
  countedSmallIds,
  conqueredNotables,
  nodeImpacts = [],
  onToggleNotable,
  onToggleSmall,
  onApplyPreset,
  onFocusNotableEditor,
}: TimelessRadiusPreviewProps) {
  const uid = useId().replace(/:/g, '');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [listMode, setListMode] = useState(false);

  const socketNode = tree.nodes[socket.socketId];
  const radius = catalog.provenance.veryLargeEffectiveRadius;
  const scale = (HALF - MARGIN) / Math.max(1, radius);
  const isHeroic = family === 'heroic';

  const impactByNode = useMemo(() => {
    const map = new Map<string, TimelessNodeImpact>();
    for (const imp of nodeImpacts) map.set(imp.nodeId, imp);
    return map;
  }, [nodeImpacts]);

  const leaderObj = useMemo(
    () => (leader ? catalog.families[family].leaders.find((l) => l.nameEn === leader) ?? null : null),
    [catalog, family, leader],
  );

  const allInRadiusIds = useMemo(
    () => [
      ...socket.notableIds,
      ...socket.keystoneIds,
      ...socket.smallIds,
      ...socket.attributeSmallIds,
    ],
    [socket],
  );

  const smallSet = useMemo(() => new Set(socket.smallIds), [socket]);
  const attrSmallSet = useMemo(() => new Set(socket.attributeSmallIds), [socket]);
  const notableSet = useMemo(() => new Set(socket.notableIds), [socket]);
  const keystoneSet = useMemo(() => new Set(socket.keystoneIds), [socket]);

  const distances = useMemo(
    () => (listMode ? computePointDistances(tree, allocatedNodeIds, socket.notableIds) : new Map<string, number>()),
    [listMode, tree, allocatedNodeIds, socket.notableIds],
  );

  const project = (node: Pob2TreeNode) => {
    if (!socketNode) return { x: HALF, y: HALF };
    return {
      x: HALF + (node.x - socketNode.x) * scale,
      y: HALF + (node.y - socketNode.y) * scale,
    };
  };

  const inRadiusEdges = useMemo(() => {
    const idSet = new Set([socket.socketId, ...allInRadiusIds]);
    const edges: Array<{ key: string; x1: number; y1: number; x2: number; y2: number; bothAlloc: boolean }> = [];
    const seen = new Set<string>();
    for (const id of idSet) {
      const a = tree.nodes[id];
      if (!a) continue;
      for (const bId of a.adj) {
        if (!idSet.has(bId)) continue;
        const key = id < bId ? `${id}:${bId}` : `${bId}:${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const b = tree.nodes[bId];
        if (!b) continue;
        const pa = project(a);
        const pb = project(b);
        edges.push({
          key,
          x1: pa.x,
          y1: pa.y,
          x2: pb.x,
          y2: pb.y,
          bothAlloc: allocatedNodeIds.has(id) && allocatedNodeIds.has(bId),
        });
      }
    }
    return edges;
  }, [tree, socket.socketId, allInRadiusIds, allocatedNodeIds]);

  const hoveredNode = hoveredNodeId ? tree.nodes[hoveredNodeId] : null;
  const hoveredPos = hoveredNode ? project(hoveredNode) : null;
  const tooltipOnTop = hoveredPos !== null && hoveredPos.y > HALF + 10;
  const hoveredConqueredId = hoveredNodeId ? conqueredNotables[hoveredNodeId] : undefined;
  const hoveredConquered = hoveredConqueredId ? findTimelessNotableById(catalog, hoveredConqueredId) : null;
  const hoveredImpact = hoveredNodeId ? impactByNode.get(hoveredNodeId) : undefined;
  const allocatedInRadiusNotables = socket.notableIds.filter((id) => allocatedNodeIds.has(id)).length;
  const mappedNotableCount = socket.notableIds.filter((id) => Boolean(conqueredNotables[id])).length;

  const auraGradId = `tl-rad-aura-${uid}`;
  const glowFilterId = `tl-rad-glow-${uid}`;

  return (
    <div className="tl-radius-wrap">
      {!listMode ? (
        <div className="tl-radius-canvas-box">
          {/* Compact unobtrusive top HUD chips */}
          <div className="tl-radius-hud">
            <span className="tl-radius-hud-chip num">
              계산 주요 {countedNotableIds.size}/{socket.notableIds.length}
              {mappedNotableCount > 0 ? ` · 정복 ${mappedNotableCount}` : ''}
            </span>
            <span className="tl-radius-hud-chip num">반경 {radius}</span>
          </div>

          <svg
            className="tl-radius-svg"
            viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
            role="img"
            aria-label="군단주얼 반경 패시브 트리 미리보기"
          >
            <defs>
              <radialGradient id={auraGradId} cx="50%" cy="50%" r="50%">
                {isHeroic ? (
                  <>
                    <stop offset="0%" stopColor="#d4a853" stopOpacity="0.16" />
                    <stop offset="68%" stopColor="#d4a853" stopOpacity="0.06" />
                    <stop offset="100%" stopColor="#d4a853" stopOpacity="0.015" />
                  </>
                ) : (
                  <>
                    <stop offset="0%" stopColor="#a78bfa" stopOpacity="0.2" />
                    <stop offset="68%" stopColor="#8b5cf6" stopOpacity="0.075" />
                    <stop offset="100%" stopColor="#7c3aed" stopOpacity="0.02" />
                  </>
                )}
              </radialGradient>
              <filter id={glowFilterId} x="-35%" y="-35%" width="170%" height="170%">
                <feGaussianBlur stdDeviation="2.6" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Very Large 1260 radius field with Solved Exile-style luminous outer ring */}
            <circle cx={HALF} cy={HALF} r={HALF - MARGIN} fill={`url(#${auraGradId})`} />
            <circle
              cx={HALF}
              cy={HALF}
              r={(HALF - MARGIN) * 0.52}
              fill="none"
              stroke="rgba(148, 163, 184, 0.09)"
              strokeWidth={0.9}
              strokeDasharray="3 5"
            />
            <circle
              cx={HALF}
              cy={HALF}
              r={HALF - MARGIN}
              fill="none"
              stroke={isHeroic ? 'rgba(228, 189, 110, 0.24)' : 'rgba(167, 139, 250, 0.26)'}
              strokeWidth={5}
            />
            <circle
              cx={HALF}
              cy={HALF}
              r={HALF - MARGIN}
              fill="none"
              stroke={isHeroic ? 'rgba(239, 191, 101, 0.78)' : 'rgba(182, 152, 255, 0.84)'}
              strokeWidth={1.6}
            />

            {/* Passive Edges */}
            {inRadiusEdges.map((e) => (
              <line
                key={e.key}
                x1={e.x1}
                y1={e.y1}
                x2={e.x2}
                y2={e.y2}
                stroke={
                  e.bothAlloc
                    ? isHeroic
                      ? 'rgba(239, 191, 101, 0.82)'
                      : 'rgba(196, 181, 253, 0.82)'
                    : 'rgba(100, 116, 148, 0.34)'
                }
                strokeWidth={e.bothAlloc ? 2.1 : 1.05}
                strokeLinecap="round"
              />
            ))}

            {/* Small & attribute small nodes */}
            {[...socket.smallIds, ...socket.attributeSmallIds].map((id) => {
              const n = tree.nodes[id];
              if (!n) return null;
              const p = project(n);
              const isAttr = attrSmallSet.has(id);
              const counted = countedSmallIds.has(id);
              const isHate = family === 'hate';
              // Push +5/+3 tribute micro-badge radially outward so it avoids adjacent node overlap
              const dx = p.x - HALF;
              const dy = p.y - HALF;
              const dist = Math.hypot(dx, dy) || 1;
              const bx = p.x + (dx / dist) * 11.5;
              const by = p.y + (dy / dist) * 11.5;
              return (
                <g
                  key={id}
                  style={{ cursor: isHate ? 'pointer' : 'default' }}
                  onMouseEnter={() => setHoveredNodeId(id)}
                  onMouseLeave={() => setHoveredNodeId((cur) => (cur === id ? null : cur))}
                  onClick={() => isHate && onToggleSmall(id)}
                >
                  {counted && isHate && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={7.5}
                      fill={isAttr ? 'rgba(167, 139, 250, 0.22)' : 'rgba(84, 155, 255, 0.22)'}
                    />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={counted ? 4.8 : 3.4}
                    fill={counted ? (isHate ? (isAttr ? '#a78bfa' : '#549bff') : '#d4a853') : '#121722'}
                    stroke={hoveredNodeId === id ? '#ffffff' : counted ? '#f5f2ec' : '#404c63'}
                    strokeWidth={hoveredNodeId === id ? 1.8 : counted ? 1.2 : 0.9}
                  />
                  {isHate && counted && (
                    <g pointerEvents="none">
                      <rect
                        x={bx - 8.5}
                        y={by - 5.5}
                        width={17}
                        height={11}
                        rx={3.5}
                        fill="rgba(9, 12, 18, 0.92)"
                        stroke={isAttr ? 'rgba(196, 181, 253, 0.55)' : 'rgba(125, 211, 252, 0.55)'}
                        strokeWidth={0.75}
                      />
                      <text
                        x={bx}
                        y={by + 2.8}
                        textAnchor="middle"
                        fill={isAttr ? '#ddd6fe' : '#93c5fd'}
                        fontSize={7.8}
                        fontWeight={700}
                      >
                        +{isAttr ? 3 : 5}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Notable nodes */}
            {socket.notableIds.map((id) => {
              const n = tree.nodes[id];
              if (!n) return null;
              const p = project(n);
              const counted = countedNotableIds.has(id);
              const conqueredId = conqueredNotables[id];
              const isDesecrated = Boolean(conqueredId?.startsWith('abyss_notable_override_'));
              const imp = impactByNode.get(id);
              const positive = imp ? imp.netDps > 0 || imp.netEhp > 0 : false;
              const isHov = hoveredNodeId === id;
              const r = counted ? 8.2 : 6.4;
              return (
                <g
                  key={id}
                  data-testid={`radius-notable-${id}`}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoveredNodeId(id)}
                  onMouseLeave={() => setHoveredNodeId((cur) => (cur === id ? null : cur))}
                  onClick={() => {
                    if (onFocusNotableEditor) {
                      onFocusNotableEditor(id);
                    } else {
                      onToggleNotable(id);
                    }
                  }}
                >
                  {(conqueredId || counted || isHov) && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={r + (isHov ? 6 : 4.5)}
                      fill={
                        isDesecrated
                          ? 'rgba(240, 110, 114, 0.28)'
                          : conqueredId
                            ? positive
                              ? 'rgba(88, 219, 150, 0.28)'
                              : 'rgba(239, 191, 101, 0.24)'
                            : isHeroic
                              ? 'rgba(239, 191, 101, 0.2)'
                              : 'rgba(167, 139, 250, 0.22)'
                      }
                    />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r}
                    fill={
                      isDesecrated
                        ? '#f06e72'
                        : conqueredId
                          ? counted
                            ? '#58db96'
                            : '#254a3d'
                          : counted
                            ? isHeroic
                              ? '#d4a853'
                              : '#a78bfa'
                            : '#161c2a'
                    }
                    stroke={isHov ? '#ffffff' : counted ? '#fef3c7' : '#5b6882'}
                    strokeWidth={isHov ? 2.2 : counted ? 1.7 : 1.15}
                  />
                  {/* Inner passive emblem core */}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r * 0.42}
                    fill={counted || conqueredId ? '#0b0e15' : '#0c1018'}
                    fillOpacity={0.75}
                    pointerEvents="none"
                  />
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r * 0.2}
                    fill={counted || conqueredId ? '#fff8e7' : '#65738e'}
                    pointerEvents="none"
                  />
                </g>
              );
            })}

            {/* Keystone nodes (8-point octagon matching main tree canvas) */}
            {socket.keystoneIds.map((id) => {
              const n = tree.nodes[id];
              if (!n) return null;
              const p = project(n);
              const alloc = allocatedNodeIds.has(id);
              const isHov = hoveredNodeId === id;
              return (
                <g
                  key={id}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoveredNodeId(id)}
                  onMouseLeave={() => setHoveredNodeId((cur) => (cur === id ? null : cur))}
                >
                  {(alloc || leaderObj || isHov) && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={16}
                      fill={alloc ? 'rgba(192, 132, 252, 0.28)' : 'rgba(212, 168, 83, 0.16)'}
                    />
                  )}
                  <polygon
                    points={octagonPoints(p.x, p.y, 11.2)}
                    fill={alloc ? '#b784f7' : '#211b33'}
                    stroke={isHov ? '#ffffff' : leaderObj ? '#e9d5ff' : '#9c824e'}
                    strokeWidth={isHov ? 2.2 : 1.8}
                  />
                  <circle cx={p.x} cy={p.y} r={3.2} fill={alloc ? '#140c24' : '#8c7447'} />
                </g>
              );
            })}

            {/* Center Jewel Socket */}
            <g filter={`url(#${glowFilterId})`}>
              <polygon
                points={`${HALF},${HALF - 11.5} ${HALF + 11.5},${HALF} ${HALF},${HALF + 11.5} ${HALF - 11.5},${HALF}`}
                fill={isHeroic ? '#e4bd6e' : '#b794f6'}
                stroke="#ffffff"
                strokeWidth={1.7}
              />
              <polygon
                points={`${HALF},${HALF - 5.5} ${HALF + 5.5},${HALF} ${HALF},${HALF + 5.5} ${HALF - 5.5},${HALF}`}
                fill={isHeroic ? '#fff7df' : '#f3e8ff'}
              />
            </g>
          </svg>

          {hoveredNode && (
            <div className={`tl-radius-tooltip ${tooltipOnTop ? 'top' : 'bottom'}`}>
              <div className="tl-radius-tooltip-head">
                <strong style={{ color: 'var(--gold-bright)' }}>
                  {hoveredConquered ? hoveredConquered.nameKo : localizePoe2NodeNameKo(hoveredNode)}
                </strong>
                <span className="tl-micro-pill">
                  {notableSet.has(hoveredNode.id)
                    ? hoveredConquered
                      ? '정복 주요'
                      : '주요 노드'
                    : keystoneSet.has(hoveredNode.id)
                      ? leaderObj
                        ? `정복 키스톤 (${leaderObj.nameKo})`
                        : '키스톤'
                      : smallSet.has(hoveredNode.id)
                        ? family === 'hate'
                          ? '공물 +5'
                          : '소형'
                        : attrSmallSet.has(hoveredNode.id)
                          ? family === 'hate'
                            ? '능력치 + 공물 +3'
                            : '능력치'
                          : '노드'}
                </span>
              </div>

              {hoveredConquered ? (
                <>
                  <div className="tl-strike">원본: {localizePoe2NodeNameKo(hoveredNode)}</div>
                  {hoveredNode.stats.slice(0, 2).map((s, idx) => (
                    <div key={`orig-${idx}`} className="tl-strike">
                      • {localizePoe2StatKo(s)}
                    </div>
                  ))}
                  <div style={{ marginTop: 4, color: 'var(--jade-bright)' }}>
                    {hoveredConquered.statsKo.map((s, idx) => (
                      <div key={`conv-${idx}`}>• {s}</div>
                    ))}
                  </div>
                </>
              ) : keystoneSet.has(hoveredNode.id) && leaderObj ? (
                <>
                  <div className="tl-strike">원본: {localizePoe2NodeNameKo(hoveredNode)}</div>
                  <div style={{ marginTop: 4, color: '#e9d5ff' }}>
                    <strong>{leaderObj.keystone.nameKo}</strong> ({leaderObj.keystone.nameEn})
                    {leaderObj.keystone.statsKo.map((s, idx) => (
                      <div key={`ks-${idx}`}>• {s}</div>
                    ))}
                  </div>
                </>
              ) : (
                <div style={{ marginTop: 4, color: 'var(--text-secondary)' }}>
                  {family === 'hate' && smallSet.has(hoveredNode.id) ? (
                    <>
                      {hoveredNode.stats.map((s, idx) => (
                        <div key={`s-${idx}`} className="tl-strike">• {localizePoe2StatKo(s)}</div>
                      ))}
                      <div style={{ color: '#93c5fd' }}>• 공물 +5</div>
                    </>
                  ) : (
                    <>
                      {hoveredNode.stats.slice(0, 3).map((s, idx) => (
                        <div key={`s-${idx}`}>• {localizePoe2StatKo(s)}</div>
                      ))}
                      {family === 'hate' && attrSmallSet.has(hoveredNode.id) && (
                        <div style={{ color: '#ddd6fe' }}>• 공물 +3 추가</div>
                      )}
                    </>
                  )}
                </div>
              )}

              {hoveredImpact && (
                <div className="tl-radius-tooltip-impact num">
                  순변화: DPS{' '}
                  <strong style={{ color: deltaToneColor(hoveredImpact.netDps) }}>
                    {fmtDelta(hoveredImpact.netDps)}
                  </strong>
                  {' · '}EHP{' '}
                  <strong style={{ color: deltaToneColor(hoveredImpact.netEhp) }}>
                    {fmtDelta(hoveredImpact.netEhp)}
                  </strong>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="tl-node-checklist">
          {socket.notableIds.map((nid) => {
            const n = tree.nodes[nid];
            if (!n) return null;
            const checked = countedNotableIds.has(nid);
            const dist = distances.get(nid);
            const conquered = conqueredNotables[nid] ? findTimelessNotableById(catalog, conqueredNotables[nid]) : null;
            return (
              <label key={nid} className={`tl-node-check-row ${checked ? 'checked' : ''}`}>
                <input type="checkbox" checked={checked} onChange={() => onToggleNotable(nid)} />
                <span className="tl-node-check-name">
                  {conquered ? (
                    <>
                      <span className="tl-strike">{localizePoe2NodeNameKo(n)}</span> → <strong>{conquered.nameKo}</strong>
                    </>
                  ) : (
                    localizePoe2NodeNameKo(n)
                  )}
                </span>
                <span className={`tl-micro-pill num ${allocatedNodeIds.has(nid) ? 'alloc' : ''}`}>
                  {allocatedNodeIds.has(nid) ? '할당됨' : dist !== undefined ? `+${dist}P` : '미연결'}
                </span>
              </label>
            );
          })}
        </div>
      )}

      <div className="tl-radius-presets">
        <button type="button" className="btn btn-sm tl-preset-btn" onClick={() => onApplyPreset('allocated')}>
          할당됨 ({allocatedInRadiusNotables})
        </button>
        <button type="button" className="btn btn-sm tl-preset-btn" onClick={() => onApplyPreset('all')}>
          전체 ({socket.notableIds.length})
        </button>
        <button type="button" className="btn btn-sm tl-preset-btn" onClick={() => onApplyPreset('clear')}>
          초기화
        </button>
        <button
          type="button"
          className={`btn btn-sm tl-preset-btn tl-preset-toggle ${listMode ? 'active' : ''}`}
          onClick={() => setListMode((v) => !v)}
        >
          {listMode ? '반경 맵 보기' : '목록 편집'}
        </button>
      </div>
    </div>
  );
}
