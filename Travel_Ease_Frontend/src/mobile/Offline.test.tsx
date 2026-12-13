import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import MobileApp, { FIRST_LAUNCH_OFFLINE } from "./MobileApp";
import { BACK_ONLINE_MESSAGE, OFFLINE_MESSAGE } from "./components/Offline";
import {
  goOffline,
  goOnline,
  goUnreachable,
  resetOffline,
} from "./testing/offlineMock";

const { post, list, detail } = vi.hoisted(() => ({
  post: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
}));
vi.mock("../services/api", () => ({
  default: { post, get: vi.fn(), delete: vi.fn() },
  businessApi: { getBusinesses: list, getBusiness: detail },
}));
// The offline module's contract is replaced by a stand-in the tests can steer.
vi.mock("./offline", async (original) => ({
  ...(await original<object>()),
  ...(await import("./testing/offlineMock")),
}));

const place = (id: number, name: string, cover: string | null) => ({
  id,
  name,
  description: null,
  categories: [{ id: 2, name: "Cafés" }],
  media: { cover, gallery: [] },
  rating: 4.5,
  priceRange: { min: 150, max: 300 },
  hours: {},
  location: { lat: 14.1 + id / 100, lng: 120.95, address: "Tagaytay City" },
});
const cafe = place(1, "Ridge Café", "https://photos.example/ridge.jpg");
const hotel = place(2, "Lake Hotel", null);

function open(
  path: string,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <MobileApp />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
const names = () =>
  [...document.querySelectorAll(":is(.te-place, .te-feature) strong")].map(
    (node) => node.textContent,
  );
const NOTE = "Showing places saved on this phone. Some photos may be missing.";

beforeEach(() => {
  vi.resetAllMocks();
  resetOffline();
  localStorage.clear();
  post.mockResolvedValue({
    data: { token: "test-session", user: { user_id: 10 } },
  });
  list.mockResolvedValue({ items: [cafe, hotel], totalPages: 1 });
  detail.mockResolvedValue(cafe);
});

it("restores a saved Traveler’s prices without a connection", async () => {
  const client = new QueryClient();
  client.setQueryData(["mobile", "traveler"], { user_id: 10, display_currency: "USD" });
  client.setQueryData(["currency", "rates"], { PHP: 1, USD: 0.02 });
  client.setQueryData(["mobile", "directory"], [cafe]);
  act(() => goOffline());
  open("/", client);
  expect(await screen.findByText("≈ $3.00 – $6.00")).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
  act(() => goOnline());
});

it("Explore offline keeps the saved places listed under a calm note", async () => {
  open("/");
  await screen.findByText("Ridge Café");
  expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  expect(screen.getByTestId("connectivity")).toBeEmptyDOMElement();

  act(() => goOffline());
  expect(screen.getByTestId("connectivity")).toHaveTextContent(OFFLINE_MESSAGE);
  expect(screen.getByText(NOTE)).toBeVisible();
  expect(names()).toEqual(["Ridge Café", "Lake Hotel"]);
  // Search still works on what is already on the phone.
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lake" } });
  expect(names()).toEqual(["Lake Hotel"]);
  // Generating a trip needs the server; asking the on-device assistant does not.
  const generate = screen.getByRole("link", { name: "Generate trip" });
  expect(generate).toHaveAttribute("aria-disabled", "true");
  expect(generate).toHaveAccessibleDescription("Needs a connection");
  fireEvent.click(generate);
  expect(screen.getByRole("heading", { name: "Explore" })).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Ask TravelEase" }),
  ).not.toHaveAttribute("aria-disabled");

  act(() => goOnline());
  expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Generate trip" }),
  ).not.toHaveAttribute("aria-disabled");
});

it("falls back to the category artwork when a photo fails offline, and tries again once online", async () => {
  open("/");
  await screen.findByText("Ridge Café");
  const photo = () => document.querySelector<HTMLImageElement>(".te-feature img");
  expect(photo()).toHaveAttribute("src", cafe.media.cover);
  act(() => goOffline());
  fireEvent.error(photo()!);
  expect(photo()).not.toBeInTheDocument();
  // The artwork underneath is what remains: the category's icon on its colour.
  expect(document.querySelector(".te-feature .te-photo svg")).toBeInTheDocument();
  act(() => goOnline());
  expect(photo()).toHaveAttribute("src", cafe.media.cover);
});

it("Explore offline with no places on the phone says what is missing", async () => {
  list.mockRejectedValue(new Error("Network Error"));
  open("/");
  expect(
    await screen.findByText(
      "Couldn’t load Tagaytay businesses. Check your connection.",
    ),
  ).toBeVisible();
  act(() => goOffline());
  expect(
    screen.getByText(
      "Places aren’t saved on this phone yet. Connect once and they’ll be here next time.",
    ),
  ).toBeVisible();
  expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
});

