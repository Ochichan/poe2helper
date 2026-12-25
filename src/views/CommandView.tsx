import { openAllowedExternalUrl } from '../services/aiBridge';
import { useEffect, useMemo, useState } from 'react';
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
  Plus,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { CommanderCountdown, useCommanderProgressPct } from '../components/LiveClock';
import { EconomySnapshotPanel } from '../components/EconomySnapshotPanel';
import { NumericInput } from '../components/NumericInput';
import { StashDiffPanel } from '../components/StashDiffPanel';
import { CONQUEST_RELEASE_FACTS, DISPATCH_PRESETS } from '../data/conquestData';
import { liveDivineRate } from '../engine/shopPlan';
import { buildOfficialTradeUrl, evaluateGoldImpact } from '../engine/tradeEngine';
import {
  exportTradeLedgerCsv,
  formatTradeLedgerSummaryText,
  summarizeTradeLedger,
  whisperCurrencyLabelKo,
} from '../engine/tradeLedgerEngine';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import type { CommanderSlot, TradeWhisperCurrency } from '../types/poe2';

interface CommandViewProps {
  store: AppStore;
}

const FACTION_LABEL = {
  karui: '카루이',
  ezomyte: '에조미어',
  maraketh: '마라케스',
} as const;

function parseNonNegativeNumericText(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim();
  if (cleaned === '') return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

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
  const [claimNote, setClaimNote] = useState<string>('');
  const [tradeEditorOpen, setTradeEditorOpen] = useState<boolean>(false);
  const [manualDirection, setManualDirection] = useState<'incoming' | 'outgoing'>('incoming');
  const [manualItemName, setManualItemName] = useState<string>('');
  const [manualPriceAmount, setManualPriceAmount] = useState<string>('');
  const [manualPriceCurrency, setManualPriceCurrency] = useState<TradeWhisperCurrency>('exalted');
  const [confirmClearLedger, setConfirmClearLedger] = useState<boolean>(false);
  const [showAllDispatchLedger, setShowAllDispatchLedger] = useState<boolean>(false);
  const [showAllTradeLedger, setShowAllTradeLedger] = useState<boolean>(false);
  const [econToolsOpen, setEconToolsOpen] = useState<boolean>(() => store.displayPrefs?.uiMode === 'expert');

  const hasConfirmedTradeLedger = useMemo(
    () => store.tradeLedger.some((entry) => entry.status === 'confirmed'),
    [store.tradeLedger],
  );
  const [ledgerNowMs, setLedgerNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!hasConfirmedTradeLedger) return;
    setLedgerNowMs(Date.now());
    const timer = window.setInterval(() => {
      setLedgerNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [hasConfirmedTradeLedger]);

  const divineRate = liveDivineRate(store.marketRates, store.selectedLeague);
  const tradeLedgerSummary = useMemo(
    () =>
      summarizeTradeLedger(store.tradeLedger, {
        sessionStartedAtMs: store.tradeSessionStartedAt,
        nowMs: Math.max(ledgerNowMs, Date.now()),
        divineExRate: divineRate,
      }),
    [store.tradeLedger, store.tradeSessionStartedAt, divineRate, ledgerNowMs],
  );

  const activeTradePreset = useMemo(
    () =>
      store.tradePresets.find((p) => p.id === store.selectedTradePresetId) ?? store.tradePresets[0] ?? null,
    [store.tradePresets, store.selectedTradePresetId],
  );

  const visibleWatchlist = useMemo(() => {
    if (store.selectedTradePresetId === 'all') return store.watchlist;
    return store.watchlist.filter((w) => w.presetId === store.selectedTradePresetId);
  }, [store.watchlist, store.selectedTradePresetId]);

  const tradeUrl = useMemo(
    () =>
      activeTradePreset
        ? buildOfficialTradeUrl({ ...activeTradePreset, league: store.selectedLeague }, true)
        : `https://poe2.kakaogames.com/trade/search/poe2/${encodeURIComponent(store.selectedLeague)}`,
    [activeTradePreset, store.selectedLeague],
  );

  const openClaimForm = (id: string, defaultEx: number, defaultCost: number) => {
    setClaimingId(id);
    setClaimGold(defaultCost > 0 ? String(Math.round(defaultCost * 1.45)) : '');
    setClaimEx(defaultEx > 0 ? String(defaultEx) : '');
    setClaimNote('');
  };

  const parsedClaimGold = parseNonNegativeNumericText(claimGold);
  const parsedClaimEx = parseNonNegativeNumericText(claimEx);
  const claimInputInvalid = parsedClaimGold === null || parsedClaimEx === null;

  const handleConfirmClaim = (id: string) => {
    const gold = parseNonNegativeNumericText(claimGold);
    const ex = parseNonNegativeNumericText(claimEx);
    if (gold === null || ex === null) {
      store.pushToast(
        'crimson',
        '보상 수치 확인 필요',
        '회수 골드와 환산 엑잘은 0 이상의 숫자(쉼표 허용)로 입력해 주세요.',
      );
      return;
    }
    store.claimCommander(
      id,
      Math.round(gold),
      ex,
      claimNote.trim() || '파견 전리품 수령',
    );
    setClaimingId(null);
  };

  const handleCopyTradeUrl = async () => {
    if (!activeTradePreset) return;
    const ok = await writeClipboard(tradeUrl);
    store.pushToast(
      ok ? 'jade' : 'crimson',
      ok ? '거래소 검색 링크 복사 완료' : '링크를 복사하지 못했습니다.',
      `${activeTradePreset.nameKo.split('(')[0].trim()} · ${store.selectedLeague}`,
    );
  };

  const updateTermWeight = (termId: string, weight: number) => {
    if (!activeTradePreset) return;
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
                <span>{store.isDesktop ? '수동 타이머 · 은신처 복귀 시 완료 알림' : '수동 파견 타이머 · 보상 기록'}</span>
              </>
            ) : (
              <>
                <span>
                  <strong className="jade">{store.selectedLeague}</strong>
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
                  const needsManualInput = ready.find((c) => c.goldCost <= 0 && c.estimatedReturnEx <= 0);
                  if (needsManualInput) {
                    openClaimForm(needsManualInput.id, needsManualInput.estimatedReturnEx, needsManualInput.goldCost);
                    store.pushToast(
                      'gold',
                      '실제 보상 수량을 입력해 주세요',
                      `${needsManualInput.name} 파견의 예상 수익이 0으로 설정되어 있어 직접 입력 후 기록할 수 있습니다.`,
                    );
                    return;
                  }
                  ready.forEach((c) =>
                    store.claimCommander(c.id, Math.round(c.goldCost * 1.45), c.estimatedReturnEx, '일괄 수령 전리품'),
                  );
                  setClaimingId(null);
                }}
              >
                <Coins size={14} />
                완료 보상 일괄 수령 ({store.goldStats.readyCount})
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!store.commanders.some((c) => c.status === 'idle')}
                onClick={() => {
                  const idle = store.commanders.find((c) => c.status === 'idle');
                  if (idle) store.dispatchCommander(idle.id, selectedPresets[idle.id] ?? DISPATCH_PRESETS[0].id);
                }}
              >
                <Play size={14} />
                {store.commanders.some((c) => c.status === 'idle') ? '대기 지휘관 파견' : '모든 지휘관 파견 중'}
              </button>
            )
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void openAllowedExternalUrl(tradeUrl)}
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

                  {cmd.status === 'ready_to_claim' && claimingId === cmd.id && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div className="calc-grid">
                        <input
                          className="input num"
                          inputMode="numeric"
                          value={claimGold}
                          onChange={(e) => setClaimGold(e.target.value)}
                          placeholder="회수 골드 (예: 21,500)"
                          aria-label="회수 골드"
                          aria-invalid={parsedClaimGold === null}
                        />
                        <input
                          className="input num"
                          inputMode="decimal"
                          value={claimEx}
                          onChange={(e) => setClaimEx(e.target.value)}
                          placeholder="환산 엑잘 (예: 36)"
                          aria-label="환산 엑잘"
                          aria-invalid={parsedClaimEx === null}
                        />
                      </div>
                      {claimInputInvalid && (
                        <span style={{ fontSize: 11.5, color: '#f39595' }}>
                          0 이상의 숫자만 입력해 주세요 (쉼표는 자동 제거됩니다).
                        </span>
                      )}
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
                          disabled={claimInputInvalid}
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
                  확인된 1.0 정보
                </button>
              </div>
              <span className="panel-hint">
                {bottomTab === 'ledger'
                  ? '수동으로 기록한 실제 결과만 집계합니다.'
                  : `${CONQUEST_RELEASE_FACTS.clientVersion} 클라이언트 · 공식 패치 노트`}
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
                      (showAllDispatchLedger ? store.ledger : store.ledger.slice(0, 7)).map((row, idx) => {
                        const net = row.goldReturned - row.goldSpent;
                        return (
                          <tr key={`${row.id}-${idx}`}>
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
                {store.ledger.length > 7 && (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'center',
                      padding: '8px 12px',
                      borderTop: '1px solid var(--border-subtle)',
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowAllDispatchLedger((v) => !v)}
                    >
                      {showAllDispatchLedger
                        ? '최근 7건만 보기'
                        : `전체 보기 (${store.ledger.length}건)`}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="panel-body">
                <p>{CONQUEST_RELEASE_FACTS.verifiedMechanics[0]}</p>
                <ul>
                  {CONQUEST_RELEASE_FACTS.verifiedMechanics.slice(1).map(fact => <li key={fact}>{fact}</li>)}
                </ul>
                <p className="panel-hint">
                  진영 ·{' '}
                  {CONQUEST_RELEASE_FACTS.factions
                    .map((faction) => FACTION_LABEL[faction.id as keyof typeof FACTION_LABEL] ?? faction.nameEn)
                    .join(' · ')}
                </p>
                <p className="panel-hint">캠페인 접점 · {CONQUEST_RELEASE_FACTS.campaignSites.map(([name, level]) => `${name} (${level})`).join(' · ')}</p>
                <p className="panel-hint">{CONQUEST_RELEASE_FACTS.unknowns}</p>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => void openAllowedExternalUrl(CONQUEST_RELEASE_FACTS.sourceUrl)}
                >
                  GGG 1.0 패치 노트 ↗
                </button>
              </div>
            )}
            <div className="panel-footer">
              <span>
                {store.isDesktop
                  ? '은신처 복귀 로그 감지 시 완료된 지휘관 알림이 자동 울립니다.'
                  : '수동 타이머로 완료 시각을 추적합니다 (데스크톱 앱에서는 은신처 복귀 자동 알림 지원).'}
              </span>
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
                onClick={() => store.setActiveView('shop')}
              >
                <ShoppingBag size={13} />
                장비 쇼핑
              </button>
              {activeTradePreset && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    title={
                      store.selectedTradePresetId === 'all'
                        ? `현재 기본 프리셋(${activeTradePreset.nameKo}) 검색 링크를 복사합니다`
                        : `${activeTradePreset.nameKo} 검색 링크를 복사합니다`
                    }
                    onClick={() => void handleCopyTradeUrl()}
                  >
                    <Copy size={13} />
                    {store.selectedTradePresetId === 'all'
                      ? `${activeTradePreset.nameKo.split('(')[0].trim()} 링크 복사`
                      : '검색 링크 복사'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-expanded={tradeEditorOpen}
                    onClick={() => setTradeEditorOpen((v) => !v)}
                  >
                    <SlidersHorizontal size={13} />
                    가중치 편집
                    {tradeEditorOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                </>
              )}
            </div>
          </div>

          {tradeEditorOpen && activeTradePreset && (
            <section className="panel panel-body trade-drawer-grid" aria-label="스탯 가중치 편집기">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13.5 }}>{activeTradePreset.nameKo} 조건</strong>
                  {store.selectedTradePresetId === 'all' && store.tradePresets.length > 1 && (
                    <select
                      className="select"
                      aria-label="편집할 프리셋 선택"
                      value={activeTradePreset.id}
                      onChange={(e) => store.setSelectedTradePresetId(e.target.value)}
                    >
                      {store.tradePresets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nameKo}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="trade-inputs-row">
                  <label className="calc-field">
                    최대 화폐 (엑잘)
                    <NumericInput
                      min={0}
                      className="input num"
                      value={activeTradePreset.maxExaltPrice}
                      onChangeValue={(next) =>
                        store.updateTradePreset({
                          ...activeTradePreset,
                          maxExaltPrice: next,
                        })
                      }
                    />
                  </label>
                  <label className="calc-field">
                    최소 가중 합계
                    <NumericInput
                      min={0}
                      className="input num"
                      value={activeTradePreset.minWeightedSum}
                      onChangeValue={(next) =>
                        store.updateTradePreset({
                          ...activeTradePreset,
                          minWeightedSum: next,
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
                    <NumericInput
                      className="input num"
                      style={{ padding: '5px 8px' }}
                      value={term.weight}
                      aria-label={`${term.labelKo} 가중치`}
                      onChangeValue={(next) => updateTermWeight(term.id, next)}
                    />
                    <span className="num" style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'right' }}>
                      {term.minValue !== undefined ? `≥ ${term.minValue}` : '자유'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="panel" aria-label="비동기 거래 예시">
            <div className="panel-header">
              <h2 className="panel-title">거래 예시 ({visibleWatchlist.length}건)</h2>
              <span className="panel-hint">판매 등록 직후 회수 쿨타임 주의 · 구매자 골드 수수료 부담</span>
            </div>

            <div className="table-x-scroll">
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
                      표시할 매물이 없습니다. 위 프리셋을 고른 뒤 <strong>[공식 거래소 열기]</strong>로 바로 검색하거나, 상단 <strong>[설정 &gt; 체험 데이터]</strong>에서 예시 데이터를 확인할 수 있습니다.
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
                          onClick={() => void openAllowedExternalUrl(item.tradeUrl)}
                        >
                          공홈 검색
                        </button>
                      </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            </div>
            <div className="panel-footer">
              <span>개별 매물과 판매 상태는 공식 거래소에서 확인하세요.</span>
              <span>체험 매물은 예시입니다.</span>
            </div>
          </section>

          <section className="panel" aria-label="귓속말 거래 수익 장부">
            <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h2 className="panel-title">거래 귓속말 수익 장부</h2>
                <span className="panel-hint">
                  {store.isDesktop
                    ? '게임 자동 연동 시 거래 귓속말이 자동 기록됩니다 · 수동 입력 가능'
                    : '수동으로 거래 내역을 기록할 수 있습니다 · 데스크톱 앱에서는 귓속말 자동 기록 지원'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={store.tradeLedger.length === 0}
                  title={
                    store.tradeLedger.length === 0
                      ? '기록된 거래 내역이 없어 요약 복사할 수 없습니다'
                      : '거래 장부 요약을 클립보드에 복사합니다'
                  }
                  onClick={async () => {
                    const ok = await writeClipboard(formatTradeLedgerSummaryText(tradeLedgerSummary));
                    store.pushToast(
                      ok ? 'jade' : 'crimson',
                      ok ? '거래 장부 요약 복사 완료' : '거래 장부 요약 복사 실패',
                      ok ? `${tradeLedgerSummary.netProfitEx} 엑잘` : '클립보드 권한을 확인해 주세요.',
                    );
                  }}
                >
                  <Copy size={12} /> 요약 복사
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={store.tradeLedger.length === 0}
                  title={
                    store.tradeLedger.length === 0
                      ? '기록된 거래 내역이 없어 CSV 복사할 수 없습니다'
                      : '거래 장부 전체를 CSV 형식으로 복사합니다'
                  }
                  onClick={async () => {
                    const ok = await writeClipboard(exportTradeLedgerCsv(store.tradeLedger));
                    store.pushToast(
                      ok ? 'jade' : 'crimson',
                      ok ? 'CSV 복사 완료' : 'CSV 복사 실패',
                      ok ? `${store.tradeLedger.length}건` : '클립보드 권한을 확인해 주세요.',
                    );
                  }}
                >
                  <Copy size={12} /> CSV 복사
                </button>
                {store.tradeLedger.length > 0 && (
                  confirmClearLedger ? (
                    <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          store.clearTradeLedger();
                          setConfirmClearLedger(false);
                        }}
                      >
                        정말 비우기
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setConfirmClearLedger(false)}
                      >
                        취소
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setConfirmClearLedger(true)}
                    >
                      초기화
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="metric-strip" style={{ borderRadius: 0, borderLeft: 'none', borderRight: 'none' }}>
              <div className="metric-cell">
                <span className="kpi-label">세션 순수익</span>
                <span className={`kpi-value num ${tradeLedgerSummary.netProfitEx >= 0 ? 'jade' : 'crimson'}`}>
                  {tradeLedgerSummary.netProfitEx >= 0 ? '+' : ''}
                  {tradeLedgerSummary.netProfitEx.toLocaleString()} 엑잘
                </span>
                <span className="kpi-meta">
                  {tradeLedgerSummary.netProfitDiv !== null ? `${tradeLedgerSummary.netProfitDiv} 디바인` : '디바인 환율 미연동'}
                </span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">시간당 순수익</span>
                <span className={`kpi-value num ${tradeLedgerSummary.exPerHour < 0 ? 'crimson' : 'gold'}`}>
                  {tradeLedgerSummary.exPerHour.toLocaleString()} 엑잘/시간
                </span>
                <span className="kpi-meta">
                  {tradeLedgerSummary.divPerHour !== null ? `${tradeLedgerSummary.divPerHour} 디바인/시간` : `${tradeLedgerSummary.sessionDurationHours}시간`}
                </span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">판매 (수신)</span>
                <span className="kpi-value jade num">
                  {tradeLedgerSummary.salesCount}건 · +{tradeLedgerSummary.grossSalesEx.toLocaleString()} 엑잘
                </span>
              </div>
              <div className="metric-cell">
                <span className="kpi-label">구매 (발신)</span>
                <span className="kpi-value crimson num">
                  {tradeLedgerSummary.purchaseCount}건 · -{tradeLedgerSummary.grossPurchasesEx.toLocaleString()} 엑잘
                </span>
              </div>
            </div>

            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <select
                  className="select"
                  aria-label="수동 거래 구분"
                  value={manualDirection}
                  onChange={(e) => setManualDirection(e.target.value as 'incoming' | 'outgoing')}
                >
                  <option value="incoming">판매 (+)</option>
                  <option value="outgoing">구매 (-)</option>
                </select>
                <input
                  className="input"
                  style={{ flex: '1 1 180px' }}
                  aria-label="수동 거래 아이템명"
                  placeholder="아이템명 (예: 신성한 오브 / 헤드헌터)"
                  value={manualItemName}
                  onChange={(e) => setManualItemName(e.target.value)}
                />
                <input
                  type="number"
                  min={0}
                  step="any"
                  className="input num"
                  style={{ width: 92 }}
                  aria-label="수동 거래 가격"
                  placeholder="가격"
                  value={manualPriceAmount}
                  onChange={(e) => setManualPriceAmount(e.target.value)}
                />
                <select
                  className="select"
                  aria-label="수동 거래 화폐"
                  value={manualPriceCurrency}
                  onChange={(e) => setManualPriceCurrency(e.target.value as TradeWhisperCurrency)}
                >
                  <option value="exalted">엑잘</option>
                  <option value="divine">디바인</option>
                  <option value="chaos">카오스</option>
                </select>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!Number.isFinite(Number(manualPriceAmount)) || Number(manualPriceAmount) <= 0}
                  title={
                    !Number.isFinite(Number(manualPriceAmount)) || Number(manualPriceAmount) <= 0
                      ? '0보다 큰 가격을 먼저 입력해 주세요'
                      : '수동 거래 기록 추가'
                  }
                  onClick={() => {
                    const amount = Number(manualPriceAmount);
                    if (!Number.isFinite(amount) || amount <= 0) return;
                    store.addManualTradeLedgerEntry({
                      direction: manualDirection,
                      counterparty: '직접 입력',
                      itemName: manualItemName || '수동 거래',
                      priceAmount: amount,
                      priceCurrency: manualPriceCurrency,
                    });
                    setManualItemName('');
                    setManualPriceAmount('');
                  }}
                >
                  <Plus size={12} /> 기록 추가
                </button>
              </div>

              <div className="table-x-scroll">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>시각</th>
                      <th>구분</th>
                      <th>상대</th>
                      <th>아이템</th>
                      <th className="right">원가</th>
                      <th className="right">엑잘 환산</th>
                      <th className="right">상태 / 작업</th>
                    </tr>
                  </thead>
                  <tbody>
                    {store.tradeLedger.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: '18px 12px', color: 'var(--text-muted)' }}>
                          {store.isDesktop
                            ? '감지된 거래 귓속말이 없습니다. 상단 [설정]에서 게임 자동 연동을 켜거나 위 입력란으로 직접 기록할 수 있습니다.'
                            : '기록된 거래 내역이 없습니다. 위 입력란으로 직접 기록하거나 데스크톱 앱에서 귓속말 자동 기록을 사용할 수 있습니다.'}
                        </td>
                      </tr>
                    ) : (
                      (showAllTradeLedger ? store.tradeLedger : store.tradeLedger.slice(0, 25)).map((entry) => (
                        <tr key={entry.id} style={{ opacity: entry.status === 'excluded' ? 0.52 : 1 }}>
                          <td className="num nowrap">{entry.timestamp}</td>
                          <td className="nowrap">
                            <span className={`tag ${entry.direction === 'incoming' ? 'tag-jade' : 'tag-crimson'}`}>
                              {entry.direction === 'incoming' ? '판매' : '구매'}
                            </span>
                          </td>
                          <td className="nowrap">{entry.counterparty}</td>
                          <td className="cell-strong">{entry.itemName}</td>
                          <td className="right num nowrap">
                            {entry.priceAmount} {whisperCurrencyLabelKo(entry.priceCurrency)}
                          </td>
                          <td
                            className="right num nowrap"
                            style={{ color: entry.direction === 'incoming' ? 'var(--jade)' : '#f08080', fontWeight: 600 }}
                          >
                            {entry.direction === 'incoming' ? '+' : '-'}
                            {entry.priceEx.toLocaleString()} 엑잘
                          </td>
                          <td className="right nowrap">
                            <div style={{ display: 'inline-flex', gap: 4 }}>
                              <button
                                type="button"
                                aria-pressed={entry.status === 'confirmed'}
                                className={`btn btn-sm ${entry.status === 'confirmed' ? 'btn-jade-outline' : ''}`}
                                onClick={() => store.toggleTradeLedgerEntry(entry.id)}
                              >
                                {entry.status === 'confirmed' ? '확정' : '제외됨'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                aria-label={`${entry.itemName} 기록 삭제`}
                                onClick={() => store.removeTradeLedgerEntry(entry.id)}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                {store.tradeLedger.length > 25 && (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'center',
                      padding: '8px 12px',
                      borderTop: '1px solid var(--border-subtle)',
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowAllTradeLedger((v) => !v)}
                    >
                      {showAllTradeLedger
                        ? '최근 25건만 보기'
                        : `전체 보기 (${store.tradeLedger.length}건)`}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>

          <details
            className="sub-card"
            open={econToolsOpen}
            onToggle={(e) => setEconToolsOpen(e.currentTarget.open)}
          >
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              고급 경제 도구 · 창고 자산 스냅샷 차익 분석 & 최저가 환전 경로
            </summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
              <EconomySnapshotPanel store={store} />
              <StashDiffPanel store={store} />
            </div>
          </details>
        </>
      )}
    </div>
  );
}
