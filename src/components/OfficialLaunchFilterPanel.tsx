import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, FileUp, Plus, Search, Sparkles, Trash2, TrendingUp } from 'lucide-react';
import officialLaunchData from '../data/officialLaunchBaseTypes.json';
import { downloadFilterFile } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import {
  buildOfficialLaunchFilterCondition,
  createOfficialFilterPreset,
  evaluateOfficialFilter,
  safeOfficialFilterFilename,
  serializeOfficialFilter,
  validateOfficialFilter,
  type OfficialFilterDocument,
  type OfficialFilterItem,
  type OfficialFilterPresetId,
  type OfficialFilterRule,
  type OfficialLaunchFilterEntry,
  type OfficialLaunchFilterGroup,
} from '../engine/officialLaunchFilter';
import {
  validateFilterAst,
  type FilterDocumentAst,
  type FilterEvaluationItem,
  type FilterStrictnessId,
} from '../engine/filterAst';
import { diffFilterDocuments, parsePoe2Filter, serializePoe2Filter } from '../engine/filterParser';
import {
  createFilterTestCorpus200,
  createPoe2FilterPreset,
  FILTER_STRICTNESS_META,
} from '../engine/filterPresets10';
import { applyMarketTiering, type MarketTieringResult } from '../engine/filterMarketTiering';
import { injectBuildAwareFilterRules } from '../engine/filterBuildRules';
import { FilterDropPreview } from './FilterDropPreview';

interface CatalogEntry extends OfficialLaunchFilterEntry {
  id: string;
  literal: string;
  relation: { kind: string; from?: string; to?: string };
}

interface CatalogGroup extends OfficialLaunchFilterGroup {
  id: string;
  relation: string;
  entries: CatalogEntry[];
}

interface OfficialLaunchFilterPanelProps {
  onCopy: (condition: string, label: string) => Promise<boolean>;
  store?: AppStore;
}

const launchCatalog = officialLaunchData as {
  source: { url: string; title: string; publishedAt: string; postId?: number };
  categories: CatalogGroup[];
};

const FILTER_SECTIONS = ['Item Class Changes', 'New Items', 'Renamed Items', 'Removed Items'] as const;

const SECTION_LABELS: Record<(typeof FILTER_SECTIONS)[number], string> = {
  'Item Class Changes': '방패 클래스',
  'New Items': '신규 베이스',
  'Renamed Items': '이름 변경',
  'Removed Items': '삭제됨',
};

const FILTER_STORAGE_KEY = 'wraeclast.official-filter-draft.v1';
const FILTER_SAMPLES: OfficialFilterItem[] = [
  { className: 'Currency', baseType: 'Exalted Orb', rarity: 'Normal', itemLevel: 1, identified: true },
  { className: 'Body Armours', baseType: 'Solar Plate', rarity: 'Rare', itemLevel: 82, identified: true },
  { className: 'Boots', baseType: 'Rawhide Boots', rarity: 'Normal', itemLevel: 12, identified: true },
  { className: 'Unknown', baseType: 'Future Base', rarity: 'Normal', itemLevel: 1, identified: false },
];

const STRICTNESS_ORDER: FilterStrictnessId[] = ['soft', 'regular', 'semi-strict', 'strict', 'uber-strict'];

