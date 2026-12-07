import { useEffect, useMemo, useRef, useState } from 'react';
import { findAllocatedNodesInRadius, findShortestPassivePath } from '../engine/pob2Engine';
import type { Pob2SocketablesData, Pob2TreeData, Pob2TreeNode } from '../types/pob2';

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
  powerHighlightIds: Set<string>;
  onSelectNode: (nodeId: string) => void;
  onAllocatePath: (nodeIds: string[]) => void;
  onUnallocateNode: (nodeId: string) => void;
  onResetFocusMain?: () => void;
  height?: number;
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
  powerHighlightIds,
  onSelectNode,
  onAllocatePath,
  onUnallocateNode,
  onResetFocusMain,
  height = 460,
}: PassiveTreeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const [size, setSize] = useState({ width: 760, height });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const [camera, setCamera] = useState({ x: 0, y: 0, zoom: 0.045 });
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

  const jewelMap = useMemo(() => new Map(socketables.jewels.map((j) => [j.id, j])), [socketables]);

  // Visible node list for active mode (main tree + selected ascendancy nodes)
  const visibleNodes = useMemo(() => {
    const list: Pob2TreeNode[] = [];
    for (const n of Object.values(tree.nodes)) {
      if (focusMode === 'ascendancy') {
        if (asc && n.asc === asc.name) list.push(n);
      } else {
        if (!n.asc || (asc && n.asc === asc.name)) list.push(n);
      }
    }
    return list;
  }, [tree, focusMode, asc]);

  const visibleNodeSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  // Search matches across Korean/English name & stat lines
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return new Set<string>();
    const set = new Set<string>();
    for (const n of visibleNodes) {
      if (n.name.toLowerCase().includes(q) || n.stats.some((s) => s.toLowerCase().includes(q))) {
        set.add(n.id);
      }
    }
    return set;
  }, [visibleNodes, searchQuery]);

  // Hover shortest-path preview via real BFS
  const hoverPathSet = useMemo(() => {
    if (!hoveredId || allocatedSet.has(hoveredId) || !cls) return new Set<string>();
    const path = findShortestPassivePath(tree, allocatedSet, hoveredId, cls.startNodeId, asc?.startNodeId ?? null);
    return new Set(path);
  }, [tree, allocatedSet, hoveredId, cls, asc]);

  // Resize observer so canvas is always crisp at container width
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 100) {
        setSize({ width: Math.floor(rect.width), height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [height]);

  // Auto-center camera on starting class or ascendancy subtree ONLY when class, asc, or focusMode changes
  useEffect(() => {
    if (!cls) return;
    const { width: cw, height: ch } = sizeRef.current;
    if (focusMode === 'ascendancy' && asc?.startNodeId && tree.nodes[asc.startNodeId]) {
      const ascNodes = visibleNodes;
      if (ascNodes.length > 0) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const n of ascNodes) {
          if (n.x < minX) minX = n.x;
          if (n.x > maxX) maxX = n.x;
          if (n.y < minY) minY = n.y;
          if (n.y > maxY) maxY = n.y;
        }
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const span = Math.max(maxX - minX + 900, maxY - minY + 900, 1200);
        const z = Math.min(0.28, Math.max(0.08, Math.min(cw, ch) / span));
        setCamera({ x: cx, y: cy, zoom: z });
        return;
      }
    }
    const startNode = tree.nodes[cls.startNodeId];
    if (startNode) {
      // Frame class starting region & nearest allocated jewel socket cleanly together
      const firstJewelId = Object.keys(socketedJewels).find((id) => allocatedSet.has(id) && tree.nodes[id]);
      const jewelNode = firstJewelId ? tree.nodes[firstJewelId] : null;
      if (jewelNode) {
        setCamera({
          x: (startNode.x + jewelNode.x) / 2,
          y: (startNode.y + jewelNode.y) / 2,
          zoom: 0.056,
        });
      } else {
        setCamera({ x: startNode.x, y: startNode.y, zoom: 0.064 });
      }
    }
  }, [cls, asc, focusMode, tree, visibleNodes]);

  // Native non-passive wheel listener so zooming never scrolls the page or triggers passive listener warnings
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
      const nextZoom = Math.min(0.32, Math.max(0.028, cam.zoom * factor));
      const nextCamX = wx - (sx - curSize.width / 2) / nextZoom;
      const nextCamY = wy - (sy - curSize.height / 2) / nextZoom;
      setCamera({ x: nextCamX, y: nextCamY, zoom: nextZoom });
    };
    canvas.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onNativeWheel);
  }, []);

  // World <-> Screen coordinate conversions
  const worldToScreen = (wx: number, wy: number) => ({
    sx: (wx - camera.x) * camera.zoom + size.width / 2,
    sy: (wy - camera.y) * camera.zoom + size.height / 2,
  });

  const screenToWorld = (sx: number, sy: number) => ({
    wx: (sx - size.width / 2) / camera.zoom + camera.x,
    wy: (sy - size.height / 2) / camera.zoom + camera.y,
  });

  // 60fps Canvas Render Pass
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Deep Obsidian Radial Backdrop
    const bgGrad = ctx.createRadialGradient(
      size.width / 2,
      size.height / 2,
      30,
      size.width / 2,
      size.height / 2,
      Math.max(size.width, size.height) * 0.72,
    );
    bgGrad.addColorStop(0, '#141923');
    bgGrad.addColorStop(1, '#0b0e14');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size.width, size.height);

    const viewMinX = camera.x - size.width / (2 * camera.zoom) - 800;
    const viewMaxX = camera.x + size.width / (2 * camera.zoom) + 800;
    const viewMinY = camera.y - size.height / (2 * camera.zoom) - 800;
    const viewMaxY = camera.y + size.height / (2 * camera.zoom) + 800;

    // 2. Jewel Radius Circles (for Time-Lost / Against the Darkness / Controlled Metamorphosis)
    for (const [sockId, jewelId] of Object.entries(socketedJewels)) {
      if (!jewelId || !allocatedSet.has(sockId) || !visibleNodeSet.has(sockId)) continue;
      const jewel = jewelMap.get(jewelId);
      const sock = tree.nodes[sockId];
      if (!jewel || !sock || jewel.radius <= 0) continue;
      const { sx, sy } = worldToScreen(sock.x, sock.y);
      const sr = jewel.radius * camera.zoom;
      ctx.save();
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fillStyle = jewel.rarity === 'timelost' ? 'rgba(71, 201, 148, 0.08)' : 'rgba(212, 168, 83, 0.08)';
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = jewel.rarity === 'timelost' ? 'rgba(71, 201, 148, 0.6)' : 'rgba(212, 168, 83, 0.65)';
      ctx.stroke();
      ctx.restore();
    }

    // 3. Tree Edges (3 passes: dimmed unallocated -> hover preview path -> allocated golden paths)
    const drawEdge = (e: [string, string] | [string, string, number, number], stroke: string, widthPx: number) => {
      const a = tree.nodes[e[0]];
      const b = tree.nodes[e[1]];
      if (!a || !b) return;
      if (
        (a.x < viewMinX && b.x < viewMinX) ||
        (a.x > viewMaxX && b.x > viewMaxX) ||
        (a.y < viewMinY && b.y < viewMinY) ||
        (a.y > viewMaxY && b.y > viewMaxY)
      ) {
        return;
      }
      ctx.beginPath();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = widthPx;
      if (e.length === 4) {
        const gc = tree.groupCenters[String(e[2])];
        const orbR = tree.orbitRadii[e[3]] ?? 0;
        if (gc && orbR > 0) {
          const c = worldToScreen(gc[0], gc[1]);
          const a1 = Math.atan2(a.y - gc[1], a.x - gc[0]);
          const a2 = Math.atan2(b.y - gc[1], b.x - gc[0]);
          let diff = a2 - a1;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          ctx.arc(c.sx, c.sy, orbR * camera.zoom, a1, a2, diff < 0);
          ctx.stroke();
          return;
        }
      }
      const pa = worldToScreen(a.x, a.y);
      const pb = worldToScreen(b.x, b.y);
      ctx.moveTo(pa.sx, pa.sy);
      ctx.lineTo(pb.sx, pb.sy);
      ctx.stroke();
    };

    const previewEdges: typeof tree.edges = [];
    const activeEdges: typeof tree.edges = [];

    for (const e of tree.edges) {
      if (!visibleNodeSet.has(e[0]) || !visibleNodeSet.has(e[1])) continue;
      const aAlloc = allocatedSet.has(e[0]);
      const bAlloc = allocatedSet.has(e[1]);
      if (aAlloc && bAlloc) {
        activeEdges.push(e);
      } else if ((aAlloc || hoverPathSet.has(e[0])) && (bAlloc || hoverPathSet.has(e[1])) && (hoverPathSet.has(e[0]) || hoverPathSet.has(e[1]))) {
        previewEdges.push(e);
      } else {
        drawEdge(e, 'rgba(72, 86, 114, 0.34)', Math.max(0.85, 16 * camera.zoom));
      }
    }
    for (const e of previewEdges) {
      drawEdge(e, 'rgba(71, 201, 148, 0.85)', Math.max(1.8, 30 * camera.zoom));
    }
    for (const e of activeEdges) {
      drawEdge(e, '#d4a853', Math.max(2.1, 34 * camera.zoom));
    }

    // 4. Passive Nodes (4,903 real nodes culled to viewport!)
    const showLabels = camera.zoom >= 0.055;
    const labelQueue: Array<{ sx: number; sy: number; text: string; active: boolean; r: number }> = [];

    for (const n of visibleNodes) {
      if (n.x < viewMinX || n.x > viewMaxX || n.y < viewMinY || n.y > viewMaxY) continue;
      const { sx, sy } = worldToScreen(n.x, n.y);
      const alloc = allocatedSet.has(n.id);
      const inPreview = hoverPathSet.has(n.id);
      const isMatch = searchMatches.has(n.id);
      const isPower = powerHighlightIds.has(n.id);
      const isSelected = selectedNodeId === n.id;
      const isHovered = hoveredId === n.id;
      const hasJewel = n.kind === 'jewel' && Boolean(socketedJewels[n.id]);

      const baseWorldR =
        n.kind === 'start'
          ? 145
          : n.kind === 'keystone'
            ? 110
            : n.kind === 'notable' || n.kind === 'ascNotable' || n.kind === 'ascStart'
              ? 82
              : n.kind === 'jewel'
                ? 88
                : 46;
      const r = Math.max(n.kind === 'small' || n.kind === 'ascSmall' ? 2.6 : 4.6, baseWorldR * camera.zoom);

      // Beacon halo for search matches, power nodes, or socketed jewels
      if (isMatch || isPower || isSelected || isHovered || hasJewel) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + (isMatch ? 8 : 5), 0, Math.PI * 2);
        ctx.fillStyle = isMatch
          ? 'rgba(71, 201, 148, 0.28)'
          : isPower
            ? 'rgba(228, 189, 110, 0.28)'
            : hasJewel
              ? 'rgba(71, 201, 148, 0.24)'
              : 'rgba(245, 242, 236, 0.22)';
        ctx.fill();
      }

      ctx.beginPath();
      if (n.kind === 'jewel') {
        // Diamond Jewel Socket
        ctx.moveTo(sx, sy - r);
        ctx.lineTo(sx + r, sy);
        ctx.lineTo(sx, sy + r);
        ctx.lineTo(sx - r, sy);
        ctx.closePath();
      } else {
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }

      if (alloc) {
        ctx.fillStyle =
          n.kind === 'jewel'
            ? hasJewel
              ? '#47c994'
              : '#d4a853'
            : n.kind === 'keystone'
              ? '#f0ca7b'
              : '#d4a853';
      } else if (inPreview) {
        ctx.fillStyle = '#3ca97d';
      } else if (n.kind === 'start' && n.id === cls?.startNodeId) {
        ctx.fillStyle = '#d4a853';
      } else {
        ctx.fillStyle = n.kind === 'notable' || n.kind === 'keystone' || n.kind === 'ascNotable' ? '#1c2331' : '#131822';
      }
      ctx.fill();

      ctx.lineWidth = isHovered || isSelected ? 2.2 : alloc ? 1.6 : 1.1;
      ctx.strokeStyle =
        isHovered || isSelected
          ? '#f5f2ec'
          : isMatch
            ? '#5ee0a9'
            : n.kind === 'jewel'
              ? hasJewel
                ? '#6ef0ba'
                : '#47c994'
              : alloc
                ? '#f7e1af'
                : n.kind === 'keystone'
                  ? '#a38953'
                  : n.kind === 'notable' || n.kind === 'ascNotable'
                    ? '#697997'
                    : '#3b465c';
      ctx.stroke();

      // Queue clean labels for keystones, class start, jewel sockets, allocated notables, and hovered/matched nodes
      if (
        isHovered ||
        isSelected ||
        n.kind === 'keystone' ||
        (n.kind === 'start' && n.id === cls?.startNodeId) ||
        (n.kind === 'jewel' && (alloc || showLabels)) ||
        (showLabels && (n.kind === 'notable' || n.kind === 'ascNotable') && (alloc || isMatch || isPower || camera.zoom >= 0.085))
      ) {
        labelQueue.push({
          sx,
          sy,
          text:
            n.kind === 'start' && n.id === cls?.startNodeId
              ? `${cls.nameKo} 시작점`
              : n.kind === 'jewel' && hasJewel
                ? (jewelMap.get(socketedJewels[n.id])?.nameKo.split('(')[0]?.trim() || '주얼 장착됨')
                : n.name,
          active: alloc || isHovered || isSelected || isMatch,
          r,
        });
      }
    }

    // 5. Crisp Unboxed Dark-Halo Labels (ZERO overlapping clutter, capped cleanly)
    ctx.font = '600 11.5px Inter, "Noto Sans KR", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const drawnBoxes: Array<[number, number, number, number]> = [];
    for (const lbl of labelQueue.slice(0, 65)) {
      const w = ctx.measureText(lbl.text).width + 10;
      const h = 16;
      const lx = lbl.sx - w / 2;
      const ly = lbl.sy + lbl.r + 4;
      // Avoid label collisions automatically
      const overlaps = drawnBoxes.some(
        ([bx, by, bw, bh]) => lx < bx + bw && lx + w > bx && ly < by + bh && ly + h > by,
      );
      if (overlaps && !lbl.active) continue;
      drawnBoxes.push([lx, ly, w, h]);

      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(11, 14, 20, 0.94)';
      ctx.strokeText(lbl.text, lbl.sx, ly);
      ctx.fillStyle = lbl.active ? '#f5f2ec' : '#c6d0e3';
      ctx.fillText(lbl.text, lbl.sx, ly);
    }
  }, [
    tree,
    size,
    camera,
    visibleNodes,
    visibleNodeSet,
    allocatedSet,
    hoverPathSet,
    searchMatches,
    powerHighlightIds,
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
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { wx, wy } = screenToWorld(sx, sy);
    const maxDistWorld = Math.max(110, 15 / camera.zoom);
    let best: Pob2TreeNode | null = null;
    let bestDist = maxDistWorld * maxDistWorld;

    for (const n of visibleNodes) {
      const dx = n.x - wx;
      const dy = n.y - wy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDist) {
        bestDist = d2;
        best = n;
      }
    }
    return best;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      camX: camera.x,
      camY: camera.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect) {
      setMousePos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
      setCamera((c) => ({
        ...c,
        x: dragRef.current.camX - dx / c.zoom,
        y: dragRef.current.camY - dy / c.zoom,
      }));
      return;
    }
    const hit = hitTestNode(e.clientX, e.clientY);
    setHoveredId(hit?.id ?? null);
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasDrag = dragRef.current.moved;
    dragRef.current.active = false;
    dragRef.current.moved = false;
    if (wasDrag || e.button !== 0) return;

    const hit = hitTestNode(e.clientX, e.clientY);
    if (!hit || !cls) return;
    onSelectNode(hit.id);

    if (allocatedSet.has(hit.id)) {
      // If clicking an already-allocated jewel socket, keep it selected so user can swap jewels; otherwise unallocate on second click
      if (hit.kind !== 'jewel' && hit.kind !== 'start' && hit.kind !== 'ascStart') {
        onUnallocateNode(hit.id);
      }
    } else {
      const path = findShortestPassivePath(tree, allocatedSet, hit.id, cls.startNodeId, asc?.startNodeId ?? null);
      if (path.length > 0) onAllocatePath(path);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const hit = hitTestNode(e.clientX, e.clientY);
    if (hit && allocatedSet.has(hit.id)) {
      onUnallocateNode(hit.id);
    }
  };

  const hoveredNode = hoveredId ? tree.nodes[hoveredId] : null;
  const hoveredJewel = hoveredNode?.kind === 'jewel' ? jewelMap.get(socketedJewels[hoveredNode.id] || '') : null;
  const hoveredRadiusInfo =
    hoveredNode && hoveredJewel && hoveredJewel.radius > 0
      ? findAllocatedNodesInRadius(tree, allocatedSet, hoveredNode.id, hoveredJewel.radius)
      : null;

  return (
    <div ref={wrapRef} style={{ position: 'relative', width: '100%', height, overflow: 'hidden', userSelect: 'none' }}>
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

      {/* Empty Ascendancy Coordinate Notice (e.g., Shadow 1.0 before Dec 12 official tree sync) */}
      {focusMode === 'ascendancy' && visibleNodes.length === 0 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            background: 'rgba(11, 14, 20, 0.78)',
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
              쉐도우 1.0 전직 노드 좌표는 12월 12일 정식 오픈 직후 공식 트리 데이터 동기화 시 자동 반영됩니다.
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

      {/* Minimal Floating Zoom + Center Controls (bottom-right inside canvas, zero node obstruction) */}
      <div
        style={{
          position: 'absolute',
          right: 12,
          bottom: 12,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 3,
          background: 'rgba(15, 19, 27, 0.92)',
          border: '1px solid var(--border-default)',
          borderRadius: 6,
          padding: 3,
        }}
      >
        <button
          type="button"
          className="tree-zoom-btn"
          onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.028, c.zoom * 0.8) }))}
          aria-label="트리 축소"
        >
          −
        </button>
        <button
          type="button"
          className="tree-zoom-btn num"
          onClick={() => {
            if (cls && tree.nodes[cls.startNodeId]) {
              const s = tree.nodes[cls.startNodeId];
              setCamera({ x: s.x, y: s.y, zoom: 0.068 });
            }
          }}
          title="시작점으로 복귀"
        >
          {Math.round((camera.zoom / 0.068) * 100)}%
        </button>
        <button
          type="button"
          className="tree-zoom-btn"
          onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(0.32, c.zoom * 1.25) }))}
          aria-label="트리 확대"
        >
          +
        </button>
        <button
          type="button"
          className="tree-zoom-btn"
          onClick={() => setCamera({ x: 0, y: 0, zoom: 0.036 })}
          title="전체 패시브 트리 한눈에 보기"
        >
          전체
        </button>
      </div>

      {/* Subtle Bottom-Left Controls Hint */}
      <div
        style={{
          position: 'absolute',
          left: 12,
          bottom: 12,
          fontSize: 12,
          color: 'var(--text-muted)',
          background: 'rgba(13, 17, 24, 0.86)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 5,
          padding: '4px 9px',
          pointerEvents: 'none',
        }}
      >
        드래그 이동 · 휠 확대 · 좌클릭 최단 경로 배정 · 우클릭 해제
      </div>

      {/* Live Hover Node Tooltip */}
      {hoveredNode && (
        <div
          style={{
            position: 'absolute',
            left: Math.min(size.width - 280, Math.max(12, mousePos.x + 16)),
            top: Math.min(size.height - 150, Math.max(12, mousePos.y + 14)),
            width: 268,
            background: 'rgba(14, 18, 26, 0.96)',
            border: '1px solid var(--gold-border)',
            borderRadius: 7,
            padding: '10px 12px',
            pointerEvents: 'none',
            zIndex: 10,
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.55)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <strong style={{ fontSize: 13, color: 'var(--gold-bright)' }}>{hoveredNode.name}</strong>
            <span className="meta-chip">
              {hoveredNode.kind === 'keystone'
                ? '키스톤'
                : hoveredNode.kind === 'jewel'
                  ? '주얼 소켓'
                  : hoveredNode.kind === 'notable' || hoveredNode.kind === 'ascNotable'
                    ? '주요 노드'
                    : hoveredNode.kind === 'start' || hoveredNode.kind === 'ascStart'
                      ? '시작점'
                      : '소형 노드'}
            </span>
          </div>
          {hoveredNode.stats.length > 0 && (
            <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: 'var(--text-secondary)' }}>
              {hoveredNode.stats.slice(0, 5).map((st, idx) => (
                <div key={idx}>{st}</div>
              ))}
            </div>
          )}
          {hoveredJewel && (
            <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--border-subtle)', fontSize: 12, color: 'var(--jade)' }}>
              장착 중: {hoveredJewel.nameKo}
              {hoveredRadiusInfo && ` (반경 내 소형 ${hoveredRadiusInfo.smallCount} · 주요 ${hoveredRadiusInfo.notableCount})`}
            </div>
          )}
          {!allocatedSet.has(hoveredNode.id) && hoverPathSet.size > 0 && (
            <div style={{ marginTop: 6, fontSize: 12, color: 'var(--jade)', fontWeight: 600 }}>
              클릭 시 최단 경로 +{hoverPathSet.size} 포인트 자동 배정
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
