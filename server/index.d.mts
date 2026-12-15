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
  marketArchivePath?: string;
  marketArchivePollMs?: number;
  marketArchiveLeagues?: string[];
  pob2TimeoutMs?: number;
}): {
  server: http.Server;
  store: { close: () => void };
  pob2Compute?: { enabled: boolean; close: () => void };
  marketArchive?: {
    recordRatesPayload: (payload: unknown, timestampMs?: number) => number;
    queryHistory: (q: { league: string; itemId: string; days?: number; nowMs?: number }) => unknown;
    listArchivedItems: (league: string) => unknown[];
    pollNow?: () => Promise<{ archived: number; leagues: string[] }>;
    close: () => void;
  };
};
