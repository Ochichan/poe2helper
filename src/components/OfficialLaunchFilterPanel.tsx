import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Download, FileUp, FolderOpen, Plus, Search, Sparkles, Trash2, TrendingUp } from 'lucide-react';
import officialLaunchData from '../data/officialLaunchBaseTypes.json';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { downloadFilterFile, isTauriRuntime } from '../services/nativeBridge';
import { consumePendingFilterImport, IMPORTED_FILTER_EVENT } from './UniversalImportModal';
import type { AppStore } from '../store/useAppStore';
import {
  buildOfficialLaunchFilterCondition,
  safeOfficialFilterFilename,
  type OfficialLaunchFilterEntry,
  type OfficialLaunchFilterGroup,
} from '../engine/officialLaunchFilter';
import {
  evaluateFilterAst,
  FILTER_COLOR_NAMES,
  FILTER_ICON_SHAPES,
  validateFilterAst,
  type FilterAction,
  type FilterColorName,
  type FilterDocumentAst,
  type FilterEvaluationItem,
  type FilterIconShape,
  type FilterOperator,
  type FilterRarity,
  type FilterRuleNode,
  type FilterStrictnessId,
  type NumericComparison,
} from '../engine/filterAst';
import { reviewFilter, useImportReview } from '../views/build/ImportReview';
import { diffFilterDocuments, serializePoe2Filter } from '../engine/filterParser';
import {
  createFilterTestCorpus200,
  createPoe2FilterPreset,
  FILTER_STRICTNESS_META,
} from '../engine/filterPresets10';
import { applyMarketTiering, type MarketTieringResult } from '../engine/filterMarketTiering';
import { injectBuildAwareFilterRules } from '../engine/filterBuildRules';
import { readDroppedTextFile } from '../engine/universalImport';
import { isImeComposing } from '../utils/ime';
import { NumericInput } from './NumericInput';
import { FilterDropPreview } from './FilterDropPreview';

interface CatalogEntry extends OfficialLaunchFilterEntry {
  id: string;
  literal: string;
  relation: { kind: string; from?: string; to?: string };
}

interface CatalogGroup extends OfficialLaunchFilterGroup {
  id: string;
  relation: string;
  entries: CatalogEntry[];
}

interface OfficialLaunchFilterPanelProps {
  onCopy: (condition: string, label: string) => Promise<boolean>;
  store?: AppStore;
}

const launchCatalog = officialLaunchData as {
  source: { url: string; title: string; publishedAt: string; postId?: number };
  categories: CatalogGroup[];
};

function CommaSeparatedInput({
  values,
  placeholder,
  onCommit,
}: {
  values: string[];
  placeholder: string;
  onCommit: (next: string[]) => void;
}) {
  const joined = values.join(', ');
  const [draft, setDraft] = useState(joined);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(joined);
  }, [joined, focused]);

  const commit = (raw: string) => {
    const parsed = raw.split(',').map((v) => v.trim()).filter(Boolean);
    onCommit(parsed);
  };

  return (
    <input
      className="input"
      value={draft}
      placeholder={placeholder}
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isImeComposing(e)) {
          e.preventDefault();
          commit(draft);
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function BoundedFontSizeInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const commit = (raw: string) => {
    const parsed = Math.trunc(Number(raw));
    const clamped = Number.isFinite(parsed) && raw.trim() !== '' ? Math.max(18, Math.min(45, parsed)) : 36;
    setDraft(String(clamped));
    onCommit(clamped);
  };

  return (
    <input
      className="input num"
      style={{ width: 56 }}
      type="number"
      min={18}
      max={45}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = Math.trunc(Number(raw));
        if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 18 && parsed <= 45) {
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isImeComposing(e)) {
          e.preventDefault();
          commit(draft);
        }
      }}
    />
  );
}

function BoundedSoundIdInput({
  value,
  onCommit,
}: {
  value: number | undefined;
  onCommit: (next: number | undefined) => void;
}) {
  const [draft, setDraft] = useState(value ? String(value) : '');
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(value ? String(value) : '');
  }, [value, focused]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setDraft('');
      onCommit(undefined);
      return;
    }
    const parsed = Math.trunc(Number(trimmed));
    if (!Number.isFinite(parsed) || parsed < 1) {
      setDraft('');
      onCommit(undefined);
      return;
    }
    const clamped = Math.min(16, parsed);
    setDraft(String(clamped));
    onCommit(clamped);
  };

  return (
    <input
      className="input num"
      style={{ width: 52 }}
      type="number"
      min={1}
      max={16}
      value={draft}
      placeholder="없음"
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (!raw.trim()) {
          onCommit(undefined);
          return;
        }
        const parsed = Math.trunc(Number(raw));
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 16) {
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isImeComposing(e)) {
          e.preventDefault();
          commit(draft);
        }
      }}
    />
  );
}

const FILTER_SECTIONS = ['Item Class Changes', 'New Items', 'Renamed Items', 'Removed Items'] as const;

const SECTION_LABELS: Record<(typeof FILTER_SECTIONS)[number], string> = {
  'Item Class Changes': '방패 클래스',
  'New Items': '신규 베이스',
  'Renamed Items': '이름 변경',
  'Removed Items': '삭제됨',
};

const FILTER_AST_STORAGE_KEY = 'wraeclast.filter-ast-draft.v2';
const FILTER_SAMPLES: FilterEvaluationItem[] = [
  { className: 'Stackable Currency', baseType: 'Exalted Orb', rarity: 'Normal', itemLevel: 1, identified: true },
  { className: 'Body Armours', baseType: 'Austere Garb', rarity: 'Rare', itemLevel: 82, identified: true },
  { className: 'Boots', baseType: 'Rawhide Boots', rarity: 'Normal', itemLevel: 12, identified: true },
  { className: 'Jewels', baseType: 'Ruby', rarity: 'Magic', itemLevel: 65, identified: true },
];

const COLOR_LABELS_KO: Record<FilterColorName, string> = {
  Red: '빨강',
  Green: '초록',
  Blue: '파랑',
  Brown: '갈색',
  White: '하양',
  Yellow: '노랑',
  Cyan: '청록',
  Grey: '회색',
  Orange: '주황',
  Pink: '분홍',
  Purple: '보라',
};

const ICON_SHAPE_LABELS_KO: Record<FilterIconShape, string> = {
  Circle: '원형',
  Diamond: '마름모',
  Hexagon: '육각형',
  Square: '사각형',
  Star: '별',
  Triangle: '삼각형',
  Cross: '십자',
  Moon: '달',
  Raindrop: '물방울',
  Kite: '방패형',
  Pentagon: '오각형',
  UpsideDownHouse: '오각 깃발',
};

const STRICTNESS_ORDER: FilterStrictnessId[] = ['soft', 'regular', 'semi-strict', 'strict', 'uber-strict'];

const STRICTNESS_BUTTON_LABELS: Record<FilterStrictnessId, string> = {
  soft: '입문 프리셋 (Soft)',
  regular: '일반 프리셋 (Regular)',
  'semi-strict': '준엄격 프리셋 (Semi-Strict)',
  strict: '엄격 프리셋 (Strict)',
  'uber-strict': '초엄격 프리셋 (Uber-Strict)',
};

function loadAstDraft(): FilterDocumentAst {
  if (typeof window === 'undefined') return createPoe2FilterPreset('semi-strict');
  try {
    const raw = window.localStorage.getItem(FILTER_AST_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as FilterDocumentAst;
      if (parsed && parsed.version === 2 && Array.isArray(parsed.rules)) {
        return parsed;
      }
    }
  } catch {
    // Browser privacy mode: fall back to preset.
  }
  return createPoe2FilterPreset('semi-strict');
}

