import { openAllowedExternalUrl } from '../services/aiBridge';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellPlus,
  ClipboardPaste,
  ExternalLink,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  BLOODVIALS,
  BUILD_REFORGE_PRESETS,
  REFORGE_RECIPES,
  RUNE_REFERENCES,
  SAMPLE_CLIPBOARD_ITEMS,
} from '../data/reforgeData';
import { KR_EN_MOD_BRIDGE } from '../data/squadData';
import { BLOODFORGED_CANDIDATE_COUNT, BLOODFORGED_SOURCE_VERSION } from '../engine/reforgeEngine';
import { getCraftPrices } from '../services/craftPrices';
import { DEFAULT_LEAGUE_OPTIONS } from '../services/marketRates';
import { readClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { loadCraftDb } from '../services/pob2DataLoader';
import {
  CRAFT_OVERLAY_HANDOFF_EVENT,
  CRAFT_OVERLAY_HANDOFF_KEY,
  loadCraftOverlayHandoff,
  saveCraftOverlayHandoff,
  takePendingMainGuideHandoff,
} from '../services/craftOverlaySync';
import type { CraftDb } from '../types/craftDb';
import { useCraftOverlay } from '../store/craftOverlayContext';
import { useCraftWorkbench } from '../store/craftWorkbench';
import type { MarketCategory } from '../types/poe2';
import { ExchangeHistoryPanel } from './ExchangeHistoryPanel';
import { CraftingReference } from './CraftingReference';
import { TradeAppraisalWorkbench } from '../components/TradeAppraisalWorkbench';
import { CraftProgramBuilder } from '../components/CraftProgramBuilder';
import { NumericInput } from '../components/NumericInput';

const CraftGuidePanel = lazy(() => import('./CraftGuidePanel').then(m => ({ default: m.CraftGuidePanel })));
const CraftDbPanel = lazy(() => import('./CraftDbPanel').then(m => ({ default: m.CraftDbPanel })));
const CraftSimPanel = lazy(() => import('./CraftSimPanel').then(m => ({ default: m.CraftSimPanel })));
const TITLES = {
  guide: '친절한 제작 가이드 · 옵션·스펙·시세 천장',
  appraise: '아이템 감정 · 시세 확인', market: '실시간 시세 · 환산 · 목표가 알림',
  bridge: '한-영 용어 사전 · 제작 도감', db: '제작 옵션 도감', craft: '제작 시뮬레이터',
};

const MISSING_MARKET_LABELS_KO: Record<string, string> = {
  Forgemarks: '단조 각인',
  PrecursorTablets: '선구자 석판',
  Tablets: '석판',
  UniqueRelics: '고유 유물',
  Relics: '성역 유물',
  Alloys: '베리시움 · 합금',
  UniqueWeapons: '고유 무기',
  UniqueArmours: '고유 방어구',
  UniqueAccessories: '고유 장신구',
  UniqueFlasks: '고유 플라스크',
  UniqueJewels: '고유 주얼',
};

interface ReforgeViewProps {
  store: AppStore;
}

const MARKET_CATEGORIES: Array<{ id: 'all' | MarketCategory; label: string }> = [
  { id: 'all', label: '전체' },
  { id: 'currency', label: '핵심 화폐' },
  { id: 'conquest', label: '1.0 정복자 · 약병' },
  { id: 'essence_rune', label: '에센스 · 영혼 핵' },
  { id: 'omen_frag', label: '징조 · 초대장' },
  { id: 'unique', label: '핵심 고유' },
  { id: 'verisium', label: '베리시움 · 합금' },
  { id: 'tablets', label: '서판' },
  { id: 'relics', label: '고유 성역 유물' },
];

export function ReforgeView({ store }: ReforgeViewProps) {
  const [pasteBoxOpen, setPasteBoxOpen] = useState(false);

  const [marketCategory, setMarketCategory] = useState<'all' | MarketCategory>('all');
  const [marketQuery, setMarketQuery] = useState<string>('');
  const [bridgeQuery, setBridgeQuery] = useState<string>('');
  const isExpert = store.displayPrefs?.uiMode === 'expert';
  const [marketSort, setMarketSort] = useState<'price_desc' | 'change_desc' | 'change_asc'>('price_desc');
  const [loadingExpandedMarket, setLoadingExpandedMarket] = useState(false);
  const [marketPage, setMarketPage] = useState<number>(1);
  const [convItemId, setConvItemId] = useState<string>('divine');
  const [convQty, setConvQty] = useState<number>(1);
  const [alertItemId, setAlertItemId] = useState<string>('divine');
  const [alertDirection, setAlertDirection] = useState<'below' | 'above'>('below');
  const [alertTargetEx, setAlertTargetEx] = useState<number>(105);

  const subTab = store.reforgeSubTab;
  const setSubTab = store.setReforgeSubTab;

  const craftOpen = subTab === 'guide' || subTab === 'db' || subTab === 'craft';
  const needsCraftDb = craftOpen || subTab === 'appraise';
  const [loadedDb, setDb] = useState<{ version: string; data: CraftDb } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const [simOpened, setSimOpened] = useState(subTab === 'craft');
  const [programBuilderOpen, setProgramBuilderOpen] = useState(isExpert);
  const [bloodvialDetailsOpen, setBloodvialDetailsOpen] = useState(isExpert);
  const [historyDetailsOpen, setHistoryDetailsOpen] = useState(isExpert);
  const craftOverlay = useCraftOverlay();
  const {
    session: { selection, guideRawText },
    select,
    setGuideRawText,
    version,
    switchVersion,
  } = useCraftWorkbench();
  const [guideSignal, setGuideSignal] = useState<{ rawText: string; version: number } | null>(null);
  const guideSignalVersionRef = useRef(0);
  const db = loadedDb?.version === version ? loadedDb.data : null;
  const activeCraftBase = db?.bases.find((b) => b.id === selection.baseId) ?? null;
  const craftSourceVersion = db?.releaseSource?.gameVersion ?? db?.gameVersion ?? '1.0';
  useEffect(() => {
    const pushGuideSignal = (rawText: string) => {
      guideSignalVersionRef.current += 1;
      setGuideRawText(rawText, { syncOverlay: false });
      setGuideSignal({ rawText, version: guideSignalVersionRef.current });
    };
    const consumePending = () => {
      const pending = takePendingMainGuideHandoff();
      if (pending !== null) pushGuideSignal(pending);
    };
    consumePending();
    if (typeof window === 'undefined') return;
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== CRAFT_OVERLAY_HANDOFF_KEY) return;
      const handoff = loadCraftOverlayHandoff();
      if (!handoff) return;
      select(handoff.selection, { syncOverlay: false, preserveRawText: true });
      pushGuideSignal(handoff.rawText);
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(CRAFT_OVERLAY_HANDOFF_EVENT, consumePending);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(CRAFT_OVERLAY_HANDOFF_EVENT, consumePending);
    };
  }, [select, setGuideRawText]);
  useEffect(() => {
    if (!needsCraftDb || db) return;
    let active = true;
    setLoadError('');
    loadCraftDb(version).then(value => {
      if (active) setDb({version, data: value});
    }).catch(error => {
      if (active) setLoadError(String(error));
    });
    return () => { active = false; };
  }, [needsCraftDb, db, retry, version]);
  useEffect(() => {
    if (subTab === 'craft') setSimOpened(true);
  }, [subTab]);
  useEffect(() => {
    setMarketPage(1);
  }, [store.selectedLeague, marketSort]);

  // GGG 3.30.0 Compliant: Manual 1-click single-shot clipboard read
  const handlePasteFromClipboard = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 10) {
      store.ingestClipboardItem(text);
      if (subTab !== 'appraise') setSubTab('appraise');
    } else {
      setPasteBoxOpen(true);
      store.pushToast('gold', '수동 클립보드 붙여넣기', '아래 입력창에 Ctrl+C로 복사한 아이템 원문을 붙여넣어 주세요.');
    }
  };

  const item = store.parsedItem;
  const evaluation = store.reforgeEval;
  const confirmedIneligible = evaluation?.eligibilityKnown && !evaluation.eligible;
  const appraisalLabel = evaluation?.eligibilityKnown === false ? '판정 보류'
    : evaluation?.eligible ? '확률 미확인' : '적용 불가';

  const divineRate = store.marketRates.items.find((i) => i.id === 'divine')?.priceEx;
  const chaosRate = store.marketRates.items.find((i) => i.id === 'chaos')?.priceEx;
  const crimsonRate = store.marketRates.items.find((i) => i.id === 'crimson-iron')?.priceEx;
  const scarletRate = store.marketRates.items.find((i) => i.id === 'scarlet-hide')?.priceEx;
  const vermilionRate = store.marketRates.items.find((i) => i.id === 'vermilion-gold')?.priceEx;
  const komakiRate = store.marketRates.items.find((i) => i.id === 'vial-komaki')?.priceEx;
  const eldraRate = store.marketRates.items.find((i) => i.id === 'vial-eldra')?.priceEx;
  const seviraRate = store.marketRates.isLive
    ? store.marketRates.items.find((i) => i.id === 'vial-sevira')?.priceEx
    : undefined;
  const rithvaRate = store.marketRates.items.find((i) => i.id === 'vial-rithva')?.priceEx;

  const leagueOptions =
    store.availableLeagues && store.availableLeagues.length > 0
      ? store.availableLeagues
      : DEFAULT_LEAGUE_OPTIONS;

  const currentLeagueLabel =
    leagueOptions.find((l) => l.slug === store.selectedLeague)?.labelKo ?? store.selectedLeague;

  const alertedItemIds = useMemo(() => new Set(store.priceAlerts.map((a) => a.itemId)), [store.priceAlerts]);

  const filteredMarket = useMemo(() => {
    const q = marketQuery.trim().toLowerCase();
    const list = store.marketRates.items.filter((row) => {
      if (marketCategory !== 'all' && row.category !== marketCategory) return false;
      if (!q) return true;
      return (
        row.nameKo.toLowerCase().includes(q) ||
        (row.nameEn ?? '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (marketSort === 'change_desc') return (b.change24h ?? -Infinity) - (a.change24h ?? -Infinity);
      if (marketSort === 'change_asc') return (a.change24h ?? Infinity) - (b.change24h ?? Infinity);
      return b.priceEx - a.priceEx;
    });
  }, [store.marketRates.items, marketCategory, marketQuery, marketSort]);

  const PAGE_SIZE = 8;
  const totalPages = Math.max(1, Math.ceil(filteredMarket.length / PAGE_SIZE));
  const safePage = Math.min(marketPage, totalPages);
  const pageStartIdx = (safePage - 1) * PAGE_SIZE;
  const pagedMarket = filteredMarket.slice(pageStartIdx, pageStartIdx + PAGE_SIZE);

  const effectiveAlertItemId = store.marketRates.items.some((i) => i.id === alertItemId)
    ? alertItemId
    : (store.marketRates.items[0]?.id ?? '');

  const convSourceItem = store.marketRates.items.find((i) => i.id === convItemId);
  const convTotalEx =
    convItemId === 'exalt'
      ? Math.max(0, convQty)
      : convSourceItem ? Math.max(0, convQty) * convSourceItem.priceEx : null;

  const openKoreanTradeForItem = () => {
    const query: Record<string, unknown> = { status: { option: 'securable' } };
    if (item?.rarity === 'Unique' && item.name) {
      query.name = item.name;
    } else if (item?.baseType) {
      query.type = item.baseType;
    }
    if (item && item.itemLevel >= 65) {
      query.filters = { misc_filters: { filters: { ilvl: { min: Math.max(1, item.itemLevel - 3) } } } };
    }
    const qParam = encodeURIComponent(JSON.stringify({ query }));
    const url = `https://poe2.kakaogames.com/trade/search/poe2/${encodeURIComponent(store.selectedLeague)}?q=${qParam}`;
    void openAllowedExternalUrl(url);
  };

  const renderSparkline = (values: number[], positive: boolean) => {
    if (values.length < 2) return '—';
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = Math.max(max - min, 0.1);
    const coords = values.map((v, i) => ({
      x: Math.round((i / Math.max(values.length - 1, 1)) * 58) + 3,
      y: Math.round(16 - ((v - min) / span) * 12) + 2,
    }));
    const pts = coords.map((p) => `${p.x},${p.y}`).join(' ');
    const areaPts = `${coords[0].x},19 ${pts} ${coords[coords.length - 1].x},19`;
    const color = positive ? '#47c994' : '#e06666';
    return (
      <svg width="64" height="20" viewBox="0 0 64 20" aria-hidden="true" style={{ display: 'block', margin: '0 auto' }}>
        <polygon points={areaPts} fill={color} fillOpacity="0.14" />
        <polyline
          fill="none"
          stroke={color}
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={pts}
        />
      </svg>
    );
  };

  return (
    <div className="view-container">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {TITLES[subTab]}
          </h1>
          <div className="inline-summary">
            {craftOpen ? <span>{store.pob2State.buildName} · {currentLeagueLabel}</span> : subTab === 'market' ? (
              <>
                <span>
                  리그 <strong className="gold">{currentLeagueLabel}</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  1 디바인 = <strong className="num">{divineRate ?? '—'} 엑잘</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  등록 품목 <strong className="num">{store.marketRates.items.length}종</strong>
                </span>
                <span className="inline-dot" />
                <span className={`tag ${store.marketRates.isLive ? 'tag-jade' : 'tag-quiet'}`}>
                  {store.marketRates.awaitingQuotes ? '시세 집계 대기' : store.marketRates.isLive ? '실시간 연동' : '오프라인 참고 스냅샷'}
                </span>
              </>
            ) : (
              <>
                <span>
                  내 빌드 <strong>{store.pob2State.buildName}</strong>
                </span>
                <span className="inline-dot" />
                <span>수동 1클릭 감정 · 시세 조회</span>
                {isExpert && (
                  <>
                    <span className="inline-dot" />
                    <span className="tag tag-gold">{BLOODFORGED_SOURCE_VERSION} 후보 데이터 · 확률 미확인</span>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        <div className="page-actions">
          {!craftOpen && subTab !== 'market' && store.parsedItem && (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const raw = store.activeItemText ?? '';
                  guideSignalVersionRef.current += 1;
                  setGuideRawText(raw);
                  setGuideSignal({ rawText: raw, version: guideSignalVersionRef.current });
                  setSubTab('guide');
                }}
              >
                <Sparkles size={13} style={{ color: 'var(--jade)' }} />
                제작 가이드로 분석
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  store.updateAiSettings({
                    contextSlices: { ...store.aiSettings.contextSlices, appraisedItem: true },
                  });
                  const rawClip = store.activeItemText?.trim();
                  const promptText = rawClip
                    ? `현재 감정 중인 "${store.parsedItem?.name ?? '아이템'}"의 재련/장착 가치와 내 빌드 업그레이드 여부를 분석해 줘.\n\n${rawClip}`
                    : `현재 감정 중인 "${store.parsedItem?.name ?? '아이템'}"의 재련/장착 가치와 내 빌드 업그레이드 여부를 분석해 줘.`;
                  void store.sendAiMessage(promptText, { openDrawer: true });
                }}
              >
                <Sparkles size={13} style={{ color: 'var(--gold)' }} />
                AI에게 이 아이템 질문
              </button>
            </>
          )}
          {subTab === 'market' || craftOpen ? (
            <button type="button" className="btn btn-primary" onClick={() => void store.refreshMarketRates()}>
              <RefreshCw size={14} />
              실시간 시세 갱신
            </button>
          ) : subTab !== 'appraise' ? (
            <button type="button" className="btn btn-primary" onClick={() => void handlePasteFromClipboard()}>
              <ClipboardPaste size={14} />
              클립보드 감정
            </button>
          ) : null}
        </div>
      </div>

      <nav className="page-tabbar" aria-label="감정 및 이코노미 전환">
        <div className="underline-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'appraise'}
            className={`underline-tab ${subTab === 'appraise' ? 'active' : ''}`}
            onClick={() => setSubTab('appraise')}
          >
            아이템 감정 · 재련
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'guide'}
            className={`underline-tab ${subTab === 'guide' ? 'active' : ''}`}
            onClick={() => setSubTab('guide')}
          >
            제작 가이드
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'market'}
            className={`underline-tab ${subTab === 'market' ? 'active' : ''}`}
            onClick={() => setSubTab('market')}
          >
            실시간 시세 · 환산
          </button>
          {(['db', 'craft'] as const).map(id =>
            <button type="button" role="tab" aria-selected={subTab === id} key={id}
              className={`underline-tab ${subTab === id ? 'active' : ''}`} onClick={() => setSubTab(id)}>
              {TITLES[id]}
            </button>)}
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'bridge'}
            className={`underline-tab ${subTab === 'bridge' ? 'active' : ''}`}
            onClick={() => setSubTab('bridge')}
          >
            한-영 사전 · 제작 도감
          </button>
        </div>
      </nav>

      {craftOpen && isExpert && <label className="calc-field">제작 데이터 버전
        <select aria-label="제작 데이터 버전" className="select" value={version}
          onChange={event => switchVersion(event.target.value === '0_5' ? '0_5' : '1_0')}>
          <option value="1_0">{craftSourceVersion} 제작 시뮬레이터 (1.0 풀 · 감쇠 모델)</option>
          <option value="0_5">0.5 화폐 제작 시뮬레이션</option>
        </select>
      </label>}
      {craftOpen && !db && (loadError
        ? <div role="alert">제작 DB를 불러오지 못했습니다. <button type="button" className="btn btn-sm" onClick={() => setRetry(n => n + 1)}>다시 시도</button></div>
        : <p role="status">제작 DB를 읽는 중입니다.</p>)}
      {db && <Suspense fallback={<p role="status">작업대를 여는 중입니다.</p>}>
        {subTab === 'guide' && (
          <CraftGuidePanel
            store={store}
            db={db}
            selection={selection}
            onChange={(next) => select(next, { preserveRawText: true })}
            onOpenSimulator={() => setSubTab('craft')}
            initialRawText={guideSignal ? guideSignal.rawText : guideRawText}
            initialRawTextVersion={guideSignal?.version}
            onConsumeInitialRawText={() => setGuideSignal(null)}
            onRawTextChange={(nextRaw) => setGuideRawText(nextRaw)}
            onOpenOverlay={(rawText) => {
              saveCraftOverlayHandoff({ selection, rawText });
              if (craftOverlay.supported) {
                void craftOverlay.setOpen(!craftOverlay.status.visible);
              } else {
                store.pushToast(
                  'gold',
                  '투명·클릭통과 오버레이는 데스크톱 앱 전용',
                  'Windows·macOS 데스크톱 앱에서 바로 띄울 수 있으며, 웹에서는 주소 뒤에 ?window=craft-overlay 로 미리볼 수 있습니다.',
                );
              }
            }}
            overlayVisible={craftOverlay.status.visible}
            overlayClickThrough={craftOverlay.status.clickThrough}
            onUnlockOverlayClickThrough={() => void craftOverlay.updateConfig({ clickThrough: false })}
          />
        )}
        {subTab === 'db' && <CraftDbPanel store={store} db={db} selection={selection}
          onChange={select} onSimulate={() => setSubTab('craft')} />}
        {(subTab === 'craft' || simOpened) && <div hidden={subTab !== 'craft'} style={{ display: subTab === 'craft' ? 'grid' : undefined, gap: 14 }}>
          <CraftSimPanel store={store} db={db} selection={selection} onChangeSelection={select} />
          {activeCraftBase && activeCraftBase.probabilityModel !== 'unavailable' && (
            <details
              className="sub-card"
              open={programBuilderOpen}
              onToggle={(e) => setProgramBuilderOpen(e.currentTarget.open)}
            >
              <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                고급 제작 도구 · 조건부 자동 반복 시뮬레이터 & 시행 횟수 보정
              </summary>
              <div style={{ marginTop: 12 }}>
                <CraftProgramBuilder
                  db={db}
                  baseId={selection.baseId || db.bases[0]?.id || ''}
                  ilvl={selection.ilvl || 82}
                  targetModIds={selection.targetModIds}
                  prices={getCraftPrices(store.marketRates, store.selectedLeague, store.craftExchange)}
                  onApplySelection={select}
                />
              </div>
            </details>
          )}
        </div>}
      </Suspense>}

      {subTab === 'appraise' && (
        <TradeAppraisalWorkbench
          store={store}
          db={db}
          craftSelection={selection}
          onCraftSelectionChange={(next) => select(next, { preserveRawText: true })}
          onOpenSimulator={() => setSubTab('craft')}
          onOpenOverlay={(rawText) => {
            saveCraftOverlayHandoff({ selection, rawText });
            if (craftOverlay.supported) {
              void craftOverlay.setOpen(!craftOverlay.status.visible);
            } else {
              store.pushToast(
                'gold',
                '투명·클릭통과 오버레이는 데스크톱 앱 전용',
                'Windows·macOS 데스크톱 앱에서 바로 띄울 수 있으며, 웹에서는 주소 뒤에 ?window=craft-overlay 로 미리볼 수 있습니다.',
              );
            }
          }}
          overlayVisible={craftOverlay.status.visible}
        />
      )}

      {subTab === 'appraise' && item && evaluation && (
        <details
          className="sub-card"
          open={bloodvialDetailsOpen}
          onToggle={(e) => setBloodvialDetailsOpen(e.currentTarget.open)}
        >
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
            1.0 정복자 피 약병 재련 후보 검토 ({item.name})
          </summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
          <div className="quiet-toolbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <select
                className="select"
                aria-label="기준 빌드 프리셋"
                value={store.selectedBuildId}
                onChange={(e) => store.setSelectedBuildId(e.target.value)}
              >
                {BUILD_REFORGE_PRESETS.map((b) => (
                  <option key={b.id} value={b.id}>
                    빌드: {b.nameKo}
                  </option>
                ))}
              </select>

              <select
                className="select"
                aria-label="샘플 아이템 선택"
                value=""
                onChange={(e) => {
                  const found = SAMPLE_CLIPBOARD_ITEMS.find((s) => s.id === e.target.value);
                  if (found) store.ingestClipboardItem(found.text);
                }}
              >
                <option value="" disabled>
                  샘플 아이템 불러오기
                </option>
                {SAMPLE_CLIPBOARD_ITEMS.map((sample) => (
                  <option key={sample.id} value={sample.id}>
                    {sample.labelKo}
                  </option>
                ))}
              </select>
            </div>

            <button type="button" className="btn btn-sm" onClick={openKoreanTradeForItem}>
              <ExternalLink size={13} />
              카카오 거래소 유사 매물 검색
            </button>
          </div>

          {pasteBoxOpen && (
            <div className="panel panel-body">
              <textarea
                className="textarea mono"
                rows={5}
                value={store.activeItemText}
                onChange={(e) => store.setActiveItemText(e.target.value)}
                aria-label="아이템 텍스트 원문"
              />
            </div>
          )}

          <div className="reforge-split">
            <section className="item-frame stretch-panel" aria-label="아이템 옵션 선택">
              <div className="item-frame-header">
                <div>
                  <h2 className="item-title">{item.name}</h2>
                  <div className="item-base">{item.baseType}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="meta-chip meta-chip-gold num">{item.itemLevelKnown === false ? '아이템 레벨 미확인' : `${item.itemLevel}레벨`}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setPasteBoxOpen((v) => !v)}
                  >
                    {pasteBoxOpen ? '원문 닫기' : '원문 편집'}
                  </button>
                </div>
              </div>

              <div className="item-stats-bar">
                <span>
                  접두 <strong className="num">{item.prefixCount}/3</strong>
                </span>
                <span>
                  접미 <strong className="num">{item.suffixCount}/3</strong>
                </span>
                {item.totalDps && (
                  <span>
                    초당 피해 <strong className="num" style={{ color: 'var(--gold-bright)' }}>{item.totalDps}</strong>
                  </span>
                )}
                <span style={{ marginLeft: 'auto', color: 'var(--text-muted)' }}>지울 옵션 클릭</span>
              </div>

              <div className="mod-list panel-grow">
                {item.mods.map((mod) => {
                  const isMarked = mod.kind === 'explicit' && store.markedModId === mod.id;
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      disabled={mod.kind !== 'explicit'}
                      className={`mod-row ${isMarked ? 'marked' : ''} ${mod.kind === 'implicit' ? 'implicit' : ''}`}
                      onClick={() => mod.kind === 'explicit' && store.setMarkedModId(mod.id)}
                    >
                      <span className="mod-text">{mod.text}</span>
                      <span className="mod-meta-right">
                        {mod.kind === 'implicit' && (
                          <span className="mod-badge-slot">
                            <span className="meta-chip">고정</span>
                          </span>
                        )}
                        {mod.kind === 'fractured' && (
                          <span className="mod-badge-slot">
                            <span className="meta-chip meta-chip-gold">분열</span>
                          </span>
                        )}
                        {mod.kind === 'explicit' && (
                          <>
                            <span className="num">
                              {mod.slot === 'prefix' ? '접두' : mod.slot === 'suffix' ? '접미' : '기타'}
                              {mod.tier !== null ? ` · ${mod.tier}티어` : ''}
                            </span>
                            <span className="mod-badge-slot">
                              {isMarked ? (
                                <span className="tag tag-gold">교체 대상</span>
                              ) : mod.isCoreForBuild ? (
                                <span className="tag tag-jade">핵심</span>
                              ) : (
                                <span className="tag tag-quiet">일반</span>
                              )}
                            </span>
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="panel-footer">
                <span>적용 각인 재료</span>
                <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                  {evaluation.materialNameKo} · 교체된 분열 옵션은 후속 제작에도 고정
                </span>
              </div>
            </section>

            <section className="panel stretch-panel" aria-label="재련 후보 검토">
              <div className={`verdict-banner ${confirmedIneligible ? 'SKIP' : 'RISKY'}`}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={`tag ${confirmedIneligible ? 'tag-crimson' : 'tag-gold'}`}>
                      <AlertTriangle size={12} />
                      {appraisalLabel}
                    </span>
                    <span className="meta-chip">{evaluation.materialNameKo}</span>
                  </div>
                  <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
                    {evaluation.eligible
                      ? `${BLOODFORGED_SOURCE_VERSION} 원본은 후보 태그를 제공하지만 결과 빈도는 제공하지 않습니다. 후보를 검토하되 성공률·기대 비용으로 해석하지 마세요.`
                      : evaluation.ineligibleReasonKo}
                  </p>
                </div>

                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div className="verdict-score RISKY">—</div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    공개 확률 없음
                  </div>
                </div>
              </div>

              <div
                style={{
                  padding: '13px 18px',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div className="inline-summary" style={{ fontSize: 13 }}>
                  <span>
                    검토 후보 <strong className="num gold">{evaluation.candidates.length}개</strong>
                  </span>
                  <span className="inline-dot" />
                  <span>
                    {evaluation.targetSlot === 'prefix'
                      ? '접두어 고정'
                      : evaluation.targetSlot === 'suffix'
                        ? '접미어 고정'
                        : '접두·접미 혼합'}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} aria-label="재련 재료 후보 필터">
                  {BLOODVIALS.map((vial) => (
                    <button key={vial.id} type="button"
                      className={`filter-chip ${store.selectedBloodvial === vial.id ? 'active' : ''}`}
                      aria-pressed={store.selectedBloodvial === vial.id}
                      onClick={() => store.setSelectedBloodvial(vial.id)} title={vial.focusKo}>
                      {vial.id === 'none' ? '일반 각인' : vial.nameKo}
                    </button>
                  ))}
                </div>
              </div>

              <div className="panel-grow table-x-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>후보 분열 옵션</th>
                      <th>판정</th>
                      <th className="right">공개 확률</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evaluation.candidates.slice(0, 5).map((cand) => (
                      <tr key={cand.mod.id}>
                        <td className={cand.isDesired ? 'cell-strong' : ''}>{cand.mod.labelKo}</td>
                        <td className="nowrap">
                          {cand.isHighValue ? (
                            <span className="tag tag-jade">최상급</span>
                          ) : cand.isDesired ? (
                            <span className="tag tag-jade">유효타</span>
                          ) : (
                            <span className="tag tag-quiet">일반</span>
                          )}
                        </td>
                        <td className="right nowrap">
                          <span className="panel-hint">미확인</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="panel-footer">
                <span>클라이언트의 0/1 스폰 플래그는 확률이 아닙니다.</span>
                <span className="num">우선 검토 {Math.min(5, evaluation.candidates.length)}개 표시 · 전체 {BLOODFORGED_CANDIDATE_COUNT}개는 통합 DB</span>
              </div>
            </section>
          </div>

          <section className="panel" aria-label="1.0 정복자 재련 재료 기준표">
            <div className="panel-header" style={{ padding: '9px 16px' }}>
              <h2 className="panel-title">1.0 정복자 재련 재료 시세</h2>
              <span className="panel-hint">{store.marketRates.isLive ? '선택 리그에서 조회한 단가' : store.marketRates.source}</span>
            </div>
            <div className="metric-strip" style={{ border: 'none', borderRadius: 0 }}>
              <div className="metric-cell" style={{ padding: '10px 16px' }}>
                <span className="kpi-label">진홍철 (무기 각인)</span>
                <span className="kpi-value gold" style={{ fontSize: 18 }}>
                  {crimsonRate ?? '—'} 엑잘
                </span>
                <span className="kpi-meta">활 · 쇠뇌 · 창 · 육척봉 · 마법봉 전용</span>
              </div>
              <div className="metric-cell" style={{ padding: '10px 16px' }}>
                <span className="kpi-label">다홍색 가죽 / 주홍빛 골드</span>
                <span className="kpi-value" style={{ fontSize: 18 }}>
                  {scarletRate ?? '—'} / {vermilionRate ?? '—'} 엑잘
                </span>
                <span className="kpi-meta">방어구(가죽) · 반지/목걸이(황금) 전용</span>
              </div>
              <div className="metric-cell" style={{ padding: '10px 16px' }}>
                <span className="kpi-label">피 약병 4종 (코마키 · 엘드라 · 리트바 · 세비라)</span>
                <span className="kpi-value" style={{ fontSize: 18 }}>
                  {komakiRate ?? '—'} / {eldraRate ?? '—'} / {rithvaRate ?? '—'} / {seviraRate?.toLocaleString() ?? '—'} 엑잘
                </span>
                <span className="kpi-meta">네 약병의 세력 태그와 혈흔 후보 {BLOODFORGED_CANDIDATE_COUNT}개 확인</span>
              </div>
            </div>
          </section>
          </div>
        </details>
      )}

      {subTab === 'market' && (
        <>
          {store.marketRates.missingMarkets?.length ? (
            <p className="panel-hint" role="status">
              일부 시세를 받지 못했습니다. 추가 시세 조회로 다시 시도하세요. (
              {store.marketRates.missingMarkets.map((k) => MISSING_MARKET_LABELS_KO[k] ?? k).join(', ')})
            </p>
          ) : null}
          <div className="quiet-toolbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <select
                className="select"
                aria-label="리그 선택"
                value={store.selectedLeague}
                onChange={(e) => void store.refreshMarketRates(e.target.value)}
              >
                {leagueOptions.map((lg) => (
                  <option key={lg.slug} value={lg.slug}>
                    {lg.isLive ? `${lg.labelKo} · LIVE` : lg.labelKo}
                  </option>
                ))}
              </select>

              <button type="button" className="btn" disabled={loadingExpandedMarket}
                onClick={async () => {
                  setLoadingExpandedMarket(true);
                  try {
                    await store.refreshMarketRates(undefined, { expanded: true });
                  } finally {
                    setLoadingExpandedMarket(false);
                  }
                }}>
                {loadingExpandedMarket ? '추가 시세 조회 중' : '베리시움 · 서판 · 성역 유물 시세 조회'}
              </button>

              <div style={{ position: 'relative', width: 205 }}>
                <Search
                  size={13}
                  style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 30, height: 34 }}
                  placeholder="한글 · 영문 품목 검색"
                  aria-label="이코노미 품목 검색"
                  value={marketQuery}
                  onChange={(e) => {
                    setMarketQuery(e.target.value);
                    setMarketPage(1);
                  }}
                />
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label="이코노미 분류 필터">
                {MARKET_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={marketCategory === cat.id}
                    className={`filter-chip ${marketCategory === cat.id ? 'active' : ''}`}
                    onClick={() => {
                      setMarketCategory(cat.id);
                      setMarketPage(1);
                      if (
                        (cat.id === 'verisium' || cat.id === 'tablets' || cat.id === 'relics') &&
                        !loadingExpandedMarket &&
                        !store.marketRates.items.some((item) => item.category === cat.id)
                      ) {
                        setLoadingExpandedMarket(true);
                        void store.refreshMarketRates(undefined, { expanded: true }).finally(() => {
                          setLoadingExpandedMarket(false);
                        });
                      }
                    }}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            <select
              className="select"
              aria-label="정렬 기준"
              value={marketSort}
              onChange={(e) => setMarketSort(e.target.value as typeof marketSort)}
            >
              <option value="price_desc">시세 높은순</option>
              <option value="change_desc">24시간 상승순</option>
              <option value="change_asc">24시간 하락순</option>
            </select>
          </div>

          <div className="economy-split">
            <section className="panel" aria-label="이코노미 실시간 시세표">
              <div className="panel-header" style={{ padding: '10px 16px' }}>
                <h2 className="panel-title">
                  {store.marketRates.awaitingQuotes ? '공개 시세 집계 대기' : store.marketRates.isLive ? '실시간 시세 현황' : '참고 시세 현황 (오프라인 스냅샷)'}
                </h2>
                <span className="panel-hint num">
                  {store.marketRates.source}
                  {(store.marketRates.isLive || store.marketRates.awaitingQuotes) && (
                    <time dateTime={store.marketRates.updatedAt}>
                      {' · '}{new Date(store.marketRates.updatedAt).toLocaleTimeString('ko-KR')} 조회
                    </time>
                  )}
                </span>
              </div>
              <div className="table-x-scroll">
                <table className="data-table economy-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 225 }}>품목</th>
                    <th className="right">엑잘 시세</th>
                    <th className="right">디바인</th>
                    <th className="right">24시간</th>
                    <th>유동성</th>
                    <th style={{ textAlign: 'center' }}>7일 추이</th>
                    <th className="right">알림</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedMarket.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '24px 12px', color: 'var(--text-muted)' }}>
                        {['verisium', 'tablets', 'relics'].includes(marketCategory) ? (
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                            <span>이 분류의 시세는 추가 조회를 누르면 불러올 수 있습니다.</span>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={loadingExpandedMarket}
                              onClick={async () => {
                                setLoadingExpandedMarket(true);
                                try {
                                  await store.refreshMarketRates(undefined, { expanded: true });
                                } finally {
                                  setLoadingExpandedMarket(false);
                                }
                              }}
                            >
                              {loadingExpandedMarket ? '조회 중…' : '베리시움 · 서판 · 성역 유물 시세 지금 불러오기'}
                            </button>
                          </div>
                        ) : (
                          '검색 조건과 일치하는 시세 품목이 없습니다.'
                        )}
                      </td>
                    </tr>
                  ) : pagedMarket.map((row) => {
                    const hasAlert = alertedItemIds.has(row.id);
                    const deltaText = row.change24h === undefined ? '—' : `${(row.change24h ?? 0) >= 0 ? '+' : ''}${row.change24h.toFixed(1)}%`;
                    return (
                      <tr key={row.id}>
                        <td style={{ maxWidth: 245 }}>
                          <div
                            className="cell-strong"
                            style={{
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                            title={row.nameKo}
                          >
                            {row.nameKo}
                          </div>
                          {(row.nameEn || row.source) && (
                            <div
                              style={{
                                fontSize: 12,
                                color: 'var(--text-muted)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {[row.nameEn, row.source].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="right num cell-strong nowrap">{row.priceEx.toLocaleString()} 엑잘</td>
                        <td className="right num nowrap" style={{ color: '#e6dcc8', fontWeight: 600 }}>
                          {divineRate ? (row.priceEx / divineRate).toFixed(2) : '—'} 디바인
                        </td>
                        <td
                          className="right num nowrap"
                          style={{ color: (row.change24h ?? 0) >= 0 ? 'var(--jade)' : '#f39595', fontWeight: 600 }}
                        >
                          {deltaText}
                        </td>
                        <td className="nowrap">
                          <span
                            className={`tag ${
                              row.volumeLevel === '높음'
                                ? 'tag-jade'
                                : row.volumeLevel === '낮음'
                                  ? 'tag-gold'
                                  : 'tag-quiet'
                            }`}
                          >
                            {row.volumeLevel ?? '—'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>{renderSparkline(row.trend, (row.change24h ?? 0) >= 0)}</td>
                        <td className="right nowrap">
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            style={{
                              width: 28,
                              height: 28,
                              padding: 0,
                              color: hasAlert ? 'var(--jade)' : 'var(--text-secondary)',
                            }}
                            title={hasAlert ? '목표가 알림 등록됨 (클릭해 수정)' : '목표가 알림 대상에 선택'}
                            aria-label={`${row.nameKo} 알림 설정`}
                            onClick={() => {
                              setAlertItemId(row.id);
                              setAlertTargetEx(Math.max(1, Math.round(row.priceEx * 0.92)));
                              store.pushToast('jade', '목표가 알림 대상 선택', `${row.nameKo}을(를) 오른쪽 목표가 알림 입력창에 채웠습니다.`);
                            }}
                          >
                            {hasAlert ? <Bell size={15} /> : <BellPlus size={15} />}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
              <div className="panel-footer">
                <span className="num">
                  {filteredMarket.length === 0
                    ? '0건'
                    : `${pageStartIdx + 1}–${Math.min(pageStartIdx + PAGE_SIZE, filteredMarket.length)} / ${filteredMarket.length}종`}
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePage <= 1}
                    onClick={() => setMarketPage((p) => Math.max(1, p - 1))}
                  >
                    이전
                  </button>
                  <span className="num" style={{ fontSize: 12.5, padding: '0 6px' }}>
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setMarketPage((p) => Math.min(totalPages, p + 1))}
                  >
                    다음
                  </button>
                </div>
              </div>
            </section>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
              <section className="panel" aria-label="다중 화폐 환산기">
                <div className="panel-header" style={{ padding: '10px 16px' }}>
                  <h2 className="panel-title">다중 화폐 환산기</h2>
                  <span className="panel-hint num">1 디바인 = {divineRate ?? '—'} 엑잘</span>
                </div>
                <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: 8 }}>
                    <label className="calc-field">
                      기준 품목
                      <select
                        className="select"
                        style={{ width: '100%' }}
                        value={convItemId}
                        onChange={(e) => setConvItemId(e.target.value)}
                      >
                        <option value="exalt">엑잘티드 오브 (1 엑잘)</option>
                        {store.marketRates.items.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.nameKo} ({m.priceEx} 엑잘)
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="calc-field">
                      수량
                      <NumericInput
                        min={0}
                        emptyFallback={0}
                        className="input num"
                        value={convQty}
                        onChangeValue={setConvQty}
                      />
                    </label>
                  </div>

                  <div className="metric-strip" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 135px), 1fr))' }}>
                    <div className="metric-cell">
                      <span className="kpi-label">엑잘티드 환산</span>
                      <span className="kpi-value" style={{ fontSize: 19 }}>
                        {convTotalEx === null ? '—' : (Math.round(convTotalEx * 10) / 10).toLocaleString()} 엑잘
                      </span>
                    </div>
                    <div className="metric-cell">
                      <span className="kpi-label">신성한 오브</span>
                      <span className="kpi-value" style={{ fontSize: 19, color: '#e6dcc8' }}>
                        {convTotalEx !== null && divineRate ? (convTotalEx / divineRate).toFixed(2) : '—'} 디바인
                      </span>
                    </div>
                  </div>
                  <div className="inline-summary" style={{ fontSize: 12.5 }}>
                    <span>
                      카오스 <strong className="num">{convTotalEx !== null && chaosRate ? (convTotalEx / chaosRate).toFixed(1) : '—'}개</strong>
                    </span>
                    <span className="inline-dot" />
                    <span>
                      진홍철 <strong className="num">{convTotalEx !== null && crimsonRate ? (convTotalEx / crimsonRate).toFixed(1) : '—'}개</strong>
                    </span>
                  </div>
                </div>
              </section>

              <section className="panel" aria-label="개인 목표가 알림">
                <div className="panel-header" style={{ padding: '10px 16px' }}>
                  <h2 className="panel-title">목표가 감시 목록</h2>
                  <span className="panel-hint num">{store.priceAlerts.length}건 · 자동 저장</span>
                </div>
                <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))', gap: 6, alignItems: 'center' }}>
                    <select
                      className="select"
                      style={{ width: '100%', paddingRight: 24 }}
                      aria-label="알림 품목"
                      value={effectiveAlertItemId}
                      onChange={(e) => setAlertItemId(e.target.value)}
                    >
                      {store.marketRates.items.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.nameKo}
                        </option>
                      ))}
                    </select>
                    <select
                      className="select"
                      style={{ width: '100%', paddingRight: 22 }}
                      aria-label="조건 방향"
                      value={alertDirection}
                      onChange={(e) => setAlertDirection(e.target.value as 'below' | 'above')}
                    >
                      <option value="below">이하</option>
                      <option value="above">이상</option>
                    </select>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <NumericInput
                        min={0}
                        emptyFallback={0}
                        className="input num"
                        style={{ minWidth: 68 }}
                        value={alertTargetEx}
                        aria-label="목표 엑잘 가격"
                        onChangeValue={setAlertTargetEx}
                      />
                      <span style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>엑잘</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={alertTargetEx <= 0 || !effectiveAlertItemId}
                      title={alertTargetEx <= 0 ? '목표 가격은 1 엑잘 이상 입력해 주세요.' : undefined}
                      onClick={() => {
                        const target = store.marketRates.items.find((i) => i.id === effectiveAlertItemId);
                        if (target && alertTargetEx > 0) store.addPriceAlert(target.id, target.nameKo, alertDirection, alertTargetEx);
                      }}
                    >
                      추가
                    </button>
                  </div>

                  <div className="flat-list">
                    {store.priceAlerts.length === 0 ? (
                      <div className="empty-state-box" style={{ padding: '14px 8px' }}>
                        <span>등록된 목표가 알림이 없습니다. 위에서 원하는 품목과 목표 가격을 추가해 보세요.</span>
                      </div>
                    ) : store.priceAlerts.map((al) => {
                      const currentEx = store.marketRates.items.find((i) => i.id === al.itemId)?.priceEx;
                      const triggered =
                        currentEx !== undefined &&
                        (al.direction === 'below' ? currentEx <= al.targetEx : currentEx >= al.targetEx);
                      return (
                        <div key={al.id} className="flat-list-row">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 600 }}>{al.itemNameKo}</div>
                            <div className="num" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                              현재 {currentEx ?? '—'} 엑잘 · 목표 {al.targetEx} 엑잘 {al.direction === 'below' ? '이하' : '이상'}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                            <span className={`tag ${triggered ? 'tag-jade' : 'tag-quiet'}`}>
                              {triggered ? '도달' : '대기'}
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              aria-label={`${al.itemNameKo} 알림 삭제`}
                              onClick={() => store.deletePriceAlert(al.id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            </div>
          </div>

          <details
            className="sub-card"
            open={historyDetailsOpen}
            onToggle={(e) => setHistoryDetailsOpen(e.currentTarget.open)}
          >
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              시간별 화폐 시세 추이 · 이력 차트
            </summary>
            <div style={{ marginTop: 12 }}>
              <ExchangeHistoryPanel store={store} leagueLabel={currentLeagueLabel} />
            </div>
          </details>
        </>
      )}

      {subTab === 'bridge' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <CraftingReference />
          <div className="equal-split">
            <section className="panel stretch-panel">
              <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h2 className="panel-title">한-영 핵심 옵션 사전</h2>
                <input
                  className="input"
                  style={{ height: 30, width: 210, fontSize: 12.5 }}
                  placeholder="한글 또는 영문 옵션 검색"
                  aria-label="한영 옵션 검색"
                  value={bridgeQuery}
                  onChange={(e) => setBridgeQuery(e.target.value)}
                />
              </div>
              <div className="table-x-scroll">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>한글 클라이언트 표기</th>
                    <th>영문 원본 표기</th>
                  </tr>
                </thead>
                <tbody>
                  {KR_EN_MOD_BRIDGE.filter((m) => {
                    const q = bridgeQuery.trim().toLowerCase();
                    return !q || m.kr.toLowerCase().includes(q) || m.en.toLowerCase().includes(q);
                  }).map((m) => (
                    <tr key={m.tradeStatId}>
                      <td className="cell-strong">{m.kr}</td>
                      <td className="mono" style={{ fontSize: 12.5 }}>{m.en}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </section>

            <section className="panel stretch-panel">
              <div className="panel-header">
                <h2 className="panel-title">재련 3:1 레시피 & 핵심 룬 · 영혼 핵</h2>
              </div>
              <div className="table-x-scroll">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>재료 / 룬</th>
                    <th>효과 · 결과</th>
                  </tr>
                </thead>
                <tbody>
                  {REFORGE_RECIPES.map((rec) => (
                    <tr key={rec.id}>
                      <td className="cell-strong">{rec.inputKo}</td>
                      <td style={{ color: 'var(--gold-bright)' }}>{rec.outputKo}</td>
                    </tr>
                  ))}
                  {RUNE_REFERENCES.map((r) => (
                    <tr key={r.id}>
                      <td className="cell-strong">{r.nameKo}</td>
                      <td>무기: {r.weaponEffect} / 방어구: {r.armourEffect}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
