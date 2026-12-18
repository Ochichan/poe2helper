import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createFreshAppStartupPob2State } from '../src/data/pob2Defaults';
import { calculationEvidence } from '../src/engine/calculationEvidence';
import { checkPactCapability, remapMainSelection, selectedFullDps, socketSelection, verificationProblems } from '../src/engine/pobIntegrity';
import type { AppStore } from '../src/store/useAppStore';
import type { SkillLinkSetup } from '../src/types/pob2';
import type { PobOutputs, PobPreciseView } from '../src/types/pobPrecise';
import { TriggerDetails, triggerStatus } from '../src/views/build/TriggerDetails';

const group: SkillLinkSetup = {
  id:'meta', nameKo:'원소 상태 이상 시 시전', activeSkillId:'MetaCastOnElementalAilmentPlayer',
  gemLevel:20, quality:0, linkSockets:5, supportIds:['CometPlayer','','SupportRapidCastingPlayer','FireballPlayer'],
  linkedActiveIndices:[0,3], mainActiveSkill:3, enabled:true, includeInFullDps:true,
};
const state = { ...createFreshAppStartupPob2State(), allocatedNodeIds:['34419'], skills:[group], activeSkillSetupId:group.id };
const outputs: PobOutputs = {
  pactVersion:'wl-pact-v1', pact:{ currentMana:1300, maximumMana:2000, highMana:true, extraFirePct:104,
    extraCostPct:12.2, assumed:false, version:'wl-pact-v1' },
  mainSkill:{ name:'Comet', skillId:'CometPlayer', socketGroup:1, isMinion:false },
  player:{ ManaCost:325, Speed:1, ManaRegen:120, CombinedDPS:500 }, minion:null, socketGroups:[],
  fullDps:{ combinedDPS:820, skills:[{name:'Comet', trigger:'Cast on Elemental Ailment', count:2, dps:410}] },
  warnings:[], notCounted:[],
};

describe('trigger calculation evidence', () => {
  it('explains the source and the mana assumption in the skill panel and shared AI/CLI evidence', () => {
    const markup = renderToStaticMarkup(<TriggerDetails store={{pob2State:state} as AppStore} out={outputs}/>);
    expect(markup).toContain('104%');
    expect(markup).toContain('재생만으로는 유지하기 어렵습니다');
    expect(markup).toContain('Cast on Elemental Ailment');
    expect(markup).toContain('820');
    const view = { state:'ready',available:true,stale:false,outputs } as PobPreciseView;
    expect(calculationEvidence(state,undefined,view)).toMatchObject({
      status:'native', pact:{ currentMana:1300 }, triggers:[{ name:'Comet',count:2,dps:410 }],
    });
    const empty = { ...group, supportIds:[], linkedActiveIndices:[] };
    const evidence = calculationEvidence({...state, skills:[empty]},undefined,view);
    expect(evidence.status).toBe('blocked');
    expect(evidence.revision).toBeNull();
    expect(evidence.triggers).toBeUndefined();
    expect(evidence.blockers?.[0]).toContain('다시 가져오');
    expect(verificationProblems(state)).toEqual([]);
    expect(() => checkPactCapability({...outputs, pactVersion:undefined})).toThrow(/마나 비례/);
  });
  it('separates zero total, inactive group, weapon exclusion, and missing trigger data', () => {
    expect(selectedFullDps({...outputs, fullDps:{ combinedDPS:0, skills:[] }})).toBe(0);
    expect(triggerStatus(state, {...group, weaponSet:2},outputs)).toContain('무기');
    expect(triggerStatus(state, {...group, disabledSupportIndices:[0,3]},outputs)).toContain('꺼져');
    expect(triggerStatus(state, {...group, includeInFullDps:false},outputs)).toContain('합산 제외');
    expect(triggerStatus(state, {...group, activeGemEnabled:false},outputs)).toBe('비활성');
    expect(triggerStatus(state, {...group, supportIds:[]},outputs)).toContain('없음');
  });
  it('keeps the selected spell when preceding links are toggled or removed', () => {
    expect(remapMainSelection(group, {...group, disabledSupportIndices:[0]}).mainActiveSkill).toBe(2);
    expect(socketSelection(group,0,'',false)).toMatchObject({mainActiveSkill:2,linkedActiveIndices:[3]});
    expect(socketSelection(group,3,'',false).mainActiveSkill).toBe(1);
  });
});
