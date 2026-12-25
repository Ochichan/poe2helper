import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  formatBytes,
  formatSha256Preview,
  formatUpdateDiagnostics,
  GITHUB_RELEASES_LATEST_URL,
  installModeLabelKo,
  type AppUpdaterController,
} from '../services/appUpdater';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { isTauriRuntime, writeClipboard } from '../services/nativeBridge';
import { AiMarkdown } from './AiMarkdown';
import { useDismiss } from './useDismiss';
import { useModalFocus } from './useModalFocus';

interface UpdateModalProps {
  updater: AppUpdaterController;
  hasUnsentDrafts?: boolean;
}

function formatPublishedDateKo(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

function failureStageLabelKo(stage: AppUpdaterController['lastFailureStage']): string {
  switch (stage) {
    case 'checking':
      return '릴리스 확인';
    case 'downloading':
      return '파일 다운로드';
    case 'verifying':
      return 'SHA-256 검증';
    case 'installing':
      return '설치 및 재시작';
    default:
      return '없음';
  }
}

export function UpdateModal({ updater, hasUnsentDrafts }: UpdateModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [diagnosticsCopied, setDiagnosticsCopied] = useState(false);
  const [discardDrafts, setDiscardDrafts] = useState(false);
  useEffect(() => {
    setDiscardDrafts(false);
    setDiagnosticsCopied(false);
  }, [updater.modalOpen, updater.checkResult]);
  useDismiss(updater.modalOpen && !updater.installing, updater.closeModal, null);
  useModalFocus(updater.modalOpen, modalRef);

  if (!updater.modalOpen) return null;

  const result = updater.checkResult;
  const publishedDate = formatPublishedDateKo(result?.publishedAt);
  const releasesHref = result?.releaseUrl || GITHUB_RELEASES_LATEST_URL;
  const isWindows =
    result?.installMode === 'windows_nsis' || result?.installMode === 'windows_portable';
  const isDesktop = isTauriRuntime();
  const showWebInfoOnly = !isDesktop && !result && !updater.checking && !updater.installing && !updater.installResult;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="앱 업데이트 확인 및 설치"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !updater.installing) {
          updater.closeModal();
        }
      }}
    >
      <div className="modal-card update-modal" ref={modalRef} tabIndex={-1}>
        <div className="panel-header">
          <h2 className="panel-title">
            <Download size={15} style={{ color: 'var(--gold)' }} />
            {showWebInfoOnly ? '버전 안내 · 데스크톱 앱 다운로드' : '앱 업데이트 확인 · 자동 설치'}
          </h2>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label="업데이트 창 닫기"
            disabled={updater.installing}
            onClick={updater.closeModal}
          >
            <X size={15} />
          </button>
        </div>

        {showWebInfoOnly ? (
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="update-version-row">
              <div className="update-version-badges">
                <span className="tag tag-jade mono">웹 최신 버전 v{updater.currentVersion}</span>
                <span className="tag tag-quiet">브라우저 자동 반영</span>
              </div>
            </div>
            <div className="sub-card" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
              <strong style={{ color: 'var(--text-primary)' }}>웹 버전은 새로고침만으로 항상 최신 버전을 사용합니다</strong>
              <div>
                게임 로그(<code>Client.txt</code>) 자동 구역 추적, PoE 2 폴더 원클릭 필터·<code>.build</code> 설치, 게임 위 투명·클릭통과 <strong>제작 가이드 오버레이</strong>, 미니 창(HUD), ChatGPT 구독 연결은 Windows/macOS 데스크톱 앱에서 사용할 수 있습니다.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void openAllowedExternalUrl(releasesHref)}
              >
                <ExternalLink size={14} />
                데스크톱 앱 받기 (GitHub 릴리스)
              </button>
              <button type="button" className="btn" onClick={updater.closeModal}>
                닫기
              </button>
            </div>
          </div>
        ) : (
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div className="update-version-row">
            <div className="update-version-badges">
              <span className="tag tag-quiet mono">현재 v{updater.currentVersion}</span>
              {result && (
                <>
                  <ArrowRight size={13} style={{ color: 'var(--text-muted)' }} />
                  <span
                    className={`tag mono ${result.updateAvailable ? 'tag-gold' : 'tag-jade'}`}
                  >
                    최신 v{result.latestVersion}
                  </span>
                </>
              )}
              {result?.updateAvailable ? (
                <span className="tag tag-gold">새 버전 있음</span>
              ) : result ? (
                <span className="tag tag-jade">최신 상태</span>
              ) : null}
              {result?.isDevBuild && <span className="tag tag-quiet">개발 빌드</span>}
            </div>
            {publishedDate && (
              <span className="update-published-date">게시일: {publishedDate}</span>
            )}
          </div>

          {result?.isDevBuild && (
            <div className="a2ui-alert a2ui-alert-gold" role="note" style={{ fontSize: 12 }}>
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                현재 개발 빌드(또는 앱 번들 외부 실행)입니다. macOS에서는 검증된 DMG가 열리며,
                직접 덮어쓰기 대신 응용 프로그램 폴더로 복사해 테스트할 수 있습니다.
              </div>
            </div>
          )}

          {result?.fallbackReason && (
            <div className="a2ui-alert a2ui-alert-gold" role="note" style={{ fontSize: 12 }}>
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>{result.fallbackReason}</div>
            </div>
          )}

          {(updater.checkError || updater.installError) && (
            <div className="a2ui-alert a2ui-alert-crimson" role="alert" style={{ fontSize: 12.5 }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>{updater.installError ?? updater.checkError}</div>
            </div>
          )}

          {updater.startupUpdateStatus?.lastStage === 'failed' && (
            <div className="a2ui-alert a2ui-alert-crimson" role="alert" style={{ fontSize: 12.5 }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                이전 업데이트가 실패했습니다 (오류 코드: {updater.startupUpdateStatus.errorCode ?? 'unknown'}).
                {updater.startupUpdateStatus.backupPending
                  ? ' 원본 실행 파일 백업이 남아 있습니다.'
                  : ' 검증된 파일과 수동 복구 안내를 확인해 주세요.'}
                {' '}진단 정보 복사로 시도 ID와 실패 단계를 전달할 수 있습니다.
              </div>
            </div>
          )}

          {updater.modeSwitchRequired && (
            <div className="a2ui-alert a2ui-alert-gold" role="note" style={{ fontSize: 12.5 }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                현재 실행 방식은 {updater.detectedInstallMode ? installModeLabelKo(updater.detectedInstallMode) : '확인 불가'}입니다.
                다른 설치 방식으로 전환하면 실행 중인 복사본을 안전하게 특정할 수 없어 자동 설치하지 않습니다.
                GitHub 릴리스에서 직접 전환해 주세요.
              </div>
            </div>
          )}

          {updater.installResult && (
            <div className="a2ui-alert a2ui-alert-jade" role="status" style={{ fontSize: 12.5 }}>
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>{updater.installResult.messageKo}</div>
            </div>
          )}

          {updater.startupUpdateStatus?.lastStage === 'startup_confirmed' && (
            <div className="a2ui-alert a2ui-alert-jade" role="status" style={{ fontSize: 12.5 }}>
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                v{updater.startupUpdateStatus.targetVersion} 시작을 확인했습니다.
                {updater.startupUpdateStatus.backupPending ? ' 백업 정리가 아직 필요합니다.' : ' 이전 실행 파일 백업도 안전하게 정리했습니다.'}
              </div>
            </div>
          )}

          {updater.checking && (
            <div className="update-checking-box">
              <RefreshCw size={14} className="spin" />
              <span>GitHub에서 최신 버전과 보안 무결성을 확인하는 중입니다...</span>
            </div>
          )}

          {(updater.lastCheckedAt || updater.lastFailureStage) && (
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }} role="status">
              {updater.lastCheckedAt
                ? `마지막 ${updater.lastCheckSource === 'automatic' ? '자동' : '수동'} 확인: ${new Date(updater.lastCheckedAt).toLocaleString('ko-KR')}`
                : '완료된 업데이트 확인 기록 없음'}
              {updater.lastFailureStage ? ` · 실패 단계: ${failureStageLabelKo(updater.lastFailureStage)}` : ''}
            </div>
          )}

          {result && (
            <details className="sub-card" style={{ padding: '8px 12px' }}>
              <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--text-secondary)' }}>
                설치 파일 · 보안 무결성 정보 보기
              </summary>
              <div className="update-meta-card" style={{ marginTop: 8 }}>
                <div className="update-meta-row">
                  <span className="update-meta-label">설치 방식</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="update-meta-val">{installModeLabelKo(result.installMode)}</span>
                    {isWindows && !updater.installing && (
                      <div className="segmented" role="group" aria-label="Windows 설치 방식 선택" style={{ padding: 2 }}>
                        <button
                          type="button"
                          aria-pressed={result.installMode === 'windows_nsis'}
                          className={`segmented-btn ${result.installMode === 'windows_nsis' ? 'active' : ''}`}
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          disabled={updater.checking}
                          onClick={() => void updater.runManualCheck('windows_nsis')}
                        >
                          설치형
                        </button>
                        <button
                          type="button"
                          aria-pressed={result.installMode === 'windows_portable'}
                          className={`segmented-btn ${result.installMode === 'windows_portable' ? 'active' : ''}`}
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          disabled={updater.checking}
                          onClick={() => void updater.runManualCheck('windows_portable')}
                        >
                          포터블
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {result.assetName && (
                  <div className="update-meta-row">
                    <span className="update-meta-label">배포 파일</span>
                    <span className="update-meta-val mono">
                      {result.assetName}
                      {result.assetSize ? ` (${formatBytes(result.assetSize)})` : ''}
                    </span>
                  </div>
                )}
                <div className="update-meta-row">
                  <span className="update-meta-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <ShieldCheck size={12} style={{ color: 'var(--jade)' }} /> SHA-256
                  </span>
                  <span
                    className="update-meta-val mono"
                    title={result.expectedSha256 ?? undefined}
                  >
                    {formatSha256Preview(result.expectedSha256)}
                  </span>
                </div>
              </div>
            </details>
          )}

          {result?.updateAvailable && !result.canAutoInstall && (
            <div className="a2ui-alert a2ui-alert-gold" role="note" style={{ fontSize: 12 }}>
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                {!result.expectedSha256
                  ? '릴리스의 SHA256SUMS.txt에서 이 파일의 무결성 해시를 찾지 못해 보안상 자동 설치를 비활성화했습니다. GitHub에서 직접 확인해 주세요.'
                  : '현재 플랫폼은 원클릭 자동 설치를 지원하지 않습니다. 아래 GitHub 릴리스 링크에서 직접 내려받아 주세요.'}
              </div>
            </div>
          )}

          {updater.progress && (updater.installing || updater.progress.stage === 'error') && (
            <div className="update-progress-box" aria-live="polite">
              <div className="update-progress-head">
                <span>{updater.progress.messageKo}</span>
                <span className="mono">
                  {updater.progress.percent}%
                  {updater.progress.totalBytes
                    ? ` · ${formatBytes(updater.progress.downloadedBytes)} / ${formatBytes(updater.progress.totalBytes)}`
                    : updater.progress.downloadedBytes > 0
                      ? ` · ${formatBytes(updater.progress.downloadedBytes)}`
                      : ''}
                </span>
              </div>
              <div
                className="progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={updater.progress.percent}
              >
                <div
                  className={`progress-fill ${
                    updater.progress.stage === 'error'
                      ? 'crimson'
                      : updater.progress.stage === 'installing'
                        ? 'jade'
                        : ''
                  }`}
                  style={{ width: `${updater.progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {result && (
            <div className="update-notes-box">
              <div className="update-notes-title">릴리스 노트</div>
              <div className="update-notes-scroll">
                {result.releaseNotes.trim() ? (
                  <AiMarkdown content={result.releaseNotes} />
                ) : (
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
                    별도 릴리스 노트가 비어 있습니다. 전체 변경 사항은
                    GitHub 릴리스 페이지에서 확인할 수 있습니다.
                  </p>
                )}
              </div>
            </div>
          )}

          {hasUnsentDrafts && result?.updateAvailable && result.canAutoInstall && !updater.modeSwitchRequired && !updater.installResult && (
            <label className="sub-card" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: 12.5 }}>
              <input type="checkbox" checked={discardDrafts} disabled={updater.installing} style={{ marginTop: 2 }}
                onChange={event => setDiscardDrafts(event.target.checked)} />
              <span>다시 시작하면 보내지 않은 AI 질문이 사라집니다. 초안을 버리고 업데이트하겠습니다.</span>
            </label>
          )}
          <div className="update-actions-row">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {result?.updateAvailable && result.canAutoInstall && !updater.installResult && !updater.modeSwitchRequired && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={updater.installing || updater.checking || (hasUnsentDrafts && !discardDrafts)}
                  onClick={() => void updater.startInstall()}
                >
                  <Download size={14} />
                  {updater.installing ? '업데이트 진행 중...' : '지금 업데이트 및 재시작'}
                </button>
              )}
              {result?.updateAvailable && !updater.installing && !updater.installResult && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={updater.skipCurrentUpdate}
                >
                  이 버전 건너뛰기
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                disabled={updater.checking || updater.installing}
                onClick={() => void updater.runManualCheck()}
              >
                <RefreshCw size={13} />
                다시 확인
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void openAllowedExternalUrl(releasesHref)}
              >
                <ExternalLink size={13} />
                GitHub에서 직접 받기
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  void writeClipboard(formatUpdateDiagnostics(updater)).then((copied) => {
                    setDiagnosticsCopied(copied);
                  });
                }}
              >
                {diagnosticsCopied ? '진단 정보 복사됨' : '진단 정보 복사'}
              </button>
            </div>

            <label className="update-autocheck-label">
              <input
                type="checkbox"
                checked={updater.autoCheck}
                disabled={updater.installing}
                onChange={(e) => updater.toggleAutoCheck(e.target.checked)}
              />
              <span>앱 시작 시 자동 확인</span>
            </label>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
