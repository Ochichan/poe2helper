/**
 * Boss Combat Survival & PoB2 MaxHit Cross-Diagnostic Engine (WP-17).
 * Compares the active build's PoB2 `MaximumHitTaken` and resistances against
 * every Pinnacle, Conquerors 1.0, Trial, and Act 1–6 boss in `bossCombatCatalog10.json`.
 */
import bossCatalogRaw from '../data/bossCombatCatalog10.json';
import type { Pob2CalcReport } from '../types/pob2';
import type { PobOutputs } from '../types/pobPrecise';

export interface BossCombatProfile {
  id: string;
  nameKo: string;
  nameEn: string;
  tier: 'pinnacle' | 'conqueror' | 'trial' | 'campaign';
  areaLevel: number;
  sheetId: string;
  damageTypes: string[];
  penetrationPct: Partial<Record<'fire' | 'cold' | 'lightning' | 'chaos', number>>;
  ailments: string[];
  recommendedRes: { fire: number; cold: number; lightning: number; chaos: number };
  recommendedMaxHit: { phys: number; fire: number; cold: number; lightning: number; chaos: number };
  verifiedBaseHitDamage: number | null;
  keyMechanicKo: string;
}

export interface BossSurvivalGap {
  metricKo: string;
  current: number;
  target: number;
  severity: 'danger' | 'caution';
  adviceKo: string;
}

export interface BossSurvivalEvaluation {
  boss: BossCombatProfile;
  grade: '안전' | '주의' | '위험';
  readinessPct: number;
  dataSource: 'pob2_precise' | 'ts_estimate';
  gaps: BossSurvivalGap[];
}

