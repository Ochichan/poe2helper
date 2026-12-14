import { BUILD_PRESETS, BUILD_RATING_LABELS } from '../data/buildPresets';
import type { CommunityEntryRecord } from '../types/poe2';
import { ratingOrder, type StarterGoal } from '../ai/starterSimulation';

export function guideInfo(entry: CommunityEntryRecord, goal: StarterGoal) {
  const preset =
    entry.isCurated && entry.kind === 'build' && /^1\.0(?:\.|$)/.test(entry.patch)
      ? BUILD_PRESETS.find((p) => entry.id === 'curated-build-' + p.id && p.id === entry.payload?.presetId)
      : undefined;
  const keys = ratingOrder[goal];
  const values = preset ? keys.map((key) => preset.ratings[key]) : [];
  const rated = values.length > 0 && values.every((v) => Number.isInteger(v) && v >= 1 && v <= 5);
  const score = rated ? values.reduce((total, v) => total * 10 + v, 0) : 0;
  const tier = rated ? ['', 'D', 'C', 'B', 'A', 'S'][values[0]] : '미평가';
  const reason = rated
    ? keys.map((key, i) => BUILD_RATING_LABELS.find((r) => r.key === key)?.labelKo + ' ' + values[i]).join(' → ')
    : '현행 패치의 편집 평가 없음';
  return {
    preset,
    score,
    tier,
    reason,
    difficulty: preset
      ? preset.ratings.ease >= 4
        ? '입문'
        : preset.ratings.ease === 3
          ? '보통'
          : '숙련'
      : '미평가',
  };
}

export const activeGuideKey = 'wl.guide.following.v1';
export function followedStage(level: number) {
  try {
    const id = localStorage.getItem(activeGuideKey);
    const preset = BUILD_PRESETS.find((p) => p.id === id);
    return preset?.guide.level_intervals.find((s) => s.min_level <= level && level <= s.max_level) ?? null;
  } catch {
    return null;
  }
}
