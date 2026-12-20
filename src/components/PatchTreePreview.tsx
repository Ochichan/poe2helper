import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, Expand, X } from 'lucide-react';
import { ascendancyPreviews, type AscendancyPreview } from '../data/ascendancyPreview';
import {
  loadLaunchTreeChoices,
  saveLaunchTreeChoices,
  selectedLaunchTreeEffect,
  updateLaunchTreeChoice,
  type LaunchTreeChoiceSelections,
} from '../data/launchTreeChoices';
import { existingAscendancyChanges, passiveChanges, patchNotesKo } from '../data/passivePatchPreview';
import { formatAnointIngredientKo } from '../engine/buildTreeExtras';
import { isPassiveNodeAvailableForVariants } from '../engine/passiveVariantBranches';
import { resolveClassTree, type ResolvedLaunchTreeNode } from '../engine/launchTreeClassOverrides';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { isTauriRuntime } from '../services/nativeBridge';
import { loadPob2LaunchTreeData } from '../services/pob2DataLoader';
import type { Pob2SocketablesData, Pob2TreeData, Pob2TreeNode } from '../types/pob2';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import { PassiveTreeCanvas } from './PassiveTreeCanvas';
import './PatchTreePreview.css';

const EMPTY_SOCKETABLES: Pob2SocketablesData = { version: '1_0', socketables: [], jewels: [] };

function EffectList({ entries }: { entries: ReadonlyArray<readonly [string, string]> }) {
  return (
    <dl className="preview-effects">
      {entries.map(([name, effect]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{effect}</dd>
        </div>
      ))}
    </dl>
  );
}

