import { getLocalVault, type LocalVaultBackend } from '../services/localVaultDb';
import type {
  TimelessCatalog,
  TimelessFamily,
  TimelessSeedCoverage,
  TimelessSeedRecord,
  TimelessSeedTable,
} from '../types/timeless';
import {
  TIMELESS_SEED_BOUNDS,
  isValidTimelessFamily,
  isValidTimelessLeader,
  isValidTimelessLegionNodeId,
  isValidTimelessSeed,
} from './timelessCatalog';

export interface TimelessSeedQuery {
  treeVersion: '1_0' | '0_5';
  socketId: string;
  family: TimelessFamily;
  seed: number;
}

export interface TimelessSeedProvider {
  readonly id: string;
  readonly labelKo: string;
  resolveSeed(query: TimelessSeedQuery): Promise<Record<string, string> | null>;
  getSocketTable(
    treeVersion: '1_0' | '0_5',
    socketId: string,
    family: TimelessFamily,
  ): Promise<TimelessSeedTable | null>;
  coverage(
    treeVersion: '1_0' | '0_5',
    socketId: string,
    family: TimelessFamily,
  ): Promise<TimelessSeedCoverage>;
}

export function totalSeedsForFamily(family: TimelessFamily): number {
  const b = TIMELESS_SEED_BOUNDS[family];
  return b.max - b.min + 1;
}

export function timelessSeedRecordKey(
  treeVersion: '1_0' | '0_5',
  socketId: string,
  family: TimelessFamily,
  seed: number,
): string {
  return `v1:${treeVersion}:${socketId}:${family}:${seed}`;
}

function socketTableKey(treeVersion: '1_0' | '0_5', socketId: string, family: TimelessFamily): string {
  return `${treeVersion}:${socketId}:${family}`;
}

function validateNotablesForFamily(
  family: TimelessFamily,
  raw: Record<string, string>,
  allowedNodeIds?: ReadonlySet<string>,
): Record<string, string> {
  const prefix = family === 'heroic' ? 'kalguur_' : 'abyss_';
  const out: Record<string, string> = {};
  for (const [nodeId, legionId] of Object.entries(raw)) {
    if (!/^\d{1,10}$/.test(nodeId)) continue;
    if (allowedNodeIds && !allowedNodeIds.has(nodeId)) continue;
    if (typeof legionId !== 'string' || !isValidTimelessLegionNodeId(legionId) || !legionId.startsWith(prefix)) {
      continue;
    }
    out[nodeId] = legionId;
  }
  return out;
}

/** Builds a dense typed-array `TimelessSeedTable` from a list of seed records for a single socket + family. */
export function buildSeedTableFromRecords(
  catalog: TimelessCatalog,
  treeVersion: '1_0' | '0_5',
  socketId: string,
  family: TimelessFamily,
  records: readonly TimelessSeedRecord[],
  kind: 'full_lut' | 'crowd_local',
  labelKo: string,
): TimelessSeedTable {
  const socket = catalog.sockets[treeVersion]?.[socketId];
  const notableNodeIds = socket ? [...socket.notableIds] : [];
  const nodeIndex = new Map<string, number>();
  notableNodeIds.forEach((id, idx) => nodeIndex.set(id, idx));

  const notablePalette = catalog.families[family].notables.map((n) => n.id);
  const paletteIndex = new Map<string, number>();
  notablePalette.forEach((id, idx) => paletteIndex.set(id, idx + 1));

  // Deduplicate by seed (last record wins) and sort ascending.
  const bySeed = new Map<number, TimelessSeedRecord>();
  for (const rec of records) {
    if (
      rec.treeVersion === treeVersion &&
      rec.socketId === socketId &&
      rec.family === family &&
      isValidTimelessSeed(family, rec.seed)
    ) {
      bySeed.set(rec.seed, rec);
    }
  }
  const sortedSeeds = [...bySeed.keys()].sort((a, b) => a - b);
  const colCount = notableNodeIds.length;
  const seeds = new Int32Array(sortedSeeds.length);
  const matrix = new Uint16Array(sortedSeeds.length * colCount);

  for (let row = 0; row < sortedSeeds.length; row += 1) {
    const seed = sortedSeeds[row];
    seeds[row] = seed;
    const rec = bySeed.get(seed)!;
    const base = row * colCount;
    for (const [nodeId, legionId] of Object.entries(rec.notables)) {
      const col = nodeIndex.get(nodeId);
      const pal = paletteIndex.get(legionId);
      if (col !== undefined && pal !== undefined) {
        matrix[base + col] = pal;
      }
    }
  }

  const totalSeeds = totalSeedsForFamily(family);
  return {
    treeVersion,
    socketId,
    family,
    notableNodeIds,
    notablePalette,
    seeds,
    matrix,
    coverage: {
      knownSeeds: sortedSeeds.length,
      totalSeeds,
      kind: sortedSeeds.length >= totalSeeds ? 'full_lut' : kind,
      labelKo,
    },
  };
}

