import { useMemo, useState } from 'react';
import { AlertTriangle, Copy, Shield, Sparkles, Users } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import {
  PARTY_BUFF_CATALOG_10,
  PARTY_ROLE_LABELS_KO,
  simulatePartySynergy,
  type PartyMemberSetup,
  type PartyRoleId,
} from '../engine/partyPobSim';

interface PartySynergySimPanelProps {
  store: AppStore;
}

const DEFAULT_PARTY: PartyMemberSetup[] = [
  { id: 'm1', name: '내 캐릭터 (Carry)', role: 'carry', buffIds: ['mark-snipers'], curseLimit: 1 },
  {
    id: 'm2',
    name: '오라 서포터',
    role: 'aurabot',
    buffIds: ['sceptre-malice', 'sceptre-discipline', 'sceptre-purity-fire', 'ally-damage-presence'],
    auraEffectPct: 30,
  },
  {
    id: 'm3',
    name: '저주 · 디버프',
    role: 'cursebot',
    buffIds: ['curse-conductivity', 'curse-enfeeble', 'debuff-shock-exposure'],
    curseLimit: 2,
  },
];

export function PartySynergySimPanel({ store }: PartySynergySimPanelProps) {
  const [members, setMembers] = useState<PartyMemberSetup[]>(DEFAULT_PARTY);
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);

  const pobPreciseOutputs = store.pobPrecise?.view?.outputs ?? null;
  const soloStats = useMemo(() => {
    const p = pobPreciseOutputs?.player;
    const r = store.pob2Report;
    const soloDps =
      (typeof p?.CombinedDPS === 'number' && p.CombinedDPS > 0 ? p.CombinedDPS : null) ??
      (r?.effectiveDps && r.effectiveDps > 0 ? r.effectiveDps : 100_000);
    const soloEhp =
      (typeof p?.TotalEHP === 'number' && p.TotalEHP > 0 ? p.TotalEHP : null) ??
      (r?.overallEhp && r.overallEhp > 0 ? r.overallEhp : 25_000);
    const soloMaxHit =
      (typeof p?.PhysicalMaximumHitTaken === 'number' && p.PhysicalMaximumHitTaken > 0 ? p.PhysicalMaximumHitTaken : null) ??
      (r?.physMaxHit && r.physMaxHit > 0 ? r.physMaxHit : 10_000);
    return { soloDps: Math.round(soloDps), soloEhp: Math.round(soloEhp), soloMaxHit: Math.round(soloMaxHit) };
  }, [pobPreciseOutputs, store.pob2Report]);

  const sim = useMemo(
    () => simulatePartySynergy({ ...soloStats, members }),
    [soloStats, members],
  );

  const toggleBuff = (memberId: string, buffId: string) => {
    setMembers((prev) =>
      prev.map((m) =>
        m.id === memberId
          ? {
              ...m,
              buffIds: m.buffIds.includes(buffId)
                ? m.buffIds.filter((b) => b !== buffId)
                : [...m.buffIds, buffId],
            }
          : m,
      ),
    );
  };

  const changeRole = (memberId: string, role: PartyRoleId) => {
    setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, role } : m)));
  };

  const copyPobCustomMods = () => {
    const block = sim.pob2CustomModLines.join('\n');
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(block).catch(() => {});
    }
    setCopiedMsg(`PoB2 커스텀 모드 ${sim.pob2CustomModLines.length}줄을 준비했습니다.`);
  };

  return (
    <section className="panel" aria-label="파티 버프 주입 PoB2 시너지 시뮬레이터">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="panel-title">
            <Users size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            파티 시너지 · PoB2 버프 주입 시뮬레이터 (6역할 · 18종 오라/저주/징표/깃발)
          </h3>
          <p className="panel-hint" style={{ margin: '3px 0 0' }}>
            솔로 기준 대비 파티 버프 적용 시 DPS·EHP·최대피격 상승과 중복 오라·저주 상한 충돌을 자동 진단합니다.
          </p>
        </div>
        <button type="button" className="btn btn-sm btn-primary" onClick={copyPobCustomMods}>
          <Copy size={13} /> PoB2 커스텀 모드 복사 ({sim.pob2CustomModLines.length}줄)
        </button>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">솔로 → 파티 DPS</div>
            <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--gold)' }}>
              {sim.soloDps.toLocaleString()} → {sim.partyDps.toLocaleString()}
            </div>
            <div className="panel-hint" style={{ color: 'var(--jade)' }}>+{sim.dpsGainPct}%</div>
          </div>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">솔로 → 파티 EHP</div>
            <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--jade)' }}>
              {sim.soloEhp.toLocaleString()} → {sim.partyEhp.toLocaleString()}
            </div>
            <div className="panel-hint">+{sim.ehpGainPct}%</div>
          </div>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">최대 피격 (MaxHit)</div>
            <div className="mono" style={{ fontSize: 16, fontWeight: 700 }}>
              {sim.soloMaxHit.toLocaleString()} → {sim.partyMaxHit.toLocaleString()}
            </div>
            <div className="panel-hint">+{sim.maxHitGainPct}% · 원소저항 +{sim.allyEleResBonusPct}% (최대 +{sim.allyMaxResBonusPct}%)</div>
          </div>
        </div>

        {sim.conflicts.length > 0 && (
          <div className="sub-card" style={{ padding: 10, borderColor: 'var(--crimson)', display: 'grid', gap: 4, fontSize: 12 }}>
            {sim.conflicts.map((c, idx) => (
              <div key={idx} style={{ color: c.severity === 'error' ? 'var(--crimson)' : 'var(--gold)' }}>
                <AlertTriangle size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {c.messageKo}
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
          {members.map((m) => (
            <div key={m.id} className="sub-card" style={{ padding: 10, display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <strong style={{ fontSize: 13 }}>
                  <Shield size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  {m.name}
                </strong>
                <select
                  className="select"
                  style={{ fontSize: 11.5 }}
                  value={m.role}
                  onChange={(e) => changeRole(m.id, e.target.value as PartyRoleId)}
                >
                  {(Object.keys(PARTY_ROLE_LABELS_KO) as PartyRoleId[]).map((r) => (
                    <option key={r} value={r}>
                      {PARTY_ROLE_LABELS_KO[r]}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {PARTY_BUFF_CATALOG_10.slice(0, 12).map((b) => {
                  const active = m.buffIds.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                      style={{ fontSize: 11, padding: '3px 7px' }}
                      onClick={() => toggleBuff(m.id, b.id)}
                    >
                      {active && <Sparkles size={10} />} {b.nameKo}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {copiedMsg && <div role="status" className="panel-hint" style={{ color: 'var(--jade)' }}>{copiedMsg}</div>}
      </div>
    </section>
  );
}
