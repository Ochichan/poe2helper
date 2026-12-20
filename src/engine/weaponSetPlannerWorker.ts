import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState } from '../types/pob2';
import { optimizeWeaponSetPassives, type WeaponSetPlanOptions } from './weaponSetPlanner';

type Request = { bundle: LoadedPob2Bundle; base: Pob2BuildState; options: WeaponSetPlanOptions };
type Result = ReturnType<typeof optimizeWeaponSetPassives>;
type Response = { result: Result } | { error: string };

if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (event: MessageEvent<Request>) => {
    const { bundle, base, options } = event.data;
    try {
      self.postMessage({ result: optimizeWeaponSetPassives(bundle, base, options) } satisfies Response);
    } catch (error) {
      self.postMessage({ error: error instanceof Error ? error.message : String(error) } satisfies Response);
    }
  };
}

export async function optimizeWeaponSetPassivesAsync(
  bundle: LoadedPob2Bundle, base: Pob2BuildState, options: WeaponSetPlanOptions, signal?: AbortSignal,
): Promise<Result> {
  signal?.throwIfAborted();
  if (typeof Worker === 'undefined') return optimizeWeaponSetPassives(bundle, base, options);
  const worker = new Worker(new URL('./weaponSetPlannerWorker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<Result>((resolve, reject) => {
      const stop = () => reject(new Error('무기 세트 탐색이 취소되었습니다.'));
      signal?.addEventListener('abort', stop, { once: true });
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        signal?.removeEventListener('abort', stop);
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.result);
      };
      worker.onerror = event => {
        signal?.removeEventListener('abort', stop);
        reject(new Error(event.message));
      };
      worker.postMessage({ bundle, base, options } satisfies Request);
    });
  } finally {
    worker.terminate();
  }
}
