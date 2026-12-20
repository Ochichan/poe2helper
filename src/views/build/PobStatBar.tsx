import { selectedFullDps } from '../../engine/pobIntegrity';
import { calculationEvidence, currentResults } from '../../engine/calculationEvidence';
import { AlertTriangle, Cpu, RefreshCw } from 'lucide-react';
import type { AppStore } from '../../store/useAppStore';
import { resolveCalculationTrustTier } from '../../store/usePobPrecise';
import type { Pob2CalcReport } from '../../types/pob2';
import type { PobOutputMap, PobOutputs } from '../../types/pobPrecise';
import { POB2_TREE_VERSION } from '../../engine/pob2XmlCodec';
import { fmtCompact, fmtInt, fmtPct, headlineDps, offenceOutput, pobNum } from './pobFormat';

interface Props {
  store: AppStore;
  report: Pob2CalcReport | null;
  /** Forces the built-in estimate (e.g. when the Calcs tab switches to estimate mode). */
  forceEstimate?: boolean;
  /** Opens the breakdown of one stat. Absent while the Calcs data is not available. */
  onInspect?: (stat: string, labelKo: string, actor?: 'player' | 'minion') => void;
  onShowNotCounted?: () => void;
}

interface Cell {
  key: string;
  labelKo: string;
  value: string;
  tone?: 'gold' | 'jade' | 'crimson' | 'fire' | 'cold' | 'lightning' | 'chaos';
  hint?: string;
  stat?: string;
  actor?: 'player' | 'minion';
}

function resistCell(
  p: PobOutputMap,
  stat: string,
  labelKo: string,
  tone: Cell['tone'],
): Cell {
  const value = pobNum(p, stat);
  const over = pobNum(p, `${stat}OverCap`);
  return {
    key: stat,
    labelKo,
    value: fmtPct(value),
    tone: value !== null && value < 0 ? 'crimson' : tone,
    hint: over && over > 0 ? `한도 초과 +${fmtInt(over)}%` : undefined,
    stat,
  };
}

