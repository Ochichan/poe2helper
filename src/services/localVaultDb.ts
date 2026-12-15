/**
 * Local IndexedDB vault (`wl-vault-v1`) with transparent in-memory fallback.
 *
 * Breaks large collections (90d+ market history, map run ledgers, stash snapshots,
 * filter documents, meta samples, and cached web PoB2 bundles) out of the 5 MiB
 * localStorage quota while keeping Node/Vitest/private-browsing modes crash-free.
 */

export const LOCAL_VAULT_DB_NAME = 'wl-vault-v1';
export const LOCAL_VAULT_DB_VERSION = 1;

export const LOCAL_VAULT_STORES = [
  'market_history',
  'map_runs',
  'stash_snapshots',
  'filter_docs',
  'meta_samples',
  'pob_web_cache',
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

function openIdb(name: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = globalThis.indexedDB.open(name, version);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of LOCAL_VAULT_STORES) {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store, { keyPath: 'key' });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

function createIndexedDbBackend(dbName = LOCAL_VAULT_DB_NAME): LocalVaultBackend {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const fallback = createMemoryVaultBackend();
  let useFallback = false;

  const getDb = async (): Promise<IDBDatabase | null> => {
    if (useFallback || !idbAvailable()) {
      useFallback = true;
      return null;
    }
    if (!dbPromise) {
      dbPromise = openIdb(dbName, LOCAL_VAULT_DB_VERSION);
    }
    try {
      return await dbPromise;
    } catch {
      useFallback = true;
      dbPromise = null;
      return null;
    }
  };

  return {
    kind: 'indexeddb',
    async get<T>(store: LocalVaultStoreName, key: string): Promise<T | null> {
      const db = await getDb();
      if (!db) return fallback.get<T>(store, key);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get(key);
        req.onsuccess = () => {
          const row = req.result as LocalVaultEntry<T> | undefined;
          resolve(row ? row.value : null);
        };
        req.onerror = () => reject(req.error ?? new Error(`IndexedDB get failed: ${store}/${key}`));
      });
    },
    async set<T>(store: LocalVaultStoreName, key: string, value: T): Promise<void> {
      const db = await getDb();
      if (!db) return fallback.set(store, key, value);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put({ key, value, updatedAt: Date.now() } satisfies LocalVaultEntry<T>);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB set failed: ${store}/${key}`));
      });
    },
    async setMany<T>(
      store: LocalVaultStoreName,
      entries: ReadonlyArray<{ key: string; value: T }>,
    ): Promise<void> {
      if (entries.length === 0) return;
      const db = await getDb();
      if (!db) return fallback.setMany(store, entries);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        const os = tx.objectStore(store);
        const now = Date.now();
        for (const entry of entries) {
          os.put({ key: entry.key, value: entry.value, updatedAt: now } satisfies LocalVaultEntry<T>);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB setMany failed: ${store}`));
      });
    },
    async getAll<T>(store: LocalVaultStoreName): Promise<Array<LocalVaultEntry<T>>> {
      const db = await getDb();
      if (!db) return fallback.getAll<T>(store);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).getAll();
        req.onsuccess = () => resolve((req.result as Array<LocalVaultEntry<T>>) ?? []);
        req.onerror = () => reject(req.error ?? new Error(`IndexedDB getAll failed: ${store}`));
      });
    },
    async delete(store: LocalVaultStoreName, key: string): Promise<void> {
      const db = await getDb();
      if (!db) return fallback.delete(store, key);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB delete failed: ${store}/${key}`));
      });
    },
    async clear(store: LocalVaultStoreName): Promise<void> {
      const db = await getDb();
      if (!db) return fallback.clear(store);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB clear failed: ${store}`));
      });
    },
    async count(store: LocalVaultStoreName): Promise<number> {
      const db = await getDb();
      if (!db) return fallback.count(store);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).count();
        req.onsuccess = () => resolve(typeof req.result === 'number' ? req.result : 0);
        req.onerror = () => reject(req.error ?? new Error(`IndexedDB count failed: ${store}`));
      });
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
