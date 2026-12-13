import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import MobileApp from "../MobileApp";
import { goOffline, goOnline, resetOffline } from "../testing/offlineMock";
import { ASK_LOST, ASK_NO_PLACES, ASK_OFFLINE, ASK_UNCHECKED } from "./Ask";

const { availability, ask, detail, list } = vi.hoisted(() => ({
  availability: vi.fn(),
  ask: vi.fn(),
  detail: vi.fn(),
  list: vi.fn(),
}));
vi.mock("./client", () => ({ availability, ask }));
vi.mock("../../services/api", () => ({
  default: {
    post: async () => ({ data: { token: "session", user: { user_id: 1 } } }),
  },
  businessApi: { getBusiness: detail, getBusinesses: list },
}));
// The offline module's contract is replaced by a stand-in the tests can steer.
vi.mock("../offline", async (original) => ({
  ...(await original<object>()),
  ...(await import("../testing/offlineMock")),
}));

const cafe = {
  id: 7,
  name: "Lake Café",
  description: null,
  media: { cover: null, gallery: [] },
  categories: [{ id: 2, name: "Cafés" }],
  rating: 4.5,
  priceRange: { min: 150, max: 300 },
  hours: {},
  location: { lat: 14.1, lng: 120.95, address: "Tagaytay City" },
};
function open(path: string) {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <MobileApp />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
// Through Explore, as a Traveler gets there: the directory is on the phone.
async function openWithPlacesSaved() {
  open("/");
  await screen.findByText("Lake Café");
  fireEvent.click(screen.getByRole("link", { name: "Ask TravelEase" }));
  await screen.findByText("Apple Intelligence: available");
}
function type(question: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

beforeEach(() => {
  vi.resetAllMocks();
  resetOffline();
  localStorage.clear();
  availability.mockResolvedValue({ available: true, reason: null });
  list.mockResolvedValue({ items: [cafe], totalPages: 1 });
  detail.mockResolvedValue(cafe);
});

it("offline with the places saved, stays usable under one calm note", async () => {
  ask.mockResolvedValue({ text: "Try Lake Café.", businessIds: [7] });
  await openWithPlacesSaved();
  expect(screen.queryByText(ASK_OFFLINE)).not.toBeInTheDocument();
  act(() => goOffline());
  expect(screen.getByText(ASK_OFFLINE)).toBeVisible();
  expect(screen.queryByText(ASK_NO_PLACES)).not.toBeInTheDocument();
  const send = screen.getByRole("button", { name: "Send" });
  expect(send).not.toHaveAttribute("aria-disabled");
  // The place can't be checked against the server offline: say so, calmly.
  detail.mockRejectedValue(new Error("Network Error"));
  type("Coffee?");
  expect(await screen.findByText("Try Lake Café.")).toBeVisible();
  expect(ask).toHaveBeenCalledTimes(1);
  expect(screen.getByText(ASK_UNCHECKED)).toBeVisible();
  expect(screen.queryByText(/couldn’t be verified/)).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  act(() => goOnline());
  expect(screen.queryByText(ASK_OFFLINE)).not.toBeInTheDocument();
});

it("offline with no places on the phone, says what is missing instead of failing", async () => {
  // Opened straight from a link: the directory was never loaded.
  open("/ask");
  await screen.findByText("Apple Intelligence: available");
  act(() => goOffline());
  const note = screen.getByText(ASK_NO_PLACES);
  expect(note).toBeVisible();
  expect(note).toHaveTextContent(
    "Ask needs TravelEase’s places, and they aren’t saved on this phone yet. Connect once and they’ll be here next time.",
  );
  // The question can still be written; sending it waits for the places.
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Coffee?" } });
  const send = screen.getByRole("button", { name: "Send" });
  expect(send).toHaveAttribute("aria-disabled", "true");
  expect(send).not.toBeDisabled();
  expect(send).toHaveAccessibleDescription(ASK_NO_PLACES);
  fireEvent.click(send);
  fireEvent.submit(screen.getByRole("textbox").closest("form")!);
  const suggestion = screen.getByRole("button", { name: /Find coffee/ });
  expect(suggestion).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(suggestion);
  expect(ask).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox")).toHaveValue("Coffee?");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText(/Thinking/)).not.toBeInTheDocument();

  act(() => goOnline());
  expect(screen.queryByText(ASK_NO_PLACES)).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Send" }),
  ).not.toHaveAttribute("aria-disabled");
});

it("offline, a reply that needed the network ends in a calm line, not an alarm", async () => {
  ask.mockRejectedValue({ code: "network" });
  await openWithPlacesSaved();
  act(() => goOffline());
  type("Coffee?");
  expect(await screen.findByText(ASK_LOST)).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText(/Connection lost/)).not.toBeInTheDocument();
  expect(ask).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("textbox")).toBeEnabled();
});

it("offline, a place found earlier keeps its card but Add to trip says it needs a connection", async () => {
  ask.mockResolvedValue({ text: "Try Lake Café.", businessIds: [7] });
  await openWithPlacesSaved();
  type("Coffee?");
  const add = await screen.findByRole("link", { name: "Add to trip" });
  expect(add).not.toHaveAttribute("aria-disabled");
  act(() => goOffline());
  expect(add).toHaveAttribute("aria-disabled", "true");
  expect(add).toHaveAccessibleDescription("Needs a connection");
  fireEvent.click(add);
  expect(screen.getByText("Try Lake Café.")).toBeVisible();
});
