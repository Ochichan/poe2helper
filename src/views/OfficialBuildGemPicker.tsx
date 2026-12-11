import { useState } from 'react';
import type { OfficialBuildGuide } from '../data/buildData';
import {
  OFFICIAL_LAUNCH_GEM_BY_ID,
  OFFICIAL_LAUNCH_SKILL_GEMS,
  OFFICIAL_LAUNCH_SUPPORT_GEMS,
} from '../data/officialLaunchGemCatalog';
import { appendOfficialLaunchGem } from '../engine/officialBuildGemEditor';

function skillId(skill: NonNullable<OfficialBuildGuide['skills']>[number]) {
  return typeof skill === 'string' ? skill : skill.id;
}

export function OfficialBuildGemPicker({ guide, onChange }: {
  guide: OfficialBuildGuide;
  onChange: (next: OfficialBuildGuide) => void;
}) {
  const [selectedGemId, setSelectedGemId] = useState(OFFICIAL_LAUNCH_SKILL_GEMS[0]?.id ?? '');
  const [targetSkillIndex, setTargetSkillIndex] = useState(0);
  const selectedGem = OFFICIAL_LAUNCH_GEM_BY_ID.get(selectedGemId);
  const skills = guide.skills ?? [];
  const needsTarget = selectedGem?.kind === 'support';

  const add = () => {
    const next = appendOfficialLaunchGem(guide, selectedGemId, needsTarget ? targetSkillIndex : undefined);
    if (next) onChange(next);
  };

  return <fieldset style={{ border: '1px solid var(--border-subtle)', borderRadius: 6, padding: 10 }}>
    <legend style={{ padding: '0 6px', fontSize: 12, fontWeight: 700 }}>공식 1.0 신규 젬 추가</legend>
    <div className="calc-grid">
      <label className="calc-field">젬 선택
        <select aria-label="젬 선택" className="input mono" value={selectedGemId} onChange={(event) => setSelectedGemId(event.target.value)}>
          <optgroup label={`스킬 젬 ${OFFICIAL_LAUNCH_SKILL_GEMS.length}`}>
            {OFFICIAL_LAUNCH_SKILL_GEMS.map((gem) => <option key={gem.id} value={gem.id}>{gem.nameKo} · {gem.nameEn} · {gem.id.split('/').at(-1)}</option>)}
          </optgroup>
          <optgroup label={`보조 젬 ${OFFICIAL_LAUNCH_SUPPORT_GEMS.length}`}>
            {OFFICIAL_LAUNCH_SUPPORT_GEMS.map((gem) => <option key={gem.id} value={gem.id}>{gem.nameKo} · {gem.nameEn} · {gem.id.split('/').at(-1)}</option>)}
          </optgroup>
        </select>
      </label>
      {needsTarget && <label className="calc-field">연결할 스킬
        <select className="input mono" value={targetSkillIndex}
          onChange={(event) => setTargetSkillIndex(Number(event.target.value))}>
          {skills.map((skill, index) => <option key={`${skillId(skill)}-${index}`} value={index}>{skillId(skill)}</option>)}
        </select>
      </label>}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8 }}>
      <small className="panel-hint">{selectedGem?.literal}</small>
      <button type="button" className="btn btn-sm" onClick={add}
        disabled={!selectedGem || (needsTarget && skills.length === 0)}>
        {needsTarget ? '보조 젬 연결' : '스킬 젬 추가'}
      </button>
    </div>
  </fieldset>;
}
