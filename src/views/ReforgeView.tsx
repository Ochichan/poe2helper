import { useState } from 'react';
import { BookOpen, ClipboardPaste, Flame, Hammer, Sparkles } from 'lucide-react';
import {
  BLOODVIALS,
  BUILD_REFORGE_PRESETS,
  FORGEMARK_MATERIALS,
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
    desc: '목표 핵심 옵션 적중 기대값이 높습니다. 각인 재련 투자를 권장합니다.',
  },
  RISKY: {
    badge: '도박 주의',
    desc: '유효 옵션 풀이 혼재되어 있습니다. 피의 약병으로 태그를 좁힌 뒤 시도하세요.',
  },
  SKIP: {
    badge: '재련 비추천',
    desc: '기대값이 낮거나 재련 불가 상태입니다. 다른 베이스에 재료를 아끼세요.',
  },
} as const;

export function ReforgeView({ store }: ReforgeViewProps) {
  const [subTab, setSubTab] = useState<'appraise' | 'reference'>('appraise');
  const [pasteBoxOpen, setPasteBoxOpen] = useState(false);

  const handlePasteFromClipboard = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 10) {
      store.ingestClipboardItem(text);
    } else {
      setPasteBoxOpen(true);
      store.pushToast('gold', '클립보드 직접 붙여넣기', '아래 입력창에 인게임 Ctrl+C 텍스트를 Ctrl+V로 붙여넣어 주세요.');
    }
  };

  const item = store.parsedItem;
  const evaluation = store.reforgeEval;

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">1.0 재련 · 분열 기댓값 감정기</h1>
          <p className="page-subtitle">
            아이템을 Ctrl+C로 복사하면 부위별 각인 재료와 원치 않는 옵션을 지웠을 때의 유효 분열 확률을 즉시 계산합니다.
          </p>
        </div>

        <div className="page-actions">
          <div className="segmented" role="tablist" aria-label="재련 화면 전환">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'appraise'}
              className={`segmented-btn ${subTab === 'appraise' ? 'active' : ''}`}
              onClick={() => setSubTab('appraise')}
            >
              재련 기댓값 감정
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'reference'}
              className={`segmented-btn ${subTab === 'reference' ? 'active' : ''}`}
              onClick={() => setSubTab('reference')}
            >
              3:1 레시피 · 룬 도감
            </button>
          </div>

          <button type="button" className="btn btn-primary" onClick={() => void handlePasteFromClipboard()}>
            <ClipboardPaste size={14} />
            클립보드 감정
          </button>
        </div>
      </div>

      {subTab === 'appraise' ? (
        <>
          {/* Build Preset & Sample Selector Bar */}
          <div
            className="panel"
            style={{
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 12.5, color: 'var(--text-muted)', fontWeight: 600 }}>기준 빌드</span>
              <select
                className="select"
                aria-label="기준 빌드 프리셋"
                value={store.selectedBuildId}
                onChange={(e) => store.setSelectedBuildId(e.target.value)}
              >
                {BUILD_REFORGE_PRESETS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.nameKo} ({b.classTag})
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>샘플 불러오기</span>
              {SAMPLE_CLIPBOARD_ITEMS.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => store.ingestClipboardItem(sample.text)}
                >
                  {sample.labelKo.split('(')[0].trim()}
                </button>
              ))}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setPasteBoxOpen((v) => !v)}
              >
                원문 편집
              </button>
            </div>
          </div>

          {pasteBoxOpen && (
            <div className="panel panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                  인게임 Ctrl+C 아이템 원문 (한글·영문 클라이언트 모두 자동 인식)
                </span>
                <button type="button" className="btn btn-sm" onClick={() => setPasteBoxOpen(false)}>
                  접기
                </button>
              </div>
              <textarea
                className="textarea mono"
                rows={6}
                value={store.activeItemText}
                onChange={(e) => store.setActiveItemText(e.target.value)}
              />
            </div>
          )}

          {item && evaluation && (
            <div className="reforge-split">
              {/* Left Pane: Parsed PoE 2 Item Inspector */}
              <section className="item-frame" aria-label="아이템 옵션 분석기">
                <div className="item-frame-header">
                  <div>
                    <h2 className="item-title">{item.name}</h2>
                    <div className="item-base">
                      {item.baseType} · {item.itemClass}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <span className="tag tag-gold mono">아이템 레벨 {item.itemLevel}</span>
                    {item.corrupted && <span className="tag tag-crimson">타락</span>}
                    {item.hasFractured && <span className="tag tag-gold">분열 완료</span>}
                  </div>
                </div>

                <div className="item-stats-bar">
                  <span>
                    접두 <strong className="mono">{item.prefixCount} / 3</strong>
                  </span>
                  <span>
                    접미 <strong className="mono">{item.suffixCount} / 3</strong>
                  </span>
                  {item.quality > 0 && (
                    <span>
                      퀄리티 <strong className="mono">+{item.quality}%</strong>
                    </span>
                  )}
                  {item.totalDps && (
                    <span>
                      예상 DPS <strong className="mono" style={{ color: 'var(--gold-bright)' }}>{item.totalDps}</strong>
                    </span>
                  )}
                  {item.sockets > 0 && (
                    <span>
                      홈 <strong className="mono">{item.sockets}칸</strong>
                    </span>
                  )}
                </div>

                <div
                  style={{
                    padding: '9px 16px',
                    borderBottom: '1px solid var(--border-subtle)',
                    fontSize: 12,
                    color: 'var(--text-muted)',
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>지울 원치 않는 옵션을 클릭해 각인 대상으로 지정하세요</span>
                  <span style={{ color: '#eb7a7a', fontWeight: 600 }}>취소선 = 교체 대상</span>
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
                        <span className="mod-badges">
                          {mod.kind === 'implicit' && <span className="tag tag-steel">고정</span>}
                          {mod.kind === 'fractured' && <span className="tag tag-gold">분열</span>}
                          {mod.kind === 'explicit' && (
                            <>
                              <span className="tag">
                                {mod.slot === 'prefix' ? '접두' : mod.slot === 'suffix' ? '접미' : '기타'}
                              </span>
                              {mod.tier !== null && (
                                <span className={`tag mono ${mod.tier <= 2 ? 'tag-jade' : ''}`}>
                                  {mod.tier}티어
                                </span>
                              )}
                              {mod.isCoreForBuild && !isMarked && <span className="tag tag-gold">핵심</span>}
                              {isMarked && <span className="tag tag-crimson">각인 대상</span>}
                            </>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Right Pane: Reforge & Bloodvial EV Workbench */}
              <section className="panel" aria-label="재련 확률 계산 결과">
                {/* Verdict Hero */}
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
                      <span className="tag">{evaluation.materialNameKo} 필요</span>
                    </div>
                    <p style={{ margin: '8px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      {evaluation.eligible
                        ? VERDICT_COPY[evaluation.verdict].desc
                        : evaluation.ineligibleReasonKo}
                    </p>
                  </div>

                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div className={`verdict-score ${evaluation.verdict}`}>
                      {evaluation.hitProbability.toFixed(1)}%
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                      유효 분열 적중 확률
                    </div>
                  </div>
                </div>

                {/* Secondary EV Metrics + Bloodvial Selector */}
                <div
                  style={{
                    padding: '14px 16px',
                    borderBottom: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                    <div>
                      <div className="kpi-label">최상급 잭팟 확률</div>
                      <div className="mono" style={{ fontSize: 16, fontWeight: 600, color: 'var(--gold-bright)' }}>
                        {evaluation.highValueProbability.toFixed(1)}%
                      </div>
                    </div>
                    <div>
                      <div className="kpi-label">기대 시도 횟수</div>
                      <div className="mono" style={{ fontSize: 16, fontWeight: 600 }}>
                        {evaluation.expectedAttempts > 0 ? `${evaluation.expectedAttempts}회` : '-'}
                      </div>
                    </div>
                    <div>
                      <div className="kpi-label">생성 가능 슬롯</div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>
                        {evaluation.targetSlot === 'prefix'
                          ? '접두어 고정 (접미 3꽉)'
                          : evaluation.targetSlot === 'suffix'
                            ? '접미어 고정 (접두 3꽉)'
                            : '접두 · 접미 모두 가능'}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
                      <Flame size={12} style={{ verticalAlign: '-2px', marginRight: 5, color: 'var(--crimson)' }} />
                      피의 약병 (모드 풀 태그 압축)
                    </span>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {BLOODVIALS.map((vial) => (
                        <button
                          key={vial.id}
                          type="button"
                          className={`btn btn-sm ${store.selectedBloodvial === vial.id ? 'btn-primary' : ''}`}
                          onClick={() => store.setSelectedBloodvial(vial.id)}
                          title={vial.focusKo}
                        >
                          {vial.nameKo}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Candidate Mod Pool Table */}
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>후보 분열 옵션</th>
                      <th>슬롯</th>
                      <th>빌드 판정</th>
                      <th className="right">출현 확률</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evaluation.candidates.slice(0, 8).map((cand) => (
                      <tr key={cand.mod.id}>
                        <td className={cand.isDesired ? 'cell-strong' : ''}>{cand.mod.labelKo}</td>
                        <td>{cand.mod.slot === 'prefix' ? '접두' : '접미'}</td>
                        <td>
                          {cand.isHighValue ? (
                            <span className="tag tag-gold">최상급</span>
                          ) : cand.isDesired ? (
                            <span className="tag tag-jade">유효타</span>
                          ) : (
                            <span className="tag">일반</span>
                          )}
                        </td>
                        <td className="right">
                          <div className="prob-bar-wrap">
                            <div className="prob-bar">
                              <div
                                className={`progress-fill ${cand.isHighValue ? '' : cand.isDesired ? 'jade' : 'crimson'}`}
                                style={{ width: `${Math.min(100, cand.probability * 2.2)}%` }}
                              />
                            </div>
                            <span className="mono" style={{ width: 44, textAlign: 'right' }}>
                              {cand.probability.toFixed(1)}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {evaluation.candidates.length === 0 && (
                      <tr>
                        <td colSpan={4} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
                          계산 가능한 후보 옵션 풀이 없습니다.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </section>
            </div>
          )}
        </>
      ) : (
        /* Sub-Tab 2: 3:1 Reforge Recipes & Rune / Soul Core Quick Reference */
        <div className="two-col-split">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Hammer size={15} style={{ color: 'var(--gold)' }} />
                재련 작업대 3:1 레시피 및 각인 재료표
              </h2>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>투입 재료</th>
                  <th>결과물</th>
                  <th>실전 활용 팁</th>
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
            <div
              style={{
                padding: '12px 16px',
                borderTop: '1px solid var(--border-subtle)',
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 10,
                fontSize: 12,
              }}
            >
              {Object.entries(FORGEMARK_MATERIALS).map(([key, mat]) => (
                <div key={key}>
                  <strong style={{ color: mat.accent }}>{mat.nameKo}</strong>
                  <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>{mat.sourceKo}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <BookOpen size={15} style={{ color: 'var(--steel)' }} />
                핵심 룬 · 영혼 핵 빠른 참조표
              </h2>
              <span className="tag">장비 교체 시 저항/스탯 보충</span>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>이름</th>
                  <th>무기 장착</th>
                  <th>방어구 장착</th>
                </tr>
              </thead>
              <tbody>
                {RUNE_REFERENCES.map((rune) => (
                  <tr key={rune.id}>
                    <td className="cell-strong">
                      {rune.nameKo}
                      <span
                        className={`tag ${rune.kind === 'soul_core' ? 'tag-gold' : ''}`}
                        style={{ marginLeft: 6 }}
                      >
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
        </div>
      )}
    </div>
  );
}
