import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  INITIAL_OFFICIAL_BUILD_GUIDE,
  type BuildCalculatorState,
  type OfficialBuildGuide,
} from '../../data/buildData';
import { INITIAL_CAMPAIGN_STEPS } from '../../data/campaignData';
import { CHEAT_SHEETS } from '../../data/cheatsheetData';
import { createAppStartupPob2State, createFreshAppStartupPob2State } from '../../data/pob2Defaults';
import { INITIAL_LAUNCH_CHECKLIST } from '../../data/squadData';
import { INITIAL_TRADE_PRESETS } from '../../data/tradeData';
import { isCompleteBuildState } from '../../engine/buildStateGuard';
import { importUniversalBuildCode } from '../../engine/pob2XmlCodec';
import { loadFullPob2Bundle, type LoadedPob2Bundle } from '../../services/pob2DataLoader';
import { writeClipboard } from '../../services/nativeBridge';
import { setSavedServerUrl, squadApi } from '../../services/squadApi';
import { CHEAT_NOTE_MAX } from '../../types/cheatsheet';
import type { Pob2BuildState, SavedBuildEntry } from '../../types/pob2';
import type {
  CampaignRewardStep,
  PublicShareRecord,
  SavedRegexSlot,
  SquadDatasetRecord,
  SquadRoomInfo,
  SquadSharedItem,
  SquadUser,
  ViewId,
} from '../../types/poe2';
import {
  createCleanCampaignSteps,
  createCleanCommanders,
  INITIAL_SAVED_REGEX_SLOTS,
  SHARED_CHEAT_NOTE_MAX,
  TOKEN_KEY,
  type DatasetPayload,
  type PushToastFn,
} from './storePersistence';

export const PRE_LOGIN_BACKUP_KEY = 'wl.preLoginBackup.v1';
export const ACTIVE_DATASET_ID_KEY = 'wl.activeDatasetId.v1';

export interface PreLoginBackupMeta {
  savedAt: string;
  buildName: string;
  savedBuildCount: number;
  mapRunCount: number;
}

const VALID_REGEX_MODES: ReadonlyArray<SavedRegexSlot['mode']> = ['waystone', 'vendor', 'tablet', 'relic', 'stash'];
const PUBLIC_SHARE_ID_RE = /^[A-Za-z0-9_-]{4,32}$/;
const DEFAULT_REGEX_SLOTS_JSON = JSON.stringify(INITIAL_SAVED_REGEX_SLOTS);
const DEFAULT_LAUNCH_CHECKLIST_JSON = JSON.stringify(INITIAL_LAUNCH_CHECKLIST);
const LEGACY_STARTUP_POB2_JSON = JSON.stringify(createAppStartupPob2State());
const FRESH_STARTUP_POB2_JSON = JSON.stringify(createFreshAppStartupPob2State());

function normalizeRegexMode(raw: unknown): SavedRegexSlot['mode'] {
  return typeof raw === 'string' && (VALID_REGEX_MODES as readonly string[]).includes(raw)
    ? (raw as SavedRegexSlot['mode'])
    : 'waystone';
}

function extractRegexSlotFields(payload: Record<string, unknown>): Partial<SavedRegexSlot> {
  return {
    ...(Array.isArray(payload.selectedIds)
      ? { selectedIds: payload.selectedIds.filter((v): v is string => typeof v === 'string') }
      : {}),
    ...(typeof payload.minPackSize === 'number' && Number.isFinite(payload.minPackSize)
      ? { minPackSize: payload.minPackSize }
      : {}),
    ...(typeof payload.minRarity === 'number' && Number.isFinite(payload.minRarity)
      ? { minRarity: payload.minRarity }
      : {}),
    ...(typeof payload.minWaystoneDrop === 'number' && Number.isFinite(payload.minWaystoneDrop)
      ? { minWaystoneDrop: payload.minWaystoneDrop }
      : {}),
    ...(typeof payload.customInclude === 'string' ? { customInclude: payload.customInclude } : {}),
    ...(typeof payload.customExclude === 'string' ? { customExclude: payload.customExclude } : {}),
  };
}

function readPublicShareIdFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const pathMatch = /^\/b\/([A-Za-z0-9_-]{4,32})\/?$/.exec(window.location.pathname);
  if (pathMatch) return pathMatch[1];
  try {
    const param = new URLSearchParams(window.location.search).get('share')?.trim() ?? '';
    if (PUBLIC_SHARE_ID_RE.test(param)) return param;
  } catch {
    // Ignore malformed query string
  }
  return null;
}

function isPublicSharePath(): boolean {
  return readPublicShareIdFromLocation() !== null;
}

function readSavedActiveDatasetId(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(ACTIVE_DATASET_ID_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeSavedActiveDatasetId(id: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (id) window.localStorage.setItem(ACTIVE_DATASET_ID_KEY, id);
    else window.localStorage.removeItem(ACTIVE_DATASET_ID_KEY);
  } catch {
    // Ignore restricted storage
  }
}

interface PreLoginBackupRecord {
  savedAt: string;
  mapRunsOmitted?: boolean;
  payload: Partial<DatasetPayload>;
}

function readPreLoginBackup(): PreLoginBackupRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PRE_LOGIN_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: unknown; mapRunsOmitted?: unknown; payload?: unknown };
    if (!parsed || typeof parsed !== 'object' || !parsed.payload || typeof parsed.payload !== 'object') {
      return null;
    }
    return {
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      mapRunsOmitted: parsed.mapRunsOmitted === true,
      payload: parsed.payload as Partial<DatasetPayload>,
    };
  } catch {
    return null;
  }
}

function extractBackupMeta(record: PreLoginBackupRecord | null): PreLoginBackupMeta | null {
  if (!record) return null;
  return {
    savedAt: record.savedAt,
    buildName: record.payload.pob2State?.buildName || '저장된 빌드',
    savedBuildCount: Array.isArray(record.payload.savedBuilds) ? record.payload.savedBuilds.length : 0,
    mapRunCount: record.mapRunsOmitted ? 0 : Array.isArray(record.payload.mapRuns) ? record.payload.mapRuns.length : 0,
  };
}

function isStartupDefaultPob2(state: Pob2BuildState | undefined, startupDefaultJson?: string): boolean {
  if (!state) return true;
  const json = JSON.stringify(state);
  if (json === LEGACY_STARTUP_POB2_JSON || json === FRESH_STARTUP_POB2_JSON) return true;
  if (startupDefaultJson && json === startupDefaultJson) return true;
  return false;
}

function hasNonDefaultLocalData(payload: DatasetPayload, startupDefaultJson?: string): boolean {
  if ((payload.savedBuilds?.length ?? 0) > 0) return true;
  if (payload.deathLogs.length > 0 || payload.mapRuns.length > 0 || payload.campaignSessions.length > 0) return true;
  if (payload.ledger.length > 0 || payload.fortressGoldReserve > 0) return true;
  if (payload.campaignSteps.some((s) => s.completed || Boolean(s.userNote))) return true;
  if (payload.activeItemText.trim().length > 0) return true;
  if (payload.cheatNotes && Object.keys(payload.cheatNotes).length > 0) return true;
  if (Array.isArray(payload.cheatPins) && payload.cheatPins.length > 0) return true;
  if (Array.isArray(payload.priceAlerts) && payload.priceAlerts.length > 0) return true;
  if (Array.isArray(payload.mapRunPlanPresets) && payload.mapRunPlanPresets.length > 0) return true;
  if (Array.isArray(payload.commanders) && payload.commanders.some((c) => c.status !== 'idle' || c.startedAt !== undefined)) {
    return true;
  }
  if (Array.isArray(payload.savedRegexSlots) && JSON.stringify(payload.savedRegexSlots) !== DEFAULT_REGEX_SLOTS_JSON) {
    return true;
  }
  if (
    Array.isArray(payload.launchChecklist) &&
    JSON.stringify(payload.launchChecklist) !== DEFAULT_LAUNCH_CHECKLIST_JSON
  ) {
    return true;
  }
  if (payload.pob2State && !isStartupDefaultPob2(payload.pob2State, startupDefaultJson)) {
    return true;
  }
  return false;
}

