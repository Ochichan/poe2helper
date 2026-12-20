import type { CraftDb } from '../types/craftDb';
import {
  compareCraftStrategies,
  runCraftProgramSimulation,
  type CompareCraftStrategiesInput,
  type CraftProgramPlan,
  type CraftProgramResult,
  type CraftStrategyComparisonRow,
} from './craftProgramEngine';
import { runCraftSimulation, type CraftPlan, type CraftResult } from './craftSimEngine';

type WorkerRequest =
  | { kind?: 'plan'; db: CraftDb; plan: CraftPlan }
  | { kind: 'program'; db: CraftDb; plan: CraftProgramPlan }
  | { kind: 'compare'; db: CraftDb; input: CompareCraftStrategiesInput };

type Reply<T> = { result: T } | { error: string };

if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (event: MessageEvent<WorkerRequest>) => {
    try {
      const msg = event.data;
      if (msg.kind === 'program') {
        self.postMessage({ result: runCraftProgramSimulation(msg.db, msg.plan) });
      } else if (msg.kind === 'compare') {
        self.postMessage({ result: compareCraftStrategies(msg.db, msg.input) });
      } else {
        self.postMessage({ result: runCraftSimulation(msg.db, msg.plan) });
      }
    } catch (error) {
      self.postMessage({ error: error instanceof Error ? error.message : '시뮬레이션 실패' });
    }
  };
}

function invokeCraftWorker<TResult>(payload: WorkerRequest, signal?: AbortSignal): Promise<TResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('시뮬레이션 취소'));
      return;
    }
    const worker = new Worker(new URL('./craftSimWorker.ts', import.meta.url), { type: 'module' });
    const cleanup = () => {
      worker.terminate();
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      cleanup();
      reject(new Error('시뮬레이션 취소'));
    };
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = (event: MessageEvent<Reply<TResult>>) => {
      cleanup();
      if ('result' in event.data) resolve(event.data.result);
      else reject(new Error(event.data.error));
    };
    worker.onerror = (event) => {
      cleanup();
      reject(new Error(event.message || '시뮬레이션 실패'));
    };
    try {
      worker.postMessage(payload);
    } catch (e) {
      cleanup();
      reject(e);
    }
  });
}

export function runCraftSimulationInWorker(
  db: CraftDb,
  plan: CraftPlan,
  signal?: AbortSignal,
): Promise<CraftResult> {
  return invokeCraftWorker<CraftResult>({ db, plan }, signal);
}

export function runCraftProgramInWorker(
  db: CraftDb,
  plan: CraftProgramPlan,
  signal?: AbortSignal,
): Promise<CraftProgramResult> {
  return invokeCraftWorker<CraftProgramResult>({ kind: 'program', db, plan }, signal);
}

export function compareCraftStrategiesInWorker(
  db: CraftDb,
  input: CompareCraftStrategiesInput,
  signal?: AbortSignal,
): Promise<CraftStrategyComparisonRow[]> {
  return invokeCraftWorker<CraftStrategyComparisonRow[]>({ kind: 'compare', db, input }, signal);
}
