import { useState } from 'react';
import {
  loadPins,
  savePins,
  evaluatePin,
  type CalculationPin,
  type PinnedValue,
} from '../../engine/pinnedCalculation';
import type { AppStore } from '../../store/useAppStore';
import { withPobBuildState } from '../../store/usePobPrecise';
import { calculationVersionForPatchMode, loadFullPob2Bundle } from '../../services/pob2DataLoader';
import type { Pob2BuildState } from '../../types/pob2';

async function measure(pin: CalculationPin, state: Pob2BuildState): Promise<PinnedValue> {
  const bundle = await loadFullPob2Bundle(calculationVersionForPatchMode(state.patchMode, state.treeVersion));
  return withPobBuildState(state, bundle, evaluatePin(pin), undefined, true);
}

function Value({ name, entry }: { name: string; entry: PromiseSettledResult<PinnedValue> }) {
  if (entry.status === 'rejected')
    return (
      <div>
        {name} · {String(entry.reason)}
      </div>
    );
  const { value, detail, skill } = entry.value;
  return (
    <details>
      <summary>
        {name} · {skill} · <strong>{value}</strong>
      </summary>
      {!detail && '세부 계산 근거 없음'}
      {detail?.lines.map((line, i) => (
        <div key={i}>{line}</div>
      ))}
      {detail?.mods.map((mod, i) => (
        <div key={i}>
          {mod.sourceName || mod.source} · {mod.displayValue ?? String(mod.value)}
        </div>
      ))}
      {detail?.tables.map((table, i) => (
        <div key={i}>
          {table.label}
          {table.rows.map((row, j) => (
            <div key={j}>{table.columns.map((c) => c.label + ' ' + (row[c.key] ?? '—')).join(' · ')}</div>
          ))}
        </div>
      ))}
    </details>
  );
}

export function PinnedCalculations({ store }: { store: AppStore }) {
  const [pins, setPins] = useState(loadPins);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<
    Record<
      string,
      {
        current: Pob2BuildState;
        ref: Pob2BuildState;
        pair: PromiseSettledResult<PinnedValue>[];
        matched: boolean;
      }
    >
  >({});
  const current = store.pob2State;
  const ref = store.pob2CompareRef?.state;
  if (!pins.length) return null;
  const compare = async (pin: CalculationPin, matched = false) => {
    if (!ref || busy) return;
    setBusy(true);
    try {
      const compared = matched
        ? {
            ...ref,
            enemyLevel: current.enemyLevel,
            enemyResPct: current.enemyResPct,
            config: current.config,
            pobConfig: current.pobConfig,
          }
        : ref;
      const pair = await Promise.allSettled([measure(pin, current), measure(pin, compared)]);
      setResults((prev) => ({ ...prev, [JSON.stringify(pin)]: { current, ref, pair, matched } }));
    } finally {
      setBusy(false);
    }
  };
  const differs =
    ref &&
    (current.enemyLevel !== ref.enemyLevel ||
      current.enemyResPct !== ref.enemyResPct ||
      current.activeWeaponSet !== ref.activeWeaponSet ||
      current.treeVersion !== ref.treeVersion ||
      JSON.stringify(current.pobConfig) !== JSON.stringify(ref.pobConfig) ||
      JSON.stringify(current.config) !== JSON.stringify(ref.config));
  return (
    <section className="panel panel-body" aria-label="고정한 계산 근거">
      <h2 className="panel-title">고정한 계산 근거</h2>
      {!ref && <p>비교할 기준 빌드를 설정하세요.</p>}
      {differs && (
        <p role="status">
          빌드별 적·버프·트리 또는 세트 설정이 다릅니다. 동일한 계산 모드에서 각 빌드의 조건을 따로 적용합니다.
        </p>
      )}
      {pins.map((p, i) => {
        const key = JSON.stringify(p);
        const saved = results[key];
        const pair = saved?.current === current && saved.ref === ref ? saved.pair : null;
        return (
          <div key={key} style={{ padding: '8px 0', overflowWrap: 'anywhere' }}>
            <strong>
              {p.title} · {p.mode === 'EFFECTIVE' ? '유효' : p.mode === 'BUFFED' ? '버프 적용' : p.mode === 'UNBUFFED' ? '버프 제외' : p.mode}
            </strong>{' '}
            <button
              className="btn btn-sm"
              disabled={!ref || busy || !store.pobPrecise.view.available}
              onClick={() => void compare(p)}
            >
              양쪽 재계산
            </button>{' '}
            {differs && current.treeVersion === ref?.treeVersion && (
              <button
                className="btn btn-sm"
                disabled={busy || !store.pobPrecise.view.available}
                onClick={() => void compare(p, true)}
              >
                현재 적·버프 설정으로 양쪽 재계산
              </button>
            )}
            <button
              className="btn btn-sm"
              disabled={busy}
              onClick={() => {
                const next = pins.filter((_, n) => n !== i);
                if (savePins(next)) setPins(next);
              }}
            >
              고정 해제
            </button>
            {pair && (
              <>
                <p>
                  {saved.matched ? '현재 적·버프 설정 사용 · 장비와 세트는 빌드별 유지' : '각 빌드의 설정 사용'}
                </p>
                <Value name="현재" entry={pair[0]} />
                <Value name="기준" entry={pair[1]} />
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
