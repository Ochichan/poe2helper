import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILD_PRESETS } from '../src/data/buildPresets';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import {
  BUILD_HISTORY_LIMIT,
  EMPTY_BUILD_HISTORY,
  compareBuildReports,
  compareBuildStructure,
  describeBuildChange,
  recordBuildChange,
  redoBuildChange,
  restoreBuildHistory,
  undoBuildChange,
  type BuildHistory,
} from '../src/engine/buildCompareEngine';
import { resolveBuildPreset } from '../src/engine/buildPresetEngine';
import { DEFAULT_BUILD_CONFIG } from '../src/engine/buildConfigEngine';
import { isCompleteBuildState } from '../src/engine/buildStateGuard';
import type { Pob2BuildState, Pob2CalcReport, Pob2TreeData } from '../src/types/pob2';

const tree: Pob2TreeData = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public', 'data', 'poe2-tree.json'), 'utf8'));

const base = (): Pob2BuildState => ({ ...createInitialPob2State(), allocatedNodeIds: ['a', 'b'] });
const edit = (state: Pob2BuildState, patch: Partial<Pob2BuildState>): Pob2BuildState => ({ ...state, ...patch });

describe('describeBuildChange', () => {
  const prev = base();

  it('labels each kind of change', () => {
    expect(describeBuildChange(prev, edit(prev, { allocatedNodeIds: ['a', 'b', 'c', 'd', 'e'] }))?.labelKo).toBe('패시브 +3');
    expect(describeBuildChange(prev, edit(prev, { allocatedNodeIds: ['a'] }))?.labelKo).toBe('패시브 -1');
    expect(describeBuildChange(prev, edit(prev, { allocatedNodeIds: ['a', 'x', 'y'] }))?.labelKo).toBe('패시브 +2 / -1');
    expect(describeBuildChange(prev, edit(prev, { socketedJewels: { s1: 'j1' } }))?.labelKo).toBe('주얼 변경');
    expect(describeBuildChange(prev, edit(prev, { skills: [] }))?.labelKo).toBe('스킬 변경');
    expect(describeBuildChange(prev, edit(prev, { activeSkillSetupId: 'other' }))?.labelKo).toBe('주력 스킬 변경');
    expect(describeBuildChange(prev, edit(prev, { classId: 'other' }))?.labelKo).toBe('클래스 변경');
    expect(describeBuildChange(prev, edit(prev, { level: 90 }))?.labelKo).toBe('레벨 90');
    expect(describeBuildChange(prev, edit(prev, { enemyLevel: prev.enemyLevel + 1 }))?.labelKo).toBe('적 설정 변경');
    expect(describeBuildChange(prev, edit(prev, { buildName: 'x' }))?.labelKo).toBe('이름 변경');
    expect(describeBuildChange(prev, edit(prev, { rule10ZeroTreeCrit: !prev.rule10ZeroTreeCrit }))?.labelKo).toBe('규칙 변경');
  });

  it('names the gear slot and merges only the typed fields of one item', () => {
    const typed = edit(prev, { gear: { ...prev.gear, helmet: { ...prev.gear.helmet, energyShield: 500, modLines: ['최대 생명력 +80'] } } });
    expect(describeBuildChange(prev, typed)).toEqual({ labelKo: `장비 변경 · ${prev.gear.helmet.slotKo}`, mergeKey: 'gear:helmet' });
    // Equipping another item is a discrete action, so two paste-equips into one slot stay two entries.
    const equipped = edit(prev, { gear: { ...prev.gear, helmet: { ...prev.gear.helmet, nameKo: '새 투구' } } });
    expect(describeBuildChange(prev, equipped)).toEqual({ labelKo: `장비 변경 · ${prev.gear.helmet.slotKo}`, mergeKey: null });
  });

  it('does not merge a rune socket change', () => {
    const next = edit(prev, { gear: { ...prev.gear, helmet: { ...prev.gear.helmet, socketedIds: ['rune-x'] } } });
    expect(describeBuildChange(prev, next)?.mergeKey).toBeNull();
  });

  it('returns null for a notes-only change or no change', () => {
    expect(describeBuildChange(prev, edit(prev, { notes: 'memo' }))).toBeNull();
    expect(describeBuildChange(prev, { ...prev })).toBeNull();
  });

  it('calls a change of more than two kinds a replacement', () => {
    const next = edit(prev, { level: 50, buildName: 'y', allocatedNodeIds: ['z'] });
    expect(describeBuildChange(prev, next)).toEqual({ labelKo: '빌드 교체', mergeKey: null });
  });

  it('gives a merge key only to fields the app lets the player type', () => {
    expect(describeBuildChange(prev, edit(prev, { enemyResPct: 10 }))?.mergeKey).toBe('enemyResPct');
    const setup = prev.skills[0];
    const skillEdit = (patch: Partial<typeof setup>) => edit(prev, { skills: [{ ...setup, ...patch }, ...prev.skills.slice(1)] });
    expect(describeBuildChange(prev, skillEdit({ gemLevel: setup.gemLevel + 1 }))?.mergeKey).toBe(`skill:${setup.id}:gemLevel`);
    expect(describeBuildChange(prev, skillEdit({ quality: setup.quality + 1 }))?.mergeKey).toBe(`skill:${setup.id}:quality`);
    expect(describeBuildChange(prev, skillEdit({ dpsCount: 3 }))?.mergeKey).toBe(`skill:${setup.id}:dpsCount`);
    expect(describeBuildChange(prev, skillEdit({ activeSkillId: 'OtherSkill' }))?.mergeKey).toBeNull();
    expect(describeBuildChange(prev, skillEdit({ gemLevel: setup.gemLevel + 1, supportIds: ['x'] }))?.mergeKey).toBeNull();
    expect(describeBuildChange(prev, edit(prev, { level: 80 }))?.mergeKey).toBe('level');
    expect(describeBuildChange(prev, edit(prev, { pobConfig: { enemyLevel: 82 } }))?.mergeKey).toBe('pobConfig:enemyLevel');
    // These are set by a button, a preset or an agent command, one whole value at a time.
    expect(describeBuildChange(prev, edit(prev, { buildName: 'x' }))?.mergeKey).toBeNull();
    expect(describeBuildChange(prev, edit(prev, { enemyLevel: 80 }))?.mergeKey).toBeNull();
    expect(describeBuildChange(prev, edit(prev, { allocatedNodeIds: ['a'] }))?.mergeKey).toBeNull();
    expect(describeBuildChange(prev, edit(prev, { classId: 'other' }))?.mergeKey).toBeNull();
  });
});

