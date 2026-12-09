import { useEffect, useMemo, useRef, useState, type DependencyList } from 'react';
import { hitTestSpatial, prepareTreeRenderCache, renderTreeFrame } from '../engine/passiveTreeRender';
import { findAllocatedNodesInRadius, findShortestPassivePath } from '../engine/pob2Engine';
import type {
  Pob2SocketablesData,
  Pob2TreeData,
  Pob2TreeHeatmapResult,
  Pob2TreeNode,
  Pob2WeaponSetNodes,
} from '../types/pob2';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';

interface PassiveTreeCanvasProps {
  tree: Pob2TreeData;
  socketables: Pob2SocketablesData;
  classId: string;
  ascendancyId: string;
  allocatedNodeIds: string[];
  socketedJewels: Record<string, string>;
  searchQuery: string;
  focusMode: 'main' | 'ascendancy';
  selectedNodeId: string | null;
  focusNodeId?: string | null;
  focusNonce?: number;
  weaponSetNodes?: Pob2WeaponSetNodes;
  treeEditMode?: 'main' | 'ws1' | 'ws2';
  anointedNodeId?: string | null;
  powerHighlightIds: Set<string>;
  heatmap?: Pob2TreeHeatmapResult | null;
  heatmapSourceLabel?: string;
  onSelectNode: (nodeId: string) => void;
  onAllocatePath: (nodeIds: string[]) => void;
  onUnallocateNode: (nodeId: string) => void;
  onAllocateWeaponSetNode?: (setNum: 1 | 2, nodeId: string) => void;
  onUnallocateWeaponSetNode?: (setNum: 1 | 2, nodeId: string) => void;
  onResetFocusMain?: () => void;
}

