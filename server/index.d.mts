import type http from 'node:http';

export function createSquadServer(options?: {
  inviteCode?: string;
  distDir?: string;
  dbPath?: string;
  skipExternalFetch?: boolean;
}): {
  server: http.Server;
  store: { close: () => void };
};
