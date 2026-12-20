import { describe, expect, it } from 'vitest';
import {
  formatSpellIntrinsicHit,
  getSpellIntrinsic,
  getSpellIntrinsicExclusion,
  spellIntrinsicCoverage,
} from '../src/engine/spellIntrinsics';

describe('verified 1.0 spell intrinsics', () => {
  it('looks up the exact encoded hit and base mana cost at an actual gem level', () => {
    expect(getSpellIntrinsic('ArcPlayer', 20)).toMatchObject({
      skillId: 'ArcPlayer',
      statSetId: 'ArcPlayer',
      level: 20,
      damageType: 'lightning',
      minHit: 31,
      maxHit: 585,
      castTimeSeconds: 1.1,
      baseCost: { type: 'Mana', amount: 81 },
    });
  });

  it('uses the requested level instead of silently falling back to level 20', () => {
    expect(getSpellIntrinsic('CometPlayer', 1)).toMatchObject({ minHit: 23, maxHit: 35, baseCost: { amount: 17 } });
    expect(getSpellIntrinsic('CometPlayer', 10)).toMatchObject({ minHit: 180, maxHit: 271, baseCost: { amount: 59 } });
    expect(getSpellIntrinsic('CometPlayer', 30)).toMatchObject({ minHit: 3170, maxHit: 4756, baseCost: { amount: 442 } });
  });

  it('returns no value for unsupported skills or missing levels', () => {
    expect(getSpellIntrinsic('FireballPlayer', 20)).toBeNull();
    expect(getSpellIntrinsicExclusion('FireballPlayer')).toBe('주 투사체, 폭발, 보조 투사체가 별도 스탯 세트임');
    expect(getSpellIntrinsicExclusion('ContagionPlayer')).toBeNull();
    expect(getSpellIntrinsic('ArcPlayer', 0)).toBeNull();
    expect(getSpellIntrinsic('ArcPlayer', 41)).toBeNull();
    for (const id of ['constructor', 'toString', '__proto__']) {
      expect(getSpellIntrinsic(id, 20)).toBeNull();
      expect(getSpellIntrinsicExclusion(id)).toBeNull();
    }
  });

  it('formats cast time without floating point noise and preserves exact integer hit rolls', () => {
    const spark = getSpellIntrinsic('SparkPlayer', 20);
    expect(spark && formatSpellIntrinsicHit(spark)).toBe('번개 11–216 · 시전 0.7초 · 기본 마나 56');

    const eye = getSpellIntrinsic('EyeOfWinterPlayer', 1);
    expect(eye && formatSpellIntrinsicHit(eye)).toBe('냉기 1–1 · 시전 2초 · 기본 마나 19');
  });

  it('publishes real-dump coverage and explicit exclusions', () => {
    expect(spellIntrinsicCoverage).toMatchObject({
      includedSkillCount: 8,
      includedLevelCount: 320,
      dumpSpellHitCandidateCount: 36,
    });
    expect(spellIntrinsicCoverage.excludedSkillIds).toContain('FireballPlayer');
    expect(spellIntrinsicCoverage.excludedSkillIds).toContain('BallLightningPlayer');
  });
});
