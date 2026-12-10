import type http from 'node:http';

export function createSquadServer(options?: {
  inviteCode?: string;
  maxUsers?: number;
  maxSquadMembers?: number;
  minPasswordLength?: number;
  distDir?: string;
  dbPath?: string;
  skipExternalFetch?: boolean;
  disableRateLimit?: boolean;
  trustProxy?: boolean;
  fetchFn?: typeof fetch;
}): {
  server: http.Server;
  store: { close: () => void };
};
