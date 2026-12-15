import { useMemo, useState } from 'react';
import { ExternalLink, MapPin, Pin, Search, Share2 } from 'lucide-react';
import { entryMatchesProfile, searchCheatSheets } from '../engine/cheatsheetEngine';
import { openAllowedExternalUrl } from '../services/aiBridge';
import type { AppStore } from '../store/useAppStore';
import { CraftingReference, craftingSearchHits } from './CraftingReference';
import { BossSurvivalCheatsheetPanel } from '../components/BossSurvivalCheatsheetPanel';
import {
  BUILD_TAG_LABEL,
  CHEAT_CATEGORY_LABEL,
  CHEAT_NOTE_MAX,
  type BuildTag,
  type CheatCategory,
  type CheatEntry,
  type CheatSection,
  type CheatSeverity,
  type CheatSheet,
  type CheatVerification,
} from '../types/cheatsheet';

interface CheatsheetViewProps {
  store: AppStore;
}

const CATEGORY_ORDER: CheatCategory[] = ['league', 'mechanic', 'trial', 'pinnacle', 'basics'];
const BUILD_TAGS = Object.keys(BUILD_TAG_LABEL) as BuildTag[];

const SEVERITY_LABEL: Record<CheatSeverity, string> = {
  fatal: '치명',
  danger: '위험',
  caution: '주의',
  good: '추천',
  best: '최우선',
};

const VERIFICATION: Record<CheatVerification, { label: string; tag: string; hint: string }> = {
  verified: { label: '출처 확인', tag: 'tag-jade', hint: '모든 항목을 아래 출처와 대조했습니다.' },
  partial: { label: '일부 확인', tag: 'tag-gold', hint: '핵심 규칙은 확인했고, 일부 항목은 기준 패치에서 다시 확인이 필요합니다.' },
  preview: { label: '출시 전 정보', tag: 'tag-crimson', hint: '출시 전 발표 내용입니다. 패치 노트가 나오면 달라질 수 있습니다.' },
};

function fatalCount(sheet: CheatSheet): number {
  return sheet.sections
    .flatMap((section) => section.entries ?? [])
    .filter((entry) => entry.severity === 'fatal').length;
}

function sectionWide(section: CheatSection): boolean {
  return section.kind === 'avoid' || section.kind === 'bosses' || section.kind === 'table';
}

