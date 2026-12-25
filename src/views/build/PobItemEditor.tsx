import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownWideNarrow, Loader2, Search, X } from 'lucide-react';
import { NumericInput } from '../../components/NumericInput';
import { useDismiss } from '../../components/useDismiss';
import { useModalFocus } from '../../components/useModalFocus';
import {
  BLOODMARKED_MOD_KO_BY_ID,
  defaultGrantedSkillLevelForItemLevel,
  findBloodforgedDirectBySkillName,
  findBloodforgedTriggerBySkillName,
} from '../../data/bloodforgedSkills';
import { pobStatLabelKo } from '../../data/pobLabelsKo';
import { activeGearSet } from '../../engine/activeGear';
import { toPob2EnglishItemText } from '../../engine/trade2ItemToPob';
import { loadTradeStatDictionary } from '../../services/tradeStatDictionary';
import type { AppStore } from '../../store/useAppStore';
import type { GearSlotId } from '../../types/pob2';
import type {
  PobAffixFamily,
  PobBloodmarkedMod,
  PobBloodmarkedPick,
  PobCraftedAffix,
  PobCraftResult,
  PobEquippedItem,
  PobItemAffixes,
  PobItemBase,
  PobItemLine,
  PobItemSwapPower,
  PobItemType,
  PobRareTemplate,
  PobUniqueEntry,
} from '../../types/pobPrecise';
import { fmtInt, fmtSigned } from './pobFormat';
import { POB_SLOT_OF_GEAR, pobItemTypeKo, pobSlotKo } from './pobSlots';

interface Props {
  store: AppStore;
  slotId: GearSlotId;
  onClose: () => void;
}

type SourceTab = 'craft' | 'unique' | 'template' | 'paste';

const TABS: Array<{ id: SourceTab; labelKo: string }> = [
  { id: 'craft', labelKo: '베이스 제작' },
  { id: 'unique', labelKo: '고유 아이템' },
  { id: 'template', labelKo: '희귀 템플릿' },
  { id: 'paste', labelKo: '텍스트 붙여넣기' },
];

/** The stats a swap is judged by, in display order. `pct` marks values that are already percentages. */
const COMPARE_STATS: Array<{ stat: string; labelKo: string; pct?: boolean; digits?: number }> = [
  { stat: 'CombinedDPS', labelKo: 'DPS', digits: 1 },
  { stat: 'AverageDamage', labelKo: '평균 피해', digits: 1 },
  { stat: 'Speed', labelKo: '초당 사용', digits: 2 },
  { stat: 'CritChance', labelKo: '치명타 확률', pct: true, digits: 1 },
  { stat: 'Life', labelKo: '생명력' },
  { stat: 'EnergyShield', labelKo: '에너지 보호막' },
  { stat: 'Mana', labelKo: '마나' },
  { stat: 'Spirit', labelKo: '정신력' },
  { stat: 'TotalEHP', labelKo: '유효 생명력' },
  { stat: 'Armour', labelKo: '방어도' },
  { stat: 'Evasion', labelKo: '회피' },
  { stat: 'FireResist', labelKo: '화염 저항', pct: true },
  { stat: 'ColdResist', labelKo: '냉기 저항', pct: true },
  { stat: 'LightningResist', labelKo: '번개 저항', pct: true },
  { stat: 'ChaosResist', labelKo: '카오스 저항', pct: true },
  { stat: 'PhysicalMaximumHitTaken', labelKo: '물리 최대 피격' },
  { stat: 'Str', labelKo: '힘' },
  { stat: 'Dex', labelKo: '민첩' },
  { stat: 'Int', labelKo: '지능' },
  { stat: 'EffectiveMovementSpeedMod', labelKo: '이동 속도 배율', digits: 2 },
];

const RANK_METRICS: Array<{ stat: string; labelKo: string }> = [
  { stat: 'CombinedDPS', labelKo: 'DPS' },
  { stat: 'TotalEHP', labelKo: '유효 생명력' },
  { stat: 'Life', labelKo: '생명력' },
  { stat: 'EnergyShield', labelKo: '에너지 보호막' },
];

