import { useCallback, useEffect, useRef, useState } from 'react';
import type { BuildCalculatorState, OfficialBuildGuide } from '../../data/buildData';
import { INITIAL_CAMPAIGN_STEPS } from '../../data/campaignData';
import { CHEAT_SHEETS } from '../../data/cheatsheetData';
import { isCompleteBuildState } from '../../engine/buildStateGuard';
import { importUniversalBuildCode } from '../../engine/pob2XmlCodec';
import type { LoadedPob2Bundle } from '../../services/pob2DataLoader';
import { writeClipboard } from '../../services/nativeBridge';
import { setSavedServerUrl, squadApi } from '../../services/squadApi';
import { CHEAT_NOTE_MAX } from '../../types/cheatsheet';
import type { Pob2BuildState } from '../../types/pob2';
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
  SHARED_CHEAT_NOTE_MAX,
  TOKEN_KEY,
  type DatasetPayload,
  type PushToastFn,
} from './storePersistence';

export interface UseSquadSliceParams {
  serverUrl: string;
  setServerUrlState: React.Dispatch<React.SetStateAction<string>>;
  snapshotPayload: () => DatasetPayload;
  applyDatasetPayload: (p: Partial<DatasetPayload>, options?: { resetEmpty?: boolean }) => void;
  hydratingRef: React.MutableRefObject<boolean>;
  isDemoDataActive: boolean;
  isDemoDataActiveRef: React.MutableRefObject<boolean>;
  currentZone: string;
  characterLevel: number;
  pob2State: Pob2BuildState;
  pob2Bundle: LoadedPob2Bundle | null;
  setPob2State: (update: React.SetStateAction<Pob2BuildState>) => void;
  baselineNextRef: React.MutableRefObject<boolean>;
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
  applyDatasetPayload,
  hydratingRef,
  isDemoDataActive,
  isDemoDataActiveRef,
  currentZone,
  characterLevel,
  pob2State,
  pob2Bundle,
  setPob2State,
  baselineNextRef,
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
    setSyncStatus('syncing');
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const payload = snapshotPayload();
          const serialized = payload as unknown as Record<string, unknown>;
          await squadApi.saveDataset(serverUrl, squadToken, activeDatasetId, {
            starterBuild: pob2State.buildName,
            payload: serialized,
          });
          setDatasets((prev) =>
            prev.map((d) =>
              d.id === activeDatasetId
                ? { ...d, starterBuild: pob2State.buildName, payload: serialized, updatedAt: new Date().toISOString() }
                : d,
            ),
          );
          setSyncStatus('saved');
        } catch {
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

  const refreshSquadData = useCallback(
    async (url: string, token: string, options?: { reloadDataset?: boolean }) => {
      const reloadDataset = options?.reloadDataset ?? true;
      const [meRes, dsRes, memRes, shRes] = await Promise.all([
        squadApi.me(url, token),
        squadApi.listDatasets(url, token),
        squadApi.listMembers(url, token),
        squadApi.listShared(url, token),
      ]);
      setSquadUser(meRes.user);
      setSquadRoom(memRes.squad ?? meRes.squad ?? null);
      setDatasets(dsRes.datasets);
      setSquadMembers(memRes.members);
      setSharedItems(shRes.items);
      if (reloadDataset && dsRes.datasets.length > 0) {
        const first = dsRes.datasets[0];
        setActiveDatasetId(first.id);
        if (first.payload && Object.keys(first.payload).length > 0) {
          applyDatasetPayload(first.payload as Partial<DatasetPayload>);
        }
      }
      setSyncStatus('saved');
    },
    [applyDatasetPayload],
  );

  useEffect(() => {
    if (!squadToken) {
      lastLoadedSessionRef.current = '';
      return;
    }
    const sessionKey = `${serverUrl}|${squadToken}`;
    if (lastLoadedSessionRef.current === sessionKey) return;
    lastLoadedSessionRef.current = sessionKey;
    void refreshSquadData(serverUrl, squadToken).catch(() => {
      if (lastLoadedSessionRef.current === sessionKey) {
        lastLoadedSessionRef.current = '';
      }
      setSyncStatus('offline');
    });
  }, [squadToken, serverUrl, refreshSquadData]);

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
        if (share.kind === 'build' && typeof share.payload?.code === 'string') {
          const code = share.payload.code.trim();
          const imported = await importUniversalBuildCode(code, pob2Bundle).catch(() => null);
          if (cancelled) return;
          if (imported) {
            baselineNextRef.current = true;
            setPob2State(imported.state);
            setActiveView('build');
            setBuildSubTab('tree');
            pushToast('jade', `공유 빌드 불러오기 · ${share.title}`, `${share.authorName}님의 빌드를 열었습니다.`);
          }
        } else if (share.kind === 'regex' && typeof share.payload?.regex === 'string') {
          const regexStr = share.payload.regex;
          const modeVal =
            share.payload.mode === 'vendor' || share.payload.mode === 'tablet' || share.payload.mode === 'relic'
              ? share.payload.mode
              : 'waystone';
          const langVal = share.payload.clientLang === 'en' ? 'en' : 'ko';
          setSavedRegexSlots((prev) => {
            if (prev.some((s) => s.regex === regexStr)) return prev;
            return [{ id: `rx-pub-${share.id}`, nameKo: share.title, mode: modeVal, clientLang: langVal, regex: regexStr }, ...prev];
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
  }, [pob2Bundle, baselineNextRef, setPob2State, setActiveView, setBuildSubTab, setSavedRegexSlots, pushToast]);

  const setServerUrl = useCallback(
    (url: string) => {
      const clean = setSavedServerUrl(url);
      setServerUrlState(clean);
    },
    [setServerUrlState],
  );

  const loginSquad = useCallback(
    async (username: string, password: string, urlOverride?: string) => {
      const targetUrl = urlOverride ? setSavedServerUrl(urlOverride) : serverUrl;
      if (urlOverride) setServerUrlState(targetUrl);
      const res = await squadApi.login(targetUrl, { username, password });
      try {
        window.localStorage.setItem(TOKEN_KEY, res.token);
      } catch {
        // Session token stays in memory if storage is blocked
      }
      lastLoadedSessionRef.current = `${targetUrl}|${res.token}`;
      setSquadToken(res.token);
      await refreshSquadData(targetUrl, res.token);
      setAuthModalOpen(false);
      pushToast('jade', `로그인 완료 · ${res.user.displayName}`, '저장된 프로필을 서버에서 불러왔습니다.');
    },
    [serverUrl, setServerUrlState, refreshSquadData, pushToast],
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
      const targetUrl = payload.serverUrlOverride ? setSavedServerUrl(payload.serverUrlOverride) : serverUrl;
      if (payload.serverUrlOverride) setServerUrlState(targetUrl);
      const res = await squadApi.register(targetUrl, payload);
      try {
        window.localStorage.setItem(TOKEN_KEY, res.token);
      } catch {
        // Session token stays in memory if storage is blocked
      }
      await squadApi.saveDataset(targetUrl, res.token, res.defaultDatasetId, {
        name: '1호기 스타터',
        starterBuild: payload.starterBuild,
        payload: snapshotPayload() as unknown as Record<string, unknown>,
      });
      lastLoadedSessionRef.current = `${targetUrl}|${res.token}`;
      setSquadToken(res.token);
      await refreshSquadData(targetUrl, res.token);
      setAuthModalOpen(false);
      pushToast('jade', `계정 생성 완료 · ${res.user.displayName}`, '파티 서버에 내 프로필이 생성되었습니다.');
    },
    [serverUrl, setServerUrlState, snapshotPayload, refreshSquadData, pushToast],
  );

  const logoutSquad = useCallback(async () => {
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
      await refreshSquadData(serverUrl, squadToken, { reloadDataset: false });
      await writeClipboard(res.squad.inviteCode).catch(() => false);
      pushToast(
        'jade',
        `파티 방 생성 완료 · ${res.squad.name}`,
        `새 초대코드(${res.squad.inviteCode})가 클립보드에 복사되었습니다.`,
      );
      return res.squad;
    },
    [squadToken, serverUrl, refreshSquadData, pushToast],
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
      await refreshSquadData(serverUrl, squadToken, { reloadDataset: false });
      pushToast('jade', `파티 합류 완료 · ${res.squad.name}`, `현재 파티원 ${res.squad.memberCount}명과 연결되었습니다.`);
      return res.squad;
    },
    [squadToken, serverUrl, refreshSquadData, pushToast],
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
          .catch(() => setSyncStatus('error'));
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
      if (!squadToken) {
        pushToast('gold', '로그인 필요', '프로필을 여러 개 저장하려면 먼저 파티 서버에 로그인하세요.');
        setAuthModalOpen(true);
        return false;
      }
      try {
        const res = await squadApi.createDataset(serverUrl, squadToken, {
          name,
          starterBuild: pob2State.buildName,
          payload: snapshotPayload() as unknown as Record<string, unknown>,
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
    [squadToken, serverUrl, pob2State.buildName, snapshotPayload, pushToast],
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
      const res = await squadApi.publishShared(serverUrl, squadToken, { kind, title, subtitle, payload });
      setSharedItems((prev) => [res.item, ...prev]);
      pushToast('jade', '파티 공유 보드 등록 완료', `${title} 항목을 파티원들과 공유했습니다.`);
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
          mode: (item.payload.mode as SavedRegexSlot['mode']) ?? 'waystone',
          clientLang: (item.payload.clientLang as 'ko' | 'en') ?? 'ko',
          regex: String(item.payload.regex ?? ''),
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
