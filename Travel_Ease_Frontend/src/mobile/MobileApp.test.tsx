import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import MobileApp from "./MobileApp";
import { hoursNow } from "./domain";

const { post, get, put, remove, list, detail } = vi.hoisted(() => ({
  put: vi.fn(),
  post: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
}));
vi.mock("../services/api", () => ({
  default: { post, get, put, delete: remove },
  businessApi: { getBusinesses: list, getBusiness: detail },
}));
const traveler = {
  user_id: 10,
  first_name: "Demo",
  last_name: "Traveler",
  email: "demo@example.org",
};
const business = {
  id: 8,
  name: "Ridge Café",
  categories: [{ id: 2, name: "Cafés" }],
  media: { cover: null, gallery: [] },
  rating: 4.8,
  priceRange: { min: 150, max: 300 },
  hours: {},
  location: { lat: 14.1, lng: 120.95, address: "Tagaytay City" },
};
const dates = { start_date: "2032-04-03", end_date: "2032-04-04" };
// The demo Traveler owns the plans they create.
const plan = { id: 42, name: "Weekend", ...dates, status: "Draft", user_id: 10 };
function open(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <MobileApp />
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  post.mockResolvedValueOnce({
    data: { token: "test-session", user: traveler },
  });
  list.mockResolvedValue({ items: [business], totalPages: 1 });
  detail.mockResolvedValue(business);
});
it("starts one demo session before browsing, searches all pages and filters businesses", async () => {
  list.mockImplementation(({ page }) => {
    expect(localStorage.getItem("token")).toBe("test-session");
    return Promise.resolve({
      totalPages: 2,
      items:
        page === 1
          ? [business]
          : [
              {
                ...business,
                id: 9,
                name: "Lake Hotel",
                categories: [{ id: 4, name: "Hotels" }],
              },
            ],
    });
  });
  open("/");
  await screen.findByText("Lake Hotel");
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith("/user/demo_login");
  expect(screen.getByText("Ridge Café")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Stay" }));
  expect(screen.queryByText("Ridge Café")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "ridge" },
  });
  expect(screen.queryByText("Lake Hotel")).not.toBeInTheDocument();
  expect(screen.getByText("₱150 – ₱300")).toBeInTheDocument();
});
const exchange = {
  base: "PHP",
  updatedAt: "2026-12-13T00:00:00Z",
  stale: false,
  rates: { PHP: 1, USD: 0.02 },
};

it("saves Currency in You and converts prices in Explore and Detail", async () => {
  get.mockResolvedValue({ data: exchange });
  put.mockResolvedValue({ data: { display_currency: "USD" } });
  open("/you");
  const picker = await screen.findByRole("combobox", { name: "Currency" });
  expect(picker).toHaveValue("PHP");
  expect(screen.getAllByRole("option")).toHaveLength(10);
  expect(screen.getByRole("option", { name: /US dollar/ })).toHaveValue("USD");
  fireEvent.change(picker, { target: { value: "USD" } });
  await waitFor(() => expect(put).toHaveBeenCalledWith("/user/currency", { currency: "USD" }));
  await waitFor(() => expect(picker).toHaveValue("USD"));
  fireEvent.click(screen.getByRole("link", { name: "Explore" }));
  expect(await screen.findByText("≈ $3.00 – $6.00")).toBeVisible();
  fireEvent.click(screen.getByText(business.name));
  await screen.findByRole("heading", { name: business.name });
  expect(screen.getByText("≈ $3.00 – $6.00")).toBeVisible();
  expect(get).toHaveBeenCalledWith("/currency/rates");
});

it("rolls back an optimistic Currency change if the save fails", async () => {
  let fail!: () => void;
  put.mockReturnValue(new Promise((_, reject) => { fail = () => reject(new Error("Failed")); }));
  get.mockResolvedValue({ data: exchange });
  open("/you");
  const picker = await screen.findByRole("combobox", { name: "Currency" });
  fireEvent.change(picker, { target: { value: "USD" } });
  await waitFor(() => expect(picker).toHaveValue("USD"));
  fail();
  expect(await screen.findByRole("alert")).toHaveTextContent(/currency/i);
  expect(picker).toHaveValue("PHP");
});

