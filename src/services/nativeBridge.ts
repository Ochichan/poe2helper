export interface TradeApiBridgeResponse {
  status: number;
  body: string;
  headers: Record<string, string>;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /Macintosh|Mac OS X/.test(navigator.userAgent);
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

export async function detectBuildPlannerDir(preferred?: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await tauriInvoke<string | null>('detect_build_planner_dir', { preferred: preferred ?? null });
  } catch {
    return null;
  }
}

export async function chooseBuildPlannerDir(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return tauriInvoke<string | null>('choose_build_planner_dir');
}

export async function buildPlannerDirExists(path: string): Promise<boolean> {
  if (!isTauriRuntime() || !path.trim()) return false;
  return tauriInvoke<boolean>('build_planner_dir_exists', { path }).catch(() => false);
}

export async function openBuildPlannerDir(path: string): Promise<void> {
  if (!isTauriRuntime()) throw new Error('데스크톱 앱에서 폴더를 열 수 있습니다.');
  await tauriInvoke<void>('open_build_planner_dir', { path });
}

export async function listBuildFiles(dir: string): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  try {
    return await tauriInvoke<string[]>('list_build_files', { dir });
  } catch {
    return [];
  }
}

export async function readBuildFile(path: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await tauriInvoke<string>('read_build_file', { path });
  } catch {
    return null;
  }
}

export async function writeBuildFile(path: string, content: string, replace = false): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (!isTauriRuntime()) {
    return { ok: false, error: '웹 브라우저에서는 [.build 파일 다운로드] 버튼으로 저장한 뒤 BuildPlanner 폴더에 넣어 주세요.' };
  }
  try {
    const written = await tauriInvoke<string>('write_build_file', { path, content, replace });
    return { ok: true, path: written };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

export async function startLogWatcher(path: string): Promise<{ ok: boolean; error?: string }> {
  if (!isTauriRuntime()) {
    return { ok: false, error: '웹 모드에서는 시뮬레이터로 테스트하거나 데스크톱 앱(Windows, macOS)에서 자동 로그 감시를 사용하세요.' };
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
  await tauriInvoke<void>('stop_log_watcher');
}

// GGG 3.30.0 Compliant: Manual single-shot read only (NO background polling)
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
    return { status: 0, body: '', headers: {} };
  }
  return tauriInvoke<TradeApiBridgeResponse>('fetch_trade_api', { url, method, body });
}

export async function subscribeLogEvents(onLogLine: (line: string) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unLog = await listen<string>('client-log-line', (event) => {
    onLogLine(event.payload);
  });
  return () => {
    unLog();
  };
}

export interface AgentControlInfo {
  port: number;
  controlFile: string;
}

export interface AgentRequestEvent {
  id: number;
  request: unknown;
}

export function startAgentControl(): Promise<AgentControlInfo> {
  return tauriInvoke<AgentControlInfo>('agent_control_start');
}

export async function stopAgentControl(): Promise<void> {
  if (!isTauriRuntime()) return;
  await tauriInvoke<void>('agent_control_stop');
}

export function replyAgentRequest(id: number, body: string): Promise<void> {
  return tauriInvoke<void>('agent_control_reply', { id, body });
}

export async function subscribeAgentRequests(onRequest: (event: AgentRequestEvent) => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<AgentRequestEvent>('agent-request', (event) => onRequest(event.payload));
}

export interface BuildDownload {
  name: string;
  content: string;
}

