import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import { characterUploadUrl, pob2Call } from '../services/pob2Bridge';
import type { Pob2BuildState } from '../types/pob2';
import { importUniversalBuildCode } from './pob2XmlCodec';
import { isCompleteBuildState } from './buildStateGuard';
import { importOfficialCharacter10, OfficialCharacter10Error } from './officialCharacterImport10';

export const MAX_OFFICIAL_CHARACTER_JSON_BYTES = 4 * 1024 * 1024;
const MAX_ITEMS = 100;
const MAX_PASSIVES = 5000;
const MAX_SPECIALISED_PASSIVES = 5000;

type JsonRecord = Record<string, unknown>;

export interface OfficialCharacterImportResult {
  state: Pob2BuildState;
  source: { name: string; className: string; level: number };
  warnings: string[];
  limitations: string[];
}

interface CharacterBridgeResult {
  xml: string;
  summary: {
    className: string;
    ascendClassName: string;
    level: number;
    itemCount: number;
    socketGroupCount: number;
    allocatedNodes: number;
  };
  warnings?: string[];
  limitations?: string[];
}

export class CharacterUploadCancelled extends Error {}

export class OfficialCharacterImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OfficialCharacterImportError';
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireArray(record: JsonRecord, key: string, max = MAX_ITEMS): unknown[] {
  const value = record[key];
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) {
    throw new OfficialCharacterImportError(`character.${key} 배열 형식을 확인해 주세요.`);
  }
  return value;
}

function requireUintList(value: unknown, path: string, max: number): number[] {
  if (!Array.isArray(value) || value.length > max ||
    !value.every((entry) => Number.isInteger(entry) && entry >= 0 && entry <= 0xffffffff)) {
    throw new OfficialCharacterImportError(`${path} 배열 형식을 확인해 주세요.`);
  }
  return value as number[];
}

function unsupportedFieldLimitations(character: JsonRecord, passives: JsonRecord): string[] {
  const limitations: string[] = [];
  const ignoredCharacterFields: Record<string, string> = {
    id: '캐릭터 계정 ID',
    realm: '계정 플랫폼',
    league: '리그 소속',
    experience: '누적 경험치',
    expired: '만료 상태',
    deleted: '삭제 상태',
    current: '현재 캐릭터 표시',
    metadata: 'API 응답 버전 메타데이터',
  };
  for (const [field, label] of Object.entries(ignoredCharacterFields)) {
    if (character[field] !== undefined) limitations.push(`${label}는 빌드 보관함에 저장하지 않습니다.`);
  }
  if (Array.isArray(passives.hashes_ex) && passives.hashes_ex.length > 0) {
    limitations.push('PoE1 전용 passives.hashes_ex는 가져오지 않습니다.');
  }
  const known = new Set([...Object.keys(ignoredCharacterFields), 'name', 'class', 'level', 'equipment', 'skills', 'jewels', 'passives']);
  for (const field of Object.keys(character)) {
    if (!known.has(field)) limitations.push(`지원하지 않는 character.${field} 필드는 가져오지 않습니다.`);
  }
  const allItems = [...requireArray(character, 'equipment'), ...requireArray(character, 'skills'), ...requireArray(character, 'jewels')];
  if (allItems.some((item) => isRecord(item) && ['icon', 'w', 'h', 'verified'].some((field) => item[field] !== undefined))) {
    limitations.push('아이콘, 표시 크기, verified 같은 API 표시 전용 아이템 필드는 저장하지 않습니다.');
  }
  return limitations;
}

