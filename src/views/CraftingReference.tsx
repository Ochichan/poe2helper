import { useState } from 'react';
import reference from '../data/craftingReference10.json';
import exchangeItems from '../data/exchangeItems10.json';
import { localizePoe2StatKo } from '../utils/pob2Ko';

const slotLabels: Record<string, string> = {
  Amulet: '목걸이', Belt: '허리띠', 'Body Armour': '갑옷', Boots: '장화',
  Bow: '활', Buckler: '버클러', CrestShield: '문장 방패', Crossbow: '석궁',
  Dagger: '단검', Flail: '도리깨', Focus: '집중구', Gloves: '장갑', Helmet: '투구',
  'One Hand Axe': '한손 도끼', 'One Hand Mace': '한손 철퇴', 'One Hand Sword': '한손 검',
  Quiver: '화살통', Ring: '반지', Sceptre: '셉터', Spear: '창', Staff: '지팡이',
  Talisman: '부적', Targe: '타지', TowerShield: '타워 실드',
  'Two Hand Axe': '양손 도끼', 'Two Hand Mace': '양손 철퇴', 'Two Hand Sword': '양손 검',
  Wand: '마법봉', Warstaff: '전쟁지팡이',
  ruby: '루비', emerald: '에메랄드', sapphire: '사파이어', diamond: '다이아몬드',
};

const effectTerms = [
  ['룬 수호', 'runic ward'], ['룬 보호막', 'runic ward'], ['생명력', 'life'], ['마나', 'mana'],
  ['정신력', 'spirit'], ['저항', 'resistance'], ['공격 속도', 'attack speed'], ['시전 속도', 'cast speed'],
  ['이동 속도', 'movement speed'], ['이속', 'movement speed'],
  ['치명타', 'critical'], ['피해', 'damage'], ['물리', 'physical'], ['원소', 'elemental'],
  ['냉기', 'cold'], ['화염', 'fire'], ['번개', 'lightning'], ['카오스', 'chaos'],
  ['방어도', 'armour'], ['회피', 'evasion'], ['에너지 보호막', 'energy shield'], ['보호막', 'energy shield'],
  ['정확도', 'accuracy'], ['소환수', 'minion'], ['토템', 'totem'], ['쿨다운', 'cooldown'],
  ['분노', 'rage'], ['범위', 'area'], ['투사체', 'projectile'], ['스킬 레벨', 'level of'],
  ['지속 시간', 'duration'], ['흡수', 'leech'], ['출혈', 'bleed'], ['점화', 'ignite'],
  ['감전', 'shock'], ['동결', 'freeze'], ['중독', 'poison'],
  ['능력치', 'attribute'], ['힘', 'strength'], ['민첩', 'dexterity'], ['지능', 'intelligence'],
];

type Mode = 'alloy' | 'emotion';
type Row = {
  id: string;
  nameKo: string;
  nameEn: string;
  slots: string[];
  context: string;
  effects: { label: string; text: string }[];
};

const effects: Record<string, string> = reference.effects;
const items: Record<string, { nameKo: string; nameEn: string }> = exchangeItems;
const rows: Record<Mode, Row[]> = {
  alloy: reference.alloys.flatMap(({ itemId, options }) =>
    options.map(({ slots, effect }, index) => ({
      id: `${itemId}:${index}`, ...items[itemId], slots, context: '',
      effects: [{ label: '', text: effects[effect] }],
    })),
  ),
  emotion: reference.emotions.flatMap(({ itemId, radiusJewel, jewels }) =>
    Object.entries(jewels).map(([slot, modifiers]) => ({
      id: `${itemId}:${slot}`, ...items[itemId], slots: [slot],
      context: radiusJewel ? '시간에 갇힌 주얼' : '일반 주얼',
      effects: Object.entries(modifiers as Record<string, string>).map(([affix, effect]) => ({
        label: affix === 'prefix' ? '접두어' : '접미어', text: effects[effect],
      })),
    })),
  ),
};

const slotsByMode = {
  alloy: [...new Set(rows.alloy.flatMap((row) => row.slots))].sort((a, b) => (slotLabels[a] ?? a).localeCompare(slotLabels[b] ?? b, 'ko')),
  emotion: ['ruby', 'emerald', 'sapphire', 'diamond'],
};

