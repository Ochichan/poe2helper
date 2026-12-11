import { resolveLaunchClassTree } from '../engine/launchTreeClassOverrides';
import { Fragment, useEffect, useRef, useState } from 'react';
import { recommendedGuideSupports } from '../engine/guideRecommendations';
import { Star } from 'lucide-react';
import type { OfficialBuildGuide } from '../data/buildData';
import { buildGuideRegex, parseBuildGuide } from '../engine/guideImportEngine';
import { guideStageHasCalculableSkill, officialGuideFromImport, workstationFromGuide } from '../engine/guideExport';
import { fetchGuidePage, translateGuideText } from '../services/guidePage';
import { readGuideProgress, saveGuideProgress, type GuideProgress } from '../services/guideProgress';
import { loadCraftDb, loadFullPob2Bundle, loadPob2LaunchTreeData } from '../services/pob2DataLoader';
import type { AppStore } from '../store/useAppStore';
import './build/guideImport.css';

interface Props {
  store: AppStore;
  onEdit: (guide: OfficialBuildGuide) => void;
}

export function BuildGuideImportPanel({ store, onEdit }: Props) {
  const [progress, setProgress] = useState(readGuideProgress);
  const [url, setUrl] = useState(progress?.sourceUrl ?? '');
  const [draft, setDraft] = useState('');
  const [language, setLanguage] = useState<'ko' | 'en'>('ko');
  const [stageChoice, setStageChoice] = useState('');
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [busy, setBusy] = useState('');
  const request = useRef<AbortController | null>(null);
  const paste = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => request.current?.abort(), []);

  function update(next: GuideProgress) {
    setProgress(next);
    try {
      saveGuideProgress(next);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  async function run(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const task = new AbortController();
    request.current = task;
    setError('');
    setBusy(label);
    try {
      await action(task.signal);
    } catch (e) {
      if (!task.signal.aborted) {
        setError(e instanceof Error ? e.message : '가이드를 읽지 못했습니다.');
        if (label === 'URL 읽는 중') paste.current?.focus();
      }
    } finally {
      request.current = null;
      if (!task.signal.aborted) setBusy('');
    }
  }

  function importText(fromUrl: boolean) {
    void run(fromUrl ? 'URL 읽는 중' : '본문 분석 중', async (signal) => {
      const source = fromUrl ? await fetchGuidePage(url) : draft;
      const [bundle, db] = await Promise.all([loadFullPob2Bundle(), loadCraftDb()]);
      if (signal.aborted) return;
      let guide = parseBuildGuide(source, bundle, db);
      if (guide.classId === 'Duelist') {
        const tree = resolveLaunchClassTree(await loadPob2LaunchTreeData(), 'Duelist');
        if (signal.aborted) return;
        guide = parseBuildGuide(source, { ...bundle, tree }, db);
      }
      const original = progress && JSON.stringify(guide) === JSON.stringify(progress.guide) ? progress : null;
      update({ guide, checked: original?.checked ?? [], starred: original?.starred ?? [],
        translation: original?.translation ?? '', sourceUrl: fromUrl ? url.trim() : '' });
      setStageChoice('');
    });
  }

  const guide = progress?.guide;
  const classId = progress?.selectedClass ?? guide?.classId ?? '';
  function chooseClass(next: string) {
    if (!progress || !guide) return;
    if ((next === 'Duelist') === (classId === 'Duelist')) {
      update({ ...progress, selectedClass: next });
      return;
    }
    void run('패시브 대조 중', async (signal) => {
      const [bundle, db] = await Promise.all([loadFullPob2Bundle(), loadCraftDb()]);
      const tree = next === 'Duelist' ? resolveLaunchClassTree(await loadPob2LaunchTreeData(), next) : bundle.tree;
      if (signal.aborted) return;
      const parsed = parseBuildGuide(guide.originalText ?? guide.body, { ...bundle, tree }, db);
      update({ ...progress, selectedClass: next, guide: { ...guide, passives: parsed.passives } });
    });
  }
  const stage = guide?.stages.find((s) => s.id === stageChoice) ??
    guide?.stages.find((s) => s.gems.some((g) => g.kind === 'active')) ?? guide?.stages[0];
  const regex = guide && progress ? buildGuideRegex(guide.options, progress.starred, language) : '';
  const changeMark = (key: 'checked' | 'starred', id: string) => {
    if (!progress) return;
    const current = progress[key];
    update({ ...progress, [key]: current.includes(id) ? current.filter((v) => v !== id) : [...current, id] });
  };
  const asOfficial = () => guide && progress ? officialGuideFromImport(guide, classId, progress.translation) : null;

  return (
    <section className="panel guide-import" aria-label="해외 빌드 가이드">
      <header className="panel-header"><h2 className="panel-title">해외 빌드 가이드 가져오기</h2></header>
      <div className="panel-body">
        <label className="field-label" htmlFor="guide-source-url">Mobalytics · Maxroll URL</label>
        <div className="guide-actions">
          <input className="input" id="guide-source-url" aria-label="해외 가이드 URL" type="url" placeholder="https://maxroll.gg/poe2/…"
            value={url} onChange={(e) => setUrl(e.target.value)} />
          <button type="button" className="btn" disabled={!!busy || !url.trim()} onClick={() => importText(true)}>URL 가져오기</button>
        </div>
        <label className="field-label" htmlFor="guide-source-text">가이드 본문</label>
        <textarea id="guide-source-text" ref={paste} className="textarea" rows={3} value={draft}
          onChange={(e) => setDraft(e.target.value)} placeholder="사이트의 가이드 본문, HTML 또는 마크다운을 붙여넣으세요." />
        <div className="guide-actions">
          <button type="button" className="btn btn-primary" disabled={!!busy || !draft.trim()} onClick={() => importText(false)}>붙여넣은 가이드 분석</button>
          {busy && <span role="status">{busy}…</span>}
        </div>
        {error && <p role="alert">{error}</p>}
        {storageError && <p role="alert">기기에 저장할 공간이 없습니다. 지금 보이는 진행 상태는 창을 닫으면 사라집니다.</p>}
        {guide && progress && <article className="guide-result">
          <h3>{guide.title}</h3>
          {progress.sourceUrl && <small>{progress.sourceUrl}</small>}
          {guide.classId && <p>{[guide.classId, guide.ascendancyId].filter(Boolean).join(' · ')}</p>}
          {guide.stages.map((s) => <fieldset key={s.id} disabled={!!busy} className="guide-stage">
            <legend>{s.title}</legend>
            {s.gems.length === 0 && <span>이 구간에서 확인된 젬이 없습니다.</span>}
            {s.gems.map((gem) => {
              const linked = s.gems.find((g) => g.kind === 'active' && g.id === gem.linkedTo);
              const hints = gem.kind === 'active' && store.pob2Bundle
                ? recommendedGuideSupports(gem.id, s.gems.filter(g => g.linkedTo === gem.id).map(g => g.id), store.pob2Bundle.gems)
                : [];
              return <Fragment key={gem.key}><label className="guide-gem">
                <input type="checkbox" aria-label={`${s.title} ${gem.nameKo} 장착`} checked={progress.checked.includes(gem.key)}
                  onChange={() => changeMark('checked', gem.key)} />
                <span>{gem.nameKo}</span>
                {gem.nameEn !== gem.nameKo && <small lang="en">{gem.nameEn}</small>}
                {linked && <small>{linked.nameKo} 보조</small>}
              </label>
                {hints.length > 0 && <details className="guide-recommended">
                  <summary>{gem.nameKo} · 게임 추천 보조젬</summary>
                  <p>{hints.join(' · ')}</p>
                </details>}
              </Fragment>;
            })}
          </fieldset>)}
          {guide.passives.length > 0 && <p>패시브 · {guide.passives.map((p) => p.nameKo).join(' · ')}</p>}
          {guide.options.length > 0 && <section aria-label="가이드 장비 옵션">
            <h4>장비 옵션</h4>
            <p className="panel-hint">상점에서 찾을 옵션에 별표를 표시하세요. 선택한 언어로 확인된 옵션을 250자까지 담습니다.</p>
            {guide.options.map((o) => <button type="button" disabled={!!busy} key={o.id} className="guide-option"
              aria-label={`${o.slot} ${o.textKo ?? o.textEn} 별표`} aria-pressed={progress.starred.includes(o.id)}
              onClick={() => changeMark('starred', o.id)}>
              <Star size={15} fill={progress.starred.includes(o.id) ? 'currentColor' : 'none'} />
              <small>{o.slot}</small><span>{o.textKo ?? o.textEn}</span>
            </button>)}
            <fieldset className="guide-actions guide-language"><legend>정규식 언어</legend>
              {(['ko', 'en'] as const).map((value) => <label key={value}><input type="radio" name="guide-regex-lang"
                checked={language === value} onChange={() => setLanguage(value)} /> {value === 'ko' ? '한국어' : '영어'}</label>)}
            </fieldset>
            <output className="regex-output-box">{regex || '표시할 검색어가 없습니다.'}</output>
            <div className="guide-actions"><small>{regex.length} / 250자</small>
              <button type="button" className="btn btn-sm" disabled={!regex || !!busy} onClick={() => store.saveRegexQuickslot({
                nameKo: guide.title, mode: 'vendor', clientLang: language, regex,
              })}>정규식 퀵슬롯 저장</button>
            </div>
          </section>}
          <details><summary>가이드 본문 · 용어 대조</summary>
            <p className="guide-prose">{guide.body}</p>
            {guide.glossary.length > 0 && <dl>{guide.glossary.map(({ en, ko }) =>
              <div key={en}><dt lang="en">{en}</dt><dd>{ko}</dd></div>)}</dl>}
            {store.aiSettings.provider === 'local_coach'
              ? <button type="button" className="btn btn-sm" onClick={() => store.setAiConnectionModalOpen(true)}>번역용 AI 연결</button>
              : <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void run('번역 중', async (signal) => {
                const translation = await translateGuideText(guide.body, guide.glossary.map(({ en, ko }) => [en, ko]), store.aiSettings, signal);
                if (!signal.aborted) update({ ...progress, translation });
              })}>연결한 AI로 본문 번역</button>}
            {progress.translation && <p className="guide-prose">{progress.translation}</p>}
          </details>
          <div className="guide-actions">
            <label>빌드 클래스 <select className="select" value={classId} disabled={!!busy} onChange={(e) => chooseClass(e.target.value)}>
              <option value="" disabled>클래스 선택</option>
              {!store.pob2Bundle?.tree.classes.some(c => c.id === 'Duelist') && <option value="Duelist">듀얼리스트</option>}
              {store.pob2Bundle?.tree.classes.map((c) => <option key={c.id} value={c.id}>{c.nameKo}</option>)}
            </select></label>
            {guide.stages.length > 1 && <label>워크스테이션 구간 <select className="select" value={stage?.id ?? ''} onChange={(e) => setStageChoice(e.target.value)}>
              {guide.stages.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select></label>}
          </div>
          {classId === 'Duelist' && <p className="panel-hint">듀얼리스트는 1.0 .build 가이드로 저장할 수 있습니다. 현재 PoB2 계산기는 0.5 트리를 사용합니다.</p>}
          <div className="guide-actions">
            <button type="button" className="btn btn-primary" disabled={!!busy || !store.pob2Bundle?.tree.classes.some(c => c.id === classId) || !guideStageHasCalculableSkill(stage, store.pob2Bundle)}
              onClick={() => {
                if (!stage || !store.pob2Bundle) return;
                const state = workstationFromGuide(guide, stage.id, classId, store.pob2Bundle);
                if (state && store.createBlankBuildInVault(state.buildName, state)) store.setBuildSubTab('skills');
              }}>새 PoB2 빌드로 열기</button>
            <button type="button" className="btn" disabled={!!busy || !classId} onClick={() => {
              const output = asOfficial();
              if (output) onEdit(output);
            }}>.build 편집기로 보내기</button>
            <button type="button" className="btn" disabled={!!busy || !classId} onClick={() => {
              const output = asOfficial();
              if (output) void store.saveOfficialBuildToDisk(`guide-${crypto.randomUUID()}.build`, output);
            }}>인게임 .build 저장</button>
          </div>
        </article>}
      </div>
    </section>
  );
}
