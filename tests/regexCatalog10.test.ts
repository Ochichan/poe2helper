import { describe, expect, it } from 'vitest';
import { REGEX_CATALOG_META, REGEX_OPTIONS, type RegexMode } from '../src/data/regexData';
import { buildPoe2Regex, POE2_REGEX_MAX_CHARS } from '../src/engine/regexEngine';
import { compressOptionTokens, importExternalRegex } from '../src/engine/regexCompressor';
import { adviseRegexForBuild } from '../src/engine/buildRegexAdvisor';
import type { EquippedGearSlot, GearSlotId, Pob2BuildState, Pob2CalcReport } from '../src/types/pob2';

function makeSlot(slotId: GearSlotId, baseType = '', nameKo = ''): EquippedGearSlot {
  return {
    slotId,
    slotKo: slotId,
    runeSlotKeys: [],
    nameKo,
    baseType,
    itemLevel: 82,
    maxSockets: 2,
    socketedIds: [],
    modLines: [],
  };
}

function makeEmptyGearMap(): Record<GearSlotId, EquippedGearSlot> {
  return {
    weapon: makeSlot('weapon'),
    offhand: makeSlot('offhand'),
    helmet: makeSlot('helmet'),
    body_armour: makeSlot('body_armour'),
    gloves: makeSlot('gloves'),
    boots: makeSlot('boots'),
    amulet: makeSlot('amulet'),
    ring_1: makeSlot('ring_1'),
    ring_2: makeSlot('ring_2'),
    belt: makeSlot('belt'),
  };
}

function makeBuild(overrides: Partial<Pob2BuildState>): Pob2BuildState {
  return {
    buildName: '테스트 빌드',
    classId: 'Ranger',
    ascendancyId: 'Deadeye',
    level: 90,
    rule10ZeroTreeCrit: false,
    rule10AllowDupSupports: false,
    allocatedNodeIds: [],
    socketedJewels: {},
    gear: makeEmptyGearMap(),
    skills: [],
    activeSkillSetupId: '',
    enemyResPct: 0,
    enemyLevel: 82,
    ...overrides,
  };
}

function makeReport(overrides: Partial<Pob2CalcReport>): Pob2CalcReport {
  return {
    totalLife: 2500,
    totalEs: 300,
    totalArmour: 1200,
    totalEvasion: 1200,
    fireResPct: 75,
    coldResPct: 75,
    lightningResPct: 75,
    chaosResPct: 20,
    ...overrides,
  } as Pob2CalcReport;
}

