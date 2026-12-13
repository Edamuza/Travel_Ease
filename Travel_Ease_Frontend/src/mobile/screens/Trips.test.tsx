import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MobileApp from "../MobileApp";
import {
  BACK_ONLINE_MESSAGE,
  BACK_ONLINE_MS,
  OFFLINE_MESSAGE,
  REACHED_MESSAGE,
  UNREACHABLE_MESSAGE,
} from "../components/Offline";
import {
  goOffline,
  goOnline,
  goUnreachable,
  loseConnectionQuietly,
  resetOffline,
  savePlan,
} from "../testing/offlineMock";
import {
  dismissTripDeletionError,
  undoTripDeletion,
} from "../hooks/tripDeletion";

const { post, get, remove, put, list } = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
  put: vi.fn(),
  list: vi.fn(),
}));
vi.mock("../../services/api", () => ({
  default: { post, get, delete: remove, put },
  businessApi: { getBusinesses: list },
}));
// The offline module's contract is replaced by a stand-in the tests can steer.
vi.mock("../offline", async (original) => ({
  ...(await original<object>()),
  ...(await import("../testing/offlineMock")),
}));
// jsdom does not lay out Leaflet; the planner's map is covered elsewhere.
vi.mock("../planner/PlannerMap", () => ({ PlannerMap: () => null }));

// The demo Traveler is user 10 and owns both trips.
const dates = { start_date: "2032-04-03", end_date: "2032-04-04" };
const weekend = { id: 42, name: "Weekend", ...dates, status: "Draft", user_id: 10 };
const generated = {
  id: 43,
  name: "Tagaytay City · 2032-12-26",
  start_date: "2032-12-26",
  end_date: "2032-12-27",
  status: "Draft",
  user_id: 10,
};
let server: (Omit<typeof weekend, "user_id"> & { user_id?: number })[];
// What GET /travel_plan/:id/user-role answers, by plan.
let roles: Record<number, { isOwner: boolean; role: string | null }>;
let visibility: DocumentVisibilityState;
Object.defineProperty(document, "visibilityState", {
  configurable: true,
  get: () => visibility,
});
// The app goes to the background, or comes back.
function show(next: DocumentVisibilityState) {
  visibility = next;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}
const listReads = () =>
  get.mock.calls.filter(([url]) => url === "/travel_plan/plans").length;

function open(path = "/trips") {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <MobileApp />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
// Jump the Undo window; everything else keeps running in real time.
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
const row = (name: RegExp) => screen.queryByRole("link", { name });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
  localStorage.clear();
  resetOffline();
  server = [weekend, generated];
  roles = {};
  visibility = "visible";
  post.mockResolvedValue({
    data: { token: "test-session", user: { user_id: 10 } },
  });
  list.mockResolvedValue({ items: [], totalPages: 1 });
  get.mockImplementation((url: string) => {
    if (url === "/travel_plan/plans")
      return { data: { data: server, pagination: { hasNext: false } } };
    if (url === "/travel_plan/plans/42") return { data: weekend };
    if (url === "/travel_plan/activities/42") return { data: [] };
    const role = /^\/travel_plan\/(\d+)\/user-role$/.exec(url);
    if (role) return { data: roles[Number(role[1])] };
    return { data: { data: [], pagination: { hasNext: false } } };
  });
  remove.mockImplementation((url: string) => {
    server = server.filter((plan) => !url.endsWith(`/plans/${plan.id}`));
    return { data: { deleted: true } };
  });
});
afterEach(() => {
  act(() => {
    undoTripDeletion();
    for (let queued = 0; queued < 4; queued++) dismissTripDeletionError();
  });
  vi.useRealTimers();
});

