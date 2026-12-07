import { useState } from 'react';
import { ClipboardPaste, ExternalLink, RefreshCw, Sparkles, TrendingUp } from 'lucide-react';
import {
  BLOODVIALS,
  BUILD_REFORGE_PRESETS,
  REFORGE_RECIPES,
  RUNE_REFERENCES,
  SAMPLE_CLIPBOARD_ITEMS,
} from '../data/reforgeData';
import { KR_EN_MOD_BRIDGE } from '../data/squadData';
import { readClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';

interface ReforgeViewProps {
  store: AppStore;
}

const VERDICT_COPY = {
  GO: {
    badge: '재련 추천',
    desc: '목표 핵심 옵션 적중 기대값이 높습니다.',
  },
  RISKY: {
    badge: '도박 주의',
    desc: '피의 약병으로 태그를 좁히면 성공률이 크게 올라갑니다.',
  },
  SKIP: {
    badge: '재련 비추천',
    desc: '기대값이 낮거나 재련 불가 상태입니다.',
  },
} as const;

export function ReforgeView({ store }: ReforgeViewProps) {
  const [subTab, setSubTab] = useState<'appraise' | 'market' | 'bridge'>('appraise');
  const [pasteBoxOpen, setPasteBoxOpen] = useState(false);
  const [exaltInput, setExaltInput] = useState<number>(112);

  // GGG 3.30.0 Compliant: Manual 1-click single-shot clipboard read
  const handlePasteFromClipboard = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 10) {
      store.ingestClipboardItem(text);
    } else {
      setPasteBoxOpen(true);
      store.pushToast('gold', '수동 클립보드 붙여넣기', '아래 입력창에 Ctrl+C로 복사한 아이템 원문을 붙여넣어 주세요.');
    }
  };

  const item = store.parsedItem;
  const evaluation = store.reforgeEval;
  const divineRate = store.marketRates.items.find((i) => i.id === 'divine')?.priceEx ?? 112;

  const openKoreanTradeForItem = () => {
    const url = `https://poe.game.daum.net/trade2/search/poe2/${encodeURIComponent('Conquerors of Wraeclast')}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const renderSparkline = (values: number[], positive: boolean) => {
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = Math.max(max - min, 0.1);
    const pts = values
      .map((v, i) => {
        const x = Math.round((i / Math.max(values.length - 1, 1)) * 74) + 3;
        const y = Math.round(20 - ((v - min) / span) * 16) + 2;
        return `${x},${y}`;
      })
      .join(' ');
    return (
      <svg width="80" height="24" viewBox="0 0 80 24" aria-hidden="true">
        <polyline
          fill="none"
          stroke={positive ? '#47c994' : '#e06666'}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={pts}
        />
      </svg>
    );
  };

  return (
    <div className="view-container">
      {/* Focused Header */}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {subTab === 'appraise'
              ? '감정 · 1.0 재련 기댓값'
              : subTab === 'market'
                ? '화폐 · 1.0 재료 실시간 시세'
                : '한-영 옵션 브릿지 · 3:1 도감'}
          </h1>
          <div className="inline-summary">
            <span>
              기준 빌드 <strong>{store.selectedBuild.nameKo}</strong>
            </span>
            <span className="inline-dot" />
            <span>약관 3.30.0 준수 · 수동 1클릭 감정</span>
          </div>
        </div>

        <div className="page-actions">
          <div className="segmented" role="tablist" aria-label="감정 및 시세 도구 전환">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'appraise'}
              className={`segmented-btn ${subTab === 'appraise' ? 'active' : ''}`}
              onClick={() => setSubTab('appraise')}
            >
              감정 · 재련
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'market'}
              className={`segmented-btn ${subTab === 'market' ? 'active' : ''}`}
              onClick={() => setSubTab('market')}
            >
              화폐 · 재료 시세
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'bridge'}
              className={`segmented-btn ${subTab === 'bridge' ? 'active' : ''}`}
              onClick={() => setSubTab('bridge')}
            >
              한-영 사전 · 도감
            </button>
          </div>

          {subTab === 'market' ? (
            <button type="button" className="btn btn-primary" onClick={() => void store.refreshMarketRates()}>
              <RefreshCw size={14} />
              시세 갱신
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => void handlePasteFromClipboard()}>
              <ClipboardPaste size={14} />
              클립보드 감정
            </button>
          )}
        </div>
      </div>

      {/* Sub-tab 1: Appraisal & 1.0 Reforge EV */}
      {subTab === 'appraise' && item && evaluation && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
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
                defaultValue=""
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
            {/* Left: Uniform 1px Gold Frame Item Inspector */}
            <section className="item-frame" aria-label="아이템 옵션 선택">
              <div className="item-frame-header">
                <div>
                  <h2 className="item-title">{item.name}</h2>
                  <div className="item-base">{item.baseType}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="tag tag-gold num">{item.itemLevel}레벨</span>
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

              <div className="mod-list">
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
                            <span className="tag tag-quiet">고정</span>
                          </span>
                        )}
                        {mod.kind === 'fractured' && (
                          <span className="mod-badge-slot">
                            <span className="tag tag-gold">분열</span>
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
                                <span className="tag tag-crimson">교체 대상</span>
                              ) : mod.isCoreForBuild ? (
                                <span className="tag tag-gold">핵심</span>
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
                  {evaluation.materialNameKo} · 아이템당 1회 영구 분열
                </span>
              </div>
            </section>

            {/* Right: Reforge EV Result */}
            <section className="panel" aria-label="재련 기댓값 판정">
              <div className={`verdict-banner ${evaluation.verdict}`}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      className={`tag ${
                        evaluation.verdict === 'GO'
                          ? 'tag-jade'
                          : evaluation.verdict === 'RISKY'
                            ? 'tag-gold'
                            : 'tag-crimson'
                      }`}
                    >
                      <Sparkles size={12} />
                      {VERDICT_COPY[evaluation.verdict].badge}
                    </span>
                    <span className="tag tag-quiet">{evaluation.materialNameKo}</span>
                  </div>
                  <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
                    {evaluation.eligible
                      ? VERDICT_COPY[evaluation.verdict].desc
                      : evaluation.ineligibleReasonKo}
                  </p>
                </div>

                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div className={`verdict-score ${evaluation.verdict}`}>
                    {evaluation.hitProbability.toFixed(1)}%
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    유효 분열 확률
                  </div>
                </div>
              </div>

              {/* Bloodvial Selector — translucent gold chip active state (never solid CTA fill!) */}
              <div
                style={{
                  padding: '13px 18px',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div className="inline-summary" style={{ fontSize: 12.5 }}>
                  <span>
                    최상급 <strong className="num gold">{evaluation.highValueProbability.toFixed(1)}%</strong>
                  </span>
                  <span className="inline-dot" />
                  <span>
                    기대 시도 <strong className="num">{evaluation.expectedAttempts > 0 ? `${evaluation.expectedAttempts}회` : '-'}</strong>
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

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {BLOODVIALS.map((vial) => (
                    <button
                      key={vial.id}
                      type="button"
                      className={`btn btn-sm ${store.selectedBloodvial === vial.id ? 'btn-chip-active' : ''}`}
                      onClick={() => store.setSelectedBloodvial(vial.id)}
                      title={vial.focusKo}
                    >
                      {vial.id === 'none' ? '약병 미사용' : vial.nameKo.replace('의 피의 약병', ' 약병')}
                    </button>
                  ))}
                </div>
              </div>

              <table className="data-table">
                <thead>
                  <tr>
                    <th>후보 분열 옵션</th>
                    <th>판정</th>
                    <th className="right">확률</th>
                  </tr>
                </thead>
                <tbody>
                  {evaluation.candidates.slice(0, 6).map((cand) => (
                    <tr key={cand.mod.id}>
                      <td className={cand.isDesired ? 'cell-strong' : ''}>{cand.mod.labelKo}</td>
                      <td className="nowrap">
                        {cand.isHighValue ? (
                          <span className="tag tag-gold">최상급</span>
                        ) : cand.isDesired ? (
                          <span className="tag tag-jade">유효타</span>
                        ) : (
                          <span className="tag tag-quiet">일반</span>
                        )}
                      </td>
                      <td className="right nowrap">
                        <div className="prob-bar-wrap">
                          <div className="prob-bar">
                            <div
                              className={`progress-fill ${cand.isHighValue ? '' : cand.isDesired ? 'jade' : 'neutral'}`}
                              style={{ width: `${Math.min(100, cand.probability * 2.2)}%` }}
                            />
                          </div>
                          <span className="num" style={{ width: 46, textAlign: 'right' }}>
                            {cand.probability.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}

      {/* Sub-tab 2: Live Public Currency & 1.0 Material Market Tracker */}
      {subTab === 'market' && (
        <div className="two-col-split">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <TrendingUp size={15} style={{ color: 'var(--gold)' }} />
                핵심 화폐 · 1.0 정복자 크래프팅 재료 시세
              </h2>
              <span className="panel-hint">{store.marketRates.source}</span>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>품목</th>
                  <th className="right">현재가 (엑잘)</th>
                  <th className="right">24시간 변동</th>
                  <th className="right">추이</th>
                </tr>
              </thead>
              <tbody>
                {store.marketRates.items.map((row) => (
                  <tr key={row.id}>
                    <td className="cell-strong">{row.nameKo}</td>
                    <td className="right num cell-strong nowrap">{row.priceEx} 엑잘</td>
                    <td
                      className="right num nowrap"
                      style={{ color: row.change24h >= 0 ? 'var(--jade)' : '#f39595', fontWeight: 600 }}
                    >
                      {row.change24h >= 0 ? `+${row.change24h}%` : `${row.change24h}%`}
                    </td>
                    <td className="right">{renderSparkline(row.trend, row.change24h >= 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">빠른 화폐 환산 계산기</h2>
              <span className="panel-hint">1 디바인 = {divineRate} 엑잘 기준</span>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <label className="calc-field">
                엑잘티드 오브 수량 입력
                <input
                  type="number"
                  className="input num"
                  value={exaltInput}
                  onChange={(e) => setExaltInput(Number(e.target.value) || 0)}
                />
              </label>
              <div className="metric-strip" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <div className="metric-cell">
                  <span className="kpi-label">신성한 오브 환산</span>
                  <span className="kpi-value gold">{(exaltInput / Math.max(1, divineRate)).toFixed(2)} 디바인</span>
                </div>
                <div className="metric-cell">
                  <span className="kpi-label">진홍빛 철 구매 가능</span>
                  <span className="kpi-value jade">{Math.floor(exaltInput / 34)} 개</span>
                </div>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                mini 개인 서버가 공개 화폐거래소 API(poe2scout · poe.ninja)를 10분 단위로 1회만 캐싱해 10명의 파티원이 안전하게 공유합니다.
              </p>
            </div>
          </section>
        </div>
      )}

      {/* Sub-tab 3: KR-EN Mod Bridge + 3:1 Recipes & Runes */}
      {subTab === 'bridge' && (
        <div className="two-col-split">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">한-영 핵심 옵션 매핑 브릿지</h2>
              <span className="panel-hint">해외 가이드 · 거래소 필터 대응</span>
            </div>
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>한글 클라이언트 표기</th>
                  <th>영문 원본 표기</th>
                </tr>
              </thead>
              <tbody>
                {KR_EN_MOD_BRIDGE.map((m) => (
                  <tr key={m.tradeStatId}>
                    <td className="cell-strong">{m.kr}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{m.en}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">재련 3:1 레시피 & 핵심 룬 · 영혼 핵</h2>
            </div>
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
                {RUNE_REFERENCES.slice(0, 5).map((r) => (
                  <tr key={r.id}>
                    <td className="cell-strong">{r.nameKo}</td>
                    <td>무기: {r.weaponEffect} / 방어구: {r.armourEffect}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