function AscendancyPlates({ entry }: { entry: AscendancyPreview }) {
  const { treeImages: images, nameKo: title } = entry;
  const [sheet, setSheet] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  if (!images.length) return null;
  const label = `${title} 공식 도판 ${sheet + 1} / ${images.length}`;
  const nodes = entry.nodes.filter((node) => node.sheet === sheet + 1);
  const pager = (label: string) => (
    <div className="preview-pager" role="group" aria-label={label}>
      {images.map((src, i) => (
        <button
          type="button"
          key={src}
          className="filter-chip"
          aria-pressed={sheet === i}
          aria-label={`도판 ${i + 1}`}
          onClick={() => setSheet(i)}
        >
          {i + 1}
        </button>
      ))}
    </div>
  );
  return (
    <section className="preview-spread" aria-label={title}>
      <div className="preview-art">
        <h3 className="preview-section-heading">
          공식 도판{' '}
          <span className="num">
            {sheet + 1} / {images.length}
          </span>
        </h3>
        <figure className="preview-plate">
          <button
            type="button"
            className="preview-zoom"
            aria-label={`${label} 확대`}
            onClick={() => dialog.current?.showModal()}
          >
            <img src={images[sheet]} alt={label} />
          </button>
          <figcaption>
            <button type="button" className="btn btn-sm" onClick={() => dialog.current?.showModal()}>
              <Expand size={14} /> 원본 크기
            </button>
            {pager('도판 선택')}
          </figcaption>
          <dialog
            ref={dialog}
            aria-label={label}
            className="preview-dialog"
            onMouseDown={(e) => {
              if (e.target !== e.currentTarget) return;
              const rect = e.currentTarget.getBoundingClientRect();
              if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
                dialog.current?.close();
              }
            }}
          >
            <header>
              <strong>{label}</strong>
              {pager('확대 도판 선택')}
              <button type="button" className="btn btn-sm" onClick={() => dialog.current?.close()}>
                <X size={15} /> 닫기
              </button>
            </header>
            <div key={sheet} className="preview-original" tabIndex={0} aria-label="원본 크기 도판 스크롤">
              <img src={images[sheet]} alt={label} />
            </div>
          </dialog>
        </figure>
      </div>
      <div className="preview-copy">
        <h4 className="preview-section-heading">
          도판 {sheet + 1}의 효과 요약 <span>{nodes.length}개</span>
        </h4>
        <div className="preview-node-list" key={sheet}>
          {nodes.map((node, index) => (
            <details className="preview-node" key={node.name} name="preview-node-effect" open={index === 0}>
              <summary>
                <span lang="en">{node.name}</span>
                <ChevronDown size={14} />
              </summary>
              <p>{node.effectKo}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function LaunchTreeChoiceEffects({
  node,
  selectedEffectId,
  storageStatus,
  mode = 'launch',
  allocated = true,
  onSelect,
}: {
  node: Pob2TreeNode;
  selectedEffectId: string | null;
  storageStatus: 'saved' | 'memory' | null;
  mode?: 'launch' | 'build';
  allocated?: boolean;
  onSelect: (effectId: string | null) => void;
}) {
  if (!node.choiceEffects?.length) return null;
  const effectLabel = (effect: NonNullable<typeof node.choiceEffects>[number], index: number) => {
    const fallback = `선택 ${index + 1}`;
    if (effect.name && effect.grantedSkill && effect.name !== effect.grantedSkill) {
      return `${effect.name} · ${effect.grantedSkill}`;
    }
    return effect.name || effect.grantedSkill || fallback;
  };
  const selected = node.choiceEffects.find((effect) => effect.id === selectedEffectId) ?? null;
  const buildMode = mode === 'build';
  return (
    <fieldset className="preview-choice-effects">
      <legend>{buildMode && node.asc ? `${node.asc} · ` : ''}선택 효과 · {node.choiceEffects.length}개 중 1개</legend>
      {buildMode && !allocated && <p role="status">부모 노드를 먼저 배정해야 선택할 수 있습니다.</p>}
      {buildMode && allocated && !selected && (
        <p role="alert">이 노드는 효과 1개를 명시적으로 골라야 합니다. 앱은 첫 옵션을 자동 선택하지 않습니다.</p>
      )}
      {node.choiceEffects.map((effect, index) => (
        <label key={effect.id} className={selectedEffectId === effect.id ? 'selected' : ''}>
          <span>
            <input
              type="radio"
              name={`launch-tree-choice-${node.id}`}
              checked={selectedEffectId === effect.id}
              disabled={buildMode && !allocated}
              onChange={() => onSelect(effect.id)}
            />
            <strong>{effectLabel(effect, index)}</strong>
            <span className="meta-chip">효과 ID {effect.id}</span>
            {selectedEffectId === effect.id && <span className="tag tag-jade">{buildMode ? '현재 빌드 선택' : '현재 선택'}</span>}
          </span>
          {effect.stats.map((stat) => <small key={stat}>• {stat}</small>)}
        </label>
      ))}
      {selected && (
        <div className="preview-selected-choice" role="status">
          <strong>{buildMode ? '현재 빌드에 저장된 선택' : storageStatus === 'memory' ? '현재 세션 선택' : '이 기기에 저장된 선택'}: {effectLabel(selected, node.choiceEffects.indexOf(selected))}</strong>
          <span className="num">부모 {node.id} · 효과 {selected.id}</span>
          {selected.grantedSkillProperties?.map((property) => <p key={property}>• {property}</p>)}
          {selected.grantedSkillStats?.map((stat) => <p key={stat}>• {stat}</p>)}
          <p>{buildMode ? '공식 효과 ID가 빌드와 함께 저장됩니다.' : '공식 스킬 설명 열람용이며 캐릭터 DPS 계산에는 적용되지 않습니다.'}</p>
          <button type="button" className="btn btn-sm" onClick={() => onSelect(null)}>선택 해제</button>
        </div>
      )}
      {storageStatus === 'memory' && (
        <p className="preview-choice-storage-error" role="alert">
          브라우저 저장소에 기록하지 못했습니다. 선택 또는 선택 해제는 이 세션에서만 유지됩니다.
        </p>
      )}
    </fieldset>
  );
}

function NodeDetails({
  node,
  selectedEffectId,
  choiceStorageStatus,
  onSelectEffect,
}: {
  node: ResolvedLaunchTreeNode | null;
  selectedEffectId: string | null;
  choiceStorageStatus: 'saved' | 'memory' | null;
  onSelectEffect: (effectId: string | null) => void;
}) {
  if (!node) return <p className="preview-note">캔버스에서 노드를 선택하세요.</p>;
  return (
    <section className="preview-tree-detail" aria-label="선택한 1.0 노드 상세">
      <div>
        <h4>{localizePoe2NodeNameKo(node)} <small lang="en">{node.name}</small></h4>
        <p className="preview-tree-ids">
          해시 <span className="num">{node.id}</span> · 공식 ID <span className="num">{node.officialPassiveId}</span>
          {node.officialSkillId && <> · 공식 스킬 <span className="num">{node.officialSkillId}</span></>}
          {node.officialAscendancyId && <> · 전직 ID <span className="num">{node.officialAscendancyId}</span></>}
        </p>
        {node.baseOfficialPassiveId && node.baseOfficialPassiveId !== node.officialPassiveId && (
          <p className="preview-tree-ids">그래프 기본 ID {node.baseOfficialPassiveId}에서 현재 클래스용 공식 ID로 치환됨</p>
        )}
      </div>
      {node.stats.length > 0 && (
        <ul>
          {node.stats.map((stat) => <li key={stat}>{localizePoe2StatKo(stat)}</li>)}
        </ul>
      )}
      {node.recipe && (
        <p className="preview-tree-recipe">
          <strong>1.0 성유 조합</strong> {node.recipe.map(formatAnointIngredientKo).join(' + ')}
        </p>
      )}
      <LaunchTreeChoiceEffects node={node} selectedEffectId={selectedEffectId} storageStatus={choiceStorageStatus} onSelect={onSelectEffect} />
      {node.choiceOption && node.choiceParentId && (
        <p className="preview-note">다중 선택 노드 · 상위 노드 해시 {node.choiceParentId}</p>
      )}
    </section>
  );
}

function LaunchAnointLookup({ tree, onChooseNode }: { tree: Pob2TreeData; onChooseNode: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const entries = useMemo(() => {
    const value = query.trim().toLowerCase();
    if (!value) return [];
    return Object.values(tree.launchAnoints ?? {}).filter((entry) =>
      entry.nodeId === value
      || entry.name.toLowerCase().includes(value)
      || tree.launchNamesKo?.[entry.officialPassiveId]?.includes(value)
      || entry.officialPassiveId.toLowerCase().includes(value)
      || entry.recipe.some((ingredient) => ingredient.toLowerCase().includes(value)),
    ).slice(0, 50);
  }, [query, tree.launchAnoints, tree.launchNamesKo]);
  return (
    <section className="preview-anoint-lookup" aria-label="공식 1.0 성유 조합 검색">
      <div>
        <h4>1.0 성유 조합 검색 <span>{Object.keys(tree.launchAnoints ?? {}).length.toLocaleString()}개</span></h4>
        <p className="preview-note">그래프에서 빠진 조합 전용 노드까지 공식 ID·이름·재료로 찾습니다.</p>
      </div>
      <input className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="노드 이름 · 공식 ID · 재료 ID" />
      {query && entries.length === 0 && <p className="preview-note">일치하는 공식 1.0 조합이 없습니다.</p>}
      {entries.length > 0 && (
        <div className="preview-anoint-results">
          {entries.map((entry) => (
            <article key={entry.nodeId}>
              <div>
                <strong>{tree.launchNamesKo?.[entry.officialPassiveId] ?? entry.name}</strong> {tree.launchNamesKo?.[entry.officialPassiveId] && <small lang="en">{entry.name}</small>}
                <span className={`tag ${entry.inGraph ? 'tag-jade' : 'tag-quiet'}`}>
                  {entry.inGraph ? '그래프 표시' : '조합 전용 · 그래프 미표시'}
                </span>
              </div>
              <p className="num">{entry.officialPassiveId} · {entry.nodeId}</p>
              <p>{entry.recipe.map(formatAnointIngredientKo).join(' + ')}</p>
              {entry.inGraph && <button type="button" className="btn btn-sm" onClick={() => onChooseNode(entry.nodeId)}>그래프에서 보기</button>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function LaunchTreeBrowser({ tree }: { tree: Pob2TreeData }) {
  const initialClass = tree.classes.find((entry) => entry.id === 'Duelist') ?? tree.classes[0];
  const [classId, setClassId] = useState(initialClass.id);
  const [ascendancyId, setAscendancyId] = useState(initialClass.ascendancies[0]?.id ?? '');
  const resolvedTree = resolveClassTree(tree, classId, ascendancyId);
  const selectedClass = resolvedTree.classes.find((entry) => entry.id === classId) ?? initialClass;
  const selectedAscendancy = selectedClass.ascendancies.find((entry) => entry.id === ascendancyId)
    ?? selectedClass.ascendancies[0]
    ?? null;
  const [focusMode, setFocusMode] = useState<'main' | 'ascendancy'>('main');
  const [search, setSearch] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState(selectedClass.startNodeId);
  const [focusNonce, setFocusNonce] = useState(0);
  const [choiceSelections, setChoiceSelections] = useState<LaunchTreeChoiceSelections>(() => loadLaunchTreeChoices(tree));
  const [choiceStorageStatus, setChoiceStorageStatus] = useState<'saved' | 'memory' | null>(null);
  const variantOverrides = useMemo(() => Object.fromEntries(
    Object.values(resolvedTree.nodes)
      .filter((node) => node.choiceEffects?.length)
      .flatMap((node) => {
        const selected = selectedLaunchTreeEffect(resolvedTree, choiceSelections, node.id);
        return selected ? [[node.id, selected]] : [];
      }),
  ), [resolvedTree, choiceSelections]);
  const selectedNode = resolvedTree.nodes[selectedNodeId] ?? null;
  const selectedEffectId = selectedNode ? selectedLaunchTreeEffect(resolvedTree, choiceSelections, selectedNode.id) : null;
  const searchResults = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return [];
    return Object.values(resolvedTree.nodes).filter((node) => {
      if (node.isOnlyImage) return false;
      if (focusMode === 'ascendancy' ? node.asc !== selectedAscendancy?.name : Boolean(node.asc)) return false;
      if (!isPassiveNodeAvailableForVariants(resolvedTree, { variantOverrides }, node.id)) return false;
      return node.name.toLowerCase().includes(query) || node.nameKo?.includes(query)
        || node.officialPassiveId?.toLowerCase().includes(query)
        || node.officialSkillId?.toLowerCase().includes(query)
        || node.stats.some((stat) => stat.toLowerCase().includes(query));
    }).slice(0, 30);
  }, [focusMode, resolvedTree, search, selectedAscendancy, variantOverrides]);

  const chooseNode = (id: string) => {
    setSelectedNodeId(id);
    setFocusNonce((value) => value + 1);
  };
  const chooseClass = (nextClassId: string) => {
    const nextClass = tree.classes.find((entry) => entry.id === nextClassId) ?? initialClass;
    setClassId(nextClass.id);
    setAscendancyId(nextClass.ascendancies[0]?.id ?? '');
    setFocusMode('main');
    chooseNode(nextClass.startNodeId);
  };
  const chooseAscendancy = (nextAscendancyId: string) => {
    const next = resolveClassTree(tree, classId, nextAscendancyId).classes
      .find(entry => entry.id === classId)?.ascendancies.find(entry => entry.id === nextAscendancyId);
    setAscendancyId(nextAscendancyId);
    setFocusMode('ascendancy');
    if (next?.startNodeId) chooseNode(next.startNodeId);
  };
  const chooseEffect = (effectId: string | null) => {
    if (!selectedNode) return;
    const next = updateLaunchTreeChoice(resolvedTree, choiceSelections, selectedNode.id, effectId);
    setChoiceStorageStatus(saveLaunchTreeChoices(resolvedTree, next) ? 'saved' : 'memory');
    setChoiceSelections(next);
  };

  return (
    <section className="preview-launch-tree" aria-label="공식 1.0 패시브 트리 탐색기">
      <div className="preview-tree-toolbar">
        <label>
          클래스
          <select className="select" value={selectedClass.id} onChange={(event) => chooseClass(event.target.value)}>
            {tree.classes.map((entry) => <option key={entry.id} value={entry.id}>{entry.nameKo} · {entry.name}</option>)}
          </select>
        </label>
        <label>
          전직
          <select className="select" value={selectedAscendancy?.id ?? ''} onChange={(event) => chooseAscendancy(event.target.value)}>
            {selectedClass.ascendancies.map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.nameKo} · {entry.name} ({entry.officialId})</option>
            ))}
          </select>
        </label>
        <div className="segmented" role="group" aria-label="1.0 트리 표시 범위">
          <button type="button" className={`segmented-btn ${focusMode === 'main' ? 'active' : ''}`} onClick={() => { setFocusMode('main'); chooseNode(selectedClass.startNodeId); }}>
            일반 트리
          </button>
          <button type="button" className={`segmented-btn ${focusMode === 'ascendancy' ? 'active' : ''}`} disabled={!selectedAscendancy} onClick={() => { setFocusMode('ascendancy'); if (selectedAscendancy?.startNodeId) chooseNode(selectedAscendancy.startNodeId); }}>
            전직 트리
          </button>
        </div>
        <label className="preview-tree-search">
          노드 검색
          <input className="input" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="이름 · 효과 · 공식 ID" />
        </label>
        {searchResults.length > 0 && (
          <select className="select preview-tree-results" aria-label="1.0 노드 검색 결과" value="" onChange={(event) => { if (event.target.value) chooseNode(event.target.value); }}>
            <option value="">검색 결과 {searchResults.length}개</option>
            {searchResults.map((node) => <option key={node.id} value={node.id}>{node.nameKo && node.nameKo + " · "}{node.name} · {node.officialPassiveId}</option>)}
          </select>
        )}
      </div>
      <p className="preview-note">
        노드를 누르면 공식 ID와 성유 조합을 볼 수 있습니다. 선택형 노드의 효과는 이 기기에 저장됩니다. 미리보기 선택은 현재 빌드의 계산에 반영되지 않습니다.
      </p>
      <div className="preview-tree-canvas">
        <PassiveTreeCanvas
          tree={resolvedTree}
          socketables={EMPTY_SOCKETABLES}
          classId={selectedClass.id}
          ascendancyId={selectedAscendancy?.id ?? ''}
          allocatedNodeIds={[]}
          socketedJewels={{}}
          searchQuery={search}
          focusMode={focusMode}
          selectedNodeId={selectedNodeId}
          focusNodeId={selectedNodeId}
          focusNonce={focusNonce}
          variantOverrides={variantOverrides}
          powerHighlightIds={new Set()}
          onSelectNode={setSelectedNodeId}
          onAllocatePath={() => undefined}
          onUnallocateNode={() => undefined}
          readOnly
        />
      </div>
      <NodeDetails
        node={selectedNode}
        selectedEffectId={selectedEffectId}
        choiceStorageStatus={choiceStorageStatus}
        onSelectEffect={chooseEffect}
      />
      <LaunchAnointLookup tree={resolvedTree} onChooseNode={(id) => { setFocusMode('main'); chooseNode(id); }} />
      <p className="preview-tree-provenance num">
        GGG {tree.provenance?.ggg.commit} · PoB2 {tree.provenance?.pob2.commit} · {tree.provenance?.displayedNodeCount.toLocaleString()} nodes · {tree.provenance?.displayedEdgeCount.toLocaleString()} links
      </p>
    </section>
  );
}

export function PatchTreePreview() {
  const [open, setOpen] = useState(false);
  const [linkError, setLinkError] = useState('');
  const openSource = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!isTauriRuntime()) return;
    event.preventDefault();
    setLinkError('');
    void openAllowedExternalUrl(event.currentTarget.href).then((result) => {
      if (!result.ok) setLinkError(result.error ?? '원문을 열 수 없습니다.');
    });
  };
  const [section, setSection] = useState('launch-tree');
  const [launchTree, setLaunchTree] = useState<Pob2TreeData | null>(null);
  const [treeError, setTreeError] = useState('');
  useEffect(() => {
    if (!open || section !== 'launch-tree' || launchTree || treeError) return;
    let active = true;
    void loadPob2LaunchTreeData().then(
      (tree) => { if (active) setLaunchTree(tree); },
      (error: unknown) => { if (active) setTreeError(error instanceof Error ? error.message : '1.0 트리를 불러오지 못했습니다.'); },
    );
    return () => { active = false; };
  }, [launchTree, open, section, treeError]);
  const entry = ascendancyPreviews.find((item) => item.name === section);
  return (
    <details className="panel patch-preview" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <BookOpen size={17} />
        <strong>공식 1.0 패시브·전직 트리</strong>
        <span className="preview-toggle">
          <ChevronDown size={14} />
          {open ? '접기' : '펼치기'}
        </span>
      </summary>
      {open && (
        <div className="preview-body">
          <div className="preview-controls">
            <label className="preview-picker">
              살펴볼 트리
              <select aria-label="살펴볼 트리" className="select" value={section} onChange={(e) => setSection(e.target.value)}>
                <option value="launch-tree">공식 1.0 실제 트리 · 노드와 연결</option>
                {(['Duelist', 'Shadow'] as const).map((cls) => (
                  <optgroup key={cls} label={cls === 'Duelist' ? '듀얼리스트' : '쉐도우'}>
                    {ascendancyPreviews
                      .filter((item) => item.className === cls)
                      .map((item) => (
                        <option key={item.name} value={item.name}>
                          {item.nameKo} · {item.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
                <option value="passives">일반 패시브 변경</option>
                <option value="existing">기존 전직 변경</option>
              </select>
            </label>
            {section !== 'launch-tree' && <p className="preview-note">도판은 전직 변경 안내입니다. 현재 빌드의 노드 배정은 유지됩니다.</p>}
          </div>
          {section === 'launch-tree' ? (
            launchTree ? <LaunchTreeBrowser tree={launchTree} /> : treeError ? <p role="alert">{treeError}</p> : <p className="preview-note">공식 1.0 트리를 불러오는 중…</p>
          ) : entry ? (
            <AscendancyPlates key={entry.name} entry={entry} />
          ) : (
            <section className="preview-changes">
              <h3>{section === 'passives' ? '일반 패시브 변경' : '기존 전직별 주요 변경'}</h3>
              <EffectList entries={section === 'passives' ? passiveChanges : existingAscendancyChanges} />
            </section>
          )}
          <footer>
            <a href={patchNotesKo} target="_blank" rel="noreferrer" onClick={openSource}>
              한국어 공식 패치 노트 ↗
            </a>
            {entry && entry.sourceUrl !== patchNotesKo && (
              <a href={entry.sourceUrl} target="_blank" rel="noreferrer" onClick={openSource}>
                전직 공개 원문 ↗
              </a>
            )}
          </footer>
          {linkError && <p role="alert">{linkError}</p>}
        </div>
      )}
    </details>
  );
}
