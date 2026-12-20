import { describe, expect, it, vi } from 'vitest';
import {
  checkForUpdates,
  clearCachedUpdateCheck,
  formatBytes,
  formatSha256Preview,
  formatUpdateDiagnostics,
  getAutoCheckEnabled,
  getCachedUpdateCheck,
  getSkippedVersion,
  installModeLabelKo,
  setAutoCheckEnabled,
  setSkippedVersion,
  UPDATE_CACHE_TTL_MS,
  type StorageLike,
} from '../src/services/appUpdater';
import { isAllowedExternalUrl } from '../src/services/aiBridge';
import type { AppUpdateCheckResult } from '../src/services/nativeBridge';

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

function sampleUpdate(overrides: Partial<AppUpdateCheckResult> = {}): AppUpdateCheckResult {
  return {
    currentVersion: '1.0.3',
    latestVersion: '1.0.4',
    updateAvailable: true,
    releaseUrl: 'https://github.com/Ochichan/poe2helper/releases/tag/v1.0.4',
    publishedAt: '2026-12-14T00:00:00Z',
    releaseNotes: '## 변경 사항\n- 자동 업데이트 지원',
    assetName: 'Wraeclast-Ledger-macos-arm64.dmg',
    assetUrl:
      'https://github.com/Ochichan/poe2helper/releases/download/v1.0.4/Wraeclast-Ledger-macos-arm64.dmg',
    assetSize: 42_000_000,
    expectedSha256: 'a'.repeat(64),
    installMode: 'macos_dmg',
    canAutoInstall: true,
    isDevBuild: false,
    fallbackReason: null,
    ...overrides,
  };
}

