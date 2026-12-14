import { useMemo, useState } from 'react';
import { BookmarkPlus, Check, Copy, RotateCcw, Share2, Trash2 } from 'lucide-react';
import { REGEX_OPTIONS, STARTER_REGEX_PRESETS } from '../data/regexData';
import { buildPoe2Regex, POE2_REGEX_MAX_CHARS } from '../engine/regexEngine';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { OfficialLaunchFilterPanel } from '../components/OfficialLaunchFilterPanel';

interface RegexViewProps {
  store: AppStore;
}

export function RegexView({ store }: RegexViewProps) {
  const [mode, setMode] = useState<'waystone' | 'vendor' | 'tablet' | 'relic'>('waystone');
  const [clientLang, setClientLang] = useState<'ko' | 'en'>('ko');
  const [selectedIds, setSelectedIds] = useState<string[]>(STARTER_REGEX_PRESETS[0].selectedIds);
  const [minPackSize, setMinPackSize] = useState<number>(25);
  const [minRarity, setMinRarity] = useState<number>(80);
  const [minWaystoneDrop, setMinWaystoneDrop] = useState<number>(0);
  const [customInclude, setCustomInclude] = useState<string>('');
  const [customExclude, setCustomExclude] = useState<string>('');
  const [slotNameDraft, setSlotNameDraft] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const result = useMemo(
    () =>
      buildPoe2Regex({
        mode,
        clientLang,
        selectedIds,
        minPackSize,
        minRarity,
        minWaystoneDrop,
        customInclude,
        customExclude,
      }),
    [mode, clientLang, selectedIds, minPackSize, minRarity, minWaystoneDrop, customInclude, customExclude],
  );

  const modeOptions = useMemo(() => REGEX_OPTIONS.filter((o) => o.mode === mode), [mode]);
  const excludeOptions = modeOptions.filter((o) => o.kind === 'exclude').slice(0, 8);
  const includeOptions = modeOptions.filter((o) => o.kind === 'include');

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const applyPreset = (presetId: string) => {
    const preset = STARTER_REGEX_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setMode(preset.mode);
    setSelectedIds(preset.selectedIds);
    setMinPackSize(preset.minPackSize);
    setMinRarity(preset.minRarity);
    setMinWaystoneDrop(preset.minWaystoneDrop);
    setCustomInclude(preset.customInclude);
    setCustomExclude(preset.customExclude);
  };

  const copyString = async (text: string, id: string) => {
    if (!text) return;
    await writeClipboard(text);
    setCopiedId(id);
    store.pushToast('jade', '정규식 복사 완료', '인게임 창고 · 상인 검색창(Ctrl+F)에 바로 붙여넣으세요.');
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
  };

  const handleSaveSlot = () => {
    if (!result.regex) return;
    const title = slotNameDraft.trim() || `${mode === 'waystone' ? '경로석' : mode === 'vendor' ? '상인' : mode === 'tablet' ? '석판' : '유물'} 커스텀 (${result.charCount}자)`;
    store.saveRegexQuickslot({
      nameKo: title, mode, clientLang, regex: result.regex, selectedIds,
      minPackSize, minRarity, minWaystoneDrop, customInclude, customExclude,
    });
    setSlotNameDraft('');
  };

  return (
    <div className="view-container">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">한글 · 영문 정규식 퀵슬롯 빌더</h1>
          <div className="inline-summary">
            <span>무제한 개인 슬롯 저장</span>
            <span className="inline-dot" />
            <span>50자 안전권고 · 250자 상한선 자동 검증</span>
          </div>
        </div>

        <div className="page-actions" style={{ display: 'inline-flex', gap: 8 }}>
          <button
            type="button"
            className="btn"
            disabled={!result.regex || result.overLimit || result.omittedTokens.length > 0}
            onClick={() =>
              void store.createPublicShortLink(
                'regex',
                slotNameDraft.trim() || `${mode === 'waystone' ? '경로석' : mode === 'vendor' ? '상인' : mode === 'tablet' ? '석판' : '유물'} 정규식 (${clientLang === 'ko' ? '한글' : '영문'})`,
                `${result.charCount}자 · ${clientLang === 'ko' ? '카카오 한글 클라' : '글로벌 영문 클라'}`,
                { mode, clientLang, regex: result.regex, selectedIds, minPackSize, minRarity, minWaystoneDrop, customInclude, customExclude },
              )
            }
          >
            <Share2 size={14} />
            짧은 링크 공유
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!result.regex || result.overLimit || result.omittedTokens.length > 0}
            onClick={() => void copyString(result.regex, 'main')}
          >
            {copiedId === 'main' ? <Check size={14} /> : <Copy size={14} />}
            {copiedId === 'main' ? '복사됨' : '정규식 복사'}
          </button>
        </div>
      </div>

      <nav className="page-tabbar" aria-label="정규식 대상 선택">
        <div className="underline-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'waystone'}
            className={`underline-tab ${mode === 'waystone' ? 'active' : ''}`}
            onClick={() => setMode('waystone')}
          >
            경로석
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'vendor'}
            className={`underline-tab ${mode === 'vendor' ? 'active' : ''}`}
            onClick={() => setMode('vendor')}
          >
            상인
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'tablet'}
            className={`underline-tab ${mode === 'tablet' ? 'active' : ''}`}
            onClick={() => setMode('tablet')}
          >
            석판
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'relic'}
            className={`underline-tab ${mode === 'relic' ? 'active' : ''}`}
            onClick={() => setMode('relic')}
          >
            유물
          </button>
        </div>
      </nav>

      <section className="panel panel-body" style={{ padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong style={{ fontSize: 14 }}>생성된 검색 문자열</strong>
            <span
              className={`tag num ${
                result.overLimit
                  ? 'tag-crimson'
                  : result.charCount > 50
                    ? 'tag-gold'
                    : 'tag-jade'
              }`}
            >
              {result.charCount} / {POE2_REGEX_MAX_CHARS}자
            </span>
            {result.charCount > 50 && !result.overLimit && (
              <span className="panel-hint">50자 초과 · 일부 구형 필터창에선 축약 권장</span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div className="segmented" role="group" aria-label="게임 클라이언트 언어">
              <button
                type="button"
                className={`segmented-btn ${clientLang === 'ko' ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: 12.5 }}
                onClick={() => setClientLang('ko')}
              >
                한글 클라
              </button>
              <button
                type="button"
                className={`segmented-btn ${clientLang === 'en' ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: 12.5 }}
                onClick={() => setClientLang('en')}
              >
                영문 클라
              </button>
            </div>
            <span className="telemetry-divider" />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSelectedIds([]);
                setMinPackSize(0);
                setMinRarity(0);
                setMinWaystoneDrop(0);
                setCustomInclude('');
                setCustomExclude('');
              }}
            >
              <RotateCcw size={13} />
              초기화
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                result.regex && !result.overLimit &&
                void store.publishSharedItem(
                  'regex',
                  slotNameDraft.trim() || `${clientLang === 'ko' ? '한글' : '영문'} ${mode} 정규식 (${result.charCount}자)`,
                  result.regex,
                  {
                    nameKo: slotNameDraft.trim() || '파티 공유 정규식', mode, clientLang, regex: result.regex,
                    selectedIds, minPackSize, minRarity, minWaystoneDrop, customInclude, customExclude,
                  },
                )
              }
            >
              <Share2 size={13} />
              파티 공유
            </button>
          </div>
        </div>

        <div className="regex-output-box" style={{ minHeight: 36, padding: '7px 12px' }} aria-live="polite">
          {result.regex || '아래에서 옵션을 선택하면 검색 문자열이 자동으로 완성됩니다.'}
        </div>
        {result.overLimit && (
          <div className="sub-card" style={{ padding: 10 }} role="alert">
            <strong>{result.charCount}자라서 {result.splitProposal.length}개 검색으로 나눠야 합니다.</strong>
            <p className="panel-hint">조건을 버리지 않았습니다. 각 조각을 사용자가 직접 복사하세요.</p>
            <div style={{ display: 'grid', gap: 6 }}>
              {result.splitProposal.map((chunk, index) => (
                <button key={`${index}-${chunk}`} type="button" className="btn btn-sm" onClick={() => void copyString(chunk, `split-${index}`)}>
                  <Copy size={12} /> {index + 1}번 조각 복사 · {chunk.length}자
                </button>
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span className="panel-hint">기본 프리셋</span>
            {STARTER_REGEX_PRESETS.map((p) => (
              <button key={p.id} type="button" className="btn btn-sm" onClick={() => applyPreset(p.id)}>
                {p.nameKo.split('(')[0].trim()}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', maxWidth: '100%' }}>
            <label htmlFor="regex-slot-name" style={{ fontSize: 12.5, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
              퀵슬롯명
            </label>
            <input
              id="regex-slot-name"
              className="input"
              style={{ width: 165, maxWidth: '100%', height: 30, padding: '0 10px', fontSize: 12.5 }}
              placeholder="예: T15 안전 파밍"
              value={slotNameDraft}
              onChange={(e) => setSlotNameDraft(e.target.value)}
            />
            <button type="button" className="btn btn-sm" onClick={handleSaveSlot}>
              <BookmarkPlus size={13} />
              슬롯 저장
            </button>
          </div>
        </div>
      </section>

      <div className="equal-split">
        <section className="panel stretch-panel">
          <div className="panel-header" style={{ padding: '9px 16px' }}>
            <h2 className="panel-title">제외할 위험 옵션</h2>
            <span className="tag tag-crimson">창고에서 숨김</span>
          </div>
          <div className="panel-body panel-grow" style={{ padding: '10px 16px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 9 }}>
            {excludeOptions.length > 0 ? (
              <div className="chip-grid" style={{ gap: 6 }}>
                {excludeOptions.map((opt) => {
                  const active = selectedIds.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`toggle-chip ${active ? 'active-exclude' : ''}`}
                      style={{ padding: '7px 11px' }}
                      onClick={() => toggleId(opt.id)}
                    >
                      <span className="toggle-chip-left">
                        <span className="toggle-box" aria-hidden="true">
                          {active && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span>{opt.labelKo}</span>
                      </span>
                      <span style={{ fontSize: 12.5, color: active ? '#f39595' : 'var(--text-secondary)', fontWeight: active ? 600 : 500 }}>
                        {active ? '제외' : '허용'}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                직접 제외할 키워드를 입력해 불필요한 아이템을 숨길 수 있습니다.
              </div>
            )}

            <label className="calc-field">
              직접 제외 키워드 (쉼표 구분)
              <input
                className="input"
                placeholder="예: 감전 지대, 저주"
                value={customExclude}
                onChange={(e) => setCustomExclude(e.target.value)}
              />
            </label>
          </div>
        </section>

        <section className="panel stretch-panel">
          <div className="panel-header" style={{ padding: '9px 16px' }}>
            <h2 className="panel-title">포함할 핵심 옵션 · 최소 수치</h2>
            <span className="tag tag-jade">하이라이트</span>
          </div>
          <div className="panel-body panel-grow" style={{ padding: '10px 16px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 9 }}>
            <div className="chip-grid" style={{ gap: 6 }}>
              {includeOptions.map((opt) => {
                const active = selectedIds.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`toggle-chip ${active ? 'active-include' : ''}`}
                    style={{ padding: '7px 11px' }}
                    onClick={() => toggleId(opt.id)}
                  >
                    <span className="toggle-chip-left">
                      <span className="toggle-box" aria-hidden="true">
                        {active && <Check size={11} strokeWidth={3} />}
                      </span>
                      <span>{opt.labelKo}</span>
                    </span>
                    <span style={{ fontSize: 12.5, color: active ? 'var(--jade)' : 'var(--text-secondary)' }}>
                      {active ? '포함' : '끄기'}
                    </span>
                  </button>
                );
              })}
            </div>

            {mode === 'waystone' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
                <label className="calc-field">
                  최소 무리 규모 (%)
                  <input
                    type="number"
                    min={0}
                    max={200}
                    className="input num"
                    value={minPackSize}
                    onChange={(e) => setMinPackSize(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="calc-field">
                  최소 희귀도 (%)
                  <input
                    type="number"
                    min={0}
                    max={400}
                    className="input num"
                    value={minRarity}
                    onChange={(e) => setMinRarity(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="calc-field">
                  경로석 드랍 (%)
                  <input
                    type="number"
                    min={0}
                    max={500}
                    className="input num"
                    value={minWaystoneDrop}
                    onChange={(e) => setMinWaystoneDrop(Number(e.target.value) || 0)}
                  />
                </label>
              </div>
            )}

            <label className="calc-field">
              직접 포함 키워드 (쉼표 구분)
              <input
                className="input"
                placeholder="예: 정복자, 골드"
                value={customInclude}
                onChange={(e) => setCustomInclude(e.target.value)}
              />
            </label>
          </div>
        </section>
      </div>

      <OfficialLaunchFilterPanel
        onCopy={async (condition, label) => {
          const copied = await writeClipboard(condition);
          store.pushToast(
            copied ? 'jade' : 'crimson',
            copied ? '필터 조건 복사 완료' : '필터 조건 복사 실패',
            copied
              ? `${label} · Show/Hide 블록 안에 붙여넣으세요.`
              : '클립보드 권한을 확인한 뒤 다시 시도하세요.',
          );
          return copied;
        }}
      />

      <section className="panel" aria-label="저장된 개인 정규식 퀵슬롯">
        <div className="panel-header" style={{ padding: '9px 16px' }}>
          <h2 className="panel-title">내 저장 퀵슬롯</h2>
          <span className="panel-hint num">{store.savedRegexSlots.length}개 · 1클릭 복사</span>
        </div>
        <div className="table-x-scroll">
          <table className="data-table compact">
            <thead>
              <tr>
                <th style={{ padding: '6px 16px' }}>슬롯 이름</th>
                <th style={{ padding: '6px 16px' }}>문자열</th>
                <th className="right" style={{ padding: '6px 16px' }}>복사 · 삭제</th>
              </tr>
            </thead>
            <tbody>
              {store.savedRegexSlots.map((slot) => (
                <tr key={slot.id}>
                  <td className="cell-strong nowrap" style={{ padding: '6px 16px' }}>{slot.nameKo}</td>
                  <td className="regex-col-cell" style={{ padding: '6px 16px', fontSize: 13, color: '#e6dcc8', fontWeight: 500 }} title={slot.regex}>
                    {slot.regex}
                  </td>
                  <td className="right nowrap" style={{ padding: '6px 16px' }}>
                    <div style={{ display: 'inline-flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void copyString(slot.regex, slot.id)}
                      >
                        {copiedId === slot.id ? <Check size={12} /> : <Copy size={12} />}
                        {copiedId === slot.id ? '복사됨' : '복사'}
                      </button>
                      {slot.selectedIds && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setMode(slot.mode);
                            setClientLang(slot.clientLang);
                            setSelectedIds(slot.selectedIds ?? []);
                            setMinPackSize(slot.minPackSize ?? 0);
                            setMinRarity(slot.minRarity ?? 0);
                            setMinWaystoneDrop(slot.minWaystoneDrop ?? 0);
                            setCustomInclude(slot.customInclude ?? '');
                            setCustomExclude(slot.customExclude ?? '');
                          }}
                        >
                          불러오기
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        aria-label={`${slot.nameKo} 삭제`}
                        onClick={() => store.deleteRegexQuickslot(slot.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
