import type { Pob2CalcReport } from '../../types/pob2';

export function completeDpsText(report: Pob2CalcReport | null | undefined): string {
  if (!report) return '—';
  return report.calculation.completeDpsAvailable ? report.effectiveDps.toLocaleString() : '검증 불가';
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
        <span className="tag tag-gold">전체 DPS · 초당 사용 검증 불가</span>
        {calc.verifiedBaseMultiplierPct !== null && (
          <span className="meta-chip num">기본 적중 계수 {calc.verifiedBaseMultiplierPct}%</span>
        )}
        {calc.primaryWeaponBaseHit !== null && (
          <span className="meta-chip num">주무기 기본 적중 {calc.primaryWeaponBaseHit.toLocaleString()}</span>
        )}
        {speed !== null && (
          <span className="meta-chip num">공격 속도 필드 {speed >= 0 ? '+' : ''}{speed}%</span>
        )}
      </div>
      {!compact && (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          게임 클라이언트와 교차 검증된 주 스탯셋 레벨별 계수만 표시합니다. 보조 젬, 소켓 아이템, 자원 소모,
          스킬 고유 타격 주기와 전체 PoB2 1.0 의미론이 없으므로 0을 DPS로 해석하지 않습니다. EHP·저항 등은
          기존 앱 추정이며 1.0 완전 검증값이 아닙니다.
        </p>
      )}
    </section>
  );
}
