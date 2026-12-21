import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RotateCcw, Search } from 'lucide-react';
import { POB_CONFIG_TOOLTIP_KO, pobChoiceKo, pobConfigLabelKo, pobSectionKo } from '../../data/pobLabelsKo';
import type { AppStore } from '../../store/useAppStore';
import type { PobConfigOption, PobScalar } from '../../types/pobPrecise';
import { isImeComposing } from '../../utils/ime';
import { usePobQuery } from './usePobQuery';

interface Props {
  store: AppStore;
}

type ConfigValue = number | boolean | string | null;
const RESET_SENTINEL = Symbol('pobConfigReset');
type OptimisticConfigValue = ConfigValue | typeof RESET_SENTINEL;

function currentValue(option: PobConfigOption): PobScalar {
  return option.value ?? option.default ?? null;
}

function tooltipOf(option: PobConfigOption): string | undefined {
  const ko = Object.prototype.hasOwnProperty.call(POB_CONFIG_TOOLTIP_KO, option.var) ? POB_CONFIG_TOOLTIP_KO[option.var] : null;
  return ko ?? option.tooltip ?? undefined;
}

function OptionControl({
  option,
  overrideValue,
  optimisticValue,
  hasOverride,
  labelKo,
  onChange,
}: {
  option: PobConfigOption;
  overrideValue?: ConfigValue;
  optimisticValue?: OptimisticConfigValue;
  hasOverride: boolean;
  labelKo: string;
  onChange: (value: ConfigValue) => void;
}) {
  const isResetPending = optimisticValue === RESET_SENTINEL;
  const value: PobScalar = isResetPending
    ? (option.default ?? null)
    : hasOverride && overrideValue !== undefined && overrideValue !== null
      ? overrideValue
      : optimisticValue !== undefined && optimisticValue !== null
        ? optimisticValue
        : currentValue(option);
  const allowZero = option.type === 'countAllowZero' || option.type === 'integer' || option.type === 'float';
  const externalDraft = useMemo(() => {
    if (option.type === 'text') return typeof value === 'string' ? value : '';
    if (isResetPending) {
      if (typeof option.default === 'number' && (allowZero || option.default !== 0)) {
        return String(option.default);
      }
      return '';
    }
    if (typeof value === 'number' && (allowZero || value !== 0 || option.value !== null || hasOverride)) {
      return String(value);
    }
    return '';
  }, [option.type, option.value, option.default, value, allowZero, hasOverride, isResetPending]);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(externalDraft);

  useEffect(() => {
    if (!focused) {
      setDraft(externalDraft);
    }
  }, [externalDraft, focused]);

  if (option.type === 'check') {
    const on = value === true;
    return (
      <button
        type="button"
        role="switch"
        aria-label={labelKo}
        aria-checked={on}
        className={`pobx-switch ${on ? 'is-on' : ''}`}
        onClick={() => onChange(!on)}
      >
        <span className="pobx-switch-knob" />
      </button>
    );
  }
  if (option.type === 'list' && option.list) {
    const index = option.list.findIndex((entry) => entry.val === value);
    return (
      <select
        className="select pobx-config-select"
        aria-label={labelKo}
        value={index < 0 ? 0 : index}
        onChange={(e) => {
          const picked = option.list?.[Number(e.target.value)];
          if (picked && picked.val !== value) onChange(picked.val as ConfigValue);
        }}
      >
        {option.list.map((entry, i) => (
          <option key={i} value={i}>
            {pobChoiceKo(entry.label)}
          </option>
        ))}
      </select>
    );
  }
  if (option.type === 'text') {
    return (
      <input
        className="input pobx-config-number"
        aria-label={labelKo}
        style={{ width: 160 }}
        value={draft}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          setFocused(false);
          const current = e.currentTarget.value;
          if (current === externalDraft) return;
          const next = current === '' ? null : current;
          if (next === null && !hasOverride) {
            setDraft(externalDraft);
            return;
          }
          onChange(next);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isImeComposing(e)) {
            e.currentTarget.blur();
          }
        }}
        onChange={(e) => {
          setDraft(e.target.value);
        }}
      />
    );
  }
  const nonNegative = option.type === 'count' || option.type === 'countAllowZero';
  const commitNumeric = (raw: string) => {
    const cleaned = raw.replace(/,/g, '').trim();
    if (cleaned === '') {
      if (hasOverride) {
        onChange(null);
        setDraft('');
      } else {
        setDraft(externalDraft);
      }
      return;
    }
    if (cleaned === '-' || cleaned === '.' || cleaned === '-.') {
      setDraft(externalDraft);
      return;
    }
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) {
      setDraft(externalDraft);
      return;
    }
    let normalized = option.type === 'float' ? parsed : Math.trunc(parsed);
    if (nonNegative && normalized < 0) normalized = 0;
    const isUnchanged = normalized === value && String(normalized) === externalDraft;
    if (!isUnchanged) {
      onChange(normalized);
    }
    setDraft(String(normalized));
  };
  return (
    <input
      className="input num pobx-config-number"
      aria-label={labelKo}
      type="text"
      inputMode={nonNegative ? 'numeric' : 'text'}
      value={draft}
      placeholder={typeof option.default === 'number' && option.default !== 0 ? String(option.default) : '—'}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        setFocused(false);
        const current = e.currentTarget.value;
        if (current === externalDraft) return;
        commitNumeric(current);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isImeComposing(e)) {
          e.currentTarget.blur();
        }
      }}
      onChange={(e) => {
        setDraft(e.target.value);
      }}
    />
  );
}

