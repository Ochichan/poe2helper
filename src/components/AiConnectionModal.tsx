import { useState } from 'react';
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

interface AiConnectionModalProps {
  store: AppStore;
}

export function AiConnectionModal({ store }: AiConnectionModalProps) {
  const [tab, setTab] = useState<'openai_siwc' | 'claude_cli' | 'byok'>('openai_siwc');
  const [openaiKeyDraft, setOpenaiKeyDraft] = useState('');
  const [anthropicKeyDraft, setAnthropicKeyDraft] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [errorKo, setErrorKo] = useState<string | null>(null);

  useDismiss(store.aiConnectionModalOpen, () => store.setAiConnectionModalOpen(false), null);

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
      <div className="modal-card ai-conn-modal">
        <div className="panel-header">
          <h2 className="panel-title">
            <KeyRound size={15} style={{ color: 'var(--gold)' }} />
            AI 프로바이더 연결 설정 (OS 키체인 보안 저장)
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
          <div className="a2ui-alert a2ui-alert-jade" role="note" style={{ fontSize: 12, lineHeight: 1.55 }}>
            <ShieldCheck size={14} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>보안 및 개인정보 안내</strong> · 로그인 토큰과 API 키는 내 PC의 OS 키체인에만 저장되며 개발자나 제3자 중계 서버로 전송되지 않습니다. 외부 계정을 연결하지 않아도 <strong>내장 오프라인 빌드 코치</strong>를 바로 사용할 수 있고, 게임 화면 캡처나 입력 전송 기능은 전혀 없습니다.
            </div>
          </div>

          <div className="segmented" style={{ width: '100%' }}>
            <button
              type="button"
              className={`segmented-btn ${tab === 'openai_siwc' ? 'active' : ''}`}
              style={{ flex: 1 }}
              onClick={() => {
                setTab('openai_siwc');
                setErrorKo(null);
              }}
            >
              ChatGPT 구독 (OAuth)
            </button>
            <button
              type="button"
              className={`segmented-btn ${tab === 'claude_cli' ? 'active' : ''}`}
              style={{ flex: 1 }}
              onClick={() => {
                setTab('claude_cli');
                setErrorKo(null);
              }}
            >
              Claude CLI (구독)
            </button>
            <button
              type="button"
              className={`segmented-btn ${tab === 'byok' ? 'active' : ''}`}
              style={{ flex: 1 }}
              onClick={() => {
                setTab('byok');
                setErrorKo(null);
              }}
            >
              API 키 · 로컬 모드
            </button>
          </div>

          {!auth.desktopRuntime && (
            <div className="a2ui-alert a2ui-alert-gold" role="note">
              <ShieldCheck size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                현재 웹 브라우저 미리보기 환경입니다. OAuth 로그인과 OS 키체인 저장은 <strong>데스크톱 앱(Windows/macOS)</strong>에서 활성화되며, 브라우저에서는 <strong>내장 로컬 빌드 코치</strong>로 모든 A2UI·계산기 기능을 테스트할 수 있습니다.
              </div>
            </div>
          )}

          {tab === 'openai_siwc' && (
            <div className="ai-conn-section">
              <div className="ai-conn-status-row">
                <div>
                  <strong style={{ fontSize: 13.5 }}>OpenAI &ldquo;Sign in with ChatGPT&rdquo; 구독 공유</strong>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                    별도 API 종량제 과금 없이 기존 ChatGPT Plus · Pro · Team 구독 한도(<code className="mono">chatgpt.tokens.use.direct</code>)로 PoE 2 빌드 코치를 호출합니다.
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
                    계정: <strong>{auth.openaiSiwcAccount ?? 'OpenAI 사용자'}</strong> · PKCE + OS 키체인 보관 중
                  </span>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy !== null}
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
                    <Terminal size={14} style={{ flexShrink: 0 }} /> Anthropic Claude Pro · Max · Ultra 로컬 CLI 샌드박스 브릿지
                  </strong>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                    유저 PC에 설치된 공식 <code className="mono">claude</code> CLI를 빈 샌드박스 디렉토리에서 실행해 별도 API 과금 없이 구독제를 사용합니다.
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
                  바이너리:{' '}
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
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                  보안 격리: 빈 작업 폴더(<code className="mono">ai-sandbox</code>) · 파일/쉘 도구 전면 차단(<code className="mono">--tools "" --disallowedTools Bash,Read,Write,Edit…</code>) · 1회성 Bearer 토큰 로컬 MCP 화이트리스트(11개 PoE 2 읽기/시뮬레이션 도구만 허용)
                </div>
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
                        'Claude CLI 구독 코치 활성화',
                        `최신 ${topClaude} 별칭 + PoE 2 읽기/시뮬레이션 MCP 샌드박스로 전환했습니다.`,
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
                      if (!(await writeClipboard('claude auth login'))) {
                        setErrorKo('클립보드 복사가 거부되었습니다. 터미널에 `claude auth login`을 직접 입력해 주세요.');
                        store.pushToast('crimson', '클립보드 복사 실패', '터미널에 `claude auth login`을 직접 입력해 주세요.');
                        return;
                      }
                      setErrorKo(null);
                      store.pushToast(
                        'gold',
                        '로그인 명령어 복사 완료',
                        '터미널에 `claude auth login`을 붙여넣어 로그인한 뒤 [다시 탐지]를 눌러 주세요.',
                      );
                    }}
                  >
                    <Copy size={12} />
                    `claude auth login` 복사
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
                  disabled={busy !== null}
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
                  Anthropic API 키 탭
                </button>
              </div>
            </div>
          )}

          {tab === 'byok' && (
            <div className="ai-conn-section" style={{ gap: 12 }}>
              <div className="ai-key-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 13 }}>OpenAI API 키 (BYOK)</strong>
                  <span className={`tag ${auth.openaiApiKeySet ? 'tag-jade' : 'tag-quiet'}`}>
                    {auth.openaiApiKeySet ? `저장됨 (${auth.openaiApiKeyHint})` : '미등록'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="password"
                    className="input mono"
                    style={{ flex: 1, fontSize: 12 }}
                    placeholder="sk-proj-..."
                    value={openaiKeyDraft}
                    onChange={(e) => setOpenaiKeyDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!openaiKeyDraft.trim() || busy !== null}
                    onClick={() => void handleSaveKey('openai_api')}
                  >
                    키체인 저장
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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 13 }}>Anthropic API 키 (Max/Ultra 월 크레딧 · Linked Billing)</strong>
                  <span className={`tag ${auth.anthropicApiKeySet ? 'tag-jade' : 'tag-quiet'}`}>
                    {auth.anthropicApiKeySet ? `저장됨 (${auth.anthropicApiKeyHint})` : '미등록'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="password"
                    className="input mono"
                    style={{ flex: 1, fontSize: 12 }}
                    placeholder="sk-ant-..."
                    value={anthropicKeyDraft}
                    onChange={(e) => setAnthropicKeyDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!anthropicKeyDraft.trim() || busy !== null}
                    onClick={() => void handleSaveKey('anthropic_api')}
                  >
                    키체인 저장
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

              <div className="ai-key-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div>
                    <strong style={{ fontSize: 13 }}>내장 로컬 빌드 코치 (오프라인 무료)</strong>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      외부 계정 없이 실측 PoB2 계산기 + A2UI v1.0 카드/폼 워크플로우를 즉시 실행합니다.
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
                    {store.aiSettings.provider === 'local_coach' ? '사용 중' : '로컬 모드 선택'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {errorKo && (
            <div className="a2ui-alert a2ui-alert-crimson" role="alert">
              {errorKo}
            </div>
          )}

          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={13} style={{ color: 'var(--jade)', flexShrink: 0 }} />
            모든 OAuth 토큰과 API 키는 OS 키체인(macOS Keychain / Windows Credential Manager)에 보관되며 브라우저 저장소에 평문으로 기록되지 않습니다.
          </div>
        </div>
      </div>
    </div>
  );
}
