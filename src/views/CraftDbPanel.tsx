import { getCraftPrices } from '../services/craftPrices';
import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { CRAFT_KINDS, craftCatalog, craftTradeUrl, searchCraftCatalog, type CatalogEntry, type CraftKind } from '../engine/craftCatalog';
import { computeSlotStatWeights, type StatWeightResult } from '../engine/buildTradeEngine';
import {
  CRAFT_PROVENANCE_BADGE_KO,
  craftGearSlot, eligibleCraftMods, isCraftBase, affixesPerSide, specialCraftBase,
} from '../engine/craftSimEngine';
import { inferCraftTargetsFromItemText } from '../engine/craftProbability';
import { compareCraftCatalogVersions, filterPatchDifferences, type PatchDifference } from '../engine/craftPatchDiff';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { loadCraftDb, loadFullPob2Bundle } from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import type { CraftDb, CraftMod } from '../types/craftDb';
import type { CraftSelection } from '../types/craftSelection';
import { pobItemTypeKo } from './build/pobSlots';
import './craftDb.css';

interface Props {
  store: AppStore;
  db: CraftDb;
  selection: CraftSelection;
  onChange: (next: CraftSelection) => void;
  onSimulate: () => void;
}

const PAGE = 24;
const label = (entry: CatalogEntry) => entry.nameKo || entry.nameEn;
const sign = (value: number) => (value > 0 ? '+' : '') + value + '%';
// Some legacy probes carry a broader sample than the official stat identified by their hash.
const statShape = (line: string) => line.toLowerCase().replace(/[+-]?(?:\d+(?:\.\d+)?|#)/g, '#').trim();
const orderMods = (a: CraftMod, b: CraftMod) => b.level - a.level || a.id.localeCompare(b.id);

export function CraftDbPanel({ store, db, selection, onChange, onSimulate }: Props) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<CraftKind | ''>('');
  const [offset, setOffset] = useState(0);
  const [detail, setDetail] = useState<CatalogEntry | null>(null);
  const [poolQuery, setPoolQuery] = useState('');
  const [reverseText, setReverseText] = useState('');
  const [reverseMessage, setReverseMessage] = useState('');
  const [patchOpen, setPatchOpen] = useState(false);
  const [patchDiff, setPatchDiff] = useState<PatchDifference[] | null>(null);
  const [patchError, setPatchError] = useState('');
  const [patchQuery, setPatchQuery] = useState('');
  const [onlyMyBuild, setOnlyMyBuild] = useState(false);
  const catalog = useMemo(() => craftCatalog(db, store.pob2Bundle), [db, store.pob2Bundle]);
  const results = useMemo(() => searchCraftCatalog(catalog, query, kind || undefined), [catalog, kind, query]);
  const quotes = useMemo(
    () => getCraftPrices(store.marketRates, store.selectedLeague, store.craftExchange),
    [store.marketRates, store.selectedLeague, store.craftExchange],
  );
  const quoteAvailable =
    Boolean(store.craftExchange?.league === store.selectedLeague) ||
    (store.marketRates.league === store.selectedLeague && !store.marketRates.awaitingQuotes);
  const quote =
    quoteAvailable && detail && detail.kind !== 'area' && detail.kind !== 'coin' && quotes[detail.nameEn.toLowerCase()];
  const base = db.bases.find(b => b.id === selection.baseId);
  const sourceVersion = db.releaseSource?.gameVersion ?? db.gameVersion ?? base?.dataVersion ?? '1.0';
  const pool = useMemo(() => base && isCraftBase(base) ? eligibleCraftMods(db, base.id, selection.ilvl) : [],
    [db, base, selection.ilvl]);
  const targets = pool.filter(m => selection.targetModIds.includes(m.id));
  const slot = base && isCraftBase(base) && !specialCraftBase(base) ? craftGearSlot(base) : null;
  const weights = useMemo(() => {
    const bundle = store.pob2Bundle;
    if (!bundle || bundle.tree.version !== '0_5' || !slot) return new Map<string, StatWeightResult>();
    const report = computeSlotStatWeights(bundle.tree, bundle.gems, bundle.socketables, store.pob2State, slot);
    return new Map(report.weights.map(w => [w.statId, w]));
  }, [slot, store.pob2State, store.pob2Bundle]);

  const groups = useMemo(() => {
    const q = poolQuery.trim().toLowerCase();
    const groups = new Map<string, CraftMod[]>();
    for (const mod of pool) {
      if (q && ![mod.group, mod.affix, ...mod.modTags, ...mod.lines, ...mod.stats.map(s => s.textKo)]
        .join(' ').toLowerCase().includes(q)) continue;
      const key = mod.type + '/' + mod.group;
      const group = groups.get(key) ?? [];
      group.push(mod);
      groups.set(key, group);
    }
    return [...groups.values()].map(g => g.sort(orderMods));
  }, [pool, poolQuery]);
  const usedNames = useMemo(() => [
    ...store.pob2State.skills.flatMap((setup) => [setup.activeSkillId, ...setup.supportIds]),
    ...Object.values(store.pob2State.gear).flatMap((gear) => [gear.baseType, gear.nameKo]),
  ].filter(Boolean), [store.pob2State.gear, store.pob2State.skills]);
  const visiblePatchDiff = useMemo(() => patchDiff
    ? filterPatchDifferences(patchDiff, patchQuery, onlyMyBuild ? usedNames : [])
    : [], [onlyMyBuild, patchDiff, patchQuery, usedNames]);

  useEffect(() => {
    if (!patchOpen || patchDiff || patchError) return;
    let active = true;
    Promise.all([
      loadCraftDb('0_5'), loadCraftDb('1_0'),
      loadFullPob2Bundle('0_5'), loadFullPob2Bundle('1_0'),
    ]).then(([legacyDb, releaseDb, legacyBundle, releaseBundle]) => {
      if (!active) return;
      setPatchDiff(compareCraftCatalogVersions(
        craftCatalog(legacyDb, legacyBundle),
        craftCatalog(releaseDb, releaseBundle),
      ));
    }).catch((error) => {
      if (active) setPatchError(error instanceof Error ? error.message : String(error));
    });
    return () => { active = false; };
  }, [patchDiff, patchError, patchOpen]);

  function inspect(entry: CatalogEntry) {
    setDetail(entry);
    const selected = entry.kind === 'base' ? db.bases.find(b => b.id === entry.id) : null;
    if (selected && isCraftBase(selected) && selected.id !== base?.id) {
      setPoolQuery('');
      onChange({ ...selection, baseId: selected.id, targetModIds: [] });
    }
  }
  function changeLevel(ilvl: number) {
    if (!base) return;
    const valid = new Set(eligibleCraftMods(db, base.id, ilvl).map(m => m.id));
    onChange({ ...selection, ilvl, targetModIds: selection.targetModIds.filter(id => valid.has(id)) });
  }
  function toggleTarget(mod: CraftMod) {
    const withoutGroup = targets.filter(other => other.group !== mod.group);
    const next = targets.includes(mod) ? withoutGroup : [...withoutGroup, mod];
    onChange({ ...selection, targetModIds: next.map(m => m.id) });
  }

  const isExpert = store.displayPrefs?.uiMode === 'expert';
  return <section className="craft-db" aria-label="통합 제작 데이터베이스">
    <section className="panel">
      <header className="panel-header"><h2 className="panel-title">제작 옵션 도감 · 베이스 및 옵션 사전</h2>
        <span className="panel-hint">{db.releaseSource ? `${db.releaseSource.gameVersion} · ${CRAFT_PROVENANCE_BADGE_KO}` : isExpert ? '0.5 제작 시뮬레이션 · PoB2 ' + db.pob2Commit.slice(0, 7) : '0.5 제작 데이터'}</span></header>
      <div className="panel-body">
        <div className="craft-db-search">
          <label className="craft-search-box"><Search size={16} aria-hidden="true" />
            <input className="input" aria-label="제작 옵션 도감 검색" placeholder={kind === 'area' ? '구역·보스 영문명 또는 한글 목표' : '한글·영문 이름 또는 옵션 검색'}
              value={query} onChange={e => { setQuery(e.target.value); setOffset(0); setDetail(null); }} /></label>
          <select className="select" aria-label="데이터 종류" value={kind} onChange={e => {
            setKind(e.target.value as CraftKind | ''); setOffset(0); setDetail(null);
          }}>
            <option value="">모든 종류</option>
            {Object.entries(CRAFT_KINDS).map(([key, name]) => <option value={key} key={key}>{name}</option>)}
          </select>
        </div>
        <details open={patchOpen} onToggle={(event) => setPatchOpen(event.currentTarget.open)}>
          <summary>0.5 → 1.0 데이터 차이와 내 빌드 영향</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {!patchDiff && !patchError && <p role="status">두 버전의 베이스·옵션·젬 데이터를 필요할 때만 읽고 있습니다.</p>}
            {patchError && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <p role="alert" style={{ margin: 0 }}>마지막 정상 제작 DB를 유지합니다. 비교 데이터 로드 실패: {patchError}</p>
                <button type="button" className="btn btn-sm" onClick={() => setPatchError('')}>다시 시도</button>
              </div>
            )}
            {patchDiff && <>
              <div className="quiet-toolbar" style={{ padding: 0 }}>
                <input className="input" type="search" aria-label="패치 차이 검색" placeholder="한글·영문 이름, 효과, 상태 검색"
                  value={patchQuery} onChange={event => setPatchQuery(event.target.value)} />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={onlyMyBuild}
                  onChange={event => setOnlyMyBuild(event.target.checked)} />현재 빌드의 젬·장비만</label>
                <span className="tag tag-quiet">{visiblePatchDiff.length.toLocaleString()}건</span>
              </div>
              <p className="panel-hint">수치·효과 변경, 번역만 변경, 신규, 삭제, 공식 이름 변경을 분리합니다. 삭제 항목은 이름이 비슷해도 자동 대체하지 않습니다.</p>
              <div style={{ overflow: 'auto', maxHeight: 320 }}><table className="data-table compact">
                <thead><tr><th>상태</th><th>종류</th><th>0.5</th><th>1.0</th><th>근거</th></tr></thead>
                <tbody>{visiblePatchDiff.slice(0, 200).map((difference) => <tr key={difference.key}>
                  <td><span className={`tag ${difference.status === 'removed' ? 'tag-crimson' : difference.status === 'added' ? 'tag-jade' : 'tag-gold'}`}>
                    {{ added: '신규', removed: '삭제', changed: '효과 변경', renamed: '이름 변경', translation: '번역 변경' }[difference.status]}</span></td>
                  <td>{CRAFT_KINDS[difference.kind]}</td><td>{difference.previous?.nameKo ?? difference.previous?.nameEn ?? '—'}</td>
                  <td>{difference.current?.nameKo ?? difference.current?.nameEn ?? '—'}</td><td className="panel-hint">{difference.reasonKo}</td>
                </tr>)}</tbody>
              </table></div>
              {visiblePatchDiff.length > 200 && <p className="panel-hint">처음 200건만 표시합니다. 검색어 또는 내 빌드 필터로 좁히세요.</p>}
            </>}
          </div>
        </details>
        {results.length ? <>
          <div className="craft-db-results" aria-label="통합 DB 검색 결과">
            {results.slice(offset, offset + PAGE).map(e => <button type="button" key={e.kind + e.id}
              aria-pressed={e.kind === 'base' ? e.id === selection.baseId : detail?.id === e.id && detail?.kind === e.kind}
              className="craft-hit" onClick={() => inspect(e)}>
              <span className="craft-hit-type">{CRAFT_KINDS[e.kind]}</span>
              <span>{label(e)}{e.nameKo && e.nameKo !== e.nameEn && <small lang="en">{e.nameEn}</small>}
                {e.kind === 'area' && <small>{e.detail.split('\n')[0]}</small>}
              </span>
            </button>)}
          </div>
          <div className="craft-db-pages"><span className="num">{offset + 1}–{Math.min(offset + PAGE, results.length)} / {results.length.toLocaleString()}</span>
            <button className="btn btn-sm" type="button" disabled={!offset} onClick={() => setOffset(offset - PAGE)}>이전</button>
            <button className="btn btn-sm" type="button" disabled={offset + PAGE >= results.length} onClick={() => setOffset(offset + PAGE)}>다음</button>
          </div>
        </> : <p role="status">검색 결과가 없습니다.</p>}
        {detail && <article className="craft-hit-detail" aria-label="선택한 검색 결과">
          <strong>{label(detail)}</strong>{label(detail) !== detail.nameEn && <small>{detail.nameEn}</small>}
          {quote && <p className="craft-quote">
            {store.marketRates.isLive ? '최근 시세' : '참고 스냅샷'} · {quote.toLocaleString()} 엑잘
            <small>{store.selectedLeague} · {store.marketRates.source}</small>
          </p>}
          <div style={{ display: 'grid', gap: 3, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5, margin: '6px 0' }}>
            {detail.detail.split('\n').filter((line) => line.trim().length > 0).map((line, idx) => (
              <div key={idx}>{line}</div>
            ))}
          </div>
          {detail.kind === 'gem' && <button type="button" className="btn btn-sm" onClick={() => {
            store.setBuildSubTab('skills'); store.setActiveView('build');
          }}>내 빌드 젬 편집기로 이동</button>}
          {(detail.kind === 'area' || detail.kind === 'boss') && <button type="button" className="btn btn-sm" onClick={() => {
            store.setCampaignSubTab('campaign'); store.setActiveView('campaign');
          }}>캠페인·구역 기록으로 이동</button>}
          {detail.kind === 'base' && selection.baseId !== detail.id && (
            <p className="panel-hint" style={{ color: 'var(--gold-bright)' }}>
              이 베이스는 제작 시뮬레이터 옵션 풀이 지원되지 않는 특수 베이스입니다.
            </p>
          )}
        </article>}
      </div>
    </section>
    {base && <section className="panel">
      <header className="panel-header"><div><div className="craft-hit-type">{pobItemTypeKo(base.slot)}</div>
        <h2 className="panel-title">{base.nameKo ?? base.nameEn}</h2></div>
        <button type="button" className="btn btn-primary" onClick={onSimulate}>
          {base.probabilityModel === 'unavailable' ? '목표 옵션 계획으로 열기' : '제작 시뮬레이터로 열기'}
        </button>
      </header>
      <div className="panel-body">
        <details>
          <summary>완성 아이템 원문에서 목표 옵션 역산</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            <textarea className="textarea mono" rows={6} aria-label="완성 아이템 원문"
              placeholder="게임에서 복사한 아이템 원문을 사용자가 직접 붙여넣으세요."
              value={reverseText} onChange={event => setReverseText(event.target.value)} />
            <div className="craft-db-links"><button type="button" className="btn btn-sm" onClick={() => {
              const headerLines = reverseText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 12);
              const matchedBase = db.bases.find(
                (candidate) =>
                  isCraftBase(candidate) &&
                  headerLines.some(
                    (line) =>
                      line.localeCompare(candidate.nameEn, undefined, { sensitivity: 'accent' }) === 0 ||
                      Boolean(candidate.nameKo && line === candidate.nameKo),
                  ),
              );
              const targetBase = matchedBase ?? base;
              const inferred = inferCraftTargetsFromItemText(db, reverseText, targetBase.id);
              if (!inferred.targetModIds.length) {
                setReverseMessage(`확정적으로 일치한 옵션이 없습니다. 미일치 ${inferred.unmatchedLines.length}줄 · 모호 ${inferred.ambiguousLines.length}줄`);
                return;
              }
              const nextIlvl = inferred.extractedItemLevel
                ? Math.max(inferred.extractedItemLevel, inferred.minimumIlvl ?? 1)
                : Math.max(selection.ilvl, inferred.minimumIlvl ?? 1);
              onChange({ baseId: targetBase.id, ilvl: Math.min(100, nextIlvl), targetModIds: inferred.targetModIds.slice(0, 6) });
              const switchedNote = targetBase.id !== base.id ? ` (${targetBase.nameKo ?? targetBase.nameEn} 베이스로 자동 전환)` : '';
              const ilvlNote = inferred.extractedItemLevel ? ` · 원문 iLv ${inferred.extractedItemLevel} 적용` : '';
              setReverseMessage(`${inferred.targetModIds.length}개 목표를 찾았습니다${switchedNote}${ilvlNote}. 최소 iLv ${inferred.minimumIlvl ?? '미상'} · 미일치 ${inferred.unmatchedLines.length}줄 · 모호 ${inferred.ambiguousLines.length}줄은 자동 대체하지 않았습니다.`);
            }}>확정 일치 옵션을 목표로 적용</button></div>
            {reverseMessage && <p className="panel-hint" role="status">{reverseMessage}</p>}
          </div>
        </details>
        <div className="craft-db-controls">
          <label>아이템 레벨 <output className="num">{selection.ilvl}</output>
            <input type="range" aria-label="아이템 레벨" min={1} max={100} value={selection.ilvl}
              onChange={e => changeLevel(e.target.valueAsNumber)} /></label>
          <input className="input" aria-label="베이스 옵션 필터" placeholder="이 베이스의 옵션 필터" value={poolQuery}
            onChange={e => setPoolQuery(e.target.value)} />
        </div>
        <p className="panel-hint">접두·접미 각 {affixesPerSide(base)}개까지 선택하세요. 같은 그룹의 티어를 고르면 이전 선택을 교체합니다.
          {base.probabilityModel === 'unavailable'
            ? ` 후보·접두/접미·요구 아이템 레벨은 ${sourceVersion} 공식 베이스별 옵션 데이터 기준이며 결과 확률은 제공하지 않습니다.`
            : base.probabilityModel === 'pob2-level-model'
              ? ` ${CRAFT_PROVENANCE_BADGE_KO}`
              : ''}</p>
        <div className="craft-db-targets" aria-label="목표 옵션">
          <strong>목표 {targets.length}개</strong>
          {targets.map(m => <button type="button" className="btn btn-sm" key={m.id} onClick={() => toggleTarget(m)}>
            {m.stats.find(s => s.textKo)?.textKo ?? m.lines[0]} · {m.tier ? 'T' + m.tier : m.affix} ×
          </button>)}
        </div>
        <p className="panel-hint">거래 검색은 {store.selectedLeague}의 매물을 가격순으로 엽니다. {base.nameKo ? '베이스와 선택한 옵션으로 검색합니다.' : '카카오 거래소는 한글 베이스명이 없어 장비 종류와 옵션으로 검색합니다.'} 상위 티어 매물 표시는 거래 필터가 있는 T1·T2 그룹에 붙습니다. 수치와 실거래 가격은 매물에서 확인하세요.</p>
        {(!targets.length || targets.every(t => t.stats.some(s => s.tradeHash))) ? <div className="craft-db-links">{[true, false].map(ko => (
          <button
            type="button"
            key={String(ko)}
            className="btn btn-sm"
            onClick={() => void openAllowedExternalUrl(craftTradeUrl(store.selectedLeague, base, targets, ko))}
          >
            {ko ? '카카오' : '글로벌'} 거래소
          </button>
        ))}</div> : (
          <p className="panel-hint" role="status">
            선택한 목표 옵션 중 공식 거래소 스탯 ID가 매핑되지 않은 항목이 있어 바로 검색 버튼을 숨겼습니다. 개별 옵션 카드의 [카카오 매물 / 글로벌 매물] 버튼을 이용하세요.
          </p>
        )}
        <div className="craft-pools">
          {(['Prefix', 'Suffix'] as const).map(type => {
            const included = groups.filter(group => group[0].type === type);
            return <section key={type}><h3>{type === 'Prefix' ? '접두' : '접미'} <small className="num">{included.reduce((n,g) => n + g.length, 0)}개</small></h3>
              {included.length === 0 && <p className="panel-hint">조건에 맞는 옵션이 없습니다.</p>}
              {included.map(group => {
                const first = group[0];
                const matches = group.flatMap(m => m.stats).flatMap(stat => {
                  if (!stat.tradeHash) return [];
                  const probe = weights.get('explicit.stat_' + stat.tradeHash);
                  return probe && stat.textEn && statShape(probe.sampleLine) === statShape(stat.textEn) ? [probe] : [];
                });
                const probes = [...new Set(matches)];
                const searchable = first.stats.some(s => Boolean(s.tradeHash));
                const highTier = group.some(m => m.tier !== null && m.tier <= 2);
                const market = !searchable ? '시세 근거 부족' : highTier ? '상위 티어 매물 비교' : '일반 매물 비교';
                return <details key={first.group} className="craft-mod-group">
                  <summary>
                    <span>{first.stats.find(s => s.textKo)?.textKo ?? first.lines[0]}</span>
                    <small>{isExpert ? `${first.group} · ` : ''}{group.length}종 · {market}</small>
                  </summary>
                  <div className="craft-mod-details">
                    {(probes.length > 0 || store.pob2Bundle?.tree.version === '0_5') && (
                      <p className="craft-impact">{probes.length
                        ? probes.map(p => p.sampleLine + ' 간이 계산 · DPS ' + sign(p.dpsGainPct) + ' · EHP ' + sign(p.ehpGainPct)).join(' / ')
                        : '이 그룹에 해당하는 빌드 측정 항목 없음'}</p>
                    )}
                    {isExpert && <p className="panel-hint">{first.modTags.join(' · ')}</p>}
                    {searchable && <div className="craft-db-links">{[true, false].map(ko => (
                      <button
                        type="button"
                        key={String(ko)}
                        className="btn btn-sm btn-ghost"
                        onClick={() => void openAllowedExternalUrl(craftTradeUrl(store.selectedLeague, base, [first], ko))}
                      >
                        {ko ? '카카오 매물' : '글로벌 매물'}
                      </button>
                    ))}</div>}
                    {group.map(m => {
                      const selected = targets.includes(m);
                      const full = !targets.some(t => t.group === m.group) && targets.filter(t => t.type === m.type).length >= affixesPerSide(base);
                      const koLine = m.stats.map(s => s.textKo).filter(Boolean).join(' / ');
                      return <label key={m.id} className="craft-mod-tier">
                        <input type="checkbox" checked={selected} disabled={full}
                          aria-label={(koLine || m.lines.join(' / ')) + ' 목표 옵션'} onChange={() => toggleTarget(m)} />
                        <span><b>{m.tier ? 'T' + m.tier : '티어 미확정'}</b> · iLv {m.level}
                          <small>{koLine || m.lines.join(' / ')}</small></span>
                      </label>;
                    })}
                  </div>
                </details>;
              })}
            </section>;
          })}
        </div>
      </div>
    </section>}
  </section>;
}
