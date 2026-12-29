import {
  defaultGrantedSkillLevelForItemLevel,
  findBloodforgedTriggerByModLine,
  findBloodforgedTriggerBySkillName,
} from '../data/bloodforgedSkills';
import { emptyGearSlot, gearSlotFromPobItemText } from './pobItemText';
import { CONFIG_LIMITS } from './buildConfigEngine';
import { guideEffectsByItem, primaryEffectForGuideItem } from './guideGemIdentity';
import { parseTimelessJewelText } from './timelessItemParser';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2TimelessSocketOverride } from '../types/timeless';
import type {
  EquippedGearSlot,
  GearSlotId,
  Pob2BuildConfig,
  Pob2BuildState,
  Pob2CharmSlot,
  Pob2FlaskSlot,
  Pob2FormatDiagnostics,
  Pob2StashedItem,
  SkillLinkSetup,
} from '../types/pob2';

type JsonRecord = Record<string, unknown>;

export interface OfficialCharacter10Result {
  state: Pob2BuildState;
  warnings: string[];
  limitations: string[];
}

export class OfficialCharacter10Error extends Error {}

const GEAR_SLOTS: GearSlotId[] = [
  'weapon', 'offhand', 'helmet', 'body_armour', 'gloves', 'boots', 'amulet', 'ring_1', 'ring_2', 'belt',
];

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function unique(lines: string[]): string[] {
  return [...new Set(lines.map((line) => line.trim()).filter(Boolean))];
}

function recordArray(value: unknown, path: string, max = Infinity): JsonRecord[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max || !value.every(isRecord)) {
    throw new OfficialCharacter10Error(`${path} 배열 형식을 확인해 주세요.`);
  }
  return value;
}

function resolveClass(raw: string, bundle: LoadedPob2Bundle): { classId: string; ascendancyId: string } | null {
  const wanted = raw.toLowerCase();
  for (const cls of bundle.tree.classes) {
    if ([cls.id, cls.name, cls.nameKo].some((candidate) => candidate.toLowerCase() === wanted)) {
      return { classId: cls.id, ascendancyId: '' };
    }
    const ascendancy = cls.ascendancies.find((candidate) =>
      [candidate.id, candidate.name, candidate.nameKo, candidate.officialId]
        .some((value) => value?.toLowerCase() === wanted));
    if (ascendancy) return { classId: cls.id, ascendancyId: ascendancy.id };
  }
  return null;
}

function displayText(value: unknown): string {
  return text(value)
    .replace(/<[\w-]+>\{([^{}]+)\}/gu, '$1')
    .replace(/\[([^[\]|]+)(?:\|([^[\]]+))?\]/gu, (_, key: string, label?: string) => label ?? key);
}

function propertyLabel(value: unknown): string {
  const label = displayText(value);
  if (label === '레벨') return 'Level';
  if (label === '퀄리티') return 'Quality';
  return label;
}

function firstPropertyValue(row: JsonRecord | undefined): string {
  const value = Array.isArray(row?.values) && Array.isArray(row.values[0]) ? row.values[0][0] : undefined;
  return typeof value === 'number' ? String(value) : displayText(value);
}

function readGemProperties(item: JsonRecord, label: string, warnings: string[]) {
  const rows = recordArray(item.properties, label + '.properties');
  function numberProperty(name: string, min: number, max: number): number | undefined {
    const row = rows.find(entry => propertyLabel(entry.name).toLowerCase() === name.toLowerCase());
    if (!row) return undefined;
    const match = firstPropertyValue(row).match(/^([+-]?\d+)(%?)(?:\s+\([^()]*\))*$/u);
    const value = match && (name === 'Quality' || !match[2]) ? Number(match[1]) : NaN;
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw new OfficialCharacter10Error(label + '의 ' + name + ' 속성을 확인해 주세요.');
    }
    return value;
  }

  // The displayed level can already include item, support and corruption bonuses.
  let baseLevel: number | undefined;
  let corruption: number | undefined;
  for (const row of rows) {
    const value = firstPropertyValue(row);
    const base = value.match(/^(\d+) (?:Levels? from Gem(?: \(Max\))?|레벨 \(젬(?:, 최대)?\))$/u);
    if (base) baseLevel = Number(base[1]);
    const delta = value.match(/^([+-]?\d+) Levels? from Corruption$/u) ?? value.match(/^타락으로 인한 레벨 ([+-]?\d+)$/u);
    if (delta) corruption = Number(delta[1]);
  }
  const displayed = numberProperty('Level', 1, baseLevel === undefined ? 40 : Number.MAX_SAFE_INTEGER);
  const quality = numberProperty('Quality', 0, 40) ?? 0;
  const level = baseLevel ?? displayed;
  if ((level !== undefined && (level < 1 || level > 40)) || (corruption !== undefined && Math.abs(corruption) > 10)) {
    throw new OfficialCharacter10Error(label + '의 Level 상세 수치를 확인해 주세요.');
  }
  if (level === undefined) return null;
  if ((item.corrupted === true || item.doubleCorrupted === true || corruption !== undefined) &&
      (baseLevel === undefined || corruption === undefined)) {
    warnings.push(label + '의 타락 레벨을 구분할 내역이 부족해 별도 증감을 적용하지 않았습니다.');
  }
  return { level, quality, corruption: baseLevel === undefined ? 0 : corruption ?? 0 };
}