function collectLocalBuildsToMerge(localPayload: DatasetPayload, startupDefaultJson?: string): SavedBuildEntry[] {
  const existingSaved = Array.isArray(localPayload.savedBuilds) ? localPayload.savedBuilds : [];
  const state = localPayload.pob2State;
  if (!state || isStartupDefaultPob2(state, startupDefaultJson)) {
    return existingSaved;
  }
  const activeJson = JSON.stringify(state);
  if (existingSaved.some((entry) => JSON.stringify(entry.state) === activeJson)) {
    return existingSaved;
  }
  const synthetic: SavedBuildEntry = {
    id: `local-active-${crypto.randomUUID()}`,
    nameKo: `${state.buildName || '편집 중이던 빌드'} (로그인 전 백업)`,
    tags: ['로그인 전 자동 백업'],
    updatedAt: Date.now(),
    state: structuredClone(state),
  };
  return [synthetic, ...existingSaved];
}

function wouldRemoteOverwriteLocal(localBefore: DatasetPayload, remotePayload: Partial<DatasetPayload>): boolean {
  for (const key of Object.keys(remotePayload) as Array<keyof DatasetPayload>) {
    if (remotePayload[key] === undefined) continue;
    if (JSON.stringify(localBefore[key]) !== JSON.stringify(remotePayload[key])) {
      return true;
    }
  }
  return false;
}

export function createEmptyDatasetPayload(): Partial<DatasetPayload> {
  return {
    commanders: createCleanCommanders(),
    ledger: [],
    fortressGoldReserve: 0,
    campaignSteps: createCleanCampaignSteps(),
    campaignSessions: [],
    mapRuns: [],
    mapRunPlan: { id: 'next-run', name: '다음 회차', costs: [], strategyTags: [], note: '', updatedAt: '' },
    mapRunPlanPresets: [],
    deathLogs: [],
    tradePresets: structuredClone(INITIAL_TRADE_PRESETS),
    activeItemText: '',
    markedModId: null,
    officialBuildGuide: structuredClone(INITIAL_OFFICIAL_BUILD_GUIDE),
    savedRegexSlots: structuredClone(INITIAL_SAVED_REGEX_SLOTS),
    launchChecklist: structuredClone(INITIAL_LAUNCH_CHECKLIST),
    priceAlerts: [],
    pob2State: createFreshAppStartupPob2State(),
    savedBuilds: [],
    activeSavedBuildId: '',
    cheatNotes: {},
    cheatPins: [],
    buildProfile: [],
  };
}

export interface UseSquadSliceParams {
  serverUrl: string;
  setServerUrlState: React.Dispatch<React.SetStateAction<string>>;
  snapshotPayload: () => DatasetPayload;
  getRealSnapshotPayload: () => DatasetPayload;
  applyDatasetPayload: (
    p: Partial<DatasetPayload>,
    options?: { resetEmpty?: boolean; skipHydrationSuppress?: boolean; isLocalRestore?: boolean },
  ) => void;
  hydratingRef: React.MutableRefObject<boolean>;
  isDemoDataActive: boolean;
  isDemoDataActiveRef: React.MutableRefObject<boolean>;
  currentZone: string;
  characterLevel: number;
  pob2State: Pob2BuildState;
  pob2Bundle: LoadedPob2Bundle | null;
  startupDefaultJsonRef?: React.MutableRefObject<string>;
  createBlankBuildInVault: (nameKo?: string, imported?: Pob2BuildState) => string | null;
  loadExternalBuildIntoWorkspace: (
    importedState: Pob2BuildState,
    backupTag?: string,
  ) => { savedSlotName: string | null; backupSlotName: string | null; skippedAtCap: boolean };
  exitDemoMode: () => void;
  cheatNotes: Record<string, string>;
  setCampaignSteps: React.Dispatch<React.SetStateAction<CampaignRewardStep[]>>;
  setSavedRegexSlots: React.Dispatch<React.SetStateAction<SavedRegexSlot[]>>;
  setAllocatedNodes: React.Dispatch<React.SetStateAction<string[]>>;
  setBuildCalc: React.Dispatch<React.SetStateAction<BuildCalculatorState>>;
  setOfficialBuildGuide: React.Dispatch<React.SetStateAction<OfficialBuildGuide>>;
  setCheatNotes: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setActiveView: (view: ViewId) => void;
  setBuildSubTab: React.Dispatch<
    React.SetStateAction<
      'vault' | 'tree' | 'simulator' | 'skills' | 'gear' | 'config' | 'calcs' | 'trade' | 'guide' | 'compare' | 'history'
    >
  >;
  pushToast: PushToastFn;
}