describe('describeBuildChange config', () => {
  const prev = base();
  const withConfig = (patch: Record<string, unknown>): Pob2BuildState =>
    edit(prev, { config: { ...DEFAULT_BUILD_CONFIG, ...patch } as Pob2BuildState['config'] });

  it('labels a settings change and merges only the typed fields', () => {
    expect(describeBuildChange(prev, withConfig({ enemyHitDamage: 5000 }))).toEqual({ labelKo: '설정 변경', mergeKey: 'config:enemyHitDamage' });
    expect(describeBuildChange(prev, withConfig({ customModLines: ['+5 to maximum Life'] }))).toEqual({
      labelKo: '설정 변경',
      mergeKey: 'config:customModLines',
    });
    expect(describeBuildChange(prev, withConfig({ enemyDamageTakenIncPct: 20 }))?.mergeKey).toBe('config:enemyDamageTakenIncPct');
    expect(describeBuildChange(prev, withConfig({ quest: { ...DEFAULT_BUILD_CONFIG.quest, life: 20 } }))?.mergeKey).toBe('config:quest');
  });

  it('gives no merge key when conditions or the act count change, or when two fields change', () => {
    expect(describeBuildChange(prev, withConfig({ conditions: { lowLife: true } }))).toEqual({ labelKo: '설정 변경', mergeKey: null });
    expect(describeBuildChange(prev, withConfig({ resistPenaltyActs: 3 }))?.mergeKey).toBeNull();
    expect(describeBuildChange(prev, withConfig({ enemyHitDamage: 5000, enemyDamageTakenIncPct: 10 }))?.mergeKey).toBeNull();
  });

  it('treats an absent config and an explicit default config as the same', () => {
    expect(describeBuildChange(prev, withConfig({}))).toBeNull();
    expect(describeBuildChange(withConfig({}), prev)).toBeNull();
  });
});

