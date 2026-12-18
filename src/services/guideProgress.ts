import type { ImportedGuide } from '../engine/guideImportEngine';

const STORAGE_KEY = 'wraeclast.guide-progress.v1';
export interface GuideProgress {
  guide: ImportedGuide;
  selectedClass?: string;
  checked: string[];
  starred: string[];
  translation: string;
  sourceUrl: string;
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

export function readGuideProgress(): GuideProgress | null {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as GuideProgress | null;
    const g = saved?.guide;
    if (!saved || !g || (g.dataVersion !== undefined && g.dataVersion !== '0_5' && g.dataVersion !== '1_0') ||
        (saved.selectedClass !== undefined && typeof saved.selectedClass !== 'string') ||
        (g.originalText !== undefined && typeof g.originalText !== 'string') || typeof g.title !== 'string' || typeof g.body !== 'string' ||
        !strings(saved.checked) || !strings(saved.starred) ||
        typeof saved.translation !== 'string' || typeof saved.sourceUrl !== 'string' ||
        !Array.isArray(g.stages) || !Array.isArray(g.options) || !Array.isArray(g.glossary) ||
        !Array.isArray(g.passives)) return null;
    if (!g.stages.every((s) => typeof s.title === 'string' && typeof s.id === 'string' &&
        Array.isArray(s.gems) && s.gems.every((gem) => typeof gem.key === 'string' &&
          typeof gem.id === 'string' && typeof gem.nameEn === 'string' && typeof gem.nameKo === 'string')) ||
        !g.options.every((o) => typeof o.slot === 'string' && typeof o.id === 'string' &&
          typeof o.textEn === 'string' && (o.textKo === null || typeof o.textKo === 'string')) ||
        !g.glossary.every((term) => typeof term.en === 'string' && typeof term.ko === 'string') ||
        !g.passives.every((p) => typeof p.nameKo === 'string')) return null;
    return saved;
  } catch {
    return null;
  }
}

export interface GuideProgressSaveResult {
  ok: boolean;
  error?: string;
}

export function saveGuideProgress(progress: GuideProgress): GuideProgressSaveResult {
  if (typeof localStorage === 'undefined') return { ok: false, error: '이 환경에서는 가이드 진행 상태를 저장할 수 없습니다.' };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : '가이드 진행 상태 저장이 거부되었습니다.',
    };
  }
}

export function getNextGuideGem(): string | null {
  const saved = readGuideProgress();
  if (!saved) return null;
  for (const stage of saved.guide.stages) {
    const gem = stage.gems.find((g) => !saved.checked.includes(g.key));
    if (gem) return `${stage.title} · ${gem.nameKo}`;
  }
  return null;
}

/** A stage's ordinal changes when a new section is inserted. Carry only unambiguous matches. */
export function reviseGuide(old: GuideProgress|null, guide:ImportedGuide, sourceUrl:string):GuideProgress {
  const empty={guide,sourceUrl,checked:[],starred:[],translation:''};
  if(!old) return empty;
  if(JSON.stringify(old.guide)===JSON.stringify(guide)) return {...old,guide,sourceUrl};
  if(!sourceUrl || old.sourceUrl!==sourceUrl || old.guide.dataVersion!==guide.dataVersion) return empty;
  const stage=(s:ImportedGuide['stages'][number])=>JSON.stringify([s.title,s.minLevel,s.maxLevel]);
  const gems=(g:ImportedGuide)=>g.stages.flatMap(s=>s.gems.map(x=>({id:x.key,ref:JSON.stringify([stage(s),x.id,x.linkedTo])})));
  const options=(g:ImportedGuide)=>g.options.map(o=>({id:o.id,ref:JSON.stringify([o.slot,o.textEn,
    g.stages.filter(s=>s.id===o.stageId).map(stage)])}));
  function remap(items:typeof gems,keys:string[]){
    const prev=items(old!.guide), next=items(guide);
    const selected=new Set(keys);
    const index=(rows:ReturnType<typeof gems>)=>{
      const map=new Map<string,string|null>();
      for(const row of rows) map.set(row.ref,map.has(row.ref)?null:row.id);
      return map;
    };
    const a=index(prev),b=index(next);
    return next.filter(r=>b.get(r.ref)===r.id && selected.has(a.get(r.ref)??'')).map(r=>r.id);
  }
  return {...empty,checked:remap(gems,old.checked),starred:remap(options,old.starred)};
}
