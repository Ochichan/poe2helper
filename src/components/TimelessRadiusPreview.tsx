import { useMemo, useState } from 'react';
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
const MARGIN = 24;

function fmtDelta(v: number): string {
  const sign = v > 0 ? '+' : '';
  return `${sign}${Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v)}`;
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
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [listMode, setListMode] = useState(false);

  const socketNode = tree.nodes[socket.socketId];
  const radius = catalog.provenance.veryLargeEffectiveRadius;
  const scale = (HALF - MARGIN) / Math.max(1, radius);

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
  const hoveredConqueredId = hoveredNodeId ? conqueredNotables[hoveredNodeId] : undefined;
  const hoveredConquered = hoveredConqueredId ? findTimelessNotableById(catalog, hoveredConqueredId) : null;
  const hoveredImpact = hoveredNodeId ? impactByNode.get(hoveredNodeId) : undefined;
  const allocatedInRadiusNotables = socket.notableIds.filter((id) => allocatedNodeIds.has(id)).length;

  return (
    <div className="tl-radius-wrap">
      {!listMode ? (
        <div className="tl-radius-canvas-box">
          <svg
            className="tl-radius-svg"
            viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
            role="img"
            aria-label="군단주얼 반경 패시브 트리 미리보기"
          >
            {/* Very Large 1260 radius circle */}
            <circle
              cx={HALF}
              cy={HALF}
              r={HALF - MARGIN}
              fill={family === 'heroic' ? 'rgba(212, 168, 83, 0.06)' : 'rgba(139, 92, 246, 0.08)'}
              stroke={family === 'heroic' ? 'rgba(212, 168, 83, 0.55)' : 'rgba(167, 139, 250, 0.65)'}
              strokeWidth={1.4}
              strokeDasharray="6 4"
            />

            {/* Edges */}
            {inRadiusEdges.map((e) => (
              <line
                key={e.key}
                x1={e.x1}
                y1={e.y1}
                x2={e.x2}
                y2={e.y2}
                stroke={e.bothAlloc ? 'rgba(232, 193, 112, 0.72)' : 'rgba(84, 98, 124, 0.42)'}
                strokeWidth={e.bothAlloc ? 2 : 1.1}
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
              return (
                <g
                  key={id}
                  style={{ cursor: isHate ? 'pointer' : 'default' }}
                  onMouseEnter={() => setHoveredNodeId(id)}
                  onMouseLeave={() => setHoveredNodeId((cur) => (cur === id ? null : cur))}
                  onClick={() => isHate && onToggleSmall(id)}
                >
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={counted ? 5.2 : 3.8}
                    fill={counted ? (isHate ? (isAttr ? '#a78bfa' : '#38bdf8') : '#cfa34e') : '#161b26'}
                    stroke={counted ? '#f5f2ec' : '#48546d'}
                    strokeWidth={counted ? 1.2 : 0.9}
                  />
                  {isHate && counted && (
                    <text x={p.x} y={p.y - 7} textAnchor="middle" fill={isAttr ? '#c4b5fd' : '#7dd3fc'} fontSize={8.5} fontWeight={700}>
                      +{isAttr ? 3 : 5}
                    </text>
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
                  {conqueredId && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={counted ? 12.5 : 10.5}
                      fill={isDesecrated ? 'rgba(239, 122, 122, 0.25)' : positive ? 'rgba(71, 201, 148, 0.25)' : 'rgba(212, 168, 83, 0.2)'}
                    />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={counted ? 8.2 : 6.6}
                    fill={
                      isDesecrated
                        ? '#ef7a7a'
                        : conqueredId
                          ? counted
                            ? '#47c994'
                            : '#2b4c42'
                          : counted
                            ? '#d4a853'
                            : '#1a2130'
                    }
                    stroke={hoveredNodeId === id ? '#ffffff' : counted ? '#fae5b4' : '#65728b'}
                    strokeWidth={hoveredNodeId === id ? 2.2 : counted ? 1.8 : 1.1}
                  />
                </g>
              );
            })}

            {/* Keystone nodes */}
            {socket.keystoneIds.map((id) => {
              const n = tree.nodes[id];
              if (!n) return null;
              const p = project(n);
              const alloc = allocatedNodeIds.has(id);
              return (
                <g
                  key={id}
                  onMouseEnter={() => setHoveredNodeId(id)}
                  onMouseLeave={() => setHoveredNodeId((cur) => (cur === id ? null : cur))}
                >
                  <polygon
                    points={`${p.x},${p.y - 11} ${p.x + 11},${p.y} ${p.x},${p.y + 11} ${p.x - 11},${p.y}`}
                    fill={alloc ? '#c084fc' : '#261e38'}
                    stroke={leaderObj ? '#e9d5ff' : '#9c824e'}
                    strokeWidth={1.8}
                  />
                </g>
              );
            })}

            {/* Center Jewel Socket */}
            <polygon
              points={`${HALF},${HALF - 11} ${HALF + 11},${HALF} ${HALF},${HALF + 11} ${HALF - 11},${HALF}`}
              fill={family === 'heroic' ? '#e4bd6e' : '#a78bfa'}
              stroke="#ffffff"
              strokeWidth={1.8}
            />
          </svg>

          {hoveredNode && (
            <div className="tl-radius-tooltip">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                <strong style={{ color: 'var(--gold-bright)' }}>
                  {hoveredConquered ? hoveredConquered.nameKo : localizePoe2NodeNameKo(hoveredNode)}
                </strong>
                <span className="meta-chip">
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
                      <div style={{ color: '#7dd3fc' }}>• 공물 +5</div>
                    </>
                  ) : (
                    <>
                      {hoveredNode.stats.slice(0, 3).map((s, idx) => (
                        <div key={`s-${idx}`}>• {localizePoe2StatKo(s)}</div>
                      ))}
                      {family === 'hate' && attrSmallSet.has(hoveredNode.id) && (
                        <div style={{ color: '#c4b5fd' }}>• 공물 +3 추가</div>
                      )}
                    </>
                  )}
                </div>
              )}

              {hoveredImpact && (
                <div className="num" style={{ marginTop: 5, paddingTop: 4, borderTop: '1px solid var(--border-subtle)', fontSize: 11.5 }}>
                  순변화: DPS{' '}
                  <strong style={{ color: hoveredImpact.netDps >= 0 ? 'var(--jade)' : 'var(--crimson)' }}>
                    {fmtDelta(hoveredImpact.netDps)}
                  </strong>
                  {' · '}EHP{' '}
                  <strong style={{ color: hoveredImpact.netEhp >= 0 ? 'var(--jade)' : 'var(--crimson)' }}>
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
                <span className="meta-chip num">
                  {allocatedNodeIds.has(nid) ? '할당됨' : dist !== undefined ? `+${dist}P` : '미연결'}
                </span>
              </label>
            );
          })}
        </div>
      )}

      <div className="tl-radius-presets">
        <button type="button" className="btn btn-sm" onClick={() => onApplyPreset('allocated')}>
          할당됨 ({allocatedInRadiusNotables})
        </button>
        <button type="button" className="btn btn-sm" onClick={() => onApplyPreset('all')}>
          전체 ({socket.notableIds.length})
        </button>
        <button type="button" className="btn btn-sm" onClick={() => onApplyPreset('clear')}>
          초기화
        </button>
        <button
          type="button"
          className={`btn btn-sm ${listMode ? 'btn-primary' : ''}`}
          onClick={() => setListMode((v) => !v)}
        >
          {listMode ? '반경 맵 보기' : '목록 편집'}
        </button>
      </div>
    </div>
  );
}
