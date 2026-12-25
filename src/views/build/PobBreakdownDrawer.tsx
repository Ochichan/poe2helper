import { loadPins, savePins, type SheetTarget } from '../../engine/pinnedCalculation';
import { useEffect, useMemo, useRef } from 'react';
import { Loader2, X } from 'lucide-react';
import { useDismiss } from '../../components/useDismiss';
import { pobCalcLabelKo } from '../../data/pobLabelsKo';
import type { AppStore } from '../../store/useAppStore';
import type { PobBreakdown, PobBreakdownMod, PobCalcMode } from '../../types/pobPrecise';
import { localizePoe2NodeNameKo } from '../../utils/pob2Ko';
import { pobSlotKo } from './pobSlots';
import { usePobQuery } from './usePobQuery';

export type PobBreakdownTarget =
  | { kind: 'cell'; id: string; titleKo: string; coordinate: Omit<SheetTarget,'skill'|'activeSkill'> }
  | { kind: 'stat'; stat: string; titleKo: string; actor?: 'player' | 'minion' };

const MINION_OFFENSIVE_STATS = new Set([
  'CombinedDPS',
  'TotalDPS',
  'AverageDamage',
  'CritChance',
  'Speed',
  'HitSpeed',
  'TotalDot',
  'WithDotDPS',
]);

export interface PobCalcsContext {
  mode: PobCalcMode;
  selection: { socketGroup: number; activeSkill?: number; part?: number; statSet?: number } | null;
}

interface Props {
  store: AppStore;
  target: PobBreakdownTarget | null;
  calcContext?: PobCalcsContext;
  pinSkill?: Pick<SheetTarget, 'skill'|'activeSkill'>;
  onClose: () => void;
  /** Shows a passive node on the tree. Tree sources become links when this is given. */
  onJumpNode?: (nodeId: string) => void;
}

const SOURCE_KO: Record<string, string> = {
  Item: '장비',
  Tree: '패시브',
  Skill: '스킬',
  Base: '기본',
  Config: '설정',
  Custom: '직접 입력',
  Buff: '버프',
  Flask: '플라스크',
  Charm: '호신부',
  Class: '클래스',
  Ascendancy: '전직',
  Player: '캐릭터',
  Enemy: '적',
  Tattoo: '문신',
  Pantheon: '판테온',
  Mastery: '마스터리',
  Other: '기타',
};

const TYPE_KO: Record<string, string> = {
  BASE: '기본',
  INC: '증가',
  MORE: '추가 배율',
  FLAG: '플래그',
  OVERRIDE: '고정',
  LIST: '목록',
  MAX: '최대',
};

function modValue(mod: PobBreakdownMod): string {
  if (mod.displayValue) return mod.displayValue;
  if (mod.value === null || mod.value === undefined) return '';
  if (typeof mod.value === 'boolean') return mod.value ? '적용' : '미적용';
  return String(mod.value);
}

function modUnit(mod: PobBreakdownMod): string {
  return mod.type === 'INC' || mod.type === 'MORE' ? '%' : '';
}

