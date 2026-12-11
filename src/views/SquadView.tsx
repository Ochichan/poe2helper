import { useState } from 'react';
import { Check, Copy, Download, Plus, Server, Users } from 'lucide-react';
import { STARTER_SCORECARD } from '../data/squadData';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';

interface SquadViewProps {
  store: AppStore;
}

const SHARED_KIND_LABEL = {
  poi: '오리아스 공략',
  regex: '한글 정규식',
  build: '.build 가이드',
  snapshot: '빌드 스냅샷',
  cheat: '치트시트 메모',
} as const;

export function SquadView({ store }: SquadViewProps) {
  const [subTab, setSubTab] = useState<'squad' | 'launch'>('squad');
  const [kindFilter, setKindFilter] = useState<'all' | 'poi' | 'regex' | 'build' | 'snapshot' | 'cheat'>('all');
  const [copiedInvite, setCopiedInvite] = useState<boolean>(false);
  const [newRoomName, setNewRoomName] = useState<string>('');
  const [joinCodeDraft, setJoinCodeDraft] = useState<string>('');
  const [roomActionBusy, setRoomActionBusy] = useState<boolean>(false);
  const [roomError, setRoomError] = useState<string | null>(null);

  const filteredShared =
    kindFilter === 'all'
      ? store.sharedItems
      : store.sharedItems.filter((item) => item.kind === kindFilter);

  const patchItems = store.launchChecklist.filter((c) => c.group === 'patch_5min');
  const prepItems = store.launchChecklist.filter((c) => c.group === 'prep_5day');
  const completedCount = store.launchChecklist.filter((c) => c.completed).length;

  const isConnected = Boolean(store.squadUser);
  const hostDisplay = isConnected
    ? store.serverUrl.replace(/^https?:\/\//, '')
    : '로컬 단독 모드 (로그인 시 동기화)';

  const activeRoom = store.squadRoom;
  const activeInviteCode = activeRoom?.inviteCode || 'wraeclast10';
  const maxMembers = activeRoom?.maxMembers ?? 0;
  const memberCapLabel =
    maxMembers > 0 ? `${store.squadMembers.length} / ${maxMembers}명` : `${store.squadMembers.length}명 (정원 무제한)`;
  const remainingLabel =
    maxMembers > 0 ? `여유 슬롯 ${Math.max(0, maxMembers - store.squadMembers.length)}석` : '파티 정원 제한 없음';

  const handleCopyInvite = async () => {
    if (!(await writeClipboard(activeInviteCode))) {
      setCopiedInvite(false);
      store.pushToast('crimson', '클립보드 복사 실패', `브라우저가 복사를 허용하지 않았습니다. 화면의 초대코드 ${activeInviteCode}를 직접 복사해 주세요.`);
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

  return (
    <div className="view-container">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {subTab === 'squad' ? '파티 방 · 공략 공유 보드' : '1.0 오픈런 체크리스트 · 스타터 가이드'}
          </h1>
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
              오픈런 준비 <strong className="num gold">{completedCount}/{store.launchChecklist.length}</strong>
            </span>
          </div>
        </div>

        <div className="page-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleCopyInvite()}
          >
            {copiedInvite ? <Check size={14} /> : <Copy size={14} />}
            {copiedInvite ? '초대코드 복사됨' : '파티 초대코드 복사'}
          </button>
        </div>
      </div>

      <nav className="page-tabbar" aria-label="파티 및 오픈런 전환">
        <div className="underline-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'squad'}
            className={`underline-tab ${subTab === 'squad' ? 'active' : ''}`}
            onClick={() => setSubTab('squad')}
          >
            파티 · 공유 보드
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

      {subTab === 'squad' ? (
        <>
          <div className="equal-split">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">파티원 스타터 및 진행 현황</h2>
                  <span className="panel-hint">{activeRoom ? activeRoom.name : '파티 방 기반 격리 동기화'}</span>
                </div>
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
                    {store.squadMembers.length === 0 ? (
                      <tr>
                        <td colSpan={isConnected ? 4 : 3} style={{ textAlign: 'center', padding: '20px 12px', color: 'var(--text-muted)' }}>
                          아직 파티 서버에 연결되지 않았습니다. 아래 <strong>[서버 로그인]</strong>으로 동기화 서버에 접속하거나, 단독 로컬 모드로 모든 빌드·정규식·치트시트 기능을 바로 쓸 수 있습니다.
                        </td>
                      </tr>
                    ) : (
                      store.squadMembers.map((m, idx) => (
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
                                  color: idx < 2 ? 'var(--jade)' : 'var(--text-secondary)',
                                }}
                              >
                                <span className={`status-dot ${idx < 2 ? 'online' : 'standby'}`} />
                                {idx < 2 ? '접속 중' : '최근 접속'}
                              </span>
                            </td>
                          )}
                          <td className="right num nowrap">
                            <span className="meta-chip meta-chip-gold">{m.currentAct}막 · {m.currentLevel}Lv</span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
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
                    <div>1. 파티 방마다 독립된 멤버 목록·공유 보드가 운영되며, 서버 정원(`MAX_USERS`)은 환경변수로 자유롭게 설정합니다.</div>
                    <div>2. 새 파티 방을 만들거나 친구의 방 초대코드를 입력해 즉시 합류할 수 있습니다.</div>
                    <div>3. 비로그인 공개 공유가 필요하면 빌드/정규식 화면의 <strong style={{ color: 'var(--text-primary)' }}>[짧은 링크 공유]</strong>로 `/b/...` URL을 만드세요.</div>
                  </div>
                  {isConnected && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="input"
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
                        <div style={{ fontSize: 12, color: '#f39595' }}>{roomError}</div>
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
                      현재 방 코드 <strong className="mono" style={{ color: 'var(--gold-bright)', marginLeft: 6 }}>{activeInviteCode}</strong>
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
                <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <h2 className="panel-title" style={{ whiteSpace: 'nowrap' }}>
                    파티 공용 공략 · 프리셋 공유
                  </h2>
                  <span className="panel-hint">{filteredShared.length}건 공유됨</span>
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
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span className={`meta-chip ${item.kind === 'poi' ? 'meta-chip-gold' : item.kind === 'regex' ? 'meta-chip-jade' : ''}`}>
                            {SHARED_KIND_LABEL[item.kind]}
                          </span>
                          <span className="nowrap" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                            공유자: {item.authorName}
                          </span>
                        </div>
                        <div className="step-title">{item.title}</div>
                        <div className="step-detail" style={{ marginTop: 0 }}>
                          {item.subtitle}
                        </div>
                      </div>

                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => store.importSharedItem(item)}
                      >
                        <Download size={13} />
                        내 데이터셋에 담기
                      </button>
                    </div>
                  ))
                )}
              </div>
              <div className="panel-footer">
                <span>오리아스 5~6막 동선 · 정규식 · .build · 스냅샷 원클릭 공유</span>
              </div>
            </section>
          </div>

          <section className="panel" aria-label="개인 서버 동기화 현황">
            <div className="panel-header">
              <h2 className="panel-title">자체 호스팅 파티 서버 · 개인 데이터셋 동기화 현황</h2>
              <span className={`tag ${isConnected ? 'tag-jade' : 'tag-quiet'}`}>
                {isConnected ? `동기화됨 · ${store.squadUser?.displayName}` : '로컬 오프라인 모드'}
              </span>
            </div>
            <div className="metric-strip" style={{ border: 'none', borderRadius: 0 }}>
              <div className="metric-cell">
                <span className="kpi-label">서버 연결 상태</span>
                <div style={{ minHeight: 28, display: 'flex', alignItems: 'center' }}>
                  <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>
                    {hostDisplay}
                  </span>
                </div>
                <span className="kpi-meta">SQLite 암호화 비밀번호 로그인 · 초대코드 기반 비공개 운영</span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">현재 파티 방 정원</span>
                <div style={{ minHeight: 28, display: 'flex', alignItems: 'center' }}>
                  <span className="kpi-value" style={{ fontSize: 20, lineHeight: 1 }}>
                    {memberCapLabel}
                  </span>
                </div>
                <span className="kpi-meta">개인별 캐릭터·리그 데이터셋 무제한 생성 및 전환</span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">자동 동기화 항목</span>
                <div style={{ minHeight: 28, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className="meta-chip">지휘관</span>
                  <span className="meta-chip">빌드 트리</span>
                  <span className="meta-chip">시세 알림</span>
                  <span className="meta-chip">퀵슬롯</span>
                </div>
                <span className="kpi-meta">변경 후 1.5초 자동 저장 · 데스크톱/웹 동시 지원</span>
              </div>
            </div>
          </section>
        </>
      ) : (
        <div className="two-col-split">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">패치노트 5분 검증 & 오픈 전 준비</h2>
              <span className="panel-hint">12월 12일(토) 오전 4시 오픈 기준</span>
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
              <h2 className="panel-title">1.0 스타터 트랙 A·B·C 스코어카드</h2>
              <span className="panel-hint">0.1 복귀 베테랑 기준</span>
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
                  <span className={`tag tag-${st.riskTone}`}>{st.riskLabel}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