function parseCharacterResponse(raw: string, release: boolean): { character: JsonRecord; limitations: string[]; missingPassives: boolean } {
  const cleanedRaw = raw.replace(/^\uFEFF/, '');
  if (!cleanedRaw.trim()) throw new OfficialCharacterImportError('캐릭터 JSON 파일이 비어 있습니다.');
  if (cleanedRaw.length > MAX_OFFICIAL_CHARACTER_JSON_BYTES || new TextEncoder().encode(cleanedRaw).byteLength > MAX_OFFICIAL_CHARACTER_JSON_BYTES) {
    throw new OfficialCharacterImportError('캐릭터 JSON 파일은 4MB 이하여야 합니다.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanedRaw);
  } catch {
    throw new OfficialCharacterImportError('JSON 문법을 읽지 못했습니다. 공식 Get Character 응답 전체를 선택해 주세요.');
  }
  const character =
    isRecord(parsed) && isRecord(parsed.character)
      ? parsed.character
      : isRecord(parsed) && Array.isArray(parsed.equipment) && typeof parsed.class === 'string'
        ? parsed
        : null;
  if (!character) {
    throw new OfficialCharacterImportError('공식 응답의 character 객체가 없습니다. 캐릭터 목록 응답이 아닌 상세 응답이 필요합니다.');
  }
  if (typeof character.name !== 'string' || !character.name.trim() || character.name.length > 200) {
    throw new OfficialCharacterImportError('character.name을 확인해 주세요.');
  }
  if (typeof character.class !== 'string' || !character.class.trim() || character.class.length > 100) {
    throw new OfficialCharacterImportError('character.class를 확인해 주세요.');
  }
  if (!Number.isInteger(character.level) || (character.level as number) < 1 || (character.level as number) > 100) {
    throw new OfficialCharacterImportError('character.level은 1~100 정수여야 합니다.');
  }
  const equipment = requireArray(character, 'equipment');
  const skills = requireArray(character, 'skills');
  const jewels = requireArray(character, 'jewels');
  if (!skills.length) {
    throw new OfficialCharacterImportError('가져올 skills 항목이 없습니다. 앱 빌드에는 활성 스킬이 하나 이상 필요합니다.');
  }
  if (![...equipment, ...skills, ...jewels].every(isRecord)) {
    throw new OfficialCharacterImportError('equipment, skills, jewels의 각 항목은 객체여야 합니다.');
  }
  const passiveData = character.passives ?? character.passive_skills;
  const missingPassives = release && passiveData == null;
  const passives = missingPassives ? { hashes: [] } : passiveData;
  if (!isRecord(passives)) {
    throw new OfficialCharacterImportError('character.passives 객체가 없습니다.');
  }
  const hashes = requireUintList(passives.hashes, 'character.passives.hashes', MAX_PASSIVES);
  const specialisations = passives.specialisations === undefined ? {} : passives.specialisations;
  if (!isRecord(specialisations)) {
    throw new OfficialCharacterImportError('character.passives.specialisations 객체를 확인해 주세요.');
  }
  for (const [setName, nodes] of Object.entries(specialisations)) {
    const allocated = requireUintList(nodes, `character.passives.specialisations.${setName}`, MAX_SPECIALISED_PASSIVES);
    if (allocated.length && setName !== 'set1' && setName !== 'set2' && setName !== 'set3') {
      throw new OfficialCharacterImportError(`무기 세트 ${setName}의 전용 패시브를 현재 계산기로 보존할 수 없습니다.`);
    }
  }
  const specialisedCount = Object.values(specialisations).reduce<number>((sum, nodes) => sum + (nodes as number[]).length, 0);
  if (specialisedCount > MAX_SPECIALISED_PASSIVES) {
    throw new OfficialCharacterImportError(`character.passives.specialisations 전체 항목은 ${MAX_SPECIALISED_PASSIVES}개 이하여야 합니다.`);
  }
  for (const key of ['skill_overrides', 'mastery_effects', 'jewel_data']) {
    if (passives[key] !== undefined && !isRecord(passives[key])) {
      throw new OfficialCharacterImportError(`character.passives.${key} 객체를 확인해 주세요.`);
    }
  }
  if (passives.quest_stats !== undefined &&
    (!Array.isArray(passives.quest_stats) || passives.quest_stats.length > 500 || !passives.quest_stats.every((entry) => typeof entry === 'string'))) {
    throw new OfficialCharacterImportError('character.passives.quest_stats 배열을 확인해 주세요.');
  }
  return {
    character: {
      ...character,
      name: character.name.trim(),
      class: character.class.trim(),
      equipment,
      skills,
      jewels,
      passives: {
        ...passives,
        hashes,
        specialisations,
        skill_overrides: passives.skill_overrides ?? {},
        mastery_effects: passives.mastery_effects ?? {},
        jewel_data: passives.jewel_data ?? {},
        quest_stats: passives.quest_stats ?? [],
      },
    },
    limitations: unsupportedFieldLimitations(character, passives),
    missingPassives,
  };
}

function unique(lines: Array<string | undefined>): string[] {
  return [...new Set(lines.map((line) => line?.trim()).filter((line): line is string => Boolean(line)))];
}

export async function importOfficialCharacterJson(
  raw: string,
  bundle: LoadedPob2Bundle,
  confirmUpload?: (url: string) => Promise<boolean>,
): Promise<OfficialCharacterImportResult> {
  const release = bundle.gems.version === '1_0' || bundle.tree.version === '1_0';
  const { character, limitations, missingPassives } = parseCharacterResponse(raw, release);
  if (release) {
    try {
      const imported = importOfficialCharacter10(character, bundle, limitations, missingPassives);
      if (!isCompleteBuildState(imported.state)) {
        throw new OfficialCharacterImportError('이 캐릭터의 입력값이 보관함 저장 범위를 벗어납니다.');
      }
      return {
        ...imported,
        source: {
          name: character.name as string,
          className: character.class as string,
          level: character.level as number,
        },
      };
    } catch (error) {
      if (error instanceof OfficialCharacter10Error) throw new OfficialCharacterImportError(error.message);
      throw error;
    }
  }
  const passives = character.passives as JsonRecord;
  const specialisations = passives.specialisations as JsonRecord;
  // The pinned PoB2 engine knows only sets I/II. Never let set III silently become shared;
  // retain all ownership below and send only supported sets to the conversion bridge.
  const thirdSetIds = new Set((specialisations.set3 as number[] | undefined) ?? []);
  const server = characterUploadUrl();
  if (server && !(await confirmUpload?.(server))) throw new CharacterUploadCancelled('캐릭터 전송을 취소했습니다.');
  const bridgeCharacter = {
    // Never forward the character ID, league, account metadata or unrelated top-level fields.
    name: character.name,
    class: character.class,
    level: character.level,
    equipment: character.equipment,
    skills: character.skills,
    jewels: character.jewels,
    passives: {
      ...passives,
      hashes: (passives.hashes as number[]).filter(id => !thirdSetIds.has(id)),
      specialisations: Object.fromEntries(Object.entries(specialisations)
        .filter(([set]) => set === 'set1' || set === 'set2')
        .map(([set, ids]) => [set, (ids as number[]).filter(id => !thirdSetIds.has(id))])),
    },
  };
  const bridge = await pob2Call<CharacterBridgeResult>('importCharacter', { character: bridgeCharacter }, server);
  if (!bridge || typeof bridge.xml !== 'string') {
    throw new OfficialCharacterImportError('내장 PoB2 엔진이 변환된 빌드를 반환하지 않았습니다.');
  }
  const converted = await importUniversalBuildCode(bridge.xml, bundle);
  if (!converted) {
    throw new OfficialCharacterImportError('PoB2가 변환한 빌드가 앱의 완전한 빌드 검증을 통과하지 못했습니다.');
  }
  const name = character.name as string;
  const className = character.class as string;
  const level = character.level as number;
  const sourceSets = {
    set1: ((specialisations.set1 as number[] | undefined) ?? []).map(String),
    set2: ((specialisations.set2 as number[] | undefined) ?? []).map(String),
    set3: ((specialisations.set3 as number[] | undefined) ?? []).map(String),
  };
  const sourceHashes = ((passives.hashes as number[]) ?? []).map(String);
  const ownerSets = new Map<string, number[]>();
  for (const [set, ids] of [[1, sourceSets.set1], [2, sourceSets.set2], [3, sourceSets.set3]] as const) {
    for (const id of ids) ownerSets.set(id, [...(ownerSets.get(id) ?? []), set]);
  }
  const duplicateNodeIds = [...ownerSets].filter(([, sets]) => sets.length > 1).map(([id]) => id);
  const allSpecialised = new Set([...sourceSets.set1, ...sourceSets.set2, ...sourceSets.set3]);
  const unknownNodeIds = [...new Set([
    ...sourceHashes,
    ...allSpecialised,
  ].filter((id) => !bundle.tree.nodes[id]))];
  const blocked: string[] = [];
  if (sourceSets.set3.length > 0) blocked.push('무기 세트 III는 내장 PoB2 0.5 엔진에서 지원하지 않습니다.');
  if (duplicateNodeIds.length > 0) blocked.push(`여러 무기 세트에 중복된 패시브 ID가 ${duplicateNodeIds.length}개 있습니다.`);
  if (unknownNodeIds.length > 0) blocked.push(`현재 트리에 없는 패시브 ID가 ${unknownNodeIds.length}개 있습니다.`);
  const convertedDiagnostics = converted.state.formatDiagnostics;
  const verificationBlockedReasons = unique([
    ...(convertedDiagnostics?.verificationBlockedReasons ?? []),
    ...blocked,
  ]);
  const importedState: Pob2BuildState = {
    ...converted.state,
    buildName: name,
    allocatedNodeIds: [...new Set([...converted.state.allocatedNodeIds, ...sourceHashes])].filter((id) => !allSpecialised.has(id)),
    ...((sourceSets.set1.length > 0 || sourceSets.set2.length > 0 || sourceSets.set3.length > 0)
      ? { weaponSetNodes: {
          set1: sourceSets.set1,
          set2: sourceSets.set2,
          ...(sourceSets.set3.length > 0 ? { set3: sourceSets.set3 } : {}),
        } }
      : {}),
    ...((convertedDiagnostics || blocked.length > 0 || duplicateNodeIds.length > 0 || unknownNodeIds.length > 0)
      ? { formatDiagnostics: {
          ...(convertedDiagnostics ?? {}),
          source: 'official_character' as const,
          buildBlockedReasons: convertedDiagnostics?.buildBlockedReasons ?? [],
          ...(duplicateNodeIds.length > 0 ? { duplicateNodeIds } : {}),
          ...(unknownNodeIds.length > 0 ? { unknownNodeIds } : {}),
          ...(sourceSets.set3.length > 0 ? { unsupportedWeaponSets: [3] } : {}),
          ...(verificationBlockedReasons.length > 0 ? { verificationBlockedReasons } : {}),
        } }
      : {}),
  };
  return {
    state: importedState,
    source: { name, className, level },
    warnings: unique([...(bridge.warnings ?? []), ...(converted.warnings ?? [])]),
    limitations: unique([
      ...limitations,
      ...(sourceSets.set3.length > 0 ? [`무기 세트 III 패시브 ${sourceSets.set3.length}개는 원본 소속으로 보존했지만 내장 PoB2에서 검산할 수 없습니다.`] : []),
      ...(duplicateNodeIds.length > 0 ? [`여러 무기 세트에 중복된 패시브 ${duplicateNodeIds.length}개는 원본 소속으로 보존했으며 복구 전에는 검산할 수 없습니다.`] : []),
      ...(unknownNodeIds.length > 0 ? [`현재 트리에 없는 패시브 ${unknownNodeIds.length}개의 원본 ID를 보존했습니다.`] : []),
      ...(bridge.limitations ?? []),
    ]),
  };
}
