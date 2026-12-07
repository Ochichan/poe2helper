import type {
  CheatSheet,
  DamageKind,
  DeathAnalysis,
  DeathFinding,
  DeathLogEntry,
} from '../types/cheatsheet';
import { DAMAGE_KINDS, ELEMENTAL_KINDS } from '../types/cheatsheet';
import { deathContentLabel } from './cheatsheetEngine';

export const LEGACY_AUTO_DEATH_NOTE = '사망 감지됨 — 속성 클릭해 분류';

export function migrateDeathLogs(logs: DeathLogEntry[]): DeathLogEntry[] {
  let changed = false;
  const next = logs.map((log) => {
    if (log.mapModNote === LEGACY_AUTO_DEATH_NOTE && log.damageType === '지속피해(DoT)') {
      changed = true;
      return { ...log, damageType: '미분류' as const, mapModNote: '' };
    }
    return log;
  });
  return changed ? next : logs;
}

export interface DeathDefenceNow {
  eleResPct: number;
  eleResCapPct: number;
  chaosResPct: number;
  chaosResCapPct: number;
  physMitigationPct: number;
  physMaxHit: number;
  eleMaxHit: number;
  life: number;
  es: number;
}

export interface DeathAnalysisInput {
  logs: DeathLogEntry[];
  defence: DeathDefenceNow | null;
  mapRuns: Array<{ durationSec: number; deaths: number }>;
  /** Waystone regex option id to Korean label. */
  modLabels: Record<string, string>;
  sheets: CheatSheet[];
}

/** The waystone modifiers that deal or prolong damage over time. */
const DOT_MOD_IDS = ['ws-burn', 'ws-recov'] as const;
const NO_DEFENCE_DETAIL = '빌드 탭에 장비와 패시브를 입력하면 저항 부족분을 계산합니다.';
const POOL_SENTENCE = '저항이 상한이므로 생명력과 에너지 보호막 총량을 늘려야 합니다.';

const pct = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100));
const byCountThenLabel = (a: { count: number; labelKo: string }, b: { count: number; labelKo: string }) =>
  b.count - a.count || a.labelKo.localeCompare(b.labelKo, 'ko');

