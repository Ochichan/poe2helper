import { useState } from 'react';
import { Check, Download, Server, ShieldAlert, Users } from 'lucide-react';
import { STARTER_SCORECARD } from '../data/squadData';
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

  const filteredShared =
    kindFilter === 'all'
      ? store.sharedItems
      : store.sharedItems.filter((item) => item.kind === kindFilter);

  const patchItems = store.launchChecklist.filter((c) => c.group === 'patch_5min');
  const prepItems = store.launchChecklist.filter((c) => c.group === 'prep_5day');
  const completedCount = store.launchChecklist.filter((c) => c.completed).length;

  return (
    <div className="view-container">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {subTab === 'squad' ? '10인 소규모 파티 · 공유 보드' : '1.0 오픈런 체크리스트 · 스타터 가이드'}
          </h1>
          <div className="inline-summary">
            <span>
              연결 서버 <strong className="mono">{store.serverUrl.replace(/^https?:\/\//, '')}</strong>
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
            onClick={() => store.setAuthModalOpen(true)}
          >
            <Server size={14} />
            {store.squadUser ? '계정 · 서버 관리' : '비밀번호 로그인'}
          </button>
        </div>
      </div>

      {subTab === 'squad' ? (
        <div className="two-col-split">
          {/* Left: Squad Roster (Max 10 Members) */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Users size={15} style={{ color: 'var(--gold)' }} />
                파티원 스타터 및 진행 현황
              </h2>
              <span className="panel-hint">최대 10명 전용 비공개 서버</span>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>멤버</th>
                  <th>주력 스타터</th>
                  <th className="right">진행</th>
                </tr>
              </thead>
              <tbody>
                {store.squadMembers.map((m) => (
                  <tr key={m.id}>
                    <td className="cell-strong nowrap">{m.displayName}</td>
                    <td>{m.starterBuild}</td>
                    <td className="right num nowrap">
                      <span className="tag tag-gold">{m.currentAct}막 · {m.currentLevel}Lv</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="panel-footer">
              <span>개인 데이터셋은 각자 비밀번호 로그인 계정에 분리 저장됩니다.</span>
            </div>
          </section>

          {/* Right: Shared Squad Knowledge Board */}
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
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(['all', 'poi', 'regex', 'snapshot', 'build'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`btn btn-sm ${kindFilter === k ? 'btn-chip-active' : 'btn-ghost'}`}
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
                      <span className="nowrap" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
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
                    className="btn btn-sm btn-gold-outline"
                    onClick={() => store.importSharedItem(item)}
                  >
                    <Download size={13} />
                    내 데이터셋에 담기
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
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
              <h2 className="panel-title">
                <ShieldAlert size={15} style={{ color: 'var(--gold)' }} />
                1.0 스타터 트랙 A·B·C 스코어카드
              </h2>
              <span className="panel-hint">0.1 복귀 베테랑 기준</span>
            </div>
            <div>
              {STARTER_SCORECARD.map((st) => (
                <div key={st.id} className="step-row" style={{ gridTemplateColumns: '1fr auto' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="step-title">{st.nameKo}</span>
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{st.classKo}</span>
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
