/**
 * Local IndexedDB vault (`wl-vault-v1`) with transparent in-memory fallback.
 *
 * Breaks large collections (90d+ market history, map run ledgers, stash snapshots,
 * filter documents, meta samples, and cached web PoB2 bundles) out of the 5 MiB
 * localStorage quota while keeping Node/Vitest/private-browsing modes crash-free.
 */

export const LOCAL_VAULT_DB_NAME = 'wl-vault-v1';
export const LOCAL_VAULT_DB_VERSION = 2;

export const LOCAL_VAULT_STORES = [
  'market_history',
  'map_runs',
  'stash_snapshots',
  'filter_docs',
  'meta_samples',
  'pob_web_cache',
  'timeless_seeds',
  'kv_meta',
] as const;

export type LocalVaultStoreName = (typeof LOCAL_VAULT_STORES)[number];

export interface LocalVaultEntry<T = unknown> {
  key: string;
  value: T;
  updatedAt: number;
}

export interface LocalVaultBackend {
  readonly kind: 'indexeddb' | 'memory';
  get<T>(store: LocalVaultStoreName, key: string): Promise<T | null>;
  set<T>(store: LocalVaultStoreName, key: string, value: T): Promise<void>;
  setMany<T>(store: LocalVaultStoreName, entries: ReadonlyArray<{ key: string; value: T }>): Promise<void>;
  getAll<T>(store: LocalVaultStoreName): Promise<Array<LocalVaultEntry<T>>>;
  delete(store: LocalVaultStoreName, key: string): Promise<void>;
  clear(store: LocalVaultStoreName): Promise<void>;
  count(store: LocalVaultStoreName): Promise<number>;
}

export function createMemoryVaultBackend(): LocalVaultBackend {
  const tables = new Map<LocalVaultStoreName, Map<string, LocalVaultEntry>>();
  for (const name of LOCAL_VAULT_STORES) {
    tables.set(name, new Map());
  }
  const tableOf = (store: LocalVaultStoreName) => tables.get(store)!;

  return {
    kind: 'memory',
    async get<T>(store: LocalVaultStoreName, key: string): Promise<T | null> {
      const hit = tableOf(store).get(key);
      return hit ? (hit.value as T) : null;
    },
    async set<T>(store: LocalVaultStoreName, key: string, value: T): Promise<void> {
      tableOf(store).set(key, { key, value, updatedAt: Date.now() });
    },
    async setMany<T>(
      store: LocalVaultStoreName,
      entries: ReadonlyArray<{ key: string; value: T }>,
    ): Promise<void> {
      const t = tableOf(store);
      const now = Date.now();
      for (const entry of entries) {
        t.set(entry.key, { key: entry.key, value: entry.value, updatedAt: now });
      }
    },
    async getAll<T>(store: LocalVaultStoreName): Promise<Array<LocalVaultEntry<T>>> {
      return [...tableOf(store).values()] as Array<LocalVaultEntry<T>>;
    },
    async delete(store: LocalVaultStoreName, key: string): Promise<void> {
      tableOf(store).delete(key);
    },
    async clear(store: LocalVaultStoreName): Promise<void> {
      tableOf(store).clear();
    },
    async count(store: LocalVaultStoreName): Promise<number> {
      return tableOf(store).size;
    },
  };
}

function idbAvailable(): boolean {
  try {
    return typeof globalThis !== 'undefined' && typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null;
  } catch {
    return false;
  }
}

function openIdb(name: string, version: number, onInvalidate: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = globalThis.indexedDB.open(name, version);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('IndexedDB open threw'));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of LOCAL_VAULT_STORES) {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store, { keyPath: 'key' });
        }
      }
    };
    req.onblocked = () => reject(new Error('IndexedDB open blocked by another tab or connection'));
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => onInvalidate();
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // Ignore close error on already-closing connection
        }
        onInvalidate();
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

const IDB_RETRY_BACKOFF_MS = 30_000;
const FATAL_IDB_ERROR_NAMES = new Set([
  'InvalidStateError',
  'TransactionInactiveError',
  'UnknownError',
  'AbortError',
  'VersionError',
]);

function isFatalIdbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err && typeof (err as { name: unknown }).name === 'string' ? (err as { name: string }).name : '';
  if (FATAL_IDB_ERROR_NAMES.has(name)) return true;
  // Some browsers fire tx.onabort with tx.error === null when the connection dies.
  if (err instanceof Error && /\baborted\b/i.test(err.message)) return true;
  return false;
}

function createIndexedDbBackend(dbName = LOCAL_VAULT_DB_NAME): LocalVaultBackend {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const fallback = createMemoryVaultBackend();
  let fallbackUntil = 0;

  const isFallbackActive = (): boolean => !idbAvailable() || Date.now() < fallbackUntil;

  const enterFallback = () => {
    fallbackUntil = Date.now() + IDB_RETRY_BACKOFF_MS;
    dbPromise = null;
  };

  const invalidateDb = () => {
    dbPromise = null;
  };

  const getDb = async (): Promise<IDBDatabase | null> => {
    if (isFallbackActive()) {
      return null;
    }
    if (!dbPromise) {
      dbPromise = openIdb(dbName, LOCAL_VAULT_DB_VERSION, invalidateDb);
    }
    try {
      const db = await dbPromise;
      fallbackUntil = 0;
      return db;
    } catch {
      enterFallback();
      return null;
    }
  };

  /**
   * Executes an IndexedDB transaction, retrying once after closing and invalidating a stale/closed
   * connection (common in WKWebView/Safari after suspend) and degrading cleanly to a timed memory fallback.
   */
  const runIdb = async <T>(
    execute: (db: IDBDatabase) => Promise<T>,
    fallbackExec: () => Promise<T>,
  ): Promise<T> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const db = await getDb();
      if (!db) return fallbackExec();
      try {
        const result = await execute(db);
        fallbackUntil = 0;
        return result;
      } catch (err) {
        if (!isFatalIdbError(err)) {
          // Keep the healthy IDBDatabase connection open for non-fatal per-op failures (e.g. QuotaExceededError, DataCloneError).
          return fallbackExec();
        }
        try {
          db.close();
        } catch {
          // Ignore close error on already-closing connection
        }
        dbPromise = null;
        if (attempt === 1) {
          enterFallback();
          return fallbackExec();
        }
      }
    }
    return fallbackExec();
  };

  return {
    get kind(): 'indexeddb' | 'memory' {
      return isFallbackActive() ? 'memory' : 'indexeddb';
    },
    async get<T>(store: LocalVaultStoreName, key: string): Promise<T | null> {
      return runIdb(
        (db) =>
          new Promise<T | null>((resolve, reject) => {
            const tx = db.transaction(store, 'readonly');
            const req = tx.objectStore(store).get(key);
            req.onsuccess = () => {
              const row = req.result as LocalVaultEntry<T> | undefined;
              resolve(row ? row.value : null);
            };
            req.onerror = () => reject(req.error ?? new Error(`IndexedDB get failed: ${store}/${key}`));
            tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB get aborted: ${store}/${key}`));
          }),
        () => fallback.get<T>(store, key),
      );
    },
    async set<T>(store: LocalVaultStoreName, key: string, value: T): Promise<void> {
      return runIdb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).put({ key, value, updatedAt: Date.now() } satisfies LocalVaultEntry<T>);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB set failed: ${store}/${key}`));
            tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB set aborted: ${store}/${key}`));
          }),
        () => fallback.set(store, key, value),
      );
    },
    async setMany<T>(
      store: LocalVaultStoreName,
      entries: ReadonlyArray<{ key: string; value: T }>,
    ): Promise<void> {
      if (entries.length === 0) return;
      return runIdb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            const os = tx.objectStore(store);
            const now = Date.now();
            for (const entry of entries) {
              os.put({ key: entry.key, value: entry.value, updatedAt: now } satisfies LocalVaultEntry<T>);
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB setMany failed: ${store}`));
            tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB setMany aborted: ${store}`));
          }),
        () => fallback.setMany(store, entries),
      );
    },
    async getAll<T>(store: LocalVaultStoreName): Promise<Array<LocalVaultEntry<T>>> {
      return runIdb(
        (db) =>
          new Promise<Array<LocalVaultEntry<T>>>((resolve, reject) => {
            const tx = db.transaction(store, 'readonly');
            const req = tx.objectStore(store).getAll();
            req.onsuccess = () => resolve((req.result as Array<LocalVaultEntry<T>>) ?? []);
            req.onerror = () => reject(req.error ?? new Error(`IndexedDB getAll failed: ${store}`));
            tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB getAll aborted: ${store}`));
          }),
        () => fallback.getAll<T>(store),
      );
    },
    async delete(store: LocalVaultStoreName, key: string): Promise<void> {
      return runIdb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB delete failed: ${store}/${key}`));
            tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB delete aborted: ${store}/${key}`));
          }),
        () => fallback.delete(store, key),
      );
    },
    async clear(store: LocalVaultStoreName): Promise<void> {
      return runIdb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB clear failed: ${store}`));
            tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB clear aborted: ${store}`));
          }),
        () => fallback.clear(store),
      );
    },
    async count(store: LocalVaultStoreName): Promise<number> {
      return runIdb(
        (db) =>
          new Promise<number>((resolve, reject) => {
            const tx = db.transaction(store, 'readonly');
            const req = tx.objectStore(store).count();
            req.onsuccess = () => resolve(typeof req.result === 'number' ? req.result : 0);
            req.onerror = () => reject(req.error ?? new Error(`IndexedDB count failed: ${store}`));
            tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB count aborted: ${store}`));
          }),
        () => fallback.count(store),
      );
    },
  };
}

let activeBackend: LocalVaultBackend | null = null;

export function getLocalVault(): LocalVaultBackend {
  if (!activeBackend) {
    activeBackend = idbAvailable() ? createIndexedDbBackend() : createMemoryVaultBackend();
  }
  return activeBackend;
}

/** Test-only injection hook for deterministic unit tests. */
export function setLocalVaultForTests(backend: LocalVaultBackend | null): void {
  activeBackend = backend;
}

export interface StorageReadLike {
  getItem(key: string): string | null;
}

/**
 * Idempotently migrates a legacy JSON array/object from localStorage into a vault store once.
 * Original localStorage entry is preserved untouched as a rollback safety net.
 */
export async function migrateLegacyLocalStorageKey<T>(input: {
  legacyKey: string;
  targetStore: LocalVaultStoreName;
  targetKey: string;
  parse: (raw: string) => T | null;
  storage?: StorageReadLike | null;
  vault?: LocalVaultBackend;
}): Promise<{ migrated: boolean; value: T | null }> {
  const vault = input.vault ?? getLocalVault();
  const markerKey = `migrated:${input.legacyKey}->${input.targetStore}/${input.targetKey}`;
  const already = await vault.get<boolean>('kv_meta', markerKey);
  if (already) {
    return { migrated: false, value: await vault.get<T>(input.targetStore, input.targetKey) };
  }

  let storage = input.storage;
  if (storage === undefined) {
    try {
      storage = typeof window !== 'undefined' ? window.localStorage : null;
    } catch {
      storage = null;
    }
  }
  let raw: string | null = null;
  try {
    raw = storage?.getItem(input.legacyKey) ?? null;
  } catch {
    raw = null;
  }
  if (!raw) {
    await vault.set('kv_meta', markerKey, true);
    return { migrated: false, value: null };
  }
  const parsed = input.parse(raw);
  if (parsed === null) {
    await vault.set('kv_meta', markerKey, true);
    return { migrated: false, value: null };
  }
  const existing = await vault.get<T>(input.targetStore, input.targetKey);
  if (existing === null) {
    await vault.set(input.targetStore, input.targetKey, parsed);
  }
  await vault.set('kv_meta', markerKey, true);
  return { migrated: existing === null, value: existing ?? parsed };
}
