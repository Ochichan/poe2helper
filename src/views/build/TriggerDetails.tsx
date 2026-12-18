import { NumericInput } from '../../components/NumericInput';
import { activeGearSet } from '../../engine/activeGear';
import { enabledLinkedSockets, hasPact, isTriggerGroup, selectedFullDps } from '../../engine/pobIntegrity';
import { skillAvailableInSet } from '../../engine/weaponSetScenario';
import type { AppStore } from '../../store/useAppStore';
import type { Pob2BuildState, SkillLinkSetup } from '../../types/pob2';
import type { PobOutputs } from '../../types/pobPrecise';
import { fmtInt, fmtPct, pobNum } from './pobFormat';

export function triggerStatus(state: Pob2BuildState, group: SkillLinkSetup, out: PobOutputs | null): string {
  if (!group.enabled || group.activeGemEnabled === false) return '비활성';
  if (!skillAvailableInSet(group, activeGearSet(state), state)) return '현재 무기 세트에서 사용 안 함';
  const sockets = group.linkedActiveIndices?.filter(i => i < group.linkSockets - 1 && group.supportIds[i]) ?? [];
  if (!sockets.length) return '연결된 주문 없음';
  if (sockets.every(i => group.disabledSupportIndices?.includes(i))) return '연결된 주문이 모두 꺼져 있음';
  if (!group.includeInFullDps) return '합산 제외';
  if (!out) return '계산 대기';
  return '합산 대상';
}

function PactDetails({ store, out }: { store: AppStore; out: PobOutputs | null }) {
  const state = store.pob2State;
  const current = state.pobConfig?.wlCurrentMana;
  const pact = out?.pact;
  const cost = pobNum(out?.player, 'ManaCost');
  const speed = pobNum(out?.player, 'Speed');
  const regen = pobNum(out?.player, 'ManaRegen');
  const spend = cost != null && speed != null ? cost * speed : null;
  const grant = state.grantedSkills?.find(g => g.source === 'Tree:34419' && g.activeSkillId === 'PyromanticPactPlayer');
  return (
    <section className="panel panel-body" aria-label="화염술사의 계약 마나 조건">
      <div style={{display:'flex', alignItems:'center', gap:12, flexWrap:'wrap'}}>
        <strong>화염술사의 계약</strong>
        {state.allocatedNodeIds.includes('34419') && <label><input type="checkbox" checked={grant?.enabled ?? true}
          onChange={() => store.setPob2State(prev => ({
            ...prev, grantedSkills: grant
              ? prev.grantedSkills?.map(g => g.id === grant.id ? { ...g, enabled: !g.enabled } : g)
              : [...prev.grantedSkills ?? [], {
                  id: 'grant-pact', source: 'Tree:34419', activeSkillId: 'PyromanticPactPlayer', nameKo: '화염술사의 계약',
                  gemLevel: 1, quality: 0, linkSockets: 2, supportIds: [], enabled: false,
                }],
          }))}/> 버프 적용</label>}
        <label>현재 마나 <NumericInput className="input" style={{width:128}} min={0} max={10000000} allowEmpty integer
          commitOnChange={false} placeholder="점유 제외 최대" value={typeof current === 'number' ? current : null}
          onChangeNullable={value => store.setPob2State(prev => {
            const pobConfig = { ...prev.pobConfig };
            if (value == null) delete pobConfig.wlCurrentMana;
            else pobConfig.wlCurrentMana = value;
            return { ...prev, pobConfig };
          })}/></label>
        {pact && <span className="num">{fmtInt(pact.currentMana)} / {fmtInt(pact.maximumMana)} {pact.assumed && '(점유 제외 최대 가정)'}</span>}
      </div>
      {pact ? <>
        <p>높은 마나 {pact.highMana ? '적용' : '미적용'} (최대치의 65% 이상) · 추가 화염 {fmtPct(pact.extraFirePct)} · 추가 비용은 최대 마나의 {fmtPct(pact.extraCostPct, 2)}</p>
        <div className="panel-hint">현재 마나에서 한 번 시전할 때의 계산입니다. 패시브의 고정 5%는 별도입니다.
          {spend != null && regen != null && <> 주력 초당 소모 약 {fmtInt(spend)} · 초당 재생 {fmtInt(regen)}.
            {spend > regen && ' 재생만으로는 유지하기 어렵습니다.'} 발동 주문과 다른 회복 수단은 이 비교에서 제외합니다.</>}
        </div>
      </> : <p className="panel-hint">{out ? '계약 버프가 적용되지 않았습니다. 부여 스킬의 활성 상태를 확인하세요.' : '정밀 계산 결과를 기다리고 있습니다.'}</p>}
    </section>
  );
}

export function TriggerDetails({ store, out }: { store: AppStore; out: PobOutputs | null }) {
  const state = store.pob2State;
  const groups = state.skills.filter(isTriggerGroup);
  const rows = out?.fullDps?.skills ?? [];
  const rate = pobNum(out?.player, 'SkillTriggerRate');
  const included = groups.some(g => g.includeInFullDps && g.activeGemEnabled !== false &&
    skillAvailableInSet(g, activeGearSet(state), state) && enabledLinkedSockets(g).length > 0);
  return <>
    {hasPact(state) && <PactDetails store={store} out={out}/>}
    {groups.length > 0 && <section className="panel" aria-label="발동 주문 기여도">
      <div className="panel-header">
        <h3 className="panel-title">발동 주문과 합산 피해</h3>
        <span className="num">Full DPS {out ? fmtInt(selectedFullDps(out)) : '—'}</span>
      </div>
      <div className="panel-body">
        {groups.map(g => <div key={g.id}>{g.nameKo} · {triggerStatus(state, g, out)}</div>)}
        {rate !== null && <div>선택한 주문의 초당 발동 횟수 {rate.toLocaleString('ko-KR',{maximumFractionDigits:4})}</div>}
        {rows.length > 0 && <table className="data-table compact">
          <thead><tr><th>스킬</th><th>발동 원인 또는 출처</th><th className="right">기여 DPS</th></tr></thead>
          <tbody>{rows.map((s,i) => <tr key={i}>
            <td>{s.name}{s.count > 1 ? ` × ${s.count}` : ''}</td><td>{s.trigger ?? s.source ?? '직접 사용'}</td>
            <td className="right num">{s.dps == null ? '—' : (s.dps * s.count).toLocaleString('ko-KR',{ maximumFractionDigits:4 })}</td>
          </tr>)}</tbody>
        </table>}
        {out && included && !rows.some(s => s.trigger && s.dps) && <p className="panel-hint">
          발동 피해가 집계되지 않았습니다. 발동 조건과 에너지 획득량을 확인하세요.
          {groups.some(g => g.activeSkillId === 'MetaCastOnElementalAilmentPlayer') && ' 원소 상태 이상 시 시전은 감전·점화·동결을 일으킬 공격이나 주문이 필요합니다.'}
        </p>}
      </div>
    </section>}
  </>;
}
