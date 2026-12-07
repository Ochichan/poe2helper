import type http from 'node:http';

export function createSquadServer(options?: {
  inviteCode?: string;
  distDir?: string;
  dbPath?: string;
}): {
  server: http.Server;
  store: { close: () => void };
};
