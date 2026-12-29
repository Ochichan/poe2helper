import { rankTimelessSeeds } from '../engine/timelessRanker';
import type { TimelessSearchRequest, TimelessSearchResponse, TimelessSeedTable } from '../types/timeless';

export interface TimelessWorkerRequest {
  id: number;
  table: TimelessSeedTable;
  request: TimelessSearchRequest;
}

export interface TimelessWorkerResponse {
  id: number;
  ok: boolean;
  result?: TimelessSearchResponse;
  error?: string;
}

self.onmessage = (event: MessageEvent<TimelessWorkerRequest>) => {
  const { id, table, request } = event.data;
  try {
    const result = rankTimelessSeeds(table, request);
    self.postMessage({ id, ok: true, result } satisfies TimelessWorkerResponse);
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies TimelessWorkerResponse);
  }
};
