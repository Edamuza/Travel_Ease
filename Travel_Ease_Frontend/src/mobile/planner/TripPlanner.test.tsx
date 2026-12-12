import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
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
// jsdom does not lay out Leaflet SVG layers. The app route tests mount the actual map.
vi.mock("./PlannerMap", () => ({ PlannerMap: () => null }));
const plan = {
  id: 42,
  name: "Ridge trip",
  start_date: "2032-04-03",
  end_date: "2032-04-04",
  status: "Draft",
  max_slots: 3,
};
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
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <Location />
        <Routes>
          <Route path="/trips/new" element={<NewTripFlow />} />
          <Route path="/trips/:id/plan" element={<TripPlanner />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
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
    travelerType: "not_stated",
  });
});
it("retains the cached itinerary read-only when the device goes offline", async () => {
  open();
  await screen.findByText("3.6 km · 6 min");
  fireEvent(window, new Event("offline"));
  expect(screen.getByText("Offline read-only")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Add a place" }),
  ).not.toBeInTheDocument();
  expect(order()).toEqual(["Lake Park", "Ridge Café"]);
  fireEvent.click(screen.getByText("Lake Park"));
  expect(
    screen.queryByRole("button", { name: "Remove" }),
  ).not.toBeInTheDocument();
  fireEvent(window, new Event("online"));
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