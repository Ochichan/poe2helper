const LOCAL_DEFAULT_SERVER_RE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i;

/**
 * Returns true when `url` is still the unconfigured default local server (`http://127.0.0.1:8787` / `localhost`)
 * that was NOT explicitly saved in `localStorage['wraeclast_server_url']` AND does NOT match the current page origin.
 *
 * - On Desktop (`isDesktop === true`), `127.0.0.1:8787` is a valid self-hosted local server default for AuthModal,
 *   so callers handling user-initiated auth pass `isDesktop: true` while silent background Web fetches omit it or pass `false`.
 */
export function isUnconfiguredDefaultLocalServer(url: string, isDesktop = false): boolean {
  if (isDesktop) return false;
  const clean = url.trim().replace(/\/+$/, '');
  if (!clean) return true;
  if (!LOCAL_DEFAULT_SERVER_RE.test(clean)) return false;
  if (typeof window !== 'undefined') {
    try {
      if (window.location.origin.replace(/\/+$/, '') === clean) return false;
    } catch {
      /* ignore */
    }
    try {
      if (window.localStorage.getItem('wraeclast_server_url')) return false;
    } catch {
      return true;
    }
  }
  return true;
}

/**
 * Returns true when a real squad server URL is available (either remote HTTPS, same-origin self-hosted Node server,
 * or explicitly saved by the user in `wraeclast_server_url`).
 */
export function hasConfiguredSquadServer(url?: string | null, isDesktop = false): boolean {
  const clean = (url ?? '').trim().replace(/\/+$/, '');
  if (!clean) return false;
  return !isUnconfiguredDefaultLocalServer(clean, isDesktop);
}
