import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Flame,
  Hammer,
  Layers,
  Lock,
  PictureInPicture2,
  Play,
  Search,
  Shield,
  Sparkles,
  Swords,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CraftValueLadderCard } from '../components/CraftValueLadderCard';
import { activeGearSet } from '../engine/activeGear';
import { computeSlotStatWeights, comparePastedItemAgainstSlot, type StatWeightResult } from '../engine/buildTradeEngine';
import {
  CRAFT_GLOSSARY_KO,
  CRAFT_MOD_CATEGORY_LABELS_KO,
  CRAFT_GUIDE_SAMPLES,
  analyzeIlvlCutoffs,
  buildFriendlyModCatalog,
  buildGuidedCraftPlan,
  buildValueLadderStages,
  computeCraftSpecCeiling,
  diffCraftProgress,
  friendlyModLabelKo,
  getSlotCraftPresets,
  inspectCraftGuideItem,
  quickCraftOddsSummary,
  type CraftModCategoryId,
  type InspectedCraftItem,
} from '../engine/craftGuideEngine';
import {
  CRAFT_PROVENANCE_BADGE_KO,
  affixesPerSide,
  eligibleCraftMods,
  isCraftBase,
  specialCraftBase,
} from '../engine/craftSimEngine';
import { getCraftPrices, localizeCraftCurrencyKo } from '../services/craftPrices';
import { readClipboard, writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import type { CraftBase, CraftDb, CraftMod } from '../types/craftDb';
import type { CraftSelection } from '../types/craftSelection';
import type { PobItemSwapPower } from '../types/pobPrecise';
import { POB_SLOT_OF_GEAR, pobItemTypeKo } from './build/pobSlots';
import './craftGuide.css';

export type CraftGuideCompactSubTab = 'diagnosis' | 'roadmap' | 'catalog' | 'ladder';

export interface CraftGuidePanelProps {
  store: AppStore;
  db: CraftDb;
  selection: CraftSelection;
  onChange: (next: CraftSelection) => void;
  onOpenSimulator?: () => void;
  initialRawText?: string;
  initialRawTextVersion?: number;
  onConsumeInitialRawText?: () => void;
  onRawTextChange?: (rawText: string) => void;
  onOpenOverlay?: (rawText: string) => void;
  overlayVisible?: boolean;
  overlayClickThrough?: boolean;
  onUnlockOverlayClickThrough?: () => void;
  compact?: boolean;
  useCompactSubTabs?: boolean;
  compactSubTab?: CraftGuideCompactSubTab;
  onCompactSubTabChange?: (next: CraftGuideCompactSubTab) => void;
  externalModSideRequest?: { side: 'all' | 'Prefix' | 'Suffix'; nonce: number } | null;
  hideDuplicateCurrentMods?: boolean;
}

const RARITY_LABEL_KO: Record<InspectedCraftItem['rarity'], string> = {
  Normal: '일반 (노멀)',
  Magic: '마법 (매직)',
  Rare: '희귀 (레어)',
  Unique: '고유 (유니크)',
};

const RISK_META = {
  safe: { labelKo: '안전', tagClass: 'tag-jade' },
  moderate: { labelKo: '보통', tagClass: 'tag-gold' },
  high: { labelKo: '주의', tagClass: 'tag-crimson' },
} as const;

const fmtNum = (n: number, digits = 1) =>
  n.toLocaleString('ko-KR', { maximumFractionDigits: digits });

const fmtSigned = (n: number, digits = 1) =>
  `${n >= 0 ? '+' : ''}${n.toLocaleString('ko-KR', { maximumFractionDigits: digits })}`;

interface BuildSwapCheckState {
  loading: boolean;
  source: 'pob2' | 'ts_fallback' | null;
  rollLabel: '최소 롤' | '평균 롤' | '최대 천장';
  dpsDeltaPct: number | null;
  ehpDeltaPct: number | null;
  noteKo: string | null;
  error: string | null;
}

export function CraftGuidePanel({
  store,
  db,
  selection,
  onChange,
  onOpenSimulator,
  initialRawText = '',
  initialRawTextVersion,
  onConsumeInitialRawText,
  onRawTextChange,
  onOpenOverlay,
  overlayVisible = false,
  overlayClickThrough = false,
  onUnlockOverlayClickThrough,
  compact = false,
  useCompactSubTabs = false,
  compactSubTab: controlledCompactSubTab,
  onCompactSubTabChange,
  externalModSideRequest = null,
  hideDuplicateCurrentMods = false,
}: CraftGuidePanelProps) {
  const [internalCompactSubTab, setInternalCompactSubTab] = useState<CraftGuideCompactSubTab>('diagnosis');
  const activeCompactSubTab = controlledCompactSubTab ?? internalCompactSubTab;
  const setCompactSubTab = (next: CraftGuideCompactSubTab) => {
    if (onCompactSubTabChange) onCompactSubTabChange(next);
    else setInternalCompactSubTab(next);
  };
  const [rawText, setRawText] = useState(initialRawText);
  const [previousInspected, setPreviousInspected] = useState<InspectedCraftItem | null>(null);
  const [qualityOverride, setQualityOverride] = useState<number | null>(null);
  const [baseSearch, setBaseSearch] = useState('');
  const [basePickerOpen, setBasePickerOpen] = useState(false);
  const [modCategory, setModCategory] = useState<CraftModCategoryId | 'all'>('all');
  const [modSideFilter, setModSideFilter] = useState<'all' | 'Prefix' | 'Suffix'>('all');
  const [modSearch, setModSearch] = useState('');
  const [securableOnly, setSecurableOnly] = useState(true);
  const [copiedVirtual, setCopiedVirtual] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [highlightedGlossaryKey, setHighlightedGlossaryKey] = useState<string | null>(null);
  const [pastedNotice, setPastedNotice] = useState<string | null>(null);
  const [ilvlDetailsOpen, setIlvlDetailsOpen] = useState(false);
  const swapReqSeqRef = useRef(0);
  const [swapCheck, setSwapCheck] = useState<BuildSwapCheckState>({
    loading: false,
    source: null,
    rollLabel: '최대 천장',
    dpsDeltaPct: null,
    ehpDeltaPct: null,
    noteKo: null,
    error: null,
  });

  const craftableBases = useMemo(() => db.bases.filter(isCraftBase), [db.bases]);

  const filteredBases = useMemo(() => {
    const q = baseSearch.trim().toLowerCase();
    if (!q) return craftableBases.slice(0, 30);
    return craftableBases
      .filter((b) =>
        `${b.nameKo ?? ''} ${b.nameEn} ${b.slot} ${pobItemTypeKo(b.slot)} ${b.tags.join(' ')}`
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 30);
  }, [baseSearch, craftableBases]);

  const inspected = useMemo(
    () =>
      inspectCraftGuideItem(db, {
        rawText,
        baseId: selection.baseId,
        ilvl: selection.ilvl,
        quality: qualityOverride ?? undefined,
      }),
    [db, qualityOverride, rawText, selection.baseId, selection.ilvl],
  );

  // Sync selection baseId/ilvl when pasted text switches to a different base or explicit iLv.
  const activeBase = inspected.base;
  const activeIlvl = inspected.ilvl;
  const maxPerSide = affixesPerSide(activeBase);

  const prices = useMemo(
    () => getCraftPrices(store.marketRates, store.selectedLeague, store.craftExchange),
    [store.craftExchange, store.marketRates, store.selectedLeague],
  );
  const divineRate = useMemo(
    () => store.marketRates.items.find((i) => i.id === 'divine')?.priceEx ?? null,
    [store.marketRates.items],
  );

  // Filter targets so only valid mods for the active base + iLv remain.
  const validTargets = useMemo(() => {
    const eligibleIds = new Set(eligibleCraftMods(db, activeBase.id, activeIlvl).map((m) => m.id));
    return selection.targetModIds.filter((id) => eligibleIds.has(id));
  }, [activeBase.id, activeIlvl, db, selection.targetModIds]);

  const existingModIdSet = useMemo(() => new Set(inspected.mods.map((m) => m.mod.id)), [inspected.mods]);
  const targetModIdSet = useMemo(() => new Set(validTargets), [validTargets]);

  const buildWeights = useMemo(() => {
    const bundle = store.pob2Bundle;
    if (!bundle || !inspected.slotId) return new Map<string, StatWeightResult>();
    try {
      const report = computeSlotStatWeights(bundle.tree, bundle.gems, bundle.socketables, store.pob2State, inspected.slotId);
      return new Map(report.weights.map((w) => [w.statId, w]));
    } catch {
      return new Map<string, StatWeightResult>();
    }
  }, [inspected.slotId, store.pob2Bundle, store.pob2State]);

  const ilvlReport = useMemo(
    () => analyzeIlvlCutoffs(db, activeBase, activeIlvl, validTargets),
    [activeBase, activeIlvl, db, validTargets],
  );

  useEffect(() => {
    setIlvlDetailsOpen(ilvlReport.status !== 't1_complete');
  }, [activeBase.id, ilvlReport.status]);

  useEffect(() => {
    if (!externalModSideRequest) return;
    setModSideFilter(externalModSideRequest.side);
    if (compact) setCompactSubTab('catalog');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalModSideRequest?.nonce]);

  const modCatalog = useMemo(
    () =>
      buildFriendlyModCatalog(db, activeBase, activeIlvl, {
        existingModIds: existingModIdSet,
        targetModIds: targetModIdSet,
        prices,
        buildWeights,
      }),
    [activeBase, activeIlvl, buildWeights, db, existingModIdSet, prices, targetModIdSet],
  );

  const visibleModGroups = useMemo(() => {
    const q = modSearch.trim().toLowerCase();
    return modCatalog.filter((group) => {
      if (modCategory !== 'all' && group.category !== modCategory) return false;
      if (modSideFilter !== 'all' && group.side !== modSideFilter) return false;
      if (!q) return true;
      return `${group.labelKo} ${group.whyGoodKo} ${group.group} ${group.bestAtIlvl.lines.join(' ')} ${group.deterministicSources
        .map((s) => `${s.nameKo} ${s.nameEn}`)
        .join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [modCatalog, modCategory, modSearch, modSideFilter]);

  const presets = useMemo(() => getSlotCraftPresets(db, activeBase, activeIlvl), [activeBase, activeIlvl, db]);

  const specCeiling = useMemo(
    () => computeCraftSpecCeiling(db, inspected, validTargets),
    [db, inspected, validTargets],
  );

  const guidedPlan = useMemo(
    () => buildGuidedCraftPlan(db, inspected, validTargets, prices),
    [db, inspected, prices, validTargets],
  );

  const valueLadderStages = useMemo(
    () => buildValueLadderStages(db, inspected, validTargets, { securableOnly }),
    [db, inspected, securableOnly, validTargets],
  );

  const quickOdds = useMemo(
    () => quickCraftOddsSummary(db, activeBase, activeIlvl, validTargets, prices),
    [activeBase, activeIlvl, db, prices, validTargets],
  );

  const progressDiff = useMemo(
    () => (previousInspected ? diffCraftProgress(db, previousInspected, inspected, validTargets) : null),
    [db, inspected, previousInspected, validTargets],
  );

  const targetModObjects = useMemo(
    () =>
      validTargets
        .map((id) => modCatalog.flatMap((g) => g.tiersAtIlvl).find((m) => m.id === id))
        .filter((m): m is CraftMod => Boolean(m)),
    [modCatalog, validTargets],
  );

  useEffect(() => {
    swapReqSeqRef.current += 1;
    setCopiedVirtual(false);
    setSwapCheck((prev) => ({
      ...prev,
      loading: false,
      dpsDeltaPct: null,
      ehpDeltaPct: null,
      noteKo: null,
      error: null,
    }));
  }, [specCeiling.virtualItemTextMax]);

  function applyPastedText(
    nextText: string,
    diffMode: 'none' | 'capture_snapshot' | 'first_edit_only' = 'capture_snapshot',
    notifyRawChange = true,
  ) {
    const trimmed = nextText.trim();
    if (!trimmed || diffMode === 'none') {
      setPreviousInspected(null);
      if (!trimmed) setQualityOverride(null);
    } else if (diffMode === 'capture_snapshot' && rawText.trim().length > 0 && trimmed !== rawText.trim()) {
      setPreviousInspected(inspected);
    } else if (
      diffMode === 'first_edit_only' &&
      !previousInspected &&
      rawText.trim().length > 0 &&
      trimmed !== rawText.trim()
    ) {
      // Preserve the last stable item as baseline while typing/editing instead of overwriting on every keystroke.
      setPreviousInspected(inspected);
    }
    setRawText(nextText);
    consumedInitialRef.current = trimmed;
    if (!trimmed) {
      if (notifyRawChange) onRawTextChange?.(nextText);
      setPastedNotice(null);
      return;
    }
    try {
      const nextInspected = inspectCraftGuideItem(db, {
        rawText: nextText,
        baseId: selection.baseId,
        ilvl: selection.ilvl,
      });
      const existingIds = nextInspected.mods.map((m) => m.mod.id);
      const nextMaxTargets = affixesPerSide(nextInspected.base) * 2;
      const nextTargets =
        nextInspected.base.id !== selection.baseId
          ? existingIds.slice(0, nextMaxTargets)
          : selection.targetModIds.length > 0
            ? selection.targetModIds
            : existingIds.slice(0, nextMaxTargets);
      onChange({
        baseId: nextInspected.base.id,
        ilvl: nextInspected.ilvl,
        targetModIds: nextTargets,
      });
      if (notifyRawChange) onRawTextChange?.(nextText);
      setQualityOverride(null);
      setPastedNotice(
        `${nextInspected.base.nameKo ?? nextInspected.base.nameEn} · iLv ${nextInspected.ilvl} · 옵션 ${nextInspected.mods.length}개 인식 완료`,
      );
    } catch (err) {
      if (notifyRawChange) onRawTextChange?.(nextText);
      setPastedNotice(err instanceof Error ? err.message : '아이템 원문을 인식하지 못했습니다.');
    }
  }

  const consumedInitialRef = useRef<string>('');
  const consumedVersionRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (initialRawTextVersion !== undefined) {
      if (consumedVersionRef.current === initialRawTextVersion) return;
      consumedVersionRef.current = initialRawTextVersion;
      applyPastedText(initialRawText, 'none', false);
      onConsumeInitialRawText?.();
      return;
    }
    const trimmed = initialRawText.trim();
    if (!trimmed) {
      consumedInitialRef.current = '';
      return;
    }
    if (consumedInitialRef.current === trimmed || rawText.trim() === trimmed) {
      consumedInitialRef.current = trimmed;
      return;
    }
    consumedInitialRef.current = trimmed;
    applyPastedText(initialRawText, 'none', false);
    onConsumeInitialRawText?.();
  }, [initialRawText, initialRawTextVersion]);

  // GGG ToS 3.30.0 Compliant: manual single-shot clipboard read triggered only on explicit click.
  async function handlePasteClipboardClick() {
    const text = await readClipboard();
    if (text && text.trim().length > 4) {
      applyPastedText(text, 'capture_snapshot');
    } else {
      setPastedNotice('클립보드에 복사된 아이템 원문이 없습니다. 게임에서 아이템에 마우스를 올리고 Ctrl+C 후 다시 눌러 주세요.');
    }
  }

  function selectBase(base: CraftBase) {
    setRawText('');
    consumedInitialRef.current = '';
    setPreviousInspected(null);
    setQualityOverride(null);
    setBasePickerOpen(false);
    setPastedNotice(null);
    const nextIlvl = Math.max(selection.ilvl, base.dropLevel ?? 82);
    onChange({ baseId: base.id, ilvl: Math.min(100, nextIlvl), targetModIds: [] });
    onRawTextChange?.('');
  }

  function changeIlvl(nextIlvl: number) {
    const clamped = Math.max(1, Math.min(100, Math.trunc(nextIlvl)));
    if (rawText.trim()) {
      // Update iLv line inside pasted text so user can simulate higher-iLv base ceiling immediately.
      const updatedText = /^(?:Item Level|아이템 레벨)\s*:\s*\d+/mi.test(rawText)
        ? rawText.replace(/^((?:Item Level|아이템 레벨)\s*:\s*)\d+/mi, `$1${clamped}`)
        : `${rawText.trim()}\n--------\nItem Level: ${clamped}`;
      setRawText(updatedText);
      consumedInitialRef.current = updatedText.trim();
      onRawTextChange?.(updatedText);
    }
    // Preserve full targetModIds across iLv previews so lowering then raising iLv restores higher-tier targets.
    onChange({ baseId: activeBase.id, ilvl: clamped, targetModIds: selection.targetModIds });
  }

  function toggleTargetMod(mod: CraftMod) {
    const already = validTargets.includes(mod.id);
    if (already) {
      onChange({ baseId: activeBase.id, ilvl: activeIlvl, targetModIds: validTargets.filter((id) => id !== mod.id) });
      return;
    }
    const withoutSameGroup = targetModObjects.filter((m) => m.group !== mod.group);
    const sideCount = withoutSameGroup.filter((m) => m.type === mod.type).length;
    if (sideCount >= maxPerSide) return;
    onChange({
      baseId: activeBase.id,
      ilvl: activeIlvl,
      targetModIds: [...withoutSameGroup.map((m) => m.id), mod.id],
    });
  }

  function applyPreset(targetIds: readonly string[]) {
    onChange({ baseId: activeBase.id, ilvl: activeIlvl, targetModIds: [...targetIds] });
  }

  function openGlossaryTerm(key: string) {
    setGlossaryOpen(true);
    setHighlightedGlossaryKey(key);
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        document
          .getElementById(`craft-glossary-${key}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  }

  async function runBuildSwapSimulation(rollMode: 'min' | 'mid' | 'max') {
    const seq = ++swapReqSeqRef.current;
    const rollLabel = rollMode === 'min' ? '최소 롤' : rollMode === 'mid' ? '평균 롤' : '최대 천장';
    const itemText =
      rollMode === 'min'
        ? specCeiling.virtualItemTextMin
        : rollMode === 'mid'
          ? specCeiling.virtualItemTextMid
          : specCeiling.virtualItemTextMax;

    setSwapCheck({
      loading: true,
      source: null,
      rollLabel,
      dpsDeltaPct: null,
      ehpDeltaPct: null,
      noteKo: null,
      error: null,
    });

    const slotId = inspected.slotId;
    if (!slotId) {
      setSwapCheck({
        loading: false,
        source: null,
        rollLabel,
        dpsDeltaPct: null,
        ehpDeltaPct: null,
        noteKo: '주얼·플라스크·경로석 등 특수 베이스는 장비 슬롯 장착 비교를 지원하지 않습니다.',
        error: null,
      });
      return;
    }

    if (store.pobPrecise?.view.available) {
      try {
        const basePobSlot = POB_SLOT_OF_GEAR[slotId];
        const pobSlot =
          slotId === 'weapon' || slotId === 'offhand'
            ? basePobSlot + ['', ' Swap', ' Set 3'][activeGearSet(store.pob2State) - 1]
            : basePobSlot;
        const power = await store.pobPrecise.withBuild((call) =>
          call<PobItemSwapPower>('itemSwapPower', { slot: pobSlot, raw: itemText, preserveQuality: true }),
        );
        if (seq !== swapReqSeqRef.current) return;
        const dpsKey =
          (power.base.FullDPS ?? 0) > 0 || (power.with.FullDPS ?? 0) > 0
            ? 'FullDPS'
            : (power.base.CombinedDPS ?? 0) > 0 || (power.with.CombinedDPS ?? 0) > 0
              ? 'CombinedDPS'
              : (power.base.MinionCombinedDPS ?? 0) > 0 || (power.with.MinionCombinedDPS ?? 0) > 0
                ? 'MinionCombinedDPS'
                : 'TotalDPS';
        const dpsPct =
          power.pct[dpsKey] ??
          power.pct.CombinedDPS ??
          power.pct.MinionCombinedDPS ??
          power.pct.TotalDPS ??
          0;
        const ehpPct = power.pct.TotalEHP ?? 0;
        setSwapCheck({
          loading: false,
          source: 'pob2',
          rollLabel,
          dpsDeltaPct: Math.round(dpsPct * 10) / 10,
          ehpDeltaPct: Math.round(ehpPct * 10) / 10,
          noteKo: `내장 PoB2 정밀 엔진으로 "${store.pob2State.buildName}"의 ${pobItemTypeKo(activeBase.slot)} 슬롯 교체 시뮬레이션 완료`,
          error: null,
        });
        return;
      } catch {
        if (seq !== swapReqSeqRef.current) return;
        // Fall through to TS fallback engine below.
      }
    }

    if (store.pob2Bundle) {
      try {
        const fallback = comparePastedItemAgainstSlot(
          store.pob2Bundle.tree,
          store.pob2Bundle.gems,
          store.pob2Bundle.socketables,
          store.pob2State,
          itemText,
          slotId,
        );
        if (seq !== swapReqSeqRef.current) return;
        if (!fallback) {
          throw new Error('가상 아이템 텍스트를 비교할 수 없습니다.');
        }
        setSwapCheck({
          loading: false,
          source: 'ts_fallback',
          rollLabel,
          dpsDeltaPct: Math.round(fallback.dpsDeltaPct * 10) / 10,
          ehpDeltaPct: Math.round(fallback.ehpDeltaPct * 10) / 10,
          noteKo: `로컬 빌드 간이 계산(${store.pob2State.buildName}) 기준 추정치입니다.`,
          error: null,
        });
        return;
      } catch (err) {
        if (seq !== swapReqSeqRef.current) return;
        setSwapCheck({
          loading: false,
          source: null,
          rollLabel,
          dpsDeltaPct: null,
          ehpDeltaPct: null,
          noteKo: null,
          error: err instanceof Error ? err.message : '내 빌드 장착 비교를 계산하지 못했습니다.',
        });
        return;
      }
    }

    if (seq !== swapReqSeqRef.current) return;
    setSwapCheck({
      loading: false,
      source: null,
      rollLabel,
      dpsDeltaPct: null,
      ehpDeltaPct: null,
      noteKo: '빌드 데이터를 불러온 뒤(빌드 탭 방문) 장착 비교를 실행하면 DPS/EHP 변화량을 바로 확인할 수 있습니다.',
      error: null,
    });
  }

  function handleAskAiCoach() {
    const prompt = [
      `현재 제작 가이드에서 "${activeBase.nameKo ?? activeBase.nameEn}" (iLv ${activeIlvl}, ${RARITY_LABEL_KO[inspected.rarity]}) 제작을 검토 중이야.`,
      inspected.mods.length > 0
        ? `현재 붙은 옵션: ${inspected.mods.map((m) => `${m.labelKo} (${m.tier ? `T${m.tier}` : '티어 미상'})`).join(', ')}`
        : '현재 노멀(옵션 없음) 베이스 상태야.',
      targetModObjects.length > 0
        ? `목표 옵션: ${targetModObjects.map((m) => `${friendlyModLabelKo(m)} (${m.tier ? `T${m.tier}` : `iLv ${m.level}`})`).join(', ')}`
        : '아직 목표 옵션을 고르는 중이야.',
      `스펙 천장: ${specCeiling.headlineKo}`,
      `내 빌드("${store.pob2State.buildName}") 기준으로 어떤 옵션을 우선 노리고, 지금 상태에서 가장 화폐를 아끼는 제작 순서와 손절선을 친절하게 알려줘.`,
    ].join('\n');
    void store.sendAiMessage(prompt, { openDrawer: true });
  }

  const lockedT1Count = ilvlReport.lockedT1Mods.length;
  const tabbed = compact && useCompactSubTabs;
  const showDiagnosis = !tabbed || activeCompactSubTab === 'diagnosis';
  const showCatalog = !tabbed || activeCompactSubTab === 'catalog';
  const showLadder = !tabbed || activeCompactSubTab === 'ladder';
  const showRoadmap = !tabbed || activeCompactSubTab === 'roadmap';

  return (
    <div className={`craft-guide-root ${compact ? 'is-compact' : ''}`} aria-label="친절한 제작 가이드">
      {tabbed && (
        <div className="craft-compact-subtabs" role="tablist" aria-label="제작 가이드 세부 보기">
          <button
            type="button"
            role="tab"
            aria-selected={activeCompactSubTab === 'diagnosis'}
            className={`craft-compact-subtab ${activeCompactSubTab === 'diagnosis' ? 'active' : ''}`}
            onClick={() => setCompactSubTab('diagnosis')}
          >
            진단 · 천장
            {lockedT1Count > 0 && <span className="craft-subtab-badge is-warn">iLv</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeCompactSubTab === 'roadmap'}
            className={`craft-compact-subtab ${activeCompactSubTab === 'roadmap' ? 'active' : ''}`}
            onClick={() => setCompactSubTab('roadmap')}
          >
            단계별 레시피
            <span className="craft-subtab-badge">{guidedPlan.steps.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeCompactSubTab === 'catalog'}
            className={`craft-compact-subtab ${activeCompactSubTab === 'catalog' ? 'active' : ''}`}
            onClick={() => setCompactSubTab('catalog')}
          >
            옵션 도감
            <span className="craft-subtab-badge">{targetModObjects.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeCompactSubTab === 'ladder'}
            className={`craft-compact-subtab ${activeCompactSubTab === 'ladder' ? 'active' : ''}`}
            onClick={() => setCompactSubTab('ladder')}
          >
            가치 사다리
          </button>
        </div>
      )}

      {/* 1. Base & Pasted Item Input */}
      {showDiagnosis && (
      <section className="panel panel-body craft-guide-card" aria-label="베이스 및 아이템 투입">
        <div className="craft-guide-card-head">
          <div>
            <h2 className="panel-title">
              <Hammer size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              친절한 원스톱 제작 가이드
            </h2>
            <p className="panel-hint">
              게임에서 베이스나 반제품에 <code>Ctrl+C</code> 후 아래에 붙여넣거나 베이스를 고르세요. <strong>외부 사이트로 이동하지 않고</strong> 뜰 수 있는 옵션·최대 스펙 천장·실시간 시세·단계별 제작법까지 한 화면에서 확인합니다.
            </p>
          </div>
          <div className="craft-guide-btn-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handlePasteClipboardClick()}
            >
              <ClipboardPaste size={14} />
              클립보드에서 붙여넣기
            </button>
            <button type="button" className="btn" onClick={handleAskAiCoach}>
              <Sparkles size={14} style={{ color: 'var(--gold)' }} />
              AI 코치에게 질문
            </button>
            {!compact && onOpenOverlay && (
              <button
                type="button"
                className={`btn ${overlayVisible ? 'btn-jade-outline' : ''}`}
                title="게임 위에 투명·클릭통과 오버레이 창으로 제작 가이드를 띄웁니다 (Windows·macOS)"
                onClick={() => onOpenOverlay(rawText)}
              >
                <PictureInPicture2 size={14} />
                {overlayVisible ? '오버레이 숨기기' : '오버레이로 띄우기'}
              </button>
            )}
            {!compact && overlayVisible && overlayClickThrough && onUnlockOverlayClickThrough && (
              <button
                type="button"
                className="btn btn-gold-outline"
                onClick={onUnlockOverlayClickThrough}
              >
                <Lock size={14} />
                오버레이 클릭 통과 해제
              </button>
            )}
            {onOpenSimulator && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  onChange({ baseId: activeBase.id, ilvl: activeIlvl, targetModIds: validTargets });
                  onOpenSimulator();
                }}
              >
                <Play size={14} />
                시뮬레이터 무료 연습
              </button>
            )}
          </div>
        </div>

        <div className="craft-guide-input-grid">
          <div className="craft-guide-paste-col">
            <label className="craft-guide-field-label" htmlFor="craft-guide-paste-area">
              아이템 원문 붙여넣기 (한국어 · 영문 모두 지원 · 제작 중 바뀔 때마다 다시 붙여넣으면 변화 자동 비교)
            </label>
            <textarea
              id="craft-guide-paste-area"
              className="textarea mono"
              rows={compact ? 4 : 5}
              placeholder="인게임에서 베이스/반제품에 마우스를 올리고 Ctrl+C → 여기에 Ctrl+V (또는 위 [클립보드에서 붙여넣기] 클릭)"
              value={rawText}
              onPaste={(e) => {
                const pasted = e.clipboardData?.getData('text/plain')?.trim() ?? '';
                if (rawText.trim().length > 0 && pasted.length > 0 && pasted !== rawText.trim()) {
                  setPreviousInspected(inspected);
                }
              }}
              onChange={(e) => applyPastedText(e.target.value, 'first_edit_only')}
            />
            <div className="craft-guide-btn-row">
              <select
                className="select"
                aria-label="제작 가이드 체험 샘플"
                value=""
                onChange={(e) => {
                  const found = CRAFT_GUIDE_SAMPLES.find((s) => s.id === e.target.value);
                  if (found) applyPastedText(found.rawText, 'none');
                }}
              >
                <option value="" disabled>
                  인기 샘플 아이템으로 바로 체험해 보기...
                </option>
                {CRAFT_GUIDE_SAMPLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.labelKo}
                  </option>
                ))}
              </select>
              {rawText.trim().length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => applyPastedText('', 'none')}
                >
                  <X size={13} />
                  원문 비우기
                </button>
              )}
            </div>
            {pastedNotice && (
              <p className="panel-hint" role="status">
                {pastedNotice}
              </p>
            )}
          </div>

          <div className="craft-guide-base-col">
            <div className="craft-guide-base-summary">
              <span className="tag tag-gold">{pobItemTypeKo(activeBase.slot)}</span>
              <strong>{activeBase.nameKo ?? activeBase.nameEn}</strong>
              {activeBase.nameKo && <small lang="en">{activeBase.nameEn}</small>}
              <button
                type="button"
                className="btn btn-sm"
                aria-expanded={basePickerOpen}
                onClick={() => setBasePickerOpen((o) => !o)}
              >
                <Search size={13} />
                {basePickerOpen ? '베이스 검색 닫기' : '다른 베이스 직접 선택'}
              </button>
            </div>

            {basePickerOpen && (
              <div
                className="craft-base-picker"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setBasePickerOpen(false);
                  }
                }}
              >
                <input
                  type="search"
                  className="input"
                  aria-label="제작 베이스 이름 검색"
                  placeholder="한글 또는 영문 베이스명 검색 (예: 활, 마법봉, Vile Robe, Dualstring)"
                  value={baseSearch}
                  onChange={(e) => setBaseSearch(e.target.value)}
                />
                <div className="craft-base-picker-list" role="listbox" aria-label="베이스 검색 결과">
                  {filteredBases.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      role="option"
                      aria-selected={b.id === activeBase.id}
                      className={`craft-base-option ${b.id === activeBase.id ? 'active' : ''}`}
                      onClick={() => selectBase(b)}
                    >
                      <span>
                        <strong>{b.nameKo ?? b.nameEn}</strong>
                        {b.nameKo && <small lang="en"> {b.nameEn}</small>}
                      </span>
                      <small>
                        {pobItemTypeKo(b.slot)} · 드롭 Lv {b.dropLevel ?? '—'}
                      </small>
                    </button>
                  ))}
                  {filteredBases.length === 0 && (
                    <p className="panel-hint">일치하는 제작 가능 베이스가 없습니다.</p>
                  )}
                </div>
              </div>
            )}

            <div className="craft-guide-sliders">
              <label className="craft-guide-slider-label">
                <span>
                  아이템 레벨 (iLv) <strong>{activeIlvl}</strong>
                </span>
                <input
                  type="range"
                  aria-label="제작 가이드 아이템 레벨"
                  min={1}
                  max={100}
                  value={activeIlvl}
                  onChange={(e) => changeIlvl(e.target.valueAsNumber)}
                />
              </label>
              <label className="craft-guide-slider-label">
                <span>
                  품질 (Quality) <strong>+{inspected.quality}%</strong>
                </span>
                <input
                  type="range"
                  aria-label="제작 가이드 아이템 품질"
                  min={0}
                  max={20}
                  value={Math.min(20, inspected.quality)}
                  onChange={(e) => setQualityOverride(e.target.valueAsNumber)}
                />
              </label>
            </div>

            <div className="craft-guide-slot-meters">
              <div className="craft-slot-meter">
                <small>희귀도</small>
                <strong>{RARITY_LABEL_KO[inspected.rarity]}</strong>
              </div>
              <div className="craft-slot-meter">
                <small>접두어 (Prefix)</small>
                <strong>
                  {inspected.prefixCount} / {inspected.currentMaxPerSide}{' '}
                  <span className="craft-open-slot">
                    {inspected.rarity === 'Unique'
                      ? '(고유 고정 옵션)'
                      : inspected.rarity === 'Normal'
                        ? `(희귀 시 ${maxPerSide}칸)`
                        : `(${inspected.openPrefixes}칸 비어 있음${inspected.rarity === 'Magic' ? ` · 희귀 시 ${maxPerSide}칸` : ''})`}
                  </span>
                </strong>
              </div>
              <div className="craft-slot-meter">
                <small>접미어 (Suffix)</small>
                <strong>
                  {inspected.suffixCount} / {inspected.currentMaxPerSide}{' '}
                  <span className="craft-open-slot">
                    {inspected.rarity === 'Unique'
                      ? '(고유 고정 옵션)'
                      : inspected.rarity === 'Normal'
                        ? `(희귀 시 ${maxPerSide}칸)`
                        : `(${inspected.openSuffixes}칸 비어 있음${inspected.rarity === 'Magic' ? ` · 희귀 시 ${maxPerSide}칸` : ''})`}
                  </span>
                </strong>
              </div>
            </div>
          </div>
        </div>
      </section>
      )}

      {/* Progress Diff Banner when user pastes an updated craft result */}
      {showDiagnosis && progressDiff && (
        <section className="panel panel-body craft-guide-diff" aria-label="제작 진행 변화 비교">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div>
              <strong>방금 제작 변화 감지</strong> · <span>{progressDiff.summaryKo}</span>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setPreviousInspected(null)}
            >
              비교 닫기
            </button>
          </div>
          {(progressDiff.addedMods.length > 0 || progressDiff.removedMods.length > 0) && (
            <div className="craft-diff-chips">
              {progressDiff.addedMods.map((m) => (
                <span key={`add-${m.mod.id}`} className="tag tag-jade">
                  + {m.labelKo} ({m.tier ? `T${m.tier}` : `iLv ${m.mod.level}`})
                </span>
              ))}
              {progressDiff.removedMods.map((m) => (
                <span key={`rem-${m.mod.id}`} className="tag tag-crimson">
                  - {m.labelKo}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 2. Current Item Diagnosis & iLv Cutoffs */}
      {showDiagnosis && (
      <section className="panel panel-body craft-guide-card" aria-label="현재 상태 진단 및 아이템 레벨 커트라인">
        <div className="craft-guide-card-head">
          <div>
            <h3 className="panel-title">
              1. 현재 아이템 정밀 진단 & iLv 커트라인
            </h3>
            <p className="panel-hint">{ilvlReport.detailKo}</p>
          </div>
          <span
            className={`tag ${
              ilvlReport.status === 't1_complete'
                ? 'tag-jade'
                : ilvlReport.status === 'some_t1_locked'
                  ? 'tag-gold'
                  : 'tag-crimson'
            }`}
          >
            {ilvlReport.headlineKo}
          </span>
        </div>

        {/* Currently rolled mods (condensed strip in compact overlay when left pane already lists full mods) */}
        {inspected.mods.length > 0 ? (
          hideDuplicateCurrentMods ? (
            <div className="craft-compact-mod-pills" aria-label="핵심 옵션 티어 요약">
              {inspected.mods.map((entry) => (
                <span key={entry.mod.id} className="craft-compact-mod-pill">
                  <span className={`tag ${entry.side === 'Prefix' ? 'tag-gold' : 'tag-quiet'}`}>
                    {entry.side === 'Prefix' ? 'P' : 'S'}
                    {entry.tier ?? ''}
                  </span>
                  {entry.isFractured && <span className="tag tag-gold">분열 고정</span>}
                  <span>{entry.labelKo}</span>
                  {entry.rollPercent !== null && <small className="mono">{entry.rollPercent}%</small>}
                </span>
              ))}
            </div>
          ) : (
            <div className="craft-inspected-mods">
              <h4 className="craft-subhead">현재 붙은 옵션 분석 ({inspected.mods.length}개)</h4>
              <div className="craft-inspected-list">
                {inspected.mods.map((entry) => (
                  <div key={entry.mod.id} className="craft-inspected-row">
                    <div className="craft-inspected-row-top">
                      <span className={`tag ${entry.side === 'Prefix' ? 'tag-gold' : 'tag-quiet'}`}>
                        {entry.side === 'Prefix' ? '접두' : '접미'}
                      </span>
                      <span className={`tag ${entry.isTrueT1 ? 'tag-jade' : 'tag-quiet'}`}>
                        {entry.tier ? `T${entry.tier}` : `iLv ${entry.mod.level}`}
                        {entry.tierCountOverall > 1 ? ` / ${entry.tierCountOverall}` : ''}
                      </span>
                      {entry.isFractured && (
                        <span className="tag tag-gold">
                          <Lock size={11} style={{ marginRight: 3 }} />
                          분열 고정
                        </span>
                      )}
                      <strong>{entry.labelKo}</strong>
                    </div>
                    <div className="craft-inspected-row-meta">
                      <span className="mono">{entry.rawLine}</span>
                      {entry.rollPercent !== null && (
                        <span className="craft-roll-badge" title="현재 티어 범위 내 수치 위치">
                          롤 {entry.rollPercent}%
                          <span className="craft-roll-bar">
                            <span style={{ width: `${entry.rollPercent}%` }} />
                          </span>
                        </span>
                      )}
                      {entry.canDivineImprove && (
                        <span className="tag tag-quiet">신성 오브 개선 여지</span>
                      )}
                      {entry.higherTierIlvlRequired !== null && (
                        <span className="panel-hint">
                          최고 T1 요구 iLv {entry.higherTierIlvlRequired}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        ) : (
          <p className="panel-hint">
            현재 붙은 비고정 옵션이 없는 깔끔한 베이스 상태입니다. 아래 추천 프리셋이나 옵션 도감에서 목표 옵션을 선택해 스펙 천장과 시세를 확인하세요.
          </p>
        )}

        {(inspected.unmatchedLines.length > 0 || inspected.ambiguousLines.length > 0) && (
          <p className="panel-hint">
            자동 매칭 보류: 미일치 {inspected.unmatchedLines.length}줄 · 복수 후보 {inspected.ambiguousLines.length}줄 (고유·특수·훼손 옵션은 자동 추정하지 않고 안전하게 제외합니다).
          </p>
        )}

        {/* iLv Breakpoint Ladder */}
        {lockedT1Count > 0 && (
          <details
            className="craft-ilvl-details"
            open={ilvlDetailsOpen}
            onToggle={(e) => setIlvlDetailsOpen(e.currentTarget.open)}
          >
            <summary>
              <AlertTriangle size={14} style={{ verticalAlign: 'text-bottom', marginRight: 6, color: 'var(--gold)' }} />
              현재 iLv {activeIlvl}에서 잠겨 있는 T1 옵션 {lockedT1Count}종 · 해금 레벨 표 보기
            </summary>
            <div className="craft-breakpoint-list">
              {ilvlReport.breakpoints.map((bp) => (
                <div key={bp.ilvl} className="craft-breakpoint-row">
                  <div className="craft-breakpoint-head">
                    <span className="tag tag-gold">iLv {bp.ilvl}+ 해금</span>
                    <strong>T1 옵션 {bp.unlockCount}종 추가 개방</strong>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => changeIlvl(bp.ilvl)}
                    >
                      iLv {bp.ilvl}로 천장 미리보기
                    </button>
                  </div>
                  <p className="panel-hint">
                    {bp.unlockedMods
                      .slice(0, 5)
                      .map((m) => `${m.labelKo} (${m.t1RangeText})`)
                      .join(' · ')}
                    {bp.unlockedMods.length > 5 ? ` 외 ${bp.unlockedMods.length - 5}종` : ''}
                  </p>
                </div>
              ))}
            </div>
          </details>
        )}

        {ilvlReport.optimalForTargets && (
          <div className="craft-sweetspot-banner">
            <CheckCircle2 size={14} style={{ color: 'var(--jade)' }} />
            <span>
              <strong>목표 기준 최적 iLv (Sweet-Spot): iLv {ilvlReport.optimalForTargets.optimalIlvl}</strong> ·{' '}
              최소 요구 iLv {ilvlReport.optimalForTargets.minRequiredIlvl} (고레벨 잡옵션{' '}
              {ilvlReport.optimalForTargets.excludedDilutingModsCount}종 차단 시 적중 효율{' '}
              {ilvlReport.optimalForTargets.improvementPct > 0
                ? `+${fmtNum(ilvlReport.optimalForTargets.improvementPct, 1)}%`
                : '동일'}
              )
            </span>
          </div>
        )}
      </section>
      )}

      {/* 3. Spec Ceiling & Goal Presets & Friendly Mod Catalog */}
      {(showDiagnosis || showCatalog) && (
      <section className="panel panel-body craft-guide-card" aria-label="스펙 천장 및 목표 옵션 선택">
        {showDiagnosis && (
        <>
        <div className="craft-guide-card-head">
          <div>
            <h3 className="panel-title">
              {specCeiling.kind === 'weapon' ? (
                <Swords size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              ) : specCeiling.kind === 'armour' ? (
                <Shield size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              ) : (
                <Layers size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              )}
              2. 어떤 옵션을 넣으면 스펙이 얼마까지 갈 수 있나?
            </h3>
            <p className="panel-hint">{specCeiling.sublineKo}</p>
          </div>
          <span className="tag tag-jade">{specCeiling.headlineKo}</span>
        </div>

        {/* Curated 1-click Goal Presets */}
        {presets.length > 0 && (
          <div className="craft-presets-bar" aria-label="인기 목표 조합 프리셋">
            <small className="craft-presets-label">초보자 추천 조합 (1클릭 적용):</small>
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="craft-preset-btn"
                title={`${preset.summaryKo}\n포함: ${preset.resolvedLabelsKo.join(', ')}`}
                onClick={() => applyPreset(preset.targetModIds)}
              >
                <span className="tag tag-gold">{preset.tierTagKo}</span>
                <strong>{preset.nameKo}</strong>
                <small>{preset.resolvedLabelsKo.slice(0, 3).join(' · ')}</small>
              </button>
            ))}
          </div>
        )}

        {/* Selected Target Chips */}
        <div className="craft-target-chips" aria-label="선택된 제작 목표 옵션">
          <strong>선택 목표 ({targetModObjects.length}/{maxPerSide * 2})</strong>
          {targetModObjects.length === 0 ? (
            <span className="panel-hint">위 추천 조합을 누르거나 아래 옵션 도감에서 원하는 옵션을 골라 보세요.</span>
          ) : (
            <>
              {targetModObjects.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => toggleTargetMod(m)}
                >
                  <span>{m.type === 'Prefix' ? '접두' : '접미'}</span> · {friendlyModLabelKo(m)}{' '}
                  <strong>{m.tier ? `T${m.tier}` : `iLv ${m.level}`}</strong> ×
                </button>
              ))}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => onChange({ baseId: activeBase.id, ilvl: activeIlvl, targetModIds: [] })}
              >
                전체 해제
              </button>
            </>
          )}
        </div>

        {/* Spec Ceiling Dashboard Cards */}
        {specCeiling.weapon && (
          <div className="craft-ceiling-grid">
            <div className="craft-ceiling-box">
              <small>현재 상태 DPS</small>
              <strong>{fmtNum(specCeiling.weapon.current.totalDps)}</strong>
              <span>
                pDPS {fmtNum(specCeiling.weapon.current.pDps)} · eDPS {fmtNum(specCeiling.weapon.current.eDps)}
              </span>
            </div>
            <div className="craft-ceiling-box">
              <small>목표 완성 최소 롤</small>
              <strong>{fmtNum(specCeiling.weapon.targetMin.totalDps)}</strong>
              <span>
                공속 {specCeiling.weapon.targetMin.aps} · 치확 {specCeiling.weapon.targetMin.critChancePct}%
              </span>
            </div>
            <div className="craft-ceiling-box highlight">
              <small>목표 완성 최대 천장 (품질 {specCeiling.qualityCeiling}%)</small>
              <strong>{fmtNum(specCeiling.weapon.targetMaxQ20.totalDps)}</strong>
              <span>
                pDPS {fmtNum(specCeiling.weapon.targetMaxQ20.pDps)} · eDPS{' '}
                {fmtNum(specCeiling.weapon.targetMaxQ20.eDps)} · 공속 {specCeiling.weapon.targetMaxQ20.aps} · 치확{' '}
                {specCeiling.weapon.targetMaxQ20.critChancePct}%
              </span>
            </div>
          </div>
        )}

        {specCeiling.armour && (
          <div className="craft-ceiling-grid">
            <div className="craft-ceiling-box">
              <small>현재 상태 방어 합</small>
              <strong>{specCeiling.armour.current.totalDefence.toLocaleString('ko-KR')}</strong>
              <span>
                방어 {specCeiling.armour.current.armour} · 회피 {specCeiling.armour.current.evasion} · ES{' '}
                {specCeiling.armour.current.energyShield}
              </span>
            </div>
            <div className="craft-ceiling-box">
              <small>목표 완성 최소 롤</small>
              <strong>{specCeiling.armour.targetMin.totalDefence.toLocaleString('ko-KR')}</strong>
              <span>
                방어 {specCeiling.armour.targetMin.armour} · 회피 {specCeiling.armour.targetMin.evasion} · ES{' '}
                {specCeiling.armour.targetMin.energyShield}
              </span>
            </div>
            <div className="craft-ceiling-box highlight">
              <small>목표 완성 최대 천장 (품질 {specCeiling.qualityCeiling}%)</small>
              <strong>{specCeiling.armour.targetMaxQ20.totalDefence.toLocaleString('ko-KR')}</strong>
              <span>
                방어 {specCeiling.armour.targetMaxQ20.armour} · 회피 {specCeiling.armour.targetMaxQ20.evasion} · ES{' '}
                {specCeiling.armour.targetMaxQ20.energyShield}
              </span>
            </div>
          </div>
        )}

        {/* General summary chips (Skill levels, Life, Spirit, Res, Move speed, Cast/Attack speed) */}
        <div className="craft-summary-pills">
          {specCeiling.summary.targetMax.skillLevels > 0 && (
            <span className="tag tag-gold">스킬 레벨 최대 +{specCeiling.summary.targetMax.skillLevels}</span>
          )}
          {specCeiling.summary.targetMax.moveSpeedPct > 0 && (
            <span className="tag tag-gold">이동 속도 최대 +{specCeiling.summary.targetMax.moveSpeedPct}%</span>
          )}
          {specCeiling.summary.targetMax.maxLife > 0 && (
            <span className="tag tag-jade">생명력 최대 +{specCeiling.summary.targetMax.maxLife}</span>
          )}
          {specCeiling.summary.targetMax.spirit > 0 && (
            <span className="tag tag-jade">정신력 최대 +{specCeiling.summary.targetMax.spirit}</span>
          )}
          {specCeiling.summary.targetMax.spellOrEleDamagePct > 0 && (
            <span className="tag tag-gold">피해 증가 최대 +{specCeiling.summary.targetMax.spellOrEleDamagePct}%</span>
          )}
          {specCeiling.summary.targetMax.totalEleRes > 0 && (
            <span className="tag tag-quiet">원소 저항 합 최대 +{specCeiling.summary.targetMax.totalEleRes}%</span>
          )}
          {specCeiling.summary.targetMax.chaosRes > 0 && (
            <span className="tag tag-quiet">카오스 저항 최대 +{specCeiling.summary.targetMax.chaosRes}%</span>
          )}
          {specCeiling.summary.targetMax.castSpeedPct > 0 && (
            <span className="tag tag-quiet">시전 속도 최대 +{specCeiling.summary.targetMax.castSpeedPct}%</span>
          )}
        </div>

        {/* Per-mod incremental ceiling contributions */}
        {specCeiling.contributions.length > 0 && (
          <div className="craft-contrib-list">
            {specCeiling.contributions.map((c) => (
              <div key={c.modId} className="craft-contrib-row">
                <span className={`tag ${c.source === 'target' ? 'tag-gold' : 'tag-quiet'}`}>
                  {c.source === 'target' ? '목표' : '기존'} · {c.side === 'Prefix' ? '접두' : '접미'}
                </span>
                <strong>{c.labelKo}</strong>
                <span className="craft-contrib-delta">{c.deltaLabelKo}</span>
              </div>
            ))}
          </div>
        )}

        {/* In-App PoB2 Build Swap Impact */}
        <div className="craft-pob-box">
          <div className="craft-pob-head">
            <div>
              <strong>내 빌드 장착 시뮬레이션 ({store.pob2State.buildName})</strong>
              <small>
                {specialCraftBase(activeBase)
                  ? '주얼·플라스크·특수 베이스는 장비 슬롯 직접 장착 비교 대신 완성 원문을 복사해 PoB2에서 확인할 수 있습니다.'
                  : '완성 예상 아이템을 지금 내 캐릭터에 장착했을 때의 DPS·EHP 변화량을 바로 계산합니다.'}
              </small>
            </div>
            <div className="craft-guide-btn-row">
              {!specialCraftBase(activeBase) && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={swapCheck.loading}
                    onClick={() => void runBuildSwapSimulation('max')}
                  >
                    <Flame size={13} />
                    {swapCheck.loading ? '계산 중...' : '최대 천장 장착 비교'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={swapCheck.loading}
                    onClick={() => void runBuildSwapSimulation('mid')}
                  >
                    평균 롤 비교
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={async () => {
                  const ok = await writeClipboard(specCeiling.virtualItemTextMax);
                  if (ok) {
                    setCopiedVirtual(true);
                  } else {
                    store.pushToast?.(
                      'crimson',
                      '클립보드 복사 실패',
                      '브라우저 또는 OS 클립보드 권한을 확인해 주세요.',
                    );
                  }
                }}
              >
                <Copy size={13} />
                {copiedVirtual ? '완성 원문 복사됨' : '완성 원문 복사'}
              </button>
            </div>
          </div>

          {swapCheck.dpsDeltaPct !== null && swapCheck.ehpDeltaPct !== null && (
            <div className="craft-pob-result" role="status">
              <span className="tag tag-quiet">{swapCheck.rollLabel}</span>
              <span className={`tag ${swapCheck.dpsDeltaPct >= 0 ? 'tag-jade' : 'tag-crimson'}`}>
                DPS {fmtSigned(swapCheck.dpsDeltaPct)}%
              </span>
              <span className={`tag ${swapCheck.ehpDeltaPct >= 0 ? 'tag-jade' : 'tag-crimson'}`}>
                EHP {fmtSigned(swapCheck.ehpDeltaPct)}%
              </span>
              {swapCheck.noteKo && <small>{swapCheck.noteKo}</small>}
            </div>
          )}
          {swapCheck.noteKo && swapCheck.dpsDeltaPct === null && (
            <p className="panel-hint" role="status">
              {swapCheck.noteKo}
            </p>
          )}
          {swapCheck.error && (
            <p className="craft-guide-warn" role="alert">
              {swapCheck.error}
            </p>
          )}
        </div>
        </>
        )}

        {/* Friendly Categorized Affix Catalog (Replaces external PoE2DB lookups) */}
        {showCatalog && (
        <div className="craft-catalog-section">
          <div className="craft-catalog-toolbar">
            <h4 className="craft-subhead">
              이 베이스에서 뜰 수 있는 전체 옵션 도감 ({visibleModGroups.length}종 · iLv {activeIlvl} 기준)
            </h4>
            <div className="craft-guide-inline-controls">
              <input
                type="search"
                className="input"
                aria-label="가이드 옵션 검색"
                placeholder="한글/영문 옵션 또는 에센스 검색 (예: 물리, 이속, 저항, 스킬)"
                value={modSearch}
                onChange={(e) => setModSearch(e.target.value)}
              />
              <select
                className="select"
                aria-label="접두 접미 필터"
                value={modSideFilter}
                onChange={(e) => setModSideFilter(e.target.value as 'all' | 'Prefix' | 'Suffix')}
              >
                <option value="all">접두 + 접미 전체</option>
                <option value="Prefix">접두어 (Prefix)만</option>
                <option value="Suffix">접미어 (Suffix)만</option>
              </select>
            </div>
          </div>

          <div className="craft-category-chips" role="group" aria-label="옵션 분류 필터">
            <button
              type="button"
              aria-pressed={modCategory === 'all'}
              className={`btn btn-sm ${modCategory === 'all' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setModCategory('all')}
            >
              전체
            </button>
            {(Object.entries(CRAFT_MOD_CATEGORY_LABELS_KO) as Array<[CraftModCategoryId, string]>).map(
              ([catId, label]) => (
                <button
                  key={catId}
                  type="button"
                  aria-pressed={modCategory === catId}
                  className={`btn btn-sm ${modCategory === catId ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setModCategory(catId)}
                >
                  {label}
                </button>
              ),
            )}
          </div>

          <div className="craft-friendly-mod-grid">
            {visibleModGroups.slice(0, 40).map((group) => {
              const chosenInGroup = group.tiersAtIlvl.find((t) => targetModIdSet.has(t.id));
              const isSelected = Boolean(chosenInGroup);
              const sideFull =
                !isSelected &&
                targetModObjects.filter((m) => m.type === group.side).length >= maxPerSide;
              const essences = group.deterministicSources.filter((s) => s.kind === 'essence');

              return (
                <article
                  key={group.seriesKey}
                  className={`craft-mod-card ${isSelected ? 'is-selected' : ''} ${group.alreadyOnItem ? 'is-owned' : ''}`}
                >
                  <div className="craft-mod-card-top">
                    <div className="craft-mod-badges">
                      <span className={`tag ${group.side === 'Prefix' ? 'tag-gold' : 'tag-quiet'}`}>
                        {group.side === 'Prefix' ? '접두' : '접미'}
                      </span>
                      <span className="tag tag-jade">
                        최고 {group.bestAtIlvl.tier ? `T${group.bestAtIlvl.tier}` : `iLv ${group.bestAtIlvl.level}`}
                      </span>
                      {group.t1LockedUntilIlvl !== null && (
                        <span className="tag tag-crimson">T1은 iLv {group.t1LockedUntilIlvl}+</span>
                      )}
                      {group.alreadyOnItem && <span className="tag tag-jade">보유 중</span>}
                    </div>
                    <button
                      type="button"
                      className={`btn btn-sm ${isSelected ? 'btn-primary' : ''}`}
                      disabled={sideFull}
                      onClick={() => toggleTargetMod(chosenInGroup ?? group.bestAtIlvl)}
                    >
                      {isSelected ? '목표 해제' : sideFull ? `${group.side === 'Prefix' ? '접두' : '접미'} 가득 참` : '목표 추가'}
                    </button>
                  </div>

                  <strong className="craft-mod-card-title">{group.labelKo}</strong>
                  <div className="craft-mod-card-range mono">{group.bestAtIlvl.lines.join(' / ')}</div>
                  <p className="craft-mod-card-why">{group.whyGoodKo}</p>

                  {group.buildImpact && (
                    <div className="craft-mod-card-impact">
                      내 빌드 참고: DPS {fmtSigned(group.buildImpact.dpsGainPct)}% · EHP{' '}
                      {fmtSigned(group.buildImpact.ehpGainPct)}%
                    </div>
                  )}

                  {essences.length > 0 && (
                    <div className="craft-mod-sources">
                      {essences.slice(0, 2).map((es) => (
                        <span key={es.nameEn} className="tag tag-quiet">
                          확정 에센스: {es.nameKo}
                          {es.priceEx !== null ? ` (${fmtNum(es.priceEx)} Ex)` : ''}
                        </span>
                      ))}
                    </div>
                  )}

                  <details className="craft-tier-details">
                    <summary>전체 티어표 보기 ({group.allTiers.length}단계 · iLv 요구치)</summary>
                    <div className="craft-tier-table">
                      {group.allTiers.map((tierMod) => {
                        const unlocked = tierMod.level <= activeIlvl;
                        const checked = targetModIdSet.has(tierMod.id);
                        return (
                          <div
                            key={tierMod.id}
                            className={`craft-tier-row ${unlocked ? '' : 'is-locked'}`}
                          >
                            <span className="mono">
                              <b>{tierMod.tier ? `T${tierMod.tier}` : '—'}</b> · iLv {tierMod.level}
                            </span>
                            <span className="mono">{tierMod.lines.join(' / ')}</span>
                            {unlocked ? (
                              <button
                                type="button"
                                className={`btn btn-sm ${checked ? 'btn-primary' : 'btn-ghost'}`}
                                disabled={!checked && sideFull}
                                onClick={() => toggleTargetMod(tierMod)}
                              >
                                {checked ? '선택됨' : '이 티어 목표'}
                              </button>
                            ) : (
                              <span className="tag tag-crimson">iLv 부족</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </details>
                </article>
              );
            })}
          </div>
          {visibleModGroups.length > 40 && (
            <p className="panel-hint">
              상위 40종만 표시 중입니다 (전체 {visibleModGroups.length}종). 위 검색어 또는 분류 버튼으로 좁혀 보세요.
            </p>
          )}
        </div>
        )}
      </section>
      )}

      {/* 4. Value Ladder (In-App Live Trade2 Price Ceiling) */}
      {showLadder && (
      <CraftValueLadderCard
        store={store}
        stages={valueLadderStages}
        bestStrategyNameKo={guidedPlan.bestStrategy?.nameKo}
        expectedCostEx={guidedPlan.bestStrategy?.expectedCostEx ?? quickOdds?.expectedCostEx ?? null}
        p90CostEx={guidedPlan.bestStrategy?.p90CostEx ?? quickOdds?.confidence90CostEx ?? null}
        securableOnly={securableOnly}
        onChangeSecurableOnly={setSecurableOnly}
        compact={compact}
      />
      )}

      {/* 5. Step-by-Step Friendly Crafting Roadmap + 4-Strategy Cost + 1.0 Materials + Glossary */}
      {(showRoadmap || (tabbed && showLadder)) && (
      <section className="panel panel-body craft-guide-card" aria-label="단계별 제작 레시피 및 전략 비교">
        {showRoadmap && (
        <>
        <div className="craft-guide-card-head">
          <div>
            <h3 className="panel-title">4. 지금 상태에서 어떻게 만드나? (단계별 친절 레시피)</h3>
            <p className="panel-hint">{guidedPlan.headlineKo}</p>
          </div>
          <span className={`tag tag-${guidedPlan.readinessTone}`}>{guidedPlan.readinessBadgeKo}</span>
        </div>

        <ol className="craft-roadmap-steps">
          {guidedPlan.steps.map((step) => {
            const risk = RISK_META[step.riskLevel];
            return (
              <li key={step.stepNumber} className="craft-roadmap-step">
                <div className="craft-roadmap-step-head">
                  <span className="craft-step-pill">{step.phaseKo}</span>
                  <strong>{step.titleKo}</strong>
                  <span className={`tag ${risk.tagClass}`}>위험도: {risk.labelKo}</span>
                </div>
                <p className="craft-roadmap-action">{step.actionSummaryKo}</p>
                <p className="craft-roadmap-why">
                  <strong>왜 이렇게 하나요?</strong> {step.whyKo}
                </p>
                {step.materials.length > 0 && (
                  <div className="craft-roadmap-mats">
                    {step.materials.map((m) => (
                      <span key={m.nameEn} className="tag tag-quiet">
                        {m.nameKo}
                        {m.unitPriceEx !== null ? ` · ${fmtNum(m.unitPriceEx)} Ex` : ''}
                        {m.noteKo ? ` (${m.noteKo})` : ''}
                      </span>
                    ))}
                  </div>
                )}
                {step.stopOrSellTipKo && (
                  <div className="craft-stop-tip">
                    <strong>손절 · 판매 팁:</strong> {step.stopOrSellTipKo}
                  </div>
                )}
                {step.glossaryKeys.length > 0 && (
                  <div className="craft-glossary-links">
                    {step.glossaryKeys.map((gKey) => {
                      const g = CRAFT_GLOSSARY_KO.find((item) => item.key === gKey);
                      if (!g) return null;
                      return (
                        <button
                          key={gKey}
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => openGlossaryTerm(gKey)}
                        >
                          <BookOpen size={12} />
                          용어 해설: {g.termKo}
                        </button>
                      );
                    })}
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        {guidedPlan.divineAdviceKo && (
          <p className="panel-hint" role="note">
            <strong>신성한 오브 진단:</strong> {guidedPlan.divineAdviceKo}
          </p>
        )}

        {/* 4-Strategy Cost Comparison */}
        {guidedPlan.strategyRows.length > 0 && (
          <div className="craft-strategy-wrap">
            <div className="craft-guide-card-head">
              <h4 className="craft-subhead">4가지 제작 전략 예상 비용 비교</h4>
              <span className="tag tag-quiet">{CRAFT_PROVENANCE_BADGE_KO}</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>제작 전략</th>
                    <th>기대 시도</th>
                    <th>기대 비용</th>
                    <th>중앙 비용 (P50)</th>
                    <th>최악 구간 (P90)</th>
                    <th>설명</th>
                  </tr>
                </thead>
                <tbody>
                  {guidedPlan.strategyRows.map((row) => (
                    <tr key={row.strategyId}>
                      <td>
                        <strong>{row.nameKo}</strong>{' '}
                        {row.isRecommended && <span className="tag tag-jade">추천</span>}
                      </td>
                      <td className="mono">
                        {!row.applicable
                          ? '미적용'
                          : row.expectedAttempts === null
                            ? '산정 불가'
                            : `${fmtNum(row.expectedAttempts, 1)}회`}
                      </td>
                      <td className="mono">
                        {row.expectedCostEx === null
                          ? row.applicable
                            ? row.missingPrices.length > 0
                              ? `시세 미확인 (${row.missingPrices.slice(0, 2).map(localizeCraftCurrencyKo).join(', ')})`
                              : '산정 불가'
                            : '—'
                          : `${fmtNum(row.expectedCostEx, 1)} Ex${
                              divineRate && row.expectedCostEx >= divineRate
                                ? ` (${fmtNum(row.expectedCostEx / divineRate, 1)} Div)`
                                : ''
                            }`}
                      </td>
                      <td className="mono">
                        {row.p50CostEx === null ? '—' : `${fmtNum(row.p50CostEx, 1)} Ex`}
                      </td>
                      <td className="mono">
                        {row.p90CostEx === null ? '—' : `${fmtNum(row.p90CostEx, 1)} Ex`}
                      </td>
                      <td className="panel-hint">{row.applicable ? row.summaryKo : row.skipReason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 1.0 Special Materials (Essences, Alloys, Emotions, Forgemark) */}
        {(guidedPlan.matchingEssences.length > 0 ||
          guidedPlan.matchingAlloysAndEmotions.length > 0 ||
          guidedPlan.forgemarkNoteKo) && (
          <div className="craft-special-materials">
            <h4 className="craft-subhead">이 베이스에 바로 쓸 수 있는 1.0 특수 제작 재료</h4>
            {guidedPlan.forgemarkNoteKo && <p className="panel-hint">{guidedPlan.forgemarkNoteKo}</p>}
            {guidedPlan.matchingEssences.length > 0 && (
              <div className="craft-material-chip-group">
                <small>목표 확정 에센스:</small>
                {guidedPlan.matchingEssences.slice(0, 6).map((es) => (
                  <span key={es.nameEn} className="tag tag-gold">
                    {es.nameKo} ({es.detailKo}
                    {es.priceEx !== null ? ` · ${fmtNum(es.priceEx)} Ex` : ''})
                  </span>
                ))}
              </div>
            )}
            {guidedPlan.matchingAlloysAndEmotions.length > 0 && (
              <div className="craft-material-chip-group">
                <small>1.0 베리시움 합금 · 액체 감정:</small>
                {guidedPlan.matchingAlloysAndEmotions.slice(0, 8).map((item, idx) => (
                  <span key={`${item.nameEn}-${idx}`} className="tag tag-quiet">
                    {item.nameKo}: {item.detailKo}
                    {item.priceEx !== null ? ` (${fmtNum(item.priceEx)} Ex)` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Built-in Beginner Crafting Glossary */}
        </>
        )}
        {(!tabbed || showRoadmap || showLadder) && (
        <details
          className="craft-glossary-box"
          open={glossaryOpen}
          onToggle={(e) => setGlossaryOpen(e.currentTarget.open)}
        >
          <summary>
            <BookOpen size={14} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
            초보자 PoE 2 제작 용어 사전 ({CRAFT_GLOSSARY_KO.length}개 핵심 개념 · 클릭해서 바로 확인)
          </summary>
          <div className="craft-glossary-grid">
            {CRAFT_GLOSSARY_KO.map((entry) => (
              <article
                key={entry.key}
                id={`craft-glossary-${entry.key}`}
                className={`craft-glossary-item ${highlightedGlossaryKey === entry.key ? 'is-highlighted' : ''}`}
              >
                <div className="craft-glossary-head">
                  <strong>{entry.termKo}</strong>
                  <small lang="en">{entry.termEn}</small>
                </div>
                <p className="craft-glossary-short">{entry.shortKo}</p>
                <p className="panel-hint">{entry.detailKo}</p>
                <p className="craft-glossary-tip">실전 팁: {entry.tipKo}</p>
              </article>
            ))}
          </div>
        </details>
        )}
      </section>
      )}
    </div>
  );
}