/** Runs `draw` on the next animation frame after `deps` change, so bursts of updates paint once. */
function useAnimationFrameEffect(draw: () => void, deps: DependencyList): void {
  useEffect(() => {
    const frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export function PassiveTreeCanvas({
  tree,
  socketables,
  classId,
  ascendancyId,
  allocatedNodeIds,
  socketedJewels,
  searchQuery,
  focusMode,
  selectedNodeId,
  focusNodeId,
  focusNonce,
  weaponSetNodes,
  treeEditMode = 'main',
  anointedNodeId,
  powerHighlightIds,
  heatmap = null,
  heatmapSourceLabel,
  onSelectNode,
  onAllocatePath,
  onUnallocateNode,
  onAllocateWeaponSetNode,
  onUnallocateWeaponSetNode,
  onResetFocusMain,
}: PassiveTreeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const [size, setSize] = useState({ width: 720, height: 520 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const [camera, setCamera] = useState({ x: 0, y: -4200, zoom: 0.055 });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; moved: boolean; startX: number; startY: number; camX: number; camY: number }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    camX: 0,
    camY: 0,
  });

  const cls = useMemo(() => tree.classes.find((c) => c.id === classId) ?? tree.classes[0], [tree, classId]);
  const asc = useMemo(
    () => cls?.ascendancies.find((a) => a.id === ascendancyId) ?? cls?.ascendancies[0] ?? null,
    [cls, ascendancyId],
  );
  const allocatedSet = useMemo(() => new Set(allocatedNodeIds), [allocatedNodeIds]);
  const ws1Set = useMemo(() => new Set(weaponSetNodes?.set1 ?? []), [weaponSetNodes]);
  const ws2Set = useMemo(() => new Set(weaponSetNodes?.set2 ?? []), [weaponSetNodes]);
  const effectiveAllocForHover = useMemo(() => {
    if (treeEditMode === 'ws1') return new Set([...allocatedNodeIds, ...(weaponSetNodes?.set1 ?? [])]);
    if (treeEditMode === 'ws2') return new Set([...allocatedNodeIds, ...(weaponSetNodes?.set2 ?? [])]);
    return allocatedSet;
  }, [treeEditMode, allocatedNodeIds, weaponSetNodes, allocatedSet]);
  const jewelMap = useMemo(() => new Map(socketables.jewels.map((j) => [j.id, j])), [socketables]);

  // Precompute static geometry, pre-solved orbit arcs, cluster discs & spatial hit-test grid once per mode
  const renderCache = useMemo(
    () => prepareTreeRenderCache(tree, focusMode, asc?.name ?? null),
    [tree, focusMode, asc],
  );
  const visibleNodes = renderCache.visibleNodes;

  // Search matches across Korean & English node names and stats
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return new Set<string>();
    const set = new Set<string>();
    for (const n of visibleNodes) {
      const koName = localizePoe2NodeNameKo(n).toLowerCase();
      if (
        koName.includes(q) ||
        n.name.toLowerCase().includes(q) ||
        n.stats.some((s) => s.toLowerCase().includes(q) || localizePoe2StatKo(s).toLowerCase().includes(q))
      ) {
        set.add(n.id);
      }
    }
    return set;
  }, [visibleNodes, searchQuery]);

  // Hover shortest-path preview: O(pathLen) via heatmap BFS parent tree when no weapon-set passives could bridge the path
  const hasWeaponSetPassives = ws1Set.size > 0 || ws2Set.size > 0;
  const hoverPathSet = useMemo(() => {
    if (!hoveredId || effectiveAllocForHover.has(hoveredId) || !cls) return new Set<string>();
    if (treeEditMode === 'main' && !hasWeaponSetPassives && heatmap) {
      const fastPath = heatmap.getShortestPath(hoveredId);
      if (fastPath.length > 0) return new Set(fastPath);
    }
    const path = findShortestPassivePath(tree, effectiveAllocForHover, hoveredId, cls.startNodeId, asc?.startNodeId ?? null);
    return new Set(path);
  }, [tree, effectiveAllocForHover, hoveredId, cls, asc, treeEditMode, hasWeaponSetPassives, heatmap]);

  // Resize observer tracks BOTH container width and flex height cleanly (zero vertical dead space)
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 120) {
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Frame active class starter route + nearest jewel socket cleanly on class/asc/focus change
  const centerOnClass = () => {
    if (!cls) return;
    const { width: cw, height: ch } = sizeRef.current;
    const fitNodes = (list: Pob2TreeNode[], pad: number, minSpan: number, minZ: number, maxZ: number) => {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const n of list) {
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      const z = Math.min(maxZ, Math.max(minZ, Math.min(cw / Math.max(maxX - minX + pad, minSpan), ch / Math.max(maxY - minY + pad, minSpan))));
      setCamera({ x: (minX + maxX) / 2, y: (minY + maxY) / 2, zoom: z });
    };
    if (focusMode === 'ascendancy') {
      if (visibleNodes.length > 0) fitNodes(visibleNodes, 1200, 1800, 0.06, 0.24);
      return;
    }

    const startNode = tree.nodes[cls.startNodeId];
    if (!startNode) return;
    const mainAllocNodes = allocatedNodeIds
      .map((id) => tree.nodes[id])
      .filter((n): n is Pob2TreeNode => Boolean(n && !n.asc));

    if (mainAllocNodes.length >= 4) fitNodes([startNode, ...mainAllocNodes], 3400, 5200, 0.048, 0.11);
    else setCamera({ x: startNode.x * 1.65, y: startNode.y * 1.65, zoom: 0.064 });
  };

  useEffect(() => {
    centerOnClass();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cls, asc, focusMode, tree]);

  useEffect(() => {
    if (!focusNodeId) return;
    const node = tree.nodes[focusNodeId];
    if (!node) return;
    setCamera((c) => ({ x: node.x, y: node.y, zoom: Math.max(c.zoom, 0.1) }));
  }, [focusNodeId, focusNonce, tree]);

  // Native non-passive wheel listener so zooming never scrolls the page or triggers passive warnings
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cam = cameraRef.current;
      const curSize = sizeRef.current;
      const wx = (sx - curSize.width / 2) / cam.zoom + cam.x;
      const wy = (sy - curSize.height / 2) / cam.zoom + cam.y;
      const factor = e.deltaY < 0 ? 1.18 : 0.85;
      const nextZoom = Math.min(0.28, Math.max(0.022, cam.zoom * factor));
      setCamera({
        x: wx - (sx - curSize.width / 2) / nextZoom,
        y: wy - (sy - curSize.height / 2) / nextZoom,
        zoom: nextZoom,
      });
    };
    canvas.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onNativeWheel);
  }, []);

  // Batched Canvas2D render pass; resizes backing buffer only when dimensions actually change!
  useAnimationFrameEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.floor(size.width * dpr);
    const targetH = Math.floor(size.height * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    renderTreeFrame({
      ctx,
      tree,
      cache: renderCache,
      size,
      dpr,
      camera,
      focusMode,
      allocatedSet,
      ws1Set,
      ws2Set,
      effectiveAllocForHover,
      anointedNodeId,
      hoverPathSet,
      searchMatches,
      powerHighlightIds,
      heatmap,
      selectedNodeId,
      hoveredId,
      socketedJewels,
      jewelMap,
      cls,
    });
  }, [
    tree,
    size,
    camera,
    focusMode,
    renderCache,
    allocatedSet,
    ws1Set,
    ws2Set,
    effectiveAllocForHover,
    anointedNodeId,
    hoverPathSet,
    searchMatches,
    powerHighlightIds,
    heatmap,
    selectedNodeId,
    hoveredId,
    socketedJewels,
    jewelMap,
    cls,
  ]);

  const hitTestNode = (clientX: number, clientY: number): Pob2TreeNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const wx = (clientX - rect.left - size.width / 2) / camera.zoom + camera.x;
    const wy = (clientY - rect.top - size.height / 2) / camera.zoom + camera.y;
    return hitTestSpatial(renderCache, wx, wy, camera.zoom);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    dragRef.current = { active: true, moved: false, startX: e.clientX, startY: e.clientY, camX: camera.x, camY: camera.y };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.moved = true;
        setHoveredId(null);
      }
      setCamera((c) => ({ ...c, x: dragRef.current.camX - dx / c.zoom, y: dragRef.current.camY - dy / c.zoom }));
      return;
    }
    const hit = hitTestNode(e.clientX, e.clientY);
    const nextId = hit?.id ?? null;
    if (nextId !== hoveredId) setHoveredId(nextId);
    const rect = hit ? canvasRef.current?.getBoundingClientRect() : null;
    if (rect) setMousePos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasDrag = dragRef.current.moved;
    dragRef.current.active = false;
    dragRef.current.moved = false;
    if (wasDrag || e.button !== 0) return;

    const hit = hitTestNode(e.clientX, e.clientY);
    if (!hit || !cls) return;
    onSelectNode(hit.id);

    if (treeEditMode === 'ws1' || treeEditMode === 'ws2') {
      const setNum: 1 | 2 = treeEditMode === 'ws1' ? 1 : 2;
      const inWs = setNum === 1 ? ws1Set.has(hit.id) : ws2Set.has(hit.id);
      if (inWs) onUnallocateWeaponSetNode?.(setNum, hit.id);
      else if (!allocatedSet.has(hit.id)) onAllocateWeaponSetNode?.(setNum, hit.id);
      return;
    }

    if (allocatedSet.has(hit.id)) {
      if (hit.kind !== 'jewel' && hit.kind !== 'start' && hit.kind !== 'ascStart') onUnallocateNode(hit.id);
    } else {
      const hmPath = !hasWeaponSetPassives && heatmap ? heatmap.getShortestPath(hit.id) : [];
      const path =
        hmPath.length > 0
          ? hmPath
          : findShortestPassivePath(tree, allocatedSet, hit.id, cls.startNodeId, asc?.startNodeId ?? null);
      if (path.length > 0) onAllocatePath(path);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const hit = hitTestNode(e.clientX, e.clientY);
    if (!hit) return;
    if ((treeEditMode === 'ws1' && ws1Set.has(hit.id)) || (treeEditMode === 'ws2' && ws2Set.has(hit.id))) {
      onUnallocateWeaponSetNode?.(treeEditMode === 'ws1' ? 1 : 2, hit.id);
    } else if (allocatedSet.has(hit.id)) {
      onUnallocateNode(hit.id);
    }
  };

  const hoveredNode = hoveredId ? tree.nodes[hoveredId] : null;
  const hoveredJewel = hoveredNode?.kind === 'jewel' ? jewelMap.get(socketedJewels[hoveredNode.id] || '') : null;
  const hoveredRadiusInfo =
    hoveredNode && hoveredJewel && hoveredJewel.radius > 0
      ? findAllocatedNodesInRadius(tree, allocatedSet, hoveredNode.id, hoveredJewel.radius)
      : null;
  const hoveredHeatmap = hoveredNode && heatmap && !allocatedSet.has(hoveredNode.id) ? heatmap.getNode(hoveredNode.id) : null;

  return (
    <div
      ref={wrapRef}
      style={{ position: 'relative', width: '100%', flex: 1, minHeight: 470, overflow: 'hidden', userSelect: 'none' }}
    >
      <canvas
        ref={canvasRef}
        style={{ display: 'block', width: '100%', height: '100%', cursor: hoveredId ? 'pointer' : 'grab' }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          dragRef.current.active = false;
          setHoveredId(null);
        }}
        onContextMenu={handleContextMenu}
      />

      {focusMode === 'ascendancy' && visibleNodes.length === 0 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            background: 'rgba(10, 13, 19, 0.82)',
          }}
        >
          <div
            style={{
              maxWidth: 420,
              padding: '18px 20px',
              borderRadius: 8,
              background: 'var(--bg-surface)',
              border: '1px solid var(--gold-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              textAlign: 'center',
            }}
          >
            <strong style={{ fontSize: 14, color: 'var(--gold-bright)' }}>
              {asc?.nameKo ?? '1.0 신규 전직'} 전용 노드 좌표 동기화 대기
            </strong>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              쉐도우 1.0 전직 노드 좌표는 아직 공개되지 않았습니다. 1.0 패시브 트리 데이터가 공개되면 앱 업데이트로 반영합니다.
              지금은 <strong>전체 트리</strong>에서 쉐도우 시작점(44683)과 {Object.keys(tree.nodes).length.toLocaleString()}개 전체 패시브를 바로 시뮬레이션할 수 있습니다.
            </div>
            {onResetFocusMain && (
              <div>
                <button type="button" className="btn btn-sm btn-primary" onClick={onResetFocusMain}>
                  전체 패시브 트리로 돌아가기
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div
        style={{
          position: 'absolute',
          right: 12,
          bottom: 10,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 3,
          background: '#111621',
          border: '1px solid var(--border-default)',
          borderRadius: 6,
          padding: 3,
          boxShadow: '0 6px 16px rgba(0, 0, 0, 0.48)',
        }}
      >
        <button type="button" className="tree-zoom-btn" onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.022, c.zoom * 0.8) }))} aria-label="트리 축소">−</button>
        <button type="button" className="tree-zoom-btn num" onClick={centerOnClass} title="내 빌드 경로 중심으로 복귀">
          {Math.round((camera.zoom / 0.064) * 100)}%
        </button>
        <button type="button" className="tree-zoom-btn" onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(0.28, c.zoom * 1.25) }))} aria-label="트리 확대">+</button>
        <button type="button" className="tree-zoom-btn" onClick={() => setCamera({ x: 0, y: 0, zoom: 0.024 })} title="전체 패시브 트리 원형 한눈에 보기">전체</button>
      </div>

      {hoveredNode && (
        <div
          style={{
            position: 'absolute',
            left: Math.min(size.width - 284, Math.max(12, mousePos.x + 16)),
            top: Math.min(size.height - 170, Math.max(12, mousePos.y + 14)),
            width: 272,
            background: '#111621',
            border: '1px solid var(--gold-border)',
            borderRadius: 7,
            padding: '10px 12px',
            pointerEvents: 'none',
            zIndex: 10,
            boxShadow: '0 12px 28px rgba(0, 0, 0, 0.62)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <strong style={{ fontSize: 13, color: 'var(--gold-bright)' }}>{localizePoe2NodeNameKo(hoveredNode)}</strong>
            <span className="meta-chip">
              {hoveredNode.kind === 'keystone' ? '키스톤' : hoveredNode.kind === 'jewel' ? '주얼 소켓'
                : hoveredNode.kind === 'notable' || hoveredNode.kind === 'ascNotable' ? '주요 노드'
                : hoveredNode.kind === 'start' || hoveredNode.kind === 'ascStart' ? '시작점' : '소형 노드'}
            </span>
          </div>
          {hoveredNode.stats.length > 0 && (
            <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: 'var(--text-secondary)' }}>
              {hoveredNode.stats.slice(0, 4).map((st, idx) => <div key={idx}>• {localizePoe2StatKo(st)}</div>)}
            </div>
          )}
          {hoveredJewel && (
            <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--border-subtle)', fontSize: 12, color: 'var(--jade)' }}>
              장착 중: {hoveredJewel.nameKo}
              {hoveredRadiusInfo && ` (반경 소형 ${hoveredRadiusInfo.smallCount} · 주요 ${hoveredRadiusInfo.notableCount})`}
            </div>
          )}
          {hoveredHeatmap && (
            <div className="num" style={{ marginTop: 6, paddingTop: 5, borderTop: '1px solid var(--border-subtle)', fontSize: 11.5, color: 'var(--gold-bright)' }}>
              {heatmapSourceLabel ? `${heatmapSourceLabel} · ` : ''}
              DPS {hoveredHeatmap.dpsGainPct >= 0 ? `+${hoveredHeatmap.dpsGainPct}` : hoveredHeatmap.dpsGainPct}% · EHP {hoveredHeatmap.ehpGainPct >= 0 ? `+${hoveredHeatmap.ehpGainPct}` : hoveredHeatmap.ehpGainPct}% ({hoveredHeatmap.pathLen}P)
            </div>
          )}
          {!allocatedSet.has(hoveredNode.id) && hoverPathSet.size > 0 && (
            <div style={{ marginTop: 5, fontSize: 12, color: 'var(--jade)', fontWeight: 600 }}>
              클릭 시 최단 경로 +{hoverPathSet.size}포인트 자동 배정
            </div>
          )}
          {allocatedSet.has(hoveredNode.id) && hoveredNode.kind !== 'start' && (
            <div style={{ marginTop: 6, fontSize: 12, color: 'var(--text-muted)' }}>
              {hoveredNode.kind === 'jewel' ? '클릭해 우측에서 주얼 교체 · 우클릭 해제' : '클릭 또는 우클릭으로 배정 해제'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
