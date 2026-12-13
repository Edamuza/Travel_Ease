export {
  type Connectivity,
  HEALTH_POLL_BACKOFF_MS,
  RECONNECT_DEBOUNCE_MS,
  OfflineError,
  assertOnline,
  useConnectivity,
  useIsOffline,
  useIsServerUnreachable,
  getConnectivity,
  isOffline,
  isServerUnreachable,
  reportNetworkError,
  reportRequestSuccess,
  attachConnectivityTracking,
} from "./connectivity";

export {
  DEMO_TOKEN_REFRESH_THRESHOLD_MS,
  decodeJwtExpMs,
  shouldRefreshDemoToken,
  refreshDemoSession,
} from "./token";

export {
  type CacheInfo,
  getPlanCacheInfo,
  usePlanCacheInfo,
  formatSavedAt,
} from "./cacheInfo";

export {
  prefetchPlanForOffline,
  usePrefetchPlanForOffline,
} from "./prefetch";

export {
  OFFLINE_CACHE_MAX_AGE_MS,
  OFFLINE_CACHE_BUSTER,
  isPersistableQueryKey,
  shouldDehydrateOfflineQuery,
  createOfflineDehydrateOptions,
  buildOfflineStorageKey,
  getStoredTravelerId,
  setStoredTravelerId,
  createOfflinePersister,
  createDynamicTravelerPersister,
  evictPlanFromPersistedCache,
  clearPersistedCache,
} from "./persist";

export {
  createIndexedDbStorage,
  createLocalStorageAdapter,
  type OfflineStorageOptions,
} from "./storage";

export { OfflineQueryProvider, type OfflineQueryProviderProps } from "./provider";
