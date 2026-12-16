import { Sparkles, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { GEAR_SLOT_LABELS_KO, guessGearSlotFromItemText } from '../data/poe2ItemCatalog';
import type { TradeWeightObjective } from '../engine/buildTradeEngine';
import { validateListing } from '../engine/listingSearch';
import type { AppStore } from '../store/useAppStore';
import type { NewListingCandidate } from '../store/useListingCollection';
import type { GearSlotId } from '../types/pob2';

interface ListingCollectionPanelProps {
  store: AppStore;
  stagingRawText: string;
  stagingSlotId: GearSlotId | null;
  stagingUnavailableReason?: string;
  budgetEx: number;
  objective: TradeWeightObjective;
  onStaged(): void;
}

const OBJECTIVE_LABELS: Record<TradeWeightObjective, string> = {
  balanced: '종합',
  dps: 'DPS',
  ehp: 'EHP',
};

function listingName(rawText: string): string {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^[-]+$/.test(line));
  const rarityIndex = lines.findIndex((line) => /^(?:Rarity|아이템 희귀도|희귀도):/i.test(line));
  return lines[rarityIndex + 1] ?? lines.find((line) => !line.includes(':')) ?? '저장한 매물';
}

export function buildListingComparisonPrompt(
  budgetEx: number,
  objective: TradeWeightObjective,
  minEleResPct: string,
  divineRate?: number | null,
  constraints?: { minChaosResPct?: number | null; requireSpiritNonNegative?: boolean },
): string {
  const floor = Number(minEleResPct);
  const hasFloor = minEleResPct.trim() !== '' && Number.isFinite(floor);
  const chaos = constraints?.minChaosResPct;
  const hasChaos = typeof chaos === 'number' && Number.isFinite(chaos);
  const spirit =
    constraints?.requireSpiritNonNegative === true
      ? ' · 정신력 여유 필수'
      : constraints?.requireSpiritNonNegative === false
        ? ' · 정신력 초과 허용'
        : '';
  const rate = divineRate && Number.isFinite(divineRate) && divineRate > 0 ? ` · 환율 1 Div = ${divineRate} Ex` : '';
  return `[저장 매물 조합] 예산 ${budgetEx} Ex · 목표 ${objective}${hasFloor ? ` · 최소 원소 저항 ${floor}%` : ''}${hasChaos ? ` · 최소 카오스 저항 ${chaos}%` : ''}${spirit}${rate}`;
}

