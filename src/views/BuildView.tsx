import { searchPassiveTree } from '../engine/passiveSearch';
import { hasPact, verificationProblems, selectedFullDps } from '../engine/pobIntegrity';
import { spellIntrinsicForReport } from '../engine/spellIntrinsics';
import { activeGearSet, hasThirdWeaponSet } from '../engine/activeGear';
import { officialPassivesFromBuildState } from '../engine/guideExport';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Gem,
  GitBranch,
  GitCompareArrows,
  Layers,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { previewProposalOnState } from '../ai/proposalEngine';
import { AiProposalCard, AiProposalCompareMatrix } from '../components/AiProposalDeck';
import { NumericInput } from '../components/NumericInput';
import { LaunchTreeChoiceEffects, PatchTreePreview } from '../components/PatchTreePreview';
import { PassiveTreeCanvas } from '../components/PassiveTreeCanvas';
import { TimelessJewelEmblem } from '../components/TimelessJewelEmblem';
import { TimelessJewelModal } from '../components/TimelessJewelModal';
import { loadTimelessCatalog } from '../services/pob2DataLoader';
import type { TimelessCatalog } from '../types/timeless';
import { isImeComposing } from '../utils/ime';
import { BUILD_PRESETS, BUILD_RATING_LABELS } from '../data/buildPresets';
import { useBuildTransfer } from './build/BuildTransfer';
import { isStructuredGuide, parseOfficialBuildJson, parsePoe2RichText, serializeOfficialBuildJson } from '../engine/buildCalcEngine';
import {
  calculatePassivePointUsage,
  formatAnointIngredientKo,
  getAnointRecipeForNode,
  normalizeWeaponSetNodes,
  passiveNodeOwner,
  planPassiveAllocation,
  WEAPON_SET_PASSIVE_CAP,
} from '../engine/buildTreeExtras';
import {
  computeFullTreeNodeHeatmap,
  findAllocatedNodesInRadius,
} from '../engine/pob2Engine';
import { detectPoe1PobInput, importUniversalBuildCode } from '../engine/pob2XmlCodec';
import {
  classifyDroppedOrPastedInput,
  parseOfficialBuildJsonTolerant,
  readDroppedTextFile,
  safeKoreanFileName,
} from '../engine/universalImport';
import { OPEN_UNIVERSAL_IMPORT_EVENT, useUniversalImporter } from '../components/UniversalImportModal';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { reviewBuild, reviewGuide, useImportReview } from './build/ImportReview';
import { resolveBuildImportInput } from '../services/buildUrlImport';
import { isTauriRuntime } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import { BuildAtlasPanel } from './BuildAtlasPanel';
import { BuildCalcsPanel } from './BuildCalcsPanel';
import { BuildComparePanel, BuildHistoryPanel } from './BuildComparePanels';
import { BuildConfigPanel } from './BuildConfigPanel';
import { BuildGuideImportPanel } from './BuildGuideImportPanel';
import { OfficialBuildV1Editor } from './OfficialBuildV1Editor';
import { BuildGearPanel } from './BuildGearPanel';
import {
  PassiveSimulator,
  type PassiveTreePreviewPayload,
  type SimulatorWorkspaceMode,
} from './build/PassiveSimulator';
import { BuildSkillsPanel } from './BuildSkillsPanel';
import { BuildTradePanel } from './BuildTradePanel';
import { BuildVaultPanel } from './BuildVaultPanel';
import { PobBreakdownDrawer, type PobBreakdownTarget } from './build/PobBreakdownDrawer';
import { PobCalcsSheet } from './build/PobCalcsSheet';
import { PobConfigPanel } from './build/PobConfigPanel';
import { PobStatBar } from './build/PobStatBar';
import { buildDpsSummary, CalculationCoverageNotice, completeDpsText, scopedDpsLabel } from './build/CalculationCoverageNotice';
import { fmtCompact, fmtInt, fmtPct, headlineDps, pobNum } from './build/pobFormat';
import { usePobNodePower } from './build/usePobNodePower';

interface BuildViewProps {
  store: AppStore;
  jumpNode?: { id: string; nonce: number } | null;
}

const ATTRIBUTE_NODE_STAT = '+5 to any Attribute';
const ATTRIBUTE_CHOICES = [
  { id: 'str', labelKo: '힘' },
  { id: 'dex', labelKo: '민첩' },
  { id: 'int', labelKo: '지능' },
] as const;

// Exclude compare/vault so those screens stay on built-in estimates.
const SUMMARY_TABS = new Set(['tree', 'skills', 'gear', 'config', 'calcs', 'trade']);

