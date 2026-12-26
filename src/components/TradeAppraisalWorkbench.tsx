import { Layers, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { guessGearSlotFromItemText } from '../data/poe2ItemCatalog';
import {
  buildAppraisalQueue,
  TRIAGE_BUCKET_META,
  type AppraisalQueueSummary,
} from '../engine/appraisalQueue';
import {
  classifyAppraisalVerdict,
  classifyDumpTier,
  DUMP_TIER_LABELS,
  sortDumpTabQueue,
  summarizeDumpTabQueue,
  type AppraisalBuildDelta,
  type AppraisalVerdict,
  type AppraisalVerdictId,
  type DumpLootTierId,
  type DumpTabQueueItem,
} from '../engine/appraisalVerdict';
import { parseItemForTradeQuery } from '../engine/tradeQueryBuilder';
import {
  APP_SHORTCUTS_CHANGED_EVENT,
  loadAppShortcutConfig,
  saveAppShortcutConfig,
  SHORTCUT_ACTION_LABELS_KO,
  type AppShortcutAction,
  type AppShortcutConfig,
} from '../services/appShortcutManager';
import { fetchUniqueMarketSnapshot, type UniqueMarketSnapshot } from '../services/marketRates';
import { isUnconfiguredDefaultLocalServer } from '../services/serverReachability';
import type { AppStore } from '../store/useAppStore';
import type { CraftDb } from '../types/craftDb';
import type { CraftSelection } from '../types/craftSelection';
import type { GearSlotId } from '../types/pob2';
import { fmtSigned } from '../views/build/pobFormat';
import { ItemAppraisalOverlay } from './ItemAppraisalOverlay';

export {
  classifyAppraisalVerdict,
  classifyDumpTier,
  DUMP_TIER_LABELS,
  sortDumpTabQueue,
  summarizeDumpTabQueue,
  type AppraisalBuildDelta,
  type AppraisalVerdict,
  type AppraisalVerdictId,
  type DumpLootTierId,
  type DumpTabQueueItem,
};

export interface TradeAppraisalWorkbenchProps {
  store: AppStore;
  initialRawText?: string;
  db?: CraftDb | null;
  craftSelection?: CraftSelection;
  onCraftSelectionChange?: (next: CraftSelection) => void;
  onOpenSimulator?: () => void;
  onOpenOverlay?: (rawText: string) => void;
  overlayVisible?: boolean;
}

export function TradeAppraisalWorkbench({
  store,
  initialRawText,
  db = null,
  craftSelection,
  onCraftSelectionChange,
  onOpenSimulator,
  onOpenOverlay,
  overlayVisible = false,
}: TradeAppraisalWorkbenchProps) {
  const [rawText, setRawText] = useState<string>(() => initialRawText ?? store.activeItemText ?? '');
  const [dumpQueue, setDumpQueue] = useState<DumpTabQueueItem[]>([]);
  const [dumpQueueOpen, setDumpQueueOpen] = useState<boolean>(
    () => store.displayPrefs?.uiMode !== 'simple',
  );
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);
  const [autoQueueOnAppraise, setAutoQueueOnAppraise] = useState(false);
  const [uniqueSnapshot, setUniqueSnapshot] = useState<UniqueMarketSnapshot | null>(null);

  useEffect(() => {
    if (dumpQueue.length > 0) setDumpQueueOpen(true);
  }, [dumpQueue.length]);

  useEffect(() => {
    if (store.activeItemText !== rawText && initialRawText === undefined) {
      setRawText(store.activeItemText ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.activeItemText]);

  const divineRate = useMemo(
    () => store.marketRates.items.find((i) => i.id === 'divine')?.priceEx ?? null,
    [store.marketRates.items],
  );

  const handleRawTextChange = useCallback(
    (nextText: string, meta?: { fromPaste?: boolean }) => {
      setRawText(nextText);
      if (meta?.fromPaste && nextText.trim()) {
        store.ingestClipboardItem(nextText);
      } else {
        store.setActiveItemText?.(nextText);
        store.setMarkedModId?.(null);
      }
      if (meta?.fromPaste && autoQueueOnAppraise && nextText.trim()) {
        const parsed = parseItemForTradeQuery(nextText);
        if (parsed) {
          setDumpQueue((prev) =>
            sortDumpTabQueue([
              {
                id: `dump-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                name: parsed.itemName || parsed.baseType,
                baseType: parsed.baseType,
                slotId: guessGearSlotFromItemText(nextText),
                rawText: nextText,
                estimatedEx: null,
                tier: 'vendor',
                verdict: 'reforge_candidate',
                dpsDeltaPct: null,
                ehpDeltaPct: null,
                appraisedAt: new Date().toISOString(),
              },
              ...prev,
            ]),
          );
        }
      }
    },
    [autoQueueOnAppraise, store],
  );

  const handleAddToDumpQueue = useCallback(
    (payload: {
      name: string;
      baseType: string;
      slotId: GearSlotId;
      rawText: string;
      estimatedEx: number | null;
      dpsDeltaPct: number | null;
      ehpDeltaPct: number | null;
      verdict: AppraisalVerdictId;
    }) => {
      const tier = classifyDumpTier(payload.estimatedEx, divineRate);
      const entry: DumpTabQueueItem = {
        id: `dump-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: payload.name,
        baseType: payload.baseType,
        slotId: payload.slotId,
        rawText: payload.rawText,
        estimatedEx: payload.estimatedEx,
        tier,
        verdict: payload.verdict,
        dpsDeltaPct: payload.dpsDeltaPct,
        ehpDeltaPct: payload.ehpDeltaPct,
        appraisedAt: new Date().toISOString(),
      };
      setDumpQueue((prev) => sortDumpTabQueue([entry, ...prev]));
    },
    [divineRate],
  );

  const handleResolvedMetrics = useCallback(
    (metrics: {
      rawText: string;
      estimatedEx: number | null;
      dpsDeltaPct: number | null;
      ehpDeltaPct: number | null;
      verdict: AppraisalVerdictId;
      uniqueSnapshot: UniqueMarketSnapshot | null;
    }) => {
      if (metrics.uniqueSnapshot) setUniqueSnapshot(metrics.uniqueSnapshot);
      if (metrics.estimatedEx === null && metrics.dpsDeltaPct === null) return;
      setDumpQueue((prev) => {
        const idx = prev.findIndex((entry) => entry.rawText === metrics.rawText);
        if (idx < 0) return prev;
        const cur = prev[idx];
        const nextEstEx = metrics.estimatedEx ?? cur.estimatedEx;
        const nextTier = nextEstEx !== null ? classifyDumpTier(nextEstEx, divineRate) : cur.tier;
        const nextDps = metrics.dpsDeltaPct ?? cur.dpsDeltaPct;
        const nextEhp = metrics.ehpDeltaPct ?? cur.ehpDeltaPct;
        const nextVerdict =
          metrics.estimatedEx !== null || cur.estimatedEx === null || metrics.verdict === 'equip_upgrade'
            ? metrics.verdict
            : cur.verdict;
        if (
          cur.estimatedEx === nextEstEx &&
          cur.tier === nextTier &&
          cur.verdict === nextVerdict &&
          cur.dpsDeltaPct === nextDps &&
          cur.ehpDeltaPct === nextEhp
        ) {
          return prev;
        }
        const next = [...prev];
        next[idx] = {
          ...cur,
          estimatedEx: nextEstEx,
          tier: nextTier,
          verdict: nextVerdict,
          dpsDeltaPct: nextDps,
          ehpDeltaPct: nextEhp,
        };
        return sortDumpTabQueue(next);
      });
    },
    [divineRate],
  );

  const dumpSummary = useMemo(() => summarizeDumpTabQueue(dumpQueue, divineRate), [dumpQueue, divineRate]);

  return (
    <section aria-label="수동 원클릭 거래 감정 작업대" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <ItemAppraisalOverlay
        store={store}
        mode="embedded"
        rawText={rawText}
        onRawTextChange={handleRawTextChange}
        db={db}
        craftSelection={craftSelection}
        onCraftSelectionChange={onCraftSelectionChange}
        layoutMode="compare"
        onOpenSimulator={onOpenSimulator}
        onOpenOverlay={onOpenOverlay}
        overlayVisible={overlayVisible}
        onAddToDumpQueue={handleAddToDumpQueue}
        autoQueueOnAppraise={autoQueueOnAppraise}
        onAutoQueueChange={setAutoQueueOnAppraise}
        onResolvedMetrics={handleResolvedMetrics}
      />

      {/* Dump-Tab Appraisal Queue & Focus Shortcuts */}
      <details
        className="panel"
        open={dumpQueueOpen}
        onToggle={(e) => setDumpQueueOpen(e.currentTarget.open)}
        aria-label="덤프 탭 연속 감정 큐"
      >
        <summary className="panel-header" style={{ flexWrap: 'wrap', gap: 8, cursor: 'pointer' }}>
          <div>
            <h3 className="panel-title" style={{ fontSize: 13.5 }}>
              <Layers size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              창고 연속 감정 목록 ({dumpSummary.count}건)
            </h3>
            <span className="panel-hint num">
              추정 총액 {dumpSummary.totalEx.toLocaleString()} 엑잘
              {dumpSummary.totalDiv !== null ? ` (약 ${dumpSummary.totalDiv} 디바인)` : ''}
            </span>
          </div>
        </summary>

        {dumpQueue.length === 0 ? (
          <div className="panel-body" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            감정한 아이템을 별표(★) 또는 [감정 목록 담기]로 누적하면 추정 가치 등급(신성급/고가/중가/상점행)별로 자동 정렬합니다.
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '8px 12px 0', gap: 6 }}>
              {confirmClearQueue ? (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      setDumpQueue([]);
                      setConfirmClearQueue(false);
                    }}
                  >
                    목록 전체 비우기 확인
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setConfirmClearQueue(false)}
                  >
                    취소
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-sm" onClick={() => setConfirmClearQueue(true)}>
                  목록 비우기
                </button>
              )}
            </div>
            <div className="table-x-scroll">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>등급</th>
                    <th>아이템</th>
                    <th className="right">DPS / EHP</th>
                    <th className="right">추정가</th>
                    <th aria-label="삭제" />
                  </tr>
                </thead>
                <tbody>
                  {dumpQueue.map((entry) => {
                    const isPendingPrice = entry.estimatedEx === null;
                    const tierMeta = isPendingPrice
                      ? {
                          labelKo: entry.dpsDeltaPct === null ? '감정 대기' : '시세 미조회',
                          tagClass: 'tag-quiet',
                        }
                      : DUMP_TIER_LABELS[entry.tier];
                    return (
                      <tr key={entry.id}>
                        <td>
                          <span className={`tag ${tierMeta.tagClass}`}>{tierMeta.labelKo}</span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => handleRawTextChange(entry.rawText)}
                          >
                            {entry.name}
                          </button>
                        </td>
                        <td className="right num">
                          {entry.dpsDeltaPct !== null ? `${fmtSigned(entry.dpsDeltaPct)}%` : '—'} /{' '}
                          {entry.ehpDeltaPct !== null ? `${fmtSigned(entry.ehpDeltaPct)}%` : '—'}
                        </td>
                        <td className="right num">
                          {entry.estimatedEx !== null ? `${entry.estimatedEx.toLocaleString()} 엑잘` : '—'}
                        </td>
                        <td className="right">
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            aria-label={`${entry.name} 큐에서 제거`}
                            onClick={() => setDumpQueue((prev) => prev.filter((item) => item.id !== entry.id))}
                          >
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="panel-body" style={{ display: 'grid', gap: 10, borderTop: '1px solid var(--border-subtle)' }}>
          <BulkTriageAndShortcutBar
            store={store}
            uniqueSnapshot={uniqueSnapshot}
            onLoadItem={(raw) => handleRawTextChange(raw)}
          />
        </div>
      </details>
    </section>
  );
}

function BulkTriageAndShortcutBar({
  store,
  uniqueSnapshot,
  onLoadItem,
}: {
  store: AppStore;
  uniqueSnapshot: UniqueMarketSnapshot | null;
  onLoadItem: (raw: string) => void;
}) {
  const [bulkDumpDraft, setBulkDumpDraft] = useState('');
  const [bulkUniqueSnapshot, setBulkUniqueSnapshot] = useState<UniqueMarketSnapshot | null>(null);
  const [shortcutCfg, setShortcutCfg] = useState<AppShortcutConfig>(() => loadAppShortcutConfig());

  useEffect(() => {
    const sync = () => setShortcutCfg(loadAppShortcutConfig());
    window.addEventListener(APP_SHORTCUTS_CHANGED_EVENT, sync);
    return () => window.removeEventListener(APP_SHORTCUTS_CHANGED_EVENT, sync);
  }, []);

  const hasBulkUnique = useMemo(
    () => /(?:^|\n)\s*(?:Rarity|아이템 희귀도|희귀도)\s*:\s*(?:Unique|고유)\b/i.test(bulkDumpDraft),
    [bulkDumpDraft],
  );

  const reusableSnapshot = useMemo(() => {
    if (uniqueSnapshot?.isLive && uniqueSnapshot.league === store.selectedLeague) return uniqueSnapshot;
    if (store.uniqueMarketSnapshot?.isLive && store.uniqueMarketSnapshot.league === store.selectedLeague) {
      return store.uniqueMarketSnapshot;
    }
    return null;
  }, [uniqueSnapshot, store.uniqueMarketSnapshot, store.selectedLeague]);

  useEffect(() => {
    setBulkUniqueSnapshot(null);
  }, [store.selectedLeague]);

  useEffect(() => {
    if (!hasBulkUnique) return;
    if (reusableSnapshot) return;
    if (bulkUniqueSnapshot?.isLive && bulkUniqueSnapshot.league === store.selectedLeague) return;
    if (!store.isDesktop && isUnconfiguredDefaultLocalServer(store.serverUrl ?? '')) return;
    let active = true;
    void fetchUniqueMarketSnapshot(store.selectedLeague, { serverBaseUrl: store.serverUrl })
      .then((snap) => {
        if (active && snap.isLive) setBulkUniqueSnapshot(snap);
      })
      .catch(() => {
        // Optional unique market snapshot for bulk triage.
      });
    return () => {
      active = false;
    };
  }, [hasBulkUnique, reusableSnapshot, bulkUniqueSnapshot, store.selectedLeague, store.serverUrl, store.isDesktop]);

  const effectiveUniqueSnapshot = reusableSnapshot ?? bulkUniqueSnapshot;

  const coreBases = useMemo(
    () =>
      Object.values(store.pob2State.gear)
        .map((g) => g?.baseType?.trim() ?? '')
        .filter(Boolean),
    [store.pob2State.gear],
  );

  const triage: AppraisalQueueSummary | null = useMemo(
    () =>
      bulkDumpDraft.trim()
        ? buildAppraisalQueue(bulkDumpDraft, store.marketRates, effectiveUniqueSnapshot, { buildCoreBases: coreBases })
        : null,
    [bulkDumpDraft, store.marketRates, effectiveUniqueSnapshot, coreBases],
  );

  const toggleShortcuts = () => {
    const next: AppShortcutConfig = { ...shortcutCfg, enabled: !shortcutCfg.enabled };
    setShortcutCfg(next);
    saveAppShortcutConfig(next);
  };

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <details className="sub-card">
        <summary style={{ cursor: 'pointer', padding: '7px 10px', fontSize: 12, fontWeight: 600 }}>
          창고 연속 감정 6단계 자동 분류 (신성급·고가·중가·업그레이드·재련·상점행)
        </summary>
        <div style={{ padding: '0 10px 10px', display: 'grid', gap: 8 }}>
          <textarea
            className="textarea mono"
            aria-label="창고 연속 감정 일괄 원문 입력"
            style={{ minHeight: 72, fontSize: 11.5 }}
            value={bulkDumpDraft}
            onChange={(e) => setBulkDumpDraft(e.target.value)}
            placeholder="여러 아이템 Ctrl+C 블록 또는 화폐 목록을 붙여넣으면 6개 버킷으로 분류합니다."
          />
          {triage && (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
                {(Object.keys(TRIAGE_BUCKET_META) as Array<keyof typeof TRIAGE_BUCKET_META>).map((b) => (
                  <span key={b} className="tag">
                    {TRIAGE_BUCKET_META[b].labelKo}: <strong>{triage.countsByBucket[b]}</strong>
                  </span>
                ))}
                <span className="panel-hint">권장 조회 간격 {triage.recommendedDelayMs}ms (거래소 요청 속도 제한 보호)</span>
              </div>
              <div style={{ display: 'grid', gap: 4, maxHeight: 150, overflowY: 'auto', fontSize: 12 }}>
                {triage.entries.slice(0, 20).map((e) => (
                  <div key={e.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                    <span>
                      <strong>[{TRIAGE_BUCKET_META[e.bucket].labelKo}]</strong> {e.name}
                      {e.quantity > 1 ? ` ×${e.quantity}` : ''}{' '}
                      <span className="panel-hint">— {e.reasonKo}</span>
                    </span>
                    {e.rawBlock && (
                      <button type="button" className="btn btn-sm" onClick={() => onLoadItem(e.rawBlock!)}>
                        정밀 감정
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </details>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={shortcutCfg.enabled} onChange={toggleShortcuts} />
          <span>
            포커스 전용 빠른 단축키 활성화 (기본 꺼짐 · 클립보드 자동 읽기/게임 입력 없음 · ToS 준수)
          </span>
        </label>
        {shortcutCfg.enabled && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(Object.keys(SHORTCUT_ACTION_LABELS_KO) as AppShortcutAction[])
              .filter((act) => store.isDesktop || act !== 'toggle_compact_hud')
              .map((act) => (
                <span key={act} className="tag mono">
                  {shortcutCfg.bindings[act]}: {SHORTCUT_ACTION_LABELS_KO[act].labelKo}
                </span>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
