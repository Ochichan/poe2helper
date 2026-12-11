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
  const metric = calc.scopedDps;
  if (metric.value === null) return '피해율 계산에 필요한 주무기 물리 피해와 공격 속도를 확인하세요.';
  return `${scopedDpsLabel(metric.scope, calc.weaponPhysicalRateModel)} · ${metric.value.toLocaleString()} DPS`;
}

export function CalculationCoverageNotice({ report, compact = false }: { report: Pob2CalcReport; compact?: boolean }) {
  const calc = report.calculation;
  if (calc.completeDpsAvailable) return null;
  const speed = calc.verifiedAttackSpeedModifierPct;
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
        {calc.scopedDps.value !== null && <strong className="num gold">{buildDpsSummary(report)}</strong>}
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
          {calc.verifiedWeaponPhysicalRate
            ? '독립 GGPK/CDN 자료가 일치한 주 스탯셋 계수와 속도 필드로, 표시된 주무기 물리 피해의 1차 적중률만 계산합니다. Brutality I 외 보조 젬, 패시브·전직·선택 스타일 보정, 추가 타격, 전환, 치명타, 상태 이상, 적 방어와 스킬 고유 기믹은 포함하지 않습니다.'
            : '게임 클라이언트와 교차 검증된 주 스탯셋 레벨별 계수만 표시합니다. 보조 젬, 소켓 아이템, 자원 소모, 스킬 고유 타격 주기와 전체 PoB2 1.0 의미론이 없으므로 0을 DPS로 해석하지 않습니다.'}
          {' '}EHP·저항·자원 등 전체 캐릭터 수치는 1.0 검증 범위 밖이므로 표시하지 않습니다.
        </p>
      )}
    </section>
  );
}
