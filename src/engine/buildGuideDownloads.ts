import type { OfficialBuildGuide, OfficialBuildSkill, OfficialBuildSupport } from '../data/buildData';
import { classForGuideAscendancy, parseOfficialBuildJson, serializeOfficialBuildJson } from './buildCalcEngine';
import { officialGemId, officialGuideFromWorkstation } from './guideExport';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState } from '../types/pob2';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fileName(value: unknown, title: string) {
  const stem = value === undefined ? title.replace(/[<>:"/\\|?*]/g, '-').trim() : value;
  if (typeof stem !== 'string') throw new Error('file에는 파일 이름을 입력하세요.');
  const base = stem.replace(/\.build$/i, '');
  if (!base || base.startsWith('.') || /[. ]$/.test(base) || /[<>:"/\\|?*]/.test(base) ||
    [...base].some(c => c.charCodeAt(0) < 32) || /^(?:CON|NUL|PRN|AUX|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])(?:\.|$)/i.test(base)) {
    throw new Error('file에는 경로 없이 유효한 .build 파일 이름을 입력하세요.');
  }
  return base + '.build';
}

function nativeGem(id: string, released?: Record<string, string>) {
  if (/^Metadata\/Items\/Gems?\/[^/\s]+$/.test(id)) return id;
  const native = officialGemId(id, released);
  if (!native) throw new Error(`공식 가이드 젬 ID로 변환할 수 없습니다: ${id}`);
  return native;
}

function support(entry: string | OfficialBuildSupport, released?: Record<string, string>) {
  return typeof entry === 'string' ? nativeGem(entry, released) : { ...entry, id: nativeGem(entry.id, released) };
}

function skill(entry: string | OfficialBuildSkill, released?: Record<string, string>) {
  if (typeof entry === 'string') return nativeGem(entry, released);
  return { ...entry, id: nativeGem(entry.id, released), support_skills: entry.support_skills?.map(s => support(s, released)) };
}

const documentFields = new Set(['name', 'author', 'link', 'description', 'class', 'ascendancy', 'skills', 'inventory_slots', 'passives']);

/** New documents must use the official guide schema so a misspelled field cannot disappear on export. */
export function parseAuthoredBuildGuide(value: unknown, bundle?: LoadedPob2Bundle | null): OfficialBuildGuide {
  if (!record(value)) throw new Error('guide에는 공식 .build JSON 객체가 필요합니다.');
  const extra = Object.keys(value).find(key => !documentFields.has(key));
  if (extra) throw new Error(`공식 .build에서 지원하지 않는 필드: ${extra}. 편집 중인 가이드는 source=editor를 사용하세요.`);
  const guide = parseOfficialBuildJson(JSON.stringify(value));
  if (!guide || !guide.name.trim()) throw new Error('공식 .build 가이드의 이름·젬·패시브·장비 형식을 확인하세요.');
  if (guide.ascendancy && classForGuideAscendancy(guide.ascendancy) !== guide.class) {
    throw new Error(`클래스와 전직을 확인하세요: ${guide.class} / ${guide.ascendancy}`);
  }
  if (guide.skills) guide.skills = guide.skills.map(s => skill(s, bundle?.gems.guideGemIds));
  const passiveId = (id: string) => {
    if (!/^\d+$/.test(id)) return id;
    const native = bundle?.tree.nodes[id]?.officialPassiveId;
    if (!native) throw new Error(`공식 가이드 패시브 ID로 변환할 수 없습니다: ${id}`);
    return native;
  };
  if (guide.passives) guide.passives = guide.passives.map(p => typeof p === 'string' ? passiveId(p) : { ...p, id: passiveId(p.id) });
  return guide;
}

export function prepareBuildDownloads(args: Record<string, unknown>, editor: OfficialBuildGuide, state: Pob2BuildState, bundle: LoadedPob2Bundle | null) {
  const warnings: string[] = [];
  const makeFile = (guide: OfficialBuildGuide, file: unknown) => ({
    name: fileName(file, guide.name), content: serializeOfficialBuildJson(guide),
  });
  if (args.guides !== undefined) {
    if (args.source !== undefined || args.file !== undefined || !Array.isArray(args.guides) || !args.guides.length) {
      throw new Error('guides에는 파일별 {file, guide} 목록을 넣으세요. source와 file은 단일 파일용입니다.');
    }
    const files = args.guides.map((entry: unknown) => {
      if (!record(entry) || !record(entry.guide)) throw new Error('각 파일의 guide JSON이 필요합니다.');
      return makeFile(parseAuthoredBuildGuide(entry.guide, bundle), entry.file);
    });
    return { files, warnings };
  }
  let guide = editor;
  if (args.source === 'workstation') {
    if (!bundle || bundle.tree.version !== (state.treeVersion ?? (state.patchMode === '1.0' ? '1_0' : '0_5'))) throw new Error('현재 빌드의 트리 데이터를 불러온 뒤 다시 시도하세요.');
    const generated = officialGuideFromWorkstation(state, bundle);
    guide = generated.guide;
    warnings.push(...generated.warnings);
  } else if (args.source !== undefined && args.source !== 'editor') {
    throw new Error('source는 editor 또는 workstation입니다.');
  }
  return { files: [makeFile(guide, args.file)], warnings };
}
