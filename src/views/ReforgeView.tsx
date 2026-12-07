import { useState } from 'react';
import { ClipboardPaste, Sparkles } from 'lucide-react';
import {
  BLOODVIALS,
  BUILD_REFORGE_PRESETS,
  REFORGE_RECIPES,
  RUNE_REFERENCES,
  SAMPLE_CLIPBOARD_ITEMS,
} from '../data/reforgeData';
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
  const [subTab, setSubTab] = useState<'appraise' | 'recipes' | 'runes'>('appraise');
  const [pasteBoxOpen, setPasteBoxOpen] = useState(false);

  const handlePasteFromClipboard = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 10) {
      store.ingestClipboardItem(text);
    } else {
      setPasteBoxOpen(true);
      store.pushToast('gold', '클립보드 직접 붙여넣기', '아래 입력창에 복사한 아이템 텍스트를 붙여넣어 주세요.');
    }
  };

  const item = store.parsedItem;
  const evaluation = store.reforgeEval;

  return (
    <div className="view-container">
      {/* Clean Page Header */}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">재련 · 분열 기댓값 감정</h1>
          <div className="inline-summary">
            <span>
              기준 빌드 <strong>{store.selectedBuild.nameKo}</strong>
            </span>
            <span className="inline-dot" />
            <span>단축키 Ctrl+C 복사 시 자동 감정</span>
          </div>
        </div>

        <div className="page-actions">
          <div className="segmented" role="tablist" aria-label="재련 도구 전환">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'appraise'}
              className={`segmented-btn ${subTab === 'appraise' ? 'active' : ''}`}
              onClick={() => setSubTab('appraise')}
            >
              확률 감정
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'recipes'}
              className={`segmented-btn ${subTab === 'recipes' ? 'active' : ''}`}
              onClick={() => setSubTab('recipes')}
            >
              3:1 레시피
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'runes'}
              className={`segmented-btn ${subTab === 'runes' ? 'active' : ''}`}
              onClick={() => setSubTab('runes')}
            >
              룬 · 영혼 핵
            </button>
          </div>

          <button type="button" className="btn btn-primary" onClick={() => void handlePasteFromClipboard()}>
            <ClipboardPaste size={14} />
            클립보드 감정
          </button>
        </div>
      </div>

      {subTab === 'appraise' && item && evaluation && (
        <>
          {/* Compact Single-Line Controls */}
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
            {/* Left: Calm Parsed Item Frame */}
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

            {/* Right: Focused Reforge EV Result */}
            <section className="panel panel-flex" aria-label="재련 기댓값 판정">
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

              {/* Compact Bloodvial Row */}
              <div
                style={{
                  padding: '14px 20px',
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
                      className={`btn btn-sm ${store.selectedBloodvial === vial.id ? 'btn-primary' : ''}`}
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

      {subTab === 'recipes' && (
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">재련 작업대 3:1 업그레이드 및 각인 레시피</h2>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>투입 재료</th>
                <th>결과물</th>
                <th>활용 팁</th>
              </tr>
            </thead>
            <tbody>
              {REFORGE_RECIPES.map((rec) => (
                <tr key={rec.id}>
                  <td className="cell-strong">{rec.inputKo}</td>
                  <td style={{ color: 'var(--gold-bright)', fontWeight: 600 }}>{rec.outputKo}</td>
                  <td>{rec.noteKo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {subTab === 'runes' && (
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">핵심 룬 · 영혼 핵 빠른 참조표</h2>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>이름</th>
                <th>구분</th>
                <th>무기 효과</th>
                <th>방어구 효과</th>
              </tr>
            </thead>
            <tbody>
              {RUNE_REFERENCES.map((rune) => (
                <tr key={rune.id}>
                  <td className="cell-strong">{rune.nameKo}</td>
                  <td>
                    <span className={`tag ${rune.kind === 'soul_core' ? 'tag-gold' : 'tag-quiet'}`}>
                      {rune.kind === 'soul_core' ? '영혼 핵' : '룬'}
                    </span>
                  </td>
                  <td>{rune.weaponEffect}</td>
                  <td style={{ color: 'var(--jade)' }}>{rune.armourEffect}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
