import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import MobileApp from "./MobileApp";
import { NEAR_ME_LABEL } from "./hooks/nearMe";
import { distanceMeters, formatDistance, type Fix, type LocationStatus } from "./location";
import { PlannerSearch } from "./planner/PlannerSearch";

const { post, list, detail } = vi.hoisted(() => ({ post: vi.fn(), list: vi.fn(), detail: vi.fn() }));
vi.mock("../services/api", () => ({
  default: { post, get: vi.fn(), delete: vi.fn() },
  businessApi: { getBusinesses: list, getBusiness: detail },
}));

// Only the hook is replaced: the screens run against the contract's states, with the real distance helpers.
const device = vi.hoisted(() => {
  const request = vi.fn(), refresh = vi.fn(), openSettings = vi.fn();
  const listeners = new Set<() => void>();
  const idle = { status: "idle", fix: null, outsideArea: false, stale: false, request, refresh, openSettings };
  let snapshot: object = idle;
  return {
    request, refresh, openSettings, track: vi.fn(), observe: vi.fn(),
    subscribe(notify: () => void) {
      device.observe();
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    get: () => snapshot,
    set(next: object) {
      snapshot = { ...idle, ...next };
      listeners.forEach((notify) => notify());
    },
  };
});
vi.mock("./location", async (original) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await original<typeof import("./location")>()),
    useLocationTracking: device.track,
    useMyLocation: () => useSyncExternalStore(device.subscribe, device.get),
  };
});

const tagaytay: Fix = { lat: 14.1153, lng: 120.9621, accuracy: 40, at: 1 };
const manila: Fix = { lat: 14.5995, lng: 120.9842, accuracy: 60, at: 1 };
const place = (id: number, name: string, lat: number | null, lng: number | null) => ({
  id, name, description: null,
  categories: [{ id: 2, name: "Cafés" }],
  media: { cover: null, gallery: [] },
  rating: 4.5, priceRange: { min: 150, max: 300 }, hours: {},
  location: { lat, lng, address: "Tagaytay City" },
});
// Directory order is deliberately not distance order.
const far = place(1, "Far Farm", 14.16, 120.99);
const close = place(2, "Ridge Café", 14.1153, 120.9653);
const mid = place(3, "Lake Hotel", 14.1, 120.95);
const unmapped = place(4, "No Pin Spa", null, null);
const away = (b: typeof far, from = tagaytay) =>
  `${formatDistance(distanceMeters(from, { lat: b.location.lat!, lng: b.location.lng! }))} away`;

/** The module's answer to a tap: prompt, then the given outcome. */
function answer(status: LocationStatus, fix: Fix | null = null, outsideArea = false) {
  device.request.mockImplementation(async () => {
    act(() => device.set({ status: "prompting" }));
    await Promise.resolve();
    act(() => device.set({ status, fix, outsideArea }));
  });
}
function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <MobileApp />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const names = () =>
  [...document.querySelectorAll(":is(.te-place, .te-feature) strong")].map((n) => n.textContent);
const chip = () => screen.getByRole("button", { name: NEAR_ME_LABEL });

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  device.set({});
  device.request.mockResolvedValue(undefined);
  post.mockResolvedValue({ data: { token: "test-session", user: { user_id: 10 } } });
  list.mockResolvedValue({ items: [far, close, mid, unmapped], totalPages: 1 });
});

it("asks for location only when Near me is tapped, and shows progress in the chip", async () => {
  let finish!: () => void;
  device.request.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  open("/");
  await screen.findByText("Far Farm");
  expect(chip()).toHaveAttribute("aria-pressed", "false");
  expect(device.request).not.toHaveBeenCalled();

  fireEvent.click(chip());
  expect(device.request).toHaveBeenCalledTimes(1);
  expect(chip()).toHaveAttribute("aria-pressed", "true");
  expect(chip()).toHaveAttribute("aria-busy", "true");
  expect(screen.getByText("Finding your location")).toBeInTheDocument();
  // Nothing is hidden or reordered while the Traveler decides.
  expect(names()).toEqual(["Far Farm", "Ridge Café", "Lake Hotel", "No Pin Spa"]);

  await act(async () => {
    device.set({ status: "ready", fix: tagaytay });
    finish();
  });
  expect(chip()).toHaveAttribute("aria-busy", "false");
  expect(device.request).toHaveBeenCalledTimes(1);
});