export function useSquadSlice({
  serverUrl,
  setServerUrlState,
  snapshotPayload,
  getRealSnapshotPayload,
  applyDatasetPayload,
  hydratingRef,
  isDemoDataActive,
  isDemoDataActiveRef,
  currentZone,
  characterLevel,
  pob2State,
  pob2Bundle,
  startupDefaultJsonRef,
  createBlankBuildInVault,
  loadExternalBuildIntoWorkspace,
  exitDemoMode,
  cheatNotes,
  setCampaignSteps,
  setSavedRegexSlots,
  setAllocatedNodes,
  setBuildCalc,
  setOfficialBuildGuide,
  setCheatNotes,
  setActiveView,
  setBuildSubTab,
  pushToast,
}: UseSquadSliceParams) {
  const [squadToken, setSquadToken] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      return window.localStorage.getItem(TOKEN_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [squadUser, setSquadUser] = useState<SquadUser | null>(null);
  const [datasets, setDatasets] = useState<SquadDatasetRecord[]>([]);
  const datasetsRef = useRef<SquadDatasetRecord[]>(datasets);
  datasetsRef.current = datasets;
  const [activeDatasetId, setActiveDatasetIdState] = useState<string>('');
  const activeDatasetIdRef = useRef<string>('');
  const setActiveDatasetId = useCallback((id: string) => {
    activeDatasetIdRef.current = id;
    setActiveDatasetIdState(id);
    writeSavedActiveDatasetId(id);
  }, []);
  const [syncStatus, setSyncStatus] = useState<'offline' | 'syncing' | 'saved' | 'error'>('offline');
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [squadRoom, setSquadRoom] = useState<SquadRoomInfo | null>(null);
  const [squadMembers, setSquadMembers] = useState<SquadUser[]>([]);
  const [sharedItems, setSharedItems] = useState<SquadSharedItem[]>([]);
  const [activePublicShare, setActivePublicShare] = useState<PublicShareRecord | null>(null);
  const [preLoginBackupMeta, setPreLoginBackupMeta] = useState<PreLoginBackupMeta | null>(() =>
    extractBackupMeta(readPreLoginBackup()),
  );
  const publicShareLoadedRef = useRef<string | null>(null);
  const lastLoadedSessionRef = useRef<string>('');
  const syncSessionGenRef = useRef<number>(0);
  const syncHaltedRef = useRef<boolean>(false);

  const getRealSnapshotPayloadRef = useRef(getRealSnapshotPayload);
  getRealSnapshotPayloadRef.current = getRealSnapshotPayload;
  const pob2BundleRef = useRef(pob2Bundle);
  pob2BundleRef.current = pob2Bundle;
  const loadExternalBuildIntoWorkspaceRef = useRef(loadExternalBuildIntoWorkspace);
  loadExternalBuildIntoWorkspaceRef.current = loadExternalBuildIntoWorkspace;
  const exitDemoModeRef = useRef(exitDemoMode);
  exitDemoModeRef.current = exitDemoMode;
  const setActiveViewRef = useRef(setActiveView);
  setActiveViewRef.current = setActiveView;
  const setBuildSubTabRef = useRef(setBuildSubTab);
  setBuildSubTabRef.current = setBuildSubTab;
  const setSavedRegexSlotsRef = useRef(setSavedRegexSlots);
  setSavedRegexSlotsRef.current = setSavedRegexSlots;
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;

  const savePreLoginBackup = useCallback(
    (payload: DatasetPayload): boolean => {
      if (!hasNonDefaultLocalData(payload, startupDefaultJsonRef?.current)) return true;
      const savedAt = new Date().toISOString();
      const record: PreLoginBackupRecord = { savedAt, payload };
      try {
        window.localStorage.setItem(PRE_LOGIN_BACKUP_KEY, JSON.stringify(record));
        setPreLoginBackupMeta(extractBackupMeta(record));
        return true;
      } catch {
        // Retry without heavy map run logs so builds/filters still fit inside localStorage quota.
        // Omit mapRuns entirely (with mapRunsOmitted: true) so restoring never wipes real IndexedDB map_runs.
        try {
          const { mapRuns: _omittedMapRuns, ...compactPayload } = payload;
          const compactRecord: PreLoginBackupRecord = { savedAt, mapRunsOmitted: true, payload: compactPayload };
          window.localStorage.setItem(PRE_LOGIN_BACKUP_KEY, JSON.stringify(compactRecord));
          setPreLoginBackupMeta(extractBackupMeta(compactRecord));
          pushToastRef.current(
            'gold',
            '로그인 전 빌드 백업 저장(지도 기록 제외)',
            '브라우저 저장 공간 제한으로 지도 파밍 기록을 제외한 빌드·필터 백업을 저장했습니다.',
          );
          return true;
        } catch {
          pushToastRef.current(
            'crimson',
            '로그인 전 로컬 백업 저장 실패',
            '브라우저 저장 공간이 부족해 기존 로컬 작업을 백업하지 못했습니다. 데이터 보호를 위해 서버 덮어쓰기와 자동 동기화를 일시 중지했습니다.',
          );
          return false;
        }
      }
    },
    [startupDefaultJsonRef],
  );

  const restorePreLoginBackup = useCallback((): boolean => {
    const record = readPreLoginBackup();
    if (!record) {
      setPreLoginBackupMeta(null);
      pushToast('gold', '복원할 로컬 백업이 없습니다', '저장된 로그인 전 로컬 백업을 찾지 못했습니다.');
      return false;
    }
    const payloadToApply: Partial<DatasetPayload> = record.mapRunsOmitted
      ? (() => {
          const { mapRuns: _ignored, ...rest } = record.payload;
          return rest;
        })()
      : record.payload;
    applyDatasetPayload(payloadToApply, { skipHydrationSuppress: true, isLocalRestore: true });
    pushToast(
      'jade',
      '로그인 전 로컬 백업 복원 완료',
      `${record.payload.pob2State?.buildName || '로컬 작업'} 및 보관함 ${record.payload.savedBuilds?.length ?? 0}개를 복원했습니다.${record.mapRunsOmitted ? ' (기존 지도 파밍 기록은 유지됩니다.)' : ''}`,
    );
    return true;
  }, [applyDatasetPayload, pushToast]);

  const clearPreLoginBackup = useCallback(() => {
    try {
      window.localStorage.removeItem(PRE_LOGIN_BACKUP_KEY);
    } catch {
      // Ignore storage errors
    }
    setPreLoginBackupMeta(null);
    pushToast('gold', '로컬 백업 삭제 완료', '저장되어 있던 로그인 전 백업을 정리했습니다.');
  }, [pushToast]);

  // Debounced cloud dataset sync when signed in to a squad server.
  useEffect(() => {
    if (
      !squadToken ||
      !activeDatasetId ||
      !squadUser ||
      hydratingRef.current ||
      syncHaltedRef.current ||
      isDemoDataActive ||
      isDemoDataActiveRef.current
    ) {
      return;
    }
    const sessionGen = syncSessionGenRef.current;
    const targetDatasetId = activeDatasetId;
    setSyncStatus('syncing');
    const timer = window.setTimeout(() => {
      if (
        syncSessionGenRef.current !== sessionGen ||
        syncHaltedRef.current ||
        isDemoDataActiveRef.current ||
        activeDatasetIdRef.current !== targetDatasetId
      ) {
        return;
      }
      void (async () => {
        try {
          const payload = snapshotPayload();
          const serialized = payload as unknown as Record<string, unknown>;
          await squadApi.saveDataset(serverUrl, squadToken, targetDatasetId, {
            starterBuild: pob2State.buildName,
            payload: serialized,
          });
          if (syncSessionGenRef.current !== sessionGen) return;
          setDatasets((prev) =>
            prev.map((d) =>
              d.id === targetDatasetId
                ? { ...d, starterBuild: pob2State.buildName, payload: serialized, updatedAt: new Date().toISOString() }
                : d,
            ),
          );
          if (activeDatasetIdRef.current === targetDatasetId) {
            setSyncStatus('saved');
          }
        } catch {
          if (syncSessionGenRef.current !== sessionGen) return;
          if (activeDatasetIdRef.current === targetDatasetId) {
            setSyncStatus('error');
          }
        }
      })();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [
    squadToken,
    activeDatasetId,
    squadUser,
    serverUrl,
    snapshotPayload,
    pob2State.buildName,
    hydratingRef,
    isDemoDataActive,
    isDemoDataActiveRef,
  ]);

  const fetchSquadSession = useCallback(
    async (
      url: string,
      token: string,
      options?: {
        reloadDataset?: boolean;
        localBuildsToMerge?: SavedBuildEntry[];
        localBeforeSnapshot?: DatasetPayload;
      },
    ): Promise<{ mergedLocalBuildCount: number; truncatedLocalBuildCount: number; abortedByBackupFailure?: boolean }> => {
      const reloadDataset = options?.reloadDataset ?? true;
      const sessionGen = syncSessionGenRef.current;
      const [meRes, dsRes, memRes, shRes] = await Promise.all([
        squadApi.me(url, token),
        squadApi.listDatasets(url, token),
        squadApi.listMembers(url, token),
        squadApi.listShared(url, token),
      ]);
      if (syncSessionGenRef.current !== sessionGen) {
        return { mergedLocalBuildCount: 0, truncatedLocalBuildCount: 0 };
      }
      setSquadUser(meRes.user);
      setSquadRoom(memRes.squad ?? meRes.squad ?? null);
      setDatasets(dsRes.datasets);
      setSquadMembers(memRes.members);
      setSharedItems(shRes.items);
      let mergedLocalBuildCount = 0;
      let truncatedLocalBuildCount = 0;
      if (reloadDataset && dsRes.datasets.length > 0) {
        const preferredId = activeDatasetIdRef.current || readSavedActiveDatasetId();
        const target = (preferredId ? dsRes.datasets.find((d) => d.id === preferredId) : undefined) ?? dsRes.datasets[0];
        if (target.payload && Object.keys(target.payload).length > 0) {
          const remotePayload = target.payload as Partial<DatasetPayload>;
          const localBefore = options?.localBeforeSnapshot ?? getRealSnapshotPayloadRef.current();
          if (wouldRemoteOverwriteLocal(localBefore, remotePayload)) {
            const backedUp = savePreLoginBackup(localBefore);
            if (!backedUp) {
              // Halt auto-sync and leave activeDatasetId empty so local state never overwrites the cloud dataset.
              syncHaltedRef.current = true;
              setActiveDatasetId('');
              setSyncStatus('error');
              return { mergedLocalBuildCount: 0, truncatedLocalBuildCount: 0, abortedByBackupFailure: true };
            }
          }
          syncHaltedRef.current = false;
          setActiveDatasetId(target.id);
          const localBuilds = options?.localBuildsToMerge ?? [];
          if (localBuilds.length > 0) {
            const remoteBuilds = Array.isArray(remotePayload.savedBuilds) ? remotePayload.savedBuilds : [];
            const remoteIds = new Set(remoteBuilds.map((entry) => entry.id));
            const remoteStateJsons = new Set<string>(remoteBuilds.map((entry) => JSON.stringify(entry.state)));
            if (remotePayload.pob2State) {
              remoteStateJsons.add(JSON.stringify(remotePayload.pob2State));
            }
            const uniqueLocal = localBuilds.filter((entry) => {
              if (remoteIds.has(entry.id)) return false;
              if (entry.id.startsWith('local-active-') && remoteStateJsons.has(JSON.stringify(entry.state))) {
                return false;
              }
              return true;
            });
            const mergedBuilds = [...remoteBuilds, ...uniqueLocal].slice(0, 50);
            const retainedIds = new Set(mergedBuilds.map((entry) => entry.id));
            const retainedLocalCount = uniqueLocal.filter((entry) => retainedIds.has(entry.id)).length;
            truncatedLocalBuildCount = uniqueLocal.length - retainedLocalCount;
            if (retainedLocalCount > 0) {
              mergedLocalBuildCount = retainedLocalCount;
              const mergedPayload: Partial<DatasetPayload> = {
                ...remotePayload,
                savedBuilds: mergedBuilds,
              };
              const serializedMerged = {
                ...target.payload,
                savedBuilds: mergedBuilds,
              } as Record<string, unknown>;
              let persisted = false;
              try {
                await squadApi.saveDataset(url, token, target.id, {
                  starterBuild: target.starterBuild,
                  payload: serializedMerged,
                });
                if (syncSessionGenRef.current !== sessionGen) {
                  return { mergedLocalBuildCount: 0, truncatedLocalBuildCount: 0 };
                }
                persisted = true;
                setDatasets((prev) =>
                  prev.map((d) =>
                    d.id === target.id
                      ? { ...d, payload: serializedMerged, updatedAt: new Date().toISOString() }
                      : d,
                  ),
                );
              } catch {
                if (syncSessionGenRef.current !== sessionGen) {
                  return { mergedLocalBuildCount: 0, truncatedLocalBuildCount: 0 };
                }
                persisted = false;
              }
              if (syncSessionGenRef.current !== sessionGen) {
                return { mergedLocalBuildCount: 0, truncatedLocalBuildCount: 0 };
              }
              applyDatasetPayload(mergedPayload, { skipHydrationSuppress: !persisted });
              setSyncStatus(persisted ? 'saved' : 'error');
              return { mergedLocalBuildCount, truncatedLocalBuildCount };
            }
            applyDatasetPayload(remotePayload);
          } else {
            applyDatasetPayload(remotePayload);
          }
        } else {
          syncHaltedRef.current = false;
          setActiveDatasetId(target.id);
        }
      } else {
        syncHaltedRef.current = false;
      }
      setSyncStatus('saved');
      return { mergedLocalBuildCount, truncatedLocalBuildCount };
    },
    [applyDatasetPayload, savePreLoginBackup, setActiveDatasetId],
  );

  const refreshSquadData = useCallback(async (): Promise<boolean> => {
    if (!squadToken) return false;
    try {
      syncHaltedRef.current = false;
      const localBefore = getRealSnapshotPayload();
      const { mergedLocalBuildCount, truncatedLocalBuildCount, abortedByBackupFailure } = await fetchSquadSession(
        serverUrl,
        squadToken,
        {
          reloadDataset: !isPublicSharePath(),
          localBuildsToMerge: collectLocalBuildsToMerge(localBefore, startupDefaultJsonRef?.current),
          localBeforeSnapshot: localBefore,
        },
      );
      if (abortedByBackupFailure) return false;
      if (truncatedLocalBuildCount > 0) {
        pushToast(
          'gold',
          '파티 서버 다시 연결 완료 · 일부 로컬 빌드 제외됨',
          mergedLocalBuildCount > 0
            ? `오프라인 로컬 빌드 ${mergedLocalBuildCount}개를 병합했으나, 보관함 50개 제한으로 ${truncatedLocalBuildCount}개는 제외되었습니다. 로그인 전 로컬 백업에서 복원할 수 있습니다.`
            : `서버 보관함이 50개로 가득 차 오프라인 로컬 빌드 ${truncatedLocalBuildCount}개를 병합하지 못했습니다. 로그인 전 로컬 백업에서 복원할 수 있습니다.`,
        );
      } else {
        pushToast(
          'jade',
          '파티 서버 다시 연결 완료',
          mergedLocalBuildCount > 0
            ? `${serverUrl} 동기화가 복구되었고, 오프라인 로컬 빌드 ${mergedLocalBuildCount}개를 함께 보존했습니다.`
            : `${serverUrl} 동기화가 복구되었습니다.`,
        );
      }
      return true;
    } catch (err) {
      setSyncStatus('offline');
      pushToast(
        'crimson',
        '파티 서버 연결 실패',
        err instanceof Error ? err.message : `${serverUrl} 서버에 연결하지 못했습니다.`,
      );
      return false;
    }
  }, [fetchSquadSession, getRealSnapshotPayload, serverUrl, squadToken, startupDefaultJsonRef, pushToast]);

  useEffect(() => {
    if (!squadToken) {
      lastLoadedSessionRef.current = '';
      return;
    }
    const sessionKey = `${serverUrl}|${squadToken}`;
    if (lastLoadedSessionRef.current === sessionKey) return;
    lastLoadedSessionRef.current = sessionKey;
    const localBefore = getRealSnapshotPayloadRef.current();
    void fetchSquadSession(serverUrl, squadToken, {
      reloadDataset: !isPublicSharePath(),
      localBuildsToMerge: collectLocalBuildsToMerge(localBefore, startupDefaultJsonRef?.current),
      localBeforeSnapshot: localBefore,
    })
      .then(({ mergedLocalBuildCount, truncatedLocalBuildCount }) => {
        if (truncatedLocalBuildCount > 0) {
          pushToastRef.current(
            'gold',
            '서버 프로필 동기화 · 일부 로컬 빌드 제외됨',
            mergedLocalBuildCount > 0
              ? `오프라인 로컬 빌드 ${mergedLocalBuildCount}개를 병합했으나, 보관함 50개 제한으로 ${truncatedLocalBuildCount}개는 제외되었습니다. 로그인 전 로컬 백업에서 복원할 수 있습니다.`
              : `서버 보관함이 50개로 가득 차 오프라인 로컬 빌드 ${truncatedLocalBuildCount}개를 병합하지 못했습니다. 로그인 전 로컬 백업에서 복원할 수 있습니다.`,
          );
        } else if (mergedLocalBuildCount > 0) {
          pushToastRef.current(
            'jade',
            '오프라인 로컬 빌드 보존 완료',
            `서버 프로필을 불러왔고, 오프라인 로컬 빌드 ${mergedLocalBuildCount}개를 보관함에 함께 보존했습니다.`,
          );
        }
      })
      .catch(() => {
        if (lastLoadedSessionRef.current === sessionKey) {
          lastLoadedSessionRef.current = '';
        }
        setSyncStatus('offline');
      });
  }, [squadToken, serverUrl, fetchSquadSession, startupDefaultJsonRef]);

  // Auto-open a public short share link (`/b/<id>` or `?share=<id>`) when accessed directly in a web browser.
  const hasPob2Bundle = Boolean(pob2Bundle);
  useEffect(() => {
    if (typeof window === 'undefined' || !hasPob2Bundle) return;
    const shareId = readPublicShareIdFromLocation();
    if (!shareId || publicShareLoadedRef.current === shareId) return;
    publicShareLoadedRef.current = shareId;
    const origin = window.location.origin;
    let cancelled = false;
    let completed = false;
    void (async () => {
      try {
        const res = await squadApi.getPublicShare(origin, shareId);
        if (cancelled) return;
        if (!res.share) {
          completed = true;
          return;
        }
        const share = res.share;
        const rawCode =
          typeof share.payload?.code === 'string'
            ? share.payload.code
            : typeof share.payload?.pob2Code === 'string'
              ? share.payload.pob2Code
              : '';
        if (share.kind === 'build') {
          if (!rawCode.trim()) {
            completed = true;
            pushToastRef.current('crimson', '공유 빌드 불러오기 실패', '공유 링크에 빌드 코드가 포함되어 있지 않습니다.');
            return;
          }
          let decodeBundle = pob2BundleRef.current;
          const wantsRelease10 =
            share.payload?.treeVersion === '1_0' || share.payload?.patchMode === '1.0';
          if (wantsRelease10 && decodeBundle?.tree.version !== '1_0') {
            decodeBundle = await loadFullPob2Bundle('1_0').catch(() => decodeBundle);
            if (cancelled) return;
          }
          const imported = await importUniversalBuildCode(rawCode.trim(), decodeBundle, loadFullPob2Bundle).catch(
            () => null,
          );
          if (cancelled) return;
          completed = true;
          if (!imported) {
            pushToastRef.current('crimson', '공유 빌드 불러오기 실패', '공유 링크의 빌드 코드를 해석하지 못했습니다.');
            return;
          }
          if (isDemoDataActiveRef.current) {
            exitDemoModeRef.current();
          }
          const previewState: Pob2BuildState = {
            ...imported.state,
            buildName: share.title?.trim() || imported.state.buildName,
          };
          const preserved = loadExternalBuildIntoWorkspaceRef.current(previewState, '공유 링크 열람 전 백업');
          if (preserved.skippedAtCap) return;
          setActivePublicShare(share);
          setActiveViewRef.current('build');
          setBuildSubTabRef.current('tree');
          const backupNote = preserved.savedSlotName
            ? ` 기존 "${preserved.savedSlotName}" 변경 사항은 자동 저장했습니다.`
            : preserved.backupSlotName
              ? ` 기존 작업은 "${preserved.backupSlotName}"에 백업했습니다.`
              : '';
          pushToastRef.current(
            'jade',
            `공유 빌드 불러오기 · ${share.title}`,
            `${share.authorName}님의 빌드를 열람 중입니다. 상단 [내 보관함에 저장]을 누르면 내 보관함에 저장됩니다.${backupNote}`,
          );
        } else if (share.kind === 'regex' && typeof share.payload?.regex === 'string') {
          completed = true;
          setActivePublicShare(share);
          const regexStr = share.payload.regex;
          const modeVal = normalizeRegexMode(share.payload.mode);
          const langVal = share.payload.clientLang === 'en' ? 'en' : 'ko';
          const extraFields = extractRegexSlotFields(share.payload);
          setSavedRegexSlotsRef.current((prev) => {
            if (prev.some((s) => s.regex === regexStr)) return prev;
            return [
              { id: `rx-pub-${share.id}`, nameKo: share.title, mode: modeVal, clientLang: langVal, regex: regexStr, ...extraFields },
              ...prev,
            ];
          });
          setActiveViewRef.current('regex');
          pushToastRef.current('jade', `공유 정규식 불러오기 · ${share.title}`, '개인 퀵슬롯 맨 위에 추가했습니다.');
        } else {
          completed = true;
          setActivePublicShare(share);
        }
      } catch {
        if (!cancelled) {
          completed = true;
          pushToastRef.current('crimson', '공유 링크 열기 실패', '존재하지 않거나 만료된 단축 링크입니다.');
        }
      }
    })();
    return () => {
      cancelled = true;
      if (!completed && publicShareLoadedRef.current === shareId) {
        publicShareLoadedRef.current = null;
      }
    };
  }, [hasPob2Bundle]);

  const setServerUrl = useCallback(
    (url: string) => {
      const clean = setSavedServerUrl(url);
      setServerUrlState(clean);
    },
    [setServerUrlState],
  );

  const loginSquad = useCallback(
    async (username: string, password: string, urlOverride?: string) => {
      const targetUrl = urlOverride ? urlOverride.trim().replace(/\/+$/, '') : serverUrl;
      const res = await squadApi.login(targetUrl, { username, password });
      const localBeforeLogin = getRealSnapshotPayload();
      const cleanUrl = urlOverride ? setSavedServerUrl(targetUrl) : targetUrl;
      if (urlOverride) setServerUrlState(cleanUrl);
      syncSessionGenRef.current += 1;
      syncHaltedRef.current = false;
      lastLoadedSessionRef.current = `${cleanUrl}|${res.token}`;
      const localBuildsToMerge = collectLocalBuildsToMerge(localBeforeLogin, startupDefaultJsonRef?.current);
      let sessionResult: {
        mergedLocalBuildCount: number;
        truncatedLocalBuildCount: number;
        abortedByBackupFailure?: boolean;
      };
      try {
        sessionResult = await fetchSquadSession(cleanUrl, res.token, {
          reloadDataset: true,
          localBuildsToMerge,
          localBeforeSnapshot: localBeforeLogin,
        });
      } catch (err) {
        lastLoadedSessionRef.current = '';
        try {
          window.localStorage.removeItem(TOKEN_KEY);
        } catch {
          // Ignore restricted storage
        }
        throw err;
      }
      try {
        window.localStorage.setItem(TOKEN_KEY, res.token);
      } catch {
        // Session token stays in memory if storage is blocked
      }
      setSquadToken(res.token);
      setAuthModalOpen(false);
      if (sessionResult.abortedByBackupFailure) {
        return;
      }
      const { mergedLocalBuildCount, truncatedLocalBuildCount } = sessionResult;
      if (truncatedLocalBuildCount > 0) {
        pushToast(
          'gold',
          `로그인 완료 · ${res.user.displayName} (일부 로컬 빌드 제외됨)`,
          mergedLocalBuildCount > 0
            ? `오프라인 로컬 빌드 ${mergedLocalBuildCount}개를 보관함에 병합했으나, 최대 50개 제한으로 ${truncatedLocalBuildCount}개는 제외되었습니다. 로그인 전 로컬 백업에서 복원할 수 있습니다.`
            : `서버 보관함이 최대 50개로 가득 차 오프라인 로컬 빌드 ${truncatedLocalBuildCount}개를 병합하지 못했습니다. 로그인 전 로컬 백업에서 복원할 수 있습니다.`,
        );
      } else {
        pushToast(
          'jade',
          `로그인 완료 · ${res.user.displayName}`,
          mergedLocalBuildCount > 0
            ? `서버 프로필을 불러왔고, 오프라인 로컬 빌드 ${mergedLocalBuildCount}개를 보관함에 함께 보존했습니다.`
            : '저장된 프로필을 서버에서 불러왔습니다.',
        );
      }
    },
    [serverUrl, getRealSnapshotPayload, setServerUrlState, startupDefaultJsonRef, fetchSquadSession, pushToast],
  );

  const registerSquad = useCallback(
    async (payload: {
      username: string;
      displayName: string;
      password: string;
      inviteCode: string;
      starterBuild: string;
      serverUrlOverride?: string;
    }) => {
      const targetUrl = payload.serverUrlOverride ? payload.serverUrlOverride.trim().replace(/\/+$/, '') : serverUrl;
      const res = await squadApi.register(targetUrl, payload);
      const realPayload = getRealSnapshotPayload();
      const cleanUrl = payload.serverUrlOverride ? setSavedServerUrl(targetUrl) : targetUrl;
      if (payload.serverUrlOverride) setServerUrlState(cleanUrl);
      syncSessionGenRef.current += 1;
      syncHaltedRef.current = false;
      lastLoadedSessionRef.current = `${cleanUrl}|${res.token}`;
      let sessionResult: {
        mergedLocalBuildCount: number;
        truncatedLocalBuildCount: number;
        abortedByBackupFailure?: boolean;
      };
      try {
        await squadApi.saveDataset(cleanUrl, res.token, res.defaultDatasetId, {
          name: '1호기 스타터',
          starterBuild: payload.starterBuild,
          payload: realPayload as unknown as Record<string, unknown>,
        });
        sessionResult = await fetchSquadSession(cleanUrl, res.token);
      } catch (err) {
        lastLoadedSessionRef.current = '';
        try {
          window.localStorage.removeItem(TOKEN_KEY);
        } catch {
          // Ignore restricted storage
        }
        throw err;
      }
      try {
        window.localStorage.setItem(TOKEN_KEY, res.token);
      } catch {
        // Session token stays in memory if storage is blocked
      }
      setSquadToken(res.token);
      setAuthModalOpen(false);
      if (sessionResult.abortedByBackupFailure) {
        return;
      }
      pushToast('jade', `계정 생성 완료 · ${res.user.displayName}`, '파티 서버에 내 프로필이 생성되었습니다.');
    },
    [serverUrl, getRealSnapshotPayload, setServerUrlState, fetchSquadSession, pushToast],
  );

  const logoutSquad = useCallback(async () => {
    syncSessionGenRef.current += 1;
    syncHaltedRef.current = false;
    if (squadToken) {
      await squadApi.logout(serverUrl, squadToken).catch(() => {});
    }
    try {
      window.localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Ignore restricted storage
    }
    lastLoadedSessionRef.current = '';
    setSquadToken('');
    setSquadUser(null);
    setSquadRoom(null);
    setSquadMembers([]);
    setSharedItems([]);
    setDatasets([]);
    setActiveDatasetId('');
    setSyncStatus('offline');
    pushToast('gold', '로그아웃 완료', '로컬 오프라인 모드로 전환되었습니다.');
  }, [serverUrl, setActiveDatasetId, squadToken, pushToast]);

  const createSquadRoom = useCallback(
    async (name: string, maxMembers?: number, customInviteCode?: string) => {
      if (!squadToken) {
        setAuthModalOpen(true);
        pushToast('gold', '로그인 필요', '새 파티 방을 만들려면 먼저 동기화 서버에 로그인해 주세요.');
        return null;
      }
      const res = await squadApi.createSquadRoom(serverUrl, squadToken, {
        name,
        maxMembers,
        inviteCode: customInviteCode,
      });
      await fetchSquadSession(serverUrl, squadToken, { reloadDataset: false });
      await writeClipboard(res.squad.inviteCode).catch(() => false);
      pushToast(
        'jade',
        `파티 방 생성 완료 · ${res.squad.name}`,
        `새 초대코드(${res.squad.inviteCode})가 클립보드에 복사되었습니다.`,
      );
      return res.squad;
    },
    [squadToken, serverUrl, fetchSquadSession, pushToast],
  );

  const syncSquadProgressFromClient = useCallback(async () => {
    if (!squadToken || !squadUser) {
      setAuthModalOpen(true);
      pushToast('gold', '로그인 필요', '파티원에게 진행 상황을 동기화하려면 먼저 서버에 로그인하세요.');
      return null;
    }
    const zoneLower = currentZone.trim().toLowerCase();
    const matchedStep = INITIAL_CAMPAIGN_STEPS.find(
      (s) =>
        zoneLower &&
        (s.zoneKo.toLowerCase() === zoneLower ||
          s.zoneEn.toLowerCase() === zoneLower ||
          zoneLower.includes(s.zoneKo.toLowerCase()) ||
          zoneLower.includes(s.zoneEn.toLowerCase())),
    );
    const actMatch = currentZone.match(/(?:Act\s*|(\d)\s*막)(\d)?/i);
    const inferredAct =
      matchedStep?.act ??
      (actMatch ? Math.max(1, Math.min(6, Number(actMatch[1] || actMatch[2] || squadUser.currentAct))) : squadUser.currentAct);
    const nextLevel = Math.max(1, Math.min(100, Math.round(characterLevel || pob2State.level || squadUser.currentLevel)));
    const nextBuild = (pob2State.buildName || squadUser.starterBuild).slice(0, 60);
    const res = await squadApi.updateProfile(serverUrl, squadToken, {
      starterBuild: nextBuild,
      currentAct: inferredAct,
      currentLevel: nextLevel,
    });
    setSquadUser(res.user);
    setSquadMembers((prev) => prev.map((m) => (m.id === res.user.id ? res.user : m)));
    pushToast(
      'jade',
      '진행 현황 동기화 완료',
      `${res.user.currentAct}막 · ${res.user.currentLevel}Lv · ${currentZone}`,
    );
    return res.user;
  }, [squadToken, squadUser, currentZone, characterLevel, pob2State.level, pob2State.buildName, serverUrl, pushToast]);

  const joinSquadRoom = useCallback(
    async (inviteCodeInput: string) => {
      if (!squadToken) {
        setAuthModalOpen(true);
        pushToast('gold', '로그인 필요', '다른 파티 방에 합류하려면 먼저 동기화 서버에 로그인해 주세요.');
        return null;
      }
      const res = await squadApi.joinSquadRoom(serverUrl, squadToken, inviteCodeInput.trim());
      await fetchSquadSession(serverUrl, squadToken, { reloadDataset: false });
      pushToast('jade', `파티 합류 완료 · ${res.squad.name}`, `현재 파티원 ${res.squad.memberCount}명과 연결되었습니다.`);
      return res.squad;
    },
    [squadToken, serverUrl, fetchSquadSession, pushToast],
  );

  const createPublicShortLink = useCallback(
    async (
      kind: PublicShareRecord['kind'],
      title: string,
      subtitle: string,
      payload: Record<string, unknown>,
    ): Promise<string | null> => {
      const targetBase = serverUrl.replace(/\/+$/, '');
      try {
        const res = await squadApi.createPublicShare(
          targetBase,
          {
            kind,
            title,
            subtitle,
            authorName: squadUser?.displayName,
            payload,
          },
          squadToken || undefined,
        );
        const fullUrl = `${targetBase}${res.path}`;
        const copied = await writeClipboard(fullUrl);
        if (copied) pushToast('jade', '공개 링크 복사 완료', '링크를 가진 사람은 로그인 없이 볼 수 있습니다.');
        else {
          pushToast('gold', '링크 생성 완료 · 복사 실패', '표시된 링크를 직접 복사하세요. 새로 만들 필요가 없습니다.');
          window.dispatchEvent(new CustomEvent('wl:manual-copy', { detail: fullUrl }));
        }
        return fullUrl;
      } catch (err) {
        pushToast(
          'crimson',
          '단축 공유 링크 생성 실패',
          `${err instanceof Error ? err.message : '공유 서버에 연결할 수 없습니다.'} (연동된 서버: ${targetBase})`,
        );
        return null;
      }
    },
    [serverUrl, squadUser?.displayName, squadToken, pushToast],
  );

  const dismissPublicShare = useCallback(() => {
    setActivePublicShare(null);
  }, []);

  const flushOutgoingDataset = useCallback(async () => {
    if (
      !activeDatasetId ||
      !squadToken ||
      !squadUser ||
      hydratingRef.current ||
      syncHaltedRef.current ||
      isDemoDataActive ||
      isDemoDataActiveRef.current
    ) {
      return;
    }
    const outgoingId = activeDatasetId;
    const outgoingPayload = snapshotPayload() as unknown as Record<string, unknown>;
    const outgoingBuild = pob2State.buildName;
    const flushGen = syncSessionGenRef.current;
    setDatasets((prev) =>
      prev.map((d) =>
        d.id === outgoingId
          ? { ...d, starterBuild: outgoingBuild, payload: outgoingPayload, updatedAt: new Date().toISOString() }
          : d,
      ),
    );
    try {
      await squadApi.saveDataset(serverUrl, squadToken, outgoingId, {
        starterBuild: outgoingBuild,
        payload: outgoingPayload,
      });
    } catch {
      if (syncSessionGenRef.current === flushGen && activeDatasetIdRef.current === outgoingId) {
        setSyncStatus('error');
      }
    }
  }, [
    activeDatasetId,
    squadToken,
    squadUser,
    hydratingRef,
    isDemoDataActive,
    isDemoDataActiveRef,
    snapshotPayload,
    pob2State.buildName,
    serverUrl,
  ]);

  const switchDataset = useCallback(
    (dsId: string) => {
      const found = datasets.find((d) => d.id === dsId);
      if (!found || found.id === activeDatasetId) return;
      // Flush pending local edits for the outgoing dataset immediately so they are never lost.
      void flushOutgoingDataset();
      syncHaltedRef.current = false;
      setActiveDatasetId(found.id);
      const nextPayload = (found.payload ?? {}) as Partial<DatasetPayload>;
      applyDatasetPayload(nextPayload, { resetEmpty: Object.keys(nextPayload).length === 0 });
      pushToast('gold', `프로필 전환 · ${found.name}`, '저장된 개인 설정을 불러왔습니다.');
    },
    [datasets, activeDatasetId, flushOutgoingDataset, setActiveDatasetId, applyDatasetPayload, pushToast],
  );

  const createNewDataset = useCallback(
    async (name: string): Promise<boolean> => {
      const trimmed = name.trim();
      if (!trimmed) return false;
      if (isDemoDataActive || isDemoDataActiveRef.current) {
        pushToast(
          'gold',
          '예시 데이터 체험 중에는 새 프로필을 만들 수 없습니다',
          '상단 [예시 데이터 · 종료]를 눌러 원래 상태로 복원한 뒤 새 프로필을 만들어 주세요.',
        );
        return false;
      }
      if (!squadToken) {
        pushToast('gold', '로그인 필요', '프로필을 여러 개 저장하려면 먼저 파티 서버에 로그인하세요.');
        setAuthModalOpen(true);
        return false;
      }
      const gen = syncSessionGenRef.current;
      try {
        // Flush any pending debounced cloud save on the outgoing dataset before switching to the new one.
        await flushOutgoingDataset();
        if (syncSessionGenRef.current !== gen) return false;
        const res = await squadApi.createDataset(serverUrl, squadToken, {
          name: trimmed,
          starterBuild: pob2State.buildName,
          payload: getRealSnapshotPayload() as unknown as Record<string, unknown>,
        });
        if (syncSessionGenRef.current !== gen) return false;
        syncHaltedRef.current = false;
        setDatasets((prev) => [res.dataset, ...prev]);
        setActiveDatasetId(res.dataset.id);
        setSyncStatus('saved');
        pushToast('jade', `새 프로필 생성 · ${res.dataset.name}`, '현재 상태가 새 프로필로 저장되었습니다.');
        return true;
      } catch (err) {
        if (syncSessionGenRef.current !== gen) return false;
        pushToast(
          'crimson',
          '새 프로필 생성 실패',
          err instanceof Error ? err.message : '서버에 프로필을 저장하지 못했습니다. 연결을 확인해 주세요.',
        );
        return false;
      }
    },
    [
      squadToken,
      serverUrl,
      pob2State.buildName,
      getRealSnapshotPayload,
      flushOutgoingDataset,
      setActiveDatasetId,
      isDemoDataActive,
      isDemoDataActiveRef,
      pushToast,
    ],
  );

  const deleteDataset = useCallback(
    async (datasetId: string): Promise<boolean> => {
      if (!squadToken || !squadUser) {
        pushToast('gold', '로그인 필요', '프로필을 삭제하려면 먼저 파티 서버에 로그인해 주세요.');
        setAuthModalOpen(true);
        return false;
      }
      const currentList = datasetsRef.current;
      if (currentList.length <= 1) {
        pushToast('gold', '마지막 프로필은 삭제할 수 없습니다', '계정에는 최소 1개의 프로필이 유지되어야 합니다.');
        return false;
      }
      const target = currentList.find((d) => d.id === datasetId);
      if (!target) return false;
      const gen = syncSessionGenRef.current;
      try {
        await squadApi.deleteDataset(serverUrl, squadToken, datasetId);
        if (syncSessionGenRef.current !== gen) return false;
        const remaining = datasetsRef.current.filter((d) => d.id !== datasetId);
        setDatasets(remaining);
        syncHaltedRef.current = false;
        const wasActive = activeDatasetIdRef.current === datasetId;
        if (wasActive || !remaining.some((d) => d.id === activeDatasetIdRef.current)) {
          const fallback = remaining[0];
          if (fallback) {
            setActiveDatasetId(fallback.id);
            const nextPayload = (fallback.payload ?? {}) as Partial<DatasetPayload>;
            applyDatasetPayload(nextPayload, { resetEmpty: Object.keys(nextPayload).length === 0 });
            setSyncStatus('saved');
            pushToast('jade', `프로필 삭제 완료 · ${target.name}`, `${fallback.name} 프로필로 전환했습니다.`);
          } else {
            setActiveDatasetId('');
            pushToast('jade', `프로필 삭제 완료 · ${target.name}`, '클라우드 프로필을 삭제했습니다.');
          }
        } else {
          pushToast('jade', `프로필 삭제 완료 · ${target.name}`, '클라우드 프로필을 삭제했습니다.');
        }
        return true;
      } catch (err) {
        if (syncSessionGenRef.current !== gen) return false;
        pushToast(
          'crimson',
          '프로필 삭제 실패',
          err instanceof Error ? err.message : '서버에서 프로필을 삭제하지 못했습니다. 연결을 확인해 주세요.',
        );
        return false;
      }
    },
    [squadToken, squadUser, serverUrl, setActiveDatasetId, applyDatasetPayload, pushToast],
  );

  const publishSharedItem = useCallback(
    async (
      kind: SquadSharedItem['kind'],
      title: string,
      subtitle: string,
      payload: Record<string, unknown>,
    ): Promise<boolean> => {
      if (!squadToken || !squadUser) {
        const localItem: SquadSharedItem = {
          id: `sh-local-${Date.now()}`,
          authorId: 'local',
          authorName: '나 (로컬)',
          kind,
          title,
          subtitle,
          payload,
          createdAt: new Date().toISOString(),
        };
        setSharedItems((prev) => [localItem, ...prev]);
        pushToast(
          'gold',
          '세션 미리보기 보드에만 임시 등록됨',
          '비로그인 상태에서는 이 브라우저 세션에만 보이며 새로고침 시 사라집니다. 파티 서버에 로그인하면 파티원 전체와 영구 동기화됩니다.',
        );
        return true;
      }
      try {
        const res = await squadApi.publishShared(serverUrl, squadToken, { kind, title, subtitle, payload });
        setSharedItems((prev) => [res.item, ...prev]);
        pushToast('jade', '파티 공유 보드 등록 완료', `${title} 항목을 파티원들과 공유했습니다.`);
        return true;
      } catch (err) {
        pushToast(
          'crimson',
          '파티 공유 등록 실패',
          err instanceof Error ? err.message : '서버에 공유 항목을 등록하지 못했습니다. 잠시 후 다시 시도해 주세요.',
        );
        return false;
      }
    },
    [squadToken, squadUser, serverUrl, pushToast],
  );

  /** Returns false when the item was refused and nothing was applied. */
  const importSharedItem = useCallback(
    (item: SquadSharedItem): false | void => {
      if (item.kind === 'poi') {
        const act = (Number(item.payload.act) === 6 ? 6 : 5) as 5 | 6;
        const zoneKo = String(item.payload.zoneKo ?? item.title);
        const note = String(item.payload.note ?? item.subtitle);
        setCampaignSteps((prev) => [
          ...prev,
          {
            id: `poi-sh-${Date.now()}`,
            act,
            zoneEn: zoneKo,
            zoneKo,
            rewardType: 'conquest',
            rewardBadge: '파티 공유',
            titleKo: item.title,
            titleEn: item.title,
            detailKo: item.subtitle,
            detailEn: item.subtitle,
            completed: false,
            userNote: `${item.authorName} 공유: ${note}`,
          },
        ]);
        pushToast('jade', '파티 공략 메모 가져오기 완료', `${act}막 체크리스트에 추가했습니다.`);
      } else if (item.kind === 'regex') {
        const slot: SavedRegexSlot = {
          id: `slot-${Date.now()}`,
          nameKo: String(item.payload.nameKo ?? item.title),
          mode: normalizeRegexMode(item.payload.mode),
          clientLang: item.payload.clientLang === 'en' ? 'en' : 'ko',
          regex: String(item.payload.regex ?? ''),
          ...extractRegexSlotFields(item.payload),
        };
        if (slot.regex) {
          setSavedRegexSlots((prev) => [slot, ...prev]);
          pushToast('jade', '파티 상점·창고 검색어 저장', slot.nameKo);
        }
      } else if (item.kind === 'snapshot') {
        const sharedPob = item.payload.pob2State;
        if (isCompleteBuildState(sharedPob)) {
          if (!createBlankBuildInVault(sharedPob.buildName, sharedPob)) return false;
        } else if (Array.isArray(item.payload.allocatedNodes)) {
          setAllocatedNodes(item.payload.allocatedNodes as string[]);
          if (item.payload.buildCalc) {
            setBuildCalc(item.payload.buildCalc as BuildCalculatorState);
          }
        } else {
          pushToast('gold', '불러올 수 없는 스냅샷', '완전한 빌드 데이터가 필요합니다.');
          return false;
        }
        pushToast('jade', '파티원 빌드 스냅샷 불러오기 완료', item.title);
      } else if (item.kind === 'build' && item.payload.guide) {
        setOfficialBuildGuide(item.payload.guide as OfficialBuildGuide);
        pushToast('jade', '공식 .build 한글 가이드 적용 완료', item.title);
      } else if (item.kind === 'cheat') {
        const sheet = CHEAT_SHEETS.find((entry) => entry.id === item.payload.sheetId);
        const note = String(item.payload.note ?? '').trim();
        if (!sheet || !note) {
          pushToast('crimson', '치트시트 메모를 가져오지 못했습니다', '이 버전에 없는 콘텐츠이거나 메모가 비어 있습니다.');
          return false;
        }
        const line = `${item.authorName} 공유: ${note.slice(0, SHARED_CHEAT_NOTE_MAX)}`;
        const existing = cheatNotes[sheet.id] ?? '';
        if (`\n${existing}\n`.includes(`\n${line}\n`)) {
          pushToast('gold', '이미 가져온 메모입니다', `${sheet.nameKo} 메모에 같은 내용이 있습니다.`);
          return;
        }
        if (existing.length + line.length + 1 > CHEAT_NOTE_MAX) {
          pushToast('crimson', '치트시트 메모가 가득 찼습니다', `${sheet.nameKo} 메모를 정리한 뒤 다시 가져오세요.`);
          return false;
        }
        setCheatNotes((prev) => ({ ...prev, [sheet.id]: prev[sheet.id] ? `${prev[sheet.id]}\n${line}` : line }));
        pushToast('jade', '파티 치트시트 메모 가져오기 완료', `${sheet.nameKo} 메모에 추가했습니다.`);
      }
    },
    [
      createBlankBuildInVault,
      pushToast,
      cheatNotes,
      setCampaignSteps,
      setSavedRegexSlots,
      setAllocatedNodes,
      setBuildCalc,
      setOfficialBuildGuide,
      setCheatNotes,
    ],
  );

  const squadSession = useMemo(
    () => ({
      refreshSquadData,
      preLoginBackupMeta,
      restorePreLoginBackup,
      clearPreLoginBackup,
    }),
    [refreshSquadData, preLoginBackupMeta, restorePreLoginBackup, clearPreLoginBackup],
  );

  return {
    setServerUrl,
    squadUser,
    squadToken,
    hasSquadSession: squadToken !== '',
    syncSquadProgressFromClient,
    datasets,
    activeDatasetId,
    syncStatus,
    authModalOpen,
    setAuthModalOpen,
    loginSquad,
    registerSquad,
    logoutSquad,
    refreshSquadData,
    squadSession,
    squadRoom,
    createSquadRoom,
    joinSquadRoom,
    activePublicShare,
    dismissPublicShare,
    createPublicShortLink,
    switchDataset,
    createNewDataset,
    deleteDataset,
    squadMembers,
    setSquadMembers,
    sharedItems,
    setSharedItems,
    publishSharedItem,
    importSharedItem,
  };
}
