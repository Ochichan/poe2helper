import { useMemo, useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import {
  ATLAS_TREE_BRANCHES,
  POE2_ATLAS_NODES,
  summarizeAtlasBonuses,
  type AtlasTreeBranchId,
} from '../data/poe2AtlasTree';
import type { AppStore } from '../store/useAppStore';

interface BuildAtlasPanelProps {
  store: AppStore;
}

export function BuildAtlasPanel({ store }: BuildAtlasPanelProps) {
  const [branch, setBranch] = useState<AtlasTreeBranchId>('core');
  const selectedIds = store.pob2State.atlasNodeIds ?? [];
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const summary = useMemo(() => summarizeAtlasBonuses(selectedIds), [selectedIds]);

  const branchDef = ATLAS_TREE_BRANCHES.find((b) => b.id === branch) ?? ATLAS_TREE_BRANCHES[0];
  const branchNodes = useMemo(
    () => POE2_ATLAS_NODES.filter((n) => n.branch === branch),
    [branch],
  );
  const nodeNameMap = useMemo(() => new Map(POE2_ATLAS_NODES.map((n) => [n.id, n.nameKo])), []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <section className="metric-strip" aria-label="아틀라스 패시브 누적 보너스">
        <div className="metric-cell">
          <span className="kpi-label">아틀라스 투자 포인트</span>
          <span className="kpi-value gold">{summary.totalPoints} P</span>
          <span className="kpi-meta">핵심 {summary.byBranch.core}/40 · 보스 {summary.byBranch.boss}/10</span>
        </div>
        <div className="metric-cell">
          <span className="kpi-label">경로석 · 무리 · 석판</span>
          <span className="kpi-value">+{summary.waystoneDropPct}%</span>
          <span className="kpi-meta">무리 규모 +{summary.packSizePct}% · 석판 효과 +{summary.tabletEffectPct}%</span>
        </div>
        <div className="metric-cell">
          <span className="kpi-label">수량 · 희귀도 · 리그 보상</span>
          <span className="kpi-value jade">+{summary.itemRarityPct}% 희귀</span>
          <span className="kpi-meta">수량 +{summary.itemQuantityPct}% · 보스 +{summary.bossLootPct}% · 리그 +{summary.leagueLootPct}%</span>
        </div>
      </section>

      <section className="panel" aria-label="PoE 2 아틀라스 패시브 트리">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {ATLAS_TREE_BRANCHES.map((b) => {
              const used = summary.byBranch[b.id];
              return (
                <button
                  key={b.id}
                  type="button"
                  className={`filter-chip ${branch === b.id ? 'active' : ''}`}
                  onClick={() => setBranch(b.id)}
                >
                  {b.labelKo} <span className="num">({used}/{b.maxPoints})</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => store.resetPob2AtlasTree()}
            disabled={selectedIds.length === 0}
          >
            <RotateCcw size={12} />
            아틀라스 초기화
          </button>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            <strong>{branchDef.labelKo}</strong> — {branchDef.descKo} (할당 {summary.byBranch[branchDef.id]} / {branchDef.maxPoints}P · 클릭하면 선행 노드와 함께 자동 배정/해제됩니다)
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 10 }}>
            {branchNodes.map((node) => {
              const active = selectedSet.has(node.id);
              const reqNames = (node.requires ?? []).map((id) => nodeNameMap.get(id) ?? id);
              return (
                <button
                  key={node.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => store.togglePob2AtlasNode(node.id)}
                  style={{
                    textAlign: 'left',
                    border: `1px solid ${active ? (node.kind === 'keystone' ? 'var(--gold)' : 'var(--jade)') : 'var(--border-subtle)'}`,
                    borderRadius: 8,
                    padding: '11px 13px',
                    background: active
                      ? node.kind === 'keystone'
                        ? 'rgba(212, 168, 83, 0.12)'
                        : 'rgba(71, 201, 148, 0.09)'
                      : 'rgba(255,255,255,0.02)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    color: 'inherit',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span
                        className="plain-check-box"
                        style={{
                          borderColor: active ? 'var(--jade)' : undefined,
                          background: active ? 'var(--jade)' : undefined,
                          color: '#0b0e14',
                        }}
                        aria-hidden="true"
                      >
                        {active && <Check size={10} strokeWidth={3} />}
                      </span>
                      <strong style={{ fontSize: 13.5, color: node.kind === 'keystone' ? 'var(--gold-bright)' : 'var(--text-primary)' }}>
                        {node.nameKo}
                      </strong>
                    </span>
                    <span className={`tag num ${active ? 'tag-jade' : 'tag-quiet'}`}>{node.cost}P</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {node.nameEn}
                    {reqNames.length > 0 && ` · 선행: ${reqNames.join(', ')}`}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                    {node.statsKo.map((line) => (
                      <div key={line}>• {line}</div>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