async function confirmDelete(name: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Delete ${name}` }));
  const sheet = screen.getByRole("alertdialog", {
    name: `Delete “${name}”?`,
  });
  expect(sheet).toHaveTextContent("This removes all its stops.");
  fireEvent.click(screen.getByRole("button", { name: "Delete trip" }));
}

it("removes the trip at once and sends nothing when the Traveler undoes it", async () => {
  open();
  await confirmDelete("Weekend");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(row(/Weekend/)).not.toBeInTheDocument();
  expect(row(/Tagaytay · Dec 26–27/)).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Deleted “Weekend”");
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(row(/Weekend/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  wait(20_000);
  expect(remove).not.toHaveBeenCalled();
});

it("sends the DELETE only when the Undo window closes", async () => {
  open();
  await confirmDelete("Tagaytay · Dec 26–27");
  wait(4_500);
  expect(remove).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  wait(600);
  await waitFor(() =>
    expect(remove).toHaveBeenCalledWith("/travel_plan/plans/43"),
  );
  expect(remove).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  // The list is read again, and the trip stays gone.
  await waitFor(() =>
    expect(
      get.mock.calls.filter(([url]) => url === "/travel_plan/plans").length,
    ).toBeGreaterThan(1),
  );
  expect(row(/Tagaytay · Dec 26–27/)).not.toBeInTheDocument();
  expect(row(/Weekend/)).toBeInTheDocument();
});

it("keeps the trip when the confirmation is cancelled", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Delete Weekend" }));
  const cancel = screen.getByRole("button", { name: "Cancel" });
  expect(cancel).toHaveFocus();
  fireEvent.click(cancel);
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(row(/Weekend/)).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  wait(20_000);
  expect(remove).not.toHaveBeenCalled();
});

it("puts the trip back and says so when the server refuses", async () => {
  remove.mockRejectedValue({ response: { status: 500 } });
  open();
  await confirmDelete("Weekend");
  wait(5_100);
  expect(
    await screen.findByText("Couldn’t delete “Weekend”. It’s back in Trips."),
  ).toBeVisible();
  expect(row(/Weekend/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByText(/Couldn’t delete/)).not.toBeInTheDocument();
});

it("settles one deletion before starting the Undo window for the next", async () => {
  open();
  await confirmDelete("Weekend");
  fireEvent.click(
    await screen.findByRole("button", { name: "Delete Tagaytay · Dec 26–27" }),
  );
  // Confirming the second sends the first; let that request land.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Delete trip" }));
  });
  await waitFor(() =>
    expect(remove).toHaveBeenCalledWith("/travel_plan/plans/42"),
  );
  expect(remove).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Deleted “Tagaytay · Dec 26–27”",
  );
  expect(await screen.findByText("Your first travel plan")).toBeVisible();
});

it("reveals Delete on a swipe, closes on a tap and asks after a long pull", async ({
  onTestFinished,
}) => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  open();
  const link = await screen.findByRole("link", { name: /Weekend/ });
  // jsdom has neither layout nor pointer capture; the gesture code is real.
  Object.defineProperty(link, "offsetWidth", { value: 400 });
  function pointer(type: string, x: number, y = 0) {
    fireEvent(
      link,
      Object.assign(
        new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }),
        { pointerId: 1, isPrimary: true },
      ),
    );
  }
  // A vertical scroll that drifts sideways is not a swipe.
  pointer("pointerdown", 380);
  pointer("pointermove", 378, -20);
  pointer("pointermove", 100, -22);
  pointer("pointerup", 100, -22);
  expect(link.parentElement).not.toHaveClass("is-open");

  pointer("pointerdown", 380);
  pointer("pointermove", 300);
  pointer("pointerup", 300);
  await waitFor(() => expect(link.parentElement).toHaveClass("is-open"));
  expect(link.style.transform).toBe("translate3d(-88px,0,0)");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

  fireEvent.click(link);
  await waitFor(() => expect(link.parentElement).not.toHaveClass("is-open"));
  expect(link.style.transform).toBe("");
  expect(screen.getByRole("heading", { name: "Trips" })).toBeVisible();

  pointer("pointerdown", 380);
  pointer("pointermove", 100);
  pointer("pointerup", 100);
  expect(
    await screen.findByRole("alertdialog", { name: "Delete “Weekend”?" }),
  ).toBeVisible();
  expect(remove).not.toHaveBeenCalled();
});

it("hands a deletion from the planner to Trips, where Undo is waiting", async () => {
  open("/trips/42");
  fireEvent.click(await screen.findByRole("button", { name: "Trip options" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete trip" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete trip" }));
  expect(await screen.findByRole("heading", { name: "Trips" })).toBeVisible();
  await screen.findByRole("link", { name: /Tagaytay · Dec 26–27/ });
  expect(row(/Weekend/)).not.toBeInTheDocument();
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByRole("link", { name: /Weekend/ })).toBeVisible();
  wait(20_000);
  expect(remove).not.toHaveBeenCalled();
});

it("offers Delete only on the trips the Traveler owns", async ({
  onTestFinished,
}) => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  // Shared with the Traveler as an Admin; and a row that leaves the owner out.
  const shared = { ...weekend, id: 44, name: "Shared", user_id: 77 };
  const unsigned = { id: 45, name: "Mine", ...dates, status: "Draft" };
  server = [weekend, shared, unsigned];
  roles = {
    44: { isOwner: false, role: "Admin" },
    45: { isOwner: true, role: null },
  };
  open();
  expect(
    await screen.findByRole("button", { name: "Delete Weekend" }),
  ).toBeInTheDocument();
  // The server says who owns the row that doesn't.
  expect(
    await screen.findByRole("button", { name: "Delete Mine" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith("/travel_plan/44/user-role"),
  );
  await act(async () => {});
  expect(get).not.toHaveBeenCalledWith("/travel_plan/42/user-role");
  expect(
    screen.queryByRole("button", { name: "Delete Shared" }),
  ).not.toBeInTheDocument();
  // Nor does a long pull ask to delete it, as it does on the Traveler's own.
  function pull(name: RegExp) {
    const link = screen.getByRole("link", { name });
    Object.defineProperty(link, "offsetWidth", { value: 400 });
    for (const [type, x] of [
      ["pointerdown", 380],
      ["pointermove", 100],
      ["pointerup", 100],
    ] as const)
      fireEvent(
        link,
        Object.assign(
          new MouseEvent(type, { bubbles: true, button: 0, clientX: x }),
          { pointerId: 1, isPrimary: true },
        ),
      );
    return link;
  }
  const link = pull(/Shared/);
  await act(() => new Promise((done) => setTimeout(done, 60)));
  expect(link.parentElement).not.toHaveClass("is-open");
  expect(link.style.transform).toBe("");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  pull(/Weekend/);
  expect(
    await screen.findByRole("alertdialog", { name: "Delete “Weekend”?" }),
  ).toBeVisible();
});

it("sends the DELETE at once when the app goes to the background", async () => {
  open();
  await confirmDelete("Weekend");
  wait(1_000);
  expect(remove).not.toHaveBeenCalled();
  show("hidden");
  expect(remove).toHaveBeenCalledWith("/travel_plan/plans/42");
  show("visible");
  await waitFor(() => expect(listReads()).toBeGreaterThan(1));
  wait(20_000);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(row(/Weekend/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  expect(screen.queryByText(/Couldn’t delete/)).not.toBeInTheDocument();
});

it("treats a trip that is already gone as deleted", async () => {
  remove.mockImplementation(() => {
    server = [generated];
    return Promise.reject({ response: { status: 404 } });
  });
  open();
  await confirmDelete("Weekend");
  wait(5_100);
  await waitFor(() => expect(listReads()).toBeGreaterThan(1));
  await act(async () => {});
  expect(remove).toHaveBeenCalledTimes(1);
  expect(row(/Weekend/)).not.toBeInTheDocument();
  expect(row(/Tagaytay · Dec 26–27/)).toBeInTheDocument();
  expect(screen.queryByText(/Couldn’t delete/)).not.toBeInTheDocument();
});

it("holds the Undo window while focus rests on Undo, for 30 seconds at most", async () => {
  open();
  await confirmDelete("Weekend");
  const undo = screen.getByRole("button", { name: "Undo" });
  wait(3_000);
  fireEvent.focus(undo);
  wait(20_000);
  expect(remove).not.toHaveBeenCalled();
  // Focus moves on: the five seconds start again.
  fireEvent.blur(undo);
  wait(4_500);
  expect(remove).not.toHaveBeenCalled();
  fireEvent.focus(undo);
  wait(1_500);
  expect(remove).not.toHaveBeenCalled();
  expect(undo).toBeInTheDocument();
  // 29 s after the window opened, and still held. It closes at 30 s.
  wait(1_100);
  await waitFor(() =>
    expect(remove).toHaveBeenCalledWith("/travel_plan/plans/42"),
  );
  expect(remove).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
});

it("shows a failed delete after the Undo for the next trip, for its full time", async () => {
  remove.mockImplementation((url: string) => {
    if (url.endsWith("/42")) return Promise.reject({ response: { status: 500 } });
    server = server.filter((plan) => plan.id !== 43);
    return { data: { deleted: true } };
  });
  open();
  await confirmDelete("Weekend");
  fireEvent.click(
    await screen.findByRole("button", { name: "Delete Tagaytay · Dec 26–27" }),
  );
  // Confirming the second sends the first, which the server refuses.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Delete trip" }));
  });
  expect(await screen.findByRole("link", { name: /Weekend/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
  expect(screen.queryByText(/Couldn’t delete/)).not.toBeInTheDocument();
  // Long enough for a timer started at the failure to have run out.
  fireEvent.focus(screen.getByRole("button", { name: "Undo" }));
  wait(9_000);
  expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
  fireEvent.blur(screen.getByRole("button", { name: "Undo" }));
  wait(5_100);
  expect(
    await screen.findByText("Couldn’t delete “Weekend”. It’s back in Trips."),
  ).toBeVisible();
  wait(6_000);
  expect(screen.getByText(/Couldn’t delete “Weekend”/)).toBeVisible();
  wait(1_100);
  expect(screen.queryByText(/Couldn’t delete/)).not.toBeInTheDocument();
  expect(row(/Weekend/)).toBeInTheDocument();
});

it("lets the server decide when a backgrounded delete gets no answer", async () => {
  // The request arrived and the trip was deleted, but iOS cut off the reply.
  remove.mockImplementation(() => {
    server = [generated];
    return Promise.reject(new Error("Network Error"));
  });
  open();
  await confirmDelete("Weekend");
  show("hidden");
  expect(remove).toHaveBeenCalledTimes(1);
  await act(async () => {});
  expect(screen.queryByText(/Couldn’t delete/)).not.toBeInTheDocument();
  expect(row(/Weekend/)).not.toBeInTheDocument();
  const reads = listReads();
  show("visible");
  await waitFor(() => expect(listReads()).toBeGreaterThan(reads));
  await act(async () => {});
  expect(row(/Weekend/)).not.toBeInTheDocument();
  expect(row(/Tagaytay · Dec 26–27/)).toBeInTheDocument();
  expect(screen.queryByText(/Couldn’t delete/)).not.toBeInTheDocument();
  expect(remove).toHaveBeenCalledTimes(1);
});

it("says a backgrounded delete failed only once the server still lists the trip", async () => {
  // The request never left the phone.
  remove.mockRejectedValue(new Error("Network Error"));
  open();
  await confirmDelete("Weekend");
  show("hidden");
  await act(async () => {});
  expect(screen.queryByText(/Couldn’t delete/)).not.toBeInTheDocument();
  expect(row(/Weekend/)).not.toBeInTheDocument();
  show("visible");
  expect(
    await screen.findByText("Couldn’t delete “Weekend”. It’s back in Trips."),
  ).toBeVisible();
  expect(row(/Weekend/)).toBeInTheDocument();
  expect(remove).toHaveBeenCalledTimes(1);
});

// Offline (#15): Trips shows what is on this phone and blocks what isn't.
const nineFortyTwo = () => new Date().setHours(9, 42, 0, 0);
const banner = () => screen.getByTestId("connectivity");

it("shows the offline banner, turns it into Back online, then hides it", async () => {
  open();
  await screen.findByRole("link", { name: /Weekend/ });
  expect(banner()).toBeEmptyDOMElement();
  act(() => goOffline());
  expect(banner()).toHaveTextContent(OFFLINE_MESSAGE);
  wait(30_000);
  expect(banner()).toHaveTextContent(OFFLINE_MESSAGE);
  act(() => goOnline());
  expect(banner()).toHaveTextContent(BACK_ONLINE_MESSAGE);
  expect(screen.queryByText(OFFLINE_MESSAGE)).not.toBeInTheDocument();
  wait(BACK_ONLINE_MS);
  // The capsule fades for a moment before it is taken away.
  wait(600);
  expect(banner()).toBeEmptyDOMElement();
});

it("offline, tells a trip saved on this phone from one that still needs opening online", async () => {
  savePlan(42, { savedAt: nineFortyTwo(), complete: true });
  open();
  const savedRow = await screen.findByRole("link", { name: /Weekend/ });
  const waiting = screen.getByRole("link", { name: /Tagaytay · Dec 26–27/ });
  // Online the list stays as it was: nothing about saving.
  expect(screen.queryByText(/Saved today|Open online to save/)).not.toBeInTheDocument();
  expect(waiting).not.toHaveAttribute("aria-disabled");

  act(() => goOffline());
  expect(savedRow).toHaveTextContent("Saved today 9:42");
  expect(savedRow).not.toHaveAttribute("aria-disabled");
  expect(savedRow).toHaveAttribute("href", "/trips/42");
  expect(waiting).toHaveTextContent("Open online to save");
  expect(waiting).not.toHaveTextContent("Saved");
  expect(waiting).toHaveAttribute("aria-disabled", "true");
  // The waiting row stays put; it would only open onto an empty planner.
  fireEvent.click(waiting);
  expect(screen.getByRole("heading", { name: "Trips" })).toBeVisible();
  expect(screen.queryByTestId("trip-planner")).not.toBeInTheDocument();
  expect(get).not.toHaveBeenCalledWith("/travel_plan/plans/43");

  act(() => goOnline());
  expect(screen.queryByText(/Saved today|Open online to save/)).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: /Tagaytay · Dec 26–27/ }),
  ).not.toHaveAttribute("aria-disabled");
});

it("offline, a trip whose places are not all on the phone opens as partly saved", async () => {
  savePlan(42, { savedAt: nineFortyTwo(), complete: false });
  open();
  const partly = await screen.findByRole("link", { name: /Weekend/ });
  act(() => goOffline());
  expect(partly).toHaveTextContent("Partly saved");
  expect(partly).not.toHaveAttribute("aria-disabled");
});

it("offline, Delete and the ways to start a trip stay reachable, dimmed, and say why", async () => {
  open();
  const remove$ = await screen.findByRole("button", { name: "Delete Weekend" });
  act(() => goOffline());
  for (const control of [
    remove$,
    screen.getByRole("link", { name: "New plan" }),
    screen.getByRole("link", { name: /Generate trip/ }),
  ]) {
    expect(control).toHaveAttribute("aria-disabled", "true");
    expect(control).toHaveAccessibleDescription("Needs a connection");
  }
  expect(screen.getByText("Needs a connection")).toBeVisible();
  fireEvent.click(remove$);
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "New plan" }));
  fireEvent.click(screen.getByRole("link", { name: /Generate trip/ }));
  expect(screen.getByRole("heading", { name: "Trips" })).toBeVisible();
  wait(20_000);
  expect(remove).not.toHaveBeenCalled();

  act(() => goOnline());
  expect(screen.queryByText("Needs a connection")).not.toBeInTheDocument();
  await confirmDelete("Weekend");
  expect(row(/Weekend/)).not.toBeInTheDocument();
});

it("puts away a Delete question that was open when the connection dropped", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Delete Weekend" }));
  expect(screen.getByRole("alertdialog")).toBeVisible();
  act(() => goOffline());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(row(/Weekend/)).toBeInTheDocument();
  wait(20_000);
  expect(remove).not.toHaveBeenCalled();
});

it("offline with no trips on the phone, says what is missing and how to get them", async () => {
  get.mockRejectedValue(new Error("Network Error"));
  open();
  expect(await screen.findByText("Couldn’t load travel plans.")).toBeVisible();
  act(() => goOffline());
  expect(
    screen.getByText(
      "Your trips aren’t saved on this phone yet. Connect once and they’ll be here next time.",
    ),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(banner()).toHaveTextContent(OFFLINE_MESSAGE);
});


// The server not answering is not the phone being offline (#15 review).
it("says it can't reach TravelEase, never that the phone is offline, and dims nothing", async () => {
  savePlan(42, { savedAt: nineFortyTwo(), complete: true });
  open();
  const savedRow = await screen.findByRole("link", { name: /Weekend/ });
  const other = screen.getByRole("link", { name: /Tagaytay · Dec 26–27/ });
  act(() => goUnreachable());
  expect(banner()).toHaveTextContent(UNREACHABLE_MESSAGE);
  expect(banner()).toHaveTextContent(
    "Can’t reach TravelEase right now. Showing saved trips.",
  );
  expect(banner()).not.toHaveTextContent(/offline/i);
  // The saved list stays, and a saved trip says how old its copy is.
  expect(savedRow).toHaveTextContent("Saved today 9:42");
  expect(other).not.toHaveTextContent(/Saved|Open online/);
  // Nothing is dimmed: a request may fail, and says so if it does.
  for (const control of [
    savedRow,
    other,
    screen.getByRole("button", { name: "Delete Weekend" }),
    screen.getByRole("link", { name: "New plan" }),
    screen.getByRole("link", { name: /Generate trip/ }),
  ])
    expect(control).not.toHaveAttribute("aria-disabled");
  expect(screen.queryByText("Needs a connection")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Delete Weekend" }));
  expect(screen.getByRole("alertdialog")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  // Reached again: it says so without claiming the phone was offline.
  act(() => goOnline());
  expect(banner()).toHaveTextContent(REACHED_MESSAGE);
  expect(banner()).not.toHaveTextContent(BACK_ONLINE_MESSAGE);
  wait(BACK_ONLINE_MS);
  wait(600);
  expect(banner()).toBeEmptyDOMElement();
});

it("with the server unreachable and no trips on the phone, says they couldn't be loaded", async () => {
  get.mockRejectedValue(new Error("Network Error"));
  goUnreachable();
  open();
  const failure = await screen.findByRole("alert");
  expect(failure).toHaveTextContent(
    "Couldn’t load your trips. Try again in a moment.",
  );
  expect(failure).not.toHaveTextContent(/saved on this phone|offline/i);
  const asked = listReads();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(listReads()).toBeGreaterThan(asked));
});

it("does nothing, and throws nothing, when the connection drops between the Delete question and the tap", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Delete Weekend" }));
  // navigator.onLine can flip without an event: the write is what finds out.
  loseConnectionQuietly();
  expect(() =>
    fireEvent.click(screen.getByRole("button", { name: "Delete trip" })),
  ).not.toThrow();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(row(/Weekend/)).toBeInTheDocument();
  expect(screen.queryByText(/Deleted/)).not.toBeInTheDocument();
  // The screen now says why: the banner, and Delete dimmed with its reason.
  expect(banner()).toHaveTextContent(OFFLINE_MESSAGE);
  expect(
    screen.getByRole("button", { name: "Delete Weekend" }),
  ).toHaveAccessibleDescription("Needs a connection");
  wait(20_000);
  expect(remove).not.toHaveBeenCalled();
});

it("the list view offline dims Add activity for whoever may edit, instead of hiding it", async () => {
  open("/trips/42/list");
  const add = (await screen.findAllByRole("link", { name: "Add activity" }))[0];
  expect(add).not.toHaveAttribute("aria-disabled");
  act(() => goOffline());
  expect(add).toHaveAttribute("aria-disabled", "true");
  expect(add).toHaveAccessibleDescription("Needs a connection");
  fireEvent.click(add);
  expect(screen.getByRole("heading", { name: "Weekend" })).toBeVisible();
  // The server not answering dims nothing.
  act(() => goUnreachable());
  expect(add).not.toHaveAttribute("aria-disabled");
  expect(screen.queryByText("Needs a connection")).not.toBeInTheDocument();
});