function metadataId(item: JsonRecord): string {
  return text(item.baseTypeId) || text(item.gameId) || text(item.metadataId);
}

function gemName(item: JsonRecord): string {
  return text(item.baseType) || text(item.typeLine) || text(item.name);
}

function preferredNamedGem<T extends { id: string; name: string; nameKo: string }>(
  item: JsonRecord,
  gems: readonly T[],
  guideByItem: ReadonlyMap<string, string>,
  primaryEffects: ReadonlySet<string>,
): T | null {
  const officialId = metadataId(item);
  if (officialId) {
    const effectId = primaryEffectForGuideItem(officialId) ?? guideByItem.get(officialId);
    if (effectId) return gems.find((gem) => gem.id === effectId) ?? null;
  }
  const wanted = gemName(item).toLowerCase();
  if (!wanted) return null;
  const matches = gems.filter((gem) =>
    primaryEffects.has(gem.id) && (gem.name.toLowerCase() === wanted || gem.nameKo.toLowerCase() === wanted));
  if (matches.length === 1) return matches[0];
  return null;
}

function readSkills(character: JsonRecord, bundle: LoadedPob2Bundle, warnings: string[], limitations: string[]) {
  const released = bundle.gems.guideGemIds ?? {};
  const guideByItem = guideEffectsByItem(released);
  const primaryEffects = new Set(guideByItem.values());
  const sourceSkills = character.skills as JsonRecord[];
  const skills: SkillLinkSetup[] = [];
  const inputLosses: NonNullable<Pob2FormatDiagnostics['inputLosses']> = [];
  let missingLevels = 0;
  for (let index = 0; index < sourceSkills.length; index += 1) {
    const source = sourceSkills[index];
    const groupId = `official-release-skill-${index + 1}`;
    const active = preferredNamedGem(source, bundle.gems.activeSkills, guideByItem, primaryEffects);
    if (!active) {
      const gemId = metadataId(source) || gemName(source) || undefined;
      const reason = `스킬 '${gemName(source) || `#${index + 1}`}'은 1.0 젬 카탈로그에 하나로 매핑되지 않아 제외했습니다.`;
      limitations.push(reason);
      inputLosses.push({ groupId, ...(gemId ? { gemId } : {}), reason, scope: 'skills' });
      continue;
    }
    const gem = readGemProperties(source, `스킬 '${active.name}'`, warnings);
    const sourceSupports = recordArray(source.socketedItems, `character.skills[${index}].socketedItems`, 20);
    const sockets = source.gemSockets;
    if (sockets != null && (!Array.isArray(sockets) || !sockets.every(socket => socket === 'W'))) {
      throw new OfficialCharacter10Error(active.name + '의 gemSockets 배열을 확인해 주세요.');
    }
    if (!gem) {
      const reason = `스킬 '${active.name}'의 레벨이 없어 해당 스킬과 연결 젬을 제외했습니다.`;
      limitations.push(reason);
      inputLosses.push({ groupId, gemId: active.id, reason, scope: 'skills' });
      missingLevels++;
      continue;
    }
    const supportIds: string[] = [];
    const supportLevels: number[] = [];
    const supportQualities: number[] = [];
    const supportCorruptLevels: number[] = [];
    const linkedActiveIndices: number[] = [];
    for (const supportSource of sourceSupports.slice(0, 5)) {
      const linkedActive = preferredNamedGem(supportSource, bundle.gems.activeSkills, guideByItem, primaryEffects);
      const support = linkedActive ?? preferredNamedGem(supportSource, bundle.gems.supportGems, guideByItem, primaryEffects);
      if (!support) {
        const gemId = metadataId(supportSource) || gemName(supportSource) || undefined;
        const reason = `'${active.name}'의 연결 젬 '${gemName(supportSource) || '이름 없음'}'을 하나로 식별하지 못해 제외했습니다.`;
        limitations.push(reason);
        inputLosses.push({ groupId, ...(gemId ? { gemId } : {}), reason, scope: 'skills' });
        supportIds.push('');
        supportLevels.push(20);
        supportQualities.push(0);
        supportCorruptLevels.push(0);
        continue;
      }
      const supportGem = readGemProperties(supportSource, `연결 젬 '${support.name}'`, warnings);
      if (!supportGem) {
        const reason = `'${active.name}'에 연결된 젬 '${support.name}'의 레벨이 없어 이 젬을 제외했습니다.`;
        limitations.push(reason);
        inputLosses.push({ groupId, gemId: support.id, reason, scope: 'skills' });
        missingLevels++;
        continue;
      }
      if (linkedActive) linkedActiveIndices.push(supportIds.length);
      supportIds.push(support.id);
      supportLevels.push(supportGem.level);
      supportQualities.push(supportGem.quality);
      supportCorruptLevels.push(supportGem.corruption);
    }
    const typedSockets = Array.isArray(source.sockets) ? source.sockets.filter(slot => isRecord(slot) && slot.type === 'gem').length : 0;
    const supportSlots = Math.max(sourceSupports.length, sockets?.length ?? typedSockets);
    if (supportSlots > 5) {
      const reason = `${active.name}의 여섯 번째 이후 연결 소켓은 앱의 6링크 한도를 넘어 제외했습니다.`;
      limitations.push(reason);
      inputLosses.push({ groupId, reason, scope: 'skills' });
    }
    const weaponSet = Number(source.weaponSet ?? source.weapon_set);
    const ownedSet = weaponSet === 1 || weaponSet === 2 || weaponSet === 3 ? weaponSet : undefined;
    skills.push({
      id: `official-release-skill-${index + 1}`,
      nameKo: active.nameKo,
      activeSkillId: active.id,
      gemLevel: gem.level,
      quality: gem.quality,
      ...(gem.corruption ? { corruptLevel: gem.corruption } : {}),
      linkSockets: Math.max(2, Math.min(6, supportSlots + 1)) as SkillLinkSetup['linkSockets'],
      supportIds,
      ...(linkedActiveIndices.length > 0 ? { linkedActiveIndices } : {}),
      ...(supportLevels.length > 0 ? { supportLevels } : {}),
      ...(supportQualities.some((value) => value !== 0) ? { supportQualities } : {}),
      ...(supportCorruptLevels.some((value) => value !== 0) ? { supportCorruptLevels } : {}),
      enabled: true,
      groupName: '공식 캐릭터',
      ...(ownedSet ? { weaponSet: ownedSet } : {}),
    });
  }
  if (skills.length === 0) {
    if (missingLevels) throw new OfficialCharacter10Error('레벨을 확인할 수 있는 활성 스킬이 없습니다.');
    throw new OfficialCharacter10Error('1.0 젬 카탈로그에 매핑할 수 있는 활성 스킬이 없습니다. 원본 skills 항목을 확인해 주세요.');
  }
  return { skills, missingLevels, inputLosses };
}