export function parseBulkListingDraft(
  input: string,
  league: string,
  divineRateEx: number | null,
): NewListingCandidate[] {
  const marker = /^\s*@(\d+(?:\.\d+)?|\.\d+)\s*(Ex|Exalted|Div|Divine)\s*$/i;
  const blocks: Array<{ amount: number; currency: 'ex' | 'divine'; lines: string[] }> = [];
  let current: (typeof blocks)[number] | null = null;

  for (const line of input.replace(/\r\n?/g, '\n').split('\n')) {
    const price = line.match(marker);
    if (price) {
      if (current) blocks.push(current);
      current = {
        amount: Number(price[1]),
        currency: /^ex/i.test(price[2]) ? 'ex' : 'divine',
        lines: [],
      };
    } else if (current) {
      current.lines.push(line);
    } else if (line.trim()) {
      throw new Error('1번 블록: 아이템 원문 앞에 `@12 Ex` 또는 `@1.5 Divine` 가격 줄을 입력해 주세요.');
    }
  }
  if (current) blocks.push(current);
  if (blocks.length === 0) {
    throw new Error('1번 블록: `@가격 단위`와 아이템 원문을 입력해 주세요.');
  }

  return blocks.map((block, index) => {
    const blockNumber = index + 1;
    const rawText = block.lines.join('\n').trim();
    const itemHeaderCount = (rawText.match(/^(?:Item Class|아이템 종류)\s*:/gim) ?? []).length;
    if (itemHeaderCount > 1) {
      throw new Error(`${blockNumber + 1}번 블록: 새 아이템 원문 앞에 가격 줄이 없습니다.`);
    }
    if (!rawText) throw new Error(`${blockNumber}번 블록: 가격 뒤의 아이템 원문이 비어 있습니다.`);
    if (!Number.isFinite(block.amount) || block.amount <= 0) {
      throw new Error(`${blockNumber}번 블록: 가격은 0보다 커야 합니다.`);
    }
    if (block.currency === 'divine' && divineRateEx === null) {
      throw new Error(`${blockNumber}번 블록: 현재 리그의 Divine→Ex 환율을 직접 입력해 주세요.`);
    }
    const priceEx = Math.round(block.amount * (block.currency === 'divine' ? divineRateEx! : 1) * 100) / 100;
    const slotId = guessGearSlotFromItemText(rawText);
    try {
      validateListing({
        id: `bulk-preview-${blockNumber}`,
        league,
        slotId,
        rawText,
        priceEx,
        observedAt: new Date().toISOString(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '아이템 원문을 해석할 수 없습니다.';
      throw new Error(`${blockNumber}번 블록: ${message}`);
    }
    return { slotId, rawText, priceEx, ...(block.currency === 'divine' ? { priceDivine: block.amount } : {}) };
  });
}

function observedLabel(observedAt: string): string {
  return new Intl.DateTimeFormat('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(observedAt));
}

export function ListingCollectionPanel({
  store,
  stagingRawText,
  stagingSlotId,
  stagingUnavailableReason,
  budgetEx,
  objective,
  onStaged,
}: ListingCollectionPanelProps) {
  const [priceAmount, setPriceAmount] = useState('');
  const [priceCurrency, setPriceCurrency] = useState<'ex' | 'divine'>('ex');
  const [manualDivineRate, setManualDivineRate] = useState('');
  const [minEleResPct, setMinEleResPct] = useState('');
  const [errorKo, setErrorKo] = useState('');
  const [bulkDraft, setBulkDraft] = useState('');
  const [bulkPreview, setBulkPreview] = useState<NewListingCandidate[] | null>(null);
  const [bulkPreviewRateLabel, setBulkPreviewRateLabel] = useState('');
  const [bulkErrorKo, setBulkErrorKo] = useState('');

  const quotedDivineRate = useMemo(() => {
    const updatedAt = Date.parse(store.marketRates.updatedAt);
    const ageMs = Date.now() - updatedAt;
    if (
      !store.marketRates.isLive ||
      store.marketRates.league !== store.selectedLeague ||
      !Number.isFinite(updatedAt) ||
      ageMs < 0 ||
      ageMs > 24 * 60 * 60 * 1000
    ) {
      return null;
    }
    const rate = store.marketRates.items.find((item) => item.id === 'divine')?.priceEx;
    return rate !== undefined && Number.isFinite(rate) && rate > 0 ? rate : null;
  }, [store.marketRates, store.selectedLeague]);
  const manualRateNumber = Number(manualDivineRate);
  const explicitManualRate = manualDivineRate.trim() !== '' && Number.isFinite(manualRateNumber) && manualRateNumber > 0
    ? manualRateNumber
    : null;
  const divineRate = explicitManualRate ?? quotedDivineRate;
  const bulkNeedsDivineRate = /@(?:\d+(?:\.\d+)?|\.\d+)\s*(?:div|divine)\s*$/im.test(bulkDraft);
  const showDivineRate = priceCurrency === 'divine' || bulkNeedsDivineRate || store.listingCandidates.some(item => item.priceDivine);
  const numericPrice = Number(priceAmount);
  const convertedPriceEx =
    Number.isFinite(numericPrice) && numericPrice > 0
      ? priceCurrency === 'divine'
        ? divineRate === null
          ? null
          : Math.round(numericPrice * divineRate * 100) / 100
        : Math.round(numericPrice * 100) / 100
      : null;

  const handleStage = () => {
    if (!stagingSlotId || !stagingRawText.trim()) {
      setErrorKo('먼저 비교할 매물 원문을 붙여넣어 주세요.');
      return;
    }
    if (convertedPriceEx === null) {
      setErrorKo(priceCurrency === 'divine' && divineRate === null ? 'Divine 환율을 불러오지 못했습니다.' : '0보다 큰 매물 가격을 입력해 주세요.');
      return;
    }
    try {
      store.addListingCandidate({ slotId: stagingSlotId, rawText: stagingRawText, priceEx: convertedPriceEx,
        ...(priceCurrency === 'divine' ? { priceDivine: numericPrice } : {}) });
      store.pushToast(
        'jade',
        '비교함에 매물 저장',
        `${GEAR_SLOT_LABELS_KO[stagingSlotId]} · ${convertedPriceEx.toLocaleString()} Ex`,
      );
      setPriceAmount('');
      setErrorKo('');
      onStaged();
    } catch (error) {
      setErrorKo(error instanceof Error ? error.message : '매물 정보를 저장하지 못했습니다.');
    }
  };

  const handleOptimize = () => {
    if (store.listingCandidates.length === 0) return;
    void store.sendAiMessage(buildListingComparisonPrompt(budgetEx, objective, minEleResPct, divineRate), { openDrawer: true });
  };

  const handleBulkPreview = () => {
    try {
      const preview = parseBulkListingDraft(bulkDraft, store.selectedLeague, divineRate);
      setBulkPreview(preview);
      setBulkPreviewRateLabel(
        bulkNeedsDivineRate && divineRate !== null
          ? `1 Divine = ${divineRate.toLocaleString()} Ex · ${explicitManualRate !== null ? '직접 입력한 환율' : store.marketRates.source}`
          : '',
      );
      setBulkErrorKo('');
    } catch (error) {
      setBulkPreview(null);
      setBulkPreviewRateLabel('');
      setBulkErrorKo(error instanceof Error ? error.message : '일괄 입력을 해석하지 못했습니다.');
    }
  };

  const handleBulkImport = () => {
    if (!bulkPreview) return;
    try {
      store.addListingCandidates(bulkPreview);
      store.pushToast('jade', '매물 일괄 저장 완료', `${store.selectedLeague} 비교함에 ${bulkPreview.length}개를 추가했습니다.`);
      setBulkDraft('');
      setBulkPreview(null);
      setBulkPreviewRateLabel('');
      setBulkErrorKo('');
    } catch (error) {
      setBulkErrorKo(error instanceof Error ? error.message : '매물을 일괄 저장하지 못했습니다.');
    }
  };

  return (
    <section className="panel" aria-label="저장 매물 비교함">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 className="panel-title">저장 매물 비교함</h2>
          <div style={{ marginTop: 3, fontSize: 11.5, color: 'var(--text-muted)' }}>
            {store.selectedLeague} 전용 · 같은 매물을 다시 저장하면 최신 가격으로 바뀝니다.
          </div>
        </div>
        <span className="meta-chip">{store.listingCandidates.length}개</span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, alignItems: 'end' }}>
          <label className="calc-field">
            실제 매물 가격
            <input
              className="input num"
              type="number"
              min="0.01"
              step="0.01"
              aria-label="저장할 매물 가격"
              placeholder="예: 80"
              value={priceAmount}
              onChange={(event) => setPriceAmount(event.target.value)}
            />
          </label>
          <label className="calc-field">
            가격 단위
            <select
              className="select"
              aria-label="저장할 매물 가격 단위"
              value={priceCurrency}
              onChange={(event) => setPriceCurrency(event.target.value as 'ex' | 'divine')}
            >
              <option value="ex">엑잘티드 (Ex)</option>
              <option value="divine">디바인 (Divine)</option>
            </select>
          </label>
          {showDivineRate && (
            <label className="calc-field">
              1 디바인당 엑잘 (직접 지정 가능)
              <input
                className="input num"
                type="number"
                min="0.01"
                step="0.01"
                aria-label="Divine Ex 환율"
                placeholder={quotedDivineRate === null ? '환율 직접 입력' : String(quotedDivineRate)}
                value={manualDivineRate}
                onChange={(event) => {
                  setManualDivineRate(event.target.value);
                  setBulkPreview(null);
                  setBulkPreviewRateLabel('');
                }}
              />
            </label>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleStage}
            disabled={Boolean(stagingUnavailableReason) || !stagingSlotId || !stagingRawText.trim()}
            title={
              stagingUnavailableReason ??
              (!stagingSlotId || !stagingRawText.trim()
                ? '먼저 위 비교 입력창에 아이템 원문을 붙여넣어 주세요.'
                : undefined)
            }
          >
            현재 매물 비교함에 추가
          </button>
        </div>

        {showDivineRate && divineRate !== null && (
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            명시 환산: 1 디바인 = {divineRate.toLocaleString()} 엑잘 · {explicitManualRate !== null ? '직접 입력한 환율' : store.marketRates.source}
            {convertedPriceEx !== null ? ` · 저장 가격 ${convertedPriceEx.toLocaleString()} 엑잘` : ''}
          </div>
        )}
        {showDivineRate && divineRate === null && (
          <div style={{ fontSize: 11.5, color: '#f0ba68' }}>
            현재 리그의 24시간 이내 실시간 디바인 환율이 없습니다. 환율을 직접 입력하거나 엑잘 단위를 사용하세요.
          </div>
        )}
        {errorKo && <div role="alert" style={{ fontSize: 12, color: '#f39595' }}>{errorKo}</div>}

        <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div>
            <div className="cell-strong" style={{ fontSize: 13 }}>여러 매물 일괄 입력</div>
            <div style={{ marginTop: 3, fontSize: 11.5, color: 'var(--text-muted)' }}>
              각 Ctrl+C 아이템 원문 바로 앞에 <span className="mono">@12 Ex</span> 또는 <span className="mono">@1.5 Divine</span> 줄을 넣으세요. 미리보기 전체가 유효할 때만 한 번에 저장됩니다.
            </div>
          </div>
          <textarea
            className="textarea mono"
            rows={8}
            aria-label="여러 매물 가격 포함 일괄 입력"
            placeholder={'@12 Ex\nItem Class: Wands\nRarity: Rare\n...\n\n@1.5 Divine\n아이템 종류: 투구\n아이템 희귀도: 희귀\n...'}
            value={bulkDraft}
            onChange={(event) => {
              setBulkDraft(event.target.value);
              setBulkPreview(null);
              setBulkPreviewRateLabel('');
              setBulkErrorKo('');
            }}
          />
          {bulkErrorKo && <div role="alert" style={{ fontSize: 12, color: '#f39595' }}>{bulkErrorKo}</div>}
          {bulkPreview && (
            <>
              {bulkPreviewRateLabel && (
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>미리보기 환율 고정: {bulkPreviewRateLabel}</div>
              )}
              <div className="table-x-scroll">
                <table className="data-table compact">
                  <thead>
                    <tr><th>#</th><th>매물</th><th>부위</th><th className="right">환산 가격</th></tr>
                  </thead>
                  <tbody>
                    {bulkPreview.map((candidate, index) => (
                      <tr key={`${candidate.slotId}-${index}`}>
                        <td className="num">{index + 1}</td>
                        <td className="cell-strong">{listingName(candidate.rawText)}</td>
                        <td>{GEAR_SLOT_LABELS_KO[candidate.slotId]}</td>
                        <td className="right num nowrap">{candidate.priceEx.toLocaleString()} Ex</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!bulkDraft.trim()}
              title={!bulkDraft.trim() ? '일괄 입력창에 @가격과 아이템 원문을 먼저 붙여넣어 주세요.' : undefined}
              onClick={handleBulkPreview}
            >
              전체 미리보기
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!bulkPreview}
              title={!bulkPreview ? '먼저 [전체 미리보기]로 형식을 검증해 주세요.' : undefined}
              onClick={handleBulkImport}
            >
              {bulkPreview ? `${bulkPreview.length}개 모두 저장` : '미리보기 후 저장'}
            </button>
          </div>
        </div>

        {store.listingCandidates.length > 0 ? (
          <div className="table-x-scroll">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>저장 매물</th>
                  <th>부위</th>
                  <th className="right">가격</th>
                  <th>확인 시각</th>
                  <th aria-label="삭제" />
                </tr>
              </thead>
              <tbody>
                {store.listingCandidates.map((candidate) => (
                  <tr key={candidate.id}>
                    <td className="cell-strong">{listingName(candidate.rawText)}</td>
                    <td>{GEAR_SLOT_LABELS_KO[candidate.slotId]}</td>
                    <td className="right num nowrap">{candidate.priceDivine ? `${candidate.priceDivine} 디바인` : `${candidate.priceEx.toLocaleString()} 엑잘`}</td>
                    <td className="nowrap" style={{ color: 'var(--text-muted)', fontSize: 12 }}>{observedLabel(candidate.observedAt)}</td>
                    <td className="right">
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`${listingName(candidate.rawText)} 삭제`}
                        onClick={() => {
                          try {
                            store.removeListingCandidate(candidate.id);
                            setErrorKo('');
                          } catch (error) {
                            setErrorKo(error instanceof Error ? error.message : '매물을 삭제하지 못했습니다.');
                          }
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ padding: 12, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
            위의 매물 원문과 실제 가격을 확인한 뒤 비교함에 추가하세요. 클립보드는 버튼을 눌렀을 때만 읽습니다.
          </div>
        )}

        {(() => {
          const listingCompareDesktopOnly =
            store.pob2Report?.calculation.completeDpsAvailable === false &&
            !store.pobPrecise?.view.available;
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
              <div style={{ display: 'flex', alignItems: 'end', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
                <label className="calc-field" style={{ width: 170 }}>
                  최소 원소 저항 (선택)
                  <input
                    className="input num"
                    type="number"
                    aria-label="조합 최소 원소 저항"
                    placeholder="예: 75"
                    value={minEleResPct}
                    onChange={(event) => setMinEleResPct(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-jade"
                  disabled={listingCompareDesktopOnly || store.listingCandidates.length === 0}
                  title={
                    listingCompareDesktopOnly
                      ? '1.0 조합 정밀 비교는 데스크톱 PoB2 앱에서만 실행할 수 있습니다.'
                      : store.listingCandidates.length === 0
                        ? '비교함에 매물을 1개 이상 추가한 뒤 조합 비교를 실행할 수 있습니다.'
                        : undefined
                  }
                  onClick={handleOptimize}
                >
                  <Sparkles size={13} />
                  AI로 {store.listingCandidates.length}개 조합 비교 · {budgetEx} 엑잘 · {OBJECTIVE_LABELS[objective]}
                  {listingCompareDesktopOnly ? ' (데스크톱 전용)' : ''}
                </button>
              </div>
              {listingCompareDesktopOnly && (
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  1.0 다중 매물 조합 시뮬레이션은 데스크톱 PoB2 엔진에서 지원됩니다. 웹에서는 위 [장비 쇼핑]이나 [공홈 가중합 검색 열기]를 이용해 주세요.
                </div>
              )}
            </div>
          );
        })()}
      </div>
    </section>
  );
}
