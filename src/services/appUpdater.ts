import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkAppUpdate,
  confirmWindowsUpdateStarted,
  downloadAndInstallUpdate,
  isTauriRuntime,
  listenUpdateProgress,
  type AppUpdateCheckResult,
  type AppUpdateProgressEvent,
  type InstallUpdateResult,
  type UpdateInstallMode,
  type WindowsUpdateStartupStatus,
} from './nativeBridge';

declare const __APP_VERSION__: string | undefined;

export const APP_VERSION = typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim() ? __APP_VERSION__.trim() : '1.0.13';
export const UPDATER_AUTO_CHECK_KEY = 'wl.updater.autoCheck';
export const UPDATER_SKIPPED_VERSION_KEY = 'wl.updater.skippedVersion';
export const UPDATER_CACHE_KEY = 'wl.updater.lastCheckCache';
export const UPDATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const GITHUB_RELEASES_LATEST_URL = 'https://github.com/Ochichan/poe2helper/releases/latest';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface CachedCheckPayload {
  checkedAt: number;
  appVersion?: string;
  result: AppUpdateCheckResult;
}

interface CachedCheckStore {
  schemaVersion: 2;
  entries: Record<string, CachedCheckPayload>;
}

export interface UpdateCheckOutcome {
  result: AppUpdateCheckResult | null;
  suppressedBySkip: boolean;
  fromCache: boolean;
  checkedAt?: number;
  error?: string;
}

