import { useMemo, useState } from 'react';
import { Check, Copy, RotateCcw } from 'lucide-react';
import { REGEX_OPTIONS, STARTER_REGEX_PRESETS } from '../data/regexData';
import { buildPoe2Regex, POE2_REGEX_MAX_CHARS } from '../engine/regexEngine';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';

interface RegexViewProps {
  store: AppStore;
}

export function RegexView({ store }: RegexViewProps) {
  const [mode, setMode] = useState<'waystone' | 'vendor' | 'tablet'>('waystone');
  const [clientLang, setClientLang] = useState<'ko' | 'en'>('ko');
  const [selectedIds, setSelectedIds] = useState<string[]>(STARTER_REGEX_PRESETS[0].selectedIds);
  const [minPackSize, setMinPackSize] = useState<number>(25);
  const [minRarity, setMinRarity] = useState<number>(80);
  const [minWaystoneDrop, setMinWaystoneDrop] = useState<number>(0);
  const [customInclude, setCustomInclude] = useState<string>('');
  const [customExclude, setCustomExclude] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);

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

  const handleCopy = async () => {
    if (!result.regex) return;
    await writeClipboard(result.regex);
    setCopied(true);
    store.pushToast('jade', '정규식 복사 완료', '인게임 검색창(Ctrl+F)에 바로 붙여넣으세요.');
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="view-container">
      {/* Focused Header */}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">정규식 검색 빌더</h1>
          <div className="inline-summary">
            <span>인게임 창고 · 상인 검색창(Ctrl+F) 최대 250자 제한 자동 관리</span>
          </div>
        </div>

        <div className="page-actions">
          <div className="segmented" role="tablist" aria-label="정규식 대상 선택">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'waystone'}
              className={`segmented-btn ${mode === 'waystone' ? 'active' : ''}`}
              onClick={() => setMode('waystone')}
            >
              경로석
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'vendor'}
              className={`segmented-btn ${mode === 'vendor' ? 'active' : ''}`}
              onClick={() => setMode('vendor')}
            >
              상인
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'tablet'}
              className={`segmented-btn ${mode === 'tablet' ? 'active' : ''}`}
              onClick={() => setMode('tablet')}
            >
              석판
            </button>
          </div>

          <div className="segmented" role="group" aria-label="게임 클라이언트 언어">
            <button
              type="button"
              className={`segmented-btn ${clientLang === 'ko' ? 'active' : ''}`}
              onClick={() => setClientLang('ko')}
            >
              한글 클라
            </button>
            <button
              type="button"
              className={`segmented-btn ${clientLang === 'en' ? 'active' : ''}`}
              onClick={() => setClientLang('en')}
            >
              영문 클라
            </button>
          </div>
        </div>
      </div>

      {/* Hero Output Bar */}
      <section className="panel panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong style={{ fontSize: 14 }}>검색 문자열</strong>
            <span
              className={`tag num ${
                result.overLimit
                  ? 'tag-crimson'
                  : result.charCount > 210
                    ? 'tag-gold'
                    : 'tag-jade'
              }`}
            >
              {result.charCount} / {POE2_REGEX_MAX_CHARS}자
            </span>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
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
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleCopy()}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? '복사됨' : '정규식 복사'}
            </button>
          </div>
        </div>

        <div className="regex-output-box" aria-live="polite">
          {result.regex || '아래에서 옵션을 선택하면 검색 문자열이 자동으로 완성됩니다.'}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, color: 'var(--text-muted)', fontWeight: 600 }}>프리셋</span>
          {STARTER_REGEX_PRESETS.map((p) => (
            <button key={p.id} type="button" className="btn btn-sm" onClick={() => applyPreset(p.id)}>
              {p.nameKo.split('(')[0].trim()}
            </button>
          ))}
        </div>
      </section>

      {/* Clean Balanced 2-Column Toggles */}
      <div className="two-col-split" style={{ flex: 1 }}>
        <section className="panel panel-flex">
          <div className="panel-header">
            <h2 className="panel-title">제외할 위험 옵션</h2>
            <span className="tag tag-crimson">창고에서 숨김</span>
          </div>
          <div className="panel-body" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16 }}>
            {excludeOptions.length > 0 ? (
              <div className="chip-grid">
                {excludeOptions.map((opt) => {
                  const active = selectedIds.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`toggle-chip ${active ? 'active-exclude' : ''}`}
                      onClick={() => toggleId(opt.id)}
                    >
                      <span className="toggle-chip-left">
                        <span className="toggle-box" aria-hidden="true">
                          {active && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span>{opt.labelKo}</span>
                      </span>
                      <span style={{ fontSize: 12, color: active ? '#f3a1a1' : 'var(--text-muted)' }}>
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

            <input
              className="input"
              style={{ marginTop: 'auto' }}
              placeholder="직접 제외할 키워드 입력 (쉼표 구분)"
              aria-label="직접 제외할 키워드"
              value={customExclude}
              onChange={(e) => setCustomExclude(e.target.value)}
            />
          </div>
        </section>

        <section className="panel panel-flex">
          <div className="panel-header">
            <h2 className="panel-title">포함할 핵심 옵션 · 최소 수치</h2>
            <span className="tag tag-jade">하이라이트</span>
          </div>
          <div className="panel-body" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="chip-grid">
              {includeOptions.map((opt) => {
                const active = selectedIds.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`toggle-chip ${active ? 'active-include' : ''}`}
                    onClick={() => toggleId(opt.id)}
                  >
                    <span className="toggle-chip-left">
                      <span className="toggle-box" aria-hidden="true">
                        {active && <Check size={11} strokeWidth={3} />}
                      </span>
                      <span>{opt.labelKo}</span>
                    </span>
                    <span style={{ fontSize: 12, color: active ? 'var(--jade)' : 'var(--text-muted)' }}>
                      {active ? '포함' : '끄기'}
                    </span>
                  </button>
                );
              })}
            </div>

            {mode === 'waystone' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: 'var(--text-muted)' }}>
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
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: 'var(--text-muted)' }}>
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
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: 'var(--text-muted)' }}>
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

            <input
              className="input"
              style={{ marginTop: 'auto' }}
              placeholder="직접 포함할 키워드 입력 (쉼표 구분)"
              aria-label="직접 포함할 키워드"
              value={customInclude}
              onChange={(e) => setCustomInclude(e.target.value)}
            />
          </div>
        </section>
      </div>

      <div className="panel panel-footer" style={{ marginTop: 0 }}>
        <span>인게임 검색 문법 요약</span>
        <span style={{ color: 'var(--text-muted)' }}>
          &quot;...&quot; 조건 묶기 · ! 제외 · | 또는 · 공백으로 조건 모두 포함 · 최대 250자
        </span>
      </div>
    </div>
  );
}
