import { useEffect, useMemo, useRef, useState } from 'react';
import { activeGearSet } from '../engine/activeGear';
import {
  CRAFT_PROVENANCE_BADGE_KO,
  affixesPerSide,
  applyCraftStep,
  availableEssences,
  craftGearSlot,
  craftItemText,
  createCraftItem,
  specialCraftBase,
  supportedCraftAction,
  type CraftAction,
  type CraftItem,
  type CraftStep,
} from '../engine/craftSimEngine';
import { gearSlotFromPobItemText, socketableNames } from '../engine/pobItemText';
import { writeClipboard } from '../services/nativeBridge';
import type { CraftImprint } from '../store/craftWorkbench';
import type { AppStore } from '../store/useAppStore';
import type { CraftBase, CraftDb } from '../types/craftDb';
import type { GearSlotId, Pob2BuildState } from '../types/pob2';
import type { PobItemSwapPower } from '../types/pobPrecise';
import { POB_SLOT_OF_GEAR, pobSlotKo } from '../views/build/pobSlots';
import { localizePoe2StatKo } from '../utils/pob2Ko';

export interface CraftEmulatorPanelProps {
  store: AppStore;
  db: CraftDb;
  base: CraftBase;
  ilvl: number;
  history: { step: CraftStep; item: CraftItem }[];
  imprints: CraftImprint[];
  prices: Record<string, number>;
  customWeights?: Record<string, number>;
  onUpdateHistory: (next: { step: CraftStep; item: CraftItem }[]) => void;
  onUpdateImprints: (next: CraftImprint[]) => void;
  onCopyHistoryToPlan?: (steps: CraftStep[]) => void;
}

const ORB_BUTTONS: ReadonlyArray<{ action: CraftAction; labelKo: string }> = [
  { action: 'transmute', labelKo: '진화' },
  { action: 'augment', labelKo: '확장' },
  { action: 'regal', labelKo: '제왕' },
  { action: 'exalt', labelKo: '엑잘' },
  { action: 'chaos', labelKo: '카오스' },
  { action: 'annul', labelKo: '소멸' },
  { action: 'divine', labelKo: '신성' },
  { action: 'fracture', labelKo: '분열' },
  { action: 'vaal', labelKo: '바알' },
];

const TIERS = { normal: '일반', greater: '상급', perfect: '완벽한' } as const;
const RARITY_KO: Record<CraftItem['rarity'], string> = { Normal: '일반', Magic: '마법', Rare: '희귀' };

function orbDisabledReason(item: CraftItem, base: CraftBase, action: CraftAction): string | null {
  if (item.corrupted) return '타락한 아이템에는 화폐를 사용할 수 없습니다.';
  const maxMods = affixesPerSide(base) * 2;
  if (action === 'transmute' && item.rarity !== 'Normal') return '일반(흰색) 아이템에만 사용할 수 있습니다.';
  if (action === 'augment') {
    if (item.rarity !== 'Magic') return '마법(파란색) 아이템에만 사용할 수 있습니다.';
    if (item.mods.length >= 2) return '마법 아이템은 옵션이 최대 2개까지 붙습니다.';
  }
  if (action === 'regal' && item.rarity !== 'Magic') return '마법(파란색) 아이템에만 사용할 수 있습니다.';
  if (action === 'exalt') {
    if (item.rarity !== 'Rare') return '희귀(노란색) 아이템에만 사용할 수 있습니다.';
    if (item.mods.length >= maxMods) return `옵션이 최대(${maxMods}개)로 가득 차 엑잘티드 오브를 사용할 수 없습니다.`;
  }
  if (action === 'chaos') {
    if (item.rarity !== 'Rare') return '희귀(노란색) 아이템에만 사용할 수 있습니다.';
    if (item.mods.length > 0 && item.mods.every((m) => m.fractured)) {
      return '모든 옵션이 분열 고정되어 카오스 오브로 교체할 수 없습니다.';
    }
  }
  if (action === 'fracture') {
    if (item.rarity !== 'Rare') return '희귀(노란색) 아이템에만 사용할 수 있습니다.';
    if (item.mods.some((m) => m.fractured)) return '이미 분열 고정된 옵션이 있습니다.';
    if (item.mods.length < 4) return '옵션이 4개 이상인 희귀 아이템에 분열을 사용할 수 있습니다.';
  }
  if (action === 'annul') {
    if (item.mods.length === 0) return '옵션이 1개 이상 있어야 사용할 수 있습니다.';
    if (item.mods.every((m) => m.fractured)) return '모든 옵션이 분열 고정되어 소멸의 오브를 사용할 수 없습니다.';
  }
  if (action === 'divine' && item.mods.length === 0) {
    return '옵션이 1개 이상 있어야 사용할 수 있습니다.';
  }
  return null;
}

