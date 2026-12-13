import { act, render, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager, useQuery } from "@tanstack/react-query";
import {
  persistQueryClientRestore,
  persistQueryClientSave,
} from "@tanstack/query-persist-client-core";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import api, { businessApi } from "../../services/api";
import { businessKeys } from "../../lib/queryKeys";
import { useDemoTraveler, usePlan } from "../hooks/data";
import { deleteTripWithUndo } from "../hooks/tripDeletion";
import {
  HEALTH_POLL_BACKOFF_MS,
  OFFLINE_CACHE_BUSTER,
  OFFLINE_CACHE_MAX_AGE_MS,
  OfflineError,
  OfflineQueryProvider,
  RECONNECT_DEBOUNCE_MS,
  assertOnline,
  attachConnectivityTracking,
  buildOfflineStorageKey,
  createDynamicTravelerPersister,
  createIndexedDbStorage,
  createLocalStorageAdapter,
  createOfflineDehydrateOptions,
  createOfflinePersister,
  decodeJwtExpMs,
  evictPlanFromPersistedCache,
  formatSavedAt,
  getPlanCacheInfo,
  isPersistableQueryKey,
  prefetchPlanForOffline,
  reportNetworkError,
  reportRequestSuccess,
  shouldRefreshDemoToken,
  useConnectivity,
  useIsOffline,
  useIsServerUnreachable,
  usePlanCacheInfo,
  usePrefetchPlanForOffline,
} from "./index";
import {
  RECOVERY_MEMORY_MS,
  getConnectivity,
  resetConnectivityForTests,
} from "./connectivity";
import { resetStorageStateForTests } from "./storage";

function createMemoryAsyncStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: async (key: string) => map.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        map.set(key, value);
      },
      removeItem: async (key: string) => {
        map.delete(key);
      },
    },
  };
}

