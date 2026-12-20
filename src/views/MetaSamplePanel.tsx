import { useMemo, useState } from 'react';
import { adoption, parseSample, sampleBuild, type MetaSample, type SampleScope } from '../engine/metaSample';
import { squadApi } from '../services/squadApi';
import { isCompleteBuildState } from '../engine/buildStateGuard';
import type { AppStore } from '../store/useAppStore';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';
import { formatAscendancyKo, formatClassKo } from '../data/curatedCommunityCatalog';
import { GEAR_SLOT_LABELS_KO } from '../data/poe2ItemCatalog';

const SLOT_LABELS_KO: Record<string, string> = GEAR_SLOT_LABELS_KO;

const example = {
  source: '직접 입력 예시',
  league: 'Standard',
  asOf: '2026-12-14T00:00:00Z',
  rows: [
    {
      id: 'a1',
      level: 80,
      classId: 'Ranger',
      ascendancy: 'Deadeye',
      skill: '번개 화살',
      treeVersion: '1_0',
      items: { ring_1: '반지', ring_2: '' },
      nodes: { shared: ['143'], set1: [] },
    },
  ],
};
export function MetaSamplePanel({ store, league }: { store: AppStore; league: string }) {
  const [sample, setSample] = useState<MetaSample>();
  const [previous, setPrevious] = useState<MetaSample>();
  const [scope, setScope] = useState<SampleScope>('shared');
  const [classId, setClass] = useState('');
  const [slot, setSlot] = useState('');
  const [levelDraft, setLevelDraft] = useState('1');
  const level = (() => {
    const v = Math.trunc(Number(levelDraft));
    return Number.isFinite(v) && v >= 1 ? Math.min(100, v) : 1;
  })();
  const [selected, setSelected] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [highlight, setHighlight] = useState('');
  const tree = store.pob2Bundle?.tree;
  const edges = useMemo(
    () =>
      tree && sample
        ? tree.edges
            .map(([a, b]) => {
              const start = tree.nodes[a],
                end = tree.nodes[b];
              return start && end ? 'M' + start.x + ' ' + start.y + 'L' + end.x + ' ' + end.y : '';
            })
            .join('')
        : '',
    [tree, sample],
  );
  const stats = useMemo(
    () => (sample && tree ? adoption(sample, tree, scope, classId, level, slot) : null),
    [sample, tree, scope, classId, level, slot],
  );
  const prior = useMemo(
    () => (previous && tree ? adoption(previous, tree, scope, classId, level, slot) : null),
    [previous, tree, scope, classId, level, slot],
  );
  if (!tree || !store.pob2State) return null;
  const mine = sampleBuild('현재', store.pob2State);
  const choose = (data: MetaSample) => {
    if (data.league !== league) throw new Error('선택한 리그와 표본의 리그가 다릅니다.');
    if (!data.rows.length) throw new Error('현재 사용 가능한 캐릭터 표본이 없습니다.');
    setPrevious(
      sample && sample.source === data.source && Date.parse(sample.asOf) < Date.parse(data.asOf)
        ? sample
        : undefined,
    );
    setSample(data);
    setClass('');
    setLevelDraft('1');
    setSelected('');
    setSlot('');
    setMessage('');
  };
  const importData = async (file?: File) => {
    setBusy(true);
    try {
      if (file) {
        if (file.size > 5_000_000) throw new Error('파일은 5MB 이하로 준비하세요.');
        const parsed = parseSample(await file.text());
        choose({ ...parsed, source: '로컬 파일 · ' + parsed.source });
      } else {
        const { entries } = await squadApi.listCommunityEntries(store.serverUrl, {
          kind: 'build',
          league,
          sort: 'newest',
          limit: 100,
        });
        const rows = entries.flatMap((e) =>
          e.league === league && isCompleteBuildState(e.payload?.pob2State)
            ? [sampleBuild(e.id, e.payload.pob2State)]
            : [],
        );
        choose({
          source: '서버 등록 빌드 · 최근 100개 중 공개된 구성',
          league,
          asOf: new Date().toISOString(),
          rows,
        });
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '자료를 확인하세요.');
    } finally {
      setBusy(false);
    }
  };
  const view = stats?.rows.find((r) => r.id === selected);
  const myNodes = new Set(mine.nodes?.[scope]);
  const selectedNodes = view?.treeVersion === tree.version ? view.nodes?.[scope] : undefined;
  const { minX, minY, maxX, maxY } = tree.bounds;
  const active = stats?.nodes.values.find((r) => r.name === highlight);
  const focus = active ? tree.nodes[active.name] : null;
  const groups = { ascendancies: '전직', skills: '주력 스킬', items: '장비', nodes: '패시브' };
  return (
    <section className="panel panel-body" aria-label="캐릭터 표본 비교">
      <h2 className="panel-title">장비 채택률과 패시브 분포</h2>
      <p className="panel-hint">
        선택한 파일·보관함·서버 등록 표본만 분석합니다. 외부 래더 전체를 대표하지 않습니다. 같은 출처의 다음 파일을
        열면 전기 대비 변화를 보여 줍니다. 중복 ID는 마지막 행을 사용합니다.
      </p>
      <div className="road-actions">
        <label className="btn btn-sm road-picker">
          표본 JSON 열기
          <input
            disabled={busy}
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importData(file);
              e.target.value = '';
            }}
          />
        </label>
        <button type="button" className="btn btn-sm" disabled={!store.serverUrl || busy} onClick={() => void importData()}>
          서버 등록 표본
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => {
            try {
              choose({
                source: '내 보관함 · 리그 직접 지정',
                league,
                asOf: new Date().toISOString(),
                rows: store.savedBuilds.map((s) => sampleBuild(s.id, s.state)),
              });
            } catch {
              setMessage('보관함에 빌드를 먼저 저장하세요.');
            }
          }}
        >
          내 보관함 비교
        </button>
        <a
          className="btn btn-sm"
          href={
            'data:application/json;charset=utf-8,' +
            encodeURIComponent(JSON.stringify({ ...example, league }, null, 2))
          }
          download="sample.json"
        >
          양식 받기
        </a>
        {sample && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setSample(undefined);
              setPrevious(undefined);
              setMessage('');
            }}
          >
            표본 지우기
          </button>
        )}
      </div>
      {message && <p role="alert">{message}</p>}
      {sample && stats && (
        <>
          <p>
            {sample.source} · {league} · {new Date(sample.asOf).toLocaleString('ko-KR')} · {stats.rows.length}건 ·
            중복 {stats.duplicates}건 제거
          </p>
          {previous && (
            <small>이전 관측 {new Date(previous.asOf).toLocaleString('ko-KR')} · 동일 조건의 비율 차이</small>
          )}
          <div className="road-actions">
            <select
              aria-label="표본 직업"
              className="select"
              value={classId}
              onChange={(e) => setClass(e.target.value)}
            >
              <option value="">모든 직업</option>
              {[...new Set(sample.rows.map((r) => r.classId))].map((c) => (
                <option key={c} value={c}>
                  {formatClassKo(c)}
                </option>
              ))}
            </select>
            <label>
              최소 레벨{' '}
              <input
                className="input num"
                style={{ width: 78 }}
                type="number"
                min={1}
                max={100}
                value={levelDraft}
                onChange={(e) => setLevelDraft(e.target.value)}
                onBlur={() => setLevelDraft(String(level))}
              />
            </label>
            <select
              aria-label="표본 장비 부위"
              className="select"
              value={slot}
              onChange={(e) => setSlot(e.target.value)}
            >
              <option value="">전체 공개 부위</option>
              {[...new Set(sample.rows.flatMap((r) => Object.keys(r.items ?? {})))].map((s) => (
                <option key={s} value={s}>
                  {SLOT_LABELS_KO[s] ?? s}
                </option>
              ))}
            </select>
            <select
              aria-label="표본 무기 세트"
              className="select"
              value={scope}
              onChange={(e) => setScope(e.target.value as SampleScope)}
            >
              <option value="shared">공용 노드</option>
              {[1, 2, 3].map((i) => (
                <option key={i} value={'set' + i}>
                  세트 {i}
                </option>
              ))}
            </select>
          </div>
          <div className="road-grid">
            {Object.entries(groups).map(([key, label]) => {
              const k = key as keyof typeof groups;
              const group = stats[k],
                before = prior?.[k];
              const old = new Map(before?.values.map((x) => [x.name, x.pct]));
              return (
                <div key={key}>
                  <strong>
                    {label} · 관측 {group.denominator}/{stats.rows.length}
                  </strong>
                  {!group.values.length && <p className="panel-hint">표시할 항목 없음</p>}
                  {group.values.slice(0, 8).map((row) => (
                    <div className="road-value" key={row.name}>
                      <span>
                        {k === 'nodes'
                          ? localizePoe2NodeNameKo(tree.nodes[row.name])
                          : k === 'ascendancies'
                            ? formatAscendancyKo(row.name)
                            : row.name}
                      </span>
                      <span>
                        {row.n}건 · {row.pct.toFixed(1)}%{' '}
                        {before?.denominator ? '(' + (row.pct - (old.get(row.name) ?? 0)).toFixed(1) + '%p)' : ''}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          <p className="panel-hint">
            각 항목은 해당 정보가 공개된 표본에서 캐릭터당 한 번만 셉니다. 트리 {tree.version} · 제외한 노드{' '}
            {stats.ignored}개 · 금색 테두리는 내 노드입니다.
          </p>
          {stats.nodes.values.length > 0 && (
            <div className="road-grid">
              <div>
                <label>
                  지도에서 노드 확인
                  <select
                    className="select"
                    value={active?.name ?? ''}
                    onChange={(e) => setHighlight(e.target.value)}
                  >
                    <option value="">전체 분포</option>
                    {stats.nodes.values.map((n) => (
                      <option key={n.name} value={n.name}>
                        {localizePoe2NodeNameKo(tree.nodes[n.name])} · {n.pct.toFixed(1)}%
                      </option>
                    ))}
                  </select>
                </label>
                {active && focus && (
                  <p>
                    {localizePoe2NodeNameKo(focus)} · {active.n}/{stats.nodes.denominator}명 ·{' '}
                    {myNodes.has(active.name) ? '내 빌드에 있음' : '내 빌드에 없음'}
                  </p>
                )}
                <p className="panel-hint">
                  밝고 큰 점일수록 많이 채택한 노드입니다. 이 비율은 피해 기여도를 나타내지 않습니다.
                </p>
              </div>
              <svg
                viewBox={[minX - 500, minY - 500, maxX - minX + 1000, maxY - minY + 1000].join(' ')}
                role="img"
                aria-label="표본 패시브 채택률 지도"
                style={{ width: '100%', height: 310 }}
              >
                <path d={edges} stroke="var(--border-strong)" fill="none" strokeWidth={34} />
                {stats.nodes.values.map(({ name, pct }) => {
                  const n = tree.nodes[name];
                  return (
                    <circle
                      key={name}
                      cx={n.x}
                      cy={n.y}
                      r={150 + 2 * pct}
                      onClick={() => setHighlight(name)}
                      style={{ cursor: 'pointer' }}
                      fill="var(--jade)"
                      fillOpacity={0.25 + pct * 0.0075}
                      stroke={myNodes.has(name) ? 'var(--gold)' : 'none'}
                      strokeWidth={70}
                    >
                      <title>
                        {localizePoe2NodeNameKo(n)} · {pct.toFixed(1)}%
                      </title>
                    </circle>
                  );
                })}
                {focus && (
                  <circle
                    cx={focus.x}
                    cy={focus.y}
                    r={630}
                    stroke="white"
                    strokeWidth={110}
                    fill="none"
                    pointerEvents="none"
                  />
                )}
              </svg>
            </div>
          )}
          <select
            className="select"
            aria-label="개별 표본 비교"
            value={view?.id ?? ''}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">내 빌드와 비교할 캐릭터 선택</option>
            {stats.rows.map((r, i) => (
              <option key={r.id} value={r.id}>
                {i + 1} · {formatClassKo(r.classId)} Lv.{r.level} · {r.skill}
              </option>
            ))}
          </select>
          {view && (
            <div>
              <p>
                주력 스킬 · {mine.skill || '미상'} → {view.skill || '미상'}
              </p>
              {Object.entries(view.items ?? {})
                .filter(([k, v]) => mine.items?.[k] !== v)
                .map(([k, v]) => (
                  <div key={k}>
                    {SLOT_LABELS_KO[k] ?? k} · {mine.items?.[k] || '—'} → {v || '비어 있음'}
                  </div>
                ))}
              <p>
                내게 없는 패시브 ·{' '}
                {selectedNodes
                  ? [...new Set(selectedNodes)]
                      .filter((id) => tree.nodes[id] && !myNodes.has(id))
                      .map((id) => localizePoe2NodeNameKo(tree.nodes[id]))
                      .join(', ') || '없음'
                  : '버전 또는 세트 정보 미확인'}
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
