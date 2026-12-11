import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INITIAL_OFFICIAL_BUILD_GUIDE } from '../src/data/buildData';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { parseOfficialBuildJson, serializeOfficialBuildJson } from '../src/engine/buildCalcEngine';
import { prepareBuildDownloads } from '../src/engine/buildGuideDownloads';
import { emptyGearSlot } from '../src/engine/pobItemText';
import type { LoadedPob2Bundle } from '../src/services/pob2DataLoader';
import type { GearSlotId } from '../src/types/pob2';

const release = (name: string) => JSON.parse(readFileSync('public/data/pob2/1_0/poe2-' + name + '.json', 'utf8'));
const bundle: LoadedPob2Bundle = { tree: release('tree'), gems: release('gems'), socketables: release('socketables') };
const ranger = createAppStartupPob2State();
Object.assign(ranger, { classId: 'Ranger', ascendancyId: 'Deadeye', treeVersion: '1_0', patchMode: '1.0', buildName: '레인저', allocatedNodeIds: ['50459'] });
for (const slot of Object.keys(ranger.gear) as GearSlotId[]) ranger.gear[slot] = emptyGearSlot(slot, []);
Object.assign(ranger.gear.weapon, { baseType: 'Adherent Bow', nameKo: 'Adherent Bow', physMin: 100, physMax: 200, attacksPerSec: 1.2 });
ranger.skills = [{
  id: 'ranger-test', activeSkillId: 'LightningArrowPlayer', nameKo: '번개 화살', gemLevel: 20,
  quality: 0, enabled: true, linkSockets: 3, supportIds: ['SupportPiercePlayer', 'SupportBrutalityPlayer'], disabledSupportIndices: [1],
}];
const prepare = (args: Record<string, unknown>) => prepareBuildDownloads(args, INITIAL_OFFICIAL_BUILD_GUIDE, ranger, bundle);

describe('GGG .build downloads', () => {
  it('round-trips the actual native Ranger export', () => {
    const contents = readFileSync('docs/build-guides-1.0/ranger-deadeye-lightning-arrow-sample.build', 'utf8');
    const guide = parseOfficialBuildJson(contents)!;
    expect(guide).toMatchObject({ class: 'Ranger', ascendancy: 'Ranger1', skills: [{ id: 'Metadata/Items/Gems/SkillGemLightningArrow', support_skills: ['Metadata/Items/Gems/SupportGemPierce'] }] });
    expect(JSON.parse(serializeOfficialBuildJson(guide))).toEqual(JSON.parse(contents));
  });
  it('exports the actual edited skills, supports, equipment, build notes and native tree IDs', () => {
    const { files, warnings } = prepare({ source: 'workstation' });
    expect(warnings).toEqual([]);
    const [file] = files;
    expect(file.name).toBe('레인저.build');
    const doc = JSON.parse(file.content);
    expect(doc).toMatchObject({ ascendancy: 'Ranger1', skills: [{ id: 'Metadata/Items/Gems/SkillGemLightningArrow', support_skills: ['Metadata/Items/Gems/SupportGemPierce'] }], passives: ['ranger596'] });
    expect(doc.inventory_slots[0]).toMatchObject({ inventory_id: 'Weapon1', additional_text: expect.stringContaining('Adherent Bow') });
    expect(parseOfficialBuildJson(file.content)?.class).toBe('Ranger');
  });
  it('prepares seven separate re-importable files with independent instructions and ranges', () => {
    const titles = ['1막', '2막', '3막', '4막', '5막', '6막', '최종본'];
    const guides = titles.map((title, n) => ({ file: title, guide: {
      name: '레인저 ' + title, ascendancy: 'Deadeye', skills: [{ id: 'LightningArrowPlayer', support_skills: ['SupportPiercePlayer'], level_interval: [n * 10 + 1, n * 10 + 10] }],
      passives: ['50459'], inventory_slots: [{ inventory_id: 'Weapon1', additional_text: title + ' 활' }],
    } }));
    expect(prepare({ guides }).files.map(f => {
      const doc = parseOfficialBuildJson(f.content)!;
      expect(doc.passives).toEqual(['ranger596']);
      expect(doc.ascendancy).toBe('Ranger1');
      return [f.name, doc.inventory_slots?.[0].additional_text];
    })).toEqual(titles.map(t => [t + '.build', t + ' 활']));
  });
  it('rejects incomplete batches, conflicting ascendancies, invalid skills, and unsafe names before writing', () => {
    expect(() => prepare({ guides: [{ guide: { name: 'ok' } }, { guide: { name: 'bad', skills: [42] } }] })).toThrow();
    expect(() => prepare({ guides: [{ guide: { name: 'bad', class: 'Ranger', ascendancy: 'Titan' } }] })).toThrow();
    expect(() => prepare({ guides: [{ guide: { name: 'bad', skills: ['not-a-skill'] } }] })).toThrow();
    expect(() => prepare({ guides: [{ guide: { name: 'bad', equipment: ['typo'] } }] })).toThrow();
    for (const file of ['../outside', 'C:\\unsafe', 'AUX.build', '.build']) expect(() => prepare({ file })).toThrow();
    expect(() => prepareBuildDownloads({ source: 'workstation' }, INITIAL_OFFICIAL_BUILD_GUIDE, ranger, null)).toThrow();
  });
});
