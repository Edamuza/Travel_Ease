import type { DehydrateOptions, Query, QueryClient, QueryKey } from "@tanstack/react-query";
import type { AsyncStorage, PersistedClient, Persister } from "@tanstack/query-persist-client-core";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import { persistQueryClientSave } from "@tanstack/query-persist-client-core";
import pkg from "../../../package.json";
import type { Plan } from "../domain";
import { createIndexedDbStorage } from "./storage";

export const OFFLINE_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const OFFLINE_CACHE_BUSTER = pkg.version;

const STORAGE_KEY_PREFIX = "travelease:offline-cache:v1:traveler:";
const TRAVELER_ID_KEY = "te_offline_traveler_id";
const DEFAULT_TRAVELER_ID = "demo";

let activePersister: Persister | null = null;

export function buildOfflineStorageKey(travelerId: string | number): string {
  return `${STORAGE_KEY_PREFIX}${String(travelerId)}`;
}

export function getStoredTravelerId(): string {
  try {
    const stored = localStorage.getItem(TRAVELER_ID_KEY);
    if (stored && stored.trim().length > 0) return stored.trim();
  } catch {
    // Storage unavailable
  }
  return DEFAULT_TRAVELER_ID;
}

export function setStoredTravelerId(travelerId: string | number): void {
  try {
    localStorage.setItem(TRAVELER_ID_KEY, String(travelerId));
  } catch {
    // Storage unavailable
  }
}

/**
 * Only persist successful READ queries owned by the mobile offline experience:
 * - ["mobile", "plans", ...]        (Trips list tabs: plans / ongoing / previous)
 * - ["mobile", "plan", planId]     (Plan detail)
 * - ["mobile", "activities", id]   (Plan activities / stops)
 * - ["mobile", "role", planId]     (Traveler role for shared trips so controls stay dimmed offline)
 * - ["mobile", "directory"]        (Businesses directory)
 * - ["mobile", "businesses", ...]   (Any mobile business list/detail key)
 * - ["mobile", "traveler"]         (Demo Traveler identity so offline boot works)
 * - ["currency", "rates"]           (Display prices offline)
 * - ["businesses", "detail", id]   (Business detail used by Detail screen)
 */
export function isPersistableQueryKey(queryKey: QueryKey): boolean {
  if (!Array.isArray(queryKey) || queryKey.length < 2) return false;
  const [scope, domain] = queryKey;
  if (scope === "currency") return domain === "rates" && queryKey.length === 2;
  if (scope === "mobile") {
    if (domain === "role") {
      return queryKey.length >= 3 && queryKey[2] != null;
    }
    return (
      domain === "plans" ||
      domain === "plan" ||
      domain === "activities" ||
      domain === "directory" ||
      domain === "businesses" ||
      domain === "traveler"
    );
  }
  if (scope === "businesses" && domain === "detail" && queryKey.length >= 3) {
    return true;
  }
  return false;
}

export function shouldDehydrateOfflineQuery(query: Query): boolean {
  return query.state.status === "success" && isPersistableQueryKey(query.queryKey);
}

export function createOfflineDehydrateOptions(): DehydrateOptions {
  return {
    shouldDehydrateQuery: shouldDehydrateOfflineQuery,
    shouldDehydrateMutation: () => false,
  };
}

export interface CreateOfflinePersisterOptions {
  storage?: AsyncStorage<string>;
  travelerId?: string | number;
  throttleTime?: number;
}

export function createOfflinePersister(
  options: CreateOfflinePersisterOptions = {},
): Persister {
  const storage = options.storage ?? createIndexedDbStorage();
  const travelerId = options.travelerId ?? getStoredTravelerId();
  return createAsyncStoragePersister({
    storage,
    key: buildOfflineStorageKey(travelerId),
    throttleTime: options.throttleTime ?? 1000,
  });
}

export interface DynamicTravelerPersister extends Persister {
  /** Current traveler ID whose storage slot is active. */
  getTravelerId: () => string;
  /** Switch to a newly resolved Traveler ID and migrate any temporary slot. */
  setTravelerId: (travelerId: string | number) => Promise<void>;
  /** Bypass throttling and immediately persist the given client state. */
  flush: (client: PersistedClient) => Promise<void>;
}

