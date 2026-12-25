import { formatSpellIntrinsicHit, spellIntrinsicForReport } from '../engine/spellIntrinsics';
import { scopedDpsLabel } from './build/CalculationCoverageNotice';
import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react';
import {
  calculatePob2Breakdown,
  groupCalcSources,
  type CalcSourceEntry,
  type DamageTypeId,
  type ElementResId,
  type ResistanceBreakdown,
  type StatPoolBreakdown,
} from '../engine/buildCalcBreakdown';
import { displayedEquipmentDefences } from '../engine/displayedEquipmentDefences';
import type { AppStore } from '../store/useAppStore';
import { DisplayedEquipmentDefencesPanel } from './build/DisplayedEquipmentDefencesPanel';

interface PanelProps {
  store: AppStore;
}

type CalcsSectionFilter = 'all' | 'maxhit' | 'defense' | 'resists' | 'offense';

const SECTION_FILTERS: Array<{ id: CalcsSectionFilter; labelKo: string }> = [
  { id: 'all', labelKo: '전체' },
  { id: 'maxhit', labelKo: '최대 피격 · EHP' },
  { id: 'defense', labelKo: '생명력 · 방어' },
  { id: 'resists', labelKo: '저항' },
  { id: 'offense', labelKo: '공격 · 자원' },
];

const DAMAGE_ORDER: readonly DamageTypeId[] = ['physical', 'fire', 'cold', 'lightning', 'chaos'];

const ELE_LABEL_KO: Record<ElementResId, string> = {
  fire: '화염',
  cold: '냉기',
  lightning: '번개',
};

const HINT_STYLE = { margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.55 } as const;
const DETAIL_BG = 'rgba(255, 255, 255, 0.025)';

function fmtInt(value: number): string {
  return Math.round(value).toLocaleString('ko-KR');
}

function fmtNum(value: number, maxDigits = 1): string {
  return value.toLocaleString('ko-KR', { maximumFractionDigits: maxDigits });
}

