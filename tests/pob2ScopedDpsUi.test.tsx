import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createInitialPob2State } from '../src/data/pob2Defaults';
import { calculatePob2Build } from '../src/engine/pob2Engine';
import { gearSlotFromPobItemText } from '../src/engine/pobItemText';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import { useAppStore, type AppStore } from '../src/store/useAppStore';
import type { Pob2BuildState } from '../src/types/pob2';
import { BuildCalcsPanel } from '../src/views/BuildCalcsPanel';
import { BuildSkillsPanel } from '../src/views/BuildSkillsPanel';
import { AiCoachView } from '../src/views/AiCoachView';

const DATA = path.resolve(process.cwd(), 'public', 'data', 'pob2', '1_0');
const bundle: LoadedPob2Bundle = {
  tree: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-tree.json'), 'utf8')),
  gems: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-gems.json'), 'utf8')),
  socketables: JSON.parse(fs.readFileSync(path.join(DATA, 'poe2-socketables.json'), 'utf8')),
};

function unsupportedLinkedCyclone(): Pob2BuildState {
  const base = createInitialPob2State();
  const gear = structuredClone(base.gear);
  for (const item of Object.values(gear)) {
    item.modLines = [];
    item.socketedIds = [];
  }
  gear.weapon = {
    ...gear.weapon,
    itemClass: 'Two Hand Sword',
    baseType: 'Bastard Sword',
    runeSlotKeys: ['sword', 'weapon'],
    physMin: 100,
    physMax: 200,
    eleMin: 0,
    eleMax: 0,
    attacksPerSec: 1,
  };
  gear.offhand = { ...gear.offhand, baseType: '', nameKo: '비움', modLines: [], socketedIds: [] };
  return {
    ...base,
    patchMode: '1.0',
    classId: 'Duelist',
    ascendancyId: 'Knight',
    allocatedNodeIds: [],
    socketedJewels: {},
    gear,
    skills: [{
      id: 'cyclone', nameKo: '회오리바람', activeSkillId: 'CyclonePlayer', gemLevel: 20,
      quality: 0, linkSockets: 2, supportIds: ['SupportBrutalityPlayerTwo'], enabled: true,
    }],
    activeSkillSetupId: 'cyclone',
  };
}

function lightningArrowProjectile(): Pob2BuildState {
  const state = unsupportedLinkedCyclone();
  state.classId = 'Ranger';
  state.ascendancyId = 'Deadeye';
  state.skills = [{ ...state.skills[0], activeSkillId: 'LightningArrowPlayer', nameKo: '번개 화살', supportIds: [] }];
  Object.assign(state.gear.weapon, {
    baseType: 'Crude Bow', itemClass: 'Bow', runeSlotKeys: ['bow', 'weapon'],
    physMin: 100, physMax: 200, attacksPerSec: 1.2,
  });
  Object.assign(state.gear.offhand, {
    baseType: 'Broadhead Quiver', itemClass: 'Quiver', runeSlotKeys: ['quiver'],
  });
  return state;
}

