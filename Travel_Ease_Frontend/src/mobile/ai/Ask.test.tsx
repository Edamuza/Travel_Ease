import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import MobileApp from "../MobileApp";

const { availability, ask, detail } = vi.hoisted(() => ({
  availability: vi.fn(),
  ask: vi.fn(),
  detail: vi.fn(),
}));
vi.mock("./client", () => ({ availability, ask }));
vi.mock("../../services/api", () => ({
  default: {
    post: async () => ({ data: { token: "session", user: { user_id: 1 } } }),
  },
  businessApi: {
    getBusiness: detail,
    getBusinesses: async () => ({ items: [], totalPages: 1 }),
  },
}));
function open(path = "/ask") {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <MobileApp />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  availability.mockResolvedValue({ available: true, reason: null });
});
it("opens from Explore and directs Travelers to Settings or Generate when disabled", async () => {
  availability.mockResolvedValue({
    available: false,
    reason: "appleIntelligenceNotEnabled",
  });
  open("/");
  fireEvent.click(await screen.findByRole("link", { name: "Ask TravelEase" }));
  expect(
    await screen.findByText(/Settings.*Apple Intelligence & Siri/),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Generate trip/i })).toHaveAttribute(
    "href",
    "/generate",
  );
  expect(
    screen.getByText("Apple Intelligence: appleIntelligenceNotEnabled"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});
async function send() {
  open();
  expect(
    await screen.findByText("Apple Intelligence: available"),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Lunch?" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}
it("only links matching API results, not prose, stale IDs, duplicates or mismatches", async () => {
  ask.mockResolvedValue({
    text: "See [Demo](/businesses/70)",
    businessIds: [7, 7, 8, 9],
    planId: 42,
  });
  const place = {
    id: 7,
    name: "Lake Café",
    media: { cover: null, gallery: [] },
    categories: [],
  };
  detail
    .mockResolvedValueOnce(place)
    .mockRejectedValueOnce(new Error("404"))
    .mockResolvedValueOnce({ ...place, id: 70, name: "Wrong café" });
  await send();
  expect(
    await screen.findByRole("link", { name: /Lake Café/ }),
  ).toHaveAttribute("href", "/businesses/7");
  expect(detail.mock.calls).toEqual([[7], [8], [9]]);
  expect(screen.getByRole("link", {name:"Add to Day 1"})).toHaveAttribute(
    "href", "/trips/42/plan?search=1&business=7",
  );
  expect(
    screen.queryByRole("link", { name: /Demo|Wrong café/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Open trip/ })).toHaveAttribute(
    "href",
    "/trips/42",
  );
});
it("explains a context limit without retrying a write", async () => {
  ask.mockRejectedValue({ code: "contextExceeded" });
  await send();
  expect(await screen.findByRole("alert")).toHaveTextContent(/shorter/);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("textbox")).toBeEnabled();
});