const RARITY_CLASS: Record<string, string> = { UNIQUE: 'is-unique', RARE: 'is-rare', MAGIC: 'is-magic', NORMAL: 'is-normal' };

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function ItemLines({ title, lines }: { title: string; lines: PobItemLine[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="pobx-item-lines" aria-label={title}>
      {lines.map((line, i) => (
        <div key={i} className={`pobx-item-line ${line.supported ? '' : 'is-unsupported'}`}>
          <span>{line.line}</span>
          {line.tier ? (
            <span className="pobx-item-tier num" title={line.affixName ?? undefined}>
              T{line.tier}
            </span>
          ) : null}
          {!line.supported && (
            <span className="pobx-item-flag" title="PoB2가 읽지 못해 계산에 들어가지 않는 줄">
              <AlertTriangle size={11} /> 계산 제외
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function AffixPicker({
  title,
  families,
  picked,
  max,
  onChange,
}: {
  title: string;
  families: PobAffixFamily[];
  picked: PobCraftedAffix[];
  max: number;
  onChange: (next: PobCraftedAffix[]) => void;
}) {
  const tierOf = (modId: string) => {
    for (const family of families) {
      const tier = family.tiers.find((t) => t.modId === modId);
      if (tier) return { family, tier };
    }
    return null;
  };
  const usedGroups = new Set(picked.map((p) => tierOf(p.modId)?.family.group));
  const free = families.filter((family) => !usedGroups.has(family.group));
  return (
    <div className="pobx-affix">
      <div className="pobx-affix-head">
        <span className="pobx-affix-title">{title}</span>
        <span className="pobx-count num">
          {picked.length} / {max}
        </span>
      </div>
      {picked.map((entry, index) => {
        const found = tierOf(entry.modId);
        if (!found) return null;
        return (
          <div key={entry.modId} className="pobx-affix-row">
            <div className="pobx-affix-line">
              <span className="pobx-affix-text">{found.tier.lines.join(' / ')}</span>
              <button
                type="button"
                className="pobx-config-reset"
                aria-label="옵션 제거"
                onClick={() => onChange(picked.filter((_, i) => i !== index))}
              >
                <X size={12} />
              </button>
            </div>
            <div className="pobx-affix-controls">
              <select
                className="select pobx-affix-tier"
                aria-label="옵션 티어"
                value={entry.modId}
                onChange={(e) => onChange(picked.map((p, i) => (i === index ? { ...p, modId: e.target.value } : p)))}
              >
                {found.family.tiers.map((tier) => (
                  <option key={tier.modId} value={tier.modId}>
                    T{tier.tier} · {tier.affix} · 아이템 레벨 {tier.level}
                  </option>
                ))}
              </select>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={entry.roll}
                aria-label="옵션 수치"
                onChange={(e) =>
                  onChange(picked.map((p, i) => (i === index ? { ...p, roll: Number(e.target.value) } : p)))
                }
              />
              <span className="pobx-affix-roll num">{Math.round(entry.roll * 100)}%</span>
            </div>
          </div>
        );
      })}
      {picked.length < max && (
        <select
          className="select"
          aria-label={`${title} 추가`}
          value=""
          onChange={(e) => {
            const family = families.find((f) => f.group === e.target.value);
            const best = family?.tiers[0];
            if (best) onChange([...picked, { modId: best.modId, roll: 0.5 }]);
          }}
        >
          <option value="">+ {title} 추가 (최고 티어로 시작)</option>
          {free.map((family) => (
            <option key={family.group} value={family.group}>
              {family.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export function BloodmarkedPicker({
  options,
  picked,
  itemLevel,
  onChange,
}: {
  options: PobBloodmarkedMod[];
  picked: PobBloodmarkedPick[];
  itemLevel: number;
  onChange: (next: PobBloodmarkedPick[]) => void;
}) {
  if (options.length === 0 && picked.length === 0) return null;
  const byId = new Map(options.map((entry) => [entry.modId, entry]));
  const pickedIds = new Set(picked.map((p) => p.modId));
  const free = options.filter((opt) => !pickedIds.has(opt.modId));
  const defaultSkillLevel = defaultGrantedSkillLevelForItemLevel(itemLevel);
  const labelFor = (opt: PobBloodmarkedMod): string => {
    const ko = BLOODMARKED_MOD_KO_BY_ID[opt.modId];
    const prefix = opt.grantedSkillName ? '[스킬 부여] ' : '';
    return ko ? `${prefix}${ko}` : `${prefix}${opt.lines.join(' / ')}`;
  };
  return (
    <div className="pobx-affix" aria-label="혈흔 (피 약병) 옵션">
      <div className="pobx-affix-head">
        <span className="pobx-affix-title">혈흔 (피 약병 · 분열)</span>
        <span className="pobx-count num">{picked.length} / 1</span>
      </div>
      {picked.map((entry, index) => {
        const mod = byId.get(entry.modId);
        if (!mod) {
          return (
            <div key={entry.modId} className="pobx-affix-row">
              <div className="pobx-affix-line">
                <span className="pobx-affix-text">
                  {BLOODMARKED_MOD_KO_BY_ID[entry.modId] ?? entry.modId}
                  <span style={{ color: '#f29b9b', marginLeft: 6, fontSize: 11 }}>
                    (아이템 레벨 {itemLevel}에서 적용 불가 · 레벨을 65 이상으로 올리거나 제거하세요)
                  </span>
                </span>
                <button
                  type="button"
                  className="pobx-config-reset"
                  aria-label="혈흔 옵션 제거"
                  onClick={() => onChange(picked.filter((_, i) => i !== index))}
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          );
        }
        const hasRange = mod.lines.some((line) => /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/.test(line));
        const trig = mod.grantedSkillName ? findBloodforgedTriggerBySkillName(mod.grantedSkillName) : null;
        const direct = !trig && mod.grantedSkillName ? findBloodforgedDirectBySkillName(mod.grantedSkillName) : null;
        const skillNameKo = trig?.grantedSkillNameKo ?? direct?.grantedSkillNameKo ?? mod.grantedSkillName;
        const supportsCustomLevel = Boolean(mod.grantedSkillId);
        return (
          <div key={entry.modId} className="pobx-affix-row">
            <div className="pobx-affix-line">
              <span className="pobx-affix-text">
                {BLOODMARKED_MOD_KO_BY_ID[mod.modId] ?? mod.lines.join(' / ')}
                {skillNameKo && (
                  <span style={{ color: 'var(--gold-bright)', marginLeft: 6, fontSize: 11 }}>
                    ({skillNameKo} 스킬 부여)
                  </span>
                )}
              </span>
              <button
                type="button"
                className="pobx-config-reset"
                aria-label="혈흔 옵션 제거"
                onClick={() => onChange(picked.filter((_, i) => i !== index))}
              >
                <X size={12} />
              </button>
            </div>
            {(supportsCustomLevel || hasRange) && (
              <div className="pobx-affix-controls">
                {supportsCustomLevel && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5 }}>
                    <span className="pobx-muted">부여 스킬 레벨</span>
                    <NumericInput
                      className="input num"
                      style={{ width: 62, height: 26 }}
                      integer
                      min={1}
                      max={20}
                      emptyFallback={defaultSkillLevel}
                      aria-label="혈흔 부여 스킬 레벨"
                      value={entry.skillLevel ?? defaultSkillLevel}
                      onChangeValue={(skillLevel) =>
                        onChange(picked.map((p, i) => (i === index ? { ...p, skillLevel } : p)))
                      }
                    />
                  </label>
                )}
                {hasRange && (
                  <>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={entry.roll ?? 0.5}
                      aria-label="혈흔 옵션 수치"
                      onChange={(e) =>
                        onChange(picked.map((p, i) => (i === index ? { ...p, roll: Number(e.target.value) } : p)))
                      }
                    />
                    <span className="pobx-affix-roll num">{Math.round((entry.roll ?? 0.5) * 100)}%</span>
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
      {picked.length < 1 && free.length > 0 && (
        <select
          className="select"
          aria-label="혈흔 옵션 추가"
          value=""
          onChange={(e) => {
            const mod = byId.get(e.target.value);
            if (!mod) return;
            onChange([
              ...picked,
              {
                modId: mod.modId,
                roll: 0.5,
                ...(mod.grantedSkillId ? { skillLevel: defaultSkillLevel } : {}),
              },
            ]);
          }}
        >
          <option value="">+ 혈흔 / 무기 부여 스킬 추가 (예: 원소 방출)</option>
          {free.map((opt) => (
            <option key={opt.modId} value={opt.modId}>
              {labelFor(opt)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export function PobItemEditor({ store, slotId, onClose }: Props) {
  const precise = store.pobPrecise;
  const activeSetIdx = activeGearSet(store.pob2State);
  const baseSlot = POB_SLOT_OF_GEAR[slotId];
  const pobSlot =
    slotId === 'weapon' || slotId === 'offhand'
      ? `${baseSlot}${['', ' Swap', ' Set 3'][activeSetIdx - 1] ?? ''}`
      : baseSlot;
  const dbQuerySlot = pobSlot.endsWith(' Set 3') ? baseSlot : pobSlot;
  const draftReqRef = useRef(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDismiss(true, onClose, null);
  useModalFocus(true, dialogRef);

  const [tab, setTab] = useState<SourceTab>('craft');
  const [draft, setDraft] = useState<PobCraftResult | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [swap, setSwap] = useState<PobItemSwapPower | null>(null);
  const [swapError, setSwapError] = useState<string | null>(null);

  const [types, setTypes] = useState<PobItemType[]>([]);
  const [itemType, setItemType] = useState<string>('');
  const [bases, setBases] = useState<PobItemBase[]>([]);
  const [baseQuery, setBaseQuery] = useState('');
  const [baseName, setBaseName] = useState<string>('');
  const [affixes, setAffixes] = useState<PobItemAffixes | null>(null);
  const [itemLevel, setItemLevel] = useState(82);
  const patchMode = store.pob2State.patchMode ?? (store.pob2State.treeVersion === '1_0' ? '1.0' : '0.5');
  const maxQuality = patchMode === '1.0' ? 50 : 40;
  const [requestedQuality, setQuality] = useState(20);
  const quality = Math.min(requestedQuality, maxQuality);
  const [prefixes, setPrefixes] = useState<PobCraftedAffix[]>([]);
  const [suffixes, setSuffixes] = useState<PobCraftedAffix[]>([]);
  const [bloodmarked, setBloodmarked] = useState<PobBloodmarkedPick[]>([]);
  const [customLinesText, setCustomLinesText] = useState('');
  const [craftName, setCraftName] = useState('');

  const [uniques, setUniques] = useState<PobUniqueEntry[]>([]);
  const [templates, setTemplates] = useState<PobRareTemplate[]>([]);
  const [listQuery, setListQuery] = useState('');
  const [rankMetric, setRankMetric] = useState('CombinedDPS');
  const [ranking, setRanking] = useState<Record<string, number> | null>(null);
  const [rankProgress, setRankProgress] = useState<{ done: number; total: number } | null>(null);
  const rankRun = useRef(0);

  const [pasteText, setPasteText] = useState('');
  const [rollDrafts, setRollDrafts] = useState<Record<string, number>>({});

  const { withBuild } = precise;
  const epoch = precise.view.epoch;

  useEffect(() => {
    let cancelled = false;
    withBuild(async (call) => ({
      all: await call<PobItemType[]>('itemTypes'),
      equipped: await call<PobEquippedItem[]>('equippedItems'),
    }))
      .then(({ all, equipped }) => {
        if (cancelled) return;
        const fitting = all.filter((t) => t.slots.includes(pobSlot) || t.slots.includes(baseSlot));
        setTypes(fitting);
        // Default to the currently equipped item type.
        const worn = equipped.find((item) => item.slot === pobSlot)?.type;
        const start = fitting.find((t) => t.type === worn) ?? fitting[0];
        setItemType((current) => (fitting.some((t) => t.type === current) ? current : (start?.type ?? '')));
      })
      .catch((err: unknown) => !cancelled && setDraftError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, [withBuild, pobSlot, baseSlot]);

  useEffect(() => {
    if (!itemType) return;
    let cancelled = false;
    withBuild((call) => call<{ bases: PobItemBase[] }>('itemBases', { type: itemType, limit: 400 }))
      .then((res) => {
        if (cancelled) return;
        const visible = res.bases.filter((b) => !b.hidden).sort((a, b) => (b.levelReq ?? 0) - (a.levelReq ?? 0));
        setBases(visible);
        setBaseName((current) => (visible.some((b) => b.name === current) ? current : (visible[0]?.name ?? '')));
      })
      .catch((err: unknown) => !cancelled && setDraftError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, [withBuild, itemType]);

  useEffect(() => {
    setPrefixes([]);
    setSuffixes([]);
    setBloodmarked([]);
  }, [baseName]);

  useEffect(() => {
    if (!baseName) return;
    let cancelled = false;
    withBuild((call) => call<PobItemAffixes>('itemAffixes', { baseName, itemLevel }))
      .then((res) => !cancelled && setAffixes(res))
      .catch((err: unknown) => !cancelled && setDraftError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, [withBuild, baseName, itemLevel]);

  const customLines = useMemo(
    () =>
      customLinesText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    [customLinesText],
  );

  const eligibleBloodmarked = useMemo(() => {
    if (bloodmarked.length === 0) return [];
    if (!affixes) return bloodmarked;
    const allowed = new Set((affixes.bloodmarked ?? []).map((opt) => opt.modId));
    return bloodmarked.filter((entry) => allowed.has(entry.modId));
  }, [affixes, bloodmarked]);

  useEffect(() => {
    if (tab !== 'craft' || !baseName) return;
    let cancelled = false;
    const reqId = ++draftReqRef.current;
    setBusy(true);
    const hasMods = prefixes.length + suffixes.length + eligibleBloodmarked.length + customLines.length > 0;
    const timer = setTimeout(() => {
      withBuild((call) =>
        call<PobCraftResult>('craftItem', {
          baseName,
          rarity: hasMods ? 'RARE' : 'NORMAL',
          // PoB2 keeps only ASCII in a crafted item's name, and calls an unnamed rare "New Item".
          name:
            craftName.replace(/[^\x20-\x7e]/g, '').trim() ||
            (hasMods ? `Crafted ${baseName}` : undefined),
          itemLevel,
          quality,
          patchMode,
          prefixes,
          suffixes,
          ...(eligibleBloodmarked.length > 0 ? { bloodmarked: eligibleBloodmarked } : {}),
          ...(customLines.length > 0 ? { customLines } : {}),
        }),
      )
        .then((res) => {
          if (cancelled || draftReqRef.current !== reqId) return;
          setDraft(res);
          setDraftError(null);
        })
        .catch((err: unknown) => !cancelled && draftReqRef.current === reqId && setDraftError(errorText(err)))
        .finally(() => !cancelled && draftReqRef.current === reqId && setBusy(false));
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setBusy(false);
    };
  }, [tab, withBuild, baseName, itemLevel, quality, patchMode, prefixes, suffixes, eligibleBloodmarked, customLines, craftName]);

  useEffect(() => {
    if (tab !== 'unique' && tab !== 'template') return;
    let cancelled = false;
    const job =
      tab === 'unique'
        ? withBuild((call) => call<{ uniques: PobUniqueEntry[] }>('uniques', { slot: dbQuerySlot, limit: 400 })).then(
            (res) => !cancelled && setUniques(res.uniques),
          )
        : withBuild((call) =>
            call<{ templates: PobRareTemplate[] }>('rareTemplates', { slot: dbQuerySlot, limit: 400 }),
          ).then((res) => !cancelled && setTemplates(res.templates));
    job.catch((err: unknown) => !cancelled && setDraftError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, [tab, withBuild, dbQuerySlot]);

  const draftRaw = draft?.raw ?? null;
  useEffect(() => {
    setRollDrafts({});
  }, [draftRaw]);
  useEffect(() => {
    if (!draftRaw) {
      setSwap(null);
      return;
    }
    let cancelled = false;
    withBuild((call) => call<PobItemSwapPower>('itemSwapPower', { slot: pobSlot, raw: draftRaw }))
      .then((res) => {
        if (cancelled) return;
        setSwap(res);
        setSwapError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSwap(null);
        setSwapError(errorText(err));
      });
    return () => {
      cancelled = true;
    };
  }, [withBuild, draftRaw, pobSlot, epoch]);

  const pickFromDb = (method: 'uniqueItem' | 'rareTemplate', key: string) => {
    const reqId = ++draftReqRef.current;
    setBusy(true);
    withBuild((call) => call<PobCraftResult>(method, { name: key }))
      .then((res) => {
        if (draftReqRef.current !== reqId) return;
        setDraft(res);
        setDraftError(null);
      })
      .catch((err: unknown) => draftReqRef.current === reqId && setDraftError(errorText(err)))
      .finally(() => draftReqRef.current === reqId && setBusy(false));
  };

  const parsePasted = () => {
    const raw = pasteText.trim();
    if (!raw) return;
    const reqId = ++draftReqRef.current;
    setBusy(true);
    loadTradeStatDictionary()
      .then((dict) => dict.entries)
      .catch(() => undefined)
      .then((dictEntries) => {
        const normalized = toPob2EnglishItemText(raw, dictEntries);
        return withBuild((call) => call<PobCraftResult['parsed']>('parseItem', { raw: normalized }));
      })
      .then((parsed) => {
        if (draftReqRef.current !== reqId) return;
        if (!parsed.ok) {
          setDraft(null);
          setDraftError(parsed.error ?? 'PoB2가 이 텍스트를 아이템으로 읽지 못했습니다.');
          return;
        }
        setDraft({ raw: parsed.raw, parsed });
        setDraftError(null);
      })
      .catch((err: unknown) => draftReqRef.current === reqId && setDraftError(errorText(err)))
      .finally(() => draftReqRef.current === reqId && setBusy(false));
  };

  const setRoll = (section: 'implicit' | 'explicit', lineIndex: number, roll: number) => {
    if (!draft) return;
    const reqId = ++draftReqRef.current;
    withBuild((call) =>
      call<PobCraftResult>('setItemRolls', { raw: draft.raw, rolls: [{ section, lineIndex, roll }] }),
    )
      .then((res) => {
        if (draftReqRef.current !== reqId) return;
        setDraft(res);
      })
      .catch((err: unknown) => draftReqRef.current === reqId && setDraftError(errorText(err)));
  };

  const rankUniques = () => {
    const list = uniques;
    if (list.length === 0) return;
    const run = ++rankRun.current;
    setRanking({});
    setRankProgress({ done: 0, total: list.length });
    void (async () => {
      const scores: Record<string, number> = {};
      for (let i = 0; i < list.length; i += 1) {
        if (rankRun.current !== run) return;
        const entry = list[i];
        try {
          const result = await withBuild(async (call) => {
            const item = await call<PobCraftResult>('uniqueItem', { name: entry.key });
            return call<PobItemSwapPower>('itemSwapPower', { slot: pobSlot, raw: item.raw });
          });
          if (rankRun.current !== run) return;
          scores[entry.key] = result.deltas[rankMetric] ?? 0;
        } catch {
          if (rankRun.current !== run) return;
          // An item PoB2 cannot build for this slot gets no score.
        }
        if ((i + 1) % 8 === 0 || i === list.length - 1) {
          if (rankRun.current !== run) return;
          setRanking({ ...scores });
          setRankProgress({ done: i + 1, total: list.length });
        }
      }
      if (rankRun.current === run) setRankProgress(null);
    })();
  };

  useEffect(() => {
    rankRun.current += 1;
    setRanking(null);
    setRankProgress(null);
  }, [epoch, rankMetric, pobSlot]);

  useEffect(() => () => {
    rankRun.current += 1;
  }, []);

  const needle = listQuery.trim().toLowerCase();
  const shownBases = useMemo(() => {
    const q = baseQuery.trim().toLowerCase();
    return q ? bases.filter((b) => b.name.toLowerCase().includes(q)) : bases;
  }, [bases, baseQuery]);
  const shownUniques = useMemo(() => {
    const list = needle
      ? uniques.filter((u) => `${u.name} ${u.baseName}`.toLowerCase().includes(needle))
      : [...uniques];
    if (ranking) list.sort((a, b) => (ranking[b.key] ?? -Infinity) - (ranking[a.key] ?? -Infinity));
    return list;
  }, [uniques, needle, ranking]);
  const shownTemplates = useMemo(
    () => (needle ? templates.filter((t) => `${t.name} ${t.baseName}`.toLowerCase().includes(needle)) : templates),
    [templates, needle],
  );

  const parsed = draft?.parsed ?? null;
  const rollLines = parsed
    ? [
        ...parsed.implicitLines.map((line, i) => ({ line, section: 'implicit' as const, index: i + 1 })),
        ...parsed.explicitLines.map((line, i) => ({ line, section: 'explicit' as const, index: i + 1 })),
      ].filter((entry) => entry.line.rangeLine && typeof entry.line.range === 'number' && !entry.line.modId)
    : [];
  const changed = swap ? COMPARE_STATS.filter((row) => Math.abs(swap.deltas[row.stat] ?? 0) > 1e-9) : [];
  const rankLabel = RANK_METRICS.find((m) => m.stat === rankMetric)?.labelKo ?? rankMetric;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="pobx-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`${pobSlotKo(pobSlot)} PoB2 아이템 편집기`}
      >
        <header className="pobx-modal-head">
          <div>
            <h2 className="pobx-modal-title">
              PoB2 아이템 편집기 · {pobSlotKo(pobSlot)}
              {store.displayPrefs?.uiMode === 'simple' && (
                <span className="tag tag-quiet" style={{ marginLeft: 8, fontSize: 11, verticalAlign: 1 }}>
                  영문 고급
                </span>
              )}
            </h2>
            <p className="pobx-muted">PoB2의 아이템 데이터로 만들고, 지금 빌드에 장착했을 때의 변화를 바로 계산합니다.</p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="편집기 닫기">
            <X size={15} />
          </button>
        </header>

        <div className="pobx-modal-body">
          <div className="pobx-modal-source">
            <div className="segmented" role="tablist" aria-label="아이템을 만드는 방법">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  className={`segmented-btn ${tab === t.id ? 'active' : ''}`}
                  onClick={() => {
                    setTab(t.id);
                    setListQuery('');
                    setDraftError(null);
                    setSwapError(null);
                    setBusy(false);
                  }}
                >
                  {t.labelKo}
                </button>
              ))}
            </div>

            {tab === 'craft' && (
              <div className="pobx-craft">
                <div className="pobx-craft-grid">
                  <label className="pobx-vfield">
                    <span className="pobx-field-label">종류</span>
                    <select className="select" value={itemType} onChange={(e) => setItemType(e.target.value)}>
                      {types.map((t) => (
                        <option key={t.type} value={t.type}>
                          {pobItemTypeKo(t.type)} ({t.count - t.hiddenCount})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="pobx-vfield">
                    <span className="pobx-field-label">아이템 레벨</span>
                    <NumericInput
                      className="input num"
                      integer
                      min={1}
                      max={100}
                      emptyFallback={1}
                      commitOnChange={false}
                      value={itemLevel}
                      onChangeValue={setItemLevel}
                    />
                  </label>
                  <label className="pobx-vfield">
                    <span className="pobx-field-label">퀄리티</span>
                    <NumericInput
                      className="input num"
                      integer
                      min={0}
                      max={maxQuality}
                      emptyFallback={0}
                      value={quality}
                      onChangeValue={setQuality}
                    />
                  </label>
                </div>
                <label className="pobx-vfield">
                  <span className="pobx-field-label">베이스 ({shownBases.length}종)</span>
                  <div className="pobx-search" style={{ maxWidth: 'none' }}>
                    <Search size={13} aria-hidden />
                    <input
                      className="input"
                      type="search"
                      value={baseQuery}
                      placeholder="베이스 이름 검색 (영문)"
                      onChange={(e) => setBaseQuery(e.target.value)}
                    />
                  </div>
                </label>
                <ul className="pobx-dblist-rows pobx-baselist" role="listbox" aria-label="베이스 선택">
                  {shownBases.map((b) => (
                    <li key={b.id} role="option" aria-selected={b.name === baseName}>
                      <button
                        type="button"
                        className={`pobx-dbrow is-compact ${b.name === baseName ? 'is-selected' : ''}`}
                        onClick={() => setBaseName(b.name)}
                      >
                        <span className="pobx-dbrow-name">{b.name}</span>
                        <span className="pobx-dbrow-base num">요구 레벨 {b.levelReq ?? 1}</span>
                      </button>
                    </li>
                  ))}
                  {shownBases.length === 0 && <li className="pobx-muted" style={{ padding: '8px 11px' }}>일치하는 베이스가 없습니다.</li>}
                </ul>
                <label className="pobx-vfield">
                  <span className="pobx-field-label">이름 (영문, 비우면 자동)</span>
                  <input className="input" value={craftName} maxLength={60} onChange={(e) => setCraftName(e.target.value)} placeholder="예: Storm Wand (비우면 자동 이름)" />
                  {/[^\x20-\x7e]/.test(craftName) && (
                    <span className="pobx-muted" style={{ fontSize: 11, color: 'var(--gold)' }}>
                      PoB2 엔진은 영문 아이템 이름만 지원해 한글 문자는 자동 영문 이름으로 대체됩니다.
                    </span>
                  )}
                </label>
                {affixes && (
                  <>
                    <AffixPicker
                      title="접두"
                      families={affixes.prefixes}
                      picked={prefixes}
                      max={affixes.maxPrefixes}
                      onChange={setPrefixes}
                    />
                    <AffixPicker
                      title="접미"
                      families={affixes.suffixes}
                      picked={suffixes}
                      max={affixes.maxSuffixes}
                      onChange={setSuffixes}
                    />
                    <BloodmarkedPicker
                      options={affixes.bloodmarked ?? []}
                      picked={bloodmarked}
                      itemLevel={itemLevel}
                      onChange={setBloodmarked}
                    />
                  </>
                )}
                <label className="pobx-vfield">
                  <span className="pobx-field-label">직접 옵션 / 스킬 부여 줄 추가 (영문 PoB2 문구)</span>
                  <textarea
                    className="textarea mono"
                    rows={2}
                    aria-label="직접 옵션 줄 추가"
                    placeholder={'Grants Skill: Level 19 Elemental Discharge\n+3 to Level of all Spell Skills'}
                    value={customLinesText}
                    onChange={(e) => setCustomLinesText(e.target.value)}
                  />
                </label>
              </div>
            )}

            {(tab === 'unique' || tab === 'template') && (
              <div className="pobx-dblist">
                <div className="pobx-sheet-toolbar">
                  <div className="pobx-search" style={{ maxWidth: 'none' }}>
                    <Search size={13} aria-hidden />
                    <input
                      className="input"
                      type="search"
                      value={listQuery}
                      placeholder="이름 또는 베이스 검색 (영문)"
                      onChange={(e) => setListQuery(e.target.value)}
                    />
                  </div>
                </div>
                {tab === 'unique' && (
                  <div className="pobx-sheet-toolbar">
                    <label className="pobx-field">
                      <span className="pobx-field-label">순위 기준</span>
                      <select className="select" value={rankMetric} onChange={(e) => setRankMetric(e.target.value)}>
                        {RANK_METRICS.map((m) => (
                          <option key={m.stat} value={m.stat}>
                            {m.labelKo}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={rankProgress !== null || uniques.length === 0}
                      onClick={rankUniques}
                    >
                      {rankProgress ? (
                        <>
                          <Loader2 size={12} className="spin" /> {rankProgress.done} / {rankProgress.total}
                        </>
                      ) : (
                        <>
                          <ArrowDownWideNarrow size={13} /> 이 빌드 기준으로 {uniques.length}종 순위 매기기
                        </>
                      )}
                    </button>
                  </div>
                )}
                <ul className="pobx-dblist-rows">
                  {tab === 'unique' &&
                    shownUniques.map((u) => {
                      const score = ranking?.[u.key];
                      return (
                        <li key={u.key}>
                          <button type="button" className="pobx-dbrow" onClick={() => pickFromDb('uniqueItem', u.key)}>
                            <span className="pobx-dbrow-name is-unique">{u.name}</span>
                            <span className="pobx-dbrow-base">
                              {u.baseName} · 레벨 {u.levelReq ?? 1}
                            </span>
                            {score !== undefined && (
                              <span className={`pobx-dbrow-score num ${score > 0 ? 'is-up' : score < 0 ? 'is-down' : ''}`}>
                                {rankLabel} {fmtSigned(score, 1)}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  {tab === 'template' &&
                    shownTemplates.map((t) => (
                      <li key={t.key}>
                        <button type="button" className="pobx-dbrow" onClick={() => pickFromDb('rareTemplate', t.key)}>
                          <span className="pobx-dbrow-name is-rare">{t.name}</span>
                          <span className="pobx-dbrow-base">
                            {t.baseName} · 레벨 {t.levelReq ?? 1}
                          </span>
                        </button>
                      </li>
                    ))}
                </ul>
                {tab === 'unique' && shownUniques.length === 0 && <p className="pobx-muted">이 슬롯에 맞는 고유 아이템이 없습니다.</p>}
                {tab === 'template' && shownTemplates.length === 0 && (
                  <p className="pobx-muted">이 슬롯에 맞는 희귀 템플릿이 없습니다.</p>
                )}
              </div>
            )}

            {tab === 'paste' && (
              <div className="pobx-craft">
                <p className="pobx-muted">
                  게임에서 아이템 위에 마우스를 두고 Ctrl+C로 복사한 한글·영문 텍스트나 Path of Building 아이템 텍스트를 붙여 넣으세요.
                </p>
                <textarea
                  className="textarea mono"
                  rows={12}
                  value={pasteText}
                  placeholder={'Rarity: RARE\nDoom Crown\nAncestral Tiara\n...'}
                  aria-label="아이템 텍스트"
                  onChange={(e) => setPasteText(e.target.value)}
                />
                <button type="button" className="btn btn-sm" disabled={!pasteText.trim() || busy} onClick={parsePasted}>
                  PoB2로 읽기
                </button>
              </div>
            )}
          </div>

          <div className="pobx-modal-preview">
            {draftError && <p className="pobx-error">{draftError}</p>}
            {!parsed && !draftError && <p className="pobx-muted">왼쪽에서 아이템을 고르면 미리보기와 장착 비교가 표시됩니다.</p>}
            {parsed && (
              <>
                <article className={`pobx-item-card ${RARITY_CLASS[parsed.rarity] ?? ''}`}>
                  <header className="pobx-item-head">
                    <div className="pobx-item-name">{parsed.name}</div>
                    <div className="pobx-item-base">
                      {parsed.baseName}
                      {parsed.quality ? ` · 퀄리티 ${parsed.quality}%` : ''}
                    </div>
                  </header>
                  <div className="pobx-item-req num">
                    요구: 레벨 {parsed.requirements.level ?? 1}
                    {parsed.requirements.str ? ` · 힘 ${parsed.requirements.str}` : ''}
                    {parsed.requirements.dex ? ` · 민첩 ${parsed.requirements.dex}` : ''}
                    {parsed.requirements.int ? ` · 지능 ${parsed.requirements.int}` : ''}
                    {parsed.sockets.runeSockets > 0 ? ` · 룬 소켓 ${parsed.sockets.runeSockets}` : ''}
                  </div>
                  <ItemLines title="고정 옵션" lines={parsed.implicitLines} />
                  <ItemLines title="옵션" lines={parsed.explicitLines} />
                  {parsed.grantedSkills && parsed.grantedSkills.length > 0 && (
                    <div style={{ padding: '6px 10px', borderTop: '1px solid var(--border-subtle)', display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 11.5 }}>
                      <span style={{ color: 'var(--gold-bright)', fontWeight: 600 }}>PoB2 부여 스킬:</span>
                      {parsed.grantedSkills.map((gs) => {
                        const trig = findBloodforgedTriggerBySkillName(gs.name);
                        return (
                          <span key={`${gs.skillId}-${gs.level}`} className="tag tag-gold" style={{ fontSize: 11 }}>
                            {trig?.grantedSkillNameKo ?? gs.name} Lv.{gs.level}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </article>

                {rollLines.length > 0 && (
                  <section className="pobx-rolls" aria-label="수치 조정">
                    <h3 className="pobx-drawer-h">수치 조정</h3>
                    {rollLines.map((entry) => {
                      const rollKey = `${entry.section}-${entry.index}`;
                      const committedRoll = entry.line.range ?? 0.5;
                      const currentRoll = rollDrafts[rollKey] ?? committedRoll;
                      const previewText = (entry.line.rangeLine ?? '').replace(
                        /\((-?\d+(?:\.\d+)?)\s*[-–]\s*(-?\d+(?:\.\d+)?)\)/g,
                        (_, loStr: string, hiStr: string) => {
                          const lo = Number(loStr);
                          const hi = Number(hiStr);
                          if (!Number.isFinite(lo) || !Number.isFinite(hi)) return `(${loStr}-${hiStr})`;
                          const isDecimal = loStr.includes('.') || hiStr.includes('.');
                          const val = lo + (hi - lo) * currentRoll;
                          return isDecimal ? val.toFixed(1) : String(Math.round(val));
                        },
                      );
                      const commitRoll = (next: number) => {
                        if (Math.abs(next - committedRoll) > 1e-6) {
                          setRoll(entry.section, entry.index, next);
                        }
                      };
                      return (
                        <label key={`${draftRaw ?? ''}-${entry.section}-${entry.index}`} className="pobx-roll-row">
                          <span className="pobx-roll-text" title={entry.line.rangeLine ?? undefined}>
                            {previewText}
                          </span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.01}
                              value={currentRoll}
                              onChange={(e) => {
                                const next = Number(e.target.value);
                                setRollDrafts((prev) => ({ ...prev, [rollKey]: next }));
                              }}
                              onPointerUp={(e) => commitRoll(Number(e.currentTarget.value))}
                              onKeyUp={(e) => commitRoll(Number(e.currentTarget.value))}
                              onBlur={(e) => commitRoll(Number(e.currentTarget.value))}
                            />
                            <span className="pobx-affix-roll num" style={{ minWidth: 36, textAlign: 'right' }}>
                              {Math.round(currentRoll * 100)}%
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </section>
                )}

                <section className="pobx-compare" aria-label="장착 비교">
                  <h3 className="pobx-drawer-h">
                    지금 장착한 {swap?.equipped ? `"${swap.equipped}"` : '빈 슬롯'} 대신 장착하면
                    {busy && <Loader2 size={12} className="spin" />}
                  </h3>
                  {swapError && <p className="pobx-error">{swapError}</p>}
                  {swap && changed.length === 0 && <p className="pobx-muted">추적하는 수치에 변화가 없습니다.</p>}
                  {swap && changed.length > 0 && (
                    <table className="pobx-compare-table">
                      <thead>
                        <tr>
                          <th scope="col">수치</th>
                          <th scope="col">현재</th>
                          <th scope="col">장착 후</th>
                          <th scope="col">변화</th>
                        </tr>
                      </thead>
                      <tbody>
                        {changed.map((row) => {
                          const delta = swap.deltas[row.stat] ?? 0;
                          const unit = row.pct ? '%' : '';
                          const pct = swap.pct[row.stat];
                          return (
                            <tr key={row.stat}>
                              <th scope="row">{pobStatLabelKo(row.stat, row.labelKo)}</th>
                              <td className="num">
                                {row.digits
                                  ? Number(swap.base[row.stat] ?? 0).toLocaleString('ko-KR', {
                                      maximumFractionDigits: row.digits,
                                      minimumFractionDigits: row.digits,
                                    })
                                  : fmtInt(swap.base[row.stat])}
                                {unit}
                              </td>
                              <td className="num">
                                {row.digits
                                  ? Number(swap.with[row.stat] ?? 0).toLocaleString('ko-KR', {
                                      maximumFractionDigits: row.digits,
                                      minimumFractionDigits: row.digits,
                                    })
                                  : fmtInt(swap.with[row.stat])}
                                {unit}
                              </td>
                              <td className={`num ${delta > 0 ? 'is-up' : 'is-down'}`}>
                                {fmtSigned(delta, row.digits ?? 0)}
                                {unit}
                                {pct !== undefined && !row.pct ? ` (${fmtSigned(pct, 1)}%)` : ''}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                  {swap && swap.unsupportedLines.length > 0 && (
                    <p className="pobx-muted">
                      <AlertTriangle size={12} /> PoB2가 읽지 못한 줄 {swap.unsupportedLines.length}개는 비교에 들어가지 않았습니다.
                    </p>
                  )}
                </section>
              </>
            )}
          </div>
        </div>

        <footer className="pobx-modal-foot">
          <span className="pobx-muted">장착하면 PoB2 아이템 텍스트가 빌드에 저장되고 정밀 계산에 그대로 쓰입니다.</span>
          <div style={{ display: 'inline-flex', gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              취소
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                !draft ||
                (!parsed?.validSlots.includes(pobSlot) && !parsed?.validSlots.includes(baseSlot))
              }
              onClick={() => {
                if (!draft) return;
                store.equipPobItemText(slotId, draft.raw);
                onClose();
              }}
            >
              {pobSlotKo(pobSlot)}에 장착
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
