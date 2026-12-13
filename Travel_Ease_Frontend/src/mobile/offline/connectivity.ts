import { useSyncExternalStore } from "react";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import axios from "axios";
import api from "../../services/api";
import { API_BASE_URL } from "../../config/api";
import { isNetworkError } from "../../lib/authRecovery";

export type Connectivity = "online" | "offline" | "server-unreachable";

export const HEALTH_POLL_BACKOFF_MS = [2_000, 5_000, 10_000, 30_000] as const;
export const RECONNECT_DEBOUNCE_MS = 800;

export class OfflineError extends Error {
  code: "offline" = "offline";

  constructor(action?: string) {
    super(
      action
        ? `Needs a connection to ${action}.`
        : "Needs a connection.",
    );
    this.name = "OfflineError";
    Object.setPrototypeOf(this, OfflineError.prototype);
  }
}

function readNavigatorOnline(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.onLine !== false;
}

function getHealthUrl(): string {
  return `${API_BASE_URL.replace(/\/+$/, "")}/health`;
}

let browserOffline = !readNavigatorOnline();
let serverUnreachable = false;
const listeners = new Set<() => void>();
const attachedClients = new Set<QueryClient>();
let windowListenersAttached = false;

let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let healthPollTimer: ReturnType<typeof setTimeout> | null = null;
let healthPollAttempt = 0;
let healthProbeInFlight = false;
let healthPollGeneration = 0;
// When a network error comes back soon after a recovery (e.g. one endpoint
// keeps failing while /health answers), keep backing off instead of
// restarting at 2 s, so the app can't loop "unreachable → recovered" forever.
export const RECOVERY_MEMORY_MS = 60_000;
let lastRecoveryAt = Number.NEGATIVE_INFINITY;
let recoveryStreak = 0;

function computeConnectivity(): Connectivity {
  if (browserOffline) return "offline";
  if (serverUnreachable) return "server-unreachable";
  return "online";
}

let currentConnectivity: Connectivity = computeConnectivity();

function notifyListeners(): void {
  listeners.forEach((listener) => listener());
}

function refetchActiveQueries(excludeQueryHash?: string): void {
  attachedClients.forEach((client) => {
    void client.refetchQueries(
      {
        type: "active",
        predicate: (query) => {
          if (excludeQueryHash && query.queryHash === excludeQueryHash) {
            return false;
          }
          if (query.queryKey[0] === "mobile" && query.queryKey[1] === "traveler") {
            // Only refetch traveler if it failed (e.g. first launch offline).
            return query.state.status === "error";
          }
          return true;
        },
      },
      { cancelRefetch: false },
    );
  });
}

function cancelReconnectRefetch(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnectRefetch(): void {
  cancelReconnectRefetch();
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (browserOffline || serverUnreachable) return;
    refetchActiveQueries();
  }, RECONNECT_DEBOUNCE_MS);
}

function stopHealthPolling(): void {
  healthPollGeneration += 1;
  if (healthPollTimer !== null) {
    clearTimeout(healthPollTimer);
    healthPollTimer = null;
  }
  healthPollAttempt = 0;
  healthProbeInFlight = false;
}

function scheduleHealthPoll(delayMs: number): void {
  if (browserOffline || !serverUnreachable) return;
  if (healthPollTimer !== null) {
    clearTimeout(healthPollTimer);
    healthPollTimer = null;
  }
  const generation = healthPollGeneration;
  healthPollTimer = setTimeout(() => {
    healthPollTimer = null;
    if (generation !== healthPollGeneration || browserOffline || !serverUnreachable) {
      return;
    }
    void probeServerHealth(generation);
  }, delayMs);
}

function startHealthPolling(): void {
  if (browserOffline || !serverUnreachable) return;
  if (healthPollTimer !== null || healthProbeInFlight) return;
  recoveryStreak =
    Date.now() - lastRecoveryAt < RECOVERY_MEMORY_MS
      ? Math.min(recoveryStreak + 1, HEALTH_POLL_BACKOFF_MS.length - 1)
      : 0;
  healthPollAttempt = recoveryStreak;
  scheduleHealthPoll(HEALTH_POLL_BACKOFF_MS[recoveryStreak]);
}

