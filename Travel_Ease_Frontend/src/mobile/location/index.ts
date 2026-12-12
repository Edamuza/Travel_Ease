import { useEffect, useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import * as geo from "@tauri-apps/plugin-geolocation";
import { openUrl } from "@tauri-apps/plugin-opener";
import { distanceMeters, TAGAYTAY_CENTER } from "./distance";

export { distanceMeters, formatDistance, sortByDistance, TAGAYTAY_CENTER } from "./distance";

export type LocationStatus = "idle" | "prompting" | "locating" | "ready" | "denied" | "unavailable";

export interface Fix {
  lat: number;
  lng: number;
  accuracy: number;
  at: number;
}

export interface MyLocation {
  status: LocationStatus;
  fix: Fix | null;
  outsideArea: boolean;
  stale: boolean;
  request(): Promise<void>;
  refresh(): Promise<void>;
  openSettings?(): void;
}

const firstFix = { enableHighAccuracy: false, timeout: 10_000, maximumAge: 0 };
const staleAfter = 120_000;
let expiry: number | undefined;
const consumers = new Set<{ highAccuracy: boolean }>();
let live: { controller: AbortController; highAccuracy: boolean } | undefined;
let permitted = false;
const listeners = new Set<() => void>();
let session: AbortController | undefined;
let pending: Promise<void> | undefined;

const initial: MyLocation = {
  status: "idle",
  fix: null,
  outsideArea: false,
  stale: false,
  request: () => start(true),
  refresh: () => start(false),
};
let snapshot = initial;

function openSettings() {
  void openUrl("app-settings:").catch(() => {});
}

function hasSettingsLink() {
  return isTauri() && (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
}

function publish(status: LocationStatus, fix = snapshot.fix) {
  // A stationary update extends freshness, but compare movement to the last
  // *published* point so that a slow walk still moves the dot.
  window.clearTimeout(expiry);
  const remaining = fix ? fix.at + staleAfter - Date.now() : 0;
  const stale = !!fix && (status === "unavailable" || remaining <= 0 ||
    (status !== "ready" && snapshot.stale));
  if (fix && !stale) expiry = window.setTimeout(() => publish(status, fix), remaining);
  const previous = snapshot.fix;
  if (status === snapshot.status && stale === snapshot.stale && (
    fix === previous || (fix && previous && distanceMeters(previous, fix) < 10 &&
      Math.abs(fix.accuracy - previous.accuracy) <= previous.accuracy * 0.2)
  )) return;
  snapshot = {
    ...initial,
    openSettings: hasSettingsLink() ? openSettings : undefined,
    status,
    fix,
    stale,
    outsideArea: !!fix && distanceMeters(fix, TAGAYTAY_CENTER) > 25_000,
  };
  listeners.forEach((notify) => notify());
}

function accept({ coords, timestamp }: geo.Position) {
  publish("ready", {
    lat: coords.latitude,
    lng: coords.longitude,
    accuracy: coords.accuracy,
    at: timestamp,
  });
}

function denied() {
  stop();
  publish("denied", null);
}

// CoreLocation reports even temporary failures as strings. Keep listening
// unless the OS confirms revocation. A newer position may already be ready
// when the permission check completes, so don't publish a late failure.
async function failedRead(error: unknown, signal: AbortSignal) {
  if (signal.aborted) return;
  if (!isTauri() && typeof error === "object" && error && "code" in error && error.code === 1) {
    return denied();
  }
  publish("unavailable");
  const state = await permission(false).catch(() => null);
  if (!signal.aborted && state === "denied") denied();
}

async function permission(prompt: boolean, signal?: AbortSignal) {
  if (isTauri()) {
    const result = prompt ? await geo.requestPermissions(["location"]) : await geo.checkPermissions();
    return result.coarseLocation === "granted" ? "granted" : result.location;
  }
  if (!navigator.geolocation) return "unavailable";
  // Browsers prompt through getCurrentPosition itself. If permission cannot
  // be queried, only a tap can start a read.
  const status = await navigator.permissions?.query({ name: "geolocation" }).catch(() => null);
  if (status && signal && !signal.aborted) {
    status.addEventListener?.("change", () => {
      if (status.state === "denied") denied();
      else if (status.state === "granted" && snapshot.status === "prompting") publish("locating");
    }, { signal });
  }
  return status?.state ?? "prompt";
}

// The iOS plugin ignores PositionOptions.timeout. Race each one-shot fix,
// not the permission dialog or the interval between movements on a watch.
function getPosition(signal: AbortSignal): Promise<geo.Position> {
  let timer: number | undefined;
  const read = new Promise<geo.Position>((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    if (isTauri()) {
      timer = window.setTimeout(() => reject(new Error("Location timed out")), firstFix.timeout);
      geo.getCurrentPosition(firstFix).then(resolve, reject);
    } else {
      // The browser's own timeout excludes time spent in the permission dialog.
      navigator.geolocation.getCurrentPosition(resolve, reject, firstFix);
    }
  });
  return read.finally(() => window.clearTimeout(timer));
}

function syncWatch() {
  const needed = permitted && consumers.size > 0;
  const highAccuracy = [...consumers].some(c => c.highAccuracy);
  if (needed && live?.highAccuracy === highAccuracy) return;
  live?.controller.abort();
  live = undefined;
  if (!needed) return;
  const controller = new AbortController();
  live = { controller, highAccuracy };
  const { signal } = controller;
  // Only retry a failed registration. A transient callback error still has
  // an active watch and must not create a second one.
  const register = () => void watch(signal, highAccuracy).catch(async error => {
    await failedRead(error, signal);
    if (signal.aborted) return;
    const retry = window.setTimeout(register, 10_000);
    signal.addEventListener("abort", () => window.clearTimeout(retry), { once: true });
  });
  register();
}

async function watch(signal: AbortSignal, enableHighAccuracy: boolean) {
  const watchOptions = { ...firstFix, enableHighAccuracy };
  const update = (position: geo.Position | null, error?: unknown) => {
    if (signal.aborted) return;
    if (position) accept(position);
    else void failedRead(error, signal);
  };
  if (isTauri()) {
    const id = await geo.watchPosition(watchOptions, update);
    const clear = () => void geo.clearWatch(id).catch(() => {});
    // The last subscriber may have left while native registration was in flight.
    if (signal.aborted) clear();
    else signal.addEventListener("abort", clear, { once: true });
  } else {
    const id = navigator.geolocation.watchPosition(update, (error) => update(null, error), watchOptions);
    signal.addEventListener("abort", () => navigator.geolocation.clearWatch(id), { once: true });
  }
}

async function locate(prompt: boolean, signal: AbortSignal) {
  if (prompt) publish("prompting");
  const state = await permission(prompt, signal).catch(() => "unavailable");
  if (signal.aborted) return;
  if (state === "unavailable") {
    // A failed passive permission check is quiet until the feature is used.
    if (snapshot.status !== "idle") publish("unavailable");
    return;
  }
  if (state === "denied") return publish(snapshot.status === "idle" ? "idle" : "denied", null);
  if (state !== "granted" && (!prompt || isTauri())) return publish("idle", null);
  if (state === "granted") publish("locating");
  try {
    const position = await getPosition(signal);
    if (!signal.aborted) accept(position);
  } catch (error) {
    await failedRead(error, signal);
  }
  // A slow first fix must not prevent the live watch from recovering.
  if (signal.aborted) return;
  permitted = true;
  syncWatch();
}

function stop() {
  window.clearTimeout(expiry);
  permitted = false;
  syncWatch();
  session?.abort();
  session = undefined;
  pending = undefined;
}

function start(prompt: boolean): Promise<void> {
  if (!listeners.size || document.hidden) return Promise.resolve();
  if (pending && (snapshot.status === "prompting" || snapshot.status === "locating")) return pending;
  stop();
  const current = new AbortController();
  session = current;
  pending = locate(prompt, current.signal).finally(() => {
    if (session === current) pending = undefined;
  });
  return pending;
}

function onVisibilityChange() {
  if (document.hidden) stop();
  else void start(false);
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", onVisibilityChange);
    void start(false);
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stop();
    }
  };
}

export function useMyLocation(): MyLocation {
  return useSyncExternalStore(subscribe, () => snapshot, () => initial);
}

/** A live consumer also keeps the shared passive session mounted. Never prompts. */
export function useLocationTracking(active: boolean, { highAccuracy = false } = {}) {
  useEffect(() => {
    if (!active) return;
    const unsubscribe = subscribe(() => {});
    const consumer = { highAccuracy };
    consumers.add(consumer);
    syncWatch();
    return () => {
      consumers.delete(consumer);
      syncWatch();
      unsubscribe();
    };
  }, [active, highAccuracy]);
}
