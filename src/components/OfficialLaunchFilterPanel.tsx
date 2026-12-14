import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Plus, Search, Trash2 } from 'lucide-react';
import officialLaunchData from '../data/officialLaunchBaseTypes.json';
import { downloadFilterFile } from '../services/nativeBridge';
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
}

const launchCatalog = officialLaunchData as {
  source: { url: string; title: string; publishedAt: string };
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

export function OfficialLaunchFilterPanel({ onCopy }: OfficialLaunchFilterPanelProps) {
  const [activeSection, setActiveSection] = useState<(typeof FILTER_SECTIONS)[number]>('Item Class Changes');
  const [query, setQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [filterDocument, setFilterDocument] = useState<OfficialFilterDocument>(loadFilterDraft);
  const [coreDraft, setCoreDraft] = useState(filterDocument.coreBaseTypes.join(', '));
  const [filename, setFilename] = useState('wraeclast-ledger-regular.filter');
  const [previewText, setPreviewText] = useState('');
  const [exportStatus, setExportStatus] = useState('');
  const normalizedQuery = query.trim().toLocaleLowerCase('en-US');
  const validation = useMemo(() => validateOfficialFilter(filterDocument), [filterDocument]);
  const pastedPreview = useMemo(() => parsePreviewItem(previewText), [previewText]);
  const previewItems = pastedPreview ? [pastedPreview, ...FILTER_SAMPLES] : FILTER_SAMPLES;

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