export interface CheckForUpdatesOptions {
  manual?: boolean;
  preferredMode?: UpdateInstallMode;
  now?: number;
  isDesktop?: boolean;
  storage?: StorageLike | null;
  checkFn?: (preferredMode?: UpdateInstallMode) => Promise<AppUpdateCheckResult>;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function getAutoCheckEnabled(storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(UPDATER_AUTO_CHECK_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setAutoCheckEnabled(enabled: boolean, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(UPDATER_AUTO_CHECK_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore restricted/full storage
  }
}

export function getSkippedVersion(storage: StorageLike | null = defaultStorage()): string | null {
  if (!storage) return null;
  try {
    const val = storage.getItem(UPDATER_SKIPPED_VERSION_KEY)?.trim();
    return val ? val : null;
  } catch {
    return null;
  }
}

export function setSkippedVersion(version: string | null, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    if (version && version.trim()) {
      storage.setItem(UPDATER_SKIPPED_VERSION_KEY, version.trim());
    } else {
      storage.removeItem(UPDATER_SKIPPED_VERSION_KEY);
    }
  } catch {
    // Ignore restricted/full storage
  }
}

export function getCachedUpdateCheck(
  now: number = Date.now(),
  storage: StorageLike | null = defaultStorage(),
  expectedVersion: string = APP_VERSION,
  preferredMode?: UpdateInstallMode,
): AppUpdateCheckResult | null {
  return getCachedUpdateCheckPayload(now, storage, expectedVersion, preferredMode)?.result ?? null;
}

function cacheEntryKey(preferredMode?: UpdateInstallMode): string {
  return preferredMode ? `selected:${preferredMode}` : 'detected';
}

function getCachedUpdateCheckPayload(
  now: number,
  storage: StorageLike | null,
  expectedVersion: string,
  preferredMode?: UpdateInstallMode,
): CachedCheckPayload | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(UPDATER_CACHE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsedRaw = JSON.parse(raw) as Partial<CachedCheckPayload & CachedCheckStore>;
    const parsed = parsedRaw.schemaVersion === 2 && parsedRaw.entries
      ? parsedRaw.entries[cacheEntryKey(preferredMode)]
      : undefined;
    if (!parsed) return null;
    if (
      typeof parsed.checkedAt !== 'number' ||
      !Number.isFinite(parsed.checkedAt) ||
      !parsed.result ||
      typeof parsed.result.latestVersion !== 'string' ||
      typeof parsed.result.currentVersion !== 'string'
    ) {
      return null;
    }
    if (now < parsed.checkedAt || now - parsed.checkedAt >= UPDATE_CACHE_TTL_MS) {
      return null;
    }
    // Invalidate cached update results after upgrading the app binary (either via appVersion stamp or legacy currentVersion check).
    if (typeof parsed.appVersion === 'string') {
      if (parsed.appVersion !== expectedVersion) return null;
    } else if (parsed.result.currentVersion !== expectedVersion) {
      return null;
    }
    if (parsed.result.updateAvailable && parsed.result.latestVersion === expectedVersion) {
      return null;
    }
    return parsed as CachedCheckPayload;
  } catch {
    return null;
  }
}

export function saveCachedUpdateCheck(
  result: AppUpdateCheckResult,
  now: number = Date.now(),
  storage: StorageLike | null = defaultStorage(),
  appVersion: string = APP_VERSION,
  preferredMode?: UpdateInstallMode,
): void {
  if (!storage) return;
  try {
    const payload: CachedCheckPayload = { checkedAt: now, appVersion, result };
    let entries: Record<string, CachedCheckPayload> = {};
    const existing = storage.getItem(UPDATER_CACHE_KEY);
    if (existing) {
      try {
        const parsed = JSON.parse(existing) as Partial<CachedCheckStore>;
        if (parsed.schemaVersion === 2 && parsed.entries) entries = parsed.entries;
      } catch {
        // Replace malformed or legacy storage with the v2 mode-isolated cache.
      }
    }
    entries[cacheEntryKey(preferredMode)] = payload;
    const store: CachedCheckStore = { schemaVersion: 2, entries };
    storage.setItem(UPDATER_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore restricted/full storage
  }
}

export function clearCachedUpdateCheck(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(UPDATER_CACHE_KEY);
  } catch {
    // Ignore restricted/full storage
  }
}

export async function checkForUpdates(options: CheckForUpdatesOptions = {}): Promise<UpdateCheckOutcome> {
  const manual = options.manual ?? false;
  const now = options.now ?? Date.now();
  const isDesktop = options.isDesktop ?? isTauriRuntime();
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const checkFn = options.checkFn ?? checkAppUpdate;

  if (!manual) {
    if (!isDesktop || !getAutoCheckEnabled(storage)) {
      return { result: null, suppressedBySkip: false, fromCache: false };
    }
    const cachedPayload = getCachedUpdateCheckPayload(now, storage, APP_VERSION);
    const cached = cachedPayload?.result ?? null;
    const versionMatchesRuntime = options.checkFn ? true : cached?.currentVersion === APP_VERSION;
    if (cached && versionMatchesRuntime && (!options.preferredMode || cached.installMode === options.preferredMode)) {
      const skipped = getSkippedVersion(storage);
      return {
        result: cached,
        suppressedBySkip: cached.updateAvailable && skipped === cached.latestVersion,
        fromCache: true,
        checkedAt: cachedPayload?.checkedAt,
      };
    }
  } else if (!isDesktop) {
    return {
      result: null,
      suppressedBySkip: false,
      fromCache: false,
      error: '웹 브라우저 미리보기 모드입니다. 데스크톱 앱에서 자동 업데이트를 사용할 수 있습니다.',
    };
  }

  try {
    const result = await checkFn(options.preferredMode);
    saveCachedUpdateCheck(result, now, storage, APP_VERSION, options.preferredMode);
    const skipped = getSkippedVersion(storage);
    return {
      result,
      suppressedBySkip: !manual && result.updateAvailable && skipped === result.latestVersion,
      fromCache: false,
      checkedAt: now,
    };
  } catch (err) {
    return {
      result: null,
      suppressedBySkip: false,
      fromCache: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatSha256Preview(sha256: string | null | undefined): string {
  if (!sha256) return '해시 정보 없음';
  if (sha256.length <= 24) return sha256;
  return `${sha256.slice(0, 12)}…${sha256.slice(-12)}`;
}

export function installModeLabelKo(mode: UpdateInstallMode): string {
  switch (mode) {
    case 'windows_nsis':
      return 'Windows 설치형 (NSIS)';
    case 'windows_portable':
      return 'Windows 포터블 (.exe)';
    case 'macos_dmg':
      return 'macOS Apple Silicon (.dmg)';
    default:
      return '수동 다운로드 (GitHub Releases)';
  }
}

export type UpdateCheckSource = 'automatic' | 'manual';
export type UpdateFailureStage = 'checking' | 'downloading' | 'verifying' | 'installing';

function diagnosticErrorCode(error: string | null): string {
  if (!error) return 'none';
  const lower = error.toLowerCase();
  if (lower.includes('sha-256') || lower.includes('sha256')) return 'integrity_check_failed';
  if (lower.includes('http 403') || lower.includes('요청 제한')) return 'github_rate_limited';
  if (lower.includes('네트워크') || lower.includes('offline') || lower.includes('fetch')) return 'network_failed';
  if (lower.includes('종료') && lower.includes('시간')) return 'process_exit_timeout';
  if (lower.includes('권한') || lower.includes('쓰기')) return 'target_not_writable';
  if (lower.includes('설치 방식') || lower.includes('파일') && lower.includes('일치')) return 'target_mismatch';
  return 'update_failed';
}

export function formatUpdateDiagnostics(updater: Pick<
  AppUpdaterController,
  | 'currentVersion'
  | 'checkResult'
  | 'detectedInstallMode'
  | 'lastCheckedAt'
  | 'lastCheckSource'
  | 'lastFailureStage'
  | 'checkError'
  | 'installError'
  | 'installAttemptId'
  | 'startupUpdateStatus'
>): string {
  const targetVersion = updater.startupUpdateStatus?.targetVersion
    ?? updater.checkResult?.latestVersion
    ?? 'unknown';
  const selectedMode = updater.checkResult?.installMode ?? 'unknown';
  const errorCode = updater.startupUpdateStatus?.errorCode
    ?? diagnosticErrorCode(updater.installError ?? updater.checkError);
  return [
    'Wraeclast Ledger updater diagnostic v1',
    `attemptId=${updater.startupUpdateStatus?.attemptId ?? updater.installAttemptId ?? 'none'}`,
    `currentVersion=${updater.currentVersion}`,
    `targetVersion=${targetVersion}`,
    `detectedMode=${updater.detectedInstallMode ?? 'unknown'}`,
    `selectedMode=${selectedMode}`,
    `lastCheck=${updater.lastCheckedAt ? new Date(updater.lastCheckedAt).toISOString() : 'never'}`,
    `checkSource=${updater.lastCheckSource ?? 'none'}`,
    `lastStage=${updater.lastFailureStage ?? 'none'}`,
    `errorCode=${errorCode}`,
  ].join('\n');
}

export interface AppUpdaterController {
  modalOpen: boolean;
  checking: boolean;
  checkResult: AppUpdateCheckResult | null;
  suppressedBySkip: boolean;
  checkError: string | null;
  installing: boolean;
  installResult: InstallUpdateResult | null;
  installError: string | null;
  progress: AppUpdateProgressEvent | null;
  autoCheck: boolean;
  skippedVersion: string | null;
  detectedInstallMode: UpdateInstallMode | null;
  lastCheckedAt: number | null;
  lastCheckSource: UpdateCheckSource | null;
  lastFailureStage: UpdateFailureStage | null;
  installAttemptId: string | null;
  startupUpdateStatus: WindowsUpdateStartupStatus | null;
  modeSwitchRequired: boolean;
  hasVisibleUpdate: boolean;
  currentVersion: string;
  openModal: (triggerCheckIfEmpty?: boolean) => void;
  closeModal: () => void;
  runManualCheck: (preferredMode?: UpdateInstallMode) => Promise<void>;
  startInstall: () => Promise<void>;
  skipCurrentUpdate: () => void;
  clearSkippedVersion: () => void;
  toggleAutoCheck: (enabled: boolean) => void;
}

export function useAppUpdater(): AppUpdaterController {
  const [modalOpen, setModalOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<AppUpdateCheckResult | null>(null);
  const [suppressedBySkip, setSuppressedBySkip] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installResult, setInstallResult] = useState<InstallUpdateResult | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [progress, setProgress] = useState<AppUpdateProgressEvent | null>(null);
  const [autoCheck, setAutoCheckState] = useState<boolean>(() => getAutoCheckEnabled());
  const [skippedVersion, setSkippedVersionState] = useState<string | null>(() => getSkippedVersion());
  const [detectedInstallMode, setDetectedInstallMode] = useState<UpdateInstallMode | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [lastCheckSource, setLastCheckSource] = useState<UpdateCheckSource | null>(null);
  const [lastFailureStage, setLastFailureStage] = useState<UpdateFailureStage | null>(null);
  const [installAttemptId, setInstallAttemptId] = useState<string | null>(null);
  const [startupUpdateStatus, setStartupUpdateStatus] = useState<WindowsUpdateStartupStatus | null>(null);
  const checkSeqRef = useRef(0);
  const installStageRef = useRef<UpdateFailureStage>('downloading');

  useEffect(() => {
    let active = true;
    if (!isTauriRuntime()) return;
    let confirmTimer: ReturnType<typeof setTimeout> | null = null;
    const retryDelays = [500, 1_500, 4_500];
    const confirmStartup = (attempt: number, recheckPending = true) => {
      void confirmWindowsUpdateStarted().then((status) => {
        if (!active || !status) return;
        setStartupUpdateStatus(status);
        setInstallAttemptId(status.attemptId);
        if (recheckPending && (status.lastStage === 'relaunch_started' || status.lastStage === 'awaiting_startup_confirmation')) {
          confirmTimer = setTimeout(() => confirmStartup(attempt, false), 6_500);
          return;
        }
        if (status.lastStage === 'failed') {
          setLastFailureStage('installing');
        }
      })
      .catch((err) => {
        if (!active) return;
        // A scanner can briefly hold the backup or state file. Retry only the
        // idempotent startup acknowledgement, never the download or installer.
        if (attempt < retryDelays.length) {
          confirmTimer = setTimeout(() => confirmStartup(attempt + 1, recheckPending), retryDelays[attempt]);
          return;
        }
        setInstallError(err instanceof Error ? err.message : String(err));
        setLastFailureStage('installing');
      });
    };
    confirmStartup(0);
    const seq = checkSeqRef.current;
    void checkForUpdates({ manual: false }).then((outcome) => {
      if (!active || checkSeqRef.current !== seq) return;
      if (outcome.result) {
        setCheckResult(outcome.result);
        setDetectedInstallMode(outcome.result.installMode);
        setSuppressedBySkip(outcome.suppressedBySkip);
        setLastCheckedAt(outcome.checkedAt ?? Date.now());
        setLastCheckSource('automatic');
        setCheckError(null);
      } else if (outcome.error) {
        setCheckResult(null);
        setCheckError(outcome.error);
        setLastCheckSource('automatic');
        setLastFailureStage('checking');
      }
    });
    return () => {
      active = false;
      if (confirmTimer) clearTimeout(confirmTimer);
    };
  }, []);

  const runManualCheck = useCallback(async (preferredMode?: UpdateInstallMode) => {
    const seq = ++checkSeqRef.current;
    setChecking(true);
    setCheckResult(null);
    setCheckError(null);
    setInstallError(null);
    setInstallResult(null);
    setProgress(null);
    setInstallAttemptId(null);
    setLastFailureStage(null);
    const outcome = await checkForUpdates({ manual: true, preferredMode });
    if (checkSeqRef.current !== seq) return;
    setChecking(false);
    if (outcome.result) {
      setCheckResult(outcome.result);
      if (!preferredMode) setDetectedInstallMode(outcome.result.installMode);
      setSuppressedBySkip(false);
      setLastCheckedAt(outcome.checkedAt ?? Date.now());
      setLastCheckSource('manual');
    }
    if (outcome.error) {
      setCheckError(outcome.error);
      setLastCheckSource('manual');
      setLastFailureStage('checking');
    }
  }, []);

  const openModal = useCallback(
    (triggerCheckIfEmpty = true) => {
      setModalOpen(true);
      setInstallError(null);
      if (triggerCheckIfEmpty && isTauriRuntime() && !checking && !checkResult) {
        void runManualCheck();
      }
    },
    [checkResult, checking, runManualCheck],
  );

  const closeModal = useCallback(() => {
    if (installing) return;
    setModalOpen(false);
  }, [installing]);

  const startInstall = useCallback(async () => {
    if (!checkResult || !checkResult.canAutoInstall || !checkResult.assetName || !checkResult.assetUrl || !checkResult.expectedSha256) {
      return;
    }
    const windowsModeSwitch = Boolean(
      detectedInstallMode &&
      (detectedInstallMode === 'windows_nsis' || detectedInstallMode === 'windows_portable') &&
      (checkResult.installMode === 'windows_nsis' || checkResult.installMode === 'windows_portable') &&
      detectedInstallMode !== checkResult.installMode,
    );
    if (windowsModeSwitch) {
      setInstallError('실행 중인 Windows 설치 방식과 선택한 파일이 다릅니다. GitHub 릴리스에서 직접 전환해 주세요.');
      setLastFailureStage('installing');
      return;
    }
    setInstalling(true);
    setStartupUpdateStatus(null);
    installStageRef.current = 'downloading';
    setInstallError(null);
    setInstallResult(null);
    setProgress({
      stage: 'downloading',
      downloadedBytes: 0,
      totalBytes: checkResult.assetSize,
      percent: 0,
      messageKo: '업데이트 다운로드를 준비하는 중입니다...',
    });

    let unlisten: (() => void) | null = null;
    try {
      unlisten = await listenUpdateProgress((evt) => {
        setProgress(evt);
        if (evt.stage !== 'error') installStageRef.current = evt.stage;
      });
      const res = await downloadAndInstallUpdate({
        version: checkResult.latestVersion,
        assetName: checkResult.assetName,
        assetUrl: checkResult.assetUrl,
        expectedSha256: checkResult.expectedSha256,
        installMode: checkResult.installMode,
      });
      clearCachedUpdateCheck();
      setInstallResult(res);
      setInstallAttemptId((res as InstallUpdateResult & { attemptId?: string }).attemptId ?? null);
      setLastFailureStage(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setInstallError(message);
      setLastFailureStage(installStageRef.current);
      setProgress((current) => ({
        stage: 'error',
        downloadedBytes: current?.downloadedBytes ?? 0,
        totalBytes: current?.totalBytes ?? null,
        percent: current?.percent ?? 0,
        messageKo: message,
      }));
    } finally {
      if (unlisten) unlisten();
      setInstalling(false);
    }
  }, [checkResult, detectedInstallMode]);

  const skipCurrentUpdate = useCallback(() => {
    if (!checkResult) return;
    setSkippedVersion(checkResult.latestVersion);
    setSkippedVersionState(checkResult.latestVersion);
    setSuppressedBySkip(true);
    setModalOpen(false);
  }, [checkResult]);

  const clearSkippedVersion = useCallback(() => {
    setSkippedVersion(null);
    setSkippedVersionState(null);
    setSuppressedBySkip(false);
  }, []);

  const toggleAutoCheck = useCallback((enabled: boolean) => {
    setAutoCheckEnabled(enabled);
    setAutoCheckState(enabled);
  }, []);

  const hasVisibleUpdate = Boolean(
    checkResult?.updateAvailable && checkResult.latestVersion !== APP_VERSION && !suppressedBySkip,
  );
  const currentVersion =
    checkResult?.currentVersion && checkResult.currentVersion === APP_VERSION
      ? checkResult.currentVersion
      : APP_VERSION;
  const modeSwitchRequired = Boolean(
    detectedInstallMode &&
    checkResult &&
    (detectedInstallMode === 'windows_nsis' || detectedInstallMode === 'windows_portable') &&
    (checkResult.installMode === 'windows_nsis' || checkResult.installMode === 'windows_portable') &&
    detectedInstallMode !== checkResult.installMode,
  );

  return {
    modalOpen,
    checking,
    checkResult,
    suppressedBySkip,
    checkError,
    installing,
    installResult,
    installError,
    progress,
    autoCheck,
    skippedVersion,
    detectedInstallMode,
    lastCheckedAt,
    lastCheckSource,
    lastFailureStage,
    installAttemptId,
    startupUpdateStatus,
    modeSwitchRequired,
    hasVisibleUpdate,
    currentVersion,
    openModal,
    closeModal,
    runManualCheck,
    startInstall,
    skipCurrentUpdate,
    clearSkippedVersion,
    toggleAutoCheck,
  };
}
