import { useEffect, useMemo, useRef, useState, type DependencyList } from 'react';
import { findAllocatedNodesInRadius, findShortestPassivePath } from '../engine/pob2Engine';
import type { Pob2SocketablesData, Pob2TreeData, Pob2TreeNode, Pob2WeaponSetNodes } from '../types/pob2';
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

  // Visible nodes for active mode (strictly separate main tree and ascendancy wheel like in-game PoE 2)
  const visibleNodes = useMemo(() => {
    const list: Pob2TreeNode[] = [];
    for (const n of Object.values(tree.nodes)) {
      if (focusMode === 'ascendancy') {
        if (asc && n.asc === asc.name) list.push(n);
      } else {
        if (!n.asc) list.push(n);
      }
    }
    return list;
  }, [tree, focusMode, asc]);

  const visibleNodeSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  // Precompute passive cluster backdrop discs (PoE 2 / PoB2 radial wheel plates)
  const clusterDiscs = useMemo(() => {
    const byGroup = new Map<number, { maxR: number; count: number; cx: number; cy: number }>();
    for (const n of visibleNodes) {
      if (n.kind === 'start') continue;
      const gc = tree.groupCenters[String(n.group)];
      if (!gc) continue;
      const r = Math.hypot(n.x - gc[0], n.y - gc[1]);
      const entry = byGroup.get(n.group);
      if (!entry) {
        byGroup.set(n.group, { maxR: r, count: 1, cx: gc[0], cy: gc[1] });
      } else {
        entry.count++;
        if (r > entry.maxR) entry.maxR = r;
      }
    }
    const discs: Array<{ cx: number; cy: number; r: number }> = [];
    for (const entry of byGroup.values()) {
      if (entry.count >= 3 && entry.maxR >= 120 && entry.maxR <= 900) {
        discs.push({ cx: entry.cx, cy: entry.cy, r: entry.maxR + 115 });
      }
    }
    return discs;
  }, [tree, visibleNodes]);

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

  // Hover shortest-path preview via real BFS
  const hoverPathSet = useMemo(() => {
    if (!hoveredId || effectiveAllocForHover.has(hoveredId) || !cls) return new Set<string>();
    const path = findShortestPassivePath(tree, effectiveAllocForHover, hoveredId, cls.startNodeId, asc?.startNodeId ?? null);
    return new Set(path);
  }, [tree, effectiveAllocForHover, hoveredId, cls, asc]);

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
    if (focusMode === 'ascendancy') {
      if (visibleNodes.length > 0) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const n of visibleNodes) {
          if (n.x < minX) minX = n.x;
          if (n.x > maxX) maxX = n.x;
          if (n.y < minY) minY = n.y;
          if (n.y > maxY) maxY = n.y;
        }
        const spanX = Math.max(maxX - minX + 1200, 1800);
        const spanY = Math.max(maxY - minY + 1200, 1800);
        const z = Math.min(0.24, Math.max(0.06, Math.min(cw / spanX, ch / spanY)));
        setCamera({ x: (minX + maxX) / 2, y: (minY + maxY) / 2, zoom: z });
        return;
      }
    }

    const startNode = tree.nodes[cls.startNodeId];
    if (!startNode) return;
    const mainAllocNodes = allocatedNodeIds
      .map((id) => tree.nodes[id])
      .filter((n): n is Pob2TreeNode => Boolean(n && !n.asc));

    if (mainAllocNodes.length >= 4) {
      let minX = startNode.x, maxX = startNode.x, minY = startNode.y, maxY = startNode.y;
      for (const n of mainAllocNodes) {
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const spanX = Math.max(maxX - minX + 3400, 5200);
      const spanY = Math.max(maxY - minY + 3400, 5200);
      const z = Math.min(0.11, Math.max(0.048, Math.min(cw / spanX, ch / spanY)));
      setCamera({ x: cx, y: cy, zoom: z });
    } else {
      setCamera({ x: startNode.x * 1.65, y: startNode.y * 1.65, zoom: 0.064 });
    }
  };

  useEffect(() => {
    centerOnClass();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cls, asc, focusMode, tree]);

  // Smooth camera jump when the user jumps to a matched search node or picks a node from Ctrl+K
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
      const nextCamX = wx - (sx - curSize.width / 2) / nextZoom;
      const nextCamY = wy - (sy - curSize.height / 2) / nextZoom;
      setCamera({ x: nextCamX, y: nextCamY, zoom: nextZoom });
    };
    canvas.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onNativeWheel);
  }, []);

  const worldToScreen = (wx: number, wy: number) => ({
    sx: (wx - camera.x) * camera.zoom + size.width / 2,
    sy: (wy - camera.y) * camera.zoom + size.height / 2,
  });

  const screenToWorld = (sx: number, sy: number) => ({
    wx: (sx - size.width / 2) / camera.zoom + camera.x,
    wy: (sy - size.height / 2) / camera.zoom + camera.y,
  });

  // Passive tree render pass, coalesced to one draw per animation frame. Nothing is drawn while
  // the window is hidden, because the browser holds animation frames until it is shown again.
  useAnimationFrameEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Nocturnal PoE 2 Slate-Obsidian Vignette
    const bgGrad = ctx.createRadialGradient(
      size.width / 2,
      size.height / 2,
      20,
      size.width / 2,
      size.height / 2,
      Math.max(size.width, size.height) * 0.78,
    );
    bgGrad.addColorStop(0, '#121722');
    bgGrad.addColorStop(0.6, '#0c1017');
    bgGrad.addColorStop(1, '#080a0f');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size.width, size.height);

    const viewMinX = camera.x - size.width / (2 * camera.zoom) - 1200;
    const viewMaxX = camera.x + size.width / (2 * camera.zoom) + 1200;
    const viewMinY = camera.y - size.height / (2 * camera.zoom) - 1200;
    const viewMaxY = camera.y + size.height / (2 * camera.zoom) + 1200;

    // 2. Central PoE 2 Class Wheel Medallion at (0,0) in main mode
    if (focusMode === 'main') {
      const c0 = worldToScreen(0, 0);
      const outerR = 1490 * camera.zoom;
      if (c0.sx + outerR > -40 && c0.sx - outerR < size.width + 40 && c0.sy + outerR > -40 && c0.sy - outerR < size.height + 40) {
        ctx.save();
        // Recessed ornate class compass disc
        const hubGrad = ctx.createRadialGradient(c0.sx, c0.sy, outerR * 0.15, c0.sx, c0.sy, outerR);
        hubGrad.addColorStop(0, 'rgba(38, 33, 24, 0.42)');
        hubGrad.addColorStop(0.75, 'rgba(20, 24, 34, 0.52)');
        hubGrad.addColorStop(1, 'rgba(13, 17, 25, 0.08)');
        ctx.beginPath();
        ctx.arc(c0.sx, c0.sy, outerR, 0, Math.PI * 2);
        ctx.fillStyle = hubGrad;
        ctx.fill();

        // Double antique-gold compass rings
        ctx.strokeStyle = 'rgba(196, 158, 92, 0.24)';
        ctx.lineWidth = Math.max(1, 22 * camera.zoom);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(c0.sx, c0.sy, outerR * 0.72, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(196, 158, 92, 0.14)';
        ctx.lineWidth = Math.max(0.8, 12 * camera.zoom);
        ctx.stroke();

        // 6 class-wedge compass spokes
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k * Math.PI) / 3 + Math.PI / 6;
          ctx.moveTo(c0.sx + Math.cos(ang) * outerR * 0.34, c0.sy + Math.sin(ang) * outerR * 0.34);
          ctx.lineTo(c0.sx + Math.cos(ang) * outerR * 0.98, c0.sy + Math.sin(ang) * outerR * 0.98);
        }
        ctx.strokeStyle = 'rgba(196, 158, 92, 0.12)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Recessed Dark-Stone Cluster Backdrop Plates (PoE 2 radial wheel plates)
    ctx.save();
    for (const disc of clusterDiscs) {
      if (disc.cx + disc.r < viewMinX || disc.cx - disc.r > viewMaxX || disc.cy + disc.r < viewMinY || disc.cy - disc.r > viewMaxY) {
        continue;
      }
      const p = worldToScreen(disc.cx, disc.cy);
      const sr = disc.r * camera.zoom;
      if (sr < 6) continue;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, sr, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 26, 37, 0.62)';
      ctx.fill();
      ctx.lineWidth = 0.85;
      ctx.strokeStyle = 'rgba(84, 98, 124, 0.16)';
      ctx.stroke();
    }
    ctx.restore();

    // 4. Translucent Jewel Radius Rings (Time-Lost / Against the Darkness)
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
      ctx.fillStyle = jewel.rarity === 'timelost' ? 'rgba(71, 201, 148, 0.085)' : 'rgba(212, 168, 83, 0.085)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = jewel.rarity === 'timelost' ? 'rgba(71, 201, 148, 0.68)' : 'rgba(224, 180, 92, 0.7)';
      ctx.stroke();
      ctx.restore();
    }

    // 5. Exact PoB2 Curved & Straight Connectors (matching PassiveTree.lua:BuildConnector!)
    const traceEdge = (e: [string, string] | [string, string, number, number]): boolean => {
      const a = tree.nodes[e[0]];
      const b = tree.nodes[e[1]];
      if (!a || !b) return false;
      if (
        (a.x < viewMinX && b.x < viewMinX) ||
        (a.x > viewMaxX && b.x > viewMaxX) ||
        (a.y < viewMinY && b.y < viewMinY) ||
        (a.y > viewMaxY && b.y > viewMaxY)
      ) {
        return false;
      }
      ctx.beginPath();
      if (e.length === 4) {
        if (e[2] === 0) {
          // Signed inter-group / highway orbit arc from official PoB2 BuildConnector
          const connOrbit = e[3];
          const orbR = tree.orbitRadii[Math.abs(connOrbit)] ?? 0;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          if (orbR > 0 && dist > 1 && dist < orbR * 2) {
            const perp = Math.sqrt(orbR * orbR - (dist * dist) / 4) * (connOrbit > 0 ? 1 : -1);
            const cx = a.x + dx / 2 + perp * (dy / dist);
            const cy = a.y + dy / 2 - perp * (dx / dist);
            const c = worldToScreen(cx, cy);
            const a1 = Math.atan2(a.y - cy, a.x - cx);
            const a2 = Math.atan2(b.y - cy, b.x - cx);
            let diff = a2 - a1;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            ctx.arc(c.sx, c.sy, orbR * camera.zoom, a1, a2, diff < 0);
            return true;
          }
        } else {
          // Same-group circular orbit arc around groupCenters[group]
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
            return true;
          }
        }
      }
      const pa = worldToScreen(a.x, a.y);
      const pb = worldToScreen(b.x, b.y);
      ctx.moveTo(pa.sx, pa.sy);
      ctx.lineTo(pb.sx, pb.sy);
      return true;
    };

    const previewEdges: typeof tree.edges = [];
    const activeEdges: typeof tree.edges = [];
    const ws1Edges: typeof tree.edges = [];
    const ws2Edges: typeof tree.edges = [];

    // Pass 5a: Calm unallocated web
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(78, 92, 118, 0.36)';
    ctx.lineWidth = Math.max(1.05, 18 * camera.zoom);
    for (const e of tree.edges) {
      if (!visibleNodeSet.has(e[0]) || !visibleNodeSet.has(e[1])) continue;
      const aAlloc = allocatedSet.has(e[0]);
      const bAlloc = allocatedSet.has(e[1]);
      const aWs1 = ws1Set.has(e[0]);
      const bWs1 = ws1Set.has(e[1]);
      const aWs2 = ws2Set.has(e[0]);
      const bWs2 = ws2Set.has(e[1]);
      if (aAlloc && bAlloc) {
        activeEdges.push(e);
      } else if ((aWs1 || aAlloc) && (bWs1 || bAlloc) && (aWs1 || bWs1)) {
        ws1Edges.push(e);
      } else if ((aWs2 || aAlloc) && (bWs2 || bAlloc) && (aWs2 || bWs2)) {
        ws2Edges.push(e);
      } else if (
        (effectiveAllocForHover.has(e[0]) || hoverPathSet.has(e[0])) &&
        (effectiveAllocForHover.has(e[1]) || hoverPathSet.has(e[1])) &&
        (hoverPathSet.has(e[0]) || hoverPathSet.has(e[1]))
      ) {
        previewEdges.push(e);
      } else if (traceEdge(e)) {
        ctx.stroke();
      }
    }

    // Pass 5b: Emerald hover shortest-path preview
    for (const e of previewEdges) {
      if (!traceEdge(e)) continue;
      ctx.strokeStyle = 'rgba(71, 201, 148, 0.28)';
      ctx.lineWidth = Math.max(5.5, 86 * camera.zoom);
      ctx.stroke();
      ctx.strokeStyle = '#58dfa8';
      ctx.lineWidth = Math.max(2.1, 34 * camera.zoom);
      ctx.stroke();
    }

    // Pass 5b-ws: Weapon Set I (crimson-amber) & Weapon Set II (jade-cyan) routes
    for (const e of ws1Edges) {
      if (!traceEdge(e)) continue;
      ctx.strokeStyle = 'rgba(226, 109, 90, 0.30)';
      ctx.lineWidth = Math.max(5.8, 90 * camera.zoom);
      ctx.stroke();
      ctx.strokeStyle = '#f08675';
      ctx.lineWidth = Math.max(2.2, 36 * camera.zoom);
      ctx.stroke();
    }
    for (const e of ws2Edges) {
      if (!traceEdge(e)) continue;
      ctx.strokeStyle = 'rgba(79, 209, 165, 0.30)';
      ctx.lineWidth = Math.max(5.8, 90 * camera.zoom);
      ctx.stroke();
      ctx.strokeStyle = '#6fe6be';
      ctx.lineWidth = Math.max(2.2, 36 * camera.zoom);
      ctx.stroke();
    }

    // Pass 5c: Illuminated PoE 2 burnished-gold active route (outer bloom + bright gold core)
    for (const e of activeEdges) {
      if (!traceEdge(e)) continue;
      ctx.strokeStyle = 'rgba(218, 174, 86, 0.30)';
      ctx.lineWidth = Math.max(6.2, 95 * camera.zoom);
      ctx.stroke();
      ctx.strokeStyle = '#e8c170';
      ctx.lineWidth = Math.max(2.4, 38 * camera.zoom);
      ctx.stroke();
    }

    // 6. Authentic PoE 2 Passive Node Medallions (5 distinct silhouettes)
    const labelQueue: Array<{ sx: number; sy: number; text: string; priority: number; active: boolean; r: number }> = [];

    // Draw small unallocated nodes first, then notables/keystones/jewels, then allocated nodes on top!
    const drawNode = (n: Pob2TreeNode) => {
      if (n.x < viewMinX || n.x > viewMaxX || n.y < viewMinY || n.y > viewMaxY) return;
      const { sx, sy } = worldToScreen(n.x, n.y);
      const alloc = allocatedSet.has(n.id);
      const inWs1 = ws1Set.has(n.id);
      const inWs2 = ws2Set.has(n.id);
      const isAnointed = anointedNodeId === n.id;
      const inPreview = hoverPathSet.has(n.id);
      const isMatch = searchMatches.has(n.id);
      const isPower = powerHighlightIds.has(n.id);
      const isSelected = selectedNodeId === n.id;
      const isHovered = hoveredId === n.id;
      const isActiveStart = n.kind === 'start' && n.id === cls?.startNodeId;
      const hasJewel = n.kind === 'jewel' && Boolean(socketedJewels[n.id]);

      const baseWorldR =
        n.kind === 'start'
          ? 140
          : n.kind === 'keystone'
            ? 102
            : n.kind === 'jewel'
              ? 88
              : n.kind === 'notable' || n.kind === 'ascNotable' || n.kind === 'ascStart'
                ? 76
                : 42;
      const r = Math.max(
        n.kind === 'small' || n.kind === 'ascSmall' ? 2.5 : n.kind === 'notable' ? 4.8 : 6.0,
        baseWorldR * camera.zoom,
      );

      // Soft bloom halo for allocated keystones/notables/starts, search matches, power nodes, anoint, or socketed jewels
      if (isAnointed || inWs1 || inWs2 || isMatch || isPower || isSelected || isHovered || hasJewel || isActiveStart || (alloc && n.kind !== 'small')) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + (isAnointed ? 9 : isMatch ? 8 : isActiveStart ? 7 : 4.5), 0, Math.PI * 2);
        ctx.fillStyle = isAnointed
          ? 'rgba(192, 132, 252, 0.36)'
          : isMatch
            ? 'rgba(71, 201, 148, 0.34)'
            : inWs1
              ? 'rgba(226, 109, 90, 0.28)'
              : inWs2
                ? 'rgba(79, 209, 165, 0.28)'
                : hasJewel
                  ? 'rgba(71, 201, 148, 0.28)'
                  : isPower
                    ? 'rgba(228, 189, 110, 0.30)'
                    : isHovered || isSelected
                      ? 'rgba(245, 242, 236, 0.26)'
                      : 'rgba(224, 180, 92, 0.22)';
        ctx.fill();
      }

      // Outer Silhouette
      ctx.beginPath();
      if (n.kind === 'jewel') {
        // Ornate rotated square diamond Jewel Socket
        ctx.moveTo(sx, sy - r * 1.12);
        ctx.lineTo(sx + r * 1.12, sy);
        ctx.lineTo(sx, sy + r * 1.12);
        ctx.lineTo(sx - r * 1.12, sy);
        ctx.closePath();
      } else if (n.kind === 'keystone') {
        // Ornate 8-point octagonal Keystone seal
        for (let k = 0; k < 8; k++) {
          const ang = (k * Math.PI) / 4 + Math.PI / 8;
          const px = sx + Math.cos(ang) * r * 1.06;
          const py = sy + Math.sin(ang) * r * 1.06;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      } else {
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }

      // Fill tone
      if (isAnointed) {
        ctx.fillStyle = '#b983ff';
      } else if (inWs1) {
        ctx.fillStyle = '#e26d5a';
      } else if (inWs2) {
        ctx.fillStyle = '#4fd1a5';
      } else if (alloc || isActiveStart) {
        ctx.fillStyle =
          n.kind === 'jewel'
            ? hasJewel
              ? '#3ec28d'
              : '#d4a853'
            : n.kind === 'keystone' || isActiveStart
              ? '#e8c272'
              : n.kind === 'notable' || n.kind === 'ascNotable'
                ? '#d8ae58'
                : '#cfa34e';
      } else if (inPreview) {
        ctx.fillStyle = '#39a77a';
      } else if (n.kind === 'keystone') {
        ctx.fillStyle = '#1b202c';
      } else if (n.kind === 'notable' || n.kind === 'ascNotable' || n.kind === 'jewel') {
        ctx.fillStyle = '#161b26';
      } else {
        ctx.fillStyle = '#10141d';
      }
      ctx.fill();

      // Frame Stroke
      ctx.lineWidth = isHovered || isSelected ? 2.2 : n.kind === 'keystone' || isActiveStart ? 2.0 : alloc ? 1.55 : 1.1;
      ctx.strokeStyle =
        isHovered || isSelected
          ? '#f5f2ec'
          : isMatch
            ? '#5ee0a9'
            : n.kind === 'jewel'
              ? hasJewel
                ? '#7ff3c3'
                : alloc
                  ? '#f3d89b'
                  : '#578779'
              : alloc || isActiveStart
                ? '#fae5b4'
                : n.kind === 'keystone'
                  ? '#9c824e'
                  : n.kind === 'notable' || n.kind === 'ascNotable'
                    ? '#65728b'
                    : '#313a4d';
      ctx.stroke();

      // Inner filigree detail ring for Keystones, Notables, Class Start & Jewels (PoE 2 authentic craft)
      if (r >= 4.5 && (n.kind === 'notable' || n.kind === 'keystone' || n.kind === 'start' || n.kind === 'ascNotable')) {
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.56, 0, Math.PI * 2);
        ctx.fillStyle = alloc || isActiveStart ? '#231b0e' : '#0b0e14';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.28, 0, Math.PI * 2);
        ctx.fillStyle = alloc || isActiveStart ? '#f7e0a8' : n.kind === 'keystone' ? '#8c7447' : '#58667f';
        ctx.fill();
      } else if (n.kind === 'jewel' && r >= 4.5) {
        // Faceted center crystal inside diamond socket
        ctx.beginPath();
        ctx.moveTo(sx, sy - r * 0.52);
        ctx.lineTo(sx + r * 0.52, sy);
        ctx.lineTo(sx, sy + r * 0.52);
        ctx.lineTo(sx - r * 0.52, sy);
        ctx.closePath();
        ctx.fillStyle = hasJewel ? '#c7ffea' : alloc ? '#302511' : '#0a0d13';
        ctx.fill();
      }

      // Strictly curated Korean labels (NO label clutter, ZERO edge clipping!)
      if (isHovered || isSelected) {
        labelQueue.push({
          sx,
          sy,
          text: isActiveStart ? `${cls.nameKo} 시작점` : localizePoe2NodeNameKo(n),
          priority: 100,
          active: true,
          r,
        });
      } else if (isActiveStart) {
        labelQueue.push({ sx, sy, text: `${cls.nameKo} 시작점`, priority: 95, active: true, r });
      } else if (isAnointed) {
        labelQueue.push({ sx, sy, text: `성유: ${localizePoe2NodeNameKo(n)}`, priority: 92, active: true, r });
      } else if (n.kind === 'jewel' && (hasJewel || alloc)) {
        const jName = hasJewel ? jewelMap.get(socketedJewels[n.id])?.nameKo.split('(')[0]?.trim() || '주얼 장착됨' : '주얼 소켓';
        labelQueue.push({ sx, sy, text: jName, priority: 90, active: true, r });
      } else if (isMatch) {
        labelQueue.push({ sx, sy, text: localizePoe2NodeNameKo(n), priority: 85, active: true, r });
      } else if (camera.zoom >= 0.085 && alloc && (n.kind === 'notable' || n.kind === 'keystone' || n.kind === 'ascNotable')) {
        labelQueue.push({ sx, sy, text: localizePoe2NodeNameKo(n), priority: 70, active: true, r });
      } else if (camera.zoom >= 0.095 && n.kind === 'keystone') {
        labelQueue.push({ sx, sy, text: localizePoe2NodeNameKo(n), priority: 50, active: false, r });
      }
    };

    // Layer order: unallocated smalls -> unallocated notables/keystones/jewels -> allocated nodes on top
    const majorUnalloc: Pob2TreeNode[] = [];
    const allocList: Pob2TreeNode[] = [];
    for (const n of visibleNodes) {
      if (allocatedSet.has(n.id) || ws1Set.has(n.id) || ws2Set.has(n.id) || anointedNodeId === n.id || (n.kind === 'start' && n.id === cls?.startNodeId)) {
        allocList.push(n);
      } else if (n.kind !== 'small' && n.kind !== 'ascSmall') {
        majorUnalloc.push(n);
      } else {
        drawNode(n);
      }
    }
    for (const n of majorUnalloc) drawNode(n);
    for (const n of allocList) drawNode(n);

    // 7. Crisp Dark-Pill-Backed Korean Labels (strictly inside viewport margins, strokes NEVER cross glyphs!)
    ctx.font = '600 12px Inter, "Noto Sans KR", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    labelQueue.sort((a, b) => b.priority - a.priority);
    const drawnBoxes: Array<[number, number, number, number]> = [
      // Reserve bottom-right zoom control area so labels NEVER touch it
      [size.width - 182, size.height - 48, 182, 48],
    ];
    for (const lbl of labelQueue.slice(0, 18)) {
      const textW = ctx.measureText(lbl.text).width;
      const padX = 9;
      const w = textW + padX * 2;
      const h = 22;
      const lx = lbl.sx - w / 2;
      const ly = lbl.sy + lbl.r + 10;
      // Suppress any label that would touch or clip any of the 4 canvas edges!
      if (lx < 12 || lx + w > size.width - 12 || ly < 10 || ly + h > size.height - 12) continue;
      const overlaps = drawnBoxes.some(
        ([bx, by, bw, bh]) => lx < bx + bw + 4 && lx + w + 4 > bx && ly < by + bh + 4 && ly + h + 4 > by,
      );
      if (overlaps) continue;
      drawnBoxes.push([lx, ly, w, h]);

      // Compact translucent dark obsidian pill backdrop (radius 4px)
      const rad = 4;
      ctx.beginPath();
      ctx.moveTo(lx + rad, ly);
      ctx.lineTo(lx + w - rad, ly);
      ctx.quadraticCurveTo(lx + w, ly, lx + w, ly + rad);
      ctx.lineTo(lx + w, ly + h - rad);
      ctx.quadraticCurveTo(lx + w, ly + h, lx + w - rad, ly + h);
      ctx.lineTo(lx + rad, ly + h);
      ctx.quadraticCurveTo(lx, ly + h, lx, ly + h - rad);
      ctx.lineTo(lx, ly + rad);
      ctx.quadraticCurveTo(lx, ly, lx + rad, ly);
      ctx.closePath();
      ctx.fillStyle = 'rgba(10, 13, 19, 0.90)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = lbl.active ? 'rgba(212, 168, 83, 0.42)' : 'rgba(84, 98, 124, 0.36)';
      ctx.stroke();

      ctx.fillStyle = lbl.active ? '#f5f2ec' : '#d5deee';
      ctx.fillText(lbl.text, lbl.sx, ly + h / 2 + 0.5);
    }
  }, [
    tree,
    size,
    camera,
    focusMode,
    visibleNodes,
    visibleNodeSet,
    clusterDiscs,
    allocatedSet,
    ws1Set,
    ws2Set,
    effectiveAllocForHover,
    anointedNodeId,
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
    const maxDistWorld = Math.max(105, 16 / camera.zoom);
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
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.moved = true;
        // Panning moves the node away from the pointer, so drop the hover tooltip.
        setHoveredId(null);
      }
      setCamera((c) => ({
        ...c,
        x: dragRef.current.camX - dx / c.zoom,
        y: dragRef.current.camY - dy / c.zoom,
      }));
      return;
    }
    const hit = hitTestNode(e.clientX, e.clientY);
    setHoveredId(hit?.id ?? null);
    // Only the tooltip reads the pointer position, so skip the state update when nothing is hovered.
    const rect = hit ? canvasRef.current?.getBoundingClientRect() : null;
    if (rect) {
      setMousePos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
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
      if (inWs) {
        onUnallocateWeaponSetNode?.(setNum, hit.id);
      } else if (!allocatedSet.has(hit.id)) {
        onAllocateWeaponSetNode?.(setNum, hit.id);
      }
      return;
    }

    if (allocatedSet.has(hit.id)) {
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

      {/* Empty Ascendancy Coordinate Notice (Shadow 1.0, until the 1.0 tree data is published and synced) */}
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

      {/* Solid-Backed Compact Bottom-Right Zoom & Framing Controls */}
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
        <button
          type="button"
          className="tree-zoom-btn"
          onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.022, c.zoom * 0.8) }))}
          aria-label="트리 축소"
        >
          −
        </button>
        <button
          type="button"
          className="tree-zoom-btn num"
          onClick={centerOnClass}
          title="내 빌드 경로 중심으로 복귀"
        >
          {Math.round((camera.zoom / 0.064) * 100)}%
        </button>
        <button
          type="button"
          className="tree-zoom-btn"
          onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(0.28, c.zoom * 1.25) }))}
          aria-label="트리 확대"
        >
          +
        </button>
        <button
          type="button"
          className="tree-zoom-btn"
          onClick={() => setCamera({ x: 0, y: 0, zoom: 0.024 })}
          title="전체 패시브 트리 원형 한눈에 보기"
        >
          전체
        </button>
      </div>

      {/* Live Korean Hover Node Tooltip */}
      {hoveredNode && (
        <div
          style={{
            position: 'absolute',
            left: Math.min(size.width - 284, Math.max(12, mousePos.x + 16)),
            top: Math.min(size.height - 156, Math.max(12, mousePos.y + 14)),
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
              {hoveredNode.stats.slice(0, 4).map((st, idx) => (
                <div key={idx}>• {localizePoe2StatKo(st)}</div>
              ))}
            </div>
          )}
          {hoveredJewel && (
            <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--border-subtle)', fontSize: 12, color: 'var(--jade)' }}>
              장착 중: {hoveredJewel.nameKo}
              {hoveredRadiusInfo && ` (반경 소형 ${hoveredRadiusInfo.smallCount} · 주요 ${hoveredRadiusInfo.notableCount})`}
            </div>
          )}
          {!allocatedSet.has(hoveredNode.id) && hoverPathSet.size > 0 && (
            <div style={{ marginTop: 6, fontSize: 12, color: 'var(--jade)', fontWeight: 600 }}>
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
