import { useEffect, useState } from 'react';
import type { OfficialBuildGuide } from '../data/buildData';
import { duelistAscendancies } from '../data/duelistAscendancies';
import { loadPob2LaunchTreeData } from '../services/pob2DataLoader';
import type { Pob2TreeData } from '../types/pob2';

export function DuelistGuideFields({ guide, onChange }: {
  guide: OfficialBuildGuide;
  onChange: (next: OfficialBuildGuide) => void;
}) {
  const [tree, setTree] = useState<Pob2TreeData | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const asc = duelistAscendancies.find(option => option.id === guide.ascendancy);
  useEffect(() => {
    if (!asc || tree) return;
    let active = true;
    setError('');
    loadPob2LaunchTreeData().then(
      next => { if (active) setTree(next); },
      () => { if (active) setError('1.0 전직 패시브를 불러올 수 없습니다.'); },
    );
    return () => { active = false; };
  }, [asc, tree, attempt]);

  const nodes = !asc ? [] : Object.values(tree?.nodes ?? {}).filter(node =>
    node.officialAscendancyId === asc?.id && node.officialPassiveId && node.kind !== 'ascStart',
  ).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const passives = guide.passives ?? [];
  const existing = new Set(passives.map(entry => typeof entry === 'string' ? entry : entry.id));
  return <fieldset className="calc-field guide-stage">
    <legend>듀얼리스트 전직 가이드</legend>
    <div className="guide-actions">
      {duelistAscendancies.map(option => <button key={option.id} type="button" className={`filter-chip${asc === option ? ' active' : ''}`}
        aria-pressed={asc === option}
        onClick={() => onChange({ ...guide, class: 'Duelist', ascendancy: option.id })}>
        {option.nameKo} · {option.name}
      </button>)}
    </div>
    {asc && <>
      <small>저장할 전직 ID · {asc.id}</small>
      {error ? <p role="alert">{error} <button type="button" className="btn btn-sm"
        onClick={() => setAttempt(value => value + 1)}>다시 불러오기</button></p>
        : <label>가이드에 전직 패시브 추가
          <select className="select" value="" disabled={!nodes.length} onChange={event => {
            const id = event.target.value;
            if (id && !existing.has(id)) onChange({ ...guide, passives: [...passives, id] });
          }}>
            <option value="">{tree ? '패시브 선택' : '불러오는 중…'}</option>
            {nodes.map(node => <option key={node.id} value={node.officialPassiveId} disabled={existing.has(node.officialPassiveId!)}>
              {node.name} · #{node.id}
            </option>)}
          </select>
        </label>}
      <small>전직을 바꿔도 작성한 패시브 목록은 보존됩니다. 아래 패시브 ID 편집기에서 정리할 수 있습니다.</small>
    </>}
  </fieldset>;
}