export function searchCraftingReference(mode: Mode, slot: string, query: string) {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const terms = query.trim().split(/\s+/).map(normalize);
  return rows[mode].filter((row) => {
    if (slot && !row.slots.includes(slot)) return false;
    const effectText = row.effects.map(({ text }) => text).join(' ').toLowerCase();
    const aliases = effectTerms.filter(([, english]) => effectText.includes(english)).map(([korean]) => korean);
      const text = normalize([
      row.nameKo, row.nameEn, row.context, ...row.slots.flatMap((key) => [key, slotLabels[key] ?? key]),
      ...row.effects.flatMap(({ label, text }) => [label, text, localizePoe2StatKo(text)]), ...aliases,
    ].join(' '));
    return terms.every((term) => text.includes(term));
  });
}

const PAGE_SIZE = 8;

export function craftingSearchHits(query: string) {
  if (!query.trim()) return [];
  return (['alloy', 'emotion'] as const).map(mode => ({
    mode, label: mode === 'alloy' ? '베리시움 합금' : '액체 감정 · 주얼',
    count: searchCraftingReference(mode, '', query).length,
  })).filter(hit => hit.count > 0);
}

export function CraftingReference({ initialMode = 'alloy', initialQuery = '' }: {
  initialMode?: Mode; initialQuery?: string;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [slot, setSlot] = useState('');
  const [query, setQuery] = useState(initialQuery);
  const [page, setPage] = useState(0);
  const matches = searchCraftingReference(mode, slot, query);

  return (
    <details open={initialQuery ? true : undefined} className="panel cheat-section wide crafting-reference">
      <summary>1.0 제작 검색 · {initialQuery ? (mode === 'alloy' ? '베리시움 합금' : '액체 감정 · 주얼') : '베리시움 합금과 액체 감정'}</summary>
      {!initialQuery && (<>
        <p className="panel-hint">적용 부위를 선택하거나 재료명·한글 효과로 검색하세요. 한글 번역과 영문 원문을 함께 보여줍니다.</p>
        <div className="cheat-toolbar">
          <select className="select" aria-label="제작 종류" value={mode} onChange={(event) => {
            setMode(event.target.value === 'emotion' ? 'emotion' : 'alloy');
            setSlot('');
            setPage(0);
          }}>
            <option value="alloy">베리시움 합금</option>
            <option value="emotion">액체 감정 · 주얼</option>
          </select>
          <select className="select" aria-label="적용 부위" value={slot} onChange={(event) => {
            setSlot(event.target.value);
            setPage(0);
          }}>
            <option value="">모든 적용 부위</option>
            {slotsByMode[mode].map((key) => <option key={key} value={key}>{slotLabels[key] ?? key}</option>)}
          </select>
          <input className="input" type="search" aria-label="제작 재료 또는 효과" value={query} placeholder={mode === 'alloy' ? '예: 반지 룬 수호' : '예: 루비 방어도'}
            onChange={(event) => { setQuery(event.target.value); setPage(0); }} />
        </div>
      </>)}
      <p className="panel-hint" role="status">{matches.length ? `검색 결과 ${matches.length}개` : '일치하는 제작 옵션이 없습니다.'}</p>
      <ul className="cheat-list">
        {matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row) => (
          <li key={row.id} className="cheat-entry">
            <div className="cheat-entry-main">
              <div className="cheat-entry-head">
                <strong>{row.nameKo}</strong>
                <span className="cheat-entry-en">{row.nameEn}</span>
              </div>
              <div className="cheat-entry-note">{[row.context, ...row.slots.map((key) => slotLabels[key] ?? key)].filter(Boolean).join(' · ')}</div>
              {row.effects.map(({ label, text }) => {
                const ko = localizePoe2StatKo(text);
                return (
                  <div key={label || text} className="cheat-entry-text">
                    {label && `${label} · `}{ko}
                    {ko !== text && <span className="cheat-entry-en" style={{ marginLeft: 6 }} lang="en">{text}</span>}
                  </div>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
      {matches.length > PAGE_SIZE && (
        <div className="cheat-toolbar">
          <button className="filter-chip" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>이전</button>
          <span className="panel-hint">{page + 1} / {Math.ceil(matches.length / PAGE_SIZE)}</span>
          <button className="filter-chip" type="button" disabled={(page + 1) * PAGE_SIZE >= matches.length}
            onClick={() => setPage(page + 1)}>다음</button>
        </div>
      )}
      <p className="panel-hint">자료 출처 · ExileData {reference.version}</p>
    </details>
  );
}