describe('recordBuildChange net-zero merge', () => {
  it('drops the entry when a merged typed edit puts the old value back', () => {
    const s0 = base();
    const typed = edit(s0, { enemyResPct: 55 });
    let h = recordBuildChange(EMPTY_BUILD_HISTORY, s0, typed, 1000);
    expect(h.past).toHaveLength(1);
    h = recordBuildChange(h, typed, edit(s0, { notes: 'kept' }), 1500);
    expect(h.past).toHaveLength(0);
  });
});

describe('recordBuildChange', () => {
  const s0 = base();

  it('returns the same history for a notes-only change', () => {
    const history: BuildHistory = { past: [], future: [] };
    expect(recordBuildChange(history, s0, edit(s0, { notes: 'x' }), 0)).toBe(history);
  });

  it('merges typed edits of the same field inside the window and keeps the first before-state', () => {
    const s1 = edit(s0, { enemyResPct: 1 });
    const s2 = edit(s0, { enemyResPct: 12 });
    let h = recordBuildChange(EMPTY_BUILD_HISTORY, s0, s1, 1000);
    const id = h.past[0].id;
    h = recordBuildChange(h, s1, s2, 1900);
    expect(h.past).toHaveLength(1);
    expect(h.past[0].id).toBe(id);
    expect(h.past[0].state).toBe(s0);
    expect(h.past[0].at).toBe(1900);
    // The window slides, so 900 ms after the last edit still merges.
    const s3 = edit(s0, { enemyResPct: 123 });
    h = recordBuildChange(h, s2, s3, 2800);
    expect(h.past).toHaveLength(1);
  });

  it('starts a new entry after the window or for another field', () => {
    const s1 = edit(s0, { enemyResPct: 1 });
    const s2 = edit(s0, { enemyResPct: 12 });
    let h = recordBuildChange(EMPTY_BUILD_HISTORY, s0, s1, 1000);
    h = recordBuildChange(h, s1, s2, 2001);
    expect(h.past).toHaveLength(2);
    h = recordBuildChange(h, s2, edit(s2, { level: 70 }), 2100);
    expect(h.past).toHaveLength(3);
  });

  it('does not merge two passive clicks 100 ms apart', () => {
    const s1 = edit(s0, { allocatedNodeIds: ['a', 'b', 'c'] });
    const s2 = edit(s0, { allocatedNodeIds: ['a', 'b', 'c', 'd'] });
    let h = recordBuildChange(EMPTY_BUILD_HISTORY, s0, s1, 1000);
    h = recordBuildChange(h, s1, s2, 1100);
    expect(h.past).toHaveLength(2);
    expect(new Set(h.past.map((e) => e.id)).size).toBe(2);
  });

  it('caps the past at the limit by dropping the oldest', () => {
    let h = EMPTY_BUILD_HISTORY;
    let state = s0;
    for (let i = 0; i < BUILD_HISTORY_LIMIT + 10; i++) {
      const next = edit(state, { allocatedNodeIds: [...state.allocatedNodeIds, `n${i}`] });
      h = recordBuildChange(h, state, next, i * 10);
      state = next;
    }
    expect(h.past).toHaveLength(BUILD_HISTORY_LIMIT);
    expect(h.past[0].state.allocatedNodeIds).toHaveLength(2 + 10);
  });

  it('clears the redo list', () => {
    const s1 = edit(s0, { level: 10 });
    let h = recordBuildChange(EMPTY_BUILD_HISTORY, s0, s1, 0);
    h = undoBuildChange(h, s1, 10)!.history;
    expect(h.future).toHaveLength(1);
    h = recordBuildChange(h, s0, edit(s0, { allocatedNodeIds: ['q'] }), 5000);
    expect(h.future).toHaveLength(0);
  });
});

