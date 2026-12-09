import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Plus,
  Redo2,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { PassiveTreeCanvas } from '../components/PassiveTreeCanvas';
import { BUILD_PRESETS, BUILD_RATING_LABELS } from '../data/buildPresets';
import { parseOfficialBuildJson, parsePoe2RichText } from '../engine/buildCalcEngine';
import {
  applyStatLine,
  computeTopNodePower,
  createEmptyAccumulator,
  findAllocatedNodesInRadius,
  findShortestPassivePath,
  getSocketableModsForGearSlot,
  isSocketableCompatibleWithSlot,
} from '../engine/pob2Engine';
import { readClipboard, writeClipboard } from '../services/nativeBridge';
import type { AppStore } from '../store/useAppStore';
import { BuildCalcsPanel } from './BuildCalcsPanel';
import { BuildComparePanel, BuildHistoryPanel } from './BuildComparePanels';
import { BuildConfigPanel } from './BuildConfigPanel';
import type { GearSlotId } from '../types/pob2';
import { localizePoe2NodeNameKo, localizePoe2StatKo } from '../utils/pob2Ko';

interface BuildViewProps {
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

const LINK_TIERS: Array<{ links: 2 | 3 | 4 | 5 | 6; shortKo: string; orbKo: string }> = [
  { links: 2, shortKo: '2링크', orbKo: '보조 1홈' },
  { links: 3, shortKo: '3링크', orbKo: '기본 2홈' },
  { links: 4, shortKo: '4링크', orbKo: '하급 쥬얼러' },
  { links: 5, shortKo: '5링크', orbKo: '상급 쥬얼러' },
  { links: 6, shortKo: '6링크', orbKo: '완벽한 쥬얼러' },
];

export function BuildView({ store }: BuildViewProps) {
  // Tree state
  const [treeFocus, setTreeFocus] = useState<'main' | 'ascendancy'>('main');
  const [treeSearch, setTreeSearch] = useState<string>('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showNodePower, setShowNodePower] = useState<boolean>(true);
  const [shareModalOpen, setShareModalOpen] = useState<boolean>(false);
  const [shareCodeDraft, setShareCodeDraft] = useState<string>('');

  // Skills & Support search state
  const [activeSkillQuery, setActiveSkillQuery] = useState<string>('');
  const [supportFilterMode, setSupportFilterMode] = useState<'dps' | 'all'>('dps');
  const [supportSearch, setSupportSearch] = useState<string>('');

  // Gear & 305 Socketables state
  const [selectedGearSlot, setSelectedGearSlot] = useState<GearSlotId>('weapon');
  const [runeSearch, setRuneSearch] = useState<string>('');
  const [gearPasteOpen, setGearPasteOpen] = useState<boolean>(false);
  const [gearPasteDraft, setGearPasteDraft] = useState<string>('');

  // Official .build Guide state
  const [selectedIntervalIdx, setSelectedIntervalIdx] = useState<number>(0);
  const [buildFileName, setBuildFileName] = useState<string>('varashta-1.0-kr.build');
  const [importTextOpen, setImportTextOpen] = useState<boolean>(false);
  const [importDraft, setImportDraft] = useState<string>('');

  // Ready-made 1.0 build presets
  const [presetPanelOpen, setPresetPanelOpen] = useState<boolean>(false);
  const [presetDraftId, setPresetDraftId] = useState<string>(BUILD_PRESETS[0].id);
  const presetDraft = BUILD_PRESETS.find((p) => p.id === presetDraftId) ?? BUILD_PRESETS[0];

  const bundle = store.pob2Bundle;
  const pob = store.pob2State;
  const report = store.pob2Report;
  const guide = store.officialBuildGuide;
  const activeInterval = guide.level_intervals[selectedIntervalIdx] ?? guide.level_intervals[0];

  const currentClass = useMemo(
    () => bundle?.tree.classes.find((c) => c.id === pob.classId) ?? bundle?.tree.classes[0] ?? null,
    [bundle, pob.classId],
  );
  const currentAsc = useMemo(
    () =>
      currentClass?.ascendancies.find((a) => a.id === pob.ascendancyId) ??
      currentClass?.ascendancies[0] ??
      null,
    [currentClass, pob.ascendancyId],
  );

  const allocatedSet = useMemo(() => new Set(pob.allocatedNodeIds), [pob.allocatedNodeIds]);

  const allocatedJewelSockets = useMemo(() => {
    if (!bundle) return [];
    return bundle.tree.jewelSocketIds.filter((id) => allocatedSet.has(id));
  }, [bundle, allocatedSet]);

  const activeNode = useMemo(() => {
    if (!bundle) return null;
    if (selectedNodeId && bundle.tree.nodes[selectedNodeId]) return bundle.tree.nodes[selectedNodeId];
    if (allocatedJewelSockets.length > 0) return bundle.tree.nodes[allocatedJewelSockets[0]];
    if (currentClass && bundle.tree.nodes[currentClass.startNodeId]) return bundle.tree.nodes[currentClass.startNodeId];
    return null;
  }, [bundle, selectedNodeId, allocatedJewelSockets, currentClass]);

  const nodePowerList = useMemo(() => {
    if (!bundle || !showNodePower || store.buildSubTab !== 'tree') return [];
    return computeTopNodePower(bundle.tree, bundle.gems, bundle.socketables, pob, 3);
  }, [bundle, showNodePower, store.buildSubTab, pob]);

  const powerHighlightIds = useMemo(
    () => new Set(nodePowerList.map((n) => n.nodeId)),
    [nodePowerList],
  );

  const dpsSupportTotalCount = useMemo(() => {
    if (!bundle) return 0;
    return bundle.gems.supportGems.filter(
      (g) =>
        g.moreDmgPct !== 0 ||
        g.incDmgPct !== 0 ||
        g.moreSpeedPct !== 0 ||
        g.incSpeedPct !== 0 ||
        g.critChancePct !== 0 ||
        g.critMultiPct !== 0 ||
        g.penPct !== 0 ||
        g.extraDmgPct !== 0,
    ).length;
  }, [bundle]);

  const filteredActiveSkills = useMemo(() => {
    if (!bundle) return [];
    const q = activeSkillQuery.trim().toLowerCase();
    return bundle.gems.activeSkills
      .filter((g) => !g.isBuff && g.spiritCost === 0)
      .filter((g) => !q || g.nameKo.toLowerCase().includes(q) || g.name.toLowerCase().includes(q) || g.tagString.toLowerCase().includes(q))
      .slice(0, 80);
  }, [bundle, activeSkillQuery]);

  const filteredSupports = useMemo(() => {
    if (!bundle) return [];
    const q = supportSearch.trim().toLowerCase();
    return bundle.gems.supportGems
      .filter((g) => {
        if (supportFilterMode === 'dps') {
          const hasStat =
            g.moreDmgPct !== 0 ||
            g.incDmgPct !== 0 ||
            g.moreSpeedPct !== 0 ||
            g.incSpeedPct !== 0 ||
            g.critChancePct !== 0 ||
            g.critMultiPct !== 0 ||
            g.penPct !== 0 ||
            g.extraDmgPct !== 0;
          if (!hasStat) return false;
        }
        if (!q) return true;
        return g.nameKo.toLowerCase().includes(q) || g.name.toLowerCase().includes(q) || g.tagString.toLowerCase().includes(q);
      })
      .slice(0, 120);
  }, [bundle, supportFilterMode, supportSearch]);

  const activeGear = pob.gear[selectedGearSlot];

  // Live parsed stat summary for the selected equipment slot + its socketed Runes/Soul Cores
  const activeGearSummary = useMemo(() => {
    if (!activeGear || !bundle) return [];
    const acc = createEmptyAccumulator();
    if (activeGear.spirit) acc.spirit += activeGear.spirit;
    for (const m of activeGear.modLines) applyStatLine(m, acc);
    for (const sid of activeGear.socketedIds.slice(0, activeGear.maxSockets)) {
      if (!sid) continue;
      const rune = bundle.socketables.socketables.find((r) => r.id === sid);
      if (!rune) continue;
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

  const activeSetup = report?.activeSetup ?? pob.skills[0];

  const { pob2History, pob2RedoCount, undoPob2Build, redoPob2Build, pushToast } = store;
  const canUndo = pob2History.length > 0;
  const canRedo = pob2RedoCount > 0;
  const lastChangeLabel = pob2History[pob2History.length - 1]?.labelKo ?? '';

  // Ctrl/Cmd+Z undoes a build change and Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes it. Text fields keep their own undo.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) {
        return;
      }
      // An open dialog or popover owns the keyboard, whether or not focus has moved into it.
      if (document.querySelector('[role="dialog"]')) return;
      const redo = key === 'y' || event.shiftKey;
      event.preventDefault();
      if (redo) {
        if (redoPob2Build()) pushToast('gold', '다시 실행', '되돌렸던 빌드 변경을 다시 적용했습니다.');
      } else if (undoPob2Build()) {
        pushToast('gold', '실행 취소', lastChangeLabel ? `되돌린 변경: ${lastChangeLabel}` : '빌드 변경을 되돌렸습니다.');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoPob2Build, redoPob2Build, pushToast, lastChangeLabel]);

  const handleCopyShareCode = async () => {
    const code = store.exportPob2ShareCode();
    await writeClipboard(code);
    store.pushToast('jade', 'PoB2 빌드 코드 복사 완료', '전체 패시브 트리·주얼·장비·스킬 링크 전체가 코드로 복사되었습니다.');
  };

  const handlePasteGearClipboard = async () => {
    const text = await readClipboard();
    if (text && text.trim().length > 10) {
      store.equipPastedItemToGearSlot(selectedGearSlot, text);
    } else {
      setGearPasteOpen(true);
      store.pushToast('gold', '수동 아이템 붙여넣기', '인게임에서 Ctrl+C한 아이템 원문을 아래 입력창에 붙여넣어 주세요.');
    }
  };

  // Official .build guide helpers
  const updateIntervalField = (
    field: 'skills_note' | 'weapon_note' | 'armour_note' | 'ring_amulet_note',
    val: string,
  ) => {
    store.setOfficialBuildGuide((prev) => ({
      ...prev,
      level_intervals: prev.level_intervals.map((iv, i) =>
        i === selectedIntervalIdx ? { ...iv, [field]: val } : iv,
      ),
    }));
  };

  const appendMarkup = (
    field: 'skills_note' | 'weapon_note' | 'armour_note' | 'ring_amulet_note',
    tag: 'red' | 'gold' | 'b',
  ) => {
    const sample = tag === 'red' ? '<red>{ 저항 75% 캡 확인 }' : tag === 'gold' ? '<gold>{ 핵심 스왑 }' : '<b>{ 강조 }';
    updateIntervalField(field, `${activeInterval[field]} ${sample}`.trim());
  };

  const handleImportBuildJson = () => {
    const parsed = parseOfficialBuildJson(importDraft);
    if (!parsed) {
      store.pushToast('crimson', '.build JSON 형식 오류', '공식 PoE 2 .build 파일 내용을 확인해 주세요.');
      return;
    }
    store.setOfficialBuildGuide(parsed);
    setSelectedIntervalIdx(0);
    setImportTextOpen(false);
    setImportDraft('');
    store.pushToast('jade', '공식 .build 가이드 불러오기 완료', parsed.name);
  };

  const renderRichPreview = (text: string) => {
    const segs = parsePoe2RichText(text);
    return segs.map((seg, i) => {
      if (seg.style === 'red') return <span key={i} style={{ color: '#f39595', fontWeight: 700 }}>{seg.text}</span>;
      if (seg.style === 'gold') return <span key={i} style={{ color: 'var(--gold-bright)', fontWeight: 700 }}>{seg.text}</span>;
      if (seg.style === 'bold') return <strong key={i} style={{ color: 'var(--text-primary)' }}>{seg.text}</strong>;
      return <span key={i}>{seg.text}</span>;
    });
  };

  const activeNodeJewel =
    activeNode?.kind === 'jewel' && bundle
      ? bundle.socketables.jewels.find((j) => j.id === pob.socketedJewels[activeNode.id]) ?? null
      : null;

  const activeNodeRadiusStats =
    activeNode && activeNodeJewel && activeNodeJewel.radius > 0 && bundle
      ? findAllocatedNodesInRadius(bundle.tree, allocatedSet, activeNode.id, activeNodeJewel.radius)
      : null;

  return (
    <div className="view-container">
      {/* Unified Header with Single Solid Gold CTA */}
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">
            {store.buildSubTab === 'tree'
              ? '전체 패시브 트리 · 주얼 시뮬레이터'
              : store.buildSubTab === 'skills'
                ? '스킬 · 쥬얼러 링크 확장 시뮬레이터'
                : store.buildSubTab === 'gear'
                  ? '장비 10부위 · 305종 룬 · 영혼 핵 소켓'
                  : store.buildSubTab === 'config'
                    ? '계산 설정 · 전투 조건 · 적 능력치'
                    : store.buildSubTab === 'calcs'
                      ? '계산 내역 · 방어 분해 · 최대 피격'
                      : store.buildSubTab === 'compare'
                        ? '빌드 비교 · 수치 · 구성 차이'
                        : store.buildSubTab === 'history'
                          ? '변경 기록 · 빌드 메모'
                          : '공식 .build 한글 인게임 가이드'}
          </h1>
          <div className="inline-summary">
            <span>
              <strong>{currentClass?.nameKo ?? '소서리스'}</strong> · {currentAsc?.nameKo ?? '바라쉬타의 제자'} {pob.level}레벨
            </span>
            {report && store.buildSubTab !== 'skills' && (
              <>
                <span className="inline-dot" />
                <span>
                  유효 DPS <strong className="num gold">{report.effectiveDps.toLocaleString()}</strong>
                </span>
                <span className="inline-dot" />
                <span>
                  유효 체력 <strong className="num jade">{report.overallEhp.toLocaleString()}</strong>
                </span>
              </>
            )}
            {store.buildSubTab === 'skills' && (
              <>
                <span className="inline-dot" />
                <span>
                  {bundle ? bundle.gems.activeSkills.length : 397}종 스킬 · {bundle ? bundle.gems.supportGems.length : 567}종 보조 젬 · 2~6링크
                </span>
              </>
            )}
          </div>
        </div>

        <div className="page-actions">
          {store.buildSubTab === 'guide' ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void store.saveOfficialBuildToDisk(buildFileName)}
            >
              <Download size={14} />
              .build 저장
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                report &&
                void store.publishSharedItem(
                  'snapshot',
                  `${pob.buildName} (${currentClass?.nameKo ?? ''} ${pob.level}Lv)`,
                  `DPS ${report.effectiveDps.toLocaleString()} · EHP ${report.overallEhp.toLocaleString()} · 패시브 ${report.allocatedPassiveCount}P · ${activeSetup?.linkSockets ?? 6}링크`,
                  { pob2State: pob },
                )
              }
            >
              <Share2 size={14} />
              파티에 빌드 공유
            </button>
          )}
        </div>
      </div>

      {/* Left-Aligned Sub-Navigation Bar (cleanly separated from top-right gold CTA) */}
      <nav className="page-tabbar" aria-label="PoB2 빌드 시뮬레이터 탭" style={{ flexWrap: 'wrap', rowGap: 8 }}>
        <div className="underline-tabs" role="tablist" style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
          <button
            type="button"
            role="tab"
            aria-selected={store.buildSubTab === 'tree'}
            className={`underline-tab ${store.buildSubTab === 'tree' ? 'active' : ''}`}
            onClick={() => store.setBuildSubTab('tree')}
          >
            전체 트리 · 주얼
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.buildSubTab === 'skills'}
            className={`underline-tab ${store.buildSubTab === 'skills' ? 'active' : ''}`}
            onClick={() => store.setBuildSubTab('skills')}
          >
            스킬 · 링크 계산
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.buildSubTab === 'gear'}
            className={`underline-tab ${store.buildSubTab === 'gear' ? 'active' : ''}`}
            onClick={() => store.setBuildSubTab('gear')}
          >
            장비 · 룬 · 핵
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.buildSubTab === 'config'}
            className={`underline-tab ${store.buildSubTab === 'config' ? 'active' : ''}`}
            onClick={() => store.setBuildSubTab('config')}
          >
            설정
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.buildSubTab === 'calcs'}
            className={`underline-tab ${store.buildSubTab === 'calcs' ? 'active' : ''}`}
            onClick={() => store.setBuildSubTab('calcs')}
          >
            계산
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.buildSubTab === 'guide'}
            className={`underline-tab ${store.buildSubTab === 'guide' ? 'active' : ''}`}
            onClick={() => store.setBuildSubTab('guide')}
          >
            .build 가이드
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.buildSubTab === 'compare'}
            className={`underline-tab ${store.buildSubTab === 'compare' ? 'active' : ''}`}
            onClick={() => store.setBuildSubTab('compare')}
          >
            비교
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store.buildSubTab === 'history'}
            className={`underline-tab ${store.buildSubTab === 'history' ? 'active' : ''}`}
            onClick={() => store.setBuildSubTab('history')}
          >
            기록 · 메모
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="빌드 변경 실행 취소"
            title={canUndo ? `실행 취소: ${lastChangeLabel}` : '되돌릴 변경이 없습니다'}
            disabled={!canUndo}
            style={canUndo ? undefined : { opacity: 0.45, cursor: 'default' }}
            onClick={() => store.undoPob2Build()}
          >
            <Undo2 size={13} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="빌드 변경 다시 실행"
            title={canRedo ? '다시 실행' : '다시 실행할 변경이 없습니다'}
            disabled={!canRedo}
            style={canRedo ? undefined : { opacity: 0.45, cursor: 'default' }}
            onClick={() => store.redoPob2Build()}
          >
            <Redo2 size={13} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={presetPanelOpen}
            aria-controls="build-preset-panel"
            onClick={() => setPresetPanelOpen((v) => !v)}
          >
            <BookOpen size={13} />
            추천 빌드 {BUILD_PRESETS.length}종
          </button>
        </div>
      </nav>

      {presetPanelOpen && (
        <section
          id="build-preset-panel"
          className="panel panel-body"
          aria-label="1.0 추천 빌드 프리셋"
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <select
                className="select"
                aria-label="추천 빌드 선택"
                value={presetDraft.id}
                onChange={(e) => setPresetDraftId(e.target.value)}
              >
                {BUILD_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nameKo}
                  </option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {BUILD_RATING_LABELS.map(({ key, labelKo }) => (
                  <span key={key} className={`tag ${presetDraft.ratings[key] >= 5 ? 'tag-gold' : 'tag-quiet'}`}>
                    {labelKo} <span className="num">{presetDraft.ratings[key]}/5</span>
                  </span>
                ))}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (!store.applyBuildPreset(presetDraft.id)) return;
                setSelectedIntervalIdx(0);
                setBuildFileName(`${presetDraft.id}.build`);
                setPresetPanelOpen(false);
              }}
            >
              <Download size={13} />
              현재 빌드를 이 프리셋으로 교체
            </button>
          </div>

          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>{presetDraft.taglineKo}</p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
            {[
              { titleKo: '강점', items: presetDraft.strengthsKo },
              { titleKo: '약점', items: presetDraft.weaknessesKo },
              { titleKo: '출시 후 확인', items: presetDraft.pendingKo },
            ].map((group) => (
              <div key={group.titleKo}>
                <strong style={{ fontSize: 12.5 }}>{group.titleKo}</strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
                  {group.items.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
            점수는 1.0.0 패치 노트를 읽고 매긴 추정이며 실측이 아닙니다. 적용하면 패시브, 주얼, 장비 10부위, 스킬 링크, 레벨링 가이드가 모두 바뀝니다. 트리와 젬 데이터는 아직 0.5 기준입니다.
          </p>
        </section>
      )}

      {/* Loading State while full PoB2 JSON bundle loads (<80ms) */}
      {!bundle && store.buildSubTab !== 'guide' && store.buildSubTab !== 'history' && (
        <section className="panel panel-body" style={{ textAlign: 'center', padding: 48, color: 'var(--text-secondary)' }}>
          PoE 2 전체 패시브 트리 (4,879노드) · 964종 스킬/보조 젬 · 305종 룬/영혼 핵 데이터를 불러오는 중입니다...
        </section>
      )}

      {store.buildSubTab === 'compare' && bundle && <BuildComparePanel store={store} />}
      {store.buildSubTab === 'history' && <BuildHistoryPanel store={store} />}
      {store.buildSubTab === 'config' && bundle && <BuildConfigPanel store={store} />}
      {store.buildSubTab === 'calcs' && bundle && <BuildCalcsPanel store={store} />}

      {/* ═══════════════ SUB-TAB 1: FULL 4,903-NODE PASSIVE TREE & JEWEL SOCKETS ═══════════════ */}
      {store.buildSubTab === 'tree' && bundle && report && (
        <>
          <div className="quiet-toolbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <select
                className="select"
                aria-label="스타팅 클래스 선택"
                value={pob.classId}
                onChange={(e) => store.setPob2ClassAndAscendancy(e.target.value)}
              >
                {bundle.tree.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameKo} ({c.attr})
                  </option>
                ))}
              </select>

              <select
                className="select"
                aria-label="전직 클래스 선택"
                value={pob.ascendancyId}
                onChange={(e) => store.setPob2ClassAndAscendancy(pob.classId, e.target.value)}
              >
                {(currentClass?.ascendancies ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    전직: {a.nameKo}
                  </option>
                ))}
              </select>

              <div className="segmented" role="group" aria-label="트리 표시 모드">
                <button
                  type="button"
                  className={`segmented-btn ${treeFocus === 'main' ? 'active' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12.5 }}
                  onClick={() => setTreeFocus('main')}
                >
                  전체 트리
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${treeFocus === 'ascendancy' ? 'active' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12.5 }}
                  onClick={() => setTreeFocus('ascendancy')}
                >
                  전직 트리
                </button>
              </div>

              <div style={{ position: 'relative', width: 210 }}>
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
                  style={{ paddingLeft: 30, height: 34 }}
                  placeholder="노드 · 스탯 검색 (주문, 보호막)"
                  aria-label="패시브 노드 검색"
                  value={treeSearch}
                  onChange={(e) => setTreeSearch(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className={`bool-toggle ${showNodePower ? 'checked' : ''}`}
                aria-pressed={showNodePower}
                onClick={() => setShowNodePower((v) => !v)}
              >
                <span className="bool-toggle-box" aria-hidden="true">
                  {showNodePower && <Check size={10} strokeWidth={3} />}
                </span>
                추천 노드 표시
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setShareModalOpen((v) => !v)}>
                <Copy size={13} />
                코드 공유
              </button>
              <button type="button" className="btn btn-sm" onClick={store.resetPob2PassiveTree}>
                <RotateCcw size={13} />
                초기화
              </button>
            </div>
          </div>

          {shareModalOpen && (
            <section className="panel panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13.5 }}>빌드 공유 코드 내보내기 · 불러오기 (WLP2 포맷)</strong>
                <button type="button" className="btn btn-sm" onClick={() => void handleCopyShareCode()}>
                  <Copy size={13} />
                  내 빌드 코드 복사
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input mono"
                  placeholder="공유받은 WLP2:... 빌드 코드를 붙여넣으세요"
                  value={shareCodeDraft}
                  onChange={(e) => setShareCodeDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (store.importPob2ShareCode(shareCodeDraft)) {
                      setShareCodeDraft('');
                      setShareModalOpen(false);
                    }
                  }}
                >
                  불러오기
                </button>
              </div>
            </section>
          )}

          <div className="tree-split">
            {/* Left: 60fps Full 4,892-Node Interactive PoE 2 Passive Tree Canvas (fills full card height!) */}
            <section className="panel stretch-panel" aria-label="전체 패시브 스킬 트리 캔버스">
              <div className="panel-header" style={{ padding: '10px 16px' }}>
                <h2 className="panel-title">전체 패시브 트리</h2>
                <span className="panel-hint num">
                  {Object.keys(bundle.tree.nodes).length.toLocaleString()}노드 · 일반 {report.allocatedPassiveCount}P · 전직 {report.allocatedAscendancyCount}P · 주얼 {report.socketedJewelCount}장
                </span>
              </div>

              <PassiveTreeCanvas
                tree={bundle.tree}
                socketables={bundle.socketables}
                classId={pob.classId}
                ascendancyId={pob.ascendancyId}
                allocatedNodeIds={pob.allocatedNodeIds}
                socketedJewels={pob.socketedJewels}
                searchQuery={treeSearch}
                focusMode={treeFocus}
                selectedNodeId={activeNode?.id ?? null}
                powerHighlightIds={powerHighlightIds}
                onSelectNode={(id) => setSelectedNodeId(id)}
                onAllocatePath={store.allocatePob2PassivePath}
                onUnallocateNode={store.unallocatePob2PassiveNode}
                onResetFocusMain={() => setTreeFocus('main')}
              />

              <div className="panel-footer" style={{ padding: '9px 16px' }}>
                <span>드래그 이동 · 휠 확대 · 좌클릭 최단 경로 배정 · 우클릭 해제</span>
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => window.open('https://poe.ninja/poe2/builds', '_blank', 'noopener,noreferrer')}
                  >
                    <ExternalLink size={12} />
                    poe.ninja 랭커
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => window.open('https://mobalytics.gg/poe-2/builds', '_blank', 'noopener,noreferrer')}
                  >
                    <ExternalLink size={12} />
                    Mobalytics
                  </button>
                </div>
              </div>
            </section>

            {/* Right: Node & Jewel Socket Inspector + PoB Node Power Top 3 (flush height inside 1440x900) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              {/* Live Character Snapshot Strip */}
              <section className="panel">
                <div className="panel-header" style={{ padding: '10px 15px' }}>
                  <h2 className="panel-title">실시간 빌드 스냅샷</h2>
                  <span className={`tag ${report.survivalGrade === '안정' ? 'tag-jade' : report.survivalGrade === '주의' ? 'tag-gold' : 'tag-crimson'}`}>
                    생존 {report.survivalGrade}
                  </span>
                </div>
                <div className="metric-strip" style={{ border: 'none', borderRadius: 0 }}>
                  <div className="metric-cell" style={{ padding: '9px 13px' }}>
                    <span className="kpi-label">생명력 / ES</span>
                    <span className="num" style={{ fontSize: 14.5, fontWeight: 700 }}>
                      {report.totalLife.toLocaleString()} / {report.totalEs.toLocaleString()}
                    </span>
                  </div>
                  <div className="metric-cell" style={{ padding: '9px 13px' }}>
                    <span className="kpi-label">원소 / 카오스 저항</span>
                    <span className="num" style={{ fontSize: 14.5, fontWeight: 700, color: '#e6dcc8' }}>
                      {report.eleResPct}% / {report.chaosResPct}%
                    </span>
                  </div>
                  <div className="metric-cell" style={{ padding: '9px 13px' }}>
                    <span className="kpi-label">힘 · 민 · 지</span>
                    <span className="num" style={{ fontSize: 14, fontWeight: 700 }}>
                      {report.str} / {report.dex} / {report.int}
                    </span>
                  </div>
                </div>
              </section>

              {/* Selected Node & Passive Jewel Socket Manager */}
              <section className="panel" aria-label="선택 노드 및 주얼 소켓 관리">
                <div className="panel-header" style={{ padding: '10px 15px' }}>
                  <h2 className="panel-title">
                    {activeNode?.kind === 'jewel' ? '주얼 소켓 · 반경 관리' : '선택 노드 상세'}
                  </h2>
                  {allocatedJewelSockets.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setSelectedNodeId(allocatedJewelSockets[0])}
                    >
                      주얼 소켓 ({allocatedJewelSockets.length})
                    </button>
                  )}
                </div>

                <div className="panel-body" style={{ padding: '11px 15px', display: 'flex', flexDirection: 'column', gap: 9 }}>
                  {activeNode ? (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 13.5 }}>{localizePoe2NodeNameKo(activeNode)}</strong>
                        <span className={`tag ${allocatedSet.has(activeNode.id) ? 'tag-jade' : 'tag-quiet'}`}>
                          {allocatedSet.has(activeNode.id) ? '배정됨' : '미배정'}
                        </span>
                      </div>

                      {activeNode.kind === 'jewel' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <label className="calc-field">
                            장착 주얼 선택 (루비 · 에메랄드 · 사파이어 · 시간 상실 · 고유)
                            <select
                              className="select"
                              style={{ width: '100%' }}
                              value={pob.socketedJewels[activeNode.id] || ''}
                              onChange={(e) => store.socketPob2Jewel(activeNode.id, e.target.value || null)}
                            >
                              <option value="">(빈 주얼 소켓)</option>
                              {bundle.socketables.jewels.map((jw) => (
                                <option key={jw.id} value={jw.id}>
                                  {jw.nameKo}
                                </option>
                              ))}
                            </select>
                          </label>
                          {activeNodeJewel && (
                            <div
                              style={{
                                paddingLeft: 4,
                                fontSize: 12.5,
                                color: 'var(--text-secondary)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 3,
                              }}
                            >
                              {activeNodeJewel.stats.map((s, idx) => (
                                <div key={idx}>• {localizePoe2StatKo(s)}</div>
                              ))}
                              {activeNodeRadiusStats && (
                                <div style={{ color: 'var(--jade)', fontWeight: 600, marginTop: 2 }}>
                                  반경 실시간 감지: 소형 {activeNodeRadiusStats.smallCount}개 · 주요 {activeNodeRadiusStats.notableCount}개 증폭 중
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {activeNode.stats.length > 0 ? (
                              activeNode.stats.slice(0, 4).map((s, idx) => <div key={idx}>• {localizePoe2StatKo(s)}</div>)
                            ) : (
                              <div>스타팅 또는 연결 거점 노드입니다.</div>
                            )}
                          </div>
                          {activeNode.kind !== 'start' && activeNode.kind !== 'ascStart' && currentClass && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                if (allocatedSet.has(activeNode.id)) {
                                  store.unallocatePob2PassiveNode(activeNode.id);
                                } else {
                                  const path = findShortestPassivePath(
                                    bundle.tree,
                                    allocatedSet,
                                    activeNode.id,
                                    currentClass.startNodeId,
                                    currentAsc?.startNodeId ?? null,
                                  );
                                  store.allocatePob2PassivePath(path);
                                }
                              }}
                            >
                              {allocatedSet.has(activeNode.id) ? '이 노드 배정 해제' : '최단 경로로 배정하기'}
                            </button>
                          )}
                        </>
                      )}
                    </>
                  ) : (
                    <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>트리에서 노드를 클릭해 상세 정보를 확인하세요.</div>
                  )}
                </div>
              </section>

              {/* PoB Node Power Top 3 Recommendations */}
              <section className="panel" aria-label="다음 추천 효율 노드">
                <div className="panel-header" style={{ padding: '10px 15px' }}>
                  <h2 className="panel-title">다음 투자 효율 TOP 3 노드</h2>
                  <span className="panel-hint">포인트당 DPS · EHP</span>
                </div>
                <table className="data-table compact">
                  <tbody>
                    {nodePowerList.length > 0 ? (
                      nodePowerList.map((np) => (
                        <tr key={np.nodeId}>
                          <td style={{ padding: '7px 15px' }}>
                            <div className="cell-strong" style={{ fontSize: 13 }}>{np.name}</div>
                            <div className="num" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {np.pathLen}포인트 · DPS +{np.dpsGainPct}% · EHP +{np.ehpGainPct}%
                            </div>
                          </td>
                          <td className="right nowrap" style={{ padding: '7px 15px' }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                if (!currentClass) return;
                                setSelectedNodeId(np.nodeId);
                                const path = findShortestPassivePath(
                                  bundle.tree,
                                  allocatedSet,
                                  np.nodeId,
                                  currentClass.startNodeId,
                                  currentAsc?.startNodeId ?? null,
                                );
                                store.allocatePob2PassivePath(path);
                              }}
                            >
                              배정
                            </button>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td style={{ color: 'var(--text-muted)', fontSize: 12.5, padding: '10px 15px' }}>
                          상단 [추천 노드 표시]를 켜면 인접 주요 노드 효율을 자동 계산합니다.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </section>
            </div>
          </div>
        </>
      )}

      {/* ═══════════════ SUB-TAB 2: SKILL & JEWELLER'S ORB 2~6L SIMULATOR ═══════════════ */}
      {store.buildSubTab === 'skills' && bundle && report && activeSetup && (
        <>
          <section className="metric-strip" aria-label="스킬 링크 시뮬레이션 핵심 수치">
            <div className="metric-cell">
              <span className="kpi-label">
                주력 유효 DPS ({report.activeSkill?.nameKo} · Lv.{report.effectiveGemLevel} · {activeSetup.linkSockets}링크)
              </span>
              <span className="kpi-value gold">{report.effectiveDps.toLocaleString()}</span>
              <span className="kpi-meta">
                평균 단발 {report.avgHit.toLocaleString()} · 초당 {report.actionsPerSec}회 · 치확 {report.effectiveCritChancePct}% · 치배 {report.effectiveCritMultiPct}%
              </span>
            </div>
            <div className="metric-cell">
              <span className="kpi-label">유효 체력 (EHP · 회피/굴절/룬수호)</span>
              <span className="kpi-value">{report.overallEhp.toLocaleString()}</span>
              <span className="kpi-meta">
                물리 최대피격 {report.physMaxHit.toLocaleString()} · 원소 {report.eleMaxHit.toLocaleString()} · 굴절 {report.effectiveDeflectPct}%
              </span>
            </div>
            <div className="metric-cell">
              <span className="kpi-label">정신력 잔여 · 초당 마나 소모</span>
              <span className={`kpi-value ${report.freeSpirit < 0 ? 'crimson' : ''}`}>
                {report.freeSpirit >= 0 ? `+${report.freeSpirit}` : report.freeSpirit} 정신력
              </span>
              <span className="kpi-meta">
                점유 {report.reservedSpirit}/{report.totalSpirit} · 시전당 {report.manaCostPerCast} 마나 (초당 {report.manaPerSec})
              </span>
            </div>
          </section>

          <div className="equal-split">
            {/* Left Panel: Active Skill + 2~6L Jeweller's Orb Rack + 567 Support Gem Selectors */}
            <section className="panel stretch-panel" aria-label="스킬 및 링크 소켓 편집">
              <div className="panel-header" style={{ padding: '10px 16px' }}>
                <h2 className="panel-title">링크 소켓</h2>
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  {pob.skills
                    .filter((s) => {
                      const act = bundle.gems.activeSkills.find((g) => g.id === s.activeSkillId);
                      // Persistent minions reserve spirit but still take supports, so they stay selectable.
                      return !act?.spiritCost || s.supportIds.length > 0 || s.id === pob.activeSkillSetupId;
                    })
                    .map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`filter-chip ${pob.activeSkillSetupId === s.id ? 'active' : ''}`}
                        onClick={() => store.setPob2State((prev) => ({ ...prev, activeSkillSetupId: s.id }))}
                      >
                        {bundle.gems.activeSkills.find((g) => g.id === s.activeSkillId)?.nameKo.slice(0, 10) ?? s.nameKo}
                      </button>
                    ))}
                </div>
              </div>

              <div className="panel-body panel-grow" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 11 }}>
                {/* Searchable Active Skill Picker */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.45fr', gap: 10 }}>
                  <label className="calc-field">
                    액티브 스킬 검색
                    <input
                      className="input"
                      placeholder="예: 아크, 번개 화살, 혜성"
                      value={activeSkillQuery}
                      onChange={(e) => setActiveSkillQuery(e.target.value)}
                    />
                  </label>
                  <label className="calc-field">
                    사용할 주력 스킬 선택
                    <select
                      className="select"
                      style={{ width: '100%' }}
                      value={activeSetup.activeSkillId}
                      onChange={(e) =>
                        store.updatePob2SkillSetup(activeSetup.id, { activeSkillId: e.target.value })
                      }
                    >
                      {!filteredActiveSkills.some((g) => g.id === activeSetup.activeSkillId) && report.activeSkill && (
                        <option value={report.activeSkill.id}>
                          {report.activeSkill.nameKo} · {report.activeSkill.isAttack ? '공격' : '주문'}
                        </option>
                      )}
                      {filteredActiveSkills.map((sk) => (
                        <option key={sk.id} value={sk.id}>
                          {sk.nameKo} · {sk.isAttack ? '공격' : '주문'}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* Gem Level, Quality, Enemy Res, 1.0 Rules */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
                  <label className="calc-field">
                    기본 젬 레벨 (장비 +{report.effectiveGemLevel - activeSetup.gemLevel})
                    <input
                      type="number"
                      min={1}
                      max={30}
                      className="input num"
                      value={activeSetup.gemLevel}
                      onChange={(e) =>
                        store.updatePob2SkillSetup(activeSetup.id, { gemLevel: Math.max(1, Math.min(30, Number(e.target.value) || 1)) })
                      }
                    />
                  </label>
                  <label className="calc-field">
                    젬 퀄리티 (%)
                    <input
                      type="number"
                      min={0}
                      max={23}
                      className="input num"
                      value={activeSetup.quality}
                      onChange={(e) =>
                        store.updatePob2SkillSetup(activeSetup.id, { quality: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })
                      }
                    />
                  </label>
                  <label className="calc-field">
                    보스 기본 저항 (%)
                    <input
                      type="number"
                      min={-50}
                      max={75}
                      className="input num"
                      value={pob.enemyResPct}
                      onChange={(e) =>
                        store.setPob2State((prev) => ({ ...prev, enemyResPct: Number(e.target.value) || 0 }))
                      }
                    />
                  </label>
                </div>

                {/* Jeweller's Orb Link Expansion Selector (Unified borderless segmented track + plain checkboxes!) */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)' }}>
                      쥬얼러 링크 단계 ({activeSetup.linkSockets}링크 · 보조 {activeSetup.linkSockets - 1}슬롯)
                    </span>
                    <div style={{ display: 'inline-flex', gap: 10 }}>
                      <button
                        type="button"
                        className={`plain-check ${pob.rule10ZeroTreeCrit ? 'checked' : ''}`}
                        aria-pressed={pob.rule10ZeroTreeCrit}
                        onClick={() => store.setPob2State((p) => ({ ...p, rule10ZeroTreeCrit: !p.rule10ZeroTreeCrit }))}
                      >
                        <span className="plain-check-box" aria-hidden="true">
                          {pob.rule10ZeroTreeCrit && <Check size={10} strokeWidth={3} />}
                        </span>
                        트리 치확 제외
                      </button>
                      <button
                        type="button"
                        className={`plain-check ${pob.rule10AllowDupSupports ? 'checked' : ''}`}
                        aria-pressed={pob.rule10AllowDupSupports}
                        onClick={() => store.setPob2State((p) => ({ ...p, rule10AllowDupSupports: !p.rule10AllowDupSupports }))}
                      >
                        <span className="plain-check-box" aria-hidden="true">
                          {pob.rule10AllowDupSupports && <Check size={10} strokeWidth={3} />}
                        </span>
                        중복 보조 허용
                      </button>
                    </div>
                  </div>
                  <div className="segmented" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', width: '100%' }}>
                    {LINK_TIERS.map((lt) => (
                      <button
                        key={lt.links}
                        type="button"
                        className={`segmented-btn ${activeSetup.linkSockets === lt.links ? 'active' : ''}`}
                        style={{ height: 38, padding: '2px 4px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', lineHeight: 1.2 }}
                        onClick={() => store.updatePob2SkillSetup(activeSetup.id, { linkSockets: lt.links })}
                      >
                        <span style={{ fontSize: 13 }}>{lt.shortKo}</span>
                        <span style={{ fontSize: 11.5, color: activeSetup.linkSockets === lt.links ? '#dfe6f2' : 'var(--text-muted)', fontWeight: 500 }}>{lt.orbKo}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Support Gem Search & 1..5 Linked Socket Pickers (Clean gem names — ZERO duplicate stat text!) */}
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 2 }}>
                  <input
                    className="input"
                    style={{ height: 32, flex: 1 }}
                    placeholder={`보조 젬 ${bundle.gems.supportGems.length}종 검색 (예: 집중, 신속, 초임계, 관통)`}
                    value={supportSearch}
                    onChange={(e) => setSupportSearch(e.target.value)}
                  />
                  <button
                    type="button"
                    className={`plain-check ${supportFilterMode === 'dps' ? 'checked' : ''}`}
                    aria-pressed={supportFilterMode === 'dps'}
                    onClick={() => setSupportFilterMode((m) => (m === 'dps' ? 'all' : 'dps'))}
                  >
                    <span className="plain-check-box" aria-hidden="true">
                      {supportFilterMode === 'dps' && <Check size={10} strokeWidth={3} />}
                    </span>
                    {supportFilterMode === 'dps' ? `화력 보조만 (${dpsSupportTotalCount})` : `전체 보조 (${bundle.gems.supportGems.length})`}
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {Array.from({ length: activeSetup.linkSockets - 1 }, (_, idx) => {
                    const currentSupId = activeSetup.supportIds[idx] ?? '';
                    const chosenGem = bundle.gems.supportGems.find((g) => g.id === currentSupId);
                    const statSummary = chosenGem
                      ? [
                          chosenGem.moreDmgPct ? `증폭 ${chosenGem.moreDmgPct > 0 ? '+' : ''}${chosenGem.moreDmgPct}%` : '',
                          chosenGem.moreSpeedPct ? `속증 ${chosenGem.moreSpeedPct > 0 ? '+' : ''}${chosenGem.moreSpeedPct}%` : '',
                          chosenGem.incSpeedPct ? `속도 +${chosenGem.incSpeedPct}%` : '',
                          chosenGem.critMultiPct ? `치배 +${chosenGem.critMultiPct}%` : '',
                          chosenGem.penPct ? `관통 ${chosenGem.penPct}%` : '',
                          chosenGem.extraDmgPct ? `추가 ${chosenGem.extraDmgPct}%` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || '유틸 보조'
                      : '빈 소켓';

                    return (
                      <div
                        key={idx}
                        style={{ display: 'grid', gridTemplateColumns: '52px minmax(0, 1fr) 86px', gap: 10, alignItems: 'center' }}
                      >
                        <span className="meta-chip num">홈 #{idx + 1}</span>
                        <select
                          className="select"
                          style={{ width: '100%', height: 32 }}
                          aria-label={`보조 젬 ${idx + 1}번 슬롯`}
                          value={currentSupId}
                          onChange={(e) => {
                            const next = [...activeSetup.supportIds];
                            while (next.length < 5) next.push('');
                            next[idx] = e.target.value;
                            store.updatePob2SkillSetup(activeSetup.id, { supportIds: next });
                          }}
                        >
                          <option value="">(보조 젬 비우기)</option>
                          {chosenGem && !filteredSupports.some((g) => g.id === chosenGem.id) && (
                            <option value={chosenGem.id}>{chosenGem.nameKo}</option>
                          )}
                          {filteredSupports.map((sup) => (
                            <option key={sup.id} value={sup.id}>
                              {sup.nameKo}
                            </option>
                          ))}
                        </select>
                        <span className="num nowrap" style={{ fontSize: 12.5, color: 'var(--text-secondary)', textAlign: 'right' }}>
                          {statSummary}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="panel-footer">
                <span>누적 곱연산 ×{report.totalMoreMult} · 증가 합산 +{report.totalIncDmgPct}% · 관통 {report.totalPenPct}%</span>
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  {pob.skills.filter((s) => !bundle.gems.activeSkills.find((g) => g.id === s.activeSkillId)?.spiritCost).length > 1 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => store.deletePob2SkillSetup(activeSetup.id)}
                      title="현재 선택된 스킬 세팅 삭제"
                    >
                      <Trash2 size={12} />
                      삭제
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => store.addPob2SkillSetup('SparkPlayer')}
                  >
                    <Plus size={12} />
                    보조 스킬 추가
                  </button>
                </div>
              </div>
            </section>

            {/* Right Column: 3 distinct top-level cards aligned flush with the left Link Socket panel! */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11, height: '100%' }}>
              <section className="panel" aria-label="링크 수 확장당 DPS 시뮬레이션 표">
                <div className="panel-header" style={{ padding: '10px 16px' }}>
                  <h2 className="panel-title">링크별 DPS 변화</h2>
                  <span className="panel-hint">2L → 6L 쥬얼러 효율</span>
                </div>
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th style={{ padding: '7px 14px' }}>링크 단계</th>
                      <th style={{ padding: '7px 14px' }}>추가 보조 젬</th>
                      <th className="right" style={{ padding: '7px 14px' }}>예상 DPS</th>
                      <th className="right" style={{ padding: '7px 14px' }}>단계 상승</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.linkProgression.map((step) => {
                      const isCurrent = step.links === activeSetup.linkSockets;
                      return (
                        <tr
                          key={step.links}
                          style={{
                            background: isCurrent ? 'rgba(255, 255, 255, 0.05)' : undefined,
                            boxShadow: isCurrent ? 'inset 3px 0 0 var(--gold)' : undefined,
                            cursor: 'pointer',
                          }}
                          onClick={() => store.updatePob2SkillSetup(activeSetup.id, { linkSockets: step.links })}
                        >
                          <td className="nowrap" style={{ padding: '7px 14px' }}>
                            <span className={isCurrent ? 'cell-strong' : ''}>
                              {step.orbNameKo}
                            </span>
                          </td>
                          <td style={{ fontSize: 12.5, padding: '7px 14px' }}>{step.addedSupportNameKo}</td>
                          <td className="right num cell-strong nowrap" style={{ padding: '7px 14px' }}>{step.dps.toLocaleString()}</td>
                          <td className="right num nowrap" style={{ padding: '7px 14px', color: step.gainFromPrevPct > 0 ? 'var(--jade)' : 'var(--text-muted)', fontWeight: 600 }}>
                            {step.links === 2 ? '기준' : `+${step.gainFromPrevPct.toFixed(1)}%`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>

              <section className="panel" aria-label="최적 보조 젬 추천">
                <div className="panel-header" style={{ padding: '9px 16px' }}>
                  <h2 className="panel-title">추천 보조 젬 TOP 3</h2>
                  <span className="panel-hint">5번 홈 즉시 장착</span>
                </div>
                <div className="panel-body" style={{ padding: '5px 16px 8px' }}>
                  <div className="flat-list">
                    {report.topNextSupports.slice(0, 3).map((rec) => (
                      <div key={rec.gem.id} className="flat-list-row" style={{ padding: '6px 0' }}>
                        <div>
                          <span className="cell-strong" style={{ fontSize: 13 }}>{rec.gem.nameKo}</span>
                          <span className="num" style={{ fontSize: 12, color: 'var(--jade)', marginLeft: 8, fontWeight: 600 }}>
                            +{rec.gainPct.toFixed(1)}% DPS ({rec.projectedDps.toLocaleString()})
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 26 }}
                          onClick={() => {
                            const maxSlot = Math.max(0, activeSetup.linkSockets - 2);
                            const next = [...activeSetup.supportIds];
                            while (next.length < 5) next.push('');
                            const emptyIdx = next.slice(0, activeSetup.linkSockets - 1).findIndex((x) => !x);
                            next[emptyIdx >= 0 ? emptyIdx : maxSlot] = rec.gem.id;
                            store.updatePob2SkillSetup(activeSetup.id, { supportIds: next });
                          }}
                        >
                          장착
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* Separate Top-Level Spirit Auras Card (flat borderless rows, pins flush to bottom of grid!) */}
              <section className="panel stretch-panel" style={{ flex: 1 }} aria-label="정신력 오라 설정">
                <div className="panel-header" style={{ padding: '9px 16px' }}>
                  <h2 className="panel-title">정신력 오라</h2>
                  <span className="panel-hint num">
                    점유 {report.reservedSpirit} / {report.totalSpirit}
                  </span>
                </div>
                <div className="panel-body panel-grow" style={{ padding: '6px 16px', display: 'flex', alignItems: 'center' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, width: '100%' }}>
                    {pob.skills
                      .filter((s) => {
                        const act = bundle.gems.activeSkills.find((g) => g.id === s.activeSkillId);
                        return Boolean(act && act.spiritCost > 0);
                      })
                      .map((s) => {
                        const act = bundle.gems.activeSkills.find((g) => g.id === s.activeSkillId)!;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            className={`toggle-chip ${s.enabled ? 'active-include' : ''}`}
                            style={{
                              padding: '6px 8px',
                              flexDirection: 'column',
                              alignItems: 'flex-start',
                              gap: 2,
                              border: 'none',
                              background: 'transparent',
                            }}
                            onClick={() => store.updatePob2SkillSetup(s.id, { enabled: !s.enabled })}
                          >
                            <span className="toggle-chip-left" style={{ gap: 6 }}>
                              <span className="toggle-box" aria-hidden="true">
                                {s.enabled && <Check size={10} strokeWidth={3} />}
                              </span>
                              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{act.nameKo}</span>
                            </span>
                            <span className="num" style={{ fontSize: 12, color: 'var(--text-secondary)', paddingLeft: 22 }}>
                              정신력 {act.spiritCost}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              </section>
            </div>
          </div>
        </>
      )}

      {/* ═══════════════ SUB-TAB 3: 10 GEAR SLOTS + 305 REAL RUNES / SOUL CORES / TALISMANS ═══════════════ */}
      {store.buildSubTab === 'gear' && bundle && report && activeGear && (
        <div className="two-col-split">
          {/* Left: 10 Equipped Gear Slots (content-hugging — ZERO dead tail below last row!) */}
          <section className="panel" aria-label="장비 10부위 장착 목록">
            <div className="panel-header" style={{ padding: '10px 16px' }}>
              <h2 className="panel-title">장비 10부위</h2>
              <span className="panel-hint num">장착 룬·핵 {report.socketedRuneCount}개</span>
            </div>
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
                    const g = pob.gear[slotId];
                    const selected = slotId === selectedGearSlot;
                    const filled = g.socketedIds.slice(0, g.maxSockets).filter(Boolean).length;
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
                        <td className="nowrap" style={{ padding: '8px 16px' }}>
                          <span className={selected ? 'cell-strong' : ''}>
                            {g.slotKo}
                          </span>
                        </td>
                        <td style={{ padding: '8px 16px' }}>
                          <div className="cell-strong">{g.nameKo}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {g.baseType} · {g.itemLevel}레벨
                          </div>
                        </td>
                        <td className="right nowrap" style={{ padding: '8px 16px' }}>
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
              <span>방어 {report.totalArmour.toLocaleString()} · 회피 {report.totalEvasion.toLocaleString()} · 룬 수호 {report.totalRunicWard.toLocaleString()}</span>
              <span className="num">원소 {report.eleResPct}% / 카오스 {report.chaosResPct}%</span>
            </div>
          </section>

          {/* Right: Selected Gear Inspector + 305 Real Runes / Soul Cores / Talismans Socket Manager */}
          <section className="panel stretch-panel" aria-label="선택 장비 소켓 장착 관리">
            <div className="panel-header">
              <h2 className="panel-title">
                {activeGear.slotKo} · {activeGear.nameKo}
              </h2>
              <button type="button" className="btn btn-sm" onClick={() => void handlePasteGearClipboard()}>
                <ClipboardPaste size={13} />
                Ctrl+C 아이템 장착
              </button>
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
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        store.equipPastedItemToGearSlot(selectedGearSlot, gearPasteDraft);
                        setGearPasteDraft('');
                        setGearPasteOpen(false);
                      }}
                    >
                      이 부위에 장착
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setGearPasteOpen(false)}>
                      닫기
                    </button>
                  </div>
                </div>
              )}

              {/* Base Stats Quick Editor */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                <label className="calc-field">
                  소켓 홈 수 (0~3홈)
                  <input
                    type="number"
                    min={0}
                    max={3}
                    className="input num"
                    value={activeGear.maxSockets}
                    onChange={(e) =>
                      store.updatePob2GearSlot(selectedGearSlot, {
                        maxSockets: Math.max(0, Math.min(3, Number(e.target.value) || 0)),
                      })
                    }
                  />
                </label>
                {selectedGearSlot === 'weapon' ? (
                  <>
                    <label className="calc-field">
                      무기 최대 물리 피해
                      <input
                        type="number"
                        className="input num"
                        value={activeGear.physMax ?? 84}
                        onChange={(e) => store.updatePob2GearSlot(selectedGearSlot, { physMax: Number(e.target.value) || 0 })}
                      />
                    </label>
                    <label className="calc-field">
                      무기 기본 치확 (%)
                      <input
                        type="number"
                        step="0.5"
                        className="input num"
                        value={activeGear.weaponCritPct ?? 10}
                        onChange={(e) => store.updatePob2GearSlot(selectedGearSlot, { weaponCritPct: Number(e.target.value) || 5 })}
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="calc-field">
                      에너지 보호막 (ES)
                      <input
                        type="number"
                        className="input num"
                        value={activeGear.energyShield ?? 0}
                        onChange={(e) => store.updatePob2GearSlot(selectedGearSlot, { energyShield: Number(e.target.value) || 0 })}
                      />
                    </label>
                    <label className="calc-field">
                      룬 수호 수치
                      <input
                        type="number"
                        className="input num"
                        value={activeGear.runicWard ?? 0}
                        onChange={(e) => store.updatePob2GearSlot(selectedGearSlot, { runicWard: Number(e.target.value) || 0 })}
                      />
                    </label>
                  </>
                )}
              </div>

              {/* Real 305 Runes / Soul Cores / Talismans Socket Slots */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)' }}>
                    장비 소켓 장착물 (PoE 2 실제 룬 · 영혼 핵 · 탈리스만 305종 중 호환 {compatibleRunes.length}종)
                  </span>
                </div>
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
                            padding: '8px 0',
                            borderBottom: idx < activeGear.maxSockets - 1 ? '1px solid var(--border-subtle)' : 'none',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 5,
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
                                  [{r.kind === 'SoulCore' ? '영혼 핵' : r.kind === 'Talisman' ? '탈리스만' : '룬'}] {r.nameKo}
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
                            <div style={{ fontSize: 13, color: 'var(--jade)', paddingLeft: 2, lineHeight: 1.45 }}>
                              적용 효과 ({activeGear.slotKo}): {chosenMods.map((m) => localizePoe2StatKo(m)).join(' · ')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    장신구 부위는 기본 소켓이 없습니다. 위 [소켓 홈 수]를 늘리면 특수 타락/각인 소켓을 테스트할 수 있습니다.
                  </div>
                )}
              </div>

              {/* Equipped Item Explicit Mods — content-hugging + live slot stat summary (ZERO dead interior!) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)' }}>
                  현재 장착 옵션 (줄바꿈으로 직접 수정 가능)
                </div>
                <textarea
                  className="textarea"
                  rows={5}
                  style={{ height: 108, resize: 'none', lineHeight: 1.5 }}
                  value={activeGear.modLines.join('\n')}
                  onChange={(e) =>
                    store.updatePob2GearSlot(selectedGearSlot, {
                      modLines: e.target.value.split('\n').filter((l) => l.trim().length > 0),
                    })
                  }
                />
              </div>

              {/* Live Parsed Slot Contribution Breakdown */}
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
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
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
              <span>룬·영혼 핵 변경 시 DPS와 방어 수치가 즉시 재계산됩니다.</span>
              <span className="num">유효 DPS {report.effectiveDps.toLocaleString()}</span>
            </div>
          </section>
        </div>
      )}

      {/* ═══════════════ SUB-TAB 4: OFFICIAL .BUILD KOREAN GUIDE EDITOR ═══════════════ */}
      {store.buildSubTab === 'guide' && activeInterval && (
        <div className="equal-split">
          <section className="panel stretch-panel">
            <div className="panel-header">
              <h2 className="panel-title">공식 .build 한글 가이드 편집기</h2>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => setImportTextOpen((v) => !v)}>
                  <Upload size={13} />
                  해외 .build 불러오기
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void store.publishSharedItem('build', guide.name, `${guide.class} · ${guide.ascendancy} · ${guide.level_intervals.length}구간`, {
                      guide,
                    })
                  }
                >
                  <Share2 size={13} />
                  파티 공유
                </button>
              </div>
            </div>

            <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {importTextOpen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <textarea
                    className="textarea mono"
                    rows={4}
                    placeholder="Mobalytics 등에서 받은 .build JSON 내용을 붙여넣으세요..."
                    value={importDraft}
                    onChange={(e) => setImportDraft(e.target.value)}
                  />
                  <button type="button" className="btn btn-sm btn-primary" onClick={handleImportBuildJson}>
                    JSON 가져오기 적용
                  </button>
                </div>
              )}

              <div className="calc-grid">
                <label className="calc-field">
                  저장 파일명 (.build)
                  <input className="input mono" value={buildFileName} onChange={(e) => setBuildFileName(e.target.value)} />
                </label>
                <label className="calc-field">
                  빌드 가이드 제목
                  <input
                    className="input"
                    value={guide.name}
                    onChange={(e) => store.setOfficialBuildGuide((p) => ({ ...p, name: e.target.value }))}
                  />
                </label>
              </div>

              <div className="act-pills">
                {guide.level_intervals.map((iv, idx) => (
                  <button
                    key={iv.id}
                    type="button"
                    className={`act-pill ${selectedIntervalIdx === idx ? 'active' : ''}`}
                    onClick={() => setSelectedIntervalIdx(idx)}
                  >
                    <span>Lv.{iv.min_level}~{iv.max_level}</span>
                    <span style={{ fontWeight: 500 }}>{iv.title.split(' ')[0]}</span>
                  </button>
                ))}
              </div>

              <label className="calc-field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>스킬 · 스왑 노트 (공식 마크업 지원)</span>
                  <span style={{ display: 'flex', gap: 5 }}>
                    <button type="button" className="btn btn-sm" onClick={() => appendMarkup('skills_note', 'gold')}>+금색</button>
                    <button type="button" className="btn btn-sm" onClick={() => appendMarkup('skills_note', 'red')}>+경고</button>
                    <button type="button" className="btn btn-sm" onClick={() => appendMarkup('skills_note', 'b')}>+굵게</button>
                  </span>
                </div>
                <textarea
                  className="textarea"
                  rows={2}
                  value={activeInterval.skills_note}
                  onChange={(e) => updateIntervalField('skills_note', e.target.value)}
                />
              </label>

              <label className="calc-field">
                무기 슬롯 툴팁 메모
                <input className="input" value={activeInterval.weapon_note} onChange={(e) => updateIntervalField('weapon_note', e.target.value)} />
              </label>

              <label className="calc-field">
                방어구 · 저항 경고 메모
                <input className="input" value={activeInterval.armour_note} onChange={(e) => updateIntervalField('armour_note', e.target.value)} />
              </label>

              <label className="calc-field">
                반지 · 목걸이 슬롯 메모
                <input className="input" value={activeInterval.ring_amulet_note} onChange={(e) => updateIntervalField('ring_amulet_note', e.target.value)} />
              </label>
            </div>
          </section>

          <section className="panel stretch-panel">
            <div className="panel-header">
              <h2 className="panel-title">인게임 빌드 플래너 툴팁 미리보기</h2>
              <span className="panel-hint">오버레이 없이 게임 내 자동 표시</span>
            </div>
            <div className="panel-body panel-grow" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ padding: 14, background: 'var(--bg-input)', border: '1px solid var(--gold-border)', borderRadius: 6 }}>
                <div style={{ fontSize: 12.5, color: 'var(--gold-bright)', fontWeight: 700, marginBottom: 8 }}>
                  {activeInterval.title} (레벨 {activeInterval.min_level}–{activeInterval.max_level})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>스킬 젬 창 안내</div>
                    <div>{renderRichPreview(activeInterval.skills_note)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>무기 슬롯</div>
                    <div>{renderRichPreview(activeInterval.weapon_note)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>갑옷 · 방어 슬롯</div>
                    <div>{renderRichPreview(activeInterval.armour_note)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>장신구 슬롯</div>
                    <div>{renderRichPreview(activeInterval.ring_amulet_note)}</div>
                  </div>
                </div>
              </div>

              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                데스크톱 앱에서 <strong>[.build 저장]</strong>을 누르면{' '}
                <span className="mono" style={{ fontSize: 12, color: 'var(--gold-bright)' }}>
                  {store.buildPlannerDir || 'BuildPlanner'}
                </span>{' '}
                폴더에 즉시 저장되며, PoE 2 내장 파일 감시기가 자동으로 게임 내 툴팁을 갱신합니다.
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
