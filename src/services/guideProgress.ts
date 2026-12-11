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

export function saveGuideProgress(progress: GuideProgress): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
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