const CORE_CURRENCY_KO: Readonly<Record<string, string>> = {
  'exalted orb': '엑잘티드 오브',
  exalt: '엑잘티드 오브',
  'chaos orb': '카오스 오브',
  chaos: '카오스 오브',
  'divine orb': '신성한 오브',
  divine: '신성한 오브',
  'regal orb': '제왕의 오브',
  regal: '제왕의 오브',
  'orb of transmutation': '진화의 오브',
  transmute: '진화의 오브',
  'orb of augmentation': '확장의 오브',
  augment: '확장의 오브',
  'orb of annulment': '소멸의 오브',
  annul: '소멸의 오브',
  'orb of alchemy': '연금술의 오브',
  'orb of chance': '기회의 오브',
  'vaal orb': '바알 오브',
  vaal: '바알 오브',
  'fracturing orb': '분열의 오브',
  fracture: '분열의 오브',
  'omen of sinistral exaltation': '좌측 고귀의 징조 (접두 엑잘)',
  'omen of dextral exaltation': '우측 고귀의 징조 (접미 엑잘)',
  'omen of sinistral annulment': '좌측 소멸의 징조 (접두 소멸)',
  'omen of dextral annulment': '우측 소멸의 징조 (접미 소멸)',
  'omen of sinistral erasure': '좌측 소멸의 징조 (접두 카오스)',
  'omen of dextral erasure': '우측 소멸의 징조 (접미 카오스)',
  'omen of whittling': '깎아내기 징조',
  'crimson iron': '진홍철 (무기 각인)',
  'scarlet hide': '진홍 가죽 (방어구 각인)',
  'vermilion gold': '주홍 금 (장신구 각인)',
};

function localizeCraftCurrencyKo(rawName: string, db: CraftDb): string {
  const low = rawName.trim().toLowerCase();
  if (CORE_CURRENCY_KO[low]) return CORE_CURRENCY_KO[low];
  const essence = db.essences.find((e) => e.nameEn.toLowerCase() === low);
  if (essence?.nameKo) return essence.nameKo;
  const tierMatch = low.match(/^(greater|perfect|lesser)\s+(.+)$/);
  if (tierMatch) {
    const prefix = tierMatch[1] === 'greater' ? '상급 ' : tierMatch[1] === 'perfect' ? '완벽한 ' : '하급 ';
    const rest = CORE_CURRENCY_KO[tierMatch[2]];
    if (rest) return `${prefix}${rest}`;
  }
  return rawName;
}

const ACTION_LABELS_KO: Record<CraftAction, string> = {
  transmute: '진화',
  augment: '확장',
  regal: '제왕',
  exalt: '엑잘',
  chaos: '카오스',
  annul: '소멸',
  divine: '신성',
  fracture: '분열',
  vaal: '바알',
  essence: '에센스',
  forgemark: '각인 재련',
};

const fmtNum = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const fmtSigned = (n: number) => `${n >= 0 ? '+' : ''}${n.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}`;
const nextSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

export function summarizeSpentEx(
  spent: Readonly<Record<string, number>>,
  prices: Readonly<Record<string, number>>,
): { totalEx: number; divineCount: number | null; missing: string[]; entries: Array<[string, number]> } {
  const entries = Object.entries(spent).filter(([, amount]) => amount > 0);
  let totalEx = 0;
  const missing: string[] = [];
  for (const [name, amount] of entries) {
    const ex = prices[name.toLowerCase()] ?? prices[name];
    if (Number.isFinite(ex) && ex > 0) totalEx += amount * ex;
    else missing.push(name);
  }
  const divPrice = prices['divine orb'] ?? prices['divine'];
  const divineCount = Number.isFinite(divPrice) && divPrice > 0 ? totalEx / divPrice : null;
  return { totalEx, divineCount, missing, entries };
}

