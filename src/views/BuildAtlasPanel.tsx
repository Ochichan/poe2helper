import { useMemo, useState } from 'react';
import { Check, RotateCcw, Search } from 'lucide-react';
import {
  ATLAS_SOURCE,
  ATLAS_TREE_BRANCHES,
  POE2_ATLAS_NODES,
  migrateAtlasNodeIds,
  summarizeAtlasBonuses,
  tryToggleAtlasNodeWithDeps,
  type AtlasTreeBranchId,
} from '../data/poe2AtlasTree';
import type { AppStore } from '../store/useAppStore';
import { localizePoe2StatKo } from '../utils/pob2Ko';

interface BuildAtlasPanelProps {
  store: AppStore;
}

const ATLAS_KIND_KO: Record<string, string> = {
  keystone: '키스톤',
  notable: '주요',
  small: '일반',
};

export function BuildAtlasPanel({ store }: BuildAtlasPanelProps) {
  const isExpert = store.displayPrefs?.uiMode === 'expert';
  const [branch, setBranch] = useState<AtlasTreeBranchId>('atlas');
  const [query, setQuery] = useState('');
  const [allocationErrorKo, setAllocationErrorKo] = useState<string | null>(null);
  const selectedIds = store.pob2State.atlasNodeIds ?? [];
  const migration = useMemo(() => migrateAtlasNodeIds(selectedIds), [selectedIds]);
  const selectedSet = useMemo(() => new Set(migration.canonicalIds), [migration.canonicalIds]);
  const summary = useMemo(() => summarizeAtlasBonuses(selectedIds), [selectedIds]);
  const branchDef = ATLAS_TREE_BRANCHES.find((entry) => entry.id === branch) ?? ATLAS_TREE_BRANCHES[0];
  const branchNodes = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return POE2_ATLAS_NODES.filter(
      (node) =>
        node.branch === branch &&
        (!needle ||
          node.nameEn.toLowerCase().includes(needle) ||
          node.nameKo.toLowerCase().includes(needle) ||
          node.gameId.toLowerCase().includes(needle) ||
          node.id === needle ||
          node.stats.some(
            (s) => s.toLowerCase().includes(needle) || localizePoe2StatKo(s).toLowerCase().includes(needle),
          )),
    );
  }, [branch, query]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <section className="metric-strip" aria-label="아틀라스 패시브 원본 및 배정 현황">
        <div className="metric-cell">
          <span className="kpi-label">배정된 아틀라스 패시브</span>
          <span className="kpi-value gold">{summary.totalPoints} P</span>
          <span className="kpi-meta">선택 노드까지 원본 연결 경로를 자동 배정</span>
        </div>
        <div className="metric-cell">
          <span className="kpi-label">현재 트리</span>
          <span className="kpi-value">{branchDef.labelKo} {summary.byBranch[branch]} P</span>
          <span className="kpi-meta">{branchDef.labelEn} · 표시 노드 {branchNodes.length}개</span>
        </div>
        <div className="metric-cell">
          <span className="kpi-label">기준 버전</span>
          <span className="kpi-value jade">PoE 2 {ATLAS_SOURCE.gameVersion}</span>
          <span className="kpi-meta">{ATLAS_SOURCE.nodeCount}개 노드 · 최단 경로 자동 연결</span>
        </div>
      </section>

      <section className="panel" aria-label="PoE 2 아틀라스 패시브 트리">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {ATLAS_TREE_BRANCHES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`filter-chip ${branch === entry.id ? 'active' : ''}`}
                onClick={() => {
                  setBranch(entry.id);
                  setAllocationErrorKo(null);
                }}
              >
                {entry.labelKo} <span className="num">({summary.byBranch[entry.id]}P)</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setAllocationErrorKo(null);
              store.resetPob2AtlasTree();
            }}
            disabled={selectedIds.length === 0}
          >
            <RotateCcw size={12} />
            아틀라스 초기화
          </button>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              <strong>{branchDef.labelKo}</strong> — {branchDef.descKo}. 노드를 클릭하면 고정 원본의 최단 연결 경로를 함께 배정합니다.
            </div>
            {isExpert && (
              <span className="tag tag-quiet" style={{ fontSize: 10.5 }} title={ATLAS_SOURCE.url}>
                ExileData {ATLAS_SOURCE.gameVersion} · ZIP {ATLAS_SOURCE.artifactSha256.slice(0, 8)} · 인게임 포인트 한도는 별도 확인
              </span>
            )}
          </div>

          <label style={{ position: 'relative', display: 'block' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 9, color: 'var(--text-muted)' }} />
            <input
              className="input"
              style={{ width: '100%', paddingLeft: 31 }}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="아틀라스 노드 이름 또는 효과 검색"
              aria-label="아틀라스 노드 검색"
            />
          </label>

          {summary.unmappedLegacyIds.length > 0 && (
            <div role="status" style={{ fontSize: 12.5, color: 'var(--gold-bright)' }}>
              이전 트리 선택 {summary.unmappedLegacyIds.length}개는 1.0.0.1 노드와 검증된 대응이 없어 보존만 했습니다. 실제 노드를 다시 선택하거나 초기화하세요.
            </div>
          )}
          {allocationErrorKo && <div role="alert" style={{ fontSize: 12.5, color: '#f29b9b' }}>{allocationErrorKo}</div>}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))', gap: 9 }}>
            {branchNodes.map((node) => {
              const active = selectedSet.has(node.id);
              const preview = active ? null : tryToggleAtlasNodeWithDeps(selectedIds, node.id);
              const pathLength = preview?.addedIds.length ?? 0;
              return (
                <button
                  key={node.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    const check = tryToggleAtlasNodeWithDeps(selectedIds, node.id);
                    setAllocationErrorKo(check.changed ? null : check.errorKo ?? null);
                    if (check.changed) store.togglePob2AtlasNode(node.id);
                  }}
                  style={{
                    textAlign: 'left',
                    border: `1px solid ${active ? (node.kind === 'keystone' ? 'var(--gold)' : 'var(--jade)') : 'var(--border-subtle)'}`,
                    borderRadius: 8,
                    padding: '10px 12px',
                    background: active ? 'rgba(71, 201, 148, 0.09)' : 'rgba(255,255,255,0.02)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                    color: 'inherit',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span className="plain-check-box" aria-hidden="true">{active && <Check size={10} strokeWidth={3} />}</span>
                      <strong style={{ fontSize: 13.5, color: node.kind === 'keystone' ? 'var(--gold-bright)' : 'var(--text-primary)' }}>
                        {node.nameEn}
                      </strong>
                    </span>
                    <span className={`tag ${active ? 'tag-jade' : 'tag-quiet'}`}>{ATLAS_KIND_KO[node.kind] ?? node.kind}</span>
                  </div>
                  {(isExpert || (!active && pathLength > 1)) && (
                    <div className="num" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {isExpert ? `#${node.id} · ${node.gameId}` : ''}
                      {!active && pathLength > 1 ? `${isExpert ? ' · ' : ''}경로 ${pathLength}P` : ''}
                    </div>
                  )}
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                    {node.stats.map((line) => <div key={line}>• {localizePoe2StatKo(line)}</div>)}
                  </div>
                </button>
              );
            })}
          </div>
          {branchNodes.length === 0 && <div style={{ color: 'var(--text-muted)' }}>검색 결과가 없습니다.</div>}
        </div>
      </section>
    </div>
  );
}