function loadFilterDraft(): OfficialFilterDocument {
  if (typeof window === 'undefined') return createOfficialFilterPreset('regular');
  try {
    const raw = window.localStorage.getItem(FILTER_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as OfficialFilterDocument;
  } catch {
    // Browser privacy mode: use an in-memory draft.
  }
  return createOfficialFilterPreset('regular');
}

function parsePreviewItem(raw: string): OfficialFilterItem | null {
  const value = (label: RegExp) => raw.match(label)?.[1]?.trim() ?? '';
  const className = value(/^(?:Item Class|아이템 종류):\s*(.+)$/mi);
  const rarityRaw = value(/^(?:Rarity|아이템 희귀도):\s*(.+)$/mi).toLowerCase();
  const rarity = rarityRaw.includes('unique') || rarityRaw.includes('고유') ? 'Unique'
    : rarityRaw.includes('rare') || rarityRaw.includes('희귀') ? 'Rare'
      : rarityRaw.includes('magic') || rarityRaw.includes('마법') ? 'Magic' : 'Normal';
  const level = Number(value(/^(?:Item Level|아이템 레벨):\s*(\d+)$/mi)) || 1;
  const baseType = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .find(line => !/^(?:Item Class|아이템 종류|Rarity|아이템 희귀도|Item Level|아이템 레벨|[-]+):/i.test(line) && line !== '--------') ?? '';
  return className || baseType ? { className: className || 'Unknown', baseType, rarity, itemLevel: level, identified: !/unidentified|미확인/i.test(raw) } : null;
}

function parseAstPreviewItem(raw: string): FilterEvaluationItem | null {
  const base = parsePreviewItem(raw);
  if (!base) return null;
  const wsTier = Number(raw.match(/^(?:Waystone Tier|경로석 티어):\s*(\d+)/mi)?.[1] ?? 0) || undefined;
  const quality = Number(raw.match(/^(?:Quality|퀄리티):\s*\+?(\d+)%/mi)?.[1] ?? 0) || undefined;
  const stack = Number(raw.match(/^(?:Stack Size|스택 크기):\s*(\d+)/mi)?.[1] ?? 1) || 1;
  const socketsMatch = raw.match(/^(?:Sockets|홈):\s*(.+)$/mi)?.[1];
  const sockets = socketsMatch ? socketsMatch.trim().split(/\s+/).filter(Boolean).length : undefined;
  return {
    ...base,
    waystoneTier: wsTier,
    quality,
    stackSize: stack,
    sockets,
    corrupted: /corrupted|타락/i.test(raw),
    fracturedItem: /fractured|분열됨/i.test(raw),
  };
}

function hexToRgb(value: string): [number, number, number] {
  const normalized = value.replace('#', '').padEnd(6, '0').slice(0, 6);
  return [0, 2, 4].map(offset => Number.parseInt(normalized.slice(offset, offset + 2), 16)) as [number, number, number];
}

function rgbToHex(value: [number, number, number, number?] | undefined): string {
  return `#${(value ?? [255, 255, 255]).slice(0, 3).map(channel => Math.max(0, Math.min(255, channel ?? 255)).toString(16).padStart(2, '0')).join('')}`;
}

function entryLabel(entry: CatalogEntry): string {
  if (entry.relation.kind === 'renamed' && entry.relation.from) {
    return `${entry.relation.from} → ${entry.name}`;
  }
  return entry.name;
}

function statusLabel(entry: CatalogEntry): string {
  if (entry.status === 'reclassified') return '클래스 변경';
  if (entry.status === 'renamed') return '새 이름 복사';
  if (entry.status === 'removed') return '구 필터 점검용';
  return '신규';
}

export function OfficialLaunchFilterPanel({ onCopy, store }: OfficialLaunchFilterPanelProps) {
  const [activeSection, setActiveSection] = useState<(typeof FILTER_SECTIONS)[number]>('Item Class Changes');
  const [query, setQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [filterDocument, setFilterDocument] = useState<OfficialFilterDocument>(loadFilterDraft);
  const [coreDraft, setCoreDraft] = useState(filterDocument.coreBaseTypes.join(', '));
  const [filename, setFilename] = useState('wraeclast-ledger-regular.filter');
  const [previewText, setPreviewText] = useState('');
  const [exportStatus, setExportStatus] = useState('');

  // Phase 1 AST v2 Filter Studio state (5 strictness tiers, market auto-tiering, build rules, external .filter import)
  const [astDoc, setAstDoc] = useState<FilterDocumentAst>(() => createPoe2FilterPreset('semi-strict'));
  const [astFilename, setAstFilename] = useState('wraeclast-1.0-semi-strict.filter');
  const [astExportStatus, setAstExportStatus] = useState('');
  const [importFilterDraft, setImportFilterDraft] = useState('');
  const [importStatus, setImportStatus] = useState('');
  const [marketTierPreview, setMarketTierPreview] = useState<MarketTieringResult | null>(null);
  const [show20Drops, setShow20Drops] = useState(false);

  const normalizedQuery = query.trim().toLocaleLowerCase('en-US');
  const validation = useMemo(() => validateOfficialFilter(filterDocument), [filterDocument]);
  const astValidation = useMemo(() => validateFilterAst(astDoc), [astDoc]);
  const pastedPreview = useMemo(() => parsePreviewItem(previewText), [previewText]);
  const pastedAstPreview = useMemo(() => parseAstPreviewItem(previewText), [previewText]);
  const previewItems = pastedPreview ? [pastedPreview, ...FILTER_SAMPLES] : FILTER_SAMPLES;

  const dropShowcase20 = useMemo(() => {
    const corpus = createFilterTestCorpus200();
    // Pick 20 representative items spanning Currency S/A/B/C, Waystones T15/T8/T2, Omen, Relic, Tablet, Uniques, Fractured, Salvage, Low Normal
    const picks = [0, 1, 5, 12, 22, 32, 37, 42, 47, 48, 52, 57, 58, 60, 65, 80, 120, 130, 160, 190]
      .map((i) => corpus[i])
      .filter((x): x is FilterEvaluationItem => Boolean(x));
    return pastedAstPreview ? [pastedAstPreview, ...picks] : picks;
  }, [pastedAstPreview]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(filterDocument));
    } catch {
      // Keep the current in-memory draft when storage is unavailable.
    }
  }, [filterDocument]);

  const applyFilterPreset = (presetId: OfficialFilterPresetId) => {
    const next = createOfficialFilterPreset(presetId, coreDraft.split(',').map(value => value.trim()).filter(Boolean));
    setFilterDocument(next);
    setFilename(`wraeclast-ledger-${presetId}.filter`);
  };

  const applyAstStrictness = (strictness: FilterStrictnessId) => {
    const cores = coreDraft.split(',').map((v) => v.trim()).filter(Boolean);
    const next = createPoe2FilterPreset(strictness, cores);
    setAstDoc(next);
    setAstFilename(`wraeclast-1.0-${strictness}.filter`);
    setMarketTierPreview(null);
    setImportStatus('');
  };

  const handleInjectBuildRules = () => {
    if (!store?.pob2State) return;
    const next = injectBuildAwareFilterRules(astDoc, { state: store.pob2State });
    setAstDoc(next);
    setCoreDraft(next.coreBaseTypes.join(', '));
    setImportStatus(`내 빌드(${store.pob2State.buildName || store.pob2State.classId}) 핵심 베이스 ${next.coreBaseTypes.length}개·주력 무기 규칙을 반영했습니다.`);
  };

  const handlePreviewMarketTiering = () => {
    if (!store?.marketRates) {
      setImportStatus('현재 로드된 리그 시세가 없습니다. 시세를 갱신한 뒤 다시 시도하세요.');
      return;
    }
    const res = applyMarketTiering(astDoc, store.marketRates);
    setMarketTierPreview(res);
  };

  const handleApplyMarketTiering = () => {
    if (!marketTierPreview) return;
    setAstDoc(marketTierPreview.document);
    setImportStatus(`시세 티어링 적용 완료 (${marketTierPreview.league} · 변경 ${marketTierPreview.changes.length}건)`);
    setMarketTierPreview(null);
  };

  const handleImportExternalFilter = () => {
    if (!importFilterDraft.trim()) return;
    try {
      const parsed = parsePoe2Filter(importFilterDraft, '외부 가져오기');
      const diffs = diffFilterDocuments(astDoc, parsed, dropShowcase20);
      setAstDoc(parsed);
      setImportStatus(`외부 .filter 파싱 완료: 규칙 ${parsed.rules.length}개 · 표본 20종 기준 변화 ${diffs.length}건`);
    } catch (error) {
      setImportStatus(`필터 파싱 오류: ${String(error)}`);
    }
  };

  const downloadAstFilter = async () => {
    if (!astValidation.valid) return;
    if (!astFilename.trim()) {
      setAstExportStatus('저장 취소: 파일 이름을 입력하지 않았습니다.');
      return;
    }
    try {
      const text = serializePoe2Filter(astDoc);
      const result = await downloadFilterFile(safeOfficialFilterFilename(astFilename), text);
      setAstExportStatus(
        result.destination === 'downloads'
          ? `다운로드 폴더에 새 1.0 고도화 필터 저장: ${result.path}`
          : `브라우저 다운로드 요청: ${result.path}`,
      );
    } catch (error) {
      setAstExportStatus(`저장 실패: ${String(error)}`);
    }
  };

  const updateRule = (ruleId: string, patch: Partial<OfficialFilterRule>) => {
    setFilterDocument(previous => ({
      ...previous,
      updatedAt: new Date().toISOString(),
      rules: previous.rules.map(rule => rule.id === ruleId ? { ...rule, ...patch } : rule),
    }));
  };

  const addRule = () => {
    const id = `custom-${Date.now()}`;
    setFilterDocument(previous => ({
      ...previous,
      updatedAt: new Date().toISOString(),
      rules: [...previous.rules, {
        id, enabled: true, action: 'Show', labelKo: '새 표시 규칙', priority: 60,
        conditions: { baseTypes: ['베이스 이름'] }, style: { textColor: [255, 255, 255], fontSize: 36 },
      }],
    }));
  };

  const applyCoreBases = () => {
    const bases = [...new Set(coreDraft.split(',').map(value => value.trim()).filter(Boolean))];
    setFilterDocument(previous => ({
      ...previous,
      coreBaseTypes: bases,
      updatedAt: new Date().toISOString(),
      rules: previous.rules.map(rule => rule.id === 'protect-core'
        ? { ...rule, enabled: bases.length > 0, conditions: { ...rule.conditions, baseTypes: bases } }
        : rule),
    }));
  };

  const downloadFilter = async () => {
    if (!validation.valid) return;
    if (!filename.trim()) {
      setExportStatus('저장 취소: 파일 이름을 입력하지 않았습니다.');
      return;
    }
    const text = serializeOfficialFilter(filterDocument);
    try {
      const result = await downloadFilterFile(safeOfficialFilterFilename(filename), text);
      setExportStatus(result.destination === 'downloads' ? `다운로드 폴더에 새 파일 저장: ${result.path}` : `브라우저 다운로드 요청: ${result.path}`);
    } catch (error) {
      setExportStatus(`저장 실패: ${String(error)}`);
    }
  };

  const groups = useMemo(
    () =>
      launchCatalog.categories
        .filter((group) => group.section === activeSection && group.filterField !== null)
        .map((group) => ({
          ...group,
          entries: normalizedQuery
            ? group.entries.filter((entry) =>
                [entry.name, entry.literal, entry.relation.from, entry.relation.to]
                  .filter(Boolean)
                  .some((value) => value!.toLocaleLowerCase('en-US').includes(normalizedQuery)),
              )
            : group.entries,
        }))
        .filter((group) => group.entries.length > 0),
    [activeSection, normalizedQuery],
  );

  const copyCondition = async (condition: string, key: string, label: string) => {
    if (!condition) return;
    if (!await onCopy(condition, label)) return;
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1600);
  };

  return (
    <>
    <section className="panel" aria-label="PoE 2 1.0 5단계 고도화 필터 스튜디오">
      <div className="panel-header" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 className="panel-title">PoE 2 1.0 5단계 필터 스튜디오 (AST v2 · 시세 티어링 · 외부 .filter 가져오기)</h2>
          <p className="panel-hint" style={{ margin: '4px 0 0' }}>
            WaystoneTier · Sockets · Quality · StackSize · Fractured · PlayEffect · MinimapIcon · Continue 전수 문법 지원
          </p>
        </div>
        <span className={`tag ${astValidation.valid ? 'tag-jade' : 'tag-crimson'}`}>
          {astValidation.valid ? `AST 검증 통과 · 규칙 ${astDoc.rules.filter(r => r.enabled).length}개` : `오류 ${astValidation.errors.length}건`}
        </span>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {STRICTNESS_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              className={`btn btn-sm ${astDoc.strictness === id ? 'btn-primary' : ''}`}
              title={FILTER_STRICTNESS_META[id].summaryKo}
              onClick={() => applyAstStrictness(id)}
            >
              {FILTER_STRICTNESS_META[id].labelKo}
            </button>
          ))}
        </div>
        <p className="panel-hint" style={{ margin: 0 }}>{FILTER_STRICTNESS_META[astDoc.strictness].summaryKo}</p>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {store?.pob2State && (
            <button type="button" className="btn btn-sm" onClick={handleInjectBuildRules}>
              <Sparkles size={13} /> 내 빌드 핵심 베이스·무기 자동 주입
            </button>
          )}
          {store?.marketRates && (
            <button type="button" className="btn btn-sm" onClick={handlePreviewMarketTiering}>
              <TrendingUp size={13} /> 실시간 시세 자동 티어링 미리보기
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => setShow20Drops((v) => !v)}>
            {show20Drops ? '드롭 시뮬 접기' : '맵 드롭 20종 시각·알림음 시뮬 보기'}
          </button>
        </div>

        {importStatus && <p role="status" className="panel-hint" style={{ margin: 0 }}>{importStatus}</p>}

        {marketTierPreview && (
          <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong>시세 자동 티어링 변경 미리보기 ({marketTierPreview.league} · S ≥ {marketTierPreview.thresholds.tierSEx}Ex / A ≥ {marketTierPreview.thresholds.tierAEx}Ex / B ≥ {marketTierPreview.thresholds.tierBEx}Ex)</strong>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn btn-sm btn-primary" onClick={handleApplyMarketTiering}>변경 {marketTierPreview.changes.length}건 적용</button>
                <button type="button" className="btn btn-sm" onClick={() => setMarketTierPreview(null)}>취소</button>
              </div>
            </div>
            {marketTierPreview.changes.length === 0 ? (
              <span className="panel-hint">현재 프리셋과 시세 티어가 이미 일치합니다.</span>
            ) : (
              <div style={{ display: 'grid', gap: 4, maxHeight: 140, overflowY: 'auto', fontSize: 12 }}>
                {marketTierPreview.changes.slice(0, 20).map((row) => (
                  <div key={`${row.kind}-${row.nameEn}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span>{row.nameKo || row.nameEn} <span className="panel-hint">({row.priceEx} Ex)</span></span>
                    <span className="mono">{row.beforeTier} → <strong>{row.afterTier}</strong></span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {show20Drops && (
          <div className="sub-card" style={{ padding: 12 }}>
            <FilterDropPreview document={astDoc} items={dropShowcase20} />
          </div>
        )}

        <details className="sub-card">
          <summary style={{ cursor: 'pointer', padding: '9px 12px', fontSize: 13 }}>
            <FileUp size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            기존 .filter 파일 불러오기 (NeverSink · 외부 필터 편집/검증)
          </summary>
          <div style={{ padding: '0 12px 12px', display: 'grid', gap: 8 }}>
            <textarea
              className="input mono"
              style={{ width: '100%', minHeight: 96, fontSize: 11.5 }}
              value={importFilterDraft}
              onChange={(e) => setImportFilterDraft(e.target.value)}
              placeholder={'Show\n  Class == "Stackable Currency"\n  BaseType == "Divine Orb"\n  SetFontSize 45\n  PlayEffect Red'}
            />
            <button type="button" className="btn btn-sm" onClick={handleImportExternalFilter}>AST로 불러오기 및 20종 Diff 확인</button>
          </div>
        </details>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="input" style={{ flex: '1 1 240px' }} value={astFilename} onChange={(e) => setAstFilename(e.target.value)} aria-label="고도화 필터 파일명" />
          <button type="button" className="btn btn-primary" disabled={!astValidation.valid} onClick={() => void downloadAstFilter()}>
            <Download size={14} /> 5단계 고도화 .filter 다운로드
          </button>
          {astExportStatus && <span role="status" className="panel-hint">{astExportStatus}</span>}
        </div>
      </div>
    </section>

    <section className="panel" aria-label="완성 아이템 필터 편집기">
      <div className="panel-header" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 className="panel-title">1.0 아이템 필터 편집·미리보기</h2>
          <p className="panel-hint" style={{ margin: '4px 0 0' }}>표시·숨김 우선순위와 스타일을 검증한 뒤 새 .filter 파일로 다운로드합니다.</p>
        </div>
        <span className={`tag ${validation.valid ? 'tag-jade' : 'tag-crimson'}`}>
          {validation.valid ? '생성기 검증 통과' : `내보내기 차단 · ${validation.errors.length}건`}
        </span>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {(['starter', 'regular', 'strict'] as OfficialFilterPresetId[]).map(presetId => (
            <button key={presetId} type="button" className={`btn btn-sm ${filterDocument.presetId === presetId ? 'btn-primary' : ''}`} onClick={() => applyFilterPreset(presetId)}>
              {presetId === 'starter' ? '입문' : presetId === 'regular' ? '일반' : '엄격'} 프리셋
            </button>
          ))}
          <span className="panel-hint">프리셋 버전 {filterDocument.presetVersion}</span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="input" style={{ flex: '1 1 320px' }} value={coreDraft} onChange={event => setCoreDraft(event.target.value)} placeholder="빌드 핵심 베이스 (쉼표 구분)" />
          <button type="button" className="btn btn-sm" onClick={applyCoreBases}>핵심 장비 보호 적용</button>
          <button type="button" className="btn btn-sm" onClick={addRule}><Plus size={13} /> 규칙 추가</button>
        </div>

        <div style={{ display: 'grid', gap: 8 }}>
          {[...filterDocument.rules].sort((a, b) => a.priority - b.priority).map(rule => (
            <details key={rule.id} className="sub-card" open={rule.id.startsWith('custom-')}>
              <summary style={{ cursor: 'pointer', padding: '10px 12px' }}>
                <strong>{rule.action === 'Show' ? '표시' : '숨김'} · {rule.labelKo}</strong>
                <span className="panel-hint" style={{ marginLeft: 8 }}>우선순위 {rule.priority}{rule.protected ? ' · 보호' : ''}</span>
              </summary>
              <div style={{ display: 'grid', gap: 9, padding: '0 12px 12px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '90px minmax(140px, 1fr) 90px 86px auto', gap: 8 }}>
                  <select className="select" value={rule.action} onChange={event => updateRule(rule.id, { action: event.target.value as 'Show' | 'Hide' })} aria-label={`${rule.labelKo} 동작`}>
                    <option value="Show">표시</option><option value="Hide">숨김</option>
                  </select>
                  <input className="input" value={rule.labelKo} onChange={event => updateRule(rule.id, { labelKo: event.target.value })} aria-label="규칙 이름" />
                  <input className="input num" type="number" value={rule.priority} onChange={event => updateRule(rule.id, { priority: Number(event.target.value) || 0 })} aria-label="우선순위" />
                  <label className="panel-hint"><input type="checkbox" checked={rule.enabled} onChange={event => updateRule(rule.id, { enabled: event.target.checked })} /> 사용</label>
                  {!rule.protected && <button type="button" className="btn btn-sm btn-ghost" aria-label={`${rule.labelKo} 삭제`} onClick={() => setFilterDocument(previous => ({ ...previous, rules: previous.rules.filter(item => item.id !== rule.id) }))}><Trash2 size={13} /></button>}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                  <input className="input" value={(rule.conditions.classes ?? []).join(', ')} onChange={event => updateRule(rule.id, { conditions: { ...rule.conditions, classes: event.target.value.split(',').map(value => value.trim()).filter(Boolean) } })} placeholder="Class 조건 (쉼표 구분)" />
                  <input className="input" value={(rule.conditions.baseTypes ?? []).join(', ')} onChange={event => updateRule(rule.id, { conditions: { ...rule.conditions, baseTypes: event.target.value.split(',').map(value => value.trim()).filter(Boolean) } })} placeholder="BaseType 조건 (쉼표 구분)" />
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <label className="panel-hint">희귀도 <select className="select" value={rule.conditions.rarities?.[0] ?? ''} onChange={event => updateRule(rule.id, { conditions: { ...rule.conditions, rarities: event.target.value ? [event.target.value as OfficialFilterItem['rarity']] : undefined } })}><option value="">전체</option><option>Normal</option><option>Magic</option><option>Rare</option><option>Unique</option></select></label>
                  <label className="panel-hint">글자색 <input type="color" value={rgbToHex(rule.style.textColor)} onChange={event => updateRule(rule.id, { style: { ...rule.style, textColor: hexToRgb(event.target.value) } })} /></label>
                  <label className="panel-hint">테두리 <input type="color" value={rgbToHex(rule.style.borderColor)} onChange={event => updateRule(rule.id, { style: { ...rule.style, borderColor: hexToRgb(event.target.value) } })} /></label>
                  <label className="panel-hint">글자 크기 <input className="input num" style={{ width: 70 }} type="number" min={18} max={45} value={rule.style.fontSize ?? 36} onChange={event => updateRule(rule.id, { style: { ...rule.style, fontSize: Number(event.target.value) } })} /></label>
                  <label className="panel-hint">알림음 <input className="input num" style={{ width: 65 }} type="number" min={1} max={16} value={rule.style.alertSound ?? ''} onChange={event => updateRule(rule.id, { style: { ...rule.style, alertSound: event.target.value ? Number(event.target.value) : undefined } })} /></label>
                </div>
                <textarea className="input" value={(rule.rawDirectives ?? []).join('\n')} onChange={event => updateRule(rule.id, { rawDirectives: event.target.value.split(/\r?\n/) })} placeholder="미지원 지시문 원문 보관 (있으면 내보내기 차단)" />
              </div>
            </details>
          ))}
        </div>

        {(validation.errors.length > 0 || validation.warnings.length > 0) && <div className="sub-card" style={{ padding: 10 }} role="alert">
          {validation.errors.map(error => <p key={error} style={{ color: '#f39595', margin: 3 }}>오류 · {error}</p>)}
          {validation.warnings.map(warning => <p key={warning} className="panel-hint" style={{ margin: 3 }}>주의 · {warning}</p>)}
        </div>}

        <div className="equal-split">
          <div className="sub-card" style={{ padding: 12 }}>
            <strong>드롭 미리보기</strong>
            <textarea className="input" style={{ width: '100%', minHeight: 86, marginTop: 8 }} value={previewText} onChange={event => setPreviewText(event.target.value)} placeholder="아이템 정보를 직접 붙여넣으세요." />
            <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
              {previewItems.map((item, index) => {
                const decision = evaluateOfficialFilter(filterDocument, item);
                return <div key={`${item.baseType}-${index}`} style={{ borderLeft: `4px solid ${decision.action === 'Show' ? 'var(--jade)' : '#d86c6c'}`, paddingLeft: 9 }}>
                  <strong>{decision.action === 'Show' ? '표시' : '숨김'} · {item.baseType || '베이스 미상'}</strong>
                  <div className="panel-hint">적용 규칙: {decision.ruleLabelKo}{decision.protected ? ' · 보호됨' : ''}</div>
                </div>;
              })}
            </div>
          </div>
          <div className="sub-card" style={{ padding: 12 }}>
            <strong>.filter 파일 내보내기</strong>
            <p className="panel-hint">브라우저 다운로드로 새 파일을 만듭니다. 기존 파일은 덮어쓰지 않습니다.</p>
            <input className="input" style={{ width: '100%' }} value={filename} onChange={event => setFilename(event.target.value)} aria-label="필터 파일명" />
            <button type="button" className="btn btn-primary" style={{ marginTop: 8 }} disabled={!validation.valid} onClick={() => void downloadFilter()}><Download size={14} /> 검증된 .filter 다운로드</button>
            {exportStatus && <p role="status" className="panel-hint">{exportStatus}</p>}
            <p className="panel-hint">실제 1.0 클라이언트 수동 로드는 아직 확인하지 않았으며, 파일 메타데이터에도 그 상태를 남깁니다.</p>
          </div>
        </div>
      </div>
    </section>

    <section className="panel" aria-label="정식 출시 아이템 필터 변경사항">
      <div className="panel-header" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 className="panel-title">정식 출시 필터 베이스 사전</h2>
          <p className="panel-hint" style={{ margin: '4px 0 0' }}>
            GGG 공식 발표 기준 · 정확 일치 조건만 복사 · Show/Hide 동작은 포함하지 않음
          </p>
        </div>
        <a className="btn btn-sm" href={`https://pathofexile2.com/community/post/${officialLaunchData.source.postId}`} target="_blank" rel="noreferrer">
          GGG 원문
        </a>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented" role="tablist" aria-label="출시 변경 종류">
            {FILTER_SECTIONS.map((section) => (
              <button
                key={section}
                type="button"
                role="tab"
                aria-selected={activeSection === section}
                className={`segmented-btn ${activeSection === section ? 'active' : ''}`}
                onClick={() => setActiveSection(section)}
              >
                {SECTION_LABELS[section]}
              </button>
            ))}
          </div>
          <label style={{ position: 'relative', minWidth: 220, flex: '0 1 320px' }}>
            <span className="sr-only">베이스 이름 검색</span>
            <Search
              size={14}
              aria-hidden="true"
              style={{ position: 'absolute', left: 10, top: 9, color: 'var(--text-muted)' }}
            />
            <input
              className="input"
              style={{ width: '100%', paddingLeft: 31 }}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="영문 베이스 이름 검색"
            />
          </label>
        </div>

        {activeSection === 'Renamed Items' && (
          <p className="panel-hint" style={{ margin: 0 }}>
            이름 변경 항목은 화살표 오른쪽의 현재 베이스 이름을 복사합니다.
          </p>
        )}
        {activeSection === 'Removed Items' && (
          <p className="panel-hint" style={{ margin: 0, color: 'var(--gold)' }}>
            삭제 항목은 기존 필터에서 낡은 조건을 찾는 점검용입니다. 게임에 표시할 신규 규칙으로 추가하지 마세요.
          </p>
        )}

        {groups.length > 0 ? (
          <div style={{ display: 'grid', gap: 8 }}>
            {groups.map((group) => {
              const groupCondition = buildOfficialLaunchFilterCondition(group);
              const groupKey = `group:${group.id}`;
              return (
                <article key={group.id} className="sub-card" style={{ padding: '10px 12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
                    <div>
                      <strong style={{ fontSize: 13.5 }}>{group.category}</strong>
                      <span className="panel-hint num" style={{ marginLeft: 8 }}>{group.entries.length}개</span>
                    </div>
                    {groupCondition ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void copyCondition(groupCondition, groupKey, group.category)}
                      >
                        {copiedKey === groupKey ? <Check size={12} /> : <Copy size={12} />}
                        {copiedKey === groupKey ? '복사됨' : (group.filterField === 'Class' ? '클래스 조건 복사' : '표시된 항목 조건 복사')}
                      </button>
                    ) : (
                      <span className="tag tag-gold">점검 전용 · 복사 안 함</span>
                    )}
                  </div>
                  {groupCondition && (
                    <code className="mono" style={{ display: 'block', marginTop: 7, fontSize: 11.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {groupCondition}
                    </code>
                  )}
                  <details open={normalizedQuery.length > 0} style={{ marginTop: 8 }}>
                    <summary className="panel-hint" style={{ cursor: 'pointer' }}>개별 항목 보기</summary>
                    <div style={{ display: 'grid', gap: 5, marginTop: 8 }}>
                      {group.entries.map((entry, entryIndex) => {
                        const entryCondition = buildOfficialLaunchFilterCondition(group, entry);
                        const entryKey = `${group.id}:${entryIndex}:${entry.id}`;
                        return (
                          <div
                            key={entryKey}
                            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                            title={entry.literal}
                          >
                            <span style={{ minWidth: 0, fontSize: 12.5, overflowWrap: 'anywhere' }}>
                              {entryLabel(entry)}
                              <span className="panel-hint" style={{ marginLeft: 7 }}>{statusLabel(entry)}</span>
                            </span>
                            {entryCondition && (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                aria-label={`${entry.name} 정확 일치 조건 복사`}
                                onClick={() => void copyCondition(entryCondition, entryKey, entry.name)}
                              >
                                {copiedKey === entryKey ? <Check size={12} /> : <Copy size={12} />}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </details>
                </article>
              );
            })}
          </div>
        ) : (
          <div style={{ padding: 14, textAlign: 'center', color: 'var(--text-muted)' }}>
            일치하는 공식 베이스 이름이 없습니다.
          </div>
        )}
      </div>
    </section>
    </>
  );
}
