import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Lock, LogOut, RefreshCw, RotateCcw, Server, Trash2, UserPlus, X } from 'lucide-react';
import { isUnconfiguredDefaultLocalServer } from '../services/serverReachability';
import type { AppStore } from '../store/useAppStore';
import { hasPendingAuthImport } from './UniversalImportModal';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';

interface AuthModalProps {
  store: AppStore;
}

export function AuthModal({ store }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [serverInput, setServerInput] = useState(store.serverUrl);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [starterBuild, setStarterBuild] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [serverSectionOpen, setServerSectionOpen] = useState(false);
  const modalRef = useRef<HTMLDivElement | null>(null);

  useDismiss(store.authModalOpen, () => store.setAuthModalOpen(false), null);
  useModalFocus(store.authModalOpen, modalRef);

  useEffect(() => {
    if (store.authModalOpen) {
      const unconfigured = isUnconfiguredDefaultLocalServer(store.serverUrl, store.isDesktop);
      setServerInput(unconfigured ? '' : store.serverUrl);
      setServerSectionOpen(unconfigured || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(store.serverUrl.trim()));
      setError(null);
      setPassword('');
    }
  }, [store.authModalOpen, store.serverUrl, store.isDesktop]);

  if (!store.authModalOpen) return null;

  const isLocalDefaultServer = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(serverInput.trim());
  const backupMeta = store.squadSession?.preLoginBackupMeta ?? null;
  const backupSavedLabel = (() => {
    if (!backupMeta?.savedAt) return '';
    const ts = Date.parse(backupMeta.savedAt);
    return Number.isFinite(ts) ? new Date(ts).toLocaleString('ko-KR') : '';
  })();

  const preLoginBackupBanner = backupMeta ? (
    <div
      className="sub-card"
      role="status"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        borderColor: 'var(--gold-border)',
      }}
    >
      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--gold-bright)' }}>
        로그인 전 로컬 백업이 보관되어 있습니다
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
        {backupMeta.buildName} · 보관함 {backupMeta.savedBuildCount}개
        {backupMeta.mapRunCount > 0 ? ` · 맵 런 ${backupMeta.mapRunCount}건` : ''}
        {backupSavedLabel ? ` (${backupSavedLabel})` : ''}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-sm btn-gold-outline"
          onClick={() => {
            if (store.squadSession?.restorePreLoginBackup()) {
              store.setAuthModalOpen(false);
            }
          }}
        >
          <RotateCcw size={12} />
          로그인 전 로컬 백업 복원
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => store.squadSession?.clearPreLoginBackup()}
        >
          <Trash2 size={12} />
          백업 삭제
        </button>
      </div>
    </div>
  ) : null;

  const handleRetryConnection = async () => {
    setReconnecting(true);
    setError(null);
    try {
      const ok = await store.squadSession.refreshSquadData();
      if (ok) store.setAuthModalOpen(false);
    } finally {
      setReconnecting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!serverInput.trim()) {
      setError('파티 서버 주소를 입력해 주세요. (혼자 사용할 때는 로그인 없이 그대로 쓰시면 됩니다.)');
      return;
    }
    setLoading(true);
    try {
      if (mode === 'login') {
        await store.loginSquad(username, password, serverInput);
      } else {
        await store.registerSquad({
          username,
          displayName: displayName || username,
          password,
          inviteCode,
          starterBuild: starterBuild.trim() || store.pob2State.buildName || '1.0 스타터',
          serverUrlOverride: serverInput,
        });
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (/failed to fetch|networkerror|load failed|err_connection/i.test(rawMsg)) {
        setError('파티 서버에 연결할 수 없습니다. 파티장이 알려준 서버 주소를 확인하거나, 로그인 없이 그대로 사용하세요.');
      } else {
        setError(rawMsg);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="클라우드 동기화 및 파티 계정"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) store.setAuthModalOpen(false);
      }}
    >
      <div className="modal-card" ref={modalRef} tabIndex={-1}>
        <div className="panel-header">
          <h2 className="panel-title">
            {store.squadUser ? (
              <CheckCircle2 size={15} style={{ color: 'var(--jade)' }} />
            ) : mode === 'login' ? (
              <Lock size={15} style={{ color: 'var(--gold)' }} />
            ) : (
              <UserPlus size={15} style={{ color: 'var(--gold)' }} />
            )}
            {store.squadUser ? '내 파티 · 동기화 계정' : mode === 'login' ? '파티 · 동기화 로그인' : '새 계정 만들기 · 파티 합류'}
          </h2>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label="로그인 창 닫기"
            onClick={() => store.setAuthModalOpen(false)}
          >
            <X size={15} />
          </button>
        </div>

        {store.squadUser ? (
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="sub-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{store.squadUser.displayName}</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                아이디: <span className="mono">{store.squadUser.username}</span>
                {store.squadRoom ? ` · 현재 파티: ${store.squadRoom.name}` : ''}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                연결된 서버: <span className="mono">{store.serverUrl}</span>
              </div>
            </div>
            {store.datasets.length > 0 && (
              <label className="calc-field">
                활성 프로필 전환
                <select
                  className="select"
                  aria-label="계정 프로필 전환"
                  value={store.activeDatasetId}
                  onChange={(e) => store.switchDataset(e.target.value)}
                >
                  {store.datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      프로필: {ds.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {preLoginBackupBanner}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  void store.logoutSquad();
                  if (!hasPendingAuthImport()) {
                    store.setAuthModalOpen(false);
                  }
                }}
              >
                <LogOut size={13} />
                로그아웃
              </button>
              <button type="button" className="btn btn-primary" onClick={() => store.setAuthModalOpen(false)}>
                닫기
              </button>
            </div>
          </div>
        ) : (
          <form className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 13 }} onSubmit={(e) => void handleSubmit(e)}>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              로그인 없이도 모든 빌드·시세·감정 기능은 <strong>내 PC에 자동 저장</strong>됩니다. 친구와 파티 보드를 공유하거나 여러 PC에서 동기화할 때만 로그인하세요.
            </p>
            {preLoginBackupBanner}

            {store.squadToken && !store.squadUser && (
              <div
                className="sub-card"
                role="status"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  fontSize: 12,
                  color: 'var(--gold-bright)',
                }}
              >
                <span>저장된 로그인 세션이 있지만 서버({store.serverUrl})에 연결하지 못했습니다.</span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={reconnecting}
                    onClick={() => void handleRetryConnection()}
                  >
                    <RefreshCw size={12} className={reconnecting ? 'spin' : undefined} />
                    {reconnecting ? '재연결 중…' : '다시 연결 시도'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={reconnecting}
                    onClick={() => void store.logoutSquad()}
                  >
                    <LogOut size={12} />
                    저장된 세션 초기화
                  </button>
                </div>
              </div>
            )}

            <div className="segmented" role="tablist" aria-label="계정 로그인 또는 가입 선택" style={{ width: '100%' }}>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={`segmented-btn ${mode === 'login' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
              >
                로그인
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={`segmented-btn ${mode === 'register' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
              >
                새 계정 가입
              </button>
            </div>

            <div className="calc-grid">
              <label className="calc-field">
                아이디
                <input
                  className="input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="영문/한글 2~20자"
                  autoComplete="username"
                  minLength={2}
                  maxLength={24}
                  autoFocus
                  required
                />
              </label>
              <label className="calc-field">
                비밀번호
                <input
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="4자 이상"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  minLength={4}
                  required
                />
              </label>
            </div>

            {mode === 'register' && (
              <>
                <div className="calc-grid">
                  <label className="calc-field">
                    파티에 보일 닉네임
                    <input
                      className="input"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="예: 오치"
                    />
                  </label>
                  <label className="calc-field">
                    파티 초대코드 (선택)
                    <input
                      className="input mono"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="없으면 비워두세요"
                    />
                  </label>
                </div>
                <label className="calc-field">
                  이번 리그 주력 빌드 (선택)
                  <input
                    className="input"
                    value={starterBuild}
                    placeholder={store.pob2State.buildName || '예: 번개 화살 레인저'}
                    onChange={(e) => setStarterBuild(e.target.value)}
                  />
                </label>
              </>
            )}

            <details
              className="sub-card"
              open={serverSectionOpen}
              onToggle={(e) => setServerSectionOpen(e.currentTarget.open)}
              style={{ padding: '8px 10px' }}
            >
              <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Server size={12} /> 파티 서버 주소 설정 ({!serverInput.trim() ? '서버 주소 입력 필요' : isLocalDefaultServer ? `로컬 서버 · ${serverInput.replace(/^https?:\/\//, '')}` : serverInput.replace(/^https?:\/\//, '')})
              </summary>
              <label className="calc-field" style={{ marginTop: 8 }}>
                파티 · 동기화 서버 주소
                <input
                  className="input mono"
                  style={{ fontSize: 12 }}
                  value={serverInput}
                  onChange={(e) => setServerInput(e.target.value)}
                  placeholder="예: https://party.example.com (직접 켠 로컬 서버는 http://127.0.0.1:8787)"
                />
              </label>
              {!serverInput.trim() && (
                <p style={{ margin: '6px 0 0', fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                  파티장이 운영 중인 서버 주소를 입력하거나, 이 PC에서 직접 파티 서버를 켠 경우 <code className="mono">http://127.0.0.1:8787</code>을 입력하세요.
                </p>
              )}
            </details>

            {error && (
              <div style={{ fontSize: 12.5, color: '#f39595', background: 'var(--crimson-dim)', padding: '8px 11px', borderRadius: 6 }}>
                {error}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
              <button type="submit" className="btn btn-primary" style={{ flex: 1, minWidth: 140 }} disabled={loading}>
                {loading ? '연결 중…' : mode === 'login' ? '로그인' : '계정 만들고 시작'}
              </button>
              <button type="button" className="btn" onClick={() => store.setAuthModalOpen(false)}>
                로그인 없이 계속 쓰기
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
