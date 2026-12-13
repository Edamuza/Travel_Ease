// Stand-in for the contract surface of src/mobile/offline in component tests.
// Everything else the module exports stays real:
//   vi.mock("../offline", async (original) => ({
//     ...(await original<object>()),
//     ...(await import("../testing/offlineMock")),
//   }));
// Like the real module it follows the window's online and offline events and
// pauses TanStack Query only while the phone itself is offline, so a test can
// fire those events or call goOffline()/goUnreachable()/goOnline() inside
// act(). What is saved on the phone is set per plan with savePlan().
import { useSyncExternalStore } from "react";
import { onlineManager } from "@tanstack/react-query";
import { vi } from "vitest";

export type Connectivity = "online" | "offline" | "server-unreachable";
export interface CacheInfo {
  savedAt: number | null;
  complete: boolean;
}

const UNSAVED: CacheInfo = { savedAt: null, complete: false };
let connectivity: Connectivity = "online";
// The radio is off but no event has said so yet.
let unnoticed = false;
let saved = new Map<number, CacheInfo>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
function set(next: Connectivity) {
  connectivity = next;
  unnoticed = false;
  // Only a phone with no connection pauses requests. An unreachable server
  // lets them go out and fail in the ordinary way.
  onlineManager.setOnline(next !== "offline");
  listeners.forEach((listener) => listener());
}
window.addEventListener("offline", () => set("offline"));
window.addEventListener("online", () => set("online"));

// Test controls.
export const goOffline = () => set("offline");
export const goOnline = () => set("online");
/** The phone is connected but TravelEase's server does not answer. */
export const goUnreachable = () => set("server-unreachable");
/**
 * The connection drops without an event, as navigator.onLine can. Like the
 * real module, the next write finds out, refuses and tells every screen.
 */
export const loseConnectionQuietly = () => {
  unnoticed = true;
};
export function savePlan(planId: number, info: CacheInfo) {
  saved = new Map(saved).set(planId, info);
  listeners.forEach((listener) => listener());
}
export function resetOffline() {
  saved = new Map();
  usePrefetchPlanForOffline.mockClear();
  set("online");
}

// The contract.
export function useConnectivity(): Connectivity {
  return useSyncExternalStore(subscribe, () => connectivity);
}
/** True only while the phone itself has no connection. */
export function useIsOffline() {
  return useConnectivity() === "offline";
}
export function useIsServerUnreachable() {
  return useConnectivity() === "server-unreachable";
}
export function usePlanCacheInfo(planId: number): CacheInfo {
  return useSyncExternalStore(subscribe, () => saved.get(planId) ?? UNSAVED);
}
export const usePrefetchPlanForOffline = vi.fn<[number | undefined], void>();
export class OfflineError extends Error {
  code = "offline" as const;
}
export function assertOnline(action: string) {
  if (unnoticed) set("offline");
  if (connectivity === "offline")
    throw new OfflineError(`${action} needs a connection`);
}
export function formatSavedAt(ms: number) {
  const at = new Date(ms);
  const today = at.toDateString() === new Date().toDateString();
  return today
    ? `Saved today ${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`
    : `Saved ${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}
