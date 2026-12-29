import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { activeGearSet, emptyThirdWeaponSet, equipActiveSlot, gearInWeaponSet, hasThirdWeaponSet, type ActiveGearSet } from '../../engine/activeGear';
import type { OfficialBuildGuide } from '../../data/buildData';
import { BUILD_PRESETS } from '../../data/buildPresets';
import { createFreshAppStartupPob2State } from '../../data/pob2Defaults';
import { tryToggleAtlasNodeWithDeps } from '../../data/poe2AtlasTree';
import {
  createDefaultCharms,
  createDefaultFlasks,
  createGearSlotFromPastedItem,
  createWeaponSet2FromGear,
  restoreGearSetSnapshot,
} from '../../data/poe2ItemCatalog';
import {
  BUILD_NOTES_LIMIT,
  EMPTY_BUILD_HISTORY,
  recordBuildChange,
  redoBuildChange,
  restoreBuildHistory,
  undoBuildChange,
  type BuildHistory,
} from '../../engine/buildCompareEngine';
import { mergeBuildConfig, sameBuildConfig, type Pob2BuildConfigPatch } from '../../engine/buildConfigEngine';
import { createBlankWorkstationBuild, resolveBuildPreset } from '../../engine/buildPresetEngine';
import { isCompleteBuildState } from '../../engine/buildStateGuard';
import {
  normalizeWeaponSetNodes,
  planPassiveAllocation,
  planPassiveUnallocation,
} from '../../engine/buildTreeExtras';
import { currentResults } from '../../engine/calculationEvidence';
import type { DeathDefenceNow } from '../../engine/deathAnalysisEngine';
import { parsePoe2ItemText } from '../../engine/itemParser';
import { normalizePassiveVariantChoices, selectPassiveClassAscendancy, setPassiveVariantChoice } from '../../engine/passiveVariantChoices';
import { calculationVersionForTreeSpec, switchPob2TreeSpecState, validatePob2TreeSpec } from '../../engine/pob2TreeSpecs';
import { normalizeTimelessSocketOverride } from '../../engine/timelessCatalog';
import { formatTimelessItemText } from '../../engine/timelessItemParser';
import {
  buildInitialAllocatedNodesForClass,
  calculatePob2Build,
  decodePob2BuildCode,
  encodePob2BuildCode,
  isSocketableCompatibleWithSlot,
  isSocketableLimitCompatible,
} from '../../engine/pob2Engine';
import { calculatePob2BuildForRuntime, runtimeBundleForState, type Pob2RuntimeBundles } from '../../engine/pob2RuntimeBundle';
import { gearSlotFromPobItemText, socketableNames } from '../../engine/pobItemText';
import { previewProposalOnState } from '../../ai/proposalEngine';
import { calculationVersionForPatchMode, loadFullPob2Bundle } from '../../services/pob2DataLoader';
import type { BuildProposal } from '../../types/ai';
import type {
  DisplayPreferences,
  EquippedGearSlot,
  GearSlotId,
  Pob2BuildState,
  Pob2CalcReport,
  Pob2CharmSlot,
  Pob2FlaskSlot,
  Pob2GearSet,
  Pob2StashedItem,
  Pob2TreeSpec,
  SavedBuildEntry,
  SkillLinkSetup,
} from '../../types/pob2';
import type { BuildReforgePreset, ViewId } from '../../types/poe2';
import type { Pob2TimelessSocketOverride } from '../../types/timeless';
import { usePobPrecise } from '../usePobPrecise';
import { CHAOS_RES_CAP_PCT, DEFAULT_DISPLAY_PREFS, type DatasetPayload, type PushToastFn } from './storePersistence';

