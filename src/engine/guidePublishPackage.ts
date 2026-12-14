import { formatAscendancyKo, formatClassKo } from '../data/curatedCommunityCatalog';
import guideGemNames from '../data/guideGemNames.json';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState, Pob2CalcReport } from '../types/pob2';
import { localizePoe2NodeNameKo } from '../utils/pob2Ko';

export type PublishAudience = 'dcinside' | 'inven' | 'youtube';

export interface GuidePublishPackageOptions {
  bundle?: LoadedPob2Bundle | null;
  shareUrl?: string | null;
  pob2Code?: string | null;
  wlp2Code?: string | null;
  guideFileName?: string | null;
  league?: string;
  patch?: string;
  audience?: PublishAudience;
}

export interface CreatorPublishPackage {
  headline: string;
  classKo: string;
  ascendancyKo: string;
  mainSkillLabel: string;
  dpsSummary: string;
  keystones: string[];
  notables: string[];
  skillLines: string[];
  markdown: string;
}

const gemNameKoMap = guideGemNames as Readonly<Record<string, string>>;

function fmtNum(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return Math.round(val).toLocaleString('ko-KR');
}

function formatGemLabel(
  idOrName: string,
  kind: 'active' | 'support',
  bundle?: LoadedPob2Bundle | null,
): string {
  if (kind === 'active') {
    const found = bundle?.gems.activeSkills.find((g) => g.id === idOrName);
    if (found) {
      const ko = gemNameKoMap[found.name] ?? found.nameKo;
      return ko && ko !== found.name ? `${ko} (${found.name})` : found.name;
    }
  } else {
    const found = bundle?.gems.supportGems.find((g) => g.id === idOrName);
    if (found) {
      const ko = gemNameKoMap[found.name] ?? found.nameKo;
      return ko && ko !== found.name ? `${ko} (${found.name})` : found.name;
    }
  }
  const ko = gemNameKoMap[idOrName];
  return ko ? `${ko} (${idOrName})` : idOrName;
}

function formatDpsHonest(report: Pob2CalcReport): string {
  const calc = report.calculation;
  if (calc.completeDpsAvailable) {
    return `${fmtNum(report.effectiveDps)} (전체 계산)`;
  }
  const scopedVal = calc.scopedDps.value;
  if (scopedVal !== null && Number.isFinite(scopedVal) && scopedVal > 0) {
    return `${fmtNum(scopedVal)} (제한된 계산 · ${calc.scopedDps.scope})`;
  }
  if (Number.isFinite(report.effectiveDps) && report.effectiveDps > 0) {
    return `${fmtNum(report.effectiveDps)} (부분 추정치 · 미반영 메커닉 존재)`;
  }
  return `계산 범위 제한 (${calc.scopedDps.reason ?? '일부 1.0 스킬 미계산'})`;
}