it("keeps Currency readable but blocks edits offline", async () => {
  open("/you");
  const picker = await screen.findByRole("combobox", { name: "Currency" });
  fireEvent(window, new Event("offline"));
  try {
    expect(picker).toHaveAttribute("aria-disabled", "true");
    expect(picker).toHaveAccessibleDescription("Needs a connection");
    fireEvent.change(picker, { target: { value: "USD" } });
    expect(picker).toHaveValue("PHP");
    expect(put).not.toHaveBeenCalled();
  } finally {
    fireEvent(window, new Event("online"));
  }
});

it.each([["/generate", "Generate trip"], ["/trips/new", "Fill my days"]])(
  "%s sends the Traveler’s budget without converting it and explains a 503",
  async (path, button) => {
    const message = "Can't convert your budget right now. Try PHP or try again later.";
    post.mockReset().mockResolvedValueOnce({
      data: { token: "test-session", user: { ...traveler, display_currency: "USD" } },
    }).mockRejectedValueOnce({
      isAxiosError: true, response: { status: 503, data: { error: message } },
    });
    get.mockRejectedValue({ response: { status: 503 } });
    open(path);
    fireEvent.change(await screen.findByLabelText(/Daily budget \(USD\)/), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: button }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(post).toHaveBeenCalledWith("/travel_plan/generate", expect.objectContaining({
      budgetMax: 45, budgetCurrency: "USD",
    }));
  },
);

it("compares the group budget in pesos and shows the overage in USD", async () => {
  post.mockReset().mockResolvedValueOnce({
    data: { token: "test-session", user: { ...traveler, display_currency: "USD" } },
  }).mockResolvedValueOnce({ data: { plan, days: [] } });
  get.mockImplementation((url: string) => {
    if (url === "/currency/rates") return { data: exchange };
    if (url === "/travel_plan/plans/42") return { data: plan };
    if (url === "/travel_plan/activities/42") return { data: [{
      activity_id: 5, business_id: business.id, target_date: dates.start_date,
      sort_order: 0, notes: "breakfast",
    }] };
    throw new Error(url);
  });
  open("/trips/new");
  fireEvent.change(await screen.findByLabelText(/Daily budget \(USD\)/), {
    target: { value: "2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Fill my days" }));
  expect(await screen.findByText("≈ $6.00 est.")).toBeVisible();
  expect(screen.getByText("Over daily budget by ≈ $2.00")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Trip options" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Budget and party size" }));
  const group = screen.getByLabelText(/Daily budget \(USD, total for group\)/);
  expect(group).toHaveValue(4);
  fireEvent.change(group, { target: { value: "6" } });
  expect(screen.queryByText(/Over daily budget/)).not.toBeInTheDocument();
});

