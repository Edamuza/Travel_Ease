import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { undoTripDeletion } from "../hooks/tripDeletion";
import {
  goOffline,
  goOnline,
  goUnreachable,
  loseConnectionQuietly,
  resetOffline,
  savePlan,
  usePrefetchPlanForOffline,
} from "../testing/offlineMock";
import { TripPlanner } from "./TripPlanner";
import { NewTripFlow } from "./NewTripFlow";
import type { PlannerActivity } from "./types";

const { post, get, remove, list, put } = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
  list: vi.fn(),
  put: vi.fn(),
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
// jsdom does not lay out Leaflet SVG layers. The app route tests mount the actual map.
vi.mock("./PlannerMap", () => ({ PlannerMap: () => null }));
// The demo Traveler is user 10 and, unless a test says otherwise, the owner.
const plan = {
  id: 42,
  name: "Ridge trip",
  user_id: 10,
  start_date: "2032-04-03",
  end_date: "2032-04-04",
  status: "Draft",
  max_slots: 3,
};
// What GET /travel_plan/42/user-role answers for someone else's trip.
let role: { isOwner: boolean; role: string | null };
const businesses = ["Lake Park", "Ridge Café", "Vista Inn"].map((name, i) => ({
  id: i + 1,
  name,
  media: { cover: `/photo${i}.jpg`, gallery: [] },
  categories: [],
  rating: 4.5,
  priceRange: { min: 100, max: 200 },
  hours: {},
  location: {
    lat: [14.1, 14.12, 14.14][i],
    lng: 120.95,
    address: "Ridge Road",
  },
}));
let activities: PlannerActivity[];
function Location() {
  const location = useLocation();
  return <output aria-label="Page">{location.pathname}</output>;
}
function open(path = "/trips/42/plan") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // MobileApp signs the demo Traveler in before any screen is shown.
  client.setQueryData(["mobile", "traveler"], { user_id: 10 });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Location />
        <Routes>
          <Route path="/trips" element={<h1>Trips</h1>} />
          <Route path="/trips/new" element={<NewTripFlow />} />
          <Route path="/trips/:id/plan" element={<TripPlanner />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  resetOffline();
  localStorage.clear();
  plan.name = "Ridge trip";
  plan.user_id = 10;
  role = { isOwner: false, role: null };
  // The server keeps what it is sent, as the real endpoints do, and refuses an
  // order that isn't exactly the day's stops.
  put.mockImplementation(
    (
      url: string,
      body: { name?: string; date?: string; activityIds?: number[] },
    ) => {
      if (url === "/travel_plan/edit_plan/42" && body.name) plan.name = body.name;
      const ids = url === "/travel_plan/plans/42/order" ? body.activityIds : null;
      if (ids) {
        const day = activities
          .filter((a) => a.target_date === body.date)
          .map((a) => a.activity_id);
        if (day.length !== ids.length || day.some((id) => !ids.includes(id)))
          return Promise.reject({ response: { status: 400 } });
        activities = activities.map((a) =>
          ids.includes(a.activity_id)
            ? { ...a, sort_order: ids.indexOf(a.activity_id) }
            : a,
        );
      }
      return { data: body };
    },
  );
  activities = [2, 1].map((id) => ({
    activity_id: id,
    business_id: id,
    name: businesses[id - 1].name,
    sort_order: id,
    target_date: plan.start_date,
    notes: id === 1 ? "morning" : "lunch",
  }));
  list.mockResolvedValue({ items: businesses, totalPages: 1 });
  get.mockImplementation((url: string, { params } = { params: undefined }) => {
    if (url === "/travel_plan/plans/42") return { data: plan };
    if (url === "/travel_plan/activities/42") return { data: activities };
    if (url === "/travel_plan/42/user-role") return { data: role };
    if (url === "/map/route")
      return {
        data: {
          route:
            params.olat < params.dlat
              ? { distance: 3600, duration: 360 }
              : { distance: 4100, duration: 480 },
        },
      };
    throw Error(url);
  });
  remove.mockImplementation((url: string) => {
    activities = activities.filter((a) => !url.endsWith(`/${a.activity_id}`));
    return { data: {} };
  });
  post.mockImplementation((url: string, body: PlannerActivity) => {
    if (url === "/travel_plan/create_plan") return { data: plan };
    if (url === "/travel_plan/generate") return { data: { plan, days: [] } };
    if (url !== "/travel_plan/create_activity") throw Error(url);
    const created = { ...body, activity_id: 8, sort_order: 8 };
    activities = [...activities, created];
    return { data: created };
  });
});
afterEach(() => {
  act(() => undoTripDeletion());
  vi.useRealTimers();
});
// Jump a debounce; everything else keeps running in real time.
function jumpableClock() {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ["setTimeout", "clearTimeout"],
  });
  return (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
}
const order = () =>
  within(screen.getByRole("list", { name: "Planned stops" }))
    .getAllByRole("listitem")
    .map(
      (row) =>
        within(row).getByText(/^(Lake Park|Ridge Café|Vista Inn)$/).textContent,
    );