export interface TimelessLedgerExportV1 {
  schemaVersion: 1;
  kind: 'wraeclast-timeless-ledger';
  exportedAt: string;
  records: TimelessSeedRecord[];
}

export interface TimelessLedgerImportSummary {
  imported: number;
  skipped: number;
  errors: string[];
}

/**
 * Local IndexedDB-backed Timeless seed ledger (`timeless_seeds` store in `wl-vault-v1`).
 * Persists player-recorded and JSON-imported seed-to-notable mappings offline.
 */
export class LocalLedgerProvider implements TimelessSeedProvider {
  readonly id = 'local-ledger';
  readonly labelKo = '로컬 시드 장부';

  private readonly catalog: TimelessCatalog;
  private readonly vault: LocalVaultBackend;

  constructor(catalog: TimelessCatalog, vault: LocalVaultBackend = getLocalVault()) {
    this.catalog = catalog;
    this.vault = vault;
  }

  async saveSeed(record: TimelessSeedRecord): Promise<TimelessSeedRecord> {
    if (!isValidTimelessFamily(record.family)) {
      throw new Error(`Invalid Timeless family: ${String(record.family)}`);
    }
    if (!isValidTimelessSeed(record.family, record.seed)) {
      throw new Error(`Seed ${record.seed} out of range for ${record.family}`);
    }
    const socket = this.catalog.sockets[record.treeVersion]?.[record.socketId];
    const allowedNodes = socket ? new Set(socket.notableIds) : undefined;
    const notables = validateNotablesForFamily(record.family, record.notables, allowedNodes);
    const cleaned: TimelessSeedRecord = {
      treeVersion: record.treeVersion,
      socketId: record.socketId,
      family: record.family,
      seed: record.seed,
      notables,
      ...(record.leader && isValidTimelessLeader(record.family, record.leader) ? { leader: record.leader } : {}),
      source: record.source ?? 'manual',
      updatedAt: record.updatedAt ?? Date.now(),
    };
    const key = timelessSeedRecordKey(cleaned.treeVersion, cleaned.socketId, cleaned.family, cleaned.seed);
    await this.vault.set('timeless_seeds', key, cleaned);
    return cleaned;
  }

  async saveMany(records: readonly TimelessSeedRecord[]): Promise<number> {
    const entries: Array<{ key: string; value: TimelessSeedRecord }> = [];
    for (const rec of records) {
      if (!isValidTimelessFamily(rec.family) || !isValidTimelessSeed(rec.family, rec.seed)) continue;
      const socket = this.catalog.sockets[rec.treeVersion]?.[rec.socketId];
      const allowedNodes = socket ? new Set(socket.notableIds) : undefined;
      const notables = validateNotablesForFamily(rec.family, rec.notables, allowedNodes);
      if (Object.keys(notables).length === 0) continue;
      const cleaned: TimelessSeedRecord = {
        treeVersion: rec.treeVersion,
        socketId: rec.socketId,
        family: rec.family,
        seed: rec.seed,
        notables,
        ...(rec.leader && isValidTimelessLeader(rec.family, rec.leader) ? { leader: rec.leader } : {}),
        source: rec.source ?? 'import',
        updatedAt: rec.updatedAt ?? Date.now(),
      };
      entries.push({
        key: timelessSeedRecordKey(cleaned.treeVersion, cleaned.socketId, cleaned.family, cleaned.seed),
        value: cleaned,
      });
    }
    if (entries.length > 0) {
      await this.vault.setMany('timeless_seeds', entries);
    }
    return entries.length;
  }

