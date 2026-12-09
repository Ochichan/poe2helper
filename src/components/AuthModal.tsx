import { useState, type FormEvent } from 'react';
import { Lock, Server, UserPlus, X } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import { useDismiss } from './useDismiss';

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
  const [starterBuild, setStarterBuild] = useState('소서리스 아크 번개 주문 스타터');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useDismiss(store.authModalOpen, () => store.setAuthModalOpen(false), null);

  if (!store.authModalOpen) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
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
          starterBuild,
          serverUrlOverride: serverInput,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="파티 및 동기화 서버 로그인"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) store.setAuthModalOpen(false);
      }}
    >
      <div className="modal-card">
        <div className="panel-header">
          <h2 className="panel-title">
            {mode === 'login' ? <Lock size={15} style={{ color: 'var(--gold)' }} /> : <UserPlus size={15} style={{ color: 'var(--gold)' }} />}
            {mode === 'login' ? '개인 데이터셋 로그인' : '새 계정 만들기 · 파티 합류'}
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

        <form className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 13 }} onSubmit={(e) => void handleSubmit(e)}>
          <div className="segmented" style={{ width: '100%' }}>
            <button
              type="button"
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

          <label className="calc-field">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Server size={12} /> 동기화 · 공유 서버 주소
            </span>
            <input
              className="input mono"
              style={{ fontSize: 12 }}
              value={serverInput}
              onChange={(e) => setServerInput(e.target.value)}
              placeholder="http://127.0.0.1:8787 또는 공개 서버 URL"
              required
            />
          </label>

          <div className="calc-grid">
            <label className="calc-field">
              아이디
              <input
                className="input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="영문/한글 2~20자"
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
                required
              />
            </label>
          </div>

          {mode === 'register' && (
            <>
              <div className="calc-grid">
                <label className="calc-field">
                  표시 닉네임
                  <input
                    className="input"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="파티원에게 보일 이름"
                  />
                </label>
                <label className="calc-field">
                  파티 초대코드 (공개 서버는 비워두기 가능)
                  <input
                    className="input mono"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="예: wraeclast10 또는 방 코드"
                  />
                </label>
              </div>
              <label className="calc-field">
                1.0 주력 스타터 빌드
                <input
                  className="input"
                  value={starterBuild}
                  onChange={(e) => setStarterBuild(e.target.value)}
                />
              </label>
            </>
          )}

          {error && (
            <div style={{ fontSize: 12.5, color: '#f39595', background: 'var(--crimson-dim)', padding: '8px 11px', borderRadius: 6 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={loading}>
              {loading ? '연결 중...' : mode === 'login' ? '비밀번호로 들어가기' : '계정 생성 및 저장 시작'}
            </button>
            <button type="button" className="btn" onClick={() => store.setAuthModalOpen(false)}>
              오프라인 사용
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