export function createImprintSnapshot(
  label: string,
  item: CraftItem,
  historySnapshot: readonly { step: CraftStep; item: CraftItem }[],
  fallbackIndex = 1,
): CraftImprint {
  const trimmed = label.trim() || `각인 스냅샷 #${fallbackIndex}`;
  return {
    id: `imprint-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    label: trimmed,
    item: {
      ...item,
      mods: item.mods.map((m) => ({ ...m, lines: [...m.lines] })),
      enchant: [...item.enchant],
      spent: { ...item.spent },
    },
    historySnapshot: historySnapshot.map((h) => ({
      step: { ...h.step },
      item: {
        ...h.item,
        mods: h.item.mods.map((m) => ({ ...m, lines: [...m.lines] })),
        enchant: [...h.item.enchant],
        spent: { ...h.item.spent },
      },
    })),
    savedAt: Date.now(),
  };
}

function stepLabelKo(
  step: CraftStep,
  db: CraftDb,
  modLabelLookup?: ReadonlyMap<string, { labelKo: string }>,
): string {
  const essence = db.essences.find((e) => e.id === step.essenceId);
  const omenText =
    step.omen === 'prefix'
      ? '접두 징조'
      : step.omen === 'suffix'
        ? '접미 징조'
        : step.omen === 'whittling'
          ? '깎아내기 징조'
          : '';
  const markedLabel = step.markedModId
    ? (modLabelLookup?.get(step.markedModId)?.labelKo ?? step.markedModId)
    : '';
  return [
    step.tier && step.tier !== 'normal' ? TIERS[step.tier] : '',
    ACTION_LABELS_KO[step.action],
    omenText,
    essence?.nameKo || essence?.nameEn,
    markedLabel,
  ]
    .filter(Boolean)
    .join(' · ');
}

function comparisonSlot(slot: GearSlotId, state: Pob2BuildState): string {
  const key = POB_SLOT_OF_GEAR[slot];
  if (slot !== 'weapon' && slot !== 'offhand') return key;
  return key + ['', ' Swap', ' Set 3'][activeGearSet(state) - 1];
}

export function CraftEmulatorPanel({
  store,
  db,
  base,
  ilvl,
  history,
  imprints,
  prices,
  customWeights,
  onUpdateHistory,
  onUpdateImprints,
  onCopyHistoryToPlan,
}: CraftEmulatorPanelProps) {
  const initial = useMemo(() => createCraftItem(base.id, ilvl), [base.id, ilvl]);
  const item = history.at(-1)?.item ?? initial;
  const raw = useMemo(() => craftItemText(db, item), [db, item]);

  const [tier, setTier] = useState<NonNullable<CraftStep['tier']>>('normal');
  const [omen, setOmen] = useState<'' | NonNullable<CraftStep['omen']>>('');
  const [essenceId, setEssenceId] = useState('');
  const [markedModId, setMarkedModId] = useState('');
  const [imprintLabel, setImprintLabel] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const essences = useMemo(() => availableEssences(db, base), [db, base]);
  const activeEssenceId = essences.some((e) => e.id === essenceId) ? essenceId : (essences[0]?.id ?? '');
  const activeEssence = useMemo(
    () => essences.find((e) => e.id === activeEssenceId) ?? null,
    [essences, activeEssenceId],
  );
  const markable = item.mods.filter((m) => !m.fractured);
  const activeMarkedId = markable.some((m) => m.modId === markedModId) ? markedModId : (markable[0]?.modId ?? '');

  const essenceDisabledReason = useMemo(() => {
    if (item.corrupted) return '타락한 아이템에는 사용할 수 없습니다.';
    if (!activeEssence) return '이 베이스에 사용할 수 있는 에센스가 없습니다.';
    const isRareEssence =
      activeEssence.nameEn.startsWith('Perfect ') || activeEssence.id.includes('CorruptedEssence');
    const requiredRarity = isRareEssence ? 'Rare' : 'Magic';
    if (item.rarity !== requiredRarity) {
      return isRareEssence
        ? '완벽한·타락 에센스는 희귀(노란색) 아이템에만 사용할 수 있습니다.'
        : '일반·상급 에센스는 마법(파란색) 아이템에만 사용할 수 있습니다.';
    }
    return null;
  }, [item.corrupted, item.rarity, activeEssence]);

  const forgemarkDisabledReason = useMemo(() => {
    if (item.corrupted) return '타락한 아이템에는 사용할 수 없습니다.';
    if (item.rarity !== 'Rare') return '각인 재련은 희귀(노란색) 아이템에만 사용할 수 있습니다.';
    if (item.mods.some((m) => m.fractured)) return '이미 분열 고정된 옵션이 있는 아이템은 각인 재련할 수 없습니다.';
    if (item.ilvl > 64) return '기본 각인 재료는 아이템 레벨 64 이하에서만 사용할 수 있습니다.';
    if (!activeMarkedId) return '교체할 옵션을 먼저 선택해 주세요.';
    return null;
  }, [item.corrupted, item.rarity, item.mods, item.ilvl, activeMarkedId]);

  const modInfoMap = useMemo(
    () =>
      new Map(
        [...db.mods, ...(db.specialMods ?? []), ...(db.essenceOnlyMods ?? [])].map((m) => {
          const statLabelsKo = [
            ...new Set(
              m.stats
                .map((s) => s.textKo?.trim())
                .filter((text): text is string => Boolean(text)),
            ),
          ];
          return [
            m.id,
            {
              type: m.type,
              level: m.level,
              tier: 'tier' in m ? m.tier : null,
              labelKo: statLabelsKo.length > 0 ? statLabelsKo.join(' / ') : m.lines.join(' / '),
              statLabelsKo,
            },
          ] as const;
        }),
      ),
    [db],
  );

  const spendSummary = useMemo(() => summarizeSpentEx(item.spent, prices), [item.spent, prices]);
  const special = specialCraftBase(base);

  // PoB2 live swap comparison state
  const initialSlot = craftGearSlot(base);
  const [secondRing, setSecondRing] = useState(false);
  const slot: GearSlotId = initialSlot === 'ring_1' && secondRing ? 'ring_2' : initialSlot;
  const build = store.pob2State;
  const pobSlot = comparisonSlot(slot, build);
  const [busySwap, setBusySwap] = useState(false);
  const [swapError, setSwapError] = useState('');
  const [swapState, setSwapState] = useState<{
    result: PobItemSwapPower;
    raw: string;
    slot: string;
    build: Pob2BuildState;
  } | null>(null);
  const swapEpoch = useRef(0);

  useEffect(() => {
    setCopied(false);
  }, [raw]);

  useEffect(() => {
    setBusySwap(false);
    setSwapError('');
    setSwapState(null);
    return () => {
      swapEpoch.current += 1;
    };
  }, [raw, build, pobSlot]);

  const validSwap =
    swapState?.build === build && swapState.raw === raw && swapState.slot === pobSlot ? swapState.result : null;

  function applyOrb(action: CraftAction) {
    setError('');
    const isTiered = !special && ['transmute', 'augment', 'regal', 'exalt', 'chaos'].includes(action);
    const allowsSideOmen = !special && ['exalt', 'chaos', 'annul'].includes(action);
    const chosenOmen =
      omen === 'whittling'
        ? action === 'chaos'
          ? 'whittling'
          : undefined
        : allowsSideOmen && omen
          ? omen
          : undefined;

    const step: CraftStep = {
      action,
      ...(isTiered ? { tier } : {}),
      ...(chosenOmen ? { omen: chosenOmen } : {}),
      ...(action === 'essence' ? { essenceId: activeEssenceId } : {}),
      ...(action === 'forgemark' ? { markedModId: activeMarkedId } : {}),
    };

    const next = applyCraftStep(db, item, step, nextSeed(), customWeights);
    if (!next.ok) {
      setError(next.error);
      return;
    }
    onUpdateHistory([...history, { step, item: next.item }]);
  }

  function saveImprint() {
    const snap = createImprintSnapshot(imprintLabel, item, history, imprints.length + 1);
    onUpdateImprints([...imprints, snap]);
    setImprintLabel('');
  }

  function restoreImprint(imprint: CraftImprint) {
    setError('');
    onUpdateHistory(
      imprint.historySnapshot.map((h) => ({
        step: { ...h.step },
        item: {
          ...h.item,
          mods: h.item.mods.map((m) => ({ ...m, lines: [...m.lines] })),
          enchant: [...h.item.enchant],
          spent: { ...h.item.spent },
        },
      })),
    );
  }

  async function runPobSwap() {
    if (!store.pobPrecise?.withBuild) return;
    const generation = ++swapEpoch.current;
    setBusySwap(true);
    setSwapError('');
    setSwapState(null);
    try {
      const result = await store.pobPrecise.withBuild((call) =>
        call<PobItemSwapPower>('itemSwapPower', { slot: pobSlot, raw, preserveQuality: true }),
      );
      if (swapEpoch.current === generation) {
        setSwapState({ result, build, raw, slot: pobSlot });
      }
    } catch (err) {
      if (swapEpoch.current === generation) {
        setSwapError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (swapEpoch.current === generation) setBusySwap(false);
    }
  }

  const dpsKey =
    validSwap && (validSwap.base.FullDPS > 0 || validSwap.with.FullDPS > 0) ? 'FullDPS' : 'CombinedDPS';
  const dpsDeltaPct =
    validSwap && validSwap.base[dpsKey] > 0 && validSwap.with[dpsKey] != null
      ? ((validSwap.with[dpsKey] - validSwap.base[dpsKey]) / validSwap.base[dpsKey]) * 100
      : validSwap?.pct?.[dpsKey] ?? null;
  const ehpDeltaPct =
    validSwap && validSwap.base.TotalEHP > 0 && validSwap.with.TotalEHP != null
      ? ((validSwap.with.TotalEHP - validSwap.base.TotalEHP) / validSwap.base.TotalEHP) * 100
      : validSwap?.pct?.TotalEHP ?? null;

  return (
    <div className="craft-session">
      <section className="panel panel-body craft-section" aria-label="1-클릭 화폐 샌드박스">
        <div className="craft-actions" style={{ justifyContent: 'space-between' }}>
          <h3 className="panel-title">
            {base.nameKo ?? base.nameEn} <small>iLv {ilvl} · {RARITY_KO[item.rarity]}</small>
          </h3>
          {base.probabilityModel === 'pob2-level-model' && (
            <span className="tag tag-gold" style={{ whiteSpace: 'normal', maxWidth: '100%', lineHeight: 1.35 }}>
              {CRAFT_PROVENANCE_BADGE_KO}
            </span>
          )}
        </div>

        <div className="craft-inputs">
          {!special && (
            <label>
              화폐 등급
              <select
                className="select"
                aria-label="화폐 등급"
                value={tier}
                onChange={(e) => setTier(e.target.value as typeof tier)}
              >
                {Object.entries(TIERS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!special && (
            <label>
              징조 (Omen)
              <select
                className="select"
                aria-label="징조 선택"
                value={omen}
                onChange={(e) => setOmen(e.target.value as typeof omen)}
              >
                <option value="">미사용</option>
                <option value="prefix">접두 대상 (Sinistral)</option>
                <option value="suffix">접미 대상 (Dextral)</option>
                <option value="whittling">깎아내기 (Omen of Whittling · 최저 iLv 제거)</option>
              </select>
            </label>
          )}
        </div>

        <div className="craft-orb-bar" role="group" aria-label="1-클릭 화폐 제작 바">
          {ORB_BUTTONS.filter((b) => supportedCraftAction(base, b.action)).map((b) => {
            const disabledReason = orbDisabledReason(item, base, b.action);
            return (
              <button
                key={b.action}
                type="button"
                className="btn btn-sm"
                disabled={Boolean(disabledReason)}
                title={disabledReason ?? `${b.labelKo} 오브 적용`}
                onClick={() => applyOrb(b.action)}
              >
                {b.labelKo}
              </button>
            );
          })}
        </div>

        {!special && (
          <div className="craft-inputs">
            {supportedCraftAction(base, 'essence') && (
              <div className="craft-actions">
                <label>
                  에센스
                  <select
                    className="select"
                    aria-label="에센스 선택"
                    value={activeEssenceId}
                    onChange={(e) => setEssenceId(e.target.value)}
                  >
                    {essences.length === 0 && <option value="">사용 가능한 에센스 없음</option>}
                    {essences.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.nameKo ?? e.nameEn}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={Boolean(essenceDisabledReason)}
                  title={essenceDisabledReason ?? '선택한 에센스 적용'}
                  onClick={() => applyOrb('essence')}
                >
                  에센스 적용
                </button>
              </div>
            )}

            {supportedCraftAction(base, 'forgemark') && (
              <div className="craft-actions">
                <label>
                  각인 재련 대상
                  <select
                    className="select"
                    aria-label="각인 재련 옵션"
                    disabled={item.corrupted || item.rarity !== 'Rare' || item.mods.some((m) => m.fractured) || item.ilvl > 64}
                    value={activeMarkedId}
                    onChange={(e) => setMarkedModId(e.target.value)}
                  >
                    {markable.length === 0 && <option value="">각인할 옵션 없음</option>}
                    {markable.map((m) => (
                      <option key={m.modId} value={m.modId}>
                        {modInfoMap.get(m.modId)?.labelKo ?? m.lines.join(' / ')}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={Boolean(forgemarkDisabledReason)}
                  title={forgemarkDisabledReason ?? '선택한 옵션을 각인 재련으로 교체'}
                  onClick={() => applyOrb('forgemark')}
                >
                  각인 재련
                </button>
              </div>
            )}
          </div>
        )}

        {error && <p role="alert">{error}</p>}

        <div className="craft-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={!history.length}
            title={!history.length ? '되돌릴 제작 이력이 없습니다.' : undefined}
            onClick={() => {
              setError('');
              onUpdateHistory(history.slice(0, -1));
            }}
          >
            실행 취소
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!history.length}
            title={!history.length ? '이미 초기 빈 베이스 상태입니다.' : undefined}
            onClick={() => {
              setError('');
              onUpdateHistory([]);
            }}
          >
            제작 초기화
          </button>
          {onCopyHistoryToPlan && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={!history.length || history.length > 32}
              title={
                !history.length
                  ? '먼저 화폐를 1회 이상 적용해 이력을 만들어 주세요.'
                  : history.length > 32
                    ? '순차 계획은 최대 32단계까지만 복사할 수 있습니다.'
                    : undefined
              }
              onClick={() => onCopyHistoryToPlan(history.map((h) => h.step))}
            >
              이력으로 계획 만들기
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={async () => {
              const ok = await writeClipboard(raw);
              if (ok) {
                setCopied(true);
              } else {
                store.pushToast('crimson', '클립보드 복사 실패', '아래 PoB2 아이템 원문 상자에서 직접 선택해 복사하세요.');
              }
            }}
          >
            {copied ? '원문 복사됨' : '아이템 원문 복사'}
          </button>
        </div>
      </section>

      <section className="panel panel-body craft-section" aria-label="현재 제작 아이템 및 누적 소모">
        <div className="craft-item-summary">
          <strong>{RARITY_KO[item.rarity]}</strong>
          <span>옵션 {item.mods.length}개</span>
          {item.corrupted && <span className="tag tag-crimson">타락 · {item.corruption ? localizePoe2StatKo(item.corruption) : '타락됨'}</span>}
        </div>
        {item.enchant.length > 0 && item.enchant.map((line, idx) => (
          <div key={`ench-${idx}`} className="craft-mod-row">
            <span className="tag tag-gold">바알 인챈트</span>
            <span className="craft-mod">{localizePoe2StatKo(line)}</span>
          </div>
        ))}
        {item.mods.length === 0 && <p className="panel-hint">일반(Normal) 빈 베이스입니다. 위 화폐 버튼으로 제작을 시작하세요.</p>}
        {item.mods.map((m, idx) => {
          const info = modInfoMap.get(m.modId);
          const rolledText = m.lines.join(' / ');
          const labelKo = info?.labelKo || rolledText;
          const showRolled = Boolean(rolledText) && rolledText !== labelKo;
          return (
            <div key={`${m.modId}-${idx}`} className="craft-mod-row">
              <span className={`tag ${m.fractured ? 'tag-gold' : 'tag-quiet'}`}>
                {m.fractured ? '분열 고정' : info?.type === 'Prefix' ? '접두' : info?.type === 'Suffix' ? '접미' : '옵션'}
                {info?.tier ? ` · T${info.tier}` : ''}
                {info?.level ? ` (iLv ${info.level})` : ''}
              </span>
              <span className="craft-mod">
                {labelKo}
                {showRolled && (
                  <span className="panel-hint mono" style={{ marginLeft: 8, fontSize: 11.5 }}>
                    ({rolledText})
                  </span>
                )}
              </span>
            </div>
          );
        })}

        <details>
          <summary>PoB2 아이템 원문</summary>
          <textarea className="textarea mono" aria-label="PoB2 아이템 원문" readOnly rows={7} value={raw} />
        </details>

        <div className="craft-spend-box">
          <strong>누적 소모 화폐</strong>
          <p>
            {spendSummary.entries.length
              ? spendSummary.entries
                  .map(([name, count]) => `${localizeCraftCurrencyKo(name, db)} × ${fmtNum(count)}`)
                  .join(' · ')
              : '소모 없음'}
          </p>
          {spendSummary.entries.length > 0 && (
            <small className="num">
              {spendSummary.missing.length ? '시세 확인분 ' : '총 소모 '}
              {fmtNum(spendSummary.totalEx)} 엑잘
              {spendSummary.divineCount !== null && ` (${fmtNum(spendSummary.divineCount)} 디바인)`}
              {spendSummary.missing.length > 0 &&
                ` · 시세 미확인: ${spendSummary.missing.map((n) => localizeCraftCurrencyKo(n, db)).join(', ')}`}
            </small>
          )}
        </div>

        {history.length > 0 && (
          <details>
            <summary>제작 이력 ({history.length})</summary>
            <ol>
              {history.map((h, i) => (
                <li key={i}>{stepLabelKo(h.step, db, modInfoMap)}</li>
              ))}
            </ol>
          </details>
        )}
      </section>

      <section className="panel panel-body craft-section" aria-label="중간 상태 저장 (임프린트)">
        <h3 className="panel-title">중간 상태 저장 (임프린트)</h3>
        <div className="craft-actions">
          <input
            type="text"
            className="input"
            aria-label="저장할 상태 이름"
            placeholder="예: 2유효 매직, 분열 성공"
            value={imprintLabel}
            onChange={(e) => setImprintLabel(e.target.value)}
          />
          <button type="button" className="btn btn-primary btn-sm" onClick={saveImprint}>
            현재 상태 저장
          </button>
        </div>

        {imprints.length === 0 ? (
          <p className="panel-hint">원하는 중간 단계를 각인(Imprint)으로 저장해 두면 언제든 해당 상태로 복귀해 다른 경로를 실험할 수 있습니다.</p>
        ) : (
          <ul className="craft-imprint-list" aria-label="저장된 각인 분기">
            {imprints.map((imp) => {
              const impSpend = summarizeSpentEx(imp.item.spent, prices);
              const modBrief = imp.item.mods
                .map((m) => `${m.fractured ? '[분열] ' : ''}${modInfoMap.get(m.modId)?.labelKo ?? m.lines[0]}`)
                .join(', ');
              return (
                <li key={imp.id} className="craft-imprint-row">
                  <div>
                    <strong>{imp.label}</strong>
                    <small>
                      {RARITY_KO[imp.item.rarity]} · 옵션 {imp.item.mods.length}개 · 누적{' '}
                      {fmtNum(impSpend.totalEx)} 엑잘
                      {impSpend.divineCount !== null ? ` (${fmtNum(impSpend.divineCount)} 디바인)` : ''}
                    </small>
                    {modBrief && <small className="craft-mod">{modBrief}</small>}
                  </div>
                  <div className="craft-actions">
                    <button type="button" className="btn btn-sm" onClick={() => restoreImprint(imp)}>
                      이 분기로 복귀
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`${imp.label} 삭제`}
                      onClick={() => onUpdateImprints(imprints.filter((x) => x.id !== imp.id))}
                    >
                      삭제
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {!special && (
        <section className="panel panel-body craft-section" aria-label="제작 장비 PoB2 비교">
          <h3 className="panel-title">PoB2 {build.patchMode ?? '1.0'} 빌드 장착 비교</h3>
          <div className="craft-actions">
            <span>
              {build.buildName} · {pobSlotKo(pobSlot)}
            </span>
            {initialSlot === 'ring_1' && (
              <label>
                반지 슬롯{' '}
                <select
                  className="select"
                  value={String(secondRing)}
                  onChange={(e) => setSecondRing(e.target.value === 'true')}
                >
                  <option value="false">반지 1</option>
                  <option value="true">반지 2</option>
                </select>
              </label>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={busySwap || !store.pobPrecise?.view?.available || !store.pob2Bundle}
              title={
                !store.pobPrecise?.view?.available
                  ? '데스크톱 앱의 PoB2 정밀 엔진이 연결되면 비교할 수 있습니다.'
                  : undefined
              }
              onClick={() => void runPobSwap()}
            >
              내 캐릭터에 장착해 보기
            </button>
          </div>
          {!store.pobPrecise?.view?.available && (
            <p className="panel-hint">PoB2 정밀 계산 엔진을 준비 중이거나 비활성화 상태입니다. 연결이 완료되면 실시간 장착 비교(+공격력% / +생존력% / 저항 변화)를 사용할 수 있습니다.</p>
          )}
          {busySwap && <span role="status">PoB2 계산 중…</span>}
          {swapError && <p role="alert">{swapError}</p>}
          {validSwap && (
            <>
              <div className="craft-metrics">
                <div>
                  <small>예상 공격력 (DPS)</small>
                  <strong>
                    {validSwap.base[dpsKey] == null || validSwap.with[dpsKey] == null
                      ? '계산값 없음'
                      : `${fmtNum(validSwap.base[dpsKey])} → ${fmtNum(validSwap.with[dpsKey])}`}
                  </strong>
                  {dpsDeltaPct !== null && (
                    <span className={`tag ${dpsDeltaPct >= 0 ? 'tag-jade' : 'tag-crimson'}`}>
                      {fmtSigned(dpsDeltaPct)}%
                    </span>
                  )}
                </div>
                <div>
                  <small>유효 체력 (EHP)</small>
                  <strong>
                    {validSwap.base.TotalEHP == null || validSwap.with.TotalEHP == null
                      ? '계산값 없음'
                      : `${fmtNum(validSwap.base.TotalEHP)} → ${fmtNum(validSwap.with.TotalEHP)}`}
                  </strong>
                  {ehpDeltaPct !== null && (
                    <span className={`tag ${ehpDeltaPct >= 0 ? 'tag-jade' : 'tag-crimson'}`}>
                      {fmtSigned(ehpDeltaPct)}%
                    </span>
                  )}
                </div>
                <div>
                  <small>저항 변화</small>
                  <span className="num">
                    화 {fmtSigned(validSwap.deltas.FireResist ?? 0)}% · 냉{' '}
                    {fmtSigned(validSwap.deltas.ColdResist ?? 0)}% · 번{' '}
                    {fmtSigned(validSwap.deltas.LightningResist ?? 0)}% · 카{' '}
                    {fmtSigned(validSwap.deltas.ChaosResist ?? 0)}%
                  </span>
                </div>
              </div>
              {validSwap.unsupportedLines.length > 0 && (
                <p className="panel-hint">
                  PoB2 계산 제외 옵션 · {validSwap.unsupportedLines.join(' / ')}
                </p>
              )}
              <div className="craft-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => store.equipPobItemText(slot, raw)}
                >
                  현재 빌드에 장착
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    store.addPob2StashItem(
                      slot,
                      gearSlotFromPobItemText(slot, raw, socketableNames(store.pob2Bundle?.socketables)),
                      '제작 시뮬레이터',
                    )
                  }
                >
                  보관함 저장
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