export function PobConfigPanel({ store }: Props) {
  const precise = store.pobPrecise;
  const [showAll, setShowAll] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [search, setSearch] = useState('');
  const [optimistic, setOptimistic] = useState<Record<string, OptimisticConfigValue>>({});
  const overrides = useMemo(() => store.pob2State.pobConfig ?? {}, [store.pob2State.pobConfig]);
  const overrideCount = Object.keys(overrides).length;

  const query = usePobQuery<PobConfigOption[]>(
    precise,
    showAll ? 'all' : 'relevant',
    (call) => call<PobConfigOption[]>('configOptions', { showAll }),
    true,
    { keepPreviousData: true },
  );

  const stale = precise.view.stale;
  const lastSettledDataRef = useRef<PobConfigOption[] | null>(null);
  useEffect(() => {
    if (query.data && !stale && query.data !== lastSettledDataRef.current) {
      lastSettledDataRef.current = query.data;
      setOptimistic({});
    }
  }, [query.data, stale]);

  useEffect(() => { setConfirmReset(false); }, [overrides, search, showAll, store.activeSavedBuildId]);

  const needle = search.trim().toLowerCase();
  const sections = useMemo(() => {
    const out = new Map<string, PobConfigOption[]>();
    for (const option of query.data ?? []) {
      if (!showAll && !option.shown && !Object.prototype.hasOwnProperty.call(overrides, option.var)) continue;
      if (needle) {
        const hay = `${option.label} ${pobConfigLabelKo(option)} ${option.var} ${tooltipOf(option) ?? ''} ${option.list?.map(item => pobChoiceKo(item.label)).join(' ') ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      const list = out.get(option.section);
      if (list) list.push(option);
      else out.set(option.section, [option]);
    }
    return [...out.entries()];
  }, [query.data, showAll, needle, overrides]);

  const total = query.data?.length ?? 0;
  const visible = sections.reduce((sum, [, list]) => sum + list.length, 0);

  // A value the player sets is kept even when it equals the PoB2 default, because the app's own
  // settings can also feed this option and the player's choice has to win. The reset button removes it.
  const setValue = (option: PobConfigOption, value: ConfigValue) => {
    setOptimistic((prev) => ({ ...prev, [option.var]: value === null ? RESET_SENTINEL : value }));
    store.setPobConfigValues({ [option.var]: value });
  };

  if (!precise.view.available) return null;

  return (
    <section className="panel" aria-label="PoB2 계산 옵션">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h2 className="panel-title">PoB2 계산 옵션</h2>
        <span className="panel-hint num">
          {needle ? `검색 결과 ${visible}개` : showAll ? `전체 ${total}개` : `이 빌드에 영향을 주는 ${visible}개`}
          {overrideCount > 0 ? ` · 바꾼 값 ${overrideCount}개` : ''}
        </span>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="pobx-sheet-toolbar">
          <div className="segmented" role="group" aria-label="표시할 옵션 범위">
            <button
              type="button"
              className={`segmented-btn ${!showAll ? 'active' : ''}`}
              aria-pressed={!showAll}
              onClick={() => setShowAll(false)}
            >
              관련 옵션만
            </button>
            <button type="button" className={`segmented-btn ${showAll ? 'active' : ''}`} aria-pressed={showAll} onClick={() => setShowAll(true)}>
              전체 옵션
            </button>
          </div>
          <div className="pobx-search">
            <Search size={13} aria-hidden />
            <input
              className="input"
              type="search"
              value={search}
              placeholder="옵션 검색 (예: 감전, 보스, 충전)"
              aria-label="PoB2 계산 옵션 검색"
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={overrideCount === 0}
            onClick={() => {
              if (!confirmReset) {
                setConfirmReset(true);
                return;
              }
              setConfirmReset(false);
              const keys = Object.keys(overrides);
              setOptimistic((prev) => ({
                ...prev,
                ...Object.fromEntries(keys.map((key) => [key, RESET_SENTINEL])),
              }));
              store.setPobConfigValues(Object.fromEntries(keys.map((key) => [key, null])));
            }}
          >
            <RotateCcw size={12} /> {confirmReset ? `검색 밖 항목 포함 ${overrideCount}개 초기화 확인` : '바꾼 값 모두 되돌리기'}
          </button>
          {confirmReset && <button type="button" className="btn btn-sm" onClick={() => setConfirmReset(false)}>취소</button>}
        </div>

        {query.error && <p className="pobx-error">{query.error}</p>}
        {!query.data && !query.error && (
          <p className="pobx-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Loader2 size={13} className="spin" /> PoB2 옵션을 불러오는 중
          </p>
        )}
        {query.data && visible === 0 && <div className="pobx-muted" role="status">
          {needle ? '일치하는 전투 설정이 없습니다. ' : '현재 빌드에 표시할 설정이 없습니다. '}
          {needle && <button type="button" className="btn btn-sm" onClick={() => setSearch('')}>검색 지우기</button>}
          {!showAll && <button type="button" className="btn btn-sm" onClick={() => setShowAll(true)}>전체 설정에서 찾기</button>}
        </div>}

        <div className={`pobx-config-grid ${precise.view.stale ? 'is-stale' : ''}`}>
          {sections.map(([section, options]) => (
            <article key={section} className="pobx-config-card">
              <h3 className="pobx-config-title">
                {pobSectionKo(section)} <span className="pobx-count num">{options.length}</span>
              </h3>
              <ul className="pobx-config-list">
                {options.map((option) => {
                  const changed = Object.prototype.hasOwnProperty.call(overrides, option.var);
                  const labelKo = pobConfigLabelKo(option);
                  return (
                    <li key={option.var} className={`pobx-config-row ${changed ? 'is-changed' : ''}`} title={tooltipOf(option)}>
                      <span className="pobx-config-label">{labelKo}</span>
                      <span className="pobx-config-control">
                        {changed && (
                          <button
                            type="button"
                            className="pobx-config-reset"
                            aria-label={`${labelKo} 기본값으로`}
                            title="기본값으로"
                            onClick={() => {
                              setOptimistic((prev) => ({ ...prev, [option.var]: RESET_SENTINEL }));
                              store.setPobConfigValues({ [option.var]: null });
                            }}
                          >
                            <RotateCcw size={11} />
                          </button>
                        )}
                        <OptionControl
                          option={option}
                          hasOverride={changed}
                          overrideValue={changed ? overrides[option.var] : undefined}
                          optimisticValue={optimistic[option.var]}
                          labelKo={labelKo}
                          onChange={(value) => setValue(option, value)}
                        />
                      </span>
                    </li>
                  );
                })}
              </ul>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