describe('PoE 2 1.0 Regex Catalog (WP-03)', () => {
  it('contains >= 150 options across all 5 modes with stat-pinned KO/EN coverage', () => {
    expect(REGEX_OPTIONS.length).toBeGreaterThanOrEqual(150);
    expect(REGEX_CATALOG_META.totalCount).toBe(REGEX_OPTIONS.length);
    expect(REGEX_CATALOG_META.verifiedStatCount).toBeGreaterThanOrEqual(50);

    const modes: RegexMode[] = ['waystone', 'vendor', 'tablet', 'relic', 'stash'];
    for (const mode of modes) {
      const subset = REGEX_OPTIONS.filter((o) => o.mode === mode);
      expect(subset.length).toBeGreaterThanOrEqual(15);
      expect(REGEX_CATALOG_META.countsByMode[mode]).toBe(subset.length);
    }
  });

  it('every single option token compiles and matches its own EN and KO sample strings', () => {
    for (const opt of REGEX_OPTIONS) {
      const reEn = new RegExp(opt.token, 'i');
      const enText = opt.sampleEn ?? opt.officialEn ?? opt.labelEn;
      expect(reEn.test(enText), `EN token /${opt.token}/ failed on "${enText}" (${opt.id})`).toBe(true);

      const tokKo = opt.tokenKo ?? opt.token;
      const reKo = new RegExp(tokKo, 'i');
      const koText = opt.sampleKo ?? opt.officialKo ?? opt.labelKo;
      expect(reKo.test(koText), `KO token /${tokKo}/ failed on "${koText}" (${opt.id})`).toBe(true);
    }
  });

  it('has unique option IDs across the entire catalog', () => {
    const ids = REGEX_OPTIONS.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('250-char Shortest Distinguishing Substring Compressor & Reverse Import (WP-04)', () => {
  it('compresses a 12-mod waystone selection with zero collisions against unselected options and saves characters', () => {
    const selectedIds = [
      'ws-pen', 'ws-maxres', 'ws-recov', 'ws-burn', 'ws-ew', 'ws-tempchains',
      'ws-enfeeble', 'ws-extra-chaos', 'ws-bleed', 'ws-crit', 'ws-armour-break', 'ws-evasion-less',
    ];
    for (const lang of ['en', 'ko'] as const) {
      const full = buildPoe2Regex({
        mode: 'waystone',
        clientLang: lang,
        selectedIds,
        minPackSize: 25,
        minRarity: 80,
        minWaystoneDrop: 0,
        customInclude: '',
        customExclude: '',
        compact: false,
      });
      const compact = buildPoe2Regex({
        mode: 'waystone',
        clientLang: lang,
        selectedIds,
        minPackSize: 25,
        minRarity: 80,
        minWaystoneDrop: 0,
        customInclude: '',
        customExclude: '',
        compact: true,
      });

      expect(compact.charCount).toBeLessThanOrEqual(POE2_REGEX_MAX_CHARS);
      expect(compact.charCount).toBeLessThan(full.charCount);
      expect(compact.savedChars ?? 0).toBeGreaterThan(0);

      const selectedOpts = REGEX_OPTIONS.filter((o) => o.mode === 'waystone' && selectedIds.includes(o.id));
      const unselectedOpts = REGEX_OPTIONS.filter((o) => o.mode === 'waystone' && !selectedIds.includes(o.id));
      const tokenMap = compressOptionTokens('waystone', selectedOpts, lang);

      for (const opt of selectedOpts) {
        const tok = tokenMap.get(opt.id)!;
        const re = new RegExp(tok, 'i');
        const selfSample = lang === 'ko' ? (opt.sampleKo ?? opt.labelKo) : (opt.sampleEn ?? opt.labelEn);
        expect(re.test(selfSample), `compressed ${opt.id} (${lang}) failed self match`).toBe(true);

        const defaultTok = lang === 'ko' ? (opt.tokenKo ?? opt.token) : opt.token;
        if (tok !== defaultTok) {
          for (const other of unselectedOpts) {
            const otherSample = lang === 'ko' ? (other.sampleKo ?? other.labelKo) : (other.sampleEn ?? other.labelEn);
            expect(re.test(otherSample), `compressed ${opt.id} token "${tok}" collided with ${other.id} ("${otherSample}")`).toBe(false);
          }
        }
      }
    }
  });

  it('reverse-imports an EN external regex and translates cleanly to KO with thresholds preserved', () => {
    const enBuilt = buildPoe2Regex({
      mode: 'waystone',
      clientLang: 'en',
      selectedIds: ['ws-pen', 'ws-maxres', 'ws-recov', 'ws-inc-rare'],
      minPackSize: 25,
      minRarity: 80,
      minWaystoneDrop: 0,
      customInclude: '',
      customExclude: '',
      compact: false,
    });

    const parsed = importExternalRegex(enBuilt.regex, 'waystone');
    expect(parsed.detectedLang).toBe('en');
    expect(parsed.matchedOptionIds).toEqual(expect.arrayContaining(['ws-pen', 'ws-maxres', 'ws-recov', 'ws-inc-rare']));
    expect(parsed.minPackSize).toBe(25);
    expect(parsed.minRarity).toBe(80);

    const translatedKo = buildPoe2Regex({
      mode: 'waystone',
      clientLang: 'ko',
      selectedIds: parsed.matchedOptionIds,
      minPackSize: parsed.minPackSize,
      minRarity: parsed.minRarity,
      minWaystoneDrop: parsed.minWaystoneDrop,
      customInclude: parsed.unmatchedIncludes.join(', '),
      customExclude: parsed.unmatchedExcludes.join(', '),
    });
    expect(translatedKo.regex).toMatch(/[가-힣]/);
    expect(translatedKo.regex).toContain('관통');
    expect(translatedKo.regex).toContain('무리 규모');

    const parsedKo = importExternalRegex(translatedKo.regex, 'waystone');
    expect(parsedKo.detectedLang).toBe('ko');
    expect(parsedKo.matchedOptionIds).toEqual(expect.arrayContaining(['ws-pen', 'ws-maxres', 'ws-recov', 'ws-inc-rare']));
  });

  it('supports stash mode block construction and lossless splitProposal', () => {
    const stashIds = REGEX_OPTIONS.filter((o) => o.mode === 'stash').map((o) => o.id);
    const res = buildPoe2Regex({
      mode: 'stash',
      clientLang: 'ko',
      selectedIds: stashIds,
      minPackSize: 0,
      minRarity: 0,
      minWaystoneDrop: 0,
      customInclude: '',
      customExclude: '',
      compact: true,
    });
    expect(res.regex.length).toBeGreaterThan(0);
    expect(res.splitProposal.length).toBeGreaterThan(0);
    for (const chunk of res.splitProposal) {
      expect(chunk.length).toBeLessThanOrEqual(POE2_REGEX_MAX_CHARS);
    }
  });
});

describe('Build-Aware Regex Advisor across 6 Archetypes (WP-04)', () => {
  it('tailors waystone & vendor recommendations to ES Lich, Armour Warrior, Evasion Ranger, Poison Pathfinder, Duelist, and Minion Witch', () => {
    const esLich = adviseRegexForBuild({
      mode: 'waystone',
      state: makeBuild({ classId: 'Witch', ascendancyId: 'Lich', buildName: 'ES 리치' }),
      report: makeReport({ totalLife: 1, totalEs: 6500, totalArmour: 200, totalEvasion: 100, chaosResPct: 100 }),
    });
    expect(esLich.recommendedIds).toContain('ws-burn');
    expect(esLich.recommendedIds).toContain('ws-recov');
    expect(esLich.recommendedIds).not.toContain('ws-extra-chaos');

    const warrior = adviseRegexForBuild({
      mode: 'waystone',
      state: makeBuild({ classId: 'Warrior', ascendancyId: 'Titan', buildName: '방어 워리어' }),
      report: makeReport({ totalLife: 3800, totalEs: 0, totalArmour: 14000, totalEvasion: 100, chaosResPct: 10 }),
    });
    expect(warrior.recommendedIds).toContain('ws-armour-break');
    expect(warrior.recommendedIds).toContain('ws-extra-chaos');
    expect(warrior.recommendedIds).not.toContain('ws-evasion-less');

    const rangerGear = makeEmptyGearMap();
    rangerGear.weapon = makeSlot('weapon', 'Gemini Bow', '쌍둥이 활');
    const ranger = adviseRegexForBuild({
      mode: 'waystone',
      state: makeBuild({ classId: 'Ranger', ascendancyId: 'Deadeye', gear: rangerGear }),
      report: makeReport({ totalLife: 2200, totalEs: 200, totalArmour: 300, totalEvasion: 16000 }),
    });
    expect(ranger.recommendedIds).toContain('ws-evasion-less');
    const rangerVendor = adviseRegexForBuild({
      mode: 'vendor',
      state: makeBuild({ classId: 'Ranger', gear: rangerGear }),
      report: makeReport({ fireResPct: 60 }),
    });
    expect(rangerVendor.recommendedIds).toEqual(expect.arrayContaining(['vd-bow', 'vd-proj-lvl', 'vd-res']));

    const pathfinder = adviseRegexForBuild({
      mode: 'waystone',
      state: makeBuild({
        classId: 'Ranger',
        ascendancyId: 'Pathfinder',
        skills: [
          {
            id: 's1',
            nameKo: '독성 혼합물',
            activeSkillId: 'PoisonousConcoction',
            gemLevel: 20,
            quality: 0,
            linkSockets: 5,
            supportIds: [],
            enabled: true,
          },
        ],
      }),
      report: makeReport({ totalEvasion: 11000 }),
    });
    expect(pathfinder.recommendedIds).toContain('ws-ailment');

    const duelistVendor = adviseRegexForBuild({
      mode: 'vendor',
      state: makeBuild({ classId: 'Duelist', ascendancyId: 'Slayer' }),
      report: makeReport({}),
    });
    expect(duelistVendor.recommendedIds).toContain('vd-sword-dagger');

    const minionVendor = adviseRegexForBuild({
      mode: 'vendor',
      state: makeBuild({
        classId: 'Witch',
        skills: [
          {
            id: 'm1',
            nameKo: '해골 방화범 소환',
            activeSkillId: 'SummonSkeletonArsonist',
            gemLevel: 20,
            quality: 0,
            linkSockets: 5,
            supportIds: [],
            enabled: true,
          },
        ],
      }),
      report: makeReport({}),
    });
    expect(minionVendor.recommendedIds).toEqual(expect.arrayContaining(['vd-minion-lvl', 'vd-spirit']));

    for (const mode of ['relic', 'tablet', 'stash'] as const) {
      const adv = adviseRegexForBuild({ mode, state: makeBuild({}), report: makeReport({}) });
      expect(adv.recommendedIds.length).toBeGreaterThanOrEqual(4);
      expect(adv.reasons.length).toBe(adv.recommendedIds.length);
    }
  });
});