export async function downloadFilterFile(
  name: string,
  content: string,
  target: 'downloads' | 'poe2_dir' = 'downloads',
) {
  if (isTauriRuntime()) {
    const path = await tauriInvoke<string>('write_filter_download', { request: { name, content, target } });
    return { destination: target, path };
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  try {
    const link = document.createElement('a');
    link.download = name;
    link.href = url;
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { destination: 'browser' as const, path: name };
}

/** The desktop shell resolves the OS Downloads location, including redirected known folders. */
export async function downloadBuildFiles(files: BuildDownload[]) {
  if (isTauriRuntime()) {
    const paths = await tauriInvoke<string[]>('write_build_file', { downloads: files });
    return { destination: 'downloads' as const, files: paths };
  }
  for (const file of files) {
    const url = URL.createObjectURL(new Blob([file.content], { type: 'application/json' }));
    try {
      const link = document.createElement('a');
      link.download = file.name;
      link.href = url;
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
  return { destination: 'browser' as const, files: files.map(file => file.name) };
}

export type UpdateInstallMode = 'windows_nsis' | 'windows_portable' | 'macos_dmg' | 'unsupported';

export interface AppUpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  publishedAt: string | null;
  releaseNotes: string;
  assetName: string | null;
  assetUrl: string | null;
  assetSize: number | null;
  expectedSha256: string | null;
  installMode: UpdateInstallMode;
  canAutoInstall: boolean;
  isDevBuild?: boolean;
  fallbackReason?: string | null;
}

export interface InstallUpdateRequest {
  version: string;
  tag?: string;
  assetName: string;
  assetUrl: string;
  expectedSha256: string;
  installMode?: UpdateInstallMode;
}

export interface InstallUpdateResult {
  action: 'relaunching' | 'opened_dmg' | 'opened_installer';
  messageKo: string;
  filePath: string;
  verifiedSha256: string;
  attemptId?: string;
  diagnosticFileName?: string;
  backupPending?: boolean;
}

export interface WindowsUpdateStartupStatus {
  attemptId: string;
  targetVersion: string;
  lastStage: string;
  errorCode: string | null;
  backupPending: boolean;
}

export type UpdateProgressStage = 'downloading' | 'verifying' | 'installing' | 'error';

export interface AppUpdateProgressEvent {
  stage: UpdateProgressStage;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number;
  messageKo: string;
}

export async function checkAppUpdate(preferredMode?: UpdateInstallMode): Promise<AppUpdateCheckResult> {
  if (!isTauriRuntime()) {
    throw new Error('데스크톱 앱(Windows / macOS)에서만 앱 자동 업데이트를 확인할 수 있습니다.');
  }
  return tauriInvoke<AppUpdateCheckResult>('check_app_update', {
    preferredMode: preferredMode ?? null,
  });
}

export async function confirmWindowsUpdateStarted(): Promise<WindowsUpdateStartupStatus | null> {
  if (!isTauriRuntime()) return null;
  return tauriInvoke<WindowsUpdateStartupStatus | null>('confirm_windows_update_started');
}

export async function downloadAndInstallUpdate(request: InstallUpdateRequest): Promise<InstallUpdateResult> {
  if (!isTauriRuntime()) {
    throw new Error('데스크톱 앱(Windows / macOS)에서만 자동 설치를 실행할 수 있습니다.');
  }
  return tauriInvoke<InstallUpdateResult>('download_and_install_update', { request });
}

export async function listenUpdateProgress(
  onProgress: (event: AppUpdateProgressEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<AppUpdateProgressEvent>('app-update-progress', (event) => onProgress(event.payload));
}

export interface CraftOverlayStatus {
  open: boolean;
  visible: boolean;
  clickThrough: boolean;
  opacity: number;
  pinnedAllSpaces: boolean;
  width: number;
  height: number;
  globalShortcutsEnabled: boolean;
  toggleShortcut: string;
  clickThroughShortcut: string;
  shortcutError: string | null;
  platform: 'macos' | 'windows' | 'linux' | 'web';
}

export interface CraftOverlayUpdate {
  clickThrough?: boolean;
  opacity?: number;
  pinnedAllSpaces?: boolean;
  width?: number;
  height?: number;
  globalShortcutsEnabled?: boolean;
  toggleShortcut?: string;
  clickThroughShortcut?: string;
}

export interface CraftOverlayMainAction {
  action: 'open-simulator' | 'open-guide' | 'ask-ai-coach';
  prompt?: string | null;
}

export const DEFAULT_CRAFT_OVERLAY_STATUS: CraftOverlayStatus = {
  open: false,
  visible: false,
  clickThrough: false,
  opacity: 0.94,
  pinnedAllSpaces: true,
  width: 1040,
  height: 680,
  globalShortcutsEnabled: false,
  toggleShortcut: 'Ctrl+Shift+G',
  clickThroughShortcut: 'Ctrl+Shift+X',
  shortcutError: null,
  platform: 'web',
};

export function isCraftOverlayWindow(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('window') === 'craft-overlay';
}

export async function getCraftOverlayStatus(): Promise<CraftOverlayStatus> {
  if (!isTauriRuntime()) return DEFAULT_CRAFT_OVERLAY_STATUS;
  try {
    return await tauriInvoke<CraftOverlayStatus>('craft_overlay_get_state');
  } catch {
    return DEFAULT_CRAFT_OVERLAY_STATUS;
  }
}

export async function toggleCraftOverlay(): Promise<CraftOverlayStatus> {
  if (!isTauriRuntime()) return DEFAULT_CRAFT_OVERLAY_STATUS;
  return tauriInvoke<CraftOverlayStatus>('craft_overlay_toggle');
}

export async function setCraftOverlayOpen(open: boolean): Promise<CraftOverlayStatus> {
  if (!isTauriRuntime()) return DEFAULT_CRAFT_OVERLAY_STATUS;
  return tauriInvoke<CraftOverlayStatus>('craft_overlay_set_open', { open });
}

export async function updateCraftOverlayConfig(update: CraftOverlayUpdate): Promise<CraftOverlayStatus> {
  if (!isTauriRuntime()) return { ...DEFAULT_CRAFT_OVERLAY_STATUS, ...update };
  return tauriInvoke<CraftOverlayStatus>('craft_overlay_update_config', { update });
}

export async function resetCraftOverlayBounds(): Promise<CraftOverlayStatus> {
  if (!isTauriRuntime()) return DEFAULT_CRAFT_OVERLAY_STATUS;
  return tauriInvoke<CraftOverlayStatus>('craft_overlay_reset_bounds');
}

export async function focusMainFromOverlay(
  action?: CraftOverlayMainAction['action'],
  prompt?: string,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await tauriInvoke<void>('craft_overlay_focus_main', {
    action: action ?? null,
    prompt: prompt ?? null,
  });
}

export async function subscribeCraftOverlayState(
  onStatus: (status: CraftOverlayStatus) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<CraftOverlayStatus>('craft-overlay-state', (event) => onStatus(event.payload));
}

export async function subscribeCraftOverlayMainAction(
  onAction: (payload: CraftOverlayMainAction) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<CraftOverlayMainAction>('craft-overlay-main-action', (event) => onAction(event.payload));
}