function preciseGroups(outputs: PobOutputs): Array<{ titleKo: string; cells: Cell[] }> {
  const p = outputs.player;
  const minion = outputs.mainSkill?.isMinion ? outputs.minion : null;
  const off = offenceOutput(outputs) ?? p;
  const offActor: 'player' | 'minion' = minion ? 'minion' : 'player';
  const dps = selectedFullDps(outputs) === 0
    ? { value: 0, stat: 'FullDPS', labelKo: 'Full DPS' }
    : headlineDps(p, minion);
  const dpsStat = dps.stat ?? (minion ? (pobNum(minion, 'CombinedDPS') ? 'CombinedDPS' : 'TotalDPS') : undefined);
  const dpsActor: 'player' | 'minion' = dps.stat === 'FullDPS' ? 'player' : offActor;
  const fullDps = pobNum(p, 'FullDPS');
  const combinedDps = pobNum(off, 'CombinedDPS');
  const dpsHint = fullDps && fullDps > 0 && combinedDps && combinedDps > 0
    ? `주 스킬 DPS: ${fmtCompact(combinedDps)}`
    : undefined;
  const speed = pobNum(off, 'Speed');
  const eleCandidates = (['FireMaximumHitTaken', 'ColdMaximumHitTaken', 'LightningMaximumHitTaken'] as const)
    .map((stat) => ({ stat, value: pobNum(p, stat) }))
    .filter((entry): entry is { stat: 'FireMaximumHitTaken' | 'ColdMaximumHitTaken' | 'LightningMaximumHitTaken'; value: number } => entry.value !== null);
  const minEle = eleCandidates.length > 0 ? eleCandidates.reduce((best, cur) => (cur.value < best.value ? cur : best)) : null;
  const spirit = pobNum(p, 'Spirit');
  const spiritFree = pobNum(p, 'SpiritUnreserved');
  return [
    {
      titleKo: '공격',
      cells: [
        { key: 'dps', labelKo: dps.labelKo, value: fmtCompact(dps.value), tone: 'gold', hint: dpsHint, stat: dpsStat, actor: dpsActor },
        { key: 'avg', labelKo: '평균 피해', value: fmtCompact(pobNum(off, 'AverageDamage')), stat: 'AverageDamage', actor: offActor },
        { key: 'crit', labelKo: '치명타', value: fmtPct(pobNum(off, 'CritChance'), 1), stat: 'CritChance', actor: offActor },
        { key: 'speed', labelKo: '초당 사용', value: speed === null ? '—' : speed.toLocaleString('ko-KR', { maximumFractionDigits: 2 }), stat: 'Speed', actor: offActor },
      ],
    },
    {
      titleKo: '자원',
      cells: [
        { key: 'life', labelKo: '생명력', value: fmtInt(pobNum(p, 'Life')), tone: 'crimson', stat: 'Life' },
        { key: 'es', labelKo: '에너지 보호막', value: fmtInt(pobNum(p, 'EnergyShield')), tone: 'cold', stat: 'EnergyShield' },
        { key: 'mana', labelKo: '마나', value: fmtInt(pobNum(p, 'Mana')), stat: 'Mana' },
        {
          key: 'spirit',
          labelKo: '정신력',
          value: spirit === null ? '—' : `${fmtInt(spiritFree ?? spirit)} / ${fmtInt(spirit)}`,
          hint: '남은 정신력 / 전체',
          stat: 'Spirit',
        },
      ],
    },
    {
      titleKo: '저항',
      cells: [
        resistCell(p, 'FireResist', '화염', 'fire'),
        resistCell(p, 'ColdResist', '냉기', 'cold'),
        resistCell(p, 'LightningResist', '번개', 'lightning'),
        resistCell(p, 'ChaosResist', '카오스', 'chaos'),
      ],
    },
    {
      titleKo: '방어',
      cells: [
        { key: 'armour', labelKo: '방어도', value: fmtInt(pobNum(p, 'Armour')), stat: 'Armour' },
        { key: 'evasion', labelKo: '회피', value: fmtInt(pobNum(p, 'Evasion')), hint: `회피 확률 ${fmtPct(pobNum(p, 'EvadeChance'))}`, stat: 'Evasion' },
        { key: 'block', labelKo: '막기', value: fmtPct(pobNum(p, 'EffectiveBlockChance') ?? pobNum(p, 'BlockChance')), stat: 'BlockChance' },
        { key: 'deflect', labelKo: '굴절', value: fmtPct(pobNum(p, 'DeflectChance')), stat: 'DeflectChance' },
      ],
    },
    {
      titleKo: '생존',
      cells: [
        { key: 'ehp', labelKo: '유효 생명력', value: fmtCompact(pobNum(p, 'TotalEHP')), tone: 'jade', stat: 'TotalEHP' },
        { key: 'physmax', labelKo: '물리 최대 피격', value: fmtCompact(pobNum(p, 'PhysicalMaximumHitTaken')), stat: 'PhysicalMaximumHitTaken' },
        {
          key: 'elemax',
          labelKo: '원소 최대 피격',
          value: minEle ? fmtCompact(minEle.value) : '—',
          hint: '세 원소 중 가장 낮은 값',
          stat: minEle?.stat ?? 'FireMaximumHitTaken',
        },
        { key: 'chaosmax', labelKo: '카오스 최대 피격', value: fmtCompact(pobNum(p, 'ChaosMaximumHitTaken')), stat: 'ChaosMaximumHitTaken' },
      ],
    },
  ];
}