export function buildCreatorPublishPackage(
  state: Pob2BuildState,
  report: Pob2CalcReport,
  options: GuidePublishPackageOptions = {},
): CreatorPublishPackage {
  const audience: PublishAudience = options.audience ?? 'inven';
  const patch = options.patch ?? (state.patchMode === '0.5' ? '0.5' : '1.0.0');
  const league = options.league ?? '정복자 리그 1.0';
  const classKo = formatClassKo(state.classId);
  const ascendancyKo = formatAscendancyKo(state.ascendancyId);

  const activeSetup =
    state.skills.find((s) => s.id === state.activeSkillSetupId) ??
    state.skills.find((s) => s.enabled) ??
    state.skills[0];

  const mainSkillLabel = activeSetup
    ? activeSetup.nameKo || formatGemLabel(activeSetup.activeSkillId, 'active', options.bundle)
    : report.activeSkill
      ? `${gemNameKoMap[report.activeSkill.name] ?? report.activeSkill.nameKo} (${report.activeSkill.name})`
      : '주력 스킬 미지정';

  const headline = `[PoE 2 ${patch}] ${state.buildName || '빌드 가이드'} — ${classKo} · ${ascendancyKo} · ${mainSkillLabel} (Lv.${state.level})`;
  const dpsSummary = formatDpsHonest(report);

  const skillLines = state.skills
    .filter((s) => s.enabled !== false)
    .map((setup) => {
      const activeText = formatGemLabel(setup.activeSkillId, 'active', options.bundle);
      const supportsText = setup.supportIds.map((supId) => formatGemLabel(supId, 'support', options.bundle));
      const prefix = setup.id === activeSetup?.id ? '[주력] ' : '';
      return supportsText.length > 0
        ? `${prefix}${setup.nameKo || activeText} (${activeText}) ─ ${supportsText.join(' + ')}`
        : `${prefix}${setup.nameKo || activeText} (${activeText})`;
    });

  const keystones: string[] = [];
  const notables: string[] = [];
  if (options.bundle?.tree?.nodes) {
    const allNodeIds = new Set([
      ...state.allocatedNodeIds,
      ...(state.weaponSetNodes?.set1 ?? []),
      ...(state.weaponSetNodes?.set2 ?? []),
    ]);
    for (const nodeId of allNodeIds) {
      const node = options.bundle.tree.nodes[nodeId];
      if (!node) continue;
      const ko = localizePoe2NodeNameKo(node);
      const label = ko !== node.name ? `${ko} (${node.name})` : node.name;
      if (node.kind === 'keystone') keystones.push(label);
      else if (node.kind === 'ascNotable' || node.kind === 'notable') notables.push(label);
    }
  }

  const keystonesText = keystones.length > 0 ? keystones.join(', ') : '선택된 키스톤 없음 (또는 트리 데이터 미로드)';
  const notablesText = notables.slice(0, 12).join(', ') || '주요 패시브 요약 없음';
  const resText = `화 ${Math.round(report.fireResPct)}% / 냉 ${Math.round(report.coldResPct)}% / 번 ${Math.round(report.lightningResPct)}% (상한 ${Math.round(report.maxEleResPct)}%) · 카오스 ${Math.round(report.chaosResPct)}%`;
  const spiritText = `${Math.round(report.reservedSpirit)} / ${Math.round(report.totalSpirit)} (여유 ${Math.round(report.freeSpirit)})`;

  const linksBlock: string[] = [];
  if (options.shareUrl) linksBlock.push(`- 웹 프리뷰 (pobb.in 스타일): ${options.shareUrl}`);
  if (options.guideFileName) linksBlock.push(`- 인게임 .build 가이드 파일: ${options.guideFileName}`);
  if (options.pob2Code) linksBlock.push(`- PoB2 호환 코드:\n\`\`\`\n${options.pob2Code}\n\`\`\``);
  else if (options.wlp2Code) linksBlock.push(`- 레이클라스트 수첩 WLP2 코드:\n\`\`\`\n${options.wlp2Code}\n\`\`\``);

  let markdown = '';
  if (audience === 'youtube') {
    const ytLinks = [
      options.shareUrl ? `웹 프리뷰 & .build 다운로드: ${options.shareUrl}` : null,
      options.guideFileName ? `인게임 .build 파일: ${options.guideFileName}` : null,
      options.pob2Code ? `PoB2 코드: ${options.pob2Code.slice(0, 140)}${options.pob2Code.length > 140 ? '...' : ''}` : null,
    ].filter(Boolean);

    markdown = [
      headline,
      `리그: ${league} | 패치: ${patch}`,
      '',
      '[핵심 스펙 요약]',
      `- 표시 DPS: ${dpsSummary}`,
      `- 유효 생명력 (EHP): ${fmtNum(report.overallEhp)} (물리 최대 일격 ${fmtNum(report.physMaxHit)} / 원소 최대 일격 ${fmtNum(report.eleMaxHit)})`,
      `- 생명력 ${fmtNum(report.totalLife)} / 에너지 보호막 ${fmtNum(report.totalEs)}`,
      `- 저항: ${resText}`,
      `- 정신력: ${spiritText}`,
      '',
      '[스킬 및 보조 젬 링크]',
      ...(skillLines.length > 0 ? skillLines.map((l) => `• ${l}`) : ['• 등록된 스킬 링크 없음']),
      '',
      '[핵심 키스톤 · 주요 노드]',
      `• 키스톤: ${keystonesText}`,
      `• 주요 노드: ${notablesText}`,
      ...(ytLinks.length > 0 ? ['', '[빌드 링크 · 파일]', ...ytLinks] : []),
    ].join('\n');
  } else {
    const headerNote =
      audience === 'dcinside'
        ? `> **${league} (${patch})** · 레이클라스트 수첩 1클릭 공략 패키지`
        : `> **${league} (${patch})** · Wraeclast Ledger 1-Click 공략 요약`;

    markdown = [
      `## ${headline}`,
      headerNote,
      '',
      '### 1. 핵심 전투 · 생존 지표',
      '| 항목 | 수치 | 비고 |',
      '| --- | --- | --- |',
      `| 표시 DPS | **${dpsSummary}** | ${report.calculation.completeDpsAvailable ? '전체 계산' : '일부 메커닉 제외 가능'} |`,
      `| 유효 생명력 (EHP) | **${fmtNum(report.overallEhp)}** | 생존 등급: ${report.survivalGrade} |`,
      `| 최대 생명력 / ES | ${fmtNum(report.totalLife)} / ${fmtNum(report.totalEs)} | 물리 최대 일격 ${fmtNum(report.physMaxHit)} |`,
      `| 원소 · 카오스 저항 | ${resText} | 패널티 ${Math.round(report.resistPenaltyPct)}% 반영 |`,
      `| 정신력 점유 | ${spiritText} | — |`,
      '',
      '### 2. 스킬 · 보조 젬 링크',
      ...(skillLines.length > 0 ? skillLines.map((l) => `- ${l}`) : ['- 등록된 스킬 없음']),
      '',
      '### 3. 핵심 키스톤 · 주요 패시브',
      `- **키스톤**: ${keystonesText}`,
      `- **주요 노드**: ${notablesText}`,
      ...(linksBlock.length > 0 ? ['', '### 4. 빌드 코드 · 공유 링크', ...linksBlock] : []),
    ].join('\n');
  }

  return {
    headline,
    classKo,
    ascendancyKo,
    mainSkillLabel,
    dpsSummary,
    keystones,
    notables: notables.slice(0, 12),
    skillLines,
    markdown,
  };
}