export function PobBreakdownDrawer({ store, target, calcContext, pinSkill, onClose, onJumpNode }: Props) {
  useDismiss(target !== null, onClose, '.pobx-drawer, .pobx-cell-btn, .pob-stat-cell', { respectModal: true });
  const drawerRef = useRef<HTMLElement>(null);
  const focusInsideRef = useRef(false);
  const open = target !== null;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const drawer = drawerRef.current;
    drawer?.focus();
    focusInsideRef.current = true;
    const onFocusIn = (event: FocusEvent) => {
      const node = event.target;
      focusInsideRef.current = Boolean(drawer && node instanceof Node && drawer.contains(node));
    };
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target;
      if (!(drawer && node instanceof Node && drawer.contains(node))) {
        focusInsideRef.current = false;
      }
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('pointerdown', onPointerDown, true);
      const active = document.activeElement;
      const stillInsideOrReset =
        active === null || active === document.body || (drawer !== null && drawer.contains(active));
      if (focusInsideRef.current && stillInsideOrReset && opener?.isConnected) {
        opener.focus();
      }
    };
  }, [open]);

  const contextKey = calcContext ? `${calcContext.mode}|${JSON.stringify(calcContext.selection)}` : '';
  const statActor: 'player' | 'minion' | undefined =
    target?.kind === 'stat'
      ? (target.actor ??
          (store.pobPrecise.view.outputs?.mainSkill?.isMinion && MINION_OFFENSIVE_STATS.has(target.stat)
            ? 'minion'
            : undefined))
      : undefined;
  const key = target
    ? target.kind === 'cell'
      ? `cell:${target.id}|${contextKey}`
      : `stat:${target.stat}|${statActor ?? 'player'}`
    : 'none';
  const query = usePobQuery<PobBreakdown>(
    store.pobPrecise,
    key,
    async (call) => {
      if (target?.kind === 'cell') {
        if (calcContext) {
          await call('setCalcMode', { mode: calcContext.mode });
          if (calcContext.selection) {
            try {
              await call('setCalcsSkill', calcContext.selection);
            } catch {
              // The selected skill group no longer exists in this build; fall back to PoB2's choice.
            }
          }
        }
        return call<PobBreakdown>('calcsBreakdown', { id: target.id });
      }
      return call<PobBreakdown>('statBreakdown', {
        stat: target?.kind === 'stat' ? target.stat : '',
        ...(statActor ? { actor: statActor } : {}),
      });
    },
    target !== null,
  );

  const data = query.data;
  const tree = store.pob2Bundle?.tree;
  const groups = useMemo(() => {
    const out = new Map<string, PobBreakdownMod[]>();
    for (const mod of data?.mods ?? []) {
      const source = mod.source ?? 'Other';
      const list = out.get(source);
      if (list) list.push(mod);
      else out.set(source, [mod]);
    }
    return [...out.entries()];
  }, [data]);

  if (!target) return null;
  const missing = data?.found === false;
  const empty = data && !missing && data.lines.length === 0 && data.tables.length === 0 && data.mods.length === 0;

  return (
    <div className="pobx-drawer-wrap">
      <aside ref={drawerRef} tabIndex={-1} className="pobx-drawer" role="dialog" aria-label={`${target.titleKo} 계산 근거`}>
        <header className="pobx-drawer-head">
          <div style={{ minWidth: 0 }}>
            <div className="pobx-drawer-title">{target.titleKo}</div>
            <div className="pobx-drawer-sub">PoB2 계산 근거</div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="계산 근거 닫기">
            <X size={14} />
          </button>
        </header>

        <div className="pobx-drawer-body">
          {data && !missing && (target.kind === 'stat' || pinSkill) && (
            <button className="btn btn-sm" type="button" onClick={() => {
              if (target.kind === 'cell' && !pinSkill) return;
              const pin = {
                title: target.titleKo,
                mode: calcContext?.mode ?? 'EFFECTIVE',
                target:
                  target.kind === 'stat'
                    ? { stat: target.stat, ...(statActor ? { actor: statActor } : {}) }
                    : { ...target.coordinate, ...pinSkill! },
              };
              const ok = savePins([pin,...loadPins().filter(p=>JSON.stringify(p)!==JSON.stringify(pin))]);
              store.pushToast(ok ? 'jade' : 'crimson', ok ? '계산 근거 고정' : '고정 실패', ok ? '비교 탭에서 최근 8개 항목을 양쪽 빌드로 계산할 수 있습니다.' : '저장 공간을 확인하세요.');
            }}>비교 탭에 계산 근거 고정</button>
          )}
          {query.loading && !data && (
            <p className="pobx-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Loader2 size={13} className="spin" /> 계산 근거를 불러오는 중
            </p>
          )}
          {query.error && <p className="pobx-error">{query.error}</p>}
          {missing && <p className="pobx-muted">이 빌드에는 이 수치의 계산 근거가 없습니다.</p>}
          {empty && <p className="pobx-muted">이 수치에 영향을 준 항목이 없습니다.</p>}

          {data && data.lines.length > 0 && (
            <section>
              <h3 className="pobx-drawer-h">계산식</h3>
              <pre className="pobx-formula mono">{data.lines.join('\n')}</pre>
            </section>
          )}

          {data?.tables.map((table, ti) => (
            <section key={`t${ti}`}>
              {table.label && <h3 className="pobx-drawer-h">{pobCalcLabelKo(table.label)}</h3>}
              <div className="table-x-scroll">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      {table.columns.map((col) => (
                        <th key={col.key}>{pobCalcLabelKo(col.label)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row, ri) => (
                      <tr key={ri}>
                        {table.columns.map((col) => (
                          <td key={col.key} className="num">
                            {row[col.key] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {table.footer && <p className="pobx-muted">{table.footer}</p>}
            </section>
          ))}

          {groups.length > 0 && (
            <section>
              <h3 className="pobx-drawer-h">
                영향을 준 항목 <span className="pobx-count num">{data?.mods.length}</span>
              </h3>
              {groups.map(([source, mods]) => (
                <div key={source} className="pobx-mod-group">
                  <div className="pobx-mod-group-title">{SOURCE_KO[source] ?? source}</div>
                  <ul className="pobx-mod-list">
                    {mods.map((mod, mi) => {
                      const nodeId = mod.nodeId;
                      const node = nodeId !== null ? tree?.nodes[String(nodeId)] : undefined;
                      const name = node ? localizePoe2NodeNameKo(node) : mod.sourceName || mod.name || '';
                      return (
                        <li key={mi} className="pobx-mod-row">
                          <span className="pobx-mod-value num">
                            {modValue(mod)}
                            {modUnit(mod)}
                          </span>
                          <span className="pobx-mod-main">
                            {nodeId !== null && onJumpNode ? (
                              <button type="button" className="link-btn" onClick={() => onJumpNode(String(nodeId))}>
                                {name}
                              </button>
                            ) : (
                              <span>{name}</span>
                            )}
                            <span className="pobx-mod-meta">
                              {[mod.type ? (TYPE_KO[mod.type] ?? mod.type) : null, mod.slot ? pobSlotKo(mod.slot) : null, mod.flags, mod.tags]
                                .filter((part) => part && String(part).trim() !== '')
                                .join(' · ')}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
