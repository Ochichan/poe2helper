import { formatSpellIntrinsicHit, spellIntrinsicForReport } from '../../engine/spellIntrinsics';
import type { Pob2CalcReport } from '../../types/pob2';

export function completeDpsText(report: Pob2CalcReport | null | undefined): string {
  if (!report) return '—';
  return report.calculation.completeDpsAvailable ? report.effectiveDps.toLocaleString() : '검증 불가';
}

export function scopedDpsLabel(scope: string, model?: string | null): string {
  if (scope === 'verified_linked_primary_weapon_origin_rate') return model === 'projectile_primary' ? '현재 링크 범위 주 투사체 무기 기원 기본률' : '현재 링크 범위 주무기 기원 기본률';
  if (scope === 'verified_unlinked_primary_weapon_origin_rate') return model === 'projectile_primary' ? '무보조 주 투사체 무기 기원 기본률' : '무보조 주무기 기원 기본률';
  if (scope === 'verified_linked_primary_physical_rate') return model === 'projectile_primary' ? '현재 링크 범위 주 투사체 잔여 물리 기본률' : '현재 링크 범위 주무기 물리 기본률';
  if (scope === 'verified_unlinked_primary_physical_rate') return model === 'projectile_primary' ? '무보조 주 투사체 잔여 물리 기본률' : '무보조 주무기 물리 기본률';
  if (scope === 'raw_weapon_physical_dps') return '무기 자체 물리 DPS';
  return '범위 제한 DPS';
}

export function buildDpsSummary(report: Pob2CalcReport): string {
  const calc = report.calculation;
  if (calc.completeDpsAvailable) return `전체 DPS ${completeDpsText(report)}`;
  const spell = spellIntrinsicForReport(report);
  if (spell) return `주문 기본 적중 · 젬 Lv.${spell.level} · ${formatSpellIntrinsicHit(spell)}`;
  const metric = calc.scopedDps;
  if (metric.value === null) return '피해율 계산에 필요한 주무기 물리 피해와 공격 속도를 확인하세요.';
  return `${scopedDpsLabel(metric.scope, calc.weaponPhysicalRateModel)} · ${metric.value.toLocaleString()} DPS`;
}

export function CalculationCoverageNotice({ report, compact = false }: { report: Pob2CalcReport; compact?: boolean }) {
  const calc = report.calculation;
  if (calc.completeDpsAvailable) return null;
  const speed = calc.verifiedAttackSpeedModifierPct;
  const spell = spellIntrinsicForReport(report);
  return (
    <section
      className="pobx-notice"
      role="status"
      aria-label="1.0 계산 검증 범위"
      style={{ padding: compact ? '8px 12px' : '11px 14px', display: 'flex', flexDirection: 'column', gap: 5 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: compact ? 12 : 13 }}>
          {calc.gameVersion ?? calc.dataVersion} 부분 검증
        </strong>
        {(spell || calc.scopedDps.value !== null) && <strong className="num gold">{buildDpsSummary(report)}</strong>}
        <span className="tag tag-quiet">전체 캐릭터 DPS 검증 불가</span>
        {calc.verifiedBaseMultiplierPct !== null && (
          <span className="meta-chip num">기본 적중 계수 {calc.verifiedBaseMultiplierPct}%</span>
        )}
        {calc.primaryWeaponBaseHit !== null && (
          <span className="meta-chip num">주무기 기본 적중 {calc.primaryWeaponBaseHit.toLocaleString()}</span>
        )}
        {speed !== null && (
          <span className="meta-chip num">공격 속도 원시 필드 {speed >= 0 ? '+' : ''}{speed}%</span>
        )}
        {calc.verifiedWeaponPhysicalRate && calc.primaryPhysicalDps !== null && (
          <span className="meta-chip num">주 무기 물리 기본 DPS {calc.primaryPhysicalDps.toLocaleString()}</span>
        )}
        {calc.verifiedWeaponPhysicalRate && calc.weaponAttacksPerSecond !== null && (
          <span className="meta-chip num">주 행동 속도 {calc.weaponAttacksPerSecond.toLocaleString()}/s</span>
        )}
        {calc.appliedVerifiedSupportIds.includes('SupportBrutalityPlayer') && calc.primaryPhysicalDpsWithSupports !== null && (
          <span className="meta-chip num">Brutality I 적용 {calc.primaryPhysicalDpsWithSupports.toLocaleString()} 물리 DPS</span>
        )}
      </div>
      {!compact && (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          {spell ? spell.scopeKo : calc.verifiedWeaponPhysicalRate
            ? '표시된 주무기 피해와 공격 속도로 주 타격의 초당 피해를 계산합니다. 검증된 고유 전환과 지원하는 보조 젬은 계산 내역에 표시합니다.'
            : '지원하는 공격의 젬 레벨별 기본 적중 계수와 주무기 표시 수치를 확인할 수 있습니다.'}
          {' '}EHP·저항·자원 등 전체 캐릭터 수치는 1.0 검증 범위 밖이므로 표시하지 않습니다.
        </p>
      )}
    </section>
  );
}
