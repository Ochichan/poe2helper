import { useCallback, useEffect, useRef, useState } from 'react';
import {
  INITIAL_OFFICIAL_BUILD_GUIDE,
  type BuildCalculatorState,
  type OfficialBuildGuide,
} from '../../data/buildData';
import { INITIAL_CAMPAIGN_STEPS } from '../../data/campaignData';
import { CHEAT_SHEETS } from '../../data/cheatsheetData';
import { createAppStartupPob2State } from '../../data/pob2Defaults';
import { INITIAL_LAUNCH_CHECKLIST } from '../../data/squadData';
import { INITIAL_TRADE_PRESETS } from '../../data/tradeData';
import { isCompleteBuildState } from '../../engine/buildStateGuard';
import { importUniversalBuildCode } from '../../engine/pob2XmlCodec';
import type { LoadedPob2Bundle } from '../../services/pob2DataLoader';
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

const VALID_REGEX_MODES: ReadonlyArray<SavedRegexSlot['mode']> = ['waystone', 'vendor', 'tablet', 'relic', 'stash'];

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

function isPublicSharePath(): boolean {
  return typeof window !== 'undefined' && /^\/b\/([A-Za-z0-9_-]{4,32})\/?$/.test(window.location.pathname);
}

function hasNonDefaultLocalData(payload: DatasetPayload): boolean {
  if ((payload.savedBuilds?.length ?? 0) > 0) return true;
  if (payload.deathLogs.length > 0 || payload.mapRuns.length > 0 || payload.campaignSessions.length > 0) return true;
  if (payload.ledger.length > 0 || payload.fortressGoldReserve > 0) return true;
  if (payload.campaignSteps.some((s) => s.completed || Boolean(s.userNote))) return true;
  if (payload.activeItemText.trim().length > 0) return true;
  if (payload.cheatNotes && Object.keys(payload.cheatNotes).length > 0) return true;
  if (payload.pob2State && JSON.stringify(payload.pob2State) !== JSON.stringify(createAppStartupPob2State())) {
    return true;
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
    pob2State: createAppStartupPob2State(),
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
    options?: { resetEmpty?: boolean; skipHydrationSuppress?: boolean },
  ) => void;
  hydratingRef: React.MutableRefObject<boolean>;
  isDemoDataActive: boolean;
  isDemoDataActiveRef: React.MutableRefObject<boolean>;
  currentZone: string;
  characterLevel: number;
  pob2State: Pob2BuildState;
  pob2Bundle: LoadedPob2Bundle | null;
  createBlankBuildInVault: (nameKo?: string, imported?: Pob2BuildState) => string | null;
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
      'vault' | 'tree' | 'skills' | 'gear' | 'config' | 'calcs' | 'trade' | 'guide' | 'compare' | 'history'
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
  createBlankBuildInVault,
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
  const [activeDatasetId, setActiveDatasetId] = useState<string>('');
  const [syncStatus, setSyncStatus] = useState<'offline' | 'syncing' | 'saved' | 'error'>('offline');
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [squadRoom, setSquadRoom] = useState<SquadRoomInfo | null>(null);
  const [squadMembers, setSquadMembers] = useState<SquadUser[]>([]);
  const [sharedItems, setSharedItems] = useState<SquadSharedItem[]>([]);
  const [activePublicShare, setActivePublicShare] = useState<PublicShareRecord | null>(null);
  const publicShareLoadedRef = useRef<boolean>(false);
  const lastLoadedSessionRef = useRef<string>('');
  const syncSessionGenRef = useRef<number>(0);

  // Debounced cloud dataset sync when signed in to a squad server.
  useEffect(() => {
    if (
      !squadToken ||
      !activeDatasetId ||
      !squadUser ||
      hydratingRef.current ||
      isDemoDataActive ||
      isDemoDataActiveRef.current
    ) {
      return;
    }
    const sessionGen = syncSessionGenRef.current;
    setSyncStatus('syncing');
    const timer = window.setTimeout(() => {
      if (syncSessionGenRef.current !== sessionGen || isDemoDataActiveRef.current) return;
      void (async () => {
        try {
          const payload = snapshotPayload();
          const serialized = payload as unknown as Record<string, unknown>;
          await squadApi.saveDataset(serverUrl, squadToken, activeDatasetId, {
            starterBuild: pob2State.buildName,
            payload: serialized,
          });
          if (syncSessionGenRef.current !== sessionGen) return;
          setDatasets((prev) =>
            prev.map((d) =>
              d.id === activeDatasetId
                ? { ...d, starterBuild: pob2State.buildName, payload: serialized, updatedAt: new Date().toISOString() }
                : d,
            ),
          );
          setSyncStatus('saved');
        } catch {
          if (syncSessionGenRef.current !== sessionGen) return;
          setSyncStatus('error');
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
      options?: { reloadDataset?: boolean; localBuildsToMerge?: SavedBuildEntry[] },
    ): Promise<{ mergedLocalBuildCount: number }> => {
      const reloadDataset = options?.reloadDataset ?? true;
      const sessionGen = syncSessionGenRef.current;
      const [meRes, dsRes, memRes, shRes] = await Promise.all([
        squadApi.me(url, token),
        squadApi.listDatasets(url, token),
        squadApi.listMembers(url, token),
        squadApi.listShared(url, token),
      ]);
      if (syncSessionGenRef.current !== sessionGen) return { mergedLocalBuildCount: 0 };
      setSquadUser(meRes.user);
      setSquadRoom(memRes.squad ?? meRes.squad ?? null);
      setDatasets(dsRes.datasets);
      setSquadMembers(memRes.members);
      setSharedItems(shRes.items);
      let mergedLocalBuildCount = 0;
      if (reloadDataset && dsRes.datasets.length > 0) {
        const first = dsRes.datasets[0];
        setActiveDatasetId(first.id);
        if (first.payload && Object.keys(first.payload).length > 0) {
          const remotePayload = first.payload as Partial<DatasetPayload>;
          const localBuilds = options?.localBuildsToMerge ?? [];
          if (localBuilds.length > 0) {
            const remoteBuilds = Array.isArray(remotePayload.savedBuilds) ? remotePayload.savedBuilds : [];
            const remoteIds = new Set(remoteBuilds.map((entry) => entry.id));
            const uniqueLocal = localBuilds.filter((entry) => !remoteIds.has(entry.id));
            if (uniqueLocal.length > 0) {
              mergedLocalBuildCount = uniqueLocal.length;
              applyDatasetPayload({
                ...remotePayload,
                savedBuilds: [...remoteBuilds, ...uniqueLocal].slice(0, 50),
              });
            } else {
              applyDatasetPayload(remotePayload);
            }
          } else {
            applyDatasetPayload(remotePayload);
          }
        }
      }
      setSyncStatus('saved');
      return { mergedLocalBuildCount };
    },
    [applyDatasetPayload],
  );

  const refreshSquadData = useCallback(async (): Promise<boolean> => {
    if (!squadToken) return false;
    try {
      await fetchSquadSession(serverUrl, squadToken, { reloadDataset: !isPublicSharePath() });
      pushToast('jade', '파티 서버 다시 연결 완료', `${serverUrl} 동기화가 복구되었습니다.`);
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
  }, [fetchSquadSession, serverUrl, squadToken, pushToast]);

  useEffect(() => {
    if (!squadToken) {
      lastLoadedSessionRef.current = '';
      return;
    }
    const sessionKey = `${serverUrl}|${squadToken}`;
    if (lastLoadedSessionRef.current === sessionKey) return;
    lastLoadedSessionRef.current = sessionKey;
    void fetchSquadSession(serverUrl, squadToken, { reloadDataset: !isPublicSharePath() }).catch(() => {
      if (lastLoadedSessionRef.current === sessionKey) {
        lastLoadedSessionRef.current = '';
      }
      setSyncStatus('offline');
    });
  }, [squadToken, serverUrl, fetchSquadSession]);

  // Auto-open a public short share link (`/b/<id>`) when accessed directly in a web browser.
  useEffect(() => {
    if (publicShareLoadedRef.current || typeof window === 'undefined' || !pob2Bundle) return;
    const match = /^\/b\/([A-Za-z0-9_-]{4,32})\/?$/.exec(window.location.pathname);
    if (!match) return;
    publicShareLoadedRef.current = true;
    const shareId = match[1];
    const origin = window.location.origin;
    let cancelled = false;
    void (async () => {
      try {
        const res = await squadApi.getPublicShare(origin, shareId);
        if (cancelled || !res.share) return;
        const share = res.share;
        setActivePublicShare(share);
        const rawCode =
          typeof share.payload?.code === 'string'
            ? share.payload.code
            : typeof share.payload?.pob2Code === 'string'
              ? share.payload.pob2Code
              : '';
        if (share.kind === 'build' && rawCode.trim()) {
          const imported = await importUniversalBuildCode(rawCode.trim(), pob2Bundle).catch(() => null);
          if (cancelled) return;
          if (imported) {
            const slotId = createBlankBuildInVault(share.title, imported.state);
            if (slotId) {
              setActiveView('build');
              setBuildSubTab('tree');
              pushToast(
                'jade',
                `공유 빌드 불러오기 · ${share.title}`,
                `${share.authorName}님의 빌드를 새 보관함 슬롯으로 열었습니다. 기존 작업은 보관함에 보존됩니다.`,
              );
            }
          }
        } else if (share.kind === 'regex' && typeof share.payload?.regex === 'string') {
          const regexStr = share.payload.regex;
          const modeVal = normalizeRegexMode(share.payload.mode);
          const langVal = share.payload.clientLang === 'en' ? 'en' : 'ko';
          const extraFields = extractRegexSlotFields(share.payload);
          setSavedRegexSlots((prev) => {
            if (prev.some((s) => s.regex === regexStr)) return prev;
            return [
              { id: `rx-pub-${share.id}`, nameKo: share.title, mode: modeVal, clientLang: langVal, regex: regexStr, ...extraFields },
              ...prev,
            ];
          });
          setActiveView('regex');
          pushToast('jade', `공유 정규식 불러오기 · ${share.title}`, '개인 퀵슬롯 맨 위에 추가했습니다.');
        }
      } catch {
        if (!cancelled) {
          pushToast('crimson', '공유 링크 열기 실패', '존재하지 않거나 만료된 단축 링크입니다.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pob2Bundle, createBlankBuildInVault, setActiveView, setBuildSubTab, setSavedRegexSlots, pushToast]);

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
      if (hasNonDefaultLocalData(localBeforeLogin)) {
        try {
          window.localStorage.setItem(
            PRE_LOGIN_BACKUP_KEY,
            JSON.stringify({ savedAt: new Date().toISOString(), payload: localBeforeLogin }),
          );
        } catch {
          // Ignore storage quota errors during recovery snapshot
        }
      }
      const cleanUrl = urlOverride ? setSavedServerUrl(targetUrl) : targetUrl;
      if (urlOverride) setServerUrlState(cleanUrl);
      try {
        window.localStorage.setItem(TOKEN_KEY, res.token);
      } catch {
        // Session token stays in memory if storage is blocked
      }
      syncSessionGenRef.current += 1;
      lastLoadedSessionRef.current = `${cleanUrl}|${res.token}`;
      const { mergedLocalBuildCount } = await fetchSquadSession(cleanUrl, res.token, {
        reloadDataset: true,
        localBuildsToMerge: localBeforeLogin.savedBuilds ?? [],
      });
      setSquadToken(res.token);
      setAuthModalOpen(false);
      pushToast(
        'jade',
        `로그인 완료 · ${res.user.displayName}`,
        mergedLocalBuildCount > 0
          ? `서버 프로필을 불러왔고, 오프라인 로컬 빌드 ${mergedLocalBuildCount}개를 보관함에 함께 보존했습니다.`
          : '저장된 프로필을 서버에서 불러왔습니다.',
      );
    },
    [serverUrl, getRealSnapshotPayload, setServerUrlState, fetchSquadSession, pushToast],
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
      try {
        window.localStorage.setItem(TOKEN_KEY, res.token);
      } catch {
        // Session token stays in memory if storage is blocked
      }
      await squadApi.saveDataset(cleanUrl, res.token, res.defaultDatasetId, {
        name: '1호기 스타터',
        starterBuild: payload.starterBuild,
        payload: realPayload as unknown as Record<string, unknown>,
      });
      syncSessionGenRef.current += 1;
      lastLoadedSessionRef.current = `${cleanUrl}|${res.token}`;
      await fetchSquadSession(cleanUrl, res.token);
      setSquadToken(res.token);
      setAuthModalOpen(false);
      pushToast('jade', `계정 생성 완료 · ${res.user.displayName}`, '파티 서버에 내 프로필이 생성되었습니다.');
    },
    [serverUrl, getRealSnapshotPayload, setServerUrlState, fetchSquadSession, pushToast],
  );

  const logoutSquad = useCallback(async () => {
    syncSessionGenRef.current += 1;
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
  }, [serverUrl, squadToken, pushToast]);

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
        await writeClipboard(fullUrl);
        pushToast('jade', '단축 공유 링크 복사 완료', `${fullUrl} (비로그인으로도 바로 열람 가능)`);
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

  const switchDataset = useCallback(
    (dsId: string) => {
      const found = datasets.find((d) => d.id === dsId);
      if (!found || found.id === activeDatasetId) return;
      // Flush pending local edits for the outgoing dataset immediately so they are never lost.
      if (
        activeDatasetId &&
        squadToken &&
        squadUser &&
        !hydratingRef.current &&
        !isDemoDataActive &&
        !isDemoDataActiveRef.current
      ) {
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
        void squadApi
          .saveDataset(serverUrl, squadToken, outgoingId, {
            starterBuild: outgoingBuild,
            payload: outgoingPayload,
          })
          .catch(() => {
            if (syncSessionGenRef.current === flushGen) setSyncStatus('error');
          });
      }
      setActiveDatasetId(found.id);
      const nextPayload = (found.payload ?? {}) as Partial<DatasetPayload>;
      applyDatasetPayload(nextPayload, { resetEmpty: Object.keys(nextPayload).length === 0 });
      pushToast('gold', `프로필 전환 · ${found.name}`, '저장된 개인 설정을 불러왔습니다.');
    },
    [
      datasets,
      activeDatasetId,
      squadToken,
      squadUser,
      hydratingRef,
      isDemoDataActive,
      isDemoDataActiveRef,
      snapshotPayload,
      pob2State.buildName,
      serverUrl,
      applyDatasetPayload,
      pushToast,
    ],
  );

  const createNewDataset = useCallback(
    async (name: string): Promise<boolean> => {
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
      try {
        const res = await squadApi.createDataset(serverUrl, squadToken, {
          name,
          starterBuild: pob2State.buildName,
          payload: getRealSnapshotPayload() as unknown as Record<string, unknown>,
        });
        setDatasets((prev) => [res.dataset, ...prev]);
        setActiveDatasetId(res.dataset.id);
        pushToast('jade', `새 프로필 생성 · ${res.dataset.name}`, '현재 상태가 새 프로필로 저장되었습니다.');
        return true;
      } catch (err) {
        pushToast(
          'crimson',
          '새 프로필 생성 실패',
          err instanceof Error ? err.message : '서버에 프로필을 저장하지 못했습니다. 연결을 확인해 주세요.',
        );
        return false;
      }
    },
    [squadToken, serverUrl, pob2State.buildName, getRealSnapshotPayload, isDemoDataActive, isDemoDataActiveRef, pushToast],
  );

  const publishSharedItem = useCallback(
    async (kind: SquadSharedItem['kind'], title: string, subtitle: string, payload: Record<string, unknown>) => {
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
        pushToast('gold', '로컬 공유 보드에 등록됨', '파티 서버에 로그인하면 같은 파티 방 멤버 전체와 동기화됩니다.');
        return;
      }
      try {
        const res = await squadApi.publishShared(serverUrl, squadToken, { kind, title, subtitle, payload });
        setSharedItems((prev) => [res.item, ...prev]);
        pushToast('jade', '파티 공유 보드 등록 완료', `${title} 항목을 파티원들과 공유했습니다.`);
      } catch (err) {
        pushToast(
          'crimson',
          '파티 공유 등록 실패',
          err instanceof Error ? err.message : '서버에 공유 항목을 등록하지 못했습니다. 잠시 후 다시 시도해 주세요.',
        );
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
    squadRoom,
    createSquadRoom,
    joinSquadRoom,
    activePublicShare,
    dismissPublicShare,
    createPublicShortLink,
    switchDataset,
    createNewDataset,
    squadMembers,
    setSquadMembers,
    sharedItems,
    setSharedItems,
    publishSharedItem,
    importSharedItem,
  };
}