const KO_FILTER_CLASS_MAP: Record<string, string> = {
  '화폐': 'Stackable Currency',
  '중첩 가능 화폐': 'Stackable Currency',
  '경로석': 'Waystones',
  '활': 'Bows',
  '석궁': 'Crossbows',
  '단검': 'Daggers',
  '한손 검': 'One Hand Swords',
  '양손 검': 'Two Hand Swords',
  '한손 철퇴': 'One Hand Maces',
  '양손 철퇴': 'Two Hand Maces',
  '한손 도끼': 'One Hand Axes',
  '양손 도끼': 'Two Hand Axes',
  '육척봉': 'Quarterstaves',
  '창': 'Spears',
  '지팡이': 'Staves',
  '마법봉': 'Wands',
  '셉터': 'Sceptres',
  '방패': 'Shields',
  '버클러': 'Bucklers',
  '집중구': 'Foci',
  '화살통': 'Quivers',
  '갑옷': 'Body Armours',
  '투구': 'Helmets',
  '장갑': 'Gloves',
  '장화': 'Boots',
  '반지': 'Rings',
  '목걸이': 'Amulets',
  '허리띠': 'Belts',
  '주얼': 'Jewels',
  '석판': 'Tablets',
  '유물': 'Relics',
  '징조': 'Omen',
  '스킬 젬': 'Skill Gems',
  '보조 젬': 'Support Gems',
  '미가공 스킬 젬': 'Uncut Skill Gems',
  '미가공 정신력 젬': 'Uncut Spirit Gems',
  '미가공 보조 젬': 'Uncut Support Gems',
  '홈 장착 가능': 'Socketable',
};

const KO_FILTER_BASE_MAP: Record<string, string> = {
  '신성한 오브': 'Divine Orb',
  '엑잘티드 오브': 'Exalted Orb',
  '카오스 오브': 'Chaos Orb',
  '바알 오브': 'Vaal Orb',
  '연금술의 오브': 'Orb of Alchemy',
  '제왕의 오브': 'Regal Orb',
  '소멸의 오브': 'Orb of Annulment',
  '기회의 오브': 'Orb of Chance',
  '칼란드라의 거울': 'Mirror of Kalandra',
  '완벽한 쥬얼러 오브': "Perfect Jeweller's Orb",
  '상급 쥬얼러 오브': "Greater Jeweller's Orb",
};

function parseAstPreviewItem(raw: string): FilterEvaluationItem | null {
  const value = (label: RegExp) => raw.match(label)?.[1]?.trim() ?? '';
  const rawClassName = value(/^(?:Item Class|아이템 종류):\s*(.+)$/mi);
  const className = KO_FILTER_CLASS_MAP[rawClassName] ?? rawClassName;
  const rarityRaw = value(/^(?:Rarity|아이템 희귀도|희귀도):\s*(.+)$/mi).toLowerCase();
  const rarity: FilterRarity = rarityRaw.includes('unique') || rarityRaw.includes('고유') ? 'Unique'
    : rarityRaw.includes('rare') || rarityRaw.includes('희귀') ? 'Rare'
      : rarityRaw.includes('magic') || rarityRaw.includes('마법') ? 'Magic' : 'Normal';
  const level = Number(value(/^(?:Item Level|아이템 레벨):\s*(\d+)$/mi)) || 1;
  const headerSection = raw.split(/\r?\n--------\r?\n/)[0] ?? raw;
  const nameLines = headerSection
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => Boolean(line) && line !== '--------' && !/^(?:Item Class|아이템 종류|Rarity|아이템 희귀도|희귀도|Item Level|아이템 레벨):/i.test(line));
  // Rare and Unique items list item name on line 0 and base type on line 1 (last line of the header section).
  const rawBaseType = (rarity === 'Rare' || rarity === 'Unique') && nameLines.length >= 2
    ? nameLines[nameLines.length - 1]
    : (nameLines[0] ?? '');
  const baseType = KO_FILTER_BASE_MAP[rawBaseType] ?? rawBaseType;
  if (!className && !baseType) return null;
  const wsTier =
    Number(
      raw.match(/^(?:Waystone Tier|경로석\s*(?:티어|등급)):\s*(\d+)/mi)?.[1] ??
      raw.match(/Waystone\s*\(Tier\s*(\d+)\)/i)?.[1] ??
      raw.match(/경로석\s*\((\d+)\s*(?:티어|등급)\)/i)?.[1] ??
      0,
    ) || undefined;
  const unidTier = Number(raw.match(/^(?:Unidentified Item Tier|미확인 등급):\s*(\d+)/mi)?.[1] ?? 0) || undefined;
  const quality = Number(raw.match(/^(?:Quality|퀄리티):\s*\+?(\d+)%/mi)?.[1] ?? 0) || undefined;
  const stackRaw = raw.match(/^(?:Stack Size|스택 크기|중첩 크기):\s*([\d,]+)/mi)?.[1];
  const stack = stackRaw ? Math.max(1, Number(stackRaw.replace(/,/g, '')) || 1) : 1;
  const socketsMatch = raw.match(/^(?:Sockets|홈):\s*(.+)$/mi)?.[1];
  const sockets = socketsMatch ? socketsMatch.trim().split(/\s+/).filter(Boolean).length : undefined;
  return {
    className: className || 'Unknown',
    baseType,
    rarity,
    itemLevel: level,
    identified: !/unidentified|미확인/i.test(raw),
    waystoneTier: wsTier,
    unidentifiedItemTier: unidTier,
    quality,
    stackSize: stack,
    sockets,
    corrupted: /corrupted|타락/i.test(raw),
    fracturedItem: /fractured|분열됨/i.test(raw),
  };
}

function hexToRgba(value: string, alpha = 255): [number, number, number, number] {
  const normalized = value.replace('#', '').padEnd(6, '0').slice(0, 6);
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
    alpha,
  ];
}

function rgbToHex(value: [number, number, number, number?] | undefined): string {
  return `#${(value ?? [255, 255, 255]).slice(0, 3).map(channel => Math.max(0, Math.min(255, channel ?? 255)).toString(16).padStart(2, '0')).join('')}`;
}

function entryLabel(entry: CatalogEntry): string {
  if (entry.relation.kind === 'renamed' && entry.relation.from) {
    return `${entry.relation.from} → ${entry.name}`;
  }
  return entry.name;
}

function statusLabel(entry: CatalogEntry): string {
  if (entry.status === 'reclassified') return '클래스 변경';
  if (entry.status === 'renamed') return '새 이름 복사';
  if (entry.status === 'removed') return '구 필터 점검용';
  return '신규';
}

function numericBoundValue(list: NumericComparison[] | undefined, op: '>=' | '<='): number | null {
  const hit = list?.find((c) => c.op === op);
  return hit ? hit.value : null;
}

function upsertNumericBound(
  list: NumericComparison[] | undefined,
  op: '>=' | '<=',
  nextValue: number | null,
): NumericComparison[] | undefined {
  const others = (list ?? []).filter((c) => c.op !== op);
  const combined = nextValue === null ? others : [...others, { op, value: nextValue }];
  return combined.length > 0 ? combined : undefined;
}