function finitePobNum(map: Record<string, number | boolean | string | null>, key: string): number | null {
  const v = map[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

const FRESH_STARTUP_STATE_JSON = JSON.stringify(createFreshAppStartupPob2State());

export interface UsePob2BuildSliceParams {
  saved: Partial<DatasetPayload>;
  activeView: ViewId;
  aiDrawerOpen: boolean;
  logWatchActive?: boolean;
  isCompactHud?: boolean;
  selectedBuild: BuildReforgePreset;
  aiProposalsRef: React.MutableRefObject<BuildProposal[]>;
  setOfficialBuildGuide: React.Dispatch<React.SetStateAction<OfficialBuildGuide>>;
  pushToast: PushToastFn;
}

export function usePob2BuildSlice({
  saved,
  activeView,
  aiDrawerOpen,
  logWatchActive = false,
  isCompactHud = false,
  selectedBuild,
  aiProposalsRef,
  setOfficialBuildGuide,
  pushToast,
}: UsePob2BuildSliceParams) {
  const [loadedPob2Bundles, setPob2Bundles] = useState<Pob2RuntimeBundles>({});
  const initialPob2State = useMemo(
    () => (isCompleteBuildState(saved.pob2State) ? saved.pob2State : createFreshAppStartupPob2State()),
    [saved],
  );
  const presetApplyGenRef = useRef(0);
  const treeSpecSwitchGenRef = useRef(0);
  const deletedActiveJsonRef = useRef<string | null>(null);
  const [pob2State, setRawPob2State] = useState<Pob2BuildState>(initialPob2State);
  const setPob2State = useCallback((update: React.SetStateAction<Pob2BuildState>) => {
    setRawPob2State((previous) => {
      const next = typeof update === 'function' ? update(previous) : update;
      const normalized = next.activeWeaponSet === 3 && !hasThirdWeaponSet(next) ? { ...next, activeWeaponSet: 1 as const } : next;
      if (normalized !== previous) {
        deletedActiveJsonRef.current = null;
      }
      return normalized;
    });
  }, []);

  const [savedBuilds, setRawSavedBuilds] = useState<SavedBuildEntry[]>(() =>
    Array.isArray(saved.savedBuilds) ? saved.savedBuilds : [],
  );
  const savedBuildsRef = useRef(savedBuilds);
  const setSavedBuilds = useCallback((update: React.SetStateAction<SavedBuildEntry[]>) => {
    const next = typeof update === 'function' ? update(savedBuildsRef.current) : update;
    savedBuildsRef.current = next;
    setRawSavedBuilds(next);
  }, []);
  const [activeSavedBuildId, setRawActiveSavedBuildId] = useState<string>(() =>
    typeof saved.activeSavedBuildId === 'string' ? saved.activeSavedBuildId : '',
  );
  const activeSavedBuildIdRef = useRef(activeSavedBuildId);
  const setActiveSavedBuildId = useCallback((update: React.SetStateAction<string>) => {
    const next = typeof update === 'function' ? update(activeSavedBuildIdRef.current) : update;
    activeSavedBuildIdRef.current = next;
    setRawActiveSavedBuildId(next);
  }, []);
  const startupDefaultJsonRef = useRef<string>(FRESH_STARTUP_STATE_JSON);
  const startupCalculationVersion = '1_0';
  const [displayPrefs, setDisplayPrefs] = useState<DisplayPreferences>(() => ({
    ...DEFAULT_DISPLAY_PREFS,
    ...saved.displayPrefs,
  }));
  const pob2StateRef = useRef(pob2State);
  pob2StateRef.current = pob2State;

  // Session-only undo/redo history (not persisted).
  const [pob2HistoryState, setPob2HistoryState] = useState<BuildHistory>(EMPTY_BUILD_HISTORY);
  const pob2HistoryRef = useRef(pob2HistoryState);
  pob2HistoryRef.current = pob2HistoryState;
  const historyBaselineRef = useRef<Pob2BuildState | null>(null);
  /** Set when the next pob2State change is a new starting point and not an edit. */
  const baselineNextRef = useRef(false);
  /** The state object that undo, redo or restore produced. It is not an edit. */
  const restoredStateRef = useRef<Pob2BuildState | null>(null);
  const [pob2CompareRef, setPob2CompareRefState] = useState<{
    labelKo: string;
    state: Pob2BuildState;
    proposalId?: string;
  } | null>(null);

  const pob2Bundle = runtimeBundleForState(loadedPob2Bundles, pob2State);
  const pob2BundleForState = useCallback(
    (state: Parameters<typeof runtimeBundleForState>[1]) => runtimeBundleForState(loadedPob2Bundles, state),
    [loadedPob2Bundles],
  );

  // Boot the engine for views that use native build calculations, live death defence snapshots, or compact HUD.
  const pobPrecise = usePobPrecise(
    pob2State,
    pob2Bundle,
    aiDrawerOpen ||
      logWatchActive ||
      isCompactHud ||
      ['build', 'ai', 'shop', 'reforge', 'regex', 'squad', 'campaign', 'cheatsheet', 'hud'].includes(activeView),
  );

  useEffect(() => {
    let mounted = true;
    const calculationVersion = calculationVersionForPatchMode(pob2State.patchMode, pob2State.treeVersion);
    void loadFullPob2Bundle(calculationVersion)
      .then((bundle) => {
        if (!mounted) return;
        setPob2Bundles((prev) => (prev[calculationVersion] === bundle ? prev : { ...prev, [calculationVersion]: bundle }));
        if (calculationVersion === startupCalculationVersion) {
          const baseStartup = createFreshAppStartupPob2State();
          const startupInit = buildInitialAllocatedNodesForClass(bundle.tree, baseStartup.classId, baseStartup.ascendancyId);
          const startupJewels = { ...baseStartup.socketedJewels };
          if (startupInit.defaultJewelSocketId && !startupJewels[startupInit.defaultJewelSocketId]) {
            startupJewels[startupInit.defaultJewelSocketId] = 'jewel-timelost-small';
          }
          startupDefaultJsonRef.current = JSON.stringify({
            ...baseStartup,
            allocatedNodeIds: startupInit.allocatedNodeIds,
            socketedJewels: startupJewels,
          });
        }
        setPob2State((prev) => {
          if (prev.allocatedNodeIds.length > 0 || calculationVersionForPatchMode(prev.patchMode, prev.treeVersion) !== calculationVersion) return prev;
          // Only the first-launch example owns the sample path and its jewel.
          if (saved.pob2State || prev !== initialPob2State || calculationVersion !== startupCalculationVersion) {
            if (!prev.patchModeProfiles) return prev;
            const cls = bundle.tree.classes.find((entry) => entry.id === prev.classId);
            if (!cls) return prev;
            const ascendancy = cls.ascendancies.find((entry) => entry.id === prev.ascendancyId);
            const roots = [cls.startNodeId, ascendancy?.startNodeId].filter((id): id is string => !!id && !!bundle.tree.nodes[id]);
            return roots.length ? { ...prev, allocatedNodeIds: [...new Set(roots)] } : prev;
          }
          const init = buildInitialAllocatedNodesForClass(bundle.tree, prev.classId, prev.ascendancyId);
          const nextJewels = { ...prev.socketedJewels };
          if (init.defaultJewelSocketId && !nextJewels[init.defaultJewelSocketId]) {
            nextJewels[init.defaultJewelSocketId] = 'jewel-timelost-small';
          }
          // The first tree fill is the starting point, so undo must not return to an empty tree.
          baselineNextRef.current = true;
          const filled = {
            ...prev,
            allocatedNodeIds: init.allocatedNodeIds,
            socketedJewels: nextJewels,
          };
          startupDefaultJsonRef.current = JSON.stringify(filled);
          return filled;
        });
      })
      .catch(() => {
        // Silent fallback in non-browser unit tests
      });
    return () => {
      mounted = false;
    };
  }, [pob2State.patchMode, pob2State.treeVersion, initialPob2State, saved, setPob2State, startupCalculationVersion]);

  useEffect(() => {
    let mounted = true;
    const versions = new Set([
      ...savedBuilds.map((entry) => calculationVersionForPatchMode(entry.state.patchMode, entry.state.treeVersion)),
      ...savedBuilds.flatMap((entry) => (entry.state.treeSpecs ?? []).map(calculationVersionForTreeSpec)),
      ...(pob2State.treeSpecs ?? []).map(calculationVersionForTreeSpec),
      ...(pob2CompareRef
        ? [calculationVersionForPatchMode(pob2CompareRef.state.patchMode, pob2CompareRef.state.treeVersion)]
        : []),
    ]);
    for (const version of versions) {
      if (loadedPob2Bundles[version]) continue;
      void loadFullPob2Bundle(version)
        .then((bundle) => {
          if (mounted) setPob2Bundles((prev) => (prev[version] === bundle ? prev : { ...prev, [version]: bundle }));
        })
        .catch(() => undefined);
    }
    return () => {
      mounted = false;
    };
  }, [loadedPob2Bundles, pob2CompareRef, pob2State.treeSpecs, savedBuilds]);

  const pob2Report = useMemo(
    () =>
      pob2Bundle
        ? calculatePob2Build(pob2Bundle.tree, pob2Bundle.gems, pob2Bundle.socketables, pob2State)
        : null,
    [pob2Bundle, pob2State],
  );

  // Defence snapshot for Death Analysis: prefer 1.0 native PoB2 player outputs when ready, falling back to TS report only when complete.
  const defenceNow = useMemo<DeathDefenceNow | null>(() => {
    const precisePlayer = currentResults(pobPrecise.view)?.player;
    if (precisePlayer) {
      const fireRes = finitePobNum(precisePlayer, 'FireResist');
      const coldRes = finitePobNum(precisePlayer, 'ColdResist');
      const lightRes = finitePobNum(precisePlayer, 'LightningResist');
      const eleResList = [fireRes, coldRes, lightRes].filter((v): v is number => v !== null);
      const eleCapList = [
        finitePobNum(precisePlayer, 'FireResistMax'),
        finitePobNum(precisePlayer, 'ColdResistMax'),
        finitePobNum(precisePlayer, 'LightningResistMax'),
      ].filter((v): v is number => v !== null);
      const eleHitList = [
        finitePobNum(precisePlayer, 'FireMaximumHitTaken'),
        finitePobNum(precisePlayer, 'ColdMaximumHitTaken'),
        finitePobNum(precisePlayer, 'LightningMaximumHitTaken'),
      ].filter((v): v is number => v !== null);
      return {
        eleResPct: Math.round(eleResList.length > 0 ? Math.min(...eleResList) : 0),
        eleResCapPct: Math.round(eleCapList.length > 0 ? Math.min(...eleCapList) : 75),
        chaosResPct: Math.round(finitePobNum(precisePlayer, 'ChaosResist') ?? 0),
        chaosResCapPct: Math.round(finitePobNum(precisePlayer, 'ChaosResistMax') ?? CHAOS_RES_CAP_PCT),
        physMitigationPct: Math.round(finitePobNum(precisePlayer, 'PhysicalDamageReduction') ?? 0),
        physMaxHit: Math.round(finitePobNum(precisePlayer, 'PhysicalMaximumHitTaken') ?? 0),
        eleMaxHit: Math.round(eleHitList.length > 0 ? Math.min(...eleHitList) : 0),
        life: Math.round(finitePobNum(precisePlayer, 'Life') ?? 0),
        es: Math.round(finitePobNum(precisePlayer, 'EnergyShield') ?? 0),
      };
    }
    return pob2Report?.calculation.completeDpsAvailable
      ? {
          eleResPct: pob2Report.eleResPct,
          eleResCapPct: pob2Report.maxEleResPct,
          chaosResPct: pob2Report.chaosResPct,
          chaosResCapPct: CHAOS_RES_CAP_PCT,
          physMitigationPct: Math.round(pob2Report.physMitigationPct),
          physMaxHit: pob2Report.physMaxHit,
          eleMaxHit: pob2Report.eleMaxHit,
          life: pob2Report.totalLife,
          es: pob2Report.totalEs,
        }
      : null;
  }, [pobPrecise.view, pob2Report]);

  // Skip initial run, hydration, and initial tree fill when recording edits.
  useEffect(() => {
    const prev = historyBaselineRef.current;
    historyBaselineRef.current = pob2State;
    if (prev === null || prev === pob2State) return;
    deletedActiveJsonRef.current = null;
    if (baselineNextRef.current) {
      baselineNextRef.current = false;
      restoredStateRef.current = null;
      pob2HistoryRef.current = EMPTY_BUILD_HISTORY;
      setPob2HistoryState(EMPTY_BUILD_HISTORY);
      return;
    }
    if (restoredStateRef.current === pob2State) {
      restoredStateRef.current = null;
      return;
    }
    const now = Date.now();
    const recorded = recordBuildChange(pob2HistoryRef.current, prev, pob2State, now);
    pob2HistoryRef.current = recorded;
    setPob2HistoryState(recorded);
  }, [pob2State]);

  const applyHistoryResult = useCallback(
    (result: { history: BuildHistory; state: Pob2BuildState } | null) => {
      if (!result) return false;
      restoredStateRef.current = result.state;
      pob2HistoryRef.current = result.history;
      pob2StateRef.current = result.state;
      setPob2HistoryState(result.history);
      setPob2State(result.state);
      return true;
    },
    [setPob2State],
  );

  const undoPob2Build = useCallback(
    () => applyHistoryResult(undoBuildChange(pob2HistoryRef.current, pob2StateRef.current, Date.now())),
    [applyHistoryResult],
  );
  const redoPob2Build = useCallback(
    () => applyHistoryResult(redoBuildChange(pob2HistoryRef.current, pob2StateRef.current, Date.now())),
    [applyHistoryResult],
  );
  const restorePob2History = useCallback(
    (id: string) => applyHistoryResult(restoreBuildHistory(pob2HistoryRef.current, pob2StateRef.current, id, Date.now())),
    [applyHistoryResult],
  );

  const pob2CompareReport = useMemo<Pob2CalcReport | null>(
    () => (pob2CompareRef ? calculatePob2BuildForRuntime(loadedPob2Bundles, pob2CompareRef.state) : null),
    [loadedPob2Bundles, pob2CompareRef],
  );

  const setPob2ClassAndAscendancy = useCallback(
    (classId: string, ascendancyId?: string) => {
      if (!pob2Bundle) {
        setPob2State((prev) => ({ ...prev, classId, ascendancyId: ascendancyId ?? prev.ascendancyId }));
        return;
      }
      const cls = pob2Bundle.tree.classes.find((c) => c.id === classId) ?? pob2Bundle.tree.classes[0];
      const nextAscId =
        ascendancyId && cls.ascendancies.some((a) => a.id === ascendancyId)
          ? ascendancyId
          : cls.ascendancies[0]?.id ?? '';
      if (pob2Bundle.tree.version === '1_0') {
        setPob2State((prev) => selectPassiveClassAscendancy(pob2Bundle.tree, prev, cls.id, nextAscId));
        pushToast('gold', `스타팅 전환 · ${cls.nameKo}`, '공식 시작점만 선택했습니다. 전직 패시브와 스타일은 직접 배정해 주세요.');
        return;
      }
      const init = buildInitialAllocatedNodesForClass(pob2Bundle.tree, cls.id, nextAscId);
      const jewels: Record<string, string> = {};
      if (init.defaultJewelSocketId) {
        jewels[init.defaultJewelSocketId] =
          cls.id === 'Ranger' || cls.id === 'Huntress' || cls.id === 'Shadow' || cls.id === 'Monk'
            ? 'jewel-timelost-large'
            : 'jewel-timelost-small';
      }
      setPob2State((prev) => ({
        ...prev,
        classId: cls.id,
        ascendancyId: nextAscId,
        allocatedNodeIds: init.allocatedNodeIds,
        socketedJewels: jewels,
        jewelItems: undefined,
        timelessOverrides: undefined,
        weaponSetNodes: { ...normalizeWeaponSetNodes(prev.weaponSetNodes), set1: [], set2: [], set3: [] },
        attributeNodeChoices: {},
        variantOverrides: {},
      }));
      pushToast('gold', `스타팅 전환 · ${cls.nameKo}`, '실제 패시브 트리 시작점과 추천 초기 경로를 적용했습니다.');
    },
    [pob2Bundle, pushToast, setPob2State],
  );

  const allocatePob2PassivePath = useCallback(
    (nodeIds: string[]) => {
      if (!pob2Bundle || nodeIds.length === 0) return;
      const targetNodeId = nodeIds[nodeIds.length - 1];
      const preview = planPassiveAllocation(pob2Bundle.tree, pob2StateRef.current, { scope: 'shared', targetNodeId });
      if (!preview.ok) {
        pushToast('crimson', '패시브 배정 불가', preview.errorKo ?? '합법적인 경로를 찾을 수 없습니다.');
        return;
      }
      setPob2State((prev) => {
        const plan = planPassiveAllocation(pob2Bundle.tree, prev, { scope: 'shared', targetNodeId });
        return plan.ok ? plan.nextState : prev;
      });
    },
    [pob2Bundle, pushToast, setPob2State],
  );

  const unallocatePob2PassiveNode = useCallback(
    (nodeId: string) => {
      if (!pob2Bundle) return;
      const preview = planPassiveUnallocation(pob2Bundle.tree, pob2StateRef.current, { scope: 'shared', targetNodeId: nodeId });
      if (!preview.ok) {
        pushToast('crimson', '패시브 해제 불가', preview.errorKo ?? '노드를 해제할 수 없습니다.');
        return;
      }
      setPob2State((prev) => {
        const plan = planPassiveUnallocation(pob2Bundle.tree, prev, { scope: 'shared', targetNodeId: nodeId });
        return plan.ok ? plan.nextState : prev;
      });
    },
    [pob2Bundle, pushToast, setPob2State],
  );

  const resetPob2PassiveTree = useCallback(() => {
    if (!pob2Bundle) return;
    setPob2State((prev) => {
      const cls = pob2Bundle.tree.classes.find((c) => c.id === prev.classId);
      const asc = cls?.ascendancies.find((a) => a.id === prev.ascendancyId);
      const startIds = [cls?.startNodeId, asc?.startNodeId].filter((x): x is string => Boolean(x));
      return {
        ...prev,
        allocatedNodeIds: startIds,
        socketedJewels: {},
        jewelItems: undefined,
        timelessOverrides: undefined,
        weaponSetNodes: { ...normalizeWeaponSetNodes(prev.weaponSetNodes), set1: [], set2: [], set3: [] },
        attributeNodeChoices: {},
        variantOverrides: {},
      };
    });
    pushToast('gold', '패시브 트리 초기화', '시작점 노드만 남기고 모든 패시브 포인트를 반환했습니다.');
  }, [pob2Bundle, pushToast, setPob2State]);

  const socketPob2Jewel = useCallback(
    (socketNodeId: string, jewelId: string | null) => {
      setPob2State((prev) => {
        const nextJewels = { ...prev.socketedJewels };
        if (!jewelId) delete nextJewels[socketNodeId];
        else nextJewels[socketNodeId] = jewelId;
        let nextTimeless = prev.timelessOverrides;
        let nextJewelItems = prev.jewelItems;
        if (prev.timelessOverrides?.[socketNodeId]) {
          const rest = { ...prev.timelessOverrides };
          delete rest[socketNodeId];
          nextTimeless = Object.keys(rest).length > 0 ? rest : undefined;
          if (prev.jewelItems?.[socketNodeId]) {
            const restItems = { ...prev.jewelItems };
            delete restItems[socketNodeId];
            nextJewelItems = Object.keys(restItems).length > 0 ? restItems : undefined;
          }
        }
        return {
          ...prev,
          socketedJewels: nextJewels,
          ...(nextTimeless !== prev.timelessOverrides ? { timelessOverrides: nextTimeless } : {}),
          ...(nextJewelItems !== prev.jewelItems ? { jewelItems: nextJewelItems } : {}),
        };
      });
      pushToast('jade', jewelId ? '주얼 장착 완료' : '주얼 해제 완료', '트리 반경 효과와 DPS/EHP에 즉시 반영되었습니다.');
    },
    [pushToast, setPob2State],
  );

  const setPob2TimelessOverride = useCallback(
    (socketNodeId: string, override: Pob2TimelessSocketOverride | null) => {
      if (!override) {
        if (!pob2StateRef.current.timelessOverrides?.[socketNodeId]) return;
        setPob2State((prev) => {
          if (!prev.timelessOverrides?.[socketNodeId]) return prev;
          const nextTimeless = { ...prev.timelessOverrides };
          delete nextTimeless[socketNodeId];
          const nextJewelItems = prev.jewelItems ? { ...prev.jewelItems } : undefined;
          if (nextJewelItems) delete nextJewelItems[socketNodeId];
          return {
            ...prev,
            timelessOverrides: Object.keys(nextTimeless).length > 0 ? nextTimeless : undefined,
            jewelItems: nextJewelItems && Object.keys(nextJewelItems).length > 0 ? nextJewelItems : undefined,
          };
        });
        pushToast('jade', '군단 주얼 해제 완료', '소켓의 군단 주얼 설정을 제거했습니다.');
        return;
      }
      const normalized = normalizeTimelessSocketOverride(override);
      if (!normalized) return;
      setPob2State((prev) => {
        const nextJewels = { ...prev.socketedJewels };
        delete nextJewels[socketNodeId];
        return {
          ...prev,
          socketedJewels: nextJewels,
          timelessOverrides: {
            ...prev.timelessOverrides,
            [socketNodeId]: normalized,
          },
          jewelItems: {
            ...prev.jewelItems,
            [socketNodeId]: formatTimelessItemText({
              family: normalized.family,
              seed: normalized.seed,
              leader: normalized.leader,
              desecratedIds: normalized.desecrated,
            }),
          },
        };
      });
      pushToast(
        'jade',
        '군단 주얼 적용 완료',
        `${normalized.family === 'heroic' ? '영웅적인 비극' : '죽지 않는 증오'} #${normalized.seed} (${normalized.leader}) 설정이 PoB2 계산에 반영됩니다.`,
      );
    },
    [pushToast, setPob2State],
  );

  const updatePob2SkillSetup = useCallback(
    (setupId: string, patch: Partial<SkillLinkSetup>) => {
      setPob2State((prev) => ({
        ...prev,
        skills: prev.skills.map((s) => (s.id === setupId ? { ...s, ...patch } : s)),
      }));
    },
    [setPob2State],
  );

  const addPob2SkillSetup = useCallback(
    (activeSkillId: string, extra?: Partial<SkillLinkSetup>) => {
      const sk = pob2Bundle?.gems.activeSkills.find((g) => g.id === activeSkillId);
      const newId = `sk-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const newSetup: SkillLinkSetup = {
        id: newId,
        nameKo: sk ? `${sk.nameKo} 세팅` : '새 스킬 세팅',
        activeSkillId,
        gemLevel: 20,
        quality: 0,
        linkSockets: sk?.spiritCost ? 3 : 5,
        supportIds: sk?.spiritCost ? [] : ['SupportElementalFocusPlayer', 'SupportControlledDestructionPlayer'],
        enabled: true,
        ...extra,
      };
      setPob2State((prev) => {
        const setup =
          extra?.grantedBySlot === 'weapon' || extra?.grantedBySlot === 'offhand'
            ? { ...newSetup, grantedWeaponSet: extra.grantedWeaponSet ?? prev.activeWeaponSet ?? 1 }
            : newSetup;
        return {
          ...prev,
          skills: [...prev.skills, setup],
          activeSkillSetupId: newId,
        };
      });
      pushToast('jade', `스킬 추가 · ${newSetup.nameKo}`, '링크 확장과 보조 젬을 자유롭게 구성하세요.');
    },
    [pob2Bundle, pushToast, setPob2State],
  );

  const duplicatePob2SkillSetup = useCallback(
    (setupId: string) => {
      setPob2State((prev) => {
        const src = prev.skills.find((s) => s.id === setupId);
        if (!src) return prev;
        const copyId = `sk-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const copy: SkillLinkSetup = {
          ...structuredClone(src),
          id: copyId,
          nameKo: `${src.nameKo} (복사)`,
        };
        const idx = prev.skills.findIndex((s) => s.id === setupId);
        const nextSkills = [...prev.skills];
        nextSkills.splice(idx + 1, 0, copy);
        return { ...prev, skills: nextSkills, activeSkillSetupId: copyId };
      });
      pushToast('gold', '스킬 그룹 복제 완료', '복제된 스킬 그룹이 선택되었습니다.');
    },
    [pushToast, setPob2State],
  );

  const reorderPob2SkillSetup = useCallback(
    (setupId: string, direction: 'up' | 'down') => {
      setPob2State((prev) => {
        const idx = prev.skills.findIndex((s) => s.id === setupId);
        if (idx < 0) return prev;
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (targetIdx < 0 || targetIdx >= prev.skills.length) return prev;
        const next = [...prev.skills];
        const [moved] = next.splice(idx, 1);
        next.splice(targetIdx, 0, moved);
        return { ...prev, skills: next };
      });
    },
    [setPob2State],
  );

  const deletePob2SkillSetup = useCallback(
    (setupId: string) => {
      setPob2State((prev) => {
        if (prev.skills.length <= 1) return prev;
        const next = prev.skills.filter((s) => s.id !== setupId);
        return {
          ...prev,
          skills: next,
          activeSkillSetupId: prev.activeSkillSetupId === setupId ? next[0].id : prev.activeSkillSetupId,
        };
      });
    },
    [setPob2State],
  );

  const setPob2ActiveWeaponSet = useCallback(
    (setNum: ActiveGearSet) => {
      setPob2State((prev) => {
        if (setNum === 3) {
          return hasThirdWeaponSet(prev) ? { ...prev, activeWeaponSet: 3, weaponSet3: prev.weaponSet3 ?? emptyThirdWeaponSet() } : prev;
        }
        if (setNum === 2) {
          return {
            ...prev,
            activeWeaponSet: 2,
            weaponSet3: prev.weaponSet3 ? structuredClone(prev.weaponSet3) : undefined,
            weaponSet2: prev.weaponSet2 ?? createWeaponSet2FromGear(prev.gear),
          };
        }
        return { ...prev, activeWeaponSet: 1 };
      });
    },
    [setPob2State],
  );

  const updatePob2GearSlot = useCallback(
    (slotId: GearSlotId, patch: Partial<EquippedGearSlot>) => {
      setPob2State((prev) => {
        const slot = gearInWeaponSet(prev, activeGearSet(prev))[slotId];
        return equipActiveSlot(prev, slotId, { ...slot, ...patch });
      });
    },
    [setPob2State],
  );

  const socketPob2GearRune = useCallback(
    (slotId: GearSlotId, socketIdx: number, runeId: string) => {
      const curState = pob2StateRef.current;
      const curSlot = gearInWeaponSet(curState, activeGearSet(curState))[slotId];
      const rune =
        runeId && pob2Bundle
          ? pob2Bundle.socketables.socketables.find((entry) => entry.id === runeId)
          : undefined;
      if (runeId && pob2Bundle) {
        if (!rune || !isSocketableCompatibleWithSlot(rune, curSlot)) {
          pushToast('crimson', '소켓 호환 불가', `${curSlot.slotKo} 부위에 장착할 수 없는 룬/영혼 핵입니다.`);
          return;
        }
        const activeGear = gearInWeaponSet(curState, activeGearSet(curState));
        const equippedIds = Object.values(activeGear).flatMap((entry) => entry.socketedIds);
        if (
          !isSocketableLimitCompatible(
            rune,
            equippedIds,
            pob2Bundle.socketables.socketables,
            curSlot.socketedIds[socketIdx],
          )
        ) {
          pushToast('crimson', '소켓 장착 한도 초과', rune.limit ?? '동일 제한 그룹의 장착 한도를 초과했습니다.');
          return;
        }
      }
      setPob2State((prev) => {
        const slot = gearInWeaponSet(prev, activeGearSet(prev))[slotId];
        if (socketIdx < 0 || socketIdx >= slot.maxSockets) return prev;
        const nextSockets = [...slot.socketedIds];
        while (nextSockets.length < slot.maxSockets) nextSockets.push('');
        nextSockets[socketIdx] = runeId;
        return equipActiveSlot(prev, slotId, { ...slot, socketedIds: nextSockets });
      });
      pushToast(
        runeId ? 'jade' : 'gold',
        runeId ? '룬 · 영혼 핵 장착 완료' : '소켓 비우기 완료',
        rune?.calculationAvailable === false
          ? '1.0 원본 장착물과 호환 부위는 확인되었지만 수치 효과는 계산에 적용되지 않습니다.'
          : '장비 스탯과 화력·생존 수치에 즉시 반영되었습니다.',
      );
    },
    [pob2Bundle, pushToast, setPob2State],
  );

  const equipPastedItemToGearSlot = useCallback(
    (slotId: GearSlotId, rawText: string) => {
      const parsed = parsePoe2ItemText(rawText, selectedBuild);
      if (!parsed) {
        pushToast('crimson', '아이템 파싱 실패', '인게임에서 Ctrl+C로 복사한 PoE 2 아이템 원문을 붙여넣어 주세요.');
        return;
      }
      const nextSlot = createGearSlotFromPastedItem(
        slotId,
        rawText,
        parsed,
        pob2Bundle?.gems.version === '1_0' ? pob2Bundle.gems.releaseWeaponClasses : undefined,
      );
      setPob2State((prev) => equipActiveSlot(prev, slotId, nextSlot));
      pushToast('jade', `${parsed.name} 장착 완료`, `장비에서 읽은 문구 ${nextSlot.modLines.length}줄을 저장했습니다.`);
    },
    [selectedBuild, pob2Bundle, pushToast, setPob2State],
  );

  const updatePob2Flask = useCallback(
    (flaskId: string, patch: Partial<Pob2FlaskSlot>) => {
      setPob2State((prev) => {
        const base = prev.flasks ?? createDefaultFlasks();
        return {
          ...prev,
          flasks: base.map((fl) => (fl.id === flaskId ? { ...fl, ...patch } : fl)),
        };
      });
    },
    [setPob2State],
  );

  const updatePob2Charm = useCallback(
    (charmId: string, patch: Partial<Pob2CharmSlot>) => {
      setPob2State((prev) => {
        const charmCount = prev.patchMode === '1.0' || prev.treeVersion === '1_0' ? 6 : 3;
        const existing = prev.charms ?? createDefaultCharms(charmCount);
        const base =
          existing.length < charmCount
            ? [
                ...existing,
                ...createDefaultCharms(charmCount).filter(
                  (slot) => !existing.some((cur) => cur.id === slot.id),
                ),
              ]
            : existing;
        return {
          ...prev,
          charms: base.map((ch) => (ch.id === charmId ? { ...ch, ...patch } : ch)),
        };
      });
    },
    [setPob2State],
  );

  const addPob2StashItem = useCallback(
    (slotId: GearSlotId, item: EquippedGearSlot, sourceKo?: string) => {
      const entry: Pob2StashedItem = {
        id: `st-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        slotId,
        item: structuredClone(item),
        sourceKo,
        savedAt: Date.now(),
      };
      setPob2State((prev) => ({
        ...prev,
        itemStash: [entry, ...(prev.itemStash ?? [])].slice(0, 100),
      }));
      pushToast('jade', `보관함 저장 · ${item.nameKo}`, `${item.slotKo} 보관함에 추가했습니다.`);
    },
    [pushToast, setPob2State],
  );

  const equipPob2StashItem = useCallback(
    (stashId: string) => {
      setPob2State((prev) => {
        const entry = (prev.itemStash ?? []).find((e) => e.id === stashId);
        if (!entry) return prev;
        return equipActiveSlot(prev, entry.slotId, structuredClone(entry.item));
      });
      pushToast('jade', '보관함 장비 장착 완료', 'DPS와 방어 수치가 즉시 재계산되었습니다.');
    },
    [pushToast, setPob2State],
  );

  const deletePob2StashItem = useCallback(
    (stashId: string) => {
      setPob2State((prev) => ({
        ...prev,
        itemStash: (prev.itemStash ?? []).filter((e) => e.id !== stashId),
      }));
    },
    [setPob2State],
  );

  const savePob2GearSet = useCallback(
    (nameKo: string) => {
      const id = `gset-${Date.now()}`;
      const resolvedName = nameKo.trim() || `장비 세트 ${(pob2StateRef.current.gearSets?.length ?? 0) + 1}`;
      setPob2State((prev) => {
        const newSet: Pob2GearSet = {
          id,
          nameKo: nameKo.trim() || `장비 세트 ${(prev.gearSets?.length ?? 0) + 1}`,
          gear: structuredClone(prev.gear),
          weaponSet3: prev.weaponSet3 ? structuredClone(prev.weaponSet3) : undefined,
          weaponSet2: prev.weaponSet2 ? structuredClone(prev.weaponSet2) : undefined,
          weaponSet2Shared: prev.weaponSet2Shared ? { ...prev.weaponSet2Shared } : undefined,
          flasks: prev.flasks ? structuredClone(prev.flasks) : undefined,
          charms: prev.charms ? structuredClone(prev.charms) : undefined,
        };
        return {
          ...prev,
          gearSets: [...(prev.gearSets ?? []), newSet].slice(-20),
          activeGearSetId: id,
        };
      });
      pushToast('jade', `장비 세트 저장 · ${resolvedName}`, '언제든 상단 선택 메뉴에서 이 장비 세트로 전환할 수 있습니다.');
    },
    [pushToast, setPob2State],
  );

  const switchPob2GearSet = useCallback(
    (setId: string) => {
      setPob2State((prev) => restoreGearSetSnapshot(prev, setId));
      pushToast('gold', '장비 세트 전환 완료', '선택한 장비 세트를 적용했습니다.');
    },
    [pushToast, setPob2State],
  );

  const deletePob2GearSet = useCallback(
    (setId: string) => {
      setPob2State((prev) => ({
        ...prev,
        gearSets: (prev.gearSets ?? []).filter((gs) => gs.id !== setId),
        activeGearSetId: prev.activeGearSetId === setId ? undefined : prev.activeGearSetId,
      }));
    },
    [setPob2State],
  );

  const allocatePob2WeaponSetNode = useCallback(
    (setNum: 1 | 2 | 3, nodeId: string) => {
      if (!pob2Bundle) return;
      const scope = setNum === 1 ? 'set1' : setNum === 2 ? 'set2' : 'set3';
      const plan = planPassiveAllocation(pob2Bundle.tree, pob2StateRef.current, {
        scope,
        targetNodeId: nodeId,
        allowSharedPromotion: true,
      });
      if (!plan.ok) {
        pushToast('crimson', '무기 세트 패시브 배정 불가', plan.errorKo ?? '합법적인 경로를 찾을 수 없습니다.');
        return;
      }
      if (plan.added.length === 0 && plan.promotions.length === 0) return;
      setPob2State((prev) =>
        planPassiveAllocation(pob2Bundle.tree, prev, {
          scope,
          targetNodeId: nodeId,
          allowSharedPromotion: true,
        }).nextState,
      );
    },
    [pob2Bundle, pushToast, setPob2State],
  );

  const unallocatePob2WeaponSetNode = useCallback(
    (setNum: 1 | 2 | 3, nodeId: string) => {
      if (!pob2Bundle) return;
      const scope = setNum === 1 ? 'set1' : setNum === 2 ? 'set2' : 'set3';
      setPob2State((prev) => {
        const plan = planPassiveUnallocation(pob2Bundle.tree, prev, {
          scope,
          targetNodeId: nodeId,
        });
        return plan.ok ? plan.nextState : prev;
      });
    },
    [pob2Bundle, setPob2State],
  );

  const clearPob2WeaponSetNodes = useCallback(
    (setNum?: 1 | 2 | 3) => {
      setPob2State((prev) => {
        const cur = normalizeWeaponSetNodes(prev.weaponSetNodes);
        if (setNum === 1) return { ...prev, weaponSetNodes: { ...cur, set1: [] } };
        if (setNum === 2) return { ...prev, weaponSetNodes: { ...cur, set2: [] } };
        if (setNum === 3) return { ...prev, weaponSetNodes: { ...cur, set3: [] } };
        return { ...prev, weaponSetNodes: { ...cur, set1: [], set2: [], set3: [] } };
      });
    },
    [setPob2State],
  );

  const setPob2AnointedNode = useCallback(
    (nodeId: string | null) => {
      setPob2State((prev) => ({ ...prev, anointedNodeId: nodeId }));
      pushToast('jade', nodeId ? '목걸이 성유 부여 완료' : '목걸이 성유 해제', '주요 노드 효과가 즉시 계산에 반영되었습니다.');
    },
    [pushToast, setPob2State],
  );

  const setPobConfigValues = useCallback(
    (values: Record<string, number | boolean | string | null>) => {
      setPob2State((prev) => {
        const next = { ...prev.pobConfig };
        for (const [key, value] of Object.entries(values)) {
          if (key === '__proto__' || key === 'prototype' || Object.prototype.hasOwnProperty.call(Object.prototype, key)) {
            continue;
          }
          if (value === null || value === '') delete next[key];
          else if (Object.prototype.hasOwnProperty.call(next, key) || Object.keys(next).length < 256) {
            next[key] = value;
          }
        }
        return { ...prev, pobConfig: next };
      });
    },
    [setPob2State],
  );

  const setPob2AttributeNodeChoice = useCallback(
    (nodeIds: string | string[], attr: 'str' | 'dex' | 'int' | null) => {
      const ids = Array.isArray(nodeIds) ? nodeIds : [nodeIds];
      if (ids.length === 0) return;
      setPob2State((prev) => {
        const next = { ...prev.attributeNodeChoices };
        for (const nodeId of ids) {
          if (attr === null) delete next[nodeId];
          else next[nodeId] = attr;
        }
        return { ...prev, attributeNodeChoices: next };
      });
    },
    [setPob2State],
  );

  const setPob2PassiveVariantChoice = useCallback(
    (parentNodeId: string, effectId: string | null) => {
      if (!pob2Bundle) return;
      const preview = setPassiveVariantChoice(pob2Bundle.tree, pob2StateRef.current, parentNodeId, effectId);
      if (preview.errorKo) {
        pushToast('crimson', '전직 선택 효과 변경 불가', preview.errorKo);
        return;
      }
      if (!preview.changed) return;
      setPob2State((prev) => setPassiveVariantChoice(pob2Bundle.tree, prev, parentNodeId, effectId).nextState);
    },
    [pob2Bundle, pushToast, setPob2State],
  );

  const equipPobItemText = useCallback(
    (slotId: GearSlotId, rawText: string) => {
      const names = pob2Bundle ? socketableNames(pob2Bundle.socketables) : undefined;
      const item = gearSlotFromPobItemText(slotId, rawText, names);
      setPob2State((prev) => {
        const slot = gearInWeaponSet(prev, activeGearSet(prev))[slotId];
        return equipActiveSlot(prev, slotId, { ...item, slotKo: slot.slotKo });
      });
      pushToast('jade', '아이템 장착', `${item.nameKo || item.baseType} 장착 완료. PoB2 정밀 계산에 반영됩니다.`);
    },
    [pob2Bundle, pushToast, setPob2State],
  );

  const savePob2TreeSpec = useCallback(
    (nameKo: string) => {
      const id = `tspec-${Date.now()}`;
      const resolvedName = nameKo.trim() || `트리 스펙 ${(pob2StateRef.current.treeSpecs?.length ?? 0) + 1}`;
      setPob2State((prev) => {
        const spec: Pob2TreeSpec = {
          id,
          treeVersion: prev.treeVersion ?? pob2Bundle?.tree.version,
          classId: prev.classId,
          ascendancyId: prev.ascendancyId,
          nameKo: nameKo.trim() || `트리 스펙 ${(prev.treeSpecs?.length ?? 0) + 1}`,
          allocatedNodeIds: [...prev.allocatedNodeIds],
          socketedJewels: { ...prev.socketedJewels },
          weaponSetNodes: prev.weaponSetNodes ? structuredClone(prev.weaponSetNodes) : undefined,
          anointedNodeId: prev.anointedNodeId ?? null,
          ...(prev.attributeNodeChoices ? { attributeNodeChoices: { ...prev.attributeNodeChoices } } : {}),
          ...(prev.variantOverrides ? { variantOverrides: { ...prev.variantOverrides } } : {}),
          ...(prev.jewelItems ? { jewelItems: { ...prev.jewelItems } } : {}),
          ...(prev.timelessOverrides ? { timelessOverrides: structuredClone(prev.timelessOverrides) } : {}),
        };
        spec.formatDiagnostics = validatePob2TreeSpec(spec, pob2Bundle, prev.formatDiagnostics);
        return {
          ...prev,
          treeSpecs: [...(prev.treeSpecs ?? []), spec].slice(-20),
          activeTreeSpecId: id,
        };
      });
      pushToast('jade', `트리 스펙 저장 · ${resolvedName}`, '트리 전환 메뉴에서 언제든 불러올 수 있습니다.');
    },
    [pushToast, pob2Bundle, setPob2State],
  );

  const switchPob2TreeSpec = useCallback(
    (specId: string) => {
      const switchGeneration = ++treeSpecSwitchGenRef.current;
      const current = pob2StateRef.current;
      const spec = (current.treeSpecs ?? []).find((entry) => entry.id === specId);
      if (!spec) return;
      const targetState = {
        classId: spec.classId ?? current.classId,
        ascendancyId: spec.ascendancyId ?? current.ascendancyId,
        treeVersion: spec.treeVersion ?? current.treeVersion,
        patchMode: spec.treeVersion ? (spec.treeVersion === '1_0' ? '1.0' as const : '0.5' as const) : current.patchMode,
      };
      const applyWithBundle = (restoredBundle: NonNullable<ReturnType<typeof pob2BundleForState>>) => {
        if (
          switchGeneration !== treeSpecSwitchGenRef.current ||
          !(pob2StateRef.current.treeSpecs ?? []).some((entry) => entry.id === specId)
        ) return;
        setPob2State((prev) => {
          if (!(prev.treeSpecs ?? []).some((entry) => entry.id === specId)) return prev;
          const restored = switchPob2TreeSpecState(prev, specId, restoredBundle);
          return normalizePassiveVariantChoices(restoredBundle.tree, restored);
        });
        pushToast('gold', '트리 스펙 전환 완료', '선택한 버전으로 다시 검증한 패시브 트리와 주얼·성유 구성을 적용했습니다.');
      };
      const restoredBundle = pob2BundleForState(targetState);
      if (restoredBundle) {
        applyWithBundle(restoredBundle);
        return;
      }
      const targetVersion = calculationVersionForPatchMode(targetState.patchMode, targetState.treeVersion);
      pushToast('gold', '트리 데이터 불러오는 중', `${targetVersion.replace('_', '.')} 트리를 검증한 뒤 전환합니다.`);
      void loadFullPob2Bundle(targetVersion)
        .then((bundle) => {
          setPob2Bundles((prev) => (prev[targetVersion] === bundle ? prev : { ...prev, [targetVersion]: bundle }));
          applyWithBundle(bundle);
        })
        .catch(() => {
          if (switchGeneration !== treeSpecSwitchGenRef.current) return;
          pushToast('crimson', '트리 스펙 전환 실패', `${targetVersion.replace('_', '.')} 트리 데이터를 불러오지 못했습니다.`);
        });
    },
    [pob2BundleForState, pushToast, setPob2State],
  );

  const deletePob2TreeSpec = useCallback(
    (specId: string) => {
      setPob2State((prev) => ({
        ...prev,
        treeSpecs: (prev.treeSpecs ?? []).filter((s) => s.id !== specId),
        activeTreeSpecId: prev.activeTreeSpecId === specId ? undefined : prev.activeTreeSpecId,
      }));
    },
    [setPob2State],
  );

  const togglePob2AtlasNode = useCallback(
    (nodeId: string) => {
      const check = tryToggleAtlasNodeWithDeps(pob2StateRef.current.atlasNodeIds ?? [], nodeId);
      if (!check.changed) {
        if (check.errorKo) {
          pushToast('crimson', '아틀라스 포인트 한도 초과', check.errorKo);
        }
        return;
      }
      setPob2State((prev) => {
        const res = tryToggleAtlasNodeWithDeps(prev.atlasNodeIds ?? [], nodeId);
        if (!res.changed) return prev;
        return { ...prev, atlasNodeIds: res.next };
      });
    },
    [pushToast, setPob2State],
  );

  const resetPob2AtlasTree = useCallback(() => {
    setPob2State((prev) => ({ ...prev, atlasNodeIds: [] }));
    pushToast('gold', '아틀라스 트리 초기화', '모든 아틀라스 포인트를 반환했습니다.');
  }, [pushToast, setPob2State]);

  const exportPob2ShareCode = useCallback(() => encodePob2BuildCode(pob2State), [pob2State]);

  const vaultHasRoom = useCallback(
    (needed: number) => {
      if (savedBuildsRef.current.length + needed <= 50) return true;
      pushToast('crimson', '보관함 공간이 부족합니다', `빈칸 ${needed}개가 필요하고 ${50 - savedBuildsRef.current.length}개 남았습니다. 현재 작업을 파일로 저장한 뒤 보관함을 정리하세요.`);
      return false;
    },
    [pushToast],
  );

  const shouldAutoBackupUnlinkedFor = useCallback(
    (
      state: Pob2BuildState | undefined,
      activeId: string | undefined,
      builds: ReadonlyArray<SavedBuildEntry>,
      excludeSlotId?: string,
    ): boolean => {
      if (!state) return false;
      const currentJson = JSON.stringify(state);
      if (activeId && activeId === excludeSlotId) return false;
      if (activeId && builds.some((entry) => entry.id === activeId)) return false;
      const isUnmodifiedStartup =
        currentJson === startupDefaultJsonRef.current ||
        currentJson === FRESH_STARTUP_STATE_JSON;
      const isDeletedActive = deletedActiveJsonRef.current !== null && currentJson === deletedActiveJsonRef.current;
      const alreadySaved = builds.some((entry) => JSON.stringify(entry.state) === currentJson);
      return !isUnmodifiedStartup && !isDeletedActive && !alreadySaved;
    },
    [],
  );

  const shouldAutoBackupUnlinked = useCallback(
    (excludeSlotId?: string): boolean =>
      shouldAutoBackupUnlinkedFor(
        pob2StateRef.current,
        activeSavedBuildIdRef.current,
        savedBuildsRef.current,
        excludeSlotId,
      ),
    [shouldAutoBackupUnlinkedFor],
  );

  const canCreateBuildInVaultForPayload = useCallback(
    (payload?: Partial<DatasetPayload> | null): boolean => {
      if (!payload) {
        const needsBackupSlot = shouldAutoBackupUnlinked();
        return savedBuildsRef.current.length + (needsBackupSlot ? 2 : 1) <= 50;
      }
      const realBuilds = Array.isArray(payload.savedBuilds) ? payload.savedBuilds : [];
      const needsBackupSlot = shouldAutoBackupUnlinkedFor(
        payload.pob2State,
        payload.activeSavedBuildId,
        realBuilds,
      );
      return realBuilds.length + (needsBackupSlot ? 2 : 1) <= 50;
    },
    [shouldAutoBackupUnlinked, shouldAutoBackupUnlinkedFor],
  );

  const canCreateBuildInVault = useCallback(
    (): boolean => canCreateBuildInVaultForPayload(null),
    [canCreateBuildInVaultForPayload],
  );

  /** Auto-saves dirty edits into the outgoing vault slot or stashes an auto-backup before switching/overwriting. */
  const preserveOutgoingBuildEdits = useCallback(
    (
      backupTag: string,
      excludeSlotId?: string,
    ): { savedSlotName: string | null; backupSlotName: string | null; skippedAtCap: boolean } => {
      const current = pob2StateRef.current;
      const currentJson = JSON.stringify(current);
      const outgoingId = activeSavedBuildIdRef.current;
      if (outgoingId && outgoingId !== excludeSlotId) {
        const outgoing = savedBuildsRef.current.find((entry) => entry.id === outgoingId);
        if (outgoing) {
          const nextName = current.buildName.trim() || outgoing.nameKo;
          if (JSON.stringify(outgoing.state) !== currentJson || outgoing.nameKo !== nextName) {
            setSavedBuilds((prev) =>
              prev.map((entry) =>
                entry.id === outgoingId
                  ? { ...entry, nameKo: nextName, updatedAt: Date.now(), state: structuredClone(current) }
                  : entry,
              ),
            );
            return { savedSlotName: nextName, backupSlotName: null, skippedAtCap: false };
          }
          return { savedSlotName: null, backupSlotName: null, skippedAtCap: false };
        }
        // Stale activeSavedBuildId (missing from vault): fall through to unlinked auto-backup.
      }
      if (shouldAutoBackupUnlinked(excludeSlotId)) {
        if (savedBuildsRef.current.length < 50) {
          const backupEntry: SavedBuildEntry = {
            id: crypto.randomUUID(),
            nameKo: `${current.buildName || '편집 중이던 빌드'} (자동 백업)`,
            tags: [backupTag],
            updatedAt: Date.now(),
            state: structuredClone(current),
          };
          setSavedBuilds((prev) => [...prev, backupEntry]);
          return { savedSlotName: null, backupSlotName: backupEntry.nameKo, skippedAtCap: false };
        }
        pushToast('crimson', '기존 작업을 유지했습니다', '보관함이 가득 차 전환을 멈췄습니다. 내 빌드 파일(.wlp2)을 저장하고 빈칸을 마련하세요.');
        return { savedSlotName: null, backupSlotName: null, skippedAtCap: true };
      }
      return { savedSlotName: null, backupSlotName: null, skippedAtCap: false };
    },
    [pushToast, setSavedBuilds, shouldAutoBackupUnlinked],
  );

  /** Loads an external/shared build directly into the workspace without allocating a duplicate vault slot. */
  const loadExternalBuildIntoWorkspace = useCallback(
    (importedState: Pob2BuildState, backupTag = '공유 링크 열람 전 백업') => {
      presetApplyGenRef.current += 1;
      const preserved = preserveOutgoingBuildEdits(backupTag);
      if (preserved.skippedAtCap) return preserved;
      const importedBundle = pob2BundleForState(importedState);
      const cloned = structuredClone(importedState);
      const nextState = importedBundle ? normalizePassiveVariantChoices(importedBundle.tree, cloned) : cloned;
      setActiveSavedBuildId('');
      baselineNextRef.current = true;
      pob2StateRef.current = nextState;
      setPob2State(nextState);
      return preserved;
    },
    [pob2BundleForState, preserveOutgoingBuildEdits, setActiveSavedBuildId, setPob2State],
  );

  const importPob2ShareCode = useCallback(
    (code: string) => {
      const decoded = decodePob2BuildCode(code);
      if (!isCompleteBuildState(decoded)) {
        pushToast('crimson', '빌드 코드 오류', 'WLP2: 로 시작하는 완전한 빌드 공유 코드를 입력해 주세요.');
        return false;
      }
      presetApplyGenRef.current += 1;
      const preserved = preserveOutgoingBuildEdits('코드 가져오기 전 백업');
      if (preserved.skippedAtCap) return false;
      const importedBundle = pob2BundleForState(decoded);
      const nextState = importedBundle ? normalizePassiveVariantChoices(importedBundle.tree, decoded) : decoded;
      setActiveSavedBuildId('');
      baselineNextRef.current = true;
      pob2StateRef.current = nextState;
      setPob2State(nextState);
      const backupNote = preserved.savedSlotName
        ? ` (이전 "${preserved.savedSlotName}" 자동 저장됨)`
        : preserved.backupSlotName
          ? ` (이전 작업 "${preserved.backupSlotName}" 백업됨)`
          : '';
      pushToast(
        'jade',
        `빌드 불러오기 완료 · ${decoded.buildName}`,
        `패시브 트리, 주얼, 장비, 스킬 링크가 모두 복원되었습니다.${backupNote}`,
      );
      return true;
    },
    [pob2BundleForState, preserveOutgoingBuildEdits, pushToast, setActiveSavedBuildId, setPob2State],
  );

  const saveCurrentBuildToVault = useCallback(
    (nameKo: string, tags: string[] = []) => {
      if (!vaultHasRoom(1)) return null;
      const id = crypto.randomUUID();
      const trimmedName = nameKo.trim() || pob2StateRef.current.buildName;
      const nextState =
        pob2StateRef.current.buildName === trimmedName
          ? pob2StateRef.current
          : { ...pob2StateRef.current, buildName: trimmedName };
      const entry: SavedBuildEntry = {
        id,
        nameKo: trimmedName,
        tags,
        updatedAt: Date.now(),
        state: structuredClone(nextState),
      };
      deletedActiveJsonRef.current = null;
      setSavedBuilds((prev) => [entry, ...prev]);
      setActiveSavedBuildId(id);
      if (nextState !== pob2StateRef.current) {
        baselineNextRef.current = true;
        pob2StateRef.current = nextState;
        setPob2State(nextState);
      }
      pushToast('jade', `빌드 보관함 저장 · ${entry.nameKo}`, '보관함에서 언제든 불러오거나 다른 빌드와 비교할 수 있습니다.');
      return id;
    },
    [pushToast, setActiveSavedBuildId, setPob2State, setSavedBuilds, vaultHasRoom],
  );

  const overwriteSavedBuild = useCallback(
    (buildId: string) => {
      const current = pob2StateRef.current;
      const trimmedName = current.buildName.trim();
      setSavedBuilds((prev) =>
        prev.map((entry) =>
          entry.id === buildId
            ? { ...entry, nameKo: trimmedName || entry.nameKo, updatedAt: Date.now(), state: structuredClone(current) }
            : entry,
        ),
      );
      pushToast('jade', '보관함 빌드 덮어쓰기 완료', '현재 편집 상태를 저장했습니다.');
    },
    [pushToast, setSavedBuilds],
  );

  const createBlankBuildInVault = useCallback(
    (nameKo?: string, imported?: Pob2BuildState) => {
      if (!imported && !pob2Bundle) {
        pushToast('gold', '빌드 데이터 준비 중', '트리를 불러온 뒤 새 빌드를 만들 수 있습니다.');
        return null;
      }
      const needsBackupSlot = shouldAutoBackupUnlinked();
      if (!vaultHasRoom(needsBackupSlot ? 2 : 1)) return null;
      const current = pob2StateRef.current;
      const preserved = preserveOutgoingBuildEdits(imported ? '가져오기 전' : '새 빌드 생성 전 백업');
      const fresh = imported ? structuredClone(imported) : createBlankWorkstationBuild(pob2Bundle!.tree, current.classId);
      fresh.buildName = nameKo?.trim() || `새 PoE 2 빌드 ${savedBuildsRef.current.length + 1}`;
      const id = crypto.randomUUID();
      const entry: SavedBuildEntry = {
        id,
        nameKo: fresh.buildName,
        tags: ['신규'],
        updatedAt: Date.now(),
        state: structuredClone(fresh),
      };
      presetApplyGenRef.current += 1;
      setSavedBuilds((prev) => [entry, ...prev]);
      setActiveSavedBuildId(id);
      baselineNextRef.current = true;
      pob2StateRef.current = fresh;
      setPob2State(fresh);
      const detail = preserved.savedSlotName
        ? `보관함에 새 슬롯을 만들었고, 편집 중이던 "${preserved.savedSlotName}" 변경 사항을 자동 저장했습니다.`
        : preserved.backupSlotName
          ? `보관함에 새 슬롯을 만들었고, 미저장 작업을 "${preserved.backupSlotName}"에 백업했습니다.`
          : '보관함에 새 슬롯을 만들고 전환했습니다.';
      pushToast('gold', `새 빌드 생성 · ${fresh.buildName}`, detail);
      return id;
    },
    [
      pob2Bundle,
      preserveOutgoingBuildEdits,
      pushToast,
      setActiveSavedBuildId,
      setPob2State,
      setSavedBuilds,
      shouldAutoBackupUnlinked,
      vaultHasRoom,
    ],
  );

  const loadSavedBuildFromVault = useCallback(
    (buildId: string) => {
      const found = savedBuildsRef.current.find((b) => b.id === buildId);
      if (!found) return false;
      presetApplyGenRef.current += 1;
      const preserved = preserveOutgoingBuildEdits('전환 전 백업', found.id);
      if (preserved.skippedAtCap) return false;
      const nextState = structuredClone(found.state);
      setActiveSavedBuildId(found.id);
      baselineNextRef.current = true;
      pob2StateRef.current = nextState;
      setPob2State(nextState);
      const detail = preserved.savedSlotName
        ? `보관함에서 불러왔고, 편집 중이던 "${preserved.savedSlotName}" 변경 사항을 자동 저장했습니다.`
        : preserved.backupSlotName
          ? `보관함에서 불러왔고, 미저장 작업을 "${preserved.backupSlotName}"에 백업했습니다.`
          : '보관함에 저장된 빌드를 불러왔습니다.';
      pushToast('gold', `빌드 전환 · ${found.nameKo}`, detail);
      return true;
    },
    [preserveOutgoingBuildEdits, pushToast, setActiveSavedBuildId, setPob2State],
  );

  const duplicateSavedBuildInVault = useCallback(
    (buildId: string) => {
      const found = savedBuildsRef.current.find((b) => b.id === buildId);
      if (!found || !vaultHasRoom(1)) return null;
      const id = crypto.randomUUID();
      const copy: SavedBuildEntry = {
        ...structuredClone(found),
        id,
        nameKo: `${found.nameKo} (복사)`,
        updatedAt: Date.now(),
      };
      setSavedBuilds((prev) => [copy, ...prev]);
      pushToast('jade', `빌드 복제 완료 · ${copy.nameKo}`, '원본은 유지하고 새 사본을 만들었습니다.');
      return id;
    },
    [pushToast, setSavedBuilds, vaultHasRoom],
  );

  const deleteSavedBuildFromVault = useCallback(
    (buildId: string) => {
      if (activeSavedBuildIdRef.current === buildId) {
        deletedActiveJsonRef.current = JSON.stringify(pob2StateRef.current);
      }
      setSavedBuilds((prev) => prev.filter((b) => b.id !== buildId));
      setActiveSavedBuildId((prev) => (prev === buildId ? '' : prev));
    },
    [setActiveSavedBuildId, setSavedBuilds],
  );

  const setPob2CompareFromVault = useCallback((buildId: string) => {
    const found = savedBuildsRef.current.find((b) => b.id === buildId);
    if (!found) return false;
    setPob2CompareRefState({ labelKo: `보관함 · ${found.nameKo}`, state: structuredClone(found.state) });
    return true;
  }, []);

  const updateDisplayPrefs = useCallback((patch: Partial<DisplayPreferences>) => {
    setDisplayPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const applyBuildPreset = useCallback(
    (presetId: string) => {
      const preset = BUILD_PRESETS.find((p) => p.id === presetId);
      if (!preset) return false;

      const applyWithBundle = (targetBundle: NonNullable<typeof pob2Bundle>) => {
        const resolved = resolveBuildPreset(targetBundle.tree, preset);
        if (!resolved.classFound) {
          pushToast('crimson', '프리셋 적용 실패', `트리 데이터에 ${preset.classId} 클래스가 없습니다.`);
          return false;
        }
        const missingCount = resolved.missingPassives.length + resolved.missingAscendancy.length;
        const preserved = preserveOutgoingBuildEdits('프리셋 적용 전 백업');
        if (preserved.skippedAtCap) return false;
        setActiveSavedBuildId('');
        baselineNextRef.current = true;
        pob2StateRef.current = resolved.state;
        setPob2State(resolved.state);
        setOfficialBuildGuide(structuredClone(preset.guide));
        const backupNote = preserved.savedSlotName
          ? ` (이전 "${preserved.savedSlotName}" 자동 저장됨)`
          : preserved.backupSlotName
            ? ` (이전 작업 "${preserved.backupSlotName}" 백업됨)`
          : '';
        pushToast(
          'jade',
          `빌드 프리셋 적용 · ${preset.nameKo}`,
          (missingCount > 0
            ? `패시브 ${resolved.mainPointCount}점과 전직 ${resolved.ascendancyPointCount}점을 찍었습니다. 1.0 신규 노드 ${missingCount}개는 트리 데이터가 갱신된 뒤 프리셋을 다시 적용하면 찍힙니다.`
            : `패시브 ${resolved.mainPointCount}점, 전직 ${resolved.ascendancyPointCount}점, 장비 10부위, 스킬 ${preset.skills.length}개, 레벨링 가이드를 적용했습니다.`) +
            backupNote,
        );
        return true;
      };

      const currentHasClass = Boolean(pob2Bundle?.tree.classes.some((c) => c.id === preset.classId));
      const applyGen = ++presetApplyGenRef.current;
      if (pob2Bundle && currentHasClass) {
        return applyWithBundle(pob2Bundle);
      }

      const fallbackVersion = !currentHasClass ? '1_0' : calculationVersionForPatchMode(pob2State.patchMode, pob2State.treeVersion);
      const cachedBundle = loadedPob2Bundles[fallbackVersion];
      if (cachedBundle) {
        return applyWithBundle(cachedBundle);
      }

      pushToast('gold', `${preset.nameKo} 불러오는 중…`, `${fallbackVersion.replace('_', '.')} 패시브 트리를 준비해 바로 적용합니다.`);
      void loadFullPob2Bundle(fallbackVersion)
        .then((loaded) => {
          setPob2Bundles((prev) => (prev[fallbackVersion] === loaded ? prev : { ...prev, [fallbackVersion]: loaded }));
          if (presetApplyGenRef.current !== applyGen) return;
          applyWithBundle(loaded);
        })
        .catch(() => {
          if (presetApplyGenRef.current !== applyGen) return;
          if (pob2Bundle) applyWithBundle(pob2Bundle);
          else pushToast('crimson', '프리셋 적용 실패', '트리 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
        });
      return true;
    },
    [
      loadedPob2Bundles,
      pob2Bundle,
      pob2State.patchMode,
      pob2State.treeVersion,
      preserveOutgoingBuildEdits,
      pushToast,
      setActiveSavedBuildId,
      setOfficialBuildGuide,
      setPob2State,
    ],
  );

  const setPob2CompareFromCode = useCallback(
    (code: string) => {
      const decoded = decodePob2BuildCode(code);
      if (!isCompleteBuildState(decoded)) {
        pushToast('crimson', '비교 대상 지정 실패', '완전한 빌드가 담긴 공유 코드가 아닙니다. 구버전이거나 손상된 코드는 비교할 수 없습니다.');
        return false;
      }
      setPob2CompareRefState({ labelKo: `공유 코드 · ${decoded.buildName}`, state: decoded });
      return true;
    },
    [pushToast],
  );

  const setPob2CompareFromPreset = useCallback(
    (presetId: string) => {
      const preset = BUILD_PRESETS.find((p) => p.id === presetId);
      if (!preset) {
        pushToast('crimson', '비교 대상 지정 실패', '알 수 없는 프리셋입니다.');
        return false;
      }
      if (!pob2Bundle) {
        pushToast('crimson', '비교 대상 지정 실패', '트리 데이터를 불러온 뒤 다시 시도해 주세요.');
        return false;
      }
      const resolved = resolveBuildPreset(pob2Bundle.tree, preset);
      if (!resolved.classFound) {
        pushToast('crimson', '비교 대상 지정 실패', `트리 데이터에 ${preset.classId} 클래스가 없습니다.`);
        return false;
      }
      setPob2CompareRefState({ labelKo: `프리셋 · ${preset.nameKo}`, state: resolved.state });
      return true;
    },
    [pob2Bundle, pushToast],
  );

  const pinPob2CompareFromCurrent = useCallback(() => {
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setPob2CompareRefState({ labelKo: `고정한 현재 빌드 · ${hhmm}`, state: structuredClone(pob2StateRef.current) });
  }, []);

  const setPob2CompareFromProposal = useCallback(
    (proposalId: string) => {
      const proposal = aiProposalsRef.current.find((p) => p.id === proposalId);
      if (!proposal) {
        pushToast('crimson', '비교 대상 지정 실패', '해당 AI 제안을 찾을 수 없습니다.');
        return false;
      }
      if (!pob2Bundle) {
        pushToast('crimson', '비교 대상 지정 실패', '트리 데이터를 불러온 뒤 다시 시도해 주세요.');
        return false;
      }
      const preview = previewProposalOnState(pob2Bundle, pob2StateRef.current, proposal);
      setPob2CompareRefState({
        labelKo: `AI 제안 · ${proposal.titleKo}`,
        state: structuredClone(preview.simulatedState),
        proposalId: proposal.id,
      });
      return true;
    },
    [aiProposalsRef, pob2Bundle, pushToast],
  );

  const clearPob2Compare = useCallback(() => setPob2CompareRefState(null), []);

  const setPob2Notes = useCallback(
    (text: string) => {
      const capped = text.slice(0, BUILD_NOTES_LIMIT);
      setPob2State((prev) => (prev.notes === capped ? prev : { ...prev, notes: capped }));
    },
    [setPob2State],
  );

  const updatePob2Config = useCallback(
    (patch: Pob2BuildConfigPatch) => {
      setPob2State((prev) => {
        const next = mergeBuildConfig(prev.config, patch);
        return sameBuildConfig(prev.config, next) ? prev : { ...prev, config: next };
      });
    },
    [setPob2State],
  );

  return {
    loadedPob2Bundles,
    pob2Bundle,
    pob2BundleForState,
    pob2State,
    pob2StateRef,
    setPob2State,
    pob2Report,
    defenceNow,
    pobPrecise,
    pob2HistoryState,
    pob2HistoryRef,
    baselineNextRef,
    presetApplyGenRef,
    startupDefaultJsonRef,
    undoPob2Build,
    redoPob2Build,
    restorePob2History,
    pob2CompareRef,
    setPob2CompareRefState,
    pob2CompareReport,
    setPob2ClassAndAscendancy,
    allocatePob2PassivePath,
    unallocatePob2PassiveNode,
    resetPob2PassiveTree,
    socketPob2Jewel,
    setPob2TimelessOverride,
    updatePob2SkillSetup,
    addPob2SkillSetup,
    duplicatePob2SkillSetup,
    reorderPob2SkillSetup,
    deletePob2SkillSetup,
    setPob2ActiveWeaponSet,
    updatePob2GearSlot,
    socketPob2GearRune,
    equipPastedItemToGearSlot,
    updatePob2Flask,
    updatePob2Charm,
    addPob2StashItem,
    equipPob2StashItem,
    deletePob2StashItem,
    savePob2GearSet,
    switchPob2GearSet,
    deletePob2GearSet,
    allocatePob2WeaponSetNode,
    unallocatePob2WeaponSetNode,
    clearPob2WeaponSetNodes,
    setPob2AnointedNode,
    setPobConfigValues,
    setPob2AttributeNodeChoice,
    setPob2PassiveVariantChoice,
    equipPobItemText,
    savePob2TreeSpec,
    switchPob2TreeSpec,
    deletePob2TreeSpec,
    togglePob2AtlasNode,
    resetPob2AtlasTree,
    exportPob2ShareCode,
    importPob2ShareCode,
    applyBuildPreset,
    savedBuilds,
    setSavedBuilds,
    activeSavedBuildId,
    setActiveSavedBuildId,
    saveCurrentBuildToVault,
    overwriteSavedBuild,
    canCreateBuildInVault,
    canCreateBuildInVaultForPayload,
    loadExternalBuildIntoWorkspace,
    createBlankBuildInVault,
    loadSavedBuildFromVault,
    duplicateSavedBuildInVault,
    deleteSavedBuildFromVault,
    setPob2CompareFromVault,
    displayPrefs,
    setDisplayPrefs,
    updateDisplayPrefs,
    setPob2CompareFromCode,
    setPob2CompareFromPreset,
    setPob2CompareFromProposal,
    pinPob2CompareFromCurrent,
    clearPob2Compare,
    setPob2Notes,
    updatePob2Config,
  };
}