function fmtSigned(value: number, unit = '', maxDigits = 1): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${fmtNum(value, maxDigits)}${unit}`;
}

function fmtMult(value: number): string {
  return `×${value.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(value: number, digits = 1): string {
  return `${value.toLocaleString('ko-KR', { maximumFractionDigits: digits })}%`;
}

function SourceGroupColumn({
  titleKo,
  entries,
  mode = 'sum',
  unit = '',
  emptyKo = '해당 항목 없음',
}: {
  titleKo: string;
  entries: readonly CalcSourceEntry[];
  mode?: 'sum' | 'product';
  unit?: string;
  emptyKo?: string;
}) {
  const groups = useMemo(() => groupCalcSources(entries, mode), [entries, mode]);

  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--gold-bright)', marginBottom: 6 }}>{titleKo}</div>
      {groups.length === 0 ? (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>{emptyKo}</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {groups.map((group) => (
            <div key={group.category} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                  {group.labelKo}
                  {group.count > 1 && (
                    <span className="num" style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                      {' '}
                      ({group.count})
                    </span>
                  )}
                </span>
                <span className="num" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                  {mode === 'product' ? fmtMult(group.total) : fmtSigned(group.total, unit)}
                </span>
              </div>
              <ul
                style={{
                  listStyle: 'none',
                  margin: 0,
                  padding: '0 0 0 10px',
                  borderLeft: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                {group.entries.map((entry, idx) => (
                  <li
                    key={`${group.category}-${idx}-${entry.detailKo}`}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'baseline',
                      gap: 10,
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{entry.detailKo}</span>
                    <span className="num nowrap" style={{ color: 'var(--text-muted)' }}>
                      {mode === 'product' ? fmtMult(entry.value) : fmtSigned(entry.value, unit)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PoolBreakdownRows({
  pools,
  expanded,
  onToggle,
}: {
  pools: StatPoolBreakdown[];
  expanded: Record<string, boolean>;
  onToggle: (key: string) => void;
}) {
  return (
    <>
      {pools.map((pool) => {
        const open = Boolean(expanded[pool.key]);
        const hasMore = pool.moreSources.length > 0 || pool.moreMult !== 1;
        const hasPost = pool.postAdd !== 0 || pool.postAddEntries.length > 0;
        const specialText = pool.overrideNoteKo
          ? `${fmtInt(pool.overrideValue ?? pool.final)} 고정`
          : pool.postAdd !== 0
            ? fmtSigned(pool.postAdd)
            : '-';

        const formulaParts = [`${fmtNum(pool.flatTotal)} × (1 + ${fmtNum(pool.incPctTotal)}%)`];
        if (pool.moreMult !== 1) formulaParts.push(`× ${fmtNum(pool.moreMult, 2)}`);
        let formulaLine = `${formulaParts.join(' ')} = ${fmtInt(pool.computed)}`;
        if (pool.postAdd !== 0) {
          formulaLine += ` ${pool.postAdd > 0 ? '+' : '-'} ${fmtInt(Math.abs(pool.postAdd))} = ${fmtInt(pool.final)}`;
        }
        if (pool.overrideNoteKo) {
          formulaLine += ` → ${pool.overrideNoteKo}`;
        }

        return (
          <Fragment key={pool.key}>
            <tr>
              <th scope="row" style={{ fontWeight: 600, color: 'var(--text-primary)', padding: '8px 14px' }}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => onToggle(pool.key)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    color: 'inherit',
                    fontSize: 13.5,
                    fontWeight: 600,
                    textAlign: 'left',
                  }}
                >
                  {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {pool.labelKo}
                </button>
              </th>
              <td className="right num" style={{ padding: '8px 14px' }}>
                {fmtNum(pool.flatTotal)}
              </td>
              <td className="right num" style={{ padding: '8px 14px' }}>
                {fmtSigned(pool.incPctTotal, '%')}
              </td>
              <td className="right num" style={{ padding: '8px 14px', color: pool.moreMult !== 1 ? 'var(--gold-bright)' : 'var(--text-muted)' }}>
                {fmtMult(pool.moreMult)}
              </td>
              <td
                className="right num nowrap"
                style={{
                  padding: '8px 14px',
                  color: pool.overrideNoteKo
                    ? 'var(--gold-bright)'
                    : pool.postAdd !== 0
                      ? 'var(--jade)'
                      : 'var(--text-muted)',
                }}
              >
                {specialText}
              </td>
              <td className="right num nowrap cell-strong" style={{ padding: '8px 14px' }}>
                {fmtInt(pool.final)}
              </td>
            </tr>
            {open && (
              <tr>
                <td colSpan={6} style={{ background: DETAIL_BG, padding: '12px 16px' }}>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                      gap: 14,
                    }}
                  >
                    <SourceGroupColumn titleKo="기본 · 고정 출처" entries={pool.flatSources} />
                    <SourceGroupColumn titleKo="증가 (%) 출처" entries={pool.incSources} unit="%" />
                    {(hasMore || hasPost) && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {hasMore && <SourceGroupColumn titleKo="배수 (증폭) 출처" entries={pool.moreSources} mode="product" />}
                        {hasPost && <SourceGroupColumn titleKo="후처리 추가" entries={pool.postAddEntries} />}
                      </div>
                    )}
                  </div>
                  <p className="num" style={{ ...HINT_STYLE, marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                    계산식: {formulaLine}
                  </p>
                </td>
              </tr>
            )}
          </Fragment>
        );
      })}
    </>
  );
}

function ResistBreakdownRows({
  items,
  expanded,
  onToggle,
}: {
  items: ResistanceBreakdown[];
  expanded: Record<string, boolean>;
  onToggle: (key: string) => void;
}) {
  return (
    <>
      {items.map((res) => {
        const key = `res:${res.id}`;
        const open = Boolean(expanded[key]);
        const overcapLabel = res.immune
          ? '면역'
          : res.overcapPct === null
            ? '-'
            : res.overcapPct > 0
              ? `+${res.overcapPct}% 초과`
              : res.overcapPct === 0
                ? '상한 일치'
                : `${res.overcapPct}% 부족`;
        const overcapColor = res.immune
          ? 'var(--jade)'
          : (res.overcapPct ?? 0) >= 0
            ? 'var(--jade)'
            : 'var(--crimson)';
        const rawDisplay =
          res.multiplier !== 1
            ? `${fmtNum(res.additivePct)}% × ${res.multiplier} = ${res.rawPct}%`
            : `${res.rawPct}%`;

        return (
          <Fragment key={res.id}>
            <tr>
              <th scope="row" style={{ fontWeight: 600, color: 'var(--text-primary)', padding: '8px 14px' }}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => onToggle(key)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    color: 'inherit',
                    fontSize: 13.5,
                    fontWeight: 600,
                    textAlign: 'left',
                  }}
                >
                  {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {res.labelKo}
                </button>
              </th>
              <td className="right num nowrap" style={{ padding: '8px 14px' }}>
                {rawDisplay}
              </td>
              <td className="right num nowrap" style={{ padding: '8px 14px' }}>
                {res.immune ? '100%' : `${res.capPct}%`}
              </td>
              <td className="right num nowrap" style={{ padding: '8px 14px', color: overcapColor }}>
                {overcapLabel}
              </td>
              <td className="right num nowrap cell-strong" style={{ padding: '8px 14px', color: res.immune ? 'var(--jade)' : undefined }}>
                {res.immune ? '면역 (100%)' : `${res.effectivePct}%`}
              </td>
            </tr>
            {open && (
              <tr>
                <td colSpan={5} style={{ background: DETAIL_BG, padding: '12px 16px' }}>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
                      gap: 14,
                    }}
                  >
                    <SourceGroupColumn titleKo="저항 합산 출처" entries={res.sources} unit="%" />
                    <SourceGroupColumn
                      titleKo={`최대 저항 상한 보너스 (기본 75% → ${res.capPct}%)`}
                      entries={res.maxResSources}
                      unit="%"
                      emptyKo="기본 상한 75% (추가 최대 저항 없음)"
                    />
                  </div>
                  <p className="num" style={{ ...HINT_STYLE, marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                    {res.immune
                      ? `특수 규칙: ${res.immuneNoteKo ?? '카오스 피해 면역'}`
                      : `합계 ${rawDisplay} → 범위 [-60%, ${res.capPct}%] 적용 = ${res.effectivePct}%${res.multiplierNoteKo ? ` (${res.multiplierNoteKo})` : ''}`}
                  </p>
                </td>
              </tr>
            )}
          </Fragment>
        );
      })}
    </>
  );
}

export function BuildCalcsPanel({ store }: PanelProps) {
  const bundle = store.pob2Bundle;
  const pob = store.pob2State;
  const report = store.pob2Report;
  const completeDpsAvailable = report?.calculation.completeDpsAvailable ?? true;
  const scopedDps = report?.calculation.scopedDps;
  const spell = spellIntrinsicForReport(report);
  const scopedOffenseAvailable = !completeDpsAvailable && (scopedDps?.value != null || spell !== null);

  const [section, setSection] = useState<CalcsSectionFilter>('all');
  const isSectionAvailable = (id: CalcsSectionFilter) =>
    completeDpsAvailable || id === 'all' || id === 'defense' || (scopedOffenseAvailable && id === 'offense');
  const effectiveSection: CalcsSectionFilter = isSectionAvailable(section) ? section : 'all';
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const breakdown = useMemo(
    () => (bundle ? calculatePob2Breakdown(bundle.tree, bundle.gems, bundle.socketables, pob) : null),
    [bundle, pob],
  );
  const displayedDefences = useMemo(() => displayedEquipmentDefences(pob), [pob]);

  if (!breakdown) return null;

  const toggleRow = (key: string) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  const setKeys = (keys: string[], value: boolean) =>
    setExpanded((prev) => ({ ...prev, ...Object.fromEntries(keys.map((k) => [k, value])) }));

  const defensePools = [
    breakdown.pools.life,
    breakdown.pools.es,
    breakdown.pools.runicWard,
    breakdown.pools.armour,
    breakdown.pools.evasion,
  ];
  const defenseKeys = defensePools.map((p) => p.key);
  const allDefenseOpen = defenseKeys.every((k) => expanded[k]);

  const resistItems = [
    breakdown.resistances.fire,
    breakdown.resistances.cold,
    breakdown.resistances.lightning,
    breakdown.resistances.chaos,
  ];
  const resistKeys = resistItems.map((r) => `res:${r.id}`);
  const allResistsOpen = resistKeys.every((k) => expanded[k]);

  const resourcePools = [
    breakdown.spirit.pool,
    breakdown.attributes.str,
    breakdown.attributes.dex,
    breakdown.attributes.int,
  ];

  const showMaxHit = completeDpsAvailable && (effectiveSection === 'all' || effectiveSection === 'maxhit');
  const showDefense = completeDpsAvailable && (effectiveSection === 'all' || effectiveSection === 'defense');
  const showDisplayedDefense = !completeDpsAvailable && (effectiveSection === 'all' || effectiveSection === 'defense');
  const showResists = completeDpsAvailable && (effectiveSection === 'all' || effectiveSection === 'resists');
  const showOffense = completeDpsAvailable && (effectiveSection === 'all' || effectiveSection === 'offense');

  const { assumptions, ehp, maxHits, deflect, block, resistances, spirit, offense } = breakdown;
  const gradeTag = ehp.survivalGrade === '안정' ? 'tag-jade' : ehp.survivalGrade === '주의' ? 'tag-gold' : 'tag-crimson';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="panel panel-body" aria-label="계산 전제와 섹션 선택" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented" role="group" aria-label="계산 섹션 필터" style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
            {SECTION_FILTERS.map((f) => {
              const available = isSectionAvailable(f.id);
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`segmented-btn ${effectiveSection === f.id ? 'active' : ''}`}
                  aria-pressed={effectiveSection === f.id}
                  style={{ padding: '4px 10px', fontSize: 12.5 }}
                  onClick={() => setSection(f.id)}
                  disabled={!available}
                  title={!available ? '1.0 전체 캐릭터 계산은 검증 범위 밖입니다.' : undefined}
                >
                  {f.labelKo}{!completeDpsAvailable
                    ? (f.id === 'defense' ? ' (장비 표시값)' : available ? ' (범위 제한)' : ' (검증 불가)')
                    : ''}
                </button>
              );
            })}
          </div>
          <button type="button" className="btn btn-sm" onClick={() => store.setBuildSubTab('config')}>
            <SlidersHorizontal size={13} />
            설정 탭에서 조건 바꾸기
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <span className="tag tag-quiet">
            캐릭터 <span className="num">Lv.{assumptions.level}</span>
          </span>
          <span className="tag tag-quiet">
            저항 페널티{' '}
            <span className="num">
              {assumptions.resistPenaltyPct}% ({assumptions.resistPenaltyActs === null ? '자동' : `${assumptions.resistPenaltyActs}막`})
            </span>
          </span>
          <span className="tag tag-quiet">
            기준 피격 피해 <span className="num">{fmtInt(assumptions.enemyHitDamage)}</span>
          </span>
          <span className="tag tag-quiet">
            적 원소 저항 <span className="num">{assumptions.enemyResPct}%</span>
          </span>
          {assumptions.enemyDamageTakenIncPct > 0 && (
            <span className="tag tag-gold">
              적 받는 피해 <span className="num">+{assumptions.enemyDamageTakenIncPct}%</span>
            </span>
          )}
          <span className={`tag ${assumptions.conditionsEnabled ? 'tag-gold' : 'tag-quiet'}`}>
            전투 조건{' '}
            {assumptions.conditionsEnabled
              ? `직접 지정 (제외 ${assumptions.conditionalLinesSkipped}줄)`
              : '전체 합산'}
          </span>
          {assumptions.customModLineCount > 0 && (
            <span className="tag tag-gold">
              사용자 지정 <span className="num">{assumptions.customModLineCount}줄</span>
            </span>
          )}
          {assumptions.smallPassiveEffectPct > 0 && (
            <span className="tag tag-gold">
              소형 패시브 효과 <span className="num">+{assumptions.smallPassiveEffectPct}%</span>
            </span>
          )}
        </div>
      </section>

      {spell && (effectiveSection === 'all' || effectiveSection === 'offense') && (
        <section className="panel" aria-label="주문 기본 적중">
          <div className="panel-header">
            <h2 className="panel-title">{spell.name} · 젬 Lv.{spell.level}</h2>
            <strong className="num gold">{formatSpellIntrinsicHit(spell)}</strong>
          </div>
          <p className="panel-body">{spell.scopeKo}</p>
        </section>
      )}
      {!completeDpsAvailable && scopedDps && scopedDps.value !== null && (effectiveSection === 'all' || effectiveSection === 'offense') && (
        <section className="panel" aria-label="1.0 범위 제한 DPS">
          <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
            <h2 className="panel-title">{scopedDpsLabel(scopedDps.scope, report?.calculation.weaponPhysicalRateModel)}</h2>
            <strong className="num gold">{fmtNum(scopedDps.value, 4)} DPS</strong>
          </div>
          <div className="panel-body" style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <span>무기 자체 물리 DPS</span>
              <span className="num">{report && report.calculation.rawWeaponPhysicalDps !== null ? fmtNum(report.calculation.rawWeaponPhysicalDps, 4) : '-'}</span>
            </div>
            {report?.calculation.verifiedUnlinkedPrimaryPhysicalRate && report.calculation.primaryWeaponOriginDps !== null && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span>{report.calculation.weaponPhysicalRateModel === 'projectile_primary' ? '무보조 주 투사체 무기 기원 기본률' : '무보조 주무기 기원 기본률'}</span>
                <span className="num">{fmtNum(report.calculation.primaryWeaponOriginDps, 4)} DPS</span>
              </div>
            )}
            {report?.calculation.verifiedUnlinkedPrimaryPhysicalRate && report.calculation.primaryPhysicalDps !== null && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span>{report.calculation.weaponPhysicalRateModel === 'projectile_primary' ? '무보조 주 투사체 잔여 물리 기본률' : '무보조 주무기 물리 기본률'}</span>
                <span className="num">{fmtNum(report.calculation.primaryPhysicalDps, 4)} DPS</span>
              </div>
            )}
            {report?.calculation.verifiedWeaponPhysicalRate && report.calculation.primaryPhysicalDpsWithSupports !== null && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span>{report.calculation.weaponPhysicalRateModel === 'projectile_primary' ? '현재 링크 범위 주 투사체 잔여 물리 기본률' : '현재 링크 범위 주무기 물리 기본률'}</span>
                <span className="num">{fmtNum(report.calculation.primaryPhysicalDpsWithSupports, 4)} DPS</span>
              </div>
            )}
            {report?.calculation.primaryConvertedDps !== null && report.calculation.primaryConvertedDps > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span>전환 {report.calculation.primaryConvertedDamageType === 'lightning' ? '번개' : report.calculation.primaryConvertedDamageType === 'cold' ? '냉기' : report.calculation.primaryConvertedDamageType === 'fire' ? '화염' : report.calculation.primaryConvertedDamageType === 'chaos' ? '카오스' : '기타 유형'}</span>
                <span className="num">{fmtNum(report.calculation.primaryConvertedDps, 4)} DPS</span>
              </div>
            )}
            <p style={HINT_STYLE}>
              표시 무기의 물리 피해와 공격 속도, 검증된 주력 스킬 계수와 고정 전환만 사용합니다. 추가 원소 피해·패시브·치명타·적 방어·2차 타격을 포함한 전체 캐릭터 DPS가 아닙니다.
            </p>
          </div>
        </section>
      )}

      {!completeDpsAvailable && (
        <section className="panel panel-body" role="status" aria-label="1.0 전체 캐릭터 계산 비활성">
          전체 캐릭터 DPS, 최종 방어 계산, 저항, 자원과 최대 피격은 1.0 전체 의미론 검증 범위 밖입니다. 장비 방어 소계와 공격 수치는 각각 표시된 범위만 계산합니다.
        </section>
      )}

      {showDisplayedDefense && <DisplayedEquipmentDefencesPanel summary={displayedDefences} />}

      {showMaxHit && (
        <section className="panel" aria-label="피해 유형별 최대 피격">
          <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
            <h2 className="panel-title">피해 유형별 최대 피격</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="panel-hint num">기준 피격 피해 {fmtInt(ehp.enemyHitDamage)} 기준</span>
              <span className={`tag ${gradeTag}`}>생존 {ehp.survivalGrade}</span>
            </div>
          </div>

          <div className="table-x-scroll">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th scope="col" style={{ padding: '8px 14px' }}>피해 유형</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>적용 풀</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>유효 저항</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>방어도 감소</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>총 피해 감소</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>최대 피격</th>
                </tr>
              </thead>
              <tbody>
                {DAMAGE_ORDER.map((type) => {
                  const row = maxHits[type];
                  const resCell =
                    row.resistancePct === null
                      ? '-'
                      : row.immune
                        ? '면역 (100%)'
                        : `${row.resistancePct}% / ${row.resistanceCapPct}%`;
                  const armourCell =
                    row.immune
                      ? '-'
                      : row.type === 'physical'
                        ? fmtPct(row.armourMitPct)
                        : row.armourSharePct > 0
                          ? `${fmtPct(row.armourMitPct)} (${row.armourSharePct}% 적용)`
                          : '0%';
                  return (
                    <tr key={type}>
                      <th scope="row" style={{ fontWeight: 600, color: 'var(--text-primary)', padding: '8px 14px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          {row.labelKo}
                          {row.immune && <span className="tag tag-jade">면역</span>}
                          {row.isWeakest && <span className="tag tag-crimson">최약</span>}
                        </span>
                      </th>
                      <td className="right num nowrap" style={{ padding: '8px 14px' }} title={row.hitPoolNoteKo}>
                        {row.immune ? '-' : fmtInt(row.hitPool)}
                        {!row.immune && row.type === 'chaos' && ehp.es > 0 && (
                          <span style={{ color: 'var(--text-muted)', fontSize: 11.5 }}> (ES ½)</span>
                        )}
                      </td>
                      <td className="right num nowrap" style={{ padding: '8px 14px' }}>
                        {resCell}
                        {!row.immune && row.overcapPct !== null && row.overcapPct < 0 && (
                          <span style={{ color: 'var(--crimson)', fontSize: 11.5 }}> ({row.overcapPct}%)</span>
                        )}
                      </td>
                      <td className="right num nowrap" style={{ padding: '8px 14px', color: row.armourMitPct > 0 ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                        {armourCell}
                      </td>
                      <td className="right num nowrap" style={{ padding: '8px 14px' }}>
                        {row.immune ? '면역' : fmtPct(row.effectiveMitPct)}
                      </td>
                      <td
                        className="right num nowrap cell-strong"
                        style={{
                          padding: '8px 14px',
                          color: row.immune ? 'var(--jade)' : row.isWeakest ? 'var(--crimson)' : 'var(--text-primary)',
                        }}
                      >
                        {row.immune || row.maxHit === null ? '면역' : fmtInt(row.maxHit)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div
            className="panel-body"
            style={{ borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 13 }}>유효 체력(EHP) 분해</strong>
              <span className="num" style={{ fontSize: 14, fontWeight: 700, color: 'var(--jade)' }}>
                {fmtInt(ehp.overallEhp)}
              </span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
                gap: 8,
              }}
            >
              {[
                {
                  labelKo: '피격 풀',
                  val: fmtInt(ehp.hitPool),
                  sub: `생명 ${fmtInt(ehp.life)} · ES ${fmtInt(ehp.es)}${ehp.runicWard > 0 ? ` · 룬 ${fmtInt(ehp.runicWard)}` : ''}`,
                },
                {
                  labelKo: '평균 감소율',
                  val: fmtPct(ehp.avgMitPct),
                  sub: `물리 ${fmtPct(ehp.physMitPct)} + 원소 ${fmtPct(ehp.avgEleEffectiveMitPct)}×3`,
                },
                {
                  labelKo: '회피 보정',
                  val: fmtMult(ehp.avoidMult),
                  sub: `회피율 추정 ${fmtPct(ehp.rawEvadeChancePct)} (×0.45)`,
                },
                {
                  labelKo: '굴절 보정',
                  val: fmtMult(ehp.deflectEhpMult),
                  sub: `굴절 ${ehp.deflectPct}% (피해 40% 경감)`,
                },
                {
                  labelKo: '막기 보정',
                  val: fmtMult(ehp.blockMult),
                  sub: block.hasShieldEquipped ? `막기 ${fmtPct(ehp.blockPct)} (×0.65)` : '방패 미장착',
                },
              ].map((cell) => (
                <div
                  key={cell.labelKo}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 6,
                    background: 'rgba(255, 255, 255, 0.035)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                  }}
                >
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{cell.labelKo}</span>
                  <strong className="num" style={{ fontSize: 13.5, color: 'var(--text-primary)' }}>
                    {cell.val}
                  </strong>
                  <span className="num" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    {cell.sub}
                  </span>
                </div>
              ))}
            </div>

            {resistances.hasSingleElementGap && (
              <p role="status" style={{ ...HINT_STYLE, color: 'var(--crimson)' }}>
                주의: {ELE_LABEL_KO[resistances.lowestEleType]} 저항({resistances.lowestElePct}%)이 요약 화면의 3원소 평균 저항(
                {resistances.averageElePct}%)보다 낮습니다. 위 표에서 가장 약한 원소 최대 피격을 기준으로 보강하세요.
              </p>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {ehp.survivalReasonsKo.map((reason) => (
                <p key={reason} style={HINT_STYLE}>
                  생존 등급({ehp.survivalGrade}): {reason}
                </p>
              ))}
              <p style={HINT_STYLE}>
                카오스 피해는 PoE 2 규칙에 따라 에너지 보호막을 두 배로 깎으므로 적용 풀을 생명력 + ES × 0.5 + 룬 수호로 계산합니다.
                방어도 감소율은 설정 탭의 기준 피격 피해({fmtInt(ehp.enemyHitDamage)})를 기준으로 합니다.
              </p>
            </div>
          </div>
        </section>
      )}

      {showDefense && (
        <section className="panel" aria-label="생명력 및 방어 계산 내역">
          <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
            <h2 className="panel-title">생명력 · 보호막 · 방어 기본/증가/배수 내역</h2>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setKeys(defenseKeys, !allDefenseOpen)}
            >
              {allDefenseOpen ? '출처 모두 접기' : '출처 모두 펼치기'}
            </button>
          </div>
          <div className="table-x-scroll">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th scope="col" style={{ padding: '8px 14px' }}>항목</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>기본 · 고정 합</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>증가 합 (%)</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>배수 (증폭)</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>후처리 · 특수</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>최종값</th>
                </tr>
              </thead>
              <tbody>
                <PoolBreakdownRows pools={defensePools} expanded={expanded} onToggle={toggleRow} />
              </tbody>
            </table>
          </div>

          <div
            className="panel-body"
            style={{
              borderTop: '1px solid var(--border-subtle)',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
              gap: 14,
            }}
          >
            <div>
              <strong style={{ fontSize: 12.5 }}>굴절 (Deflect) · {deflect.finalPct}%</strong>
              <p className="num" style={{ ...HINT_STYLE, marginTop: 4 }}>
                직접 굴절 {fmtSigned(deflect.directPct, '%')} + 풀 보너스 +{deflect.poolBonusPct}% (회피 {fmtInt(deflect.evasionPool)}
                {deflect.armourToDeflectPct > 0
                  ? ` + 방어도의 ${deflect.armourToDeflectPct}% (${fmtInt(deflect.armourContribution)})`
                  : ''}
                {' = '}굴절 풀 {fmtInt(deflect.deflectPool)}) → 상한 95% · EHP {fmtMult(deflect.ehpMult)}
              </p>
              {deflect.directSources.length > 0 && (
                <div style={{ marginTop: 6 }}>
                  <SourceGroupColumn titleKo="직접 굴절 출처" entries={deflect.directSources} unit="%" />
                </div>
              )}
            </div>

            <div>
              <strong style={{ fontSize: 12.5 }}>막기 (Block) · {fmtPct(block.finalPct)}</strong>
              <p className="num" style={{ ...HINT_STYLE, marginTop: 4 }}>
                {block.hasShieldEquipped
                  ? `방패 장착 기본 ${block.basePct}% × (1 + ${fmtNum(block.incBlockPct)}%) → 상한 ${block.maxBlockPct}% (기본 50% + ${block.maxBlockBonusPct}%) · EHP ${fmtMult(block.ehpMult)}`
                  : `보조 장비에 방패·버클러가 없어 막기 확률이 0%입니다. (막기 증가 합 +${fmtNum(block.incBlockPct)}%, 상한 ${block.maxBlockPct}%)`}
              </p>
              {(block.incSources.length > 0 || block.maxSources.length > 0) && (
                <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {block.incSources.length > 0 && <SourceGroupColumn titleKo="막기 확률 증가 출처" entries={block.incSources} unit="%" />}
                  {block.maxSources.length > 0 && <SourceGroupColumn titleKo="최대 막기 확률 출처" entries={block.maxSources} unit="%" />}
                </div>
              )}
            </div>

            {(ehp.defendArmourMult !== 1 ||
              ehp.maxPhysMitCapPct !== 90 ||
              ehp.eleArmourToElePct > 0 ||
              maxHits.chaos.armourSharePct > 0) && (
              <div>
                <strong style={{ fontSize: 12.5 }}>방어도 특수 규칙</strong>
                <ul className="num" style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  {ehp.defendArmourMult !== 1 && (
                    <li>
                      방어 시 방어도 배율 {fmtMult(ehp.defendArmourMult)} → 유효 방어도 {fmtInt(ehp.effectiveDefendArmour)}
                    </li>
                  )}
                  {ehp.maxPhysMitCapPct !== 90 && <li>물리 피해 감소 상한 {ehp.maxPhysMitCapPct}%</li>}
                  {ehp.eleArmourToElePct > 0 && <li>방어도의 {ehp.eleArmourToElePct}%를 원소 피해에 추가 적용</li>}
                  {maxHits.chaos.armourSharePct > 0 && <li>방어도의 {maxHits.chaos.armourSharePct}%를 카오스 피해에 추가 적용</li>}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}

      {showResists && (
        <section className="panel" aria-label="저항 계산 내역">
          <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
            <h2 className="panel-title">저항 계산 내역</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="panel-hint num">
                3원소 평균 {resistances.averageElePct}% / 상한 {resistances.averageEleCapPct}%
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setKeys(resistKeys, !allResistsOpen)}
              >
                {allResistsOpen ? '출처 모두 접기' : '출처 모두 펼치기'}
              </button>
            </div>
          </div>
          <div className="table-x-scroll">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th scope="col" style={{ padding: '8px 14px' }}>속성</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>합계 (미제한)</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>저항 상한</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>초과 · 부족</th>
                  <th scope="col" className="right" style={{ padding: '8px 14px' }}>적용값</th>
                </tr>
              </thead>
              <tbody>
                <ResistBreakdownRows items={resistItems} expanded={expanded} onToggle={toggleRow} />
              </tbody>
            </table>
          </div>
        </section>
      )}

      {showOffense && (
        <>
          {offense && (
            <section className="panel" aria-label="주력 스킬 공격 계산 내역">
              <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
                <h2 className="panel-title">
                  주력 스킬 공격 계산 · {offense.skillNameKo}
                </h2>
                <span className="panel-hint num">
                  {offense.unarmedQuarterstaff ? '맨손 육척봉 (공허한 손바닥)' : offense.isAttack ? '공격 스킬' : '주문 스킬'} · 유효 Lv.{offense.effectiveGemLevel} (기본 {offense.baseGemLevel} + {offense.skillLevelBonus})
                </span>
              </div>
              <div className="table-x-scroll">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th scope="col" style={{ padding: '8px 14px' }}>단계</th>
                      <th scope="col" className="right" style={{ padding: '8px 14px' }}>값</th>
                      <th scope="col" className="right" style={{ padding: '8px 14px' }}>배수 · 요약</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      {
                        key: 'off:base',
                        labelKo: '기본 평균 피해',
                        value: fmtNum(offense.rawBaseAvg),
                        summary:
                          offense.flatAddMax > 0
                            ? `추가 고정 피해 ${fmtInt(offense.flatAddMin)}~${fmtInt(offense.flatAddMax)}`
                            : `퀄리티 ${offense.quality}% · 젬 Lv.${offense.effectiveGemLevel}`,
                        columns: [
                          { titleKo: '스킬 레벨 보너스 출처', entries: offense.skillLevelSources, mode: 'sum' as const, unit: '' },
                          { titleKo: '추가 고정 피해 출처 (평균)', entries: offense.flatAddSources, mode: 'sum' as const, unit: '' },
                        ],
                      },
                      {
                        key: 'off:inc',
                        labelKo: '피해 증가 합',
                        value: fmtSigned(offense.incDmgPctTotal, '%'),
                        summary: fmtMult(1 + offense.incDmgPctTotal / 100),
                        columns: [{ titleKo: '피해 증가 (%) 출처', entries: offense.incDmgSources, mode: 'sum' as const, unit: '%' }],
                      },
                      {
                        key: 'off:more',
                        labelKo: '피해 배수 (증폭)',
                        value: fmtMult(offense.moreDmgMult),
                        summary: `${offense.moreDmgSources.length}개 항목 곱연산`,
                        columns: [{ titleKo: '피해 배수 출처', entries: offense.moreDmgSources, mode: 'product' as const, unit: '' }],
                      },
                      {
                        key: 'off:extra',
                        labelKo: '추가 피해 획득',
                        value: fmtSigned(offense.extraDmgPct, '%'),
                        summary: fmtMult(1 + offense.extraDmgPct / 100),
                        columns: [{ titleKo: '추가 피해 (%) 출처', entries: offense.extraDmgSources, mode: 'sum' as const, unit: '%' }],
                      },
                      {
                        key: 'off:crit',
                        labelKo: '치명타 평균 배수',
                        value: offense.critsDisabled
                          ? '치명 불가 (0%)'
                          : `${fmtPct(offense.effectiveCritChancePct)} / ${offense.effectiveCritMultiPct}%`,
                        summary: fmtMult(offense.critAvgMult),
                        columns: [
                          {
                            titleKo: `치명타 확률 증가 (기본 ${fmtPct(offense.baseCritPct)}${offense.rule10ZeroTreeCrit ? ' · 트리 치확 제외' : ''})`,
                            entries: offense.critIncSources,
                            mode: 'sum' as const,
                            unit: '%',
                          },
                          {
                            titleKo: '치명타 피해 보너스 (기본 200%)',
                            entries: offense.critMultiSources,
                            mode: 'sum' as const,
                            unit: '%',
                          },
                          ...(offense.flatCritSources.length > 0
                            ? [{ titleKo: '고정 치명타 확률', entries: offense.flatCritSources, mode: 'sum' as const, unit: '%' }]
                            : []),
                          ...(offense.critMoreSources.length > 0
                            ? [{ titleKo: '치명타 확률 배수', entries: offense.critMoreSources, mode: 'product' as const, unit: '' }]
                            : []),
                        ],
                      },
                      {
                        key: 'off:enemy',
                        labelKo: '적 저항 · 관통 · 받는 피해',
                        value: `저항 ${offense.enemyResPct}% - 관통 ${offense.totalPenPct}% = ${offense.effectiveEnemyResPct}%`,
                        summary: `${fmtMult(offense.resMult)}${offense.enemyDamageTakenIncPct > 0 ? ` × ${fmtMult(offense.enemyTakenMult)}` : ''}`,
                        columns: [{ titleKo: '저항 관통 (%) 출처', entries: offense.penSources, mode: 'sum' as const, unit: '%' }],
                      },
                      {
                        key: 'off:speed',
                        labelKo: '초당 행동 속도',
                        value: `${fmtNum(offense.actionsPerSec, 2)}/s`,
                        summary: `기본 ${fmtNum(offense.baseSpeed, 2)} × (1 + ${fmtNum(offense.incSpeedPct)}%) × ${fmtNum(offense.moreSpeedMult, 2)}`,
                        columns: [
                          { titleKo: '속도 증가 (%) 출처', entries: offense.incSpeedSources, mode: 'sum' as const, unit: '%' },
                          ...(offense.moreSpeedSources.length > 0
                            ? [{ titleKo: '속도 배수 출처', entries: offense.moreSpeedSources, mode: 'product' as const, unit: '' }]
                            : []),
                        ],
                      },
                    ].map((stage) => {
                      const open = Boolean(expanded[stage.key]);
                      return (
                        <Fragment key={stage.key}>
                          <tr>
                            <th scope="row" style={{ fontWeight: 600, color: 'var(--text-primary)', padding: '8px 14px' }}>
                              <button
                                type="button"
                                aria-expanded={open}
                                onClick={() => toggleRow(stage.key)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  background: 'transparent',
                                  border: 'none',
                                  padding: 0,
                                  cursor: 'pointer',
                                  color: 'inherit',
                                  fontSize: 13.5,
                                  fontWeight: 600,
                                  textAlign: 'left',
                                }}
                              >
                                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                {stage.labelKo}
                              </button>
                            </th>
                            <td className="right num" style={{ padding: '8px 14px', color: 'var(--text-primary)' }}>
                              {stage.value}
                            </td>
                            <td className="right num" style={{ padding: '8px 14px' }}>
                              {stage.summary}
                            </td>
                          </tr>
                          {open && (
                            <tr>
                              <td colSpan={3} style={{ background: DETAIL_BG, padding: '12px 16px' }}>
                                <div
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                                    gap: 14,
                                  }}
                                >
                                  {stage.columns.map((col) => (
                                    <SourceGroupColumn
                                      key={col.titleKo}
                                      titleKo={col.titleKo}
                                      entries={col.entries}
                                      mode={col.mode}
                                      unit={col.unit}
                                    />
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    <tr>
                      <th scope="row" style={{ fontWeight: 700, color: 'var(--gold-bright)', padding: '9px 14px' }}>
                        최종 평균 적중 × 초당 행동 = 유효 DPS
                      </th>
                      <td className="right num" style={{ padding: '9px 14px', color: 'var(--text-primary)' }}>
                        {fmtInt(offense.avgHit)} × {fmtNum(offense.actionsPerSec, 2)}/s
                      </td>
                      <td className="right num cell-strong" style={{ padding: '9px 14px', color: 'var(--gold-bright)' }}>
                        {fmtInt(offense.effectiveDps)} DPS (마나 {fmtInt(offense.manaCostPerCast)} / {fmtInt(offense.manaPerSec)}/s)
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="panel" aria-label="정신력 및 능력치 계산 내역">
            <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
              <h2 className="panel-title">정신력 · 능력치 계산 내역</h2>
              <span className="panel-hint num">
                정신력 {spirit.free >= 0 ? `${fmtInt(spirit.free)} 남음` : `${fmtInt(Math.abs(spirit.free))} 부족`} (점유 {fmtInt(spirit.reserved)} / 총 {fmtInt(spirit.pool.final)})
              </span>
            </div>
            <div className="table-x-scroll">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th scope="col" style={{ padding: '8px 14px' }}>항목</th>
                    <th scope="col" className="right" style={{ padding: '8px 14px' }}>기본 · 고정 합</th>
                    <th scope="col" className="right" style={{ padding: '8px 14px' }}>증가 합 (%)</th>
                    <th scope="col" className="right" style={{ padding: '8px 14px' }}>배수</th>
                    <th scope="col" className="right" style={{ padding: '8px 14px' }}>특수</th>
                    <th scope="col" className="right" style={{ padding: '8px 14px' }}>최종값</th>
                  </tr>
                </thead>
                <tbody>
                  <PoolBreakdownRows pools={resourcePools} expanded={expanded} onToggle={toggleRow} />
                </tbody>
              </table>
            </div>

            {spirit.reservations.length > 0 && (
              <div className="panel-body" style={{ borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 12.5 }}>
                    정신력 점유 내역
                    {spirit.persistentBuffResMult !== 1 && (
                      <span className="num" style={{ color: 'var(--jade)', fontWeight: 500 }}>
                        {' '}
                        (지속 버프 점유 {fmtMult(spirit.persistentBuffResMult)})
                      </span>
                    )}
                  </strong>
                  <span className="num" style={{ fontSize: 12.5, color: spirit.free < 0 ? 'var(--crimson)' : 'var(--text-secondary)' }}>
                    합계 {fmtInt(spirit.reserved)} / 남음 {fmtInt(spirit.free)}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {spirit.reservations.map((item) => (
                    <span key={item.setupId} className="tag tag-quiet">
                      {item.skillNameKo}{' '}
                      <span className="num">
                        {fmtInt(item.totalCost)}
                        {item.afterMultCost !== item.baseCost ? ` (기본 ${item.baseCost})` : ''}
                        {item.supportAdd > 0 ? ` (보조 +${item.supportAdd})` : ''}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
