import { useState } from 'react';
import { CheckCircle2, Clock, Coins, FastForward, Play } from 'lucide-react';
import { DISPATCH_PRESETS } from '../data/conquestData';
import { formatDuration } from '../engine/telemetryEngine';
import type { AppStore } from '../store/useAppStore';

interface CommandViewProps {
  store: AppStore;
}

const FACTION_LABEL = {
  karui: '카루이',
  ezomyte: '에조미어',
  maraketh: '마라케스',
} as const;

export function CommandView({ store }: CommandViewProps) {
  const [bottomTab, setBottomTab] = useState<'ledger' | 'counters'>('ledger');
  const [selectedPresets, setSelectedPresets] = useState<Record<string, string>>({
    'cmd-1': DISPATCH_PRESETS[0].id,
    'cmd-2': DISPATCH_PRESETS[1].id,
    'cmd-3': DISPATCH_PRESETS[2].id,
  });
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [claimGold, setClaimGold] = useState<string>('21500');
  const [claimEx, setClaimEx] = useState<string>('36');
  const [claimNote, setClaimNote] = useState<string>('진홍빛 철 1 · 화폐 꾸러미');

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

  return (
    <div className="view-container">
      {/* Focused Header with Inline Gold Summary */}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">지휘관 파견 · 골드 수지</h1>
          <div className="inline-summary">
            <span>
              요새 골드 <strong className="num gold">{store.fortressGoldReserve.toLocaleString()}</strong>
            </span>
            <span className="inline-dot" />
            <span>
              누적 순수익{' '}
              <strong className={`num ${store.goldStats.netGold >= 0 ? 'jade' : 'crimson'}`}>
                {store.goldStats.netGold >= 0 ? '+' : ''}
                {store.goldStats.netGold.toLocaleString()} 골드
              </strong>
            </span>
            <span className="inline-dot" />
            <span>
              화폐 환산 <strong className="num">{store.goldStats.totalEx} 엑잘</strong>
            </span>
          </div>
        </div>

        <div className="page-actions">
          {store.goldStats.readyCount > 0 ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const ready = store.commanders.filter((c) => c.status === 'ready_to_claim');
                ready.forEach((c) =>
                  store.claimCommander(c.id, Math.round(c.goldCost * 1.45), c.estimatedReturnEx, '일괄 수령 전리품'),
                );
              }}
            >
              <Coins size={14} />
              완료 보상 일괄 수령 ({store.goldStats.readyCount})
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const idle = store.commanders.find((c) => c.status === 'idle');
                if (idle) store.dispatchCommander(idle.id, DISPATCH_PRESETS[0].id);
              }}
            >
              <Play size={14} />
              대기 지휘관 빠른 파견
            </button>
          )}
        </div>
      </div>

      {/* Hero: 3 Clean Commander Cards */}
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
                    파견 중
                  </span>
                )}
                {cmd.status === 'idle' && <span className="tag tag-quiet">대기</span>}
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
                  <span className="num" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    {cmd.waystoneTier}티어 · {progressPct}%
                  </span>
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${cmd.status === 'ready_to_claim' ? 'jade' : ''}`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              <div className="commander-brief">
                <div style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{cmd.troopComposition}</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  {cmd.tabletType} · 유지비 {cmd.goldCost.toLocaleString()} 골드
                </div>
              </div>

              {cmd.status === 'ready_to_claim' && claimingId !== cmd.id && (
                <button
                  type="button"
                  className="btn btn-jade"
                  style={{ width: '100%' }}
                  onClick={() => openClaimForm(cmd.id, cmd.estimatedReturnEx, cmd.goldCost)}
                >
                  <Coins size={14} />
                  보상 수령 및 기록
                </button>
              )}

              {claimingId === cmd.id && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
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
                    placeholder="주요 전리품"
                    aria-label="주요 전리품"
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
                    <button type="button" className="btn btn-sm" onClick={() => setClaimingId(null)}>
                      취소
                    </button>
                  </div>
                </div>
              )}

              {cmd.status === 'active' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ width: '100%' }}
                  onClick={() => store.completeCommanderNow(cmd.id)}
                >
                  <FastForward size={13} />
                  즉시 완료 처리
                </button>
              )}

              {cmd.status === 'idle' && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <select
                    className="select"
                    style={{ flex: 1, minWidth: 0, fontSize: 12.5 }}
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
                    className="btn btn-gold-outline"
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

      {/* Single Calm Tabbed Panel Below */}
      <section className="panel panel-flex" style={{ flex: 1 }}>
        <div className="panel-header">
          <div className="segmented" role="tablist" aria-label="하단 기록 보기 전환">
            <button
              type="button"
              role="tab"
              aria-selected={bottomTab === 'ledger'}
              className={`segmented-btn ${bottomTab === 'ledger' ? 'active' : ''}`}
              onClick={() => setBottomTab('ledger')}
            >
              최근 파견 수익 장부
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={bottomTab === 'counters'}
              className={`segmented-btn ${bottomTab === 'counters' ? 'active' : ''}`}
              onClick={() => setBottomTab('counters')}
            >
              병종 상성 치트시트
            </button>
          </div>
          <span className="panel-hint">
            {bottomTab === 'ledger' ? '최고 효율 · 15티어 화염 마법사' : '요새 공성 그리드 배치 기준'}
          </span>
        </div>

        {bottomTab === 'ledger' ? (
          <table className="data-table">
            <thead>
              <tr>
                <th>시각</th>
                <th>지휘관</th>
                <th>티어 · 병력</th>
                <th>주요 전리품</th>
                <th className="right">순골드</th>
                <th className="right">환산 수익</th>
              </tr>
            </thead>
            <tbody>
              {store.ledger.slice(0, 5).map((row) => {
                const net = row.goldReturned - row.goldSpent;
                return (
                  <tr key={row.id}>
                    <td className="mono nowrap">{row.timestamp}</td>
                    <td className="cell-strong nowrap">{row.commanderName}</td>
                    <td className="nowrap">
                      <span className="num" style={{ color: 'var(--gold-bright)', marginRight: 8, fontWeight: 600 }}>
                        {row.waystoneTier}티어
                      </span>
                      {row.troopSetup}
                    </td>
                    <td>{row.notableDrop}</td>
                    <td
                      className="right num nowrap"
                      style={{ color: net >= 0 ? 'var(--jade)' : '#eb7a7a', fontWeight: 600 }}
                    >
                      {net >= 0 ? '+' : ''}
                      {net.toLocaleString()}
                    </td>
                    <td className="right num cell-strong nowrap">{row.exaltEquivalent} 엑잘</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>적군 병종</th>
                <th>추천 카운터</th>
                <th>배치 요령</th>
                <th className="right">승률 보정</th>
              </tr>
            </thead>
            <tbody>
              {store.troopCounters.map((rule) => (
                <tr key={rule.id}>
                  <td className="cell-strong nowrap">{rule.enemyKo}</td>
                  <td className="nowrap" style={{ color: 'var(--jade)', fontWeight: 600 }}>
                    {rule.counterUnitKo}
                  </td>
                  <td>{rule.bonusTipKo}</td>
                  <td className="right mono nowrap" style={{ color: 'var(--gold-bright)', fontWeight: 600 }}>
                    {rule.winRateBoost}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