function makeJwtWithExp(expSeconds: number): string {
  const encode = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: "demo", exp: expSeconds })}.sig`;
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: OFFLINE_CACHE_MAX_AGE_MS,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("mobile offline data layer", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    resetConnectivityForTests();
    resetStorageStateForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    resetConnectivityForTests();
    resetStorageStateForTests();
  });

  describe("storage adapter (IndexedDB + localStorage fallback)", () => {
    it("falls back to localStorage when indexedDB is unavailable", async () => {
      const storage = createIndexedDbStorage({ indexedDB: null });
      await storage.setItem("k1", "v1");
      expect(localStorage.getItem("k1")).toBe("v1");
      expect(await storage.getItem("k1")).toBe("v1");
      await storage.removeItem("k1");
      expect(await storage.getItem("k1")).toBeNull();
    });

    it("reads, writes, and deletes via IndexedDB when available", async () => {
      const storeData = new Map<IDBValidKey, unknown>();
      type FakeReq = {
        result?: unknown;
        onsuccess?: (ev: Event) => void;
        onerror?: (ev: Event) => void;
      };
      type FakeTx = {
        oncomplete?: (ev: Event) => void;
        onerror?: (ev: Event) => void;
        onabort?: (ev: Event) => void;
        objectStore: () => unknown;
      };
      const fakeIdb = {
        open: () => {
          const openReq: FakeReq = {};
          const fakeDb = {
            objectStoreNames: { contains: () => true } as unknown as DOMStringList,
            createObjectStore: vi.fn(),
            close: vi.fn(),
            transaction: () => {
              const objectStore = {
                get: (key: IDBValidKey) => {
                  const req: FakeReq = {};
                  queueMicrotask(() => {
                    req.result = storeData.get(key);
                    req.onsuccess?.(new Event("success"));
                    tx.oncomplete?.(new Event("complete"));
                  });
                  return req as unknown as IDBRequest;
                },
                put: (val: unknown, key: IDBValidKey) => {
                  const req: FakeReq = {};
                  queueMicrotask(() => {
                    storeData.set(key, val);
                    req.onsuccess?.(new Event("success"));
                    tx.oncomplete?.(new Event("complete"));
                  });
                  return req as unknown as IDBRequest;
                },
                delete: (key: IDBValidKey) => {
                  const req: FakeReq = {};
                  queueMicrotask(() => {
                    storeData.delete(key);
                    req.onsuccess?.(new Event("success"));
                    tx.oncomplete?.(new Event("complete"));
                  });
                  return req as unknown as IDBRequest;
                },
              };
              const tx: FakeTx = { objectStore: () => objectStore };
              return tx as unknown as IDBTransaction;
            },
          };
          queueMicrotask(() => {
            openReq.result = fakeDb;
            openReq.onsuccess?.(new Event("success"));
          });
          return openReq as unknown as IDBOpenDBRequest;
        },
      } as unknown as IDBFactory;

      const storage = createIndexedDbStorage({ indexedDB: fakeIdb, fallbackStorage: null });
      await storage.setItem("idb-key", "hello");
      expect(storeData.get("idb-key")).toBe("hello");
      expect(await storage.getItem("idb-key")).toBe("hello");
      await storage.removeItem("idb-key");
      expect(await storage.getItem("idb-key")).toBeNull();
    });

    it("handles QuotaExceededError by evicting oldest/least-important queries (directory last), logging once, and never throwing", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const backing = new Map<string, string>();
      const MAX_BYTES = 520;

      const quotaStorage: Storage = {
        get length() {
          return backing.size;
        },
        clear: () => backing.clear(),
        key: (index: number) => [...backing.keys()][index] ?? null,
        getItem: (k: string) => backing.get(k) ?? null,
        removeItem: (k: string) => {
          backing.delete(k);
        },
        setItem: (k: string, v: string) => {
          const otherBytes = [...backing.entries()]
            .filter(([existingKey]) => existingKey !== k)
            .reduce((sum, [, val]) => sum + val.length, 0);
          if (otherBytes + v.length > MAX_BYTES) {
            throw Object.assign(new Error("Quota exceeded"), {
              name: "QuotaExceededError",
            });
          }
          backing.set(k, v);
        },
      };

      const adapter = createLocalStorageAdapter(quotaStorage);
      const cacheKey = buildOfflineStorageKey(77);

      // Seed an older offline cache blob for another traveler to verify it is evicted too.
      backing.set(buildOfflineStorageKey(11), JSON.stringify({ timestamp: 100, pad: "x".repeat(120) }));

      const persistedBlob = JSON.stringify({
        timestamp: 2000,
        buster: OFFLINE_CACHE_BUSTER,
        clientState: {
          mutations: [],
          queries: [
            {
              queryKey: ["businesses", "detail", "1"],
              state: { dataUpdatedAt: 100, data: { id: 1, bio: "a".repeat(180) } },
            },
            {
              queryKey: ["businesses", "detail", "2"],
              state: { dataUpdatedAt: 300, data: { id: 2, bio: "b".repeat(180) } },
            },
            {
              queryKey: ["mobile", "plan", 10],
              state: { dataUpdatedAt: 200, data: { id: 10, name: "Trip" } },
            },
            {
              queryKey: ["mobile", "directory"],
              state: { dataUpdatedAt: 50, data: [{ id: 1, name: "Cafe" }] },
            },
          ],
        },
      });

      // Must not throw
      await expect(adapter.setItem(cacheKey, persistedBlob)).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(1);

      // Old traveler key was dropped, and least-important business details were dropped
      // while directory (despite oldest timestamp 50) and plan survived.
      expect(backing.has(buildOfflineStorageKey(11))).toBe(false);
      const stored = JSON.parse(backing.get(cacheKey)!);
      const remainingKeys = stored.clientState.queries.map(
        (q: { queryKey: unknown[] }) => q.queryKey,
      );
      expect(remainingKeys).toContainEqual(["mobile", "directory"]);
      expect(remainingKeys).toContainEqual(["mobile", "plan", 10]);
      expect(remainingKeys).not.toContainEqual(["businesses", "detail", "1"]);

      // Subsequent quota errors do not spam warnings and fall back to memory without throwing.
      const hugeUnfittable = "z".repeat(MAX_BYTES + 200);
      await expect(adapter.setItem(cacheKey, hugeUnfittable)).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(await adapter.getItem(cacheKey)).toBe(hugeUnfittable);
    });
  });

  describe("persistence round-trip and filtering", () => {
    it("keeps mobile plans/activities/role/directory/business details and excludes mutations and unrelated keys", async () => {
      const { map, storage } = createMemoryAsyncStorage();
      const persister = createOfflinePersister({
        storage,
        travelerId: 77,
        throttleTime: 0,
      });
      const dehydrateOptions = createOfflineDehydrateOptions();

      const writer = makeQueryClient();
      writer.setQueryData(["mobile", "plans", "plans"], [{ id: 10, name: "Tagaytay Weekend" }]);
      writer.setQueryData(["mobile", "plan", 10], { id: 10, name: "Tagaytay Weekend" });
      writer.setQueryData(["mobile", "activities", 10], [
        { activity_id: 1, business_id: 42, name: "Balay Dako" },
      ]);
      writer.setQueryData(["mobile", "role", 10], { isOwner: false, role: "Editor" });
      writer.setQueryData(["mobile", "directory"], [{ id: 42, name: "Balay Dako" }]);
      writer.setQueryData(["mobile", "traveler"], { user_id: 77, username: "demo" });
      writer.setQueryData(["currency", "rates"], { PHP: 1, USD: 0.02 });
      writer.setQueryData(businessKeys.detail("42"), { id: 42, name: "Balay Dako" });

      // Unrelated / excluded keys
      writer.setQueryData(["blogs", "list"], [{ id: 1 }]);
      writer.setQueryData(["mobile", "assistant"], { available: true });
      writer.setQueryData(["mobile", "ask", "thread"], [{ role: "user", text: "hi" }]);
      writer.setQueryData(["mobile", "planner", "route", "abc"], { distanceM: 1200 });

      // Failed read query (must be excluded)
      await writer
        .fetchQuery({
          queryKey: ["mobile", "plan", 999],
          queryFn: async () => {
            throw new Error("Server error");
          },
        })
        .catch(() => {});

      // Paused/pending mutation (must be excluded)
      writer.getMutationCache().build(writer, {
        mutationKey: ["mobile", "rename"],
        mutationFn: async () => "ok",
      });

      await persistQueryClientSave({
        queryClient: writer,
        persister,
        buster: OFFLINE_CACHE_BUSTER,
        dehydrateOptions,
      });

      // Key includes traveler ID
      const expectedKey = buildOfflineStorageKey(77);
      expect(map.has(expectedKey)).toBe(true);

      const raw = JSON.parse(map.get(expectedKey)!);
      expect(raw.buster).toBe(OFFLINE_CACHE_BUSTER);
      expect(raw.clientState.mutations).toEqual([]);

      // Restore into a fresh QueryClient
      const reader = makeQueryClient();
      await persistQueryClientRestore({
        queryClient: reader,
        persister,
        maxAge: OFFLINE_CACHE_MAX_AGE_MS,
        buster: OFFLINE_CACHE_BUSTER,
      });

      expect(reader.getQueryData(["mobile", "plans", "plans"])).toEqual([
        { id: 10, name: "Tagaytay Weekend" },
      ]);
      expect(reader.getQueryData(["mobile", "plan", 10])).toEqual({
        id: 10,
        name: "Tagaytay Weekend",
      });
      expect(reader.getQueryData(["mobile", "activities", 10])).toEqual([
        { activity_id: 1, business_id: 42, name: "Balay Dako" },
      ]);
      // Role is persisted so Editors/Admins keep dimmed controls offline
      expect(reader.getQueryData(["mobile", "role", 10])).toEqual({
        isOwner: false,
        role: "Editor",
      });
      expect(reader.getQueryData(["mobile", "directory"])).toEqual([
        { id: 42, name: "Balay Dako" },
      ]);
      expect(reader.getQueryData(["mobile", "traveler"])).toEqual({
        user_id: 77,
        username: "demo",
      });
      expect(reader.getQueryData(["currency", "rates"])).toEqual({ PHP: 1, USD: 0.02 });
      expect(reader.getQueryData(businessKeys.detail("42"))).toEqual({
        id: 42,
        name: "Balay Dako",
      });

      // Excluded keys and failed queries must not be restored
      expect(reader.getQueryData(["blogs", "list"])).toBeUndefined();
      expect(reader.getQueryData(["mobile", "assistant"])).toBeUndefined();
      expect(reader.getQueryData(["mobile", "ask", "thread"])).toBeUndefined();
      expect(reader.getQueryData(["mobile", "planner", "route", "abc"])).toBeUndefined();
      expect(reader.getQueryState(["mobile", "plan", 999])).toBeUndefined();
      expect(reader.getMutationCache().getAll()).toHaveLength(0);

      expect(isPersistableQueryKey(["mobile", "role", 10])).toBe(true);
      expect(isPersistableQueryKey(["mobile", "role", undefined])).toBe(false);
      expect(isPersistableQueryKey(["businesses", "list", {}])).toBe(false);
    });

    it("discards persisted cache older than 14 days (maxAge expiry)", async () => {
      vi.useFakeTimers();
      const start = new Date("2026-12-01T10:00:00Z");
      vi.setSystemTime(start);

      const { map, storage } = createMemoryAsyncStorage();
      const persister = createOfflinePersister({
        storage,
        travelerId: 12,
        throttleTime: 0,
      });

      const writer = makeQueryClient();
      writer.setQueryData(["mobile", "plan", 5], { id: 5, name: "Old Trip" });
      await persistQueryClientSave({
        queryClient: writer,
        persister,
        buster: OFFLINE_CACHE_BUSTER,
        dehydrateOptions: createOfflineDehydrateOptions(),
      });

      // Within 14 days: restores cleanly
      vi.setSystemTime(new Date(start.getTime() + OFFLINE_CACHE_MAX_AGE_MS - 1000));
      const freshReader = makeQueryClient();
      await persistQueryClientRestore({
        queryClient: freshReader,
        persister,
        maxAge: OFFLINE_CACHE_MAX_AGE_MS,
        buster: OFFLINE_CACHE_BUSTER,
      });
      expect(freshReader.getQueryData(["mobile", "plan", 5])).toEqual({
        id: 5,
        name: "Old Trip",
      });

      // Past 14 days: discarded and removed from storage
      vi.setSystemTime(new Date(start.getTime() + OFFLINE_CACHE_MAX_AGE_MS + 1000));
      const expiredReader = makeQueryClient();
      await persistQueryClientRestore({
        queryClient: expiredReader,
        persister,
        maxAge: OFFLINE_CACHE_MAX_AGE_MS,
        buster: OFFLINE_CACHE_BUSTER,
      });
      expect(expiredReader.getQueryData(["mobile", "plan", 5])).toBeUndefined();
      expect(map.has(buildOfflineStorageKey(12))).toBe(false);
    });

    it("removes deleted plan keys (including role) from both memory and persisted cache", async () => {
      const { storage } = createMemoryAsyncStorage();
      const persister = createOfflinePersister({
        storage,
        travelerId: 77,
        throttleTime: 0,
      });
      const dehydrateOptions = createOfflineDehydrateOptions();

      const client = makeQueryClient();
      client.setQueryData(["mobile", "plans", "plans"], [
        { id: 10, name: "Keep Me" },
        { id: 20, name: "Delete Me" },
      ]);
      client.setQueryData(["mobile", "plan", 10], { id: 10, name: "Keep Me" });
      client.setQueryData(["mobile", "plan", 20], { id: 20, name: "Delete Me" });
      client.setQueryData(["mobile", "activities", 20], [{ activity_id: 9, name: "Stop" }]);
      client.setQueryData(["mobile", "role", 20], { isOwner: false, role: "Admin" });

      await persistQueryClientSave({
        queryClient: client,
        persister,
        buster: OFFLINE_CACHE_BUSTER,
        dehydrateOptions,
      });

      await evictPlanFromPersistedCache(client, 20, persister);

      // Restore into a brand-new QueryClient and verify deleted plan & role are gone
      const restored = makeQueryClient();
      await persistQueryClientRestore({
        queryClient: restored,
        persister,
        maxAge: OFFLINE_CACHE_MAX_AGE_MS,
        buster: OFFLINE_CACHE_BUSTER,
      });

      expect(restored.getQueryData(["mobile", "plan", 20])).toBeUndefined();
      expect(restored.getQueryData(["mobile", "activities", 20])).toBeUndefined();
      expect(restored.getQueryData(["mobile", "role", 20])).toBeUndefined();
      expect(restored.getQueryData(["mobile", "plan", 10])).toEqual({
        id: 10,
        name: "Keep Me",
      });
      expect(restored.getQueryData(["mobile", "plans", "plans"])).toEqual([
        { id: 10, name: "Keep Me" },
      ]);
    });

    it("deletes the previous traveler's persisted key on traveler ID change and cancels stale throttled writes", async () => {
      vi.useFakeTimers();
      const { map, storage } = createMemoryAsyncStorage();
      const persister = createDynamicTravelerPersister({
        storage,
        initialTravelerId: "demo",
        throttleTime: 500,
      });

      const snapshot = {
        buster: OFFLINE_CACHE_BUSTER,
        timestamp: Date.now(),
        clientState: { mutations: [], queries: [] },
      };

      // Flush initial placeholder key and queue a throttled write that would race
      await persister.flush(snapshot);
      expect(map.has(buildOfflineStorageKey("demo"))).toBe(true);
      void persister.persistClient(snapshot);

      // Switch from demo -> 77
      await persister.setTravelerId(77);
      await vi.advanceTimersByTimeAsync(1000);
      expect(map.has(buildOfflineStorageKey("demo"))).toBe(false);

      // Persist under traveler 77, then queue a throttled write and switch 77 -> 99
      await persister.flush(snapshot);
      expect(map.has(buildOfflineStorageKey(77))).toBe(true);
      void persister.persistClient(snapshot);

      await persister.setTravelerId(99);
      await persister.flush(snapshot);
      await vi.advanceTimersByTimeAsync(1000);

      expect(map.has(buildOfflineStorageKey(77))).toBe(false);
      expect(map.has(buildOfflineStorageKey(99))).toBe(true);
    });
  });

  describe("connectivity transitions, health polling, debounce, and write guards", () => {
    it("tracks browser offline/online events and syncs onlineManager", () => {
      const { result } = renderHook(() => ({
        connectivity: useConnectivity(),
        offline: useIsOffline(),
        unreachable: useIsServerUnreachable(),
      }));

      expect(result.current.connectivity).toBe("online");
      expect(result.current.offline).toBe(false);
      expect(result.current.unreachable).toBe(false);
      expect(onlineManager.isOnline()).toBe(true);

      act(() => {
        window.dispatchEvent(new Event("offline"));
      });
      expect(result.current.connectivity).toBe("offline");
      expect(result.current.offline).toBe(true);
      expect(result.current.unreachable).toBe(false);
      expect(onlineManager.isOnline()).toBe(false);

      act(() => {
        window.dispatchEvent(new Event("online"));
      });
      expect(result.current.connectivity).toBe("online");
      expect(result.current.offline).toBe(false);
      expect(result.current.unreachable).toBe(false);
      expect(onlineManager.isOnline()).toBe(true);
    });

    it("network error marks server-unreachable without pausing queries or blocking writes, then polls /health with backoff and refetches real app query on recovery", async () => {
      vi.useFakeTimers();
      const client = makeQueryClient();
      const detach = attachConnectivityTracking(client);

      const healthFetch = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValueOnce(new TypeError("Failed to fetch")) // 2s
        .mockResolvedValueOnce(new Response(null, { status: 503 })) // 5s
        .mockRejectedValueOnce(new TypeError("Still down")) // 10s
        .mockResolvedValueOnce(new Response(JSON.stringify({ status: "OK" }), { status: 200 })); // 30s

      const planGet = vi
        .spyOn(api, "get")
        .mockRejectedValueOnce(
          Object.assign(new Error("timeout of 30000ms exceeded"), {
            code: "ECONNABORTED",
          }),
        )
        .mockResolvedValueOnce({
          data: {
            id: 88,
            name: "Recovered Tagaytay Trip",
            start_date: "2026-12-14",
            end_date: "2026-12-15",
            status: "Draft",
          },
        } as never);

      try {
        // Real app query (usePlan uses default networkMode: "online")
        const { result } = renderHook(
          () => ({
            connectivity: useConnectivity(),
            offline: useIsOffline(),
            unreachable: useIsServerUnreachable(),
            plan: usePlan(88),
          }),
          { wrapper: wrapperFor(client) },
        );

        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(result.current.plan.isError).toBe(true);

        // Network error must NOT flip onlineManager offline or set useIsOffline() true
        expect(result.current.connectivity).toBe("server-unreachable");
        expect(result.current.offline).toBe(false);
        expect(result.current.unreachable).toBe(true);
        expect(onlineManager.isOnline()).toBe(true);
        expect(result.current.plan.fetchStatus).not.toBe("paused");

        // Writes are NOT blocked by assertOnline when server-unreachable
        expect(() => assertOnline("rename trip")).not.toThrow();

        // Backoff schedule: 2s, 5s, 10s, 30s
        expect(healthFetch).toHaveBeenCalledTimes(0);

        await act(async () => {
          await vi.advanceTimersByTimeAsync(HEALTH_POLL_BACKOFF_MS[0] - 1);
        });
        expect(healthFetch).toHaveBeenCalledTimes(0);

        await act(async () => {
          await vi.advanceTimersByTimeAsync(1);
        });
        expect(healthFetch).toHaveBeenCalledTimes(1);
        expect(healthFetch.mock.calls[0]?.[0]).toMatch(/\/health$/);
        expect(result.current.connectivity).toBe("server-unreachable");

        await act(async () => {
          await vi.advanceTimersByTimeAsync(HEALTH_POLL_BACKOFF_MS[1]);
        });
        expect(healthFetch).toHaveBeenCalledTimes(2);
        expect(result.current.connectivity).toBe("server-unreachable");

        await act(async () => {
          await vi.advanceTimersByTimeAsync(HEALTH_POLL_BACKOFF_MS[2]);
        });
        expect(healthFetch).toHaveBeenCalledTimes(3);
        expect(result.current.connectivity).toBe("server-unreachable");

        await act(async () => {
          await vi.advanceTimersByTimeAsync(HEALTH_POLL_BACKOFF_MS[3]);
        });
        expect(healthFetch).toHaveBeenCalledTimes(4);
        expect(result.current.connectivity).toBe("online");
        expect(result.current.unreachable).toBe(false);

        // Recovery automatically refetches the active real app query
        await act(async () => {
          await vi.advanceTimersByTimeAsync(50);
        });
        expect(result.current.plan.isSuccess).toBe(true);
        expect(planGet).toHaveBeenCalledTimes(2);
        expect(result.current.plan.data?.name).toBe("Recovered Tagaytay Trip");
      } finally {
        detach();
      }
    });

    it("keeps backing off when an endpoint keeps failing while /health answers, and resets after a quiet minute", async () => {
      vi.useFakeTimers();
      const healthFetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => new Response(null, { status: 200 }));
      // Probe count after advancing `ms`, starting from a fresh network error.
      const probesAfter = async (ms: number) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
        return healthFetch.mock.calls.length;
      };

      // Each failure comes right after a recovery: delays must climb, not restart at 2 s.
      for (const [i, delay] of HEALTH_POLL_BACKOFF_MS.entries()) {
        act(() => reportNetworkError());
        expect(getConnectivity()).toBe("server-unreachable");
        expect(await probesAfter(delay - 1)).toBe(i);
        expect(await probesAfter(1)).toBe(i + 1);
        expect(getConnectivity()).toBe("online");
      }
      // Capped at the last step.
      act(() => reportNetworkError());
      expect(await probesAfter(HEALTH_POLL_BACKOFF_MS[3] - 1)).toBe(4);
      expect(await probesAfter(1)).toBe(5);

      // After a quiet minute the next error starts over at 2 s.
      await probesAfter(RECOVERY_MEMORY_MS);
      act(() => reportNetworkError());
      expect(await probesAfter(HEALTH_POLL_BACKOFF_MS[0])).toBe(6);
      expect(getConnectivity()).toBe("online");
    });

    it("allows manual refetch of a default query while server-unreachable and clears state on success", async () => {
      const client = makeQueryClient();
      const detach = attachConnectivityTracking(client);
      vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));

      const planGet = vi
        .spyOn(api, "get")
        .mockRejectedValueOnce(
          Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" }),
        )
        .mockResolvedValueOnce({
          data: { id: 91, name: "Retry Works" },
        } as never);

      try {
        const { result } = renderHook(
          () => ({
            connectivity: useConnectivity(),
            plan: usePlan(91),
          }),
          { wrapper: wrapperFor(client) },
        );

        await waitFor(() => expect(result.current.plan.isError).toBe(true));
        expect(result.current.connectivity).toBe("server-unreachable");
        expect(onlineManager.isOnline()).toBe(true);

        // "Try again" works because onlineManager was NOT forced offline
        await act(async () => {
          await result.current.plan.refetch();
        });
        expect(planGet).toHaveBeenCalledTimes(2);
        expect(result.current.plan.data?.name).toBe("Retry Works");
        expect(result.current.connectivity).toBe("online");
      } finally {
        detach();
      }
    });

    it("real device offline still throws OfflineError in assertOnline and blocks writes", () => {
      expect(() => assertOnline("rename trip")).not.toThrow();

      // Server unreachable does NOT throw
      reportNetworkError();
      expect(() => assertOnline("rename trip")).not.toThrow();

      // Real device offline DOES throw
      act(() => {
        window.dispatchEvent(new Event("offline"));
      });

      try {
        assertOnline("rename trip");
        expect.unreachable("Expected assertOnline to throw");
      } catch (err) {
        expect(err).toBeInstanceOf(OfflineError);
        expect(err).toBeInstanceOf(Error);
        expect((err as OfflineError).code).toBe("offline");
      }

      const client = makeQueryClient();
      const deleteSpy = vi.spyOn(api, "delete");
      expect(() =>
        deleteTripWithUndo(client, {
          id: 10,
          name: "Trip",
          start_date: null,
          end_date: null,
          status: "Draft",
        }),
      ).toThrow(OfflineError);
      expect(deleteSpy).not.toHaveBeenCalled();
    });

    it("debounces reconnect flapping (~800ms) into a single active query refetch with no duplicate path", async () => {
      vi.useFakeTimers();
      const client = makeQueryClient();
      const detach = attachConnectivityTracking(client);
      const fetchSpy = vi.fn().mockResolvedValue([{ id: 1, name: "Trip" }]);

      try {
        const { result } = renderHook(
          () =>
            useQuery({
              queryKey: ["mobile", "plans", "plans"],
              queryFn: fetchSpy,
              staleTime: 0,
            }),
          { wrapper: wrapperFor(client) },
        );

        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(result.current.isSuccess).toBe(true);
        expect(fetchSpy).toHaveBeenCalledTimes(1);

        // Flap offline -> online -> offline -> online -> offline -> online rapidly
        act(() => {
          window.dispatchEvent(new Event("offline"));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          window.dispatchEvent(new Event("online"));
          await vi.advanceTimersByTimeAsync(200);
          window.dispatchEvent(new Event("offline"));
          await vi.advanceTimersByTimeAsync(150);
          window.dispatchEvent(new Event("online"));
          await vi.advanceTimersByTimeAsync(250);
          window.dispatchEvent(new Event("offline"));
          await vi.advanceTimersByTimeAsync(100);
          window.dispatchEvent(new Event("online"));
        });

        // Before debounce window elapses: still no refetch
        await act(async () => {
          await vi.advanceTimersByTimeAsync(RECONNECT_DEBOUNCE_MS - 50);
        });
        expect(fetchSpy).toHaveBeenCalledTimes(1);

        // After debounce window settles: exactly ONE refetch
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        expect(fetchSpy).toHaveBeenCalledTimes(2);

        // Waiting longer does not trigger a second/duplicate refetch
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2000);
        });
        expect(fetchSpy).toHaveBeenCalledTimes(2);
      } finally {
        detach();
      }
    });
  });

  describe("demo token refresh after restore", () => {
    it("decodes JWT exp and flags missing, expired, or <7 days remaining tokens for refresh", () => {
      const now = Date.UTC(2026, 11, 13, 0, 0, 0);
      const nowSec = Math.floor(now / 1000);
      const day = 24 * 60 * 60;

      const freshToken = makeJwtWithExp(nowSec + 20 * day);
      const nearExpiryToken = makeJwtWithExp(nowSec + 3 * day);
      const expiredToken = makeJwtWithExp(nowSec - 60);

      expect(decodeJwtExpMs(freshToken)).toBe((nowSec + 20 * day) * 1000);
      expect(decodeJwtExpMs("not-a-jwt")).toBeNull();

      expect(shouldRefreshDemoToken(null, now)).toBe(true);
      expect(shouldRefreshDemoToken("", now)).toBe(true);
      expect(shouldRefreshDemoToken("invalid-token", now)).toBe(true);
      expect(shouldRefreshDemoToken(expiredToken, now)).toBe(true);
      expect(shouldRefreshDemoToken(nearExpiryToken, now)).toBe(true);
      expect(shouldRefreshDemoToken(freshToken, now)).toBe(false);
    });

    it("refreshes near-expiry token BEFORE child queries execute after restore", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const day = 24 * 60 * 60;
      const nearExpiryToken = makeJwtWithExp(nowSec + 2 * day);
      const freshToken = makeJwtWithExp(nowSec + 30 * day);

      const { storage } = createMemoryAsyncStorage();
      const persister = createDynamicTravelerPersister({
        storage,
        initialTravelerId: 77,
        throttleTime: 0,
      });

      // Seed persisted cache with traveler + stale plans
      const writer = makeQueryClient();
      writer.setQueryData(["mobile", "traveler"], { user_id: 77, username: "demo" });
      writer.setQueryData(["mobile", "plans", "plans"], [{ id: 1, name: "Cached" }]);
      await persistQueryClientSave({
        queryClient: writer,
        persister,
        buster: OFFLINE_CACHE_BUSTER,
        dehydrateOptions: createOfflineDehydrateOptions(),
      });

      localStorage.setItem("token", nearExpiryToken);

      const callOrder: string[] = [];
      let tokenSeenByPlansQuery: string | null = null;
      const postSpy = vi.spyOn(api, "post").mockImplementation(async (url: string) => {
        callOrder.push(`post:${url}`);
        // Old token must still be present while demo_login is in flight
        expect(localStorage.getItem("token")).toBe(nearExpiryToken);
        return {
          data: {
            token: freshToken,
            user: { user_id: 77, username: "demo" },
          },
        } as never;
      });

      const plansFetch = vi.fn().mockImplementation(async () => {
        callOrder.push("query:plans");
        tokenSeenByPlansQuery = localStorage.getItem("token");
        return [{ id: 1, name: "Fresh" }];
      });

      function Child() {
        const q = useQuery({
          queryKey: ["mobile", "plans", "plans"],
          queryFn: plansFetch,
          staleTime: 0,
        });
        return <div>{q.data?.[0]?.name ?? "loading"}</div>;
      }

      const reader = makeQueryClient();
      render(
        <OfflineQueryProvider client={reader} persister={persister}>
          <Child />
        </OfflineQueryProvider>,
      );

      await waitFor(() => expect(plansFetch).toHaveBeenCalledTimes(1));
      expect(postSpy).toHaveBeenCalledWith("/user/demo_login");
      expect(callOrder).toEqual(["post:/user/demo_login", "query:plans"]);
      expect(tokenSeenByPlansQuery).toBe(freshToken);
      expect(localStorage.getItem("token")).toBe(freshToken);
    });

    it("keeps old token intact when demo_login refresh fails on restore or in useDemoTraveler", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const day = 24 * 60 * 60;
      const oldToken = makeJwtWithExp(nowSec + 2 * day);

      const { storage } = createMemoryAsyncStorage();
      const persister = createDynamicTravelerPersister({
        storage,
        initialTravelerId: 77,
        throttleTime: 0,
      });

      const writer = makeQueryClient();
      writer.setQueryData(["mobile", "traveler"], { user_id: 77, username: "demo" });
      await persistQueryClientSave({
        queryClient: writer,
        persister,
        buster: OFFLINE_CACHE_BUSTER,
        dehydrateOptions: createOfflineDehydrateOptions(),
      });

      localStorage.setItem("token", oldToken);
      vi.spyOn(api, "post").mockRejectedValue(new Error("Server 500"));

      let childRendered = false;
      function Child() {
        childRendered = true;
        return <div>ready</div>;
      }

      const reader = makeQueryClient();
      render(
        <OfflineQueryProvider client={reader} persister={persister}>
          <Child />
        </OfflineQueryProvider>,
      );

      await waitFor(() => expect(childRendered).toBe(true));
      // Old token MUST be preserved on failed refresh
      expect(localStorage.getItem("token")).toBe(oldToken);
      expect(reader.getQueryData(["mobile", "traveler"])).toEqual({
        user_id: 77,
        username: "demo",
      });

      // Also verify direct useDemoTraveler failure keeps old token intact
      const directClient = makeQueryClient();
      const { result } = renderHook(() => useDemoTraveler(), {
        wrapper: wrapperFor(directClient),
      });
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(localStorage.getItem("token")).toBe(oldToken);
    });
  });

  describe("prefetch, cache info, and formatSavedAt", () => {
    it("prefetches plan, activities, and each stop's Business detail while online", async () => {
      const client = makeQueryClient();
      const getSpy = vi.spyOn(api, "get").mockImplementation(async (url: string) => {
        if (url.includes("/activities/")) {
          return {
            data: [
              {
                activity_id: 1,
                business_id: 101,
                name: "Cafe",
                notes: null,
                target_date: "2026-12-14",
                sort_order: 1,
              },
              {
                activity_id: 2,
                business_id: 102,
                name: "Park",
                notes: null,
                target_date: "2026-12-14",
                sort_order: 2,
              },
              {
                activity_id: 3,
                business_id: 101,
                name: "Cafe Again",
                notes: null,
                target_date: "2026-12-15",
                sort_order: 1,
              },
            ],
          };
        }
        return {
          data: {
            id: 42,
            name: "Weekend Escape",
            start_date: "2026-12-14",
            end_date: "2026-12-15",
            status: "Active",
            accommodation: { business_id: 200, name: "Taal Vista" },
          },
        };
      });

      const bizSpy = vi
        .spyOn(businessApi, "getBusiness")
        .mockImplementation(async (id: string | number) => ({
          id: Number(id),
          name: `Business ${id}`,
        }) as never);

      const { result } = renderHook(
        () => {
          usePrefetchPlanForOffline(42);
          return usePlanCacheInfo(42);
        },
        { wrapper: wrapperFor(client) },
      );

      await waitFor(() => expect(result.current.complete).toBe(true));

      expect(result.current.savedAt).not.toBeNull();
      expect(getSpy).toHaveBeenCalledTimes(2);
      expect(bizSpy).toHaveBeenCalledTimes(3); // 101, 102, 200 (deduped)
      expect(client.getQueryData(businessKeys.detail("101"))).toEqual({
        id: 101,
        name: "Business 101",
      });
      expect(client.getQueryData(businessKeys.detail("102"))).toEqual({
        id: 102,
        name: "Business 102",
      });
      expect(client.getQueryData(businessKeys.detail("200"))).toEqual({
        id: 200,
        name: "Business 200",
      });
    });

    it("does not prefetch when offline and reports incomplete CacheInfo accurately", async () => {
      const client = makeQueryClient();
      const getSpy = vi.spyOn(api, "get");
      act(() => {
        window.dispatchEvent(new Event("offline"));
      });

      await prefetchPlanForOffline(client, 7);
      expect(getSpy).not.toHaveBeenCalled();
      expect(getPlanCacheInfo(client, 7)).toEqual({ savedAt: null, complete: false });

      // Plan + activities without stop business detail -> savedAt set, complete false
      client.setQueryData(["mobile", "plan", 7], { id: 7, name: "Partial" });
      client.setQueryData(["mobile", "activities", 7], [
        { activity_id: 1, business_id: 55, name: "Missing Biz" },
      ]);
      const partial = getPlanCacheInfo(client, 7);
      expect(partial.savedAt).not.toBeNull();
      expect(partial.complete).toBe(false);

      // Once business detail is cached -> complete true
      client.setQueryData(businessKeys.detail("55"), { id: 55, name: "Found" });
      expect(getPlanCacheInfo(client, 7).complete).toBe(true);
    });

    it("formats saved timestamps for today, earlier this year, and previous years", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 11, 13, 15, 0, 0)); // Dec 13, 2026

      expect(formatSavedAt(new Date(2026, 11, 13, 9, 42, 0).getTime())).toBe(
        "Saved today 9:42 AM",
      );
      expect(formatSavedAt(new Date(2026, 11, 13, 13, 5, 0).getTime())).toBe(
        "Saved today 1:05 PM",
      );
      expect(formatSavedAt(new Date(2026, 11, 13, 0, 7, 0).getTime())).toBe(
        "Saved today 12:07 AM",
      );
      expect(formatSavedAt(new Date(2026, 11, 12, 18, 5, 0).getTime())).toBe(
        "Saved Dec 12",
      );
      expect(formatSavedAt(new Date(2025, 11, 12, 18, 5, 0).getTime())).toBe(
        "Saved Dec 12, 2025",
      );
    });
  });
});
