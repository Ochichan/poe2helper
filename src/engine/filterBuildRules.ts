/**
 * Build-aware filter rule generator (WP-08).
 * Reads the active PoB2 build's gear bases, weapon class, level, and optional craft target
 * to inject toggleable top-priority protection and highlight blocks into a FilterDocumentAst.
 */
import type { Pob2BuildState } from '../types/pob2';
import type { FilterDocumentAst, FilterRuleNode } from './filterAst';

export interface BuildFilterContext {
  state: Pob2BuildState;
  craftTargetBase?: string | null;
  craftMinIlvl?: number | null;
}

// Ordered from most specific / compound classes to generic classes so e.g.
// Crossbow never triggers Bows, Quarterstaff/전쟁지팡이 never triggers Staves,
// 단검 never triggers One Hand Swords, and Two-Hand weapons stay separated.
const WEAPON_CLASS_MAP: ReadonlyArray<{ re: RegExp; filterClass: string; labelKo: string }> = [
  { re: /\bcrossbow|석궁/i, filterClass: 'Crossbows', labelKo: '석궁' },
  { re: /(?<!cross)bow\b|(?:^|\s)활(?:\s|$)|장궁|단궁|합성궁|활$/i, filterClass: 'Bows', labelKo: '활' },
  { re: /quarterstaff|warstaff|육척봉|전쟁\s*지팡이/i, filterClass: 'Quarterstaves', labelKo: '육척봉' },
  { re: /(?<!quarter)(?<!war)staff\b|(?<!전쟁\s*)지팡이/i, filterClass: 'Staves', labelKo: '지팡이' },
  { re: /\bwand|마법봉/i, filterClass: 'Wands', labelKo: '마법봉' },
  { re: /\bsceptre|셉터/i, filterClass: 'Sceptres', labelKo: '셉터' },
  { re: /\btalisman|탈리스만/i, filterClass: 'Talismans', labelKo: '탈리스만' },
  { re: /\bspear|장창|투창|미늘창|(?:^|\s)창(?:\s|$)/i, filterClass: 'Spears', labelKo: '창' },
  { re: /\bdagger|단검|비수/i, filterClass: 'Daggers', labelKo: '단검' },
  { re: /greatsword|two[- ]?hand(?:ed)?\s*sword|claymore|bastard\s*sword|양손\s*검|대검/i, filterClass: 'Two Hand Swords', labelKo: '양손 검' },
  { re: /(?<!great)sword|rapier|sabre|cutlass|한손\s*검|레이피어|(?<!단)(?<!대)검(?![은붉투])/i, filterClass: 'One Hand Swords', labelKo: '한손 검' },
  { re: /two[- ]?hand(?:ed)?\s*mace|greathammer|greatclub|maul|warhammer|양손\s*철퇴|양손\s*망치|대형\s*망치|대형\s*철퇴/i, filterClass: 'Two Hand Maces', labelKo: '양손 철퇴' },
  { re: /\bmace|hammer|club|철퇴|망치|곤봉/i, filterClass: 'One Hand Maces', labelKo: '한손 철퇴' },
  { re: /greataxe|two[- ]?hand(?:ed)?\s*axe|halberd|양손\s*도끼|대형\s*도끼/i, filterClass: 'Two Hand Axes', labelKo: '양손 도끼' },
  { re: /(?<!great)axe|hatchet|cleaver|도끼/i, filterClass: 'One Hand Axes', labelKo: '한손 도끼' },
  { re: /\bflail|도리깨/i, filterClass: 'Flails', labelKo: '도리깨' },
  { re: /\bclaw|클로/i, filterClass: 'Claws', labelKo: '클로' },
];

