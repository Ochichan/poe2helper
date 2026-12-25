import { BLOODFORGED_DIRECT_GRANT_SKILLS, BLOODFORGED_TRIGGER_SKILLS } from '../data/bloodforgedSkills';
import { enabledLinkedSockets, remapMainSelection, isTriggerGroup, selectedFullDps, socketSelection } from '../engine/pobIntegrity';
import { TriggerDetails } from './build/TriggerDetails';
import { activeGearSet, hasThirdWeaponSet } from '../engine/activeGear';
import { gemLevelWithCorruption } from '../engine/gemLevel';
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Plus, Sparkles, Trash2 } from 'lucide-react';
import { NumericInput } from '../components/NumericInput';
import { evaluateAllSkillSetups } from '../engine/buildSkillsEngine';
import { skillRequiresBothSets } from '../engine/weaponSetScenario';
import { calculatePob2Build, computeOptimalSupportLinks } from '../engine/pob2Engine';
import { formatSpellIntrinsicHit, getSpellIntrinsic, getSpellIntrinsicExclusion, spellIntrinsicsSource } from '../engine/spellIntrinsics';
import type { AppStore } from '../store/useAppStore';
import type { Pob2CalcReport, SkillLinkSetup } from '../types/pob2';
import { fmtCompact, fmtInt, offenceOutput, pobNum } from './build/pobFormat';

function syncSupportMeta(
  list: number[] | undefined,
  prevLen: number,
  nextLen: number,
  idx: number,
  fallback: number,
): number[] | undefined {
  if (!list) return undefined;
  const aligned = list.length === prevLen ? list : [];
  const next = Array.from({ length: nextLen }, (_, i) => (i === idx ? fallback : (aligned[i] ?? fallback)));
  return next.every((v) => v === fallback) ? undefined : next;
}

function resetSupportMetaForSwap(setup: SkillLinkSetup, idx: number, nextLen: number) {
  return {
    supportLevels: syncSupportMeta(setup.supportLevels, setup.supportIds.length, nextLen, idx, 20),
    supportQualities: syncSupportMeta(setup.supportQualities, setup.supportIds.length, nextLen, idx, 0),
    supportCorruptLevels: syncSupportMeta(setup.supportCorruptLevels, setup.supportIds.length, nextLen, idx, 0),
  };
}

const BLOODFORGED_NAME_KO_BY_SKILL_ID = new Map<string, string>([
  ...BLOODFORGED_TRIGGER_SKILLS.flatMap((t): Array<[string, string]> =>
    t.altSkillId ? [[t.skillId, t.grantedSkillNameKo], [t.altSkillId, t.grantedSkillNameKo]] : [[t.skillId, t.grantedSkillNameKo]],
  ),
  ...BLOODFORGED_DIRECT_GRANT_SKILLS.map((d): [string, string] => [d.skillId, d.grantedSkillNameKo]),
]);

interface BuildSkillsPanelProps {
  store: AppStore;
}

const LINK_TIERS: Array<{ links: 2 | 3 | 4 | 5 | 6; shortKo: string; orbKo: string }> = [
  { links: 2, shortKo: '2링크', orbKo: '보조 1홈' },
  { links: 3, shortKo: '3링크', orbKo: '기본 2홈' },
  { links: 4, shortKo: '4링크', orbKo: '하급 세공사의 오브' },
  { links: 5, shortKo: '5링크', orbKo: '상급 세공사의 오브' },
  { links: 6, shortKo: '6링크', orbKo: '완벽한 세공사의 오브' },
];

function localizeSkillOptionKo(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[가-힣]/.test(trimmed)) return trimmed;
  const exactMap: Record<string, string> = {
    default: '기본',
    base: '기본',
    'cold-infused': '냉기 주입',
    'fire-infused': '화염 주입',
    'lightning-infused': '번개 주입',
    average: '평균',
    'all projectiles': '모든 투사체',
    'single projectile': '단일 투사체',
    projectile: '투사체',
    projectiles: '투사체',
    explosion: '폭발',
    hit: '적중',
    'initial hit': '초기 적중',
    'melee hit': '근접 적중',
    aftershock: '여진',
    'final wave': '마지막 파동',
    wave: '파동',
    beam: '광선',
    melee: '근접',
    strike: '타격',
    slam: '강타',
    bolt: '볼트',
    grenade: '유탄',
    shrapnel: '파편',
    detonation: '기폭',
    nova: '폭발 파동',
    channel: '집중 유지',
    channeling: '집중 유지',
    release: '방출',
    'max stages': '최대 단계',
    'minimum stages': '최소 단계',
    impact: '충격',
    area: '범위',
    'main hand': '주 무기',
    'off hand': '보조 무기',
    minion: '소환수',
    command: '명령',
    totem: '토템',
    hazard: '위험 지대',
    ground: '지대',
    'close range': '근거리',
    'long range': '원거리',
    empowered: '강화됨',
    unempowered: '비강화',
    ignite: '점화',
    poison: '중독',
    bleed: '출혈',
    shock: '감전',
  };
  const exact = exactMap[trimmed.toLowerCase()];
  if (exact) return exact;
  let translated = trimmed;
  const phrases: ReadonlyArray<readonly [RegExp, string]> = [
    [/\bAll Projectiles\b/gi, '모든 투사체'],
    [/\bSingle Projectile\b/gi, '단일 투사체'],
    [/\bInitial Hit\b/gi, '초기 적중'],
    [/\bMelee Hit\b/gi, '근접 적중'],
    [/\bFinal Wave\b/gi, '마지막 파동'],
    [/\bMax(?:imum)? Stages?\b/gi, '최대 단계'],
    [/\bClose Range\b/gi, '근거리'],
    [/\bLong Range\b/gi, '원거리'],
    [/\bMain Hand\b/gi, '주 무기'],
    [/\bOff Hand\b/gi, '보조 무기'],
    [/\bProjectile\b/gi, '투사체'],
    [/\bExplosion\b/gi, '폭발'],
    [/\bAftershock\b/gi, '여진'],
    [/\bDetonation\b/gi, '기폭'],
    [/\bShrapnel\b/gi, '파편'],
    [/\bGrenade\b/gi, '유탄'],
    [/\bChannel(?:ing)?\b/gi, '집중 유지'],
    [/\bRelease\b/gi, '방출'],
    [/\bStages?\b/gi, '단계'],
    [/\bImpact\b/gi, '충격'],
    [/\bWave\b/gi, '파동'],
    [/\bBeam\b/gi, '광선'],
    [/\bSlam\b/gi, '강타'],
    [/\bStrike\b/gi, '타격'],
    [/\bMelee\b/gi, '근접'],
    [/\bHit\b/gi, '적중'],
    [/\bArea\b/gi, '범위'],
    [/\bMinion\b/gi, '소환수'],
    [/\bTotem\b/gi, '토템'],
    [/\bEmpowered\b/gi, '강화됨'],
    [/\bDefault\b/gi, '기본'],
    [/\bAverage\b/gi, '평균'],
  ];
  for (const [rx, ko] of phrases) {
    translated = translated.replace(rx, ko);
  }
  return translated;
}