it("keeps data gated until a failed demo session is retried", async () => {
  post
    .mockReset()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({ data: { token: "test-session", user: traveler } });
  open("/");
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(list).not.toHaveBeenCalled();
  fireEvent.click(retry);
  await screen.findByText("Ridge Café");
});
it("submits a Trip Request, renders daily Slots and opens the saved Draft", async () => {
  post.mockResolvedValueOnce({
    data: {
      plan,
      days: [dates.start_date, dates.end_date].map((date, index) => ({
        date,
        slots: [
          {
            activityId: index + 1,
            slot: "breakfast",
            business: { ...business, category: "Cafés", cover: null },
          },
        ],
      })),
    },
  });
  get.mockImplementation((url: string) =>
    Promise.resolve({ data: url.endsWith("plans/42") ? plan : [] }),
  );
  open("/generate");
  fireEvent.change(await screen.findByLabelText("Start date"), {
    target: { value: dates.start_date },
  });
  fireEvent.change(screen.getByLabelText("End date"), {
    target: { value: dates.end_date },
  });
  fireEvent.change(screen.getByLabelText(/Daily budget/), {
    target: { value: "3500" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add traveler" }));
  fireEvent.click(screen.getByRole("button", { name: /nature/i }));
  fireEvent.change(screen.getByLabelText("Traveler type"), {
    target: { value: "local" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Generate trip" }));
  expect(await screen.findByText("Day 1")).toBeInTheDocument();
  expect(screen.getByText("Day 2")).toBeInTheDocument();
  expect(screen.getAllByText(/breakfast/i)).toHaveLength(2);
  expect(post).toHaveBeenLastCalledWith("/travel_plan/generate", {
    destination: "Tagaytay City",
    startDate: dates.start_date,
    endDate: dates.end_date,
    partySize: 3,
    budgetMax: 3500,
    budgetCurrency: "PHP",
    interests: ["nature"],
    travelerType: "local",
  });
  fireEvent.click(screen.getByRole("link", { name: "Open in Trips" }));
  await screen.findByText("No stops planned for Day 1 yet.");
  expect(screen.getByRole("tab", { name: /Day 2/ })).toBeVisible();
  expect(get).toHaveBeenCalledWith("/travel_plan/plans/42");
});
it("keeps the request editable when not enough businesses qualify", async () => {
  post.mockRejectedValueOnce({
    isAxiosError: true,
    response: { status: 422, data: { code: "NOT_ENOUGH_PLACES" } },
  });
  open("/generate");
  fireEvent.click(await screen.findByRole("button", { name: "Generate trip" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Not enough businesses",
  );
  expect(screen.getByRole("link", { name: /manually/ })).toHaveAttribute(
    "href",
    "/trips/new",
  );
  expect(screen.getByLabelText("Start date")).toBeEnabled();
});
it("creates a plan, adds a Business on day two and removes it from the preview", async () => {
  const activity = {
    activity_id: 5,
    business_id: 8,
    target_date: dates.end_date,
    business: { name: business.name },
    sort_order: 0,
  };
  post
    .mockResolvedValueOnce({ data: plan })
    .mockResolvedValueOnce({ data: activity });
  get.mockImplementation((url: string) => {
    if (url === "/travel_plan/plans")
      return { data: { data: [plan], pagination: { hasNext: false } } };
    if (url === "/travel_plan/plans/42") return { data: plan };
    if (url === "/travel_plan/activities/42")
      return {
        data:
          post.mock.calls.length === 3 && !remove.mock.calls.length
            ? [activity]
            : [],
      };
    throw Error(url);
  });
  remove.mockResolvedValue({ data: {} });
  open("/trips/new");
  fireEvent.change(await screen.findByLabelText("Trip name"), {
    target: { value: plan.name },
  });
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: dates.start_date },
  });
  fireEvent.change(screen.getByLabelText("End date"), {
    target: { value: dates.end_date },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create trip" }));
  fireEvent.click(await screen.findByRole("tab", { name: /Day 2/ }));
  expect(post).toHaveBeenLastCalledWith("/travel_plan/create_plan", {
    ...dates,
    title: plan.name,
    location: "Tagaytay City",
    max_slots: 2,
  });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ridge" } });
  fireEvent.click(screen.getByRole("button", { name: "Lunch" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add Ridge Café to Day 2" }));
  await screen.findByRole("heading", { name: /Day 2 · 1 stop/ });
  fireEvent.click(screen.getByText(business.name));
  expect(screen.getByRole("dialog", { name: business.name })).toBeVisible();
  expect(post).toHaveBeenLastCalledWith("/travel_plan/create_activity", {
    travel_plan_id: 42,
    business_id: 8,
    target_date: dates.end_date,
    name: business.name,
    location: business.location.address,
    lat: business.location.lat,
    lng: business.location.lng,
    notes: "lunch",
  });
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() =>
    expect(screen.queryByText(business.name)).not.toBeInTheDocument(),
  );
  expect(remove).toHaveBeenCalledWith("/travel_plan/delete_activity/5");
});
it("opens a map pin, previews the Business and reaches Add to trip from its detail", async () => {
  open("/map");
  fireEvent.click(await screen.findByTitle(business.name));
  fireEvent.click(await screen.findByText(business.name));
  expect(
    await screen.findByRole("heading", { name: business.name }),
  ).toBeInTheDocument();
  expect(screen.getByText("Hours unavailable")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Add to trip" })).toHaveAttribute(
    "href",
    "/businesses/8/add",
  );
  expect(screen.getByRole("link", { name: /on map/ })).toHaveAttribute(
    "href",
    "/map?business=8",
  );
});
it("removes a failed cover image without losing the Business link", async () => {
  list.mockResolvedValue({
    items: [{ ...business, media: { cover: "/unavailable.jpg", gallery: [] } }],
    totalPages: 1,
  });
  open("/");
  const link = await screen.findByRole("link", { name: /Ridge Café/ });
  const cover = link.querySelector("img");
  if (!cover) throw new Error("Expected the original cover");
  fireEvent.error(cover);
  expect(link.querySelector("img")).toBeNull();
  expect(link).toHaveAttribute("href", "/businesses/8");
});
it("uses Manila time including overnight openings and the closing boundary", () => {
  const hours = {
    friday: { open: "19:00", close: "02:00" },
    saturday: { open: null, close: null },
  };
  expect(hoursNow(hours, new Date("2026-12-11T17:59Z")).label).toBe("Open now");
  expect(hoursNow(hours, new Date("2026-12-11T18:00Z")).label).toBe(
    "Closed now",
  );
});
it("retains the Explore filter, search and scroll across tabs", async () => {
  open("/");
  fireEvent.click(await screen.findByRole("button", { name: "Eat & drink" }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ridge" } });
  screen.getByRole("main").scrollTop = 300;
  fireEvent.click(screen.getByRole("link", {name:"You"}));
  await screen.findByRole("heading",{name:"You"});
  fireEvent.click(screen.getByRole("link", {name:"Explore"}));
  expect(await screen.findByRole("searchbox")).toHaveValue("ridge");
  expect(screen.getByRole("button", {name:"Eat & drink"})).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("main").scrollTop).toBe(300);
});
it("does not silently choose another Traveler's draft",async()=>{
  get.mockResolvedValue({data:{data:[plan]}});
  open("/businesses/8/add");
  expect(await screen.findByRole("combobox")).toHaveValue("");
  expect(screen.getByRole("button",{name:"Add activity"})).toBeDisabled();
});
it("shows only populated segments, with calendar titles for generated trips",async()=>{
  get.mockImplementation((url:string)=>({data:{data:url.endsWith('/plans')?[{...plan,name:'Tagaytay City · 2032-04-03'}]:[]}}));
  open('/trips');
  await screen.findByText('Tagaytay · Apr 3–4');
  expect(screen.queryByRole('button',{name:/Active|Past/})).not.toBeInTheDocument();
});
it("credits the current cover, and lists Commons sources in You",async()=>{
  const cover="https://upload.wikimedia.org/wikipedia/commons/thumb/3/36/Balay_Dako%2C_Tagaytay%2C_Cavite%2C_Jul_2025.jpg/1280px-Balay_Dako%2C_Tagaytay%2C_Cavite%2C_Jul_2025.jpg";
  detail.mockResolvedValue({...business,media:{cover,gallery:[cover,'/photo.jpg']}});
  open('/businesses/8');
  const credit=await screen.findByRole('link',{name:/Photo: Ralff Nestor Nacor · CC BY-SA 4.0/});
  expect(credit).toHaveAttribute('href',"https://commons.wikimedia.org/wiki/File:Balay_Dako,_Tagaytay,_Cavite,_Jul_2025.jpg");
  expect(screen.getByText('1 / 2')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Back'}));
  fireEvent.click(await screen.findByRole('link',{name:'You'}));
  expect((await screen.findAllByRole('link',{name:/Photo:/}))).toHaveLength(8);
});