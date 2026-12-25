import { PartyBudgetPanel } from './PartyBudgetPanel';
import { fromCharacter } from '../engine/partyBudget';
import { fingerprintOf } from '../store/usePobPrecise';
import { useImportReview, reviewBuild } from './build/ImportReview';
import { isCompleteBuildState } from '../engine/buildStateGuard';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Check, Copy, Download, Plus, RefreshCw, Server, Share2, Users } from 'lucide-react';
import { STARTER_SCORECARD } from '../data/squadData';
import { formatAscendancyKo, formatClassKo } from '../data/curatedCommunityCatalog';
import { analyzeSquadSynergy } from '../engine/squadSynergy';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { CommunityHubPanel } from './CommunityHubPanel';
import { MetaDemandPanel } from './MetaDemandPanel';
import { PartySynergySimPanel } from '../components/PartySynergySimPanel';

export type SquadSubTab = 'squad' | 'hub' | 'meta' | 'launch';

interface SquadViewProps {
  store: AppStore;
  initialSubTab?: SquadSubTab;
}

const SHARED_KIND_LABEL = {
  poi: '오리아스 공략',
  regex: '상점 검색어',
  build: '.build 가이드',
  snapshot: '내 빌드 공유',
  cheat: '치트시트 메모',
} as const;

const PAGE_TITLES: Record<SquadSubTab, string> = {
  squad: '파티 방 · 시너지 진단 · 공략 공유 보드',
  hub: '1.0 커뮤니티 인기 빌드 · 제작 · 검색어 허브',
  meta: '1.0 메타 분포 · 내 빌드 비교 · 시세 수요 분석',
  launch: '1.0 리그 시작 체크리스트 · 추천 스타터',
};

