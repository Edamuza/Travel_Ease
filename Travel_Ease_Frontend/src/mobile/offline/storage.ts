import type { AsyncStorage } from "@tanstack/query-persist-client-core";

const DEFAULT_DB_NAME = "travelease-offline-cache";
const DEFAULT_STORE_NAME = "kv";
const DB_VERSION = 1;
const OFFLINE_CACHE_KEY_PREFIX = "travelease:offline-cache:";

let quotaWarningLogged = false;

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return (
    candidate.name === "QuotaExceededError" ||
    candidate.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
}

function logQuotaExceededOnce(err: unknown): void {
  if (quotaWarningLogged) return;
  quotaWarningLogged = true;
  console.warn(
    "[offline-storage] localStorage quota exceeded; evicting cached offline data.",
    err,
  );
}

export function resetStorageStateForTests(): void {
  quotaWarningLogged = false;
}

interface SerializedQueryEntry {
  queryKey?: unknown;
  state?: {
    dataUpdatedAt?: unknown;
  };
}

interface SerializedPersistedClient {
  timestamp?: unknown;
  clientState?: {
    queries?: SerializedQueryEntry[];
    mutations?: unknown[];
  };
}

function getQueryEvictionPriority(queryKey: unknown): number {
  if (!Array.isArray(queryKey) || queryKey.length < 2) return 0;
  const [scope, domain] = queryKey;
  if (scope === "businesses" && domain === "detail") return 1;
  if (scope === "mobile") {
    if (domain === "businesses") return 1;
    if (domain === "role") return 2;
    if (domain === "activities" || domain === "plan") return 3;
    if (domain === "plans") return 4;
    if (domain === "directory") return 5; // Drop directory last among content caches
    if (domain === "traveler") return 6;  // Keep traveler identity last for offline boot
  }
  return 0;
}

function getQueryUpdatedAt(entry: SerializedQueryEntry): number {
  const ts = entry.state?.dataUpdatedAt;
  return typeof ts === "number" && Number.isFinite(ts) ? ts : 0;
}

function collectOtherOfflineKeys(storage: Storage, currentKey: string): string[] {
  const candidates: Array<{ key: string; timestamp: number; isDirectory: boolean }> = [];
  try {
    const len = typeof storage.length === "number" ? storage.length : 0;
    for (let i = 0; i < len; i += 1) {
      const k = storage.key(i);
      if (!k || k === currentKey || !k.startsWith(OFFLINE_CACHE_KEY_PREFIX)) continue;
      let timestamp = 0;
      try {
        const raw = storage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw) as { timestamp?: unknown };
          if (typeof parsed?.timestamp === "number") timestamp = parsed.timestamp;
        }
      } catch {
        // Unparseable entry: treat as oldest
      }
      candidates.push({
        key: k,
        timestamp,
        isDirectory: k.includes("directory"),
      });
    }
  } catch {
    return [];
  }
  candidates.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? 1 : -1;
    return a.timestamp - b.timestamp;
  });
  return candidates.map((c) => c.key);
}

function tryWriteWithQuotaEviction(storage: Storage, key: string, value: string): boolean {
  // 1. Drop other offline cache keys (oldest first, directory keys last).
  for (const otherKey of collectOtherOfflineKeys(storage, key)) {
    try {
      storage.removeItem(otherKey);
    } catch {
      // Ignore removal error
    }
    try {
      storage.setItem(key, value);
      return true;
    } catch (retryErr) {
      if (!isQuotaExceededError(retryErr)) return false;
    }
  }

  // 2. If value is a serialized PersistedClient, drop oldest/least-important queries
  //    one at a time (directory last) until the snapshot fits.
  let parsed: SerializedPersistedClient | null = null;
  try {
    const candidate = JSON.parse(value) as SerializedPersistedClient;
    if (candidate && typeof candidate === "object" && Array.isArray(candidate.clientState?.queries)) {
      parsed = candidate;
    }
  } catch {
    parsed = null;
  }

  if (!parsed?.clientState?.queries || parsed.clientState.queries.length === 0) {
    return false;
  }

  const ranked = parsed.clientState.queries
    .map((query, index) => ({
      index,
      priority: getQueryEvictionPriority(query.queryKey),
      updatedAt: getQueryUpdatedAt(query),
    }))
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.updatedAt - b.updatedAt;
    });

  const dropped = new Set<number>();
  for (const victim of ranked) {
    dropped.add(victim.index);
    const remaining = parsed.clientState.queries.filter((_, idx) => !dropped.has(idx));
    const trimmed: SerializedPersistedClient = {
      ...parsed,
      clientState: {
        ...parsed.clientState,
        queries: remaining,
      },
    };
    try {
      storage.setItem(key, JSON.stringify(trimmed));
      return true;
    } catch (retryErr) {
      if (!isQuotaExceededError(retryErr)) return false;
    }
  }

  return false;
}