/**
 * Persister that delegates to @tanstack/query-async-storage-persister under
 * the current Traveler's storage key, and supports immediate unthrottled flush
 * (e.g. after deleting a plan).
 */
export function createDynamicTravelerPersister(
  options: Omit<CreateOfflinePersisterOptions, "travelerId"> & {
    initialTravelerId?: string | number;
  } = {},
): DynamicTravelerPersister {
  const storage = options.storage ?? createIndexedDbStorage();
  const throttleTime = options.throttleTime ?? 1000;
  let currentTravelerId = String(options.initialTravelerId ?? getStoredTravelerId());

  const makeSlot = (id: string) => {
    let active = true;
    const guardedStorage: AsyncStorage<string> = {
      getItem: (key) => storage.getItem(key),
      setItem: async (key, value) => {
        // Drop any late throttled write queued for a superseded traveler key.
        if (!active) return;
        await storage.setItem(key, value);
      },
      removeItem: (key) => storage.removeItem(key),
    };
    return {
      cancel: () => {
        active = false;
      },
      persister: createAsyncStoragePersister({
        storage: guardedStorage,
        key: buildOfflineStorageKey(id),
        throttleTime,
      }),
    };
  };

  let currentSlot = makeSlot(currentTravelerId);

  return {
    getTravelerId: () => currentTravelerId,
    setTravelerId: async (nextId) => {
      const normalized = String(nextId);
      setStoredTravelerId(normalized);
      if (normalized === currentTravelerId) return;
      const previousKey = buildOfflineStorageKey(currentTravelerId);
      const previousSlot = currentSlot;
      previousSlot.cancel();
      currentTravelerId = normalized;
      currentSlot = makeSlot(normalized);
      // Remove the previous traveler's persisted key so no orphaned caches remain.
      await storage.removeItem(previousKey);
    },
    persistClient: (client) => currentSlot.persister.persistClient(client),
    restoreClient: () => currentSlot.persister.restoreClient(),
    removeClient: () => currentSlot.persister.removeClient(),
    flush: async (client) => {
      await storage.setItem(
        buildOfflineStorageKey(currentTravelerId),
        JSON.stringify(client),
      );
    },
  };
}

export function registerActivePersister(persister: Persister | null): void {
  activePersister = persister;
}

export function getActivePersister(): Persister | null {
  return activePersister;
}

function isPlanKeyToEvict(queryKey: QueryKey, planId: number): boolean {
  if (!Array.isArray(queryKey) || queryKey.length < 3) return false;
  if (queryKey[0] !== "mobile") return false;
  const domain = queryKey[1];
  const id = queryKey[2];
  const matchesId = id === planId || String(id) === String(planId);
  return matchesId && (domain === "plan" || domain === "activities" || domain === "role");
}

/**
 * Removes a deleted Travel Plan's keys (plan, activities, role) and strips the
 * plan from cached plans lists in both memory and persisted storage immediately.
 */
export async function evictPlanFromPersistedCache(
  client: QueryClient,
  planId: number,
  persister: Persister | null = activePersister,
): Promise<void> {
  client.setQueriesData<Plan[]>({ queryKey: ["mobile", "plans"] }, (plans) =>
    Array.isArray(plans) ? plans.filter((other) => other.id !== planId) : plans,
  );
  client.removeQueries({
    predicate: (query) => isPlanKeyToEvict(query.queryKey, planId),
  });

  if (!persister) return;

  // Re-save immediately (bypassing asyncThrottle if possible) so a deleted plan
  // never reappears if the app closes right after deletion.
  if ("flush" in persister && typeof (persister as DynamicTravelerPersister).flush === "function") {
    const { dehydrate } = await import("@tanstack/react-query");
    const snapshot: PersistedClient = {
      buster: OFFLINE_CACHE_BUSTER,
      timestamp: Date.now(),
      clientState: dehydrate(client, createOfflineDehydrateOptions()),
    };
    await (persister as DynamicTravelerPersister).flush(snapshot);
    return;
  }

  await persistQueryClientSave({
    queryClient: client,
    persister,
    buster: OFFLINE_CACHE_BUSTER,
    dehydrateOptions: createOfflineDehydrateOptions(),
  });
}

/**
 * Clears the persisted offline cache (for future full logout).
 */
export async function clearPersistedCache(
  persister: Persister | null = activePersister,
): Promise<void> {
  if (persister) {
    await persister.removeClient();
  }
}