export const BOSS_COMBAT_CATALOG: readonly BossCombatProfile[] =
  (bossCatalogRaw as { bosses: BossCombatProfile[] }).bosses;

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function evaluateBossSurvival(input: {
  report?: Pob2CalcReport | null;
  preciseOutputs?: PobOutputs | null;
  tierFilter?: BossCombatProfile['tier'] | 'all';
}): BossSurvivalEvaluation[] {
  const p = input.preciseOutputs?.player;
  const r = input.report;
  const dataSource: 'pob2_precise' | 'ts_estimate' = p ? 'pob2_precise' : 'ts_estimate';

  const stats = {
    fireRes: num(p?.FireResist, r?.fireResPct ?? 0),
    coldRes: num(p?.ColdResist, r?.coldResPct ?? 0),
    lightRes: num(p?.LightningResist, r?.lightningResPct ?? 0),
    chaosRes: num(p?.ChaosResist, r?.chaosResPct ?? 0),
    physHit: num(p?.PhysicalMaximumHitTaken, r?.physMaxHit ?? 0),
    fireHit: num(p?.FireMaximumHitTaken, r?.eleMaxHit ?? 0),
    coldHit: num(p?.ColdMaximumHitTaken, r?.eleMaxHit ?? 0),
    lightHit: num(p?.LightningMaximumHitTaken, r?.eleMaxHit ?? 0),
    chaosHit: num(p?.ChaosMaximumHitTaken, r?.chaosMaxHit ?? 0),
  };

  const list =
    !input.tierFilter || input.tierFilter === 'all'
      ? BOSS_COMBAT_CATALOG
      : BOSS_COMBAT_CATALOG.filter((b) => b.tier === input.tierFilter);

  return list.map((boss) => {
    const gaps: BossSurvivalGap[] = [];
    const checks: number[] = [];

    const checkRes = (labelKo: string, cur: number, target: number, pen = 0) => {
      if (target <= 0) return;
      // Subtract boss penetration from both current and baseline cap so effective post-pen resistance is evaluated directly.
      const effectiveCur = cur - pen;
      const effectiveTarget = target - pen;
      const ratio = Math.max(0, Math.min(1, (effectiveCur + 60) / Math.max(1, effectiveTarget + 60)));
      checks.push(ratio);
      if (effectiveCur < effectiveTarget) {
        const deficit = Math.ceil(effectiveTarget - effectiveCur);
        gaps.push({
          metricKo: labelKo,
          current: Math.round(effectiveCur),
          target: effectiveTarget,
          severity: deficit >= 15 ? 'danger' : 'caution',
          adviceKo:
            pen > 0
              ? `${labelKo} ${deficit}%p 부족 (보스 관통 -${pen}% 적용 실효 ${Math.round(effectiveCur)}% / 목표 실효 ${effectiveTarget}%) — 반지·룬·최대저항 보강 권장`
              : `${labelKo} ${deficit}%p 부족 — 반지·룬·주얼로 보강 권장`,
        });
      }
    };

    const checkMaxHit = (
      labelKo: string,
      cur: number,
      target: number,
      damageKindKo: string,
      curRes = 0,
      targetRes = 0,
      pen = 0,
    ) => {
      if (!boss.damageTypes.includes(damageKindKo)) return;
      // Adjust raw 0%-penetration MaxHit to post-penetration effective MaxHit when the boss penetrates this element.
      const applyPenToMaxHit = (rawHit: number, resPct: number) => {
        if (pen <= 0 || rawHit <= 0 || resPct >= 100) return rawHit;
        const baseTaken = Math.max(0.05, 1 - resPct / 100);
        const penTaken = Math.max(0.05, 1 - (resPct - pen) / 100);
        return (rawHit * baseTaken) / penTaken;
      };
      const effectiveCur = applyPenToMaxHit(cur, curRes);
      const effectiveTarget = applyPenToMaxHit(target, targetRes);
      const ratio = effectiveTarget > 0 ? Math.max(0, Math.min(1, effectiveCur / effectiveTarget)) : 1;
      checks.push(ratio);
      if (effectiveCur < effectiveTarget * 0.95) {
        gaps.push({
          metricKo: `${labelKo} 최대 피격`,
          current: Math.round(effectiveCur),
          target: Math.round(effectiveTarget),
          severity: effectiveCur < effectiveTarget * 0.65 ? 'danger' : 'caution',
          adviceKo:
            pen > 0
              ? `${labelKo} 관통(-${pen}%) 적용 최대 피격 ${Math.round(effectiveCur).toLocaleString()} < 권장 ${Math.round(effectiveTarget).toLocaleString()} (생명력/ES·최대저항 보강)`
              : `${labelKo} 최대 피격 ${Math.round(effectiveCur).toLocaleString()} < 권장 ${Math.round(effectiveTarget).toLocaleString()} (생명력/ES·방어/최대저항 보강)`,
        });
      }
    };

    checkRes('화염 저항', stats.fireRes, boss.recommendedRes.fire, boss.penetrationPct.fire ?? 0);
    checkRes('냉기 저항', stats.coldRes, boss.recommendedRes.cold, boss.penetrationPct.cold ?? 0);
    checkRes('번개 저항', stats.lightRes, boss.recommendedRes.lightning, boss.penetrationPct.lightning ?? 0);
    checkRes('카오스 저항', stats.chaosRes, boss.recommendedRes.chaos, boss.penetrationPct.chaos ?? 0);

    checkMaxHit('물리', stats.physHit, boss.recommendedMaxHit.phys, '물리');
    checkMaxHit('화염', stats.fireHit, boss.recommendedMaxHit.fire, '화염', stats.fireRes, boss.recommendedRes.fire, boss.penetrationPct.fire ?? 0);
    checkMaxHit('냉기', stats.coldHit, boss.recommendedMaxHit.cold, '냉기', stats.coldRes, boss.recommendedRes.cold, boss.penetrationPct.cold ?? 0);
    checkMaxHit('번개', stats.lightHit, boss.recommendedMaxHit.lightning, '번개', stats.lightRes, boss.recommendedRes.lightning, boss.penetrationPct.lightning ?? 0);
    checkMaxHit('카오스', stats.chaosHit, boss.recommendedMaxHit.chaos, '카오스', stats.chaosRes, boss.recommendedRes.chaos, boss.penetrationPct.chaos ?? 0);

    const readinessPct =
      checks.length > 0 ? Math.round((checks.reduce((s, v) => s + v, 0) / checks.length) * 100) : 100;
    const hasDanger = gaps.some((g) => g.severity === 'danger');
    const grade: BossSurvivalEvaluation['grade'] =
      hasDanger || readinessPct < 70 ? '위험' : gaps.length > 0 || readinessPct < 92 ? '주의' : '안전';

    return { boss, grade, readinessPct, dataSource, gaps };
  });
}