export interface OfflineStorageOptions {
  dbName?: string;
  storeName?: string;
  indexedDB?: IDBFactory | null;
  fallbackStorage?: Storage | null;
}

function getDefaultIndexedDB(): IDBFactory | null {
  try {
    if (typeof globalThis !== "undefined" && "indexedDB" in globalThis && globalThis.indexedDB) {
      return globalThis.indexedDB;
    }
  } catch {
    // Accessing indexedDB can throw SecurityError in restricted WebViews.
  }
  return null;
}

function getDefaultLocalStorage(): Storage | null {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Private mode or restricted storage.
  }
  return null;
}

function openDatabase(idb: IDBFactory, dbName: string, storeName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = idb.open(dbName, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Failed to open IndexedDB"));
    request.onblocked = () => reject(new Error("IndexedDB open blocked"));
  });
}

function runTransaction<T>(
  db: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(storeName, mode);
    } catch (err) {
      reject(err);
      return;
    }
    const store = tx.objectStore(storeName);
    const req = op(store);
    let result: T;
    req.onsuccess = () => {
      result = req.result;
    };
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export function createLocalStorageAdapter(storage: Storage | null = getDefaultLocalStorage()): AsyncStorage<string> {
  const memory = new Map<string, string>();
  return {
    getItem: async (key) => {
      if (memory.has(key)) {
        return memory.get(key) ?? null;
      }
      if (storage) {
        try {
          return storage.getItem(key);
        } catch {
          // Fall through to memory.
        }
      }
      return null;
    },
    setItem: async (key, value) => {
      if (storage) {
        try {
          storage.setItem(key, value);
          memory.delete(key);
          return;
        } catch (err) {
          if (isQuotaExceededError(err)) {
            logQuotaExceededOnce(err);
            if (tryWriteWithQuotaEviction(storage, key, value)) {
              memory.delete(key);
              return;
            }
          }
          // Quota still exceeded or private mode: fall through to memory, never throw.
        }
      }
      memory.set(key, value);
    },
    removeItem: async (key) => {
      if (storage) {
        try {
          storage.removeItem(key);
        } catch {
          // Ignore storage error.
        }
      }
      memory.delete(key);
    },
  };
}

/**
 * IndexedDB-backed AsyncStorage for TanStack Query persistence, with automatic
 * fallback to localStorage (and in-memory as a last resort) if IndexedDB is
 * unavailable or fails (e.g. WKWebView private mode or jsdom).
 */
export function createIndexedDbStorage(options: OfflineStorageOptions = {}): AsyncStorage<string> {
  const dbName = options.dbName ?? DEFAULT_DB_NAME;
  const storeName = options.storeName ?? DEFAULT_STORE_NAME;
  const idb = options.indexedDB === undefined ? getDefaultIndexedDB() : options.indexedDB;
  const fallback = createLocalStorageAdapter(
    options.fallbackStorage === undefined ? getDefaultLocalStorage() : options.fallbackStorage,
  );

  if (!idb) {
    return fallback;
  }

  let dbPromise: Promise<IDBDatabase> | null = null;
  let idbBroken = false;

  const getDb = async (): Promise<IDBDatabase | null> => {
    if (idbBroken) return null;
    if (!dbPromise) {
      dbPromise = openDatabase(idb, dbName, storeName).then((db) => {
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        return db;
      });
    }
    try {
      return await dbPromise;
    } catch {
      dbPromise = null;
      idbBroken = true;
      return null;
    }
  };

  return {
    getItem: async (key) => {
      const db = await getDb();
      if (db) {
        try {
          const value = await runTransaction<unknown>(db, storeName, "readonly", (store) =>
            store.get(key),
          );
          if (typeof value === "string") return value;
          if (value === undefined || value === null) return null;
          return String(value);
        } catch {
          dbPromise = null;
        }
      }
      return fallback.getItem(key);
    },
    setItem: async (key, value) => {
      const db = await getDb();
      if (db) {
        try {
          await runTransaction(db, storeName, "readwrite", (store) => store.put(value, key));
          return;
        } catch {
          dbPromise = null;
        }
      }
      await fallback.setItem(key, value);
    },
    removeItem: async (key) => {
      const db = await getDb();
      if (db) {
        try {
          await runTransaction(db, storeName, "readwrite", (store) => store.delete(key));
        } catch {
          dbPromise = null;
        }
      }
      await fallback.removeItem(key);
    },
  };
}
