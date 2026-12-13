import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { dehydrate, type QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import type { AuthUser } from "../../services/api";
import { attachConnectivityTracking, isOffline } from "./connectivity";
import {
  OFFLINE_CACHE_BUSTER,
  OFFLINE_CACHE_MAX_AGE_MS,
  createDynamicTravelerPersister,
  createOfflineDehydrateOptions,
  registerActivePersister,
  type DynamicTravelerPersister,
} from "./persist";
import { refreshDemoSession, shouldRefreshDemoToken } from "./token";

export interface OfflineQueryProviderProps {
  client: QueryClient;
  children: ReactNode;
  /** Optional persister override (primarily for tests). */
  persister?: DynamicTravelerPersister;
}

function configureAppQueryClient(client: QueryClient): void {
  const defaults = client.getDefaultOptions();
  const currentGcTime = defaults.queries?.gcTime;
  const nextGcTime =
    typeof currentGcTime === "number"
      ? Math.max(currentGcTime, OFFLINE_CACHE_MAX_AGE_MS)
      : OFFLINE_CACHE_MAX_AGE_MS;

  client.setDefaultOptions({
    ...defaults,
    queries: {
      ...defaults.queries,
      gcTime: nextGcTime,
      // Connectivity tracking provides a single debounced reconnect refetch.
      refetchOnReconnect: false,
    },
  });
}

/**
 * App-build-only QueryClient provider that persists mobile read queries to
 * IndexedDB (with localStorage fallback), tracks connectivity/onlineManager,
 * and scopes storage to the active demo Traveler ID.
 */
export function OfflineQueryProvider({
  client,
  children,
  persister: providedPersister,
}: OfflineQueryProviderProps) {
  const [persister] = useState(() => {
    configureAppQueryClient(client);
    return providedPersister ?? createDynamicTravelerPersister();
  });

  const persistOptions = useMemo(
    () => ({
      persister,
      maxAge: OFFLINE_CACHE_MAX_AGE_MS,
      buster: OFFLINE_CACHE_BUSTER,
      dehydrateOptions: createOfflineDehydrateOptions(),
    }),
    [persister],
  );

  useEffect(() => {
    registerActivePersister(persister);
    const detachConnectivity = attachConnectivityTracking(client);

    const unsubscribeTraveler = client.getQueryCache().subscribe((event) => {
      if (event.type !== "updated") return;
      const [scope, domain] = event.query.queryKey;
      if (scope !== "mobile" || domain !== "traveler") return;
      const user = event.query.state.data as AuthUser | undefined;
      if (user?.user_id == null) return;
      const nextId = String(user.user_id);
      const prevId = persister.getTravelerId();
      void persister.setTravelerId(nextId).then(() => {
        if (prevId !== nextId) {
          return persister.flush({
            buster: OFFLINE_CACHE_BUSTER,
            timestamp: Date.now(),
            clientState: dehydrate(client, createOfflineDehydrateOptions()),
          });
        }
      });
    });

    return () => {
      unsubscribeTraveler();
      detachConnectivity();
      registerActivePersister(null);
    };
  }, [client, persister]);

  const handleRestoreSuccess = useCallback(async () => {
    const cachedUser = client.getQueryData<AuthUser>(["mobile", "traveler"]);
    if (cachedUser?.user_id != null) {
      await persister.setTravelerId(cachedUser.user_id);
    }
    // After restore, when online, refresh demo_login BEFORE releasing child
    // queries if the stored token is missing or has < 7 days remaining.
    // Never delete the old token before the new one arrives.
    if (!isOffline() && cachedUser != null) {
      let currentToken: string | null = null;
      try {
        currentToken = localStorage.getItem("token");
      } catch {
        currentToken = null;
      }
      if (shouldRefreshDemoToken(currentToken)) {
        try {
          const refreshedUser = await refreshDemoSession();
          client.setQueryData(["mobile", "traveler"], refreshedUser);
          if (refreshedUser?.user_id != null) {
            await persister.setTravelerId(refreshedUser.user_id);
          }
        } catch {
          // Preserve the restored user and existing token if refresh fails.
        }
      }
    }
  }, [client, persister]);

  return (
    <PersistQueryClientProvider
      client={client}
      persistOptions={persistOptions}
      onSuccess={handleRestoreSuccess}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
