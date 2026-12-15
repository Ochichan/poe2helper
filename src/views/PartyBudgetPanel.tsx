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

const blank = (i: number): SpiritPlan => ({
  name: '멤버 ' + i,
  set: 1,
  total: null,
  reserved: null,
  effects: '',
  role: '',
});
export function PartyBudgetPanel({ store, storageId }: { store: AppStore; storageId: string }) {
  const [before, setBefore] = useState<SpiritPlan[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageId) ?? 'null');
      if (Array.isArray(saved) && saved.length > 0 && saved.length <= 6 && saved.every(readMember))
        return saved.map((m) => readMember(m)!);
    } catch {
      /* A local plan is optional. */
    }
    return [blank(1)];
  });
  const [members, setMembers] = useState(before);
  const [message, setMessage] = useState('');
  const [includeSkills, setIncludeSkills] = useState(false);
  const current = partySummary(members);
  const saved = partySummary(before);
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
  const update = (i: number, patch: Partial<SpiritPlan>) =>
    setMembers((old) => old.map((m, k) => (k === i ? { ...m, ...patch } : m)));
  const show = (n: number | null) => (n === null ? '미확인' : n);
  const save = () => {
    try {
      localStorage.setItem(storageId, JSON.stringify(members));
      setBefore(members);
      setMessage('이 기기에 편성안을 저장했습니다.');
    } catch {
      setMessage('저장 공간을 확인하세요.');
    }
  };
  return (
    <section className="panel panel-body" aria-label="파티 정신력 편성">
      <h2 className="panel-title">정신력 편성 · {members.length}/6</h2>
      <p className="panel-hint">
        빈칸은 미확인입니다. 세트를 바꾸면 해당 멤버의 정신력과 효과를 다시 입력하세요. 다른 사람의 원본은 변경되지
        않습니다.
      </p>
      {members.map((m, i) => (
        <fieldset className="road-actions" key={i}>
          <legend>
            {i + 1}번 · 잔여 {show(saved.balances[i] ?? null)} → <strong>{show(current.balances[i])}</strong>
            {(current.balances[i] ?? 0) < 0 && ' · 예약 초과'}
          </legend>
          <select
            className="select"
            aria-label={i + 1 + '번 빌드 불러오기'}
            value=""
            onChange={(e) => {
              const entry = available.get(e.target.value);
              if (entry) update(i, entry);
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
            onChange={(e) => update(i, { name: e.target.value })}
          />
          <select
            className="select"
            aria-label={i + 1 + '번 역할'}
            value={m.role}
            onChange={(e) => update(i, { role: e.target.value })}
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
              if (
                hasEnteredData &&
                typeof window !== 'undefined' &&
                !window.confirm(`${i + 1}번 멤버의 무기 세트를 변경하면 입력한 정신력과 효과 목록이 초기화됩니다. 계속할까요?`)
              ) {
                return;
              }
              update(i, changeSet(m, nextSet));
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
              <input
                className="input"
                type="number"
                min={0}
                style={{ width: 80 }}
                value={m[key] ?? ''}
                onChange={(e) => update(i, { [key]: amount(e.target.valueAsNumber) })}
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
            onChange={(e) => update(i, { effects: e.target.value })}
          />
          <button
            className="btn btn-sm"
            disabled={members.length === 1}
            onClick={() => setMembers(members.filter((_, k) => k !== i))}
          >
            제외
          </button>
        </fieldset>
      ))}
      <p>미지정 역할 · {current.missing.join(', ') || '없음'}</p>
      {current.overlap.map(([effect, names]) => (
        <p key={effect}>
          중복 확인 · {effect} ({names.join(', ')})
        </p>
      ))}
      <div className="road-actions">
        <button
          className="btn btn-sm"
          disabled={members.length === 6}
          onClick={() => setMembers([...members, blank(members.length + 1)])}
        >
          멤버 추가
        </button>
        <button className="btn btn-sm" onClick={save}>
          편성 저장
        </button>
        <button className="btn btn-sm" onClick={() => setMembers(before)}>
          저장 시점 복원
        </button>
        <label>
          <input type="checkbox" checked={includeSkills} onChange={(e) => setIncludeSkills(e.target.checked)} />{' '}
          효과 이름 포함
        </label>
        <button
          className="btn btn-sm"
          onClick={async () => {
            const plan = { ...members[0], name: '내 편성', effects: includeSkills ? members[0].effects : '' };
            try {
              await store.publishSharedItem(
                'snapshot',
                '정신력 편성',
                '세트 ' + plan.set + ' · 총량 ' + show(plan.total) + ' · 예약 ' + show(plan.reserved),
                { spiritPlan: plan, skills: includeSkills ? plan.effects.split(',') : [] },
              );
            } catch {
              setMessage('공유에 실패했습니다. 연결 상태를 확인하세요.');
            }
          }}
        >
          1번 세트·역할·정신력만 공유{includeSkills ? ' (+효과)' : ''}
        </button>
      </div>
      <span role="status">{message}</span>
    </section>
  );
}