function itemClass(baseType: string, item: JsonRecord, bundle: LoadedPob2Bundle): string {
  return text(item.itemClass) || bundle.gems.releaseWeaponClasses?.[baseType.toLowerCase()] || '';
}

function modDescription(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  return isRecord(value) ? text(value.description) || text(value.text) : '';
}

function propertyLine(value: unknown): string {
  if (!isRecord(value)) return '';
  const name = propertyLabel(value.name);
  if (!name || !Array.isArray(value.values)) return '';
  const parts = value.values
    .filter(Array.isArray)
    .map((entry) => String(entry[0] ?? '').trim())
    .filter(Boolean);
  return parts.length > 0 ? `${name}: ${parts.join(', ')}` : '';
}

function rarity(item: JsonRecord): string {
  for (const field of [item.rarity, item.frameTypeId]) {
    const value = text(field).toUpperCase();
    if (['NORMAL', 'MAGIC', 'RARE', 'UNIQUE'].includes(value)) return value;
  }
  const frameType = item.frameType;
  if (frameType === 0) return 'NORMAL';
  if (frameType === 1) return 'MAGIC';
  if (frameType === 3) return 'UNIQUE';
  return 'RARE';
}

function socketableIds(item: JsonRecord, bundle: LoadedPob2Bundle, limitations: string[]): string[] {
  const source = recordArray(item.socketedItems, `character.equipment.${text(item.inventoryId) || 'unknown'}.socketedItems`, 12);
  const byId = new Map(bundle.socketables.socketables.map((entry) => [entry.id, entry]));
  const byName = new Map(bundle.socketables.socketables.flatMap((entry) => [[entry.name.toLowerCase(), entry], [entry.nameKo.toLowerCase(), entry]] as const));
  const ids: string[] = [];
  for (const socketed of source) {
    const id = metadataId(socketed) || text(socketed.id);
    const resolved = byId.get(id) ?? byName.get(gemName(socketed).toLowerCase());
    if (resolved) ids.push(resolved.id);
    else limitations.push(`장비 소켓 '${gemName(socketed) || id || '이름 없음'}'을 1.0 소켓 카탈로그에 매핑하지 못했습니다.`);
  }
  return ids;
}

