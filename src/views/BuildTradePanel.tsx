import { openAllowedExternalUrl } from '../services/aiBridge';
import { useMemo, useState } from 'react';
import { Archive, Check, ClipboardPaste, Copy, ExternalLink, Filter, Scale } from 'lucide-react';
import { GEAR_SLOT_LABELS_KO, guessGearSlotFromItemText } from '../data/poe2ItemCatalog';
import { activeGearSet } from '../engine/activeGear';
import {
  buildVendorRegexFromBuild,
  comparePastedItemAgainstSlot,
  computeSlotStatWeights,
  type TradeWeightObjective,
} from '../engine/buildTradeEngine';
import { GEAR_SLOT_TO_POB_SLOT } from '../engine/pob2SynergyBridge';
import { readClipboard, writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import type { GearSlotId } from '../types/pob2';
import type { PobItemSwapPower } from '../types/pobPrecise';
import { ListingCollectionPanel } from '../components/ListingCollectionPanel';
import { TradeLiveRanker } from '../components/TradeLiveRanker';
import { TradeStatSearch } from '../components/TradeStatSearch';
import { buildPob2WeightedTradeQuery } from '../engine/pob2TradeWeightQuery';
import { fmtCompact, fmtSigned, pobNum } from './build/pobFormat';

interface BuildTradePanelProps {
  store: AppStore;
}

const GEAR_SLOTS: GearSlotId[] = [
  'weapon',
  'offhand',
  'helmet',
  'body_armour',
  'gloves',
  'boots',
  'amulet',
  'ring_1',
  'ring_2',
  'belt',
];

const SAMPLE_LISTING_TEXT = `Item Class: Wands
Rarity: Rare
Storm Sovereign
Attuned Wand
--------
Item Level: 83
--------
Sockets: S S
--------
+5 to Level of all Spell Skills
118% increased Spell Damage
26% increased Cast Speed
52% increased Critical Hit Chance
+44% to Critical Damage Bonus
Gain 24% of Damage as Extra Elemental Damage`;

export function BuildTradePanel({ store }: BuildTradePanelProps) {
  const [slotId, setSlotId] = useState<GearSlotId>('weapon');
  const [objective, setObjective] = useState<TradeWeightObjective>('balanced');
  const [maxExalt, setMaxExalt] = useState<number>(80);
  const [siteLang, setSiteLang] = useState<'kr' | 'global'>('kr');
  const [regexLang, setRegexLang] = useState<'ko' | 'en'>('ko');

  const [pasteDraft, setPasteDraft] = useState<string>('');
  const [compareSlotOverride, setCompareSlotOverride] = useState<'auto' | GearSlotId>('auto');
  const [pobSwapLoading, setPobSwapLoading] = useState(false);
  const [pobSwapError, setPobSwapError] = useState<string | null>(null);
  const [pobSwapResult, setPobSwapResult] = useState<PobItemSwapPower | null>(null);

  const bundle = store.pob2Bundle;
  const pob = store.pob2State;
  const report = store.pob2Report;

  const weightReport = useMemo(() => {
    if (!bundle || report?.calculation.completeDpsAvailable === false) return null;
    return computeSlotStatWeights(
      bundle.tree,
      bundle.gems,
      bundle.socketables,
      pob,
      slotId,
      objective,
      maxExalt,
      store.selectedLeague,
    );
  }, [bundle, report?.calculation.completeDpsAvailable, pob, slotId, objective, maxExalt, store.selectedLeague]);

  const comparison = useMemo(() => {
    if (!bundle || report?.calculation.completeDpsAvailable === false || !pasteDraft.trim()) return null;
    const override = compareSlotOverride === 'auto' ? undefined : compareSlotOverride;
    return comparePastedItemAgainstSlot(bundle.tree, bundle.gems, bundle.socketables, pob, pasteDraft, override);
  }, [bundle, report?.calculation.completeDpsAvailable, pob, pasteDraft, compareSlotOverride]);

  const weightedTradeQuery = useMemo(
    () =>
      buildPob2WeightedTradeQuery({
        slotId,
        league: store.selectedLeague,
        state: pob,
        report,
        preciseOutputs: store.pobPrecise.view.outputs,
        maxExaltPrice: maxExalt,
      }),
    [slotId, store.selectedLeague, pob, report, store.pobPrecise.view.outputs, maxExalt],
  );

  const buildRegex = useMemo(() => {
    if (!report) return null;
    if (!report.calculation.completeDpsAvailable && !store.pobPrecise?.view.outputs) return null;
    return buildVendorRegexFromBuild(pob, report, regexLang);
  }, [pob, report, regexLang, store.pobPrecise?.view.outputs]);

  if (!bundle || !report) return null;

  const shopLinks = (
    <>
      <div className="page-actions">
        <button type="button" className="btn btn-sm btn-primary" onClick={() => store.setActiveView('shop')}>장비 쇼핑에서 구매 계획 세우기</button>
      </div>
      <TradeStatSearch league={store.selectedLeague} />
    </>
  );

  const handlePasteFromClipboard = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 10) {
      setPasteDraft(text);
      const guessed = guessGearSlotFromItemText(text);
      setCompareSlotOverride(guessed);
      store.pushToast('gold', '매물 텍스트 불러오기 완료', `${GEAR_SLOT_LABELS_KO[guessed]} 부위로 자동 판별했습니다.`);
    } else {
      store.pushToast('gold', '직접 붙여넣기', '거래소나 인게임에서 Ctrl+C한 아이템 원문을 입력창에 붙여넣으세요.');
    }
  };

  if (!report.calculation.completeDpsAvailable) {
    const pobAvailable = Boolean(store.pobPrecise?.view.available);
    const effectiveSlot = compareSlotOverride === 'auto'
      ? (pasteDraft.trim() ? guessGearSlotFromItemText(pasteDraft) : slotId)
      : compareSlotOverride;
    const pobSlotName = (effectiveSlot === 'weapon' || effectiveSlot === 'offhand')
      ? GEAR_SLOT_TO_POB_SLOT[effectiveSlot] + ['', ' Swap', ' Set 3'][activeGearSet(pob) - 1]
      : GEAR_SLOT_TO_POB_SLOT[effectiveSlot];
    const runPobSwapCompare = async () => {
      if (!pasteDraft.trim() || !pobAvailable) return;
      setPobSwapLoading(true);
      setPobSwapError(null);
      try {
        const res = await store.pobPrecise.withBuild((call) =>
          call<PobItemSwapPower>('itemSwapPower', { raw: pasteDraft, slot: pobSlotName }),
        );
        setPobSwapResult(res);
      } catch (err) {
        setPobSwapResult(null);
        setPobSwapError(err instanceof Error ? err.message : String(err));
      } finally {
        setPobSwapLoading(false);
      }
    };

    const pobSwapDpsKey = pobSwapResult
      ? (['FullDPS', 'CombinedDPS', 'TotalDPS', 'MinionCombinedDPS'].find(
          (k) => pobNum(pobSwapResult.with, k) !== null || pobNum(pobSwapResult.base, k) !== null,
        ) ?? 'CombinedDPS')
      : 'CombinedDPS';

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {shopLinks}
        <section className="panel panel-body" aria-label="1.0 거래 검색 조건 선택" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 13 }}>업그레이드 부위 · 목표 · 예산</strong>
            <div className="segmented" role="group" aria-label="1.0 옵션 가중치 목표">
              {(
                [
                  { id: 'balanced', label: '종합' },
                  { id: 'dps', label: 'DPS 우선' },
                  { id: 'ehp', label: 'EHP 우선' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`segmented-btn ${objective === opt.id ? 'active' : ''}`}
                  style={{ padding: '3px 9px', fontSize: 12 }}
                  onClick={() => setObjective(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 8 }}>
            <label className="calc-field" style={{ minWidth: 0 }}>
              업그레이드 부위
              <select
                className="select"
                style={{ width: '100%' }}
                aria-label="가중치 계산 대상 부위"
                value={slotId}
                onChange={(e) => setSlotId(e.target.value as GearSlotId)}
              >
                {GEAR_SLOTS.map((sid) => (
                  <option key={sid} value={sid}>
                    {GEAR_SLOT_LABELS_KO[sid]}
                  </option>
                ))}
              </select>
            </label>
            <label className="calc-field" style={{ minWidth: 0 }}>
              최대 예산 (엑잘)
              <input
                type="number"
                min={0}
                step="1"
                className="input num"
                style={{ width: '100%' }}
                aria-label="거래소 최대 예산 엑잘"
                value={maxExalt}
                onChange={(e) => setMaxExalt(Math.max(0, Number(e.target.value) || 0))}
              />
            </label>
            <label className="calc-field" style={{ minWidth: 0 }}>
              공식 거래소 서버
              <select
                className="select"
                style={{ width: '100%' }}
                aria-label="거래소 사이트 선택"
                value={siteLang}
                onChange={(e) => setSiteLang(e.target.value as 'kr' | 'global')}
              >
                <option value="kr">카카오 한글 거래소</option>
                <option value="global">글로벌 영문 거래소</option>
              </select>
            </label>
          </div>
        </section>
        <TradeLiveRanker
          store={store}
          slotId={slotId}
          objective={objective}
          maxExaltPrice={maxExalt}
          realm={siteLang === 'kr' ? 'kakao' : 'global'}
        />
        {pobAvailable ? (
          <section className="panel panel-body" aria-label="PoB2 1.0 매물 비교" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div>
                <strong>PoB2 1.0 매물 정밀 비교 (네이티브 엔진)</strong>
                <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  거래소에서 복사한 아이템 원문을 붙여넣으면 내장 PoB2 1.0 엔진으로 장착 전후 DPS · EHP 변화를 바로 계산합니다.
                </p>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => void handlePasteFromClipboard()}>
                <ClipboardPaste size={13} /> 수동 클립보드 읽기
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <label className="calc-field" style={{ flex: '0 0 180px' }}>
                비교 부위
                <select
                  className="select"
                  value={compareSlotOverride}
                  aria-label="PoB2 1.0 비교 부위"
                  onChange={(e) => setCompareSlotOverride(e.target.value as 'auto' | GearSlotId)}
                >
                  <option value="auto">자동 판별</option>
                  {GEAR_SLOTS.map((sid) => (
                    <option key={sid} value={sid}>{GEAR_SLOT_LABELS_KO[sid]}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={pobSwapLoading || !pasteDraft.trim()}
                onClick={() => void runPobSwapCompare()}
              >
                <Scale size={13} /> {pobSwapLoading ? 'PoB2 계산 중…' : 'PoB2로 비교 계산'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setPasteDraft(SAMPLE_LISTING_TEXT)}
              >
                예시 마법봉 넣기
              </button>
            </div>
            <textarea
              className="textarea mono"
              rows={6}
              aria-label="PoB2 1.0 비교할 아이템 원문"
              placeholder="인게임/거래소에서 Ctrl+C한 아이템 원문을 붙여넣으세요…"
              value={pasteDraft}
              onChange={(e) => setPasteDraft(e.target.value)}
            />
            {pobSwapError && <div role="alert" style={{ color: 'var(--crimson)', fontSize: 12.5 }}>{pobSwapError}</div>}
            {pobSwapResult && (
              <div className="metric-strip">
                <div className="metric-cell">
                  <span className="kpi-label">대상 · {pobSwapResult.parsed.name || pobSlotName}</span>
                  <span className="kpi-value gold num">
                    DPS {fmtSigned(pobNum(pobSwapResult.pct, pobSwapDpsKey) ?? 0)}%
                  </span>
                  <span className="kpi-meta">
                    변화 {fmtCompact(pobNum(pobSwapResult.deltas, pobSwapDpsKey))} ({fmtCompact(pobNum(pobSwapResult.base, pobSwapDpsKey))} → {fmtCompact(pobNum(pobSwapResult.with, pobSwapDpsKey))})
                  </span>
                </div>
                <div className="metric-cell">
                  <span className="kpi-label">유효 생명력 (EHP)</span>
                  <span className="kpi-value jade num">
                    EHP {fmtSigned(pobNum(pobSwapResult.pct, 'TotalEHP') ?? 0)}%
                  </span>
                  <span className="kpi-meta">
                    변화 {fmtCompact(pobNum(pobSwapResult.deltas, 'TotalEHP'))} ({fmtCompact(pobNum(pobSwapResult.base, 'TotalEHP'))} → {fmtCompact(pobNum(pobSwapResult.with, 'TotalEHP'))})
                  </span>
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className="panel panel-body" role="status" aria-label="1.0 거래 계산 비활성">
            <strong>장비 가중치·매물 비교 비활성</strong>
            <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              전체 DPS와 1.0 장비·보조 효과가 검증되기 전에는 거래 가중치, 업그레이드 판정, 최적화 URL을 만들지 않습니다.
              붙여넣은 매물과 현재 장비는 변경되지 않습니다.
            </p>
          </section>
        )}

        {pobAvailable && (
          <section className="panel" aria-label="PoB2 가중치 공식 거래소 검색 URL 생성기">
            <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 className="panel-title">실측 가중치 → 공식 거래소 직행 검색 ({GEAR_SLOT_LABELS_KO[slotId]})</h3>
                <p className="panel-hint" style={{ margin: '4px 0 0' }}>
                  활성 빌드의 부족 저항·방어 구조·주력 스킬을 반영해 공식 가중합 쿼리를 즉시 생성합니다.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => void openAllowedExternalUrl(weightedTradeQuery.kakaoUrl)}>
                  <ExternalLink size={13} /> 카카오 공식 거래소 열기
                </button>
                <button type="button" className="btn btn-sm" onClick={() => void openAllowedExternalUrl(weightedTradeQuery.globalUrl)}>
                  <ExternalLink size={13} /> 글로벌 공식 거래소 열기
                </button>
              </div>
            </div>
            <div className="panel-body" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="tag tag-gold">최소 가중합 {weightedTradeQuery.minWeightedSum} · 최대 {weightedTradeQuery.maxExaltPrice} 엑잘</span>
              {weightedTradeQuery.weights.map((w) => (
                <span key={w.statId} className="tag">
                  {w.labelKo} ×{w.weight}
                </span>
              ))}
            </div>
          </section>
        )}

        {buildRegex && (
          <section className="panel panel-body" aria-label="빌드 맞춤 상인 검색어" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong>빌드 맞춤 상점 · 창고 검색어</strong>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${regexLang === 'ko' ? 'btn-primary' : ''}`}
                  onClick={() => setRegexLang('ko')}
                >
                  한국어
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${regexLang === 'en' ? 'btn-primary' : ''}`}
                  onClick={() => setRegexLang('en')}
                >
                  영어
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    void writeClipboard(buildRegex.regex).then((ok) => {
                      store.pushToast(ok ? 'jade' : 'crimson', ok ? '검색어 복사 완료' : '복사 실패', ok ? '인게임 상인/창고 Ctrl+F에 붙여넣으세요.' : '직접 드래그해 복사해 주세요.');
                    });
                  }}
                >
                  <Copy size={12} /> 복사
                </button>
              </div>
            </div>
            <code className="mono" style={{ fontSize: 12, padding: '6px 8px', borderRadius: 6, background: 'var(--bg-input)', wordBreak: 'break-all' }}>
              {buildRegex.regex}
            </code>
          </section>
        )}

        <ListingCollectionPanel
          key={store.selectedLeague}
          store={store}
          stagingRawText={pasteDraft}
          stagingSlotId={effectiveSlot}
          budgetEx={maxExalt}
          objective={objective}
          onStaged={() => setPasteDraft('')}
        />
      </div>
    );
  }

  if (!weightReport) return null;

  const tradeUrl = siteLang === 'kr' ? weightReport.tradeUrlKr : weightReport.tradeUrlGlobal;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {shopLinks}
      <TradeLiveRanker
        store={store}
        slotId={slotId}
        objective={objective}
        maxExaltPrice={maxExalt}
        realm={siteLang === 'kr' ? 'kakao' : 'global'}
      />
      <div className="equal-split">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <section className="panel" aria-label="부위별 옵션 DPS EHP 기여 순위 및 거래소 검색">
            <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h2 className="panel-title">부위별 옵션 기여 순위 (간이 추정) · 가중합 거래 검색</h2>
              <div className="segmented" role="group" aria-label="옵션 가중치 목표">
                {(
                  [
                    { id: 'balanced', label: '종합' },
                    { id: 'dps', label: 'DPS 우선' },
                    { id: 'ehp', label: 'EHP 우선' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`segmented-btn ${objective === opt.id ? 'active' : ''}`}
                    style={{ padding: '3px 9px', fontSize: 12 }}
                    onClick={() => setObjective(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 8 }}>
                <label className="calc-field" style={{ minWidth: 0 }}>
                  업그레이드 부위
                  <select
                    className="select"
                    style={{ width: '100%' }}
                    aria-label="가중치 계산 대상 부위"
                    value={slotId}
                    onChange={(e) => setSlotId(e.target.value as GearSlotId)}
                  >
                    {GEAR_SLOTS.map((sid) => (
                      <option key={sid} value={sid}>
                        {GEAR_SLOT_LABELS_KO[sid]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="calc-field" style={{ minWidth: 0 }}>
                  최대 예산 (엑잘)
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className="input num"
                    style={{ width: '100%' }}
                    aria-label="거래소 최대 예산 엑잘"
                    value={maxExalt}
                    onChange={(e) => setMaxExalt(Math.max(0, Number(e.target.value) || 0))}
                  />
                </label>
                <label className="calc-field" style={{ minWidth: 0 }}>
                  공식 거래소 서버
                  <select
                    className="select"
                    style={{ width: '100%' }}
                    aria-label="거래소 사이트 선택"
                    value={siteLang}
                    onChange={(e) => setSiteLang(e.target.value as 'kr' | 'global')}
                  >
                    <option value="kr">카카오 한글 거래소</option>
                    <option value="global">글로벌 영문 거래소</option>
                  </select>
                </label>
              </div>

              <div className="table-x-scroll">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>옵션 (기준 수치)</th>
                      <th className="right">DPS 변화</th>
                      <th className="right">EHP 변화</th>
                      <th className="right">가중치</th>
                    </tr>
                  </thead>
                  <tbody>
                    {weightReport.weights.slice(0, 10).map((w) => (
                      <tr key={w.id}>
                        <td>
                          <div className="cell-strong" style={{ fontSize: 12.5 }}>{w.labelKo}</div>
                        </td>
                        <td
                          className="right num nowrap"
                          style={{ color: w.dpsGainPct > 0 ? 'var(--gold-bright)' : 'var(--text-muted)', fontWeight: w.dpsGainPct > 0 ? 600 : 400 }}
                        >
                          {w.dpsGainPct > 0 ? `+${w.dpsGainPct}%` : `${w.dpsGainPct}%`}
                        </td>
                        <td
                          className="right num nowrap"
                          style={{ color: w.ehpGainPct > 0 ? 'var(--jade)' : 'var(--text-muted)', fontWeight: w.ehpGainPct > 0 ? 600 : 400 }}
                        >
                          {w.ehpGainPct > 0 ? `+${w.ehpGainPct}%` : `${w.ehpGainPct}%`}
                        </td>
                        <td className="right num nowrap">
                          <span className={`tag ${w.tradeWeight > 0 ? 'tag-gold' : 'tag-quiet'}`}>
                            {w.tradeWeight}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void openAllowedExternalUrl(tradeUrl)}
                >
                  <ExternalLink size={13} />
                  {weightReport.slotKo} 가중합 거래소 열기
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    void writeClipboard(tradeUrl);
                    store.pushToast('jade', '가중합 거래소 URL 복사 완료', `${weightReport.slotKo} 상위 6개 옵션 가중합 링크를 복사했습니다.`);
                  }}
                >
                  <Copy size={13} />
                  URL 복사
                </button>
              </div>
              <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-muted)' }}>
                GGG 약관 3.30.0 준수: 버튼 클릭 시에만 공식 거래소 검색 페이지를 브라우저로 엽니다.
              </p>
            </div>
          </section>

          {buildRegex && (
            <section className="panel" aria-label="빌드 기반 상인 및 창고 정규식 생성">
              <div className="panel-header" style={{ padding: '10px 16px' }}>
                <h2 className="panel-title">
                  <Filter size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
                  빌드 맞춤 상인 · 창고 정규식
                </h2>
                <div className="segmented" role="group" aria-label="정규식 클라이언트 언어">
                  <button
                    type="button"
                    className={`segmented-btn ${regexLang === 'ko' ? 'active' : ''}`}
                    style={{ padding: '2px 8px', fontSize: 11.5 }}
                    onClick={() => setRegexLang('ko')}
                  >
                    한글 클라
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${regexLang === 'en' ? 'active' : ''}`}
                    style={{ padding: '2px 8px', fontSize: 11.5 }}
                    onClick={() => setRegexLang('en')}
                  >
                    영문 클라
                  </button>
                </div>
              </div>
              <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {buildRegex.reasonsKo.map((r) => (
                    <span key={r} className="tag tag-quiet">{r}</span>
                  ))}
                </div>
                <div
                  className="mono"
                  style={{
                    padding: '9px 11px',
                    borderRadius: 6,
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 12.5,
                    wordBreak: 'break-all',
                    color: 'var(--gold-bright)',
                  }}
                >
                  {buildRegex.regex}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="num" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {buildRegex.charCount} / 250자
                  </span>
                  <div style={{ display: 'inline-flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        void writeClipboard(buildRegex.regex);
                        store.pushToast('jade', '빌드 정규식 복사 완료', '인게임 상인·창고 검색창에 Ctrl+V로 붙여넣으세요.');
                      }}
                    >
                      <Copy size={12} />
                      복사
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        store.saveRegexQuickslot({
                          nameKo: `${pob.buildName.slice(0, 18)} 장비 탐색`,
                          mode: 'vendor',
                          clientLang: regexLang,
                          regex: buildRegex.regex,
                        })
                      }
                    >
                      <Check size={12} />
                      정규식 퀵슬롯 저장
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>

        <section className="panel stretch-panel" aria-label="붙여넣은 매물 즉시 비교">
          <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h2 className="panel-title">
              <Scale size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              붙여넣은 매물 즉시 비교{store.pobPrecise.view.available ? ' (간이 추정)' : ''}
            </h2>
            <div style={{ display: 'inline-flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setPasteDraft(SAMPLE_LISTING_TEXT);
                  setCompareSlotOverride('weapon');
                }}
              >
                예시 매물 넣기
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void handlePasteFromClipboard()}>
                <ClipboardPaste size={13} />
                클립보드 붙여넣기
              </button>
            </div>
          </div>

          <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label className="calc-field" style={{ flex: 1 }}>
                비교할 장비 부위
                <select
                  className="select"
                  aria-label="매물 비교 대상 부위"
                  value={compareSlotOverride}
                  onChange={(e) => setCompareSlotOverride(e.target.value as 'auto' | GearSlotId)}
                >
                  <option value="auto">자동 판별 (아이템 종류 기준)</option>
                  {GEAR_SLOTS.map((sid) => (
                    <option key={sid} value={sid}>
                      {GEAR_SLOT_LABELS_KO[sid]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <textarea
              className="textarea mono"
              rows={6}
              aria-label="비교할 매물 원문 입력"
              placeholder="공식 거래소 [복사] 버튼 또는 인게임 Ctrl+C 아이템 원문을 여기에 붙여넣으면 현재 장착 장비 대비 DPS/EHP 증감을 즉시 계산합니다..."
              value={pasteDraft}
              onChange={(e) => setPasteDraft(e.target.value)}
            />

            {comparison ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 6,
                    border: `1px solid ${
                      comparison.verdict === 'upgrade'
                        ? 'var(--jade)'
                        : comparison.verdict === 'downgrade'
                          ? 'var(--crimson)'
                          : 'var(--gold-border)'
                    }`,
                    background: 'rgba(255,255,255,0.03)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                      {comparison.candidate.nameKo}{' '}
                      <span className="meta-chip">{comparison.slotKo}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      비교 기준: {comparison.currentItemNameKo}
                    </div>
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span
                      className={`tag ${
                        comparison.verdict === 'upgrade'
                          ? 'tag-jade'
                          : comparison.verdict === 'downgrade'
                            ? 'tag-crimson'
                            : 'tag-gold'
                      }`}
                    >
                      {comparison.verdictLabelKo}
                    </span>
                    <span className="num" style={{ fontWeight: 700, color: comparison.dpsDeltaPct >= 0 ? 'var(--gold-bright)' : '#f39595' }}>
                      DPS {comparison.dpsDeltaPct >= 0 ? '+' : ''}{comparison.dpsDeltaPct}%
                    </span>
                    <span className="num" style={{ fontWeight: 700, color: comparison.ehpDeltaPct >= 0 ? 'var(--jade)' : '#f39595' }}>
                      EHP {comparison.ehpDeltaPct >= 0 ? '+' : ''}{comparison.ehpDeltaPct}%
                    </span>
                  </div>
                </div>

                <div className="table-x-scroll">
                  <table className="data-table compact">
                    <thead>
                      <tr>
                        <th>지표</th>
                        <th className="right">현재 장착</th>
                        <th className="right">교체 후</th>
                        <th className="right">변화량</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.rows.map((r) => (
                        <tr key={r.key}>
                          <td>{r.labelKo}</td>
                          <td className="right num">{r.before.toLocaleString()}{r.unit}</td>
                          <td className="right num cell-strong">{r.after.toLocaleString()}{r.unit}</td>
                          <td
                            className="right num nowrap"
                            style={{
                              color:
                                r.delta > 0 ? 'var(--jade)' : r.delta < 0 ? '#f39595' : 'var(--text-muted)',
                              fontWeight: r.delta !== 0 ? 600 : 400,
                            }}
                          >
                            {r.delta > 0 ? '+' : ''}{r.delta.toLocaleString()}{r.unit}
                            {r.deltaPct !== null && r.delta !== 0 ? ` (${r.deltaPct > 0 ? '+' : ''}${r.deltaPct}%)` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      store.updatePob2GearSlot(comparison.slotId, comparison.candidate);
                      store.pushToast(
                        'jade',
                        `매물 즉시 장착 · ${comparison.candidate.nameKo}`,
                        `${comparison.slotKo} 부위를 교체했습니다.`,
                      );
                    }}
                  >
                    <Check size={13} />
                    {comparison.slotKo} 부위에 즉시 장착
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => store.addPob2StashItem(comparison.slotId, comparison.candidate, '거래 매물 비교')}
                  >
                    <Archive size={13} />
                    장비 보관함에 저장
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.6 }}>
                거래소 매물이나 인게임 아이템 텍스트를 붙여넣으면<br />
                장착 전후 DPS, EHP, 생명력, 에너지 보호막, 저항, 최대 피격 차이를 즉시 계산합니다.
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="panel" aria-label="PoB2 가중치 공식 거래소 검색 URL 생성기">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 className="panel-title">실측 가중치 → 공식 거래소 직행 검색 ({GEAR_SLOT_LABELS_KO[slotId]})</h3>
            <p className="panel-hint" style={{ margin: '4px 0 0' }}>
              활성 빌드의 부족 저항·방어 구조·주력 스킬을 반영해 공식 가중합 검색 링크를 즉시 생성합니다.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void openAllowedExternalUrl(weightedTradeQuery.kakaoUrl)}>
              <ExternalLink size={13} /> 카카오 공식 거래소 열기
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void openAllowedExternalUrl(weightedTradeQuery.globalUrl)}>
              <ExternalLink size={13} /> 글로벌 공식 거래소 열기
            </button>
          </div>
        </div>
        <div className="panel-body" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="tag tag-gold">최소 가중합 {weightedTradeQuery.minWeightedSum} · 최대 {weightedTradeQuery.maxExaltPrice} 엑잘</span>
          {weightedTradeQuery.weights.map((w) => (
            <span key={w.statId} className="tag">
              {w.labelKo} ×{w.weight}
            </span>
          ))}
        </div>
      </section>

      <ListingCollectionPanel
        key={store.selectedLeague}
        store={store}
        stagingRawText={pasteDraft}
        stagingSlotId={comparison?.slotId ?? null}
        budgetEx={maxExalt}
        objective={objective}
        onStaged={() => setPasteDraft('')}
      />
    </div>
  );
}
