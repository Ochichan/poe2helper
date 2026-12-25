import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Copy, Loader2, Search } from 'lucide-react';
import { pobCalcLabelKo, pobWarningKo } from '../../data/pobLabelsKo';
import { writeClipboard } from '../../services/nativeBridge';
import type { AppStore } from '../../store/useAppStore';
import type {
  PobCalcMode,
  PobCalcRow,
  PobCalcSection,
  PobCalcsSheet as SheetData,
  PobCalcsSkillOptions,
  PobNotCountedLine,
} from '../../types/pobPrecise';
import { PobBreakdownDrawer, type PobBreakdownTarget } from './PobBreakdownDrawer';
import { pobSlotKo } from './pobSlots';
import { usePobQuery } from './usePobQuery';

interface Props {
  store: AppStore;
  onJumpNode?: (nodeId: string) => void;
}

const MODES: Array<{ id: PobCalcMode; labelKo: string; hintKo: string }> = [
  { id: 'UNBUFFED', labelKo: '버프 없음', hintKo: '오라와 버프를 뺀 마을 상태' },
  { id: 'BUFFED', labelKo: '버프 적용', hintKo: '오라와 버프를 켠 은신처 상태' },
  { id: 'COMBAT', labelKo: '전투 중', hintKo: '충전과 전투 중 조건까지 적용' },
  { id: 'EFFECTIVE', labelKo: '유효 DPS', hintKo: '적 저항과 디버프까지 적용' },
];

const GROUPS: Array<{ id: 0 | 1 | 2 | 3; labelKo: string }> = [
  { id: 0, labelKo: '전체' },
  { id: 1, labelKo: '공격' },
  { id: 2, labelKo: '자원 · 능력치' },
  { id: 3, labelKo: '방어' },
];

const NOT_COUNTED_SOURCE_KO: Record<PobNotCountedLine['source'], string> = {
  item: '장비',
  jewel: '주얼',
  flask: '플라스크',
  charm: '호신부',
  custom: '직접 입력',
};

interface SkillSelection {
  socketGroup: number;
  activeSkill?: number;
  part?: number;
  statSet?: number;
}

function isHeaderRow(row: PobCalcRow): boolean {
  return row.label === '' && row.cells.some((cell) => cell.text.trim().endsWith(':'));
}

function matchesFilter(section: PobCalcSection, needle: string): boolean {
  if (!needle) return true;
  const hay = [section.label, pobCalcLabelKo(section.label)];
  for (const sub of section.subSections) {
    hay.push(sub.label, pobCalcLabelKo(sub.label));
    for (const row of sub.rows) hay.push(row.label, pobCalcLabelKo(row.label));
  }
  return hay.some((text) => text.toLowerCase().includes(needle));
}