function extractItemModSections(item: JsonRecord): { implicits: string[]; explicits: string[] } {
  const grantedSkillLines = Array.isArray(item.grantedSkills) ? item.grantedSkills.map(propertyLine).filter(Boolean) : [];
  const rawImplicits = Array.isArray(item.implicitMods) ? item.implicitMods.map(modDescription).filter(Boolean) : [];
  const implicits = [...grantedSkillLines, ...rawImplicits];
  const fractured = Array.isArray(item.fracturedMods)
    ? item.fracturedMods
        .map(modDescription)
        .filter(Boolean)
        .map((line) => (/^\{[^}]*fractured/i.test(line) || /\((?:fractured|분열)\)\s*$/i.test(line) ? line : `{fractured}${line}`))
    : [];
  const explicits = [
    ...fractured,
    ...(['explicitMods', 'craftedMods', 'enchantMods'] as const)
      .flatMap((field) => (Array.isArray(item[field]) ? (item[field] as unknown[]).map(modDescription) : []))
      .filter(Boolean),
  ];

  const existingGrants = new Set<string>();
  for (const line of implicits) {
    const clean = line.replace(/\s*\((?:implicit|enchant)\)\s*$/i, '').trim();
    const m =
      clean.match(/^grants\s+skill\s*:\s*(?:level\s+\d+(?:\.\d+)?\s+)?(.+)$/i) ||
      clean.match(/^스킬\s*부여\s*:\s*(?:(?:레벨\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*레벨)\s+)?(.+)$/);
    if (!m) continue;
    const matched = findBloodforgedTriggerBySkillName(m[1]);
    existingGrants.add((matched?.grantedSkillNameEn ?? m[1]).trim().toLowerCase());
  }
  const ilvl = typeof item.ilvl === 'number' && Number.isInteger(item.ilvl) ? item.ilvl : undefined;
  const defaultLevel = defaultGrantedSkillLevelForItemLevel(ilvl);
  for (const line of explicits) {
    const trig = findBloodforgedTriggerByModLine(line);
    if (!trig) continue;
    const key = trig.grantedSkillNameEn.toLowerCase();
    if (!existingGrants.has(key)) {
      existingGrants.add(key);
      implicits.push(`Grants Skill: Level ${defaultLevel} ${trig.grantedSkillNameEn}`);
    }
  }
  return { implicits, explicits };
}

function importedGearSlot(slotId: GearSlotId, item: JsonRecord, bundle: LoadedPob2Bundle, limitations: string[]): EquippedGearSlot {
  const baseType = text(item.baseType) || text(item.typeLine);
  const name = text(item.name) || text(item.typeLine) || baseType;
  const properties = Array.isArray(item.properties) ? item.properties.map(propertyLine).filter(Boolean) : [];
  const { implicits, explicits } = extractItemModSections(item);
  const sockets = recordArray(item.sockets, `character.equipment.${text(item.inventoryId) || 'unknown'}.sockets`, 12).length;
  const mappedSocketableIds = socketableIds(item, bundle, limitations);
  const runeModCount = Array.isArray(item.runeMods) ? item.runeMods.map(modDescription).filter(Boolean).length : 0;
  if (mappedSocketableIds.length > sockets) {
    limitations.push(`장비 '${name}'의 소켓 아이템 ${mappedSocketableIds.length}개 중 실제 소켓 수 ${sockets}개만 보존했습니다.`);
  }
  if (runeModCount > 0) {
    limitations.push(mappedSocketableIds.length > 0
      ? `장비 '${name}'의 runeMods ${runeModCount}줄은 매핑된 소켓 아이템 효과와 중복 적용하지 않았습니다.`
      : `장비 '${name}'의 runeMods ${runeModCount}줄은 대응하는 소켓 아이템 증거가 없어 적용하지 않았습니다.`);
  }
  if (Array.isArray(item.requirements) && item.requirements.length > 0) {
    limitations.push(`장비 '${name}'의 요구 능력치는 현재 장비 상태 모델에 저장하지 않습니다.`);
  }
  const itemRarity = rarity(item);
  const equipmentClass = itemClass(baseType, item, bundle);
  const lines = [
    ...(equipmentClass ? [`Item Class: ${equipmentClass}`] : []),
    `Rarity: ${itemRarity}`,
    name,
    ...(itemRarity !== 'NORMAL' && itemRarity !== 'MAGIC' && name !== baseType ? [baseType] : []),
    '--------',
    `Item Level: ${Number.isInteger(item.ilvl) ? item.ilvl : 1}`,
    ...properties,
    ...(sockets > 0 ? [`Sockets: ${'S '.repeat(sockets).trim()}`] : []),
    '--------',
    `Implicits: ${implicits.length}`,
    ...implicits,
    ...explicits,
    ...(item.corrupted === true ? ['Corrupted'] : []),
  ];
  const parsed = gearSlotFromPobItemText(slotId, lines.join('\n'), undefined, {
    releaseWeaponClasses: bundle.gems.releaseWeaponClasses,
  });
  // The API supplies an undecorated base even when the one-line magic name contains affixes.
  if (baseType) parsed.baseType = baseType;
  parsed.maxSockets = sockets;
  parsed.socketedIds = mappedSocketableIds.slice(0, sockets);
  return parsed;
}

