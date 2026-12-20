import type { PobBreakdown, PobCalcMode, PobCalcsSheet, PobOutputs } from '../types/pobPrecise';
import type { PobEngineJob } from '../store/usePobPrecise';

export interface CalculationPin {
  title: string;
  mode: PobCalcMode;
  target:
    | { stat: string; actor?: 'player' | 'minion' }
    | {
        section: string;
        sub: string;
        row: string;
        column: number;
        skill: PobCalcsSheet['skill'];
        activeSkill: number | null;
      };
}
const KEY = 'wl.calcs.pins.v1';

export function loadPins(): CalculationPin[] {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(data)
      ? data
          .filter(
            (p) =>
              p &&
              typeof p.title === 'string' &&
              p.target &&
              typeof p.target === 'object' &&
              ['UNBUFFED', 'BUFFED', 'COMBAT', 'EFFECTIVE'].includes(p.mode) &&
              (typeof p.target.stat === 'string'
                ? p.target.actor === undefined || p.target.actor === 'player' || p.target.actor === 'minion'
                : typeof p.target.row === 'string' && p.target.skill),
          )
          .slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

export function savePins(pins: CalculationPin[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(pins.slice(0, 8)));
    return true;
  } catch {
    return false;
  }
}

export type SheetTarget = Exclude<CalculationPin['target'], { stat: string }>;

export function locateCell(sheet: PobCalcsSheet, target: SheetTarget) {
  const cells = sheet.sections
    .filter((s) => s.id === target.section)
    .flatMap((s) => s.subSections.filter((sub) => sub.label === target.sub))
    .flatMap((sub) => sub.rows.filter((row) => row.label === target.row))
    .map((row) => row.cells[target.column])
    .filter((c) => !!c?.breakdownId);
  // Cell indices in a PoB VM are temporary. Never guess between repeated labels.
  return cells.length === 1 ? cells[0] : null;
}

export interface PinnedValue {
  value: string;
  detail: PobBreakdown | null;
  skill: string | null;
}
export function evaluatePin(pin: CalculationPin): PobEngineJob<PinnedValue> {
  return async (call) => {
    const t = pin.target;
    if ('stat' in t) {
      const out = await call<PobOutputs>('outputs');
      const actor = t.actor ?? 'player';
      const bag = actor === 'minion' ? out.minion : out.player;
      const value = bag?.[t.stat];
      if (typeof value !== 'number') throw new Error('해당 수치 없음');
      const detail = await call<PobBreakdown>('statBreakdown', {
        stat: t.stat,
        ...(t.actor ? { actor: t.actor } : {}),
      });
      return {
        value: value.toLocaleString('ko-KR'),
        detail: detail.found === false ? null : detail,
        skill: out.mainSkill.name,
      };
    }
    await call('setCalcMode', { mode: pin.mode });
    const { socketGroup, part, statSet, name } = t.skill;
    if (socketGroup)
      await call('setCalcsSkill', {
        socketGroup,
        activeSkill: t.activeSkill ?? undefined,
        part: part ?? undefined,
        statSet: statSet ?? undefined,
      });
    const sheet = await call<PobCalcsSheet>('calcsSheet');
    if (
      sheet.buffMode !== pin.mode ||
      sheet.skill.name !== name ||
      sheet.skill.part !== part ||
      sheet.skill.statSet !== statSet ||
      sheet.skill.partName !== t.skill.partName ||
      sheet.skill.statSetName !== t.skill.statSetName
    ) {
      throw new Error('스킬 또는 계산 조건이 다릅니다.');
    }
    const cell = locateCell(sheet, t);
    if (!cell) throw new Error('일치하는 고유 항목 없음');
    return {
      value: cell.text,
      detail: await call<PobBreakdown>('calcsBreakdown', { id: cell.breakdownId }),
      skill: name,
    };
  };
}
