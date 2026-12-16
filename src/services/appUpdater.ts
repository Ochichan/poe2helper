import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkAppUpdate,
  downloadAndInstallUpdate,
  isTauriRuntime,
  listenUpdateProgress,
  type AppUpdateCheckResult,
  type AppUpdateProgressEvent,
  type InstallUpdateResult,
  type UpdateInstallMode,
} from './nativeBridge';

declare const __APP_VERSION__: string | undefined;

export const APP_VERSION = typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim() ? __APP_VERSION__.trim() : '1.0.3';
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

export interface UpdateCheckOutcome {
  result: AppUpdateCheckResult | null;
  suppressedBySkip: boolean;
  fromCache: boolean;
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
): AppUpdateCheckResult | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(UPDATER_CACHE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedCheckPayload>;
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
    return parsed.result;
  } catch {
    return null;
  }
}

export function saveCachedUpdateCheck(
  result: AppUpdateCheckResult,
  now: number = Date.now(),
  storage: StorageLike | null = defaultStorage(),
  appVersion: string = APP_VERSION,
): void {
  if (!storage) return;
  try {
    const payload: CachedCheckPayload = { checkedAt: now, appVersion, result };
    storage.setItem(UPDATER_CACHE_KEY, JSON.stringify(payload));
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
    const cached = getCachedUpdateCheck(now, storage);
    const versionMatchesRuntime = options.checkFn ? true : cached?.currentVersion === APP_VERSION;
    if (cached && versionMatchesRuntime && (!options.preferredMode || cached.installMode === options.preferredMode)) {
      const skipped = getSkippedVersion(storage);
      return {
        result: cached,
        suppressedBySkip: cached.updateAvailable && skipped === cached.latestVersion,
        fromCache: true,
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
    saveCachedUpdateCheck(result, now, storage);
    const skipped = getSkippedVersion(storage);
    return {
      result,
      suppressedBySkip: !manual && result.updateAvailable && skipped === result.latestVersion,
      fromCache: false,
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
  const checkSeqRef = useRef(0);

  useEffect(() => {
    let active = true;
    if (!isTauriRuntime()) return;
    const seq = checkSeqRef.current;
    void checkForUpdates({ manual: false }).then((outcome) => {
      if (!active || checkSeqRef.current !== seq) return;
      if (outcome.result) {
        setCheckResult(outcome.result);
        setSuppressedBySkip(outcome.suppressedBySkip);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const runManualCheck = useCallback(async (preferredMode?: UpdateInstallMode) => {
    const seq = ++checkSeqRef.current;
    setChecking(true);
    setCheckError(null);
    setInstallError(null);
    const outcome = await checkForUpdates({ manual: true, preferredMode });
    if (checkSeqRef.current !== seq) return;
    setChecking(false);
    if (outcome.result) {
      setCheckResult(outcome.result);
      setSuppressedBySkip(false);
    }
    if (outcome.error) {
      setCheckError(outcome.error);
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
    setInstalling(true);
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
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      if (unlisten) unlisten();
      setInstalling(false);
    }
  }, [checkResult]);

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
