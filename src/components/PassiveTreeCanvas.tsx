import { passiveMatcher } from '../engine/passiveSearch';
import { useEffect, useMemo, useRef, useState, type DependencyList } from 'react';
import { planPassiveAllocation, type PassiveAllocationPlan } from '../engine/buildTreeExtras';
import { hitTestSpatial, prepareTreeRenderCache, renderTreeFrame } from '../engine/passiveTreeRender';
import { findAllocatedNodesInRadius } from '../engine/pob2Engine';
import { findTimelessNotableById } from '../engine/timelessCatalog';
import type {
  Pob2BuildState,
  Pob2SocketablesData,
  Pob2TreeData,
  Pob2TreeHeatmapResult,
  Pob2TreeNode,
  Pob2WeaponSetNodes,
} from '../types/pob2';
import type { Pob2TimelessSocketOverride, TimelessCatalog } from '../types/timeless';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';

type PassiveTreeCanvasProps = {
  tree: Pob2TreeData;
  socketables: Pob2SocketablesData;
  classId: string;
  ascendancyId: string;
  allocatedNodeIds: string[];
  socketedJewels: Record<string, string>;
  jewelItems?: Record<string, string>;
  timelessOverrides?: Record<string, Pob2TimelessSocketOverride>;
  timelessCatalog?: TimelessCatalog | null;
  searchQuery: string;
  focusMode: 'main' | 'ascendancy';
  selectedNodeId: string | null;
  focusNodeId?: string | null;
  focusNonce?: number;
  weaponSetNodes?: Pob2WeaponSetNodes;
  displayAllocatedNodeIds?: string[];
  displayWeaponSetNodes?: Pob2WeaponSetNodes;
  treeEditMode?: 'main' | 'ws1' | 'ws2' | 'ws3';
  viewFilter?: 'all' | 'set1' | 'set2' | 'set3';
  anointedNodeId?: string | null;
  variantOverrides?: Record<string, string>;
  powerHighlightIds: Set<string>;
  proposalAddedIds?: Set<string>;
  proposalRemovedIds?: Set<string>;
  proposalMovedIds?: Set<string>;
  proposalRentTempIds?: Set<string>;
  heatmap?: Pob2TreeHeatmapResult | null;
  heatmapSourceLabel?: string;
  onSelectNode: (nodeId: string) => void;
  onAllocatePath: (nodeIds: string[]) => void;
  onUnallocateNode: (nodeId: string) => void;
  onAllocateWeaponSetNode?: (setNum: 1 | 2 | 3, nodeId: string) => void;
  onUnallocateWeaponSetNode?: (setNum: 1 | 2 | 3, nodeId: string) => void;
  onAllocationError?: (errorKo: string) => void;
  onResetFocusMain?: () => void;
} & ({ readOnly: true; allocationState?: never } | { readOnly?: false; allocationState: Pob2BuildState });