type InventoryTarget = { slotId: GearSlotId; weaponSet: 1 | 2 | 3 };

function inventoryTarget(raw: string): InventoryTarget | null {
  const key = raw.replace(/[\s_-]/gu, '').toLowerCase();
  const direct: Record<string, InventoryTarget> = {
    weapon: { slotId: 'weapon', weaponSet: 1 }, weapon1: { slotId: 'weapon', weaponSet: 1 },
    offhand: { slotId: 'offhand', weaponSet: 1 }, offhand1: { slotId: 'offhand', weaponSet: 1 },
    shield: { slotId: 'offhand', weaponSet: 1 }, quiver: { slotId: 'offhand', weaponSet: 1 },
    weapon2: { slotId: 'weapon', weaponSet: 2 }, offhand2: { slotId: 'offhand', weaponSet: 2 },
    weapon3: { slotId: 'weapon', weaponSet: 3 }, offhand3: { slotId: 'offhand', weaponSet: 3 },
    helm: { slotId: 'helmet', weaponSet: 1 }, helmet: { slotId: 'helmet', weaponSet: 1 },
    bodyarmour: { slotId: 'body_armour', weaponSet: 1 }, gloves: { slotId: 'gloves', weaponSet: 1 },
    boots: { slotId: 'boots', weaponSet: 1 }, amulet: { slotId: 'amulet', weaponSet: 1 },
    ring: { slotId: 'ring_1', weaponSet: 1 }, ring1: { slotId: 'ring_1', weaponSet: 1 },
    ring2: { slotId: 'ring_2', weaponSet: 1 }, belt: { slotId: 'belt', weaponSet: 1 },
  };
  return Object.hasOwn(direct, key) ? direct[key] : null;
}

function rawItemBlockText(item: JsonRecord): string {
  const baseType = text(item.baseType) || text(item.typeLine);
  const name = text(item.name) || text(item.typeLine) || baseType;
  const itemRarity = rarity(item);
  const properties = Array.isArray(item.properties) ? item.properties.map(propertyLine).filter(Boolean) : [];
  const { implicits, explicits } = extractItemModSections(item);
  return [
    `Rarity: ${itemRarity}`,
    name,
    ...(itemRarity !== 'NORMAL' && itemRarity !== 'MAGIC' && baseType && name !== baseType ? [baseType] : []),
    ...(Number.isInteger(item.ilvl) ? [`Item Level: ${item.ilvl}`] : []),
    ...properties,
    `Implicits: ${implicits.length}`,
    ...implicits,
    ...explicits,
    ...(item.corrupted === true ? ['Corrupted'] : []),
  ].join('\n');
}