it("sorts Explore by distance once a fix is ready and labels each card", async () => {
  answer("ready", tagaytay);
  open("/");
  await screen.findByText("Far Farm");
  await act(async () => fireEvent.click(chip()));

  expect(screen.getByRole("heading", { name: "Nearest to you" })).toBeInTheDocument();
  expect(names()).toEqual(["Ridge Café", "Lake Hotel", "Far Farm", "No Pin Spa"]);
  expect(away(close)).toBe("345 m away");
  for (const b of [close, mid, far])
    expect(within(screen.getByRole("link", { name: new RegExp(b.name) })).getByText(away(b))).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /No Pin Spa/ })).not.toHaveTextContent("away");
  expect(screen.queryByText(/not in Tagaytay yet/)).not.toBeInTheDocument();

  // Searching keeps the distance order.
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "a" } });
  expect(screen.getByRole("heading", { name: "4 businesses, nearest first" })).toBeInTheDocument();
  expect(names()).toEqual(["Ridge Café", "Lake Hotel", "Far Farm", "No Pin Spa"]);
  expect(device.track).toHaveBeenLastCalledWith(true);

  fireEvent.click(chip());
  expect(names()).toEqual(["Far Farm", "Ridge Café", "Lake Hotel", "No Pin Spa"]);
  expect(screen.queryByText(away(close))).not.toBeInTheDocument();
  expect(device.track).toHaveBeenLastCalledWith(false);
});

it("offers Settings and a way to keep browsing when location is denied", async () => {
  answer("denied");
  open("/");
  await screen.findByText("Far Farm");
  await act(async () => fireEvent.click(chip()));

  const card = screen.getByText("Location is off for TravelEase").closest("section")!;
  expect(card).toHaveTextContent("Everything in Tagaytay is still here to browse and search.");
  expect(names()).toEqual(["Far Farm", "Ridge Café", "Lake Hotel", "No Pin Spa"]);
  expect(card.querySelector('[role="status"] button, [role="alert"] button')).toBeNull();
  fireEvent.click(within(card).getByRole("button", { name: "Open Settings" }));
  expect(device.openSettings).toHaveBeenCalledTimes(1);

  fireEvent.click(within(card).getByRole("button", { name: "Browse Tagaytay" }));
  expect(screen.queryByText("Location is off for TravelEase")).not.toBeInTheDocument();
  expect(chip()).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("heading", { name: "Around Tagaytay" })).toBeInTheDocument();
  expect(screen.getByRole("searchbox")).toBeEnabled();
});

it("lets the Traveler retry when no position can be found", async () => {
  answer("unavailable");
  open("/");
  await screen.findByText("Far Farm");
  await act(async () => fireEvent.click(chip()));
  expect(screen.getByText("Can’t find where you are right now")).toBeInTheDocument();
  answer("ready", tagaytay);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  expect(device.request).toHaveBeenCalledTimes(2);
  expect(names()[0]).toBe("Ridge Café");
});

it("says so when the Traveler is not in Tagaytay yet, and still measures from them", async () => {
  answer("ready", manila, true);
  open("/");
  await screen.findByText("Far Farm");
  await act(async () => fireEvent.click(chip()));
  expect(screen.getByText("You’re not in Tagaytay yet. Showing distances from where you are.")).toBeInTheDocument();
  expect(names()).toEqual(["Far Farm", "Ridge Café", "Lake Hotel", "No Pin Spa"]);
  expect(screen.getByText(away(far, manila))).toBeInTheDocument();
});

it("does not prompt for a restored Near me link", async () => {
  open("/?near=1");
  await screen.findByText("Far Farm");
  expect(device.request).not.toHaveBeenCalled();
  expect(chip()).toHaveAttribute("aria-pressed", "false");
});

it("adds a Near me sort to the planner search that measures from the Traveler", async () => {
  answer("ready", tagaytay);
  render(
    <PlannerSearch
      businesses={[far, close, mid, unmapped]}
      dayLabelText="Day 1"
      existingStops={[]}
      anchor={{ lat: far.location.lat!, lng: far.location.lng! }}
      anchorLabel="previous stop"
      loading={false}
      failed={false}
      retry={vi.fn()}
      initialBusinessId={0}
      chosenSlot="lunch"
      onChooseSlot={vi.fn()}
      onAdd={vi.fn()}
    />,
  );
  const rows = () =>
    within(screen.getByRole("list", { name: "Matching places" }))
      .getAllByRole("listitem")
      .map((row) => row.querySelector(".te-planner-stop-name")?.textContent);
  expect(rows()).toEqual(["Far Farm", "Ridge Café", "Lake Hotel", "No Pin Spa"]);
  expect(screen.getByText("0 m from previous stop")).toBeInTheDocument();
  expect(device.request).not.toHaveBeenCalled();

  const nearMe = screen.getByRole("button", { name: NEAR_ME_LABEL });
  await act(async () => fireEvent.click(nearMe));
  expect(device.request).toHaveBeenCalledTimes(1);
  expect(nearMe).toHaveAttribute("aria-pressed", "true");
  expect(rows()).toEqual(["Ridge Café", "Lake Hotel", "Far Farm", "No Pin Spa"]);
  expect(screen.getByText("345 m from you")).toBeInTheDocument();
  expect(device.track).toHaveBeenLastCalledWith(true);
  act(() => device.set({ status: "unavailable", fix: tagaytay, stale: true }));
  expect(screen.getByText("Last known location")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Nearest" }));
  expect(rows()[0]).toBe("Far Farm");
  expect(device.track).toHaveBeenLastCalledWith(false);
  expect(screen.queryByText("Last known location")).not.toBeInTheDocument();
});

it("falls back to the day's own anchor in the planner when location is denied", async () => {
  answer("denied");
  render(
    <PlannerSearch
      businesses={[far, close]}
      dayLabelText="Day 1"
      existingStops={[]}
      anchor={{ lat: far.location.lat!, lng: far.location.lng! }}
      anchorLabel="previous stop"
      loading={false}
      failed={false}
      retry={vi.fn()}
      initialBusinessId={0}
      chosenSlot="lunch"
      onChooseSlot={vi.fn()}
      onAdd={vi.fn()}
    />,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: NEAR_ME_LABEL })));
  expect(screen.getByText(/For now, distances are from your previous stop\./)).toBeInTheDocument();
  expect(screen.getByText("0 m from previous stop")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Use Nearest" }));
  expect(screen.queryByText("Location is off for TravelEase")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Nearest" })).toHaveAttribute("aria-pressed", "true");
});