  async deleteSeed(
    treeVersion: '1_0' | '0_5',
    socketId: string,
    family: TimelessFamily,
    seed: number,
  ): Promise<void> {
    await this.vault.delete('timeless_seeds', timelessSeedRecordKey(treeVersion, socketId, family, seed));
  }

  async listAll(): Promise<TimelessSeedRecord[]> {
    const rows = await this.vault.getAll<TimelessSeedRecord>('timeless_seeds');
    return rows
      .map((r) => r.value)
      .filter((r): r is TimelessSeedRecord => Boolean(r && typeof r === 'object' && typeof r.seed === 'number'))
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.seed - b.seed);
  }

  async resolveSeed(query: TimelessSeedQuery): Promise<Record<string, string> | null> {
    const key = timelessSeedRecordKey(query.treeVersion, query.socketId, query.family, query.seed);
    const rec = await this.vault.get<TimelessSeedRecord>('timeless_seeds', key);
    return rec ? { ...rec.notables } : null;
  }

  async getSocketTable(
    treeVersion: '1_0' | '0_5',
    socketId: string,
    family: TimelessFamily,
  ): Promise<TimelessSeedTable | null> {
    const all = await this.listAll();
    const filtered = all.filter(
      (r) => r.treeVersion === treeVersion && r.socketId === socketId && r.family === family,
    );
    return buildSeedTableFromRecords(
      this.catalog,
      treeVersion,
      socketId,
      family,
      filtered,
      'crowd_local',
      this.labelKo,
    );
  }

  async coverage(
    treeVersion: '1_0' | '0_5',
    socketId: string,
    family: TimelessFamily,
  ): Promise<TimelessSeedCoverage> {
    const all = await this.listAll();
    const knownSeeds = all.filter(
      (r) => r.treeVersion === treeVersion && r.socketId === socketId && r.family === family,
    ).length;
    const totalSeeds = totalSeedsForFamily(family);
    return {
      knownSeeds,
      totalSeeds,
      kind: knownSeeds >= totalSeeds ? 'full_lut' : 'crowd_local',
      labelKo: this.labelKo,
    };
  }

  async exportLedgerJson(): Promise<string> {
    const records = await this.listAll();
    const payload: TimelessLedgerExportV1 = {
      schemaVersion: 1,
      kind: 'wraeclast-timeless-ledger',
      exportedAt: new Date().toISOString(),
      records,
    };
    return JSON.stringify(payload, null, 2);
  }

  async importLedgerJson(rawText: string): Promise<TimelessLedgerImportSummary> {
    const errors: string[] = [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return { imported: 0, skipped: 0, errors: ['JSON 형식이 올바르지 않습니다.'] };
    }
    const rawRecords = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { records?: unknown }).records)
        ? (parsed as { records: unknown[] }).records
        : null;
    if (!rawRecords) {
      return { imported: 0, skipped: 0, errors: ['`records` 배열이 포함된 군단주얼 장부 JSON이 아닙니다.'] };
    }

    const valid: TimelessSeedRecord[] = [];
    let skipped = 0;
    for (let i = 0; i < rawRecords.length; i += 1) {
      const item = rawRecords[i];
      if (!item || typeof item !== 'object') {
        skipped += 1;
        continue;
      }
      const r = item as Record<string, unknown>;
      const treeVersion = r.treeVersion === '0_5' ? '0_5' : r.treeVersion === '1_0' ? '1_0' : null;
      const socketId = typeof r.socketId === 'string' && /^\d{1,10}$/.test(r.socketId) ? r.socketId : null;
      const family = isValidTimelessFamily(r.family) ? r.family : null;
      const seed = typeof r.seed === 'number' && family && isValidTimelessSeed(family, r.seed) ? r.seed : null;
      const rawNotables =
        r.notables && typeof r.notables === 'object' && !Array.isArray(r.notables)
          ? (r.notables as Record<string, string>)
          : null;
      if (!treeVersion || !socketId || !family || seed === null || !rawNotables) {
        skipped += 1;
        if (errors.length < 5) errors.push(`${i + 1}번째 항목의 필수 필드(treeVersion/socketId/family/seed/notables)가 유효하지 않습니다.`);
        continue;
      }
      const socket = this.catalog.sockets[treeVersion]?.[socketId];
      if (!socket) {
        skipped += 1;
        if (errors.length < 5) errors.push(`${i + 1}번째 항목의 소켓 ${socketId}이(가) ${treeVersion} 트리에 없습니다.`);
        continue;
      }
      const notables = validateNotablesForFamily(family, rawNotables, new Set(socket.notableIds));
      if (Object.keys(notables).length === 0) {
        skipped += 1;
        continue;
      }
      valid.push({
        treeVersion,
        socketId,
        family,
        seed,
        notables,
        ...(isValidTimelessLeader(family, r.leader) ? { leader: r.leader } : {}),
        source: 'import',
        updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : Date.now(),
      });
    }

    const imported = await this.saveMany(valid);
    return { imported, skipped, errors };
  }
}

