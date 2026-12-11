type AppStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
let temporary: AppStorage | undefined;

/** A recovery session must never overwrite a saved profile, even if storage access returns. */
export function startTemporarySession(): void {
  const values = new Map<string, string>();
  temporary = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: key => { values.delete(key); },
  };
}

export function isTemporarySession(): boolean {
  return temporary !== undefined;
}

export function appStorage(): AppStorage {
  return temporary ?? (typeof window === 'undefined' ? globalThis.localStorage : window.localStorage);
}