it("renders the saved order, road connector, time and group total, then reroutes on reorder", async () => {
  open();
  await screen.findByText("3.6 km · 6 min");
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  expect(screen.getByText("3.6 km")).toBeVisible();
  expect(screen.getByText("6 min driving")).toBeVisible();
  expect(screen.getByText("₱600 est.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Move Ridge Café up" }));
  await screen.findByText("4.1 km · 8 min");
  expect(order()).toEqual(["Ridge Café", "Lake Park"]);
  expect(screen.getByText("8 min driving")).toBeVisible();
});
it("adds from a search preview using the chosen day and slot, not the default slot", async () => {
  open();
  fireEvent.click(await screen.findByRole("tab", { name: /Day 2/ }));
  fireEvent.click(screen.getByText("Add a place"));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "Vista" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
  fireEvent.click(await screen.findByText("Vista Inn"));
  fireEvent.click(screen.getByRole("button", { name: "Add to Day 2" }));
  await screen.findByText("Day 2 · 1 stop");
  expect(post).toHaveBeenCalledWith("/travel_plan/create_activity", {
    business_id: 3,
    travel_plan_id: 42,
    location: "Ridge Road",
    name: "Vista Inn",
    lat: 14.14,
    lng: 120.95,
    notes: "dinner",
    target_date: plan.end_date,
  });
  expect(order()).toEqual(["Vista Inn"]);
});
it("restores a removed stop at its original position with the same day and slot", async () => {
  open();
  fireEvent.click(await screen.findByText("Lake Park"));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  const undo = await screen.findByRole("button", { name: "Undo" });
  expect(order()).toEqual(["Ridge Café"]);
  expect(remove).toHaveBeenCalledWith("/travel_plan/delete_activity/1");
  fireEvent.click(undo);
  await screen.findByText("Lake Park");
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  expect(post).toHaveBeenCalledWith(
    "/travel_plan/create_activity",
    expect.objectContaining({
      business_id: 1,
      notes: "morning",
      target_date: plan.start_date,
    }),
  );
});
it("does not offer a duplicate restore when deletion fails", async () => {
  remove.mockRejectedValue(new Error("offline"));
  open();
  fireEvent.click(await screen.findByText("Lake Park"));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await screen.findByRole("alert");
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  expect(screen.queryByText("Undo")).not.toBeInTheDocument();
});
async function newTrip() {
  activities = [];
  open("/trips/new");
  fireEvent.change(screen.getByLabelText("Trip name"), {
    target: { value: plan.name },
  });
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: plan.start_date },
  });
  fireEvent.change(screen.getByLabelText("End date"), {
    target: { value: plan.end_date },
  });
  fireEvent.click(screen.getByRole("button", { name: "Increase party size" }));
}
it("creates the trip and opens day one search in the map planner", async () => {
  await newTrip();
  fireEvent.click(screen.getByRole("button", { name: "Create trip" }));
  await screen.findByRole("searchbox");
  expect(screen.getByLabelText("Page")).toHaveTextContent("/trips/42/plan");
  expect(post).toHaveBeenCalledWith("/travel_plan/create_plan", {
    title: plan.name,
    location: "Tagaytay City",
    start_date: plan.start_date,
    end_date: plan.end_date,
    max_slots: 3,
  });
});
it("Fill my days generates one draft with party size, interests and budget", async () => {
  await newTrip();
  fireEvent.change(screen.getByLabelText(/Daily budget/), {
    target: { value: 1500 },
  });
  fireEvent.click(screen.getByRole("button", { name: /nature/i }));
  fireEvent.click(screen.getByRole("button", { name: "Fill my days" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Page")).toHaveTextContent("/trips/42/plan"),
  );
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith("/travel_plan/generate", {
    destination: "Tagaytay City",
    startDate: plan.start_date,
    endDate: plan.end_date,
    interests: ["nature"],
    partySize: 3,
    budgetMax: 1500,
    budgetCurrency: "PHP",
    travelerType: "not_stated",
  });
});
// Focusable and announced as dimmed, with the reason, rather than disabled.
function expectNeedsConnection(control: HTMLElement) {
  expect(control).toHaveAttribute("aria-disabled", "true");
  expect(control).not.toBeDisabled();
  expect(control).toHaveAccessibleDescription("Needs a connection");
}
it("keeps the saved itinerary offline, with straight-line legs and edit controls that say they need a connection", async () => {
  savePlan(42, {
    savedAt: new Date().setHours(9, 42, 0, 0),
    complete: true,
  });
  open();
  await screen.findByText("3.6 km · 6 min");
  expect(screen.queryByText(/^Saved /)).not.toBeInTheDocument();
  act(() => goOffline());
  // Stops, slots and photos stay; road routes give way to the straight line.
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  expect(screen.getByText("Morning")).toBeVisible();
  const leg = screen.getByTestId("planner-leg-1-2");
  expect(leg).toHaveTextContent("≈ 2.2 km · 4 min");
  expect(within(leg).getByText("straight-line")).toBeVisible();
  expect(screen.getByTestId("day-totals")).toHaveTextContent(
    "≈ 2.2 km straight-line·4 min driving·₱600 est.",
  );
  expect(screen.queryByText("3.6 km · 6 min")).not.toBeInTheDocument();
  expect(screen.getByText("Saved today 9:42")).toBeVisible();

  const add = screen.getByRole("button", { name: "Add a place" });
  expectNeedsConnection(add);
  fireEvent.click(add);
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();

  const up = screen.getByRole("button", { name: "Move Ridge Café up" });
  for (const control of [
    up,
    screen.getByRole("button", { name: "Move Lake Park down" }),
    screen.getByRole("button", { name: "Drag to reorder Lake Park" }),
  ])
    expectNeedsConnection(control);
  fireEvent.click(up);
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  // Nor can a stop be swiped away.
  expect(screen.queryByLabelText("Remove Lake Park")).not.toBeInTheDocument();

  fireEvent.click(screen.getByText("Lake Park"));
  const preview = screen.getByRole("dialog", { name: "Lake Park" });
  const removeStop = within(preview).getByRole("button", { name: "Remove" });
  expectNeedsConnection(removeStop);
  expect(within(preview).getByText("Needs a connection")).toBeVisible();
  fireEvent.click(removeStop);
  expect(preview).toBeVisible();
  expect(
    within(preview).queryByRole("group", { name: "Change slot" }),
  ).not.toBeInTheDocument();
  fireEvent.click(within(preview).getByRole("button", { name: "Close preview" }));
  expect(remove).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();

  // Back online the roads return and everything can be edited again.
  act(() => goOnline());
  expect(await screen.findByText("3.6 km · 6 min")).toBeVisible();
  expect(screen.queryByText("straight-line")).not.toBeInTheDocument();
  expect(screen.queryByText("Needs a connection")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add a place" })).not.toHaveAttribute(
    "aria-disabled",
  );
  fireEvent.click(screen.getByRole("button", { name: "Move Ridge Café up" }));
  await waitFor(() => expect(order()).toEqual(["Ridge Café", "Lake Park"]));
});
it("closes search when the connection drops and keeps it closed", async () => {
  open("/trips/42/plan?search=1");
  expect(await screen.findByRole("searchbox")).toBeVisible();
  act(() => goOffline());
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  act(() => goOnline());
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add a place" })).toBeEnabled();
});
it("says so when a trip that was never opened online isn't on this phone", async () => {
  goOffline();
  open();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This trip isn’t saved on this phone. Open it online once to keep a copy.",
  );
  expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(screen.queryByTestId("trip-planner")).not.toBeInTheDocument();
});
it("asks for a copy of the opened trip to be kept for offline", async () => {
  open();
  await screen.findByText("3.6 km · 6 min");
  expect(usePrefetchPlanForOffline).toHaveBeenCalledWith(42);
});
it("keeps search and the chosen slot available after a failed Add", async () => {
  post.mockRejectedValueOnce(new Error("no zone"));
  open("/trips/42/plan?search=1&business=3");
  const add = await screen.findByRole("button", {
    name: "Add Vista Inn to Day 1",
  });
  expect(screen.getByRole("searchbox")).toHaveValue("Vista Inn");
  fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
  fireEvent.click(add);
  await screen.findByRole("alert");
  expect(add).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Dinner", pressed: true }),
  ).toBeVisible();
});
it("edits a planned slot without overwriting a traveler's notes", async () => {
  activities[0].notes = "lunch · request outdoor seats";
  put.mockImplementation((_url, body) => {
    activities = activities.map((a) =>
      a.activity_id === 2 ? { ...a, ...body } : a,
    );
    return { data: {} };
  });
  open();
  fireEvent.click(await screen.findByText("Ridge Café"));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Dinner" }),
  );
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith("/travel_plan/activity_edit/2", {
      notes: "dinner · request outdoor seats",
    }),
  );
  expect(
    await within(screen.getByRole("dialog")).findByRole("button", {
      name: "Dinner",
      pressed: true,
    }),
  ).toBeVisible();
});
it("locks to one axis, cancels safely and offers Undo after a full swipe", async ({ onTestFinished }) => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  onTestFinished(() => { vi.unstubAllGlobals(); });
  open();
  const name = await screen.findByText("Lake Park");
  const card = name.closest(".te-planner-stop");
  if (!card) throw new Error("Missing stop card");
  // jsdom has neither pointer capture nor layout. Supply the two inputs a
  // physical touch provides, but let the real gesture and mutation code run.
  Object.defineProperty(card, "offsetWidth", { value: 360 });
  function pointer(type: string, x: number, y = 0) {
    fireEvent(name, Object.assign(new MouseEvent(type, {
      bubbles: true, button: 0, clientX: x, clientY: y,
    }), { pointerId: 1, isPrimary: true }));
  }
  pointer("pointerdown", 340);
  pointer("pointermove", 338, -20);
  pointer("pointermove", 12, -22);
  pointer("pointerup", 12, -22);
  pointer("pointerdown", 340);
  pointer("pointermove", 12);
  pointer("pointercancel", 12);
  expect(remove).not.toHaveBeenCalled();
  pointer("pointerdown", 340);
  pointer("pointermove", 236);
  pointer("pointerup", 236);
  expect(await screen.findByRole("button", { name: "Remove Lake Park" })).toBeEnabled();
  expect(remove).not.toHaveBeenCalled();
  pointer("pointerdown", 280);
  pointer("pointermove", 42);
  pointer("pointerup", 42);
  const undo = await screen.findByRole("button", { name: "Undo" });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(order()).toEqual(["Ridge Café"]);
  fireEvent.click(undo);
  await screen.findByText("Lake Park");
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
});
it("shows estimated legs while a road route is unavailable", async () => {
  get.mockImplementation((url: string) => {
    if (url === "/map/route") return { data: { route: null } };
    return { data: url.endsWith("plans/42") ? plan : activities };
  });
  open();
  await screen.findByText("≈ 2.2 km · 4 min");
  expect(screen.getByText("≈ 2.2 km")).toBeVisible();
});
it("saves a reordered day once, with that day's stops in their new order", async () => {
  const wait = jumpableClock();
  activities = [
    ...activities,
    {
      activity_id: 3,
      business_id: 3,
      name: "Vista Inn",
      sort_order: 3,
      target_date: plan.start_date,
      notes: "dinner",
    },
    {
      activity_id: 4,
      business_id: 1,
      name: "Lake Park",
      sort_order: 0,
      target_date: plan.end_date,
      notes: "morning",
    },
  ];
  open();
  await screen.findByText("Vista Inn");
  const up = () =>
    fireEvent.click(screen.getByRole("button", { name: "Move Vista Inn up" }));
  up();
  await waitFor(() =>
    expect(order()).toEqual(["Lake Park", "Vista Inn", "Ridge Café"]),
  );
  wait(400);
  up();
  await waitFor(() =>
    expect(order()).toEqual(["Vista Inn", "Lake Park", "Ridge Café"]),
  );
  // The second nudge restarted the wait: nothing is sent mid-gesture.
  wait(400);
  expect(put).not.toHaveBeenCalled();
  wait(300);
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put).toHaveBeenCalledWith("/travel_plan/plans/42/order", {
    date: plan.start_date,
    activityIds: [3, 1, 2],
  });
  // The saved order survives the refetch that follows, and is not sent again.
  await waitFor(() =>
    expect(
      get.mock.calls.filter(([url]) => url === "/travel_plan/activities/42")
        .length,
    ).toBeGreaterThan(1),
  );
  wait(2_000);
  expect(order()).toEqual(["Vista Inn", "Lake Park", "Ridge Café"]);
  expect(put).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("te_planner_order_42")).toBeNull();
});
it("puts the stops back and says so quietly when the order can't be saved", async () => {
  const wait = jumpableClock();
  put.mockRejectedValue(new Error("offline"));
  open();
  await screen.findByText("3.6 km · 6 min");
  fireEvent.click(screen.getByRole("button", { name: "Move Ridge Café up" }));
  await waitFor(() => expect(order()).toEqual(["Ridge Café", "Lake Park"]));
  wait(700);
  expect(
    await screen.findByText(/Couldn’t save the new order/),
  ).toBeVisible();
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  expect(put).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByText(/Couldn’t save the new order/)).not.toBeInTheDocument();
});
it("forgets an order an earlier build kept on the device", async () => {
  localStorage.setItem("te_planner_order_42", JSON.stringify({ [plan.start_date]: [2, 1] }));
  open();
  await screen.findByText("3.6 km · 6 min");
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  expect(localStorage.getItem("te_planner_order_42")).toBeNull();
});
async function openMenu(item: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Trip options" }));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
}
it("renames the trip from the menu and shows the new name", async () => {
  open();
  await openMenu("Rename");
  expect(screen.getByRole("dialog", { name: "Rename trip" })).toBeVisible();
  const field = screen.getByRole("textbox", { name: "Trip name" });
  expect(field).toHaveValue("Ridge trip");
  expect(field).toHaveFocus();
  fireEvent.change(field, { target: { value: "  Ridge weekend  " } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(
    await screen.findByRole("heading", { name: "Ridge weekend" }),
  ).toBeVisible();
  expect(put).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledWith("/travel_plan/edit_plan/42", {
    name: "Ridge weekend",
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  // Focus returns once React has finished taking the sheet away.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Trip options" })).toHaveFocus(),
  );
  // The planner reads the trip again, and the new name holds.
  await waitFor(() =>
    expect(
      get.mock.calls.filter(([url]) => url === "/travel_plan/plans/42").length,
    ).toBeGreaterThan(1),
  );
  expect(screen.getByRole("heading", { name: "Ridge weekend" })).toBeVisible();
});
it("asks for a name of 1 to 200 characters before saving, and skips an unchanged one", async () => {
  open();
  await openMenu("Rename");
  const field = screen.getByRole("textbox", { name: "Trip name" });
  const save = screen.getByRole("button", { name: "Save" });
  fireEvent.change(field, { target: { value: "   " } });
  fireEvent.click(save);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter a name for this trip.",
  );
  expect(field).toBeInvalid();
  expect(field).toHaveAccessibleDescription(/Enter a name for this trip\./);
  fireEvent.change(field, { target: { value: "x".repeat(201) } });
  expect(screen.getByText("201 of 200")).toBeVisible();
  fireEvent.click(save);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Shorten the name to 200 characters or fewer.",
  );
  fireEvent.change(field, { target: { value: "x".repeat(200) } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(put).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "Ridge trip" } });
  fireEvent.click(save);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(put).not.toHaveBeenCalled();
});
it("keeps the typed name when the rename fails", async () => {
  put.mockRejectedValue(new Error("offline"));
  open();
  await openMenu("Rename");
  const field = screen.getByRole("textbox", { name: "Trip name" });
  fireEvent.change(field, { target: { value: "Ridge weekend" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn’t rename this trip.",
  );
  expect(field).toHaveValue("Ridge weekend");
  expect(screen.getByRole("heading", { name: "Ridge trip" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
it("deletes the trip from the menu after confirming, then returns to Trips", async () => {
  open();
  await openMenu("Delete trip");
  expect(
    screen.getByRole("alertdialog", { name: "Delete “Ridge trip”?" }),
  ).toHaveTextContent("This removes all its stops.");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Page")).toHaveTextContent("/trips/42/plan");
  await openMenu("Delete trip");
  fireEvent.click(screen.getByRole("button", { name: "Delete trip" }));
  expect(await screen.findByRole("heading", { name: "Trips" })).toBeVisible();
  expect(screen.getByLabelText("Page")).toHaveTextContent(/^\/trips$/);
  // Trips owns the Undo window, so nothing has been sent yet.
  expect(remove).not.toHaveBeenCalled();
});
it("closes the menu on Escape and opens budget and party size from it", async () => {
  open();
  const more = await screen.findByRole("button", { name: "Trip options" });
  fireEvent.click(more);
  expect(more).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowUp" });
  expect(screen.getByRole("menuitem", { name: "Delete trip" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(more).toHaveFocus();
  await openMenu("Budget and party size");
  expect(screen.getByLabelText("Party size")).toHaveValue(3);
  expect(screen.getByText("Budget and party size are saved on this device.")).toBeVisible();
});
// Three stops on day one, in the order Lake Park, Ridge Café, Vista Inn.
function threeStops() {
  activities = [
    ...activities,
    {
      activity_id: 3,
      business_id: 3,
      name: "Vista Inn",
      sort_order: 3,
      target_date: plan.start_date,
      notes: "dinner",
    },
  ];
}
const vistaUp = () =>
  fireEvent.click(screen.getByRole("button", { name: "Move Vista Inn up" }));
const orderSaves = () =>
  put.mock.calls
    .filter(([url]) => url === "/travel_plan/plans/42/order")
    .map(([, body]) => body.activityIds);
const stopReads = () =>
  get.mock.calls.filter(([url]) => url === "/travel_plan/activities/42").length;

it.each([
  { as: "Viewer", reorder: false, rename: false },
  { as: "Editor", reorder: true, rename: false },
  { as: "Admin", reorder: true, rename: true },
])(
  "offers a participant only what a $as may do",
  async ({ as, reorder, rename }) => {
    plan.user_id = 77;
    role = { isOwner: false, role: as };
    open();
    await screen.findByText("3.6 km · 6 min");
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith("/travel_plan/42/user-role"),
    );
    await act(async () => {});
    const controls = [
      screen.queryByRole("button", { name: "Move Ridge Café up" }),
      screen.queryByRole("button", { name: "Move Lake Park down" }),
      screen.queryByRole("button", { name: "Drag to reorder Lake Park" }),
    ];
    if (reorder) {
      for (const control of controls) expect(control).toBeInTheDocument();
      fireEvent.click(controls[0]!);
      await waitFor(() => expect(orderSaves()).toEqual([[2, 1]]), {
        timeout: 2_000,
      });
    } else {
      for (const control of controls) expect(control).not.toBeInTheDocument();
    }
    // Adding and removing stops goes with reordering them.
    expect(!!screen.queryByRole("button", { name: "Add a place" })).toBe(reorder);
    // The swipe's own Remove is hidden from VoiceOver until a stop is pulled.
    expect(!!screen.queryByLabelText("Remove Lake Park")).toBe(reorder);
    fireEvent.click(screen.getByText("Lake Park"));
    const preview = screen.getByRole("dialog", { name: "Lake Park" });
    expect(!!within(preview).queryByRole("button", { name: "Remove" })).toBe(
      reorder,
    );
    expect(
      !!within(preview).queryByRole("group", { name: "Change slot" }),
    ).toBe(reorder);
    fireEvent.click(within(preview).getByRole("button", { name: "Close preview" }));
    fireEvent.click(screen.getByRole("button", { name: "Trip options" }));
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(
      rename ? ["Rename", "Budget and party size"] : ["Budget and party size"],
    );
    expect(screen.getByRole("menu").querySelector("hr")).toBeNull();
  },
);
it("gives a Viewer nothing to edit: no search, and no dimmed controls offline", async () => {
  plan.user_id = 77;
  role = { isOwner: false, role: "Viewer" };
  open("/trips/42/plan?search=1");
  await screen.findByText("3.6 km · 6 min");
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith("/travel_plan/42/user-role"),
  );
  await act(async () => {});
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  act(() => goOffline());
  // Reading still works; nothing is promised for when the connection is back.
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  expect(screen.getByTestId("day-totals")).toHaveTextContent("straight-line");
  expect(
    screen.queryByRole("button", { name: "Add a place" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^(Move|Drag to reorder) / }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Needs a connection")).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});
it("offers the owner Rename, Delete and reordering without asking for a role", async () => {
  open();
  await screen.findByText("3.6 km · 6 min");
  expect(
    screen.getByRole("button", { name: "Move Ridge Café up" }),
  ).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Trip options" }));
  expect(
    screen.getAllByRole("menuitem").map((item) => item.textContent),
  ).toEqual(["Rename", "Budget and party size", "Delete trip"]);
  expect(get).not.toHaveBeenCalledWith("/travel_plan/42/user-role");
});
it("keeps Rename and Delete reachable offline, dimmed, saying why", async ({
  onTestFinished,
}) => {
  // Whatever happens here, the next test starts online.
  onTestFinished(() => {
    fireEvent(window, new Event("online"));
  });
  open();
  await screen.findByText("3.6 km · 6 min");
  fireEvent(window, new Event("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Trip options" }));
  const rename = screen.getByRole("menuitem", { name: "Rename" });
  const remove = screen.getByRole("menuitem", { name: "Delete trip" });
  for (const item of [rename, remove]) {
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).not.toBeDisabled();
    expect(item).toHaveAccessibleDescription(
      "Rename and Delete need a connection.",
    );
  }
  expect(
    screen.getByRole("menuitem", { name: "Budget and party size" }),
  ).not.toHaveAttribute("aria-disabled");
  // Focus lands on it and the arrow keys stop there, but it does nothing.
  expect(rename).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("menu"), { key: "End" });
  expect(remove).toHaveFocus();
  fireEvent.click(rename);
  fireEvent.click(remove);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.getByRole("menu")).toBeVisible();
  fireEvent(window, new Event("online"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
  expect(screen.getByRole("dialog", { name: "Rename trip" })).toBeVisible();
});
it("saves a nudge made while the last order is still being saved", async () => {
  const wait = jumpableClock();
  threeStops();
  let land = () => {};
  put.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = () => resolve({ data: {} });
      }),
  );
  open();
  await screen.findByText("Vista Inn");
  vistaUp();
  wait(700);
  await waitFor(() => expect(orderSaves()).toEqual([[1, 3, 2]]));
  // The first save is on its way. The second nudge waits for it to land.
  vistaUp();
  await waitFor(() =>
    expect(order()).toEqual(["Vista Inn", "Lake Park", "Ridge Café"]),
  );
  wait(700);
  expect(orderSaves()).toEqual([[1, 3, 2]]);
  const reads = stopReads();
  await act(async () => land());
  await waitFor(() =>
    expect(orderSaves()).toEqual([
      [1, 3, 2],
      [3, 1, 2],
    ]),
  );
  // The refetch that follows shows what the server kept: the newer order.
  await waitFor(() => expect(stopReads()).toBeGreaterThan(reads));
  wait(2_000);
  expect(order()).toEqual(["Vista Inn", "Lake Park", "Ridge Café"]);
  expect(orderSaves()).toHaveLength(2);
  expect(screen.queryByText(/Couldn’t save the new order/)).not.toBeInTheDocument();
});
it("saves the order when the Traveler leaves before the wait is over", async () => {
  const wait = jumpableClock();
  open();
  await screen.findByText("3.6 km · 6 min");
  fireEvent.click(screen.getByRole("button", { name: "Move Ridge Café up" }));
  expect(put).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  // No time has passed: leaving sent it, not the 600 ms timer.
  expect(orderSaves()).toEqual([[2, 1]]);
  expect(await screen.findByRole("heading", { name: "Trips" })).toBeVisible();
  wait(2_000);
  expect(orderSaves()).toHaveLength(1);
  expect(activities.map((a) => [a.activity_id, a.sort_order])).toEqual([
    [2, 0],
    [1, 1],
  ]);
});
it("keeps the Traveler's order when the day's stops changed elsewhere", async () => {
  const wait = jumpableClock();
  threeStops();
  open();
  await screen.findByText("Vista Inn");
  vistaUp();
  vistaUp();
  await waitFor(() =>
    expect(order()).toEqual(["Vista Inn", "Lake Park", "Ridge Café"]),
  );
  // Meanwhile another device removes Ridge Café.
  activities = activities.filter((a) => a.activity_id !== 2);
  const reads = stopReads();
  wait(700);
  // Refused, read again, and sent once more without the stop that is gone.
  await waitFor(() =>
    expect(orderSaves()).toEqual([
      [3, 1, 2],
      [3, 1],
    ]),
  );
  expect(stopReads()).toBeGreaterThan(reads);
  await waitFor(() => expect(order()).toEqual(["Vista Inn", "Lake Park"]));
  wait(2_000);
  expect(order()).toEqual(["Vista Inn", "Lake Park"]);
  expect(orderSaves()).toHaveLength(2);
  expect(activities.map((a) => [a.activity_id, a.sort_order])).toEqual([
    [1, 1],
    [3, 0],
  ]);
  expect(screen.queryByText(/Couldn’t save the new order/)).not.toBeInTheDocument();
});
it("puts the stops back when the order is refused a second time", async () => {
  const wait = jumpableClock();
  put.mockRejectedValue({ response: { status: 400 } });
  open();
  await screen.findByText("3.6 km · 6 min");
  fireEvent.click(screen.getByRole("button", { name: "Move Ridge Café up" }));
  await waitFor(() => expect(order()).toEqual(["Ridge Café", "Lake Park"]));
  wait(700);
  expect(
    await screen.findByText(/Couldn’t save the new order/),
  ).toBeVisible();
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  // One retry, no more.
  wait(2_000);
  expect(orderSaves()).toEqual([
    [2, 1],
    [2, 1],
  ]);
});

// The server not answering is not the phone being offline (#15 review).
it("keeps every control working when it is the server that can't be reached", async () => {
  savePlan(42, {
    savedAt: new Date().setHours(9, 42, 0, 0),
    complete: true,
  });
  open();
  await screen.findByText("3.6 km · 6 min");
  act(() => goUnreachable());
  // The saved trip stays, says when it was saved, and nothing is dimmed.
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  expect(screen.getByText("Saved today 9:42")).toBeVisible();
  expect(screen.queryByText("Needs a connection")).not.toBeInTheDocument();
  expect(screen.queryByText("straight-line")).not.toBeInTheDocument();
  for (const control of [
    screen.getByRole("button", { name: "Add a place" }),
    screen.getByRole("button", { name: "Move Ridge Café up" }),
    screen.getByRole("button", { name: "Drag to reorder Lake Park" }),
  ]) {
    expect(control).toBeEnabled();
    expect(control).not.toHaveAttribute("aria-disabled");
  }
  fireEvent.click(screen.getByRole("button", { name: "Trip options" }));
  for (const item of ["Rename", "Delete trip"])
    expect(screen.getByRole("menuitem", { name: item })).not.toHaveAttribute(
      "aria-disabled",
    );
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  // A request is still sent; if it fails it says so in the ordinary way.
  fireEvent.click(screen.getByRole("button", { name: "Add a place" }));
  expect(screen.getByRole("searchbox")).toBeVisible();
});
it("says a trip couldn't be loaded, not that it isn't saved, when the server can't be reached", async () => {
  get.mockRejectedValue(new Error("Network Error"));
  goUnreachable();
  open();
  const failure = await screen.findByRole("alert");
  expect(failure).toHaveTextContent(
    "Couldn’t load this trip. Try again in a moment.",
  );
  expect(failure).not.toHaveTextContent(/saved on this phone|offline/i);
  // Try again really asks again.
  const asked = get.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(asked));
});
it("puts the Delete and Rename sheets away when the phone goes offline", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  open();
  await screen.findByText("3.6 km · 6 min");
  await openMenu("Delete trip");
  expect(screen.getByRole("alertdialog")).toBeVisible();
  act(() => goOffline());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  act(() => goOnline());
  // It does not come back by itself with the connection.
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

  await openMenu("Rename");
  expect(screen.getByRole("dialog", { name: "Rename trip" })).toBeVisible();
  act(() => goOffline());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Page")).toHaveTextContent(
    "/trips/42/plan",
  );
  expect(remove).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
  expect(errors).not.toHaveBeenCalled();
});
it("says Delete needs a connection when it drops between the question and the tap", async () => {
  open();
  await screen.findByText("3.6 km · 6 min");
  await openMenu("Delete trip");
  // navigator.onLine can flip without an event: the write is what finds out.
  loseConnectionQuietly();
  expect(() =>
    fireEvent.click(screen.getByRole("button", { name: "Delete trip" })),
  ).not.toThrow();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Deleting a trip needs a connection.",
  );
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  // The trip is still open and nothing was sent or hidden.
  expect(screen.getByLabelText("Page")).toHaveTextContent(
    "/trips/42/plan",
  );
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  expect(remove).not.toHaveBeenCalled();
});
it("says Rename needs a connection when it drops just before Save", async () => {
  open();
  await screen.findByText("3.6 km · 6 min");
  await openMenu("Rename");
  fireEvent.change(screen.getByLabelText("Trip name"), {
    target: { value: "Lake trip" },
  });
  loseConnectionQuietly();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  // The write refuses and every screen hears of it, which closes the sheet.
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(put).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
    "Ridge trip",
  );
});
it("keeps Undo reachable offline, dimmed, saying it needs a connection", async () => {
  open();
  fireEvent.click(await screen.findByText("Lake Park"));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  const undo = await screen.findByRole("button", { name: "Undo" });
  expect(undo).toBeEnabled();
  expect(undo).not.toHaveAttribute("aria-disabled");
  act(() => goOffline());
  expectNeedsConnection(undo);
  // The reason is on the toast itself, where the eye already is.
  expect(
    within(undo.closest(".te-planner-toast")!).getByText("Needs a connection"),
  ).toBeVisible();
  fireEvent.click(undo);
  expect(post).not.toHaveBeenCalled();
  expect(order()).toEqual(["Ridge Café"]);
  // Back online it restores the stop.
  act(() => goOnline());
  expect(undo).not.toHaveAttribute("aria-disabled");
  fireEvent.click(undo);
  await screen.findByText("Lake Park");
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
});
it.each([
  { as: "Editor", rename: false },
  { as: "Admin", rename: true },
])(
  "offline, dims what a saved $as may do instead of hiding it",
  async ({ as, rename }) => {
    plan.user_id = 77;
    role = { isOwner: false, role: as };
    open();
    await screen.findByText("3.6 km · 6 min");
    // The role is asked for once, online, and kept with the trip.
    await screen.findByRole("button", { name: "Add a place" });
    const asked = get.mock.calls.filter(
      ([url]) => url === "/travel_plan/42/user-role",
    ).length;
    act(() => goOffline());
    for (const control of [
      screen.getByRole("button", { name: "Add a place" }),
      screen.getByRole("button", { name: "Move Ridge Café up" }),
      screen.getByRole("button", { name: "Move Lake Park down" }),
      screen.getByRole("button", { name: "Drag to reorder Lake Park" }),
    ])
      expectNeedsConnection(control);
    fireEvent.click(screen.getByText("Lake Park"));
    const preview = screen.getByRole("dialog", { name: "Lake Park" });
    expectNeedsConnection(
      within(preview).getByRole("button", { name: "Remove" }),
    );
    fireEvent.click(within(preview).getByRole("button", { name: "Close preview" }));
    fireEvent.click(screen.getByRole("button", { name: "Trip options" }));
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(
      rename ? ["Rename", "Budget and party size"] : ["Budget and party size"],
    );
    if (rename) {
      const item = screen.getByRole("menuitem", { name: "Rename" });
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).toHaveAccessibleDescription("Rename needs a connection.");
    }
    // Nothing was asked of the server while offline.
    expect(
      get.mock.calls.filter(([url]) => url === "/travel_plan/42/user-role")
        .length,
    ).toBe(asked);
    expect(put).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  },
);
