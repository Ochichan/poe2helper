import { useEffect, useMemo, useState } from 'react';
import { priceListings } from '../engine/shopPlan';
import { compareShopWeapons, type ShopWeaponComparisonResult, type ShopWeaponRateScope } from '../engine/shopWeapon';
import type { AppStore } from '../store/useAppStore';

const SCOPE_LABELS: Record<ShopWeaponRateScope, string> = {
  verified_linked_primary_physical_rate: '보조 젬 포함 주 물리 피해율',
  verified_unlinked_primary_physical_rate: '보조 젬 제외 주 물리 피해율',
  verified_linked_primary_weapon_origin_rate: '보조 젬 포함 주 무기 기원 피해율',
  verified_unlinked_primary_weapon_origin_rate: '보조 젬 제외 주 무기 기원 피해율',
};

function number(value: number, digits = 2): string {
  return value.toLocaleString('ko-KR', { maximumFractionDigits: digits });
}

function signed(value: number, suffix = ''): string {
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${number(value)}${suffix}`;
}

function isLaunchMode(store: AppStore): boolean {
  return store.pob2State.patchMode === '1.0'
    || (store.pob2State.patchMode === undefined && store.pob2State.treeVersion === '1_0');
}

function hasLaunchRuntime(store: AppStore): boolean {
  return store.pob2Bundle?.tree.version === '1_0'
    && store.pob2Bundle.gems.version === '1_0'
    && store.pob2Bundle.socketables.version === '1_0';
}

export function ShopWeapon({ store, budgetEx, divineRate = null }: { store: AppStore; budgetEx: number | null; divineRate?: number | null }) {
  const weaponQuotes = useMemo(
    () => priceListings(store.listingCandidates, divineRate).filter(
      (listing) => listing.slotId === 'weapon' && listing.league === store.selectedLeague,
    ),
    [store.listingCandidates, store.selectedLeague, divineRate],
  );
  const [result, setResult] = useState<ShopWeaponComparisonResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    setError(null);
    if (!isLaunchMode(store) || !hasLaunchRuntime(store) || !store.pob2Bundle || weaponQuotes.length === 0) {
      return () => { cancelled = true; };
    }

    void compareShopWeapons({
      bundle: store.pob2Bundle,
      state: store.pob2State,
      listings: weaponQuotes,
      league: store.selectedLeague,
      budgetEx,
    }).then((next) => {
      if (!cancelled) setResult(next);
    }).catch((reason: unknown) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : '무기 매물을 비교하지 못했습니다.');
    });
    return () => { cancelled = true; };
  }, [store.pob2Bundle, store.pob2State, store.selectedLeague, weaponQuotes, budgetEx]);

  if (!isLaunchMode(store) || !hasLaunchRuntime(store) || !store.pob2Bundle || weaponQuotes.length === 0) return null;

  return (
    <section className="panel" aria-labelledby="shop-weapon-title">
      <div className="panel-header">
        <h3 className="panel-title" id="shop-weapon-title">AI 상점 · 주 무기 피해율 비교</h3>
        <span className="tag tag-jade">PoE 2 1.0 전용</span>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div className="panel-hint">
          저장한 {store.selectedLeague} 매물을 현재 활성 무기 세트와 비교합니다. 검증된 주 무기 피해율만 표시하며 캐릭터 전체 피해나 방어 수치는 포함하지 않습니다.
        </div>

        {!result && !error && <div role="status" className="panel-hint">저장한 무기 매물을 1.0 런타임으로 확인하는 중…</div>}
        {error && <div role="alert" style={{ color: '#f39595', fontSize: 12.5 }}>{error}</div>}

        {result && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <span className="meta-chip meta-chip-jade">실행 데이터 {result.dataVersion}</span>
              {result.gameVersion && <span className="meta-chip">게임 {result.gameVersion}</span>}
              <span className="meta-chip">활성 무기 세트 {result.activeWeaponSet}</span>
              <span className="meta-chip">{budgetEx === null ? '예산 미적용' : `예산 ${number(budgetEx)} Ex`}</span>
              {result.baselineScope && <span className="meta-chip meta-chip-gold">{SCOPE_LABELS[result.baselineScope]}</span>}
            </div>

            {result.baselineReason && (
              <div role="note" style={{ color: '#f3c995', fontSize: 12.5 }}>
                현재 무기 기준 사용 불가: {result.baselineReason}
              </div>
            )}

            <div className="table-x-scroll">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>저장 무기</th>
                    <th className="right">가격</th>
                    <th className="right">현재 → 매물</th>
                    <th className="right">변화</th>
                    <th>판정</th>
                  </tr>
                </thead>
                <tbody>
                  {result.quotes.map((quote) => (
                    <tr key={quote.id}>
                      <td className="cell-strong">{quote.name}</td>
                      <td className="right num nowrap">{number(quote.priceEx)} Ex</td>
                      <td className="right num nowrap">
                        {quote.available && quote.beforeRate !== null && quote.afterRate !== null
                          ? `${number(quote.beforeRate)} → ${number(quote.afterRate)}`
                          : '—'}
                      </td>
                      <td className="right num nowrap">
                        {quote.available && quote.deltaRate !== null
                          ? <span className={quote.deltaRate > 0 ? 'jade' : quote.deltaRate < 0 ? 'crimson' : ''}>
                              {signed(quote.deltaRate)}{quote.deltaPct === null ? '' : ` (${signed(quote.deltaPct, '%')})`}
                            </span>
                          : '—'}
                      </td>
                      <td>
                        {quote.available
                          ? <span className="tag tag-jade">동일 범위 비교</span>
                          : <span style={{ color: '#f3c995', fontSize: 12 }}>{quote.reason}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
