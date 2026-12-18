import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UpdateModal } from '../src/components/UpdateModal';
import type { AppUpdaterController } from '../src/services/appUpdater';
import type { AppUpdateCheckResult } from '../src/services/nativeBridge';

function baseResult(overrides: Partial<AppUpdateCheckResult> = {}): AppUpdateCheckResult {
  return {
    currentVersion: '1.0.3',
    latestVersion: '1.0.4',
    updateAvailable: true,
    releaseUrl: 'https://github.com/Ochichan/poe2helper/releases/tag/v1.0.4',
    publishedAt: '2026-12-14T00:00:00Z',
    releaseNotes: '### 주요 개선\n- **SHA-256 검증** 기반 원클릭 업데이트\n- <script>alert(1)</script> 무력화 확인',
    assetName: 'Wraeclast-Ledger-macos-arm64.dmg',
    assetUrl:
      'https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/Wraeclast-Ledger-macos-arm64.dmg',
    assetSize: 45 * 1024 * 1024,
    expectedSha256: '1234567890abcdef'.repeat(4),
    installMode: 'macos_dmg',
    canAutoInstall: true,
    isDevBuild: false,
    fallbackReason: null,
    ...overrides,
  };
}

function controllerFixture(overrides: Partial<AppUpdaterController> = {}): AppUpdaterController {
  return {
    modalOpen: true,
    checking: false,
    checkResult: baseResult(),
    suppressedBySkip: false,
    checkError: null,
    installing: false,
    installResult: null,
    installError: null,
    progress: null,
    autoCheck: true,
    skippedVersion: null,
    detectedInstallMode: null,
    lastCheckedAt: null,
    lastCheckSource: null,
    lastFailureStage: null,
    installAttemptId: null,
    startupUpdateStatus: null,
    modeSwitchRequired: false,
    hasVisibleUpdate: true,
    currentVersion: '1.0.3',
    openModal: () => {},
    closeModal: () => {},
    runManualCheck: async () => {},
    startInstall: async () => {},
    skipCurrentUpdate: () => {},
    clearSkippedVersion: () => {},
    toggleAutoCheck: () => {},
    ...overrides,
  };
}

describe('UpdateModal UI', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(<UpdateModal updater={controllerFixture({ modalOpen: false })} />);
    expect(html).toBe('');
  });

  it('renders update badges, safe markdown release notes, SHA-256 preview, and primary 1-click CTA', () => {
    const html = renderToStaticMarkup(<UpdateModal updater={controllerFixture()} />);
    expect(html).toContain('현재 v1.0.3');
    expect(html).toContain('최신 v1.0.4');
    expect(html).toContain('새 버전 있음');
    expect(html).toContain('Wraeclast-Ledger-macos-arm64.dmg');
    expect(html).toContain('1234567890ab…567890abcdef');
    expect(html).toContain('지금 업데이트 및 재시작');
    expect(html).toContain('이 버전 건너뛰기');
    expect(html).toContain('GitHub에서 직접 받기');
    expect(html).toContain('앱 시작 시 자동 확인');
    expect(html).toContain('진단 정보 복사');
    expect(html).toContain('<strong>SHA-256 검증</strong>');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('renders progress bar and hides primary button while installing', () => {
    const html = renderToStaticMarkup(
      <UpdateModal
        updater={controllerFixture({
          installing: true,
          progress: {
            stage: 'verifying',
            downloadedBytes: 45 * 1024 * 1024,
            totalBytes: 45 * 1024 * 1024,
            percent: 100,
            messageKo: 'SHA-256 무결성을 검증하는 중입니다...',
          },
        })}
      />,
    );
    expect(html).toContain('SHA-256 무결성을 검증하는 중입니다...');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('업데이트 진행 중...');
    expect(html).not.toContain('이 버전 건너뛰기');
  });

  it('disables auto-install button and warns when SHA-256 is missing', () => {
    const html = renderToStaticMarkup(
      <UpdateModal
        updater={controllerFixture({
          checkResult: baseResult({
            expectedSha256: null,
            canAutoInstall: false,
          }),
        })}
      />,
    );
    expect(html).not.toContain('지금 업데이트 및 재시작');
    expect(html).toContain('SHA256SUMS.txt');
    expect(html).toContain('자동 설치를 비활성화');
  });

  it('shows Windows NSIS/portable switcher and integrity error alerts cleanly', () => {
    const html = renderToStaticMarkup(
      <UpdateModal
        updater={controllerFixture({
          checkResult: baseResult({
            installMode: 'windows_nsis',
            assetName: 'Wraeclast-Ledger-windows-x64-setup.exe',
          }),
          installError: '다운로드한 업데이트 파일의 SHA-256 무결성 검증에 실패해 파일을 삭제했습니다.',
        })}
      />,
    );
    expect(html).toContain('설치형');
    expect(html).toContain('포터블');
    expect(html).toContain('SHA-256 무결성 검증에 실패');
  });

  it('blocks one-click mode transitions and shows the last check and failed stage truthfully', () => {
    const html = renderToStaticMarkup(
      <UpdateModal
        updater={controllerFixture({
          checkResult: baseResult({
            installMode: 'windows_nsis',
            assetName: 'Wraeclast-Ledger-windows-x64-setup.exe',
          }),
          detectedInstallMode: 'windows_portable',
          modeSwitchRequired: true,
          lastCheckedAt: Date.parse('2026-12-18T00:00:00Z'),
          lastCheckSource: 'manual',
          lastFailureStage: 'checking',
        })}
      />,
    );
    expect(html).toContain('다른 설치 방식으로 전환');
    expect(html).toContain('마지막 수동 확인');
    expect(html).toContain('실패 단계: 릴리스 확인');
    expect(html).not.toContain('지금 업데이트 및 재시작');
    expect(html).toContain('GitHub에서 직접 받기');
  });

  it('keeps persisted startup recovery visible after transient errors are cleared', () => {
    const html = renderToStaticMarkup(
      <UpdateModal
        updater={controllerFixture({
          checkError: null,
          installError: null,
          startupUpdateStatus: {
            attemptId: 'win-123-456',
            targetVersion: '1.0.4',
            lastStage: 'failed',
            errorCode: 'rollback_failed',
            backupPending: true,
          },
        })}
      />,
    );
    expect(html).toContain('이전 업데이트가 실패했습니다');
    expect(html).toContain('rollback_failed');
    expect(html).toContain('원본 실행 파일 백업');
  });
});
