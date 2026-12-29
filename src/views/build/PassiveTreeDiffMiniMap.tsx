import { useMemo } from 'react';
import type { Pob2TreeData } from '../../types/pob2';
import { localizePoe2NodeNameKo } from '../../utils/pob2Ko';

interface PassiveTreeDiffMiniMapProps {
  tree: Pob2TreeData;
  classStartId?: string;
  baseAllocatedIds: readonly string[];
  addedNodeIds: readonly string[];
  removedNodeIds: readonly string[];
  onClickNode?: (nodeId: string) => void;
}

export function PassiveTreeDiffMiniMap({
  tree,
  classStartId,
  baseAllocatedIds,
  addedNodeIds,
  removedNodeIds,
  onClickNode,
}: PassiveTreeDiffMiniMapProps) {
  const layout = useMemo(() => {
    const addedSet = new Set(addedNodeIds);
    const removedSet = new Set(removedNodeIds);
    const keptSet = new Set<string>();
    const activeIds = new Set<string>();

    for (const id of baseAllocatedIds) {
      const nd = tree.nodes[id];
      if (!nd || nd.asc || nd.isOnlyImage) continue;
      activeIds.add(id);
      if (!removedSet.has(id)) keptSet.add(id);
    }
    for (const id of addedNodeIds) {
      const nd = tree.nodes[id];
      if (!nd || nd.asc || nd.isOnlyImage) continue;
      activeIds.add(id);
    }

    if (activeIds.size === 0) return null;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const id of activeIds) {
      const nd = tree.nodes[id];
      if (!nd) continue;
      if (nd.x < minX) minX = nd.x;
      if (nd.x > maxX) maxX = nd.x;
      if (nd.y < minY) minY = nd.y;
      if (nd.y > maxY) maxY = nd.y;
    }

    const spanX = Math.max(400, maxX - minX);
    const spanY = Math.max(300, maxY - minY);
    const padX = spanX * 0.14;
    const padY = spanY * 0.14;
    const vx = minX - padX;
    const vy = minY - padY;
    const vw = spanX + padX * 2;
    const vh = spanY + padY * 2;
    const scaleUnit = Math.max(vw, vh) / 360;

    type EdgeRec = { key: string; x1: number; y1: number; x2: number; y2: number; kind: 'kept' | 'added' | 'removed' };
    const edges: EdgeRec[] = [];
    const seenEdge = new Set<string>();

    for (const id of activeIds) {
      const a = tree.nodes[id];
      if (!a) continue;
      for (const adjId of a.adj) {
        if (!activeIds.has(adjId)) continue;
        const key = id < adjId ? `${id}|${adjId}` : `${adjId}|${id}`;
        if (seenEdge.has(key)) continue;
        seenEdge.add(key);
        const b = tree.nodes[adjId];
        if (!b) continue;
        const kind: EdgeRec['kind'] =
          addedSet.has(id) || addedSet.has(adjId)
            ? 'added'
            : removedSet.has(id) || removedSet.has(adjId)
              ? 'removed'
              : 'kept';
        edges.push({ key, x1: a.x, y1: a.y, x2: b.x, y2: b.y, kind });
      }
    }

    const nodes = [...activeIds].map((id) => {
      const nd = tree.nodes[id]!;
      const status: 'start' | 'added' | 'removed' | 'kept' =
        id === classStartId
          ? 'start'
          : addedSet.has(id)
            ? 'added'
            : removedSet.has(id)
              ? 'removed'
              : 'kept';
      const isMajor = nd.kind === 'notable' || nd.kind === 'keystone' || nd.kind === 'jewel';
      return {
        id,
        x: nd.x,
        y: nd.y,
        status,
        isMajor,
        labelKo: localizePoe2NodeNameKo(nd),
        r: (status === 'start' ? 7 : isMajor ? 5.2 : 2.8) * scaleUnit,
      };
    });

    // Draw kept first, then removed, then added & major nodes on top
    const order = { kept: 0, removed: 1, added: 2, start: 3 };
    nodes.sort((a, b) => order[a.status] - order[b.status] || Number(a.isMajor) - Number(b.isMajor));

    return {
      viewBox: `${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`,
      strokeW: Math.max(1.2, 1.8 * scaleUnit),
      edges,
      nodes,
      keptCount: keptSet.size,
      addedCount: addedSet.size,
      removedCount: removedSet.size,
    };
  }, [tree, classStartId, baseAllocatedIds, addedNodeIds, removedNodeIds]);

  if (!layout) {
    return <div className="sim-minimap-empty">표시할 패시브 트리 경로가 없습니다.</div>;
  }

  return (
    <div className="sim-minimap-card">
      <div className="sim-minimap-header">
        <strong>패시브 트리 변경 미리보기</strong>
        <div className="sim-minimap-legend">
          <span><i className="dot-kept" /> 유지 {layout.keptCount}</span>
          <span><i className="dot-added" /> 신규 +{layout.addedCount}</span>
          <span><i className="dot-removed" /> 해제 -{layout.removedCount}</span>
        </div>
      </div>
      <svg
        className="sim-minimap-svg"
        viewBox={layout.viewBox}
        role="img"
        aria-label={`패시브 트리 변경 미리보기: 유지 ${layout.keptCount}개, 신규 ${layout.addedCount}개, 해제 ${layout.removedCount}개`}
      >
        <g>
          {layout.edges.map((e) => (
            <line
              key={e.key}
              x1={e.x1}
              y1={e.y1}
              x2={e.x2}
              y2={e.y2}
              stroke={
                e.kind === 'added'
                  ? '#4ade80'
                  : e.kind === 'removed'
                    ? 'rgba(248, 113, 113, 0.65)'
                    : 'rgba(232, 193, 112, 0.45)'
              }
              strokeWidth={e.kind === 'added' ? layout.strokeW * 1.35 : layout.strokeW}
              strokeDasharray={e.kind === 'removed' ? `${layout.strokeW * 2.5} ${layout.strokeW * 2}` : undefined}
              strokeLinecap="round"
            />
          ))}
        </g>
        <g>
          {layout.nodes.map((n) => (
            <circle
              key={n.id}
              cx={n.x}
              cy={n.y}
              r={n.r}
              fill={
                n.status === 'start'
                  ? '#f5d07a'
                  : n.status === 'added'
                    ? '#4ade80'
                    : n.status === 'removed'
                      ? '#f87171'
                      : n.isMajor
                        ? '#e8c170'
                        : '#9a8458'
              }
              stroke={
                n.status === 'added' && n.isMajor
                  ? '#dcfce7'
                  : n.status === 'removed' && n.isMajor
                    ? '#fecaca'
                    : '#0e1015'
              }
              strokeWidth={layout.strokeW * (n.isMajor ? 0.85 : 0.45)}
              style={{ cursor: onClickNode ? 'pointer' : 'default' }}
              onClick={() => onClickNode?.(n.id)}
            >
              <title>{`${n.labelKo} (${n.status === 'added' ? '신규 배정' : n.status === 'removed' ? '해제' : '유지'})`}</title>
            </circle>
          ))}
        </g>
      </svg>
    </div>
  );
}
