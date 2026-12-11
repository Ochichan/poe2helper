import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Copy,
  ExternalLink,
  FastForward,
  Play,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { CommanderCountdown, useCommanderProgressPct } from '../components/LiveClock';
import { DISPATCH_PRESETS } from '../data/conquestData';
import { buildOfficialTradeUrl, evaluateGoldImpact } from '../engine/tradeEngine';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import type { CommanderSlot } from '../types/poe2';

interface CommandViewProps {
  store: AppStore;
}

const FACTION_LABEL = {
  karui: '카루이',
  ezomyte: '에조미어',
  maraketh: '마라케스',
} as const;

function CommanderTimer({ commander }: { commander: CommanderSlot }) {
  const progressPct = useCommanderProgressPct(commander);
  return (
    <div>
      <div className="commander-timer-row">
        <span
          className={`timer-readout ${
            commander.status === 'ready_to_claim' ? 'jade' : commander.status === 'idle' ? 'idle' : ''
          }`}
        >
          {commander.status === 'ready_to_claim' ? (
            '완료'
          ) : commander.status === 'idle' ? (
            '대기 중'
          ) : (
            <CommanderCountdown commander={commander} />
          )}
        </span>
        <span className="num" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
          {commander.waystoneTier}티어 · {progressPct}%
        </span>
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label={`${commander.name} 파견 진행률`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progressPct}
      >
        <div
          className={`progress-fill ${commander.status === 'ready_to_claim' ? 'jade' : ''}`}
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </div>
  );
}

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
  const [tradeEditorOpen, setTradeEditorOpen] = useState<boolean>(false);

  const activeTradePreset = useMemo(
    () =>
      store.tradePresets.find((p) => p.id === store.selectedTradePresetId) ?? store.tradePresets[0],
    [store.tradePresets, store.selectedTradePresetId],
  );

  const visibleWatchlist = useMemo(() => {
    if (store.selectedTradePresetId === 'all') return store.watchlist;
    return store.watchlist.filter((w) => w.presetId === store.selectedTradePresetId);
  }, [store.watchlist, store.selectedTradePresetId]);

  const tradeUrl = useMemo(() => buildOfficialTradeUrl(activeTradePreset, true), [activeTradePreset]);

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

  const handleCopyTradeUrl = async () => {
    if (!(await writeClipboard(tradeUrl))) {
      store.pushToast('crimson', '클립보드 복사 실패', `브라우저가 복사를 허용하지 않았습니다. 이 주소를 직접 복사해 주세요: ${tradeUrl}`);
      return;
    }
    store.pushToast('jade', '거래소 검색 링크 복사 완료', '카카오 공식 거래소 주소창에 붙여넣어 즉시 구매하세요.');
  };

  const updateTermWeight = (termId: string, weight: number) => {
    store.updateTradePreset({
      ...activeTradePreset,
      terms: activeTradePreset.terms.map((t) => (t.id === termId ? { ...t, weight } : t)),
    });
  };

  return (
    <div className="view-container">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {store.commandSubTab === 'dispatch' ? '지휘관 파견 · 골드 수지' : '비동기 상인 보관함 거래'}
          </h1>
          <div className="inline-summary">
            <span>
              요새 골드 <strong className="num gold">{store.fortressGoldReserve.toLocaleString()}</strong>
            </span>
            <span className="inline-dot" />
            {store.commandSubTab === 'dispatch' ? (
              <>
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
                <span className="inline-dot" />
                <span>수동 타이머 · Client.txt 은신처 복귀 시 완료 알림</span>
              </>
            ) : (
              <>
                <span>
                  호출 여유 <strong className="num jade">{store.rateLimit.remaining}/{store.rateLimit.limit}</strong>
                </span>
                <span className="inline-dot" />
                <span>액트 4 앙쥬 상인 보관함 즉시 구매</span>
              </>
            )}
          </div>
        </div>

        <div className="page-actions">
          {store.commandSubTab === 'dispatch' ? (
            store.goldStats.readyCount > 0 ? (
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
                대기 지휘관 파견
              </button>
            )
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.open(tradeUrl, '_blank', 'noopener,noreferrer')}
            >
              <ExternalLink size={14} />
              공식 거래소 열기
            </button>
          )}
        </div>
      </div>

      <nav className="page-tabbar" aria-label="지휘관 및 비동기 거래 전환">
        <div className="underline-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={store.commandSubTab === 'dispatch'}
            className={`underline-tab ${store.commandSubTab === 'dispatch' ? 'active' : ''}`}
            onClick={() => store.setCommandSubTab('dispatch')}
          >
            지휘관 파견
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.commandSubTab === 'trade'}
            className={`underline-tab ${store.commandSubTab === 'trade' ? 'active' : ''}`}
            onClick={() => store.setCommandSubTab('trade')}
          >
            비동기 거래
          </button>
        </div>
      </nav>

      {store.commandSubTab === 'dispatch' ? (
        <>
          <section className="commander-grid" aria-label="지휘관 3슬롯 파견 현황">
            {store.commanders.map((cmd) => {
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

                  <CommanderTimer commander={cmd} />

                  <div className="commander-brief">
                    <div style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{cmd.troopComposition}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                      {cmd.tabletType} · 유지비 {cmd.goldCost.toLocaleString()} 골드
                    </div>
                  </div>

                  {cmd.status === 'ready_to_claim' && claimingId !== cmd.id && (
                    <button
                      type="button"
                      className="btn"
                      style={{ width: '100%' }}
                      onClick={() => openClaimForm(cmd.id, cmd.estimatedReturnEx, cmd.goldCost)}
                    >
                      <Coins size={14} />
                      보상 수령 및 기록
                    </button>
                  )}

                  {claimingId === cmd.id && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div className="calc-grid">
                        <input
                          className="input num"
                          value={claimGold}
                          onChange={(e) => setClaimGold(e.target.value)}
                          placeholder="회수 골드"
                          aria-label="회수 골드"
                        />
                        <input
                          className="input num"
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
                          className="btn btn-jade-outline btn-sm"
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
                      className="btn"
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
                        className="btn"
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

          <section className="panel">
            <div className="panel-header" style={{ paddingTop: 0, paddingBottom: 0 }}>
              <div className="underline-tabs" role="tablist" aria-label="하단 기록 보기 전환">
                <button
                  type="button"
                  role="tab"
                  aria-selected={bottomTab === 'ledger'}
                  className={`underline-tab ${bottomTab === 'ledger' ? 'active' : ''}`}
                  onClick={() => setBottomTab('ledger')}
                >
                  최근 파견 수익 장부
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={bottomTab === 'counters'}
                  className={`underline-tab ${bottomTab === 'counters' ? 'active' : ''}`}
                  onClick={() => setBottomTab('counters')}
                >
                  병종 상성 치트시트
                </button>
              </div>
              <span className="panel-hint">
                {bottomTab === 'ledger'
                  ? '3대 진영 중도 변경 시 현재 성채 진행도 초기화 주의'
                  : '요새 공성 그리드 배치 기준'}
              </span>
            </div>

            {bottomTab === 'ledger' ? (
              <div className="table-x-scroll">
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
                    {store.ledger.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', padding: '20px 12px', color: 'var(--text-muted)' }}>
                          아직 기록된 파견 수익이 없습니다. 위 슬롯에서 파견 타이머를 시작하고 보상을 수령하면 이곳에 누적됩니다.
                        </td>
                      </tr>
                    ) : (
                      store.ledger.slice(0, 7).map((row) => {
                        const net = row.goldReturned - row.goldSpent;
                        return (
                          <tr key={row.id}>
                            <td className="num nowrap">{row.timestamp}</td>
                            <td className="cell-strong nowrap">{row.commanderName}</td>
                            <td className="nowrap">
                              <span className="num" style={{ color: '#e8dfd0', marginRight: 8, fontWeight: 600 }}>
                                {row.waystoneTier}티어
                              </span>
                              {row.troopSetup}
                            </td>
                            <td>{row.notableDrop}</td>
                            <td
                              className="right num nowrap"
                              style={{ color: net >= 0 ? 'var(--jade)' : '#f39595', fontWeight: 600 }}
                            >
                              {net >= 0 ? '+' : ''}
                              {net.toLocaleString()}
                            </td>
                            <td className="right num cell-strong nowrap">{row.exaltEquivalent} 엑잘</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="table-x-scroll">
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
                        <td className="right num nowrap" style={{ color: 'var(--gold-bright)', fontWeight: 600 }}>
                          {rule.winRateBoost}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="panel-footer">
              <span>은신처 복귀 로그 감지 시 완료된 지휘관 알림이 자동 울립니다.</span>
              <span className="num">최근 기록 {store.ledger.length}건 · 순골드 {store.goldStats.netGold >= 0 ? '+' : ''}{store.goldStats.netGold.toLocaleString()}</span>
            </div>
          </section>
        </>
      ) : (
        <>
          <div className="preset-pill-row">
            <div className="act-pills" role="tablist" aria-label="거래 검색 프리셋 필터">
              <button
                type="button"
                role="tab"
                aria-selected={store.selectedTradePresetId === 'all'}
                className={`act-pill ${store.selectedTradePresetId === 'all' ? 'active' : ''}`}
                onClick={() => store.setSelectedTradePresetId('all')}
              >
                <span>전체 프리셋</span>
                <span className="num">{store.watchlist.length}</span>
              </button>
              {store.tradePresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  role="tab"
                  aria-selected={preset.id === store.selectedTradePresetId}
                  className={`act-pill ${preset.id === store.selectedTradePresetId ? 'active' : ''}`}
                  onClick={() => store.setSelectedTradePresetId(preset.id)}
                >
                  <span>{preset.nameKo.split('(')[0].trim()}</span>
                  <span className="num" style={{ fontSize: 12 }}>
                    ~{preset.maxExaltPrice}엑잘
                  </span>
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void store.syncTradePresetNow(activeTradePreset)}
              >
                <RefreshCw size={13} />
                안전 스캔
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void handleCopyTradeUrl()}>
                <Copy size={13} />
                검색 링크 복사
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setTradeEditorOpen((v) => !v)}
              >
                <SlidersHorizontal size={13} />
                가중치 편집
                {tradeEditorOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            </div>
          </div>

          {tradeEditorOpen && (
            <section className="panel panel-body trade-drawer-grid" aria-label="스탯 가중치 편집기">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <strong style={{ fontSize: 13.5 }}>{activeTradePreset.nameKo} 조건</strong>
                <div className="trade-inputs-row">
                  <label className="calc-field">
                    최대 화폐 (엑잘)
                    <input
                      type="number"
                      className="input num"
                      value={activeTradePreset.maxExaltPrice}
                      onChange={(e) =>
                        store.updateTradePreset({
                          ...activeTradePreset,
                          maxExaltPrice: Number(e.target.value) || 0,
                        })
                      }
                    />
                  </label>
                  <label className="calc-field">
                    최소 가중 합계
                    <input
                      type="number"
                      className="input num"
                      value={activeTradePreset.minWeightedSum}
                      onChange={(e) =>
                        store.updateTradePreset({
                          ...activeTradePreset,
                          minWeightedSum: Number(e.target.value) || 0,
                        })
                      }
                    />
                  </label>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                  스탯별 가중치
                </div>
                {activeTradePreset.terms.map((term) => (
                  <div key={term.id} className="weight-row">
                    <span style={{ fontSize: 13, color: 'var(--text-primary)' }}>{term.labelKo}</span>
                    <input
                      type="number"
                      step="0.5"
                      className="input num"
                      style={{ padding: '5px 8px' }}
                      value={term.weight}
                      aria-label={`${term.labelKo} 가중치`}
                      onChange={(e) => updateTermWeight(term.id, Number(e.target.value) || 0)}
                    />
                    <span className="num" style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'right' }}>
                      {term.minValue !== undefined ? `≥ ${term.minValue}` : '자유'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="panel" aria-label="포착된 저평가 비동기 매물">
            <div className="panel-header">
              <h2 className="panel-title">포착된 저평가 매물 ({visibleWatchlist.length}건)</h2>
              <span className="panel-hint">판매 등록 직후 회수 쿨타임 주의 · 구매자 골드 수수료 부담</span>
            </div>

            <table className="data-table">
              <thead>
                <tr>
                  <th>매물 · 핵심 옵션</th>
                  <th className="right">가중 점수</th>
                  <th className="right">가격</th>
                  <th className="right">골드 수수료</th>
                  <th>요새 유지 영향</th>
                  <th className="right">이동</th>
                </tr>
              </thead>
              <tbody>
                {visibleWatchlist.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '24px 12px', color: 'var(--text-muted)' }}>
                      표시할 매물이 없습니다. 위 프리셋을 고른 뒤 <strong>[공식 거래소 열기]</strong>로 바로 검색하거나, 상단 <strong>[체험]</strong>에서 예시 데이터를 확인할 수 있습니다.
                    </td>
                  </tr>
                ) : (
                  visibleWatchlist.map((item) => {
                    const goldImpact = evaluateGoldImpact(
                      item.goldFee,
                      store.fortressGoldReserve,
                      store.goldStats.activeHourlyUpkeep,
                    );
                    return (
                      <tr key={item.id}>
                        <td>
                          <div className="cell-strong">
                            {item.itemName}{' '}
                            <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
                              · {item.baseType} ({item.ilvl}레벨)
                            </span>
                          </div>
                          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                            {item.highlights.join(' · ')}
                          </div>
                        </td>
                      <td className="right num cell-strong nowrap" style={{ color: 'var(--gold-bright)' }}>
                        {item.weightedScore}
                      </td>
                      <td className="right nowrap">
                        <div className="num cell-strong">{item.priceAmount} 엑잘</div>
                        <div
                          className="num"
                          style={{
                            fontSize: 12,
                            color: item.deltaPercent <= -20 ? 'var(--jade)' : 'var(--text-muted)',
                          }}
                        >
                          하한 대비 {item.deltaPercent}%
                        </div>
                      </td>
                      <td className="right num nowrap">{item.goldFee.toLocaleString()} 골드</td>
                      <td className="nowrap">
                        <span
                          className={`tag ${
                            goldImpact.level === 'safe'
                              ? 'tag-jade'
                              : goldImpact.level === 'caution'
                                ? 'tag-gold'
                                : 'tag-crimson'
                          }`}
                        >
                          {goldImpact.labelKo}
                        </span>
                      </td>
                      <td className="right nowrap">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => window.open(item.tradeUrl, '_blank', 'noopener,noreferrer')}
                        >
                          즉시 구매
                        </button>
                      </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            <div className="panel-footer">
              <span>상인 보관함(앙쥬) 즉시 구매 기준 · 호출 규칙 {store.rateLimit.ruleLabel}</span>
              <span className="num">마지막 점검 {store.rateLimit.lastCheckedAt ?? '-'}</span>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
