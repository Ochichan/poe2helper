import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BLOODFORGED_DIRECT_GRANT_SKILLS,
  BLOODFORGED_TRIGGER_SKILLS,
  defaultGrantedSkillLevelForItemLevel,
  ensureGrantedSkillImplicitLines,
  findBloodforgedTriggerByModLine,
} from '../src/data/bloodforgedSkills';
import { createFreshAppStartupPob2State } from '../src/data/pob2Defaults';
import { BUILD_REFORGE_PRESETS } from '../src/data/reforgeData';
import { detectGrantedSkillsFromGear } from '../src/engine/buildSkillsEngine';
import { detectItemCategory, parsePoe2ItemText } from '../src/engine/itemParser';
import { importOfficialCharacterJson } from '../src/engine/officialCharacterImport';
import { buildPobItemText, parsePobItemText } from '../src/engine/pobItemText';
import { translateBaseTypeToPob, translateModLineToPob } from '../src/engine/pobKoToEn';
import { exportPob2XmlDetailed, parsePob2Xml } from '../src/engine/pob2XmlCodec';
import { evaluateReforge } from '../src/engine/reforgeEngine';
import { trade2EntryToPobListing } from '../src/engine/trade2ItemToPob';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';

type EngineCall = { method: string; args?: Record<string, unknown> };
type EngineReply = { ok: boolean; error?: string; result?: any };
type Pob2RunModule = { runSequence(calls: EngineCall[]): { results: EngineReply[] } };
type Pob2ComputeModule = {
  createServerPob2Compute(opts: { enabled: boolean; timeoutMs: number }): {
    call(method: string, argsJson: string): Promise<string>;
    close(): void;
  };
};

