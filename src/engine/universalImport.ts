import type {
  OfficialBuildGuide,
  OfficialBuildInventorySlot,
  OfficialBuildPassive,
  OfficialBuildSkill,
  OfficialBuildSupport,
} from '../data/buildData';
import { createAppStartupPob2State } from '../data/pob2Defaults';
import { POE2_UNIQUE_ITEMS, equipUniqueToSlot } from '../data/poe2ItemCatalog';
import { parseOfficialBuildJson } from './buildCalcEngine';
import { guideEffectsByItem } from './guideGemIdentity';
import { resolveLaunchClassTree } from './launchTreeClassOverrides';
import { emptyGearSlot } from './pobItemText';
import { normalizePobbInRawUrl, parsePublicShareUrl } from '../services/buildUrlImport';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { GearSlotId, Pob2BuildState, SkillLinkSetup } from '../types/pob2';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';

export interface GuideUrlHints {
  isSupportedGuideUrl: boolean;
  hostLabel: string;
  normalizedUrl: string;
  weaponSet?: 1 | 2 | 3;
  variantId?: string;
  slugTitle?: string;
}

export type ClassifiedInputKind =
  | 'external_guide_url'
  | 'pobb_or_share_url'
  | 'official_build'
  | 'official_character_json'
  | 'pob2_code_or_xml'
  | 'loot_filter'
  | 'item_text'
  | 'guide_text'
  | 'unknown';

export interface ClassifiedInput {
  kind: ClassifiedInputKind;
  labelKo: string;
  hints?: GuideUrlHints;
}

const LOCALE_SEG_RE = /^[a-z]{2}(?:-[a-z]{2})?$/;