async function probeServerHealth(generation: number): Promise<void> {
  if (healthProbeInFlight || typeof fetch !== "function") return;
  healthProbeInFlight = true;
  let ok = false;
  try {
    const response = await fetch(getHealthUrl(), {
      method: "GET",
      cache: "no-store",
    });
    ok = response.ok;
  } catch {
    ok = false;
  } finally {
    if (generation === healthPollGeneration) {
      healthProbeInFlight = false;
    }
  }

  if (generation !== healthPollGeneration || browserOffline || !serverUnreachable) {
    return;
  }

  if (ok) {
    stopHealthPolling();
    lastRecoveryAt = Date.now();
    serverUnreachable = false;
    syncConnectivity();
    return;
  }

  healthPollAttempt = Math.min(healthPollAttempt + 1, HEALTH_POLL_BACKOFF_MS.length - 1);
  scheduleHealthPoll(HEALTH_POLL_BACKOFF_MS[healthPollAttempt]);
}

function emitChange(
  previous: Connectivity,
  next: Connectivity,
  excludeQueryHash?: string,
): void {
  if (previous === next) return;
  currentConnectivity = next;
  // TanStack onlineManager follows ONLY real device connectivity so network
  // errors never pause queries or wedge the app offline.
  onlineManager.setOnline(!browserOffline);
  notifyListeners();

  if (previous === "offline" && next === "online") {
    scheduleReconnectRefetch();
  } else if (previous === "server-unreachable" && next === "online") {
    cancelReconnectRefetch();
    refetchActiveQueries(excludeQueryHash);
  }
}

function syncConnectivity(excludeQueryHash?: string): void {
  const previous = currentConnectivity;
  const next = computeConnectivity();
  emitChange(previous, next, excludeQueryHash);
}

function handleWindowOffline(): void {
  browserOffline = true;
  stopHealthPolling();
  cancelReconnectRefetch();
  onlineManager.setOnline(false);
  syncConnectivity();
}

function handleWindowOnline(): void {
  browserOffline = false;
  serverUnreachable = false;
  stopHealthPolling();
  onlineManager.setOnline(true);
  syncConnectivity();
}

function ensureWindowListeners(): void {
  if (windowListenersAttached || typeof window === "undefined") return;
  windowListenersAttached = true;
  window.addEventListener("offline", handleWindowOffline);
  window.addEventListener("online", handleWindowOnline);
}

ensureWindowListeners();

export function getConnectivity(): Connectivity {
  // Re-check navigator.onLine in case it flipped without an event (e.g. tests).
  if (!readNavigatorOnline() && !browserOffline) {
    browserOffline = true;
    stopHealthPolling();
    cancelReconnectRefetch();
    onlineManager.setOnline(false);
    syncConnectivity();
  }
  return currentConnectivity;
}

export function isOffline(): boolean {
  return getConnectivity() === "offline";
}

export function isServerUnreachable(): boolean {
  return getConnectivity() === "server-unreachable";
}

/**
 * Call when a network-level failure occurs (connection refused, timeout, DNS, etc.).
 * Marks the server as unreachable (without toggling TanStack onlineManager) and
 * polls GET {API_BASE}/health with exponential backoff until the server recovers.
 */
export function reportNetworkError(): void {
  if (browserOffline) return;
  serverUnreachable = true;
  syncConnectivity();
  startHealthPolling();
}

/**
 * Call when a network request succeeds.
 * Clears "server-unreachable" state, stops health polling, and refetches active queries.
 */
export function reportRequestSuccess(excludeQueryHash?: string): void {
  stopHealthPolling();
  if (serverUnreachable) {
    lastRecoveryAt = Date.now();
    serverUnreachable = false;
    syncConnectivity(excludeQueryHash);
  }
}

