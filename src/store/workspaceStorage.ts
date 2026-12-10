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

export async function readWorkspace(): Promise<SavedWorkspace> {
  const raw = localStorage.getItem(key);
  if (raw !== marker) return raw ? JSON.parse(raw) : {};

  usingDatabase = true;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('workspace');
    const request = tx.objectStore('workspace').get(key);
    tx.oncomplete = () => request.result
      ? resolve(request.result)
      : reject(new Error('저장한 작업 공간을 찾지 못했습니다.'));
    tx.onabort = () => reject(tx.error);
  });
}

export async function saveWorkspace(state: SavedWorkspace): Promise<void> {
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
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('workspace', 'readwrite');
    tx.objectStore('workspace').put(state, key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  // A reload sees either the last legacy save or a committed database record.
  const latest = localStorage.getItem(key);
  if (latest === marker) return;
  if (latest === previous) localStorage.setItem(key, marker);
  else usingDatabase = false; // Another tab saved a newer legacy snapshot during migration.
}
