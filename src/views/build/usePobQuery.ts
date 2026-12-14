import { useCallback, useEffect, useRef, useState } from 'react';
import type { PobEngineJob, PobPreciseApi } from '../../store/usePobPrecise';

export interface PobQuery<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Runs `job` against the build on screen, and again each time the engine finishes a new build or
 * `key` changes. A slower earlier answer never replaces a newer one.
 */
export function usePobQuery<T>(precise: PobPreciseApi, key: string, job: PobEngineJob<T>, enabled = true): PobQuery<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const jobRef = useRef(job);
  jobRef.current = job;
  const { withBuild } = precise;
  const { epoch } = precise.view;
  const available = precise.view.available && !precise.view.stale && precise.view.state === 'ready';

  const prevKeyRef = useRef(key);

  useEffect(() => {
    if (prevKeyRef.current !== key) {
      prevKeyRef.current = key;
      setData(null);
      setError(null);
    }
    if (!enabled || !available || epoch === 0) {
      setLoading(false);
      setData(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    withBuild((call) => jobRef.current(call))
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, available, epoch, key, nonce, withBuild]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data: available && prevKeyRef.current === key ? data : null, loading, error, reload };
}