describe('undo, redo and restore', () => {
  const s0 = base();
  const s1 = edit(s0, { allocatedNodeIds: ['a', 'b', 'c'] });
  const s2 = edit(s1, { level: 77 });
  const s3 = edit(s2, { socketedJewels: { s: 'j' } });
  const record = () => {
    let h = recordBuildChange(EMPTY_BUILD_HISTORY, s0, s1, 0);
    h = recordBuildChange(h, s1, s2, 5000);
    h = recordBuildChange(h, s2, s3, 10000);
    return h;
  };

  it('undoes and redoes one change with the same label', () => {
    const h = record();
    const undone = undoBuildChange(h, s3, 20000)!;
    expect(undone.state).toEqual(s2);
    expect(undone.history.past).toHaveLength(2);
    expect(undone.history.future[0].labelKo).toBe(h.past[2].labelKo);
    const redone = redoBuildChange(undone.history, undone.state, 20001)!;
    expect(redone.state).toEqual(s3);
    expect(redone.history.past).toHaveLength(3);
    expect(redone.history.future).toHaveLength(0);
  });

  it('returns null with nothing to undo or redo', () => {
    expect(undoBuildChange(EMPTY_BUILD_HISTORY, s0, 0)).toBeNull();
    expect(redoBuildChange(EMPTY_BUILD_HISTORY, s0, 0)).toBeNull();
  });

  it('keeps the current notes through undo, redo and restore', () => {
    const h = record();
    const withNotes = edit(s3, { notes: 'my notes' });
    const undone = undoBuildChange(h, withNotes, 1)!;
    expect(undone.state.notes).toBe('my notes');
    expect(redoBuildChange(undone.history, edit(undone.state, { notes: 'later' }), 2)!.state.notes).toBe('later');
    expect(restoreBuildHistory(h, withNotes, h.past[0].id, 3)!.state.notes).toBe('my notes');
    expect(undoBuildChange(h, s3, 1)!.state.notes).toBeUndefined();
  });

  it('restores to before an entry, and repeated redo returns to the latest state', () => {
    const h = record();
    const restored = restoreBuildHistory(h, s3, h.past[1].id, 30000)!;
    expect(restored.state).toEqual(s1);
    expect(restored.history.past).toHaveLength(1);
    expect(restored.history.future).toHaveLength(2);
    const r1 = redoBuildChange(restored.history, restored.state, 1)!;
    expect(r1.state).toEqual(s2);
    const r2 = redoBuildChange(r1.history, r1.state, 2)!;
    expect(r2.state).toEqual(s3);
    expect(redoBuildChange(r2.history, r2.state, 3)).toBeNull();
    expect(r2.history.past.map((e) => e.labelKo)).toEqual(h.past.map((e) => e.labelKo));
  });

  it('returns null for an unknown id', () => {
    expect(restoreBuildHistory(record(), s3, 'nope', 0)).toBeNull();
  });
});

describe('compareBuildReports', () => {
  const report = (patch: Partial<Pob2CalcReport>) => ({ calculation: { completeDpsAvailable: true }, effectiveDps: 100, manaCostPerCast: 10, freeSpirit: 0, ...patch }) as Pob2CalcReport;

  it('lists rows in the fixed order with signed deltas', () => {
    const rows = compareBuildReports(report({ effectiveDps: 150 }), report({}));
    expect(rows).toHaveLength(25);
    expect(rows[0]).toMatchObject({ key: 'effectiveDps', group: '공격', delta: 50, deltaPct: 50, higherIsBetter: true, unit: '' });
    expect(rows.find((r) => r.key === 'actionsPerSec')?.unit).toBe('/s');
    expect(rows.find((r) => r.key === 'eleResPct')?.unit).toBe('%');
    expect(rows.find((r) => r.key === 'int')?.group).toBe('자원');
  });

  it('divides by the absolute reference and gives null for a zero reference', () => {
    const rows = compareBuildReports(report({ effectiveDps: -50, freeSpirit: 5 }), report({ effectiveDps: -100 }));
    expect(rows[0].delta).toBe(50);
    expect(rows[0].deltaPct).toBe(50);
    expect(rows.find((r) => r.key === 'freeSpirit')).toMatchObject({ delta: 5, deltaPct: null });
    const mana = rows.find((r) => r.key === 'manaCostPerCast')!;
    expect(mana.higherIsBetter).toBe(false);
  });
});