function readGear(character: JsonRecord, bundle: LoadedPob2Bundle, limitations: string[]) {
  const gear = Object.fromEntries(GEAR_SLOTS.map((slotId) => [slotId, emptyGearSlot(slotId, [])])) as Record<GearSlotId, EquippedGearSlot>;
  let weaponSet2: Pob2BuildState['weaponSet2'];
  let weaponSet3: Pob2BuildState['weaponSet3'];
  const flasks: Pob2FlaskSlot[] = [];
  const charms: Pob2CharmSlot[] = [];
  const extraStash: Pob2StashedItem[] = [];
  const used = new Set<string>();
  for (const item of character.equipment as JsonRecord[]) {
    const inventoryId = text(item.inventoryId);
    const invKey = inventoryId.replace(/[\s_-]/gu, '').toLowerCase();
    const baseType = text(item.baseType) || text(item.typeLine);
    const itemName = text(item.name) || text(item.typeLine) || baseType;
    const mods = ['implicitMods', 'explicitMods', 'craftedMods', 'fracturedMods', 'enchantMods']
      .flatMap((field) => Array.isArray(item[field]) ? (item[field] as unknown[]).map(modDescription) : [])
      .filter(Boolean);

    if (/^(?:life|mana)?flask\d*$/i.test(invKey)) {
      const kind: 'life' | 'mana' = /mana/i.test(`${invKey} ${baseType} ${itemName}`) ? 'mana' : 'life';
      flasks.push({
        id: `flask-${flasks.length + 1}`,
        kind,
        nameKo: itemName || (kind === 'mana' ? '마나 플라스크' : '생명력 플라스크'),
        baseType: baseType || itemName,
        enabled: true,
        recoveryAmount: 0,
        chargesMax: 0,
        modLines: mods,
        rawText: rawItemBlockText(item),
      });
      continue;
    }

    if (/^charm\d*$/i.test(invKey)) {
      charms.push({
        id: `charm-${charms.length + 1}`,
        nameKo: itemName || '호신부',
        baseType: baseType || itemName,
        enabled: true,
        triggerKo: mods[0] ?? '가져온 호신부',
        modLines: mods,
        rawText: rawItemBlockText(item),
      });
      continue;
    }

    if (/^(?:ring3|arm1|arm2|leg1|leg2|prosperoscoin\d*)$/i.test(invKey)) {
      const fallbackSlot: GearSlotId = invKey === 'ring3' ? 'ring_2' : invKey.startsWith('arm') ? 'gloves' : invKey.startsWith('leg') ? 'boots' : 'amulet';
      const parsedExtra = importedGearSlot(fallbackSlot, item, bundle, limitations);
      extraStash.push({
        id: `ext-${invKey}-${extraStash.length + 1}`,
        slotId: fallbackSlot,
        item: parsedExtra,
        sourceKo: `공식 캐릭터 확장 슬롯 (${inventoryId})`,
        savedAt: Date.now(),
      });
      limitations.push(`확장 슬롯 '${inventoryId}'('${itemName}')은 장비 보관함(itemStash)에 원문 그대로 보존했습니다.`);
      continue;
    }

    const target = inventoryTarget(inventoryId);
    if (!target) {
      limitations.push(`장비 '${text(item.typeLine) || text(item.name) || '이름 없음'}'의 inventoryId '${inventoryId || '없음'}'은 지원하지 않아 제외했습니다.`);
      continue;
    }
    const key = `${target.weaponSet}:${target.slotId}`;
    if (used.has(key)) {
      limitations.push(`inventoryId '${inventoryId}'가 중복되어 첫 번째 장비만 보존했습니다.`);
      continue;
    }
    used.add(key);
    const parsed = importedGearSlot(target.slotId, item, bundle, limitations);
    if (target.weaponSet === 1) gear[target.slotId] = parsed;
    else if (target.weaponSet === 2) {
      weaponSet2 ??= { weapon: emptyGearSlot('weapon', []), offhand: emptyGearSlot('offhand', []) };
      weaponSet2[target.slotId as 'weapon' | 'offhand'] = parsed;
    } else {
      weaponSet3 ??= { weapon: emptyGearSlot('weapon', []), offhand: emptyGearSlot('offhand', []) };
      weaponSet3[target.slotId as 'weapon' | 'offhand'] = parsed;
    }
  }
  return { gear, weaponSet2, weaponSet3, flasks, charms, extraStash };
}

function importQuestStats(passives: JsonRecord, limitations: string[]): Pob2BuildConfig {
  const quest = { spirit: 0, life: 0, fireResPct: 0, coldResPct: 0, lightningResPct: 0 };
  let unmapped = 0;
  for (const raw of passives.quest_stats as string[]) {
    const line = raw.replace(/\[([^|\]]+)\|([^\]]+)\]/gu, '$2').trim();
    const match = line.match(/^\+(\d+) to (Fire Resistance|Cold Resistance|Lightning Resistance|Maximum Life|Spirit)$/iu);
    if (!match) {
      unmapped += 1;
      continue;
    }
    const value = Number(match[1]);
    const label = match[2].toLowerCase();
    if (label === 'fire resistance') quest.fireResPct += value;
    else if (label === 'cold resistance') quest.coldResPct += value;
    else if (label === 'lightning resistance') quest.lightningResPct += value;
    else if (label === 'maximum life') quest.life += value;
    else quest.spirit += value;
  }
  if (quest.spirit > CONFIG_LIMITS.questSpirit[1] || quest.life > CONFIG_LIMITS.questLife[1] ||
    quest.fireResPct > CONFIG_LIMITS.questResPct[1] || quest.coldResPct > CONFIG_LIMITS.questResPct[1] ||
    quest.lightningResPct > CONFIG_LIMITS.questResPct[1]) {
    throw new OfficialCharacter10Error('character.passives.quest_stats 합계가 앱의 검증 범위를 벗어납니다.');
  }
  if (unmapped > 0) limitations.push(`quest_stats ${unmapped}개는 현재 퀘스트 보상 모델에 정확히 매핑되지 않아 적용하지 않았습니다.`);
  return {
    resistPenaltyActs: null,
    quest,
    conditions: null,
    customModLines: [],
    enemyDamageTakenIncPct: 0,
    enemyHitDamage: 3500,
  };
}

