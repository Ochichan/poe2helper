import { isTemporarySession } from '../services/appStorage';
import type { DatasetPayload } from './useAppStore';

export type SavedWorkspace = Partial<DatasetPayload & {
  clientLogPath: string;
  buildPlannerDir: string;
  hideoutSoundEnabled: boolean;
}>;

const key = 'wraeclast_ledger_state_v2';
const marker = 'indexeddb:workspace:1';
let database: Promise<IDBDatabase> | undefined;
let usingDatabase = false;

function openDatabase(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('wraeclast-workspace', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('workspace');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); database = undefined; };
        resolve(db);
      };
    }).catch(error => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

export class DamagedWorkspace extends Error {
  constructor(readonly raw: string, readonly inDatabase = false) {
    super('기기에 저장된 작업 공간을 읽을 수 없습니다.');
  }
}

export class MissingWorkspace extends Error {}

/** If a parsed legacy shape fails during render, offer its original bytes without overwriting a newer save. */
export function recoveryForRenderFailure(saved: SavedWorkspace): Error {
  try {
    const json = JSON.stringify(saved);
    if (usingDatabase) return new DamagedWorkspace(json, true);
    const raw = localStorage.getItem(key);
    if (raw !== null && raw !== marker && JSON.stringify(JSON.parse(raw)) === json) return new DamagedWorkspace(raw);
  } catch {
    // Storage may now be unavailable. Retry and an isolated session are still possible.
  }
  return new Error('작업 공간을 열 수 없습니다.');
}

async function updateStoredRecord(update: (store: IDBObjectStore, current: unknown) => void): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('workspace', 'readwrite');
    const store = tx.objectStore('workspace');
    const request = store.get(key);
    request.onsuccess = () => {
      try {
        update(store, request.result);
        tx.commit?.();
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export function createWorkspaceIfMissing(): Promise<void> {
  return updateStoredRecord((store, current) => {
    if (current === undefined) store.add({}, key);
  });
}

async function putRecord(recordKey: string, value: string | SavedWorkspace): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('workspace', 'readwrite');
    tx.objectStore('workspace').put(value, recordKey);
    tx.commit?.();
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

/** Until the unmodified source has a backup, leave it as the active profile. */
export async function archiveDamagedWorkspace(damaged: DamagedWorkspace): Promise<void> {
  const { raw } = damaged;
  const backup = key + '.backup.' + new Date().toISOString() + '.' + crypto.getRandomValues(new Uint32Array(1))[0];
  if (damaged.inDatabase) {
    await updateStoredRecord((store, current) => {
      if (JSON.stringify(current) !== raw) return;
      store.add(current, backup);
      store.put({}, key);
    });
    return;
  }
  if (localStorage.getItem(key) !== raw) return;
  try {
    localStorage.setItem(backup, raw);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error;
    await putRecord(backup, raw);
  }
  if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
}

export async function readWorkspace(): Promise<SavedWorkspace> {
  const raw = localStorage.getItem(key);
  if (raw === null) return {};
  if (raw !== marker) {
    try {
      const value: unknown = JSON.parse(raw);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as SavedWorkspace;
    } catch {
      // Keep the original bytes until the user chooses to archive or download them.
    }
    throw new DamagedWorkspace(raw);
  }

  usingDatabase = true;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('workspace');
    const request = tx.objectStore('workspace').get(key);
    // A successful lookup with no record is different from a failed read.
    tx.oncomplete = () => {
      const value: unknown = request.result;
      if (value === undefined) reject(new MissingWorkspace());
      else if (value && typeof value === 'object' && !Array.isArray(value)) resolve(value as SavedWorkspace);
      else {
        try { reject(new DamagedWorkspace(JSON.stringify(value), true)); }
        catch (error) { reject(error); }
      }
    };
    tx.onabort = () => reject(tx.error);
  });
}

export async function saveWorkspace(state: SavedWorkspace): Promise<void> {
  if (isTemporarySession()) return;
  const previous = localStorage.getItem(key);
  if (!usingDatabase && previous !== marker) {
    try {
      localStorage.setItem(key, JSON.stringify(state));
      return;
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error;
    }
  }
  // Keep all subsequent saves on the same backend, including edits made while the first put is pending.
  usingDatabase = true;
  await putRecord(key, state);
  // A reload sees either the last legacy save or a committed database record.
  const latest = localStorage.getItem(key);
  if (latest === marker) return;
  if (latest === previous) localStorage.setItem(key, marker);
  else usingDatabase = false; // Another tab saved a newer legacy snapshot during migration.
}
