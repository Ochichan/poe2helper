import { guideEffectsByItem } from './guideGemIdentity';
import { duelistAscendancies } from '../data/duelistAscendancies';
import verifiedGemNames from '../data/guideGemNames.json';
import { OFFICIAL_LAUNCH_SKILL_GEMS, OFFICIAL_LAUNCH_SUPPORT_GEMS } from '../data/officialLaunchGemCatalog';
import type { LoadedPob2Bundle, Pob2CalculationVersion } from '../services/pob2DataLoader';
import type { CraftDb } from '../types/craftDb';
import { NODE_NAME_KO } from '../utils/pob2Ko';
import { buildPoe2Regex } from './regexEngine';

type Named = { id: string; nameEn: string; nameKo: string };
export interface GuidePassive extends Named {
  officialPassiveId?: string;
  /** Exact 1.0 passive choice identity when the guide names a released style option. */
  variantParentId?: string;
  variantEffectId?: string;
  /** GGG BuildPassive ownership: 0 shared, 1–3 weapon sets. */
  weaponSet?: 0 | 1 | 2 | 3;
  levelInterval?: number | [number, number];
  additionalText?: string;
}
export interface GuideGem extends Named {
  key: string;
  kind: 'active' | 'support';
  linkedTo: string | null;
}
export interface GuideStage {
  id: string;
  title: string;
  minLevel: number | null;
  maxLevel: number | null;
  gems: GuideGem[];
  /** Original upstream variant/stage ID (e.g. Mobalytics activeVariantId UUID) when present in SSR JSON. */
  sourceVariantId?: string;
}
export interface GuideOption {
  id: string; slot: string; stageId?: string; textEn: string; textKo: string | null; templateEn?: string; templateKo?: string;
  /** Explicit weapon-set inventory linkage when a structured guide provides it. */
  weaponSet?: 1 | 2 | 3;
  slotX?: number;
  slotY?: number;
  uniqueName?: string;
}
export interface ImportedGuide {
  dataVersion?: Pob2CalculationVersion;
  title: string; classId: string | null; ascendancyId: string | null;
  stages: GuideStage[]; passives: GuidePassive[]; options: GuideOption[];
  originalText?: string; body: string; glossary: { en: string; ko: string }[];
  warnings?: string[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fold = (s: string) => s.replace(/[’‘]/g, "'").trim().toLowerCase();
const SLOT_ALIAS: Record<string, string> = {
  weapon: 'Weapon', weapons: 'Weapon', wand: 'Weapon', bow: 'Weapon', staff: 'Weapon', mace: 'Weapon', dagger: 'Weapon', daggers: 'Weapon',
  helmet: 'Helmet', helm: 'Helmet', chest: 'Body Armour', 'body armour': 'Body Armour', 'body armor': 'Body Armour',
  gloves: 'Gloves', boots: 'Boots', belt: 'Belt', amulet: 'Amulet', ring: 'Ring', rings: 'Ring',
  shield: 'Shield', offhand: 'Offhand', 'off-hand': 'Offhand', quiver: 'Quiver',
  // Korean Mobalytics / guide slot headings
  '무기': 'Weapon', '주 무기': 'Weapon', '단검': 'Weapon', '활': 'Weapon', '마법봉': 'Weapon', '지팡이': 'Weapon',
  '투구': 'Helmet', '갑옷': 'Body Armour', '장갑': 'Gloves', '장화': 'Boots', '허리띠': 'Belt',
  '목걸이': 'Amulet', '반지': 'Ring', '방패': 'Shield', '보조 장비': 'Offhand', '화살통': 'Quiver',
};
const SKILL_SECTION = /^(?:skill(?:s| gems?| links?)?|gems?|links?|supports?|support gems?|스킬(?:\s*젬|\s*링크)?|보조\s*젬|젬\s*세팅)\s*:?$/i;
const GEAR_SECTION = /^(?:gear|equipment|affixes|stat priorities|gear priorities|장비(?:\s*옵션|\s*우선순위)?|아이템(?:\s*세팅)?)\s*:?$/i;
const slotHeading = new RegExp('^(' + Object.keys(SLOT_ALIAS).map(escape).join('|') + ')(?:\\s+(?:stat priorities|priority|stats|우선순위|옵션))?\\s*(?::\\s*(.*)|$)', 'i');

function decodeText(s: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", ndash: '–', mdash: '—' };
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|rsquo|ndash|mdash);/gi, (original, key: string) => {
    if (key[0] !== '#') return named[key.toLowerCase()] ?? original;
    const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

// Text processing only. Never attach imported documents or resource URLs to the DOM.
function visibleText(html: string): string {
  return decodeText(html.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|svg|nav|footer|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<img\b[^>]*>/gi, tag => {
      const alt = /\balt\s*=\s*(["'])(.*?)\1/i.exec(tag)?.[2] ?? '';
      return ' ' + (/^[a-z]+(?:-[a-z]+)+$/.test(alt) ? alt.replace(/-/g, ' ') : alt) + ' ';
    })
    .replace(/<\/?(?:p|div|article|section|h[1-6]|li|br|tr|td|pre|ul|ol|title)\b[^>]*>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, ''));
}

const contentKey = /^(?:title|name|label|class(?:Name)?|ascendan[ct]y(?:Name)?|description|summary|text|body|content|rendered|children|guide|build|post|article|data|props|pageProps|blocks|sections|variants|buildVariants|stages|skillGroups|gemGroups|skills|skill|activeSkill|activeGem|gemSlug|supports|supportGems|gems|passives|passiveTree|passiveSkills|selectedNodes|allocatedNodes|keystones|gear|equipment|equipmentSet|items|stats|affixes|mods|explicitMods|slot|notes|overview|gameplay|leveling|endgame|__APOLLO_STATE__|apolloState|initialApolloState|preloadedState|initialState|dehydratedState|queries|state|widgets|rows|ngfDocument|document|ROOT_QUERY)$/i;
const apolloRecordKey = /^(?:Poe2|Ngf|Build|Variant|Skill|Gem|Passive|Item|Equipment|Guide)[A-Za-z0-9_]*:/i;

export function isDirectEmbeddedBuildLink(url: string): boolean {
  if (/\.filter(?:[?#]|$)/i.test(url)) return false;
  return /pobb\.in|pob\.gg|\/pob\/|pastebin\.com|rentry\.(?:co|org)\/|pob\.party|pobarchives\.com|pob\.cool|gist\.github(?:usercontent)?\.com|raw\.githubusercontent\.com|github\.com\/[^/\s]+\/[^/\s]+\/(?:blob|raw|releases\/download)\//i.test(
    url,
  );
}

export function isPlannerEmbeddedBuildLink(url: string): boolean {
  return /maxroll\.gg\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?poe2\/(?:planner|passive-tree)\/|planners\.maxroll\.gg\//i.test(url);
}

function extractLargestMainOrArticle(html: string): string | null {
  let best: string | null = null;
  let bestScore = 0;
  for (const re of [/<main\b[^>]*>([\s\S]*?)<\/main\s*>/gi, /<article\b[^>]*>([\s\S]*?)<\/article\s*>/gi]) {
    for (const m of html.matchAll(re)) {
      const inner = m[1];
      if (!inner) continue;
      const visibleLen = visibleText(inner).trim().length;
      const score = visibleLen > 0 ? visibleLen : /https?:\/\//i.test(inner) ? 1 : 0;
      if (score > bestScore) {
        bestScore = score;
        best = inner;
      }
    }
  }
  return best;
}

/**
 * Extracts embedded direct PoB2 / Maxroll Planner links from any fetched guide/forum HTML
 * so users who paste a Mobalytics, Maxroll, Inven, or Forum link get exact PoB2 import when linked.
 * Scopes to the largest `<main>`/`<article>` first when present so unrelated nav/comment links don't hijack the guide.
 * Explicitly excludes `.filter` links so loot filters linked inside a build guide never hijack build import.
 */
export function extractEmbeddedBuildLinks(source: string): string[] {
  const found = new Set<string>();
  const re =
    /https?:\/\/(?:www\.)?(?:pobb\.in\/(?:u\/[A-Za-z0-9_-](?:[A-Za-z0-9_.-]{0,46}[A-Za-z0-9_-])?\/)?[A-Za-z0-9_-][A-Za-z0-9_.-]{1,46}[A-Za-z0-9_-](?:\/(?:raw|pob|xml))?|pob\.gg\/(?:raw\/)?[A-Za-z0-9_-]{3,32}(?:\/(?:raw|pob|xml))?|poe\.ninja\/(?:poe2\/)?pob\/(?:raw\/)?[A-Za-z0-9_-]{3,32}|poe2\.ninja\/(?:poe2\/)?pob\/(?:raw\/)?[A-Za-z0-9_-]{3,32}|maxroll\.gg\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?poe2\/(?:planner|passive-tree|api\/pob|pob)\/[A-Za-z0-9_-]{4,48}(?:#[A-Za-z0-9_-]+)?|planners\.maxroll\.gg\/profiles\/load\/poe2\/[A-Za-z0-9_-]{4,48}|pastebin\.com\/(?:raw\/)?[A-Za-z0-9]{6,16}|rentry\.(?:co|org)\/[A-Za-z0-9_-]{2,64}(?:\/raw)?|pob\.party\/(?:share|raw)\/[A-Za-z0-9_-]{3,32}|pobarchives\.com\/(?:poe2|builds?)\/[A-Za-z0-9_/-]{3,64}|pob\.cool\/(?:(?:poe2|raw|pob)\/)?[A-Za-z0-9_-]{3,32}|gist\.github(?:usercontent)?\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[a-f0-9]{16,40}(?:\/raw(?:\/[A-Za-z0-9_.-]+){0,2}\/[A-Za-z0-9_.-]+\.(?:build|xml|pob|wlp2|txt|md|json)|\/raw(?:\/[a-f0-9]{16,40})?)?|raw\.githubusercontent\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+\.(?:build|xml|pob|wlp2)|github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(?:blob|raw)\/[A-Za-z0-9_./-]+\.(?:build|xml|pob|wlp2)|github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases\/download\/[A-Za-z0-9_./-]+\.build)/gi;
  const scan = (hay: string) => {
    const normalized = hay.replace(/\\\//g, '/');
    for (const m of normalized.matchAll(re)) {
      const cleaned = m[0].replace(/^http:\/\//i, 'https://').replace(/\.+$/, '');
      if (cleaned) found.add(cleaned);
      if (found.size >= 8) break;
    }
  };
  const mainSlice = extractLargestMainOrArticle(source);
  if (mainSlice) {
    scan(mainSlice);
    // Only inspect structured guide data scripts if <article>/<main> had zero links — never comments/footers.
    if (found.size === 0) {
      const nextData = /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(source)?.[1];
      if (nextData) scan(nextData);
      if (found.size === 0) {
        for (const m of source.matchAll(/self\.__next_f\.push\(\[\s*\d+\s*,\s*"((?:\\.|[^"\\]){40,300000})"\s*\]\)/g)) {
          scan(m[1].replace(/\\"/g, '"'));
          if (found.size >= 8) break;
        }
      }
    }
  } else {
    scan(source);
  }
  return [...found];
}

function structuredText(value: unknown): string {
  const lines: string[] = [];
  const apolloRoot: Record<string, unknown> | null = (() => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const rec = value as Record<string, unknown>;
    const pp = (rec.props as Record<string, unknown> | undefined)?.pageProps as Record<string, unknown> | undefined;
    const candidate = pp?.__APOLLO_STATE__ ?? pp?.apolloState ?? pp?.initialApolloState ?? rec.__APOLLO_STATE__ ?? rec.apolloState;
    return candidate && typeof candidate === 'object' && !Array.isArray(candidate)
      ? (candidate as Record<string, unknown>)
      : null;
  })();
  const visitedRefs = new Set<string>();
  function walk(node: unknown, depth: number, field: string) {
    if (depth > 36 || lines.length > 15000 || node == null) return;
    if (typeof node === 'string') {
      if (!/^https?:\/\//i.test(node) && node.trim()) lines.push(visibleText(node));
      return;
    }
    if (Array.isArray(node)) {
      for (const child of node) walk(child, depth + 1, field);
    } else if (typeof node === 'object') {
      const record = node as Record<string, unknown>;
      if (typeof record.__ref === 'string' && apolloRoot && Object.hasOwn(apolloRoot, record.__ref)) {
        if (!visitedRefs.has(record.__ref)) {
          visitedRefs.add(record.__ref);
          walk(apolloRoot[record.__ref], depth + 1, field);
        }
        return;
      }
      // Emit explicit VARIANT heading for variant/stage objects so multi-variant builds keep boundaries and source IDs.
      if (/^(?:variants|buildVariants|stages)$/i.test(field)) {
        const variantLabel =
          (typeof record.name === 'string' && record.name.trim()) ||
          (typeof record.title === 'string' && record.title.trim()) ||
          (typeof record.label === 'string' && record.label.trim()) ||
          '';
        const rawVariantId =
          (typeof record.id === 'string' && record.id.trim()) ||
          (typeof record.variantId === 'string' && record.variantId.trim()) ||
          (typeof record.slug === 'string' && record.slug.trim()) ||
          '';
        if (variantLabel && !/^https?:\/\//i.test(variantLabel)) {
          const cleanLabel = visibleText(variantLabel).replace(/\s+/g, ' ').trim().slice(0, 120).trim();
          if (cleanLabel) {
            const safeId = rawVariantId && /^[A-Za-z0-9_.:-]{2,80}$/.test(rawVariantId) ? rawVariantId : '';
            lines.push(safeId ? `VARIANT[${safeId}]: ${cleanLabel}` : `VARIANT: ${cleanLabel}`);
          }
        }
      }
      // Preserve group relationships even when the serialized object's fields are unordered.
      // For Apollo cache roots, walk ROOT_QUERY (and primary build records) first and skip any
      // normalized entity already visited via __ref so variant/stage gems never double-walk into Stage 0 or the last variant.
      const preferred = ['title', 'name', 'label', 'class', 'className', 'ascendancy', 'slot', 'activeSkill', 'activeGem', 'gemSlug', 'skill', 'supports', 'supportGems'];
      const keys =
        record === apolloRoot
          ? [
              ...Object.keys(record).filter((k) => k === 'ROOT_QUERY'),
              ...Object.keys(record).filter((k) => k !== 'ROOT_QUERY' && /^(?:Poe2Build|Build|Guide|NgfDocument):/i.test(k)),
              ...Object.keys(record).filter((k) => k !== 'ROOT_QUERY' && !/^(?:Poe2Build|Build|Guide|NgfDocument):/i.test(k)),
            ]
          : [...new Set([...preferred.filter(k => Object.hasOwn(record, k)), ...Object.keys(record)])];
      for (const key of keys) {
        if (record === apolloRoot && visitedRefs.has(key)) {
          continue;
        }
        const slot = Object.hasOwn(SLOT_ALIAS, fold(key)) ? SLOT_ALIAS[fold(key)] : undefined;
        if (slot && /^(?:gear|equipment|equipmentSet|items)$/i.test(field)) {
          lines.push(slot + ':');
        } else if (!contentKey.test(key) && !apolloRecordKey.test(key) && !/^poe2Build/i.test(key)) {
          continue;
        } else if (/^(?:gear|equipment|equipmentSet)$/i.test(key)) {
          lines.push('Gear');
        } else if (/^(?:skills|skillGroups|gemGroups)$/i.test(key)) {
          lines.push('Skills');
        } else if (/^(?:passives|passiveTree)$/i.test(key)) {
          lines.push('Passives');
        } else if (/^(?:endgame|leveling)$/i.test(key)) {
          lines.push(key);
        }
        if (record === apolloRoot) visitedRefs.add(key);
        walk(record[key], depth + 1, key);
      }
    }
  }
  walk(value, 0, '');
  return lines.join('\n');
}

function extractNextFlightText(html: string): string {
  const chunks: string[] = [];
  for (const m of html.matchAll(/self\.__next_f\.push\(\[\s*\d+\s*,\s*"((?:\\.|[^"\\]){40,300000})"\s*\]\)/g)) {
    try {
      const decoded = JSON.parse(`"${m[1]}"`) as string;
      for (const rawLine of decoded.split('\n')) {
        const colon = rawLine.indexOf(':');
        const candidate = (colon >= 0 && colon <= 8 ? rawLine.slice(colon + 1) : rawLine).trim();
        if (!candidate.startsWith('{') && !candidate.startsWith('[')) continue;
        try {
          const parsed = JSON.parse(candidate) as unknown;
          const text = structuredText(parsed);
          if (text.trim()) chunks.push(text);
        } catch {
          // Ignore malformed sub-chunk.
        }
        if (chunks.length >= 32) break;
      }
    } catch {
      // Non-JSON RSC chunk; ignore cleanly.
    }
    if (chunks.length >= 32) break;
  }
  return chunks.join('\n');
}

const GUIDE_SECTION_HINT_RE =
  /^(?:skills?|skillGroups|gemGroups|passives?|passiveTree|(?:level|lvl|act)\s*\d|levell?ing|end\s*game|gear|equipment|helmet:|weapon:|스킬|패시브|장비)/im;

function readGuide(source: string): string {
  if (source.length > 8 * 1024 * 1024) throw new Error('가이드가 너무 깁니다. 필요한 구간만 붙여넣어 주세요.');
  const raw = source.replace(/^\uFEFF/, '').trim();
  if (/^[{[]/.test(raw)) {
    try { return structuredText(JSON.parse(raw)); } catch { /* May be Markdown. */ }
  }
  if (!/<(?:html|body|main|div|article|section|h[1-6]|p|script|ul)\b/i.test(raw)) return raw;
  // Next.js build documents, Mobalytics Apollo SSR state, and Maxroll serialized posts take the same parser path.
  for (const script of raw.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\bid\s*=\s*["']__NEXT_DATA__["']|\btype\s*=\s*["']application\/json["']/i.test(script[1])) continue;
    try {
      const text = structuredText(JSON.parse(script[2]));
      if (GUIDE_SECTION_HINT_RE.test(text) && text.split('\n').filter(Boolean).length >= 3) return text;
    } catch { /* A malformed payload can still have a usable rendered article. */ }
  }
  if (raw.includes('self.__next_f.push')) {
    const rsc = extractNextFlightText(raw);
    if (GUIDE_SECTION_HINT_RE.test(rsc) && rsc.split('\n').filter(Boolean).length >= 5) return rsc;
  }
  const article = extractLargestMainOrArticle(raw);
  return visibleText(article ?? raw);
}

type Term = GuidePassive & { kind: 'active' | 'support' | 'passive' | 'class' | 'ascendancy' | 'item'; parent?: string };
type GuideSection = 'skills' | 'passives' | 'gear' | 'general';

function termGroup(term: Term): GuideSection | 'class' | 'ascendancy' {
  if (term.kind === 'active' || term.kind === 'support') return 'skills';
  if (term.kind === 'passive') return 'passives';
  if (term.kind === 'item') return 'gear';
  return term.kind;
}

function termMatcher(bundle: LoadedPob2Bundle, db: CraftDb, sections: string[]) {
  const byDisplayName = new Map<string, Term[]>();
  const byExactId = new Map<string, Term>();
  function add(term: Term) {
    for (const key of [term.nameEn, term.nameKo]) {
      if (!key) continue;
      const name = fold(key);
      const candidates = byDisplayName.get(name) ?? [];
      if (!candidates.some(candidate => candidate.id === term.id && candidate.kind === term.kind)) candidates.push(term);
      byDisplayName.set(name, candidates);
    }
    // Planner exports use both PoB IDs and exact GGG metadata paths. An explicit ID
    // is authoritative even when two gems share the same localized display name.
    if ((term.kind === 'active' || term.kind === 'support') && !byExactId.has(fold(term.id))) {
      byExactId.set(fold(term.id), term);
    }
  }
  for (const cls of bundle.tree.classes) {
    add({ ...cls, nameEn: cls.name, kind: 'class' });
    for (const asc of cls.ascendancies) add({ ...asc, nameEn: asc.name, kind: 'ascendancy', parent: cls.id });
  }
  add({ id: 'Duelist', nameEn: 'Duelist', nameKo: '듀얼리스트', kind: 'class' });
  for (const asc of duelistAscendancies) {
    add({ id: asc.name, nameEn: asc.name, nameKo: asc.nameKo, kind: 'ascendancy', parent: 'Duelist' });
  }
  add({ id: 'Shadow', nameEn: 'Shadow', nameKo: '섀도우', kind: 'class' });
  add({ id: 'Shadow', nameEn: 'Shadow', nameKo: '쉐도우', kind: 'class' });
  add({ id: 'Assassin', nameEn: 'Assassin', nameKo: '어쌔신', kind: 'ascendancy', parent: 'Shadow' });
  add({ id: 'Infiltrator', nameEn: 'Infiltrator', nameKo: '인필트레이터', kind: 'ascendancy', parent: 'Shadow' });
  // Common Korean community transliterations for major PoE 2 ascendancies
  for (const [id, nameEn, nameKo, parent] of [
    ['Deadeye', 'Deadeye', '데드아이', 'Ranger'],
    ['Pathfinder', 'Pathfinder', '패스파인더', 'Ranger'],
    ['Stormweaver', 'Stormweaver', '스톰위버', 'Sorceress'],
    ['Chronomancer', 'Chronomancer', '크로노맨서', 'Sorceress'],
    ['Invoker', 'Invoker', '인보커', 'Monk'],
    ['Titan', 'Titan', '타이탄', 'Warrior'],
    ['Warbringer', 'Warbringer', '워브링어', 'Warrior'],
    ['Blood Mage', 'Blood Mage', '블러드 메이지', 'Witch'],
    ['Infernalist', 'Infernalist', '인퍼널리스트', 'Witch'],
    ['Lich', 'Lich', '리치', 'Witch'],
    ['Shaman', 'Shaman', '샤먼', 'Druid'],
    ['Oracle', 'Oracle', '오라클', 'Druid'],
    ['Amazon', 'Amazon', '아마존', 'Huntress'],
    ['Ritualist', 'Ritualist', '리추얼리스트', 'Huntress'],
    ['Tactician', 'Tactician', '택티션', 'Mercenary'],
    ['Witchhunter', 'Witchhunter', '위치헌터', 'Mercenary'],
    ['Gemling Legionnaire', 'Gemling Legionnaire', '젬링', 'Mercenary'],
  ] as const) {
    add({ id, nameEn, nameKo, kind: 'ascendancy', parent });
  }
  const effectsByItem = guideEffectsByItem(bundle.gems.guideGemIds);
  for (const [kind, gems] of [['active', OFFICIAL_LAUNCH_SKILL_GEMS], ['support', OFFICIAL_LAUNCH_SUPPORT_GEMS]] as const) {
    for (const gem of gems) {
      const term = { id: effectsByItem.get(gem.id) ?? gem.id, nameEn: gem.nameEn, nameKo: gem.nameKo, kind };
      add(term);
      byExactId.set(fold(gem.id), term);
    }
  }
  const official: Readonly<Record<string, string>> = verifiedGemNames;
  for (const [kind, gems] of [['active', bundle.gems.activeSkills], ['support', bundle.gems.supportGems]] as const) {
    for (const gem of gems) {
      const term = { id: gem.id, nameEn: gem.name,
        nameKo: (Object.hasOwn(official, gem.name) ? official[gem.name] : gem.nameKo) || gem.name, kind };
      const itemId = bundle.gems.guideGemIds?.[gem.id];
      const primary = itemId && effectsByItem.get(itemId);
      // A secondary effect can share the gem's name; keep it addressable by its own ID.
      if (primary && primary !== gem.id) byExactId.set(fold(gem.id), term);
      else add(term);
      if (itemId && effectsByItem.get(itemId) === gem.id) byExactId.set(fold(itemId), term);
    }
  }
  for (const node of Object.values(bundle.tree.nodes)) {
    if (node.choiceOption || ['keystone', 'notable', 'ascNotable'].includes(node.kind)) {
      add({ id: node.id, nameEn: node.name, nameKo: node.nameKo || (Object.hasOwn(NODE_NAME_KO, node.name) ? NODE_NAME_KO[node.name] : node.name), kind: 'passive', officialPassiveId: node.officialPassiveId });
    }
    for (const effect of node.choiceEffects ?? []) {
      if (!effect.name) continue;
      add({
        id: effect.id,
        nameEn: effect.name,
        nameKo: effect.name,
        kind: 'passive',
        variantParentId: node.id,
        variantEffectId: effect.id,
      });
    }
  }
  for (const item of [...db.bases, ...db.uniques, ...db.essences]) {
    if (item.nameKo) add({ id: item.id, nameEn: item.nameEn, nameKo: item.nameKo, kind: 'item' });
  }
  for (const item of bundle.socketables.socketables) add({ id: item.id, nameEn: item.name, nameKo: item.nameKo, kind: 'item' });
  for (const jewel of bundle.socketables.jewels) add({ id: jewel.id, nameEn: jewel.nameEn, nameKo: jewel.nameKo, kind: 'item' });
  const alternatives = [...new Set([...byDisplayName.keys(), ...byExactId.keys()])]
    .sort((a, b) => b.length - a.length).map(escape);
  // Start/end on a word boundary, including Hangul, without consuming adjacent punctuation.
  const regex = new RegExp('(^|[^\\p{L}\\p{N}_])(' + alternatives.join('|') + ')(?![\\p{L}\\p{N}_])', 'giu');
  return (line: string, section: number, context: GuideSection, hit: (term: Term) => void) => line.replace(regex, (_, prefix: string, matched: string) => {
    const name = fold(matched);
    let term = byExactId.get(name);
    let candidates = byDisplayName.get(name) ?? [];
    if (!term && candidates.length > 1) {
      // Preserve the original kind priority in prose. Section headings disambiguate cross-kind names.
      const group = candidates.some(candidate => termGroup(candidate) === context) ? context : termGroup(candidates[0]);
      candidates = candidates.filter(candidate => termGroup(candidate) === group);
    }
    if (!term && candidates.length === 1) term = candidates[0];
    if (!term && candidates.length > 1) {
      // A granted active and socketed support may share a display name (for example
      // Unleash). Resolve only an explicit support label; same-kind collisions stay
      // unresolved until the author supplies the exact metadata ID.
      const supports = candidates.filter(candidate => candidate.kind === 'support');
      const hint = new RegExp('(?:^|[^\\p{L}\\p{N}])' + escape(matched) + '[ \\t]+(?:support\\b|보조(?:\\s|$))', 'iu');
      if (supports.length === 1 && hint.test(sections[section] ?? line)) term = supports[0];
    }
    if (!term) return prefix + matched;
    hit(term);
    return prefix + term.nameKo;
  });
}

const numberToken = /[+-]?\d+(?:\.\d+)?/g;
const statKey = (s: string) => fold(s).replace(numberToken, '#').replace(/[+-]?#/g, '#').replace(/[.\s]+$/g, '');
function statLookup(db: CraftDb) {
  const templates = new Map<string, { en: string; ko: string | null }>();
  for (const mod of db.mods) {
    for (const stat of mod.stats) {
      if (!stat.textEn) continue;
      const key = statKey(stat.textEn);
      const prior = templates.get(key);
      templates.set(key, { en: stat.textEn, ko: prior && prior.ko !== stat.textKo ? null : stat.textKo });
    }
  }
  return (text: string) => {
    const key = statKey(text);
    const aliases: Record<string, string> = {
      'maximum life': '# to maximum life', 'max life': '# to maximum life',
      'movement speed': '#% increased movement speed', 'fire resistance': '#% to fire resistance',
      'cold resistance': '#% to cold resistance', 'lightning resistance': '#% to lightning resistance',
    };
    const template = templates.get(key) ?? templates.get(Object.hasOwn(aliases, key) ? aliases[key] : '');
    if (template?.ko) {
      // Capture only template placeholders. Literal numbers in the template (e.g. a duration)
      // are part of the stat's meaning and must survive localization and search.
      const pattern = template.en.split('#').map(escape).join('([+-]?\\d+(?:\\.\\d+)?)');
      const values = new RegExp('^' + pattern + '$', 'i').exec(text.trim().replace(/[.\s]+$/, ''))?.slice(1) ?? [];
      let at = 0;
      const localized = values.length && values.length === (template.ko.match(/#/g) ?? []).length
        ? template.ko.replace(/([+-]?)#/g, (_, sign: string) => sign + (sign ? values[at++].replace(/^[+-]/, '') : values[at++]))
        : /\d/.test(text) ? null : template.ko;
      return { textEn: text, textKo: localized, templateEn: template.en, templateKo: template.ko };
    }
    return { textEn: text, textKo: null };
  };
}

const variantHeading = /^variant(?:\[([A-Za-z0-9_.:-]{2,80})\])?\s*:\s*(.{1,120})$/i;

function variantGemRow(line: string, candidates: Term[]): Term[] {
  const row = line.replace(/^(?:skills?|links?|supports?)\s*:\s*/i, '')
    .replace(/^\d{1,3}\s*[-.)]\s*/, '').replace(/\s+\([^()]*\)\s*$/, '').trim();
  const parts = row.split(/\s*,\s*|\s+(?:\+|->|→|[-–]|\/)\s+/);
  const gems = parts.map(part => candidates.find(g => [g.id, g.nameEn, g.nameKo].some(n => fold(n) === fold(part))));
  return gems.every((g): g is Term => g !== undefined) ? gems : [];
}

function stageHeading(s: string) {
  const bareRange = /^(\d{1,3})\s*[-–~]\s*(\d{1,3})(?:\s*\((?:A|Act\s*)\d+(?:\s*\+\s*IL)?\))?$/i.exec(s);
  const namedStage =
    /^(?:(?:act|막)\s*\d+(?:\s*[-–]\s*\d+)?|(?:levels?|lvl|lv\.?|레벨)\s*\d+(?:\s*(?:[-–~]|to)\s*\d+)?|levell?ing|end\s*game(?:\s+\S.{0,40})?|map(?:s|ping|\s+start)?(?:\s+\S.{0,30})?|boss(?:ing|es)?(?:\s+\S.{0,30})?|starter|budget|early|mid\s*game|late\s*game|초반(?:\s+\S.{0,30})?|중반(?:\s+\S.{0,30})?|후반(?:\s+\S.{0,30})?|레벨링(?:\s+\S.{0,30})?|맵핑(?:\s+\S.{0,30})?|보스(?:\s+\S.{0,30})?|엔드게임(?:\s+\S.{0,30})?)(?:\s*[:(–-].{0,60})?$/i.test(
      s,
    );
  if (!namedStage && !bareRange) return null;
  const range = bareRange ?? /(?:levels?|lvl|lv\.?|레벨)\s*(\d+)(?:\s*(?:[-–~]|to)\s*(\d+))?/i.exec(s);
  return { title: s, minLevel: range ? Number(range[1]) : null, maxLevel: range?.[2] ? Number(range[2]) : null };
}

export function parseBuildGuide(source: string, bundle: LoadedPob2Bundle, db: CraftDb): ImportedGuide {
  let extracted = readGuide(source).replace(/[’‘]/g, "'").replace(/\u00a0/g, ' ');
  const warnings: string[] = [];
  if (extracted.length > 600000) {
    throw new Error('가이드 본문이 너무 깁니다. 구간을 나누어 붙여넣어 주세요.');
  }
  let truncated = false;
  if (extracted.length > 250000) {
    extracted = extracted.slice(0, 250000);
    truncated = true;
  }
  const splitLines = extracted.split(/\r?\n/);
  if (splitLines.length <= 3 && splitLines.some((line) => line.length > 30000)) {
    throw new Error('가이드가 너무 깁니다. 필요한 구간을 나눠 붙여넣어 주세요.');
  }
  if (splitLines.length > 8000) {
    truncated = true;
  }
  const rawLines = splitLines.slice(0, 8000).map((line) => {
    if (line.length > 30000) {
      truncated = true;
      return line.slice(0, 30000);
    }
    return line;
  });
  if (truncated) {
    warnings.push(
      '가이드 본문이 매우 길어 앞부분 일부(최대 250,000자 · 8,000줄)만 분석했습니다. 후반 스킬·장비·패시브 구간이 누락되었다면 해당 구간만 따로 복사해 붙여넣어 주세요.',
    );
  }
  const pageLines = rawLines.map(s => s.replace(/^\s*(?:#{1,6}|[-*•])\s+/, '').replace(/\*\*/g, '')
    .replace(/!?\[([^\[\]\n]{1,512})\]\([^()\n]{1,4096}\)/g, '$1').trim()).filter(Boolean);
  // The rendered Mobalytics page includes its game switcher and breadcrumbs before the article.
  const overview = pageLines.findIndex(line => /^(?:build (?:overview|variants)|빌드\s*(?:개요|변형|요약))$/i.test(line));
  const article = overview < 0 ? -1 : pageLines.slice(0, overview).findIndex(line => /^(?:poe\s*2|패스\s*오브\s*엑자일\s*2)\s+\S/i.test(line));
  const lines = article < 0 ? pageLines : pageLines.slice(article);
  if (!lines.length || /^(just a moment|access denied|checking your browser|verify you are human)\b/i.test(lines[0])) {
    throw new Error('가이드 본문을 읽을 수 없습니다. 페이지의 본문을 복사해 붙여넣어 주세요.');
  }
  const sections: string[][] = [[]];
  for (const line of lines) {
    if (variantHeading.test(line)) sections.push([]);
    sections[sections.length - 1].push(line);
  }
  const localize = termMatcher(bundle, db, sections.map(s => s.join('\n')));
  const lookup = statLookup(db);
  const stages: GuideStage[] = [];
  const glossary = new Map<string, string>();
  const passives = new Map<string, Named>();
  const options = new Map<string, GuideOption>();
  let classRank = 0;
  let classId: string | null = null;
  let ascendancyId: string | null = null;
  let slot: string | null = null;
  let linkedTo: string | null = null;
  let context: GuideSection = 'general';
  function getStage(
    title = '전체 구간',
    minLevel: number | null = null,
    maxLevel: number | null = null,
    sourceVariantId?: string,
  ) {
    let stage = stages.find(
      (s) => (sourceVariantId && s.sourceVariantId === sourceVariantId) || s.title === title,
    );
    if (!stage) {
      stage = {
        id: 'stage-' + stages.length,
        title,
        minLevel,
        maxLevel,
        gems: [],
        ...(sourceVariantId ? { sourceVariantId } : {}),
      };
      stages.push(stage);
    } else if (sourceVariantId && !stage.sourceVariantId) {
      stage.sourceVariantId = sourceVariantId;
    }
    return stage;
  }
  let stage: GuideStage | undefined;
  const hasVariants = sections.length > 1;
  const hasVariantMenu = hasVariants && lines.some(line => /^(?:build variants|빌드\s*변형)$/i.test(line));
  let section = 0;
  const localized = lines.map(line => {
    const variantMatch = variantHeading.exec(line);
    const variantSourceId = variantMatch?.[1]?.trim();
    const variant = variantMatch?.[2]?.trim();
    if (variant) section++;
    // The same list of tab labels may be repeated before skills, gear, and passives.
    // Only an explicit variant heading identifies the content of the visible tab.
    const heading = variant ? stageHeading(variant) ?? { title: variant, minLevel: null, maxLevel: null }
      : hasVariantMenu ? null : stageHeading(line);
    if (heading) {
      stage = getStage(heading.title, heading.minLevel, heading.maxLevel, variantSourceId);
      slot = null; linkedTo = null; context = 'general';
    }
    const displayLine = variantSourceId && variant ? `VARIANT: ${variant}` : line;
    const gear = slotHeading.exec(line);
    let optionText = '';
    if (gear) {
      slot = SLOT_ALIAS[fold(gear[1])]; optionText = gear[2] ?? '';
      linkedTo = null; context = 'gear';
    } else if (GEAR_SECTION.test(line)) {
      slot = 'Any'; context = 'gear'; linkedTo = null;
    } else if (SKILL_SECTION.test(line)) {
      slot = null; context = 'skills';
    } else if (/^(?:passives?|keystones?|passive tree|패시브(?:\s*트리)?|핵심\s*노드)\s*:?$/i.test(line)) {
      slot = null; context = 'passives'; linkedTo = null;
    } else if (/^(?:overview|gameplay|tips|rotation|notes|개요|운영|팁|플레이\s*방식|메모)\s*:?$/i.test(line)) {
      slot = null; context = 'general'; linkedTo = null;
    } else if (slot) {
      optionText = line;
    }
    const hits: Term[] = [];
    let translated = localize(displayLine, section, context, t => {
      hits.push(t);
      if (t.nameKo !== t.nameEn) glossary.set(t.nameEn, t.nameKo);
      if (t.kind === 'class' || t.kind === 'ascendancy') {
        const explicit = /^(?:class|ascendancy)\s*:/i.test(line) ||
          [t.nameEn, t.nameKo].some(name => fold(line) === fold(name));
        const rank = (explicit ? 4 : 0) + (t.kind === 'ascendancy' ? 2 : 1);
        const candidate = t.parent ?? t.id;
        if (rank > classRank || (candidate === classId && t.kind === 'ascendancy' && !ascendancyId)) {
          if (candidate !== classId) ascendancyId = null;
          classId = candidate;
          if (t.kind === 'ascendancy') ascendancyId = t.id;
          classRank = Math.max(rank, classRank);
        }
      }
      if (t.kind === 'passive') passives.set(t.id, {
        id: t.id,
        nameEn: t.nameEn,
        nameKo: t.nameKo,
        ...(t.officialPassiveId ? { officialPassiveId: t.officialPassiveId } : {}),
        ...(t.variantParentId && t.variantEffectId ? { variantParentId: t.variantParentId, variantEffectId: t.variantEffectId } : {}),
      });
    });
    const mentioned = hits.filter(t => t.kind === 'active' || t.kind === 'support');
    // A numbered variant row can mention different gems in an aside ("later: Spell Echo").
    // Keep the entire line in the translated body, but allocate only the named row entries.
    const gems = hasVariants && stage ? variantGemRow(line, mentioned) : hasVariantMenu ? [] : mentioned;
    // Narrative mentions in titles, rotations and gear priorities do not allocate gems.
    const gemLine = gems.some(t => [t.id, t.nameEn, t.nameKo].some(name => fold(name) === fold(line)));
    // A bare gem or a sequence of linked gem names starts a skill group even after gear.
    const linkParts = line.split(/\s+(?:\+|->|→|[-–]|\/)\s+/);
    const bareLinks = linkParts.length > 1 && linkParts.every(part =>
      gems.some(g => [g.id, g.nameEn, g.nameKo].some(name => fold(part) === fold(name))));
    if (!gear && (gemLine || bareLinks || (hasVariants && stage && gems.length > 0))) {
      slot = null;
      optionText = '';
      context = 'skills';
    }
    if (!slot && (gemLine || context === 'skills' || /\s(?:\+|->|→|[-–]|\/)\s|(?:skills?|links?|supports?):/i.test(line))) {
      for (const gem of gems) {
        stage ??= getStage();
        const parent = gem.kind === 'support' ? linkedTo : null;
        const key = [stage.id, parent ?? '', gem.id].join(':');
        if (!stage.gems.some(g => g.key === key)) stage.gems.push({
          key, id: gem.id, nameEn: gem.nameEn, nameKo: gem.nameKo, kind: gem.kind as GuideGem['kind'], linkedTo: parent,
        });
        if (gem.kind === 'active') linkedTo = gem.id;
      }
    }
    if (slot && optionText.length > 1 && optionText.length <= 180) {
      const option = lookup(optionText);
      const id = [stage?.id ?? 'global', slot, fold(optionText)].join(':');
      options.set(id, { id, slot, stageId: stage?.id, ...option });
      if (option.textKo) {
        glossary.set(optionText, option.textKo);
        translated = gear ? slot + ': ' + option.textKo : option.textKo;
      }
    }
    return translated;
  });
  if (!stages.length) getStage();
  return { dataVersion: bundle.tree.version === '1_0' ? '1_0' : '0_5',
    originalText: lines.join('\n'), title: localized[0].slice(0, 120), classId, ascendancyId, stages,
    passives: [...passives.values()], options: [...options.values()], body: localized.join('\n'),
    glossary: [...glossary].map(([en, ko]) => ({ en, ko })),
    ...(warnings.length ? { warnings } : {}) };
}

export function buildGuideRegex(options: GuideOption[], starredIds: string[], lang: 'ko' | 'en'): string {
  const selected = new Set(starredIds);
  const tokens = options.filter(opt => selected.has(opt.id)).map(opt => {
    const label = lang === 'ko'
      ? (typeof opt.templateKo === 'string' ? opt.templateKo : opt.textKo)
      : (typeof opt.templateEn === 'string' ? opt.templateEn : opt.textEn);
    // PoE uses commas to separate custom terms; keep a literal comma within its own escaped byte.
    return label?.split('#').map(s => escape(s).replace(/,/g, '\\x2c')).join('[+-]?\\d+') ?? '';
  }).filter(Boolean);
  return buildPoe2Regex({ mode: 'vendor', clientLang: lang, selectedIds: [], customInclude: tokens.join(','),
    customExclude: '', minPackSize: 0, minRarity: 0, minWaystoneDrop: 0, rawCustomRegex: true }).regex;
}