function importPassiveAncillary(
  passives: JsonRecord,
  bundle: LoadedPob2Bundle,
  limitations: string[],
): Record<string, 'str' | 'dex' | 'int'> {
  const choices: Record<string, 'str' | 'dex' | 'int'> = {};
  let unmappedOverrides = 0;
  const choiceByName: Record<string, 'str' | 'dex' | 'int'> = {
    strength: 'str', dexterity: 'dex', intelligence: 'int',
  };
  for (const [nodeId, raw] of Object.entries(passives.skill_overrides as JsonRecord)) {
    const node = bundle.tree.nodes[nodeId];
    const label = isRecord(raw) ? text(raw.name).toLowerCase() : '';
    const choice = Object.hasOwn(choiceByName, label) ? choiceByName[label] : undefined;
    if (node?.stats?.includes('+5 to any Attribute') && choice) choices[nodeId] = choice;
    else unmappedOverrides += 1;
  }
  if (unmappedOverrides > 0) {
    limitations.push(`skill_overrides ${unmappedOverrides}개는 1.0 속성 선택 노드에 정확히 매핑되지 않아 적용하지 않았습니다.`);
  }
  const masteryCount = Object.keys(passives.mastery_effects as JsonRecord).length;
  if (masteryCount > 0) limitations.push(`mastery_effects ${masteryCount}개는 1.0 트리 모델에 대응 필드가 없어 적용하지 않았습니다.`);
  const jewelDataCount = Object.keys(passives.jewel_data as JsonRecord).length;
  if (jewelDataCount > 0) limitations.push(`jewel_data ${jewelDataCount}개는 동적 주얼 하위 트리를 안전하게 복원할 수 없어 적용하지 않았습니다.`);
  return choices;
}