describe('compareBuildStructure', () => {
  const [a, b] = BUILD_PRESETS.filter((p) => resolveBuildPreset(tree, p).classFound);
  const stateA = resolveBuildPreset(tree, a).state;
  const stateB = resolveBuildPreset(tree, b).state;

  it('lists notables and keystones that only one build has', () => {
    const diff = compareBuildStructure(tree, stateA, stateB);
    expect(diff.passiveCountOnlyCurrent).toBeGreaterThan(0);
    expect(diff.passiveCountOnlyReference).toBeGreaterThan(0);
    for (const name of [...diff.passivesOnlyCurrent, ...diff.passivesOnlyReference]) expect(name.length).toBeGreaterThan(0);
    expect(diff.passivesOnlyCurrent).toEqual([...diff.passivesOnlyCurrent].sort((x, y) => x.localeCompare(y)));
    expect(diff.passivesOnlyCurrent.length).toBeLessThanOrEqual(diff.passiveCountOnlyCurrent);
    expect(diff.classChanged).toBe(a.classId !== b.classId || a.ascendancyId !== b.ascendancyId);
    expect(diff.gear.length).toBeGreaterThan(0);
  });

  it('is empty for identical builds and mirrors when swapped', () => {
    const same = compareBuildStructure(tree, stateA, structuredClone(stateA));
    expect(same).toEqual({
      classChanged: false,
      passivesOnlyCurrent: [],
      passivesOnlyReference: [],
      passiveCountOnlyCurrent: 0,
      passiveCountOnlyReference: 0,
      gear: [],
      skillsOnlyCurrent: [],
      skillsOnlyReference: [],
      configDiffers: false,
    });
    const ab = compareBuildStructure(tree, stateA, stateB);
    const ba = compareBuildStructure(tree, stateB, stateA);
    expect(ab.passivesOnlyCurrent).toEqual(ba.passivesOnlyReference);
    expect(ab.skillsOnlyCurrent).toEqual(ba.skillsOnlyReference);
  });

  it('compares skills by gem, so a setup that keeps its name after a gem swap still differs', () => {
    const swapped = structuredClone(stateA);
    const before = swapped.skills[0].activeSkillId;
    swapped.skills[0].activeSkillId = 'SwappedSkill';
    const diff = compareBuildStructure(tree, swapped, stateA, { skill: (id) => `gem:${id}` });
    expect(diff.skillsOnlyCurrent).toEqual(['gem:SwappedSkill']);
    expect(diff.skillsOnlyReference).toEqual([`gem:${before}`]);
  });

  it('reports a gear slot whose numbers or runes differ and says so when the item name is the same', () => {
    const numbers = structuredClone(stateA);
    numbers.gear.helmet.energyShield = (numbers.gear.helmet.energyShield ?? 0) + 500;
    expect(compareBuildStructure(tree, numbers, stateA).gear).toEqual([
      expect.objectContaining({ slotId: 'helmet', noteKo: '수치와 옵션만 다름' }),
    ]);
    const runes = structuredClone(stateA);
    runes.gear.helmet.socketedIds = [...runes.gear.helmet.socketedIds, 'extra-rune'];
    expect(compareBuildStructure(tree, runes, stateA).gear).toEqual([
      expect.objectContaining({ slotId: 'helmet', noteKo: '룬과 핵만 다름' }),
    ]);
    // An empty trailing socket is not a difference.
    const padded = structuredClone(stateA);
    padded.gear.helmet.socketedIds = [...padded.gear.helmet.socketedIds, ''];
    expect(compareBuildStructure(tree, padded, stateA).gear).toEqual([]);
  });

  it('names passives through the caller and drops duplicate names', () => {
    const diff = compareBuildStructure(tree, stateA, stateB, { node: () => '같은 이름' });
    expect(diff.passivesOnlyCurrent).toEqual(['같은 이름']);
  });
});

describe('compareBuildStructure config', () => {
  it('flags a settings difference and ignores absent versus default', () => {
    const a = base();
    const withHit = edit(a, { config: { ...DEFAULT_BUILD_CONFIG, enemyHitDamage: 9000 } });
    expect(compareBuildStructure(tree, a, withHit).configDiffers).toBe(true);
    expect(compareBuildStructure(tree, a, edit(a, { config: { ...DEFAULT_BUILD_CONFIG } })).configDiffers).toBe(false);
  });
});

describe('isCompleteBuildState notes', () => {
  it('accepts absent notes and notes up to the limit only', () => {
    const state = createInitialPob2State();
    expect(isCompleteBuildState(state)).toBe(true);
    expect(isCompleteBuildState({ ...state, notes: 'x'.repeat(20000) })).toBe(true);
    expect(isCompleteBuildState({ ...state, notes: 'x'.repeat(20001) })).toBe(false);
    expect(isCompleteBuildState({ ...state, notes: 5 })).toBe(false);
  });
});