function SectionCard({
  section,
  needle,
  onOpen,
}: {
  section: PobCalcSection;
  needle: string;
  onOpen: (target: PobBreakdownTarget) => void;
}) {
  return (
    <article className="pobx-sheet-card" style={{ ['--pobx-accent' as string]: section.color ?? 'var(--border-strong)' }}>
      {section.subSections.map((sub, si) => {
        const rows = needle
          ? sub.rows.filter(
              (row) =>
                isHeaderRow(row) ||
                row.label.toLowerCase().includes(needle) ||
                pobCalcLabelKo(row.label).toLowerCase().includes(needle) ||
                pobCalcLabelKo(sub.label).toLowerCase().includes(needle) ||
                sub.label.toLowerCase().includes(needle),
            )
          : sub.rows;
        if (rows.every(isHeaderRow)) return null;
        const columns = Math.max(1, ...rows.map((row) => row.cells.length));
        return (
          <div key={`${sub.label}-${si}`} className="pobx-sheet-sub">
            <div className="pobx-sheet-sub-head">
              <h3 className="pobx-sheet-sub-title">{pobCalcLabelKo(sub.label)}</h3>
              {sub.extra && <span className="pobx-sheet-extra num">{sub.extra}</span>}
            </div>
            <div className="pobx-table-scroll" role="group" aria-label={`${pobCalcLabelKo(sub.label)} 계산표`} tabIndex={columns > 1 ? 0 : undefined}>
              <table className={`pobx-sheet-table ${columns > 1 ? 'is-wide' : ''}`}>
                <tbody>
                  {rows.map((row, ri) =>
                    isHeaderRow(row) ? (
                      <tr key={ri} className="pobx-sheet-head-row">
                        <th />
                        {row.cells.map((cell, ci) => (
                          <th key={ci} scope="col">
                            {pobCalcLabelKo(cell.text)}
                          </th>
                        ))}
                      </tr>
                    ) : (
                      <tr key={ri}>
                        <th scope="row">{pobCalcLabelKo(row.label)}</th>
                        {row.cells.map((cell, ci) => {
                          const id = cell.breakdownId;
                          return (
                            <td key={ci} className="num" colSpan={ci === row.cells.length - 1 ? columns - ci : 1}>
                              {id ? (
                                <button
                                  type="button"
                                  className="pobx-cell-btn"
                                  title="계산 근거 보기"
                                  onClick={() =>
                                    onOpen({
                                      kind: 'cell',
                                      id,
                                      coordinate: {section:section.id,sub:sub.label,row:row.label,column:ci},
                                      titleKo: `${pobCalcLabelKo(sub.label)} · ${pobCalcLabelKo(row.label)}`,
                                    })
                                  }
                                >
                                  {cell.text}
                                </button>
                              ) : (
                                cell.text
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </article>
  );
}

export function PobCalcsSheet({ store, onJumpNode }: Props) {
  const precise = store.pobPrecise;
  const outputs = precise.view.outputs;
  const [mode, setMode] = useState<PobCalcMode>('EFFECTIVE');
  const [selection, setSelection] = useState<SkillSelection | null>(null);
  const [group, setGroup] = useState<0 | 1 | 2 | 3>(0);
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<PobBreakdownTarget | null>(null);

  // The calc mode and the inspected skill live in the engine, and a rebuilt build resets them, so
  // every fetch applies them again first.
  const query = usePobQuery<{ sheet: SheetData; options: PobCalcsSkillOptions }>(
    precise,
    `${mode}|${JSON.stringify(selection)}`,
    async (call) => {
      await call('setCalcMode', { mode });
      if (selection) {
        try {
          await call('setCalcsSkill', selection);
        } catch {
          // The selected group no longer exists in this build. The engine keeps its own choice.
        }
      }
      const sheet = await call<SheetData>('calcsSheet');
      const options = await call<PobCalcsSkillOptions>('calcsSkillOptions');
      return { sheet, options };
    },
  );

  useEffect(() => { setTarget(null); }, [mode, selection, precise.view.epoch]);
  useEffect(() => {
    setSelection(null);
  }, [store.activeSavedBuildId, store.pob2State.classId, store.pob2State.ascendancyId]);
  const needle = search.trim().toLowerCase();
  const sections = useMemo(
    () =>
      (query.data?.sheet.sections ?? []).filter(
        (section) => section.id !== 'SkillSelect' && (group === 0 || section.group === group) && matchesFilter(section, needle),
      ),
    [query.data, group, needle],
  );

  const options = query.data?.options ?? null;
  const pick = (patch: Partial<SkillSelection>) => {
    if (!options) return;
    setSelection({ socketGroup: patch.socketGroup ?? options.socketGroup, ...patch });
  };

  const notCounted = outputs?.notCounted ?? [];
  const warnings = [...new Set([...(precise.view.loadWarnings ?? []), ...(outputs?.warnings ?? [])])];

  return (
    <div className="pobx-sheet">
      <div className="pobx-sheet-toolbar">
        <div className="pobx-sheet-pickers">
          {options && options.socketGroups.length > 0 && (
            <label className="pobx-field">
              <span className="pobx-field-label">스킬</span>
              <select
                className="select"
                value={options.socketGroup}
                onChange={(e) => pick({ socketGroup: Number(e.target.value) })}
              >
                {options.socketGroups.map((g) => (
                  <option key={g.index} value={g.index}>
                    {g.label || `그룹 ${g.index}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          {options && options.activeSkills.length > 1 && (
            <label className="pobx-field">
              <span className="pobx-field-label">액티브</span>
              <select
                className="select"
                value={options.activeSkill ?? 1}
                onChange={(e) => pick({ socketGroup: options.socketGroup, activeSkill: Number(e.target.value) })}
              >
                {options.activeSkills.map((s) => (
                  <option key={s.index} value={s.index}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {options && options.statSets.length > 1 && (
            <label className="pobx-field">
              <span className="pobx-field-label">피해 종류</span>
              <select
                className="select"
                value={options.statSet ?? 1}
                onChange={(e) =>
                  pick({
                    socketGroup: options.socketGroup,
                    activeSkill: options.activeSkill ?? undefined,
                    statSet: Number(e.target.value),
                  })
                }
              >
                {options.statSets.map((s) => (
                  <option key={s.index} value={s.index}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {options && options.parts.length > 1 && (
            <label className="pobx-field">
              <span className="pobx-field-label">스킬 단계</span>
              <select
                className="select"
                value={options.part ?? 1}
                onChange={(e) =>
                  pick({
                    socketGroup: options.socketGroup,
                    activeSkill: options.activeSkill ?? undefined,
                    part: Number(e.target.value),
                  })
                }
              >
                {options.parts.map((p) => (
                  <option key={p.index} value={p.index}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="segmented" role="group" aria-label="계산 기준">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={mode === m.id}
              title={m.hintKo}
              className={`segmented-btn ${mode === m.id ? 'active' : ''}`}
              onClick={() => setMode(m.id)}
            >
              {m.labelKo}
            </button>
          ))}
        </div>
      </div>

      <div className="pobx-sheet-toolbar">
        <div className="segmented" role="group" aria-label="계산표 구역">
          {GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              aria-pressed={group === g.id}
              className={`segmented-btn ${group === g.id ? 'active' : ''}`}
              onClick={() => setGroup(g.id)}
            >
              {g.labelKo}
            </button>
          ))}
        </div>
        <div className="pobx-search">
          <Search size={13} aria-hidden />
          <input
            className="input"
            type="search"
            value={search}
            placeholder="항목 검색 (예: 치명타, 저항)"
            aria-label="계산표 항목 검색"
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {query.loading && (
          <span className="pobx-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Loader2 size={12} className="spin" /> 계산 중
          </span>
        )}
      </div>

      {(notCounted.length > 0 || warnings.length > 0) && (
        <section className="pobx-notice" aria-label="계산에서 빠진 항목과 경고">
          {warnings.length > 0 && (
            <div className="pobx-notice-block">
              <h3 className="pobx-notice-title">
                <AlertTriangle size={13} aria-hidden /> 경고 <span className="pobx-count num">{warnings.length}</span>
              </h3>
              <ul className="pobx-notice-list">
                {warnings.map((line) => (
                  <li key={line}>{pobWarningKo(line)}</li>
                ))}
              </ul>
            </div>
          )}
          {notCounted.length > 0 && (
            <details className="pobx-notice-block" open={notCounted.length <= 8}>
              <summary className="pobx-notice-title">
                계산에서 빠진 옵션 <span className="pobx-count num">{notCounted.length}</span>
                <span className="pobx-notice-hint">PoB2가 읽지 못한 줄입니다. 아래 수치에 들어가지 않았습니다.</span>
              </summary>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const report = notCounted
                      .map((line) => `[${line.source}${line.slot ? `/${line.slot}` : ''}] ${line.line}`)
                      .join('\n');
                    void writeClipboard(report).then((ok) => {
                      store.pushToast(
                        ok ? 'jade' : 'crimson',
                        ok ? '제외 옵션 복사 완료' : '제외 옵션 복사 실패',
                        ok
                          ? 'GitHub 이슈나 커뮤니티에 붙여넣어 번역 누락을 제보할 수 있습니다.'
                          : '클립보드 접근 권한을 확인해 주세요.',
                      );
                    });
                  }}
                >
                  <Copy size={12} />
                  누락 옵션 복사 (제보용)
                </button>
              </div>
              <ul className="pobx-notice-list">
                {notCounted.map((line, i) => (
                  <li key={`${line.slot}-${i}`}>
                    <span className="tag tag-quiet">
                      {NOT_COUNTED_SOURCE_KO[line.source] ?? line.source}
                      {line.slot ? ` · ${pobSlotKo(line.slot)}` : ''}
                    </span>{' '}
                    {line.itemName && <span className="pobx-muted">{line.itemName} </span>}
                    {line.line}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {query.error && <p className="pobx-error" role="alert">{query.error}</p>}
      {!query.data && !query.error && precise.view.state === 'error' && (
        <div className="pobx-error" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span>PoB2 계산 엔진 오류: {precise.view.error ?? '계산 표를 불러오지 못했습니다.'}</span>
          <button type="button" className="btn btn-sm" onClick={() => precise.refresh()}>
            다시 시도
          </button>
        </div>
      )}
      {!query.data && !query.error && precise.view.state !== 'error' && (
        <p className="pobx-muted" style={{ padding: '24px 4px' }}>
          PoB2 계산표를 불러오는 중입니다.
        </p>
      )}
      {query.data && sections.length === 0 && <p className="pobx-muted">검색과 일치하는 항목이 없습니다.</p>}

      {group === 0 ? (
        <div className={`pobx-sheet-columns ${precise.view.stale ? 'is-stale' : ''}`}>
          {GROUPS.filter((g) => g.id !== 0).map((g) => {
            const own = sections.filter((section) => section.group === g.id);
            if (own.length === 0) return null;
            return (
              <div key={g.id} className="pobx-sheet-column">
                <h2 className="pobx-sheet-column-title">{g.labelKo}</h2>
                {own.map((section) => (
                  <SectionCard key={section.id} section={section} needle={needle} onOpen={setTarget} />
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div className={`pobx-sheet-grid ${precise.view.stale ? 'is-stale' : ''}`}>
          {sections.map((section) => (
            <SectionCard key={section.id} section={section} needle={needle} onOpen={setTarget} />
          ))}
        </div>
      )}

      <PobBreakdownDrawer
        store={store}
        target={target}
        calcContext={{ mode, selection }}
        pinSkill={query.data ? {skill:query.data.sheet.skill,activeSkill:query.data.options.activeSkill} : undefined}
        onClose={() => setTarget(null)}
        onJumpNode={onJumpNode}
      />
    </div>
  );
}