export function CheatsheetView({ store }: CheatsheetViewProps) {
  const [query, setQuery] = useState('');
  const [pinsOnly, setPinsOnly] = useState(false);

  const results = useMemo(() => searchCheatSheets(store.cheatSheets, query), [store.cheatSheets, query]);
  const searching = query.trim().length > 0;
  const craftingHits = useMemo(() => craftingSearchHits(query), [query]);
  const craftingHitTotal = useMemo(
    () => craftingHits.reduce((sum, hit) => sum + hit.count, 0),
    [craftingHits],
  );

  // A sheet opened from outside the list (zone entry, the agent CLI, the zone banner) must show
  // even when the current search filters it out, so the search gives way.
  const [seenOpenSeq, setSeenOpenSeq] = useState(store.cheatOpenSeq);
  if (seenOpenSeq !== store.cheatOpenSeq) {
    setSeenOpenSeq(store.cheatOpenSeq);
    if (!results.some((r) => r.sheet.id === store.cheatSheetId)) setQuery('');
  }

  // While searching, a sheet that no longer matches gives way to the best match.
  const sheet =
    results.find((r) => r.sheet.id === store.cheatSheetId)?.sheet ??
    results[0]?.sheet ??
    store.cheatSheets.find((s) => s.id === store.cheatSheetId) ??
    store.cheatSheets[0];
  const hitIds = useMemo(() => {
    const found = results.find((r) => r.sheet.id === sheet.id);
    return new Set(searching && found ? found.hits.map((h) => `${h.sectionId}:${h.entryId}`) : []);
  }, [results, sheet.id, searching]);

  const grouped = useMemo(
    () =>
      CATEGORY_ORDER.map((category) => ({
        category,
        rows: results.filter((r) => r.sheet.category === category),
      })).filter((group) => group.rows.length > 0),
    [results],
  );

  const sheetPins = store.cheatPins.filter((key) => key.startsWith(`${sheet.id}:`));
  const note = store.cheatNotes[sheet.id] ?? '';
  const verification = VERIFICATION[sheet.verification];
  const zoneSheet = store.zoneCheatSheet;

  const shareNote = () => {
    if (!note.trim()) {
      store.pushToast('gold', '공유할 메모가 없습니다', '아래 내 메모 칸에 먼저 적어 주세요.');
      return;
    }
    void store.publishSharedItem('cheat', `${sheet.nameKo} 치트시트 메모`, note.trim().slice(0, 120), {
      sheetId: sheet.id,
      note: note.trim(),
    });
  };

  const renderEntry = (section: CheatSection, entry: CheatEntry) => {
    const pinKey = `${sheet.id}:${entry.id}`;
    const pinned = store.cheatPins.includes(pinKey);
    if (pinsOnly && !pinned) return null;
    const mine = entryMatchesProfile(entry, store.buildProfile);
    const hit = hitIds.has(`${section.id}:${entry.id}`);
    return (
      <li key={entry.id} className={`cheat-entry ${mine ? 'mine' : ''} ${hit ? 'hit' : ''}`}>
        <div className="cheat-entry-main">
          <div className="cheat-entry-head">
            {entry.severity && <span className={`sev-chip sev-${entry.severity}`}>{SEVERITY_LABEL[entry.severity]}</span>}
            <span className="cheat-entry-name">{entry.nameKo}</span>
            {entry.nameEn && <span className="cheat-entry-en">{entry.nameEn}</span>}
            {entry.damage?.map((dmg) => (
              <span key={dmg} className="meta-chip">
                {dmg}
              </span>
            ))}
            {mine && <span className="meta-chip meta-chip-gold">내 빌드 해당</span>}
          </div>
          <div className="cheat-entry-text">{entry.text}</div>
          {entry.note && <div className="cheat-entry-note">{entry.note}</div>}
        </div>
        <button
          type="button"
          className={`pin-btn ${pinned ? 'active' : ''}`}
          aria-pressed={pinned}
          aria-label={`${entry.nameKo} ${pinned ? '고정 해제' : '고정'}`}
          title={pinned ? '고정 해제' : '미니 오버레이와 상단에 고정'}
          onClick={() => store.toggleCheatPin(pinKey)}
        >
          <Pin size={13} />
        </button>
      </li>
    );
  };

  return (
    <div className="view-container">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">리그 콘텐츠 치트시트</h1>
          <div className="inline-summary">
            <span>
              콘텐츠 <strong className="num">{store.cheatSheets.length}종</strong>
            </span>
            <span className="inline-dot" />
            <span>
              고정 <strong className="num gold">{store.cheatPins.length}개</strong>
            </span>
            <span className="inline-dot" />
            <span>
              {store.isDesktop
                ? '구역에 들어가면 해당 치트시트가 자동으로 열립니다'
                : '왼쪽 목록에서 원하는 보스·콘텐츠 공략을 바로 확인하세요'}
            </span>
          </div>
        </div>
        <div className="page-actions">
          <label className="search-field">
            <Search size={14} aria-hidden="true" />
            <input
              className="input"
              type="search"
              placeholder="콘텐츠, 보스, 속성 검색"
              aria-label="치트시트 검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
      </div>

      {zoneSheet && zoneSheet.id !== sheet.id && (
        <section className="zone-spotlight" aria-label="현재 구역 치트시트">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <MapPin size={18} style={{ color: 'var(--gold)', flexShrink: 0 }} />
            <div>
              <strong style={{ fontSize: 15 }}>{store.currentZone}</strong>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 3 }}>
                지금 있는 구역은 {zoneSheet.nameKo} 콘텐츠입니다.
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-gold-outline btn-sm" onClick={() => store.setCheatSheetId(zoneSheet.id)}>
            {zoneSheet.nameKo} 열기
          </button>
        </section>
      )}

      <div className="profile-bar" role="group" aria-label="내 빌드 특성">
        <span className="profile-bar-label">내 빌드</span>
        {BUILD_TAGS.map((tag) => {
          const active = store.buildProfile.includes(tag);
          return (
            <button
              key={tag}
              type="button"
              className={`filter-chip ${active ? 'active' : ''}`}
              aria-pressed={active}
              onClick={() => store.toggleBuildTag(tag)}
            >
              {BUILD_TAG_LABEL[tag]}
            </button>
          );
        })}
        <span className="profile-bar-hint">고르면 해당 빌드에 특히 위험한 항목을 표시하고 구역 진입 알림에 먼저 띄웁니다</span>
      </div>

      <div className="cheat-layout">
        <nav className="panel cheat-index" aria-label="치트시트 목록">
          {craftingHits.map(hit => (
            <a key={hit.mode} className="cheat-index-item" href={`#craft-${hit.mode}`}>
              <span className="cheat-index-name">{hit.label}</span>
              <span className="cheat-index-count hit num">{hit.count}건</span>
            </a>
          ))}
          {grouped.length === 0 && craftingHits.length === 0 && <div className="cheat-empty">검색 결과가 없습니다.</div>}
          {grouped.map((group) => (
            <div key={group.category} className="cheat-index-group">
              <div className="cheat-index-heading">{CHEAT_CATEGORY_LABEL[group.category]}</div>
              {group.rows.map(({ sheet: item, hits }) => {
                const active = item.id === sheet.id;
                const fatal = fatalCount(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`cheat-index-item ${active ? 'active' : ''}`}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => store.setCheatSheetId(item.id)}
                  >
                    <span className="cheat-index-text">
                      <span className="cheat-index-name">
                        {item.nameKo}
                        {zoneSheet?.id === item.id && <MapPin size={12} style={{ color: 'var(--gold)' }} aria-label="현재 구역" />}
                      </span>
                      <span className="cheat-index-meta">{item.nameEn}</span>
                    </span>
                    {searching && hits.length > 0 ? (
                      <span className="cheat-index-count hit num">{hits.length}건</span>
                    ) : (
                      fatal > 0 && (
                        <span className="cheat-index-count num" title={`치명 항목 ${fatal}개`}>
                          치명 {fatal}
                        </span>
                      )
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="cheat-detail">
          {craftingHits.map(hit => (
            <div id={`craft-${hit.mode}`} key={`${hit.mode}:${query}`}>
              <CraftingReference initialMode={hit.mode} initialQuery={query} />
            </div>
          ))}
          <section className="panel">
            <div className="cheat-hero">
              <div className="cheat-hero-title">
                <h2>{sheet.nameKo}</h2>
                <span className="cheat-entry-en">{sheet.nameEn}</span>
                <span className="meta-chip">{CHEAT_CATEGORY_LABEL[sheet.category]}</span>
                <span className="meta-chip num">기준 패치 {sheet.patch}</span>
                <span className={`tag ${verification.tag}`} title={verification.hint}>
                  {verification.label}
                </span>
              </div>
              <p className="cheat-hero-summary">{sheet.summaryKo}</p>
              {sheet.verification !== 'verified' && <p className="cheat-hero-caveat">{verification.hint}</p>}
            </div>
            {sheet.keyFacts.length > 0 && (
              <div className="cheat-facts">
                {sheet.keyFacts.map((fact) => (
                  <div key={fact.label} className="cheat-fact">
                    <span className="kpi-label">{fact.label}</span>
                    <span className="cheat-fact-value num">{fact.value}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="cheat-toolbar">
            <button
              type="button"
              className={`filter-chip ${pinsOnly ? 'active' : ''}`}
              aria-pressed={pinsOnly}
              onClick={() => setPinsOnly((v) => !v)}
            >
              <Pin size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
              고정한 항목만 ({sheetPins.length})
            </button>
            {searching && (
              <span className="panel-hint">
                {hitIds.size > 0 && craftingHitTotal > 0 ? (
                  <>
                    공략 <strong className="num">{hitIds.size}개</strong> · 제작 참고 <strong className="num">{craftingHitTotal}개</strong>를 찾았습니다
                  </>
                ) : hitIds.size > 0 ? (
                  <>
                    검색어와 일치하는 항목 <strong className="num">{hitIds.size}개</strong>를 강조했습니다
                  </>
                ) : craftingHitTotal > 0 ? (
                  <>
                    제작 참고 항목 <strong className="num">{craftingHitTotal}개</strong>를 찾았습니다
                  </>
                ) : (
                  <>현재 시트에 직접 일치하는 항목이 없습니다 (왼쪽 목록에서 다른 주제를 선택해 보세요)</>
                )}
              </span>
            )}
          </div>

          <div className="cheat-sections">
            {pinsOnly && sheetPins.length === 0 && (
              <div className="empty-state-box" style={{ gridColumn: '1 / -1' }}>
                <strong>아직 고정한 공략 항목이 없습니다</strong>
                <span>각 카드 오른쪽의 핀 버튼을 눌러 자주 확인하는 보스 패턴이나 레시피를 고정해 두세요.</span>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setPinsOnly(false)}>
                  전체 공략 다시 보기
                </button>
              </div>
            )}
            {!pinsOnly && !craftingHits.length && ['conquerors', 'expedition', 'delirium'].includes(sheet.id) && (
              <CraftingReference key={sheet.id} initialMode={sheet.id === 'delirium' ? 'emotion' : 'alloy'} />
            )}
            {sheet.sections.map((section, index) => {
              // A short section caught between two full-width ones would sit alone beside an empty column.
              const neighbourWide = (offset: number) => {
                const other = sheet.sections[index + offset];
                return !other || sectionWide(other);
              };
              const wide = sectionWide(section) || (neighbourWide(-1) && neighbourWide(1));
              const rows = (section.entries ?? []).map((entry) => renderEntry(section, entry)).filter(Boolean);
              if (pinsOnly && rows.length === 0) return null;
              if (section.kind === 'table' && pinsOnly) return null;
              return (
                <section key={section.id} className={`panel cheat-section kind-${section.kind} ${wide ? 'wide' : ''}`}>
                  <div className="panel-header">
                    <h3 className="panel-title">{section.titleKo}</h3>
                    {section.entries && (
                      <span className="panel-hint num">{pinsOnly ? rows.length : section.entries.length}개</span>
                    )}
                  </div>
                  {section.table ? (
                    <div className="table-x-scroll">
                      <table className="data-table compact">
                        <thead>
                          <tr>
                            {section.table.columns.map((col) => (
                              <th key={col}>{col}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {section.table.rows.map((row, idx) => (
                            <tr key={idx} className={hitIds.has(`${section.id}:row-${idx}`) ? 'row-hit' : undefined}>
                              {row.map((cell, cellIdx) => (
                                <td key={cellIdx} className={cellIdx === 0 ? 'cell-strong' : undefined}>
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : section.kind === 'steps' ? (
                    <ol className="cheat-list cheat-steps">{rows}</ol>
                  ) : (
                    <ul className="cheat-list">{rows}</ul>
                  )}
                </section>
              );
            })}
          </div>

          <BossSurvivalCheatsheetPanel store={store} />

          <section className="panel">
            <div className="panel-header">
              <h3 className="panel-title">내 메모</h3>
              <button type="button" className="btn btn-primary btn-sm" onClick={shareNote}>
                <Share2 size={13} />
                파티 보드에 공유
              </button>
            </div>
            <div className="panel-body">
              <textarea
                className="textarea"
                rows={3}
                style={{ width: '100%' }}
                placeholder={`${sheet.nameKo}에서 내 빌드로 겪은 것, 다음에 피할 것을 적어 두세요`}
                aria-label={`${sheet.nameKo} 내 메모`}
                maxLength={CHEAT_NOTE_MAX}
                value={note}
                onChange={(e) => store.setCheatNote(sheet.id, e.target.value)}
              />
            </div>
            <div className="panel-footer cheat-sources">
              <span>출처</span>
              <span className="cheat-source-links">
                {sheet.sources.map((source) => (
                  <button
                    key={source.url}
                    type="button"
                    className="link-btn"
                    onClick={() => void openAllowedExternalUrl(source.url)}
                  >
                    {source.label}
                    <ExternalLink size={11} />
                  </button>
                ))}
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