const hasLuajit = [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit']
  .some((bin) => bin && spawnSync(bin, ['-v'], { encoding: 'utf8' }).status === 0);

const releaseBundle: LoadedPob2Bundle = {
  tree: JSON.parse(readFileSync('public/data/pob2/1_0/poe2-tree.json', 'utf8')),
  gems: JSON.parse(readFileSync('public/data/pob2/1_0/poe2-gems.json', 'utf8')),
  socketables: JSON.parse(readFileSync('public/data/pob2/1_0/poe2-socketables.json', 'utf8')),
};

describe('weapon-granted Elemental Discharge & Bloodmarked 1.0.1 support', () => {
  it('covers all 14 Conquerors trigger skills and 10 direct-grant Bloodmarked skills with exact metadata', () => {
    expect(BLOODFORGED_TRIGGER_SKILLS).toHaveLength(14);
    expect(BLOODFORGED_DIRECT_GRANT_SKILLS).toHaveLength(10);

    const ed = BLOODFORGED_TRIGGER_SKILLS.find(
      (entry) => entry.modId === 'ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1',
    );
    expect(ed).toMatchObject({
      grantedSkillNameEn: 'Elemental Discharge',
      grantedSkillNameKo: '원소 방출',
      skillId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
      modLinesEn: ['Trigger Elemental Discharge when you Consume Ignite'],
      modLinesKo: ['점화 소모 시 원소 방출 발동'],
    });

    expect(defaultGrantedSkillLevelForItemLevel(82)).toBe(19);
    expect(defaultGrantedSkillLevelForItemLevel(90)).toBe(20);
    expect(defaultGrantedSkillLevelForItemLevel(65)).toBe(15);

    expect(findBloodforgedTriggerByModLine('Trigger Elemental Discharge when you Consume Ignite (fractured)')).toBe(ed);
    expect(findBloodforgedTriggerByModLine('{fractured}점화 소모 시 원소 방출 발동')).toBe(ed);

    // Synthesizes missing Grants Skill implicit when only the Bloodmarked trigger suffix is present.
    const synth = ensureGrantedSkillImplicitLines(
      ['Trigger Elemental Discharge when you Consume Ignite'],
      82,
    );
    expect(synth).toContain('Grants Skill: Level 19 Elemental Discharge');
  });

  it('parses Korean Ctrl+C wand paste with 원소 방출, translates it, detects the granted skill, and exports PoB2 Item source links', () => {
    const koreanWand = [
      '아이템 종류: 마법봉',
      '아이템 희귀도: 희귀',
      '격변의 마법봉',
      '조율된 마법봉',
      '--------',
      '아이템 레벨: 82',
      '--------',
      '스킬 부여: 19레벨 원소 방출',
      '--------',
      '모든 주문 스킬 레벨 +3',
      '점화 소모 시 원소 방출 발동 (분열)',
    ].join('\n');

    expect(translateBaseTypeToPob('조율된 마법봉')).toBe('Attuned Wand');
    expect(translateModLineToPob('스킬 부여: 19레벨 원소 방출')).toEqual({
      text: 'Grants Skill: Level 19 Elemental Discharge',
      translated: true,
    });
    expect(translateModLineToPob('점화 소모 시 원소 방출 발동 (분열)')).toEqual({
      text: 'Trigger Elemental Discharge when you Consume Ignite',
      translated: true,
    });

    const parsedKo = parsePoe2ItemText(koreanWand, BUILD_REFORGE_PRESETS[0])!;
    expect(parsedKo.baseType).toBe('조율된 마법봉');
    expect(parsedKo.mods.find((m) => m.text.includes('원소 방출') && m.text.includes('스킬 부여'))?.kind).toBe('implicit');

    const english = [
      'Rarity: RARE',
      'Discharge Wand',
      translateBaseTypeToPob('조율된 마법봉')!,
      'Item Level: 82',
      'Implicits: 1',
      translateModLineToPob('스킬 부여: 19레벨 원소 방출').text,
      translateModLineToPob('모든 주문 스킬 레벨 +3').text,
      `{fractured}${translateModLineToPob('점화 소모 시 원소 방출 발동 (분열)').text}`,
    ].join('\n');
    const parsed = parsePobItemText(english);
    expect(parsed.baseType).toBe('Attuned Wand');
    expect(parsed.implicitLines).toContain('Grants Skill: Level 19 Elemental Discharge');
    expect(parsed.explicitLines).toEqual(expect.arrayContaining([
      '+3 to Level of all Spell Skills',
      expect.stringContaining('Trigger Elemental Discharge when you Consume Ignite'),
    ]));

    // Round-trip via buildPobItemText keeps Grants Skill in Implicits and tags trigger line as {fractured}.
    const state = createFreshAppStartupPob2State();
    state.gear.weapon = {
      ...state.gear.weapon,
      itemClass: 'Wand',
      rarity: 'rare',
      nameKo: 'Discharge Wand',
      baseType: 'Attuned Wand',
      itemLevel: 82,
      socketedIds: [],
      modLines: [
        'Grants Skill: Level 19 Elemental Discharge',
        '+3 to Level of all Spell Skills',
        '{fractured}Trigger Elemental Discharge when you Consume Ignite',
      ],
      rawText: undefined,
    };

    const builtText = buildPobItemText(state.gear.weapon);
    expect(builtText).toContain('Implicits: 1\nGrants Skill: Level 19 Elemental Discharge');
    expect(builtText).toContain('{fractured}Trigger Elemental Discharge when you Consume Ignite');

    const detected = detectGrantedSkillsFromGear(state, releaseBundle.gems);
    const edDetected = detected.find((entry) => entry.matchedSkill?.id === 'TriggeredElementalDischargeOnConsumeIgnitePlayer');
    expect(edDetected).toMatchObject({
      slotId: 'weapon',
      grantedLevel: 19,
      matchedSkill: {
        id: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
        name: 'Elemental Discharge',
      },
    });

    // Attach Elemental Focus + Concentrated Area supports onto the weapon-granted Elemental Discharge group.
    state.skills = [
      {
        id: 'sk-ed-weapon',
        nameKo: '원소 방출 (무기 부여)',
        activeSkillId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
        gemLevel: 19,
        quality: 0,
        linkSockets: 6,
        supportIds: ['SupportElementalFocusPlayer', 'SupportConcentratedAreaPlayer'],
        enabled: true,
        grantedBySlot: 'weapon',
      },
    ];
    state.activeSkillSetupId = 'sk-ed-weapon';

    const exported = exportPob2XmlDetailed(state, releaseBundle);
    expect(exported.warnings).toEqual([]);
    // Must carry exact Item:1:<title>, <base> source and NO bogus gemId on the item-granted skill.
    expect(exported.xml).toContain('source="Item:1:Discharge Wand, Attuned Wand"');
    expect(exported.xml).toContain('slot="Weapon 1"');
    expect(exported.xml).toMatch(
      /<Gem nameSpec="Elemental Discharge" skillId="TriggeredElementalDischargeOnConsumeIgnitePlayer" level="19"/,
    );
    expect(exported.xml).not.toMatch(/skillId="TriggeredElementalDischargeOnConsumeIgnitePlayer"[^>]*gemId=/);

    const reimported = parsePob2Xml(exported.xml, releaseBundle);
    expect(reimported).not.toBeNull();
    expect(reimported?.grantedSkills?.some(
      (g) => g.activeSkillId === 'TriggeredElementalDischargeOnConsumeIgnitePlayer'
        && g.supportIds.includes('SupportElementalFocusPlayer')
        && g.supportIds.includes('SupportConcentratedAreaPlayer'),
    )).toBe(true);
  });

  it('enables Dec 24 (1.0.1) Bloodvial of Eldra shield/focus suffixes, Bat Idol, and Explosives Expert', () => {
    const preset = BUILD_REFORGE_PRESETS[0];
    const shield = parsePoe2ItemText([
      'Item Class: Tower Shields',
      'Rarity: Rare',
      'Eldra Bulwark',
      'Splintered Tower Shield',
      '--------',
      'Item Level: 82',
      '--------',
      '+35% to Fire Resistance',
    ].join('\n'), preset)!;
    const focus = parsePoe2ItemText([
      'Item Class: Foci',
      'Rarity: Rare',
      'Eldra Focus',
      'Antler Focus',
      '--------',
      'Item Level: 82',
      '--------',
      '+35% to Fire Resistance',
    ].join('\n'), preset)!;

    const shieldEval = evaluateReforge(shield, shield.mods[0].id, preset, 'eldra');
    expect(shieldEval.eligible).toBe(true);
    expect(shieldEval.candidates.map((c) => c.mod.id)).toEqual(expect.arrayContaining([
      'ConquerorsShieldFociAdditionalTotem1',
      'ConquerorsShieldFociCooldownRecovery1',
      'ConquerorsShieldFociReducedCritDamageTaken1',
      'ConquerorsShieldMaxBlock1',
    ]));

    const focusEval = evaluateReforge(focus, focus.mods[0].id, preset, 'eldra');
    expect(focusEval.eligible).toBe(true);
    expect(focusEval.candidates.map((c) => c.mod.id)).toEqual(expect.arrayContaining([
      'ConquerorsShieldFociAdditionalTotem1',
      'ConquerorsShieldFociCooldownRecovery1',
      'ConquerorsShieldFociReducedCritDamageTaken1',
    ]));

    expect(releaseBundle.socketables.socketables.some(
      (s) => s.name === 'Bat Idol' && s.nameKo === '박쥐 우상',
    )).toBe(true);

    expect(Object.values(releaseBundle.tree.nodes).some(
      (n) => n.name === 'Explosives Expert',
    )).toBe(true);
  });

  it.skipIf(!hasLuajit)(
    'calculates real Elemental Discharge weapon-granted damage, +3 Spell Skills scaling, and linked supports identically in LuaJIT and WASM',
    async () => {
      const makeState = (withPlus3: boolean, withSupports: boolean) => {
        const state = createFreshAppStartupPob2State();
        state.classId = 'Witch';
        state.ascendancyId = 'Infernalist';
        state.level = 90;
        state.allocatedNodeIds = ['54447'];
        state.socketedJewels = {};
        for (const item of Object.values(state.gear)) {
          item.baseType = '';
          item.nameKo = '';
          item.modLines = [];
          item.socketedIds = [];
          item.rawText = undefined;
        }
        state.gear.weapon = {
          ...state.gear.weapon,
          itemClass: 'Wand',
          rarity: 'rare',
          nameKo: 'Discharge Proof',
          baseType: 'Attuned Wand',
          itemLevel: 82,
          maxSockets: 0,
          socketedIds: [],
          modLines: [
            'Grants Skill: Level 19 Elemental Discharge',
            ...(withPlus3 ? ['+3 to Level of all Spell Skills'] : []),
            '{fractured}Trigger Elemental Discharge when you Consume Ignite',
          ],
          rawText: undefined,
        };
        state.skills = [
          {
            id: 'sk-ed',
            nameKo: '원소 방출',
            activeSkillId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
            gemLevel: 19,
            quality: 0,
            linkSockets: 6,
            supportIds: withSupports
              ? ['SupportElementalFocusPlayer', 'SupportConcentratedAreaPlayer']
              : [],
            enabled: true,
            grantedBySlot: 'weapon',
          },
        ];
        state.activeSkillSetupId = 'sk-ed';
        return state;
      };

      const xmlBase = exportPob2XmlDetailed(makeState(false, false), releaseBundle).xml;
      const xmlPlus3 = exportPob2XmlDetailed(makeState(true, false), releaseBundle).xml;
      const xmlSupported = exportPob2XmlDetailed(makeState(true, true), releaseBundle).xml;

      // 1. Run in real PoB2 0.28.1 LuaJIT
      const { runSequence } = (await import(resolve('scripts/pob2-run.mjs'))) as Pob2RunModule;
      const { createServerPob2Compute } = (await import(resolve('server/pob2Compute.mjs'))) as Pob2ComputeModule;
      const nativeReplies = runSequence([
        { method: 'loadBuild', args: { xml: xmlBase } },
        { method: 'outputs' },
        { method: 'loadBuild', args: { xml: xmlPlus3 } },
        { method: 'outputs' },
        { method: 'loadBuild', args: { xml: xmlSupported } },
        { method: 'outputs' },
        { method: 'itemAffixes', args: { baseName: 'Attuned Wand', itemLevel: 82 } },
        {
          method: 'craftItem',
          args: {
            baseName: 'Attuned Wand',
            rarity: 'RARE',
            name: 'Crafted Discharge',
            itemLevel: 82,
            bloodmarked: [{ modId: 'ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1', skillLevel: 19 }],
          },
        },
      ]).results;

      for (const reply of nativeReplies) expect(reply.ok, reply.error).toBe(true);

      const baseOut = nativeReplies[1].result;
      const plus3Out = nativeReplies[3].result;
      const supportedOut = nativeReplies[5].result;
      const affixes = nativeReplies[6].result;
      const crafted = nativeReplies[7].result;

      expect(baseOut.mainSkill.skillId).toBe('TriggeredElementalDischargeOnConsumeIgnitePlayer');
      expect(plus3Out.mainSkill.skillId).toBe('TriggeredElementalDischargeOnConsumeIgnitePlayer');
      expect(supportedOut.mainSkill.skillId).toBe('TriggeredElementalDischargeOnConsumeIgnitePlayer');

      const avgBase = Number(baseOut.player.AverageDamage);
      const avgPlus3 = Number(plus3Out.player.AverageDamage);
      const avgSupported = Number(supportedOut.player.AverageDamage);

      // With createFreshAppStartupPob2State() enemyResPct=30 (vs default 50% pinnacle resist: 1.4x):
      // Base Lv19 = 1122.66, +3 Spell Skills = 1747.13, +Elemental Focus & Concentrated Area = 2839.375.
      expect(avgBase).toBeCloseTo(1122.66, 1);
      expect(avgPlus3).toBeCloseTo(1747.13, 1);
      expect(avgSupported).toBeCloseTo(2839.375, 1);
      expect(avgPlus3).toBeGreaterThan(avgBase * 1.5);
      expect(avgSupported).toBeGreaterThan(avgPlus3 * 1.6);

      expect(affixes.bloodmarked.some(
        (m: { modId: string }) => m.modId === 'ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1',
      )).toBe(true);
      const amuletAffixes = runSequence([
        { method: 'itemAffixes', args: { baseName: 'Amber Amulet', itemLevel: 82 } },
      ]).results[0];
      expect(amuletAffixes.ok, amuletAffixes.error).toBe(true);
      const unleashMod = amuletAffixes.result.bloodmarked.find(
        (m: { modId: string }) => m.modId === 'ConquerorsAmuletUnleash1',
      );
      expect(unleashMod).toMatchObject({
        modId: 'ConquerorsAmuletUnleash1',
        grantedSkillName: 'Unleash',
      });
      expect(unleashMod.grantedSkillId).toBeUndefined();
      expect(crafted.parsed.grantedSkills).toEqual(expect.arrayContaining([
        expect.objectContaining({
          skillId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
          level: 19,
        }),
      ]));

      // 2. Run the exact same 3 XMLs + craftItem in real PoB2 0.28.1 Lua 5.4 WASM and verify exact parity!
      const web = createServerPob2Compute({ enabled: true, timeoutMs: 60_000 });
      try {
        for (const [label, xml, expectedAvg] of [
          ['base', xmlBase, avgBase],
          ['plus3', xmlPlus3, avgPlus3],
          ['supported', xmlSupported, avgSupported],
        ] as const) {
          const loaded = JSON.parse(await web.call('loadBuild', JSON.stringify({ xml })));
          expect(loaded.ok, `${label} load`).toBe(true);
          const wasmOut = JSON.parse(await web.call('outputs', '{}'));
          expect(wasmOut.ok, `${label} outputs`).toBe(true);
          expect(wasmOut.result.mainSkill.skillId, label).toBe('TriggeredElementalDischargeOnConsumeIgnitePlayer');
          expect(Number(wasmOut.result.player.AverageDamage), `${label} LuaJIT↔WASM parity`).toBeCloseTo(expectedAvg, 6);
        }
        const wasmCraft = JSON.parse(await web.call('craftItem', JSON.stringify({
          baseName: 'Attuned Wand',
          rarity: 'RARE',
          name: 'Crafted Discharge',
          itemLevel: 82,
          bloodmarked: [{ modId: 'ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1', skillLevel: 19 }],
        })));
        expect(wasmCraft.ok).toBe(true);
        expect(wasmCraft.result.parsed.grantedSkills).toEqual(crafted.parsed.grantedSkills);
      } finally {
        web.close();
      }
    },
    90_000,
  );

  it('detects 1.0.1 base categories accurately without itemClass and avoids Korean substring false positives', () => {
    expect(detectItemCategory('', 'Blacksmith Maul')).toBe('mace');
    expect(detectItemCategory('', 'Shortbow')).toBe('bow');
    expect(detectItemCategory('', 'Claymore')).toBe('sword');
    expect(detectItemCategory('', 'Glass Shank')).toBe('dagger');
    expect(detectItemCategory('', 'Bladed Trap')).toBe('trap');
    expect(detectItemCategory('', '칼날 덫')).toBe('trap');
    expect(detectItemCategory('', '활력 반지')).toBe('ring');
    expect(detectItemCategory('', '검은강철 거대 방패')).toBe('shield');
    expect(detectItemCategory('', '부적 문양 방패')).toBe('shield');
    expect(detectItemCategory('', 'Ring Mail')).toBe('body_armour');
    expect(detectItemCategory('', '룬벼림 덫사냥꾼 두건')).toBe('helmet');
    expect(detectItemCategory('', 'Runeforged Trapper Hood')).toBe('helmet');
  });

  it('localizes Bloodmarked Reforge candidates in Korean', () => {
    const wand = parsePoe2ItemText(
      [
        'Item Class: Wands',
        'Rarity: Rare',
        'Test Wand',
        'Attuned Wand',
        '--------',
        'Item Level: 82',
        '--------',
        '+3 to Level of all Spell Skills',
        '15% increased Cast Speed',
      ].join('\n'),
      BUILD_REFORGE_PRESETS[2],
    )!;
    const res = evaluateReforge(wand, wand.mods[0].id, BUILD_REFORGE_PRESETS[2], 'komaki');
    const edCand = res.candidates.find(
      (c) => c.mod.id === 'ConquerorsGrantsTriggerElementalDischargeOnConsumeIgnite1',
    );
    expect(edCand?.mod.labelKo).toBe('점화 소모 시 원소 방출 발동');
  });

  it('preserves grantedSkills and synthesizes Bloodmarked triggers in Trade2 listings and official character imports', async () => {
    const listing = trade2EntryToPobListing({
      id: 'trade-ed-1',
      item: {
        name: 'Cataclysm Branch',
        typeLine: 'Attuned Wand',
        baseType: 'Attuned Wand',
        rarity: 'Rare',
        ilvl: 82,
        grantedSkills: [{ name: 'Grants Skill', values: [['Level 19 Mana Drain', 24]] }],
        fracturedMods: ['Trigger Elemental Discharge when you Consume Ignite'],
        explicitMods: ['+3 to Level of all Spell Skills'],
      },
      listing: { price: { amount: 5, currency: 'divine' } },
    });
    expect(listing?.pobRawText).toContain('Grants Skill: Level 19 Mana Drain');
    expect(listing?.pobRawText).toContain('Grants Skill: Level 19 Elemental Discharge');
    expect(listing?.pobRawText).toContain('Trigger Elemental Discharge when you Consume Ignite (fractured)');

    const baseCharFixture = JSON.parse(
      readFileSync('tests/fixtures/official-character/sorceress-stormweaver.json', 'utf8'),
    );
    baseCharFixture.character.name = 'DischargeAudit';
    baseCharFixture.character.class = 'Infernalist';
    baseCharFixture.character.level = 90;
    baseCharFixture.character.skills = [
      {
        ...baseCharFixture.character.skills[0],
        id: 'skill-spark',
        typeLine: 'Spark',
        baseType: 'Spark',
        baseTypeId: releaseBundle.gems.guideGemIds?.SparkPlayer,
        properties: [{ name: 'Level', values: [['20', 0]], displayMode: 0 }],
        socketedItems: [],
      },
    ];
    baseCharFixture.character.equipment = [
      {
        ...baseCharFixture.character.equipment[0],
        inventoryId: 'Weapon',
        name: 'Cataclysm Branch',
        typeLine: 'Attuned Wand',
        baseType: 'Attuned Wand',
        frameType: 2,
        ilvl: 82,
        grantedSkills: [{ name: 'Grants Skill', values: [['Level 19 Mana Drain', 24]], displayMode: 0 }],
        implicitMods: [],
        fracturedMods: ['Trigger Elemental Discharge when you Consume Ignite'],
        explicitMods: ['+3 to Level of all Spell Skills'],
        sockets: [],
        socketedItems: [],
      },
    ];
    const imported = await importOfficialCharacterJson(JSON.stringify(baseCharFixture), releaseBundle);
    const weapon = imported.state.gear.weapon;
    expect(weapon.rawText).toContain('Grants Skill: Level 19 Mana Drain');
    expect(weapon.rawText).toContain('Grants Skill: Level 19 Elemental Discharge');
    expect(weapon.rawText).toContain('{fractured}Trigger Elemental Discharge when you Consume Ignite');
    const detected = detectGrantedSkillsFromGear(imported.state, releaseBundle.gems);
    expect(detected.some((g) => g.matchedSkill?.id === 'TriggeredElementalDischargeOnConsumeIgnitePlayer' && g.grantedLevel === 19)).toBe(true);
  });

  it('parses decimal rolled Grants Skill levels from PoB2 {range:0.5} lines cleanly', () => {
    const state = createFreshAppStartupPob2State();
    state.patchMode = '1.0';
    state.treeVersion = '1_0';
    state.gear.weapon = {
      ...state.gear.weapon,
      baseType: 'Attuned Wand',
      nameKo: 'Rolled Wand',
      itemLevel: 82,
      modLines: ['Grants Skill: Level 10.5 Mana Drain'],
      rawText: undefined,
      rawTextKey: undefined,
    };
    const detected = detectGrantedSkillsFromGear(state, releaseBundle.gems);
    expect(detected).toHaveLength(1);
    expect(detected[0].grantedLevel).toBe(11);
    expect(detected[0].matchedSkill?.name).toBe('Mana Drain');

    state.skills = [
      {
        id: 'sk-md',
        nameKo: '마나 흡수',
        activeSkillId: detected[0].matchedSkill!.id,
        gemLevel: 11,
        quality: 0,
        linkSockets: 3,
        supportIds: [],
        enabled: true,
        grantedBySlot: 'weapon',
      },
    ];
    const exported = exportPob2XmlDetailed(state, releaseBundle);
    expect(exported.xml).toContain('source="Item:1:Rolled Wand, Attuned Wand"');
  });

  it('transpiles nested optional chaining in method args with Pluto short-circuit semantics', async () => {
    const mod = (await import(resolve('scripts/build-pob2-web-bundle.mjs'))) as {
      transpileLuaOptionalChaining(src: string): { source: string; count: number };
    };
    const transpiled = mod.transpileLuaOptionalChaining(
      'local v = obj?.:calc(other?.val, sideEffect())',
    ).source;
    expect(transpiled).not.toContain('?.');
    expect(transpiled).toContain('if __wl_o ~= nil then return __wl_o:calc(__wl_opt(other, "val"), sideEffect()) end');

    if (hasLuajit) {
      const luaScript = [
        'local function __wl_opt(t, k) if t == nil then return nil end return t[k] end',
        'local calls = 0',
        'local function sideEffect() calls = calls + 1; return 42 end',
        'local obj, other = nil, nil',
        transpiled,
        'assert(v == nil, "expected nil")',
        'assert(calls == 0, "expected short-circuit without evaluating args")',
        'obj = { calc = function(self, a, b) return (a or 0) + b end }',
        'other = { val = 10 }',
        transpiled.replace(/^local /, ''),
        'assert(v == 52, "expected 52")',
        'assert(calls == 1, "expected 1 call")',
      ].join('\n');
      const luajit = [process.env.LUAJIT, 'luajit', '/opt/homebrew/bin/luajit', '/usr/local/bin/luajit'].find(
        (bin) => bin && spawnSync(bin, ['-v'], { encoding: 'utf8' }).status === 0,
      )!;
      const run = spawnSync(luajit, ['-e', luaScript], { encoding: 'utf8' });
      expect(run.status, run.stderr).toBe(0);
    }
  });
});
