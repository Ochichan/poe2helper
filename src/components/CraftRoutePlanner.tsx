import { useMemo, useState } from 'react';
import {
  findCheapestCraftRoute,
  parseCraftRecipeGraph,
  type CraftStrategyComparisonRow,
} from '../engine/craftProgramEngine';
import { NumericInput } from './NumericInput';

const number = (value: number) => value.toLocaleString('ko-KR', { maximumFractionDigits: 3 });

function strategyRowsText(rows: readonly CraftStrategyComparisonRow[]): string {
  return rows
    .filter((row) => row.applicable)
    .map((row) =>
      [row.nameKo || row.strategyId, '시작', '완성', row.expectedCostEx === null ? '?' : row.expectedCostEx, 1, 0].join(' | '),
    )
    .join('\n');
}

export function CraftRoutePlanner({ rows }: { rows: readonly CraftStrategyComparisonRow[] }) {
  const rowsText = useMemo(() => strategyRowsText(rows), [rows]);
  // Preserve user's custom draft across background marketRates ticks; only reset when user clicks the reset button.
  const [draft, setText] = useState<string | null>(null);
  const text = draft ?? rowsText;
  const [start, setStart] = useState('시작');
  const [target, setTarget] = useState('완성');
  const [budgetEx, setBudgetEx] = useState<number | null>(null);
  const [maxStepsDraft, setMaxStepsDraft] = useState('20');
  const maxSteps = (() => {
    const parsed = Math.trunc(Number(maxStepsDraft));
    return Number.isFinite(parsed) && parsed >= 1 ? Math.min(100, parsed) : 20;
  })();

  const parsed = useMemo(() => parseCraftRecipeGraph(text), [text]);
  const route = useMemo(
    () =>
      findCheapestCraftRoute({
        start: start.trim(),
        target: target.trim(),
        edges: parsed.edges,
        maxSteps,
        budgetEx: budgetEx !== null && Number.isFinite(budgetEx) && budgetEx >= 0 ? budgetEx : null,
      }),
    [budgetEx, maxSteps, parsed.edges, start, target],
  );
  const routeLabel = {
    'target-reached': '최소 기대 비용 경로',
    'missing-price': '가격 누락으로 경로 미확정',
    unreachable: '도달 가능한 경로 없음',
    'step-cap': '단계 상한에서 중단',
  }[route.stopReason];

  return (
    <section className="panel panel-body craft-section" aria-label="제작 경로 최소 비용 비교">
      <div className="craft-actions" style={{ justifyContent: 'space-between' }}>
        <div>
          <h3 className="panel-title">제작 경로 · 회수 가치 · 예산 비교</h3>
          <small>
            4전략 결과를 시작점으로 사용하며, 분기·재시도·순환 경로를 최대 40개까지 직접 편집할 수 있습니다.
          </small>
        </div>
        <span className={`tag ${route.stopReason === 'target-reached' ? 'tag-jade' : 'tag-gold'}`}>
          {routeLabel}
        </span>
      </div>
      <div className="craft-inputs">
        <label>
          시작 노드
          <input className="input mono" value={start} onChange={(event) => setStart(event.target.value)} />
        </label>
        <label>
          목표 노드
          <input className="input mono" value={target} onChange={(event) => setTarget(event.target.value)} />
        </label>
        <label>
          예산 (엑잘)
          <NumericInput
            className="input num"
            min={0}
            allowEmpty
            value={budgetEx}
            onChangeValue={() => {}}
            onChangeNullable={setBudgetEx}
            placeholder="선택"
          />
        </label>
        <label>
          최대 단계
          <input
            className="input num"
            type="number"
            min={1}
            max={100}
            value={maxStepsDraft}
            onChange={(event) => setMaxStepsDraft(event.target.value)}
            onBlur={() => setMaxStepsDraft(String(maxSteps))}
          />
        </label>
      </div>
      {draft !== null && <button type="button" className="btn btn-sm" onClick={() => setText(null)}>직접 입력 지우고 현재 전략 불러오기</button>}
      <label className="calc-field">
        경로 입력
        <textarea
          className="textarea mono"
          rows={7}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label="제작 경로 입력"
          placeholder={
            'id | 시작 | 도착 | 1회 비용 Ex | 성공률(0~1) | 실패품 회수 Ex\n준비 | base | rare | 5 | 1 | 0\n완성 | rare | goal | 30 | 0.25 | 8'
          }
        />
      </label>
      <p className="panel-hint">
        비용을 모르면 <code>?</code>를 입력합니다. 한 단계 기대 비용은 (1회 비용 − 실패 확률 × 실패품 회수 가치) ÷ 성공률입니다.
        기대 비용의 하한은 0입니다. 같은 노드로 돌아가는 순환은 더 싼 경로만 유지합니다.
      </p>
      {parsed.errors.length > 0 && (
        <ul className="panel-hint" role="alert">
          {parsed.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
      <div className="craft-metrics">
        <div>
          <small>선택 경로</small>
          <strong>{route.edgeIds.length ? route.edgeIds.join(' → ') : '—'}</strong>
          <span>
            {route.edgeIds.length}단계 / 상한 {maxSteps}
          </span>
        </div>
        <div>
          <small>기대 비용</small>
          <strong>{route.expectedCostEx === null ? '산정 불가' : `${number(route.expectedCostEx)} 엑잘`}</strong>
          <span>
            {route.missingPriceEdgeIds.length
              ? `가격 누락: ${route.missingPriceEdgeIds.join(', ')}`
              : '모든 사용 가능 경로 가격 확인'}
          </span>
        </div>
        <div>
          <small>예산 판정</small>
          <strong
            style={{
              color:
                route.budgetEx === null || route.overBudgetEx === null
                  ? 'var(--text-secondary)'
                  : route.overBudgetEx > 0
                    ? '#f08080'
                    : 'var(--jade)',
            }}
          >
            {route.budgetEx === null
              ? '예산 미입력'
              : route.overBudgetEx === null
                ? '경로 미확정'
                : route.overBudgetEx > 0
                  ? `${number(route.overBudgetEx)} 엑잘 초과`
                  : '예산 이내'}
          </strong>
          <span>호가·추정 비용이며 실현 수익이 아님</span>
        </div>
      </div>
    </section>
  );
}