export const OPEN_LUT_BINARY_MAGIC = 'WLLUT1\0\0';

export interface OpenLutBinaryHeader {
  schemaVersion: 1;
  treeVersion: '1_0' | '0_5';
  socketId: string;
  family: TimelessFamily;
  notableNodeIds: string[];
  notablePalette: string[];
  seedCount: number;
  hasStrides: boolean;
  labelKo?: string;
  payloadSha256?: string;
}

async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  if (typeof globalThis.crypto?.subtle?.digest !== 'function') return null;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Encodes a `TimelessSeedTable` into the portable `WLLUT1` binary format with SHA-256 integrity hash. */
export async function encodeOpenLutBinary(
  table: TimelessSeedTable,
  labelKo = '오픈 LUT (.bin)',
): Promise<Uint8Array> {
  const seedCount = table.seeds.length;
  const colCount = table.notableNodeIds.length;
  const hasStrides = Boolean(table.desecratedStrides && table.desecratedStrides.length === seedCount * 2);

  const payloadBytes = seedCount * 4 + seedCount * colCount * 2 + (hasStrides ? seedCount * 2 : 0);
  const payload = new Uint8Array(payloadBytes);
  const pv = new DataView(payload.buffer);
  let off = 0;
  for (let i = 0; i < seedCount; i += 1) {
    pv.setInt32(off, table.seeds[i], true);
    off += 4;
  }
  for (let i = 0; i < seedCount * colCount; i += 1) {
    pv.setUint16(off, table.matrix[i], true);
    off += 2;
  }
  if (hasStrides && table.desecratedStrides) {
    payload.set(table.desecratedStrides, off);
  }

  const payloadSha256 = (await sha256Hex(payload)) ?? undefined;
  const header: OpenLutBinaryHeader = {
    schemaVersion: 1,
    treeVersion: table.treeVersion,
    socketId: table.socketId,
    family: table.family,
    notableNodeIds: [...table.notableNodeIds],
    notablePalette: [...table.notablePalette],
    seedCount,
    hasStrides,
    labelKo,
    ...(payloadSha256 ? { payloadSha256 } : {}),
  };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(8 + 4 + headerBytes.byteLength + payload.byteLength);
  for (let i = 0; i < 8; i += 1) out[i] = OPEN_LUT_BINARY_MAGIC.charCodeAt(i);
  new DataView(out.buffer).setUint32(8, headerBytes.byteLength, true);
  out.set(headerBytes, 12);
  out.set(payload, 12 + headerBytes.byteLength);
  return out;
}

