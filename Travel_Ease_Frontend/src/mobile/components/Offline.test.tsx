import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  goOffline,
  goOnline,
  goUnreachable,
  resetOffline,
} from "../testing/offlineMock";
import {
  BACK_ONLINE_MESSAGE,
  BACK_ONLINE_MS,
  OFFLINE_MESSAGE,
  OfflineBanner,
  REACHED_MESSAGE,
  UNREACHABLE_MESSAGE,
} from "./Offline";

vi.mock("../offline", async (original) => ({
  ...(await original<object>()),
  ...(await import("../testing/offlineMock")),
}));

function open(quiet = false) {
  render(
    <div className="te-app">
      <OfflineBanner quiet={quiet} />
    </div>,
  );
  return document.querySelector<HTMLElement>(".te-app")!;
}
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  act(() => resetOffline());
});
afterEach(() => {
  vi.useRealTimers();
});

it("stays out of the way online, with its live region already in place", () => {
  const app = open();
  expect(screen.getByTestId("connectivity")).toBeEmptyDOMElement();
  expect(app).not.toHaveAttribute("data-net");
  expect(app.style.getPropertyValue("--net")).toBe("");
});

it("says the Traveler is offline for as long as they are, and makes room", () => {
  const app = open();
  act(() => goOffline());
  expect(screen.getByTestId("connectivity")).toHaveTextContent(OFFLINE_MESSAGE);
  expect(app).toHaveAttribute("data-net", "offline");
  expect(app.style.getPropertyValue("--net")).toMatch(/^\d+px$/);
  wait(60_000);
  expect(screen.getByTestId("connectivity")).toHaveTextContent(OFFLINE_MESSAGE);
});

it("turns into Back online for a moment, then hides and gives the room back", () => {
  const app = open();
  act(() => goOffline());
  act(() => goOnline());
  expect(screen.getByTestId("connectivity")).toHaveTextContent(BACK_ONLINE_MESSAGE);
  expect(screen.queryByText(OFFLINE_MESSAGE)).not.toBeInTheDocument();
  expect(app).toHaveAttribute("data-net", "back");
  wait(BACK_ONLINE_MS - 100);
  expect(screen.getByText(BACK_ONLINE_MESSAGE)).toBeInTheDocument();
  // Leaving: the room goes back while the capsule fades.
  wait(100);
  expect(app).not.toHaveAttribute("data-net");
  expect(app.style.getPropertyValue("--net")).toBe("");
  wait(400);
  expect(screen.getByTestId("connectivity")).toBeEmptyDOMElement();
});

it("goes straight back to offline when the connection drops again", () => {
  open();
  act(() => goOffline());
  act(() => goOnline());
  wait(BACK_ONLINE_MS / 2);
  act(() => goOffline());
  expect(screen.getByTestId("connectivity")).toHaveTextContent(OFFLINE_MESSAGE);
  // The old "Back online" timer must not hide a banner that is needed again.
  wait(BACK_ONLINE_MS * 2);
  expect(screen.getByTestId("connectivity")).toHaveTextContent(OFFLINE_MESSAGE);
});

it("shows at once when the app starts offline, and follows the window's events", () => {
  act(() => goOffline());
  open();
  expect(screen.getByTestId("connectivity")).toHaveTextContent(OFFLINE_MESSAGE);
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
  expect(screen.getByTestId("connectivity")).toHaveTextContent(BACK_ONLINE_MESSAGE);
});


it("says it can't reach TravelEase without calling the phone offline, then that it is connected again", () => {
  const app = open();
  act(() => goUnreachable());
  const banner = screen.getByTestId("connectivity");
  expect(banner).toHaveTextContent(
    "Can’t reach TravelEase right now. Showing saved trips.",
  );
  expect(banner).not.toHaveTextContent(/offline/i);
  // The offline look (the blank-map grid) is not for this.
  expect(app).toHaveAttribute("data-net", "unreachable");
  expect(app.style.getPropertyValue("--net")).toMatch(/^\d+px$/);
  wait(60_000);
  expect(banner).toHaveTextContent(UNREACHABLE_MESSAGE);

  act(() => goOnline());
  expect(banner).toHaveTextContent(REACHED_MESSAGE);
  expect(banner).not.toHaveTextContent(BACK_ONLINE_MESSAGE);
  wait(BACK_ONLINE_MS);
  wait(400);
  expect(banner).toBeEmptyDOMElement();
  expect(app).not.toHaveAttribute("data-net");
});

it("follows the trouble as it changes: offline, then only the server, then offline again", () => {
  open();
  act(() => goOffline());
  // The phone reconnects but TravelEase still does not answer: no "Back online".
  act(() => goUnreachable());
  const banner = screen.getByTestId("connectivity");
  expect(banner).toHaveTextContent(UNREACHABLE_MESSAGE);
  wait(BACK_ONLINE_MS * 2);
  expect(banner).toHaveTextContent(UNREACHABLE_MESSAGE);
  act(() => goOffline());
  expect(banner).toHaveTextContent(OFFLINE_MESSAGE);
  act(() => goOnline());
  expect(banner).toHaveTextContent(BACK_ONLINE_MESSAGE);
});

it("keeps quiet about a trouble the screen is already explaining, but still says Back online", () => {
  act(() => goOffline());
  const app = open(true);
  const banner = screen.getByTestId("connectivity");
  expect(banner).toBeEmptyDOMElement();
  expect(app).not.toHaveAttribute("data-net");
  expect(app.style.getPropertyValue("--net")).toBe("");
  act(() => goUnreachable());
  expect(banner).toBeEmptyDOMElement();
  act(() => goOffline());
  act(() => goOnline());
  expect(banner).toHaveTextContent(BACK_ONLINE_MESSAGE);
});
