import guideGemNames from '../data/guideGemNames.json';
import officialGemIds from '../data/officialGemIds.json';
import { POE2_ITEM_BASES } from '../data/poe2ItemCatalog';
import { OFFICIAL_LAUNCH_SKILL_GEMS, OFFICIAL_LAUNCH_SUPPORT_GEMS } from '../data/officialLaunchGemCatalog';
import { officialGemId } from '../engine/guideExport';
import type { AiChatMessage } from '../types/ai';
import type { AiToolExecutionResult } from './toolRegistry';

type RunTool = (name: string, args: Record<string, unknown>) => Promise<AiToolExecutionResult>;

export interface LocalBuildAuthoringParams {
  userText: string;
  history: readonly Pick<AiChatMessage, 'content'>[];
  runTool: RunTool;
}

export interface LocalBuildAuthoringResult {
  content: string;
}

function completion(result: AiToolExecutionResult): LocalBuildAuthoringResult {
  if (!result.ok) return { content: `요청을 실행하지 못했습니다: ${result.summaryKo}` };
  const data = result.data && typeof result.data === 'object' ? result.data as Record<string, unknown> : {};
  const files = Array.isArray(data.files) ? data.files.filter((file): file is string => typeof file === 'string') : [];
  const warnings = Array.isArray(data.warnings)
    ? data.warnings.filter((warning): warning is string => typeof warning === 'string' && Boolean(warning.trim()))
    : [];
  const browser = data.destination === 'browser';
  return {
    content: files.length > 0
      ? [
          browser
            ? `브라우저에 .build 다운로드를 요청했습니다. 브라우저가 저장 위치를 선택합니다.\n\n${files.map((file) => `- ${file.split(/[\\/]/).at(-1)}`).join('\n')}`
            : `실제 .build 파일을 저장했습니다.\n\n${files.map((file) => `- ${file}`).join('\n')}`,
          warnings.length > 0 ? `변환 경고:\n${warnings.map((warning) => `- ${warning}`).join('\n')}` : '',
        ].filter(Boolean).join('\n\n')
      : result.summaryKo,
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasAffirmativeAuthoringIntent(text: string) {
  // Evaluate the outer request; examples and JSON payloads may themselves contain commands.
  const q = text.replace(/```[\s\S]*?```|`[^`]*`|"[^"]*"|“[^”]*”|‘[^’]*’/g, ' ').toLowerCase();
  if (/(?:설명|해석|번역|요약)(?:만)?\s*(?:해|하)|(?:라는|이라는)\s*(?:예시|문장|뜻)|(?:게|것이|건)\s*아니|\b(?:explain|translate|summarize)\b/i.test(q)) return false;
  if (/(?:하지\s*마|하지\s*말|말고|말아\s*줘|금지|취소|방법만|설명만)|\b(?:do\s+not|don't|dont|never|without\s+(?:saving|changing|exporting)|no\s+changes?)\b/i.test(q)) {
    return false;
  }
  if (/(?:바꿔|변경|수정|설정|저장|내보내|만들|생성|실행|적용)(?:해)?도\s*(?:될|되나|괜찮)|(?:오를까|좋을까|어떨까|될까)|\b(?:should\s+i|can\s+i|would\s+changing|what\s+if)\b/i.test(q)) {
    return false;
  }
  const koreanRequest = /(?:변경|수정|설정|적용|저장|내보내|실행)(?:해\s*(?:줘|주세요|줄래|주실래)?|하라|하세요)|(?:바꿔|만들어|생성해)(?:\s*(?:줘|주세요|줄래|주실래|라))/i;
  const englishRequest = /\bplease\s+(?:export|save|create|make|change|update|set|apply|run|execute)\b|\b(?:can|could|would)\s+you\s+(?:export|save|create|make|change|update|set|apply|run|execute)\b|^\s*(?:export|save|create|make|change|update|set|apply|run|execute)\b/i;
  return koreanRequest.test(q) || englishRequest.test(q);
}

function jsonArray(text: string): unknown[] | null {
  const candidates = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((match) => match[1]);
  const first = text.indexOf('[');
  const last = text.lastIndexOf(']');
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // A different history message may contain the complete official JSON array.
    }
  }
  return null;
}

function jsonObject(text: string): Record<string, unknown> | null {
  const candidates = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((match) => match[1]);
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (record(parsed)) return parsed;
    } catch {
      // Only a complete JSON command is actionable offline.
    }
  }
  return null;
}

function safeFileStem(value: string) {
  // oxlint-disable-next-line no-control-regex -- Strip control bytes from exported filenames.
  const stem = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '').trim();
  return stem || 'guide';
}

const rangerExampleStages = [
  { label: '1막', range: [1, 15] as [number, number], note: '초반 활의 물리 피해와 공격 속도를 우선하고 생명력 장비를 갱신합니다.' },
  { label: '2막', range: [16, 25] as [number, number], note: 'Lightning Arrow 링크를 유지하며 원소 저항과 이동 속도를 보강합니다.' },
  { label: '3막', range: [26, 35] as [number, number], note: '활 피해를 다시 갱신하고 생명력·저항 장비를 함께 맞춥니다.' },
  { label: '4막', range: [36, 45] as [number, number], note: 'Deadeye 전직 진행에 맞춰 투사체 운용과 방어를 점검합니다.' },
  { label: '5막', range: [46, 55] as [number, number], note: '저항 페널티에 대비해 장비 저항과 생명력을 우선합니다.' },
  { label: '6막', range: [56, 64] as [number, number], note: '최종 캠페인 구간용 활과 방어구를 갱신하고 저항을 복구합니다.' },
  { label: '최종본', range: [65, 100] as [number, number], note: '엔드게임 진입용 활·생명력·저항 목표를 단계적으로 올립니다.' },
] as const;

const suppliedGemCandidates = (() => {
  const gems = new Map<string, { id: string; kind: 'active' | 'support'; names: string[] }>();
  for (const gem of [...OFFICIAL_LAUNCH_SKILL_GEMS, ...OFFICIAL_LAUNCH_SUPPORT_GEMS]) {
    gems.set(gem.id, { id: gem.id, kind: gem.kind === 'skill' ? 'active' : 'support', names: [gem.nameEn, gem.nameKo] });
  }
  const verifiedNames = guideGemNames as Readonly<Record<string, string>>;
  for (const [appId, metadataId] of Object.entries(officialGemIds as Readonly<Record<string, string>>)) {
    const support = appId.startsWith('Support');
    const display = appId.replace(/^Support/, '').replace(/Player(?:Two|Three|Four)?$/, '')
      .replace(/([a-z\d])([A-Z])/g, '$1 $2');
    const existing = gems.get(metadataId);
    const names = [...new Set([...(existing?.names ?? []), display, verifiedNames[display]].filter(Boolean))];
    gems.set(metadataId, { id: metadataId, kind: support ? 'support' : 'active', names });
  }
  return [...gems.values()];
})();

function suppliedStageSkills(text: string, range: [number, number]) {
  const normalized = text.toLocaleLowerCase();
  const mentioned = (name: string) => {
    const needle = name.trim().toLocaleLowerCase();
    if (!needle) return false;
    let from = 0;
    while (from < normalized.length) {
      const index = normalized.indexOf(needle, from);
      if (index < 0) return false;
      from = index + needle.length;
      const before = normalized[index - 1] ?? ' ';
      const after = normalized[index + needle.length] ?? ' ';
      if (/[\p{L}\p{N}_]/u.test(before) || /[\p{L}\p{N}_]/u.test(after)) continue;
      const prefix = normalized.slice(Math.max(0, index - 48), index);
      const suffix = normalized.slice(index + needle.length, index + needle.length + 32);
      const negated = /(?:do\s+not|don't|dont|never|avoid|without|not|no)\s+(?:\w+\s+){0,2}$/i.test(prefix) ||
        /^\s*(?:사용\s*(?:하지\s*마|금지)|금지|제외|빼)/i.test(suffix);
      if (!negated) return true;
    }
    return false;
  };
  const active = suppliedGemCandidates.filter((gem) => gem.kind === 'active' && gem.names.some(mentioned));
  const supports = suppliedGemCandidates.filter((gem) => gem.kind === 'support' && gem.names.some(mentioned));
  return active.map((gem) => ({
    id: gem.id,
    support_skills: active.length === 1 ? supports.map((support) => support.id) : [],
    level_interval: range,
    additional_text: text,
  }));
}

function rangerExampleGuides(stageNotes: ReadonlyMap<string, string> = new Map()) {
  const skill = officialGemId('LightningArrowPlayer');
  const support = officialGemId('SupportPiercePlayer');
  const bow = POE2_ITEM_BASES.find((base) => base.id === 'base-dualstring-bow' && base.slotId === 'weapon');
  if (!skill || !support || !bow) return null;
  return rangerExampleStages.map(({ label, range, note }, index) => {
    const supplied = stageNotes.get(label);
    const stageNote = supplied?.trim() || note;
    if (supplied?.trim()) {
      const skills = suppliedStageSkills(stageNote, range);
      return {
        file: `${String(index + 1).padStart(2, '0')}-${label}-레인저-원문.build`,
        guide: {
          name: `1.0 레인저 ${label} 제공 원문`,
          description: `제공된 ${label} 원문을 그대로 보존합니다. 레벨 구간 ${range[0]}–${range[1]}은 예시입니다. 인식된 출시 젬만 구조화했으며, 인식되지 않은 스킬·장비는 아래 원문으로만 전달됩니다.\n${stageNote}`,
          author: 'Wraeclast Ledger',
          class: 'Ranger',
          ascendancy: 'Deadeye',
          passives: [],
          skills,
          inventory_slots: [],
        },
      };
    }
    return {
      file: `${String(index + 1).padStart(2, '0')}-${label}-레인저-예시.build`,
      guide: {
        name: `1.0 레인저 Deadeye ${label} 예시`,
        description: `설명용 진행 예시 · 레벨 구간 ${range[0]}–${range[1]}은 예시이며 실제 드롭·퀘스트 진행에 맞게 조정하세요.\n${stageNote}`,
        author: 'Wraeclast Ledger',
        class: 'Ranger',
        ascendancy: 'Deadeye',
        passives: [],
        skills: [{
          id: skill,
          support_skills: [support],
          level_interval: range,
          additional_text: `${label} 예시 · Lightning Arrow + Pierce I · ${stageNote}`,
        }],
        inventory_slots: [
          {
            inventory_id: 'Weapon1',
            level_interval: range,
            additional_text: `${bow.nameEn} 계열 활 예시 (${bow.id}) · ${stageNote}`,
          },
          {
            inventory_id: 'BodyArmour1',
            level_interval: range,
            additional_text: `${label} 예시 · 생명력과 부족한 원소 저항을 우선합니다.`,
          },
        ],
      },
    };
  });
}

function extractStageNotes(texts: readonly string[]) {
  const notes = new Map<string, string>();
  const heading = /^\s*#{0,6}\s*(?:(?:act)\s*([1-6])|(?:제\s*)?([1-6])\s*막|(final|end\s*game|endgame|최종(?:본)?))\s*(?:[:：-]\s*(.*))?\s*$/i;
  for (const text of texts) {
    let active: string | null = null;
    let lines: string[] = [];
    const flush = () => {
      const prose = lines.join('\n').trim();
      if (active && prose) notes.set(active, prose.slice(0, 2000));
      lines = [];
    };
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(heading);
      if (match) {
        flush();
        active = match[1] || match[2] ? `${match[1] ?? match[2]}막` : '최종본';
        if (match[4]?.trim()) lines.push(match[4].trim());
      } else if (active) {
        lines.push(line);
      }
    }
    flush();
  }
  return notes;
}

function sevenGuideFiles(value: unknown[]): { guides?: Array<{ file: string; guide: Record<string, unknown> }>; error?: string } {
  if (value.length !== 7) return { error: '1~6막과 최종본의 실제 공식 JSON 7개가 모두 있어야 내보낼 수 있습니다.' };
  const guides: Array<{ file: string; guide: Record<string, unknown> }> = [];
  for (const [index, item] of value.entries()) {
    if (!record(item)) return { error: '각 초안은 공식 가이드 JSON 객체여야 합니다.' };
    const guide = record(item.guide) ? item.guide : item;
    if (typeof guide.name !== 'string' || !guide.name.trim()) return { error: '각 공식 가이드 JSON에는 서로 구분되는 name이 필요합니다.' };
    const providedFile = typeof item.file === 'string' ? item.file : undefined;
    guides.push({
      file: providedFile ?? `${String(index + 1).padStart(2, '0')}-${safeFileStem(guide.name)}.build`,
      guide,
    });
  }
  if (new Set(guides.map(({ file }) => file.toLowerCase())).size !== guides.length ||
      new Set(guides.map(({ guide }) => JSON.stringify(guide))).size !== guides.length) {
    return { error: '서로 다른 실제 초안 7개가 필요합니다. 같은 빌드를 복제해 누락된 막을 대신하지 않습니다.' };
  }
  const labels = guides.map(({ file, guide }) => `${file} ${guide.name} ${typeof guide.description === 'string' ? guide.description : ''}`);
  for (let act = 1; act <= 6; act++) {
    const covered = labels.some((label) => new RegExp(`(?:act\\s*${act}(?:\\b|막)|제?\\s*${act}\\s*막)`, 'i').test(label));
    if (!covered) return { error: `${act}막 공식 JSON 초안이 없어 내보내지 않았습니다.` };
  }
  if (!labels.some((label) => /(?:최종|final|end\s*game|endgame)/i.test(label))) {
    return { error: '최종본 공식 JSON 초안이 없어 내보내지 않았습니다.' };
  }
  return { guides };
}

function looksLikeGuideDraftArray(value: unknown[] | null): value is unknown[] {
  if (!value?.length) return false;
  return value.every((item) => {
    if (!record(item)) return false;
    const guide = record(item.guide) ? item.guide : item;
    return typeof guide.name === 'string' && Boolean(guide.name.trim());
  });
}

export async function runLocalBuildAuthoring(
  { userText, history, runTool }: LocalBuildAuthoringParams,
): Promise<LocalBuildAuthoringResult | null> {
  if (!hasAffirmativeAuthoringIntent(userText)) return null;
  const q = userText.toLowerCase();
  if (/run_build_action/i.test(userText)) {
    const command = jsonObject(userText);
    if (!command || typeof command.action !== 'string' || !command.action.startsWith('build.') ||
        (command.args !== undefined && !record(command.args))) {
      return { content: 'run_build_action에는 정확한 build.* action과 JSON args 객체가 필요합니다.' };
    }
    return completion(await runTool('run_build_action', {
      action: command.action,
      ...(command.args === undefined ? {} : { args: command.args }),
    }));
  }
  const wantsDraftExport = /(?:1\s*[~-]\s*6\s*막|1막|act\s*1|7\s*개)/i.test(q)
    && /(?:최종|final|end\s*game)/i.test(q)
    && /\.build|빌드\s*파일/i.test(q) && /(?:만들|생성|저장|내보내)/i.test(q);
  if (wantsDraftExport) {
    const source = [userText, ...[...history].reverse().map((message) => message.content)]
      .map(jsonArray).find(looksLikeGuideDraftArray);
    if (source) {
      const batch = sevenGuideFiles(source);
      if (!batch.guides) return { content: batch.error ?? '공식 JSON 초안을 확인해 주세요.' };
      return completion(await runTool('export_build_guides', { guides: batch.guides }));
    }
    if (!/(?:레인저|ranger)/i.test(q)) {
      return { content: '실제 공식 JSON 7개가 없을 때는 예시를 만들 클래스와 전직을 명확히 지정해 주세요. 아직 파일을 만들지 않았습니다.' };
    }
    const stageNotes = extractStageNotes([...history.map((message) => message.content), userText]);
    const stageLabels = rangerExampleStages.map(({ label }) => label);
    const missingStages = stageLabels.filter((label) => !stageNotes.has(label));
    if (/(?:위(?:의)?|above|reproduce|복원|그대로)/i.test(q) && stageNotes.size > 0 && missingStages.length > 0) {
      return { content: `위 내용을 그대로 재현하려면 다음 단계 원문이 누락되어 있습니다: ${missingStages.join(', ')}. 예시로 대신하지 않았습니다.` };
    }
    const examples = rangerExampleGuides(stageNotes);
    if (!examples) return { content: '1.0 레인저 예시의 젬·보조 젬·활 ID를 출시 데이터에서 확인하지 못해 내보내지 않았습니다.' };
    const result = completion(await runTool('export_build_guides', { guides: examples }));
    const scope = stageNotes.size === stageLabels.length
      ? '제공된 7개 단계 원문을 보존하고 인식된 출시 젬만 구조화했습니다. 인식되지 않은 스킬·장비는 원문으로만 전달됩니다.'
      : stageNotes.size > 0
        ? `제공된 단계 원문 ${stageNotes.size}개를 보존했고, 나머지는 명시적인 설명용 진행 예시입니다.`
        : '이 7개 파일은 제공된 커스텀 계획의 복원이 아니라 출시 데이터로 검증한 설명용 진행 예시입니다.';
    return { content: `${result.content}\n\n${scope}` };
  }
  const wantsRangerSample = /(?:레인저|ranger)/i.test(q) && /(?:샘플|예제|demo)/i.test(q)
    && /\.build|빌드\s*파일/i.test(q) && /(?:만들|생성|저장|내보내)/i.test(q);
  if (wantsRangerSample) {
    const result = await runTool('export_build_guides', { guides: [{
      file: 'Wraeclast-Ledger-1.0-Ranger-Deadeye-Lightning-Arrow.build',
      guide: {
        name: 'Wraeclast Ledger 1.0 Ranger Deadeye Lightning Arrow',
        description: '1.0 Ranger / Deadeye (Ranger1) · Lightning Arrow + Pierce I · levels 1–40.',
        author: 'Wraeclast Ledger',
        class: 'Ranger',
        ascendancy: 'Deadeye',
        skills: [{
          id: 'LightningArrowPlayer',
          support_skills: ['SupportPiercePlayer'],
          level_interval: [1, 40],
          additional_text: 'Lightning Arrow + Pierce I',
        }],
        passives: [],
        inventory_slots: [{
          inventory_id: 'Weapon1',
          level_interval: [1, 40],
          additional_text: '물리 피해와 공격 속도가 있는 활을 사용하세요.',
        }],
      },
    }] });
    return completion(result);
  }

  const wantsExport = /\.build|빌드\s*파일/i.test(q) && /(?:만들|생성|저장|내보내)/i.test(q);
  const source = /(?:편집|editor)/i.test(q)
    ? 'editor'
    : /(?:작업대|workstation|현재\s*(?:빌드|캐릭터))/i.test(q)
      ? 'workstation'
      : /가이드/i.test(q) ? 'editor' : null;

  const slotMatchers: Array<[RegExp, string]> = [
    [/(?:보조\s*무기|오프핸드)/i, 'offhand'],
    [/(?:갑옷|방어구|body\s*armou?r)/i, 'body_armour'],
    [/(?:투구|헬멧)/i, 'helmet'],
    [/장갑/i, 'gloves'],
    [/장화/i, 'boots'],
    [/목걸이/i, 'amulet'],
    [/(?:두\s*번째|2번|오른쪽)\s*반지/i, 'ring_2'],
    [/반지/i, 'ring_1'],
    [/허리띠/i, 'belt'],
    [/무기/i, 'weapon'],
  ];
  const missing: string[] = [];
  const skillPatch: Record<string, unknown> = {};
  const skillLevelMentioned = /(?:스킬|젬)\s*레벨/i.test(q);
  const qualityMentioned = /퀄리티/i.test(q);
  const activeSkillMentioned = /스킬\s*(?:id)/i.test(q);
  const supportsExplicitIdMentioned = /보조\s*젬\s*(?:id|아이디)/i.test(q);
  const supportsMentioned = /보조\s*젬/i.test(q);
  const skillLevel = q.match(/(?:스킬|젬)\s*레벨(?:을|를)?\s*(\d+)/i)?.[1];
  const quality = q.match(/퀄리티(?:를|을)?\s*(\d+)/i)?.[1];
  const activeSkillId = userText.match(/스킬\s*(?:id)?(?:을|를|는)?\s*([A-Z][A-Za-z0-9_]*Player)\b/i)?.[1];
  const supportIds = supportsMentioned
    ? [...userText.matchAll(/\b(Support[A-Za-z0-9_]*Player)\b/g)].map((match) => match[1])
    : [];
  if (skillLevelMentioned) {
    if (skillLevel === undefined) missing.push('스킬 레벨 값');
    else skillPatch.gemLevel = Number(skillLevel);
  }
  if (qualityMentioned) {
    if (quality === undefined) missing.push('퀄리티 값');
    else skillPatch.quality = Number(quality);
  }
  if (activeSkillMentioned) {
    if (activeSkillId === undefined) missing.push('스킬 내부 ID');
    else skillPatch.activeSkillId = activeSkillId;
  }
  if (supportsMentioned) {
    if (supportIds.length > 0) skillPatch.supportIds = [...new Set(supportIds)];
    else if (supportsExplicitIdMentioned) missing.push('보조 젬 내부 ID');
  }
  if ((typeof skillPatch.gemLevel === 'number' && (skillPatch.gemLevel < 1 || skillPatch.gemLevel > 40)) ||
      (typeof skillPatch.quality === 'number' && (skillPatch.quality < 0 || skillPatch.quality > 40))) {
    return { content: '젬 레벨은 1~40, 퀄리티는 0~40 범위로 지정해 주세요.' };
  }

  const gearStat = /물리\s*(?:피해|데미지)|공격\s*속도|치명타(?:\s*확률)?|아이템\s*레벨|방어도|회피|에너지\s*보호막|정신력/i;
  const gearActions: Array<{ action: string; args: Record<string, unknown> }> = [];
  const mentions = slotMatchers.flatMap(([pattern, slot]) =>
    [...q.matchAll(new RegExp(pattern.source, 'gi'))].map(m => ({ slot, pos: m.index, end: m.index + m[0].length })))
    .sort((a, b) => a.pos - b.pos || b.end - a.end);
  const slots = mentions.filter((m, i) => !mentions.slice(0, i).some(earlier => earlier.end > m.pos));
  if (gearStat.test(q) && slots.length === 0) missing.push('장비 슬롯');
  if (slots.length > 1 && gearStat.test(q.slice(0, slots[0].pos))) missing.push('슬롯별 장비 수치');
  for (const [i, item] of slots.entries()) {
    if (!gearStat.test(q)) break;
    const part = slots.length === 1 ? q : q.slice(item.pos, slots[i + 1]?.pos);
    if (!gearStat.test(part)) { missing.push(`${item.slot} 수치`); continue; }
    const gearPatch: Record<string, unknown> = {};
    const physicalMentioned = /물리\s*(?:피해|데미지)/i.test(part);
    const physical = part.match(/물리\s*(?:피해|데미지)(?:를|을)?\s*(\d+(?:\.\d+)?)\s*[-~]\s*(\d+(?:\.\d+)?)/i);
    const gearValues = [
      ['attacksPerSec', /공격\s*속도/i, part.match(/공격\s*속도(?:를|을)?\s*(\d+(?:\.\d+)?)/i)?.[1], '공격 속도 값'],
      ['weaponCritPct', /치명타(?:\s*확률)?/i, part.match(/치명타(?:\s*확률)?(?:를|을)?\s*(\d+(?:\.\d+)?)\s*%?/i)?.[1], '치명타 값'],
      ['itemLevel', /아이템\s*레벨/i, part.match(/아이템\s*레벨(?:을|를)?\s*(\d+)/i)?.[1], '아이템 레벨 값'],
      ['armour', /방어도/i, part.match(/방어도(?:를|을)?\s*(\d+(?:\.\d+)?)/i)?.[1], '방어도 값'],
      ['evasion', /회피/i, part.match(/회피(?:를|을)?\s*(\d+(?:\.\d+)?)/i)?.[1], '회피 값'],
      ['energyShield', /에너지\s*보호막/i, part.match(/에너지\s*보호막(?:을|를)?\s*(\d+(?:\.\d+)?)/i)?.[1], '에너지 보호막 값'],
      ['spirit', /정신력/i, part.match(/정신력(?:을|를)?\s*(\d+(?:\.\d+)?)/i)?.[1], '정신력 값'],
    ] as const;
    if (physicalMentioned) {
      if (!physical) missing.push('물리 피해 최소-최대 값');
      else { gearPatch.physMin = Number(physical[1]); gearPatch.physMax = Number(physical[2]); }
    }
    for (const [field, pattern, value, label] of gearValues) {
      if (!pattern.test(part)) continue;
      if (value === undefined) missing.push(label);
      else gearPatch[field] = Number(value);
    }
    if (Object.values(gearPatch).some((value) => typeof value === 'number' && (!Number.isFinite(value) || value < 0)) ||
        (typeof gearPatch.physMin === 'number' && typeof gearPatch.physMax === 'number' && gearPatch.physMin > gearPatch.physMax) ||
        gearPatch.attacksPerSec === 0) {
      return { content: '장비 수치는 0 이상의 유효한 값이어야 하며 최소 피해는 최대 피해보다 클 수 없습니다.' };
    }
    gearActions.push({ action: 'build.gear.update', args: { slot: item.slot, patch: gearPatch } });
  }

  const buildPatch: Record<string, unknown> = {};
  const enemyLevelMentioned = /적\s*레벨/i.test(q);
  const enemyResistanceMentioned = /적\s*(?:원소\s*)?저항/i.test(q);
  const enemyHitMentioned = /적\s*피격\s*피해/i.test(q);
  const enemyLevel = q.match(/적\s*레벨(?:을|를)?\s*(\d+)/i)?.[1];
  const enemyResistance = q.match(/적\s*(?:원소\s*)?저항(?:을|를)?\s*(-?\d+(?:\.\d+)?)\s*%?/i)?.[1];
  const enemyHitDamage = q.match(/적\s*피격\s*피해(?:를|을)?\s*(\d+(?:\.\d+)?)/i)?.[1];
  if (enemyLevelMentioned) {
    if (enemyLevel === undefined) missing.push('적 레벨 값');
    else buildPatch.enemyLevel = Number(enemyLevel);
  }
  if (enemyResistanceMentioned) {
    if (enemyResistance === undefined) missing.push('적 저항 값');
    else buildPatch.enemyResPct = Number(enemyResistance);
  }
  const configPatch = enemyHitMentioned && enemyHitDamage !== undefined ? { enemyHitDamage: Number(enemyHitDamage) } : null;
  if (enemyHitMentioned && enemyHitDamage === undefined) missing.push('적 피격 피해 값');
  if ((typeof buildPatch.enemyLevel === 'number' && (buildPatch.enemyLevel < 1 || buildPatch.enemyLevel > 100)) ||
      (configPatch && (!Number.isFinite(configPatch.enemyHitDamage) || configPatch.enemyHitDamage < 0))) {
    return { content: '적 레벨은 1~100, 피격 피해는 0 이상의 값으로 지정해 주세요.' };
  }

  const hasSkill = Object.keys(skillPatch).length > 0;
  const hasGear = gearActions.length > 0;
  const hasBuildConfig = Object.keys(buildPatch).length > 0;
  const hasConcreteEdit = hasSkill || hasGear || hasBuildConfig || Boolean(configPatch);
  const hasExplicitScalarField =
    skillLevelMentioned ||
    qualityMentioned ||
    activeSkillMentioned ||
    supportsExplicitIdMentioned ||
    enemyLevelMentioned ||
    enemyResistanceMentioned ||
    enemyHitMentioned;
  const looksLikeAdviceQuery =
    !hasExplicitScalarField &&
    /(?:추천|올려|올리|부족|어떻게|뭐\s*써|뭘\s*써|최적화|진단|개선)/.test(q) &&
    !/(?:Item Class:|Rarity:|아이템 종류:|희귀도:)/i.test(userText);
  if (!hasConcreteEdit && !wantsExport && looksLikeAdviceQuery) return null;
  if (missing.length > 0) return { content: `변경 전에 다음 값을 명확히 지정해 주세요: ${[...new Set(missing)].join(', ')}. 아직 아무것도 변경하지 않았습니다.` };
  if (!hasConcreteEdit && !wantsExport) return null;
  if (wantsExport && !source) return { content: '내보낼 대상을 현재 작업대 빌드 또는 편집 중인 가이드로 명확히 지정해 주세요. 아직 아무것도 변경하지 않았습니다.' };

  const actions: Array<{ action: string; args: Record<string, unknown> }> = [];
  if (hasSkill) {
    const workspace = await runTool('run_build_action', { action: 'build.workspace.get', args: {} });
    if (!workspace.ok) return completion(workspace);
    const data = record(workspace.data) ? workspace.data : {};
    if (typeof data.activeSkillSetupId !== 'string' || !data.activeSkillSetupId) {
      return { content: '활성 스킬 세팅을 찾지 못해 아무것도 변경하지 않았습니다.' };
    }
    actions.push({ action: 'build.skill.update', args: { setup: data.activeSkillSetupId, patch: skillPatch } });
  }
  actions.push(...gearActions);
  if (hasBuildConfig) actions.push({ action: 'build.set', args: { patch: buildPatch } });
  if (configPatch) actions.push({ action: 'build.config.set', args: { patch: configPatch } });

  let applied = 0;
  for (const action of actions) {
    const result = await runTool('run_build_action', action);
    if (!result.ok) {
      return { content: `${applied}개 변경 적용 후 ${action.action} 실행에 실패했습니다: ${result.summaryKo}` };
    }
    applied++;
  }
  if (wantsExport && source) {
    const file = userText.match(/[\p{L}\p{N}_.-]+\.build/iu)?.[0];
    const exported = completion(await runTool('export_build_guides', { source, ...(file ? { file } : {}) }));
    return { content: `${applied > 0 ? `요청한 빌드 변경 ${applied}개를 적용 완료했습니다.\n\n` : ''}${exported.content}` };
  }
  const onlyCombat = !hasSkill && !hasGear && (hasBuildConfig || configPatch);
  return { content: `${onlyCombat ? '전투 설정' : '요청한 빌드 변경'} ${applied}개를 적용 완료했습니다.` };
}
