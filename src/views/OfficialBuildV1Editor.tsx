import { DuelistGuideFields } from './DuelistGuideFields';
import { useEffect, useState } from 'react';
import type { OfficialBuildGuide } from '../data/buildData';
import { parseOfficialBuildJson } from '../engine/buildCalcEngine';
import { OfficialBuildGemPicker } from './OfficialBuildGemPicker';

type CollectionKey = 'passives' | 'skills' | 'inventory_slots';

const labels: Record<CollectionKey, string> = {
  passives: '패시브 ID',
  skills: '스킬 · 보조젬 연결',
  inventory_slots: '장비 슬롯 ID',
};

function CollectionEditor({ field, guide, onChange }: {
  field: CollectionKey;
  guide: OfficialBuildGuide;
  onChange: (next: OfficialBuildGuide) => void;
}) {
  const serialized = JSON.stringify(guide[field] ?? [], null, 2);
  const [draft, setDraft] = useState(serialized);
  const [error, setError] = useState('');
  useEffect(() => setDraft(serialized), [serialized]);

  const apply = () => {
    if (draft === serialized) return;
    try {
      const value = JSON.parse(draft) as unknown;
      const candidate = parseOfficialBuildJson(JSON.stringify({
        name: guide.name || 'Untitled build',
        author: guide.author,
        link: guide.link,
        description: guide.description,
        ascendancy: guide.ascendancy,
        passives: guide.passives,
        skills: guide.skills,
        inventory_slots: guide.inventory_slots,
        [field]: value,
      }));
      if (!candidate) throw new Error('공식 v1 필드 형식과 맞지 않습니다.');
      onChange({ ...guide, [field]: candidate[field] });
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'JSON을 읽지 못했습니다.');
    }
  };

  return <label className="calc-field">
    <span>{labels[field]} JSON</span>
    <textarea className="textarea mono" rows={field === 'skills' ? 8 : 5} value={draft}
      onChange={(event) => setDraft(event.target.value)} onBlur={apply} spellCheck={false} />
    <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
      <small className="panel-hint">ID, level_interval, additional_text{field === 'skills' ? ', support_skills' : ''}</small>
      <button type="button" className="btn btn-sm" onClick={apply}>JSON 적용</button>
    </span>
    {error && <small role="alert" style={{ color: 'var(--crimson)' }}>{error}</small>}
  </label>;
}

export function OfficialBuildV1Editor({ guide, onChange }: {
  guide: OfficialBuildGuide;
  onChange: (next: OfficialBuildGuide) => void;
}) {
  const setText = (field: 'author' | 'link' | 'description' | 'ascendancy', value: string) => {
    if (field === 'ascendancy') onChange({ ...guide, ascendancy: value });
    else onChange({ ...guide, [field]: value || undefined });
  };

  return <details open={guide.passives !== undefined || guide.skills !== undefined || guide.inventory_slots !== undefined}>
    <summary>공식 GGG .build v1 필드</summary>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
      <div className="calc-grid">
        <label className="calc-field">저자
          <input className="input" value={guide.author ?? ''} onChange={(event) => setText('author', event.target.value)} />
        </label>
        <label className="calc-field">전직 ID
          <input className="input mono" value={guide.ascendancy} onChange={(event) => setText('ascendancy', event.target.value)} placeholder="Warrior1" />
        </label>
        <label className="calc-field">원문 링크
          <input className="input" type="url" value={guide.link ?? ''} onChange={(event) => setText('link', event.target.value)} />
        </label>
      </div>
      <label className="calc-field">설명
        <textarea className="textarea" rows={2} value={guide.description ?? ''} onChange={(event) => setText('description', event.target.value)} />
      </label>
      <DuelistGuideFields guide={guide} onChange={onChange} />
      <CollectionEditor field="passives" guide={guide} onChange={onChange} />
      <OfficialBuildGemPicker guide={guide} onChange={onChange} />
      <CollectionEditor field="skills" guide={guide} onChange={onChange} />
      <CollectionEditor field="inventory_slots" guide={guide} onChange={onChange} />
    </div>
  </details>;
}