it("locates on the map only from its button, then shows the Traveler and follows", async () => {
  answer("ready", tagaytay);
  open("/map");
  const locate = await screen.findByRole("button", { name: "Show my location" });
  expect(device.request).not.toHaveBeenCalled();
  expect(screen.queryByTitle("You are here")).not.toBeInTheDocument();

  await act(async () => fireEvent.click(locate));
  expect(device.request).toHaveBeenCalledTimes(1);
  expect(await screen.findByTitle("You are here")).toBeInTheDocument();
  expect(locate).toHaveAttribute("aria-pressed", "true");
  expect(device.track).toHaveBeenLastCalledWith(true, { highAccuracy: true });

  // A known position is reused: no second prompt, and the preview carries the distance.
  fireEvent.click(locate);
  expect(device.request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByTitle("Ridge Café"));
  expect(await screen.findByText("345 m away")).toBeInTheDocument();
  expect(locate).toHaveAttribute("aria-pressed", "false");
  expect(device.track).toHaveBeenLastCalledWith(false, { highAccuracy: true });
  act(() => device.set({ status: "ready", fix: tagaytay, stale: true }));
  expect(screen.getByText("Last known location")).toBeInTheDocument();
});

it("explains a denied locate tap beside the button", async () => {
  answer("denied");
  open("/map");
  const locate = await screen.findByRole("button", { name: "Show my location" });
  expect(screen.queryByText("Location is off")).not.toBeInTheDocument();
  await act(async () => fireEvent.click(locate));
  expect(screen.getByText("Location is off")).toBeInTheDocument();
  expect(document.querySelector('[role="status"] button, [role="alert"] button')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
  expect(device.openSettings).toHaveBeenCalledTimes(1);
  expect(screen.queryByTitle("You are here")).not.toBeInTheDocument();
});

it("sorts a restored Near me link on the silent fix without prompting and flags stale distances", async () => {
  open("/?near=1");
  await screen.findByText("Far Farm");
  act(() => device.set({ status: "ready", fix: tagaytay }));
  expect(chip()).toHaveAttribute("aria-pressed", "true");
  expect(names()).toEqual(["Ridge Café", "Lake Hotel", "Far Farm", "No Pin Spa"]);
  expect(device.request).not.toHaveBeenCalled();
  act(() => device.set({ status: "unavailable", fix: tagaytay, stale: true }));
  expect(screen.getByText("Last known location")).toBeInTheDocument();
  expect(screen.getByText("345 m away")).toBeInTheDocument();
  act(() => device.set({ status: "ready", fix: tagaytay }));
  expect(screen.queryByText("Last known location")).not.toBeInTheDocument();
});

it("renders the Business Detail mini-map without subscribing to location or tracking", async () => {
  detail.mockResolvedValue(close);
  open("/businesses/2");
  expect(await screen.findByTitle("Ridge Café")).toBeInTheDocument();
  expect(device.observe).not.toHaveBeenCalled();
  expect(device.track).not.toHaveBeenCalled();
});

it("keeps the fallback without a nonfunctional Settings button", async () => {
  device.set({ status: "denied", openSettings: undefined });
  open("/?near=1");
  expect(await screen.findByRole("button", { name: "Browse Tagaytay" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open Settings" })).not.toBeInTheDocument();
});

it("keeps following after a slow first fix, until the Traveler leaves follow mode", async () => {
  answer("unavailable");
  open("/map");
  const locate = await screen.findByRole("button", { name: "Show my location" });
  await act(async () => fireEvent.click(locate));
  expect(screen.getByText("Can’t find you yet")).toBeInTheDocument();
  expect(device.track).toHaveBeenLastCalledWith(true, { highAccuracy: true });
  act(() => device.set({ status: "ready", fix: tagaytay }));
  expect(locate).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Show all businesses" }));
  expect(device.track).toHaveBeenLastCalledWith(false, { highAccuracy: true });
});
