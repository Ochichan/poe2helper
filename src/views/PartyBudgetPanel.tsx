import { useMemo, useState } from 'react';
import type { AppStore } from '../store/useAppStore';
import {
  amount,
  changeSet,
  fromCharacter,
  partySummary,
  readMember,
  type SpiritPlan,
} from '../engine/partyBudget';
import { isCompleteBuildState } from '../engine/buildStateGuard';
import { NumericInput } from '../components/NumericInput';

interface PartyMemberRow {
  uid: string;
  plan: SpiritPlan;
}

let nextMemberUid = 1;
const makeUid = () => `pm-${Date.now().toString(36)}-${nextMemberUid++}`;

const blank = (i: number): SpiritPlan => ({
  name: '멤버 ' + i,
  set: 1,
  total: null,
  reserved: null,
  effects: '',
  role: '',
});

const wrapRows = (plans: SpiritPlan[]): PartyMemberRow[] => plans.map((plan) => ({ uid: makeUid(), plan }));

export function PartyBudgetPanel({ store, storageId }: { store: AppStore; storageId: string }) {
  const [before, setBefore] = useState<PartyMemberRow[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageId) ?? 'null');
      if (Array.isArray(saved) && saved.length > 0 && saved.length <= 6 && saved.every(readMember))
        return wrapRows(saved.map((m) => readMember(m)!));
    } catch {
      /* A local plan is optional. */
    }
    return wrapRows([blank(1)]);
  });
  const [rows, setRows] = useState<PartyMemberRow[]>(before);
  const [pendingSetChange, setPendingSetChange] = useState<{ uid: string; nextSet: SpiritPlan['set'] } | null>(null);
  const [message, setMessage] = useState('');
  const [includeSkills, setIncludeSkills] = useState(false);
  const members = useMemo(() => rows.map((r) => r.plan), [rows]);
  const current = partySummary(members);
  const saved = useMemo(() => partySummary(before.map((r) => r.plan)), [before]);
  const savedBalanceByUid = useMemo(() => {
    const map = new Map<string, number | null>();
    before.forEach((r, idx) => map.set(r.uid, saved.balances[idx] ?? null));
    return map;
  }, [before, saved.balances]);
  const available = useMemo(() => {
    const options = new Map<string, SpiritPlan>();
    if (isCompleteBuildState(store.pob2State))
      options.set('me', fromCharacter('내 빌드', store.pob2State, store.pobPrecise?.view));
    for (const item of [...(store.sharedItems ?? [])].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )) {
      if (item.kind !== 'snapshot' || !item.payload) continue;
      const key = 'snapshot-' + item.authorId;
      if (options.has(key)) continue;
      const data = readMember(item.payload.spiritPlan);
      if (data) options.set(key, { ...data, name: item.authorName });
      else if (isCompleteBuildState(item.payload.pob2State))
        options.set(key, fromCharacter(item.authorName, item.payload.pob2State));
    }
    return options;
  }, [store.sharedItems, store.pob2State, store.pobPrecise?.view]);
  const update = (uid: string, patch: Partial<SpiritPlan>) =>
    setRows((old) => old.map((r) => (r.uid === uid ? { ...r, plan: { ...r.plan, ...patch } } : r)));
  const show = (n: number | null) => (n === null ? '미확인' : n);
  const save = () => {
    try {
      localStorage.setItem(storageId, JSON.stringify(members));
      setBefore(rows);
      setMessage('이 기기에 편성안을 저장했습니다.');
    } catch {
      setMessage('저장 공간을 확인하세요.');
    }
  };
  return (
    <section className="panel panel-body" aria-label="파티 정신력 편성">
      <h2 className="panel-title">정신력 편성 · {rows.length}/6</h2>
      <p className="panel-hint">
        빈칸은 미확인입니다. 세트를 바꾸면 해당 멤버의 정신력과 효과를 다시 입력하세요. 다른 사람의 원본은 변경되지
        않습니다.
      </p>
      {rows.map((row, i) => {
        const m = row.plan;
        const savedBal = savedBalanceByUid.get(row.uid) ?? null;
        const confirmSet = pendingSetChange?.uid === row.uid ? pendingSetChange.nextSet : null;
        return (
        <fieldset className="road-actions" key={row.uid}>
          <legend>
            {i + 1}번 · 잔여 {show(savedBal)} → <strong>{show(current.balances[i])}</strong>
            {(current.balances[i] ?? 0) < 0 && ' · 예약 초과'}
          </legend>
          <select
            className="select"
            aria-label={i + 1 + '번 빌드 불러오기'}
            value=""
            onChange={(e) => {
              const entry = available.get(e.target.value);
              if (entry) update(row.uid, entry);
            }}
          >
            <option value="">직접 입력 / 불러오기</option>
            {[...available].map(([key, v]) => (
              <option key={key} value={key}>
                {v.name} · 세트 {v.set}
              </option>
            ))}
          </select>
          <input
            className="input"
            aria-label={i + 1 + '번 이름'}
            style={{ width: 110 }}
            value={m.name}
            maxLength={60}
            onChange={(e) => update(row.uid, { name: e.target.value })}
          />
          <select
            className="select"
            aria-label={i + 1 + '번 역할'}
            value={m.role}
            onChange={(e) => update(row.uid, { role: e.target.value })}
          >
            <option value="">역할 선택</option>
            {['공격', '보조', '방어'].map((role) => (
              <option key={role}>{role}</option>
            ))}
          </select>
          <select
            className="select"
            aria-label={i + 1 + '번 무기 세트'}
            value={m.set}
            onChange={(e) => {
              const nextSet = Number(e.target.value) as SpiritPlan['set'];
              const hasEnteredData = m.total !== null || m.reserved !== null || m.effects.trim().length > 0;
              if (hasEnteredData && nextSet !== m.set) {
                setPendingSetChange({ uid: row.uid, nextSet });
                return;
              }
              setPendingSetChange(null);
              update(row.uid, changeSet(m, nextSet));
            }}
          >
            {[1, 2, 3].map((s) => (
              <option key={s} value={s}>
                세트 {s}
              </option>
            ))}
          </select>
          {(['total', 'reserved'] as const).map((key) => (
            <label key={key}>
              {key === 'total' ? '총량' : '예약'}{' '}
              <NumericInput
                className="input num"
                integer
                allowEmpty
                min={0}
                max={1_000_000}
                style={{ width: 80 }}
                aria-label={`${i + 1}번 ${key === 'total' ? '총량' : '예약'}`}
                value={m[key]}
                onChangeValue={() => {}}
                onChangeNullable={(val) => update(row.uid, { [key]: val === null ? null : amount(val) })}
              />
            </label>
          ))}
          <input
            className="input"
            style={{ flex: '1 1 200px' }}
            aria-label={i + 1 + '번 효과'}
            placeholder="오라, 저주, 징표를 쉼표로 구분"
            value={m.effects}
            maxLength={300}
            onChange={(e) => update(row.uid, { effects: e.target.value })}
          />
          <button
            type="button"
            className="btn btn-sm"
            disabled={rows.length === 1}
            onClick={() => {
              if (pendingSetChange?.uid === row.uid) setPendingSetChange(null);
              setRows((old) => old.filter((r) => r.uid !== row.uid));
            }}
          >
            제외
          </button>
          {confirmSet !== null && (
            <div style={{ flexBasis: '100%', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--gold)' }}>
              <span>세트 {confirmSet}{confirmSet === 3 ? '으로' : '로'} 바꾸면 입력한 정신력과 효과 목록이 초기화됩니다. 계속할까요?</span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  update(row.uid, changeSet(m, confirmSet));
                  setPendingSetChange(null);
                }}
              >
                초기화 후 변경
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPendingSetChange(null)}
              >
                취소
              </button>
            </div>
          )}
        </fieldset>
        );
      })}
      <p>미지정 역할 · {current.missing.join(', ') || '없음'}</p>
      {current.overlap.map(([effect, names]) => (
        <p key={effect}>
          중복 확인 · {effect} ({names.join(', ')})
        </p>
      ))}
      <div className="road-actions">
        <button
          type="button"
          className="btn btn-sm"
          disabled={rows.length === 6}
          onClick={() => setRows([...rows, { uid: makeUid(), plan: blank(rows.length + 1) }])}
        >
          멤버 추가
        </button>
        <button type="button" className="btn btn-sm" onClick={save}>
          편성 저장
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setPendingSetChange(null);
            setRows(before);
          }}
        >
          저장 시점 복원
        </button>
        <label>
          <input type="checkbox" checked={includeSkills} onChange={(e) => setIncludeSkills(e.target.checked)} />{' '}
          효과 이름 포함
        </label>
        <button
          type="button"
          className="btn btn-sm"
          onClick={async () => {
            const sharedPlans = members.map((member, idx) => ({
              ...member,
              name: member.name.trim() || `멤버 ${idx + 1}`,
              effects: includeSkills ? member.effects : '',
            }));
            const primary = sharedPlans[0];
            const summaryLine = sharedPlans
              .map(
                (p) =>
                  `${p.name}(세트 ${p.set} · ${show(p.reserved)}/${show(p.total)}${p.role ? ` · ${p.role}` : ''})`,
              )
              .join(' / ');
            const combinedSkills = includeSkills
              ? [
                  ...new Set(
                    sharedPlans.flatMap((p) =>
                      p.effects
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    ),
                  ),
                ]
              : [];
            try {
              await store.publishSharedItem(
                'snapshot',
                `정신력 편성 (${sharedPlans.length}명)`,
                summaryLine,
                {
                  spiritPlan: primary,
                  partyPlans: sharedPlans,
                  skills: combinedSkills,
                },
              );
              setMessage(`파티 보드에 전체 ${sharedPlans.length}명 편성을 공유했습니다.`);
            } catch {
              setMessage('공유에 실패했습니다. 연결 상태를 확인하세요.');
            }
          }}
        >
          전체 {rows.length}명 편성 공유{includeSkills ? ' (+효과)' : ''}
        </button>
      </div>
      <span role="status">{message}</span>
    </section>
  );
}