it("the Map offline says its tiles may be missing while the pins still work", async () => {
  open("/map");
  expect(
    await screen.findByText("Tap a pin for details or a group to zoom"),
  ).toBeVisible();
  act(() => goOffline());
  expect(
    screen.getByText("The map may look blank offline. Pins still open."),
  ).toBeVisible();
  expect(
    screen.queryByText("Tap a pin for details or a group to zoom"),
  ).not.toBeInTheDocument();
  act(() => goOnline());
  expect(
    screen.getByText("Tap a pin for details or a group to zoom"),
  ).toBeVisible();
});

it("a saved Business still opens offline, with Add to trip saying it needs a connection", async () => {
  open("/businesses/1");
  const add = await screen.findByRole("link", { name: "Add to trip" });
  expect(add).not.toHaveAttribute("aria-disabled");
  act(() => goOffline());
  expect(screen.getByRole("heading", { name: "Ridge Café" })).toBeVisible();
  expect(add).toHaveAttribute("aria-disabled", "true");
  expect(add).toHaveAccessibleDescription("Needs a connection");
  expect(screen.getByText("Needs a connection")).toBeVisible();
  fireEvent.click(add);
  expect(screen.getByRole("heading", { name: "Ridge Café" })).toBeVisible();
});

it("a Business never opened online says it isn't on this phone", async () => {
  open("/");
  await screen.findByText("Ridge Café");
  act(() => goOffline());
  fireEvent.click(screen.getByText("Lake Hotel"));
  expect(
    await screen.findByText(
      "This place isn’t saved on this phone. Open it online once to keep a copy.",
    ),
  ).toBeVisible();
  expect(detail).not.toHaveBeenCalled();
});


// The first launch needs the server once: there is no Traveler and nothing
// saved on the phone yet.
it("on a first launch with no connection, says to connect once and offers Try again", async () => {
  goOffline();
  open("/");
  const screenful = await screen.findByRole("alert");
  expect(screenful).toHaveTextContent(
    "Connect to the internet to set up TravelEase the first time. After that, saved trips work offline.",
  );
  expect(screenful).toHaveTextContent(FIRST_LAUNCH_OFFLINE);
  // The banner would promise saved trips that do not exist yet.
  expect(screen.getByTestId("connectivity")).toBeEmptyDOMElement();
  expect(screen.queryByRole("navigation", { name: "App tabs" })).not.toBeInTheDocument();
  // Still offline: Try again asks, is refused, and the screen stays.
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(FIRST_LAUNCH_OFFLINE)).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();

  // Connected: Try again signs the Traveler in and the app opens.
  act(() => goOnline());
  if (screen.queryByRole("button", { name: "Try again" }))
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Ridge Café")).toBeVisible();
  expect(post).toHaveBeenCalledWith("/user/demo_login");
  expect(screen.queryByText(FIRST_LAUNCH_OFFLINE)).not.toBeInTheDocument();
  expect(screen.getByTestId("connectivity")).toHaveTextContent(BACK_ONLINE_MESSAGE);
});

it("on a first launch with the server unreachable, says so without calling the phone offline", async () => {
  post.mockRejectedValue(new Error("Network Error"));
  goUnreachable();
  open("/");
  const screenful = await screen.findByRole("alert");
  expect(screenful).toHaveTextContent(
    "Can’t reach TravelEase right now. Try again in a moment.",
  );
  expect(screenful).not.toHaveTextContent(/offline|first time/i);
  expect(screen.getByTestId("connectivity")).toBeEmptyDOMElement();
  post.mockResolvedValue({
    data: { token: "test-session", user: { user_id: 10 } },
  });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Ridge Café")).toBeVisible();
});

it("keeps a Traveler restored from the phone in the app when refreshing their session fails", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // What the persisted cache hands back on a later launch.
  client.setQueryData(["mobile", "traveler"], { user_id: 10 });
  client.setQueryData(["mobile", "directory"], [cafe, hotel]);
  post.mockRejectedValue(new Error("Network Error"));
  list.mockRejectedValue(new Error("Network Error"));
  goUnreachable();
  open("/", client);
  expect(await screen.findByText("Ridge Café")).toBeVisible();
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["mobile", "traveler"] });
  });
  await waitFor(() =>
    expect(client.getQueryState(["mobile", "traveler"])?.status).toBe("error"),
  );
  // Saved places stay on screen under the calm banner, not a dead end.
  expect(names()).toEqual(["Ridge Café", "Lake Hotel"]);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByTestId("connectivity")).toHaveTextContent(
    "Can’t reach TravelEase right now. Showing saved trips.",
  );
});