export function extractBuildCoreBases(state: Pob2BuildState): string[] {
  const bases = new Set<string>();
  for (const gear of Object.values(state.gear)) {
    const base = gear?.baseType?.trim();
    if (base && !/["\r\n]/.test(base) && base.length >= 3) {
      bases.add(base);
    }
  }
  return [...bases];
}

function matchWeaponSlot(slotText: string): { filterClass: string; labelKo: string } | null {
  const trimmed = slotText.trim();
  if (!trimmed) return null;
  for (const entry of WEAPON_CLASS_MAP) {
    if (entry.re.test(trimmed)) {
      return { filterClass: entry.filterClass, labelKo: entry.labelKo };
    }
  }
  return null;
}

const NON_WEAPON_OFFHAND_RE = /\b(?:shield|buckler|targe|focus|quiver)\b|방패|버클러|집중구|화살통/i;

export function detectBuildWeaponClasses(state: Pob2BuildState): Array<{ filterClass: string; labelKo: string }> {
  const slots = [state.gear.weapon, state.gear.offhand];
  const found: Array<{ filterClass: string; labelKo: string }> = [];
  for (const slot of slots) {
    if (!slot) continue;
    if (
      (slot.baseType && NON_WEAPON_OFFHAND_RE.test(slot.baseType)) ||
      (slot.nameKo && NON_WEAPON_OFFHAND_RE.test(slot.nameKo))
    ) {
      continue;
    }
    const match =
      (slot.baseType ? matchWeaponSlot(slot.baseType) : null) ??
      (slot.nameKo ? matchWeaponSlot(slot.nameKo) : null);
    if (match && !found.some((f) => f.filterClass === match.filterClass)) {
      found.push(match);
    }
  }
  if (found.length === 0) {
    if (state.classId === 'Ranger') found.push({ filterClass: 'Bows', labelKo: '활' });
    else if (state.classId === 'Mercenary') found.push({ filterClass: 'Crossbows', labelKo: '석궁' });
    else if (state.classId === 'Warrior') {
      found.push({ filterClass: 'Two Hand Maces', labelKo: '양손 철퇴' });
      found.push({ filterClass: 'One Hand Maces', labelKo: '한손 철퇴' });
    } else if (state.classId === 'Huntress') found.push({ filterClass: 'Spears', labelKo: '창' });
    else if (state.classId === 'Druid') {
      found.push({ filterClass: 'Talismans', labelKo: '탈리스만' });
      found.push({ filterClass: 'Staves', labelKo: '지팡이' });
    } else if (state.classId === 'Duelist') found.push({ filterClass: 'One Hand Swords', labelKo: '한손 검' });
    else if (state.classId === 'Shadow') found.push({ filterClass: 'Daggers', labelKo: '단검' });
    else if (state.classId === 'Sorceress' || state.classId === 'Witch') found.push({ filterClass: 'Wands', labelKo: '마법봉' });
    else if (state.classId === 'Monk') found.push({ filterClass: 'Quarterstaves', labelKo: '육척봉' });
  }
  return found;
}

export function injectBuildAwareFilterRules(
  doc: FilterDocumentAst,
  ctx: BuildFilterContext,
): FilterDocumentAst {
  const coreBases = [...new Set([...doc.coreBaseTypes, ...extractBuildCoreBases(ctx.state)])];
  const weaponClasses = detectBuildWeaponClasses(ctx.state);
  const minIlvl = Math.max(1, Math.min(84, ctx.state.level >= 75 ? 81 : Math.max(1, ctx.state.level - 4)));

  const injected: FilterRuleNode[] = [];

  if (ctx.craftTargetBase && !/["\r\n]/.test(ctx.craftTargetBase)) {
    const craftLvl = ctx.craftMinIlvl && ctx.craftMinIlvl > 0 ? ctx.craftMinIlvl : 81;
    injected.push({
      id: 'build-craft-target',
      section: '빌드 핵심 보호',
      labelKo: `제작 목표 베이스 강조 (${ctx.craftTargetBase} · iLv ${craftLvl}+)`,
      enabled: true,
      action: 'Show',
      protected: true,
      tierTag: 'build',
      priority: 5,
      conditions: {
        baseTypes: { exact: true, values: [ctx.craftTargetBase] },
        itemLevel: [{ op: '>=', value: craftLvl }],
      },
      style: {
        textColor: [235, 255, 255, 255],
        borderColor: [55, 235, 235, 255],
        backgroundColor: [12, 58, 72, 245],
        fontSize: 44,
        alertSound: { id: 4, volume: 260 },
        minimapIcon: { size: 0, color: 'Cyan', shape: 'Circle' },
        playEffect: { color: 'Cyan' },
      },
    });
  }

  if (weaponClasses.length > 0) {
    injected.push({
      id: 'build-weapon-upgrades',
      section: '빌드 핵심 보호',
      labelKo: `내 빌드 주력 무기 업그레이드 (${weaponClasses.map((w) => w.labelKo).join('·')} · iLv ${minIlvl}+)`,
      enabled: true,
      action: 'Show',
      protected: true,
      tierTag: 'build',
      priority: 15,
      conditions: {
        classes: { exact: true, values: weaponClasses.map((w) => w.filterClass) },
        rarity: { op: '>=', values: ['Rare'] },
        itemLevel: [{ op: '>=', value: minIlvl }],
      },
      style: {
        textColor: [255, 245, 175, 255],
        borderColor: [90, 225, 145, 255],
        backgroundColor: [20, 48, 32, 235],
        fontSize: 40,
        minimapIcon: { size: 1, color: 'Green', shape: 'Triangle' },
      },
    });
  }

  const coreLower = new Set(coreBases.map((b) => b.toLowerCase()));
  const injectedIds = new Set(injected.map((r) => r.id));
  const hasCoreBaseRule = doc.rules.some((r) => r.id === 'build-core-bases');
  if (!hasCoreBaseRule && coreBases.length > 0) {
    injected.push({
      id: 'build-core-bases',
      section: '빌드 핵심 보호',
      labelKo: '내 빌드 핵심 베이스 최우선 보호',
      enabled: true,
      action: 'Show',
      protected: true,
      tierTag: 'build',
      priority: 10,
      conditions: {
        baseTypes: { exact: true, values: coreBases },
      },
      style: {
        textColor: [255, 240, 170, 255],
        borderColor: [232, 185, 78, 255],
        backgroundColor: [34, 24, 10, 240],
        fontSize: 42,
        alertSound: { id: 3, volume: 220 },
        minimapIcon: { size: 1, color: 'Yellow', shape: 'Star' },
        playEffect: { color: 'Yellow' },
      },
    });
    injectedIds.add('build-core-bases');
  }
  const updatedRules = doc.rules
    .filter((r) => !injectedIds.has(r.id))
    .map((r) => {
      if (r.id === 'build-core-bases') {
        return {
          ...r,
          enabled: coreBases.length > 0,
          conditions: { ...r.conditions, baseTypes: { exact: true, values: coreBases } },
        };
      }
      // Never let a Hide rule explicitly target one of the build's core base types.
      if (r.action === 'Hide' && r.conditions.baseTypes?.values.length) {
        const filtered = r.conditions.baseTypes.values.filter((b) => !coreLower.has(b.toLowerCase()));
        if (filtered.length !== r.conditions.baseTypes.values.length) {
          return {
            ...r,
            enabled: filtered.length > 0 ? r.enabled : false,
            conditions: {
              ...r.conditions,
              baseTypes: { ...r.conditions.baseTypes, values: filtered },
            },
          };
        }
      }
      return r;
    });

  return {
    ...doc,
    updatedAt: new Date().toISOString(),
    coreBaseTypes: coreBases,
    rules: [...injected, ...updatedRules].sort((a, b) => a.priority - b.priority),
  };
}
