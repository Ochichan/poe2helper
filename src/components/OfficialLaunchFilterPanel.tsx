import { useMemo, useState } from 'react';
import { Check, Copy, Search } from 'lucide-react';
import officialLaunchData from '../data/officialLaunchBaseTypes.json';
import {
  buildOfficialLaunchFilterCondition,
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
  const normalizedQuery = query.trim().toLocaleLowerCase('en-US');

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
  );
}
