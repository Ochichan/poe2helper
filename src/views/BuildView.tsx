import { useState } from 'react';
import { Check, Download, ExternalLink, FileCode2, Share2, Upload } from 'lucide-react';
import { META_RANKER_REFS, PASSIVE_TREE_EDGES, PASSIVE_TREE_NODES } from '../data/buildData';
import { parseOfficialBuildJson, parsePoe2RichText } from '../engine/buildCalcEngine';
import type { AppStore } from '../store/useAppStore';

interface BuildViewProps {
  store: AppStore;
}

const NODE_KIND_LABEL = {
  start: '시작점',
  ascendancy: '전직 핵심',
  notable: '주요 노드',
  keystone: '키스톤',
  jewel: '1.0 주얼 소켓',
} as const;

export function BuildView({ store }: BuildViewProps) {
  const [hoveredNodeId, setHoveredNodeId] = useState<string>('n-asc-1');
  const [treeZoom, setTreeZoom] = useState<number>(1);
  const [selectedIntervalIdx, setSelectedIntervalIdx] = useState<number>(0);
  const [buildFileName, setBuildFileName] = useState<string>('varashta-1.0-kr.build');
  const [importTextOpen, setImportTextOpen] = useState<boolean>(false);
  const [importDraft, setImportDraft] = useState<string>('');

  const calc = store.buildCalc;
  const res = store.buildCalcResult;
  const focusedNode = PASSIVE_TREE_NODES.find((n) => n.id === hoveredNodeId) ?? PASSIVE_TREE_NODES[1];
  const guide = store.officialBuildGuide;
  const activeInterval = guide.level_intervals[selectedIntervalIdx] ?? guide.level_intervals[0];

  const updateCalc = <K extends keyof typeof calc>(key: K, val: (typeof calc)[K]) => {
    store.setBuildCalc((prev) => ({ ...prev, [key]: val }));
  };

  const updateSupportMore = (idx: number, val: number) => {
    store.setBuildCalc((prev) => {
      const next = [...prev.supportMorePcts] as [number, number, number, number, number];
      next[idx] = val;
      return { ...prev, supportMorePcts: next };
    });
  };

  const toggleAura = (auraId: string) => {
    store.setBuildCalc((prev) => ({
      ...prev,
      auras: prev.auras.map((a) => (a.id === auraId ? { ...a, active: !a.active } : a)),
    }));
  };

  const updateIntervalField = (
    field: 'skills_note' | 'weapon_note' | 'armour_note' | 'ring_amulet_note',
    val: string,
  ) => {
    store.setOfficialBuildGuide((prev) => ({
      ...prev,
      level_intervals: prev.level_intervals.map((iv, i) =>
        i === selectedIntervalIdx ? { ...iv, [field]: val } : iv,
      ),
    }));
  };

  const appendMarkup = (
    field: 'skills_note' | 'weapon_note' | 'armour_note' | 'ring_amulet_note',
    tag: 'red' | 'gold' | 'b',
  ) => {
    const sample = tag === 'red' ? '<red>{ 저항 75% 캡 확인 }' : tag === 'gold' ? '<gold>{ 핵심 스왑 }' : '<b>{ 강조 }';
    updateIntervalField(field, `${activeInterval[field]} ${sample}`.trim());
  };

  const handleImportBuildJson = () => {
    const parsed = parseOfficialBuildJson(importDraft);
    if (!parsed) {
      store.pushToast('crimson', '.build JSON 형식 오류', '공식 PoE 2 .build 파일 내용을 확인해 주세요.');
      return;
    }
    store.setOfficialBuildGuide(parsed);
    setSelectedIntervalIdx(0);
    setImportTextOpen(false);
    setImportDraft('');
    store.pushToast('jade', '공식 .build 가이드 불러오기 완료', parsed.name);
  };

  const renderRichPreview = (text: string) => {
    const segs = parsePoe2RichText(text);
    return segs.map((seg, i) => {
      if (seg.style === 'red') {
        return (
          <span key={i} style={{ color: '#f39595', fontWeight: 700 }}>
            {seg.text}
          </span>
        );
      }
      if (seg.style === 'gold') {
        return (
          <span key={i} style={{ color: 'var(--gold-bright)', fontWeight: 700 }}>
            {seg.text}
          </span>
        );
      }
      if (seg.style === 'bold') {
        return (
          <strong key={i} style={{ color: 'var(--text-primary)' }}>
            {seg.text}
          </strong>
        );
      }
      return <span key={i}>{seg.text}</span>;
    });
  };

  return (
    <div className="view-container">
      {/* Focused Header */}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {store.buildSubTab === 'tree'
              ? '패시브 트리 · 내 빌드 스냅샷'
              : store.buildSubTab === 'calc'
                ? '1.0 DPS · 생존 · 정신력 계산기'
                : '공식 .build 한글 인게임 가이드'}
          </h1>
          <div className="inline-summary">
            <span>
              <strong>{calc.ascendancyKo}</strong> · {calc.classNameKo} {calc.level}레벨
            </span>
            {store.buildSubTab === 'tree' ? (
              <>
                <span className="inline-dot" />
                <span>
                  초당 피해 <strong className="num gold">{res.effectiveDps.toLocaleString()}</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  유효 체력 <strong className="num jade">{res.overallEhp.toLocaleString()}</strong>
                </span>
              </>
            ) : (
              <>
                <span className="inline-dot" />
                <span>1.0 패시브 트리 치확 0% 모델 · 주얼 소켓 60개 군집 반영</span>
              </>
            )}
          </div>
        </div>

        <div className="page-actions">
          <div className="segmented" role="tablist" aria-label="빌드 도구 전환">
            <button
              type="button"
              role="tab"
              aria-selected={store.buildSubTab === 'tree'}
              className={`segmented-btn ${store.buildSubTab === 'tree' ? 'active' : ''}`}
              onClick={() => store.setBuildSubTab('tree')}
            >
              패시브 트리 · 스냅샷
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={store.buildSubTab === 'calc'}
              className={`segmented-btn ${store.buildSubTab === 'calc' ? 'active' : ''}`}
              onClick={() => store.setBuildSubTab('calc')}
            >
              DPS · 생존 계산기
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={store.buildSubTab === 'guide'}
              className={`segmented-btn ${store.buildSubTab === 'guide' ? 'active' : ''}`}
              onClick={() => store.setBuildSubTab('guide')}
            >
              .build 인게임 가이드
            </button>
          </div>

          {store.buildSubTab === 'guide' ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void store.saveOfficialBuildToDisk(buildFileName)}
            >
              <Download size={14} />
              .build 저장
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                void store.publishSharedItem(
                  'snapshot',
                  `${calc.buildName} (${calc.level}레벨)`,
                  `초당 피해 ${res.effectiveDps.toLocaleString()} · 유효 체력 ${res.overallEhp.toLocaleString()} · 핵심 노드 ${res.allocatedCount}개`,
                  { allocatedNodes: store.allocatedNodes, buildCalc: calc },
                )
              }
            >
              <Share2 size={14} />
              파티에 빌드 공유
            </button>
          )}
        </div>
      </div>

      {/* Sub-tab 1: PoE Ninja Style Interactive Passive Tree + Build Snapshot */}
      {store.buildSubTab === 'tree' && (
        <>
          <div className="equal-split">
            <section className="panel stretch-panel" aria-label="인터랙티브 패시브 트리 별자리">
              <div className="panel-header">
                <h2 className="panel-title">패시브 핵심 군집 · 1.0 주얼 소켓 맵</h2>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                  <span className="panel-hint">노드 클릭 ({res.allocatedCount}/{PASSIVE_TREE_NODES.length})</span>
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2,
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 6,
                      padding: 2,
                    }}
                    role="group"
                    aria-label="트리 확대 축소"
                  >
                    <button
                      type="button"
                      className="tree-zoom-btn"
                      onClick={() => setTreeZoom((z) => Math.max(0.85, Math.round((z - 0.15) * 100) / 100))}
                      aria-label="축소"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      className="tree-zoom-btn num"
                      onClick={() => setTreeZoom(1)}
                      aria-label="배율 초기화"
                    >
                      {Math.round(treeZoom * 100)}%
                    </button>
                    <button
                      type="button"
                      className="tree-zoom-btn"
                      onClick={() => setTreeZoom((z) => Math.min(1.3, Math.round((z + 0.15) * 100) / 100))}
                      aria-label="확대"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <div className="tree-canvas-wrap panel-grow">
                <svg
                  viewBox="0 0 540 302"
                  width="100%"
                  style={{ display: 'block', height: 302 }}
                  role="img"
                  aria-label="패시브 트리 노드 맵"
                >
                  <g transform={`translate(${270 * (1 - treeZoom)} ${151 * (1 - treeZoom)}) scale(${treeZoom})`}>
                    {/* Subtle authentic PoE passive-wheel concentric arcs & cardinal spokes */}
                    <circle cx={270} cy={158} r={58} fill="none" stroke="#232c3d" strokeWidth={1} strokeDasharray="3 5" />
                    <circle cx={270} cy={158} r={116} fill="none" stroke="#1e2636" strokeWidth={1} strokeDasharray="4 6" />
                    <circle cx={270} cy={158} r={178} fill="none" stroke="#1b2230" strokeWidth={1} />
                    {/* Minor PoE constellation cluster arcs around major hubs */}
                    <circle cx={270} cy={90} r={24} fill="none" stroke="#242e40" strokeWidth={1} strokeOpacity={0.6} />
                    <circle cx={112} cy={158} r={24} fill="none" stroke="#242e40" strokeWidth={1} strokeOpacity={0.6} />
                    <circle cx={428} cy={158} r={24} fill="none" stroke="#242e40" strokeWidth={1} strokeOpacity={0.6} />
                    <circle cx={270} cy={230} r={24} fill="none" stroke="#242e40" strokeWidth={1} strokeOpacity={0.6} />

                    {/* Layer 1: Connection edges + authentic PoE small travel passives */}
                    {PASSIVE_TREE_EDGES.map(([aId, bId]) => {
                      const a = PASSIVE_TREE_NODES.find((n) => n.id === aId)!;
                      const b = PASSIVE_TREE_NODES.find((n) => n.id === bId)!;
                      const active = store.allocatedNodes.includes(aId) && store.allocatedNodes.includes(bId);
                      const mx1 = a.x + (b.x - a.x) * 0.36;
                      const my1 = a.y + (b.y - a.y) * 0.36;
                      const mx2 = a.x + (b.x - a.x) * 0.64;
                      const my2 = a.y + (b.y - a.y) * 0.64;
                      return (
                        <g key={`${aId}-${bId}`}>
                          <line
                            x1={a.x}
                            y1={a.y}
                            x2={b.x}
                            y2={b.y}
                            stroke={active ? '#d4a853' : '#4a5772'}
                            strokeWidth={active ? 2.2 : 1.15}
                            strokeOpacity={active ? 0.84 : 0.28}
                          />
                          <circle
                            cx={mx1}
                            cy={my1}
                            r={2.8}
                            fill={active ? '#d4a853' : '#161d29'}
                            stroke={active ? '#f5dfaa' : '#586784'}
                            strokeOpacity={active ? 0.9 : 0.45}
                            strokeWidth={0.9}
                          />
                          <circle
                            cx={mx2}
                            cy={my2}
                            r={2.8}
                            fill={active ? '#d4a853' : '#161d29'}
                            stroke={active ? '#f5dfaa' : '#586784'}
                            strokeOpacity={active ? 0.9 : 0.45}
                            strokeWidth={0.9}
                          />
                        </g>
                      );
                    })}

                    {/* Layer 2: Node glyphs */}
                    {PASSIVE_TREE_NODES.map((node) => {
                      const allocated = store.allocatedNodes.includes(node.id);
                      const isFocused = hoveredNodeId === node.id;
                      const r =
                        node.kind === 'start'
                          ? 12
                          : node.kind === 'keystone' || node.kind === 'ascendancy'
                            ? 10.5
                            : 8.5;
                      const fill = allocated
                        ? node.kind === 'ascendancy'
                          ? '#d4a853'
                          : node.kind === 'jewel'
                            ? '#47c994'
                            : '#e4bd6e'
                        : '#18202d';
                      const stroke = isFocused
                        ? '#f5f2ec'
                        : allocated
                          ? '#f5dfaa'
                          : node.kind === 'jewel'
                            ? '#47c994'
                            : '#6f7e9c';

                      return (
                        <g
                          key={`node-${node.id}`}
                          style={{ cursor: node.kind === 'start' ? 'default' : 'pointer' }}
                          onMouseEnter={() => setHoveredNodeId(node.id)}
                          onClick={() => {
                            setHoveredNodeId(node.id);
                            store.togglePassiveNode(node.id);
                          }}
                        >
                          {allocated && (
                            <circle cx={node.x} cy={node.y} r={r + 5} fill={fill} fillOpacity={0.14} />
                          )}
                          {node.kind === 'jewel' ? (
                            <rect
                              x={node.x - r}
                              y={node.y - r}
                              width={r * 2}
                              height={r * 2}
                              rx={2.5}
                              fill={fill}
                              stroke={stroke}
                              strokeWidth={isFocused ? 2.2 : 1.5}
                              transform={`rotate(45 ${node.x} ${node.y})`}
                            />
                          ) : (
                            <circle
                              cx={node.x}
                              cy={node.y}
                              r={r}
                              fill={fill}
                              stroke={stroke}
                              strokeWidth={isFocused ? 2.2 : 1.5}
                            />
                          )}
                        </g>
                      );
                    })}

                    {/* Layer 3: Every node labeled cleanly in open space with solid #0e121a halo & >= 6:1 contrast */}
                    {PASSIVE_TREE_NODES.map((node) => {
                      const allocated = store.allocatedNodes.includes(node.id);
                      const isFocused = hoveredNodeId === node.id;
                      const r =
                        node.kind === 'start'
                          ? 12
                          : node.kind === 'keystone' || node.kind === 'ascendancy'
                            ? 10.5
                            : 8.5;
                      const labelW = Math.max(54, node.shortLabelKo.length * 11 + 14);
                      let lx = node.x;
                      let ly = node.y + r + 15;
                      if (node.id === 'n-start') {
                        lx = node.x + 36;
                        ly = node.y + 4;
                      } else if (node.id === 'n-top-1') {
                        ly = node.y - r - 11;
                      } else if (node.id === 'n-top-2' || node.id === 'n-top-3') {
                        ly = node.y - r - 9;
                      } else if (node.id === 'n-asc-1' || node.id === 'n-asc-3') {
                        lx = node.x - 16;
                      } else if (node.id === 'n-asc-2' || node.id === 'n-asc-4') {
                        lx = node.x + 16;
                      }

                      return (
                        <g key={`lbl-${node.id}`} style={{ pointerEvents: 'none' }}>
                          <rect
                            x={lx - labelW / 2}
                            y={ly - 12}
                            width={labelW}
                            height={18}
                            rx={5}
                            fill="#0e121a"
                            fillOpacity={1}
                            stroke="#1c2434"
                            strokeWidth={0.8}
                          />
                          <text
                            x={lx}
                            y={ly + 1}
                            textAnchor="middle"
                            fill={allocated || isFocused ? '#f5f2ec' : '#c8d2e4'}
                            fontSize="12"
                            fontWeight={allocated || isFocused ? '600' : '500'}
                          >
                            {node.shortLabelKo}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                </svg>
              </div>

              {/* Selected Node Inspector Footer */}
              <div className="panel-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 14 }}>{focusedNode.nameKo}</strong>
                    <span className="meta-chip meta-chip-gold">{NODE_KIND_LABEL[focusedNode.kind]}</span>
                    <span className="tag tag-jade num">상위 채택률 {focusedNode.pickRatePct}%</span>
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 3 }}>
                    {focusedNode.summaryKo}
                  </div>
                </div>
                {focusedNode.kind !== 'start' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => store.togglePassiveNode(focusedNode.id)}
                  >
                    {store.allocatedNodes.includes(focusedNode.id) ? '배정 해제' : '노드 찍기'}
                  </button>
                )}
              </div>
            </section>

            {/* Right: PoE Ninja Style Build Snapshot Card */}
            <section className="panel stretch-panel" aria-label="내 빌드 스냅샷 요약">
              <div className="panel-header">
                <h2 className="panel-title">빌드 스냅샷 · 방어 및 스킬 링크</h2>
                <span className={`tag ${res.survivalGrade === '안정' ? 'tag-jade' : res.survivalGrade === '주의' ? 'tag-gold' : 'tag-crimson'}`}>
                  생존 판정: {res.survivalGrade}
                </span>
              </div>

              <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {/* Defense Summary Grid — consistent '/' separator & thousands commas */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  <div style={{ padding: '9px 12px', background: 'var(--bg-input)', borderRadius: 6 }}>
                    <div className="kpi-label">생명력 / ES</div>
                    <div className="num" style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                      {res.totalLife.toLocaleString()} / {res.totalEs.toLocaleString()}
                    </div>
                  </div>
                  <div style={{ padding: '9px 12px', background: 'var(--bg-input)', borderRadius: 6 }}>
                    <div className="kpi-label">굴절 / 룬 수호</div>
                    <div className="num" style={{ fontSize: 15, fontWeight: 700, color: 'var(--jade)', marginTop: 2 }}>
                      {res.effectiveDeflectPct}% / {res.totalRunicWard.toLocaleString()}
                    </div>
                  </div>
                  <div style={{ padding: '9px 12px', background: 'var(--bg-input)', borderRadius: 6 }}>
                    <div className="kpi-label">원소 / 카오스 저항</div>
                    <div className="num" style={{ fontSize: 15, fontWeight: 700, color: 'var(--gold-bright)', marginTop: 2 }}>
                      {res.effectiveEleResPct}% / {res.effectiveChaosResPct}%
                    </div>
                  </div>
                </div>

                {/* Main 6-Link Skill Setup */}
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                    주력 스킬 · 5보조 젬 링크 (1.0 중복 장착 허용)
                  </div>
                  <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--gold-bright)', marginBottom: 7 }}>
                    {calc.mainSkillKo}
                  </div>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {calc.supportGemsKo.map((gem, idx) => (
                      <span key={`${gem}-${idx}`} className="meta-chip">
                        {gem} (+{calc.supportMorePcts[idx]}%)
                      </span>
                    ))}
                  </div>
                </div>

                {/* Core Gear Highlights */}
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                    핵심 장비 요약
                  </div>
                  <table className="data-table compact">
                    <tbody>
                      {calc.gearHighlights.map((g) => (
                        <tr key={g.slotKo}>
                          <td className="cell-strong nowrap" style={{ paddingLeft: 0, width: 78 }}>
                            {g.slotKo}
                          </td>
                          <td style={{ paddingRight: 0 }}>{g.summaryKo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="panel-footer">
                <span>1.0 트리 치확 0% 모델 · 주얼 소켓 60개 군집 반영</span>
                <span className="num">정신력 {res.reservedSpirit}/{res.totalSpirit}</span>
              </div>
            </section>
          </div>

          {/* Bottom Balanced Panel: 1.0 Meta Ranker Reference & Safe Deep-Links */}
          <section className="panel" aria-label="1.0 랭커 메타 빌드 참고">
            <div className="panel-header">
              <h2 className="panel-title">1.0 정복자 리그 주요 메타 빌드 · 랭커 래더 바로가기</h2>
              <span className="panel-hint">비공식 스크래핑 없음 · 공식 래더·가이드 안전 링크</span>
            </div>
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>구분</th>
                  <th>전직 · 클래스</th>
                  <th>핵심 스킬 메커니즘</th>
                  <th>방어 기제</th>
                  <th className="right">랭커 구경</th>
                </tr>
              </thead>
              <tbody>
                {META_RANKER_REFS.map((m) => (
                  <tr key={m.id}>
                    <td className="nowrap">
                      <span className="meta-chip meta-chip-gold">{m.track}</span>
                    </td>
                    <td className="cell-strong nowrap">{m.ascendancyKo}</td>
                    <td>{m.mainSkillKo}</td>
                    <td>{m.defenseKo}</td>
                    <td className="right nowrap">
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => window.open(m.ninjaUrl, '_blank', 'noopener,noreferrer')}
                        >
                          <ExternalLink size={12} />
                          poe.ninja
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => window.open(m.mobaUrl, '_blank', 'noopener,noreferrer')}
                        >
                          <ExternalLink size={12} />
                          Mobalytics
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      {/* Sub-tab 2: Full PoE 2 1.0 DPS · EHP · Spirit Calculator */}
      {store.buildSubTab === 'calc' && (
        <>
          <section className="metric-strip" aria-label="실시간 계산 핵심 결과">
            <div className="metric-cell">
              <span className="kpi-label">유효 초당 피해 (DPS)</span>
              <span className="kpi-value gold">{res.effectiveDps.toLocaleString()}</span>
              <span className="kpi-meta">
                평균 단발 {res.avgHit.toLocaleString()} · 치확 {res.effectiveCritChancePct}% · 치배 {res.effectiveCritMultiPct}%
              </span>
            </div>
            <div className="metric-cell">
              <span className="kpi-label">유효 체력 (EHP · 회피/굴절/룬수호)</span>
              <span className="kpi-value jade">{res.overallEhp.toLocaleString()}</span>
              <span className="kpi-meta">
                물리 최대피격 {res.physMaxHit.toLocaleString()} · 원소 {res.eleMaxHit.toLocaleString()}
              </span>
            </div>
            <div className="metric-cell">
              <span className="kpi-label">정신력 배분 잔여</span>
              <span className={`kpi-value ${res.freeSpirit < 0 ? 'crimson' : ''}`}>
                {res.freeSpirit >= 0 ? `+${res.freeSpirit}` : res.freeSpirit}
              </span>
              <span className="kpi-meta">
                사용 {res.reservedSpirit} / 전체 {res.totalSpirit} (트리 보너스 합산)
              </span>
            </div>
          </section>

          <div className="equal-split">
            {/* Offense Inputs */}
            <section className="panel stretch-panel">
              <div className="panel-header">
                <h2 className="panel-title">공격 · 주문 화력 변수 (1.0 트리 치확 0% 반영)</h2>
                <span className="panel-hint">트리 노드 보너스 자동 합산</span>
              </div>
              <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="calc-grid">
                  <label className="calc-field">
                    기본 최소 피해
                    <input type="number" className="input num" value={calc.baseMinDmg} onChange={(e) => updateCalc('baseMinDmg', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    기본 최대 피해
                    <input type="number" className="input num" value={calc.baseMaxDmg} onChange={(e) => updateCalc('baseMaxDmg', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    초당 공격/시전 횟수
                    <input type="number" step="0.05" className="input num" value={calc.attacksPerSec} onChange={(e) => updateCalc('attacksPerSec', Number(e.target.value) || 0.1)} />
                  </label>
                  <label className="calc-field">
                    장비/패시브 증가 피해 (%)
                    <input type="number" className="input num" value={calc.increasedDmgPct} onChange={(e) => updateCalc('increasedDmgPct', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    무기·스킬 기본 치확 (%)
                    <input type="number" step="0.5" className="input num" value={calc.baseCritChancePct} onChange={(e) => updateCalc('baseCritChancePct', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    장비·주얼 치확 증가 (%)
                    <input type="number" className="input num" value={calc.gearCritIncPct} onChange={(e) => updateCalc('gearCritIncPct', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    치명타 약점 고정 치확 (%)
                    <input type="number" className="input num" value={calc.flatCritBonusPct} onChange={(e) => updateCalc('flatCritBonusPct', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    적 원소 노출·관통 (%)
                    <input type="number" className="input num" value={calc.exposurePenPct} onChange={(e) => updateCalc('exposurePenPct', Number(e.target.value) || 0)} />
                  </label>
                </div>

                <div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 6 }}>
                    보조 젬 5슬롯 증폭 (%) · 곱연산 합계 ×{res.totalMoreMultiplier}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 8 }}>
                    {calc.supportMorePcts.map((pct, i) => (
                      <input
                        key={i}
                        type="number"
                        className="input num"
                        value={pct}
                        aria-label={`보조 젬 ${i + 1} 증폭 %`}
                        onChange={(e) => updateSupportMore(i, Number(e.target.value) || 0)}
                      />
                    ))}
                  </div>
                </div>

                {/* Unified hairline-separated DPS breakdown strip (zero nested card boxes) */}
                <div
                  className="metric-strip"
                  style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', background: 'var(--bg-input)' }}
                >
                  <div className="metric-cell" style={{ padding: '10px 12px' }}>
                    <span className="kpi-label">기본 평균 피해</span>
                    <span className="num" style={{ fontSize: 15, fontWeight: 700 }}>
                      {Math.round((calc.baseMinDmg + calc.baseMaxDmg) / 2).toLocaleString()}
                    </span>
                  </div>
                  <div className="metric-cell" style={{ padding: '10px 12px' }}>
                    <span className="kpi-label">증가 합산</span>
                    <span className="num" style={{ fontSize: 15, fontWeight: 700 }}>
                      +{calc.increasedDmgPct}%
                    </span>
                  </div>
                  <div className="metric-cell" style={{ padding: '10px 12px' }}>
                    <span className="kpi-label">보조 곱연산</span>
                    <span className="num" style={{ fontSize: 15, fontWeight: 700, color: 'var(--gold-bright)' }}>
                      ×{res.totalMoreMultiplier}
                    </span>
                  </div>
                  <div className="metric-cell" style={{ padding: '10px 12px' }}>
                    <span className="kpi-label">치명타 기대</span>
                    <span className="num" style={{ fontSize: 15, fontWeight: 700, color: 'var(--jade)' }}>
                      {res.effectiveCritChancePct}% · ×{(res.effectiveCritMultiPct / 100).toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="panel-footer">
                <span>업그레이드 1순위 효율</span>
                <span className="num">
                  스킬 +1Lv (+{res.upgradeImpact.plus1GemLevelPct}%) · 공속 +10% (+{res.upgradeImpact.plus10SpeedPct}%) · 치배 +25% (+{res.upgradeImpact.plus25CritMultiPct}%)
                </span>
              </div>
            </section>

            {/* Defense & Spirit Panel */}
            <section className="panel stretch-panel">
              <div className="panel-header">
                <h2 className="panel-title">생존력 (회피·굴절·룬 수호) 및 정신력</h2>
                <span className={`tag ${res.survivalGrade === '안정' ? 'tag-jade' : res.survivalGrade === '주의' ? 'tag-gold' : 'tag-crimson'}`}>
                  {res.survivalGrade}
                </span>
              </div>
              <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="calc-grid">
                  <label className="calc-field">
                    기본 최대 생명력
                    <input type="number" className="input num" value={calc.baseLife} onChange={(e) => updateCalc('baseLife', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    기본 에너지 보호막 (ES)
                    <input type="number" className="input num" value={calc.baseEs} onChange={(e) => updateCalc('baseEs', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    방어도 (물리 감쇄 {res.physMitigationPct}%)
                    <input type="number" className="input num" value={calc.armour} onChange={(e) => updateCalc('armour', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    장비 룬 수호 수치
                    <input type="number" className="input num" value={calc.runicWard} onChange={(e) => updateCalc('runicWard', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    원소 저항 (%)
                    <input type="number" className="input num" value={calc.eleResPct} onChange={(e) => updateCalc('eleResPct', Number(e.target.value) || 0)} />
                  </label>
                  <label className="calc-field">
                    카오스 저항 (%)
                    <input type="number" className="input num" value={calc.chaosResPct} onChange={(e) => updateCalc('chaosResPct', Number(e.target.value) || 0)} />
                  </label>
                </div>

                <div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 6 }}>
                    정신력 점유 오라 · 명령 스킬 토글
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {calc.auras.map((aura) => (
                      <button
                        key={aura.id}
                        type="button"
                        className={`toggle-chip ${aura.active ? 'active-include' : ''}`}
                        onClick={() => toggleAura(aura.id)}
                      >
                        <span className="toggle-chip-left">
                          <span className="toggle-box" aria-hidden="true">
                            {aura.active && <Check size={11} strokeWidth={3} />}
                          </span>
                          <span>{aura.nameKo}</span>
                        </span>
                        <span className="num" style={{ color: aura.active ? 'var(--jade)' : 'var(--text-muted)' }}>
                          정신력 {aura.spiritCost} · {aura.active ? '활성' : '비활성'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="panel-footer">
                <span>1.0 엔드게임 권장</span>
                <span className="num">원소 75% · 카오스 40%+ · 굴절·룬 수호 우선</span>
              </div>
            </section>
          </div>
        </>
      )}

      {/* Sub-tab 3: Official PoE 2 .build JSON Korean Custom Sidecar Editor */}
      {store.buildSubTab === 'guide' && activeInterval && (
        <div className="two-col-split">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <FileCode2 size={15} style={{ color: 'var(--gold)' }} />
                공식 .build 한글 가이드 편집기
              </h2>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => setImportTextOpen((v) => !v)}>
                  <Upload size={13} />
                  해외 .build 불러오기
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void store.publishSharedItem('build', guide.name, `${guide.class} · ${guide.ascendancy} · ${guide.level_intervals.length}구간`, {
                      guide,
                    })
                  }
                >
                  <Share2 size={13} />
                  파티 공유
                </button>
              </div>
            </div>

            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {importTextOpen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <textarea
                    className="textarea mono"
                    rows={4}
                    placeholder="Mobalytics 등에서 받은 .build JSON 내용을 붙여넣으세요..."
                    value={importDraft}
                    onChange={(e) => setImportDraft(e.target.value)}
                  />
                  <button type="button" className="btn btn-sm btn-primary" onClick={handleImportBuildJson}>
                    JSON 가져오기 적용
                  </button>
                </div>
              )}

              <div className="calc-grid">
                <label className="calc-field">
                  저장 파일명 (.build)
                  <input className="input mono" value={buildFileName} onChange={(e) => setBuildFileName(e.target.value)} />
                </label>
                <label className="calc-field">
                  빌드 가이드 제목
                  <input
                    className="input"
                    value={guide.name}
                    onChange={(e) => store.setOfficialBuildGuide((p) => ({ ...p, name: e.target.value }))}
                  />
                </label>
              </div>

              {/* Level Interval Selector */}
              <div className="act-pills">
                {guide.level_intervals.map((iv, idx) => (
                  <button
                    key={iv.id}
                    type="button"
                    className={`act-pill ${selectedIntervalIdx === idx ? 'active' : ''}`}
                    onClick={() => setSelectedIntervalIdx(idx)}
                  >
                    <span>Lv.{iv.min_level}~{iv.max_level}</span>
                    <span style={{ fontWeight: 500 }}>{iv.title.split(' ')[0]}</span>
                  </button>
                ))}
              </div>

              <label className="calc-field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>스킬 · 스왑 노트 (공식 마크업 지원)</span>
                  <span style={{ display: 'flex', gap: 5 }}>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => appendMarkup('skills_note', 'gold')}>+금색</button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => appendMarkup('skills_note', 'red')}>+경고</button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => appendMarkup('skills_note', 'b')}>+굵게</button>
                  </span>
                </div>
                <textarea
                  className="textarea"
                  rows={2}
                  value={activeInterval.skills_note}
                  onChange={(e) => updateIntervalField('skills_note', e.target.value)}
                />
              </label>

              <label className="calc-field">
                무기 슬롯 툴팁 메모
                <input
                  className="input"
                  value={activeInterval.weapon_note}
                  onChange={(e) => updateIntervalField('weapon_note', e.target.value)}
                />
              </label>

              <label className="calc-field">
                방어구 · 저항 경고 메모
                <input
                  className="input"
                  value={activeInterval.armour_note}
                  onChange={(e) => updateIntervalField('armour_note', e.target.value)}
                />
              </label>

              <label className="calc-field">
                반지 · 목걸이 슬롯 메모
                <input
                  className="input"
                  value={activeInterval.ring_amulet_note}
                  onChange={(e) => updateIntervalField('ring_amulet_note', e.target.value)}
                />
              </label>
            </div>
          </section>

          {/* Right: Live In-Game Tooltip Preview */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">인게임 빌드 플래너 툴팁 미리보기</h2>
              <span className="panel-hint">오버레이 없이 게임 내 자동 표시</span>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ padding: 14, background: 'var(--bg-input)', border: '1px solid var(--gold-border)', borderRadius: 6 }}>
                <div style={{ fontSize: 12, color: 'var(--gold-bright)', fontWeight: 700, marginBottom: 6 }}>
                  {activeInterval.title} (레벨 {activeInterval.min_level}–{activeInterval.max_level})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>스킬 젬 창 안내</div>
                    <div>{renderRichPreview(activeInterval.skills_note)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>무기 슬롯</div>
                    <div>{renderRichPreview(activeInterval.weapon_note)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>갑옷 · 방어 슬롯</div>
                    <div>{renderRichPreview(activeInterval.armour_note)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>장신구 슬롯</div>
                    <div>{renderRichPreview(activeInterval.ring_amulet_note)}</div>
                  </div>
                </div>
              </div>

              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                Windows 데스크톱 앱에서 <strong>[.build 저장]</strong>을 누르면{' '}
                <span className="mono" style={{ fontSize: 12, color: 'var(--gold-bright)' }}>
                  Documents\My Games\Path of Exile 2\BuildPlanner\
                </span>{' '}
                폴더에 즉시 저장되며, PoE 2 내장 파일 감시기가 자동으로 게임 내 툴팁을 갱신합니다.
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