export function analyzeDeaths(input: DeathAnalysisInput): DeathAnalysis {
  const { logs, defence, mapRuns, modLabels, sheets } = input;
  const total = logs.length;
  const unclassifiedCount = logs.filter((l) => l.damageType === '미분류').length;
  const classified = total - unclassifiedCount;

  const countOf = (kind: DamageKind) => logs.filter((l) => l.damageType === kind).length;
  const byDamage = DAMAGE_KINDS.map((type) => {
    const count = countOf(type);
    return { type, count, sharePct: pct(count, classified) };
  });
  const elementalCount = logs.filter((l) => (ELEMENTAL_KINDS as readonly string[]).includes(l.damageType)).length;

  const contentCounts = new Map<string, number>();
  for (const log of logs) {
    const id = log.contentId ?? 'other';
    contentCounts.set(id, (contentCounts.get(id) ?? 0) + 1);
  }
  const byContent = [...contentCounts.entries()]
    .map(([contentId, count]) => ({
      contentId,
      labelKo: deathContentLabel(sheets, contentId),
      count,
      sharePct: pct(count, total),
    }))
    .sort(byCountThenLabel);

  const modCounts = new Map<string, number>();
  for (const log of logs) {
    for (const id of log.modIds ?? []) modCounts.set(id, (modCounts.get(id) ?? 0) + 1);
  }
  const byMod = [...modCounts.entries()]
    .map(([modId, count]) => ({ modId, labelKo: modLabels[modId] ?? modId, count }))
    .sort(byCountThenLabel);

  const mapSeconds = mapRuns.reduce((sum, r) => sum + r.durationSec, 0);
  const mapDeaths = mapRuns.reduce((sum, r) => sum + r.deaths, 0);
  const deathsPerHour = mapSeconds < 600 ? null : Math.round((mapDeaths / (mapSeconds / 3600)) * 10) / 10;

  const findings: DeathFinding[] = [];
  const base = { total, classified, unclassified: unclassifiedCount, byDamage, elementalCount, byContent, byMod, deathsPerHour };

  if (total === 0) {
    findings.push({
      id: 'empty',
      severity: 'jade',
      titleKo: '기록된 사망이 없습니다',
      detailKo: '게임 로그 감시를 켜면 사망이 자동으로 쌓입니다.',
    });
    return { ...base, findings };
  }

  if (unclassifiedCount > 0) {
    findings.push({
      id: 'classify',
      severity: 'gold',
      titleKo: `미분류 사망 ${unclassifiedCount}회`,
      detailKo: '게임의 사망 요약 화면에서 가장 많이 받은 피해 속성을 골라 주세요. 피해 속성 진단에는 분류한 기록만 반영됩니다.',
      action: { kind: 'classify' },
    });
  }

  if (classified < 3) {
    findings.push({
      id: 'need-more',
      severity: 'jade',
      titleKo: '진단까지 기록이 더 필요합니다',
      detailKo: `분류한 사망이 ${classified}회입니다. 3회부터 피해 속성별 취약점을 진단합니다.`,
    });
  } else {
    const fire = countOf('화염');
    const cold = countOf('냉기');
    const lightning = countOf('번개');
    const chaos = countOf('카오스');
    const phys = countOf('물리');
    const dot = countOf('지속피해(DoT)');

    if (elementalCount >= 2 && elementalCount / classified >= 0.3) {
      const head = `분류한 사망 ${classified}회 중 ${elementalCount}회가 원소 피해입니다.`;
      if (!defence) {
        findings.push({
          id: 'ele-res',
          severity: 'gold',
          titleKo: `원소 피해 사망 ${elementalCount}회`,
          detailKo: NO_DEFENCE_DETAIL,
          action: { kind: 'build', focus: 'ele' },
        });
      } else if (defence.eleResPct < defence.eleResCapPct) {
        findings.push({
          id: 'ele-res',
          severity: 'crimson',
          titleKo: `원소 저항 ${defence.eleResPct}%, 상한까지 ${defence.eleResCapPct - defence.eleResPct}% 부족`,
          detailKo: `${head} 화염 ${fire}회, 냉기 ${cold}회, 번개 ${lightning}회.`,
          action: { kind: 'build', focus: 'ele' },
        });
      } else {
        findings.push({
          id: 'ele-pool',
          severity: 'gold',
          titleKo: `원소 저항은 상한 ${defence.eleResCapPct}%, 원소 한 방 한계 ${defence.eleMaxHit.toLocaleString('ko-KR')}`,
          detailKo: `${head} ${POOL_SENTENCE}`,
          action: { kind: 'build', focus: 'pool' },
        });
      }
    }

    if (chaos >= 2 && chaos / classified >= 0.25) {
      const head = `분류한 사망 ${classified}회 중 ${chaos}회가 카오스 피해입니다.`;
      if (!defence) {
        findings.push({
          id: 'chaos-res',
          severity: 'gold',
          titleKo: `카오스 피해 사망 ${chaos}회`,
          detailKo: NO_DEFENCE_DETAIL,
          action: { kind: 'build', focus: 'chaos' },
        });
      } else if (defence.chaosResPct < defence.chaosResCapPct) {
        findings.push({
          id: 'chaos-res',
          severity: defence.chaosResPct < 0 ? 'crimson' : 'gold',
          titleKo: `카오스 저항 ${defence.chaosResPct}% (상한 ${defence.chaosResCapPct}%)`,
          detailKo: head,
          action: { kind: 'build', focus: 'chaos' },
        });
      } else {
        findings.push({
          id: 'chaos-res',
          severity: 'gold',
          titleKo: `카오스 저항은 상한 ${defence.chaosResCapPct}%`,
          detailKo: `${head} ${POOL_SENTENCE}`,
          action: { kind: 'build', focus: 'pool' },
        });
      }
    }

    if (phys >= 2 && phys / classified >= 0.25) {
      findings.push({
        id: 'phys',
        severity: 'gold',
        titleKo: defence
          ? `물리 피해 감소 ${defence.physMitigationPct}%, 물리 한 방 한계 ${defence.physMaxHit.toLocaleString('ko-KR')}`
          : `물리 피해 사망 ${phys}회`,
        detailKo: defence ? `분류한 사망 ${classified}회 중 ${phys}회가 물리 피해입니다.` : NO_DEFENCE_DETAIL,
        action: { kind: 'build', focus: 'phys' },
      });
    }

    const repeated = byMod.filter((m) => m.count >= 2).slice(0, 3);

    if (dot >= 2 && dot / classified >= 0.25) {
      // When the repeated-modifier finding below already offers a regex for these same modifiers,
      // a second button would save an identical quickslot.
      const covered = DOT_MOD_IDS.every((id) => repeated.some((m) => m.modId === id));
      findings.push({
        id: 'dot',
        severity: 'gold',
        titleKo: `지속 피해 사망 ${dot}회`,
        detailKo: '장판과 상태 이상에서 죽고 있습니다. 불타는 지대와 회복 속도 감소 지도를 정규식으로 걸러 내세요.',
        ...(covered ? {} : { action: { kind: 'regex' as const, modIds: [...DOT_MOD_IDS] } }),
      });
    }

    if (repeated.length > 0) {
      findings.push({
        id: 'mods',
        severity: 'gold',
        titleKo: `사망과 겹친 지도 속성 ${repeated.length}개`,
        detailKo: repeated.map((m) => `${m.labelKo} ${m.count}회`).join(', '),
        action: { kind: 'regex', modIds: repeated.map((m) => m.modId) },
      });
    }
  }

  const top = byContent[0];
  if (total >= 3 && top && sheets.some((s) => s.id === top.contentId) && top.count >= 2 && top.sharePct >= 30) {
    findings.push({
      id: 'content',
      severity: 'gold',
      titleKo: `${top.labelKo}에서 ${top.count}회 사망`,
      detailKo: '이 콘텐츠의 위험 요소 목록을 다시 확인하세요.',
      action: { kind: 'cheatsheet', sheetId: top.contentId },
    });
  }

  return { ...base, findings };
}