export function importOfficialCharacter10(
  character: JsonRecord,
  bundle: LoadedPob2Bundle,
  inheritedLimitations: string[],
  missingPassives: boolean,
): OfficialCharacter10Result {
  const name = character.name as string;
  const className = character.class as string;
  const level = character.level as number;
  const resolvedClass = resolveClass(className, bundle);
  if (!resolvedClass) throw new OfficialCharacter10Error(`1.0 트리에서 클래스 또는 전직 '${className}'을 찾지 못했습니다.`);
  const warnings: string[] = [];
  const limitations = [...inheritedLimitations];
  const { skills, missingLevels, inputLosses } = readSkills(character, bundle, warnings, limitations);
  const { gear, weaponSet2, weaponSet3, flasks, charms, extraStash } = readGear(character, bundle, limitations);

  const passives = character.passives as JsonRecord;
  const config = importQuestStats(passives, limitations);
  const attributeNodeChoices = importPassiveAncillary(passives, bundle, limitations);
  const specialisations = passives.specialisations as JsonRecord;
  const sets = {
    set1: ((specialisations.set1 as number[] | undefined) ?? []).map(String),
    set2: ((specialisations.set2 as number[] | undefined) ?? []).map(String),
    set3: ((specialisations.set3 as number[] | undefined) ?? []).map(String),
  };
  const owners = new Map<string, number[]>();
  for (const [set, ids] of [[1, sets.set1], [2, sets.set2], [3, sets.set3]] as const) {
    for (const id of ids) owners.set(id, [...(owners.get(id) ?? []), set]);
  }
  const duplicateNodeIds = [...owners].filter(([, nodeOwners]) => nodeOwners.length > 1).map(([id]) => id);
  const specialised = new Set([...sets.set1, ...sets.set2, ...sets.set3]);
  const allocatedNodeIds = (passives.hashes as number[]).map(String).filter((id) => !specialised.has(id));
  const unknownNodeIds = [...new Set([...allocatedNodeIds, ...specialised].filter((id) => !bundle.tree.nodes[id]))];
  if (unknownNodeIds.length > 0) limitations.push(`현재 트리에 없는 패시브 ${unknownNodeIds.length}개의 원본 ID를 보존했습니다.`);
  if (duplicateNodeIds.length > 0) limitations.push(`여러 무기 세트에 중복된 패시브 ${duplicateNodeIds.length}개의 원본 소속을 보존했으며 검산할 수 없습니다.`);
  const importedJewels = character.jewels as JsonRecord[];
  const jewelItems: Record<string, string> = {};
  const timelessOverrides: Record<string, Pob2TimelessSocketOverride> = {};
  if (importedJewels.length > 0) {
    const allocatedSockets = allocatedNodeIds.filter((id) => bundle.tree.nodes[id]?.kind === 'jewel');
    importedJewels.forEach((jw, idx) => {
      const rawBlock = rawItemBlockText(jw);
      const sockId = allocatedSockets[idx] ?? `imported-jewel-${idx + 1}`;
      jewelItems[sockId] = rawBlock;
      if (/^\d+$/.test(sockId)) {
        const parsedTimeless = parseTimelessJewelText(rawBlock);
        if (parsedTimeless) {
          timelessOverrides[sockId] = {
            family: parsedTimeless.family,
            seed: parsedTimeless.seed,
            leader: parsedTimeless.leader,
            ...(parsedTimeless.desecratedIds.length > 0
              ? { desecrated: parsedTimeless.desecratedIds }
              : {}),
            conqueredNotables: {},
          };
        }
      }
    });
    if (allocatedSockets.length < importedJewels.length) {
      limitations.push(`공식 jewels ${importedJewels.length}개 중 배정된 소켓 ${allocatedSockets.length}개에 매핑하고 나머지는 원문(jewelItems)으로 보존했습니다.`);
    }
  }
  limitations.push(`공식 응답에 적 설정이 없어 적 레벨은 ${level}, 저항은 0%로 초기화했습니다.`);
  limitations.push('공식 응답에 계산 추정 토글이 없어 두 실험 옵션을 비활성 상태로 초기화했습니다.');
  limitations.push('1.0 직접 가져오기는 원본 필드 보존 범위만 검증하며 전체 DPS를 검증한 것으로 표시하지 않습니다.');

  const missingPassiveReason = '원본에 passives가 없어 패시브 배분과 퀘스트 보상을 확인할 수 없습니다.';
  if (missingPassives) limitations.push(missingPassiveReason);
  const buildBlockedReasons = unique([
    ...(missingPassives ? [missingPassiveReason] : []),
    ...(missingLevels ? [`원본에 레벨이 없는 젬 ${missingLevels}개를 제외해 전체 빌드를 검산할 수 없습니다.`] : []),
    ...(inputLosses.length > 0 ? [`원본 스킬 입력 ${inputLosses.length}개를 온전히 보존하지 못했습니다.`] : []),
  ]);
  const verificationBlockedReasons = [
    ...buildBlockedReasons,
    ...(unknownNodeIds.length > 0 ? [`현재 트리에 없는 패시브 ID가 ${unknownNodeIds.length}개 있습니다.`] : []),
    ...(duplicateNodeIds.length > 0 ? [`여러 무기 세트에 중복된 패시브 ID가 ${duplicateNodeIds.length}개 있습니다.`] : []),
  ];
  const diagnostics: Pob2FormatDiagnostics | undefined = verificationBlockedReasons.length > 0 || inputLosses.length > 0
    ? {
        source: 'official_character',
        ...(unknownNodeIds.length > 0 ? { unknownNodeIds } : {}),
        ...(duplicateNodeIds.length > 0 ? { duplicateNodeIds } : {}),
        ...(inputLosses.length > 0 ? { inputLosses } : {}),
        buildBlockedReasons,
        verificationBlockedReasons,
      }
    : undefined;
  const hasWeaponSets = sets.set1.length > 0 || sets.set2.length > 0 || sets.set3.length > 0;
  return {
    state: {
      buildName: name,
      classId: resolvedClass.classId,
      ascendancyId: resolvedClass.ascendancyId,
      level,
      rule10ZeroTreeCrit: false,
      rule10AllowDupSupports: false,
      allocatedNodeIds,
      socketedJewels: {},
      gear,
      skills,
      activeSkillSetupId: skills[0].id,
      enemyResPct: 0,
      enemyLevel: level,
      config,
      patchMode: '1.0',
      treeVersion: bundle.tree.version,
      ...(Object.keys(attributeNodeChoices).length > 0 ? { attributeNodeChoices } : {}),
      ...(Object.keys(jewelItems).length > 0 ? { jewelItems } : {}),
      ...(Object.keys(timelessOverrides).length > 0 ? { timelessOverrides } : {}),
      ...(flasks.length > 0 ? { flasks } : {}),
      ...(charms.length > 0 ? { charms } : {}),
      ...(extraStash.length > 0 ? { itemStash: extraStash } : {}),
      ...(weaponSet2 ? { weaponSet2 } : {}),
      ...(weaponSet3 ? { weaponSet3 } : {}),
      ...(hasWeaponSets ? { weaponSetNodes: sets } : {}),
      ...(diagnostics ? { formatDiagnostics: diagnostics } : {}),
    },
    warnings: unique(warnings),
    limitations: unique(limitations),
  };
}