function titleFromSlug(slug: string): string {
  return slug
    .replace(/\.[^.]+$/, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => (word.length <= 2 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
    .join(' ');
}

/**
 * Extracts site identity, Mobalytics/Maxroll variant ID, weapon set, and slug title
 * from any pasted external PoE 2 build URL (including localized `/ko/poe-2/...` URLs).
 */
export function extractGuideUrlHints(rawInput: string): GuideUrlHints | null {
  const trimmed = rawInput.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > 2048) return null;

  let candidate = trimmed;
  if (/^(?:www\.)?(?:mobalytics\.gg|maxroll\.gg|poe\.ninja|poe2\.ninja|poe2db\.tw)\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  if (!/^https:\/\//i.test(candidate)) return null;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  let hostLabel = '';
  let allowed = false;
  if (host === 'mobalytics.gg') {
    hostLabel = 'Mobalytics';
    allowed =
      (segments[0] === 'poe-2' && segments.length >= 2) ||
      (segments.length >= 3 && LOCALE_SEG_RE.test(segments[0]) && segments[1] === 'poe-2');
  } else if (host === 'maxroll.gg') {
    hostLabel = 'Maxroll';
    allowed =
      (segments[0] === 'poe2' && segments.length >= 2) ||
      (segments.length >= 3 && LOCALE_SEG_RE.test(segments[0]) && segments[1] === 'poe2');
  } else if (host === 'poe.ninja') {
    hostLabel = 'poe.ninja';
    allowed = segments[0] === 'poe2' && segments.length >= 2;
  } else if (host === 'poe2.ninja') {
    hostLabel = 'poe2.ninja';
    allowed = (segments[0] === 'builds' || segments[0] === 'pob') && segments.length >= 2;
  } else if (host === 'poe2db.tw') {
    hostLabel = 'PoE2DB';
    allowed = segments.length >= 2 && (LOCALE_SEG_RE.test(segments[0]) || segments[0] === 'builds');
  }

  if (!allowed) return null;

  let weaponSet: 1 | 2 | 3 | undefined;
  const wsParam = parsed.searchParams.get('weaponSet') ?? parsed.searchParams.get('weapon_set');
  if (wsParam) {
    if (/^(?:set)?1$/i.test(wsParam)) weaponSet = 1;
    else if (/^(?:set)?2$/i.test(wsParam)) weaponSet = 2;
    else if (/^(?:set)?3$/i.test(wsParam)) weaponSet = 3;
  }

  let variantId: string | undefined;
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key === 'variant' || key === 'activeVariantId') {
      if (value.trim()) variantId = value.trim();
    } else if (/^ws-/i.test(key) && /activeVariantId/i.test(value)) {
      // Mobalytics format: activeVariantId,default-variant (URL-encoded as activeVariantId%2Cdefault-variant)
      const parts = value.split(',');
      const idx = parts.findIndex((p) => p.toLowerCase() === 'activevariantid');
      const candidateVariant = idx >= 0 ? parts[idx + 1] : parts[1];
      if (candidateVariant?.trim()) variantId = candidateVariant.trim();
    }
  }

  const lastSeg = segments[segments.length - 1];
  const slugTitle = lastSeg && !/^(?:builds|build-guides|poe-2|poe2)$/i.test(lastSeg) ? titleFromSlug(lastSeg) : undefined;
  const normalizedUrl = `${parsed.origin}${parsed.pathname}`;

  return {
    isSupportedGuideUrl: true,
    hostLabel,
    normalizedUrl,
    ...(weaponSet ? { weaponSet } : {}),
    ...(variantId ? { variantId } : {}),
    ...(slugTitle ? { slugTitle } : {}),
  };
}

/**
 * Classifies any dropped file or pasted text/URL so non-technical players
 * never have to pick between .build, XML, WLP2, JSON, pobb.in, Mobalytics, or .filter.
 */
export function classifyDroppedOrPastedInput(input: { text: string; fileName?: string }): ClassifiedInput {
  const trimmed = input.text.trim();
  const ext = (input.fileName ?? '').toLowerCase().split('.').pop() ?? '';

  if (ext === 'filter') {
    return { kind: 'loot_filter', labelKo: '아이템 필터 (.filter)' };
  }
  if (ext === 'build') {
    return { kind: 'official_build', labelKo: '공식/외부 .build 파일' };
  }
  if (ext === 'wlp2' || ext === 'xml') {
    return { kind: 'pob2_code_or_xml', labelKo: ext === 'xml' ? 'PoB2 XML 빌드 파일' : '수첩 빌드 파일 (.wlp2)' };
  }

  if (!trimmed) return { kind: 'unknown', labelKo: '알 수 없는 입력' };

  const guideHints = extractGuideUrlHints(trimmed);
  if (guideHints) {
    return { kind: 'external_guide_url', labelKo: `${guideHints.hostLabel} 빌드 링크`, hints: guideHints };
  }

  if (normalizePobbInRawUrl(trimmed) || parsePublicShareUrl(trimmed)) {
    return { kind: 'pobb_or_share_url', labelKo: 'pobb.in · 공유 링크' };
  }

  if (/^WLP2:/i.test(trimmed) || /^<\?xml|^<PathOfBuilding/i.test(trimmed)) {
    return { kind: 'pob2_code_or_xml', labelKo: trimmed.startsWith('<') ? 'PoB2 XML 코드' : '빌드 공유 코드' };
  }

  if (/^\{/.test(trimmed)) {
    try {
      const parsed = JSON.parse(trimmed.replace(/^\uFEFF/, '')) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        if ('character' in parsed && parsed.character && typeof parsed.character === 'object') {
          return { kind: 'official_character_json', labelKo: '공식 캐릭터 JSON' };
        }
        if (
          'passives' in parsed ||
          'skills' in parsed ||
          'level_intervals' in parsed ||
          'inventory_slots' in parsed ||
          'ascendancy' in parsed
        ) {
          return { kind: 'official_build', labelKo: '.build 빌드 JSON' };
        }
      }
    } catch {
      // Fall through to other classifiers.
    }
  }

  if (
    /(?:^|\n)\s*(?:Item Class:|아이템 종류:|Rarity:|희귀도:)/i.test(trimmed) &&
    trimmed.includes('\n') &&
    trimmed.length < 12000
  ) {
    return { kind: 'item_text', labelKo: '인게임 복사 아이템' };
  }

  if (
    /(?:^|\n)\s*(?:Show|Hide)\s*(?:\n|$)/.test(trimmed) &&
    /(?:Class|BaseType|Rarity|ItemLevel)\b/.test(trimmed)
  ) {
    return { kind: 'loot_filter', labelKo: '아이템 필터 텍스트' };
  }

  // PoB2 base64-encoded zlib code (typically starts with eJz / eJx and is a single long token).
  if (/^[A-Za-z0-9+/_-]{48,}={0,2}$/.test(trimmed)) {
    return { kind: 'pob2_code_or_xml', labelKo: 'PoB2 공유 코드' };
  }

  if (trimmed.length >= 40 && (trimmed.includes('\n') || /<html|<body|<article|__NEXT_DATA__/i.test(trimmed))) {
    return { kind: 'guide_text', labelKo: '해외 빌드 가이드 본문' };
  }

  return { kind: 'unknown', labelKo: '알 수 없는 형식' };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function coerceInterval(v: unknown): number | [number, number] | undefined {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 100) return Math.trunc(v);
  if (Array.isArray(v) && v.length === 2) {
    const a = Number(v[0]);
    const b = Number(v[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && a >= 1 && b >= a) {
      return [Math.max(1, Math.trunc(a)), Math.min(100, Math.trunc(b))];
    }
  }
  return undefined;
}

export interface TolerantBuildParseResult {
  guide: OfficialBuildGuide;
  warnings: string[];
}

/**
 * Tolerantly parses `.build` files exported by PoE 2 BuildPlanner or 3rd-party tools
 * (PoB2, Mobalytics, Maxroll, PoE2DB, etc.). Never discards the entire file over one
 * unrecognized field or extra metadata property.
 */
export function parseOfficialBuildJsonTolerant(
  raw: string,
  fallbackFileName?: string,
): TolerantBuildParseResult | null {
  const strict = parseOfficialBuildJson(raw);
  if (strict) return { guide: strict, warnings: [] };

  const cleaned = raw.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Retry after stripping simple trailing commas sometimes produced by manual/tool edits.
    try {
      parsed = JSON.parse(cleaned.replace(/,(\s*[}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
  if (!isRecord(parsed)) return null;

  const hasBuildShape =
    Array.isArray(parsed.passives) ||
    Array.isArray(parsed.skills) ||
    Array.isArray(parsed.inventory_slots) ||
    Array.isArray(parsed.level_intervals) ||
    typeof parsed.ascendancy === 'string' ||
    typeof parsed.class === 'string';
  if (!hasBuildShape) return null;

  const warnings: string[] = [];
  const rawName =
    (typeof parsed.name === 'string' && parsed.name.trim()) ||
    (typeof parsed.title === 'string' && parsed.title.trim()) ||
    (typeof parsed.buildName === 'string' && parsed.buildName.trim()) ||
    (fallbackFileName ? fallbackFileName.replace(/\.build$/i, '').trim() : '') ||
    '가져온 빌드';

  const passives: Array<string | OfficialBuildPassive> = [];
  let skippedPassives = 0;
  if (Array.isArray(parsed.passives)) {
    for (const entry of parsed.passives) {
      if (typeof entry === 'string' && entry.trim()) {
        passives.push(entry.trim());
      } else if (typeof entry === 'number' && Number.isFinite(entry)) {
        passives.push(String(Math.trunc(entry)));
      } else if (isRecord(entry)) {
        const idRaw = entry.id ?? entry.passive_id ?? entry.nodeId ?? entry.hash;
        const id =
          typeof idRaw === 'string' && idRaw.trim()
            ? idRaw.trim()
            : typeof idRaw === 'number' && Number.isFinite(idRaw)
              ? String(Math.trunc(idRaw))
              : null;
        if (!id) {
          skippedPassives++;
          continue;
        }
        const wsRaw = Number(entry.weapon_set ?? entry.weaponSet);
        const weapon_set = wsRaw === 0 || wsRaw === 1 || wsRaw === 2 || wsRaw === 3 ? (wsRaw as 0 | 1 | 2 | 3) : undefined;
        const level_interval = coerceInterval(entry.level_interval ?? entry.levelInterval);
        const additional_text =
          typeof entry.additional_text === 'string'
            ? entry.additional_text
            : typeof entry.note === 'string'
              ? entry.note
              : undefined;
        passives.push({
          id,
          ...(weapon_set === undefined ? {} : { weapon_set }),
          ...(level_interval === undefined ? {} : { level_interval }),
          ...(additional_text ? { additional_text } : {}),
        });
      } else {
        skippedPassives++;
      }
    }
  }
  if (skippedPassives > 0) warnings.push(`인식하지 못한 패시브 항목 ${skippedPassives}개는 건너뛰었습니다.`);

  const skills: Array<string | OfficialBuildSkill> = [];
  let skippedSkills = 0;
  if (Array.isArray(parsed.skills)) {
    for (const entry of parsed.skills) {
      if (typeof entry === 'string' && entry.trim()) {
        skills.push(entry.trim());
      } else if (isRecord(entry)) {
        const idRaw = entry.id ?? entry.gem_id ?? entry.skill_id ?? entry.name;
        const id = typeof idRaw === 'string' && idRaw.trim() ? idRaw.trim() : null;
        if (!id) {
          skippedSkills++;
          continue;
        }
        const rawSupports = Array.isArray(entry.support_skills)
          ? entry.support_skills
          : Array.isArray(entry.supports)
            ? entry.supports
            : [];
        const support_skills: Array<string | OfficialBuildSupport> = [];
        for (const sup of rawSupports) {
          if (typeof sup === 'string' && sup.trim()) {
            support_skills.push(sup.trim());
          } else if (isRecord(sup)) {
            const supId = sup.id ?? sup.gem_id ?? sup.name;
            if (typeof supId === 'string' && supId.trim()) {
              support_skills.push({
                id: supId.trim(),
                ...(typeof sup.additional_text === 'string' ? { additional_text: sup.additional_text } : {}),
              });
            }
          }
        }
        const level_interval = coerceInterval(entry.level_interval ?? entry.levelInterval);
        const additional_text = typeof entry.additional_text === 'string' ? entry.additional_text : undefined;
        skills.push({
          id,
          ...(level_interval === undefined ? {} : { level_interval }),
          ...(additional_text ? { additional_text } : {}),
          ...(support_skills.length > 0 ? { support_skills } : {}),
        });
      } else {
        skippedSkills++;
      }
    }
  }
  if (skippedSkills > 0) warnings.push(`인식하지 못한 스킬 항목 ${skippedSkills}개는 건너뛰었습니다.`);

  const inventorySlots: OfficialBuildInventorySlot[] = [];
  if (Array.isArray(parsed.inventory_slots)) {
    for (const entry of parsed.inventory_slots) {
      if (!isRecord(entry)) continue;
      const invId = entry.inventory_id ?? entry.slot;
      if (typeof invId !== 'string' || !invId.trim()) continue;
      const level_interval = coerceInterval(entry.level_interval ?? entry.levelInterval);
      inventorySlots.push({
        inventory_id: invId.trim(),
        ...(level_interval === undefined ? {} : { level_interval }),
        ...(typeof entry.unique_name === 'string' && entry.unique_name.trim()
          ? { unique_name: entry.unique_name.trim() }
          : {}),
        ...(typeof entry.additional_text === 'string' && entry.additional_text.trim()
          ? { additional_text: entry.additional_text.trim() }
          : {}),
      });
    }
  }

  const description = typeof parsed.description === 'string' ? parsed.description : undefined;
  const author = typeof parsed.author === 'string' ? parsed.author : undefined;
  const link = typeof parsed.link === 'string' ? parsed.link : undefined;
  const ascendancy = typeof parsed.ascendancy === 'string' ? parsed.ascendancy : '';
  const className = typeof parsed.class === 'string' ? parsed.class : '';

  const guide: OfficialBuildGuide = {
    name: rawName,
    sourceFormat: 'ggg-v1',
    ...(author ? { author } : {}),
    ...(link ? { link } : {}),
    ...(description ? { description } : {}),
    class: className,
    ascendancy,
    version: typeof parsed.version === 'string' ? parsed.version : '1',
    passives,
    skills,
    inventory_slots: inventorySlots,
    level_intervals: [
      {
        id: 'iv-imp-0',
        min_level: 1,
        max_level: 100,
        title: rawName,
        skills_note: description ?? '',
        weapon_note: inventorySlots
          .filter((s) => /Weapon|Offhand|Shield|Quiver/i.test(s.inventory_id))
          .map((s) => s.unique_name || s.additional_text || '')
          .filter(Boolean)
          .join('\n'),
        armour_note: inventorySlots
          .filter((s) => /Helm|Body|Gloves|Boots/i.test(s.inventory_id))
          .map((s) => s.unique_name || s.additional_text || '')
          .filter(Boolean)
          .join('\n'),
        ring_amulet_note: inventorySlots
          .filter((s) => /Ring|Amulet|Belt/i.test(s.inventory_id))
          .map((s) => s.unique_name || s.additional_text || '')
          .filter(Boolean)
          .join('\n'),
      },
    ],
  };

  return { guide, warnings };
}

const INVENTORY_TO_GEAR_SLOT: Record<string, GearSlotId> = {
  weapon1: 'weapon',
  weapon: 'weapon',
  mainhand: 'weapon',
  offhand1: 'offhand',
  offhand: 'offhand',
  shield1: 'offhand',
  quiver1: 'offhand',
  helm1: 'helmet',
  helmet: 'helmet',
  bodyarmour1: 'body_armour',
  bodyarmour: 'body_armour',
  gloves1: 'gloves',
  gloves: 'gloves',
  boots1: 'boots',
  boots: 'boots',
  amulet1: 'amulet',
  amulet: 'amulet',
  ring1: 'ring_1',
  ring2: 'ring_2',
  belt1: 'belt',
  belt: 'belt',
};

export interface OfficialBuildToStateResult {
  state: Pob2BuildState;
  matchedPassives: number;
  matchedSkills: number;
  matchedUniques: number;
  warnings: string[];
}

/**
 * Converts an official or third-party `.build` file directly into an active,
 * editable `Pob2BuildState` so players can inspect passives, skills, gear, and DPS immediately.
 */
export function buildStateFromOfficialBuild(
  guide: OfficialBuildGuide,
  bundle: LoadedPob2Bundle | null,
): OfficialBuildToStateResult {
  const base = createAppStartupPob2State();
  const warnings: string[] = [];

  if (!bundle) {
    return {
      state: { ...base, buildName: guide.name || base.buildName, notes: guide.description ?? '' },
      matchedPassives: 0,
      matchedSkills: 0,
      matchedUniques: 0,
      warnings: ['빌드 계산 데이터를 불러오는 중이라 기본 골격만 먼저 열었습니다.'],
    };
  }

  const fold = (s: string) => s.trim().toLowerCase();
  const classNeedle = fold(guide.class || '');
  const ascNeedle = fold(guide.ascendancy || '');

  let matchedClass = bundle.tree.classes.find(
    (c) => fold(c.id) === classNeedle || fold(c.name) === classNeedle || fold(c.nameKo) === classNeedle,
  );
  let matchedAsc = matchedClass?.ascendancies.find(
    (a) =>
      fold(a.id) === ascNeedle ||
      fold(a.name) === ascNeedle ||
      fold(a.nameKo) === ascNeedle ||
      (a.officialId && fold(a.officialId) === ascNeedle),
  );

  if (!matchedAsc && ascNeedle) {
    for (const cls of bundle.tree.classes) {
      const found = cls.ascendancies.find(
        (a) =>
          fold(a.id) === ascNeedle ||
          fold(a.name) === ascNeedle ||
          fold(a.nameKo) === ascNeedle ||
          (a.officialId && fold(a.officialId) === ascNeedle),
      );
      if (found) {
        matchedClass = cls;
        matchedAsc = found;
        break;
      }
    }
  }

  const cls = matchedClass ?? bundle.tree.classes[0];
  const asc = matchedAsc ?? cls.ascendancies[0] ?? null;
  const tree =
    bundle.tree.version === '1_0' ? resolveLaunchClassTree(bundle.tree, cls.id, asc?.id) : bundle.tree;

  // Build passive lookup maps (officialPassiveId, numeric node id, English name, Korean name).
  const byOfficialId = new Map<string, string>();
  const byName = new Map<string, string>();
  const choiceByEffect = new Map<string, { parentId: string; effectId: string }>();
  for (const node of Object.values(tree.nodes)) {
    if (node.officialPassiveId) byOfficialId.set(fold(node.officialPassiveId), node.id);
    if (node.name) byName.set(fold(node.name), node.id);
    const ko = localizePoe2NodeNameKo(node);
    if (ko) byName.set(fold(ko), node.id);
    for (const effect of node.choiceEffects ?? []) {
      choiceByEffect.set(fold(effect.id), { parentId: node.id, effectId: effect.id });
    }
  }

  const sharedSet = new Set<string>([cls.startNodeId]);
  if (asc?.startNodeId && tree.nodes[asc.startNodeId]) sharedSet.add(asc.startNodeId);
  const ws1 = new Set<string>();
  const ws2 = new Set<string>();
  const ws3 = new Set<string>();
  const variantOverrides: Record<string, string> = {};
  let matchedPassives = 0;
  let unmatchedPassives = 0;

  for (const rawEntry of guide.passives ?? []) {
    const rawId = typeof rawEntry === 'string' ? rawEntry : rawEntry.id;
    const weaponSet = typeof rawEntry === 'string' ? 0 : (rawEntry.weapon_set ?? 0);
    const key = fold(rawId);

    const choiceHit = choiceByEffect.get(key);
    if (choiceHit) {
      sharedSet.add(choiceHit.parentId);
      variantOverrides[choiceHit.parentId] = choiceHit.effectId;
      matchedPassives++;
      continue;
    }

    const nodeId = tree.nodes[rawId]
      ? rawId
      : byOfficialId.get(key) ?? byName.get(key);

    if (!nodeId || !tree.nodes[nodeId]) {
      unmatchedPassives++;
      continue;
    }
    matchedPassives++;
    if (weaponSet === 1) ws1.add(nodeId);
    else if (weaponSet === 2) ws2.add(nodeId);
    else if (weaponSet === 3) ws3.add(nodeId);
    else sharedSet.add(nodeId);
  }
  if (unmatchedPassives > 0) {
    warnings.push(`현재 트리 데이터에 없는 패시브 ${unmatchedPassives}개는 제외했습니다.`);
  }

  // Build skill lookup maps.
  const effectByItem = guideEffectsByItem(bundle.gems.guideGemIds);
  const activeByKey = new Map<string, (typeof bundle.gems.activeSkills)[number]>();
  const supportByKey = new Map<string, (typeof bundle.gems.supportGems)[number]>();

  for (const gem of bundle.gems.activeSkills) {
    activeByKey.set(fold(gem.id), gem);
    activeByKey.set(fold(gem.name), gem);
    if (gem.nameKo) activeByKey.set(fold(gem.nameKo), gem);
  }
  for (const gem of bundle.gems.supportGems) {
    supportByKey.set(fold(gem.id), gem);
    supportByKey.set(fold(gem.name), gem);
    if (gem.nameKo) supportByKey.set(fold(gem.nameKo), gem);
  }

  const resolveActive = (rawId: string) => {
    const mapped = effectByItem.get(rawId) ?? effectByItem.get(rawId.replace('/Gem/', '/Gems/')) ?? rawId;
    const tail = rawId.split('/').pop() ?? rawId;
    return (
      activeByKey.get(fold(mapped)) ??
      activeByKey.get(fold(rawId)) ??
      activeByKey.get(fold(tail.replace(/^SkillGem/i, '')))
    );
  };
  const resolveSupport = (rawId: string) => {
    const mapped = effectByItem.get(rawId) ?? effectByItem.get(rawId.replace('/Gem/', '/Gems/')) ?? rawId;
    const tail = rawId.split('/').pop() ?? rawId;
    return (
      supportByKey.get(fold(mapped)) ??
      supportByKey.get(fold(rawId)) ??
      supportByKey.get(fold(tail.replace(/^SupportGem/i, '')))
    );
  };

  const skills: SkillLinkSetup[] = [];
  let unmatchedSkills = 0;
  for (const [idx, rawSkill] of (guide.skills ?? []).entries()) {
    const rawId = typeof rawSkill === 'string' ? rawSkill : rawSkill.id;
    const active = resolveActive(rawId);
    if (!active) {
      unmatchedSkills++;
      continue;
    }
    const rawSupports = typeof rawSkill === 'string' ? [] : (rawSkill.support_skills ?? []);
    const supportIds: string[] = [];
    for (const rawSup of rawSupports) {
      const supId = typeof rawSup === 'string' ? rawSup : rawSup.id;
      const sup = resolveSupport(supId);
      if (sup && !supportIds.includes(sup.id) && supportIds.length < 5) {
        supportIds.push(sup.id);
      }
    }
    skills.push({
      id: `build-skill-${idx}-${active.id}`,
      nameKo: active.nameKo || active.name,
      activeSkillId: active.id,
      gemLevel: 19,
      quality: 0,
      supportIds,
      supportLevels: supportIds.map(() => 19),
      linkSockets: Math.max(2, Math.min(6, supportIds.length + 1)) as SkillLinkSetup['linkSockets'],
      enabled: true,
    });
  }
  if (unmatchedSkills > 0) {
    warnings.push(`일부 미지원 스킬 젬 ${unmatchedSkills}개는 계산 목록에서 제외했습니다.`);
  }

  // Prepare gear: clear sample gear if the .build specifies inventory slots, then apply matched uniques.
  const gear = { ...base.gear };
  let matchedUniques = 0;
  if ((guide.inventory_slots?.length ?? 0) > 0) {
    for (const slot of Object.values(gear)) {
      gear[slot.slotId] = emptyGearSlot(slot.slotId, slot.runeSlotKeys);
    }
    for (const inv of guide.inventory_slots ?? []) {
      const targetSlot = INVENTORY_TO_GEAR_SLOT[inv.inventory_id.toLowerCase()];
      if (!targetSlot) continue;
      if (inv.unique_name) {
        const needle = fold(inv.unique_name);
        const uniq = POE2_UNIQUE_ITEMS.find(
          (u) => fold(u.nameEn) === needle || fold(u.nameKo) === needle,
        );
        if (uniq) {
          gear[targetSlot] = equipUniqueToSlot(uniq, targetSlot);
          matchedUniques++;
          continue;
        }
      }
      if (inv.unique_name || inv.additional_text) {
        gear[targetSlot] = {
          ...gear[targetSlot],
          nameKo: inv.unique_name || gear[targetSlot].slotKo,
          modLines: inv.additional_text ? inv.additional_text.split('\n').filter(Boolean).slice(0, 6) : [],
        };
      }
    }
  }

  const maxIntervalLevel = (guide.level_intervals ?? []).reduce(
    (max, iv) => Math.max(max, Number.isFinite(iv.max_level) ? iv.max_level : 0),
    0,
  );
  const inferredLevel = Math.max(
    1,
    Math.min(100, maxIntervalLevel > 0 ? maxIntervalLevel : matchedPassives > 40 ? 90 : 75),
  );

  const nextSkills = skills.length > 0 ? skills : base.skills;
  const state: Pob2BuildState = {
    ...base,
    buildName: guide.name || '가져온 빌드',
    classId: cls.id,
    ascendancyId: asc?.id ?? '',
    level: inferredLevel,
    ...(bundle.tree.version === '1_0'
      ? { treeVersion: '1_0', patchMode: '1.0' as const, rule10ZeroTreeCrit: true, rule10AllowDupSupports: false }
      : {}),
    allocatedNodeIds: [...sharedSet],
    weaponSetNodes: {
      set1: [...ws1],
      set2: [...ws2],
      ...(ws3.size > 0 ? { set3: [...ws3] } : {}),
    },
    ...(Object.keys(variantOverrides).length > 0 ? { variantOverrides } : {}),
    skills: nextSkills,
    activeSkillSetupId: nextSkills[0].id,
    gear,
    notes: [
      guide.description,
      guide.author ? `원작자: ${guide.author}` : '',
      guide.link ? `원본 링크: ${guide.link}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  };

  return {
    state,
    matchedPassives,
    matchedSkills: skills.length,
    matchedUniques,
    warnings,
  };
}

/** Generates a clean, OS-safe Korean/English filename from a build title. */
export function safeKoreanFileName(rawName: string, ext: string): string {
  const cleanExt = ext.startsWith('.') ? ext : `.${ext}`;
  const stem = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 48);
  const base = stem || 'wraeclast-build';
  return base.toLowerCase().endsWith(cleanExt.toLowerCase()) ? base : `${base}${cleanExt}`;
}
