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
  enableServerPob2?: boolean;
  pob2BundleDir?: string;
}): {
  server: http.Server;
  store: { close: () => void };
  pob2Compute?: { enabled: boolean; close: () => void };
};
