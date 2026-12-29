import { checkPactCapability, hasPact } from '../engine/pobIntegrity';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { exportPob2XmlDetailed, pob2VerificationBlockers } from '../engine/pob2XmlCodec';
import { hasPob2Engine, pob2Exclusive, pob2Status } from '../services/pob2Bridge';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { CalculationTrustTier, Pob2BuildState } from '../types/pob2';
import type {
  PobLoadResult,
  PobOutputs,
  PobPreciseView,
  TimelessProbeRequest,
  TimelessProbeResult,
} from '../types/pobPrecise';

export type PobEngineJob<T> = (call: <R>(method: string, args?: unknown) => Promise<R>) => Promise<T>;

export interface PobPreciseApi {
  view: PobPreciseView;
  /** Loads current build if needed, then runs `job` exclusively. */
  withBuild: <T>(job: PobEngineJob<T>) => Promise<T>;
  refresh: () => void;
}

const DEBOUNCE_MS = 220;

// FNV-1a over UTF-16 code units. It only has to tell two exported builds apart.
export function fingerprintOf(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${text.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

type EngineCall = <R>(method: string, args?: unknown) => Promise<R>;

// The engine holds one build. This records which one, across every hook instance and panel.
let loadedFingerprint: string | null = null;
let loadedMeta: { fingerprint: string; result: PobLoadResult } | null = null;

export function resetPobPreciseForTests(): void {
  loadedFingerprint = null;
  loadedMeta = null;
}

export function invalidatePobPreciseResultCache(cache: { current: string | null }): void {
  cache.current = null;
  loadedFingerprint = null;
  loadedMeta = null;
}

async function ensureLoaded(
  call: EngineCall,
  xml: string,
  fingerprint: string,
): Promise<PobLoadResult | null> {
  if (loadedFingerprint === fingerprint) {
    return loadedMeta?.fingerprint === fingerprint ? loadedMeta.result : null;
  }
  loadedFingerprint = null;
  loadedMeta = null;
  const loaded = await call<PobLoadResult>('loadBuild', { xml });
  loadedFingerprint = fingerprint;
  loadedMeta = { fingerprint, result: loaded };
  return loaded;
}

/** Ensures build is loaded; retries once if backend restarted the VM. */
async function runWithBuild<T>(
  call: EngineCall,
  xml: string,
  fingerprint: string,
  job: (call: EngineCall, loaded: PobLoadResult | null) => Promise<T>,
): Promise<T> {
  const loaded = await ensureLoaded(call, xml, fingerprint);
  try {
    return await job(call, loaded);
  } catch (err) {
    if (!(err instanceof Error) || !/no build is loaded|was restarted|thread stopped/.test(err.message)) throw err;
    loadedFingerprint = null;
    loadedMeta = null;
    const reloaded = await ensureLoaded(call, xml, fingerprint);
    return job(call, reloaded ?? loaded);
  }
}

/** Read the automatic preview only while the build that requested it is still active. */
export function requestPreciseOutputs(build: { xml: string; fingerprint: string }, signal: AbortSignal) {
  return pob2Exclusive(call => {
    signal.throwIfAborted();
    const callWhileActive: EngineCall = async <R>(method: string, args?: unknown) => {
      signal.throwIfAborted();
      const result = await call<R>(method, args);
      signal.throwIfAborted();
      return result;
    };
    return runWithBuild(callWhileActive, build.xml, build.fingerprint, async (run, loaded) => ({
      loaded,
      outputs: await run<PobOutputs>('outputs'),
    }));
  });
}

const NON_FATAL_EXPORT_WARNING = /PoB2가 읽지 못하는 줄|내보내지 않았습니다/;
const FATAL_LOAD_WARNING = /malformed|could not load|unknown tree|invalid|unrecogni[sz]ed gem/i;

function assertKnownGems(loaded: PobLoadResult | null) {
  const warning = loaded?.warnings.find(message => /unrecogni[sz]ed gem/i.test(message));
  if (warning) throw new Error(`PoB2가 인식하지 못한 젬이 있어 검산을 보류했습니다. ${warning}`);
}

export function isPobEngineCompatible(
  engineTreeVersion: string | null | undefined,
  buildTreeVersion: string | null | undefined,
  patchMode: Pob2BuildState['patchMode'],
): boolean {
  const target = patchMode === '1.0' || buildTreeVersion === '1_0' ? '1_0' : '0_5';
  if (!engineTreeVersion) return true;
  if (engineTreeVersion === '1_0') return target === '0_5' || target === '1_0';
  return target === engineTreeVersion;
}

export function resolveCalculationTrustTier(opts: {
  completeDpsAvailable: boolean;
  hasPreciseOutputs: boolean;
}): CalculationTrustTier {
  if (opts.completeDpsAvailable) return 'cross_verified';
  if (opts.hasPreciseOutputs) return 'pob2_native';
  return 'scoped_only';
}

export function isNonFatalPobExportWarning(message: string): boolean {
  return NON_FATAL_EXPORT_WARNING.test(message);
}

export function isFatalPobLoadWarning(message: string): boolean {
  return FATAL_LOAD_WARNING.test(message);
}

/** Run against the build captured when a search started, including outside the build tab. */
export function withPobBuildState<T>(state: Pob2BuildState, bundle: LoadedPob2Bundle, job: PobEngineJob<T>, acceptLoadWarning?: (message: string) => boolean, isolateSheet = false): Promise<T> {
  const blockers = pob2VerificationBlockers(state);
  if (blockers.length) throw new Error(blockers.join(' · '));
  const { xml, warnings } = exportPob2XmlDetailed(state, bundle);
  const fatalExportWarnings = warnings.filter(message => !isNonFatalPobExportWarning(message));
  if (fatalExportWarnings.length) throw new Error(fatalExportWarnings.join(' · '));
  return pob2Exclusive(call => {
    if (isolateSheet) { loadedFingerprint = null; loadedMeta = null; }
    return runWithBuild(call, xml, fingerprintOf(xml), async (run, loaded) => {
      assertKnownGems(loaded);
      const errors = loaded?.warnings.filter(message => {
        if (acceptLoadWarning?.(message)) return false;
        // When no custom filter is given, tolerate minor non-fatal PoB2 warnings (unrecognized mod line, unused passives, etc.)
        if (!acceptLoadWarning) return isFatalPobLoadWarning(message);
        return true;
      });
      if (errors?.length) throw new Error(errors.join(' · '));
      if (hasPact(state)) checkPactCapability(await run<PobOutputs>('outputs'));
      if (!isolateSheet) return job(run);
      // A sheet query can change skill/part selection in the VM. Force a clean reload for the next caller.
      return job(run).finally(() => { loadedFingerprint = null; loadedMeta = null; });
    });
  });
}

/**
 * Runs a read-only PoB2 `timelessProbe` against `state` to measure per-notable, Desecrated override,
 * conqueror keystone, and existing-node removal DPS/EHP weights.
 */
export function probeTimelessWithBuild(
  state: Pob2BuildState,
  bundle: LoadedPob2Bundle,
  request: TimelessProbeRequest,
  signal?: AbortSignal,
): Promise<TimelessProbeResult> {
  return withPobBuildState(state, bundle, async (call) => {
    signal?.throwIfAborted();
    const res = await call<TimelessProbeResult>('timelessProbe', request);
    signal?.throwIfAborted();
    return res;
  });
}

const INITIAL_VIEW: PobPreciseView = {
  engine: 'pob2',
  state: 'unavailable',
  available: false,
  stale: false,
  outputs: null,
  summary: null,
  loadWarnings: [],
  error: null,
  calcMs: null,
  pobCommit: null,
  calculationTreeVersion: null,
  epoch: 0,
};

export function usePobPrecise(state: Pob2BuildState, bundle: LoadedPob2Bundle | null, enabled = true): PobPreciseApi {
  const installed = useMemo(() => hasPob2Engine(), []);
  const [engineTreeVersion, setEngineTreeVersion] = useState<string | null>(null);
  const compatible = Boolean(bundle) && isPobEngineCompatible(engineTreeVersion, bundle?.tree.version, state.patchMode);
  const available = installed && compatible;
  const [view, setView] = useState<PobPreciseView>(() => ({
    ...INITIAL_VIEW,
    available,
    state: available ? 'idle' : 'unavailable',
    error: installed && bundle && !compatible ? `내장 PoB2 엔진(${engineTreeVersion ?? '?'})이 빌드 버전과 호환되지 않습니다.` : null,
  }));
  const [nonce, setNonce] = useState(0);
  // Allows refresh() (e.g. CLI) to compute once while enabled is false.
  const [forced, setForced] = useState(false);
  const resultFingerprint = useRef<string | null>(null);
  const calculatedState = useRef<Pob2BuildState | null>(null);

  useEffect(() => {
    if (!installed) return;
    let cancelled = false;
    void pob2Status().then((status) => {
      if (cancelled) return;
      const version = status.calculationTreeVersion ?? '1_0';
      setEngineTreeVersion(version);
      setView((v) => ({
        ...v,
        runtime: status.runtime,
        pobCommit: status.pobCommit,
        calculationTreeVersion: status.calculationTreeVersion ?? null,
        error: v.error ?? status.lastError,
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [installed]);

  useEffect(() => {
    if (!available) invalidatePobPreciseResultCache(resultFingerprint);
    setView((current) => {
      if (!available) {
        return {
          ...INITIAL_VIEW,
          pobCommit: current.pobCommit,
          available: false,
          state: 'unavailable',
          calculationTreeVersion: engineTreeVersion,
          error: installed && bundle && !compatible ? `내장 PoB2 엔진(${engineTreeVersion ?? '?'})이 빌드 버전과 호환되지 않습니다.` : null,
        };
      }
      return current.available ? current : { ...current, available: true, state: 'idle', error: null };
    });
  }, [available, bundle, compatible, engineTreeVersion, installed]);

  const exported = useMemo(() => {
    if (!available || !(enabled || forced) || !bundle) return null;
    try {
      const blockers = pob2VerificationBlockers(state);
      if (blockers.length) throw new Error(blockers.join(' · '));
      const res = exportPob2XmlDetailed(state, bundle);
      return { xml: res.xml, fingerprint: fingerprintOf(res.xml), warnings: res.warnings, pact: hasPact(state) };
    } catch (err) {
      return { xml: '', fingerprint: `error:${String(err)}`, warnings: [err instanceof Error ? err.message : String(err)] };
    }
  }, [available, enabled, forced, bundle, state]);

  const exportedRef = useRef(exported);
  exportedRef.current = exported;
  const activeRef = useRef(enabled || forced);
  activeRef.current = enabled || forced;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  // Build edits while another view is active invalidate prior outputs so returning or querying
  // via `wl build.precise.get` does not serve stale numbers.
  useEffect(() => {
    if (!activeRef.current && resultFingerprint.current !== null) {
      resultFingerprint.current = null;
      setView((v) => (v.outputs ? { ...v, stale: true } : v));
    }
  }, [state]);

  useEffect(() => {
    if (!exported) return;
    if (!exported.xml) {
      resultFingerprint.current = null;
      setView((v) => ({ ...v, state: 'error', error: exported.warnings.join(' · ') || 'PoB2 XML을 만들지 못했습니다.', outputs: null, summary: null, stale: true }));
      return;
    }
    if (resultFingerprint.current === exported.fingerprint) {
      calculatedState.current = state;
      setView((v) => (v.state === 'ready' && !v.stale ? v : { ...v, state: 'ready', stale: false, error: null }));
      if (!enabledRef.current) setForced(false);
      return;
    }
    setView((v) => ({ ...v, stale: resultFingerprint.current !== exported.fingerprint, state: 'calculating' }));
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const started = performance.now();
      requestPreciseOutputs(exported, controller.signal)
        .then(({ loaded, outputs }) => {
          if (controller.signal.aborted) return;
          assertKnownGems(loaded);
          if (exported.pact) checkPactCapability(outputs);
          resultFingerprint.current = exported.fingerprint;
          calculatedState.current = state;
          setView((v) => ({
            ...v,
            state: 'ready',
            revision: exported.fingerprint,
            stale: false,
            outputs,
            summary: loaded?.summary ?? v.summary,
            loadWarnings: [...new Set([...exported.warnings, ...(loaded?.warnings ?? [])])],
            error: null,
            calcMs: Math.round(performance.now() - started),
            epoch: v.epoch + 1,
          }));
          if (!enabledRef.current) setForced(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          loadedFingerprint = null;
          loadedMeta = null;
          setView((v) => ({ ...v, state: 'error', stale: true, error: err instanceof Error ? err.message : String(err) }));
          if (!enabledRef.current) setForced(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [exported, nonce]);

  const withBuild = useCallback(<T,>(job: PobEngineJob<T>): Promise<T> => {
    const current = exportedRef.current;
    if (!current || !current.xml) return Promise.reject(new Error('PoB2 엔진을 쓸 수 없습니다.'));
    return pob2Exclusive((call) => runWithBuild(call, current.xml, current.fingerprint, async (run, loaded) => {
      assertKnownGems(loaded);
      if (current.pact) checkPactCapability(await run<PobOutputs>('outputs'));
      return job(run);
    }));
  }, []);

  const refresh = useCallback(() => {
    loadedFingerprint = null;
    loadedMeta = null;
    resultFingerprint.current = null;
    setForced(true);
    setNonce((n) => n + 1);
  }, []);

  // Do not expose a prior build even for the render before the debounce effect runs.
  const changed = exported ? exported.fingerprint !== view.revision : calculatedState.current !== state;
  return useMemo(() => {
    if (!view.outputs || (available && !changed && !view.stale && view.state === 'ready')) {
      return { view, withBuild, refresh };
    }
    return {
      view: { ...view, outputs: null, summary: null, stale: true, loadWarnings: [], revision: undefined },
      withBuild, refresh,
    };
  }, [view, withBuild, refresh, changed, available]);
}
