import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, BookmarkPlus, Check, CircleHelp, Copy, Filter, RotateCcw, Search, Share2, Sparkles, Trash2 } from 'lucide-react';
import { REGEX_CATALOG_META, REGEX_OPTIONS, STARTER_REGEX_PRESETS, type RegexMode } from '../data/regexData';
import { buildPoe2Regex, formatImportedCustomToken, POE2_REGEX_MAX_CHARS } from '../engine/regexEngine';
import { compressOptionTokens, importExternalRegex, splitTopLevelPipes } from '../engine/regexCompressor';
import { adviseRegexForBuild, type BuildRegexAdvice } from '../engine/buildRegexAdvisor';
import { currentResults } from '../engine/calculationEvidence';
import { writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { NumericInput } from '../components/NumericInput';
import { OfficialLaunchFilterPanel } from '../components/OfficialLaunchFilterPanel';
import { hasPendingFilterImport, IMPORTED_FILTER_EVENT } from '../components/UniversalImportModal';
import {
  consumeRequestedRegexWorkspace,
  REGEX_WORKSPACE_EVENT,
  requestOnboardingHelp,
  type RegexWorkspace,
} from '../components/onboardingGuides';

interface RegexViewProps {
  store: AppStore;
}

const MODE_LABELS: Record<RegexMode, string> = {
  waystone: '경로석',
  vendor: '상인',
  tablet: '석판',
  relic: '유물',
  stash: '보관함',
};

const MODE_ORDER: RegexMode[] = ['waystone', 'vendor', 'tablet', 'relic', 'stash'];

export function RegexView({ store }: RegexViewProps) {
  const [workspaceTab, setWorkspaceTab] = useState<RegexWorkspace>(() => {
    if (hasPendingFilterImport()) return 'filter';
    return consumeRequestedRegexWorkspace() ?? 'search';
  });
  const [mode, setMode] = useState<RegexMode>('waystone');
  const [clientLang, setClientLang] = useState<'ko' | 'en'>('ko');
  const [compact, setCompact] = useState<boolean>(false);
  const [optionFilter, setOptionFilter] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<string[]>(STARTER_REGEX_PRESETS[0].selectedIds);
  const [minPackSize, setMinPackSize] = useState<number>(25);
  const [minRarity, setMinRarity] = useState<number>(80);
  const [minWaystoneDrop, setMinWaystoneDrop] = useState<number>(0);
  const [customInclude, setCustomInclude] = useState<string>('');
  const [customExclude, setCustomExclude] = useState<string>('');
  const [slotNameDraft, setSlotNameDraft] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [externalDraft, setExternalDraft] = useState<string>('');
  const [importNote, setImportNote] = useState<string>('');
  const [buildAdvice, setBuildAdvice] = useState<BuildRegexAdvice | null>(null);
  const [testSample, setTestSample] = useState<string>('');

  useEffect(() => {
    const onImportedFilter = () => setWorkspaceTab('filter');
    const onRequestedWorkspace = (event: Event) => {
      const requested = (event as CustomEvent<{ workspace?: RegexWorkspace }>).detail?.workspace;
      if (requested === 'filter' || requested === 'search') {
        consumeRequestedRegexWorkspace();
        setWorkspaceTab(requested);
      }
    };
    window.addEventListener(IMPORTED_FILTER_EVENT, onImportedFilter);
    window.addEventListener(REGEX_WORKSPACE_EVENT, onRequestedWorkspace);
    return () => {
      window.removeEventListener(IMPORTED_FILTER_EVENT, onImportedFilter);
      window.removeEventListener(REGEX_WORKSPACE_EVENT, onRequestedWorkspace);
    };
  }, []);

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
        compact,
      }),
    [mode, clientLang, selectedIds, minPackSize, minRarity, minWaystoneDrop, customInclude, customExclude, compact],
  );

  const modeOptions = useMemo(() => {
    const q = optionFilter.trim().toLowerCase();
    return REGEX_OPTIONS.filter(
      (o) =>
        o.mode === mode &&
        (!q ||
          o.labelKo.toLowerCase().includes(q) ||
          o.labelEn.toLowerCase().includes(q) ||
          (o.tokenKo ?? '').toLowerCase().includes(q) ||
          o.token.toLowerCase().includes(q)),
    );
  }, [mode, optionFilter]);

  const excludeOptions = modeOptions.filter((o) => o.kind === 'exclude');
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
    setBuildAdvice(null);
  };

  const handleApplyBuildAdvice = () => {
    if (!store.pob2State) return;
    const advice = adviseRegexForBuild({
      mode,
      state: store.pob2State,
      report: store.pob2Report,
      preciseOutputs: currentResults(store.pobPrecise?.view),
    });
    setSelectedIds(advice.recommendedIds);
    setBuildAdvice(advice);
  };

  const isSingleBlockBlocked =
    !result.regex || result.overLimit || Boolean(result.truncated) || result.omittedTokens.length > 0;

  const activeTokenLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    const modeOpts = REGEX_OPTIONS.filter((o) => o.mode === mode);
    for (const o of modeOpts) {
      map.set(o.token.toLowerCase(), o.labelKo);
      if (o.tokenKo) map.set(o.tokenKo.toLowerCase(), o.labelKo);
    }
    if (compact) {
      const selectedOpts = modeOpts.filter((o) => selectedIds.includes(o.id));
      const compressed = compressOptionTokens(mode, selectedOpts, clientLang);
      for (const o of selectedOpts) {
        const tok = compressed.get(o.id);
        if (tok) map.set(tok.toLowerCase(), o.labelKo);
      }
    }
    return map;
  }, [mode, selectedIds, clientLang, compact]);

  const handleImportExternal = (flipLanguage = false) => {
    const trimmed = externalDraft.trim();
    if (!trimmed) return;
    if (/^https?:\/\/\S+$/i.test(trimmed) || /^(?:www\.)?poe2\.re\/\S*$/i.test(trimmed)) {
      const warning =
        '웹 주소(URL)가 아니라 poe2.re 등에서 복사한 검색어 문자열(예: !"temporal chains|chilled ground")을 붙여넣어 주세요.';
      setImportNote(warning);
      store.pushToast('gold', 'URL 대신 검색어 문자열을 붙여넣어 주세요', warning);
      return;
    }
    const parsed = importExternalRegex(trimmed, mode);
    setSelectedIds(parsed.matchedOptionIds);
    setMinPackSize(parsed.minPackSize > 0 ? parsed.minPackSize : 0);
    setMinRarity(parsed.minRarity > 0 ? parsed.minRarity : 0);
    setMinWaystoneDrop(parsed.minWaystoneDrop > 0 ? parsed.minWaystoneDrop : 0);
    setCustomInclude(parsed.unmatchedIncludes.map(formatImportedCustomToken).filter(Boolean).join(', '));
    setCustomExclude(parsed.unmatchedExcludes.map(formatImportedCustomToken).filter(Boolean).join(', '));
    const targetLang = flipLanguage ? (parsed.detectedLang === 'en' ? 'ko' : 'en') : parsed.detectedLang;
    setClientLang(targetLang);
    setImportNote(
      `${flipLanguage ? (parsed.detectedLang === 'en' ? '영문 → 한글 변환' : '한글 → 영문 변환') : `${parsed.detectedLang === 'en' ? '영문' : '한글'} 그대로`} 인식 완료 · 옵션 ${parsed.matchedOptionIds.length}개`,
    );
  };

  const liveTestMatch = useMemo(() => {
    const sample = testSample.trim();
    if (!sample || !result.regex) return null;
    try {
      const blocks = [...result.regex.matchAll(/(!?)"([^"]+)"|(\S+)/g)].map((m) => {
        const leadingBang = m[1] === '!';
        const inner = (m[2] ?? m[3] ?? '').trim();
        const isNeg = leadingBang || inner.startsWith('!');
        const expr = inner.replace(/^!+/, '').trim();
        return { isNeg, expr };
      });
      for (const { isNeg, expr } of blocks) {
        if (!expr) continue;
        const re = new RegExp(expr, 'i');
        const hit = re.test(sample);
        const parts = splitTopLevelPipes(expr);
        const resolveLabel = (part: string) => activeTokenLabelMap.get(part.toLowerCase()) ?? part;
        const partLabels = parts.map(resolveLabel);
        const matchedPart = isNeg
          ? parts.find((p) => {
              try { return new RegExp(p, 'i').test(sample); } catch { return false; }
            })
          : undefined;
        const matchedLabel = matchedPart ? resolveLabel(matchedPart) : null;
        const thresholdLabel =
          /^무리 규모\.\*|k siz\.\*/i.test(expr)
            ? `무리 규모 최소치 (${minPackSize}%+)`
            : /^희귀도\.\*|rar\.\*/i.test(expr)
              ? `아이템 희귀도 최소치 (${minRarity}%+)`
              : /^경로석\.\*|ne d\.\*/i.test(expr)
                ? `경로석 드랍 최소치 (${minWaystoneDrop}%+)`
                : null;
        const label = thresholdLabel ?? matchedLabel ?? partLabels.slice(0, 3).join(' · ');
        if (isNeg && hit) return { matched: false, reason: `제외 조건(${label})에 걸려 숨겨집니다.` };
        if (!isNeg && !hit) return { matched: false, reason: `포함 조건(${label})이 문구에 없습니다.` };
      }
      return { matched: true, reason: '인게임 검색창에서 이 아이템이 강조 표시됩니다!' };
    } catch {
      return {
        matched: false,
        reason: '직접 입력한 키워드에 유효하지 않은 정규식 기호가 포함되어 있습니다. 괄호·대괄호 등 특수문자를 확인해 주세요.',
      };
    }
  }, [activeTokenLabelMap, result.regex, testSample, minPackSize, minRarity, minWaystoneDrop]);

  const copyString = async (text: string, id: string) => {
    if (!text) return;
    const ok = await writeClipboard(text);
    if (!ok) {
      store.pushToast('crimson', '검색어 복사 실패', '브라우저 클립보드 권한을 확인하거나 위 검색어를 직접 선택해 복사하세요.');
      return;
    }
    setCopiedId(id);
    store.pushToast('jade', '검색어 복사 완료', '인게임 창고 · 상인 검색창(Ctrl+F)에 그대로 붙여넣으세요.');
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
  };

  const modeSelectedIds = useMemo(
    () => selectedIds.filter((id) => REGEX_OPTIONS.some((o) => o.id === id && o.mode === mode)),
    [selectedIds, mode],
  );
  const exportedPackSize = mode === 'waystone' ? minPackSize : 0;
  const exportedRarity = mode === 'waystone' ? minRarity : 0;
  const exportedWaystoneDrop = mode === 'waystone' ? minWaystoneDrop : 0;

  const handleSaveSlot = () => {
    if (isSingleBlockBlocked) return;
    const title = slotNameDraft.trim() || `${MODE_LABELS[mode]} 커스텀 (${result.charCount}자)`;
    store.saveRegexQuickslot({
      nameKo: title,
      mode,
      clientLang,
      regex: result.regex,
      selectedIds: modeSelectedIds,
      minPackSize: exportedPackSize,
      minRarity: exportedRarity,
      minWaystoneDrop: exportedWaystoneDrop,
      customInclude,
      customExclude,
    });
    setSlotNameDraft('');
  };

  return (
    <div className="view-container">
      {store.activePublicShare?.kind === 'regex' && (
        <section
          className="panel panel-body"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            borderColor: 'var(--gold-border)',
            background: 'rgba(212, 168, 83, 0.08)',
          }}
        >
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', minWidth: 0, overflowWrap: 'anywhere' }}>
            <span className="tag tag-gold" style={{ marginRight: 8 }}>공유 링크 열람 중</span>
            <strong style={{ color: 'var(--text-primary)' }}>{store.activePublicShare.title}</strong>
            {' · '}
            {store.activePublicShare.authorName} · 조회 {store.activePublicShare.views}회
          </div>
          <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
            {typeof store.activePublicShare.payload?.regex === 'string' && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => void copyString(String(store.activePublicShare?.payload?.regex ?? ''), 'public-share')}
              >
                {copiedId === 'public-share' ? <Check size={12} /> : <Copy size={12} />}
                {copiedId === 'public-share' ? '복사됨' : '검색어 복사'}
              </button>
            )}
            <button type="button" className="btn btn-sm btn-ghost" onClick={store.dismissPublicShare}>
              닫기
            </button>
          </div>
        </section>
      )}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {workspaceTab === 'filter' ? '아이템 필터 만들기 · 설치' : '상점 · 창고 자동 검색어'}
          </h1>
          <div className="inline-summary">
            {workspaceTab === 'filter' ? (
              <span>5단계 추천 프리셋 · 내 빌드 핵심 장비 보호 · 게임 폴더 원클릭 설치</span>
            ) : (
              <>
                <span>PoE 2 1.0 공식 옵션 <strong className="num">{REGEX_CATALOG_META.totalCount}종</strong></span>
                <span className="inline-dot" />
                <span>인게임 검색창(Ctrl+F) 250자 자동 압축 · 한↔영 변환</span>
              </>
            )}
          </div>
        </div>

        <div className="page-actions" style={{ display: 'inline-flex', gap: 8 }}>
          {workspaceTab === 'search' && (
            <>
              <button
                type="button"
                className="btn"
                disabled={isSingleBlockBlocked}
                title={result.overLimit || result.truncated ? '250자 제한으로 일부 조건이 생략되어 아래 분할 조각을 사용해야 합니다.' : undefined}
                onClick={() =>
                  void store.createPublicShortLink(
                    'regex',
                    slotNameDraft.trim() || `${MODE_LABELS[mode]} 검색어 (${clientLang === 'ko' ? '한글' : '영문'})`,
                    `${result.charCount}자 · ${clientLang === 'ko' ? '카카오 한글 클라' : '글로벌 영문 클라'}`,
                    {
                      mode,
                      clientLang,
                      regex: result.regex,
                      selectedIds: modeSelectedIds,
                      minPackSize: exportedPackSize,
                      minRarity: exportedRarity,
                      minWaystoneDrop: exportedWaystoneDrop,
                      customInclude,
                      customExclude,
                    },
                  )
                }
              >
                <Share2 size={14} />
                링크 공유
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={isSingleBlockBlocked}
                title={result.overLimit || result.truncated ? '250자 제한으로 일부 조건이 생략되었습니다. 아래 분할 조각으로 복사하세요.' : undefined}
                onClick={() => void copyString(result.regex, 'main')}
              >
                {copiedId === 'main' ? <Check size={14} /> : <Copy size={14} />}
                {copiedId === 'main' ? '복사됨' : '검색어 복사'}
              </button>
            </>
          )}
        </div>
      </div>

      <nav className="page-tabbar" aria-label="필터 및 검색어 전환">
        <div className="underline-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'search'}
            className={`underline-tab ${workspaceTab === 'search' ? 'active' : ''}`}
            onClick={() => setWorkspaceTab('search')}
          >
            <Search size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            상점 · 창고 검색어
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'filter'}
            className={`underline-tab ${workspaceTab === 'filter' ? 'active' : ''}`}
            onClick={() => setWorkspaceTab('filter')}
          >
            <Filter size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
            아이템 필터 만들기 (.filter)
          </button>
        </div>
      </nav>

      <section className={`regex-purpose-guide is-${workspaceTab}`} aria-label="현재 도구의 용도">
        <div>
          {workspaceTab === 'filter' ? <Filter size={17} aria-hidden="true" /> : <Search size={17} aria-hidden="true" />}
          <span>
            <strong>{workspaceTab === 'filter' ? '바닥 아이템 표시를 바꾸는 파일' : '지금 연 상점 · 창고에서 찾는 한 줄'}</strong>
            <small>
              {workspaceTab === 'filter'
                ? '.filter를 설치한 뒤 게임 설정에서 직접 선택합니다. 창고 검색창에는 붙여넣지 않습니다.'
                : '복사한 검색어를 게임의 Ctrl+F 검색창에 직접 붙여넣습니다. 바닥 아이템 표시는 바뀌지 않습니다.'}
            </small>
          </span>
        </div>
        <div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => requestOnboardingHelp(workspaceTab)}
          >
            <CircleHelp size={13} /> 처음부터 따라 하기
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setWorkspaceTab(workspaceTab === 'filter' ? 'search' : 'filter')}
          >
            {workspaceTab === 'filter' ? <Search size={13} /> : <Filter size={13} />}
            {workspaceTab === 'filter' ? '창고 검색어로 전환' : '바닥 필터로 전환'}
          </button>
        </div>
      </section>

      {workspaceTab === 'filter' ? (
        <OfficialLaunchFilterPanel
          store={store}
          onCopy={async (condition, label) => {
            const copied = await writeClipboard(condition);
            store.pushToast(
              copied ? 'jade' : 'crimson',
              copied ? '필터 조건 복사 완료' : '필터 조건 복사 실패',
              copied
                ? `${label} · 필터 규칙 조건으로 붙여넣으세요.`
                : '클립보드 권한을 확인한 뒤 다시 시도하세요.',
            );
            return copied;
          }}
        />
      ) : (
        <>

      <nav className="page-tabbar" aria-label="상점 · 창고 검색어 대상 선택">
        <div className="underline-tabs" role="tablist">
          {MODE_ORDER.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              className={`underline-tab ${mode === m ? 'active' : ''}`}
              onClick={() => {
                if (mode !== m) {
                  setMode(m);
                  setCustomInclude('');
                  setCustomExclude('');
                  setBuildAdvice(null);
                }
              }}
            >
              {MODE_LABELS[m]} <span className="panel-hint num" style={{ marginLeft: 4 }}>({REGEX_CATALOG_META.countsByMode[m]})</span>
            </button>
          ))}
        </div>
      </nav>

      <section className="panel panel-body" style={{ padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>생성된 검색 문자열</strong>
            <span
              className={`tag num ${
                result.overLimit || result.truncated
                  ? 'tag-crimson'
                  : result.charCount > 200
                    ? 'tag-gold'
                    : 'tag-jade'
              }`}
            >
              {result.charCount} / {POE2_REGEX_MAX_CHARS}자
            </span>
            {result.truncated && (
              <span className="tag tag-crimson">일부 생략 · 분할 복사 필요</span>
            )}
            {compact && (result.savedChars ?? 0) > 0 && (
              <span className="tag tag-jade">압축 -{result.savedChars}자</span>
            )}
            <label className="panel-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} />
              250자 최소 압축
            </label>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
            <button type="button" className="btn btn-sm" onClick={handleApplyBuildAdvice}>
              <Sparkles size={13} /> 내 빌드 맞춤 선택
            </button>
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
                setBuildAdvice(null);
              }}
            >
              <RotateCcw size={13} />
              초기화
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={isSingleBlockBlocked}
              title={result.overLimit || result.truncated ? '250자 제한으로 일부 조건이 생략되어 단일 공유할 수 없습니다.' : undefined}
              onClick={() =>
                !isSingleBlockBlocked &&
                void store.publishSharedItem(
                  'regex',
                  slotNameDraft.trim() || `${clientLang === 'ko' ? '한글' : '영문'} ${MODE_LABELS[mode]} 검색어 (${result.charCount}자)`,
                  result.regex,
                  {
                    nameKo: slotNameDraft.trim() || '파티 공유 검색어',
                    mode,
                    clientLang,
                    regex: result.regex,
                    selectedIds: modeSelectedIds,
                    minPackSize: exportedPackSize,
                    minRarity: exportedRarity,
                    minWaystoneDrop: exportedWaystoneDrop,
                    customInclude,
                    customExclude,
                  },
                )
              }
            >
              <Share2 size={13} />
              파티 공유
            </button>
          </div>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          게임에서 창고 · 상인 검색창(<code>Ctrl+F</code>)을 열고 아래 검색어를 복사해 그대로 붙여넣으세요.
        </div>
        <div className="regex-output-box" style={{ minHeight: 36, padding: '7px 12px' }} aria-live="polite">
          {result.regex || '아래에서 원하는 옵션을 클릭하면 인게임 검색창(Ctrl+F)에 붙여넣을 검색어가 완성됩니다.'}
        </div>

        <details className="sub-card" open={store.displayPrefs?.uiMode === 'expert'} style={{ padding: '6px 10px' }}>
          <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--text-secondary)' }}>
            검색어 작동 미리 테스트해 보기 (선택)
          </summary>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap', marginTop: 8 }}>
            <textarea
              rows={3}
              className="input"
              style={{ flex: '1 1 260px', minWidth: 0, maxWidth: '100%', fontSize: 12.5, resize: 'vertical', lineHeight: 1.45 }}
              aria-label="검색어 작동 테스트 입력"
              placeholder="인게임 경로석/아이템 문구를 그대로 붙여넣어 강조 여부를 바로 확인해 보세요 (줄바꿈 유지)"
              value={testSample}
              onChange={(e) => setTestSample(e.target.value)}
            />
            {liveTestMatch && (
              <span className={`tag ${liveTestMatch.matched ? 'tag-jade' : 'tag-crimson'}`}>
                {liveTestMatch.matched ? '✅ 강조됨' : '❌ 숨겨짐'} · {liveTestMatch.reason}
              </span>
            )}
          </div>
        </details>

        {buildAdvice && (
          <div className="sub-card" style={{ padding: '8px 12px', fontSize: 12.5 }}>
            <strong>{buildAdvice.summaryKo}</strong>
            <ul style={{ margin: '5px 0 0', paddingLeft: 18 }}>
              {buildAdvice.reasons.slice(0, 6).map((r) => (
                <li key={r.optionId} className="panel-hint">{r.reasonKo}</li>
              ))}
            </ul>
          </div>
        )}

        {(result.overLimit || result.truncated) && (
          <div className="sub-card" style={{ padding: 10 }} role="alert">
            <strong>
              {result.overLimit
                ? `${result.charCount}자라서 ${result.splitProposal.length}개 검색으로 나눠야 합니다.`
                : `250자 제한으로 일부 조건이 축약되었습니다. 누락 없이 쓰려면 아래 ${result.splitProposal.length}개 조각으로 나눠 복사하세요.`}
            </strong>
            <p className="panel-hint">조건을 버리지 않은 분할안입니다. 각 조각을 사용자가 직접 복사하세요.</p>
            <div style={{ display: 'grid', gap: 6 }}>
              {result.splitProposal.map((chunk, index) => (
                <button key={`${index}-${chunk}`} type="button" className="btn btn-sm" onClick={() => void copyString(chunk, `split-${index}`)}>
                  <Copy size={12} /> {index + 1}번 조각 복사 · {chunk.length}자
                </button>
              ))}
            </div>
          </div>
        )}

        <details className="sub-card">
          <summary style={{ cursor: 'pointer', padding: '4px 0', fontSize: 12.5 }}>
            <ArrowLeftRight size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            외부 검색어 붙여넣기 · 한↔영 변환
          </summary>
          <div style={{ paddingTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              className="input mono"
              style={{ flex: '1 1 280px', minWidth: 0, maxWidth: '100%', fontSize: 12 }}
              value={externalDraft}
              onChange={(e) => setExternalDraft(e.target.value)}
              placeholder='외부 사이트에서 복사한 검색어 문자열 (URL 말고 !"..." 형태)'
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={!externalDraft.trim()}
              title={!externalDraft.trim() ? '먼저 외부 검색어를 붙여넣어 주세요.' : undefined}
              onClick={() => handleImportExternal(false)}
            >
              그대로 불러오기
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!externalDraft.trim()}
              title={!externalDraft.trim() ? '먼저 외부 검색어를 붙여넣어 주세요.' : undefined}
              onClick={() => handleImportExternal(true)}
            >
              한↔영 번역해 불러오기
            </button>
            {importNote && <span role="status" className="panel-hint">{importNote}</span>}
          </div>
        </details>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span className="panel-hint">추천 프리셋</span>
            {STARTER_REGEX_PRESETS.filter((p) => p.mode === mode).length > 0 ? (
              STARTER_REGEX_PRESETS.filter((p) => p.mode === mode).map((p) => (
                <button key={p.id} type="button" className="btn btn-sm" onClick={() => applyPreset(p.id)}>
                  {p.nameKo.split('(')[0].trim()}
                </button>
              ))
            ) : (
              <span className="panel-hint" style={{ fontSize: 12 }}>
                아래 옵션을 직접 선택해 원하는 검색어를 만들어 보세요.
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', maxWidth: '100%' }}>
            <label htmlFor="regex-slot-name" style={{ fontSize: 12.5, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
              저장 이름
            </label>
            <input
              id="regex-slot-name"
              className="input"
              style={{ width: 165, maxWidth: '100%', height: 30, padding: '0 10px', fontSize: 12.5 }}
              placeholder="예: T15 안전 파밍"
              value={slotNameDraft}
              onChange={(e) => setSlotNameDraft(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={isSingleBlockBlocked}
              title={
                !result.regex
                  ? '옵션을 1개 이상 선택해 검색어를 먼저 만들어 주세요.'
                  : result.overLimit || result.truncated
                    ? '250자 제한으로 일부 조건이 생략되어 단일 슬롯으로 저장할 수 없습니다. 조건을 줄이거나 분할 조각을 사용하세요.'
                    : undefined
              }
              onClick={handleSaveSlot}
            >
              <BookmarkPlus size={13} />
              슬롯 저장
            </button>
          </div>
        </div>
      </section>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ position: 'relative', flex: '1 1 240px', minWidth: 0, maxWidth: 420 }}>
          <span className="sr-only">옵션 검색</span>
          <Search size={14} aria-hidden="true" style={{ position: 'absolute', left: 10, top: 9, color: 'var(--text-muted)' }} />
          <input
            className="input"
            style={{ width: '100%', paddingLeft: 31 }}
            value={optionFilter}
            onChange={(e) => setOptionFilter(e.target.value)}
            placeholder={`${MODE_LABELS[mode]} 옵션 검색 (한글 · 영문)`}
          />
        </label>
        <span className="panel-hint">표시 중 {modeOptions.length}개 · 선택 {modeSelectedIds.length}개</span>
      </div>

      <div className="equal-split">
        <section className="panel stretch-panel">
          <div className="panel-header" style={{ padding: '9px 16px' }}>
            <h2 className="panel-title">제외할 위험 옵션 ({excludeOptions.length})</h2>
            <span className="tag tag-crimson">창고에서 숨김</span>
          </div>
          <div className="panel-body panel-grow" style={{ padding: '10px 16px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 9 }}>
            {excludeOptions.length > 0 ? (
              <div className="chip-grid" style={{ gap: 6, maxHeight: 340, overflowY: 'auto' }}>
                {excludeOptions.map((opt) => {
                  const active = selectedIds.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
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
            <h2 className="panel-title">포함할 핵심 옵션 · 최소 수치 ({includeOptions.length})</h2>
            <span className="tag tag-jade">하이라이트</span>
          </div>
          <div className="panel-body panel-grow" style={{ padding: '10px 16px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 9 }}>
            <div className="chip-grid" style={{ gap: 6, maxHeight: 340, overflowY: 'auto' }}>
              {includeOptions.map((opt) => {
                const active = selectedIds.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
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
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 110px), 1fr))', gap: 10 }}>
                <label className="calc-field">
                  최소 무리 규모 (%)
                  <NumericInput
                    integer
                    min={0}
                    max={200}
                    emptyFallback={0}
                    className="input num"
                    value={minPackSize}
                    onChangeValue={setMinPackSize}
                  />
                </label>
                <label className="calc-field">
                  최소 희귀도 (%)
                  <NumericInput
                    integer
                    min={0}
                    max={400}
                    emptyFallback={0}
                    className="input num"
                    value={minRarity}
                    onChangeValue={setMinRarity}
                  />
                </label>
                <label className="calc-field">
                  경로석 드랍 (%)
                  <NumericInput
                    integer
                    min={0}
                    max={500}
                    emptyFallback={0}
                    className="input num"
                    value={minWaystoneDrop}
                    onChangeValue={setMinWaystoneDrop}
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

      <section className="panel" aria-label="저장된 개인 검색어 목록">
        <div className="panel-header" style={{ padding: '9px 16px' }}>
          <h2 className="panel-title">내 저장 검색어</h2>
          <span className="panel-hint num">{store.savedRegexSlots.length}개 · 1클릭 복사</span>
        </div>
        {store.savedRegexSlots.length === 0 ? (
          <div className="empty-state-box">
            <strong>저장된 검색어가 아직 없습니다.</strong>
            <span>위에서 옵션을 골라 이름을 입력하고 저장하면 언제든 1클릭으로 복사할 수 있습니다.</span>
          </div>
        ) : (
        <div className="table-x-scroll">
          <table className="data-table compact">
            <thead>
              <tr>
                <th style={{ padding: '6px 16px' }}>이름</th>
                <th style={{ padding: '6px 16px' }}>검색어</th>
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
        )}
      </section>
      </>
      )}
    </div>
  );
}