function estimateGroups(r: Pob2CalcReport, isSimple: boolean, pobAvailable: boolean, pobPending: boolean): Array<{ titleKo: string; cells: Cell[] }> {
  const incomplete = !r.calculation.completeDpsAvailable;
  const hasVerifiedPhysRate = Boolean(
    r.calculation.verifiedWeaponPhysicalRate &&
      r.calculation.primaryPhysicalDpsWithSupports !== null &&
      r.calculation.weaponAttacksPerSecond !== null,
  );
  const groups: Array<{ titleKo: string; cells: Cell[] }> = [
    {
      titleKo: incomplete && !isSimple ? '1.0 검증 공격 범위' : '공격',
      cells: [
        {
          key: 'dps',
          labelKo: isSimple ? '전체 초당 피해' : '전체 DPS',
          value: incomplete
            ? (!pobAvailable ? '데스크톱 앱 필요' : pobPending ? (isSimple ? '계산 중…' : 'PoB2 정밀 계산 중') : isSimple ? '정밀 계산 대기' : '검증 불가')
            : fmtCompact(r.effectiveDps),
          tone: 'gold',
        },
        {
          key: 'avg',
          labelKo: incomplete ? '주무기 기본 적중' : '평균 피해',
          value: incomplete ? fmtCompact(r.calculation.primaryWeaponBaseHit) : fmtCompact(r.avgHit),
        },
        {
          key: 'crit',
          labelKo: incomplete ? '기본 적중 계수' : '치명타',
          value: incomplete ? fmtPct(r.calculation.verifiedBaseMultiplierPct) : fmtPct(r.effectiveCritChancePct, 1),
        },
        {
          key: 'speed',
          labelKo: incomplete ? (hasVerifiedPhysRate ? '무기 물리 DPS' : '무기 공격 속도') : '초당 사용',
          value: incomplete
            ? hasVerifiedPhysRate
              ? `${fmtCompact(r.calculation.primaryPhysicalDpsWithSupports)} DPS @ ${r.calculation.weaponAttacksPerSecond}/s`
              : isSimple
                ? '—'
                : '검증 범위 외'
            : r.actionsPerSec.toLocaleString('ko-KR', { maximumFractionDigits: 2 }),
        },
      ],
    },
    {
      titleKo: '자원',
      cells: [
        { key: 'life', labelKo: '생명력', value: incomplete ? '—' : fmtInt(r.totalLife), tone: incomplete ? undefined : 'crimson' },
        { key: 'es', labelKo: '에너지 보호막', value: incomplete ? '—' : fmtInt(r.totalEs), tone: incomplete ? undefined : 'cold' },
        { key: 'spirit', labelKo: '정신력', value: incomplete ? '—' : `${fmtInt(r.freeSpirit)} / ${fmtInt(r.totalSpirit)}`, hint: '남은 정신력 / 전체' },
      ],
    },
    {
      titleKo: '저항',
      cells: [
        { key: 'ele', labelKo: '원소', value: incomplete ? '—' : fmtPct(r.eleResPct), tone: incomplete ? undefined : (r.eleResPct < 0 ? 'crimson' : 'lightning'), hint: incomplete ? '1.0 검증 범위 외' : `한도 ${r.maxEleResPct}%` },
        { key: 'chaos', labelKo: '카오스', value: incomplete ? '—' : fmtPct(r.chaosResPct), tone: incomplete ? undefined : (r.chaosResPct < 0 ? 'crimson' : 'chaos') },
      ],
    },
    {
      titleKo: '방어',
      cells: [
        { key: 'armour', labelKo: '방어도', value: incomplete ? '—' : fmtInt(r.totalArmour) },
        { key: 'evasion', labelKo: '회피', value: incomplete ? '—' : fmtInt(r.totalEvasion) },
        { key: 'deflect', labelKo: '굴절', value: incomplete ? '—' : fmtPct(r.effectiveDeflectPct) },
      ],
    },
    {
      titleKo: '생존',
      cells: [
        { key: 'ehp', labelKo: '생존력', value: incomplete ? '—' : fmtCompact(r.overallEhp), tone: incomplete ? undefined : 'jade' },
        { key: 'physmax', labelKo: '물리 최대 피격', value: incomplete ? '—' : fmtCompact(r.physMaxHit) },
        { key: 'elemax', labelKo: '원소 최대 피격', value: incomplete ? '—' : fmtCompact(r.eleMaxHit) },
      ],
    },
  ];
  return groups;
}