export function SquadView({ store, initialSubTab = 'squad' }: SquadViewProps) {
  const [subTab, setSubTab] = useState<SquadSubTab>(initialSubTab);
  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [spiritPanelOpen, setSpiritPanelOpen] = useState<boolean>(store.displayPrefs?.uiMode === 'expert');
  useEffect(() => {
    setSpiritPanelOpen(store.displayPrefs?.uiMode === 'expert');
  }, [store.displayPrefs?.uiMode]);
  const spiritPanelRef = useRef<HTMLDetailsElement>(null);
  const [incomingSpiritShare, setIncomingSpiritShare] = useState<{ itemId: string; seq: number } | null>(null);
  const [kindFilter, setKindFilter] = useState<'all' | 'poi' | 'regex' | 'build' | 'snapshot' | 'cheat'>('all');
  const [copiedInvite, setCopiedInvite] = useState<boolean>(false);
  const [newRoomName, setNewRoomName] = useState<string>('');
  const [joinCodeDraft, setJoinCodeDraft] = useState<string>('');
  const [roomActionBusy, setRoomActionBusy] = useState<boolean>(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState<boolean>(false);
  const [shareSnapshotBusy, setShareSnapshotBusy] = useState<boolean>(false);
  const [hubStarterQuery, setHubStarterQuery] = useState<string>('');

  const sharedItems = store.sharedItems ?? [];
  const squadMembers = store.squadMembers ?? [];
  const launchChecklist = store.launchChecklist ?? [];

  const filteredShared =
    kindFilter === 'all'
      ? sharedItems
      : sharedItems.filter((item) => item.kind === kindFilter);

  const synergy = useMemo(
    () => analyzeSquadSynergy(squadMembers, sharedItems),
    [squadMembers, sharedItems],
  );

  const patchItems = launchChecklist.filter((c) => c.group === 'patch_5min');
  const prepItems = launchChecklist.filter((c) => c.group === 'prep_5day');
  const completedCount = launchChecklist.filter((c) => c.completed).length;

  const isConnected = Boolean(store.squadUser);
  const hostDisplay = isConnected
    ? store.serverUrl.replace(/^https?:\/\//, '')
    : '로컬 단독 모드 (로그인 시 동기화)';

  const { requestReview, reviewDialog } = useImportReview();
  const activeRoom = store.squadRoom;
  const storageId = 'wl.spirit.v1.' + fingerprintOf(JSON.stringify([store.serverUrl,store.squadUser?.id,activeRoom?.id,store.selectedLeague]));
  const activeInviteCode = activeRoom?.inviteCode || null;
  const maxMembers = activeRoom?.maxMembers ?? 0;
  const memberCapLabel =
    maxMembers > 0 ? `${squadMembers.length} / ${maxMembers}명` : `${squadMembers.length}명 (정원 무제한)`;
  const remainingLabel =
    maxMembers > 0 ? `여유 슬롯 ${Math.max(0, maxMembers - squadMembers.length)}석` : '파티 정원 제한 없음';

  const handleCopyInvite = async () => {
    if (!activeInviteCode) return;
    const ok = await writeClipboard(activeInviteCode);
    if (!ok) {
      store.pushToast('crimson', '초대코드 복사 실패', `초대코드(${activeInviteCode})를 직접 선택해 복사해 주세요.`);
      return;
    }
    setCopiedInvite(true);
    store.pushToast('jade', '파티 초대코드 복사 완료', `친구에게 초대코드(${activeInviteCode})와 서버 주소를 전달하세요.`);
    window.setTimeout(() => setCopiedInvite(false), 1800);
  };

  const handleCreateRoom = async () => {
    const title = newRoomName.trim();
    if (!title || roomActionBusy) return;
    setRoomError(null);
    setRoomActionBusy(true);
    try {
      await store.createSquadRoom(title);
      setNewRoomName('');
    } catch (err) {
      setRoomError(err instanceof Error ? err.message : String(err));
    } finally {
      setRoomActionBusy(false);
    }
  };

  const handleJoinRoom = async () => {
    const code = joinCodeDraft.trim();
    if (!code || roomActionBusy) return;
    setRoomError(null);
    setRoomActionBusy(true);
    try {
      await store.joinSquadRoom(code);
      setJoinCodeDraft('');
    } catch (err) {
      setRoomError(err instanceof Error ? err.message : String(err));
    } finally {
      setRoomActionBusy(false);
    }
  };

  const handleSyncProgress = async () => {
    if (syncBusy || !store.syncSquadProgressFromClient) return;
    setSyncBusy(true);
    try {
      await store.syncSquadProgressFromClient();
    } catch (err) {
      store.pushToast('crimson', '진행 현황 동기화 실패', err instanceof Error ? err.message : String(err));
    } finally {
      setSyncBusy(false);
    }
  };

  const handleShareSnapshot = async () => {
    if (shareSnapshotBusy || !store.pob2State || !store.publishSharedItem) return;
    setShareSnapshotBusy(true);
    try {
      const pob = store.pob2State;
      const activeSkill =
        pob.skills.find((s) => s.id === pob.activeSkillSetupId) ?? pob.skills[0];
      await store.publishSharedItem(
        'snapshot',
        pob.buildName || '내 빌드 스냅샷',
        `${formatClassKo(pob.classId)} · ${formatAscendancyKo(pob.ascendancyId)} Lv.${pob.level}${activeSkill?.nameKo ? ` · ${activeSkill.nameKo}` : ''}`,
        {
          pob2State: pob,
          spiritPlan: fromCharacter('내 빌드', pob, store.pobPrecise?.view),
          mainSkill: activeSkill?.nameKo ?? '',
          classId: pob.classId,
          ascendancyId: pob.ascendancyId,
        },
      );
    } catch (err) {
      store.pushToast(
        'crimson',
        '빌드 스냅샷 공유 실패',
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setShareSnapshotBusy(false);
    }
  };

  return (
    <div className="view-container">
      {reviewDialog}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">{PAGE_TITLES[subTab]}</h1>
          <div className="inline-summary">
            <span>
              동기화 상태{' '}
              <strong className={isConnected ? 'jade' : ''}>
                {isConnected ? `서버 연결됨 (${hostDisplay})` : '로컬 저장 모드'}
              </strong>
            </span>
            <span className="inline-dot" />
            <span>
              {activeRoom ? `${activeRoom.name} · ` : '파티원 '}
              <strong className="num jade">{memberCapLabel}</strong>
            </span>
            <span className="inline-dot" />
            <span>
              오픈런 준비 <strong className="num gold">{completedCount}/{launchChecklist.length}</strong>
            </span>
          </div>
        </div>

        <div className="page-actions">
          {subTab === 'squad' && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeInviteCode}
              onClick={() => void handleCopyInvite()}
            >
              {copiedInvite ? <Check size={14} /> : <Copy size={14} />}
              {copiedInvite ? '초대코드 복사됨' : activeInviteCode ? '파티 초대코드 복사' : '파티 방 생성 후 초대코드 복사'}
            </button>
          )}
        </div>
      </div>

      <nav className="page-tabbar" aria-label="커뮤니티 및 파티 탭 전환">
        <div className="underline-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'hub'}
            className={`underline-tab ${subTab === 'hub' ? 'active' : ''}`}
            onClick={() => setSubTab('hub')}
          >
            커뮤니티 허브
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'meta'}
            className={`underline-tab ${subTab === 'meta' ? 'active' : ''}`}
            onClick={() => setSubTab('meta')}
          >
            메타 · 수요 분석
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'squad'}
            className={`underline-tab ${subTab === 'squad' ? 'active' : ''}`}
            onClick={() => setSubTab('squad')}
          >
            파티 · 시너지
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'launch'}
            className={`underline-tab ${subTab === 'launch' ? 'active' : ''}`}
            onClick={() => setSubTab('launch')}
          >
            1.0 오픈런 · 스타터
          </button>
        </div>
      </nav>

      {subTab === 'hub' ? (
        <CommunityHubPanel
          store={store}
          initialSearchQuery={hubStarterQuery}
          onConsumeInitialQuery={() => setHubStarterQuery('')}
        />
      ) : subTab === 'meta' ? (
        <MetaDemandPanel store={store} />
      ) : subTab === 'squad' ? (
        <>
          <div className="equal-split">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <section className="panel">
                <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <h2 className="panel-title">파티원 스타터 및 진행 현황</h2>
                    <span className="panel-hint">{activeRoom ? activeRoom.name : '파티 방 기반 격리 동기화'}</span>
                  </div>
                  {store.isDesktop !== false && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={syncBusy || !isConnected}
                      onClick={() => void handleSyncProgress()}
                      title={
                        !isConnected
                          ? '먼저 서버에 로그인해 파티 방에 접속해 주세요.'
                          : '게임 자동 연동으로 파악된 현재 구역/액트/레벨을 파티원 목록에 동기화합니다'
                      }
                    >
                      <RefreshCw size={12} />
                      {syncBusy ? '동기화 중...' : '현재 액트/구역/레벨 동기화'}
                    </button>
                  )}
                </div>
                {store.isDesktop !== false && store.currentZone && (
                  <div
                    style={{
                      padding: '6px 16px',
                      borderBottom: '1px solid var(--border-subtle)',
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                      display: 'flex',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span>현재 게임 구역: <strong>{store.currentZone === '로그 감시 대기 중' ? '게임 미연동' : store.currentZone}</strong></span>
                    <span className="num">Lv.{store.characterLevel || store.pob2State?.level || 1}</span>
                  </div>
                )}
                <div className="table-x-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>멤버</th>
                      <th>주력 스타터</th>
                      {isConnected && <th>상태</th>}
                      <th className="right">진행</th>
                    </tr>
                  </thead>
                  <tbody>
                    {squadMembers.length === 0 ? (
                      <tr>
                        <td colSpan={isConnected ? 4 : 3} style={{ textAlign: 'center', padding: '20px 12px', color: 'var(--text-muted)' }}>
                          {isConnected ? (
                            <>
                              현재 파티 방에 합류한 다른 멤버가 아직 없습니다. 위 <strong>[파티 초대코드 복사]</strong>로 친구를 초대하거나 아래에서 기존 파티 방에 합류해 보세요.
                            </>
                          ) : (
                            <>
                              아직 파티 서버에 연결되지 않았습니다. 아래 <strong>[서버 로그인]</strong>으로 동기화 서버에 접속하거나, 단독 로컬 모드로 모든 빌드·정규식·치트시트 기능을 바로 쓸 수 있습니다.
                            </>
                          )}
                        </td>
                      </tr>
                    ) : (
                      squadMembers.map((m) => {
                        const lastSeenMs = Date.parse(m.lastSeenAt || '');
                        const isRecentlyActive = Number.isFinite(lastSeenMs) && Date.now() - lastSeenMs <= 10 * 60 * 1000;
                        return (
                        <tr key={m.id}>
                          <td className="cell-strong nowrap">{m.displayName}</td>
                          <td>{m.starterBuild}</td>
                          {isConnected && (
                            <td className="nowrap">
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  fontSize: 13,
                                  color: isRecentlyActive ? 'var(--jade)' : 'var(--text-secondary)',
                                }}
                              >
                                <span className={`status-dot ${isRecentlyActive ? 'online' : 'standby'}`} />
                                {isRecentlyActive ? '최근 활동' : '대기'}
                              </span>
                            </td>
                          )}
                          <td className="right num nowrap">
                            <span className="meta-chip meta-chip-gold">{m.currentAct}막 · {m.currentLevel}Lv</span>
                          </td>
                        </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
                </div>
              </section>

              <section className="panel stretch-panel" style={{ flex: 1 }}>
                <div className="panel-header">
                  <h2 className="panel-title">{remainingLabel} · 파티 방 관리</h2>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => store.setAuthModalOpen(true)}
                  >
                    <Server size={13} />
                    {isConnected ? '계정 관리' : '서버 로그인'}
                  </button>
                </div>
                <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12, fontSize: 13, color: 'var(--text-secondary)' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                    <div>1. 파티 방마다 독립된 멤버 목록과 공략 공유 보드를 쓸 수 있습니다.</div>
                    <div>2. 새 파티 방을 만들거나 친구에게 받은 초대코드를 입력해 바로 합류하세요.</div>
                    <div>3. 로그인 없이 가볍게 공유하려면 빌드·검색어 화면의 <strong style={{ color: 'var(--text-primary)' }}>[링크 공유]</strong>를 이용하세요.</div>
                  </div>
                  {isConnected && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="input"
                          aria-label="새 파티 방 이름"
                          style={{ flex: 1, fontSize: 12.5 }}
                          placeholder="새 파티 방 이름 (예: 길드 오픈런 1팀)"
                          value={newRoomName}
                          onChange={(e) => setNewRoomName(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={roomActionBusy || !newRoomName.trim()}
                          onClick={() => void handleCreateRoom()}
                        >
                          <Plus size={12} />
                          방 만들기
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="input mono"
                          aria-label="다른 파티 초대코드 입력"
                          style={{ flex: 1, fontSize: 12.5 }}
                          placeholder="다른 파티 초대코드 입력 (예: wl-a1b2c3d4)"
                          value={joinCodeDraft}
                          onChange={(e) => setJoinCodeDraft(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={roomActionBusy || !joinCodeDraft.trim()}
                          onClick={() => void handleJoinRoom()}
                        >
                          <Users size={12} />
                          방 합류
                        </button>
                      </div>
                      {roomError && (
                        <div role="alert" style={{ fontSize: 12, color: '#f39595' }}>{roomError}</div>
                      )}
                    </div>
                  )}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '9px 12px',
                      borderRadius: 6,
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                      현재 방 코드 <strong className="mono" style={{ color: 'var(--gold-bright)', marginLeft: 6 }}>{activeInviteCode ?? '—'}</strong>
                    </span>
                    <span className="num" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      {memberCapLabel}
                    </span>
                  </div>
                </div>
              </section>
            </div>

            <section className="panel stretch-panel">
              <div
                className="panel-header"
                style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 10 }}
              >
                <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <h2 className="panel-title">
                    파티 공용 공략 · 프리셋 공유
                  </h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="panel-hint">{filteredShared.length}건 공유됨</span>
                    {store.pob2State && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={shareSnapshotBusy}
                        onClick={() => void handleShareSnapshot()}
                      >
                        <Share2 size={12} />
                        {shareSnapshotBusy ? '스냅샷 공유 중…' : '내 빌드 스냅샷 공유'}
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="tablist" aria-label="공유 항목 종류 필터">
                  {(['all', 'poi', 'regex', 'snapshot', 'build', 'cheat'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={kindFilter === k}
                      className={`filter-chip ${kindFilter === k ? 'active' : ''}`}
                      onClick={() => setKindFilter(k)}
                    >
                      {k === 'all' ? '전체' : SHARED_KIND_LABEL[k]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="panel-grow">
                {filteredShared.length === 0 ? (
                  <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                    공유된 항목이 없습니다. 파티 서버에 로그인하면 파티원의 공략 메모·한글 정규식·빌드 스냅샷이 이곳에 표시됩니다.
                  </div>
                ) : (
                  filteredShared.map((item) => (
                    <div key={item.id} className="step-row" style={{ gridTemplateColumns: '1fr auto', alignItems: 'center' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span className={`meta-chip ${item.kind === 'poi' ? 'meta-chip-gold' : item.kind === 'regex' ? 'meta-chip-jade' : ''}`}>
                            {SHARED_KIND_LABEL[item.kind]}
                          </span>
                          <span className="nowrap" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                            공유자: {item.authorName}
                          </span>
                        </div>
                        <div className="step-title" style={{ overflowWrap: 'anywhere' }}>{item.title}</div>
                        <div className="step-detail" style={{ marginTop: 0, overflowWrap: 'anywhere' }}>
                          {item.subtitle}
                        </div>
                      </div>

                      {item.kind === 'snapshot' && (Boolean(item.payload?.spiritPlan) || Array.isArray(item.payload?.partyPlans)) && !item.payload.pob2State ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setSpiritPanelOpen(true);
                            setIncomingSpiritShare((prev) => ({ itemId: item.id, seq: (prev?.seq ?? 0) + 1 }));
                            window.setTimeout(() => spiritPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
                          }}
                        >
                          정신력 편성에서 불러오기
                        </button>
                      ) : <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          if (item.kind !== 'snapshot' || !isCompleteBuildState(item.payload.pob2State)) return store.importSharedItem(item);
                          try {
                            const draft = await reviewBuild('파티 공유', item.payload.pob2State, [], store.pob2Bundle);
                            requestReview(draft.review, () => {
                              if (store.canCreateBuildInVault && !store.canCreateBuildInVault()) {
                                store.pushToast('gold', '보관함이 가득 찼습니다 (최대 50개)', '기존 빌드를 삭제한 뒤 다시 시도해 주세요.');
                                return;
                              }
                              if (store.isDemoDataActive) store.clearDemoData();
                              store.createBlankBuildInVault(draft.state.buildName, draft.state);
                            });
                          } catch { store.pushToast('gold','스냅샷 확인 실패','트리 버전과 데이터 형식을 확인하세요.'); }
                        }}
                      >
                        <Download size={13} />
                        내 보관함에 담기
                      </button>}
                    </div>
                  ))
                )}
              </div>
              <div className="panel-footer">
                <span>오리아스 5~6막 동선 · 정규식 · .build · 스냅샷 원클릭 공유</span>
              </div>
            </section>
          </div>

          <details
            ref={spiritPanelRef}
            className="sub-card"
            open={spiritPanelOpen}
            onToggle={(e) => setSpiritPanelOpen(e.currentTarget.open)}
          >
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              파티 정신력 · 오라 분담 계획 (선택)
            </summary>
            <div style={{ marginTop: 12 }}>
              <PartyBudgetPanel
                key={storageId}
                storageId={storageId}
                store={store}
                incomingShareTrigger={incomingSpiritShare}
              />
            </div>
          </details>
          <section className="panel" aria-label="파티 시너지 및 중복 진단">
            <div className="panel-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Activity size={16} style={{ color: 'var(--gold)' }} />
                <h2 className="panel-title">파티 시너지 · 오라/저주 중복 진단</h2>
              </div>
              <span className="panel-hint">
                분석 대상: 스냅샷 {synergy.analyzedSnapshots}건 · 멤버 {synergy.analyzedMembers}명
              </span>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {synergy.damageDistribution.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: 12.5, color: 'var(--text-muted)', marginRight: 4 }}>파티 피해 속성 분포:</span>
                  {synergy.damageDistribution.map((bucket) => (
                    <span key={bucket.type} className="meta-chip meta-chip-jade">
                      {bucket.labelKo} {bucket.count}명 ({bucket.members.join(', ')})
                    </span>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {synergy.recommendations.map((rec, idx) => (
                  <div
                    key={`${rec.titleKo}-${idx}`}
                    style={{
                      padding: '9px 12px',
                      borderRadius: 8,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-input)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{rec.titleKo}</div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>{rec.detailKo}</div>
                    </div>
                    <span
                      className={`tag ${
                        rec.severity === 'warning'
                          ? 'tag-crimson'
                          : rec.severity === 'good'
                            ? 'tag-jade'
                            : 'tag-gold'
                      }`}
                    >
                      {rec.severity === 'warning' ? '중복 주의' : rec.severity === 'good' ? '시너지 양호' : '추천'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <details className="sub-card" open={store.displayPrefs?.uiMode === 'expert'}>
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              파티 오라·저주 시너지 가상 시뮬레이터 (예시 수치 체험)
            </summary>
            <div style={{ marginTop: 12 }}>
              <PartySynergySimPanel store={store} />
            </div>
          </details>
        </>
      ) : (
        <div className="two-col-split">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">리그 시작 전 5분 점검 체크리스트</h2>
              <span className="panel-hint">1.0 정복자 리그 기준</span>
            </div>
            <div>
              {[...patchItems, ...prepItems].map((c) => (
                <div key={c.id} className={`step-row ${c.completed ? 'done' : ''}`}>
                  <button
                    type="button"
                    className={`step-checkbox ${c.completed ? 'checked' : ''}`}
                    onClick={() => store.toggleLaunchCheck(c.id)}
                    aria-label={`${c.titleKo} 완료 토글`}
                  >
                    {c.completed && <Check size={13} strokeWidth={2.5} />}
                  </button>
                  <div>
                    <div className="step-title">{c.titleKo}</div>
                    <div className="step-detail">{c.detailKo}</div>
                  </div>
                  <span className={`meta-chip ${c.group === 'patch_5min' ? 'meta-chip-gold' : 'meta-chip-jade'}`}>
                    {c.group === 'patch_5min' ? '패치 검증' : '계정 준비'}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">1.0 추천 스타터 비교 스코어카드</h2>
              <span className="panel-hint">초보자 · 복귀 유저 추천 가이드</span>
            </div>
            <div>
              {STARTER_SCORECARD.map((st) => (
                <div key={st.id} className="step-row" style={{ gridTemplateColumns: '1fr auto' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="step-title">{st.nameKo}</span>
                      <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{st.classKo}</span>
                    </div>
                    <div className="step-detail">{st.summaryKo}</div>
                    <div className="step-note">점검: {st.patchCheckKo}</div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                    <span className={`tag tag-${st.riskTone}`}>{st.riskLabel}</span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        const query = st.track === 'C' ? '머서너리' : st.classKo.split('·')[0].trim();
                        setHubStarterQuery(query);
                        setSubTab('hub');
                      }}
                    >
                      {st.track === 'C' ? '대체 빌드 보기' : '커뮤니티 빌드 보기'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