/** Decodes and verifies a `WLLUT1` binary LUT buffer into a `TimelessSeedTable`. */
export async function decodeOpenLutBinary(buffer: ArrayBuffer | Uint8Array): Promise<TimelessSeedTable> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 12) {
    throw new Error('LUT 바이너리 파일이 너무 짧습니다.');
  }
  let magic = '';
  for (let i = 0; i < 8; i += 1) magic += String.fromCharCode(bytes[i]);
  if (magic !== OPEN_LUT_BINARY_MAGIC) {
    throw new Error('지원하지 않는 LUT 헤더입니다 (`WLLUT1` 매직 불일치).');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(8, true);
  if (headerLen === 0 || 12 + headerLen > bytes.byteLength) {
    throw new Error('LUT 헤더 길이가 손상되었습니다.');
  }
  const headerText = new TextDecoder().decode(bytes.subarray(12, 12 + headerLen));
  const header = JSON.parse(headerText) as OpenLutBinaryHeader;
  if (header.schemaVersion !== 1 || !isValidTimelessFamily(header.family)) {
    throw new Error('지원하지 않는 LUT 스키마 버전 또는 주얼 패밀리입니다.');
  }
  const colCount = header.notableNodeIds.length;
  const seedCount = header.seedCount;
  const expectedPayload = seedCount * 4 + seedCount * colCount * 2 + (header.hasStrides ? seedCount * 2 : 0);
  const payload = bytes.subarray(12 + headerLen);
  if (payload.byteLength !== expectedPayload) {
    throw new Error(`LUT 페이로드 크기 불일치 (기대 ${expectedPayload}B, 실제 ${payload.byteLength}B).`);
  }
  if (header.payloadSha256) {
    const actual = await sha256Hex(payload);
    if (actual && actual !== header.payloadSha256) {
      throw new Error('LUT SHA-256 무결성 검증에 실패했습니다.');
    }
  }

  const pv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  let off = 0;
  const seeds = new Int32Array(seedCount);
  for (let i = 0; i < seedCount; i += 1) {
    seeds[i] = pv.getInt32(off, true);
    off += 4;
  }
  const matrix = new Uint16Array(seedCount * colCount);
  for (let i = 0; i < seedCount * colCount; i += 1) {
    matrix[i] = pv.getUint16(off, true);
    off += 2;
  }
  let desecratedStrides: Uint8Array | undefined;
  if (header.hasStrides) {
    desecratedStrides = new Uint8Array(seedCount * 2);
    desecratedStrides.set(payload.subarray(off, off + seedCount * 2));
  }

  const totalSeeds = totalSeedsForFamily(header.family);
  return {
    treeVersion: header.treeVersion,
    socketId: header.socketId,
    family: header.family,
    notableNodeIds: header.notableNodeIds,
    notablePalette: header.notablePalette,
    seeds,
    matrix,
    ...(desecratedStrides ? { desecratedStrides } : {}),
    coverage: {
      knownSeeds: seedCount,
      totalSeeds,
      kind: seedCount >= totalSeeds ? 'full_lut' : 'crowd_local',
      labelKo: header.labelKo ?? '오픈 LUT (.bin)',
    },
  };
}

/**
 * In-memory drop-in provider for community/user-loaded open LUT files (`.bin` WLLUT1 or JSON LUT).
 */
export class OpenLutBinaryProvider implements TimelessSeedProvider {
  readonly id = 'open-lut';
  readonly labelKo = '오픈 LUT';

  private readonly tables = new Map<string, TimelessSeedTable>();

  registerTable(table: TimelessSeedTable): void {
    this.tables.set(socketTableKey(table.treeVersion, table.socketId, table.family), table);
  }

  async loadBinary(buffer: ArrayBuffer | Uint8Array): Promise<TimelessSeedTable> {
    const table = await decodeOpenLutBinary(buffer);
    this.registerTable(table);
    return table;
  }

