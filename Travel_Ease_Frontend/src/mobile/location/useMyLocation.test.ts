import { act, cleanup, renderHook } from "@testing-library/react";
import { isTauri } from "@tauri-apps/api/core";
import * as geo from "@tauri-apps/plugin-geolocation";
import { openUrl } from "@tauri-apps/plugin-opener";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: vi.fn() }));
vi.mock("@tauri-apps/plugin-geolocation", () => ({
  checkPermissions: vi.fn(), requestPermissions: vi.fn(),
  getCurrentPosition: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const granted: geo.PermissionStatus = { location: "granted", coarseLocation: "granted" };
const denied: geo.PermissionStatus = { location: "denied", coarseLocation: "denied" };
const position: geo.Position = {
  timestamp: Date.now(),
  coords: {
    latitude: 14.1153, longitude: 120.9621, accuracy: 1500,
    altitude: null, altitudeAccuracy: null, heading: null, speed: null,
  },
};

let useMyLocation: typeof import("./index").useMyLocation;

let useLocationTracking: typeof import("./index").useLocationTracking;

function useLiveLocation() {
  const me = useMyLocation();
  useLocationTracking(true);
  return me;
}

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(geo.checkPermissions).mockResolvedValue({ location: "prompt", coarseLocation: "prompt" });
  vi.mocked(geo.requestPermissions).mockResolvedValue(granted);
  vi.mocked(geo.getCurrentPosition).mockResolvedValue(position);
  vi.mocked(geo.watchPosition).mockResolvedValue(7);
  vi.mocked(geo.clearWatch).mockResolvedValue(undefined);
  ({ useMyLocation, useLocationTracking } = await import("./index"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("does not prompt on mount or refresh, even with a previously denied permission", async () => {
  vi.mocked(geo.checkPermissions).mockResolvedValue(denied);
  const { result } = renderHook(useMyLocation);
  await act(async () => {});
  expect(geo.checkPermissions).toHaveBeenCalled();
  expect(result.current.status).toBe("idle");
  await act(() => result.current.refresh());
  expect(geo.requestPermissions).not.toHaveBeenCalled();
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  expect(geo.watchPosition).not.toHaveBeenCalled();
});

it("keeps disabled services quiet until requested, then reports unavailable", async () => {
  const disabled = new Error("Location services are not enabled.");
  vi.mocked(geo.checkPermissions).mockRejectedValue(disabled);
  vi.mocked(geo.requestPermissions).mockRejectedValue(disabled);
  const { result } = renderHook(useMyLocation);
  await act(async () => {});
  expect(result.current.status).toBe("idle");
  await act(() => result.current.request());
  expect(result.current.status).toBe("unavailable");
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
});

it("prompts only on a tap, then locates and accepts an approximate fix", async () => {
  let allow!: (value: geo.PermissionStatus) => void;
  let locate!: (value: geo.Position) => void;
  vi.mocked(geo.requestPermissions).mockReturnValue(new Promise(resolve => { allow = resolve; }));
  vi.mocked(geo.getCurrentPosition).mockReturnValue(new Promise(resolve => { locate = resolve; }));
  const { result } = renderHook(useMyLocation);
  expect(result.current.status).toBe("idle");
  act(() => { void result.current.request(); });
  expect(result.current.status).toBe("prompting");
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  await act(async () => allow(granted));
  expect(result.current.status).toBe("locating");
  expect(geo.getCurrentPosition).toHaveBeenCalledWith(expect.objectContaining({ enableHighAccuracy: false }));
  await act(async () => locate(position));
  expect(result.current).toMatchObject({
    status: "ready", outsideArea: false,
    fix: { lat: 14.1153, lng: 120.9621, accuracy: 1500, at: position.timestamp },
  });
  expect(geo.watchPosition).not.toHaveBeenCalled();
});

it("offers Settings after a denial without starting location services", async () => {
  vi.mocked(geo.requestPermissions).mockResolvedValue(denied);
  vi.mocked(openUrl).mockRejectedValue(new Error("unavailable"));
  const { result } = renderHook(useMyLocation);
  await act(() => result.current.request());
  expect(result.current).toMatchObject({ status: "denied", fix: null });
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  result.current.openSettings?.();
  expect(openUrl).toHaveBeenCalledWith("app-settings:");
});

it("times out after ten seconds, retains the previous fix and ignores late positions", async () => {
  vi.useFakeTimers();
  vi.mocked(geo.checkPermissions).mockResolvedValue(granted);
  const { result } = renderHook(useMyLocation);
  await act(async () => {});
  const previous = result.current.fix;
  expect(previous).not.toBeNull();
  let late!: (value: geo.Position) => void;
  vi.mocked(geo.getCurrentPosition).mockReturnValueOnce(new Promise(resolve => { late = resolve; }));
  await act(async () => { void result.current.refresh(); });
  await act(() => vi.advanceTimersByTimeAsync(9999));
  expect(result.current.status).toBe("locating");
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(result.current).toMatchObject({ status: "unavailable", fix: previous });
  await act(async () => late(position));
  expect(result.current.status).toBe("unavailable");
  expect(geo.watchPosition).not.toHaveBeenCalled();
});

it("takes one low-accuracy reading on mount, watching only while requested", async () => {
  vi.mocked(geo.checkPermissions).mockResolvedValue(granted);
  const { result } = renderHook(useMyLocation);
  renderHook(useMyLocation);
  await act(async () => {});
  expect(result.current.status).toBe("ready");
  expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
  expect(geo.getCurrentPosition).toHaveBeenCalledWith(expect.objectContaining({ enableHighAccuracy: false }));
  expect(geo.watchPosition).not.toHaveBeenCalled();

  const list = renderHook(() => useLocationTracking(true));
  await act(async () => {});
  expect(geo.watchPosition).toHaveBeenLastCalledWith(expect.objectContaining({ enableHighAccuracy: false }), expect.any(Function));
  const map = renderHook(() => useLocationTracking(true, { highAccuracy: true }));
  await act(async () => {});
  expect(geo.watchPosition).toHaveBeenLastCalledWith(expect.objectContaining({ enableHighAccuracy: true }), expect.any(Function));
  map.unmount();
  await act(async () => {});
  expect(geo.watchPosition).toHaveBeenLastCalledWith(expect.objectContaining({ enableHighAccuracy: false }), expect.any(Function));
  list.unmount();
  expect(geo.watchPosition).toHaveBeenCalledTimes(3);
  expect(geo.clearWatch).toHaveBeenCalledTimes(3);
  expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
  expect(geo.requestPermissions).not.toHaveBeenCalled();
});

it("shares a silent watch, tracks the 25 km boundary, and pauses when hidden", async () => {
  vi.mocked(geo.checkPermissions).mockResolvedValue(granted);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const first = renderHook(useLiveLocation);
  const second = renderHook(useLiveLocation);
  await act(async () => {});
  expect(geo.requestPermissions).not.toHaveBeenCalled();
  expect(geo.watchPosition).toHaveBeenCalledTimes(1);
  const update = vi.mocked(geo.watchPosition).mock.calls[0][1];
  const north = (latitude: number) => ({ ...position, coords: { ...position.coords, latitude } });
  act(() => update(north(14.339)));
  expect(first.result.current.outsideArea).toBe(false);
  act(() => update(north(14.341)));
  expect(second.result.current.outsideArea).toBe(true);
  first.unmount();
  expect(geo.clearWatch).not.toHaveBeenCalled();
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(geo.clearWatch).toHaveBeenCalledWith(7);
  act(() => update(position));
  expect(second.result.current.outsideArea).toBe(true);
  hidden.mockReturnValue(false);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(geo.watchPosition).toHaveBeenCalledTimes(2);
  expect(geo.requestPermissions).not.toHaveBeenCalled();
  second.unmount();
  expect(geo.clearWatch).toHaveBeenCalledTimes(2);
});

it("clears a late native watch registration after unmount", async () => {
  let register!: (id: number) => void;
  vi.mocked(geo.watchPosition).mockReturnValue(new Promise(resolve => { register = resolve; }));
  const { result, unmount } = renderHook(useLiveLocation);
  await act(async () => { void result.current.request(); });
  unmount();
  await act(async () => register(42));
  expect(geo.clearWatch).toHaveBeenCalledWith(42);
});

it("does not let a late passive check override a tap or duplicate a watch", async () => {
  let finishCheck!: (value: geo.PermissionStatus) => void;
  vi.mocked(geo.checkPermissions).mockReturnValue(new Promise(resolve => { finishCheck = resolve; }));
  const { result } = renderHook(useLiveLocation);
  await act(async () => { await Promise.all([result.current.request(), result.current.request()]); });
  await act(async () => finishCheck(denied));
  expect(result.current.status).toBe("ready");
  expect(geo.requestPermissions).toHaveBeenCalledTimes(1);
  expect(geo.watchPosition).toHaveBeenCalledTimes(1);
});

it("uses browser geolocation only after a tap when the Permissions API is missing", async () => {
  vi.mocked(isTauri).mockReturnValue(false);
  const browser = {
    getCurrentPosition: vi.fn((resolve) => resolve(position)),
    watchPosition: vi.fn(() => 15),
    clearWatch: vi.fn(),
  };
  vi.stubGlobal("navigator", { geolocation: browser });
  const { result, unmount } = renderHook(useLiveLocation);
  await act(async () => {});
  expect(browser.getCurrentPosition).not.toHaveBeenCalled();
  await act(() => result.current.request());
  expect(result.current.status).toBe("ready");
  expect(geo.requestPermissions).not.toHaveBeenCalled();
  expect(result.current.openSettings).toBeUndefined();
  expect(openUrl).not.toHaveBeenCalled();
  unmount();
  expect(browser.clearWatch).toHaveBeenCalledWith(15);
});

it("recovers on the watch after the initial ten-second timeout", async () => {
  vi.useFakeTimers();
  vi.mocked(geo.checkPermissions).mockResolvedValue(granted);
  vi.mocked(geo.getCurrentPosition).mockReturnValue(new Promise(() => {}));
  const { result } = renderHook(useLiveLocation);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(result.current.status).toBe("unavailable");
  expect(geo.watchPosition).toHaveBeenCalledTimes(1);
  const update = vi.mocked(geo.watchPosition).mock.calls[0][1];
  act(() => update(position));
  expect(result.current).toMatchObject({ status: "ready", stale: false });
});

it("keeps the watch after a transient error, but clears the fix and stops on revocation", async () => {
  vi.mocked(geo.checkPermissions).mockResolvedValue(granted);
  const { result } = renderHook(useLiveLocation);
  await act(async () => {});
  const update = vi.mocked(geo.watchPosition).mock.calls[0][1];
  await act(async () => update(null, "kCLErrorLocationUnknown"));
  expect(result.current).toMatchObject({ status: "unavailable", stale: true, fix: { lat: 14.1153 } });
  expect(geo.clearWatch).not.toHaveBeenCalled();
  act(() => update(position));
  expect(result.current).toMatchObject({ status: "ready", stale: false });
  vi.mocked(geo.checkPermissions).mockResolvedValue(denied);
  await act(async () => update(null, "Location access denied"));
  expect(result.current).toMatchObject({ status: "denied", fix: null, stale: false });
  expect(geo.clearWatch).toHaveBeenCalledWith(7);
  act(() => update(position));
  expect(result.current.status).toBe("denied");
});

it("retries failed registration while live demand remains", async () => {
  vi.useFakeTimers();
  vi.mocked(geo.checkPermissions).mockResolvedValue(granted);
  vi.mocked(geo.watchPosition).mockRejectedValueOnce(new Error("unavailable"));
  const { result } = renderHook(useLiveLocation);
  await act(async () => {});
  expect(result.current.status).toBe("unavailable");
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(geo.watchPosition).toHaveBeenCalledTimes(2);
  act(() => vi.mocked(geo.watchPosition).mock.calls[1][1](position));
  expect(result.current.status).toBe("ready");
});

it("ignores jitter without treating a stationary Traveler as stale, then expires silent fixes", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(position.timestamp);
  vi.mocked(geo.checkPermissions).mockResolvedValue(granted);
  const { result } = renderHook(useLiveLocation);
  await act(async () => {});
  const first = result.current;
  const update = vi.mocked(geo.watchPosition).mock.calls[0][1];
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  act(() => update({ ...position, timestamp: Date.now(), coords: { ...position.coords, latitude: 14.11535 } }));
  await act(() => vi.advanceTimersByTimeAsync(60_001));
  expect(result.current).toBe(first);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(result.current.stale).toBe(true);
  act(() => update({ ...position, timestamp: Date.now() }));
  expect(result.current.stale).toBe(false);
  act(() => update({ ...position, timestamp: Date.now(), coords: { ...position.coords, latitude: 14.11541 } }));
  expect(result.current.fix?.lat).toBe(14.11541);
});

it("does not count the web permission dialog against acquisition time", async () => {
  vi.useFakeTimers();
  vi.mocked(isTauri).mockReturnValue(false);
  const permission = Object.assign(new EventTarget(), { state: "prompt" });
  const getCurrentPosition = vi.fn();
  vi.stubGlobal("navigator", {
    permissions: { query: async () => permission }, geolocation: { getCurrentPosition },
  });
  const { result } = renderHook(useMyLocation);
  await act(async () => { void result.current.request(); });
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(result.current.status).toBe("prompting");
  permission.state = "granted";
  act(() => { permission.dispatchEvent(new Event("change")); });
  expect(result.current.status).toBe("locating");
  expect(getCurrentPosition.mock.calls[0][2]).toMatchObject({ timeout: 10_000 });
  await act(async () => getCurrentPosition.mock.calls[0][0](position));
  expect(result.current.status).toBe("ready");
  expect(result.current.openSettings).toBeUndefined();
});

it("reports a browser permission revoked while tracking as denied and stops watching", async () => {
  vi.mocked(isTauri).mockReturnValue(false);
  const permission = Object.assign(new EventTarget(), { state: "granted" });
  const geolocation = {
    getCurrentPosition: vi.fn((resolve) => resolve(position)),
    watchPosition: vi.fn(() => 21),
    clearWatch: vi.fn(),
  };
  vi.stubGlobal("navigator", { permissions: { query: async () => permission }, geolocation });
  const { result } = renderHook(useLiveLocation);
  await act(async () => {});
  expect(result.current.status).toBe("ready");
  expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);
  permission.state = "denied";
  act(() => { permission.dispatchEvent(new Event("change")); });
  expect(result.current).toMatchObject({ status: "denied", fix: null });
  expect(geolocation.clearWatch).toHaveBeenCalledWith(21);
});

it("does not offer the iOS settings action on Android", async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Android");
  vi.mocked(geo.requestPermissions).mockResolvedValue(denied);
  const { result } = renderHook(useMyLocation);
  await act(() => result.current.request());
  expect(result.current.openSettings).toBeUndefined();
});