describe('1.0 scoped DPS UI', () => {
  it('shows active equipped-item displayed defences without claiming final character defence', () => {
    const pob2State = unsupportedLinkedCyclone();
    pob2State.gear.body_armour = gearSlotFromPobItemText('body_armour', `Item Class: Body Armours
Rarity: NORMAL
Ancient Mail
Armour: 273
Energy Shield: 76
Item Level: 1
Implicits: 0`);
    const pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State);
    const store = {
      pob2Bundle: bundle,
      pob2State,
      pob2Report,
      setBuildSubTab: () => {},
    } as unknown as AppStore;
    const html = renderToStaticMarkup(<BuildCalcsPanel store={store} />);
    expect(html).toContain('aria-label="1.0 장착 장비 표시 방어 수치"');
    expect(html).toContain('장착 장비 표시 방어 소계');
    expect(html).toContain('Ancient Mail');
    expect(html).toContain('>273<');
    expect(html).toContain('>76<');
    expect(html).toContain('최종 캐릭터 방어도·에너지 보호막·유효 체력 수치가 아닙니다');
    expect(html).toContain('무기 세트 I');
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*>생명력 · 방어 \(장비 표시값\)<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>최대 피격 · EHP \(검증 불가\)<\/button>/);
    expect(html).not.toContain('전체 DPS, 방어, 저항, 자원과 최대 피격은');
  });

  it('can open spell offense without an equipped weapon', () => {
    const pob2State = unsupportedLinkedCyclone();
    Object.assign(pob2State.skills[0], { activeSkillId: 'SparkPlayer', gemLevel: 10 });
    Object.assign(pob2State.gear.weapon, { baseType: '', physMin: 0, physMax: 0, attacksPerSec: 0 });
    const pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State);
    const store = { pob2Bundle: bundle, pob2State, pob2Report } as unknown as AppStore;
    const html = renderToStaticMarkup(<BuildCalcsPanel store={store} />);
    expect(html).toContain('번개 3–61 · 시전 0.7초 · 기본 마나 19');
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*>공격 · 자원 \(범위 제한\)<\/button>/);
  });

  it('shows the verified unlinked primary rate and raw weapon pDPS in the Calcs panel', () => {
    const pob2State = unsupportedLinkedCyclone();
    const pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State);
    const store = {
      pob2Bundle: bundle,
      pob2State,
      pob2Report,
      setBuildSubTab: () => {},
    } as unknown as AppStore;
    const html = renderToStaticMarkup(<BuildCalcsPanel store={store} />);
    expect(html).toContain('무보조 주무기 물리 기본률');
    expect(html).toContain('277.2');
    expect(html).toContain('무기 자체 물리 DPS');
    expect(html).toContain('150');
    expect(html).toContain('전체 캐릭터 DPS가 아닙니다');
  });

  it('shows a scoped baseline per skill instead of blanket unavailable text', () => {
    const pob2State = unsupportedLinkedCyclone();
    const pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State);
    const store = {
      pob2Bundle: bundle,
      pob2State,
      pob2Report,
      pobPrecise: { view: { available: false, outputs: null } },
      setPob2State: () => {},
      updatePob2SkillSetup: () => {},
      addPob2SkillSetup: () => {},
      duplicatePob2SkillSetup: () => {},
      deletePob2SkillSetup: () => {},
      reorderPob2SkillSetup: () => {},
    } as unknown as AppStore;
    const html = renderToStaticMarkup(<BuildSkillsPanel store={store} />);
    expect(html).toContain('277.2');
    expect(html).toContain('무보조 기본률');
    expect(html).not.toContain('검증 불가</td>');
  });

  it('shows the scoped DPS value and its non-whole-character scope in the AI inspector', () => {
    const pob2State = unsupportedLinkedCyclone();
    const pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State);
    function TestView() {
      const defaults = useAppStore();
      return <AiCoachView store={{ ...defaults, pob2Bundle: bundle, pob2State, pob2Report }} />;
    }
    const html = renderToStaticMarkup(<TestView />);
    expect(html).toContain('무보조 주무기 물리 기본률');
    expect(html).toContain('277.2 DPS');
    expect(html).toContain('전체 캐릭터 제외');
  });

  it('labels Lightning Arrow as retained primary-projectile physical rate, not whole-skill DPS', () => {
    const pob2State = lightningArrowProjectile();
    const pob2Report = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, pob2State);
    const store = {
      pob2Bundle: bundle,
      pob2State,
      pob2Report,
      setBuildSubTab: () => {},
    } as unknown as AppStore;
    const html = renderToStaticMarkup(<BuildCalcsPanel store={store} />);
    expect(html).toContain('현재 링크 범위 주 투사체 무기 기원 기본률');
    expect(html).toContain('450 DPS');
    expect(html).toContain('잔여 물리');
    expect(html).toContain('90');
    expect(html).toContain('전환 번개');
    expect(html).toContain('360');
    expect(html).toContain('전체 캐릭터 DPS가 아닙니다');
    expect(html).not.toContain('광선 DPS');
  });
});
