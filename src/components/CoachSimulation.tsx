import { useState } from 'react';
import { ArrowRight, GitBranch, Play } from 'lucide-react';
import { classSimulationPrompt, currentSimulationPrompt, starterPrompt } from '../ai/coachSimulation';
import { ratingOrder, routeNames, simulateStarter, starterGoals, type StarterGoal, type StarterSimulation } from '../ai/starterSimulation';
import { BUILD_PRESETS, BUILD_RATING_LABELS } from '../data/buildPresets';
import { resolveBuildPreset } from '../engine/buildPresetEngine';
import { loadPob2TreeData } from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';

const goals = Object.keys(starterGoals) as StarterGoal[];

export function CoachSimulationStart({ store }: { store: AppStore }) {
  const [goal, setGoal] = useState<StarterGoal>('easy');
  return (
    <section className="coach-start" aria-label="초보자 자동 시뮬레이션">
      <div>
        <strong>처음이라면 목표만 고르세요</strong>
        <span>로그인 없이 스타터 {BUILD_PRESETS.length}종의 패시브 경로를 비교해요.</span>
      </div>
      <div className="coach-start-actions">
        <select className="select" aria-label="스타터 추천 목표" value={goal}
          onChange={e => setGoal(e.target.value as StarterGoal)}>
          {goals.map(id => <option key={id} value={id}>{starterGoals[id]}</option>)}
        </select>
        <button className="btn btn-primary" type="button" disabled={store.aiStreaming}
          onClick={() => void store.sendAiMessage(starterPrompt(goal))}>
          <Play size={13} />스타터 자동 비교
        </button>
      </div>
    </section>
  );
}

export function CurrentBuildSimulation({ store }: { store: AppStore }) {
  const report = store.pob2Report;
  if (!report) return null;
  const full = report.calculation.completeDpsAvailable || Boolean(store.pobPrecise?.view.available);
  const label = full ? '내 빌드 자동 비교' : '내 직업 스타터';
  return (
    <button type="button" className="btn btn-sm btn-ghost" disabled={store.aiStreaming}
      onClick={() => void store.sendAiMessage(full ? currentSimulationPrompt : classSimulationPrompt)}
      aria-label={label} title={full ? '현재 장비로 공격과 생존에 유리한 다음 1~5포인트 비교' : '현재 직업과 같은 스타터부터 비교'}>
      <GitBranch size={13} /><span className="ai-long-label">{label}</span><span className="ai-short-label">{full ? '내 빌드' : '내 직업'}</span>
    </button>
  );
}

// Short play instructions and tradeoffs for readers who don't know the guide terminology.
const tips: Record<string, [string, string]> = {
  'lich-plants-entangle-vines': ['덩굴을 깔고 천둥폭풍을 겹쳐 무리를 정리해요.', '보스 한 명을 상대할 때는 뼈 폭풍으로 바꾸는 연습이 필요해요.'],
  'smith-white-armour-scarred-forge': ['도약 강타로 적에게 접근해 화염 주문을 발동해요.', '맞아야 보호막을 다시 채우는 구성이라 보스가 잠시 사라지면 회복이 어려워요.'],
  'amazon-zero-evasion-accuracy-crit': ['번개 창으로 무리를, 폭풍 창으로 보스를 상대해요.', '창을 바꿀 때는 피해와 함께 명중률도 확인하세요.'],
  'lich-frozen-lowlife-blackflame': ['화염 폭발을 모았다가 한꺼번에 터뜨려요.', '생명력을 낮게 유지하므로 보호막을 먼저 갖춰야 해요.'],
  'varashta-no-djinn-staff-focus': ['겨울의 눈으로 공격하고 강한 적에게 번개 전도를 써요.', '지팡이와 집중구를 함께 쓰는 전직 조건을 먼저 확인하세요.'],
  'pathfinder-rank1-poison-racer': ['이동하면서 화살로 중독을 퍼뜨려요.', '한 번에 큰 피해를 주기보다 중독이 쌓일 시간이 필요해요.'],
  'shaman-empty-charm-reactor': ['토템이 대신 주문을 쓰는 동안 적의 공격을 피해요.', '호신부를 비워야 해서 동결과 기절에 따로 대비해야 해요.'],
  'tactician-supporting-fire-statstack': ['소환수를 곁에 두고 지원 사격으로 넓은 범위를 공격해요.', '장비를 교체할 때 힘과 민첩도 챙겨야 해요.'],
  'titan-shield-wall-supercharged-slam': ['방패벽을 세운 뒤 강타를 모아 터뜨려요.', '공격 준비가 길어서 보스가 멈추는 순간을 노리세요.'],
  'chayula-twin-dreamer': ['적에게 다가가 분신과 함께 공격해요.', '근접전에서 분신을 유지하면서 공격을 피해야 해요.'],
  'chayula-hollow-doppelganger': ['맨손으로 싸우며 분신을 보내 폭발시켜요.', '생명력 대신 보호막에 의존하므로 장비를 갖춘 뒤 전환하세요.'],
};