/** Runs `draw` on the next animation frame after `deps` change, so bursts of updates paint once. */
function useAnimationFrameEffect(draw: () => void, deps: DependencyList): void {
  useEffect(() => {
    const frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, deps);
}

export function PassiveTreeCanvas({
  tree,
  socketables,
  classId,
  ascendancyId,
  allocatedNodeIds,
  socketedJewels,
  jewelItems,
  timelessOverrides,
  timelessCatalog,
  searchQuery,
  focusMode,
  selectedNodeId,
  focusNodeId,
  focusNonce,
  weaponSetNodes,
  displayAllocatedNodeIds,
  displayWeaponSetNodes,
  treeEditMode = 'main',
  viewFilter = 'all',
  allocationState,
  anointedNodeId,
  variantOverrides,
  powerHighlightIds,
  proposalAddedIds,
  proposalRemovedIds,
  proposalMovedIds,
  proposalRentTempIds,
  heatmap = null,
  heatmapSourceLabel,
  onSelectNode,
  onAllocatePath,
  onUnallocateNode,
  onAllocateWeaponSetNode,
  onUnallocateWeaponSetNode,
  onAllocationError,
  onResetFocusMain,
  readOnly,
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
  const displayAllocatedSet = useMemo(() => new Set(displayAllocatedNodeIds ?? allocatedNodeIds), [displayAllocatedNodeIds, allocatedNodeIds]);
  const currentWs1Set = useMemo(() => new Set(weaponSetNodes?.set1 ?? []), [weaponSetNodes]);
  const currentWs2Set = useMemo(() => new Set(weaponSetNodes?.set2 ?? []), [weaponSetNodes]);
  const currentWs3Set = useMemo(() => new Set(weaponSetNodes?.set3 ?? []), [weaponSetNodes]);
  const ws1Set = useMemo(() => new Set(viewFilter !== 'all' && viewFilter !== 'set1' ? [] : displayWeaponSetNodes?.set1 ?? weaponSetNodes?.set1 ?? []), [displayWeaponSetNodes, weaponSetNodes, viewFilter]);
  const ws2Set = useMemo(() => new Set(viewFilter !== 'all' && viewFilter !== 'set2' ? [] : displayWeaponSetNodes?.set2 ?? weaponSetNodes?.set2 ?? []), [displayWeaponSetNodes, weaponSetNodes, viewFilter]);
  const ws3Set = useMemo(() => new Set(viewFilter !== 'all' && viewFilter !== 'set3' ? [] : displayWeaponSetNodes?.set3 ?? weaponSetNodes?.set3 ?? []), [displayWeaponSetNodes, weaponSetNodes, viewFilter]);
  const effectiveAllocForHover = useMemo(() => {
    if (treeEditMode === 'ws1') return new Set([...allocatedNodeIds, ...(weaponSetNodes?.set1 ?? [])]);
    if (treeEditMode === 'ws2') return new Set([...allocatedNodeIds, ...(weaponSetNodes?.set2 ?? [])]);
    if (treeEditMode === 'ws3') return new Set([...allocatedNodeIds, ...(weaponSetNodes?.set3 ?? [])]);
    return allocatedSet;
  }, [treeEditMode, allocatedNodeIds, weaponSetNodes, allocatedSet]);
  const jewelMap = useMemo(() => new Map(socketables.jewels.map((j) => [j.id, j])), [socketables]);

  const renderCache = useMemo(
    () => prepareTreeRenderCache(tree, focusMode, asc?.name ?? null, variantOverrides),
    [tree, focusMode, asc, variantOverrides],
  );
  const visibleNodes = renderCache.visibleNodes;

  const searchMatches = useMemo(() => {
    if (!searchQuery.trim()) return new Set<string>();
    return new Set(visibleNodes.filter(passiveMatcher(searchQuery)).map(n => n.id));
  }, [visibleNodes, searchQuery]);

  // Use the validating planner for previews too; raw-tree BFS can cross a hidden choice branch.
  const hoverPlan = useMemo<PassiveAllocationPlan | null>(() => {
    if (readOnly || !hoveredId || !cls) return null;
    return planPassiveAllocation(tree, allocationState, {
      scope: treeEditMode === 'ws1' ? 'set1' : treeEditMode === 'ws2' ? 'set2' : treeEditMode === 'ws3' ? 'set3' : 'shared',
      targetNodeId: hoveredId,
      allowSharedPromotion: treeEditMode !== 'main',
    });
  }, [tree, allocationState, hoveredId, cls, treeEditMode, readOnly]);
  const hoverPathSet = useMemo(() => {
    if (readOnly || !hoveredId || effectiveAllocForHover.has(hoveredId) || !cls) return new Set<string>();
    if (hoverPlan?.ok) return new Set(hoverPlan.path);
    return new Set<string>();
  }, [effectiveAllocForHover, hoveredId, cls, hoverPlan, readOnly]);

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

    if (mainAllocNodes.length >= 4) fitNodes([startNode, ...mainAllocNodes], 3000, 4600, 0.055, 0.115);
    else setCamera({ x: startNode.x, y: startNode.y, zoom: 0.095 });
  };

  useEffect(() => {
    centerOnClass();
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
      const delta = Math.max(-180, Math.min(180, e.deltaY));
      const factor = Math.exp(-delta * 0.0018);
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

  // Resize backing buffer only on dimension change to avoid reallocating every frame.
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
      allocatedSet: displayAllocatedSet,
      ws1Set,
      ws2Set,
      ws3Set,
      effectiveAllocForHover,
      anointedNodeId,
      hoverPathSet,
      searchMatches,
      powerHighlightIds,
      proposalAddedIds,
      proposalRemovedIds,
      proposalMovedIds,
      proposalRentTempIds,
      heatmap,
      selectedNodeId,
      hoveredId,
      socketedJewels,
      jewelItems,
      timelessOverrides,
      jewelMap,
      cls,
    });
  }, [
    tree,
    size,
    camera,
    focusMode,
    renderCache,
    displayAllocatedSet,
    ws1Set,
    ws2Set,
    ws3Set,
    effectiveAllocForHover,
    anointedNodeId,
    hoverPathSet,
    searchMatches,
    powerHighlightIds,
    proposalAddedIds,
    proposalRemovedIds,
    proposalMovedIds,
    proposalRentTempIds,
    heatmap,
    selectedNodeId,
    hoveredId,
    socketedJewels,
    jewelItems,
    timelessOverrides,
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

  const activateNode = (hit: Pob2TreeNode) => {
    if (!hit || !cls) return;
    onSelectNode(hit.id);
    if (readOnly) return;

    if (treeEditMode !== 'main') {
      const setNum: 1 | 2 | 3 = treeEditMode === 'ws1' ? 1 : treeEditMode === 'ws2' ? 2 : 3;
      const inWs = setNum === 1 ? currentWs1Set.has(hit.id) : setNum === 2 ? currentWs2Set.has(hit.id) : currentWs3Set.has(hit.id);
      if (inWs) onUnallocateWeaponSetNode?.(setNum, hit.id);
      else if (!allocatedSet.has(hit.id)) onAllocateWeaponSetNode?.(setNum, hit.id);
      return;
    }

    if (allocatedSet.has(hit.id)) {
      // Left-clicking an already allocated node selects it for safe inspection (attribute choice / jewel / details).
      // Use right-click or the "이 노드 배정 해제" button in the detail panel to unallocate without accidental misclicks.
      return;
    } else {
      const plan = planPassiveAllocation(tree, allocationState, { scope: 'shared', targetNodeId: hit.id });
      if (plan.ok && plan.path.length > 0) onAllocatePath(plan.path);
      else if (!plan.ok && plan.errorKo) onAllocationError?.(plan.errorKo);
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasDrag = dragRef.current.moved;
    dragRef.current.active = false;
    dragRef.current.moved = false;
    if (wasDrag || e.button !== 0) return;

    const hit = hitTestNode(e.clientX, e.clientY);
    if (hit) activateNode(hit);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (readOnly) return;
    const hit = hitTestNode(e.clientX, e.clientY);
    if (!hit) return;
    if ((treeEditMode === 'ws1' && currentWs1Set.has(hit.id)) || (treeEditMode === 'ws2' && currentWs2Set.has(hit.id)) || (treeEditMode === 'ws3' && currentWs3Set.has(hit.id))) {
      onUnallocateWeaponSetNode?.(treeEditMode === 'ws1' ? 1 : treeEditMode === 'ws2' ? 2 : 3, hit.id);
    } else if (allocatedSet.has(hit.id)) {
      onUnallocateNode(hit.id);
    } else if (currentWs1Set.has(hit.id)) {
      onUnallocateWeaponSetNode?.(1, hit.id);
    } else if (currentWs2Set.has(hit.id)) {
      onUnallocateWeaponSetNode?.(2, hit.id);
    } else if (currentWs3Set.has(hit.id)) {
      onUnallocateWeaponSetNode?.(3, hit.id);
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
        tabIndex={0}
        role="img"
        aria-label={readOnly ? '공식 1.0 패시브 트리. 노드를 선택하면 상세 정보를 볼 수 있습니다.' : `패시브 트리. 현재 배정 소속: ${treeEditMode === 'main' ? '공용' : treeEditMode === 'ws1' ? '무기 세트 I' : treeEditMode === 'ws2' ? '무기 세트 II' : '무기 세트 III'}. 검색이나 상세 패널에서 노드를 선택한 뒤 Enter로 배정할 수 있습니다.`}
        style={{ display: 'block', width: '100%', height: '100%', cursor: hoveredId ? 'pointer' : 'grab' }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          dragRef.current.active = false;
          setHoveredId(null);
        }}
        onContextMenu={handleContextMenu}
        onKeyDown={(event) => {
          if ((event.key === 'Enter' || event.key === ' ') && selectedNodeId && tree.nodes[selectedNodeId]) {
            event.preventDefault();
            activateNode(tree.nodes[selectedNodeId]);
          }
        }}
      />

      <div
        aria-live="polite"
        style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 }}
      >
        공용은 금색, 무기 세트 I은 빨강과 I 표식, 무기 세트 II는 초록과 II 표식입니다.
      </div>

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
              현재 트리 번들에는 이 전직의 배정 가능한 노드가 없습니다. 설정에서 전문가 모드를 켜면 공개된 1.0 전직 미리보기 도판을 함께 확인할 수 있습니다.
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
            ...(mousePos.y > size.height * 0.55
              ? { bottom: Math.max(12, size.height - mousePos.y + 14) }
              : { top: Math.min(size.height - 170, Math.max(12, mousePos.y + 14)) }),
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
              {hoveredNode.stats.length > 4 && (
                <div style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                  … 외 {hoveredNode.stats.length - 4}개 옵션 (클릭해 전체 보기)
                </div>
              )}
            </div>
          )}
          {hoveredJewel && (
            <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--border-subtle)', fontSize: 12, color: 'var(--jade)' }}>
              장착 중: {hoveredJewel.nameKo}
              {hoveredRadiusInfo && ` (반경 소형 ${hoveredRadiusInfo.smallCount} · 주요 ${hoveredRadiusInfo.notableCount})`}
            </div>
          )}
          {hoveredNode.kind === 'jewel' && timelessOverrides?.[hoveredNode.id] && (
            <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--border-subtle)', fontSize: 12, color: '#c4b5fd' }}>
              군단주얼: {timelessOverrides[hoveredNode.id].family === 'heroic' ? '영웅적인 비극' : '죽지 않는 증오'} #{timelessOverrides[hoveredNode.id].seed} ({timelessOverrides[hoveredNode.id].leader})
              {Object.keys(timelessOverrides[hoveredNode.id].conqueredNotables).length > 0 &&
                ` · 정복 주요 ${Object.keys(timelessOverrides[hoveredNode.id].conqueredNotables).length}개`}
            </div>
          )}
          {(() => {
            if (!timelessOverrides || hoveredNode.kind !== 'notable') return null;
            for (const [sockId, ovr] of Object.entries(timelessOverrides)) {
              if (!allocatedSet.has(sockId)) continue;
              const legionId = ovr.conqueredNotables[hoveredNode.id];
              if (!legionId) continue;
              const info = timelessCatalog ? findTimelessNotableById(timelessCatalog, legionId) : null;
              return (
                <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--border-subtle)', fontSize: 12 }}>
                  <div style={{ color: '#c4b5fd', fontWeight: 600 }}>
                    정복됨 → {info ? `${info.nameKo} (${info.nameEn})` : legionId}
                  </div>
                  {info?.statsKo.slice(0, 3).map((st, idx) => (
                    <div key={idx} style={{ color: 'var(--jade-bright)', fontSize: 11.5 }}>• {st}</div>
                  ))}
                </div>
              );
            }
            return null;
          })()}
          {hoveredHeatmap && (
            <div className="num" style={{ marginTop: 6, paddingTop: 5, borderTop: '1px solid var(--border-subtle)', fontSize: 11.5, color: 'var(--gold-bright)' }}>
              {heatmapSourceLabel ? `${heatmapSourceLabel} · ` : ''}
              DPS {hoveredHeatmap.dpsGainPct >= 0 ? `+${hoveredHeatmap.dpsGainPct}` : hoveredHeatmap.dpsGainPct}% · EHP {hoveredHeatmap.ehpGainPct >= 0 ? `+${hoveredHeatmap.ehpGainPct}` : hoveredHeatmap.ehpGainPct}% ({hoveredHeatmap.pathLen}P)
            </div>
          )}
          {hoverPlan?.ok && (hoverPlan.added.length > 0 || hoverPlan.promotions.length > 0) && (
            <div style={{ marginTop: 5, fontSize: 12, color: 'var(--jade)', fontWeight: 600 }}>
              경로 {hoverPlan.path.length}노드 · 일반 추가 지출 {Math.max(0, hoverPlan.usageAfter.ordinarySpent - hoverPlan.usageBefore.ordinarySpent)}P
              {treeEditMode !== 'main' && ` · ${treeEditMode === 'ws1' ? 'I' : treeEditMode === 'ws2' ? 'II' : 'III'} 전용 ${hoverPlan.setAdded.length}P`}
              {hoverPlan.promotions.length > 0 && ` · 공용 승격 ${hoverPlan.promotions.length}개`}
            </div>
          )}
          {hoverPlan && !hoverPlan.ok && !effectiveAllocForHover.has(hoveredNode.id) && (
            <div style={{ marginTop: 5, fontSize: 11.5, color: '#f08080' }}>
              {hoverPlan.errorKo}
            </div>
          )}
          {allocatedSet.has(hoveredNode.id) && hoveredNode.kind !== 'start' && (
            <div style={{ marginTop: 6, fontSize: 12, color: 'var(--text-muted)' }}>
              {hoveredNode.kind === 'jewel'
                ? '클릭해 우측에서 주얼 교체 · 우클릭 해제'
                : '클릭해 상세 확인 · 우클릭으로 배정 해제'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