  loadJsonLut(rawText: string, catalog: TimelessCatalog): TimelessSeedTable[] {
    const parsed = JSON.parse(rawText) as {
      schemaVersion?: number;
      kind?: string;
      treeVersion?: '1_0' | '0_5';
      family?: TimelessFamily;
      labelKo?: string;
      sockets?: Record<
        string,
        {
          notableNodeIds: string[];
          notablePalette: string[];
          rows: Array<number[]>;
          strides?: Array<[number, number]>;
        }
      >;
    };
    if (
      parsed.schemaVersion !== 1 ||
      parsed.kind !== 'wraeclast-timeless-lut' ||
      (parsed.treeVersion !== '1_0' && parsed.treeVersion !== '0_5') ||
      !isValidTimelessFamily(parsed.family) ||
      !parsed.sockets
    ) {
      throw new Error('지원하지 않는 오픈 LUT JSON 포맷입니다 (`kind: "wraeclast-timeless-lut"`).');
    }
    const loaded: TimelessSeedTable[] = [];
    const totalSeeds = totalSeedsForFamily(parsed.family);
    for (const [socketId, sockData] of Object.entries(parsed.sockets)) {
      if (!catalog.sockets[parsed.treeVersion]?.[socketId]) continue;
      const colCount = sockData.notableNodeIds.length;
      const seedCount = sockData.rows.length;
      const seeds = new Int32Array(seedCount);
      const matrix = new Uint16Array(seedCount * colCount);
      const hasStrides = Array.isArray(sockData.strides) && sockData.strides.length === seedCount;
      const desecratedStrides = hasStrides ? new Uint8Array(seedCount * 2) : undefined;
      for (let r = 0; r < seedCount; r += 1) {
        const row = sockData.rows[r];
        seeds[r] = row[0] ?? 0;
        const base = r * colCount;
        for (let c = 0; c < colCount; c += 1) {
          matrix[base + c] = row[c + 1] ?? 0;
        }
        if (desecratedStrides && sockData.strides) {
          desecratedStrides[r * 2] = sockData.strides[r]?.[0] ?? 255;
          desecratedStrides[r * 2 + 1] = sockData.strides[r]?.[1] ?? 255;
        }
      }
      const table: TimelessSeedTable = {
        treeVersion: parsed.treeVersion,
        socketId,
        family: parsed.family,
        notableNodeIds: sockData.notableNodeIds,
        notablePalette: sockData.notablePalette,
        seeds,
        matrix,
        ...(desecratedStrides ? { desecratedStrides } : {}),
        coverage: {
          knownSeeds: seedCount,
          totalSeeds,
          kind: seedCount >= totalSeeds ? 'full_lut' : 'crowd_local',
          labelKo: parsed.labelKo ?? '오픈 LUT (.json)',
        },
      };
      this.registerTable(table);
      loaded.push(table);
    }
    return loaded;
  }

  clear(): void {
    this.tables.clear();
  }

  async resolveSeed(query: TimelessSeedQuery): Promise<Record<string, string> | null> {
    const table = this.tables.get(socketTableKey(query.treeVersion, query.socketId, query.family));
    if (!table) return null;
    // Binary search on sorted seeds array.
    let lo = 0;
    let hi = table.seeds.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const cur = table.seeds[mid];
      if (cur === query.seed) {
        const out: Record<string, string> = {};
        const colCount = table.notableNodeIds.length;
        const base = mid * colCount;
        for (let c = 0; c < colCount; c += 1) {
          const pal = table.matrix[base + c];
          if (pal > 0 && pal <= table.notablePalette.length) {
            out[table.notableNodeIds[c]] = table.notablePalette[pal - 1];
          }
        }
        return out;
      }
      if (cur < query.seed) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  }

  async getSocketTable(
    treeVersion: '1_0' | '0_5',
    socketId: string,
    family: TimelessFamily,
  ): Promise<TimelessSeedTable | null> {
    return this.tables.get(socketTableKey(treeVersion, socketId, family)) ?? null;
  }

  async coverage(
    treeVersion: '1_0' | '0_5',
    socketId: string,
    family: TimelessFamily,
  ): Promise<TimelessSeedCoverage> {
    const table = this.tables.get(socketTableKey(treeVersion, socketId, family));
    const totalSeeds = totalSeedsForFamily(family);
    if (!table) {
      return { knownSeeds: 0, totalSeeds, kind: 'crowd_local', labelKo: this.labelKo };
    }
    return table.coverage;
  }
}

/**
 * Merges a loaded Open LUT base with local player-recorded overrides (local records win per seed).
 */
export class CompositeTimelessSeedProvider implements TimelessSeedProvider {
  readonly id = 'composite';
  readonly labelKo = '로컬 장부 + 오픈 LUT';

  private readonly local: LocalLedgerProvider;
  private readonly lut: OpenLutBinaryProvider;

  constructor(local: LocalLedgerProvider, lut: OpenLutBinaryProvider) {
    this.local = local;
    this.lut = lut;
  }

  async resolveSeed(query: TimelessSeedQuery): Promise<Record<string, string> | null> {
    const fromLocal = await this.local.resolveSeed(query);
    if (fromLocal) return fromLocal;
    return this.lut.resolveSeed(query);
  }