export function StarterResults({ result, store }: { result: StarterSimulation; store: AppStore }) {
  const [selected, setSelected] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [opening, setOpening] = useState(false);
  const [stage, setStage] = useState(0);
  const [classKo, setClassKo] = useState(result.preferredClassKo ?? '');
  const candidates = result.candidates.filter(item => !classKo || item.classKo === classKo);
  const row = candidates[selected];
  const preset = BUILD_PRESETS.find(p => p.id === row?.id);
  if (!preset || !row) return <p>스타터 목록이 바뀌었어요. 다시 비교해 주세요.</p>;
  const [play, caution] = tips[row.id] ?? [preset.taglineKo, preset.weaknessesKo[0]];
  const intervals = preset.guide.level_intervals;
  const step = intervals[stage] ?? intervals[0];
  const keys = ratingOrder[result.goal];
  const labels = keys.map(key => BUILD_RATING_LABELS.find(item => item.key === key)!.labelKo);
  const open = async () => {
    setOpening(true);
    try {
      const tree = await loadPob2TreeData('1_0');
      const fresh = simulateStarter(tree, preset);
      if (!fresh || fresh.route !== row.route || fresh.points !== row.points ||
        fresh.ascendancyPoints !== row.ascendancyPoints || fresh.missing.join() !== row.missing.join()) {
        store.pushToast('gold', '경로가 바뀌었어요', '스타터를 다시 비교한 뒤 선택하세요.');
        return;
      }
      const { state } = resolveBuildPreset(tree, preset, fresh.route);
      state.notes = [
        play, caution, `먼저 찍을 목표 · ${fresh.firstTargets.join(' → ')}`,
        ...(fresh.missing.length ? [`빠진 목표 · ${fresh.missing.join(', ')}`] : []),
        ...intervals.map(part => [
          `${part.min_level}~${part.max_level}레벨`, part.skills_note, part.weapon_note, part.armour_note, part.ring_amulet_note,
        ].join('\n')),
      ].join('\n\n');
      if (store.canCreateBuildInVault && !store.canCreateBuildInVault()) {
        store.pushToast(
          'crimson',
          '보관함이 가득 찼습니다',
          '빌드 보관함(최대 50개)이 가득 차서 새 빌드를 저장하지 못했습니다. 기존 빌드를 정리한 뒤 다시 시도해 주세요.',
        );
        return;
      }
      if (store.isDemoDataActive) store.clearDemoData();
      if (!store.createBlankBuildInVault(preset.nameKo, state)) return;
      store.setAiDrawerOpen(false);
      store.setBuildSubTab('tree');
      store.setActiveView('build');
    } catch {
      store.pushToast('crimson', '빌드를 열 수 없어요', '1.0 트리 데이터를 확인한 뒤 다시 시도하세요.');
    } finally {
      setOpening(false);
    }
  };
  return (
    <section className="starter-results" aria-label="스타터 비교 결과">
      <div className="starter-goals" role="group" aria-label="다른 목표로 다시 비교">
        {goals.map(id => <button className={id === result.goal ? 'filter-chip active' : 'filter-chip'}
          type="button" key={id} aria-pressed={id === result.goal} disabled={store.aiStreaming || id === result.goal}
          onClick={() => void store.sendAiMessage(starterPrompt(id, classKo))}>{starterGoals[id]}</button>)}
        <select className="select" value={classKo} aria-label="추천 직업 필터" disabled={opening}
          onChange={e => { setClassKo(e.target.value); setSelected(0); setStage(0); setShowAll(false); }}>
          <option value="">모든 직업</option>
          {[...new Set(result.candidates.map(item => item.classKo))].map(name => <option key={name}>{name}</option>)}
        </select>
      </div>
      <div className="starter-split">
        <div>
          <div className="starter-row starter-label"><span>직업 · 전직</span><span>{labels[0]} 평점</span><span>필요 포인트</span></div>
          {candidates.slice(0, showAll ? undefined : 3).map((candidate, i) => {
            const source = BUILD_PRESETS.find(p => p.id === candidate.id);
            if (!source) return null;
            const skill = source.skills.find(s => s.id === source.activeSkillSetupId)?.nameKo.split(':').at(-1)?.split('(')[0].trim();
            return <button type="button" key={candidate.id} className="starter-row" aria-pressed={selected === i}
              disabled={opening} onClick={() => { setSelected(i); setStage(0); }}>
              <span><strong>{candidate.classKo} · {candidate.ascendancyKo}</strong>
                <small>{skill}{!!candidate.missing.length && ' · 일부 누락'}</small></span>
              <span>{source.ratings[keys[0]]}/5</span><span>{candidate.points}P</span>
            </button>;
          })}
          {candidates.length > 3 && <button className="btn btn-sm btn-ghost" type="button"
            aria-expanded={showAll} disabled={opening} onClick={() => {
              if (showAll && selected >= 3) { setSelected(0); setStage(0); }
              setShowAll(!showAll);
            }}>{showAll ? '상위 3개만 보기' : `전체 ${candidates.length}개 보기`}</button>}
        </div>
        <div className="starter-detail" aria-live="polite">
          <strong>{selected === 0 ? '첫 추천' : '선택한 빌드'} · {row.classKo} → {row.ascendancyKo}</strong>
          <p>{play}</p>
          <p className="starter-muted">{caution}</p>
          <div className="starter-stats">
            {keys.map((key, i) => <span key={key}>{labels[i]} {preset.ratings[key]}/5</span>)}
            <span>일반 {row.points}점 · 전직 {row.ascendancyPoints}점</span>
          </div>
          {!!row.missing.length && <p className="gold">경로에서 빠진 목표 {row.missing.length}개 · {row.missing.join(', ')}</p>}
          <details>
            <summary>패시브 경로 비교 · {routeNames[row.route]} 선택</summary>
            <p>{(Object.keys(routeNames) as Array<keyof typeof routeNames>).map(id =>
              `${routeNames[id]} ${row.costs[id] === undefined ? '제외' : row.costs[id] + '점'}`).join(' · ')}</p>
            <p>먼저 찍을 목표 · {row.firstTargets.join(' → ')}</p>
          </details>
          <details>
            <summary>레벨별로 따라 하기</summary>
            <div className="starter-goals">{intervals.map((part, index) => (
              <button type="button" key={part.id} className={stage === index ? 'filter-chip active' : 'filter-chip'}
                aria-pressed={stage === index} onClick={() => setStage(index)}>{part.min_level}~{part.max_level}레벨</button>
            ))}</div>
            <p>{step.skills_note}</p><p>{step.weapon_note}</p><p>{step.armour_note}</p><p>{step.ring_amulet_note}</p>
          </details>
          <button className="btn btn-primary" type="button" disabled={opening || store.aiStreaming} onClick={() => void open()}>
            {opening ? '경로 확인 중…' : `새 슬롯에서 ${preset.level}레벨 예시 열기`} <ArrowRight size={14} />
          </button>
          <small>현재 빌드는 보관함에 남아요. 새 빌드의 ‘기록 · 메모’에서 레벨별 안내를 볼 수 있어요.</small>
        </div>
      </div>
      <p className="starter-muted">1.0 트리에서 목표가 빠지지 않은 빌드를 우선하고 가이드 평점을 {labels.join(' → ')} 순으로 비교했어요.
        동점이면 누락이 적고 일반 포인트를 덜 쓰는 경로가 앞서요. 퀘스트 24점 획득을 가정하며 전체 공격력과 생존력은 계산하지 않아요.
        {result.excluded > 0 && ` 경로 조건을 충족하지 못한 ${result.excluded}종은 제외했어요.`}</p>
    </section>
  );
}
