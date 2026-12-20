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

const ASCENDANCY_OPTIONS: Array<{ id: string; labelKo: string }> = [
  { id: 'Warrior1', labelKo: '워리어 · 타이탄 (Warrior1)' },
  { id: 'Warrior2', labelKo: '워리어 · 전쟁인도자 (Warrior2)' },
  { id: 'Warrior3', labelKo: '워리어 · 키타바의 대장장이 (Warrior3)' },
  { id: 'Ranger1', labelKo: '레인저 · 데드아이 (Ranger1)' },
  { id: 'Ranger3', labelKo: '레인저 · 패스파인더 (Ranger3)' },
  { id: 'Witch1', labelKo: '위치 · 인퍼널리스트 (Witch1)' },
  { id: 'Witch2', labelKo: '위치 · 블러드 메이지 (Witch2)' },
  { id: 'Witch3', labelKo: '위치 · 리치 (Witch3)' },
  { id: 'Witch3b', labelKo: '위치 · 심연 리치 (Witch3b)' },
  { id: 'Sorceress1', labelKo: '소서리스 · 스톰위버 (Sorceress1)' },
  { id: 'Sorceress2', labelKo: '소서리스 · 크로노맨서 (Sorceress2)' },
  { id: 'Sorceress3', labelKo: '소서리스 · 바라쉬타의 제자 (Sorceress3)' },
  { id: 'Monk1', labelKo: '몽크 · 무술가 (Monk1)' },
  { id: 'Monk2', labelKo: '몽크 · 인보커 (Monk2)' },
  { id: 'Monk3', labelKo: '몽크 · 차율라의 수행사제 (Monk3)' },
  { id: 'Mercenary1', labelKo: '머서너리 · 택티션 (Mercenary1)' },
  { id: 'Mercenary2', labelKo: '머서너리 · 위치헌터 (Mercenary2)' },
  { id: 'Mercenary3', labelKo: '머서너리 · 젬링 리저네어 (Mercenary3)' },
  { id: 'Huntress1', labelKo: '헌트리스 · 아마존 (Huntress1)' },
  { id: 'Huntress2', labelKo: '헌트리스 · 영혼 방랑자 (Huntress2)' },
  { id: 'Huntress3', labelKo: '헌트리스 · 리추얼리스트 (Huntress3)' },
  { id: 'Druid1', labelKo: '드루이드 · 오라클 (Druid1)' },
  { id: 'Druid2', labelKo: '드루이드 · 샤먼 (Druid2)' },
  { id: 'Duelist1', labelKo: '듀얼리스트 · 무기의 달인 (Duelist1)' },
  { id: 'Duelist2', labelKo: '듀얼리스트 · 기사 (Duelist2)' },
  { id: 'Shadow1', labelKo: '섀도우 · 어쌔신 (Shadow1)' },
  { id: 'Shadow2', labelKo: '섀도우 · 인필트레이터 (Shadow2)' },
];

export function OfficialBuildV1Editor({ guide, onChange }: {
  guide: OfficialBuildGuide;
  onChange: (next: OfficialBuildGuide) => void;
}) {
  const setText = (field: 'author' | 'link' | 'description' | 'ascendancy', value: string) => {
    if (field === 'ascendancy') onChange({ ...guide, ascendancy: value });
    else onChange({ ...guide, [field]: value || undefined });
  };
  const hasKnownAsc = ASCENDANCY_OPTIONS.some((opt) => opt.id === guide.ascendancy);

  return <details open={guide.passives !== undefined || guide.skills !== undefined || guide.inventory_slots !== undefined}>
    <summary>공식 GGG .build v1 필드</summary>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
      <div className="calc-grid">
        <label className="calc-field">저자
          <input className="input" value={guide.author ?? ''} onChange={(event) => setText('author', event.target.value)} />
        </label>
        <label className="calc-field">전직 선택
          <select className="select" value={guide.ascendancy} onChange={(event) => setText('ascendancy', event.target.value)}>
            <option value="">전직 미지정</option>
            {!hasKnownAsc && guide.ascendancy && (
              <option value={guide.ascendancy}>{guide.ascendancy} (직접 지정값)</option>
            )}
            {ASCENDANCY_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>{opt.labelKo}</option>
            ))}
          </select>
        </label>
        <label className="calc-field">원문 링크
          <input className="input" type="url" value={guide.link ?? ''} onChange={(event) => setText('link', event.target.value)} />
        </label>
      </div>
      <label className="calc-field">설명
        <textarea className="textarea" rows={2} value={guide.description ?? ''} onChange={(event) => setText('description', event.target.value)} />
      </label>
      <DuelistGuideFields guide={guide} onChange={onChange} />
      <OfficialBuildGemPicker guide={guide} onChange={onChange} />
      <details className="sub-card" style={{ padding: '8px 10px' }}>
        <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
          고급: 패시브 · 스킬 · 장비 원본 JSON 직접 편집
        </summary>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
          <CollectionEditor field="passives" guide={guide} onChange={onChange} />
          <CollectionEditor field="skills" guide={guide} onChange={onChange} />
          <CollectionEditor field="inventory_slots" guide={guide} onChange={onChange} />
        </div>
      </details>
    </div>
  </details>;
}