  async getSocketTable(
    treeVersion: '1_0' | '0_5',
    socketId: string,
    family: TimelessFamily,
  ): Promise<TimelessSeedTable | null> {
    const [lutTable, localTable] = await Promise.all([
      this.lut.getSocketTable(treeVersion, socketId, family),
      this.local.getSocketTable(treeVersion, socketId, family),
    ]);
    if (!lutTable) return localTable;
    if (!localTable || localTable.seeds.length === 0) return lutTable;

    // Fast merge: clone LUT matrix and overlay local seeds (appending any new seeds).
    const colCount = lutTable.notableNodeIds.length;
    const lutColByNode = new Map<string, number>();
    lutTable.notableNodeIds.forEach((id, idx) => lutColByNode.set(id, idx));
    const lutPalById = new Map<string, number>();
    lutTable.notablePalette.forEach((id, idx) => lutPalById.set(id, idx + 1));

    const lutSeedToRow = new Map<number, number>();
    for (let r = 0; r < lutTable.seeds.length; r += 1) {
      lutSeedToRow.set(lutTable.seeds[r], r);
    }

    const extraLocalRows: number[] = [];
    for (let lr = 0; lr < localTable.seeds.length; lr += 1) {
      if (!lutSeedToRow.has(localTable.seeds[lr])) extraLocalRows.push(lr);
    }

    const totalRows = lutTable.seeds.length + extraLocalRows.length;
    const seeds = new Int32Array(totalRows);
    const matrix = new Uint16Array(totalRows * colCount);
    seeds.set(lutTable.seeds, 0);
    matrix.set(lutTable.matrix, 0);

    let desecratedStrides: Uint8Array | undefined;
    if (lutTable.desecratedStrides) {
      desecratedStrides = new Uint8Array(totalRows * 2);
      desecratedStrides.set(lutTable.desecratedStrides, 0);
      desecratedStrides.fill(255, lutTable.seeds.length * 2);
    }

    const writeLocalRow = (destRow: number, localRow: number) => {
      const destBase = destRow * colCount;
      const srcBase = localRow * localTable.notableNodeIds.length;
      for (let lc = 0; lc < localTable.notableNodeIds.length; lc += 1) {
        const pal = localTable.matrix[srcBase + lc];
        if (pal === 0) continue;
        const destCol = lutColByNode.get(localTable.notableNodeIds[lc]);
        const destPal = lutPalById.get(localTable.notablePalette[pal - 1]);
        if (destCol !== undefined && destPal !== undefined) {
          matrix[destBase + destCol] = destPal;
        }
      }
    };

    for (let lr = 0; lr < localTable.seeds.length; lr += 1) {
      const existingRow = lutSeedToRow.get(localTable.seeds[lr]);
      if (existingRow !== undefined) {
        writeLocalRow(existingRow, lr);
      }
    }
    for (let i = 0; i < extraLocalRows.length; i += 1) {
      const lr = extraLocalRows[i];
      const destRow = lutTable.seeds.length + i;
      seeds[destRow] = localTable.seeds[lr];
      writeLocalRow(destRow, lr);
    }

    const totalSeeds = totalSeedsForFamily(family);
    return {
      treeVersion,
      socketId,
      family,
      notableNodeIds: lutTable.notableNodeIds,
      notablePalette: lutTable.notablePalette,
      seeds,
      matrix,
      ...(desecratedStrides ? { desecratedStrides } : {}),
      coverage: {
        knownSeeds: totalRows,
        totalSeeds,
        kind: totalRows >= totalSeeds ? 'full_lut' : lutTable.coverage.kind,
        labelKo: `${lutTable.coverage.labelKo} + 로컬 ${localTable.seeds.length}건`,
      },
    };
  }

  async coverage(
    treeVersion: '1_0' | '0_5',
    socketId: string,
    family: TimelessFamily,
  ): Promise<TimelessSeedCoverage> {
    const [lutCov, localCov] = await Promise.all([
      this.lut.coverage(treeVersion, socketId, family),
      this.local.coverage(treeVersion, socketId, family),
    ]);
    if (lutCov.knownSeeds === 0) return localCov;
    if (localCov.knownSeeds === 0) return lutCov;
    return {
      knownSeeds: Math.min(lutCov.totalSeeds, Math.max(lutCov.knownSeeds, localCov.knownSeeds)),
      totalSeeds: lutCov.totalSeeds,
      kind: lutCov.kind,
      labelKo: `${lutCov.labelKo} + 로컬 ${localCov.knownSeeds}건`,
    };
  }
}
