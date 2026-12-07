import { useState } from 'react';
import { Check, Copy, Download, Server } from 'lucide-react';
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
} as const;

export function SquadView({ store }: SquadViewProps) {
  const [subTab, setSubTab] = useState<'squad' | 'launch'>('squad');
  const [kindFilter, setKindFilter] = useState<'all' | 'poi' | 'regex' | 'build' | 'snapshot'>('all');
  const [copiedInvite, setCopiedInvite] = useState<boolean>(false);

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
    : '로컬 체험 모드 (로그인 시 동기화)';

  const handleCopyInvite = async () => {
    await writeClipboard('wraeclast10');
    setCopiedInvite(true);
    store.pushToast('jade', '파티 초대코드 복사 완료', '친구에게 초대코드(wraeclast10)와 서버 주소를 전달하세요.');
    window.setTimeout(() => setCopiedInvite(false), 1800);
  };

  return (
    <div className="view-container">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {subTab === 'squad' ? '10인 소규모 파티 · 공유 보드' : '1.0 오픈런 체크리스트 · 스타터 가이드'}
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
              파티원 <strong className="num jade">{store.squadMembers.length} / 10명</strong>
            </span>
            <span className="inline-dot" />
            <span>
              오픈런 준비 <strong className="num gold">{completedCount}/{store.launchChecklist.length}</strong>
            </span>
          </div>
        </div>

        <div className="page-actions">
          <div className="segmented" role="tablist" aria-label="파티 및 오픈런 전환">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'squad'}
              className={`segmented-btn ${subTab === 'squad' ? 'active' : ''}`}
              onClick={() => setSubTab('squad')}
            >
              파티 · 공유 보드
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'launch'}
              className={`segmented-btn ${subTab === 'launch' ? 'active' : ''}`}
              onClick={() => setSubTab('launch')}
            >
              1.0 오픈런 · 스타터
            </button>
          </div>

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

      {subTab === 'squad' ? (
        <>
          <div className="two-col-split">
            {/* Left Column: Roster + Compact Join/Invite Card aligned cleanly with right Shared Board */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">파티원 스타터 및 진행 현황</h2>
                  <span className="panel-hint">최대 10명 전용 비공개 서버</span>
                </div>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>멤버</th>
                      <th>주력 스타터</th>
                      <th>상태</th>
                      <th className="right">진행</th>
                    </tr>
                  </thead>
                  <tbody>
                    {store.squadMembers.map((m, idx) => (
                      <tr key={m.id}>
                        <td className="cell-strong nowrap">{m.displayName}</td>
                        <td>{m.starterBuild}</td>
                        <td className="nowrap">
                          {isConnected ? (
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
                          ) : (
                            <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 13, color: 'var(--text-secondary)' }}>
                              <span className="status-dot" style={{ background: '#94a2ba' }} />
                              샘플 기록
                            </span>
                          )}
                        </td>
                        <td className="right num nowrap">
                          <span className="tag tag-gold">{m.currentAct}막 · {m.currentLevel}Lv</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              <section className="panel panel-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                    여유 슬롯 {10 - store.squadMembers.length}석 · 개인 데이터셋 즉시 분리 저장
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    계정별 비밀번호 로그인으로 지휘관·트리·시세알림·퀵슬롯을 안전하게 보관합니다.
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => store.setAuthModalOpen(true)}
                >
                  <Server size={13} />
                  {isConnected ? '계정 관리' : '서버 로그인'}
                </button>
              </section>
            </div>

            {/* Right: Shared Squad Knowledge Board with Segmented Filter Control */}
            <section className="panel">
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
                <div className="segmented" role="tablist" aria-label="공유 항목 종류 필터">
                  {(['all', 'poi', 'regex', 'snapshot', 'build'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={kindFilter === k}
                      className={`segmented-btn ${kindFilter === k ? 'active' : ''}`}
                      style={{ padding: '4px 10px', fontSize: 12.5 }}
                      onClick={() => setKindFilter(k)}
                    >
                      {k === 'all' ? '전체' : SHARED_KIND_LABEL[k]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                {filteredShared.map((item) => (
                  <div key={item.id} className="step-row" style={{ gridTemplateColumns: '1fr auto', alignItems: 'center' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className={`tag ${item.kind === 'poi' ? 'tag-gold' : item.kind === 'regex' ? 'tag-jade' : 'tag-quiet'}`}>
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
                ))}
              </div>
              <div className="panel-footer">
                <span>오리아스 5~6막 동선 · 정규식 · .build · 스냅샷 원클릭 공유</span>
              </div>
            </section>
          </div>

          {/* Bottom Balanced Panel: Self-Hosted Party Server & Sync Status */}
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
                <span style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--text-primary)', marginTop: 2 }}>
                  {hostDisplay}
                </span>
                <span className="kpi-meta">SQLite 암호화 비밀번호 로그인 · 초대코드 기반 비공개 운영</span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">소규모 파티 정원</span>
                <span className="kpi-value jade" style={{ fontSize: 20 }}>
                  {store.squadMembers.length} / 10명
                </span>
                <span className="kpi-meta">개인별 캐릭터·리그 데이터셋 무제한 생성 및 전환</span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">자동 동기화 항목</span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 3 }}>
                  <span className="tag tag-quiet">지휘관</span>
                  <span className="tag tag-quiet">빌드 트리</span>
                  <span className="tag tag-quiet">시세 알림</span>
                  <span className="tag tag-quiet">퀵슬롯</span>
                </div>
                <span className="kpi-meta">변경 후 1.5초 자동 저장 · 데스크톱/웹 동시 지원</span>
              </div>
            </div>
          </section>
        </>
      ) : (
        /* Sub-tab 2: 1.0 Launch 5-min Patch Checklist & Starter Track A/B/C Scorecard */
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
                  <span className={`tag ${c.group === 'patch_5min' ? 'tag-gold' : 'tag-jade'}`}>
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
