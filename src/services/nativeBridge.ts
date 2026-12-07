export interface TradeApiBridgeResponse {
  status: number;
  body: string;
  headers: Record<string, string>;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export async function detectClientLogPath(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await tauriInvoke<string | null>('detect_client_log');
  } catch {
    return null;
  }
}

export async function startLogWatcher(path: string): Promise<{ ok: boolean; error?: string }> {
  if (!isTauriRuntime()) {
    return { ok: false, error: '브라우저 미리보기 모드입니다. 데스크톱 앱(.exe)에서 실시간 로그 감시가 활성화됩니다.' };
  }
  try {
    await tauriInvoke<string>('start_log_watcher', { path });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

export async function stopLogWatcher(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await tauriInvoke<void>('stop_log_watcher');
  } catch {
    // ignore stop errors
  }
}

export async function setClipboardWatcher(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    return await tauriInvoke<boolean>('set_clipboard_watcher', { enabled });
  } catch {
    return false;
  }
}

export async function readClipboard(): Promise<string | null> {
  if (isTauriRuntime()) {
    try {
      return await tauriInvoke<string>('read_clipboard_text');
    } catch {
      return null;
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return null;
    }
  }
  return null;
}

export async function writeClipboard(text: string): Promise<boolean> {
  if (isTauriRuntime()) {
    try {
      await tauriInvoke<void>('write_clipboard_text', { text });
      return true;
    } catch {
      return false;
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function setCompactHudWindow(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return enabled;
  try {
    return await tauriInvoke<boolean>('set_compact_hud', { enabled });
  } catch {
    return enabled;
  }
}

export async function fetchOfficialTradeApi(
  url: string,
  method: 'GET' | 'POST',
  body?: string,
): Promise<TradeApiBridgeResponse> {
  if (!isTauriRuntime()) {
    return {
      status: 0,
      body: '',
      headers: {},
    };
  }
  return tauriInvoke<TradeApiBridgeResponse>('fetch_trade_api', { url, method, body });
}

export async function subscribeNativeEvents(handlers: {
  onLogLine: (line: string) => void;
  onClipboardItem: (text: string) => void;
}): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const { listen } = await import('@tauri-apps/api/event');
  const unLog = await listen<string>('client-log-line', (event) => {
    handlers.onLogLine(event.payload);
  });
  const unClip = await listen<string>('clipboard-item', (event) => {
    handlers.onClipboardItem(event.payload);
  });
  return () => {
    unLog();
    unClip();
  };
}