export function BuildView({ store, jumpNode }: BuildViewProps) {
  const transfer = useBuildTransfer(store);
  const { requestReview, requestReviewChoice, reviewDialog } = useImportReview();
  const universalImporter = useUniversalImporter(store);
  const [previousGuide,setPreviousGuide] = useState<typeof store.officialBuildGuide | null>(null);
  const [treeFocus, setTreeFocus] = useState<'main' | 'ascendancy' | 'atlas'>('main');
  const [treeEditMode, setTreeEditMode] = useState<'main' | 'ws1' | 'ws2' | 'ws3'>('main');
  const [treeViewFilter, setTreeViewFilter] = useState<'all' | 'set1' | 'set2' | 'set3'>('all');
  const [treeSearch, setTreeSearch] = useState<string>('');
  const [searchMatchIdx, setSearchMatchIdx] = useState<number>(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [focusNode, setFocusNode] = useState<{ id: string; nonce: number } | null>(null);
  const [simTreePreview, setSimTreePreview] = useState<PassiveTreePreviewPayload | null>(null);
  const [simLaunchMode, setSimLaunchMode] = useState<{ mode: SimulatorWorkspaceMode; nonce: number }>({
    mode: 'tree_opt',
    nonce: 0,
  });
  const [showNodePower, setShowNodePower] = useState<boolean>(() => store.displayPrefs?.uiMode === 'expert');
  const [nodePowerMetric, setNodePowerMetric] = useState<'dps' | 'ehp' | 'life' | 'es'>('dps');
  const [treeSpecDraft, setTreeSpecDraft] = useState<string>('');
  const [shareModalOpen, setShareModalOpen] = useState<boolean>(false);
  const [shareCodeDraft, setShareCodeDraft] = useState<string>('');
  const [importingCode, setImportingCode] = useState<boolean>(false);
  const [calcsEngine, setCalcsEngine] = useState<'pob2' | 'estimate'>('pob2');
  const [statTarget, setStatTarget] = useState<PobBreakdownTarget | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);

  const [selectedIntervalIdx, setSelectedIntervalIdx] = useState<number>(0);
  const [buildFileName, setBuildFileName] = useState<string>(() =>
    safeKoreanFileName(store.officialBuildGuide.name || store.pob2State.buildName, '.build'),
  );
  useEffect(() => {
    const preferredName = store.officialBuildGuide.name || store.pob2State.buildName;
    if (preferredName) {
      setBuildFileName(safeKoreanFileName(preferredName, '.build'));
    }
  }, [store.officialBuildGuide.name, store.pob2State.buildName]);
  const [showAdvancedTabs, setShowAdvancedTabs] = useState<boolean>(false);
  const [editingBuildName, setEditingBuildName] = useState<boolean>(false);
  const [buildNameDraft, setBuildNameDraft] = useState<string>(store.pob2State.buildName);
  const [importTextOpen, setImportTextOpen] = useState<boolean>(false);
  const [importDraft, setImportDraft] = useState<string>('');
  const { localBuildFiles: folderBuildFiles, refreshLocalBuildFiles } = store;
  const [scanningBuildFiles, setScanningBuildFiles] = useState<boolean>(false);

  const [presetPanelOpen, setPresetPanelOpen] = useState<boolean>(false);
  const [presetDraftId, setPresetDraftId] = useState<string>(BUILD_PRESETS[0].id);
  const presetDraft = BUILD_PRESETS.find((p) => p.id === presetDraftId) ?? BUILD_PRESETS[0];
  const [proposalTrayOpen, setProposalTrayOpen] = useState<boolean>(false);
  const [proposalTrayMode, setProposalTrayMode] = useState<'matrix' | 'cards'>('matrix');
  const [confirmResetTree, setConfirmResetTree] = useState<boolean>(false);
  const [confirmClearWsNodes, setConfirmClearWsNodes] = useState<boolean>(false);
  const [confirmDeleteSpecId, setConfirmDeleteSpecId] = useState<string | null>(null);
  const [questPointsCleared, setQuestPointsCleared] = useState<boolean>(false);
  const [timelessModalOpen, setTimelessModalOpen] = useState<boolean>(false);
  const [timelessModalSocketId, setTimelessModalSocketId] = useState<string | null>(null);
  const [timelessCatalog, setTimelessCatalog] = useState<TimelessCatalog | null>(null);

  useEffect(() => {
    const onOpenTimeless = (event: Event) => {
      const detail = (event as CustomEvent<{ socketId?: string | null }>).detail;
      setTimelessModalSocketId(detail?.socketId ?? null);
      setTimelessModalOpen(true);
    };
    window.addEventListener('wl:open-timeless-modal', onOpenTimeless);
    return () => window.removeEventListener('wl:open-timeless-modal', onOpenTimeless);
  }, []);

  const hasTimelessOverrides = Object.keys(store.pob2State.timelessOverrides ?? {}).length > 0;
  useEffect(() => {
    if ((!timelessModalOpen && !hasTimelessOverrides) || timelessCatalog) return;
    let alive = true;
    void loadTimelessCatalog()
      .then((cat) => {
        if (alive) setTimelessCatalog(cat);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [timelessModalOpen, hasTimelessOverrides, timelessCatalog]);

  const bundle = store.pob2Bundle;
  const pob = store.pob2State;
  const report = store.pob2Report;
  const isExpert = store.displayPrefs?.uiMode === 'expert';
  const showStatBar = Boolean(bundle && report && SUMMARY_TABS.has(store.buildSubTab));
  const completeDpsAvailable = report?.calculation.completeDpsAvailable ?? true;
  const forceEstimateCalcs = store.buildSubTab === 'calcs' && calcsEngine === 'estimate';
  const preciseOutputs = SUMMARY_TABS.has(store.buildSubTab) && !forceEstimateCalcs ? store.pobPrecise.view.outputs : null;
  const precisePlayer = preciseOutputs?.player ?? null;
  const headline = useMemo(() => {
    if (precisePlayer) {
      const dps = preciseOutputs && selectedFullDps(preciseOutputs) === 0 ? { value: 0, labelKo: 'Full DPS' } : headlineDps(
        precisePlayer,
        preciseOutputs?.mainSkill?.isMinion ? (preciseOutputs.minion ?? null) : null,
      );
      return {
        dpsLabel: dps.labelKo,
        ehpLabel: '유효 생명력',
        dps: fmtCompact(dps.value),
        ehp: fmtCompact(pobNum(precisePlayer, 'TotalEHP')),
      };
    }
    const spell = spellIntrinsicForReport(report);
    const scoped = !completeDpsAvailable && report ? report.calculation.scopedDps : null;
    return {
      dpsLabel: spell ? `주문 기본 적중 · Lv.${spell.level}` : scoped ? scopedDpsLabel(scoped.scope, report?.calculation.weaponPhysicalRateModel) : '유효 DPS',
      ehpLabel: completeDpsAvailable ? '유효 체력' : '전체 방어',
      dps: spell ? `${spell.minHit}–${spell.maxHit}` : scoped ? scoped.value?.toLocaleString() ?? '—' : completeDpsText(report),
      ehp: report ? (completeDpsAvailable ? report.overallEhp.toLocaleString() : '검증 범위 외') : '—',
    };
  }, [precisePlayer, preciseOutputs, report, completeDpsAvailable]);
  const guide = store.officialBuildGuide;
  const activeInterval = guide.level_intervals[selectedIntervalIdx] ?? guide.level_intervals[0];
  const wsNodes = useMemo(() => normalizeWeaponSetNodes(pob.weaponSetNodes), [pob.weaponSetNodes]);
  const thirdWeaponSetAvailable = hasThirdWeaponSet(pob);
  const passivePointUsage = useMemo(
    () => bundle ? calculatePassivePointUsage(bundle.tree, pob) : null,
    [bundle, pob],
  );
  const treeSpecs = pob.treeSpecs ?? [];

  useEffect(() => {
    if (!thirdWeaponSetAvailable && treeEditMode === 'ws3') setTreeEditMode('main');
    if (!thirdWeaponSetAvailable && treeViewFilter === 'set3') setTreeViewFilter('all');
  }, [thirdWeaponSetAvailable, treeEditMode, treeViewFilter]);

  // Clear import warnings and transient local drafts when switching to another build.
  const importedNowRef = useRef(false);
  useEffect(() => {
    setEditingBuildName(false);
    setBuildNameDraft(pob.buildName);
    setTreeSpecDraft('');
    setConfirmDeleteSpecId(null);
    setConfirmResetTree(false);
    setConfirmClearWsNodes(false);
    setSelectedNodeId(null);
    setSimTreePreview(null);
    setQuestPointsCleared(false);
    if (importedNowRef.current) {
      importedNowRef.current = false;
      return;
    }
    setImportWarnings([]);
  }, [store.activeSavedBuildId, pob.buildName]);

  useEffect(() => {
    setConfirmDeleteSpecId(null);
    setConfirmResetTree(false);
    setConfirmClearWsNodes(false);
  }, [store.buildSubTab]);

  useEffect(() => {
    if (!jumpNode || !bundle) return;
    const node = bundle.tree.nodes[jumpNode.id];
    if (!node) return;
    setTreeFocus(node.asc ? 'ascendancy' : 'main');
    setSelectedNodeId(node.id);
    setFocusNode({ id: node.id, nonce: jumpNode.nonce });
  }, [jumpNode, bundle]);

  const jumpToTreeNode = (nodeId: string) => {
    const node = bundle?.tree.nodes[nodeId];
    if (!node) return;
    setStatTarget(null);
    store.setBuildSubTab('tree');
    setTreeFocus(node.asc ? 'ascendancy' : 'main');
    setSelectedNodeId(node.id);
    setFocusNode((prev) => ({ id: node.id, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  const currentClass = useMemo(
    () => bundle?.tree.classes.find((c) => c.id === pob.classId) ?? null,
    [bundle, pob.classId],
  );
  const currentAsc = useMemo(
    () =>
      currentClass?.ascendancies.find((a) => a.id === pob.ascendancyId) ??
      null,
    [currentClass, pob.ascendancyId],
  );

  const allocatedSet = useMemo(() => new Set(pob.allocatedNodeIds), [pob.allocatedNodeIds]);

  // PoB2 only counts +5 attribute travel nodes with an explicit choice.
  const attributeNodes = useMemo(() => {
    const choices = pob.attributeNodeChoices ?? {};
    const all = bundle ? pob.allocatedNodeIds.filter((id) => bundle.tree.nodes[id]?.stats.includes(ATTRIBUTE_NODE_STAT)) : [];
    const count = { str: 0, dex: 0, int: 0 };
    const unset: string[] = [];
    for (const id of all) {
      const choice = choices[id];
      if (choice) count[choice] += 1;
      else unset.push(id);
    }
    return { all, unset, count, choices };
  }, [bundle, pob.allocatedNodeIds, pob.attributeNodeChoices]);

  const allocatedJewelSockets = useMemo(() => {
    if (!bundle) return [];
    return bundle.tree.jewelSocketIds.filter((id) => allocatedSet.has(id));
  }, [bundle, allocatedSet]);

  const activeNode = useMemo(() => {
    if (!bundle) return null;
    if (selectedNodeId && bundle.tree.nodes[selectedNodeId]) return bundle.tree.nodes[selectedNodeId];
    if (allocatedJewelSockets.length > 0) return bundle.tree.nodes[allocatedJewelSockets[0]];
    if (currentClass && bundle.tree.nodes[currentClass.startNodeId]) return bundle.tree.nodes[currentClass.startNodeId];
    return null;
  }, [bundle, selectedNodeId, allocatedJewelSockets, currentClass]);

  const treeHeatmap = useMemo(() => {
    if (!bundle || (!completeDpsAvailable && !store.pobPrecise.view.available) || !showNodePower || store.buildSubTab !== 'tree' || treeFocus === 'atlas') return null;
    const hm = computeFullTreeNodeHeatmap(bundle.tree, bundle.gems, bundle.socketables, pob, nodePowerMetric, 5);
    if (!completeDpsAvailable) {
      return {
        ...hm,
        topNodes: [],
        intensities: new Float32Array(hm.intensities.length),
        getNode: (nodeId: string) => {
          const base = hm.getNode(nodeId);
          return base ? { ...base, dpsGainPct: 0, ehpGainPct: 0, lifeGainPct: 0, esGainPct: 0, scorePerPoint: 0, intensity: 0 } : null;
        },
      };
    }
    return hm;
  }, [bundle, completeDpsAvailable, store.pobPrecise.view.available, showNodePower, store.buildSubTab, treeFocus, pob, nodePowerMetric]);

  const nodePower = usePobNodePower(store.pobPrecise, bundle?.tree ?? null, treeHeatmap, nodePowerMetric, 5);
  const pendingNodePowerRunRef = useRef(false);
  useEffect(() => {
    if (
      !pendingNodePowerRunRef.current ||
      !showNodePower ||
      !treeHeatmap ||
      store.pobPrecise.view.state !== 'ready' ||
      store.pobPrecise.view.stale
    ) {
      return;
    }
    pendingNodePowerRunRef.current = false;
    nodePower.run();
  }, [showNodePower, treeHeatmap, store.pobPrecise.view.state, store.pobPrecise.view.stale, nodePower]);
  const triggerPreciseNodePower = () => {
    if (!showNodePower) {
      pendingNodePowerRunRef.current = true;
      setShowNodePower(true);
      return;
    }
    if (treeHeatmap && store.pobPrecise.view.state === 'ready' && !store.pobPrecise.view.stale) {
      nodePower.run();
    } else {
      pendingNodePowerRunRef.current = true;
    }
  };
  const shownHeatmap = completeDpsAvailable ? (nodePower.heatmap ?? treeHeatmap) : nodePower.heatmap;
  const nodePowerList = nodePower.fresh ? nodePower.top : (completeDpsAvailable ? (treeHeatmap?.topNodes ?? []) : []);

  const powerHighlightIds = useMemo(
    () => new Set(nodePowerList.map((n) => n.nodeId)),
    [nodePowerList],
  );

  const pendingAiProposalCount = useMemo(
    () => store.aiProposals.filter((p) => p.status === 'pending').length,
    [store.aiProposals],
  );
  const activePreviewProposal = useMemo(
    () =>
      store.previewAiProposalId
        ? store.aiProposals.find((p) => p.id === store.previewAiProposalId) ?? null
        : null,
    [store.aiProposals, store.previewAiProposalId],
  );
  useEffect(() => {
    setSimTreePreview((prev) => (prev && prev.sourceBase === pob ? prev : null));
  }, [pob]);

  const proposalTreePreview = useMemo(() => {
    if (!bundle || !activePreviewProposal) return null;
    return previewProposalOnState(bundle, pob, activePreviewProposal);
  }, [bundle, pob, activePreviewProposal]);
  const previewTree = proposalTreePreview?.simulatedState ?? simTreePreview?.nextState ?? pob;
  const searchResult = useMemo(
    () => bundle && treeSearch.trim() && treeFocus !== 'atlas'
      ? searchPassiveTree(bundle.tree, treeSearch, treeFocus, currentAsc?.name, previewTree.variantOverrides)
      : null,
    [bundle, treeSearch, treeFocus, currentAsc, previewTree.variantOverrides],
  );
  const treeSearchMatches = searchResult?.matches ?? [];
  useEffect(() => setSearchMatchIdx(0), [searchResult]);

  const jumpToSearchMatch = (idx: number) => {
    if (treeSearchMatches.length === 0) return;
    const wrapped = ((idx % treeSearchMatches.length) + treeSearchMatches.length) % treeSearchMatches.length;
    setSearchMatchIdx(wrapped);
    const target = treeSearchMatches[wrapped];
    setSelectedNodeId(target.id);
    setFocusNode((prev) => ({ id: target.id, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  const proposalOwnershipDiff = useMemo(() => {
    const currentIds = new Set([
      ...pob.allocatedNodeIds,
      ...normalizeWeaponSetNodes(pob.weaponSetNodes).set1,
      ...normalizeWeaponSetNodes(pob.weaponSetNodes).set2,
    ]);
    const nextWs = normalizeWeaponSetNodes(previewTree.weaponSetNodes);
    const nextIds = new Set([...previewTree.allocatedNodeIds, ...nextWs.set1, ...nextWs.set2]);
    const added = new Set([...nextIds].filter((id) => !currentIds.has(id)));
    const removed = new Set([...currentIds].filter((id) => !nextIds.has(id)));
    const moved = new Set([...currentIds].filter((id) => nextIds.has(id) && passiveNodeOwner(pob, id) !== passiveNodeOwner(previewTree, id)));
    return { added, removed, moved };
  }, [pob, previewTree]);
  const proposalAddedNodeSet = proposalOwnershipDiff.added;
  const proposalRemovedNodeSet = proposalOwnershipDiff.removed;
  const proposalMovedNodeSet = proposalOwnershipDiff.moved;
  const treeReport = proposalTreePreview?.afterReport ?? simTreePreview?.afterReport ?? report;
  const treeAnoint = previewTree.anointedNodeId ? bundle?.tree.nodes[previewTree.anointedNodeId] : null;
  const hasPassivePathOp = activePreviewProposal?.operations.some(
    (op) => op.kind === 'allocate_node_path' || op.kind === 'unallocate_node' || op.kind === 'respec_tree',
  );
  const pathChanges = [];
  if (proposalAddedNodeSet.size) pathChanges.push(`+${proposalAddedNodeSet.size}P`);
  if (proposalRemovedNodeSet.size) pathChanges.push(`-${proposalRemovedNodeSet.size}P`);
  let previewNodeStatus = '';
  if (activeNode && (proposalTreePreview || simTreePreview)) {
    const srcLabel = proposalTreePreview ? '제안' : '시뮬레이터';
    if (proposalAddedNodeSet.has(activeNode.id)) previewNodeStatus = `${srcLabel}에서 배정`;
    else if (proposalRemovedNodeSet.has(activeNode.id)) previewNodeStatus = `${srcLabel}에서 해제`;
    else if (previewTree.anointedNodeId !== pob.anointedNodeId) {
      if (activeNode.id === previewTree.anointedNodeId) previewNodeStatus = `${srcLabel}에서 성유 부여`;
      if (activeNode.id === pob.anointedNodeId) previewNodeStatus = `${srcLabel}에서 성유 해제`;
    }
  }
  const proposalRentTempNodeSet = useMemo(() => {
    const out = new Set<string>(activePreviewProposal?.audit?.temporalPlan?.rentNodeIds ?? []);
    if (activePreviewProposal) {
      for (const op of activePreviewProposal.operations) {
        if (op.kind === 'respec_tree' && op.temporalTag === 'rent_temp') {
          for (const id of op.addNodeIds) out.add(id);
        }
      }
    }
    return out;
  }, [activePreviewProposal]);
  const switchableAiProposals = useMemo(
    () => store.aiProposals.filter((p) => p.status !== 'rejected').slice(0, 6),
    [store.aiProposals],
  );

  const { pob2History, pob2RedoCount, undoPob2Build, redoPob2Build, pushToast } = store;
  const canUndo = pob2History.length > 0;
  const canRedo = pob2RedoCount > 0;
  const lastChangeLabel = pob2History[pob2History.length - 1]?.labelKo ?? '';

  // Global build undo/redo; skip editable inputs and modal dialogs.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeComposing(event) || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const isZ = event.code === 'KeyZ' || key === 'z';
      const isY = event.code === 'KeyY' || key === 'y';
      if (!isZ && !isY) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      const redo = isY || event.shiftKey;
      event.preventDefault();
      if (redo) {
        if (redoPob2Build()) pushToast('gold', '다시 실행', '되돌렸던 빌드 변경을 다시 적용했습니다.');
      } else if (undoPob2Build()) {
        pushToast('gold', '실행 취소', lastChangeLabel ? `되돌린 변경: ${lastChangeLabel}` : '빌드 변경을 되돌렸습니다.');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoPob2Build, redoPob2Build, pushToast, lastChangeLabel]);

  const handleUniversalImport = async () => {
    const raw = shareCodeDraft.trim();
    const importTree = bundle?.tree;
    if (!raw || importingCode || universalImporter.busy || !importTree) return;
    const classified = classifyDroppedOrPastedInput({ text: raw });
    if (
      classified.kind === 'external_guide_url' ||
      classified.kind === 'maxroll_planner_url' ||
      classified.kind === 'external_community_url' ||
      classified.kind === 'external_trade_url' ||
      classified.kind === 'official_build' ||
      classified.kind === 'official_character_json' ||
      classified.kind === 'external_filter_site' ||
      classified.kind === 'loot_filter' ||
      classified.kind === 'item_text' ||
      classified.kind === 'guide_text'
    ) {
      const outcome = await universalImporter.runImport(raw);
      if (outcome.ok) {
        setShareCodeDraft('');
        setShareModalOpen(false);
        return;
      }
      if (!outcome.cancelled) {
        window.dispatchEvent(
          new CustomEvent(OPEN_UNIVERSAL_IMPORT_EVENT, {
            detail: {
              text: outcome.retryText ?? raw,
              error: outcome.error,
              requiresAuth: Boolean(outcome.requiresAuth),
            },
          }),
        );
        setShareCodeDraft('');
        setShareModalOpen(false);
      }
      return;
    }
    setImportingCode(true);
    try {
      const targetInput = classified.extractedUrl ?? raw;
      const resolved = await resolveBuildImportInput(targetInput, store.serverUrl, store.squadToken);
      if (!resolved.ok) {
        if (resolved.requiresAuth) {
          window.dispatchEvent(
            new CustomEvent(OPEN_UNIVERSAL_IMPORT_EVENT, {
              detail: { text: raw, error: resolved.error, requiresAuth: true },
            }),
          );
          setShareCodeDraft('');
          setShareModalOpen(false);
          return;
        }
        store.pushToast('crimson', '빌드 가져오기 실패', resolved.error);
        return;
      }
      const codeText = resolved.codeText;
      const fetchedKind = classifyDroppedOrPastedInput({ text: codeText }).kind;
      if (fetchedKind === 'official_build' || fetchedKind === 'loot_filter' || fetchedKind === 'official_character_json') {
        const outcome = await universalImporter.runImport(codeText);
        if (outcome.ok) {
          setShareCodeDraft('');
          setShareModalOpen(false);
          return;
        }
        if (!outcome.cancelled) {
          window.dispatchEvent(
            new CustomEvent(OPEN_UNIVERSAL_IMPORT_EVENT, {
              detail: {
                text: raw,
                error: outcome.error,
                requiresAuth: Boolean(outcome.requiresAuth),
              },
            }),
          );
          setShareCodeDraft('');
          setShareModalOpen(false);
        }
        return;
      }
      let res: Awaited<ReturnType<typeof importUniversalBuildCode>>;
      try {
        res = await importUniversalBuildCode(codeText, bundle);
      } catch {
        res = null;
      }
      if (!res) {
        if (await detectPoe1PobInput(codeText)) {
          store.pushToast('crimson', 'PoE 1(PoB1) 빌드 코드', 'Path of Exile 1 코드입니다. Path of Exile 2(PoB2) 코드를 넣어 주세요.');
          return;
        }
        store.pushToast(
          'crimson',
          '빌드 코드 오류',
          'Mobalytics · Maxroll · poe.ninja · pobb.in · Pastebin 링크, WLP2:, PoB2 코드, 또는 <PathOfBuilding> XML을 확인해 주세요.',
        );
        return;
      }
      const draft = await reviewBuild(resolved.sourceLabel + ' · ' + res.format, res.state, res.warnings ?? [], bundle);
      requestReview(draft.review, () => {
        if (store.canCreateBuildInVault && !store.canCreateBuildInVault()) {
          store.pushToast(
            'crimson',
            '보관함이 가득 찼습니다',
            '빌드 보관함(최대 50개)이 가득 차서 새 빌드를 저장하지 못했습니다. 기존 빌드를 정리한 뒤 다시 시도해 주세요.',
          );
          return;
        }
        if (store.isDemoDataActive) store.clearDemoData();
        if (!store.createBlankBuildInVault(draft.state.buildName, draft.state)) return;
        importedNowRef.current = true;
        setShareCodeDraft('');
        setShareModalOpen(false);
        setImportWarnings(draft.review.warnings);
      });
    } catch {
      store.pushToast('crimson', '가져오기 실패', '빌드 버전과 데이터 연결을 확인하세요.');
    } finally {
      setImportingCode(false);
    }
  };

  const refreshBuildPlannerFiles = async () => {
    setScanningBuildFiles(true);
    try {
      await refreshLocalBuildFiles();
    } finally {
      setScanningBuildFiles(false);
    }
  };

  useEffect(() => {
    if (store.buildSubTab === 'guide' && isTauriRuntime()) {
      void refreshLocalBuildFiles();
    }
  }, [store.buildSubTab, refreshLocalBuildFiles]);

  const reviewEditorFile = async (text: string, name?: string) => {
    const parsed = parseOfficialBuildJson(text) ?? parseOfficialBuildJsonTolerant(text, name)?.guide;
    if (!parsed) {
      store.pushToast('crimson', '가이드를 열지 못했습니다', '공식 .build 파일인지 확인하거나 상단 빌드 가져오기를 이용하세요.');
      return;
    }
    const choice = await requestReviewChoice(reviewGuide(parsed), [
      { id: 'convert', label: '새 빌드로 변환 미리보기' },
      { id: 'guide', label: '가이드 열기', primary: true },
    ]);
    if (!choice) return;
    if (choice === 'convert') {
      const result = await universalImporter.runImport(text, name ?? 'guide.build');
      if (!result.ok) {
        if (!result.cancelled) store.pushToast('crimson', '가이드 변환 실패', result.error);
        return;
      }
    } else {
      if (store.isDemoDataActive) store.clearDemoData();
      store.setOfficialBuildGuide(parsed);
      store.pushToast('jade', '게임용 가이드를 열었습니다', parsed.name);
    }
    setPreviousGuide(guide);
    setSelectedIntervalIdx(0);
    if (name) setBuildFileName(name.endsWith('.build') ? name : name + '.build');
    setImportTextOpen(false);
    setImportDraft('');
  };

  const handleLoadBuildFileFromPath = async (fullPath: string) => {
    const content = await store.loadLocalBuildFile(fullPath);
    if (!content) {
      store.pushToast('crimson', '.build 파일 읽기 실패', fullPath);
      return;
    }
    await reviewEditorFile(content, fullPath.split(/[\\/]/).pop());
  };

  const handleUploadLocalBuildFile = async (file: File | null) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      store.pushToast('crimson', '파일 크기 초과', '8MB 이하의 .build 파일만 불러올 수 있습니다.');
      return;
    }
    try {
      await reviewEditorFile(await readDroppedTextFile(file), file.name);
    } catch {
      store.pushToast('crimson', '.build 파일 읽기 실패', '선택한 파일을 읽을 수 없습니다.');
    }
  };

  const updateIntervalField = (
    field: 'skills_note' | 'weapon_note' | 'armour_note' | 'ring_amulet_note',
    val: string,
  ) => {
    store.setOfficialBuildGuide((prev) => ({
      ...prev,
      level_intervals: prev.level_intervals.map((iv, i) =>
        i === selectedIntervalIdx ? { ...iv, [field]: val } : iv,
      ),
    }));
  };

  const appendMarkup = (
    field: 'skills_note' | 'weapon_note' | 'armour_note' | 'ring_amulet_note',
    tag: 'red' | 'gold' | 'b',
  ) => {
    const sample = tag === 'red' ? '<red>{ 저항 75% 캡 확인 }' : tag === 'gold' ? '<gold>{ 핵심 스왑 }' : '<b>{ 강조 }';
    updateIntervalField(field, `${activeInterval[field]} ${sample}`.trim());
  };

  const renderRichPreview = (text: string) => {
    const segs = parsePoe2RichText(text);
    return segs.map((seg, i) => {
      if (seg.style === 'red') return <span key={i} style={{ color: '#f39595', fontWeight: 700 }}>{seg.text}</span>;
      if (seg.style === 'gold') return <span key={i} style={{ color: 'var(--gold-bright)', fontWeight: 700 }}>{seg.text}</span>;
      if (seg.style === 'bold') return <strong key={i} style={{ color: 'var(--text-primary)' }}>{seg.text}</strong>;
      return <span key={i}>{seg.text}</span>;
    });
  };

  const activeNodeJewel =
    activeNode?.kind === 'jewel' && bundle
      ? bundle.socketables.jewels.find((j) => j.id === pob.socketedJewels[activeNode.id]) ?? null
      : null;

  const activeNodeRadiusStats =
    activeNode && activeNodeJewel && activeNodeJewel.radius > 0 && bundle
      ? findAllocatedNodesInRadius(bundle.tree, allocatedSet, activeNode.id, activeNodeJewel.radius)
      : null;
  const activeAnointRecipe = activeNode ? getAnointRecipeForNode(activeNode, bundle?.tree) : null;

  const pageTitle = {
    simulator: '빌드 수학 시뮬레이터',
    vault: '내 빌드 보관함',
    tree: treeFocus === 'atlas' ? 'PoE 2 아틀라스 패시브 트리'
      : isExpert ? '전체 패시브 트리 · 무기 세트 · 성유 · 주얼' : '패시브 트리',
    skills: isExpert ? '스킬 그룹 · 쥬얼러 링크 · Full DPS' : '주력 스킬과 보조 젬',
    gear: isExpert ? '장비 · 무기 세트 · 플라스크 · 호신부 · 고유' : '장비와 물약',
    config: isExpert ? '계산 설정 · 전투 조건 · 적 능력치' : '전투 설정',
    calcs: isExpert ? '계산 내역 · 방어 분해 · 최대 피격' : '상세 계산',
    trade: isExpert ? '빌드 거래 · 옵션 가중치 · 매물 비교' : '거래소 매물 비교',
    compare: '빌드 비교 · 수치 · 구성 차이',
    history: '변경 기록 · 빌드 메모',
    guide: isExpert ? '공식 .build 한글 인게임 가이드' : '게임용 빌드 가이드',
  }[store.buildSubTab];

  return (
    <div className="view-container">
      {transfer.dialog}
      {universalImporter.reviewDialog}
      {reviewDialog}
      {previousGuide && store.buildSubTab === 'guide' && <div>
        <button type="button" className="btn btn-sm" onClick={()=>{
          store.setOfficialBuildGuide(previousGuide);
          setBuildFileName(safeKoreanFileName(previousGuide.name, '.build'));
          setSelectedIntervalIdx(0);
          setPreviousGuide(null);
        }}>이전 가이드 복원 · {previousGuide.name}</button>
      </div>}
      {store.activePublicShare?.kind === 'build' && (
        <section
          className="panel panel-body"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            borderColor: 'var(--gold-border)',
            background: 'rgba(212, 168, 83, 0.08)',
          }}
        >
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            <span className="tag tag-gold" style={{ marginRight: 8 }}>공유 링크 열람 중</span>
            <strong style={{ color: 'var(--text-primary)' }}>{store.activePublicShare.title}</strong>
            {' · '}
            {store.activePublicShare.authorName} · 조회 {store.activePublicShare.views}회
          </div>
          <div style={{ display: 'inline-flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                if (store.saveCurrentBuildToVault(store.activePublicShare?.title || pob.buildName, ['공유'])) store.dismissPublicShare();
              }}
            >
              내 보관함에 저장
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={store.dismissPublicShare}>
              닫기
            </button>
          </div>
        </section>
      )}
      <div className="page-header">
        <div className="page-title-block">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="page-title">{pageTitle}</h1>
            {editingBuildName ? (
              <input
                className="input"
                style={{ height: 30, width: 220, fontSize: 13 }}
                aria-label="현재 빌드 이름 편집"
                value={buildNameDraft}
                autoFocus
                onChange={(e) => setBuildNameDraft(e.target.value)}
                onBlur={() => {
                  const next = buildNameDraft.trim();
                  if (next && next !== pob.buildName) {
                    store.setPob2State((prev) => ({ ...prev, buildName: next }));
                  }
                  setEditingBuildName(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isImeComposing(e)) {
                    (e.currentTarget as HTMLInputElement).blur();
                  } else if (e.key === 'Escape' && !isImeComposing(e)) {
                    e.preventDefault();
                    e.stopPropagation();
                    setBuildNameDraft(pob.buildName);
                    setEditingBuildName(false);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                title="클릭해 현재 빌드 이름 변경"
                onClick={() => {
                  setBuildNameDraft(pob.buildName);
                  setEditingBuildName(true);
                }}
                style={{ fontWeight: 600, color: 'var(--gold-bright)' }}
              >
                {pob.buildName} ✎
              </button>
            )}
          </div>
          <div className="inline-summary">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <strong>{currentClass?.nameKo || pob.classId || '직업 미선택'}</strong> · {currentAsc?.nameKo || pob.ascendancyId || '전직 미선택'}
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 4 }}>
                Lv.
                <NumericInput
                  integer
                  min={1}
                  max={100}
                  emptyFallback={1}
                  commitOnChange={false}
                  className="input num"
                  aria-label="캐릭터 레벨"
                  style={{ width: 56, height: 24, padding: '2px 6px', fontSize: 12 }}
                  value={pob.level}
                  onChangeValue={(lv) => {
                    store.setPob2State((prev) => ({ ...prev, level: lv }));
                  }}
                />
              </label>
            </span>
            {isExpert && (
              <>
                <span className="inline-dot" />
                <span
                  className="tag tag-quiet"
                  style={{ fontSize: 11 }}
                  title="현재 빌드에 로드한 패시브 트리 버전입니다."
                >
                  PoB2 {bundle?.tree.version.replaceAll('_', '.') ?? '…'} 트리
                </span>
              </>
            )}
            {activeGearSet(pob) > 1 && (
              <>
                <span className="inline-dot" />
                <span className="tag tag-gold" style={{ fontSize: 11 }}>무기 세트 {'I'.repeat(activeGearSet(pob))}</span>
              </>
            )}
            {report && !showStatBar && store.buildSubTab !== 'skills' && (
              <>
                <span className="inline-dot" />
                <span title="활성화된 모든 주력 스킬의 합산 초당 피해 또는 주력 스킬 DPS">
                  {headline.dpsLabel} <strong className="num gold">{headline.dps}</strong>
                </span>
                <span className="inline-dot" />
                <span title="실질 생존 체력(EHP) — 저항·방어도·회피를 합산해 버틸 수 있는 총 피해">
                  {headline.ehpLabel} <strong className="num jade">{headline.ehp}</strong>
                </span>
              </>
            )}
            {store.buildSubTab === 'skills' && (
              <>
                <span className="inline-dot" />
                <span>
                  {bundle ? bundle.gems.activeSkills.length : 397}종 스킬 · {bundle ? bundle.gems.supportGems.length : 567}종 보조 젬 · 2~6링크
                </span>
              </>
            )}
          </div>
        </div>

        <div className="page-actions">
          {store.buildSubTab !== 'guide' && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={store.isDemoDataActive}
              title={store.isDemoDataActive ? '상단의 연습 빌드만 내 보관함에 저장을 사용하세요.' : '현재 빌드를 내 보관함에 저장'}
              onClick={() => {
                if (store.activeSavedBuildId && store.savedBuilds.some((b) => b.id === store.activeSavedBuildId)) {
                  store.overwriteSavedBuild(store.activeSavedBuildId);
                } else {
                  store.saveCurrentBuildToVault(pob.buildName, []);
                }
              }}
            >
              <Save size={13} />
              {store.activeSavedBuildId ? '현재 빌드 저장' : '보관함에 새로 저장'}
            </button>
          )}
          {bundle && store.buildSubTab === 'tree' && (
            <button type="button" className="btn btn-sm" onClick={() => {
              const exported = officialPassivesFromBuildState(pob, bundle);
              if (exported.blocked) {
                store.pushToast('crimson', '패시브 가이드 저장 불가', exported.warnings.join(' · '));
                return;
              }
              transfer.open({ target: 'passives', name: safeKoreanFileName(`${pob.buildName}-패시브`, '.build'), warnings: exported.warnings, guide: {
                name: pob.buildName, class: pob.classId, ascendancy: pob.ascendancyId,
                version: guide.version, level_intervals: [], passives: exported.passives,
              } });
            }}><Download size={13} />{isExpert ? '패시브 .build 저장' : '게임용 패시브 내보내기'}</button>
          )}
          {store.buildSubTab === 'guide' && isTauriRuntime() && (
            <button type="button" className="btn btn-ghost" onClick={() =>
              transfer.open({ target: 'editor', name: buildFileName, guide, downloads: true })}><Download size={14} />다운로드 폴더에 저장</button>
          )}
          {store.buildSubTab === 'guide' ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => transfer.open({ target: 'editor', name: buildFileName, guide })}
            >
              <Download size={14} />
              .build 저장
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => transfer.open({ target: 'party' })}
            >
              <Share2 size={14} />
              {store.squadUser ? '파티에 보내기' : '파티 공유 미리보기'}
            </button>
          )}
        </div>
      </div>

      {verificationProblems(pob).length > 0 && (
        <section role="alert" className="pobx-notice">
          <h3 className="pobx-notice-title">정밀 검산 보류</h3>
          <ul className="pobx-notice-list">{verificationProblems(pob).map(message => <li key={message}>{message}</li>)}</ul>
          {pob.formatDiagnostics?.inputLosses?.length ? <p>누락된 항목은 원본에서 복구한 뒤 다시 가져오세요.</p> : null}
        </section>
      )}
      {(hasPact(pob) || store.pobPrecise.view.error?.includes('인식하지 못한 젬')) && store.pobPrecise.view.state === 'error' && <p role="alert">{store.pobPrecise.view.error}</p>}
      {showStatBar && report && (
        <>
          {isExpert && <CalculationCoverageNotice report={report} precise={store.pobPrecise.view} />}
          <PobStatBar
            store={store}
            report={report}
            forceEstimate={forceEstimateCalcs}
            onInspect={(stat, titleKo, actor) => setStatTarget({ kind: 'stat', stat, titleKo, actor })}
            onShowNotCounted={() => {
              setCalcsEngine('pob2');
              store.setBuildSubTab('calcs');
            }}
          />
        </>
      )}
      <PobBreakdownDrawer store={store} target={statTarget} onClose={() => setStatTarget(null)} onJumpNode={jumpToTreeNode} />
      {importWarnings.length > 0 && (
        <section className="pobx-notice" aria-label="불러오면서 옮기지 못한 항목">
          <div className="pobx-notice-block">
            <h3 className="pobx-notice-title" style={{ justifyContent: 'space-between' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                불러오면서 옮기지 못한 항목 <span className="pobx-count num">{importWarnings.length}</span>
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImportWarnings([])}>
                닫기
              </button>
            </h3>
            <ul className="pobx-notice-list">
              {importWarnings.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {store.displayPrefs.showStickyBuildSummary && report && (
        <section
          className="panel"
          aria-label="고정 빌드 핵심 요약"
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 12,
            padding: '7px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            fontSize: 12.5,
            background: 'var(--bg-surface)',
            borderColor: 'var(--gold-border)',
            boxShadow: '0 8px 18px rgba(0, 0, 0, 0.45)',
          }}
        >
          {precisePlayer ? (
            <>
              <span className="num" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="tag tag-quiet" style={{ fontSize: 10.5 }}>PoB2 정밀</span>
                <span>
                  {headline.dpsLabel} <strong className="gold">{headline.dps}</strong> · 유효 생명력{' '}
                  <strong className="jade">{headline.ehp}</strong> · 생명력{' '}
                  <strong>{fmtCompact(pobNum(precisePlayer, 'Life'))}</strong> · ES{' '}
                  <strong>{fmtCompact(pobNum(precisePlayer, 'EnergyShield'))}</strong>
                </span>
              </span>
              <span className="num">
                화염 <strong>{fmtPct(pobNum(precisePlayer, 'FireResist'))}</strong> · 냉기{' '}
                <strong>{fmtPct(pobNum(precisePlayer, 'ColdResist'))}</strong> · 번개{' '}
                <strong>{fmtPct(pobNum(precisePlayer, 'LightningResist'))}</strong> · 카오스{' '}
                <strong>{fmtPct(pobNum(precisePlayer, 'ChaosResist'))}</strong> · 물리 최대 피격{' '}
                <strong>{fmtCompact(pobNum(precisePlayer, 'PhysicalMaximumHitTaken'))}</strong> · 남은 정신력{' '}
                <strong>{fmtCompact(pobNum(precisePlayer, 'SpiritUnreserved'))}</strong>
              </span>
            </>
          ) : (
            <>
              <span className="num" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {store.pobPrecise.view.available && (
                  <span className="tag tag-quiet" style={{ fontSize: 10.5 }}>간이 추정</span>
                )}
                <span>
                  <strong className="gold">{buildDpsSummary(report)}</strong>
                  {completeDpsAvailable && <> · EHP <strong className="jade">{report.overallEhp.toLocaleString()}</strong></>}
                </span>
              </span>
              <span className="num">
                {completeDpsAvailable
                  ? <>원소 <strong>{report.eleResPct}%</strong> · 카오스 <strong>{report.chaosResPct}%</strong> · 물리 최대피격 <strong>{report.physMaxHit.toLocaleString()}</strong> · 잔여 정신력 <strong>{report.freeSpirit}</strong></>
                  : '저항 · 최대 피격 · 자원은 1.0 데스크톱 PoB2 필요'}
              </span>
            </>
          )}
        </section>
      )}

      <nav className="page-tabbar" aria-label="빌드 메뉴 탭" style={{ flexWrap: 'wrap', rowGap: 8 }}>
        <div className="underline-tabs" role="tablist" aria-label="빌드 도구" style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
          {(
            [
              { id: 'vault', label: '보관함', advanced: false },
              { id: 'tree', label: '패시브 트리', advanced: false },
              { id: 'simulator', label: '시뮬레이터', advanced: false },
              { id: 'skills', label: '스킬', advanced: false },
              { id: 'gear', label: '장비', advanced: false },
              { id: 'trade', label: '거래 · 업그레이드', advanced: false },
              { id: 'guide', label: '가이드 · 가져오기', advanced: false },
              { id: 'config', label: '전투 설정', advanced: true },
              { id: 'calcs', label: '상세 계산', advanced: true },
              { id: 'compare', label: pendingAiProposalCount > 0 ? `비교 · AI ${pendingAiProposalCount}` : '빌드 비교', advanced: true },
              { id: 'history', label: '기록 · 메모', advanced: true },
            ] as const
          )
            .filter((tab) => !tab.advanced || isExpert || showAdvancedTabs || store.buildSubTab === tab.id || (tab.id === 'compare' && pendingAiProposalCount > 0))
            .map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={store.buildSubTab === tab.id}
                className={`underline-tab ${store.buildSubTab === tab.id ? 'active' : ''}`}
                onClick={() => store.setBuildSubTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
        </div>
        {!isExpert && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={showAdvancedTabs}
            title="전투 설정, 상세 계산, 빌드 비교, 기록과 메모"
            onClick={() => setShowAdvancedTabs((v) => !v)}
          >
            {showAdvancedTabs ? '상세 탭 접기' : '상세 탭 +'}
          </button>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="빌드 변경 실행 취소"
            title={canUndo ? `실행 취소: ${lastChangeLabel}` : '되돌릴 변경이 없습니다'}
            disabled={!canUndo}
            style={canUndo ? undefined : { opacity: 0.45, cursor: 'default' }}
            onClick={() => store.undoPob2Build()}
          >
            <Undo2 size={13} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="빌드 변경 다시 실행"
            title={canRedo ? '다시 실행' : '다시 실행할 변경이 없습니다'}
            disabled={!canRedo}
            style={canRedo ? undefined : { opacity: 0.45, cursor: 'default' }}
            onClick={() => store.redoPob2Build()}
          >
            <Redo2 size={13} />
          </button>
          {store.aiProposals.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${proposalTrayOpen || pendingAiProposalCount > 0 ? 'btn-primary' : ''}`}
              aria-expanded={proposalTrayOpen}
              aria-controls="build-ai-proposals-tray"
              onClick={() => {
                setProposalTrayOpen((v) => !v);
                setPresetPanelOpen(false);
              }}
            >
              <Sparkles size={13} />
              AI 제안 {store.aiProposals.length}
              {pendingAiProposalCount > 0 ? ` (대기 ${pendingAiProposalCount})` : ''}
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={presetPanelOpen}
            aria-controls="build-preset-panel"
            onClick={() => {
              setPresetPanelOpen((v) => !v);
              setProposalTrayOpen(false);
            }}
          >
            <BookOpen size={13} />
            추천 빌드 {BUILD_PRESETS.length}종
          </button>
        </div>
      </nav>

      {proposalTrayOpen && store.aiProposals.length > 0 && (
        <section
          id="build-ai-proposals-tray"
          className="panel panel-body build-proposal-tray"
          aria-label="AI 빌드 코치 제안 비교 패널"
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Sparkles size={15} style={{ color: 'var(--gold)' }} />
              <strong style={{ fontSize: 13.5 }}>AI 빌드 코치 제안 ({store.aiProposals.length})</strong>
              <div className="segmented" role="group" aria-label="AI 제안 표시 방식">
                <button
                  type="button"
                  className={`segmented-btn ${proposalTrayMode === 'matrix' ? 'active' : ''}`}
                  style={{ padding: '3px 9px', fontSize: 12 }}
                  onClick={() => setProposalTrayMode('matrix')}
                >
                  한눈에 비교표
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${proposalTrayMode === 'cards' ? 'active' : ''}`}
                  style={{ padding: '3px 9px', fontSize: 12 }}
                  onClick={() => setProposalTrayMode('cards')}
                >
                  상세 카드
                </button>
              </div>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setProposalTrayOpen(false);
                  store.setBuildSubTab('compare');
                }}
              >
                <GitCompareArrows size={12} />
                비교 탭으로 열기
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label="AI 제안 패널 닫기"
                onClick={() => setProposalTrayOpen(false)}
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {proposalTrayMode === 'matrix' ? (
            <AiProposalCompareMatrix
              store={store}
              onJumpToTreeNode={jumpToTreeNode}
              onSelectProposalForDetail={(proposalId) => {
                store.setPob2CompareFromProposal(proposalId);
                setProposalTrayOpen(false);
                store.setBuildSubTab('compare');
              }}
            />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 10 }}>
              {store.aiProposals.slice(0, 6).map((prop) => (
                <AiProposalCard
                  key={prop.id}
                  proposal={prop}
                  store={store}
                  onJumpToTreeNode={jumpToTreeNode}
                  onAfterNavigate={() => setProposalTrayOpen(false)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {presetPanelOpen && (
        <section
          id="build-preset-panel"
          className="panel panel-body"
          aria-label="1.0 추천 빌드 프리셋"
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <select
                className="select"
                aria-label="추천 빌드 선택"
                value={presetDraft.id}
                onChange={(e) => setPresetDraftId(e.target.value)}
              >
                {BUILD_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nameKo}
                  </option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {BUILD_RATING_LABELS.map(({ key, labelKo }) => (
                  <span key={key} className={`tag ${presetDraft.ratings[key] >= 5 ? 'tag-gold' : 'tag-quiet'}`}>
                    {labelKo} <span className="num">{presetDraft.ratings[key]}/5</span>
                  </span>
                ))}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (!store.applyBuildPreset(presetDraft.id)) return;
                setSelectedIntervalIdx(0);
                setBuildFileName(`${presetDraft.id}.build`);
                setPresetPanelOpen(false);
              }}
            >
              <Download size={13} />
              현재 빌드를 이 프리셋으로 교체
            </button>
          </div>

          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>{presetDraft.taglineKo}</p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
            {[
              { titleKo: '강점', items: presetDraft.strengthsKo },
              { titleKo: '약점', items: presetDraft.weaknessesKo },
              { titleKo: '출시 후 확인', items: presetDraft.pendingKo },
            ].map((group) => (
              <div key={group.titleKo}>
                <strong style={{ fontSize: 12.5 }}>{group.titleKo}</strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
                  {group.items.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
            점수는 1.0.0 패치 노트를 읽고 매긴 추정이며 실측이 아닙니다. 적용하면 패시브, 주얼, 장비 10부위, 스킬 링크, 레벨링 가이드가 모두 바뀝니다. 적용 후 트리 버전과 젬 연결 경고를 확인하세요.
          </p>
        </section>
      )}

      {!bundle && store.buildSubTab !== 'guide' && store.buildSubTab !== 'history' && store.buildSubTab !== 'vault' && (
        <section className="panel panel-body" style={{ textAlign: 'center', padding: 48, color: 'var(--text-secondary)' }}>
          패시브 트리, 스킬·보조 젬과 장비 소켓 데이터를 불러오는 중입니다…
        </section>
      )}

      {store.buildSubTab === 'simulator' && bundle && (
        <PassiveSimulator
          key={bundle.tree.version}
          bundle={bundle}
          base={pob}
          precise={store.pobPrecise}
          initialId={selectedNodeId}
          onShowTree={jumpToTreeNode}
          defaultMode={simLaunchMode.mode}
          modeNonce={simLaunchMode.nonce}
          onApplyBuildState={(nextState, labelKo) => {
            store.setPob2State(nextState);
            setSimTreePreview(null);
            store.pushToast('jade', '시뮬레이션 적용 완료', labelKo);
          }}
          onUndo={() => {
            const ok = undoPob2Build();
            if (ok) pushToast('gold', '실행 취소', '직전 시뮬레이션 적용을 되돌렸습니다.');
            return ok;
          }}
          canUndo={canUndo}
          onPreviewTreeDiff={(payload) => {
            store.setPreviewAiProposalId(null);
            setSimTreePreview(payload);
            setTreeFocus('main');
            store.setBuildSubTab('tree');
            store.pushToast('gold', '패시브 트리 미리보기', `${payload.labelKo} 변경 경로를 트리에 표시합니다.`);
          }}
          uniqueMarketSnapshot={store.uniqueMarketSnapshot}
          divineRateEx={
            store.uniqueMarketSnapshot?.divineExRate ??
            store.marketRates.items.find(
              (i) => i.id === 'divine' || i.nameEn?.toLowerCase() === 'divine orb',
            )?.priceEx ??
            150
          }
        />
      )}
      {store.buildSubTab === 'vault' && <BuildVaultPanel store={store} />}
      {store.buildSubTab === 'compare' && bundle && <BuildComparePanel store={store} />}
      {store.buildSubTab === 'history' && <BuildHistoryPanel store={store} />}
      {store.buildSubTab === 'config' && bundle && (
        <>
          <BuildConfigPanel store={store} />
          {store.pobPrecise.view.available && (
            <details open={isExpert} className="panel panel-body">
              <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>
                PoB2 정밀 계산 세부 옵션 (전문가용)
              </summary>
              <div style={{ marginTop: 12 }}>
                <PobConfigPanel store={store} />
              </div>
            </details>
          )}
        </>
      )}
      {store.buildSubTab === 'calcs' && bundle && (
        <>
          {store.pobPrecise.view.available && (
            <div className="pobx-engine-switch">
              <div className="segmented" role="group" aria-label="계산표 엔진">
                <button
                  type="button"
                  className={`segmented-btn ${calcsEngine === 'pob2' ? 'active' : ''}`}
                  onClick={() => setCalcsEngine('pob2')}
                >
                  PoB2 정밀 계산표
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${calcsEngine === 'estimate' ? 'active' : ''}`}
                  onClick={() => setCalcsEngine('estimate')}
                >
                  간이 추정 분해
                </button>
              </div>
              <span className="pobx-engine-note">
                {calcsEngine === 'pob2'
                  ? '밑줄 친 수치를 눌러 계산 근거를 보세요. 넓은 표는 좌우로 움직일 수 있습니다.'
                  : '앱 내장 계산기의 추정치입니다. PoB2 수치와 다를 수 있습니다.'}
              </span>
            </div>
          )}
          {store.pobPrecise.view.available && calcsEngine === 'pob2' ? (
            <PobCalcsSheet store={store} onJumpNode={jumpToTreeNode} />
          ) : (
            <BuildCalcsPanel store={store} />
          )}
        </>
      )}
      {store.buildSubTab === 'trade' && bundle && <BuildTradePanel store={store} />}
      {store.buildSubTab === 'skills' && bundle && <BuildSkillsPanel store={store} />}
      {store.buildSubTab === 'gear' && bundle && <BuildGearPanel store={store} />}

      {store.buildSubTab === 'tree' && bundle && report && treeReport && (
        <>
          {isExpert && <PatchTreePreview />}
          <div className="quiet-toolbar" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <select
                className="select"
                aria-label="스타팅 클래스 선택"
                value={pob.classId}
                onChange={(e) => store.setPob2ClassAndAscendancy(e.target.value)}
              >
                {!currentClass && <option disabled value={pob.classId}>{pob.classId || '직업 미선택'}</option>}
                {bundle.tree.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameKo} ({c.attr})
                  </option>
                ))}
              </select>

              <select
                className="select"
                aria-label="전직 클래스 선택"
                disabled={!currentClass?.ascendancies.length}
                value={pob.ascendancyId}
                onChange={(e) => store.setPob2ClassAndAscendancy(pob.classId, e.target.value)}
              >
                {!currentAsc && <option disabled value={pob.ascendancyId}>{pob.ascendancyId || '전직 미선택'}</option>}
                {(currentClass?.ascendancies ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    전직: {a.nameKo}
                  </option>
                ))}
              </select>

              <div className="segmented" role="group" aria-label="트리 표시 모드">
                <button
                  type="button"
                  className={`segmented-btn ${treeFocus === 'main' ? 'active' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12.5 }}
                  onClick={() => setTreeFocus('main')}
                >
                  전체 트리
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${treeFocus === 'ascendancy' ? 'active' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12.5 }}
                  onClick={() => setTreeFocus('ascendancy')}
                >
                  전직 트리
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${treeFocus === 'atlas' ? 'active' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12.5 }}
                  onClick={() => setTreeFocus('atlas')}
                >
                  아틀라스 트리
                </button>
              </div>

              {treeFocus !== 'atlas' && (
                <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
                  <div style={{ position: 'relative', width: 200 }}>
                    <Search
                      size={13}
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--text-muted)',
                        pointerEvents: 'none',
                      }}
                    />
                    <input
                      className="input"
                      style={{ paddingLeft: 30, height: 34 }}
                      placeholder="노드 · 스탯 · CI · #번호"
                      aria-label="패시브 노드 검색"
                      value={treeSearch}
                      onChange={(e) => setTreeSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (!isImeComposing(e) && e.key === 'Enter' && treeSearchMatches.length > 0) {
                          jumpToSearchMatch(searchMatchIdx);
                        }
                      }}
                    />
                  </div>
                  {treeSearch.trim() && (
                    <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 3 }}>
                      <span className="meta-chip num">
                        {treeSearchMatches.length > 0 ? `${searchMatchIdx + 1}/${treeSearchMatches.length}` : '0개'}
                      </span>
                      {searchResult?.hint && (searchResult.jump ? (
                        <button type="button" className="btn btn-sm" onClick={() => jumpToTreeNode(searchResult.jump!.id)}>
                          {searchResult.hint}
                        </button>
                      ) : <span role="status" className="panel-hint">{searchResult.hint}</span>)}
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        aria-label="이전 검색 노드 이동"
                        disabled={treeSearchMatches.length === 0}
                        onClick={() => jumpToSearchMatch(searchMatchIdx - 1)}
                      >
                        <ChevronLeft size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        aria-label="다음 검색 노드 이동"
                        disabled={treeSearchMatches.length === 0}
                        onClick={() => jumpToSearchMatch(searchMatchIdx + 1)}
                      >
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {treeFocus !== 'atlas' && (
                <button
                  type="button"
                  className={`bool-toggle ${showNodePower ? 'checked' : ''}`}
                  aria-pressed={showNodePower}
                  onClick={() => setShowNodePower((v) => !v)}
                >
                  <span className="bool-toggle-box" aria-hidden="true">
                    {showNodePower && <Check size={10} strokeWidth={3} />}
                  </span>
                  추천 노드 표시
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setShareModalOpen((v) => !v)}>
                <Copy size={13} />
                공유 · 코드 복사
              </button>
              {treeFocus !== 'atlas' && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!canUndo}
                    title={lastChangeLabel ? `최근 변경 되돌리기: ${lastChangeLabel} (Ctrl+Z)` : '되돌릴 변경 없음 (Ctrl+Z)'}
                    onClick={() => {
                      if (undoPob2Build()) {
                        pushToast('gold', '실행 취소', lastChangeLabel ? `되돌린 변경: ${lastChangeLabel}` : '빌드 변경을 되돌렸습니다.');
                      }
                    }}
                  >
                    <Undo2 size={13} />
                    실행 취소
                  </button>
                  {confirmResetTree ? (
                    <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => {
                          store.resetPob2PassiveTree();
                          setConfirmResetTree(false);
                        }}
                      >
                        트리 초기화 확인
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setConfirmResetTree(false)}
                      >
                        취소
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setConfirmResetTree(true)}
                    >
                      <RotateCcw size={13} />
                      초기화
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {treeFocus !== 'atlas' && (
            <details className="sub-card" open={isExpert} style={{ padding: '8px 12px' }}>
              <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                무기 세트 배정 · 포인트 예산 · 트리 스펙 도구 (지출 {passivePointUsage?.ordinarySpent ?? 0}P)
              </summary>
            <div
              className="quiet-toolbar"
              style={{ flexWrap: 'wrap', gap: 10, paddingTop: 10 }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>포인트 배정 대상</span>
                <div className="segmented" role="group" aria-label="패시브 포인트 배정 모드">
                  <button
                    type="button"
                    className={`segmented-btn ${treeEditMode === 'main' ? 'active' : ''}`}
                    style={{ padding: '3px 9px', fontSize: 12 }}
                    onClick={() => setTreeEditMode('main')}
                  >
                    공용 트리
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${treeEditMode === 'ws1' ? 'active' : ''}`}
                    style={{ padding: '3px 9px', fontSize: 12 }}
                    onClick={() => setTreeEditMode('ws1')}
                  >
                    무기 세트 I ({wsNodes.set1.length}/{passivePointUsage?.set1Cap ?? WEAPON_SET_PASSIVE_CAP})
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${treeEditMode === 'ws2' ? 'active' : ''}`}
                    style={{ padding: '3px 9px', fontSize: 12 }}
                    onClick={() => setTreeEditMode('ws2')}
                  >
                    무기 세트 II ({wsNodes.set2.length}/{passivePointUsage?.set2Cap ?? WEAPON_SET_PASSIVE_CAP})
                  </button>
                  {thirdWeaponSetAvailable && (
                    <button
                      type="button"
                      className={`segmented-btn ${treeEditMode === 'ws3' ? 'active' : ''}`}
                      style={{ padding: '3px 9px', fontSize: 12 }}
                      onClick={() => setTreeEditMode('ws3')}
                    >
                      무기 세트 III ({(wsNodes.set3 ?? []).length}/{passivePointUsage?.set3Cap ?? WEAPON_SET_PASSIVE_CAP})
                    </button>
                  )}
                </div>
                {(wsNodes.set1.length > 0 || wsNodes.set2.length > 0 || (wsNodes.set3?.length ?? 0) > 0) && (
                  confirmClearWsNodes ? (
                    <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => {
                          store.clearPob2WeaponSetNodes();
                          setConfirmClearWsNodes(false);
                        }}
                      >
                        세트 포인트 비우기
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setConfirmClearWsNodes(false)}
                      >
                        취소
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setConfirmClearWsNodes(true)}
                    >
                      무기 포인트 비우기
                    </button>
                  )
                )}
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>보기</span>
                <div className="segmented" role="group" aria-label="패시브 소속 보기 필터">
                  {([['all', '전체'], ['set1', 'I만'], ['set2', 'II만'], ...(thirdWeaponSetAvailable ? [['set3', 'III만']] as const : [])] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`segmented-btn ${treeViewFilter === value ? 'active' : ''}`}
                      style={{ padding: '3px 8px', fontSize: 12 }}
                      aria-pressed={treeViewFilter === value}
                      onClick={() => setTreeViewFilter(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginLeft: 4 }}>계산 무기</span>
                <select
                  className="select"
                  style={{ height: 30, fontSize: 12 }}
                  aria-label="계산에 사용할 무기 세트"
                  value={pob.activeWeaponSet ?? 1}
                  onChange={(event) => {
                    const val = Number(event.target.value);
                    store.setPob2ActiveWeaponSet(val === 3 && thirdWeaponSetAvailable ? 3 : val === 2 ? 2 : 1);
                  }}
                >
                  <option value={1}>무기 I</option>
                  <option value={2}>무기 II</option>
                  {thirdWeaponSetAvailable && <option value={3}>무기 III</option>}
                </select>
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>포인트 예산</span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  퀘스트
                  <NumericInput
                    className="input num"
                    integer
                    min={0}
                    max={24}
                    allowEmpty
                    style={{ width: 62, height: 30, fontSize: 12 }}
                    aria-label="실제 획득 무기 세트 퀘스트 포인트"
                    value={questPointsCleared || !pob.passivePointBudget ? null : pob.passivePointBudget.questPassivePoints}
                    placeholder="미입력"
                    onChangeValue={() => {}}
                    onChangeNullable={(questPassivePoints) => {
                      if (questPassivePoints === null) {
                        setQuestPointsCleared(true);
                        store.setPob2State((prev) =>
                          prev.passivePointBudget?.ordinaryPoints === undefined
                            ? { ...prev, passivePointBudget: undefined }
                            : {
                                ...prev,
                                passivePointBudget: {
                                  questPassivePoints: 0,
                                  ordinaryPoints: prev.passivePointBudget.ordinaryPoints,
                                  source: 'manual',
                                },
                              },
                        );
                      } else {
                        setQuestPointsCleared(false);
                        store.setPob2State((prev) => ({
                          ...prev,
                          passivePointBudget: {
                            questPassivePoints,
                            ordinaryPoints: prev.passivePointBudget?.ordinaryPoints,
                            source: 'manual',
                          },
                        }));
                      }
                    }}
                  />
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  일반 총점
                  <NumericInput
                    className="input num"
                    integer
                    min={0}
                    max={300}
                    allowEmpty
                    style={{ width: 68, height: 30, fontSize: 12 }}
                    aria-label="실제 획득 일반 패시브 총점"
                    value={pob.passivePointBudget?.ordinaryPoints ?? null}
                    placeholder={pob.passivePointBudget && !questPointsCleared ? String(Math.max(0, pob.level - 1) + pob.passivePointBudget.questPassivePoints) : '미입력'}
                    onChangeValue={() => {}}
                    onChangeNullable={(ordinaryPoints) => {
                      if (ordinaryPoints === null) {
                        store.setPob2State((prev) =>
                          !prev.passivePointBudget || questPointsCleared
                            ? { ...prev, passivePointBudget: undefined }
                            : {
                                ...prev,
                                passivePointBudget: {
                                  questPassivePoints: prev.passivePointBudget.questPassivePoints,
                                  ordinaryPoints: undefined,
                                  source: 'manual',
                                },
                              },
                        );
                      } else {
                        store.setPob2State((prev) => {
                          if (!prev.passivePointBudget) setQuestPointsCleared(true);
                          return {
                            ...prev,
                            passivePointBudget: {
                              questPassivePoints: prev.passivePointBudget?.questPassivePoints ?? 0,
                              ordinaryPoints,
                              source: 'manual',
                            },
                          };
                        });
                      }
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setQuestPointsCleared(false);
                    store.setPob2State((prev) => ({
                      ...prev,
                      passivePointBudget: { questPassivePoints: 24, source: 'assumed_endgame' },
                    }));
                  }}
                >
                  완주 24P 가정
                </button>
                <label style={{ fontSize: 11 }}>
                  전직 획득{' '}
                  <NumericInput
                    integer
                    min={0}
                    max={8}
                    allowEmpty
                    className="input num"
                    style={{ width: 55 }}
                    aria-label="획득한 전직 포인트"
                    placeholder="최대 8"
                    value={pob.ascendancyPointBudget ?? null}
                    onChangeValue={() => {}}
                    onChangeNullable={(ascendancyPointBudget) => {
                      store.setPob2State((prev) => ({
                        ...prev,
                        ascendancyPointBudget: ascendancyPointBudget === null ? undefined : ascendancyPointBudget,
                      }));
                    }}
                  />
                </label>
                <span className="meta-chip num" title="일반 지출 = 공용 + max(I, II)">
                  지출 {passivePointUsage?.ordinarySpent ?? 0}P / {passivePointUsage?.ordinaryBudget ?? '미확정'}P
                </span>
                <span style={{ fontSize: 11, color: pob.passivePointBudget?.source === 'assumed_endgame' ? 'var(--gold-bright)' : 'var(--text-muted)' }}>
                  {pob.passivePointBudget?.source === 'character' ? '캐릭터 진행도' : pob.passivePointBudget?.source === 'manual' ? '사용자 입력' : pob.passivePointBudget?.source === 'assumed_endgame' ? '완주 가정' : '진행도 미입력'}
                </span>
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Layers size={13} style={{ color: 'var(--text-muted)' }} />
                <select
                  className="select"
                  style={{ height: 30, fontSize: 12 }}
                  aria-label="트리 스펙 전환"
                  value={pob.activeTreeSpecId ?? ''}
                  onChange={(e) => {
                    if (e.target.value) store.switchPob2TreeSpec(e.target.value);
                  }}
                >
                  <option value="">트리 스펙 ({treeSpecs.length}개 저장됨)</option>
                  {treeSpecs.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      스펙: {sp.nameKo} ({sp.allocatedNodeIds.length}노드)
                    </option>
                  ))}
                </select>
                <input
                  className="input"
                  style={{ height: 30, width: 132, fontSize: 12 }}
                  placeholder="스펙 이름 (예: 레벨링)"
                  aria-label="새 트리 스펙 이름"
                  value={treeSpecDraft}
                  onChange={(e) => setTreeSpecDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !isImeComposing(e)) {
                      store.savePob2TreeSpec(treeSpecDraft.trim() || `스펙 ${treeSpecs.length + 1}`);
                      setTreeSpecDraft('');
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.savePob2TreeSpec(treeSpecDraft.trim() || `스펙 ${treeSpecs.length + 1}`);
                    setTreeSpecDraft('');
                  }}
                >
                  <Plus size={12} />
                  스펙 저장
                </button>
                {pob.activeTreeSpecId && treeSpecs.some((s) => s.id === pob.activeTreeSpecId) && (
                  confirmDeleteSpecId === pob.activeTreeSpecId ? (
                    <span style={{ display: 'inline-flex', gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        aria-label="선택 트리 스펙 삭제 확인"
                        onClick={() => {
                          const targetId = pob.activeTreeSpecId!;
                          setConfirmDeleteSpecId(null);
                          store.deletePob2TreeSpec(targetId);
                        }}
                      >
                        스펙 삭제 확인
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setConfirmDeleteSpecId(null)}
                      >
                        취소
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label="선택 트리 스펙 삭제"
                      onClick={() => setConfirmDeleteSpecId(pob.activeTreeSpecId!)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )
                )}
              </div>

              {(wsNodes.set1.length > 0 || wsNodes.set2.length > 0 || (wsNodes.set3?.length ?? 0) > 0) && (
                <details style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  <summary style={{ cursor: 'pointer', color: 'var(--text-muted)' }}>
                    소속 노드 목록 · I {wsNodes.set1.length}개 / II {wsNodes.set2.length}개 / III {(wsNodes.set3 ?? []).length}개
                  </summary>
                  <div style={{ display: 'flex', gap: 10, marginTop: 6, maxWidth: 520 }}>
                    {([['I', wsNodes.set1], ['II', wsNodes.set2], ['III', wsNodes.set3 ?? []]] as const).map(([label, ids]) => (
                      <div key={label} style={{ minWidth: 0, flex: 1 }}>
                        <strong style={{ color: label === 'I' ? '#f08675' : label === 'II' ? '#6fe6be' : '#a78bfa' }}>{label}</strong>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 3 }}>
                          {ids.slice(0, 12).map((id) => (
                            <button key={id} type="button" className="filter-chip" onClick={() => jumpToTreeNode(id)}>
                              {bundle.tree.nodes[id] ? localizePoe2NodeNameKo(bundle.tree.nodes[id]) : id}
                            </button>
                          ))}
                          {ids.length > 12 && <span className="meta-chip">+{ids.length - 12}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
            </details>
          )}

          {shareModalOpen && (
            <section className="panel panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ fontSize: 13.5 }}>빌드 공유 · 외부 링크 / PoB2 코드 가져오기</strong>
                <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-sm" onClick={() => transfer.open({ target: 'wlp' })}>
                    <Copy size={13} />
                    WLP2 코드 복사
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => transfer.open({ target: 'pob' })}>
                    <Download size={13} />
                    PoB2 / pobb.in 코드 복사
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => transfer.open({ target: 'public' })}>
                    <Share2 size={13} />
                    짧은 링크 공유 (/b/...)
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input mono"
                  placeholder="Mobalytics · Maxroll · poe.ninja · pobb.in · Pastebin 링크, WLP2:/PoB2 코드, <PathOfBuilding> XML"
                  value={shareCodeDraft}
                  onChange={(e) => setShareCodeDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !isImeComposing(e)) void handleUniversalImport();
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={importingCode || universalImporter.busy || !shareCodeDraft.trim()}
                  onClick={() => void handleUniversalImport()}
                >
                  {importingCode || universalImporter.busy ? '가져오는 중...' : '불러오기'}
                </button>
              </div>
            </section>
          )}

          {treeFocus === 'atlas' ? (
            <BuildAtlasPanel store={store} />
          ) : (
            <>
              {simTreePreview && !activePreviewProposal && (
                <section className="sim-tree-preview-banner" aria-label="시뮬레이터 최적 트리 미리보기">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="tag tag-gold"><GitBranch size={11} /> 시뮬레이터 미리보기</span>
                    <strong>{simTreePreview.labelKo}</strong>
                    <span className="tag tag-quiet num">
                      화력 {simTreePreview.dpsGainPct >= 0 ? '+' : ''}{simTreePreview.dpsGainPct.toFixed(1)}% · 생존{' '}
                      {simTreePreview.ehpGainPct >= 0 ? '+' : ''}{simTreePreview.ehpGainPct.toFixed(1)}%
                    </span>
                    {pathChanges.length > 0 && <span className="tag tag-quiet num">{pathChanges.join(' / ')}</span>}
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        store.setPob2State(simTreePreview.nextState);
                        store.pushToast('jade', '최적 패시브 트리 적용', simTreePreview.labelKo);
                        setSimTreePreview(null);
                      }}
                    >
                      <Check size={12} /> 이 트리 바로 적용
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setSimLaunchMode((prev) => ({ mode: 'tree_opt', nonce: prev.nonce + 1 }));
                        store.setBuildSubTab('simulator');
                      }}
                    >
                      시뮬레이터로 돌아가기
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setSimTreePreview(null)}
                    >
                      <X size={12} /> 미리보기 닫기
                    </button>
                  </div>
                </section>
              )}
              {activePreviewProposal && proposalTreePreview && (
                <section className="build-proposal-preview-bar" aria-label="AI 제안 패시브 트리 미리보기">
                  <div className="build-proposal-preview-head">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                        <span className="tag tag-sky">
                          <GitBranch size={11} />
                          {activePreviewProposal.status === 'applied' ? '적용한 제안 · 트리 미리보기' : 'AI 제안 트리 미리보기'}
                        </span>
                        <strong style={{ fontSize: 13.5 }}>{activePreviewProposal.titleKo}</strong>
                        <span className="tag tag-quiet num">
                          {pathChanges.length > 0
                            ? pathChanges.join(' / ')
                            : hasPassivePathOp ? '현재 패시브 배정과 동일' : '패시브 경로 제안 없음'}
                        </span>
                        {proposalRentTempNodeSet.size > 0 && (
                          <span className="tag tag-gold num">
                            임시 임대(추후 철거) {proposalRentTempNodeSet.size}P
                          </span>
                        )}
                        {proposalTreePreview.isStale && activePreviewProposal.status === 'pending' && (
                          <span className="tag tag-quiet">기준 변경됨</span>
                        )}
                      </div>
                      {activePreviewProposal.summaryKo && (
                        <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                          {activePreviewProposal.summaryKo}
                        </p>
                      )}
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {activePreviewProposal.status === 'pending' && !proposalTreePreview.isStale && (
                        (completeDpsAvailable || Boolean(activePreviewProposal.verification)) ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              const res = store.applyAiProposal(activePreviewProposal.id);
                              if (res.ok) store.setPreviewAiProposalId(null);
                            }}
                          >
                            <Check size={12} />
                            이 제안 적용
                          </button>
                        ) : (
                          <span className="tag tag-gold" title="PoB2 1.0 정밀 검산이 완료된 제안만 바로 적용할 수 있습니다.">
                            1.0 정밀 검산 전 적용 불가
                          </span>
                        )
                      )}
                      {activePreviewProposal.status === 'pending' && proposalTreePreview.isStale && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => store.rebaseAiProposal(activePreviewProposal.id)}
                        >
                          <RefreshCw size={12} />
                          현재 빌드로 재계산
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          store.setPob2CompareFromProposal(activePreviewProposal.id);
                          store.setBuildSubTab('compare');
                        }}
                      >
                        <GitCompareArrows size={12} />
                        비교 탭에서 상세 보기
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => store.setPreviewAiProposalId(null)}
                      >
                        <X size={12} />
                        미리보기 닫기
                      </button>
                    </div>
                  </div>

                  {(() => {
                    const shownDeltas =
                      proposalTreePreview.deltas.length > 0
                        ? proposalTreePreview.deltas
                        : activePreviewProposal.verification
                          ? activePreviewProposal.deltas
                          : [];
                    if (shownDeltas.length === 0) return null;
                    return (
                    <div className="a2ui-delta-strip">
                      {shownDeltas.slice(0, 5).map((d) => {
                        const sign = d.delta > 0 ? '+' : '';
                        const cls = d.delta > 0 ? 'jade' : d.delta < 0 ? 'crimson' : '';
                        return (
                          <div key={d.key} className="a2ui-delta-pill">
                            <span className="a2ui-delta-label">{d.labelKo}</span>
                            <span className={`a2ui-delta-val num ${cls}`}>
                              {d.after.toLocaleString()}
                              {d.unit}{' '}
                              {d.delta !== 0
                                ? `(${sign}${d.delta.toLocaleString()}${d.unit}${
                                    d.deltaPct !== null && d.unit !== '%'
                                      ? ` / ${d.deltaPct > 0 ? '+' : ''}${d.deltaPct.toFixed(1)}%`
                                      : ''
                                  })`
                                : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    );
                  })()}

                  {switchableAiProposals.length > 1 && (
                    <div className="build-proposal-switch-row">
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>다른 제안 바로 전환:</span>
                      {switchableAiProposals.map((p) => {
                        const active = p.id === activePreviewProposal.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`filter-chip ${active ? 'active' : ''}`}
                            onClick={() => {
                              store.setPreviewAiProposalId(p.id);
                              const nextPreview = previewProposalOnState(bundle, pob, p);
                              if (nextPreview.focusNodeId) jumpToTreeNode(nextPreview.focusNodeId);
                            }}
                          >
                            {p.titleKo}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              <div className="tree-split">
              <section className="panel stretch-panel" aria-label="전체 패시브 스킬 트리 캔버스">
                <div className="panel-header" style={{ padding: '10px 16px' }}>
                  <h2 className="panel-title">전체 패시브 트리</h2>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span className="panel-hint num">
                      {Object.keys(bundle.tree.nodes).length.toLocaleString()}노드 · {proposalTreePreview ? '제안 기준 · ' : simTreePreview ? '시뮬레이터 기준 · ' : ''}일반 {treeReport.allocatedPassiveCount}P · 전직 {treeReport.allocatedAscendancyCount}P · 주얼 {treeReport.socketedJewelCount}장
                      {treeAnoint && ` · 성유: ${localizePoe2NodeNameKo(treeAnoint)}`}
                    </span>
                    <button
                      type="button"
                      className={`btn btn-sm ${hasTimelessOverrides ? 'btn-gold-outline' : ''}`}
                      onClick={() => {
                        setTimelessModalSocketId(activeNode?.kind === 'jewel' ? activeNode.id : null);
                        setTimelessModalOpen(true);
                      }}
                    >
                      <Gem size={12} />
                      군단주얼 검색기
                      {hasTimelessOverrides && (
                        <span className="tag tag-jade num" style={{ marginLeft: 4, fontSize: 10 }}>
                          {Object.keys(pob.timelessOverrides ?? {}).length}장
                        </span>
                      )}
                    </button>
                  </div>
                </div>

                <PassiveTreeCanvas
                  tree={bundle.tree}
                  socketables={bundle.socketables}
                  classId={pob.classId}
                  ascendancyId={pob.ascendancyId}
                  allocatedNodeIds={pob.allocatedNodeIds}
                  socketedJewels={previewTree.socketedJewels}
                  jewelItems={previewTree.jewelItems}
                  timelessOverrides={previewTree.timelessOverrides}
                  timelessCatalog={timelessCatalog}
                  searchQuery={treeSearch}
                  focusMode={treeFocus}
                  selectedNodeId={activeNode?.id ?? null}
                  focusNodeId={focusNode?.id ?? null}
                  focusNonce={focusNode?.nonce ?? 0}
                  weaponSetNodes={wsNodes}
                  displayAllocatedNodeIds={(proposalTreePreview || simTreePreview) ? previewTree.allocatedNodeIds : undefined}
                  displayWeaponSetNodes={(proposalTreePreview || simTreePreview) ? normalizeWeaponSetNodes(previewTree.weaponSetNodes) : undefined}
                  treeEditMode={treeEditMode}
                  viewFilter={treeViewFilter}
                  allocationState={pob}
                  anointedNodeId={previewTree.anointedNodeId ?? null}
                  variantOverrides={previewTree.variantOverrides}
                  powerHighlightIds={powerHighlightIds}
                  proposalAddedIds={proposalAddedNodeSet}
                  proposalRemovedIds={proposalRemovedNodeSet}
                  proposalMovedIds={proposalMovedNodeSet}
                  proposalRentTempIds={proposalRentTempNodeSet}
                  heatmap={shownHeatmap}
                  heatmapSourceLabel={nodePower.fresh ? 'PoB2 정밀' : completeDpsAvailable ? '간이 추정' : undefined}
                  onSelectNode={(id) => setSelectedNodeId(id)}
                  onAllocatePath={store.allocatePob2PassivePath}
                  onUnallocateNode={store.unallocatePob2PassiveNode}
                  onAllocateWeaponSetNode={store.allocatePob2WeaponSetNode}
                  onUnallocateWeaponSetNode={store.unallocatePob2WeaponSetNode}
                  onAllocationError={(errorKo) => store.pushToast('crimson', '패시브 배정 불가', errorKo)}
                  onResetFocusMain={() => setTreeFocus('main')}
                />

                <div className="panel-footer" style={{ padding: '9px 16px' }}>
                  <span>
                    드래그 이동 · 휠 확대 · 좌클릭 배정 ({treeEditMode === 'main' ? '공용' : treeEditMode === 'ws1' ? '무기 세트 I' : treeEditMode === 'ws2' ? '무기 세트 II' : '무기 세트 III'}) · 우클릭 해제
                    {' · '}<span style={{ color: '#e8c170' }}>● 공용</span>
                    {' · '}<span style={{ color: '#f08675' }}>━ I</span>
                    {' · '}<span style={{ color: '#6fe6be' }}>┄ II</span>
                    {' · '}<span style={{ color: '#a78bfa' }}>┈ III</span>
                  </span>
                  <div style={{ display: 'inline-flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void openAllowedExternalUrl('https://poe.ninja/poe2/builds')}
                    >
                      <ExternalLink size={12} />
                      poe.ninja 랭커
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void openAllowedExternalUrl('https://mobalytics.gg/poe-2/builds')}
                    >
                      <ExternalLink size={12} />
                      Mobalytics
                    </button>
                  </div>
                </div>
              </section>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                {(isExpert || attributeNodes.unset.length > 0) && (
                <section className="panel">
                  <div className="panel-header" style={{ padding: '10px 15px' }}>
                    <h2 className="panel-title">{isExpert ? '실시간 빌드 스냅샷' : `미지정 +5 능력치 노드 (${attributeNodes.unset.length}개)`}</h2>
                    {isExpert && (precisePlayer ? (
                      <span className="tag tag-quiet">PoB2 정밀</span>
                    ) : completeDpsAvailable ? (
                      <span className={`tag ${report.survivalGrade === '안정' ? 'tag-jade' : report.survivalGrade === '주의' ? 'tag-gold' : 'tag-crimson'}`}>
                        생존 {report.survivalGrade}
                      </span>
                    ) : (
                      <span className="tag tag-quiet">1.0 데스크톱 PoB2 필요</span>
                    ))}
                  </div>
                  {isExpert && (
                    <div className="metric-strip" style={{ border: 'none', borderRadius: 0 }}>
                      <div className="metric-cell" style={{ padding: '9px 13px' }}>
                        <span className="kpi-label">생명력 / ES</span>
                        <span className="num" style={{ fontSize: 14.5, fontWeight: 700 }}>
                          {precisePlayer
                            ? `${fmtInt(pobNum(precisePlayer, 'Life'))} / ${fmtInt(pobNum(precisePlayer, 'EnergyShield'))}`
                            : completeDpsAvailable ? `${report.totalLife.toLocaleString()} / ${report.totalEs.toLocaleString()}` : '검증 범위 외'}
                        </span>
                      </div>
                      <div className="metric-cell" style={{ padding: '9px 13px' }}>
                        <span className="kpi-label">원소 / 카오스 저항</span>
                        <span className="num" style={{ fontSize: 14.5, fontWeight: 700, color: '#e6dcc8' }}>
                          {precisePlayer
                            ? (() => {
                                const eles = [
                                  pobNum(precisePlayer, 'FireResist'),
                                  pobNum(precisePlayer, 'ColdResist'),
                                  pobNum(precisePlayer, 'LightningResist'),
                                ].filter((v): v is number => v !== null);
                                return `${fmtPct(eles.length > 0 ? Math.min(...eles) : null)} / ${fmtPct(pobNum(precisePlayer, 'ChaosResist'))}`;
                              })()
                            : completeDpsAvailable ? `${report.eleResPct}% / ${report.chaosResPct}%` : '검증 범위 외'}
                        </span>
                      </div>
                      <div className="metric-cell" style={{ padding: '9px 13px' }}>
                        <span className="kpi-label">힘 · 민 · 지</span>
                        <span className="num" style={{ fontSize: 14, fontWeight: 700 }}>
                          {precisePlayer
                            ? `${fmtInt(pobNum(precisePlayer, 'Str'))} / ${fmtInt(pobNum(precisePlayer, 'Dex'))} / ${fmtInt(pobNum(precisePlayer, 'Int'))}`
                            : completeDpsAvailable ? `${report.str} / ${report.dex} / ${report.int}` : '검증 범위 외'}
                        </span>
                      </div>
                    </div>
                  )}
                  {attributeNodes.all.length > 0 && (
                    <div className="pobx-attr-bar">
                      <span className="num">
                        속성 선택 노드 {attributeNodes.all.length}개 · 힘 {attributeNodes.count.str} · 민첩 {attributeNodes.count.dex} · 지능{' '}
                        {attributeNodes.count.int}
                        {attributeNodes.unset.length > 0 && (
                          <strong className="pobx-attr-unset"> · 미지정 {attributeNodes.unset.length}</strong>
                        )}
                      </span>
                      {attributeNodes.unset.length > 0 && (
                        <span className="pobx-attr-actions">
                          미지정을 모두
                          {ATTRIBUTE_CHOICES.map((choice) => (
                            <button
                              key={choice.id}
                              type="button"
                              className="btn btn-sm"
                              onClick={() => store.setPob2AttributeNodeChoice(attributeNodes.unset, choice.id)}
                            >
                              {choice.labelKo}
                            </button>
                          ))}
                        </span>
                      )}
                    </div>
                  )}
                </section>
                )}

                <section className="panel" aria-label="선택 노드 및 주얼 소켓 관리">
                  <div className="panel-header" style={{ padding: '10px 15px' }}>
                    <h2 className="panel-title">
                      {activeNode?.kind === 'jewel' ? '주얼 소켓 · 반경 관리' : '선택 노드 · 성유 상세'}
                    </h2>
                    {allocatedJewelSockets.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="클릭할 때마다 배정된 주얼 소켓으로 순서대로 이동합니다"
                        onClick={() => {
                          const curIdx = activeNode ? allocatedJewelSockets.indexOf(activeNode.id) : -1;
                          const nextId = allocatedJewelSockets[(curIdx + 1) % allocatedJewelSockets.length];
                          jumpToTreeNode(nextId);
                        }}
                      >
                        주얼 소켓 ({allocatedJewelSockets.length})
                      </button>
                    )}
                  </div>

                  <div className="panel-body" style={{ padding: '11px 15px', display: 'flex', flexDirection: 'column', gap: 9 }}>
                    {activeNode ? (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <strong style={{ fontSize: 13.5 }}>
                            {localizePoe2NodeNameKo(activeNode)}
                            {store.displayPrefs.showEnglishNames && activeNode.name ? ` (${activeNode.name})` : ''}
                            <small className="panel-hint num"> #{activeNode.id}</small>
                          </strong>
                          <span
                            className={`tag ${
                              previewNodeStatus ? 'tag-sky' : pob.anointedNodeId === activeNode.id
                                ? 'tag-gold'
                                : allocatedSet.has(activeNode.id) || wsNodes.set1.includes(activeNode.id) || wsNodes.set2.includes(activeNode.id) || (wsNodes.set3 ?? []).includes(activeNode.id)
                                  ? 'tag-jade'
                                  : 'tag-quiet'
                            }`}
                          >
                            {previewNodeStatus || (pob.anointedNodeId === activeNode.id
                              ? '성유 부여'
                              : wsNodes.set1.includes(activeNode.id)
                                ? '무기 세트 I'
                                : wsNodes.set2.includes(activeNode.id)
                                  ? '무기 세트 II'
                                  : (wsNodes.set3 ?? []).includes(activeNode.id)
                                    ? '무기 세트 III'
                                  : allocatedSet.has(activeNode.id)
                                    ? '배정됨'
                                    : '미배정')}
                          </span>
                        </div>

                        {activeNode.kind !== 'start' && activeNode.kind !== 'ascStart' && (
                          <button type="button" className="btn btn-sm" onClick={() => {
                            setSelectedNodeId(activeNode.id);
                            setSimLaunchMode((prev) => ({ mode: 'single_node', nonce: prev.nonce + 1 }));
                            store.setBuildSubTab('simulator');
                          }}>이 노드 시뮬레이션</button>
                        )}
                        {activeNode.stats.includes(ATTRIBUTE_NODE_STAT) && allocatedSet.has(activeNode.id) && (
                          <div className="pobx-attr-pick">
                            <span className="pobx-field-label">
                              이 노드가 주는 능력치{' '}
                              {!attributeNodes.choices[activeNode.id] && (
                                <strong style={{ color: 'var(--gold-bright)' }}>· 아래에서 힘/민첩/지능을 고르세요</strong>
                              )}
                            </span>
                            <div className="segmented" role="group" aria-label="속성 노드 능력치 선택">
                              {ATTRIBUTE_CHOICES.map((choice) => (
                                <button
                                  key={choice.id}
                                  type="button"
                                  className={`segmented-btn ${attributeNodes.choices[activeNode.id] === choice.id ? 'active' : ''}`}
                                  onClick={() =>
                                    store.setPob2AttributeNodeChoice(
                                      activeNode.id,
                                      attributeNodes.choices[activeNode.id] === choice.id ? null : choice.id,
                                    )
                                  }
                                >
                                  {choice.labelKo} +5
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {activeNode.kind === 'jewel' ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <label className="calc-field">
                              장착 주얼 선택 (루비 · 에메랄드 · 사파이어 · 시간 상실 · 고유)
                              <select
                                className="select"
                                style={{ width: '100%' }}
                                value={pob.socketedJewels[activeNode.id] || ''}
                                onChange={(e) => store.socketPob2Jewel(activeNode.id, e.target.value || null)}
                              >
                                <option value="">(빈 주얼 소켓)</option>
                                {bundle.socketables.jewels.map((jw) => (
                                  <option key={jw.id} value={jw.id}>
                                    {jw.nameKo}
                                  </option>
                                ))}
                              </select>
                            </label>
                            {activeNodeJewel && (
                              <div style={{ paddingLeft: 4, fontSize: 12.5, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                                {activeNodeJewel.stats.map((s, idx) => (
                                  <div key={idx}>• {localizePoe2StatKo(s)}</div>
                                ))}
                                {activeNodeRadiusStats && (
                                  <div style={{ color: 'var(--jade)', fontWeight: 600, marginTop: 2 }}>
                                    반경 실시간 감지: 소형 {activeNodeRadiusStats.smallCount}개 · 주요 {activeNodeRadiusStats.notableCount}개 증폭 중
                                  </div>
                                )}
                              </div>
                            )}
                            {!activeNodeJewel && pob.jewelItems?.[activeNode.id] && !pob.timelessOverrides?.[activeNode.id] && (
                              <div style={{ paddingLeft: 4, fontSize: 12, color: 'var(--text-secondary)', display: 'grid', gap: 3 }}>
                                <strong style={{ color: 'var(--gold)' }}>가져온 원문 주얼</strong>
                                <pre className="mono" style={{ margin: 0, fontSize: 11, whiteSpace: 'pre-wrap' }}>
                                  {pob.jewelItems[activeNode.id]}
                                </pre>
                              </div>
                            )}
                            {pob.timelessOverrides?.[activeNode.id] && (() => {
                              const ovr = pob.timelessOverrides[activeNode.id];
                              const mappedCount = Object.keys(ovr.conqueredNotables).length;
                              return (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 8,
                                      padding: '7px 9px',
                                      borderRadius: 7,
                                      background:
                                        ovr.family === 'hate'
                                          ? 'rgba(167, 139, 250, 0.12)'
                                          : 'rgba(212, 168, 83, 0.12)',
                                      border:
                                        ovr.family === 'hate'
                                          ? '1px solid rgba(167, 139, 250, 0.42)'
                                          : '1px solid rgba(212, 168, 83, 0.42)',
                                      fontSize: 12,
                                    }}
                                  >
                                    <TimelessJewelEmblem family={ovr.family} size={18} />
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                                      <strong style={{ color: 'var(--text-primary)' }}>
                                        {ovr.family === 'heroic' ? '영웅적인 비극' : '죽지 않는 증오'} #{ovr.seed} · {ovr.leader}
                                      </strong>
                                      <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                                        정복 주요 {mappedCount}개
                                        {ovr.family === 'hate' && ovr.desecrated?.length
                                          ? ` · 훼손 ${ovr.desecrated.length}줄`
                                          : ''}
                                        {ovr.family === 'hate' && ovr.tributeOverride !== undefined
                                          ? ` · 공물 ${ovr.tributeOverride}`
                                          : ''}
                                      </span>
                                    </div>
                                  </div>
                                  {pob.jewelItems?.[activeNode.id] && (
                                    <details style={{ fontSize: 11, color: 'var(--text-muted)', paddingLeft: 2 }}>
                                      <summary style={{ cursor: 'pointer' }}>PoB2 원문 텍스트 보기</summary>
                                      <pre className="mono" style={{ margin: '4px 0 0', fontSize: 10.5, whiteSpace: 'pre-wrap' }}>
                                        {pob.jewelItems[activeNode.id]}
                                      </pre>
                                    </details>
                                  )}
                                </div>
                              );
                            })()}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  setTimelessModalSocketId(activeNode.id);
                                  setTimelessModalOpen(true);
                                }}
                              >
                                <Gem size={12} />
                                {pob.timelessOverrides?.[activeNode.id] ? '군단주얼 편집 · 분석' : '군단주얼 분석 · 검색기 열기'}
                              </button>
                              {pob.timelessOverrides?.[activeNode.id] && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => store.setPob2TimelessOverride(activeNode.id, null)}
                                >
                                  군단주얼 해제
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <>
                            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                              {activeNode.stats.length > 0 ? (
                                activeNode.stats.map((s, idx) => <div key={idx}>• {localizePoe2StatKo(s)}</div>)
                              ) : (
                                <div>스타팅 또는 연결 거점 노드입니다.</div>
                              )}
                            </div>

                            {activeNode.kind === 'notable' && !activeNode.asc && (
                              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                {activeAnointRecipe
                                  ? `GGG ${bundle.tree.version === '1_0' ? '1.0' : '0.5.5'} 성유 조합: ${activeAnointRecipe.map(formatAnointIngredientKo).join(' + ')}`
                                  : '현재 트리 원본에서 성유 조합 미확인'}
                              </div>
                            )}

                            {activeNode.choiceEffects?.length ? (
                              <LaunchTreeChoiceEffects
                                node={activeNode}
                                selectedEffectId={pob.variantOverrides?.[activeNode.id] ?? null}
                                storageStatus={null}
                                mode="build"
                                allocated={allocatedSet.has(activeNode.id)}
                                onSelect={(effectId) => store.setPob2PassiveVariantChoice(activeNode.id, effectId)}
                              />
                            ) : null}

                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              {activeNode.kind !== 'start' && activeNode.kind !== 'ascStart' && currentClass && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => {
                                    if (treeEditMode !== 'main') {
                                      const setNum: 1 | 2 | 3 = treeEditMode === 'ws1' ? 1 : treeEditMode === 'ws2' ? 2 : 3;
                                      const list = setNum === 1 ? wsNodes.set1 : setNum === 2 ? wsNodes.set2 : wsNodes.set3 ?? [];
                                      if (list.includes(activeNode.id)) store.unallocatePob2WeaponSetNode(setNum, activeNode.id);
                                      else store.allocatePob2WeaponSetNode(setNum, activeNode.id);
                                      return;
                                    }
                                    if (allocatedSet.has(activeNode.id)) {
                                      store.unallocatePob2PassiveNode(activeNode.id);
                                    } else {
                                      const plan = planPassiveAllocation(bundle.tree, pob, {
                                        scope: 'shared',
                                        targetNodeId: activeNode.id,
                                      });
                                      if (plan.ok && plan.path.length > 0) {
                                        store.allocatePob2PassivePath(plan.path);
                                      } else if (!plan.ok && plan.errorKo) {
                                        store.pushToast('crimson', '패시브 배정 불가', plan.errorKo);
                                      }
                                    }
                                  }}
                                >
                                  {treeEditMode !== 'main'
                                    ? (treeEditMode === 'ws1' ? wsNodes.set1 : treeEditMode === 'ws2' ? wsNodes.set2 : wsNodes.set3 ?? []).includes(activeNode.id)
                                      ? '무기 세트 해제'
                                      : `무기 세트 ${treeEditMode === 'ws1' ? 'I' : treeEditMode === 'ws2' ? 'II' : 'III'} 배정`
                                    : allocatedSet.has(activeNode.id)
                                      ? '이 노드 배정 해제'
                                      : '최단 경로로 배정하기'}
                                </button>
                              )}
                              {activeNode.kind === 'notable' && !activeNode.asc && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() =>
                                    store.setPob2AnointedNode(pob.anointedNodeId === activeNode.id ? null : activeNode.id)
                                  }
                                >
                                  <Sparkles size={12} />
                                  {pob.anointedNodeId === activeNode.id ? '목걸이 성유 해제' : '목걸이 성유 부여'}
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </>
                    ) : (
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>트리에서 노드를 클릭해 상세 정보를 확인하세요.</div>
                    )}
                  </div>
                </section>

                <section className="panel" aria-label="다음 추천 효율 노드">
                  <div className="panel-header" style={{ padding: '8px 15px', flexWrap: 'wrap', gap: 6 }}>
                    <h2 className="panel-title">다음 투자 효율 TOP 5</h2>
                    <div className="segmented" role="group" aria-label="추천 노드 기준">
                      {(
                        [
                          { id: 'dps', label: 'DPS' },
                          { id: 'ehp', label: 'EHP' },
                          { id: 'life', label: '생명' },
                          { id: 'es', label: 'ES' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`segmented-btn ${nodePowerMetric === m.id ? 'active' : ''}`}
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          onClick={() => setNodePowerMetric(m.id)}
                          disabled={!completeDpsAvailable && !store.pobPrecise.view.available}
                          title={!completeDpsAvailable && !store.pobPrecise.view.available ? '1.0 정밀 엔진 계산 전이라 다음 투자 효율 순위를 표시할 수 없습니다.' : undefined}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {store.pobPrecise.view.available && treeHeatmap && (
                    <div className="pobx-power-bar">
                      <span className={`pob-engine-chip ${nodePower.fresh ? 'is-precise' : ''}`}>
                        <span className={`pob-engine-dot ${nodePower.state.status === 'running' ? 'is-busy' : nodePower.fresh ? '' : 'is-idle'}`} />
                        {nodePower.state.status === 'running'
                          ? `PoB2 계산 중 ${nodePower.state.done.toLocaleString()} / ${nodePower.state.total.toLocaleString()}`
                          : nodePower.fresh
                            ? `PoB2 정밀 · 노드 ${nodePower.heatmap?.evaluatedNodeCount.toLocaleString()}개 · ${(nodePower.state.ms / 1000).toFixed(1)}초`
                            : completeDpsAvailable
                              ? '간이 추정'
                              : 'PoB2 정밀 계산 대기'}
                      </span>
                      {nodePower.state.status === 'running' ? (
                        <button type="button" className="btn btn-sm btn-ghost" onClick={nodePower.cancel}>
                          중지
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={store.pobPrecise.view.state !== 'ready' || store.pobPrecise.view.stale}
                          title="도달 가능한 모든 노드를 하나씩 찍어 보고 PoB2로 다시 계산합니다."
                          onClick={nodePower.run}
                        >
                          {nodePower.fresh ? '다시 계산' : 'PoB2로 정밀 계산'}
                        </button>
                      )}
                    </div>
                  )}
                  {shownHeatmap && (
                    <p className="panel-hint" style={{ margin: '8px 14px', whiteSpace: 'normal' }}>
                      {nodePower.fresh
                        ? '목표 노드 하나의 증가량을 경로 포인트로 나눠 정렬합니다. 중간 노드 효과는 제외하며 DPS는 주력 스킬 기준입니다.'
                        : '간이 추정은 중간 노드까지 포함한 경로 전체의 포인트당 증가율로 정렬합니다.'}
                      {nodePower.fresh && (nodePower.state.skipped > 0 || nodePower.state.failed > 0) && (
                        <span role="status"> · 제외 {nodePower.state.skipped}개 · 계산 실패 {nodePower.state.failed}개</span>
                      )}
                    </p>
                  )}
                  {nodePower.state.status === 'running' && (
                    <div className="progress-track" style={{ borderRadius: 0, height: 3 }}>
                      <div
                        className="progress-fill"
                        style={{ width: `${nodePower.state.total > 0 ? (nodePower.state.done / nodePower.state.total) * 100 : 0}%` }}
                      />
                    </div>
                  )}
                  {nodePower.state.error && <p className="pobx-error" style={{ margin: '8px 14px' }}>{nodePower.state.error}</p>}
                  {!completeDpsAvailable && !store.pobPrecise.view.available && (
                    <p role="status" style={{ margin: '10px 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      1.0 정밀 엔진 계산 전이라 다음 투자 효율 순위를 표시할 수 없습니다. 데스크톱 앱에서 PoB2 엔진으로 계산해 보세요.
                    </p>
                  )}
                  <table className="data-table compact">
                    <tbody>
                      {nodePowerList.length > 0 ? (
                        nodePowerList.map((np) => (
                          <tr key={np.nodeId}>
                            <td style={{ padding: '6px 14px' }}>
                              <button
                                type="button"
                                className="btn-link"
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  padding: 0,
                                  textAlign: 'left',
                                  cursor: 'pointer',
                                  color: 'var(--text-primary)',
                                }}
                                title="클릭해 트리에서 위치 미리보기"
                                onClick={() => jumpToTreeNode(np.nodeId)}
                              >
                                <div className="cell-strong" style={{ fontSize: 12.5 }}>{np.name}</div>
                                <div className="num" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                  {np.pathLen}포인트 · DPS {np.dpsGainPct >= 0 ? '+' : ''}{np.dpsGainPct}% · EHP {np.ehpGainPct >= 0 ? '+' : ''}{np.ehpGainPct}%
                                </div>
                              </button>
                            </td>
                            <td className="right nowrap" style={{ padding: '6px 14px' }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  if (!currentClass) return;
                                  jumpToTreeNode(np.nodeId);
                                  if (treeEditMode !== 'main') {
                                    const setNum: 1 | 2 | 3 = treeEditMode === 'ws1' ? 1 : treeEditMode === 'ws2' ? 2 : 3;
                                    const plan = planPassiveAllocation(bundle.tree, pob, {
                                      scope: setNum === 1 ? 'set1' : setNum === 2 ? 'set2' : 'set3',
                                      targetNodeId: np.nodeId,
                                      allowSharedPromotion: true,
                                    });
                                    if (plan.ok) store.allocatePob2WeaponSetNode(setNum, np.nodeId);
                                    else if (plan.errorKo) store.pushToast('crimson', '패시브 배정 불가', plan.errorKo);
                                    return;
                                  }
                                  const plan = planPassiveAllocation(bundle.tree, pob, {
                                    scope: 'shared',
                                    targetNodeId: np.nodeId,
                                  });
                                  if (plan.ok && plan.path.length > 0) {
                                    store.allocatePob2PassivePath(plan.path);
                                  } else if (!plan.ok && plan.errorKo) {
                                    store.pushToast('crimson', '패시브 배정 불가', plan.errorKo);
                                  }
                                }}
                              >
                                배정
                              </button>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td style={{ color: 'var(--text-muted)', fontSize: 12.5, padding: '10px 15px' }}>
                            {shownHeatmap ? (
                              '선택한 지표에서 추천할 노드가 없습니다. 다른 지표나 주력 스킬을 확인하세요.'
                            ) : completeDpsAvailable ? (
                              '상단 [추천 노드 표시]를 켜면 인접 주요 노드 효율을 자동 계산합니다.'
                            ) : store.pobPrecise.view.available ? (
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                                <span>버튼을 누르면 PoB2 1.0 정밀 엔진으로 다음 투자 효율 순위를 계산합니다.</span>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={nodePower.state.status === 'running' || store.pobPrecise.view.state !== 'ready' || store.pobPrecise.view.stale}
                                  onClick={triggerPreciseNodePower}
                                >
                                  {nodePower.state.status === 'running' ? '계산 중…' : 'PoB2로 정밀 계산'}
                                </button>
                              </div>
                            ) : (
                              '1.0 정밀 엔진 계산 전이라 다음 투자 효율 순위를 표시할 수 없습니다.'
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </section>
              </div>
            </div>
            </>
          )}
        </>
      )}

      {store.buildSubTab === 'guide' && (
        <BuildGuideImportPanel store={store} onEdit={(next) => {
          store.setOfficialBuildGuide(next);
          setSelectedIntervalIdx(0);
          setBuildFileName(safeKoreanFileName(next.name, '.build'));
          document.getElementById('official-guide-editor')?.scrollIntoView({ block: 'start' });
        }} />
      )}

      {store.buildSubTab === 'guide' && (
        <div className="equal-split">
          <section className="panel stretch-panel">
            <div className="panel-header">
              <h2 className="panel-title" id="official-guide-editor">공식 .build 한글 가이드 편집기</h2>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => setImportTextOpen((v) => !v)}>
                  <Upload size={13} />
                  해외 .build 불러오기
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void store.publishSharedItem('build', guide.name, `${guide.author ?? guide.class} · ${guide.ascendancy} · ${guide.level_intervals.length}구간`, {
                      guide,
                    })
                  }
                >
                  <Share2 size={13} />
                  파티 공유
                </button>
              </div>
            </div>

            <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderRadius: 6, background: 'var(--bg-input)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>
                    인게임 BuildPlanner 폴더 (.build 파일 {folderBuildFiles.length}개)
                  </span>
                  <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                    {isTauriRuntime() && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={scanningBuildFiles}
                        onClick={() => void refreshBuildPlannerFiles()}
                      >
                        <RefreshCw size={12} />
                        {scanningBuildFiles ? '스캔 중...' : '폴더 새로고침'}
                      </button>
                    )}
                    <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                      <Upload size={12} />
                      PC 파일 열기
                      <input
                        type="file"
                        accept=".build,.json"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          void handleUploadLocalBuildFile(e.target.files?.[0] ?? null);
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
                {folderBuildFiles.length > 0 ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {folderBuildFiles.map((fp) => {
                      const label = fp.split(/[\\/]/).pop() || fp;
                      return (
                        <button
                          key={fp}
                          type="button"
                          className={`filter-chip ${label === buildFileName ? 'active' : ''}`}
                          onClick={() => void handleLoadBuildFileFromPath(fp)}
                          title={fp}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {isTauriRuntime()
                      ? '연동된 BuildPlanner 폴더에서 .build 파일을 찾지 못했습니다. 상단 [설정]에서 경로를 지정하거나 [PC 파일 열기]로 불러오세요.'
                      : '웹 모드에서는 [PC 파일 열기] 또는 [해외 .build 불러오기]로 인게임 빌드 가이드 파일을 열 수 있습니다.'}
                  </div>
                )}
              </div>

              {importTextOpen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <textarea
                    className="textarea mono"
                    rows={4}
                    placeholder="Mobalytics 등에서 받은 .build JSON 내용을 붙여넣으세요..."
                    value={importDraft}
                    onChange={(e) => setImportDraft(e.target.value)}
                  />
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => void reviewEditorFile(importDraft)}>
                    JSON 가져오기 적용
                  </button>
                </div>
              )}

              <div className="calc-grid">
                <label className="calc-field">
                  저장 파일명 (.build)
                  <input className="input mono" value={buildFileName} onChange={(e) => setBuildFileName(e.target.value)} />
                </label>
                <label className="calc-field">
                  빌드 가이드 제목
                  <input
                    className="input"
                    value={guide.name}
                    onChange={(e) => store.setOfficialBuildGuide((p) => ({ ...p, name: e.target.value }))}
                  />
                </label>
              </div>

              {isStructuredGuide(guide)
                ? <OfficialBuildV1Editor guide={guide} onChange={next => {
                  const parsed = parseOfficialBuildJson(serializeOfficialBuildJson(next));
                  if (parsed) store.setOfficialBuildGuide(parsed);
                }} />
                : <button className="btn btn-sm" type="button" onClick={() => {
                  const parsed = parseOfficialBuildJson(serializeOfficialBuildJson(guide));
                  if (parsed) store.setOfficialBuildGuide(parsed);
                }}>공식 v1 필드로 편집</button>}

              <div className="act-pills">
                {guide.level_intervals.map((iv, idx) => (
                  <button
                    key={iv.id}
                    type="button"
                    className={`act-pill ${selectedIntervalIdx === idx ? 'active' : ''}`}
                    onClick={() => setSelectedIntervalIdx(idx)}
                  >
                    <span>Lv.{iv.min_level}~{iv.max_level}</span>
                    <span style={{ fontWeight: 500 }}>{iv.title.split(' ')[0]}</span>
                  </button>
                ))}
              </div>

              {!isStructuredGuide(guide) && activeInterval ? (
                <>
                  <label className="calc-field">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>스킬 · 스왑 노트 (공식 마크업 지원)</span>
                      <span style={{ display: 'flex', gap: 5 }}>
                        <button type="button" className="btn btn-sm" onClick={() => appendMarkup('skills_note', 'gold')}>+금색</button>
                        <button type="button" className="btn btn-sm" onClick={() => appendMarkup('skills_note', 'red')}>+경고</button>
                        <button type="button" className="btn btn-sm" onClick={() => appendMarkup('skills_note', 'b')}>+굵게</button>
                      </span>
                    </div>
                    <textarea
                      className="textarea"
                      rows={2}
                      value={activeInterval.skills_note}
                      onChange={(e) => updateIntervalField('skills_note', e.target.value)}
                    />
                  </label>

                  <label className="calc-field">
                    무기 슬롯 툴팁 메모
                    <input className="input" value={activeInterval.weapon_note} onChange={(e) => updateIntervalField('weapon_note', e.target.value)} />
                  </label>

                  <label className="calc-field">
                    방어구 · 저항 경고 메모
                    <input className="input" value={activeInterval.armour_note} onChange={(e) => updateIntervalField('armour_note', e.target.value)} />
                  </label>

                  <label className="calc-field">
                    반지 · 목걸이 슬롯 메모
                    <input className="input" value={activeInterval.ring_amulet_note} onChange={(e) => updateIntervalField('ring_amulet_note', e.target.value)} />
                  </label>
                </>
              ) : !isStructuredGuide(guide) && !activeInterval ? (
                <div className="empty-state-box">
                  <strong>레벨 구간 메모가 아직 없는 패시브 전용 가이드입니다</strong>
                  <span>패시브 트리는 그대로 유지한 채 레벨별 스킬·장비 툴팁 메모를 추가할 수 있습니다.</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      store.setOfficialBuildGuide((prev) => ({
                        ...prev,
                        level_intervals: [
                          ...prev.level_intervals,
                          {
                            id: `iv-${Date.now()}`,
                            min_level: 1,
                            max_level: 100,
                            title: '기본 구간',
                            skills_note: '',
                            weapon_note: '',
                            armour_note: '',
                            ring_amulet_note: '',
                          },
                        ],
                      }));
                      setSelectedIntervalIdx(0);
                    }}
                  >
                    <Plus size={13} /> 첫 레벨 구간 메모 추가
                  </button>
                </div>
              ) : null}
            </div>
          </section>

          <section className="panel stretch-panel">
            <div className="panel-header">
              <h2 className="panel-title">인게임 빌드 플래너 툴팁 미리보기</h2>
              <span className="panel-hint">오버레이 없이 게임 내 자동 표시</span>
            </div>
            <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {activeInterval ? (
                <div style={{ padding: 14, background: 'var(--bg-input)', border: '1px solid var(--gold-border)', borderRadius: 6 }}>
                  <div style={{ fontSize: 12.5, color: 'var(--gold-bright)', fontWeight: 700, marginBottom: 8 }}>
                    {activeInterval.title} (레벨 {activeInterval.min_level}–{activeInterval.max_level})
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>스킬 젬 창 안내</div>
                      <div>{renderRichPreview(activeInterval.skills_note)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>무기 슬롯</div>
                      <div>{renderRichPreview(activeInterval.weapon_note)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>갑옷 · 방어 슬롯</div>
                      <div>{renderRichPreview(activeInterval.armour_note)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>장신구 슬롯</div>
                      <div>{renderRichPreview(activeInterval.ring_amulet_note)}</div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="empty-state-box">
                  <strong>패시브 전용 .build 가이드</strong>
                  <span>좌측에서 레벨 구간 메모를 추가하면 인게임 툴팁 미리보기가 여기 표시됩니다.</span>
                </div>
              )}

              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                데스크톱 앱에서 <strong>[.build 저장]</strong>을 누르면{' '}
                <span className="mono" style={{ fontSize: 12, color: 'var(--gold-bright)' }}>
                  {store.buildPlannerDir || 'BuildPlanner'}
                </span>{' '}
                폴더에 파일을 저장할 수 있습니다. 게임의 빌드 플래너에서 이름을 확인하고 선택하세요.
              </div>
            </div>
          </section>
        </div>
      )}
      {bundle && (
        <TimelessJewelModal
          open={timelessModalOpen}
          onClose={() => setTimelessModalOpen(false)}
          store={store}
          bundle={bundle}
          initialSocketId={timelessModalSocketId}
          initialCatalog={timelessCatalog}
        />
      )}
    </div>
  );
}
