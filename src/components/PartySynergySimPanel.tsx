import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Copy, Plus, Shield, Sparkles, Trash2, Users } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import { currentResults } from '../engine/calculationEvidence';
import { headlineDps } from '../views/build/pobFormat';
import { writeClipboard } from '../services/nativeBridge';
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
  { id: 'm1', name: '내 캐릭터 (Carry)', role: 'carry', buffIds: ['mark-snipers'], curseLimit: 1, auraEffectPct: 0, spiritBudget: 160 },
  {
    id: 'm2',
    name: '오라 서포터',
    role: 'aurabot',
    buffIds: ['sceptre-malice', 'sceptre-discipline', 'sceptre-purity-fire', 'ally-damage-presence'],
    curseLimit: 1,
    auraEffectPct: 30,
    spiritBudget: 260,
  },
  {
    id: 'm3',
    name: '저주 · 디버프',
    role: 'cursebot',
    buffIds: ['curse-conductivity', 'curse-enfeeble', 'debuff-shock-exposure'],
    curseLimit: 2,
    auraEffectPct: 0,
    spiritBudget: 180,
  },
];

function DraftNumberInput({
  value,
  min,
  max,
  fallback,
  width,
  ariaLabel,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  fallback: number;
  width: number;
  ariaLabel: string;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const commit = (raw: string) => {
    const n = Math.trunc(Number(raw));
    const clamped = raw.trim() !== '' && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    setDraft(String(clamped));
    onCommit(clamped);
  };

  return (
    <input
      className="input mono"
      type="number"
      min={min}
      max={max}
      style={{ width }}
      aria-label={ariaLabel}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const n = Math.trunc(Number(raw));
        if (raw.trim() !== '' && Number.isFinite(n) && n >= min && n <= max) {
          onCommit(n);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
    />
  );
}

const PARTY_SYNERGY_STORAGE_KEY = 'wraeclast.party-synergy-members.v1';

const VALID_ROLES = new Set<PartyRoleId>(['carry', 'aurabot', 'cursebot', 'tank_banner', 'culler', 'boss_killer']);

function loadSavedPartyMembers(): PartyMemberSetup[] {
  if (typeof window === 'undefined') return DEFAULT_PARTY;
  try {
    const raw = window.localStorage.getItem(PARTY_SYNERGY_STORAGE_KEY);
    if (!raw) return DEFAULT_PARTY;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 6) return DEFAULT_PARTY;
    const sanitized: PartyMemberSetup[] = [];
    for (let i = 0; i < parsed.length; i += 1) {
      const row = parsed[i] as Record<string, unknown> | null;
      if (!row || typeof row !== 'object') return DEFAULT_PARTY;
      const role = typeof row.role === 'string' && VALID_ROLES.has(row.role as PartyRoleId)
        ? (row.role as PartyRoleId)
        : 'carry';
      sanitized.push({
        id: typeof row.id === 'string' && row.id ? row.id : `m-${i + 1}`,
        name: typeof row.name === 'string' ? row.name.slice(0, 60) : `파티원 ${i + 1}`,
        role,
        buffIds: Array.isArray(row.buffIds) ? row.buffIds.filter((b): b is string => typeof b === 'string') : [],
        curseLimit: typeof row.curseLimit === 'number' && Number.isFinite(row.curseLimit) ? Math.max(1, Math.min(5, Math.trunc(row.curseLimit))) : 1,
        auraEffectPct: typeof row.auraEffectPct === 'number' && Number.isFinite(row.auraEffectPct) ? Math.max(0, Math.min(200, Math.trunc(row.auraEffectPct))) : 0,
        spiritBudget: typeof row.spiritBudget === 'number' && Number.isFinite(row.spiritBudget) ? Math.max(0, Math.min(1000, Math.trunc(row.spiritBudget))) : 160,
      });
    }
    return sanitized;
  } catch {
    return DEFAULT_PARTY;
  }
}

export function PartySynergySimPanel({ store }: PartySynergySimPanelProps) {
  const [members, setMembers] = useState<PartyMemberSetup[]>(loadSavedPartyMembers);
  const [copiedMsg, setCopiedMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(PARTY_SYNERGY_STORAGE_KEY, JSON.stringify(members));
    } catch {
      // Private browsing / quota exhausted: keep in-memory edits.
    }
  }, [members]);

  const pobPreciseOutputs = currentResults(store.pobPrecise?.view);
  const soloStats = useMemo(() => {
    const p = pobPreciseOutputs?.player;
    const minion = pobPreciseOutputs?.mainSkill.isMinion ? pobPreciseOutputs.minion : null;
    const r = store.pob2Report;
    const completeTs = Boolean(r?.calculation.completeDpsAvailable);
    const preciseHeadline = p ? headlineDps(p, minion).value : null;
    const liveDps =
      (preciseHeadline !== null && preciseHeadline > 0 ? preciseHeadline : null) ??
      (completeTs && r?.effectiveDps && r.effectiveDps > 0 ? r.effectiveDps : null);
    const liveEhp =
      (typeof p?.TotalEHP === 'number' && p.TotalEHP > 0 ? p.TotalEHP : null) ??
      (completeTs && r?.overallEhp && r.overallEhp > 0 ? r.overallEhp : null);
    const liveMaxHit =
      (typeof p?.PhysicalMaximumHitTaken === 'number' && p.PhysicalMaximumHitTaken > 0 ? p.PhysicalMaximumHitTaken : null) ??
      (completeTs && r?.physMaxHit && r.physMaxHit > 0 ? r.physMaxHit : null);
    const usingDefaultBaseline = liveDps === null || liveEhp === null || liveMaxHit === null;
    return {
      soloDps: Math.round(liveDps ?? 100_000),
      soloEhp: Math.round(liveEhp ?? 25_000),
      soloMaxHit: Math.round(liveMaxHit ?? 10_000),
      usingDefaultBaseline,
    };
  }, [pobPreciseOutputs, store.pob2Report]);

  const sim = useMemo(
    () => simulatePartySynergy({ ...soloStats, members }),
    [soloStats, members],
  );

  const spiritByMember = useMemo(
    () => new Map(sim.memberSpiritSummaries.map((s) => [s.memberId, s])),
    [sim.memberSpiritSummaries],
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

  const updateMember = (memberId: string, patch: Partial<PartyMemberSetup>) => {
    setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, ...patch } : m)));
  };

  const addMember = () => {
    if (members.length >= 6) return;
    const nextIdx = members.length + 1;
    setMembers((prev) => [
      ...prev,
      {
        id: `m-${Date.now()}-${nextIdx}`,
        name: `파티원 ${nextIdx}`,
        role: 'tank_banner',
        buffIds: ['banner-defiance'],
        curseLimit: 1,
        auraEffectPct: 0,
        spiritBudget: 160,
      },
    ]);
  };

  const removeMember = (memberId: string) => {
    if (members.length <= 1) return;
    setMembers((prev) => prev.filter((m) => m.id !== memberId));
  };

  const copyPobCustomMods = async () => {
    const block = sim.pob2CustomModLines.join('\n');
    const ok = await writeClipboard(block);
    setCopiedMsg({
      ok,
      text: ok
        ? `커스텀 모드 ${sim.pob2CustomModLines.length}줄을 클립보드에 복사했습니다. 계산 조건에 붙여넣어 정밀 검증하세요.`
        : `커스텀 모드 ${sim.pob2CustomModLines.length}줄 복사 실패(브라우저 클립보드 권한 확인).`,
    });
  };

  return (
    <section className="panel" aria-label="파티 버프 주입 PoB2 시너지 시뮬레이터">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="panel-title">
            <Users size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            파티 시너지 · PoB2 버프 주입 시뮬레이터 (최대 6인 · 전체 {PARTY_BUFF_CATALOG_10.length}종 오라/저주/징표/깃발)
          </h3>
          <p className="panel-hint" style={{ margin: '3px 0 0' }}>
            솔로 기준 대비 파티 배수 근사치와 중복 오라·저주 상한·정신력 초과를 진단하고, PoB2 정밀 검증용 커스텀 모드 블록을 추출합니다.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" disabled={members.length >= 6} onClick={addMember}>
            <Plus size={13} /> 파티원 추가 ({members.length}/6)
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={sim.pob2CustomModLines.length === 0}
            title={sim.pob2CustomModLines.length === 0 ? '파티원 버프를 1개 이상 선택해야 복사할 수 있습니다.' : undefined}
            onClick={() => void copyPobCustomMods()}
          >
            <Copy size={13} /> PoB2 커스텀 모드 복사 ({sim.pob2CustomModLines.length}줄)
          </button>
        </div>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        {soloStats.usingDefaultBaseline && (
          <div className="panel-hint" role="status">
            현재 빌드 정밀 수치가 미계산 상태라 <strong>추정 기본값 (공격력 100,000 · 생존력 25,000 · 최대 피격 10,000)</strong> 기준으로 파티 배수만 미리 보여줍니다.
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: 8 }}>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">솔로 → 파티 공격력 (배수 근사)</div>
            <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--gold)' }}>
              {sim.soloDps.toLocaleString()} → {sim.partyDps.toLocaleString()}
            </div>
            <div className="panel-hint" style={{ color: 'var(--jade)' }}>+{sim.dpsGainPct}%</div>
          </div>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">솔로 → 파티 생존력 (배수 근사)</div>
            <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--jade)' }}>
              {sim.soloEhp.toLocaleString()} → {sim.partyEhp.toLocaleString()}
            </div>
            <div className="panel-hint">+{sim.ehpGainPct}%</div>
          </div>
          <div className="sub-card" style={{ padding: 10 }}>
            <div className="panel-hint">최대 피격 · 원소 저항 · 정신력</div>
            <div className="mono" style={{ fontSize: 16, fontWeight: 700 }}>
              {sim.soloMaxHit.toLocaleString()} → {sim.partyMaxHit.toLocaleString()}
            </div>
            <div className="panel-hint">
              +{sim.maxHitGainPct}% · 화+{sim.allyFireResBonusPct}%{sim.allyFireMaxResBonusPct > 0 ? `(최대+${sim.allyFireMaxResBonusPct}%)` : ''} / 냉+{sim.allyColdResBonusPct}%{sim.allyColdMaxResBonusPct > 0 ? `(최대+${sim.allyColdMaxResBonusPct}%)` : ''} / 번+{sim.allyLightningResBonusPct}%{sim.allyLightningMaxResBonusPct > 0 ? `(최대+${sim.allyLightningMaxResBonusPct}%)` : ''} · 총 정신력 {sim.totalSpiritReserved}
            </div>
          </div>
        </div>

        {sim.conflicts.length > 0 && (
          <div className="sub-card" style={{ padding: 10, borderColor: 'var(--crimson)', display: 'grid', gap: 4, fontSize: 12 }}>
            {sim.conflicts.map((c) => (
              <div key={`${c.kind}:${c.messageKo}`} style={{ color: c.severity === 'error' ? '#f08080' : 'var(--gold)' }}>
                <AlertTriangle size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {c.messageKo}
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 10 }}>
          {members.map((m) => {
            const spiritInfo = spiritByMember.get(m.id);
            return (
            <div key={m.id} className="sub-card" style={{ padding: 10, display: 'grid', gap: 8, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flex: '1 1 130px', minWidth: 0 }}>
                  <Shield size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <input
                    className="input"
                    style={{ fontSize: 12.5, fontWeight: 600, padding: '3px 7px', width: '100%' }}
                    aria-label={`${m.name || '파티원'} 이름`}
                    maxLength={60}
                    value={m.name}
                    placeholder="파티원 이름"
                    onChange={(e) => updateMember(m.id, { name: e.target.value })}
                  />
                </label>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <select
                    className="select"
                    style={{ fontSize: 11.5 }}
                    aria-label={`${m.name} 역할`}
                    value={m.role}
                    onChange={(e) => updateMember(m.id, { role: e.target.value as PartyRoleId })}
                  >
                    {(Object.keys(PARTY_ROLE_LABELS_KO) as PartyRoleId[]).map((r) => (
                      <option key={r} value={r}>
                        {PARTY_ROLE_LABELS_KO[r]}
                      </option>
                    ))}
                  </select>
                  {members.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`${m.name} 제거`}
                      onClick={() => removeMember(m.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 11.5 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  오라 효과(%)
                  <DraftNumberInput
                    value={m.auraEffectPct ?? 0}
                    min={0}
                    max={200}
                    fallback={0}
                    width={58}
                    ariaLabel={`${m.name} 오라 효과`}
                    onCommit={(auraEffectPct) => updateMember(m.id, { auraEffectPct })}
                  />
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  저주 상한
                  <DraftNumberInput
                    value={m.curseLimit ?? 1}
                    min={1}
                    max={5}
                    fallback={1}
                    width={48}
                    ariaLabel={`${m.name} 저주 상한`}
                    onCommit={(curseLimit) => updateMember(m.id, { curseLimit })}
                  />
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  정신력
                  <DraftNumberInput
                    value={m.spiritBudget ?? 160}
                    min={0}
                    max={1000}
                    fallback={160}
                    width={60}
                    ariaLabel={`${m.name} 가용 정신력`}
                    onCommit={(spiritBudget) => updateMember(m.id, { spiritBudget })}
                  />
                </label>
                {spiritInfo && (
                  <span className={`tag ${spiritInfo.overflow ? 'tag-crimson' : 'tag-quiet'} mono`}>
                    예약 {spiritInfo.spiritReserved}{spiritInfo.spiritBudget !== null ? `/${spiritInfo.spiritBudget}` : ''}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {PARTY_BUFF_CATALOG_10.map((b) => {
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
                      {b.spiritCost > 0 ? ` (${b.spiritCost})` : ''}
                    </button>
                  );
                })}
              </div>
            </div>
            );
          })}
        </div>

        {copiedMsg && (
          <div role="status" className="panel-hint" style={{ color: copiedMsg.ok ? 'var(--jade)' : '#f08080' }}>
            {copiedMsg.text}
          </div>
        )}
      </div>
    </section>
  );
}
