import { activeGearSet, hasThirdWeaponSet } from '../engine/activeGear';
import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  ClipboardPaste,
  FlaskConical,
  Hammer,
  Layers,
  Plus,
  Search,
  Sparkles,
  Swords,
  Trash2,
} from 'lucide-react';
import {
  bloodforgedDirectGrantSkillsForCategory,
  bloodforgedTriggerSkillsForCategory,
  defaultGrantedSkillLevelForItemLevel,
} from '../data/bloodforgedSkills';
import {
  GEAR_SLOT_LABELS_KO,
  POE2_AFFIX_TEMPLATES,
  POE2_ITEM_BASES,
  POE2_UNIQUE_ITEMS,
  craftGearSlotFromBase,
  createDefaultCharms,
  createDefaultFlasks,
  equipUniqueToSlot,
  guessGearSlotFromItemText,
} from '../data/poe2ItemCatalog';
import { comparePastedItemAgainstSlot } from '../engine/buildTradeEngine';
import { detectItemCategory, parsePoe2ItemText } from '../engine/itemParser';
import { hasHangul, translateModLineToPob } from '../engine/pobKoToEn';
import {
  applyStatLine,
  createEmptyAccumulator,
  getSocketableModsForGearSlot,
  isSocketableCompatibleWithSlot,
  resolveEffectiveGear,
} from '../engine/pob2Engine';
import { readClipboard } from '../services/nativeBridge';
import { NumericInput } from '../components/NumericInput';
import { isImeComposing } from '../utils/ime';
import { PobItemEditor } from './build/PobItemEditor';
import { fmtCompact, fmtInt, fmtSigned, headlineDps, pobNum } from './build/pobFormat';
import type { AppStore } from '../store/useAppStore';
import type { GearSlotId } from '../types/pob2';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';
import { completeDpsText } from './build/CalculationCoverageNotice';

interface BuildGearPanelProps {
  store: AppStore;
}

const GEAR_SLOT_ORDER: GearSlotId[] = [
  'weapon',
  'offhand',
  'helmet',
  'body_armour',
  'gloves',
  'boots',
  'amulet',
  'ring_1',
  'ring_2',
  'belt',
];