describe('appUpdater service', () => {
  it('skips automatic check in web mode and when autoCheck is disabled', async () => {
    const storage = createMemoryStorage();
    const checkFn = vi.fn(async () => sampleUpdate());

    const webOutcome = await checkForUpdates({
      manual: false,
      isDesktop: false,
      storage,
      checkFn,
    });
    expect(webOutcome.result).toBeNull();
    expect(checkFn).not.toHaveBeenCalled();

    setAutoCheckEnabled(false, storage);
    expect(getAutoCheckEnabled(storage)).toBe(false);

    const optedOut = await checkForUpdates({
      manual: false,
      isDesktop: true,
      storage,
      checkFn,
    });
    expect(optedOut.result).toBeNull();
    expect(checkFn).not.toHaveBeenCalled();
  });

  it('caches desktop update checks for 6 hours and respects skipped versions until manual check', async () => {
    const storage = createMemoryStorage();
    const checkFn = vi.fn(async () => sampleUpdate());
    const t0 = 1_700_000_000_000;

    const first = await checkForUpdates({
      manual: false,
      isDesktop: true,
      now: t0,
      storage,
      checkFn,
    });
    expect(first.fromCache).toBe(false);
    expect(first.suppressedBySkip).toBe(false);
    expect(first.result?.latestVersion).toBe('1.0.4');
    expect(checkFn).toHaveBeenCalledTimes(1);

    // Within 6h TTL: hits cache
    const cached = await checkForUpdates({
      manual: false,
      isDesktop: true,
      now: t0 + UPDATE_CACHE_TTL_MS - 1000,
      storage,
      checkFn,
    });
    expect(cached.fromCache).toBe(true);
    expect(checkFn).toHaveBeenCalledTimes(1);

    // Skip this version: suppressed on auto check
    setSkippedVersion('1.0.4', storage);
    expect(getSkippedVersion(storage)).toBe('1.0.4');
    const skippedAuto = await checkForUpdates({
      manual: false,
      isDesktop: true,
      now: t0 + 10_000,
      storage,
      checkFn,
    });
    expect(skippedAuto.fromCache).toBe(true);
    expect(skippedAuto.suppressedBySkip).toBe(true);

    // Manual check bypasses cache and skipped version
    const manual = await checkForUpdates({
      manual: true,
      isDesktop: true,
      now: t0 + 20_000,
      storage,
      checkFn,
    });
    expect(manual.fromCache).toBe(false);
    expect(manual.suppressedBySkip).toBe(false);
    expect(checkFn).toHaveBeenCalledTimes(2);

    // After 6h TTL: auto check re-fetches
    const expired = await checkForUpdates({
      manual: false,
      isDesktop: true,
      now: t0 + 20_000 + UPDATE_CACHE_TTL_MS,
      storage,
      checkFn,
    });
    expect(expired.fromCache).toBe(false);
    expect(checkFn).toHaveBeenCalledTimes(3);

    clearCachedUpdateCheck(storage);
    expect(getCachedUpdateCheck(t0 + 20_000 + UPDATE_CACHE_TTL_MS, storage)).toBeNull();
  });

  it('returns clear Korean notice on manual check in browser mode or backend error', async () => {
    const storage = createMemoryStorage();
    const browserManual = await checkForUpdates({
      manual: true,
      isDesktop: false,
      storage,
    });
    expect(browserManual.result).toBeNull();
    expect(browserManual.error).toContain('데스크톱 앱');

    const failing = await checkForUpdates({
      manual: true,
      isDesktop: true,
      storage,
      checkFn: async () => {
        throw new Error('네트워크 오류');
      },
    });
    expect(failing.result).toBeNull();
    expect(failing.error).toContain('네트워크 오류');
  });

  it('keeps automatic detection cache separate from manually selected Windows assets', async () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;
    const checkFn = vi.fn(async (preferredMode?: AppUpdateCheckResult['installMode']) => sampleUpdate({
      installMode: preferredMode ?? 'windows_portable',
      assetName: preferredMode === 'windows_nsis'
        ? 'Wraeclast-Ledger-windows-x64-setup.exe'
        : 'Wraeclast-Ledger-windows-x64-portable.exe',
    }));

    const detected = await checkForUpdates({ manual: false, isDesktop: true, now: t0, storage, checkFn });
    expect(detected.result?.installMode).toBe('windows_portable');

    const selected = await checkForUpdates({
      manual: true,
      preferredMode: 'windows_nsis',
      isDesktop: true,
      now: t0 + 1_000,
      storage,
      checkFn,
    });
    expect(selected.result?.installMode).toBe('windows_nsis');

    const automaticAgain = await checkForUpdates({
      manual: false,
      isDesktop: true,
      now: t0 + 2_000,
      storage,
      checkFn,
    });
    expect(automaticAgain.fromCache).toBe(true);
    expect(automaticAgain.result?.installMode).toBe('windows_portable');
    expect(checkFn).toHaveBeenCalledTimes(2);
  });

  it('formats privacy-safe updater diagnostics without copying paths or raw errors', () => {
    const diagnostics = formatUpdateDiagnostics({
      currentVersion: '1.0.6',
      checkResult: sampleUpdate({ latestVersion: '1.0.7', installMode: 'windows_portable' }),
      detectedInstallMode: 'windows_portable',
      lastCheckedAt: Date.parse('2026-12-18T00:00:00Z'),
      lastCheckSource: 'manual',
      lastFailureStage: 'installing',
      checkError: null,
      installError: 'C:\\Users\\Exile\\읽기 전용\\app.exe 쓰기 권한 오류',
      installAttemptId: 'win-123-456',
      startupUpdateStatus: null,
    });
    expect(diagnostics).toContain('attemptId=win-123-456');
    expect(diagnostics).toContain('errorCode=target_not_writable');
    expect(diagnostics).not.toContain('Users');
    expect(diagnostics).not.toContain('읽기 전용');
  });

  it('allows only Ochichan/poe2helper GitHub release URLs in openAllowedExternalUrl guard', () => {
    expect(isAllowedExternalUrl('https://github.com/Ochichan/poe2helper/releases/latest')).toBe(true);
    expect(isAllowedExternalUrl('https://github.com/Ochichan/poe2helper/releases/tag/v1.0.4')).toBe(true);
    expect(isAllowedExternalUrl('https://github.com/Other/poe2helper/releases/latest')).toBe(false);
    expect(isAllowedExternalUrl('https://github.com/Ochichan/poe2helper/releases/../issues')).toBe(false);
    expect(isAllowedExternalUrl('http://github.com/Ochichan/poe2helper/releases/latest')).toBe(false);
  });

  it('formats sizes, SHA-256 previews, and install mode labels', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(10 * 1024 * 1024)).toBe('10.0 MB');
    expect(formatSha256Preview(null)).toBe('해시 정보 없음');
    expect(formatSha256Preview('abcd'.repeat(16))).toBe('abcdabcdabcd…abcdabcdabcd');
    expect(installModeLabelKo('windows_nsis')).toContain('NSIS');
    expect(installModeLabelKo('windows_portable')).toContain('포터블');
    expect(installModeLabelKo('macos_dmg')).toContain('macOS');
    expect(installModeLabelKo('unsupported')).toContain('수동');
  });
});