function scopedDpsShortLabel(scope: string, model?: string | null): string {
  if (scope === 'verified_linked_primary_weapon_origin_rate') return model === 'projectile_primary' ? '주 투사체 무기 기원' : '현재 링크 무기 기원';
  if (scope === 'verified_unlinked_primary_weapon_origin_rate') return model === 'projectile_primary' ? '무보조 주 투사체 무기 기원' : '무보조 무기 기원';
  if (scope === 'verified_linked_primary_physical_rate') return model === 'projectile_primary' ? '주 투사체 잔여 물리' : '현재 링크 기본률';
  if (scope === 'verified_unlinked_primary_physical_rate') return model === 'projectile_primary' ? '무보조 주 투사체 잔여 물리' : '무보조 기본률';
  if (scope === 'raw_weapon_physical_dps') return '무기 물리 DPS';
  return '범위 제한';
}

export function BuildSkillsPanel({ store }: BuildSkillsPanelProps) {
  const [activeSkillQuery, setActiveSkillQuery] = useState<string>('');
  const [includeSpiritSkillsInPicker, setIncludeSpiritSkillsInPicker] = useState<boolean>(false);
  const [supportFilterMode, setSupportFilterMode] = useState<'dps' | 'all'>('all');
  const [supportSearch, setSupportSearch] = useState<string>('');
  const [confirmDeleteSkillId, setConfirmDeleteSkillId] = useState<string | null>(null);

  const bundle = store.pob2Bundle;
  const pob = store.pob2State;
  const report = store.pob2Report;

  useEffect(() => {
    setConfirmDeleteSkillId(null);
    setActiveSkillQuery('');
    setSupportSearch('');
  }, [store.activeSavedBuildId, pob.buildName]);
  const completeDpsAvailable = report?.calculation.completeDpsAvailable ?? true;
  const activeSetup = pob.skills.find(s => s.id === pob.activeSkillSetupId) ?? report?.activeSetup ?? pob.skills[0];

  const skillsSummary = useMemo(
    () => (bundle ? evaluateAllSkillSetups(bundle.tree, bundle.gems, bundle.socketables, pob) : null),
    [bundle, pob],
  );
  const optimalLinks = useMemo(
    () => (bundle && completeDpsAvailable ? computeOptimalSupportLinks(bundle.tree, bundle.gems, bundle.socketables, pob) : null),
    [bundle, completeDpsAvailable, pob],
  );
  const scopedDpsBySetup = useMemo(() => {
    const out = new Map<string, Pick<Pob2CalcReport['calculation'], 'scopedDps' | 'weaponPhysicalRateModel'>>();
    if (!bundle || !skillsSummary || completeDpsAvailable) return out;
    for (const row of skillsSummary.rows) {
      const setup = pob.skills.find((entry) => entry.id === row.setupId);
      if (!setup || row.castSet === null) continue;
      const sub = calculatePob2Build(bundle.tree, bundle.gems, bundle.socketables, {
        ...pob,
        activeSkillSetupId: setup.id,
        activeWeaponSet: row.castSet,
      });
      out.set(setup.id, {
        scopedDps: sub.calculation.scopedDps,
        weaponPhysicalRateModel: sub.calculation.weaponPhysicalRateModel,
      });
    }
    return out;
  }, [bundle, completeDpsAvailable, pob, skillsSummary]);

  const dpsSupportTotalCount = useMemo(() => {
    if (!bundle) return 0;
    return bundle.gems.supportGems.filter(
      (g) =>
        g.calculationAvailable !== false &&
        (g.moreDmgPct !== 0 ||
          g.incDmgPct !== 0 ||
          g.moreSpeedPct !== 0 ||
          g.incSpeedPct !== 0 ||
          g.critChancePct !== 0 ||
          g.critMultiPct !== 0 ||
          g.penPct !== 0 ||
          g.extraDmgPct !== 0),
    ).length;
  }, [bundle]);

  useEffect(() => {
    if (dpsSupportTotalCount === 0 && supportFilterMode === 'dps') {
      setSupportFilterMode('all');
    }
  }, [dpsSupportTotalCount, supportFilterMode]);

  const filteredActiveSkills = useMemo(() => {
    if (!bundle) return [];
    const q = activeSkillQuery.trim().toLowerCase();
    return bundle.gems.activeSkills
      .filter(g => !g.name.startsWith('[DNT-UNUSED]'))
      .filter((g) => (includeSpiritSkillsInPicker ? true : !g.isBuff && g.spiritCost === 0))
      .filter((g) => !q || g.nameKo.toLowerCase().includes(q) || g.name.toLowerCase().includes(q) || g.tagString.toLowerCase().includes(q))
      .slice(0, 100);
  }, [bundle, activeSkillQuery, includeSpiritSkillsInPicker]);

  const filteredSupports = useMemo(() => {
    if (!bundle) return [];
    const q = supportSearch.trim().toLowerCase();
    const effectiveDpsFilter = supportFilterMode === 'dps' && dpsSupportTotalCount > 0;
    return bundle.gems.supportGems
      .filter((g) => {
        if (g.name.startsWith('[DNT-UNUSED]')) return false;
        if (g.id.startsWith('Triggered')) return false;
        if (effectiveDpsFilter) {
          const hasStat =
            g.calculationAvailable !== false &&
            (g.moreDmgPct !== 0 ||
              g.incDmgPct !== 0 ||
              g.moreSpeedPct !== 0 ||
              g.incSpeedPct !== 0 ||
              g.critChancePct !== 0 ||
              g.critMultiPct !== 0 ||
              g.penPct !== 0 ||
              g.extraDmgPct !== 0);
          if (!hasStat) return false;
        }
        if (!q) return true;
        return g.nameKo.toLowerCase().includes(q) || g.name.toLowerCase().includes(q) || g.tagString.toLowerCase().includes(q);
      })
      .slice(0, 120);
  }, [bundle, supportFilterMode, dpsSupportTotalCount, supportSearch]);

  if (!bundle || !report || !skillsSummary) return null;
  const importedItemGrantedSkills = (pob.grantedSkills ?? []).filter((g) => g.source.startsWith('Item:'));
  const renderGrantedSkillBars = () => (
    <>
      {skillsSummary.grantedSkillsDetected.length > 0 && (
        <div
          className="panel-footer"
          style={{ flexWrap: 'wrap', gap: 8, background: 'rgba(212, 168, 83, 0.06)' }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--gold-bright)', fontWeight: 600 }}>
            <Sparkles size={13} />
            장비 부여 스킬 감지 ({skillsSummary.grantedSkillsDetected.length}개):
          </span>
          <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
            {skillsSummary.grantedSkillsDetected.map((gs) => {
              const alreadyAdded = Boolean(
                gs.matchedSkill &&
                  (pob.skills.some(
                    (s) => s.grantedBySlot === gs.slotId && s.activeSkillId === gs.matchedSkill!.id,
                  ) ||
                    (pob.grantedSkills ?? []).some(
                      (g) => g.grantedBySlot === gs.slotId && g.activeSkillId === gs.matchedSkill!.id,
                    )),
              );
              const unavailable = !gs.matchedSkill;
              return (
                <button
                  key={`${gs.slotId}-${gs.rawName}`}
                  type="button"
                  className="btn btn-sm"
                  disabled={unavailable || alreadyAdded}
                  title={unavailable ? `"${gs.rawName}" 스킬은 현재 젬 카탈로그에 없어 자동 등록할 수 없습니다.` : undefined}
                  onClick={() => {
                    if (!gs.matchedSkill) return;
                    store.addPob2SkillSetup(gs.matchedSkill.id, {
                      nameKo: `[부여] ${gs.matchedSkill.nameKo}`,
                      groupName: '부여 스킬',
                      grantedBySlot: gs.slotId,
                      gemLevel: gs.grantedLevel,
                      supportIds: [],
                    });
                  }}
                >
                  <Plus size={12} />
                  {gs.slotKo}: {gs.matchedSkill?.nameKo ?? gs.rawName} Lv.{gs.grantedLevel}{' '}
                  {unavailable ? '(미지원 스킬)' : alreadyAdded ? '(등록됨)' : '등록'}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {importedItemGrantedSkills.length > 0 && (
        <div
          className="panel-footer"
          style={{ flexWrap: 'wrap', gap: 8, background: 'rgba(106, 184, 214, 0.06)' }}
          aria-label="가져온 장비 부여 스킬"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-primary)', fontWeight: 600, fontSize: 12 }}>
            <Sparkles size={13} />
            PoB2 장비 부여 스킬 ({importedItemGrantedSkills.length}개):
          </span>
          <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
            {importedItemGrantedSkills.map((g) => {
              const sk = bundle.gems.activeSkills.find((a) => a.id === g.activeSkillId);
              const labelKo = sk?.nameKo ?? BLOODFORGED_NAME_KO_BY_SKILL_ID.get(g.activeSkillId) ?? g.nameKo;
              return (
                <button
                  key={g.id}
                  type="button"
                  className={`btn btn-sm ${g.enabled ? 'btn-gold-outline' : 'btn-ghost'}`}
                  onClick={() =>
                    store.setPob2State((prev) => ({
                      ...prev,
                      grantedSkills: prev.grantedSkills?.map((item) =>
                        item.id === g.id ? { ...item, enabled: !item.enabled } : item,
                      ),
                    }))
                  }
                >
                  {g.enabled ? 'ON' : 'OFF'} · {labelKo} Lv.{g.gemLevel} (보조 {g.supportIds.filter(Boolean).length})
                </button>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
  if (!activeSetup) {
    return (
      <section className="panel" aria-label="스킬 그룹 없음" data-testid="empty-imported-skills">
        <div className="panel-header">
          <h2 className="panel-title">스킬 그룹 (0개)</h2>
        </div>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            원본에 구조화된 스킬이 없어 임시 스킬을 계산에 넣지 않았습니다. 가이드의 스킬 안내는 메모에서 확인하거나 직접 추가하세요.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => store.addPob2SkillSetup('SparkPlayer')}>
              <Plus size={12} />
              스킬 그룹 추가
            </button>
            <button type="button" className="btn btn-sm" onClick={() => store.addPob2SkillSetup('WindDancerPlayer')}>
              <Plus size={12} />
              정신력 버프 추가
            </button>
          </div>
        </div>
        {renderGrantedSkillBars()}
      </section>
    );
  }

  const selectedGem = bundle.gems.activeSkills.find(g => g.id === activeSetup.activeSkillId);
  const canLink = selectedGem?.tags.includes('meta') || isTriggerGroup(activeSetup);
  const linked = activeSetup.linkedActiveIndices ?? [];
  const spells = canLink ? bundle.gems.activeSkills.filter(g =>
    !g.name.startsWith('[DNT') && !g.id.startsWith('Support') && !g.tags.includes('meta') &&
    (g.tags.includes('spell') || g.tags.includes('curse')) &&
    (!supportSearch.trim() || [g.nameKo, g.name].some(name => name.toLowerCase().includes(supportSearch.trim().toLowerCase())))
  ) : [];
  const activeRow = skillsSummary.rows.find((r) => r.setupId === activeSetup.id);
  const disabledSet = new Set(activeSetup.disabledSupportIndices ?? []);
  const releaseData = report.calculation.gameVersion === spellIntrinsicsSource.gameVersion;
  const spellIntrinsic = releaseData ? getSpellIntrinsic(activeSetup.activeSkillId, gemLevelWithCorruption(activeSetup)) : null;
  const spellIntrinsicExclusion = releaseData ? getSpellIntrinsicExclusion(activeSetup.activeSkillId) : null;
  const maxGemLevel = bundle.tree.version === '1_0' ? 40 : 30;
  const pobPreciseView = store.pobPrecise?.view ?? null;
  const preciseAvailable = Boolean(pobPreciseView?.available);
  const preciseOutputs = preciseAvailable ? pobPreciseView.outputs : null;
  const precisePlayer = preciseOutputs?.player ?? null;
  const preciseOffence = offenceOutput(preciseOutputs);
  const preciseGroups = preciseOutputs?.socketGroups ?? [];
  const fullDpsCountLimit = 100;
  const isSimple = store.displayPrefs?.uiMode === 'simple';

  const toggleSupportDisabled = (idx: number) => {
    const next = new Set(activeSetup.disabledSupportIndices ?? []);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    const disabledSupportIndices = [...next].sort((a,b) => a-b);
    store.updatePob2SkillSetup(activeSetup.id, {
      disabledSupportIndices,
      ...remapMainSelection(activeSetup, { ...activeSetup, disabledSupportIndices }),
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <TriggerDetails store={store} out={preciseOutputs}/>
      {!isSimple && (preciseOutputs ? (
        <section className="metric-strip" aria-label="스킬 링크 시뮬레이션 핵심 수치">
          <div className="metric-cell">
            <span className="kpi-label">
              PoB2 주력 유효 DPS ({preciseOutputs.mainSkill.name ?? selectedGem?.nameKo} · Lv.{report.effectiveGemLevel} · {activeSetup.linkSockets}링크)
            </span>
            <span className="kpi-value gold">
              {fmtCompact(pobNum(preciseOffence, 'CombinedDPS') ?? pobNum(preciseOffence, 'TotalDPS'))}
            </span>
            <span className="kpi-meta">
              평균 단발 {fmtCompact(pobNum(preciseOffence, 'AverageDamage'))} · 초당{' '}
              {(pobNum(preciseOffence, 'Speed') ?? 0).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}회 · 치확{' '}
              {(pobNum(preciseOffence, 'CritChance') ?? 0).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%
            </span>
          </div>
          <div className="metric-cell" title="활성화된 모든 주력 스킬의 합산 초당 피해">
            <span className="kpi-label">
              합산 Full DPS (
              {(() => {
                const n = preciseGroups.filter((g) => g.includeInFullDPS).length || skillsSummary.fullDpsSkillCount;
                return n > 0 ? `${n}개 스킬 합산` : '포함 체크 시 집계';
              })()}
              )
            </span>
            <span className="kpi-value jade">
              {fmtCompact(selectedFullDps(preciseOutputs))}
            </span>
            <span className="kpi-meta">
              유효 체력 {fmtCompact(pobNum(precisePlayer, 'TotalEHP'))} · 물리 최대피격{' '}
              {fmtCompact(pobNum(precisePlayer, 'PhysicalMaximumHitTaken'))} · 무기 세트 {'I'.repeat(activeGearSet(pob))}
            </span>
          </div>
          <div className="metric-cell">
            <span className="kpi-label">정신력 잔여 · 초당 마나 소모</span>
            <span className={`kpi-value ${(pobNum(precisePlayer, 'SpiritUnreserved') ?? 0) < 0 ? 'crimson' : ''}`}>
              {(() => {
                const free = Math.round(pobNum(precisePlayer, 'SpiritUnreserved') ?? 0);
                return `${free >= 0 ? `+${free}` : free} 정신력`;
              })()}
            </span>
            <span className="kpi-meta">
              {(() => {
                const total = Math.round(pobNum(precisePlayer, 'Spirit') ?? 0);
                const free = Math.round(pobNum(precisePlayer, 'SpiritUnreserved') ?? 0);
                const reserved = Math.max(0, total - free);
                const manaCost = Math.round(pobNum(precisePlayer, 'ManaCost') ?? 0);
                return `점유 ${reserved}/${total} · 시전당 ${manaCost} 마나`;
              })()}
            </span>
          </div>
        </section>
      ) : completeDpsAvailable && (
        <section className="metric-strip" aria-label="스킬 링크 시뮬레이션 핵심 수치">
          <div className="metric-cell">
            <span className="kpi-label">
              주력 유효 DPS ({report.activeSkill?.nameKo} · Lv.{report.effectiveGemLevel} · {activeSetup.linkSockets}링크)
            </span>
            <span className="kpi-value gold">{report.effectiveDps.toLocaleString()}</span>
            <span className="kpi-meta">
              평균 단발 {report.avgHit.toLocaleString()} · 초당 {report.actionsPerSec}회 · 치확 {report.effectiveCritChancePct}% · 치배 {report.effectiveCritMultiPct}%
              {activeRow && activeRow.estimatedDotDps > 0 && ` · 추정 ${activeRow.dotKindKo} +${activeRow.estimatedDotDps.toLocaleString()}`}
            </span>
          </div>
          <div className="metric-cell" title="활성화된 모든 주력 스킬의 합산 초당 피해">
            <span className="kpi-label">
              합산 Full DPS ({skillsSummary.fullDpsSkillCount > 0 ? `${skillsSummary.fullDpsSkillCount}개 스킬 합산` : '포함 체크 시 집계'})
            </span>
            <span className="kpi-value jade">
              {skillsSummary.fullDps.toLocaleString()}
            </span>
            <span className="kpi-meta">
              유효 체력 {report.overallEhp.toLocaleString()} · 물리 최대피격 {report.physMaxHit.toLocaleString()} · 무기 세트 {'I'.repeat(activeGearSet(pob))}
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
      ))}

      <section className="panel" aria-label="스킬 그룹 목록 및 활성화 관리">
        <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
          <h2 className="panel-title">스킬 그룹 ({pob.skills.length}개) · 개별 켜기/끄기 · {isSimple ? '총합 DPS' : 'Full DPS'} · 부여 스킬</h2>
          <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={() => store.addPob2SkillSetup('SparkPlayer')}>
              <Plus size={12} />
              스킬 그룹 추가
            </button>
            <button type="button" className="btn btn-sm" onClick={() => store.addPob2SkillSetup('WindDancerPlayer')}>
              <Plus size={12} />
              정신력 버프 추가
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => store.duplicatePob2SkillSetup(activeSetup.id)}
            >
              <Copy size={12} />
              현재 그룹 복제
            </button>
          </div>
        </div>

        <div className="table-x-scroll">
          <table className="data-table compact">
            <thead>
              <tr>
                <th>활성</th>
                <th>그룹 · 스킬</th>
                <th>무기 세트</th>
                <th title="활성화된 모든 주력 스킬의 합산 초당 피해">{isSimple ? '총합 DPS' : 'Full DPS'}</th>
                <th className="right">링크/보조</th>
                <th className="right">{preciseOutputs ? 'PoB2 정밀 / 범위 DPS' : completeDpsAvailable ? '간이 추정 DPS' : '범위 제한 DPS'}</th>
                <th className="right">정렬/삭제</th>
              </tr>
            </thead>
            <tbody>
              {skillsSummary.rows.map((row, index) => {
                const setup = pob.skills[index];
                if (!setup) return null;
                const isSelected = setup.id === activeSetup.id;
                const pobGroup = preciseGroups[index] ?? preciseGroups.find((g) => g.index === index + 1) ?? null;
                const fullDpsChecked = setup.includeInFullDps ?? row.includeInFullDps ?? pobGroup?.includeInFullDPS ?? false;
                const fullDpsCount = setup.dpsCount ?? setup.count ?? row.count ?? pobGroup?.count ?? 1;
                const partSocket = enabledLinkedSockets(setup)[(setup.mainActiveSkill ?? 1) - (setup.activeGemEnabled === false ? 1 : 2)];
                const selectedSettings = partSocket == null ? setup : setup.linkedGemSettings?.[partSocket];
                const updatePart = (patch: { skillPart?: number; statSet?: number }) => {
                  store.updatePob2SkillSetup(setup.id, partSocket == null ? patch : {
                    linkedGemSettings: { ...setup.linkedGemSettings, [partSocket]: { ...setup.linkedGemSettings?.[partSocket], ...patch } },
                  });
                };
                const groupParts = pobGroup?.parts ?? [];
                const groupStatSets = pobGroup?.statSets ?? [];
                const scopedCalculation = scopedDpsBySetup.get(setup.id);
                const scopedMetric = scopedCalculation?.scopedDps;
                const syncFullDpsEngine = (include: boolean, count: number) => {
                  if (!preciseAvailable) return;
                  void store.pobPrecise
                    .withBuild((call) => call('setFullDps', { socketGroup: index + 1, include, count }))
                    .catch(() => {});
                };
                const syncMainSkillEngine = (patch: { part?: number; statSet?: number }) => {
                  if (!preciseAvailable) return;
                  void store.pobPrecise
                    .withBuild((call) => call('setMainSkill', { socketGroup: index + 1, ...patch }))
                    .catch(() => {});
                };
                return (
                  <tr
                    key={setup.id}
                    style={{
                      cursor: 'pointer',
                      opacity: row.enabled && row.activeInCurrentWeaponSet ? 1 : 0.62,
                      background: isSelected ? 'rgba(255, 255, 255, 0.055)' : undefined,
                      boxShadow: isSelected ? 'inset 3px 0 0 var(--gold)' : undefined,
                    }}
                    onClick={() => store.setPob2State((prev) => ({ ...prev, activeGrantedSkillId: undefined, activeSkillSetupId: setup.id }))}
                  >
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={`plain-check ${setup.enabled ? 'checked' : ''}`}
                        aria-label={`${row.skillNameKo} 활성화 전환`}
                        aria-pressed={setup.enabled}
                        onClick={() => store.updatePob2SkillSetup(setup.id, { enabled: !setup.enabled })}
                      >
                        <span className="plain-check-box" aria-hidden="true">
                          {setup.enabled && <Check size={10} strokeWidth={3} />}
                        </span>
                      </button>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className={`tag ${row.grantedBySlot ? 'tag-gold' : 'tag-quiet'}`} style={{ fontSize: 11 }}>
                          {row.groupName}
                        </span>
                        <strong className="cell-strong" style={{ fontSize: 13 }}>{row.skillNameKo}</strong>
                        {row.spiritCost > 0 && (
                          <span className="meta-chip num">정신력 {row.spiritCost}</span>
                        )}
                        {groupParts.length > 1 && (
                          <select
                            className="select"
                            style={{ minHeight: 28, fontSize: 12, padding: '2px 6px' }}
                            aria-label={`${row.skillNameKo} 스킬 파트`}
                            value={selectedSettings?.skillPart ?? pobGroup?.part ?? 1}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              const skillPart = Math.max(1, Number(e.target.value) || 1);
                              updatePart({ skillPart });
                              syncMainSkillEngine({ part: skillPart });
                            }}
                          >
                            {groupParts.map((part) => (
                              <option key={part.index} value={part.index}>
                                {localizeSkillOptionKo(part.name)}
                              </option>
                            ))}
                          </select>
                        )}
                        {groupStatSets.length > 1 && (
                          <select
                            className="select"
                            style={{ minHeight: 28, fontSize: 12, padding: '2px 6px' }}
                            aria-label={`${row.skillNameKo} 스탯 세트`}
                            value={selectedSettings?.statSet ?? pobGroup?.statSet ?? 1}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              const statSet = Math.max(1, Number(e.target.value) || 1);
                              updatePart({ statSet });
                              syncMainSkillEngine({ statSet });
                            }}
                          >
                            {groupStatSets.map((setInfo) => (
                              <option key={setInfo.index} value={setInfo.index}>
                                {localizeSkillOptionKo(setInfo.label)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </td>
                    <td className="nowrap">
                      <span className={`tag ${row.weaponSet === 'both' ? 'tag-quiet' : row.activeInCurrentWeaponSet ? 'tag-jade' : 'tag-crimson'}`}>
                        {row.castSet === null ? '사용 불가' : row.activeInCurrentWeaponSet ? (row.weaponSet === 'both' ? '공용' : `세트 ${'I'.repeat(row.castSet)}`) : `교체 → ${'I'.repeat(row.castSet)}`}
                      </span>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className={`plain-check ${fullDpsChecked ? 'checked' : ''}`}
                          aria-label={`${row.skillNameKo} Full DPS 포함`}
                          aria-pressed={fullDpsChecked}
                          disabled={!completeDpsAvailable && !preciseAvailable}
                          title={!completeDpsAvailable && !preciseAvailable ? '1.0 전체 DPS 계산을 제공하지 않습니다.' : 'Full DPS 합산에 이 스킬 그룹을 포함합니다.'}
                          onClick={() => {
                            const nextInclude = !fullDpsChecked;
                            const nextCount = Math.max(1, Math.min(fullDpsCountLimit, fullDpsCount));
                            store.updatePob2SkillSetup(setup.id, {
                              includeInFullDps: nextInclude,
                              dpsCount: nextCount,
                              count: nextCount,
                            });
                            syncFullDpsEngine(nextInclude, nextCount);
                          }}
                        >
                          <span className="plain-check-box" aria-hidden="true">
                            {fullDpsChecked && <Check size={10} strokeWidth={3} />}
                          </span>
                          포함
                        </button>
                        {fullDpsChecked && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }} title="동시 타격 또는 소환수 개수">
                            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>×</span>
                            <NumericInput
                              integer
                              min={1}
                              max={fullDpsCountLimit}
                              emptyFallback={1}
                              commitOnChange={false}
                              className="input num"
                              style={{ width: 52, height: 24, padding: '0 6px', fontSize: 12 }}
                              aria-label={`${row.skillNameKo} 개수`}
                              value={fullDpsCount}
                              onChangeValue={(nextCount) => {
                                store.updatePob2SkillSetup(setup.id, {
                                  dpsCount: nextCount,
                                  count: nextCount,
                                });
                                syncFullDpsEngine(true, nextCount);
                              }}
                            />
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="right num nowrap">
                      {row.linkSockets}L ({row.activeSupportCount}활성{row.disabledSupportCount > 0 ? `/${row.disabledSupportCount}끔` : ''})
                    </td>
                    <td className="right num cell-strong nowrap">
                      {completeDpsAvailable ? (
                        row.effectiveDps > 0 ? row.effectiveDps.toLocaleString() : '버프'
                      ) : preciseOutputs && isSelected ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
                          <span className="gold">
                            {fmtCompact(pobNum(preciseOffence, 'CombinedDPS') ?? pobNum(preciseOffence, 'TotalDPS'))} DPS
                          </span>
                          <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontWeight: 500 }}>PoB2 1.0 주력</span>
                        </div>
                      ) : scopedMetric?.value !== null && scopedMetric?.value !== undefined ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
                          <span>{scopedMetric.value.toLocaleString()} DPS</span>
                          <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontWeight: 500 }}>{scopedDpsShortLabel(scopedMetric.scope, scopedCalculation?.weaponPhysicalRateModel)}</span>
                        </div>
                      ) : preciseOutputs ? (
                        fullDpsChecked ? 'Full DPS 포함' : row.spiritCost > 0 ? '버프/오라' : 'PoB2 활성'
                      ) : (
                        '범위 제한 값 없음'
                      )}
                    </td>
                    <td className="right nowrap" onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', gap: 3 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label={`${row.skillNameKo} 위로 이동`}
                          disabled={index === 0}
                          onClick={() => store.reorderPob2SkillSetup(setup.id, 'up')}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label={`${row.skillNameKo} 아래로 이동`}
                          disabled={index === pob.skills.length - 1}
                          onClick={() => store.reorderPob2SkillSetup(setup.id, 'down')}
                        >
                          <ArrowDown size={12} />
                        </button>
                        {pob.skills.length > 1 && (
                          confirmDeleteSkillId === setup.id ? (
                            <span style={{ display: 'inline-flex', gap: 3 }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                aria-label={`${row.skillNameKo} 삭제 확인`}
                                onClick={() => {
                                  setConfirmDeleteSkillId(null);
                                  store.deletePob2SkillSetup(setup.id);
                                }}
                              >
                                삭제 확인
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => setConfirmDeleteSkillId(null)}
                              >
                                취소
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              aria-label={`${row.skillNameKo} 삭제`}
                              onClick={() => setConfirmDeleteSkillId(setup.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {renderGrantedSkillBars()}
      </section>

      <div className="equal-split">
        <section className="panel stretch-panel" aria-label="스킬 및 링크 소켓 편집" style={{ minWidth: 0, maxWidth: '100%' }}>
          <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
            <h2 className="panel-title">선택 스킬 상세 · 링크 소켓</h2>
            <div className="segmented" role="group" aria-label="스킬 무기 세트 지정" style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
              {(['both', 1, 2, 3] as const).filter(ws => ws !== 3 || hasThirdWeaponSet(pob)).map((ws) => (
                <button
                  key={String(ws)}
                  type="button"
                  className={`segmented-btn ${(activeSetup.allowedWeaponSets ? ws !== 'both' && activeSetup.allowedWeaponSets.includes(ws) : (activeSetup.weaponSet ?? 'both') === ws) ? 'active' : ''}`}
                  style={{ padding: '3px 9px', fontSize: 12 }}
                  disabled={(ws !== 'both' && skillRequiresBothSets(activeSetup)) ||
                    Boolean(activeSetup.grantedWeaponSet && (activeSetup.grantedBySlot === 'weapon' || activeSetup.grantedBySlot === 'offhand') &&
                      !pob.weaponSet2Shared?.[activeSetup.grantedBySlot] && ws !== activeSetup.grantedWeaponSet)}
                  onClick={() => store.updatePob2SkillSetup(activeSetup.id, { weaponSet: ws, allowedWeaponSets: undefined, weaponSetExcluded: false })}
                >
                  {ws === 'both' ? '공용' : `무기 ${'I'.repeat(ws)}`}
                </button>
              ))}
            </div>
          </div>

          <div className="panel-body panel-grow" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 11, minWidth: 0 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: 8 }}>
              <label className="calc-field" style={{ minWidth: 0 }}>
                그룹 분류
                <input
                  className="input"
                  placeholder="예: 주력, 보스, 부여 스킬"
                  aria-label="스킬 그룹 분류"
                  value={activeSetup.groupName ?? ''}
                  onChange={(e) => store.updatePob2SkillSetup(activeSetup.id, { groupName: e.target.value })}
                />
              </label>
              <label className="calc-field" style={{ minWidth: 0 }}>
                액티브 스킬 검색
                <input
                  className="input"
                  placeholder="예: 아크, 번개 화살, 혜성"
                  value={activeSkillQuery}
                  onChange={(e) => setActiveSkillQuery(e.target.value)}
                />
              </label>
              <label className="calc-field" style={{ minWidth: 0 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
                  <span>사용할 스킬 선택</span>
                  <button
                    type="button"
                    className={`plain-check ${includeSpiritSkillsInPicker ? 'checked' : ''}`}
                    style={{ fontSize: 11 }}
                    aria-pressed={includeSpiritSkillsInPicker}
                    onClick={() => setIncludeSpiritSkillsInPicker((v) => !v)}
                  >
                    <span className="plain-check-box" aria-hidden="true">
                      {includeSpiritSkillsInPicker && <Check size={9} strokeWidth={3} />}
                    </span>
                    정신력 포함
                  </button>
                </span>
                <select
                  className="select"
                  style={{ width: '100%', minWidth: 0 }}
                  aria-label="사용할 주력 스킬 선택"
                  value={activeSetup.activeSkillId}
                  disabled={linked.length > 0}
                  title={linked.length ? '연결 주문을 비운 뒤 메타 스킬을 변경하세요.' : undefined}
                  onChange={(e) =>
                    store.updatePob2SkillSetup(activeSetup.id, { activeSkillId: e.target.value, mainActiveSkill: 1, mainActiveSkillCalcs: 1 })
                  }
                >
                  {!filteredActiveSkills.some((g) => g.id === activeSetup.activeSkillId) && report.activeSkill && (
                    <option value={report.activeSkill.id}>
                      {report.activeSkill.nameKo} · {report.activeSkill.isAttack ? '공격' : '주문'}
                    </option>
                  )}
                  {filteredActiveSkills.map((sk) => (
                    <option key={sk.id} value={sk.id}>
                      {sk.nameKo} · {sk.isAttack ? '공격' : '주문'}{sk.spiritCost > 0 ? ` (정신력 ${sk.spiritCost})` : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 96px), 1fr))', gap: 10 }}>
              <label className="calc-field">
                <span><input type="checkbox" checked={activeSetup.activeGemEnabled !== false}
                  onChange={e => store.updatePob2SkillSetup(activeSetup.id, {
                    activeGemEnabled: e.target.checked,
                    ...remapMainSelection(activeSetup, { ...activeSetup, activeGemEnabled: e.target.checked }),
                  })}/> 액티브 젬 사용</span>
              </label>
              {canLink && <label className="calc-field">그룹 내 주력 주문
                <select className="select" value={activeSetup.mainActiveSkill ?? 1}
                  onChange={e => store.updatePob2SkillSetup(activeSetup.id, { mainActiveSkill: Number(e.target.value), mainActiveSkillCalcs: Number(e.target.value) })}>
                  {activeSetup.activeGemEnabled !== false && <option value={1}>{selectedGem?.nameKo ?? activeSetup.nameKo}</option>}
                  {enabledLinkedSockets(activeSetup).map((idx, i) => <option key={idx} value={i + (activeSetup.activeGemEnabled === false ? 1 : 2)}>
                    홈 {idx + 1} · {bundle.gems.activeSkills.find(g => g.id === activeSetup.supportIds[idx])?.nameKo ?? activeSetup.supportIds[idx]}
                  </option>)}
                </select>
              </label>}
              <label className="calc-field" style={{ minWidth: 0 }}>
                {completeDpsAvailable ? `기본 젬 레벨 (유효 ${report.effectiveGemLevel})` : '기본 젬 레벨'}
                {activeSetup.corruptLevel ? ` · 타락 ${activeSetup.corruptLevel > 0 ? '+' : ''}${activeSetup.corruptLevel}` : ''}
                <NumericInput
                  integer
                  min={1}
                  max={maxGemLevel}
                  emptyFallback={1}
                  className="input num"
                  value={activeSetup.gemLevel}
                  onChangeValue={(gemLevel) =>
                    store.updatePob2SkillSetup(activeSetup.id, { gemLevel })
                  }
                />
              </label>
              <label className="calc-field" style={{ minWidth: 0 }}>
                젬 퀄리티 (%)
                <NumericInput
                  integer
                  min={0}
                  max={23}
                  emptyFallback={0}
                  className="input num"
                  value={activeSetup.quality}
                  onChangeValue={(quality) =>
                    store.updatePob2SkillSetup(activeSetup.id, { quality })
                  }
                />
              </label>
              <label className="calc-field" style={{ minWidth: 0 }}>
                보스 기본 저항 (%)
                <NumericInput
                  integer
                  min={-50}
                  max={75}
                  emptyFallback={0}
                  className="input num"
                  value={pob.enemyResPct}
                  onChangeValue={(enemyResPct) =>
                    store.setPob2State((prev) => ({ ...prev, enemyResPct }))
                  }
                />
              </label>
            </div>

            {spellIntrinsic && (
              <div
                aria-label="검증된 주문 기본 적중"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  padding: '9px 11px',
                  border: '1px solid rgba(106, 184, 214, 0.28)',
                  borderRadius: 6,
                  background: 'rgba(74, 151, 182, 0.08)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 12.5 }}>검증된 주문 기본 적중 · 젬 Lv.{spellIntrinsic.level}</strong>
                  <span className="num" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    {formatSpellIntrinsicHit(spellIntrinsic)}
                  </span>
                </div>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {spellIntrinsic.scopeKo} · 1회 기본 적중만 표시하며 캐릭터 배율, 보조 젬, 반복/다중 적중을 합산한 DPS가 아닙니다.
                </span>
              </div>
            )}
            {!spellIntrinsic && spellIntrinsicExclusion && (
              <div
                aria-label="복합 주문 기본 적중 제외"
                style={{ padding: '8px 11px', borderRadius: 6, background: 'rgba(255, 255, 255, 0.035)', fontSize: 11.5, color: 'var(--text-muted)' }}
              >
                <strong style={{ color: 'var(--text-secondary)' }}>복합 주문 기본 적중 제외</strong>
                {' · '}{spellIntrinsicExclusion} · 임의 합산 DPS는 표시하지 않습니다.
              </div>
            )}

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)' }}>
                  세공사의 오브 홈 단계 ({activeSetup.linkSockets}링크 · 보조 {activeSetup.linkSockets - 1}슬롯)
                </span>
                {!isSimple && (
                  <div style={{ display: 'inline-flex', gap: 10, flexWrap: 'wrap', maxWidth: '100%' }}>
                    <button
                      type="button"
                      className={`plain-check ${pob.rule10ZeroTreeCrit ? 'checked' : ''}`}
                      aria-pressed={pob.rule10ZeroTreeCrit}
                      onClick={() => store.setPob2State((p) => ({ ...p, rule10ZeroTreeCrit: !p.rule10ZeroTreeCrit }))}
                    >
                      <span className="plain-check-box" aria-hidden="true">
                        {pob.rule10ZeroTreeCrit && <Check size={10} strokeWidth={3} />}
                      </span>
                      트리 치확 제외 (추정)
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
                      동일 보조 중복 계산 (실험)
                    </button>
                  </div>
                )}
              </div>
              <div className="segmented" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 64px), 1fr))', width: '100%', maxWidth: '100%' }}>
                {LINK_TIERS.map((lt) => (
                  <button
                    key={lt.links}
                    type="button"
                    className={`segmented-btn ${activeSetup.linkSockets === lt.links ? 'active' : ''}`}
                    style={{ minWidth: 0, minHeight: 38, padding: '3px 4px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', lineHeight: 1.2 }}
                    disabled={linked.some(i => i >= lt.links - 1)}
                    onClick={() => store.updatePob2SkillSetup(activeSetup.id, { linkSockets: lt.links })}
                  >
                    <span style={{ fontSize: 13 }}>{lt.shortKo}</span>
                    <span style={{ fontSize: 11.5, color: activeSetup.linkSockets === lt.links ? '#dfe6f2' : 'var(--text-muted)', fontWeight: 500 }}>{lt.orbKo}</span>
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 2 }}>
              <input
                className="input"
                style={{ height: 32, flex: '1 1 180px', minWidth: 0 }}
                placeholder={canLink ? '연결 주문 또는 보조 젬 검색' : `보조 젬 ${bundle.gems.supportGems.length}종 검색 (예: 집중, 신속, 초임계, 관통)`}
                value={supportSearch}
                onChange={(e) => setSupportSearch(e.target.value)}
              />
              {dpsSupportTotalCount > 0 && (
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
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {Array.from({ length: activeSetup.linkSockets - 1 }, (_, idx) => {
                const currentSupId = activeSetup.supportIds[idx] ?? '';
                const isDisabled = disabledSet.has(idx);
                const chosenGem = bundle.gems.supportGems.find((g) => g.id === currentSupId);
                const spell = linked.includes(idx) ? bundle.gems.activeSkills.find(g => g.id === currentSupId) : undefined;
                const statSummary = spell ? (isDisabled ? '비활성화됨' : '연결 주문') : chosenGem
                  ? isDisabled
                    ? '비활성화됨'
                    : chosenGem.calculationAvailable === false
                      ? (chosenGem.tagString?.trim() || '1.0 보조 젬 · PoB2 정밀 반영')
                      : [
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
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 8,
                      alignItems: 'center',
                      opacity: isDisabled ? 0.55 : 1,
                    }}
                  >
                    <button
                      type="button"
                      className={`plain-check ${!isDisabled ? 'checked' : ''}`}
                      aria-label={`보조 젬 ${idx + 1}번 슬롯 켜기/끄기`}
                      aria-pressed={!isDisabled}
                      title={isDisabled ? '이 보조 젬 다시 켜기' : '이 보조 젬 일시 끄기'}
                      onClick={() => toggleSupportDisabled(idx)}
                    >
                      <span className="plain-check-box" aria-hidden="true">
                        {!isDisabled && <Check size={10} strokeWidth={3} />}
                      </span>
                    </button>
                    <span className="meta-chip num">홈 #{idx + 1}</span>
                    <select
                      className="select"
                      style={{ flex: '1 1 140px', minWidth: 0, maxWidth: '100%', height: 32 }}
                      aria-label={`보조 젬 ${idx + 1}번 슬롯`}
                      value={currentSupId}
                      onChange={(e) => {
                        const next = [...activeSetup.supportIds];
                        while (next.length < 5) next.push('');
                        next[idx] = e.target.value;
                        store.updatePob2SkillSetup(activeSetup.id, {
                          supportIds: next,
                          ...resetSupportMetaForSwap(activeSetup, idx, next.length),
                          ...socketSelection(activeSetup, idx, e.target.value, spells.some(g => g.id === e.target.value)),
                        });
                      }}
                    >
                      <option value="">(홈 비우기)</option>
                      {spell && !spells.some(g => g.id === spell.id) && <option value={spell.id}>{spell.nameKo}</option>}
                      {canLink && <optgroup label="연결 주문">
                        {spells.map(g => <option key={g.id} value={g.id}>{g.nameKo} · {g.name}</option>)}
                      </optgroup>}
                      {chosenGem && !filteredSupports.some((g) => g.id === chosenGem.id) && (
                        <option value={chosenGem.id}>{chosenGem.nameKo}</option>
                      )}
                      {filteredSupports.map((sup) => (
                        <option key={sup.id} value={sup.id}>
                          {sup.nameKo}
                        </option>
                      ))}
                    </select>
                    {spell && (['supportLevels', 'supportQualities'] as const).map(key => {
                      const level = key === 'supportLevels';
                      const fallback = level ? 20 : 0;
                      return <label key={key}>{level ? '레벨' : '품질'} <NumericInput className="input" style={{width:60}}
                        min={level ? 1 : 0} max={40} integer value={activeSetup[key]?.[idx] ?? fallback}
                        onChangeValue={v => store.updatePob2SkillSetup(activeSetup.id, {
                          [key]: activeSetup.supportIds.map((_, i) => i === idx ? v : activeSetup[key]?.[i] ?? fallback),
                        })}/></label>;
                    })}
                    <span
                      className="num"
                      title={statSummary}
                      style={{
                        fontSize: 12,
                        color: isDisabled ? 'var(--text-muted)' : 'var(--text-secondary)',
                        textAlign: 'right',
                        marginLeft: 'auto',
                        maxWidth: '100%',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {statSummary}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="panel-footer">
            {completeDpsAvailable ? (
              <>
                <span>간이 추정 · 누적 곱연산 ×{report.totalMoreMult} · 증가 합산 +{report.totalIncDmgPct}% · 관통 {report.totalPenPct}%</span>
                <span className="num">마나 {report.manaCostPerCast}/회</span>
              </>
            ) : preciseOutputs ? (
              <>
                <span>
                  PoB2 정밀 계산 · 주력 유효 DPS {fmtCompact(pobNum(preciseOffence, 'CombinedDPS') ?? pobNum(preciseOffence, 'TotalDPS'))}
                  {pobNum(precisePlayer, 'FullDPS') ? ` · 합산 Full DPS ${fmtCompact(pobNum(precisePlayer, 'FullDPS'))}` : ''}
                </span>
                <span className="num">
                  {pobNum(precisePlayer, 'ManaCost') !== null
                    ? `마나 ${fmtInt(pobNum(precisePlayer, 'ManaCost'))}/회`
                    : 'PoB2 정밀 반영'}
                </span>
              </>
            ) : preciseAvailable ? (
              <span>PoB2 정밀 계산 중 · 완료되면 주력 유효 DPS와 자원 소모가 바로 반영됩니다.</span>
            ) : (
              <span>1.0 웹 모드에서는 전체 DPS·자원 소모를 계산하지 않습니다(1.0 데스크톱 PoB2 필요). 표의 값은 현재 링크 검증률, 무보조 기본률 또는 무기 물리 DPS 중 가능한 범위만 표시합니다.</span>
            )}
          </div>
        </section>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 11, height: '100%' }}>
          {completeDpsAvailable && <section className="panel" aria-label="링크 수 확장당 DPS 시뮬레이션 표">
            <div className="panel-header" style={{ padding: '10px 16px' }}>
              <h2 className="panel-title">링크별 DPS 변화</h2>
              <span className="panel-hint">간이 추정 · 2L → 6L 세공사의 오브 효율</span>
            </div>
            <div className="table-x-scroll">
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
                    const deltaSign = step.gainFromPrevPct >= 0 ? '+' : '';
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
                          <span className={isCurrent ? 'cell-strong' : ''}>{step.orbNameKo}</span>
                        </td>
                        <td style={{ fontSize: 12.5, padding: '7px 14px' }}>{step.addedSupportNameKo}</td>
                        <td className="right num cell-strong nowrap" style={{ padding: '7px 14px' }}>{step.dps.toLocaleString()}</td>
                        <td
                          className="right num nowrap"
                          style={{
                            padding: '7px 14px',
                            color:
                              step.gainFromPrevPct > 0
                                ? 'var(--jade)'
                                : step.gainFromPrevPct < 0
                                  ? '#f39595'
                                  : 'var(--text-muted)',
                            fontWeight: 600,
                          }}
                        >
                          {step.links === 2 ? '기준' : `${deltaSign}${step.gainFromPrevPct.toFixed(1)}%`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>}

          {completeDpsAvailable && !canLink && <section className="panel" aria-label="최적 보조 젬 추천">
            <div className="panel-header" style={{ padding: '9px 16px' }}>
              <h2 className="panel-title">추천 보조 젬 TOP 3</h2>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                {store.pobPrecise.view.available && <span className="panel-hint">간이 추정</span>}
                {optimalLinks && optimalLinks.steps[activeSetup.linkSockets - 2]?.supports.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 24, fontSize: 11.5 }}
                    title={`${bundle.gems.supportGems.length}개 보조 젬 기준 최적 ${activeSetup.linkSockets}L 조합 (${optimalLinks.steps[activeSetup.linkSockets - 2].dps.toLocaleString()} DPS)`}
                    onClick={() => {
                      const best = optimalLinks.steps[activeSetup.linkSockets - 2];
                      if (!best) return;
                      const next = best.supports.map((g) => g.id);
                      while (next.length < 5) next.push('');
                      store.updatePob2SkillSetup(activeSetup.id, {
                        supportIds: next,
                        disabledSupportIndices: [],
                        supportLevels: undefined,
                        supportQualities: undefined,
                        supportCorruptLevels: undefined,
                      });
                    }}
                  >
                    <Sparkles size={11} />
                    최적 {activeSetup.linkSockets}L 적용 ({optimalLinks.steps[activeSetup.linkSockets - 2].dps.toLocaleString()})
                  </button>
                )}
              </div>
            </div>
            <div className="panel-body" style={{ padding: '5px 16px 8px' }}>
              <div className="flat-list">
                {report.topNextSupports.slice(0, 3).map((rec) => (
                  <div key={rec.gem.id} className="flat-list-row" style={{ padding: '6px 0' }}>
                    <div>
                      <span className="cell-strong" style={{ fontSize: 13 }}>{rec.gem.nameKo}</span>
                      <span className="num" style={{ fontSize: 12, color: 'var(--jade)', marginLeft: 8, fontWeight: 600 }}>
                        {rec.gainPct >= 0 ? '+' : ''}{rec.gainPct.toFixed(1)}% DPS ({rec.projectedDps.toLocaleString()})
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
                        const targetIdx = emptyIdx >= 0 ? emptyIdx : maxSlot;
                        next[targetIdx] = rec.gem.id;
                        store.updatePob2SkillSetup(activeSetup.id, {
                          supportIds: next,
                          ...resetSupportMetaForSwap(activeSetup, targetIdx, next.length),
                        });
                      }}
                    >
                      장착
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </section>}

          <section className="panel stretch-panel" style={{ flex: 1 }} aria-label="정신력 오라 설정">
            <div className="panel-header" style={{ padding: '9px 16px' }}>
              <h2 className="panel-title">정신력 오라 빠른 전환</h2>
              <span className="panel-hint num">
                {(() => {
                  const p = store.pobPrecise.view.outputs?.player;
                  if (p) {
                    const total = pobNum(p, 'Spirit') ?? 0;
                    const free = pobNum(p, 'SpiritUnreserved') ?? 0;
                    return `PoB2 정밀 · 점유 ${fmtInt(Math.max(0, total - free))} / ${fmtInt(total)}`;
                  }
                  if (!completeDpsAvailable) return '점유 · 정신력 검증 범위 외';
                  return `${store.pobPrecise.view.available ? '간이 추정 · ' : ''}점유 ${report.reservedSpirit} / ${report.totalSpirit}`;
                })()}
              </span>
            </div>
            <div className="panel-body panel-grow" style={{ padding: '6px 16px', display: 'flex', alignItems: 'center' }}>
              {(() => {
                const spiritSkills = pob.skills.filter((s) => {
                  const act = bundle.gems.activeSkills.find((g) => g.id === s.activeSkillId);
                  return Boolean(act && act.spiritCost > 0);
                });
                if (spiritSkills.length === 0) {
                  return (
                    <div className="empty-state-box" style={{ width: '100%' }}>
                      <strong>정신력 오라 · 버프 스킬이 아직 없습니다</strong>
                      <span>위 [정신력 버프 추가] 또는 [스킬 그룹 추가] 버튼으로 오라·전령 스킬을 추가해 빠르게 켜고 끌 수 있습니다.</span>
                    </div>
                  );
                }
                return (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 135px), 1fr))', gap: 10, width: '100%' }}>
                    {spiritSkills.map((s) => {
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
                );
              })()}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
