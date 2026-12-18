import { useCallback, useEffect, useRef, useState } from 'react';
import { detectClientLogPath, startLogWatcher, stopLogWatcher, subscribeLogEvents } from '../../services/nativeBridge';
import type { ToastTone } from './storePersistence';

const ENABLED_LOG_PATH = 'wl.logWatchPath.v1';

export function useLogWatcher(
  isDesktop: boolean,
  initialPath: string | undefined,
  pushToast: (tone: ToastTone, title: string, detail: string) => void,
) {
  const ingestLogLineRef = useRef<(line: string, fromWatcher: boolean) => void>(() => {});
  const [clientLogPath, setClientLogPath] = useState(initialPath ?? '');
  const [receivedLogZone, setReceivedLogZone] = useState('');
  const watcherRequest = useRef(0);
  const [watchedLogPath, setWatchedLogPath] = useState('');
  const logWatchActive = Boolean(watchedLogPath);
  const changingLogWatcher = useRef(false);

  // Subscribe before starting the watcher: startup emits the existing tail synchronously.
  // Remember only a path the player explicitly started. A detected location is not consent.
  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    const request = watcherRequest.current;
    let unsub: (() => void) | null = null;
    void (async () => {
      const off = await subscribeLogEvents((line) => ingestLogLineRef.current(line, true));
      if (cancelled) { off(); return; }
      unsub = off;
      let enabledPath = '';
      try { enabledPath = localStorage.getItem(ENABLED_LOG_PATH) ?? ''; } catch { /* session only */ }
      if (watcherRequest.current !== request) return;
      if (enabledPath) {
        // The editable field can hold a new, unverified path. Only resume the last successful choice.
        changingLogWatcher.current = true;
        const result = await startLogWatcher(enabledPath);
        changingLogWatcher.current = false;
        if (cancelled || watcherRequest.current !== request) return;
        if (result.ok) setWatchedLogPath(enabledPath);
        else pushToast('gold', '게임 기록 읽기 대기', '설정에서 Client.txt 위치를 확인하고 다시 시작하세요.');
      } else if (!initialPath) {
        const detected = await detectClientLogPath();
        if (detected && !cancelled && watcherRequest.current === request) {
          setClientLogPath(current => current || detected);
        }
      }
    })().catch(() => {
      if (!cancelled) pushToast('gold', '게임 기록을 연결하지 못했습니다', '앱을 다시 열고 설정에서 확인하세요.');
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [isDesktop, initialPath, pushToast]);

  const toggleLogWatcher = useCallback(async (pathOverride?: string): Promise<boolean> => {
    if (changingLogWatcher.current) return false;
    changingLogWatcher.current = true;
    watcherRequest.current++;
    const cleanOverride = pathOverride?.trim();
    try {
      if (logWatchActive && !cleanOverride) {
        try { localStorage.removeItem(ENABLED_LOG_PATH); } catch { /* session only */ }
        try {
          await stopLogWatcher();
        } catch {
          pushToast('crimson', '게임 기록 읽기 중지 실패', '다시 시도하거나 앱을 종료하세요.');
          return false;
        }
        setWatchedLogPath('');
        setReceivedLogZone('');
        return true;
      }
      const targetPath = cleanOverride || clientLogPath.trim() || (isDesktop && await detectClientLogPath()) || '';
      const previousZone = receivedLogZone;
      // The native watcher validates the new file before stopping the old one.
      // Clear first because start_log_watcher can synchronously emit zone records.
      setReceivedLogZone('');
      const res = targetPath ? await startLogWatcher(targetPath) : { ok: false, error: '' };
      if (!res.ok) {
        setReceivedLogZone(previousZone);
        pushToast('gold', logWatchActive ? '새 경로 연결 실패 · 기존 경로 유지' : '게임 자동 연동 안내',
          res.error || '설정에서 Client.txt 위치를 확인해 주세요.');
        return false;
      }
      setClientLogPath(targetPath);
      setWatchedLogPath(targetPath);
      try { localStorage.setItem(ENABLED_LOG_PATH, targetPath); } catch { /* session only */ }
      pushToast('jade', '게임 기록 읽기 시작', targetPath);
      return true;
    } finally {
      changingLogWatcher.current = false;
    }
  }, [clientLogPath, isDesktop, logWatchActive, pushToast, receivedLogZone]);

  return {
    clientLogPath, setClientLogPath, watchedLogPath, logWatchActive, toggleLogWatcher,
    receivedLogZone, setReceivedLogZone, ingestLogLineRef,
  };
}
