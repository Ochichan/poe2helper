import type { DisplayedDefenceField, DisplayedEquipmentDefenceSummary } from '../../engine/displayedEquipmentDefences';

const FIELDS: Array<{ id: DisplayedDefenceField; labelKo: string }> = [
  { id: 'armour', labelKo: '방어도' },
  { id: 'evasion', labelKo: '회피' },
  { id: 'energyShield', labelKo: '에너지 보호막' },
  { id: 'runicWard', labelKo: '룬 수호' },
];

const SLOT_LABELS: Record<string, string> = {
  weapon: '주 무기', offhand: '보조 장비', helmet: '투구', body_armour: '갑옷', gloves: '장갑', boots: '장화',
  amulet: '목걸이', ring_1: '반지 1', ring_2: '반지 2', belt: '허리띠',
};

const fmt = (value: number) => value.toLocaleString('ko-KR', { maximumFractionDigits: 2 });

function FieldValue({ value }: { value: number | null }) {
  return <>{value === null ? <span style={{ color: 'var(--text-muted)' }}>—</span> : fmt(value)}</>;
}

export function DisplayedEquipmentDefencesPanel({ summary }: { summary: DisplayedEquipmentDefenceSummary }) {
  const fieldConfirmed = Object.fromEntries(FIELDS.map(({ id }) => [
    id,
    summary.rows.some((row) => row[id] !== null),
  ])) as Record<DisplayedDefenceField, boolean>;
  const unconfirmedLabels = summary.unconfirmedSlotIds.map((id) => SLOT_LABELS[id] ?? id);
  const emptyLabels = summary.emptySlotIds.map((id) => SLOT_LABELS[id] ?? id);

  return (
    <section className="panel" aria-label="1.0 장착 장비 표시 방어 수치">
      <div className="panel-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: 8 }}>
        <h2 className="panel-title">장착 장비 표시 방어 소계</h2>
        <span className="tag tag-quiet">무기 세트 {'I'.repeat(summary.activeWeaponSet)}</span>
      </div>
      <div className="table-x-scroll">
        <table className="data-table compact">
          <thead>
            <tr>
              <th scope="col" style={{ padding: '8px 14px' }}>장착 슬롯 · 아이템</th>
              {FIELDS.map((field) => (
                <th key={field.id} scope="col" className="right" style={{ padding: '8px 14px' }}>{field.labelKo}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {summary.rows.length === 0 ? (
              <tr><td colSpan={5} style={{ padding: '10px 14px', color: 'var(--text-muted)' }}>장착된 아이템이 없습니다.</td></tr>
            ) : summary.rows.map((row) => (
              <tr key={row.slotId}>
                <th scope="row" style={{ padding: '8px 14px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  {row.slotKo} <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>· {row.itemLabel}</span>
                </th>
                {FIELDS.map((field) => (
                  <td key={field.id} className="right num" style={{ padding: '8px 14px' }}>
                    <FieldValue value={row[field.id]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" style={{ padding: '9px 14px', color: 'var(--gold-bright)' }}>표시값 소계</th>
              {FIELDS.map((field) => (
                <td key={field.id} className="right num cell-strong" style={{ padding: '9px 14px' }}>
                  {fieldConfirmed[field.id] ? fmt(summary.totals[field.id]) : '—'}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="panel-body" style={{ borderTop: '1px solid var(--border-subtle)', display: 'grid', gap: 5 }}>
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.55 }}>
          현재 활성 무기 세트와 공용 슬롯을 포함한 장착 아이템 {summary.equippedSlotCount}개 중 표시 방어 수치가 확인된 {summary.confirmedSlotCount}개만 더했습니다.
          {emptyLabels.length > 0 ? ` 빈 슬롯: ${emptyLabels.join(', ')}.` : ''} 보관함과 비활성 무기 세트는 제외했습니다.
        </p>
        {unconfirmedLabels.length > 0 && (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.55 }}>
            표시 방어 수치 미확인 장착 슬롯: {unconfirmedLabels.join(', ')}. 대시(—) 필드는 0으로 확인된 값이 아니며 소계에서 제외했습니다.
          </p>
        )}
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.55 }}>
          아이템에 표시된 방어도·회피·에너지 보호막·룬 수호만 합산했습니다. 패시브, 조건부 효과, 증가/배수, 저항, 피해 감소는 적용하지 않았으므로 최종 캐릭터 방어도·에너지 보호막·유효 체력 수치가 아닙니다.
        </p>
      </div>
    </section>
  );
}