export function PobStatBar({ store, report, forceEstimate = false, onInspect, onShowNotCounted }: Props) {
  const { view, refresh } = store.pobPrecise;
  const isSimple = store.displayPrefs?.uiMode === 'simple';
  const precise = forceEstimate ? null : currentResults(view);
  const pobPending = Boolean(view.available && !forceEstimate && !precise && view.state !== 'error');
  const facts = precise ? calculationEvidence(store.pob2State, store.pob2Bundle?.tree, view) : null;
  const groups = precise ? preciseGroups(precise) : report ? estimateGroups(report, isSimple, view.available, pobPending) : [];
  if (groups.length === 0) return null;
  if (!report) return null;

  const notCounted = precise?.notCounted.length ?? 0;
  // The load step and the calculation report some warnings twice. Each one counts once.
  const warnings = precise ? new Set([...precise.warnings, ...view.loadWarnings]).size : 0;
  const incomplete = !report.calculation.completeDpsAvailable;
  const trustTier = resolveCalculationTrustTier({
    completeDpsAvailable: !incomplete,
    hasPreciseOutputs: Boolean(precise),
  });
  const treeLabel = (store.pob2State.treeVersion ?? store.pob2Bundle?.tree.version ?? view.calculationTreeVersion ?? POB2_TREE_VERSION).replaceAll('_', '.');
  const runtimeLabelKo =
    view.runtime === 'web_wasm'
      ? '웹 WASM'
      : view.runtime === 'server_pob2'
        ? '서버 PoB2'
        : view.runtime === 'tauri_luajit'
          ? '데스크톱'
          : '';
  const fullDps = pobNum(precise?.player, 'FullDPS');
  const busy = view.state === 'calculating';

  return (
    <section
      className={`pob-statbar ${precise && view.stale ? 'is-stale' : ''}`}
      aria-label="빌드 핵심 수치"
      data-trust-tier={trustTier}
    >
      <header className="pob-statbar-head">
        {precise ? (
          <span
            className="pob-engine-chip is-precise"
            title={
              trustTier === 'pob2_native'
                ? `Path of Building 2 ${view.pobCommit ? view.pobCommit.slice(0, 7) : ''} 네이티브 1.0 계산입니다. (TS 교차 검증 없음)`
                : `Path of Building 2 ${view.pobCommit ? view.pobCommit.slice(0, 7) : ''} 엔진으로 계산한 값입니다.`
            }
          >
            <span className={`pob-engine-dot ${busy ? 'is-busy' : ''}`} />
            {trustTier === 'pob2_native' ? 'PoB2 1.0 정밀 계산' : 'PoB2 정밀 계산'}
            {!isSimple && (
              <span className="pob-engine-meta num">{runtimeLabelKo ? `${runtimeLabelKo} · ` : ''}{treeLabel} 트리{view.calcMs !== null ? ` · ${view.calcMs}ms` : ''}</span>
            )}
          </span>
        ) : incomplete ? (
          <span className="pob-engine-chip" title="1.0.0.1 클라이언트 기준 계산 범위입니다.">
            <Cpu size={12} />
            {isSimple ? (busy || view.stale ? '상세 수치 계산 중…' : '빌드 요약 수치') : '1.0 부분 검증'}
            {!isSimple && (
              <span className="pob-engine-meta">{forceEstimate ? '간이 추정 선택' : view.state === 'error' ? '정밀 계산 재시도 필요' : busy || view.stale || pobPending ? (isSimple ? '계산 중…' : 'PoB2 정밀 계산 중') : '전체 DPS 검증 불가'}</span>
            )}
          </span>
        ) : forceEstimate ? (
          <span className="pob-engine-chip" title="간이 추정 모드가 선택되어 앱 내장 계산기 값을 보여 줍니다.">
            <Cpu size={12} />
            간이 추정
            {!isSimple && <span className="pob-engine-meta">앱 내장 계산기</span>}
          </span>
        ) : view.available ? (
          <span className="pob-engine-chip" role="status">
            <span className={`pob-engine-dot ${view.state === 'error' && !isSimple ? 'is-error' : 'is-busy'}`} />
            {view.state === 'error'
              ? isSimple
                ? '기본 계산 표시 중'
                : 'PoB2 엔진 오류 · 간이 추정 표시 중'
              : isSimple
                ? '상세 수치 계산 중…'
                : 'PoB2 엔진 준비 중 · 간이 추정 표시 중'}
          </span>
        ) : (
          <span className="pob-engine-chip" title="앱 내장 계산기 값을 보여 줍니다.">
            <Cpu size={12} />
            {isSimple ? '기본 수치 계산' : '간이 추정'}
            {!isSimple && <span className="pob-engine-meta">정밀 계산은 데스크톱 앱</span>}
          </span>
        )}

        <div className="pob-statbar-flags">
          {precise && fullDps !== null && fullDps > 0 && (
            <span className="meta-chip gold num" title="Full DPS 포함 체크된 스킬 그룹의 합산 초당 피해량">
              {isSimple ? '합산 초당 피해' : '합산 Full DPS'} {fmtCompact(fullDps)}
            </span>
          )}
          {!isSimple && trustTier === 'scoped_only' && (
            <span className="meta-chip" title={report.calculation.limitations.join(' · ')}>
              제한 {report.calculation.limitations.length}건
            </span>
          )}
          {!isSimple && notCounted > 0 && (
            <button type="button" className="pob-flag-btn is-amber" onClick={onShowNotCounted}>
              <AlertTriangle size={12} />
              계산 제외 {notCounted}줄
            </button>
          )}
          {!isSimple && warnings > 0 && (
            <button type="button" className="pob-flag-btn" onClick={onShowNotCounted}>
              경고 {warnings}건
            </button>
          )}
          {view.state === 'error' && (
            <button type="button" className={`pob-flag-btn ${isSimple ? '' : 'is-crimson'}`} onClick={refresh} title={view.error ?? undefined}>
              <RefreshCw size={12} />
              다시 계산
            </button>
          )}
        </div>
      </header>

      {facts && !isSimple && <details className="panel-hint" style={{padding:'4px 12px'}}>
        <summary>계산 조건 · 유효 DPS · 세트 {facts.weaponSet} · {facts.skill ?? '스킬 미선택'}</summary>
        게임 {facts.gameVersion} · PoB2 {facts.engineCommit?.slice(0, 8) ?? '버전 확인 중'} · 빌드 {facts.revision}
        <br />스킬 단계 {facts.part ?? '기본'} · 스탯 세트 {facts.statSet ?? '기본'} · 적 레벨 {facts.enemyLevel} · 보스 {String(facts.boss ?? '기본')}
        <br />활성 조건 {facts.conditions.join(', ') || '기본'} · 경고 {facts.warningCount}건 · 미반영 {facts.ignoredLines}줄
        <br />합산 그룹 {facts.includedGroups.map(g => (g.skill ?? g.index) + ' × ' + g.count).join(', ') || '없음'}
        <br />요약 수치는 적 방어를 반영합니다. 계산표에서 선택한 버프 모드는 해당 표에만 적용됩니다.
      </details>}
      <div className="pob-statbar-grid">
        {groups.map((group) => (
          <div key={group.titleKo} className="pob-stat-group">
            <div className="pob-stat-group-title">{group.titleKo}</div>
            <div className="pob-stat-cells" role="group" aria-label={group.titleKo}>
              {group.cells.map((cell) => {
                const clickable = Boolean(precise && onInspect && cell.stat);
                const body = (
                  <>
                    <span className="stat-name">{isSimple && cell.labelKo === 'DPS' ? '초당 피해' : isSimple && cell.labelKo === 'Full DPS' ? '합산 초당 피해' : cell.labelKo}</span>
                    <span className={`stat-value num ${cell.tone ? `tone-${cell.tone}` : ''}`}>{cell.value}</span>
                  </>
                );
                return clickable ? (
                  <button
                    key={cell.key}
                    type="button"
                    className="pob-stat-cell is-clickable"
                    title={cell.hint ? `${cell.hint} · 눌러서 계산 내역 보기` : '눌러서 계산 내역 보기'}
                    onClick={() => onInspect?.(cell.stat as string, cell.labelKo, cell.actor)}
                  >
                    {body}
                  </button>
                ) : (
                  <div key={cell.key} className="pob-stat-cell" title={cell.hint}>
                    {body}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
