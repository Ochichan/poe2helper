import { useState } from 'react';
import { CheckCircle2, Clock, Coins, FastForward, Play, ShieldAlert, Swords } from 'lucide-react';
import { DISPATCH_PRESETS } from '../data/conquestData';
import { formatDuration } from '../engine/telemetryEngine';
import type { AppStore } from '../store/useAppStore';

interface CommandViewProps {
  store: AppStore;
}

const FACTION_LABEL = {
  karui: '카루이 세력',
  ezomyte: '에조미어 세력',
  maraketh: '마라케스 세력',
} as const;

export function CommandView({ store }: CommandViewProps) {
  const [selectedPresets, setSelectedPresets] = useState<Record<string, string>>({
    'cmd-1': DISPATCH_PRESETS[0].id,
    'cmd-2': DISPATCH_PRESETS[1].id,
    'cmd-3': DISPATCH_PRESETS[2].id,
  });
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [claimGold, setClaimGold] = useState<string>('21500');
  const [claimEx, setClaimEx] = useState<string>('36');
  const [claimNote, setClaimNote] = useState<string>('진홍빛 철 2 · 엑잘티드 오브 12');

  const openClaimForm = (id: string, defaultEx: number, defaultCost: number) => {
    setClaimingId(id);
    setClaimGold(String(Math.round(defaultCost * 1.45)));
    setClaimEx(String(defaultEx));
    setClaimNote('진홍빛 철 1 · 화폐 꾸러미');
  };

  const handleConfirmClaim = (id: string) => {
    store.claimCommander(id, Number(claimGold) || 0, Number(claimEx) || 0, claimNote);
    setClaimingId(null);
  };

  const avgRoi =
    store.goldStats.totalSpent > 0
      ? Math.round((store.goldStats.netGold / store.goldStats.totalSpent) * 100)
      : 0;

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">정복자 지휘관 파견 및 골드 수지</h1>
          <p className="page-subtitle">
            3명의 독립 지휘관 파견 타이머를 추적하고, 맵핑 흐름을 끊지 않도록 은신처 복귀 시점에만 완료 알림을 띄웁니다.
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn"
            onClick={() =>
              store.ingestLogLine('2026/12/12 15:04:00 12345 [INFO Client 1] : 해안 은신처에 입장했습니다.')
            }
          >
            은신처 복귀 알림 테스트
          </button>
        </div>
      </div>

      {/* Unified Flat KPI Strip */}
      <section className="kpi-strip" aria-label="정복자 골드 핵심 지표">
        <div className="kpi-cell">
          <span className="kpi-label">요새 보유 골드</span>
          <span className="kpi-value gold">{store.fortressGoldReserve.toLocaleString()}</span>
          <span className="kpi-meta">시간당 유지비 약 {store.goldStats.activeHourlyUpkeep.toLocaleString()} G</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">수령 대기 파견</span>
          <span className={`kpi-value ${store.goldStats.readyCount > 0 ? 'jade' : ''}`}>
            {store.goldStats.readyCount} / 3 슬롯
          </span>
          <span className="kpi-meta">은신처 입장 감지 시 자동 알림</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">누적 순골드 수지</span>
          <span className={`kpi-value ${store.goldStats.netGold >= 0 ? 'jade' : 'crimson'}`}>
            {store.goldStats.netGold >= 0 ? '+' : ''}
            {store.goldStats.netGold.toLocaleString()}
          </span>
          <span className="kpi-meta">투자 대비 골드 수익률 {avgRoi >= 0 ? `+${avgRoi}%` : `${avgRoi}%`}</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">파견 화폐 환산 합계</span>
          <span className="kpi-value">{store.goldStats.totalEx} 엑잘</span>
          <span className="kpi-meta">최근 기록 {store.ledger.length}건 기준</span>
        </div>
      </section>

      {/* 3 Commander Slots */}
      <section className="commander-grid" aria-label="지휘관 3슬롯 파견 현황">
        {store.commanders.map((cmd) => {
          const progressPct =
            cmd.status === 'ready_to_claim'
              ? 100
              : cmd.status === 'active'
                ? Math.min(100, Math.round(((cmd.durationSec - cmd.remainingSec) / Math.max(cmd.durationSec, 1)) * 100))
                : 0;

          const cardClass =
            cmd.status === 'ready_to_claim' ? 'ready' : cmd.status === 'active' ? 'active' : '';

          return (
            <article key={cmd.id} className={`commander-card ${cardClass}`}>
              <div className="commander-top">
                <div>
                  <h2 className="commander-name">{cmd.name}</h2>
                  <div className="commander-role">
                    {cmd.titleKo} · {FACTION_LABEL[cmd.faction]}
                  </div>
                </div>
                {cmd.status === 'ready_to_claim' && (
                  <span className="tag tag-jade">
                    <CheckCircle2 size={12} />
                    수령 가능
                  </span>
                )}
                {cmd.status === 'active' && (
                  <span className="tag tag-gold">
                    <Clock size={12} />
                    파견 진행
                  </span>
                )}
                {cmd.status === 'idle' && <span className="tag">대기 중</span>}
              </div>

              <div>
                <div className="commander-timer-row">
                  <span className={`timer-readout ${cmd.status === 'ready_to_claim' ? 'jade' : ''}`}>
                    {cmd.status === 'ready_to_claim'
                      ? '완료'
                      : cmd.status === 'idle'
                        ? '대기'
                        : formatDuration(cmd.remainingSec)}
                  </span>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {cmd.waystoneTier}티어 경로석 · {progressPct}%
                  </span>
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${cmd.status === 'ready_to_claim' ? 'jade' : ''}`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              <div className="meta-list">
                <div className="meta-item">
                  <span className="meta-key">석판 조합</span>
                  <span className="meta-val">{cmd.tabletType}</span>
                </div>
                <div className="meta-item">
                  <span className="meta-key">투입 병력</span>
                  <span className="meta-val">{cmd.troopComposition}</span>
                </div>
                <div className="meta-item">
                  <span className="meta-key">상대 세력</span>
                  <span className="meta-val">{cmd.enemyType}</span>
                </div>
                <div className="meta-item">
                  <span className="meta-key">유지비 · 기대수익</span>
                  <span className="meta-val mono">
                    {cmd.goldCost.toLocaleString()} G · ~{cmd.estimatedReturnEx} 엑잘
                  </span>
                </div>
              </div>

              {/* Contextual Slot Action */}
              {cmd.status === 'ready_to_claim' && claimingId !== cmd.id && (
                <button
                  type="button"
                  className="btn btn-jade"
                  style={{ width: '100%' }}
                  onClick={() => openClaimForm(cmd.id, cmd.estimatedReturnEx, cmd.goldCost)}
                >
                  <Coins size={14} />
                  보상 수령 및 수지 기록
                </button>
              )}

              {claimingId === cmd.id && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    <input
                      className="input mono"
                      value={claimGold}
                      onChange={(e) => setClaimGold(e.target.value)}
                      placeholder="회수 골드"
                      aria-label="회수 골드"
                    />
                    <input
                      className="input mono"
                      value={claimEx}
                      onChange={(e) => setClaimEx(e.target.value)}
                      placeholder="환산 엑잘"
                      aria-label="환산 엑잘"
                    />
                  </div>
                  <input
                    className="input"
                    value={claimNote}
                    onChange={(e) => setClaimNote(e.target.value)}
                    placeholder="주요 전리품 메모"
                    aria-label="주요 전리품 메모"
                  />
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => handleConfirmClaim(cmd.id)}
                    >
                      기록 확정
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setClaimingId(null)}
                    >
                      취소
                    </button>
                  </div>
                </div>
              )}

              {cmd.status === 'active' && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => store.completeCommanderNow(cmd.id)}
                  >
                    <FastForward size={13} />
                    즉시 완료 처리
                  </button>
                </div>
              )}

              {cmd.status === 'idle' && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <select
                    className="select"
                    style={{ flex: 1, fontSize: 12 }}
                    aria-label={`${cmd.name} 파견 프리셋 선택`}
                    value={selectedPresets[cmd.id] ?? DISPATCH_PRESETS[0].id}
                    onChange={(e) =>
                      setSelectedPresets((prev) => ({ ...prev, [cmd.id]: e.target.value }))
                    }
                  >
                    {DISPATCH_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.labelKo}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      store.dispatchCommander(cmd.id, selectedPresets[cmd.id] ?? DISPATCH_PRESETS[0].id)
                    }
                  >
                    <Play size={13} />
                    파견
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </section>

      {/* Bottom Split: Gold Ledger + Troop Counter Matrix */}
      <div className="two-col-split">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <Swords size={15} style={{ color: 'var(--gold)' }} />
              최근 파견 수익 장부
            </h2>
            <span className="tag">최고 효율 · 15티어 화염 마법사</span>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>시각</th>
                <th>지휘관</th>
                <th>티어 · 조합</th>
                <th>주요 전리품</th>
                <th className="right">순골드</th>
                <th className="right">환산</th>
              </tr>
            </thead>
            <tbody>
              {store.ledger.slice(0, 6).map((row) => {
                const net = row.goldReturned - row.goldSpent;
                return (
                  <tr key={row.id}>
                    <td className="mono">{row.timestamp}</td>
                    <td className="cell-strong">{row.commanderName}</td>
                    <td>
                      <span className="mono" style={{ color: 'var(--gold-bright)', marginRight: 6 }}>
                        T{row.waystoneTier}
                      </span>
                      {row.troopSetup}
                    </td>
                    <td>{row.notableDrop}</td>
                    <td
                      className="right mono"
                      style={{ color: net >= 0 ? 'var(--jade)' : '#eb7a7a', fontWeight: 600 }}
                    >
                      {net >= 0 ? '+' : ''}
                      {net.toLocaleString()}
                    </td>
                    <td className="right mono cell-strong">{row.exaltEquivalent} 엑잘</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <ShieldAlert size={15} style={{ color: 'var(--crimson)' }} />
              정복자 병종 상성 치트시트
            </h2>
            <span className="tag tag-gold">공성 그리드 배치 기준</span>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>적군 병종</th>
                <th>카운터 아군</th>
                <th>배치 요령</th>
                <th className="right">승률 보정</th>
              </tr>
            </thead>
            <tbody>
              {store.troopCounters.map((rule) => (
                <tr key={rule.id}>
                  <td className="cell-strong">{rule.enemyKo}</td>
                  <td style={{ color: 'var(--jade)', fontWeight: 600 }}>{rule.counterUnitKo}</td>
                  <td>{rule.bonusTipKo}</td>
                  <td className="right mono" style={{ color: 'var(--gold-bright)', fontWeight: 600 }}>
                    {rule.winRateBoost}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