/**
 * Blocks writes ONLY on real device offline. When the server is marked
 * unreachable while the device is online, lets the request attempt normally.
 */
export function assertOnline(action: string): void {
  if (isOffline()) {
    throw new OfflineError(action);
  }
}

function subscribe(listener: () => void): () => void {
  ensureWindowListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useConnectivity(): Connectivity {
  return useSyncExternalStore(subscribe, getConnectivity, () => "online");
}

export function useIsOffline(): boolean {
  return useConnectivity() === "offline";
}

export function useIsServerUnreachable(): boolean {
  return useConnectivity() === "server-unreachable";
}

/**
 * Attach axios response interceptors and QueryCache observers so network errors
 * drive "server-unreachable" polling while onlineManager tracks only device connectivity.
 * Returns a cleanup function.
 */
export function attachConnectivityTracking(queryClient?: QueryClient): () => void {
  ensureWindowListeners();
  onlineManager.setOnline(!browserOffline);

  const interceptorId = api.interceptors.response.use(
    (response) => {
      reportRequestSuccess();
      return response;
    },
    (error) => {
      if (
        error instanceof OfflineError ||
        (error as { code?: unknown } | null)?.code === "offline" ||
        axios.isCancel(error) ||
        (error as { code?: unknown } | null)?.code === "ERR_CANCELED"
      ) {
        return Promise.reject(error);
      }
      if (isNetworkError(error)) {
        reportNetworkError();
      }
      return Promise.reject(error);
    },
  );

  let unsubscribeCache: (() => void) | undefined;
  let previousRefetchOnReconnect: boolean | "always" | ((query: unknown) => boolean | "always") | undefined;
  let hadPreviousRefetchOnReconnect = false;

  if (queryClient) {
    attachedClients.add(queryClient);
    const defaults = queryClient.getDefaultOptions();
    hadPreviousRefetchOnReconnect = "refetchOnReconnect" in (defaults.queries ?? {});
    previousRefetchOnReconnect = defaults.queries?.refetchOnReconnect as typeof previousRefetchOnReconnect;
    // Disable TanStack's built-in refetchOnReconnect so our debounced reconnect
    // handler is the single refetch path (no duplicate refetches on reconnect/flap).
    queryClient.setDefaultOptions({
      ...defaults,
      queries: {
        ...defaults.queries,
        refetchOnReconnect: false,
      },
    });

    unsubscribeCache = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated") return;
      const action = event.action as {
        type?: string;
        error?: unknown;
        manual?: boolean;
      };
      if (action.type === "error") {
        if (
          !(action.error instanceof OfflineError) &&
          isNetworkError(action.error)
        ) {
          reportNetworkError();
        }
      } else if (action.type === "success" && !action.manual) {
        reportRequestSuccess(event.query.queryHash);
      }
    });
  }

  return () => {
    api.interceptors.response.eject(interceptorId);
    unsubscribeCache?.();
    if (queryClient) {
      attachedClients.delete(queryClient);
      const defaults = queryClient.getDefaultOptions();
      const nextQueries = { ...defaults.queries };
      if (hadPreviousRefetchOnReconnect) {
        nextQueries.refetchOnReconnect = previousRefetchOnReconnect as boolean | "always" | undefined;
      } else {
        delete nextQueries.refetchOnReconnect;
      }
      queryClient.setDefaultOptions({
        ...defaults,
        queries: nextQueries,
      });
    }
    if (attachedClients.size === 0) {
      cancelReconnectRefetch();
    }
  };
}

/**
 * Reset module state for deterministic unit tests.
 */
export function resetConnectivityForTests(): void {
  stopHealthPolling();
  cancelReconnectRefetch();
  lastRecoveryAt = Number.NEGATIVE_INFINITY;
  recoveryStreak = 0;
  browserOffline = !readNavigatorOnline();
  serverUnreachable = false;
  currentConnectivity = computeConnectivity();
  onlineManager.setOnline(!browserOffline);
  notifyListeners();
}
