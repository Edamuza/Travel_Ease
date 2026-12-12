import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// Hoisted so vi.mock factories can use them. Build target is switched per test.
const { buildState, stub } = await vi.hoisted(async () => {
  const { createElement } = await import("react");
  return {
    buildState: { isApp: false, authDisabled: false },
    stub: (label: string) => ({
      default: () => createElement("div", null, label),
    }),
  };
});
vi.mock("../config/build", () => ({
  get IS_APP_BUILD() {
    return buildState.isApp;
  },
  get BUILD_TARGET() {
    return buildState.isApp ? "app" : "web";
  },
  get APP_AUTH_DISABLED() {
    return buildState.isApp && buildState.authDisabled;
  },
}));

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

// Stub layout and pages so the test checks routing, not page internals.
vi.mock("../components/blog/Navbar", () => stub("NAVBAR"));
vi.mock("../components/blog/Footer", () => stub("FOOTER"));
vi.mock("../pages/Home", () => stub("WEB_HOME"));
vi.mock("../pages/Blogs", () => stub("BLOGS"));
vi.mock("../pages/BlogDetail", () => stub("BLOG_DETAIL"));
vi.mock("../pages/NewBlog", () => stub("NEW_BLOG"));
vi.mock("../pages/EditBlog", () => stub("EDIT_BLOG"));
vi.mock("../pages/Businesses", () => stub("BUSINESSES"));
vi.mock("../pages/BusinessDetail", () => stub("BUSINESS_DETAIL"));
vi.mock("../pages/BusinessForm", () => stub("BUSINESS_FORM"));
vi.mock("../pages/MyBusinesses", () => stub("MY_BUSINESSES"));
vi.mock("../pages/BusinessPage", () => stub("BUSINESS_PAGE"));
vi.mock("../pages/MainPage", () => stub("PLANS"));
vi.mock("../pages/Planner", () => stub("PLANNER"));
vi.mock("../pages/MainLandingPage", () => stub("MAIN_LANDING"));
vi.mock("../components/map/MainMapPage", () => stub("MAP"));
vi.mock("../pages/travel-spots/MainTravelSpots", () => stub("TRAVEL_SPOTS"));
vi.mock("../pages/Login", () => stub("LOGIN"));
vi.mock("../pages/Signup", () => stub("SIGNUP"));
vi.mock("../pages/Profile", () => stub("PROFILE"));
vi.mock("../pages/Favorites", () => stub("FAVORITES"));
vi.mock("../pages/Contact", () => stub("CONTACT"));
vi.mock("../pages/LandingPage", () => stub("BUSINESS_LANDING"));
vi.mock("../pages/AuthCallback", () => stub("AUTH_CALLBACK"));
vi.mock("../pages/Onboarding", () => stub("ONBOARDING"));
vi.mock("../pages/EmbeddedBusinessMap", () => stub("EMBED_MAP"));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
vi.mock("../services/api", () => ({
  default: {
    post: vi
      .fn()
      .mockResolvedValue({
        data: {
          token: "test-session",
          user: {
            user_id: 1,
            first_name: "Demo",
            last_name: "Traveler",
            email: "demo@example.org",
          },
        },
      }),
    get: vi
      .fn()
      .mockResolvedValue({
        data: { data: [], pagination: { hasNext: false } },
      }),
  },
  businessApi: {
    getBusinesses: vi.fn().mockResolvedValue({ items: [], totalPages: 1 }),
  },
}));
import App from "../App";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient()}>
        <App />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("app build shows Traveler screens only", () => {
  beforeEach(() => {
    buildState.isApp = true;
    buildState.authDisabled = false;
  });

  it("guest at / sees login, not the marketing home page", async () => {
    renderAt("/");
    expect(await screen.findByText("LOGIN")).toBeInTheDocument();
    expect(screen.queryByText("WEB_HOME")).not.toBeInTheDocument();
  });

  it.each([
    "/blogs",
    "/businesses/my",
    "/business_landing_page",
    "/contact",
    "/embed/business-map",
  ])(
    "non-Traveler route %s is not available and falls back to /",
    async (path) => {
      renderAt(path);
      expect(await screen.findByText("LOGIN")).toBeInTheDocument();
      expect(
        screen.queryByText(
          /BLOGS|MY_BUSINESSES|BUSINESS_LANDING|CONTACT|EMBED_MAP/,
        ),
      ).not.toBeInTheDocument();
    },
  );

  it("Traveler route /travel_spots_page is available", async () => {
    renderAt("/travel_spots_page");
    expect(await screen.findByText("TRAVEL_SPOTS")).toBeInTheDocument();
  });

  it("has no website footer", async () => {
    renderAt("/travel_spots_page");
    await screen.findByText("TRAVEL_SPOTS");
    expect(screen.queryByText("FOOTER")).not.toBeInTheDocument();
  });
});

describe("app build with login disabled (demo)", () => {
  beforeEach(() => {
    buildState.isApp = true;
    buildState.authDisabled = true;
  });

  it.each([
    "/",
    "/login",
    "/signup",
    "/planner/active/1",
    "/profile",
    "/auth/callback",
    "/businesses",
  ])("%s opens Explore with no login or website navigation", async (path) => {
    renderAt(path);
    await screen.findByRole("heading", { name: "Explore" }, { timeout: 3000 });
    expect(
      screen.queryByText(/LOGIN|SIGNUP|NAVBAR|FOOTER|PROFILE|AUTH_CALLBACK/),
    ).not.toBeInTheDocument();
    const tabs = screen.getByRole("navigation", { name: "App tabs" });
    for (const tab of ["Explore", "Map", "Trips", "You"])
      expect(tabs).toHaveTextContent(tab);
  });

  it.each([
    ["/map", "Map"],
    ["/trips", "Trips"],
    ["/you", "You"],
    ["/generate", "Generate a trip"],
    ["/trips/new", "New trip"],
  ])("opens %s without login", async (path, title) => {
    renderAt(path);
    expect(
      await screen.findByRole("heading", { name: title }),
    ).toBeInTheDocument();
    expect(screen.queryByText("LOGIN")).not.toBeInTheDocument();
  });
});

describe("web build is unchanged", () => {
  beforeEach(() => {
    buildState.isApp = false;
    buildState.authDisabled = true; // ignored outside the app build
  });

  it("guest at / sees the marketing home page", async () => {
    renderAt("/");
    expect(await screen.findByText("WEB_HOME")).toBeInTheDocument();
  });

  it("blogs and business portal stay available", async () => {
    renderAt("/blogs");
    expect(await screen.findByText("BLOGS")).toBeInTheDocument();
    expect(screen.getByText("FOOTER")).toBeInTheDocument();
  });
});