export function BuildGearPanel({ store }: BuildGearPanelProps) {
  const [selectedGearSlot, setSelectedGearSlot] = useState<GearSlotId>('weapon');
  const [rightMode, setRightMode] = useState<'edit' | 'craft' | 'uniques' | 'stash'>('edit');
  const [runeSearch, setRuneSearch] = useState<string>('');
  const [gearPasteOpen, setGearPasteOpen] = useState<boolean>(false);
  const [gearPasteDraft, setGearPasteDraft] = useState<string>('');
  const [pobEditorOpen, setPobEditorOpen] = useState<boolean>(false);
  const [batchWizardOpen, setBatchWizardOpen] = useState<boolean>(false);
  const [batchEquippedSlots, setBatchEquippedSlots] = useState<GearSlotId[]>([]);
  const [batchTargetMode, setBatchTargetMode] = useState<'auto' | GearSlotId>('auto');
  const [batchPasteDraft, setBatchPasteDraft] = useState<string>('');
  const [batchLastSummary, setBatchLastSummary] = useState<{
    slotKo: string;
    itemName: string;
    untranslatedMods: string[];
  } | null>(null);

  const [craftBaseId, setCraftBaseId] = useState<string>(POE2_ITEM_BASES[0].id);
  const [craftNameDraft, setCraftNameDraft] = useState<string>('');
  const [craftModLines, setCraftModLines] = useState<string[]>([]);

  useEffect(() => {
    setCraftModLines([]);
    setCraftNameDraft('');
  }, [selectedGearSlot]);

  const [uniqueSearch, setUniqueSearch] = useState<string>('');
  const [uniqueSlotFilter, setUniqueSlotFilter] = useState<'all' | GearSlotId>('all');

  const [gearSetNameDraft, setGearSetNameDraft] = useState<string>('');
  const [confirmDeleteGearSetId, setConfirmDeleteGearSetId] = useState<string | null>(null);
  const [confirmDeleteStashId, setConfirmDeleteStashId] = useState<string | null>(null);

  const [editingConsumableId, setEditingConsumableId] = useState<string | null>(null);

  const bundle = store.pob2Bundle;
  const pob = store.pob2State;
  const report = store.pob2Report;

  useEffect(() => {
    setGearPasteDraft('');
    setGearPasteOpen(false);
    setBatchPasteDraft('');
    setBatchLastSummary(null);
    setBatchEquippedSlots([]);
    setGearSetNameDraft('');
    setEditingConsumableId(null);
    setConfirmDeleteGearSetId(null);
    setConfirmDeleteStashId(null);
  }, [store.activeSavedBuildId, pob.buildName, pob.activeGearSetId]);

  useEffect(() => {
    setGearPasteDraft('');
  }, [selectedGearSlot]);
  const precisePlayer = store.pobPrecise.view.outputs?.player ?? null;
  const activeWeaponSet = activeGearSet(pob);
  const setLabel = ['I', 'II', 'III'][activeWeaponSet - 1];

  const effectiveGear = useMemo(() => resolveEffectiveGear(pob), [pob]);
  const activeGear = effectiveGear[selectedGearSlot];

  const flasks = useMemo(() => pob.flasks ?? createDefaultFlasks(), [pob.flasks]);
  const charms = useMemo(
    () => pob.charms ?? createDefaultCharms(pob.patchMode === '1.0' || pob.treeVersion === '1_0' ? 6 : 3),
    [pob.charms, pob.patchMode, pob.treeVersion],
  );
  const stash = pob.itemStash ?? [];
  const gearSets = pob.gearSets ?? [];

  const basesForSlot = useMemo(() => {
    const slotKey = selectedGearSlot === 'ring_2' ? 'ring_1' : selectedGearSlot;
    const direct = POE2_ITEM_BASES.filter(
      (b) => b.slotId === selectedGearSlot || (selectedGearSlot === 'ring_2' && b.slotId === 'ring_1') || (selectedGearSlot === 'ring_1' && b.slotId === 'ring_2') || b.slotId === slotKey,
    );
    return direct.length > 0 ? direct : POE2_ITEM_BASES;
  }, [selectedGearSlot]);

  const activeCraftBase = useMemo(
    () => basesForSlot.find((b) => b.id === craftBaseId) ?? basesForSlot[0],
    [basesForSlot, craftBaseId],
  );

  const affixesForSlot = useMemo(
    () => POE2_AFFIX_TEMPLATES.filter((a) => a.slots === 'all' || a.slots.includes(selectedGearSlot)),
    [selectedGearSlot],
  );

  const editCategory = useMemo(
    () => detectItemCategory(activeGear?.itemClass ?? '', activeGear?.baseType ?? ''),
    [activeGear?.itemClass, activeGear?.baseType],
  );
  const craftCategory = useMemo(
    () => detectItemCategory('', activeCraftBase?.nameEn ?? ''),
    [activeCraftBase?.nameEn],
  );
  const editBloodSkills = useMemo(() => ({
    triggers: bloodforgedTriggerSkillsForCategory(editCategory),
    directs: bloodforgedDirectGrantSkillsForCategory(editCategory),
  }), [editCategory]);
  const craftBloodSkills = useMemo(() => ({
    triggers: bloodforgedTriggerSkillsForCategory(craftCategory),
    directs: bloodforgedDirectGrantSkillsForCategory(craftCategory),
  }), [craftCategory]);

  const appendModLinesUnique = (current: readonly string[], additions: readonly string[]): string[] => {
    const existing = new Set(current.map((l) => l.trim().toLowerCase()));
    const next = [...current];
    for (const line of additions) {
      if (!existing.has(line.trim().toLowerCase())) {
        existing.add(line.trim().toLowerCase());
        next.push(line);
      }
    }
    return next;
  };

  const filteredUniques = useMemo(() => {
    const q = uniqueSearch.trim().toLowerCase();
    return POE2_UNIQUE_ITEMS.filter((u) => {
      if (uniqueSlotFilter !== 'all') {
        const ringMatch =
          (uniqueSlotFilter === 'ring_1' || uniqueSlotFilter === 'ring_2') &&
          (u.slotId === 'ring_1' || u.slotId === 'ring_2');
        if (!ringMatch && u.slotId !== uniqueSlotFilter) return false;
      }
      if (!q) return true;
      return (
        u.nameKo.toLowerCase().includes(q) ||
        u.nameEn.toLowerCase().includes(q) ||
        u.baseTypeKo.toLowerCase().includes(q) ||
        u.tagsKo.some((t) => t.toLowerCase().includes(q)) ||
        u.modLines.some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [uniqueSearch, uniqueSlotFilter]);

  const activeGearSummary = useMemo(() => {
    if (!activeGear || !bundle) return [];
    const acc = createEmptyAccumulator();
    if (activeGear.spirit) acc.spirit += activeGear.spirit;
    for (const m of activeGear.modLines) applyStatLine(m, acc);
    for (const sid of activeGear.socketedIds.slice(0, activeGear.maxSockets)) {
      if (!sid) continue;
      const rune = bundle.socketables.socketables.find((r) => r.id === sid);
      if (!rune || rune.calculationAvailable === false) continue;
      for (const rm of getSocketableModsForGearSlot(rune, activeGear)) applyStatLine(rm, acc);
    }
    const items: Array<{ label: string; value: string }> = [];
    if (acc.skillLevelBonus > 0) items.push({ label: '스킬 레벨', value: `+${acc.skillLevelBonus}` });
    if (acc.incDmgPct > 0) items.push({ label: '피해 증가', value: `+${acc.incDmgPct}%` });
    if (acc.extraDmgPct > 0) items.push({ label: '추가 원소', value: `+${acc.extraDmgPct}%` });
    if (acc.incSpeedPct > 0) items.push({ label: '공/시전 속도', value: `+${acc.incSpeedPct}%` });
    if (acc.critChanceIncPct > 0) items.push({ label: '치명타 확률', value: `+${acc.critChanceIncPct}%` });
    if (acc.critMultiPct > 0) items.push({ label: '치명타 배율', value: `+${acc.critMultiPct}%` });
    if (acc.flatLife > 0) items.push({ label: '생명력', value: `+${acc.flatLife}` });
    if ((activeGear.energyShield ?? 0) + acc.flatEs > 0) {
      items.push({ label: '에너지 보호막', value: `+${(activeGear.energyShield ?? 0) + acc.flatEs}` });
    }
    if ((activeGear.armour ?? 0) + acc.flatArmour > 0) {
      items.push({ label: '방어도', value: `+${(activeGear.armour ?? 0) + acc.flatArmour}` });
    }
    if ((activeGear.evasion ?? 0) + acc.flatEvasion > 0) {
      items.push({ label: '회피', value: `+${(activeGear.evasion ?? 0) + acc.flatEvasion}` });
    }
    if (acc.spirit > 0) items.push({ label: '정신력', value: `+${acc.spirit}` });
    if (acc.eleResPct > 0) items.push({ label: '원소 저항', value: `+${Math.round(acc.eleResPct)}%` });
    if (acc.chaosResPct > 0) items.push({ label: '카오스 저항', value: `+${acc.chaosResPct}%` });
    return items.slice(0, 6);
  }, [activeGear, bundle]);

  const compatibleRunes = useMemo(() => {
    if (!bundle || !activeGear) return [];
    const q = runeSearch.trim().toLowerCase();
    return bundle.socketables.socketables
      .filter((r) => isSocketableCompatibleWithSlot(r, activeGear))
      .filter((r) => {
        if (!q) return true;
        const mods = getSocketableModsForGearSlot(r, activeGear).join(' ').toLowerCase();
        return r.nameKo.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || mods.includes(q);
      })
      .slice(0, 90);
  }, [bundle, activeGear, runeSearch]);

  const anointedNode = useMemo(
    () => (pob.anointedNodeId && bundle ? bundle.tree.nodes[pob.anointedNodeId] ?? null : null),
    [pob.anointedNodeId, bundle],
  );

  if (!bundle || !report || !activeGear) return null;

  const handlePasteGearClipboard = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 10) {
      store.equipPastedItemToGearSlot(selectedGearSlot, text);
    } else {
      setGearPasteOpen(true);
      store.pushToast('gold', '수동 아이템 붙여넣기', '인게임에서 Ctrl+C한 아이템 원문을 아래 입력창에 붙여넣어 주세요.');
    }
  };

  const applyBatchItemText = (rawText: string) => {
    const trimmed = rawText.trim();
    if (trimmed.length < 10) {
      store.pushToast('gold', '아이템 원문 필요', '인게임에서 아이템 위에 커서를 올리고 Ctrl+C한 뒤 버튼을 눌러 주세요.');
      return;
    }
    const parsed = parsePoe2ItemText(trimmed, store.selectedBuild);
    if (!parsed) {
      store.pushToast('crimson', '아이템 파싱 실패', 'PoE 2 인게임 Ctrl+C 아이템 원문 형식이 아닙니다.');
      return;
    }
    let slotId: GearSlotId;
    if (batchTargetMode !== 'auto') {
      slotId = batchTargetMode;
    } else {
      const guessed = guessGearSlotFromItemText(trimmed);
      if (guessed === 'ring_1' && batchEquippedSlots.includes('ring_1') && !batchEquippedSlots.includes('ring_2')) {
        slotId = 'ring_2';
      } else {
        slotId = guessed;
      }
    }
    const untranslatedMods = parsed.mods
      .map((m) => m.text)
      .filter((line) => hasHangul(line) && !translateModLineToPob(line).translated);

    store.equipPastedItemToGearSlot(slotId, trimmed);
    setSelectedGearSlot(slotId);
    setBatchEquippedSlots((prev) => (prev.includes(slotId) ? prev : [...prev, slotId]));
    setBatchLastSummary({
      slotKo: GEAR_SLOT_LABELS_KO[slotId],
      itemName: parsed.name,
      untranslatedMods,
    });
    setBatchPasteDraft('');
  };

  // Manual single-shot clipboard read on direct click (GGG ToS 3.30.0 compliant).
  const handleBatchClipboardClick = async () => {
    const text = await readClipboard();
    if (text && text.trim().length >= 10) {
      applyBatchItemText(text);
    } else {
      store.pushToast('gold', '클립보드 비어 있음', '인게임에서 아이템을 Ctrl+C한 뒤 다시 누르거나 아래 입력창에 붙여넣어 주세요.');
    }
  };

  const handleCraftEquip = (toStash: boolean) => {
    if (!activeCraftBase) return;
    const cleanedMods = craftModLines.map((line) => line.trim()).filter(Boolean);
    const crafted = craftGearSlotFromBase(activeCraftBase, selectedGearSlot, craftNameDraft, cleanedMods);
    if (toStash) {
      store.addPob2StashItem(selectedGearSlot, crafted, '베이스 제작');
    } else {
      store.updatePob2GearSlot(selectedGearSlot, crafted);
      store.pushToast('jade', `아이템 제작 장착 · ${crafted.nameKo}`, `${crafted.slotKo} 부위에 적용했습니다.`);
      setRightMode('edit');
    }
  };

  const handleSaveGearSet = () => {
    const name = gearSetNameDraft.trim() || `장비 세트 ${gearSets.length + 1}`;
    store.savePob2GearSet(name);
    setGearSetNameDraft('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="quiet-toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Swords size={14} style={{ color: 'var(--gold)' }} />
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>무기 세트</span>
            <div className="segmented" role="group" aria-label="활성 무기 세트 전환">
              <button
                type="button"
                className={`segmented-btn ${activeWeaponSet === 1 ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: 12.5 }}
                onClick={() => store.setPob2ActiveWeaponSet(1)}
              >
                세트 I
              </button>
              <button
                type="button"
                className={`segmented-btn ${activeWeaponSet === 2 ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: 12.5 }}
                onClick={() => store.setPob2ActiveWeaponSet(2)}
              >
                세트 II
              </button>
              {hasThirdWeaponSet(pob) && (
                <button type="button" className={`segmented-btn ${activeWeaponSet === 3 ? 'active' : ''}`}
                  onClick={() => store.setPob2ActiveWeaponSet(3)}>세트 III</button>
              )}
            </div>
          </div>

          {activeWeaponSet === 2 && (['weapon', 'offhand'] as const).map(slot => (
            <label key={slot}>
              <input type="checkbox" checked={pob.weaponSet2Shared?.[slot] ?? false}
                onChange={event => {
                  const shared = event.currentTarget.checked;
                  store.setPob2State(prev => ({
                    ...prev, weaponSet2Shared: { weapon: false, offhand: false, ...prev.weaponSet2Shared, [slot]: shared },
                  }));
                }} /> {slot === 'weapon' ? '주 무기' : '보조 장비'}를 I와 공유
            </label>
          ))}
          <span className="telemetry-divider" />

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Layers size={14} style={{ color: 'var(--text-muted)' }} />
            <select
              className="select"
              style={{ height: 32 }}
              aria-label="장비 세트 선택"
              value={pob.activeGearSetId ?? ''}
              onChange={(e) => {
                if (e.target.value) store.switchPob2GearSet(e.target.value);
              }}
            >
              <option value="">현재 장착 장비 ({gearSets.length}개 세트 저장됨)</option>
              {gearSets.map((gs) => (
                <option key={gs.id} value={gs.id}>
                  세트: {gs.nameKo}
                </option>
              ))}
            </select>
            <input
              className="input"
              style={{ height: 32, width: 148 }}
              placeholder="새 장비 세트 이름"
              aria-label="새 장비 세트 이름"
              value={gearSetNameDraft}
              onChange={(e) => setGearSetNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeComposing(e)) handleSaveGearSet();
              }}
            />
            <button type="button" className="btn btn-sm" onClick={handleSaveGearSet}>
              <Plus size={12} />
              세트 저장
            </button>
            {pob.activeGearSetId && gearSets.some((gs) => gs.id === pob.activeGearSetId) && (
              confirmDeleteGearSetId === pob.activeGearSetId ? (
                <span style={{ display: 'inline-flex', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      const targetId = pob.activeGearSetId!;
                      setConfirmDeleteGearSetId(null);
                      store.deletePob2GearSet(targetId);
                    }}
                  >
                    세트 삭제 확인
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setConfirmDeleteGearSetId(null)}
                  >
                    취소
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label="선택 장비 세트 삭제"
                  onClick={() => setConfirmDeleteGearSetId(pob.activeGearSetId!)}
                >
                  <Trash2 size={12} />
                </button>
              )
            )}
          </div>
        </div>

        <div className="segmented" role="tablist" aria-label="장비 편집 도구">
          <button
            type="button"
            role="tab"
            aria-selected={rightMode === 'edit'}
            className={`segmented-btn ${rightMode === 'edit' ? 'active' : ''}`}
            style={{ padding: '4px 10px', fontSize: 12.5 }}
            onClick={() => setRightMode('edit')}
          >
            장착 · 소켓
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightMode === 'craft'}
            className={`segmented-btn ${rightMode === 'craft' ? 'active' : ''}`}
            style={{ padding: '4px 10px', fontSize: 12.5 }}
            onClick={() => {
              setRightMode('craft');
              setCraftBaseId(basesForSlot[0]?.id ?? POE2_ITEM_BASES[0].id);
            }}
          >
            <Hammer size={12} />
            아이템 제작
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightMode === 'uniques'}
            className={`segmented-btn ${rightMode === 'uniques' ? 'active' : ''}`}
            style={{ padding: '4px 10px', fontSize: 12.5 }}
            onClick={() => setRightMode('uniques')}
          >
            <Sparkles size={12} />
            고유 ({POE2_UNIQUE_ITEMS.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightMode === 'stash'}
            className={`segmented-btn ${rightMode === 'stash' ? 'active' : ''}`}
            style={{ padding: '4px 10px', fontSize: 12.5 }}
            onClick={() => setRightMode('stash')}
          >
            <Archive size={12} />
            보관함 ({stash.length})
          </button>
        </div>
      </div>

      <div className="two-col-split">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <section className="panel" aria-label="장비 10부위 장착 목록">
            <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
              <h2 className="panel-title">
                장비 10부위 · 무기 세트 {setLabel}
              </h2>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span className="panel-hint num">장착 룬·핵 {report.socketedRuneCount}개</span>
                <button
                  type="button"
                  className={`btn btn-sm ${batchWizardOpen ? 'btn-primary' : ''}`}
                  onClick={() => setBatchWizardOpen((v) => !v)}
                >
                  <ClipboardPaste size={12} />
                  10부위 빠른 등록 ({batchEquippedSlots.length}/10)
                </button>
              </div>
            </div>
            {batchWizardOpen && (
              <div
                style={{
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  background: 'var(--bg-input)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    <strong>내 캐릭터 10부위 빠른 등록 (수동 1클릭)</strong> — 인게임에서 장비를 <span className="mono">Ctrl+C</span>한 뒤 버튼을 누르면 부위를 자동 판별해 연속 장착합니다. (약관 3.30.0 준수 · 백그라운드 감시 없음)
                  </div>
                  {batchEquippedSlots.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        setBatchEquippedSlots([]);
                        setBatchLastSummary(null);
                      }}
                    >
                      진행 초기화
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`filter-chip ${batchTargetMode === 'auto' ? 'active' : ''}`}
                    onClick={() => setBatchTargetMode('auto')}
                  >
                    자동 부위 판별
                  </button>
                  {GEAR_SLOT_ORDER.map((sid) => {
                    const done = batchEquippedSlots.includes(sid);
                    return (
                      <button
                        key={sid}
                        type="button"
                        className={`filter-chip ${batchTargetMode === sid ? 'active' : ''}`}
                        onClick={() => setBatchTargetMode(sid)}
                        style={done ? { borderColor: 'var(--jade)', color: 'var(--jade)' } : undefined}
                      >
                        {done && <Check size={10} style={{ marginRight: 3 }} />}
                        {GEAR_SLOT_LABELS_KO[sid]}
                      </button>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => void handleBatchClipboardClick()}
                  >
                    <ClipboardPaste size={13} />
                    {batchTargetMode === 'auto'
                      ? '클립보드에서 자동 부위 판별 장착'
                      : `클립보드 → ${GEAR_SLOT_LABELS_KO[batchTargetMode]} 장착`}
                  </button>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    반지 2개는 자동 판별 시 반지 1 → 반지 2 순서로 채워집니다.
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <textarea
                    className="textarea mono"
                    rows={2}
                    style={{ fontSize: 11.5 }}
                    placeholder="클립보드 접근이 막힌 웹 환경에서는 여기에 Ctrl+V 후 [붙여넣기 장착]을 누르세요"
                    value={batchPasteDraft}
                    onChange={(e) => setBatchPasteDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={batchPasteDraft.trim().length < 10}
                    onClick={() => applyBatchItemText(batchPasteDraft)}
                  >
                    붙여넣기 장착
                  </button>
                </div>
                {batchLastSummary && (
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div>
                      <span className="tag tag-jade" style={{ marginRight: 6 }}>최근 장착</span>
                      <strong>{batchLastSummary.slotKo}</strong> · {batchLastSummary.itemName}
                    </div>
                    {batchLastSummary.untranslatedMods.length > 0 ? (
                      <div style={{ color: 'var(--gold-bright)', fontSize: 11.5 }}>
                        PoB2 미변환 한글 옵션 ({batchLastSummary.untranslatedMods.length}줄):{' '}
                        {batchLastSummary.untranslatedMods.join(' / ')}
                      </div>
                    ) : (
                      <div style={{ color: 'var(--jade)', fontSize: 11.5 }}>
                        모든 한글 옵션이 PoB2 영문 계산식으로 정상 변환되었습니다.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            <div>
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>부위</th>
                    <th>장착 아이템</th>
                    <th className="right">소켓</th>
                  </tr>
                </thead>
                <tbody>
                  {GEAR_SLOT_ORDER.map((slotId) => {
                    const g = effectiveGear[slotId];
                    const selected = slotId === selectedGearSlot;
                    const filled = g.socketedIds.slice(0, g.maxSockets).filter(Boolean).length;
                    const isWeaponPair = slotId === 'weapon' || slotId === 'offhand';
                    return (
                      <tr
                        key={slotId}
                        style={{
                          cursor: 'pointer',
                          background: selected ? 'rgba(255, 255, 255, 0.055)' : undefined,
                          boxShadow: selected ? 'inset 3px 0 0 var(--gold)' : undefined,
                        }}
                        onClick={() => setSelectedGearSlot(slotId)}
                      >
                        <td className="nowrap" style={{ padding: '8px 14px' }}>
                          <span className={selected ? 'cell-strong' : ''}>{g.slotKo}</span>
                          {isWeaponPair && (
                            <span
                              className={`tag ${activeWeaponSet === 2 ? 'tag-jade' : 'tag-quiet'}`}
                              style={{ marginLeft: 5, fontSize: 10.5 }}
                            >
                              {setLabel}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '8px 14px' }}>
                          <div className="cell-strong">{g.nameKo}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {g.baseType} · {g.itemLevel}레벨
                            {slotId === 'amulet' && anointedNode && (
                              <span style={{ color: 'var(--gold-bright)', marginLeft: 6 }}>
                                · 성유: {localizePoe2NodeNameKo(anointedNode)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="right nowrap" style={{ padding: '8px 14px' }}>
                          {g.maxSockets > 0 ? (
                            <span className={`tag num ${filled === g.maxSockets ? 'tag-jade' : 'tag-quiet'}`}>
                              {filled}/{g.maxSockets} 홈
                            </span>
                          ) : (
                            <span className="meta-chip">소켓 없음</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="panel-footer">
              {precisePlayer ? (
                <span className="num">
                  PoB2 정밀 · 방어 {fmtInt(pobNum(precisePlayer, 'Armour'))} · 회피 {fmtInt(pobNum(precisePlayer, 'Evasion'))} · 에너지 보호막{' '}
                  {fmtInt(pobNum(precisePlayer, 'EnergyShield'))}
                </span>
              ) : report.calculation.completeDpsAvailable ? (
                <>
                  <span>방어 {report.totalArmour.toLocaleString()} · 회피 {report.totalEvasion.toLocaleString()} · 룬 수호 {report.totalRunicWard.toLocaleString()}</span>
                  <span className="num">원소 {report.eleResPct}% / 카오스 {report.chaosResPct}%</span>
                </>
              ) : (
                <span>방어 · 회피 · 룬 수호 · 저항은 1.0 데스크톱 PoB2 필요</span>
              )}
            </div>
          </section>

          <section className="panel" aria-label="플라스크 2칸 및 호신부">
            <div className="panel-header" style={{ padding: '10px 16px' }}>
              <h2 className="panel-title">
                <FlaskConical size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
                플라스크 (2칸) · 호신부 ({charms.length}칸)
              </h2>
              <span className="panel-hint">
                활성 플라스크 {flasks.filter((f) => f.enabled).length} · 호신부 {charms.filter((c) => c.enabled).length}
              </span>
            </div>
            <div className="panel-body" style={{ padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
                {flasks.map((fl) => {
                  const isEditing = editingConsumableId === fl.id;
                  return (
                    <div
                      key={fl.id}
                      style={{
                        border: `1px solid ${fl.enabled ? 'var(--jade)' : 'var(--border-subtle)'}`,
                        borderRadius: 6,
                        padding: '8px 10px',
                        background: fl.enabled ? 'rgba(71, 201, 148, 0.06)' : 'rgba(255,255,255,0.02)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className={`plain-check ${fl.enabled ? 'checked' : ''}`}
                          aria-pressed={fl.enabled}
                          onClick={() => store.updatePob2Flask(fl.id, { enabled: !fl.enabled })}
                        >
                          <span className="plain-check-box" aria-hidden="true">
                            {fl.enabled && <Check size={10} strokeWidth={3} />}
                          </span>
                          <strong style={{ fontSize: 12.5 }}>{fl.kind === 'life' ? '생명력 플라스크' : '마나 플라스크'}</strong>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ height: 22, padding: '0 6px', fontSize: 11.5 }}
                          onClick={() => setEditingConsumableId(isEditing ? null : fl.id)}
                        >
                          {isEditing ? '닫기' : '편집'}
                        </button>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {fl.nameKo} · 회복 <span className="num">{fl.recoveryAmount}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {fl.modLines.length > 0 ? fl.modLines.map(localizePoe2StatKo).join(' · ') : '옵션 없음'}
                      </div>
                      {isEditing && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4, borderTop: '1px solid var(--border-subtle)' }}>
                          <input
                            className="input"
                            style={{ height: 28, fontSize: 12 }}
                            aria-label={`${fl.nameKo} 이름`}
                            value={fl.nameKo}
                            onChange={(e) => store.updatePob2Flask(fl.id, { nameKo: e.target.value })}
                          />
                          <textarea
                            className="textarea"
                            rows={2}
                            style={{ fontSize: 12 }}
                            aria-label={`${fl.nameKo} 옵션`}
                            value={fl.modLines.join('\n')}
                            onChange={(e) =>
                              store.updatePob2Flask(fl.id, {
                                modLines: e.target.value.split('\n'),
                              })
                            }
                            onBlur={(e) =>
                              store.updatePob2Flask(fl.id, {
                                modLines: e.target.value.split('\n').filter((l) => l.trim().length > 0),
                              })
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
                {charms.map((ch) => {
                  const isEditing = editingConsumableId === ch.id;
                  return (
                    <div
                      key={ch.id}
                      style={{
                        border: `1px solid ${ch.enabled ? 'var(--gold-border)' : 'var(--border-subtle)'}`,
                        borderRadius: 6,
                        padding: '8px 10px',
                        background: ch.enabled ? 'rgba(212, 168, 83, 0.08)' : 'rgba(255,255,255,0.02)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className={`plain-check ${ch.enabled ? 'checked' : ''}`}
                          aria-pressed={ch.enabled}
                          onClick={() => store.updatePob2Charm(ch.id, { enabled: !ch.enabled })}
                        >
                          <span className="plain-check-box" aria-hidden="true">
                            {ch.enabled && <Check size={10} strokeWidth={3} />}
                          </span>
                          <strong style={{ fontSize: 12 }}>{ch.nameKo.split('(')[0].trim()}</strong>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ height: 22, padding: '0 6px', fontSize: 11.5 }}
                          onClick={() => setEditingConsumableId(isEditing ? null : ch.id)}
                        >
                          {isEditing ? '닫기' : '편집'}
                        </button>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{ch.triggerKo}</div>
                      <div style={{ fontSize: 11.5, color: ch.enabled ? 'var(--jade)' : 'var(--text-secondary)' }}>
                        {ch.modLines.length > 0 ? ch.modLines.map(localizePoe2StatKo).join(' · ') : '옵션 없음'}
                      </div>
                      {isEditing && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4, borderTop: '1px solid var(--border-subtle)' }}>
                          <input
                            className="input"
                            style={{ height: 28, fontSize: 12 }}
                            aria-label={`${ch.nameKo} 이름`}
                            value={ch.nameKo}
                            onChange={(e) => store.updatePob2Charm(ch.id, { nameKo: e.target.value })}
                          />
                          <textarea
                            className="textarea"
                            rows={2}
                            style={{ fontSize: 12 }}
                            aria-label={`${ch.nameKo} 옵션`}
                            value={ch.modLines.join('\n')}
                            onChange={(e) =>
                              store.updatePob2Charm(ch.id, {
                                modLines: e.target.value.split('\n'),
                              })
                            }
                            onBlur={(e) =>
                              store.updatePob2Charm(ch.id, {
                                modLines: e.target.value.split('\n').filter((l) => l.trim().length > 0),
                              })
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </div>

        {rightMode === 'edit' && (
          <section className="panel stretch-panel" aria-label="선택 장비 소켓 장착 관리">
            <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h2 className="panel-title" style={{ flex: '1 1 220px', minWidth: 0 }}>
                {activeGear.slotKo} · {activeGear.nameKo}
              </h2>
              <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => store.addPob2StashItem(selectedGearSlot, activeGear, '현재 장착 저장')}
                >
                  <Archive size={13} />
                  보관함에 저장
                </button>
                <button type="button" className="btn btn-sm" onClick={() => void handlePasteGearClipboard()}>
                  <ClipboardPaste size={13} />
                  Ctrl+C 아이템 장착
                </button>
                {store.pobPrecise.view.available && (
                  <button type="button" className="btn btn-sm btn-gold-outline" onClick={() => setPobEditorOpen(true)}>
                    <Hammer size={13} />
                    PoB2 아이템 편집기
                  </button>
                )}
                {!store.pobPrecise.view.available && !report.calculation.completeDpsAvailable && (
                  <span className="tag tag-quiet" title="호환되는 PoB2 1.0 계산 번들이 없어 편집기 기반 재계산을 제공하지 않습니다.">
                    PoB2 아이템 편집기 · 1.0 미지원
                  </span>
                )}
              </div>
            </div>

            <div className="panel-body panel-grow" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {gearPasteOpen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <textarea
                    className="textarea mono"
                    rows={4}
                    placeholder="인게임에서 Ctrl+C한 PoE 2 장비 원문을 붙여넣으세요..."
                    value={gearPasteDraft}
                    onChange={(e) => setGearPasteDraft(e.target.value)}
                  />
                  {gearPasteDraft.trim().length >= 10 && !report.calculation.completeDpsAvailable && (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      1.0 모드에서는 장착 후 바로 PoB2 정밀 계산 또는 [아이템 감정] 탭에서 업그레이드 효과를 확인하세요.
                    </div>
                  )}
                  {gearPasteDraft.trim().length >= 10 && report.calculation.completeDpsAvailable && (() => {
                    const preview = comparePastedItemAgainstSlot(
                      bundle.tree,
                      bundle.gems,
                      bundle.socketables,
                      pob,
                      gearPasteDraft,
                      selectedGearSlot,
                    );
                    if (!preview) return null;
                    const lifeRow = preview.rows.find((r) => r.key === 'totalLife');
                    const eleRow = preview.rows.find((r) => r.key === 'eleResPct');
                    return (
                      <div className="sub-card" style={{ padding: '8px 10px', fontSize: 12, display: 'grid', gap: 4 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong>장착 전후 미리보기 · {preview.candidate.nameKo}</strong>
                          <span className="panel-hint">{GEAR_SLOT_LABELS_KO[selectedGearSlot]}</span>
                        </div>
                        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }} className="num">
                          <span>
                            DPS{' '}
                            <strong style={{ color: preview.dpsDeltaPct >= 0 ? 'var(--jade)' : 'var(--crimson)' }}>
                              {fmtSigned(preview.dpsDeltaPct)}%
                            </strong>
                          </span>
                          <span>
                            EHP{' '}
                            <strong style={{ color: preview.ehpDeltaPct >= 0 ? 'var(--jade)' : 'var(--crimson)' }}>
                              {fmtSigned(preview.ehpDeltaPct)}%
                            </strong>
                          </span>
                          {lifeRow && lifeRow.delta !== 0 && (
                            <span>생명력 <strong>{fmtSigned(lifeRow.delta)}</strong></span>
                          )}
                          {eleRow && eleRow.delta !== 0 && (
                            <span>원소 저항 <strong>{fmtSigned(eleRow.delta)}%</strong></span>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                  {(() => {
                    const trimmed = gearPasteDraft.trim();
                    if (trimmed.length < 10) return null;
                    const detectedSlot = guessGearSlotFromItemText(trimmed);
                    const isRingPair =
                      (detectedSlot === 'ring_1' || detectedSlot === 'ring_2') &&
                      (selectedGearSlot === 'ring_1' || selectedGearSlot === 'ring_2');
                    if (detectedSlot === selectedGearSlot || isRingPair) return null;
                    return (
                      <div
                        role="status"
                        style={{
                          padding: '7px 10px',
                          borderRadius: 6,
                          border: '1px solid var(--gold-border)',
                          background: 'rgba(212, 168, 83, 0.08)',
                          fontSize: 12,
                          color: 'var(--gold-bright)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span>
                          감지된 부위는 <strong>{GEAR_SLOT_LABELS_KO[detectedSlot]}</strong>입니다. (현재 선택: {GEAR_SLOT_LABELS_KO[selectedGearSlot]})
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            store.equipPastedItemToGearSlot(detectedSlot, gearPasteDraft);
                            setSelectedGearSlot(detectedSlot);
                            setGearPasteDraft('');
                            setGearPasteOpen(false);
                          }}
                        >
                          {GEAR_SLOT_LABELS_KO[detectedSlot]}에 장착
                        </button>
                      </div>
                    );
                  })()}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={gearPasteDraft.trim().length < 10}
                      onClick={() => {
                        store.equipPastedItemToGearSlot(selectedGearSlot, gearPasteDraft);
                        setGearPasteDraft('');
                        setGearPasteOpen(false);
                      }}
                    >
                      {GEAR_SLOT_LABELS_KO[selectedGearSlot]}에 장착
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setGearPasteDraft('');
                        setGearPasteOpen(false);
                      }}
                    >
                      취소
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 110px), 1fr))', gap: 8 }}>
                <label className="calc-field">
                  아이템 이름
                  <input
                    className="input"
                    value={activeGear.nameKo}
                    onChange={(e) => store.updatePob2GearSlot(selectedGearSlot, { nameKo: e.target.value })}
                  />
                </label>
                <label className="calc-field">
                  베이스 타입
                  <input
                    className="input"
                    value={activeGear.baseType}
                    onChange={(e) => store.updatePob2GearSlot(selectedGearSlot, { baseType: e.target.value })}
                  />
                </label>
                <label className="calc-field">
                  소켓 (0~4)
                  <NumericInput
                    integer
                    min={0}
                    max={4}
                    emptyFallback={0}
                    className="input num"
                    value={activeGear.maxSockets}
                    onChangeValue={(maxSockets) =>
                      store.updatePob2GearSlot(selectedGearSlot, { maxSockets })
                    }
                  />
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 110px), 1fr))', gap: 8 }}>
                {selectedGearSlot === 'weapon' ||
                (selectedGearSlot === 'offhand' &&
                  !/(shield|quiver|focus|방패|화살통|집중구)/i.test(activeGear.baseType || '')) ? (
                  <>
                    <label className="calc-field">
                      최소 물리 피해
                      <NumericInput
                        min={0}
                        emptyFallback={0}
                        className="input num"
                        value={activeGear.physMin ?? 48}
                        onChangeValue={(physMin) =>
                          store.updatePob2GearSlot(selectedGearSlot, { physMin })
                        }
                      />
                    </label>
                    <label className="calc-field">
                      최대 물리 피해
                      <NumericInput
                        min={0}
                        emptyFallback={0}
                        className="input num"
                        value={activeGear.physMax ?? 84}
                        onChangeValue={(physMax) =>
                          store.updatePob2GearSlot(selectedGearSlot, { physMax })
                        }
                      />
                    </label>
                    <label className="calc-field">
                      초당 공격
                      <NumericInput
                        min={0.1}
                        emptyFallback={1.5}
                        commitOnChange={false}
                        className="input num"
                        value={activeGear.attacksPerSec ?? 1.5}
                        onChangeValue={(attacksPerSec) =>
                          store.updatePob2GearSlot(selectedGearSlot, { attacksPerSec })
                        }
                      />
                    </label>
                    <label className="calc-field">
                      기본 치확 (%)
                      <NumericInput
                        min={0}
                        emptyFallback={0}
                        className="input num"
                        value={activeGear.weaponCritPct ?? 10}
                        onChangeValue={(weaponCritPct) =>
                          store.updatePob2GearSlot(selectedGearSlot, { weaponCritPct })
                        }
                      />
                    </label>
                  </>
                ) : !['amulet', 'ring_1', 'ring_2', 'belt'].includes(selectedGearSlot) ? (
                  <>
                    <label className="calc-field">
                      방어도
                      <NumericInput
                        min={0}
                        emptyFallback={0}
                        className="input num"
                        value={activeGear.armour ?? 0}
                        onChangeValue={(armour) =>
                          store.updatePob2GearSlot(selectedGearSlot, { armour })
                        }
                      />
                    </label>
                    <label className="calc-field">
                      회피
                      <NumericInput
                        min={0}
                        emptyFallback={0}
                        className="input num"
                        value={activeGear.evasion ?? 0}
                        onChangeValue={(evasion) =>
                          store.updatePob2GearSlot(selectedGearSlot, { evasion })
                        }
                      />
                    </label>
                    <label className="calc-field">
                      에너지 보호막
                      <NumericInput
                        min={0}
                        emptyFallback={0}
                        className="input num"
                        value={activeGear.energyShield ?? 0}
                        onChangeValue={(energyShield) =>
                          store.updatePob2GearSlot(selectedGearSlot, { energyShield })
                        }
                      />
                    </label>
                    {(store.displayPrefs?.uiMode === 'expert' || (activeGear.runicWard ?? 0) > 0) && (
                      <label className="calc-field">
                        룬 수호
                        <NumericInput
                          min={0}
                          emptyFallback={0}
                          className="input num"
                          value={activeGear.runicWard ?? 0}
                          onChangeValue={(runicWard) =>
                            store.updatePob2GearSlot(selectedGearSlot, { runicWard })
                          }
                        />
                      </label>
                    )}
                  </>
                ) : null}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)' }}>
                  장비 소켓 장착물 (PoE 2 실제 룬 · 영혼 핵 · 탈리스만 등 {bundle.socketables.socketables.length}종 중 호환 {compatibleRunes.length}종)
                </span>
                <input
                  className="input"
                  style={{ height: 32 }}
                  placeholder="룬 · 영혼 핵 검색 (예: 영혼 핵, 강철, 폭풍, 정신력)"
                  value={runeSearch}
                  onChange={(e) => setRuneSearch(e.target.value)}
                />

                {activeGear.maxSockets > 0 ? (
                  <div className="flat-list">
                    {Array.from({ length: activeGear.maxSockets }, (_, idx) => {
                      const currentId = activeGear.socketedIds[idx] ?? '';
                      const chosen = bundle.socketables.socketables.find((r) => r.id === currentId);
                      const chosenMods = chosen ? getSocketableModsForGearSlot(chosen, activeGear) : [];
                      return (
                        <div
                          key={idx}
                          style={{
                            padding: '7px 0',
                            borderBottom: idx < activeGear.maxSockets - 1 ? '1px solid var(--border-subtle)' : 'none',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 4,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="meta-chip num">소켓 #{idx + 1}</span>
                            <select
                              className="select"
                              style={{ flex: 1, width: '100%', height: 32 }}
                              aria-label={`${activeGear.slotKo} 소켓 ${idx + 1} 장착물`}
                              value={currentId}
                              onChange={(e) => store.socketPob2GearRune(selectedGearSlot, idx, e.target.value)}
                            >
                              <option value="">(빈 홈)</option>
                              {chosen && !compatibleRunes.some((r) => r.id === chosen.id) && (
                                <option value={chosen.id}>{chosen.nameKo}</option>
                              )}
                              {compatibleRunes.map((r) => (
                                <option key={r.id} value={r.id}>
                                  [{r.kind === 'SoulCore' ? '영혼 핵' : r.kind === 'Idol' ? '우상' : r.kind === 'AbyssalEye' ? '심연의 눈' : '룬'}] {r.nameKo}
                                  {r.calculationAvailable === false ? ' · 수치 미적용' : ''}
                                </option>
                              ))}
                            </select>
                            {currentId && (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                aria-label="소켓 비우기"
                                onClick={() => store.socketPob2GearRune(selectedGearSlot, idx, '')}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                          {chosenMods.length > 0 && (
                            <div style={{ fontSize: 12.5, color: chosen?.calculationAvailable === false ? 'var(--text-muted)' : 'var(--jade)', paddingLeft: 2, lineHeight: 1.45 }}>
                              {chosen?.calculationAvailable === false ? '1.0 원본 효과 · 계산 미적용' : `적용 효과 (${activeGear.slotKo})`}:
                              {' '}{chosenMods.map((m) => localizePoe2StatKo(m)).join(' · ')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    장신구 부위는 기본 소켓이 없습니다. 위 [소켓]을 늘리면 특수 타락/각인 소켓을 테스트할 수 있습니다.
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)' }}>
                  현재 장착 옵션 (줄바꿈으로 직접 수정 가능)
                </div>
                {(editBloodSkills.triggers.length > 0 || editBloodSkills.directs.length > 0) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }} aria-label="혈흔 부여 스킬 빠른 추가">
                    <span style={{ fontSize: 11.5, color: 'var(--gold-bright)', fontWeight: 600 }}>혈흔 스킬 부여:</span>
                    {editBloodSkills.triggers.map((trig) => {
                      const lvl = defaultGrantedSkillLevelForItemLevel(activeGear.itemLevel);
                      return (
                        <button
                          key={trig.modId}
                          type="button"
                          className="filter-chip"
                          title={`${trig.modLinesKo[0]} · Lv.${lvl} ${trig.grantedSkillNameKo} 부여`}
                          onClick={() => {
                            const additions = [
                              `Grants Skill: Level ${lvl} ${trig.grantedSkillNameEn}`,
                              ...trig.modLinesEn.map((l) => `{fractured}${l}`),
                            ];
                            store.updatePob2GearSlot(selectedGearSlot, {
                              modLines: appendModLinesUnique(activeGear.modLines, additions),
                            });
                            store.pushToast(
                              'gold',
                              `${trig.grantedSkillNameKo} Lv.${lvl} 장착`,
                              '스킬 탭에서 감지된 부여 스킬을 등록하고 보조 젬을 연결하세요.',
                            );
                          }}
                        >
                          + {trig.grantedSkillNameKo} (Lv.{lvl})
                        </button>
                      );
                    })}
                    {editBloodSkills.directs.map((dir) => (
                      <button
                        key={dir.modId}
                        type="button"
                        className="filter-chip"
                        title={dir.modLineKo}
                        onClick={() => {
                          store.updatePob2GearSlot(selectedGearSlot, {
                            modLines: appendModLinesUnique(activeGear.modLines, [dir.modLineEn]),
                          });
                        }}
                      >
                        + {dir.grantedSkillNameKo}
                      </button>
                    ))}
                  </div>
                )}
                <textarea
                  className="textarea"
                  rows={5}
                  style={{ height: 108, resize: 'none', lineHeight: 1.5 }}
                  aria-label="현재 장착 옵션"
                  value={activeGear.modLines.join('\n')}
                  onChange={(e) =>
                    store.updatePob2GearSlot(selectedGearSlot, {
                      modLines: e.target.value.split('\n'),
                    })
                  }
                  onBlur={(e) =>
                    store.updatePob2GearSlot(selectedGearSlot, {
                      modLines: e.target.value.split('\n').filter((l) => l.trim().length > 0),
                    })
                  }
                />
              </div>

              {activeGearSummary.length > 0 && (
                <div
                  style={{
                    paddingTop: 10,
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5 }}>
                    <strong style={{ color: 'var(--text-primary)' }}>이 부위 + 소켓 합산 기여</strong>
                    <span className="panel-hint">실시간 엔진 파싱 결과</span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 125px), 1fr))', gap: 8 }}>
                    {activeGearSummary.map((st) => (
                      <div
                        key={st.label}
                        style={{
                          padding: '8px 11px',
                          borderRadius: 6,
                          background: 'rgba(255, 255, 255, 0.045)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: 13,
                        }}
                      >
                        <span style={{ color: 'var(--text-secondary)' }}>{st.label}</span>
                        <strong className="num" style={{ color: 'var(--text-primary)' }}>{st.value}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="panel-footer">
              <span>룬·영혼 핵·플라스크·호신부 변경 시 DPS와 방어 수치가 즉시 재계산됩니다.</span>
              <span className="num">
                {precisePlayer
                  ? `PoB2 정밀 DPS ${fmtCompact(
                      headlineDps(
                        precisePlayer,
                        store.pobPrecise.view.outputs?.mainSkill?.isMinion
                          ? (store.pobPrecise.view.outputs.minion ?? null)
                          : null,
                      ).value,
                    )}`
                  : store.pobPrecise?.view.available &&
                      !report.calculation.completeDpsAvailable &&
                      store.pobPrecise.view.state !== 'error'
                    ? 'PoB2 정밀 계산 중'
                    : `전체 DPS ${completeDpsText(report)}`}
              </span>
            </div>
          </section>
        )}

        {rightMode === 'craft' && (
          <section className="panel stretch-panel" aria-label="베이스로 아이템 만들기">
            <div className="panel-header">
              <h2 className="panel-title">베이스로 아이템 제작 · {activeGear.slotKo}</h2>
              <span className="panel-hint">베이스 선택 후 옵션 추가</span>
            </div>
            <div className="panel-body panel-grow" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label className="calc-field">
                  아이템 베이스 ({basesForSlot.length}종)
                  <select
                    className="select"
                    aria-label="제작할 베이스 선택"
                    value={activeCraftBase?.id ?? ''}
                    onChange={(e) => setCraftBaseId(e.target.value)}
                  >
                    {basesForSlot.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.nameKo} ({b.nameEn})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="calc-field">
                  제작 아이템 이름
                  <input
                    className="input"
                    placeholder={activeCraftBase ? `제작 ${activeCraftBase.nameKo}` : '아이템 이름'}
                    value={craftNameDraft}
                    onChange={(e) => setCraftNameDraft(e.target.value)}
                  />
                </label>
              </div>

              {activeCraftBase && (
                <div
                  style={{
                    padding: '9px 12px',
                    borderRadius: 6,
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 12.5,
                    color: 'var(--text-secondary)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <span>레벨 {activeCraftBase.itemLevel}</span>
                  <span>소켓 {activeCraftBase.maxSockets}홈</span>
                  {activeCraftBase.physMax ? (
                    <span>
                      물리 {activeCraftBase.physMin}~{activeCraftBase.physMax} · 공속 {activeCraftBase.attacksPerSec} · 치확 {activeCraftBase.weaponCritPct}%
                    </span>
                  ) : null}
                  {activeCraftBase.armour ? <span>방어도 {activeCraftBase.armour}</span> : null}
                  {activeCraftBase.evasion ? <span>회피 {activeCraftBase.evasion}</span> : null}
                  {activeCraftBase.energyShield ? <span>ES {activeCraftBase.energyShield}</span> : null}
                  {activeCraftBase.implicitMods.length > 0 && (
                    <span style={{ color: 'var(--gold-bright)' }}>
                      고정: {activeCraftBase.implicitMods.map(localizePoe2StatKo).join(', ')}
                    </span>
                  )}
                </div>
              )}

              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                  빠른 옵션 추가 (클릭하면 아래 목록에 추가됩니다)
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {affixesForSlot.map((aff) => (
                    <button
                      key={aff.id}
                      type="button"
                      className="filter-chip"
                      onClick={() => setCraftModLines((prev) => [...prev, aff.modLine])}
                    >
                      + {aff.labelKo}
                    </button>
                  ))}
                </div>
                {(craftBloodSkills.triggers.length > 0 || craftBloodSkills.directs.length > 0) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8 }}>
                    <span style={{ fontSize: 11.5, color: 'var(--gold-bright)', fontWeight: 600 }}>혈흔 스킬 부여 (1.0.1):</span>
                    {craftBloodSkills.triggers.map((trig) => {
                      const lvl = defaultGrantedSkillLevelForItemLevel(activeCraftBase?.itemLevel);
                      return (
                        <button
                          key={trig.modId}
                          type="button"
                          className="filter-chip"
                          title={trig.modLinesKo[0]}
                          onClick={() =>
                            setCraftModLines((prev) =>
                              appendModLinesUnique(prev, [
                                `Grants Skill: Level ${lvl} ${trig.grantedSkillNameEn}`,
                                ...trig.modLinesEn.map((l) => `{fractured}${l}`),
                              ]),
                            )
                          }
                        >
                          + {trig.grantedSkillNameKo} (Lv.{lvl})
                        </button>
                      );
                    })}
                    {craftBloodSkills.directs.map((dir) => (
                      <button
                        key={dir.modId}
                        type="button"
                        className="filter-chip"
                        title={dir.modLineKo}
                        onClick={() =>
                          setCraftModLines((prev) => appendModLinesUnique(prev, [dir.modLineEn]))
                        }
                      >
                        + {dir.grantedSkillNameKo}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <label className="calc-field">
                부여할 옵션 목록 ({craftModLines.length}줄)
                <textarea
                  className="textarea"
                  rows={6}
                  placeholder="위 빠른 옵션을 누르거나 영문/한글 PoE 2 옵션 줄을 입력하세요..."
                  value={craftModLines.join('\n')}
                  onChange={(e) => setCraftModLines(e.target.value.split('\n'))}
                />
              </label>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => handleCraftEquip(false)}>
                  <Hammer size={13} />
                  {activeGear.slotKo} 부위에 즉시 장착
                </button>
                <button type="button" className="btn btn-sm" onClick={() => handleCraftEquip(true)}>
                  <Archive size={13} />
                  보관함에 저장
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setCraftModLines([]);
                    setCraftNameDraft('');
                  }}
                >
                  초기화
                </button>
              </div>
            </div>
          </section>
        )}

        {rightMode === 'uniques' && (
          <section className="panel stretch-panel" aria-label="PoE 2 고유 아이템 목록">
            <div className="panel-header">
              <h2 className="panel-title">PoE 2 고유 아이템 도감</h2>
              <span className="panel-hint num">{filteredUniques.length}종 표시 중</span>
            </div>
            <div className="panel-body panel-grow" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
                  <Search
                    size={13}
                    style={{
                      position: 'absolute',
                      left: 10,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--text-muted)',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    className="input"
                    style={{ paddingLeft: 30, height: 32 }}
                    placeholder="고유 아이템 이름·효과 검색 (예: 아스트라멘티스, 헤드헌터, 정신력)"
                    aria-label="고유 아이템 검색"
                    value={uniqueSearch}
                    onChange={(e) => setUniqueSearch(e.target.value)}
                  />
                </div>
                <select
                  className="select"
                  style={{ height: 32 }}
                  aria-label="고유 아이템 부위 필터"
                  value={uniqueSlotFilter}
                  onChange={(e) => setUniqueSlotFilter(e.target.value as 'all' | GearSlotId)}
                >
                  <option value="all">전체 부위</option>
                  {GEAR_SLOT_ORDER.map((sid) => (
                    <option key={sid} value={sid}>
                      {effectiveGear[sid].slotKo}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 540, overflowY: 'auto' }}>
                {filteredUniques.map((u) => {
                  const targetSlot: GearSlotId =
                    (u.slotId === 'ring_1' || u.slotId === 'ring_2') &&
                    (selectedGearSlot === 'ring_1' || selectedGearSlot === 'ring_2')
                      ? selectedGearSlot
                      : u.slotId;
                  return (
                    <div
                      key={u.id}
                      style={{
                        border: '1px solid var(--border-subtle)',
                        borderRadius: 6,
                        padding: '10px 12px',
                        background: 'rgba(255,255,255,0.02)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div>
                          <strong style={{ color: 'var(--gold-bright)', fontSize: 13.5 }}>{u.nameKo}</strong>{' '}
                          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {u.nameEn} · {u.baseTypeKo}
                          </span>
                        </div>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              const equipped = equipUniqueToSlot(u, targetSlot);
                              store.updatePob2GearSlot(targetSlot, equipped);
                              setSelectedGearSlot(targetSlot);
                              store.pushToast('jade', `고유 장착 · ${u.nameKo}`, `${equipped.slotKo} 부위에 장착했습니다.`);
                            }}
                          >
                            장착
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => store.addPob2StashItem(targetSlot, equipUniqueToSlot(u, targetSlot), '고유 도감')}
                          >
                            보관함
                          </button>
                        </div>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{u.summaryKo}</div>
                      <div style={{ fontSize: 12, color: 'var(--jade)', lineHeight: 1.45 }}>
                        {u.modLines.map(localizePoe2StatKo).join(' · ')}
                      </div>
                    </div>
                  );
                })}
                {filteredUniques.length === 0 && (
                  <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                    조건에 맞는 고유 아이템이 없습니다.
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {rightMode === 'stash' && (
          <section className="panel stretch-panel" aria-label="빌드 장비 보관함">
            <div className="panel-header">
              <h2 className="panel-title">장비 보관함 ({stash.length}개)</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => store.addPob2StashItem(selectedGearSlot, activeGear, '현재 장착 복사')}
              >
                <Plus size={12} />
                현재 {activeGear.slotKo} 보관
              </button>
            </div>
            <div className="panel-body panel-grow" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {stash.length === 0 ? (
                <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.6 }}>
                  보관함에 저장된 장비가 없습니다.<br />
                  장착 중인 아이템, 제작한 아이템, 고유 아이템, 또는 거래 탭에서 비교한 매물을 보관함에 넣어 두고 자유롭게 교체해 보세요.
                </div>
              ) : (
                stash.map((entry) => (
                  <div
                    key={entry.id}
                    style={{
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 6,
                      padding: '10px 12px',
                      background: 'rgba(255,255,255,0.02)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <span className="tag tag-quiet" style={{ marginRight: 6 }}>{entry.item.slotKo}</span>
                        <strong style={{ fontSize: 13 }}>{entry.item.nameKo}</strong>
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 6 }}>
                          {entry.item.baseType} · Lv.{entry.item.itemLevel}
                        </span>
                      </div>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            store.equipPob2StashItem(entry.id);
                            setSelectedGearSlot(entry.slotId);
                          }}
                        >
                          장착
                        </button>
                        {confirmDeleteStashId === entry.id ? (
                          <span style={{ display: 'inline-flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              aria-label="보관함 아이템 삭제 확인"
                              onClick={() => {
                                setConfirmDeleteStashId(null);
                                store.deletePob2StashItem(entry.id);
                              }}
                            >
                              삭제 확인
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => setConfirmDeleteStashId(null)}
                            >
                              취소
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            aria-label="보관함 아이템 삭제"
                            onClick={() => setConfirmDeleteStashId(entry.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                      {entry.item.modLines.slice(0, 4).map(localizePoe2StatKo).join(' · ') || '옵션 없음'}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </div>
      {pobEditorOpen && <PobItemEditor store={store} slotId={selectedGearSlot} onClose={() => setPobEditorOpen(false)} />}
    </div>
  );
}
