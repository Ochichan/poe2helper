import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  LogIn,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';

interface AiConnectionModalProps {
  store: AppStore;
}

export function AiConnectionModal({ store }: AiConnectionModalProps) {
  const [tab, setTab] = useState<'openai_siwc' | 'claude_cli' | 'byok'>('openai_siwc');
  const [openaiKeyDraft, setOpenaiKeyDraft] = useState('');
  const [anthropicKeyDraft, setAnthropicKeyDraft] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [errorKo, setErrorKo] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);

  useDismiss(store.aiConnectionModalOpen, () => store.setAiConnectionModalOpen(false), null);
  useModalFocus(store.aiConnectionModalOpen, modalRef);

  useEffect(() => {
    if (!store.aiConnectionModalOpen) {
      setOpenaiKeyDraft('');
      setAnthropicKeyDraft('');
      setErrorKo(null);
    }
  }, [store.aiConnectionModalOpen]);

  if (!store.aiConnectionModalOpen) return null;

  const auth = store.aiAuthStatus;

  const handleSiwcLogin = async () => {
    setErrorKo(null);
    setBusy('siwc');
    try {
      await store.loginAiOpenAiSiwc();
    } catch (err) {
      setErrorKo(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSaveKey = async (provider: 'openai_api' | 'anthropic_api') => {
    const val = provider === 'openai_api' ? openaiKeyDraft.trim() : anthropicKeyDraft.trim();
    if (!val) return;
    setErrorKo(null);
    setBusy(provider);
    try {
      await store.saveAiProviderApiKey(provider, val);
      if (provider === 'openai_api') setOpenaiKeyDraft('');
      else setAnthropicKeyDraft('');
    } catch (err) {
      setErrorKo(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async (provider: 'openai_siwc' | 'openai_api' | 'anthropic_api') => {
    setErrorKo(null);
    setBusy(`del-${provider}`);
    try {
      await store.disconnectAiProviderAccount(provider);
    } catch (err) {
      setErrorKo(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleProbe = async () => {
    setErrorKo(null);
    setBusy('probe');
    try {
      await store.refreshAiAuthStatus();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="AI 구독 및 API 연결 설정"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) store.setAiConnectionModalOpen(false);
      }}
    >
      <div className="modal-card ai-conn-modal" ref={modalRef} tabIndex={-1}>
        <div className="panel-header">
          <h2 className="panel-title">
            <KeyRound size={15} style={{ color: 'var(--gold)' }} />
            AI 코치 연결 설정
          </h2>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label="AI 연결 설정 창 닫기"
            onClick={() => store.setAiConnectionModalOpen(false)}
          >
            <X size={15} />
          </button>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="sub-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <strong style={{ fontSize: 13.5 }}>무료 내장 빌드 코치 (계정 로그인 불필요)</strong>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                스타터 비교, 장비/저항 점검, 패시브 추천 카드를 로그인 없이 무료로 바로 쓸 수 있습니다.
              </div>
            </div>
            <button
              type="button"
              className={`btn btn-sm ${store.aiSettings.provider === 'local_coach' ? 'btn-jade' : ''}`}
              onClick={() => {
                store.updateAiSettings({ provider: 'local_coach', model: 'poe2-local-coach' });
                store.setAiConnectionModalOpen(false);
              }}
            >
              {store.aiSettings.provider === 'local_coach' ? '현재 사용 중' : '무료 코치로 전환'}
            </button>
          </div>

          <div className="segmented" role="tablist" aria-label="AI 연결 방식 선택" style={{ width: '100%', flexWrap: 'wrap' }}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'openai_siwc'}
              className={`segmented-btn ${tab === 'openai_siwc' ? 'active' : ''}`}
              style={{ flex: 1, whiteSpace: 'nowrap' }}
              onClick={() => {
                setTab('openai_siwc');
                setErrorKo(null);
              }}
            >
              ChatGPT 로그인
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'byok'}
              className={`segmented-btn ${tab === 'byok' ? 'active' : ''}`}
              style={{ flex: 1, whiteSpace: 'nowrap' }}
              onClick={() => {
                setTab('byok');
                setErrorKo(null);
              }}
            >
              API 키 입력
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'claude_cli'}
              className={`segmented-btn ${tab === 'claude_cli' ? 'active' : ''}`}
              style={{ flex: 1, whiteSpace: 'nowrap' }}
              onClick={() => {
                setTab('claude_cli');
                setErrorKo(null);
              }}
            >
              Claude CLI
            </button>
          </div>

          {!auth.desktopRuntime && (
            <div className="a2ui-alert a2ui-alert-gold" role="note">
              <ShieldCheck size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                현재 웹 미리보기 환경입니다. ChatGPT·API 키 연결은 <strong>데스크톱 앱(Windows/macOS)</strong>에서 동작하며, 웹에서는 <strong>무료 내장 코치</strong>를 바로 사용하실 수 있습니다.
              </div>
            </div>
          )}

          {tab === 'openai_siwc' && (
            <div className="ai-conn-section">
              <div className="ai-conn-status-row">
                <div>
                  <strong style={{ fontSize: 13.5 }}>ChatGPT Plus · Pro 계정으로 1클릭 로그인</strong>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                    별도 API 요금 없이 기존 ChatGPT 유료 구독으로 자유로운 PoE 2 빌드 질문과 번역 기능을 사용합니다.
                  </div>
                </div>
                <span className={`tag ${auth.openaiSiwcConnected && auth.openaiSiwcPlanUsageGranted ? 'tag-jade' : 'tag-quiet'}`}>
                  {auth.openaiSiwcConnected
                    ? auth.openaiSiwcPlanUsageGranted
                      ? '구독 연결됨'
                      : '권한 미부여'
                    : '미연결'}
                </span>
              </div>

              {auth.openaiSiwcConnected && (
                <div className="ai-conn-detail">
                  <CheckCircle2 size={14} style={{ color: 'var(--jade)' }} />
                  <span>
                    연결된 계정: <strong>{auth.openaiSiwcAccount ?? 'ChatGPT 사용자'}</strong> (내 PC 안전 보관)
                  </span>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy !== null || !auth.desktopRuntime}
                  onClick={() => void handleSiwcLogin()}
                >
                  {busy === 'siwc' ? <Loader2 size={13} className="spin" /> : <LogIn size={13} />}
                  {auth.openaiSiwcConnected ? 'ChatGPT 다시 로그인' : 'ChatGPT로 1클릭 로그인'}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void openAllowedExternalUrl('https://chatgpt.com/settings/usage')}
                >
                  <ExternalLink size={12} />
                  구독 사용량 설정
                </button>
                {auth.openaiSiwcConnected && (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy !== null || store.aiModelsLoading}
                    onClick={() => void store.refreshAiModels('openai_siwc')}
                  >
                    <RefreshCw size={12} className={store.aiModelsLoading ? 'spin' : ''} />
                    최신 모델 동기화 ({store.aiModels.filter((m) => m.provider === 'openai_siwc').length})
                  </button>
                )}
                {auth.openaiSiwcConnected && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy !== null}
                    onClick={() => void handleDisconnect('openai_siwc')}
                  >
                    <Trash2 size={12} />
                    연결 해제
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'claude_cli' && (
            <div className="ai-conn-section">
              <div className="ai-conn-status-row">
                <div>
                  <strong style={{ fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Terminal size={14} style={{ flexShrink: 0 }} /> Claude 구독 연결 (개발자용 CLI 설치 필요)
                  </strong>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                    PC에 Claude Code CLI가 설치된 경우 구독 요금제로 바로 연동합니다. 일반 게이머는 위 <strong>ChatGPT 1클릭 로그인</strong>이 훨씬 간편합니다.
                  </div>
                </div>
                <span
                  className={`tag ${
                    auth.claudeCli.installed && auth.claudeCli.loggedIn
                      ? 'tag-jade'
                      : auth.claudeCli.installed
                        ? 'tag-gold'
                        : 'tag-quiet'
                  }`}
                >
                  {auth.claudeCli.installed && auth.claudeCli.loggedIn
                    ? `구독 연결됨${auth.claudeCli.planTier ? ` · ${auth.claudeCli.planTier}` : ''}`
                    : auth.claudeCli.installed
                      ? '로그인 필요'
                      : '미설치'}
                </span>
              </div>

              <div className="ai-conn-detail" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                <div>
                  설치 상태:{' '}
                  <strong>
                    {auth.claudeCli.installed
                      ? `${auth.claudeCli.version ?? '설치됨'} (${auth.claudeCli.binaryPath})`
                      : '감지되지 않음'}
                  </strong>
                </div>
                {auth.claudeCli.loggedIn && (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={13} style={{ color: 'var(--jade)' }} />
                    <span>
                      계정: <strong>{auth.claudeCli.accountEmail ?? 'Claude 구독 사용자'}</strong>
                      {auth.claudeCli.subscriptionType ? ` (${auth.claudeCli.subscriptionType})` : ''}
                    </span>
                  </div>
                )}
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{auth.claudeCli.stage2Note}</div>
                <details style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                  <summary style={{ cursor: 'pointer' }}>보안 격리 방식 자세히 보기</summary>
                  <div style={{ marginTop: 4 }}>
                    빈 작업 폴더(<code className="mono">ai-sandbox</code>)에서 파일/쉘 접근을 차단하고 PoE 2 빌드 읽기·계산 도구만 허용합니다.
                  </div>
                </details>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {auth.claudeCli.installed && auth.claudeCli.loggedIn && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      const topClaude =
                        store.aiModels.find((m) => m.provider === 'claude_cli')?.id ?? 'sonnet';
                      store.updateAiSettings({ provider: 'claude_cli', model: topClaude });
                      store.setAiConnectionModalOpen(false);
                      store.pushToast(
                        'jade',
                        'Claude 구독 코치 활성화',
                        `최신 ${topClaude} 모델과 PoE 2 안전 실행 모드로 전환했습니다.`,
                      );
                    }}
                  >
                    <Sparkles size={12} />
                    Claude 구독으로 사용하기
                  </button>
                )}
                {auth.claudeCli.installed && !auth.claudeCli.loggedIn && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={async () => {
                      const ok = await writeClipboard('claude auth login');
                      store.pushToast(
                        ok ? 'gold' : 'crimson',
                        ok ? '로그인 명령어 복사 완료' : '명령어 복사 실패',
                        ok
                          ? '터미널에 claude auth login 을 붙여넣어 로그인한 뒤 [다시 탐지]를 눌러 주세요.'
                          : '터미널에 claude auth login 을 직접 입력해 주세요.',
                      );
                    }}
                  >
                    <Copy size={12} />
                    로그인 명령어 복사
                  </button>
                )}
                {!auth.claudeCli.installed && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void openAllowedExternalUrl('https://code.claude.com/docs/en/overview')}
                  >
                    <ExternalLink size={12} />
                    Claude Code CLI 설치 가이드
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={busy !== null || !auth.desktopRuntime}
                  onClick={() => void handleProbe()}
                >
                  {busy === 'probe' ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
                  로컬 Claude CLI 다시 탐지
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setTab('byok')}
                >
                  API 키 입력 탭
                </button>
              </div>
            </div>
          )}

          {tab === 'byok' && (
            <div className="ai-conn-section" style={{ gap: 12 }}>
              <div className="ai-key-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13 }}>OpenAI API 키 (사용량만큼 과금)</strong>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => void openAllowedExternalUrl('https://platform.openai.com/api-keys')}
                    >
                      <ExternalLink size={11} /> 키 발급 페이지
                    </button>
                    <span className={`tag ${auth.openaiApiKeySet ? 'tag-jade' : 'tag-quiet'}`}>
                      {auth.openaiApiKeySet ? `저장됨 (${auth.openaiApiKeyHint})` : '미등록'}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input
                    type="password"
                    aria-label="OpenAI API 키"
                    className="input mono"
                    style={{ flex: '1 1 180px', minWidth: 0, fontSize: 12 }}
                    placeholder={auth.desktopRuntime ? 'sk-proj-...' : '데스크톱 앱에서 안전하게 저장'}
                    disabled={!auth.desktopRuntime}
                    value={openaiKeyDraft}
                    onChange={(e) => setOpenaiKeyDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!openaiKeyDraft.trim() || busy !== null || !auth.desktopRuntime}
                    onClick={() => void handleSaveKey('openai_api')}
                  >
                    안전하게 저장
                  </button>
                  {auth.openaiApiKeySet && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={busy !== null}
                      onClick={() => void handleDisconnect('openai_api')}
                    >
                      삭제
                    </button>
                  )}
                </div>
              </div>

              <div className="ai-key-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13 }}>Claude (Anthropic) API 키</strong>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => void openAllowedExternalUrl('https://console.anthropic.com/settings/keys')}
                    >
                      <ExternalLink size={11} /> 키 발급 페이지
                    </button>
                    <span className={`tag ${auth.anthropicApiKeySet ? 'tag-jade' : 'tag-quiet'}`}>
                      {auth.anthropicApiKeySet ? `저장됨 (${auth.anthropicApiKeyHint})` : '미등록'}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input
                    type="password"
                    aria-label="Anthropic Claude API 키"
                    className="input mono"
                    style={{ flex: '1 1 180px', minWidth: 0, fontSize: 12 }}
                    placeholder={auth.desktopRuntime ? 'sk-ant-...' : '데스크톱 앱에서 안전하게 저장'}
                    disabled={!auth.desktopRuntime}
                    value={anthropicKeyDraft}
                    onChange={(e) => setAnthropicKeyDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!anthropicKeyDraft.trim() || busy !== null || !auth.desktopRuntime}
                    onClick={() => void handleSaveKey('anthropic_api')}
                  >
                    안전하게 저장
                  </button>
                  {auth.anthropicApiKeySet && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={busy !== null}
                      onClick={() => void handleDisconnect('anthropic_api')}
                    >
                      삭제
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {errorKo && (
            <div className="a2ui-alert a2ui-alert-crimson" role="alert">
              {errorKo}
            </div>
          )}

          <details style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            <summary style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={13} style={{ color: 'var(--jade)' }} />
              로그인 정보는 내 PC에만 안전하게 보관됩니다 (보안 안내)
            </summary>
            <p style={{ margin: '6px 0 0', lineHeight: 1.5 }}>
              모든 로그인 토큰과 API 키는 운영체제 보안 저장소(macOS Keychain / Windows 자격 증명 관리자)에만 암호화 저장되며 외부 중계 서버로 전송되지 않습니다.
            </p>
          </details>
        </div>
      </div>
    </div>
  );
}
