import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import { pob2Call } from '../services/pob2Bridge';
import type { Pob2BuildState } from '../types/pob2';
import { importUniversalBuildCode } from './pob2XmlCodec';

export const MAX_OFFICIAL_CHARACTER_JSON_BYTES = 4 * 1024 * 1024;
const MAX_ITEMS = 100;
const MAX_PASSIVES = 5000;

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

function parseCharacterResponse(raw: string): { character: JsonRecord; limitations: string[] } {
  if (!raw.trim()) throw new OfficialCharacterImportError('캐릭터 JSON 파일이 비어 있습니다.');
  if (raw.length > MAX_OFFICIAL_CHARACTER_JSON_BYTES || new TextEncoder().encode(raw).byteLength > MAX_OFFICIAL_CHARACTER_JSON_BYTES) {
    throw new OfficialCharacterImportError('캐릭터 JSON 파일은 4MB 이하여야 합니다.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new OfficialCharacterImportError('JSON 문법을 읽지 못했습니다. 공식 Get Character 응답 전체를 선택해 주세요.');
  }
  if (!isRecord(parsed) || !isRecord(parsed.character)) {
    throw new OfficialCharacterImportError('공식 응답의 character 객체가 없습니다. 캐릭터 목록 응답이 아닌 상세 응답이 필요합니다.');
  }
  const character = parsed.character;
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
  if (!isRecord(character.passives)) {
    throw new OfficialCharacterImportError('character.passives 객체가 없습니다.');
  }
  const passives = character.passives;
  const hashes = requireUintList(passives.hashes, 'character.passives.hashes', MAX_PASSIVES);
  const specialisations = passives.specialisations === undefined ? {} : passives.specialisations;
  if (!isRecord(specialisations)) {
    throw new OfficialCharacterImportError('character.passives.specialisations 객체를 확인해 주세요.');
  }
  for (const [setName, nodes] of Object.entries(specialisations)) {
    const allocated = requireUintList(nodes, `character.passives.specialisations.${setName}`, 24);
    if (allocated.length && setName !== 'set1' && setName !== 'set2') {
      throw new OfficialCharacterImportError(`무기 세트 ${setName}의 전용 패시브를 현재 계산기로 보존할 수 없습니다.`);
    }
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
  };
}

function unique(lines: Array<string | undefined>): string[] {
  return [...new Set(lines.map((line) => line?.trim()).filter((line): line is string => Boolean(line)))];
}

export async function importOfficialCharacterJson(
  raw: string,
  bundle: LoadedPob2Bundle,
): Promise<OfficialCharacterImportResult> {
  const { character, limitations } = parseCharacterResponse(raw);
  const bridge = await pob2Call<CharacterBridgeResult>('importCharacter', { character });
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
  return {
    state: { ...converted.state, buildName: name },
    source: { name, className, level },
    warnings: unique([...(bridge.warnings ?? []), ...(converted.warnings ?? [])]),
    limitations: unique([...limitations, ...(bridge.limitations ?? [])]),
  };
}
