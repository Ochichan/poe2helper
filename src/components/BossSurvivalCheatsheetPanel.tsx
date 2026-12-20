import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { AppStore } from '../store/useAppStore';
import { currentResults } from '../engine/calculationEvidence';
import { evaluateBossSurvival, type BossCombatProfile } from '../engine/bossSurvivalCheck';
import { formatClassKo } from '../data/curatedCommunityCatalog';

interface BossSurvivalCheatsheetPanelProps {
  store: AppStore;
  compact?: boolean;
}

const TIER_TABS: Array<{ id: BossCombatProfile['tier'] | 'all'; labelKo: string }> = [
  { id: 'all', labelKo: '전체 (13)' },
  { id: 'pinnacle', labelKo: '피너클 (5)' },
  { id: 'conqueror', labelKo: '1.0 정복자 (1)' },
  { id: 'trial', labelKo: '전직 시련 (2)' },
  { id: 'campaign', labelKo: '캠페인 1~6막 (5)' },
];

export function BossSurvivalCheatsheetPanel({ store }: BossSurvivalCheatsheetPanelProps) {
  const [tier, setTier] = useState<BossCombatProfile['tier'] | 'all'>('pinnacle');

  const preciseOutputs = currentResults(store.pobPrecise?.view);
  const preciseAvailable = Boolean(store.pobPrecise?.view.available);
  const preciseState = store.pobPrecise?.view.state;
  const preciseRefresh = store.pobPrecise?.refresh;
  const triggeredRefreshForStateRef = useRef<unknown>(null);

  useEffect(() => {
    if (
      preciseAvailable &&
      !preciseOutputs &&
      preciseState !== 'calculating' &&
      preciseState !== 'error' &&
      preciseRefresh &&
      triggeredRefreshForStateRef.current !== store.pob2State
    ) {
      triggeredRefreshForStateRef.current = store.pob2State;
      preciseRefresh();
    }
  }, [preciseAvailable, preciseOutputs, preciseState, preciseRefresh, store.pob2State]);

  const evaluations = useMemo(
    () =>
      evaluateBossSurvival({
        report: store.pob2Report,
        preciseOutputs,
        tierFilter: tier,
      }),
    [store.pob2Report, preciseOutputs, tier],
  );

  const hasPrecise = Boolean(preciseOutputs);
  const calculatingPrecise = !hasPrecise && preciseAvailable && preciseState === 'calculating';
  const awaitingReport = !hasPrecise && !store.pob2Report;
  const missingPrecision =
    !hasPrecise &&
    (!store.pob2Report || store.pob2Report.calculation.completeDpsAvailable === false);
  const sourceLabel = hasPrecise
    ? 'PoB2 정밀 최대 피격'
    : calculatingPrecise
      ? 'PoB2 1.0 정밀 계산 중'
      : awaitingReport
        ? '빌드 방어 수치 계산 대기'
        : missingPrecision
          ? '1.0 정밀 계산 대기 (PoB2 엔진 필요)'
          : '내장 추정 최대 피격';

  return (
    <section className="panel" aria-label="내 빌드 보스 생존 교차 진단">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="panel-title">
            <ShieldCheck size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            내 빌드 보스 생존 · 저항 교차 진단 ({store.pob2State.buildName || formatClassKo(store.pob2State.classId)})
          </h3>
          <p className="panel-hint" style={{ margin: '3px 0 0' }}>
            현재 활성 빌드의 {sourceLabel}과 4대 저항을 보스별 피해 속성·관통·권장 컷과 실시간 대조합니다.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {TIER_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`btn btn-sm ${tier === t.id ? 'btn-primary' : ''}`}
              onClick={() => setTier(t.id)}
            >
              {t.labelKo}
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body" style={{ display: 'grid', gap: 8 }}>
        {missingPrecision && (
          <div className="sub-card" role="status" style={{ padding: 10, borderColor: 'var(--gold)', fontSize: 12 }}>
            <AlertTriangle size={13} style={{ verticalAlign: 'middle', marginRight: 5, color: 'var(--gold)' }} />
            {calculatingPrecise
              ? '내장 PoB2 엔진으로 현재 빌드의 1.0 정밀 방어 수치를 계산하는 중입니다. 완료 즉시 보스별 생존 판정이 표시됩니다.'
              : awaitingReport
                ? '현재 빌드 방어 수치 계산을 불러오는 중입니다. 먼저 보스별 핵심 패턴과 권장 저항을 참고해 주세요.'
                : '1.0 정밀 계산 준비 전이라 아래 보스별 핵심 패턴과 권장 저항을 먼저 안내합니다. 빌드 탭에서 PoB2 정밀 계산이 끝나면 생존 판정도 자동으로 표시됩니다.'}
          </div>
        )}
        {evaluations.map((ev) => {
          const tagClass = missingPrecision
            ? 'tag-quiet'
            : ev.grade === '안전'
              ? 'tag-jade'
              : ev.grade === '주의'
                ? 'tag-gold'
                : 'tag-crimson';
          return (
            <div key={ev.boss.id} className="sub-card" style={{ padding: 10, display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className={`tag ${tagClass}`}>
                    {missingPrecision ? (
                      awaitingReport ? '계산 대기 (패턴 참고)' : '미측정 (패턴 참고)'
                    ) : (
                      <>
                        {ev.grade === '안전' ? <ShieldCheck size={12} /> : ev.grade === '주의' ? <AlertTriangle size={12} /> : <ShieldAlert size={12} />}
                        {ev.grade} · 준비도 {ev.readinessPct}%
                      </>
                    )}
                  </span>
                  <strong>{ev.boss.nameKo}</strong>
                  <span className="panel-hint">Lv.{ev.boss.areaLevel} · {ev.boss.damageTypes.join('/')}</span>
                </div>
                <span className="panel-hint mono">
                  권장 화/냉/번/카 {ev.boss.recommendedRes.fire}/{ev.boss.recommendedRes.cold}/{ev.boss.recommendedRes.lightning}/{ev.boss.recommendedRes.chaos}%
                </span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{ev.boss.keyMechanicKo}</div>
              {!missingPrecision && ev.gaps.length > 0 && (
                <div style={{ display: 'grid', gap: 3, fontSize: 11.5 }}>
                  {ev.gaps.map((g, idx) => (
                    <div key={`${ev.boss.id}-${idx}`} style={{ color: g.severity === 'danger' ? '#f08080' : 'var(--gold)' }}>
                      • {g.adviceKo}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