function isAstModifiedFromCleanPreset(doc: FilterDocumentAst): boolean {
  const clean = createPoe2FilterPreset(doc.strictness, doc.coreBaseTypes);
  if (
    doc.sourceLabel &&
    doc.sourceLabel !== clean.sourceLabel &&
    !doc.sourceLabel.startsWith('레이클라스트 수첩') &&
    !doc.sourceLabel.startsWith('Wraeclast')
  ) {
    return true;
  }
  if (
    doc.rules.some(
      (r) =>
        r.id.startsWith('custom-') ||
        r.id.startsWith('imported-') ||
        r.id.startsWith('rule-') ||
        r.tierTag === 'custom',
    )
  ) {
    return true;
  }
  return JSON.stringify(doc.rules) !== JSON.stringify(clean.rules);
}

const MAX_LOCAL_FILTER_FILE_BYTES = 8 * 1024 * 1024;

export function OfficialLaunchFilterPanel({ onCopy, store }: OfficialLaunchFilterPanelProps) {
  const isExpert = store?.displayPrefs?.uiMode === 'expert';
  const [activeSection, setActiveSection] = useState<(typeof FILTER_SECTIONS)[number]>('Item Class Changes');
  const [query, setQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [rulesEditorOpen, setRulesEditorOpen] = useState<boolean>(isExpert);

  // Unified AST v2 Filter Studio state (single source of truth for presets, per-rule editor, market tiering, import & export)
  const [astDoc, setAstDoc] = useState<FilterDocumentAst>(loadAstDraft);
  const [coreDraft, setCoreDraft] = useState(() => astDoc.coreBaseTypes.join(', '));
  const [astFilename, setAstFilename] = useState(() => `wraeclast-1.0-${astDoc.strictness}.filter`);
  const [astExportStatus, setAstExportStatus] = useState('');
  const { requestReviewChoice, reviewDialog } = useImportReview();
  const [draftSaveFailed, setDraftSaveFailed] = useState(false);
  const [importFilterDraft, setImportFilterDraft] = useState('');
  const [importStatus, setImportStatus] = useState('');
  const [marketTierPreview, setMarketTierPreview] = useState<MarketTieringResult | null>(null);
  const [show20Drops, setShow20Drops] = useState(false);
  const [previewText, setPreviewText] = useState('');
  const [ruleSearch, setRuleSearch] = useState('');
  const [ruleSectionFilter, setRuleSectionFilter] = useState('all');
  const [pendingStrictness, setPendingStrictness] = useState<FilterStrictnessId | null>(null);
  const [hasCustomOrImportedEdits, setHasCustomOrImportedEdits] = useState<boolean>(
    () => isAstModifiedFromCleanPreset(astDoc),
  );
  const lastAppliedImportRef = useRef<{ importId?: string; signature: string; at: number } | null>(null);

  const normalizedQuery = query.trim().toLocaleLowerCase('en-US');
  const astValidation = useMemo(() => validateFilterAst(astDoc), [astDoc]);
  const pastedAstPreview = useMemo(() => parseAstPreviewItem(previewText), [previewText]);
  const previewItems = pastedAstPreview ? [pastedAstPreview, ...FILTER_SAMPLES] : FILTER_SAMPLES;

  const dropShowcase20 = useMemo(() => {
    const corpus = createFilterTestCorpus200();
    const picks = [0, 1, 5, 12, 22, 32, 37, 42, 47, 48, 52, 57, 58, 60, 65, 80, 120, 130, 160, 190]
      .map((i) => corpus[i])
      .filter((x): x is FilterEvaluationItem => Boolean(x));
    return pastedAstPreview ? [pastedAstPreview, ...picks] : picks;
  }, [pastedAstPreview]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FILTER_AST_STORAGE_KEY, JSON.stringify(astDoc));
      setDraftSaveFailed(false);
    } catch {
      setDraftSaveFailed(true);
    }
  }, [astDoc]);

  const ruleSections = useMemo(() => {
    const set = new Set<string>();
    for (const r of astDoc.rules) set.add(r.section || '일반');
    return [...set];
  }, [astDoc.rules]);

  const sortedRules = useMemo(
    () => [...astDoc.rules].sort((a, b) => a.priority - b.priority),
    [astDoc.rules],
  );

  const visibleRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    return sortedRules.filter((r) => {
      if (ruleSectionFilter !== 'all' && (r.section || '일반') !== ruleSectionFilter) return false;
      if (!q) return true;
      const hay = [
        r.labelKo,
        r.section ?? '',
        ...(r.conditions.classes?.values ?? []),
        ...(r.conditions.baseTypes?.values ?? []),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [sortedRules, ruleSearch, ruleSectionFilter]);

  const applyAstStrictness = (strictness: FilterStrictnessId, confirmed = false) => {
    const dirty = hasCustomOrImportedEdits || isAstModifiedFromCleanPreset(astDoc);
    if (!confirmed && dirty) {
      setPendingStrictness(strictness);
      return;
    }
    const cores = coreDraft.split(',').map((v) => v.trim()).filter(Boolean);
    const next = createPoe2FilterPreset(strictness, cores);
    setAstDoc(next);
    setAstFilename(`wraeclast-1.0-${strictness}.filter`);
    setMarketTierPreview(null);
    setImportStatus('');
    setPendingStrictness(null);
    setHasCustomOrImportedEdits(false);
  };

  const applyCoreBases = () => {
    const bases = [...new Set(coreDraft.split(',').map((v) => v.trim()).filter(Boolean))];
    const coreLower = new Set(bases.map((b) => b.toLowerCase()));
    setHasCustomOrImportedEdits(true);
    setAstDoc((prev) => {
      const stripHiddenCoreBases = (rule: FilterRuleNode): FilterRuleNode => {
        if (rule.action === 'Hide' && rule.conditions.baseTypes?.values.length && coreLower.size > 0) {
          const filtered = rule.conditions.baseTypes.values.filter((b) => !coreLower.has(b.toLowerCase()));
          if (filtered.length !== rule.conditions.baseTypes.values.length) {
            return {
              ...rule,
              enabled: filtered.length > 0 ? rule.enabled : false,
              conditions: {
                ...rule.conditions,
                baseTypes: { ...rule.conditions.baseTypes, values: filtered },
              },
            };
          }
        }
        return rule;
      };
      const hasCoreRule = prev.rules.some((r) => r.id === 'build-core-bases');
      const updatedExisting = prev.rules.map((r) =>
        r.id === 'build-core-bases'
          ? {
              ...r,
              enabled: bases.length > 0,
              conditions: { ...r.conditions, baseTypes: { exact: true, values: bases } },
            }
          : stripHiddenCoreBases(r),
      );
      const nextRules: FilterRuleNode[] = hasCoreRule
        ? updatedExisting
        : bases.length > 0
          ? [
              {
                id: 'build-core-bases',
                section: '빌드 핵심 보호',
                labelKo: '내 빌드 핵심 베이스 최우선 보호',
                enabled: true,
                action: 'Show',
                protected: true,
                tierTag: 'build',
                priority: 10,
                conditions: { baseTypes: { exact: true, values: bases } },
                style: {
                  textColor: [255, 240, 170, 255],
                  borderColor: [232, 185, 78, 255],
                  backgroundColor: [34, 24, 10, 240],
                  fontSize: 42,
                  alertSound: { id: 3, volume: 220 },
                  minimapIcon: { size: 1, color: 'Yellow', shape: 'Star' },
                  playEffect: { color: 'Yellow' },
                },
              },
              ...updatedExisting,
            ]
          : updatedExisting;
      return {
        ...prev,
        coreBaseTypes: bases,
        updatedAt: new Date().toISOString(),
        rules: nextRules,
      };
    });
    setImportStatus(`빌드 핵심 베이스 ${bases.length}개를 최우선 보호 규칙에 반영했습니다.`);
  };

  const updateAstRule = (ruleId: string, updater: (rule: FilterRuleNode) => FilterRuleNode) => {
    setHasCustomOrImportedEdits(true);
    setAstDoc((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      rules: prev.rules.map((r) => (r.id === ruleId ? updater(r) : r)),
    }));
  };

  const moveAstRule = (ruleId: string, delta: -1 | 1) => {
    const visibleIds = visibleRules.map((r) => r.id);
    const visIdx = visibleIds.indexOf(ruleId);
    const targetVisIdx = visIdx + delta;
    if (visIdx < 0 || targetVisIdx < 0 || targetVisIdx >= visibleIds.length) return;
    const targetId = visibleIds[targetVisIdx];
    setHasCustomOrImportedEdits(true);
    setAstDoc((prev) => {
      const ordered = [...prev.rules].sort((a, b) => a.priority - b.priority);
      const idxA = ordered.findIndex((r) => r.id === ruleId);
      const idxB = ordered.findIndex((r) => r.id === targetId);
      if (idxA < 0 || idxB < 0) return prev;
      const a = ordered[idxA];
      const b = ordered[idxB];
      const hasPriorityTie = ordered.some(
        (r, i) => i > 0 && ordered[i - 1].priority === r.priority,
      );
      if (!hasPriorityTie && a.priority !== b.priority) {
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          rules: prev.rules.map((r) =>
            r.id === a.id ? { ...r, priority: b.priority } : r.id === b.id ? { ...r, priority: a.priority } : r,
          ),
        };
      }
      // Tied priorities: swap exact visual positions and normalize monotonically so nothing jumps past ties.
      const reordered = [...ordered];
      reordered[idxA] = b;
      reordered[idxB] = a;
      const prioById = new Map<string, number>(reordered.map((r, i) => [r.id, (i + 1) * 10]));
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        rules: prev.rules.map((r) => ({ ...r, priority: prioById.get(r.id) ?? r.priority })),
      };
    });
  };

  const addAstRule = () => {
    const id = `custom-${Date.now()}`;
    const minPrio = Math.max(5, (sortedRules[0]?.priority ?? 20) - 5);
    const nextRule: FilterRuleNode = {
      id,
      section: '사용자 규칙',
      labelKo: '새 표시 규칙',
      enabled: true,
      action: 'Show',
      priority: minPrio,
      tierTag: 'custom',
      conditions: { baseTypes: { exact: true, values: ['Gemini Bow'] } },
      style: {
        textColor: [255, 235, 170, 255],
        borderColor: [220, 168, 83, 255],
        backgroundColor: [26, 22, 14, 240],
        fontSize: 40,
      },
    };
    setHasCustomOrImportedEdits(true);
    setAstDoc((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      rules: [nextRule, ...prev.rules],
    }));
    setRuleSectionFilter('all');
    setRulesEditorOpen(true);
  };

  const deleteAstRule = (ruleId: string) => {
    setHasCustomOrImportedEdits(true);
    setAstDoc((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      rules: prev.rules.filter((r) => r.id !== ruleId),
    }));
  };

  const handleInjectBuildRules = () => {
    if (!store?.pob2State) return;
    const next = injectBuildAwareFilterRules(astDoc, { state: store.pob2State });
    setHasCustomOrImportedEdits(true);
    setAstDoc(next);
    setCoreDraft(next.coreBaseTypes.join(', '));
    setImportStatus(`내 빌드(${store.pob2State.buildName || store.pob2State.classId}) 핵심 베이스 ${next.coreBaseTypes.length}개·주력 무기 규칙을 반영했습니다.`);
  };

  const handlePreviewMarketTiering = () => {
    if (!store?.marketRates) {
      setImportStatus('현재 로드된 리그 시세가 없습니다. 시세를 갱신한 뒤 다시 시도하세요.');
      return;
    }
    const res = applyMarketTiering(astDoc, store.marketRates, store.uniqueMarketSnapshot ?? undefined);
    setMarketTierPreview(res);
  };

  const handleApplyMarketTiering = () => {
    if (!marketTierPreview || marketTierPreview.unsupportedReasonKo) return;
    setHasCustomOrImportedEdits(true);
    setAstDoc(marketTierPreview.document);
    setImportStatus(`시세 티어링 적용 완료 (${marketTierPreview.league} · 변경 ${marketTierPreview.changes.length}건)`);
    setMarketTierPreview(null);
  };

  const handleImportExternalFilter = async (rawText = importFilterDraft, label = '외부 필터', reviewed = false) => {
    if (!rawText.trim()) return;
    try {
      const { parsed, review, choices } = reviewFilter(rawText, label);
      const diffs = diffFilterDocuments(astDocRef.current, parsed, dropShowcase20);
      if (!reviewed && !(await requestReviewChoice(review, choices))) return;
      setImportFilterDraft(rawText);
      setMarketTierPreview(null);
      setPendingStrictness(null);
      setAstExportStatus('');
      setAstDoc(parsed);
      setCoreDraft(parsed.coreBaseTypes.join(', '));
      setHasCustomOrImportedEdits(true);
      store?.pushToast('jade', '아이템 필터를 열었습니다', `${label} · 규칙 ${parsed.rules.length}개 · 저장 후 게임에서 직접 선택하세요.`);
      setImportStatus(`${label} 불러오기 완료: 규칙 ${parsed.rules.length}개 · 표본 20종 기준 변경 ${diffs.length}건`);
    } catch (error) {
      setImportStatus(`필터를 읽지 못했습니다: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const astDocRef = useRef(astDoc);
  astDocRef.current = astDoc;

  useEffect(() => {
    type ImportDetail = { importId?: string; name?: string; content?: string };
    const consumePending = (detail?: ImportDetail) => {
      try {
        const pending = consumePendingFilterImport() as ImportDetail | null;
        const item: ImportDetail | null = detail?.content ? detail : pending;
        if (!item?.content) return;
        const importId = item.importId ?? pending?.importId;
        const now = Date.now();
        const signature = `${item.name ?? ''}::${item.content.length}::${item.content.slice(0, 128)}::${item.content.slice(-128)}`;
        const prev = lastAppliedImportRef.current;
        if (
          prev &&
          ((importId && prev.importId === importId) ||
            ((!importId || !prev.importId) && prev.signature === signature && now - prev.at < 250))
        ) {
          return;
        }
        lastAppliedImportRef.current = { importId, signature, at: now };
        void handleImportExternalFilter(item.content, item.name ?? '드래그한 필터', true);
      } catch {
        // Ignore storage error.
      }
    };
    consumePending();
    const handler = (ev: Event) => consumePending((ev as CustomEvent<ImportDetail>).detail);
    window.addEventListener(IMPORTED_FILTER_EVENT, handler);
    return () => window.removeEventListener(IMPORTED_FILTER_EVENT, handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const downloadAstFilter = async (target: 'downloads' | 'poe2_dir' = 'downloads') => {
    if (!astValidation.valid) return;
    if (!astFilename.trim()) {
      setAstExportStatus('저장 취소: 파일 이름을 입력하지 않았습니다.');
      return;
    }
    try {
      const text = serializePoe2Filter(astDoc);
      const result = await downloadFilterFile(safeOfficialFilterFilename(astFilename), text, target);
      const message =
        result.destination === 'poe2_dir'
          ? `PoE 2 게임 폴더에 바로 설치 완료: ${result.path} (인게임 설정 → 게임 → 아이템 필터에서 새로고침 후 선택하세요!)`
          : result.destination === 'downloads'
            ? `다운로드 폴더에 저장 완료: ${result.path}`
            : `필터 파일 다운로드 시작: ${result.path}`;
      setAstExportStatus(message);
      store?.pushToast('jade', result.destination === 'poe2_dir' ? 'PoE 2 필터 설치 완료' : '필터 저장 완료', message);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setAstExportStatus(`저장 실패: ${msg}`);
      store?.pushToast('crimson', '필터 저장 실패', msg);
    }
  };

  const groups = useMemo(
    () =>
      launchCatalog.categories
        .filter((group) => group.section === activeSection && group.filterField !== null)
        .map((group) => ({
          ...group,
          entries: normalizedQuery
            ? group.entries.filter((entry) =>
                [entry.name, entry.literal, entry.relation.from, entry.relation.to]
                  .filter(Boolean)
                  .some((value) => value!.toLocaleLowerCase('en-US').includes(normalizedQuery)),
              )
            : group.entries,
        }))
        .filter((group) => group.entries.length > 0),
    [activeSection, normalizedQuery],
  );

  const copyCondition = async (condition: string, key: string, label: string) => {
    if (!condition) return;
    if (!await onCopy(condition, label)) return;
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1600);
  };

  return (
    <>
    {reviewDialog}
    {draftSaveFailed && <p role="alert">이 기기에 필터를 저장하지 못했습니다. 다른 화면으로 이동하기 전에 .filter 파일을 다운로드하세요.</p>}
    <section className="panel" aria-label="통합 1.0 아이템 필터 스튜디오">
      <div className="panel-header" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 className="panel-title">1.0 아이템 필터 편집기 · 미리보기</h2>
          <p className="panel-hint" style={{ margin: '4px 0 0' }}>
            5단계 추천 필터 선택 · 내 빌드 핵심 장비 보호 · 시세 자동 등급 반영 · 외부 .filter 파일 불러오기 지원
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className={`tag ${astValidation.valid ? 'tag-jade' : 'tag-crimson'}`}>
            {astValidation.valid ? `필터 정상 · 활성 규칙 ${astDoc.rules.filter(r => r.enabled).length}/${astDoc.rules.length}개` : `저장 전 확인 필요 · 오류 ${astValidation.errors.length}건`}
          </span>
          {isTauriRuntime() && (
            <button type="button" className="btn btn-sm btn-primary" disabled={!astValidation.valid} onClick={() => void downloadAstFilter('poe2_dir')}>
              <Download size={13} /> PoE 2 폴더에 바로 설치
            </button>
          )}
          <button type="button" className={`btn btn-sm ${isTauriRuntime() ? '' : 'btn-primary'}`} disabled={!astValidation.valid} onClick={() => void downloadAstFilter('downloads')}>
            <Download size={13} /> .filter 다운로드
          </button>
        </div>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {STRICTNESS_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              className={`btn btn-sm ${astDoc.strictness === id ? 'btn-primary' : ''}`}
              title={FILTER_STRICTNESS_META[id].summaryKo}
              onClick={() => applyAstStrictness(id)}
            >
              {STRICTNESS_BUTTON_LABELS[id]}
            </button>
          ))}
          {isExpert && <span className="panel-hint">버전 {astDoc.presetVersion}</span>}
        </div>
        {pendingStrictness && (
          <div className="sub-card" role="alert" style={{ padding: '8px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', borderColor: 'var(--gold-border)' }}>
            <span style={{ fontSize: 12.5 }}>
              현재 편집·불러온 필터 규칙을 <strong>{STRICTNESS_BUTTON_LABELS[pendingStrictness]}</strong>
              {pendingStrictness === astDoc.strictness ? ' 기본값으로 초기화할까요?' : '으로 덮어쓸까요?'}
            </span>
            <div style={{ display: 'inline-flex', gap: 6 }}>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => applyAstStrictness(pendingStrictness, true)}>
                덮어쓰기
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setPendingStrictness(null)}>
                취소
              </button>
            </div>
          </div>
        )}
        <p className="panel-hint" style={{ margin: 0 }}>{FILTER_STRICTNESS_META[astDoc.strictness].summaryKo}</p>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            className="input"
            style={{ flex: '1 1 280px', minWidth: 0, maxWidth: '100%' }}
            value={coreDraft}
            onChange={(e) => setCoreDraft(e.target.value)}
            placeholder="빌드 핵심 베이스 (쉼표 구분 · 예: Gemini Bow, Austere Garb)"
          />
          <button type="button" className="btn btn-sm" onClick={applyCoreBases}>핵심 장비 보호 적용</button>
          <button type="button" className="btn btn-sm" onClick={addAstRule}><Plus size={13} /> 규칙 추가</button>
          {store?.pob2State && (
            <button type="button" className="btn btn-sm" onClick={handleInjectBuildRules}>
              <Sparkles size={13} /> 내 빌드 핵심 베이스·무기 자동 주입
            </button>
          )}
          {store?.marketRates && (
            <button type="button" className="btn btn-sm" onClick={handlePreviewMarketTiering}>
              <TrendingUp size={13} /> 실시간 시세 자동 티어링 미리보기
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => setShow20Drops((v) => !v)}>
            {show20Drops ? '드롭 시뮬 접기' : '맵 드롭 20종 시각·알림음 시뮬 보기'}
          </button>
        </div>

        {importStatus && <p role="status" className="panel-hint" style={{ margin: 0 }}>{importStatus}</p>}

        {marketTierPreview && (
          <div className="sub-card" style={{ padding: 10, display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong>시세 자동 티어링 변경 미리보기 ({marketTierPreview.league} · S ≥ {marketTierPreview.thresholds.tierSEx}Ex / A ≥ {marketTierPreview.thresholds.tierAEx}Ex / B ≥ {marketTierPreview.thresholds.tierBEx}Ex)</strong>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={Boolean(marketTierPreview.unsupportedReasonKo) || marketTierPreview.changes.length === 0}
                  onClick={handleApplyMarketTiering}
                >
                  변경 {marketTierPreview.changes.length}건 적용
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setMarketTierPreview(null)}>취소</button>
              </div>
            </div>
            {marketTierPreview.unsupportedReasonKo ? (
              <span className="panel-hint" style={{ color: 'var(--gold)' }}>{marketTierPreview.unsupportedReasonKo}</span>
            ) : marketTierPreview.changes.length === 0 ? (
              <span className="panel-hint">현재 프리셋과 시세 티어가 이미 일치합니다.</span>
            ) : (
              <div style={{ display: 'grid', gap: 4, maxHeight: 140, overflowY: 'auto', fontSize: 12 }}>
                {marketTierPreview.changes.slice(0, 20).map((row) => (
                  <div key={`${row.kind}-${row.nameEn}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span>{row.nameKo || row.nameEn} <span className="panel-hint">({row.priceEx} Ex)</span></span>
                    <span className="mono">{row.beforeTier} → <strong>{row.afterTier}</strong></span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {(astValidation.errors.length > 0 || astValidation.warnings.length > 0) && (
          <div className="sub-card" style={{ padding: 10 }} role="alert">
            {astValidation.errors.map((error) => <p key={error} style={{ color: '#f39595', margin: 3 }}>오류 · {error}</p>)}
            {astValidation.warnings.map((warning) => <p key={warning} className="panel-hint" style={{ margin: 3 }}>주의 · {warning}</p>)}
          </div>
        )}

        <details
          className="sub-card"
          open={rulesEditorOpen}
          onToggle={(e) => setRulesEditorOpen(e.currentTarget.open)}
          style={{ padding: 10 }}
        >
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
            개별 필터 규칙 편집기 ({visibleRules.length}/{astDoc.rules.length}개 표시 · 고급)
          </summary>
          <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="panel-hint">규칙별 색상 · 소리 · 빛기둥 · 조건을 직접 조정합니다.</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <select className="select" aria-label="필터 섹션 필터" value={ruleSectionFilter} onChange={(e) => setRuleSectionFilter(e.target.value)}>
                <option value="all">모든 섹션</option>
                {ruleSections.map((sec) => <option key={sec} value={sec}>{sec}</option>)}
              </select>
              <input
                className="input"
                style={{ width: 190, maxWidth: '100%', minWidth: 0 }}
                aria-label="필터 규칙 검색"
                placeholder="규칙명·베이스 검색"
                value={ruleSearch}
                onChange={(e) => setRuleSearch(e.target.value)}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gap: 6, maxHeight: 420, overflowY: 'auto' }}>
            {visibleRules.map((rule) => (
              <details key={rule.id} className="sub-card" open={rule.id.startsWith('custom-')}>
                <summary style={{ cursor: 'pointer', padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span>
                    <strong style={{ color: rule.enabled ? undefined : 'var(--text-muted)' }}>
                      {rule.action === 'Show' ? '표시' : rule.action === 'Hide' ? '숨김' : '최소'} · {rule.labelKo}
                    </strong>
                    <span className="panel-hint" style={{ marginLeft: 8 }}>
                      [{rule.section || '일반'}] 우선순위 {rule.priority}
                      {rule.continue ? ' · 계속 검사' : ''}
                      {!rule.enabled ? ' · 비활성' : ''}
                    </span>
                  </span>
                </summary>
                <div style={{ display: 'grid', gap: 8, padding: '0 10px 10px' }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <select
                      className="select"
                      value={rule.action}
                      aria-label={`${rule.labelKo} 동작`}
                      onChange={(e) => updateAstRule(rule.id, (r) => ({ ...r, action: e.target.value as FilterAction }))}
                    >
                      <option value="Show">표시 (Show)</option>
                      <option value="Hide">숨김 (Hide)</option>
                      <option value="Minimal">최소 표시 (Minimal)</option>
                    </select>
                    <input
                      className="input"
                      style={{ flex: '1 1 180px' }}
                      value={rule.labelKo}
                      aria-label="규칙 이름"
                      onChange={(e) => updateAstRule(rule.id, (r) => ({ ...r, labelKo: e.target.value }))}
                    />
                    <NumericInput
                      className="input num"
                      style={{ width: 72 }}
                      aria-label="우선순위"
                      value={rule.priority}
                      integer
                      min={0}
                      max={9999}
                      commitOnChange={false}
                      onChangeValue={(priority) => updateAstRule(rule.id, (r) => ({ ...r, priority }))}
                    />
                    <button type="button" className="btn btn-sm" title="위로" onClick={() => moveAstRule(rule.id, -1)}><ArrowUp size={12} /></button>
                    <button type="button" className="btn btn-sm" title="아래로" onClick={() => moveAstRule(rule.id, 1)}><ArrowDown size={12} /></button>
                    <label className="panel-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <input type="checkbox" checked={rule.enabled} onChange={(e) => updateAstRule(rule.id, (r) => ({ ...r, enabled: e.target.checked }))} /> 사용
                    </label>
                    <label className="panel-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <input type="checkbox" checked={Boolean(rule.continue)} onChange={(e) => updateAstRule(rule.id, (r) => ({ ...r, continue: e.target.checked }))} /> 하위 규칙 계속 검사
                    </label>
                    {!rule.protected && (
                      <button type="button" className="btn btn-sm btn-ghost" aria-label={`${rule.labelKo} 삭제`} onClick={() => deleteAstRule(rule.id)}>
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 8 }}>
                    <CommaSeparatedInput
                      values={rule.conditions.classes?.values ?? []}
                      placeholder="아이템 종류 조건 (영문 · 쉼표 구분, 예: Bows, Quivers)"
                      onCommit={(vals) =>
                        updateAstRule(rule.id, (r) => ({
                          ...r,
                          conditions: { ...r.conditions, classes: vals.length ? { exact: r.conditions.classes?.exact ?? true, values: vals } : undefined },
                        }))
                      }
                    />
                    <CommaSeparatedInput
                      values={rule.conditions.baseTypes?.values ?? []}
                      placeholder="베이스 이름 조건 (영문 · 쉼표 구분, 예: Gemini Bow, Austere Garb)"
                      onCommit={(vals) =>
                        updateAstRule(rule.id, (r) => ({
                          ...r,
                          conditions: { ...r.conditions, baseTypes: vals.length ? { exact: r.conditions.baseTypes?.exact ?? true, values: vals } : undefined },
                        }))
                      }
                    />
                  </div>
                  <div className="panel-hint" style={{ fontSize: 11.5 }}>
                    PoE 2 `.filter` 파일 규칙은 한글 클라이언트에서도 영문 Class · BaseType 이름을 사용합니다.
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
                    <label className="panel-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      희귀도
                      {rule.conditions.rarity && (
                        <select
                          className="select"
                          aria-label={`${rule.labelKo} 희귀도 비교 연산자`}
                          value={rule.conditions.rarity.op}
                          onChange={(e) => {
                            const op = e.target.value as FilterOperator;
                            updateAstRule(rule.id, (r) => ({
                              ...r,
                              conditions: {
                                ...r.conditions,
                                rarity: r.conditions.rarity ? { ...r.conditions.rarity, op } : undefined,
                              },
                            }));
                          }}
                        >
                          <option value="==">==</option>
                          <option value="=">=</option>
                          <option value=">=">≥</option>
                          <option value="<=">≤</option>
                          <option value="!=">≠</option>
                          <option value=">">&gt;</option>
                          <option value="<">&lt;</option>
                        </select>
                      )}
                      <select
                        className="select"
                        value={rule.conditions.rarity?.values[0] ?? ''}
                        onChange={(e) => {
                          const v = e.target.value as FilterRarity | '';
                          updateAstRule(rule.id, (r) => ({
                            ...r,
                            conditions: {
                              ...r.conditions,
                              rarity: v ? { op: r.conditions.rarity?.op ?? '=', values: [v] } : undefined,
                            },
                          }));
                        }}
                      >
                        <option value="">전체</option>
                        <option value="Normal">일반</option>
                        <option value="Magic">마법</option>
                        <option value="Rare">희귀</option>
                        <option value="Unique">고유</option>
                      </select>
                    </label>
                    <label className="panel-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      아이템 레벨 ≥
                      <NumericInput
                        className="input num"
                        style={{ width: 52 }}
                        aria-label={`${rule.labelKo} 아이템 레벨 최소`}
                        value={numericBoundValue(rule.conditions.itemLevel, '>=')}
                        integer
                        allowEmpty
                        min={0}
                        max={100}
                        onChangeValue={() => {}}
                        onChangeNullable={(v) =>
                          updateAstRule(rule.id, (r) => ({
                            ...r,
                            conditions: { ...r.conditions, itemLevel: upsertNumericBound(r.conditions.itemLevel, '>=', v) },
                          }))
                        }
                      />
                    </label>
                    <label className="panel-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      ≤
                      <NumericInput
                        className="input num"
                        style={{ width: 52 }}
                        aria-label={`${rule.labelKo} 아이템 레벨 최대`}
                        value={numericBoundValue(rule.conditions.itemLevel, '<=')}
                        integer
                        allowEmpty
                        min={0}
                        max={100}
                        onChangeValue={() => {}}
                        onChangeNullable={(v) =>
                          updateAstRule(rule.id, (r) => ({
                            ...r,
                            conditions: { ...r.conditions, itemLevel: upsertNumericBound(r.conditions.itemLevel, '<=', v) },
                          }))
                        }
                      />
                    </label>
                    <label className="panel-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      경로석 ≥
                      <NumericInput
                        className="input num"
                        style={{ width: 48 }}
                        aria-label={`${rule.labelKo} 경로석 티어 최소`}
                        value={numericBoundValue(rule.conditions.waystoneTier, '>=')}
                        integer
                        allowEmpty
                        min={0}
                        max={16}
                        onChangeValue={() => {}}
                        onChangeNullable={(v) =>
                          updateAstRule(rule.id, (r) => ({
                            ...r,
                            conditions: { ...r.conditions, waystoneTier: upsertNumericBound(r.conditions.waystoneTier, '>=', v) },
                          }))
                        }
                      />
                    </label>
                    <label className="panel-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      미확인 등급 ≥
                      <NumericInput
                        className="input num"
                        style={{ width: 48 }}
                        aria-label={`${rule.labelKo} 미확인 등급 최소`}
                        value={numericBoundValue(rule.conditions.unidentifiedItemTier, '>=')}
                        integer
                        allowEmpty
                        min={0}
                        max={5}
                        onChangeValue={() => {}}
                        onChangeNullable={(v) =>
                          updateAstRule(rule.id, (r) => ({
                            ...r,
                            conditions: {
                              ...r.conditions,
                              unidentifiedItemTier: upsertNumericBound(r.conditions.unidentifiedItemTier, '>=', v),
                            },
                          }))
                        }
                      />
                    </label>
                    <label className="panel-hint">
                      글자 <input type="color" value={rgbToHex(rule.style.textColor)} onChange={(e) => updateAstRule(rule.id, (r) => ({ ...r, style: { ...r.style, textColor: hexToRgba(e.target.value) } }))} />
                    </label>
                    <label className="panel-hint">
                      테두리 <input type="color" value={rgbToHex(rule.style.borderColor)} onChange={(e) => updateAstRule(rule.id, (r) => ({ ...r, style: { ...r.style, borderColor: hexToRgba(e.target.value) } }))} />
                    </label>
                    <label className="panel-hint">
                      배경 <input type="color" value={rgbToHex(rule.style.backgroundColor)} onChange={(e) => updateAstRule(rule.id, (r) => ({ ...r, style: { ...r.style, backgroundColor: hexToRgba(e.target.value, 240) } }))} />
                    </label>
                    <label className="panel-hint">
                      크기{' '}
                      <BoundedFontSizeInput
                        value={rule.style.fontSize ?? 36}
                        onCommit={(fontSize) => updateAstRule(rule.id, (r) => ({ ...r, style: { ...r.style, fontSize } }))}
                      />
                    </label>
                    <label className="panel-hint">
                      알림음{' '}
                      <BoundedSoundIdInput
                        value={rule.style.alertSound?.id}
                        onCommit={(id) =>
                          updateAstRule(rule.id, (r) => ({
                            ...r,
                            style: {
                              ...r.style,
                              alertSound: id ? { id, volume: r.style.alertSound?.volume ?? 200 } : undefined,
                            },
                          }))
                        }
                      />
                    </label>
                    <label className="panel-hint">
                      빛기둥{' '}
                      <select
                        className="select"
                        value={rule.style.playEffect?.color ?? ''}
                        onChange={(e) => {
                          const color = e.target.value as FilterColorName | '';
                          updateAstRule(rule.id, (r) => ({
                            ...r,
                            style: {
                              ...r.style,
                              playEffect: color ? { color, temp: r.style.playEffect?.temp } : undefined,
                              ...(color ? { playEffectNone: undefined } : {}),
                            },
                          }));
                        }}
                      >
                        <option value="">없음</option>
                        {FILTER_COLOR_NAMES.map((c) => <option key={c} value={c}>{COLOR_LABELS_KO[c]}</option>)}
                      </select>
                    </label>
                    <label className="panel-hint">
                      아이콘{' '}
                      <select
                        className="select"
                        value={rule.style.minimapIcon?.shape ?? ''}
                        onChange={(e) => {
                          const shape = e.target.value as FilterIconShape | '';
                          updateAstRule(rule.id, (r) => ({
                            ...r,
                            style: {
                              ...r.style,
                              minimapIcon: shape
                                ? { size: r.style.minimapIcon?.size ?? 1, color: r.style.minimapIcon?.color ?? 'Yellow', shape }
                                : undefined,
                              ...(shape ? { minimapIconDisabled: undefined } : {}),
                            },
                          }));
                        }}
                      >
                        <option value="">없음</option>
                        {FILTER_ICON_SHAPES.map((s) => <option key={s} value={s}>{ICON_SHAPE_LABELS_KO[s]}</option>)}
                      </select>
                    </label>
                  </div>
                </div>
              </details>
            ))}
          </div>
          </div>
        </details>

        {show20Drops && (
          <div className="sub-card" style={{ padding: 12 }}>
            <FilterDropPreview document={astDoc} items={dropShowcase20} />
          </div>
        )}

        <details className="sub-card">
          <summary style={{ cursor: 'pointer', padding: '4px 0', fontSize: 13 }}>
            <FileUp size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            기존 .filter 파일 불러오기 (NeverSink 등 외부 필터 파일 선택 또는 붙여넣기)
          </summary>
          <div style={{ paddingTop: 10, display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                <FolderOpen size={13} />
                .filter 파일 선택하기
                <input
                  type="file"
                  accept=".filter,.txt"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (!file) return;
                    if (file.size > MAX_LOCAL_FILTER_FILE_BYTES) {
                      const msg = `필터 파일이 8MB 안전 한도를 초과했습니다 (${(file.size / (1024 * 1024)).toFixed(1)}MB).`;
                      setImportStatus(msg);
                      store?.pushToast('crimson', '필터 파일 크기 초과', msg);
                      return;
                    }
                    try {
                      const text = await readDroppedTextFile(file);
                      await handleImportExternalFilter(text, file.name);
                    } catch (err) {
                      const msg = `필터 파일을 읽지 못했습니다: ${err instanceof Error ? err.message : String(err)}`;
                      setImportStatus(msg);
                      store?.pushToast('crimson', '필터 파일 읽기 실패', msg);
                    }
                  }}
                />
              </label>
              <span className="panel-hint">또는 앱 창 아무 곳에 .filter 파일을 끌어다 놓아도 미리 볼 수 있습니다.</span>
            </div>
            <textarea
              className="input mono"
              style={{ width: '100%', minHeight: 96, fontSize: 12 }}
              value={importFilterDraft}
              onChange={(e) => setImportFilterDraft(e.target.value)}
              placeholder={'Show\n  Class == "Stackable Currency"\n  BaseType == "Divine Orb"\n  SetFontSize 45\n  PlayEffect Red'}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!importFilterDraft.trim()}
                title={!importFilterDraft.trim() ? '먼저 .filter 내용을 붙여넣거나 파일을 선택해 주세요.' : undefined}
                onClick={() => handleImportExternalFilter()}
              >
                필터 불러오기 & 변경 비교
              </button>
              {importStatus && <span role="status" className="panel-hint">{importStatus}</span>}
            </div>
          </div>
        </details>

        <div className="equal-split">
          <div className="sub-card" style={{ padding: 12 }}>
            <strong>드롭 미리보기</strong>
            <textarea
              className="input"
              style={{ width: '100%', minHeight: 82, marginTop: 8 }}
              value={previewText}
              onChange={(event) => setPreviewText(event.target.value)}
              placeholder="아이템 정보를 직접 붙여넣으세요."
            />
            <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
              {previewItems.map((item, index) => {
                const decision = evaluateFilterAst(astDoc, item);
                return (
                  <div key={`${item.baseType}-${index}`} style={{ borderLeft: `4px solid ${decision.action === 'Show' ? 'var(--jade)' : '#d86c6c'}`, paddingLeft: 9 }}>
                    <strong>{decision.action === 'Show' ? '표시' : decision.action === 'Hide' ? '숨김' : '최소'} · {item.baseType || '베이스 미상'}</strong>
                    <div className="panel-hint">적용 규칙: {decision.ruleLabelKo}{decision.protected ? ' · 보호됨' : ''}</div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="sub-card" style={{ padding: 12 }}>
            <strong>게임에 필터 설치 · 다운로드</strong>
            <p className="panel-hint" style={{ marginTop: 4 }}>
              {isTauriRuntime()
                ? '① [PoE 2 폴더에 바로 설치] 클릭 → ② 게임 내 Esc → 설정 → 게임 → 아이템 필터 → ③ 새로고침 후 선택.'
                : '① 아래 버튼으로 .filter 다운로드 → ② 다운로드된 파일을 문서\\My Games\\Path of Exile 2\\ 폴더에 복사 → ③ 게임 내 Esc → 설정 → 게임 → 아이템 필터 새로고침 후 선택.'}
              {' '}실제 1.0 클라이언트 수동 로드는 아직 확인하지 않았으며, 적용 후 인게임에서 정상 불러와졌는지 확인해 주세요.
            </p>
            <input className="input" style={{ width: '100%' }} value={astFilename} onChange={(e) => setAstFilename(e.target.value)} aria-label="필터 파일명" />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              {isTauriRuntime() && (
                <button type="button" className="btn btn-primary" disabled={!astValidation.valid} onClick={() => void downloadAstFilter('poe2_dir')}>
                  <Download size={14} /> PoE 2 폴더에 바로 설치
                </button>
              )}
              <button type="button" className={`btn ${isTauriRuntime() ? '' : 'btn-primary'}`} disabled={!astValidation.valid} onClick={() => void downloadAstFilter('downloads')}>
                <Download size={14} /> .filter 파일 다운로드
              </button>
            </div>
            {astExportStatus && (
              <p
                role="status"
                className="panel-hint"
                style={{
                  marginTop: 6,
                  color: /^(?:저장 실패|저장 취소)/.test(astExportStatus) ? 'var(--crimson)' : 'var(--jade)',
                }}
              >
                {astExportStatus}
              </p>
            )}
          </div>
        </div>
      </div>
    </section>

    <section className="panel" aria-label="정식 출시 아이템 필터 변경사항" style={{ minWidth: 0, maxWidth: '100%' }}>
      <div className="panel-header" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <h2 className="panel-title">정식 출시 필터 베이스 사전 (필터 제작자용)</h2>
          <p className="panel-hint" style={{ margin: '4px 0 0' }}>
            GGG 공식 발표 기준 · 정확 일치 조건만 복사 · Show/Hide 동작은 포함하지 않음
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            void openAllowedExternalUrl(`https://pathofexile2.com/community/post/${officialLaunchData.source.postId}`);
          }}
        >
          GGG 원문
        </button>
      </div>

      <details open={isExpert} style={{ minWidth: 0, maxWidth: '100%' }}>
        <summary style={{ cursor: 'pointer', padding: '8px 16px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
          공식 1.0 베이스 변경 목록 펼치기 / 접기
        </summary>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, maxWidth: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', minWidth: 0, maxWidth: '100%' }}>
          <div className="segmented" role="tablist" aria-label="출시 변경 종류" style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
            {FILTER_SECTIONS.map((section) => (
              <button
                key={section}
                type="button"
                role="tab"
                aria-selected={activeSection === section}
                className={`segmented-btn ${activeSection === section ? 'active' : ''}`}
                onClick={() => setActiveSection(section)}
              >
                {SECTION_LABELS[section]}
              </button>
            ))}
          </div>
          <label style={{ position: 'relative', minWidth: 0, flex: '1 1 220px', maxWidth: '100%' }}>
            <span className="sr-only">베이스 이름 검색</span>
            <Search
              size={14}
              aria-hidden="true"
              style={{ position: 'absolute', left: 10, top: 9, color: 'var(--text-muted)' }}
            />
            <input
              className="input"
              style={{ width: '100%', paddingLeft: 31 }}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="영문 베이스 이름 검색"
            />
          </label>
        </div>

        {activeSection === 'Renamed Items' && (
          <p className="panel-hint" style={{ margin: 0 }}>
            이름 변경 항목은 화살표 오른쪽의 현재 베이스 이름을 복사합니다.
          </p>
        )}
        {activeSection === 'Removed Items' && (
          <p className="panel-hint" style={{ margin: 0, color: 'var(--gold)' }}>
            삭제 항목은 기존 필터에서 낡은 조건을 찾는 점검용입니다. 게임에 표시할 신규 규칙으로 추가하지 마세요.
          </p>
        )}

        {groups.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8, minWidth: 0, maxWidth: '100%' }}>
            {groups.map((group) => {
              const groupCondition = buildOfficialLaunchFilterCondition(group);
              const groupKey = `group:${group.id}`;
              return (
                <article key={group.id} className="sub-card" style={{ padding: '10px 12px', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}>
                    <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                      <strong style={{ fontSize: 13.5 }}>{group.category}</strong>
                      <span className="panel-hint num" style={{ marginLeft: 8 }}>{group.entries.length}개</span>
                    </div>
                    {groupCondition ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ maxWidth: '100%' }}
                        onClick={() => void copyCondition(groupCondition, groupKey, group.category)}
                      >
                        {copiedKey === groupKey ? <Check size={12} /> : <Copy size={12} />}
                        {copiedKey === groupKey ? '복사됨' : (group.filterField === 'Class' ? '클래스 조건 복사' : '표시된 항목 조건 복사')}
                      </button>
                    ) : (
                      <span className="tag tag-gold">점검 전용 · 복사 안 함</span>
                    )}
                  </div>
                  {groupCondition && (
                    <code className="mono" style={{ display: 'block', marginTop: 7, fontSize: 11.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                      {groupCondition}
                    </code>
                  )}
                  <details open={normalizedQuery.length > 0} style={{ marginTop: 8, minWidth: 0, maxWidth: '100%' }}>
                    <summary className="panel-hint" style={{ cursor: 'pointer' }}>개별 항목 보기</summary>
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 5, marginTop: 8, minWidth: 0 }}>
                      {group.entries.map((entry, entryIndex) => {
                        const entryCondition = buildOfficialLaunchFilterCondition(group, entry);
                        const entryKey = `${group.id}:${entryIndex}:${entry.id}`;
                        return (
                          <div
                            key={entryKey}
                            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, minWidth: 0, maxWidth: '100%' }}
                            title={entry.literal}
                          >
                            <span style={{ minWidth: 0, fontSize: 12.5, overflowWrap: 'anywhere' }}>
                              {entryLabel(entry)}
                              <span className="panel-hint" style={{ marginLeft: 7 }}>{statusLabel(entry)}</span>
                            </span>
                            {entryCondition && (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                aria-label={`${entry.name} 정확 일치 조건 복사`}
                                onClick={() => void copyCondition(entryCondition, entryKey, entry.name)}
                              >
                                {copiedKey === entryKey ? <Check size={12} /> : <Copy size={12} />}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </details>
                </article>
              );
            })}
          </div>
        ) : (
          <div style={{ padding: 14, textAlign: 'center', color: 'var(--text-muted)' }}>
            일치하는 공식 베이스 이름이 없습니다.
          </div>
        )}
        </div>
      </details>
    </section>
    </>
  );
}
