import { expect, it } from "vitest";
import type { Business } from "../domain";
import type { PlannerStop } from "./types";
import {
  buildLegs,
  computeDayTotals,
  computeDayWarnings,
  filterAndSortBusinesses,
  getBusinessGroups,
  haversineMeters,
  isOpenDuringSlot,
  mergeRoadRoute,
  suggestSlot,
} from "./helpers";

const anchor = { lat: 14.1, lng: 120.95 };
const cafe: Business = {
  id: 1,
  name: "Ridge Café",
  categories: [{ id: 1, name: "Coffee" }],
  hours: { saturday: { open: "10:00", close: "16:00" } },
  description: null,
  media: { cover: null, gallery: [] },
  rating: 4.2,
  priceRange: { min: 150, max: 250 },
  location: { ...anchor, address: "Ridge Road" },
};
function stop(id: number, lat: number): PlannerStop {
  return {
    activity: {
      activity_id: id,
      name: null,
      target_date: null,
      sort_order: id,
      notes: null,
      business_id: id,
    },
    coords: { ...anchor, lat },
    business: cafe,
    name: cafe.name,
    slot: "breakfast",
    isLodging: false,
    visitNumber: id,
  };
}
const stops = [stop(1, 14.1), stop(2, 14.105), stop(3, 14.12)];
it("measures a degree of latitude and identical coordinates in meters", () => {
  expect(haversineMeters(anchor, anchor)).toBe(0);
  expect(haversineMeters(anchor, { ...anchor, lat: 15.1 })).toBeCloseTo(
    111195,
    0,
  );
});
it("connects consecutive stops, switches modes, and converts GeoJSON to Leaflet order", () => {
  const legs = buildLegs(stops);
  expect(legs).toMatchObject([
    { id: "1-2", distanceMeters: 556, profile: "walking", source: "straight" },
    { id: "2-3", distanceMeters: 1668, profile: "driving" },
  ]);
  expect(mergeRoadRoute(legs[0], undefined)).toEqual(legs[0]);
  expect(
    mergeRoadRoute(legs[0], {
      distance: 610,
      duration: 480,
      geometry: {
        coordinates: [
          [120.95, 14.1],
          [120.95, 14.105],
        ],
      },
    }),
  ).toMatchObject({
    geometry: [
      [14.1, 120.95],
      [14.105, 120.95],
    ],
    source: "road",
    distanceMeters: 610,
  });
  expect(
    buildLegs([stops[0], { ...stops[1], coords: null }, stops[2]]),
  ).toEqual([]);
});
it("adds travel and minimum group spend, flags closed slots, long legs and daily overage", () => {
  const [first, last] = buildLegs(stops);
  const legs = [
    { ...first, durationSeconds: 400 },
    { ...last, durationSeconds: 1920 },
  ];
  const totals = computeDayTotals(stops, legs, 2);
  expect(totals).toMatchObject({
    distanceMeters: 2224,
    durationSeconds: 2320,
    walkingSeconds: 400,
    drivingSeconds: 1920,
    estimatedSpendPhp: 900,
  });
  const warnings = computeDayWarnings({
    date: "2026-12-26",
    stops,
    legs,
    totals,
    dailyBudgetPhp: 800,
  });
  expect(warnings.byStopId[1][0].kind).toBe("closed");
  expect(warnings.byLegId["2-3"][0].message).toBe("Long drive: 32 min");
  expect(warnings.dayWarnings).toContainEqual(
    expect.objectContaining({ message: "Over daily budget by ₱100" }),
  );
});
it("only counts overnight hours spilling from the previous calendar day", () => {
  const hours = { saturday: { open: "19:00", close: "09:00" } };
  expect(isOpenDuringSlot(hours, "2026-12-26", "breakfast")).toBe(false);
  expect(isOpenDuringSlot(hours, "2026-12-27", "breakfast")).toBe(true);
  expect(isOpenDuringSlot({}, "2026-12-27", "lunch")).toBeNull();
});
it("suggests slots by visit position, skipping lodging and used slots", () => {
  expect(suggestSlot([{ notes: "Lodging" }])).toBe("breakfast");
  expect(suggestSlot([{ slot: "breakfast" }, { slot: "morning" }])).toBe(
    "lunch",
  );
  expect(suggestSlot([{ slot: "morning" }])).not.toBe("morning");
});
it("groups multiple categories once and filters by group, address and existing stops", () => {
  const place = {
    ...cafe,
    categories: [
      "Hotel",
      "Café",
      "Restaurant",
      "Adventure",
      "Museum",
      "Market",
      "Spa",
      "Transport",
    ].map((name, id) => ({ name, id })),
  };
  expect(getBusinessGroups(place)).toEqual([
    "Stay",
    "Eat & drink",
    "Nature",
    "Culture",
    "Shopping",
    "Wellness",
    "Services",
  ]);
  expect(
    filterAndSortBusinesses([place, cafe], { group: "Stay", query: "ROAD" }),
  ).toHaveLength(1);
  expect(
    filterAndSortBusinesses([place], { excludeIds: new Set([1]) }),
  ).toEqual([]);
});
it.each([
  ["nearest", [1, 2, 3]],
  ["top-rated", [2, 3, 1]],
  ["cheapest", [3, 1, 2]],
] as const)("orders businesses by %s", (sort, expected) => {
  const rated = {
    ...cafe,
    id: 2,
    rating: 5,
    priceRange: null,
    location: { ...cafe.location, lat: 14.11 },
  };
  const cheap = {
    ...cafe,
    id: 3,
    rating: 4.5,
    priceRange: { min: 0, max: 100 },
    location: { ...cafe.location, lat: null },
  };
  expect(
    filterAndSortBusinesses([cheap, rated, cafe], { sort, anchor }).map(
      (item) => item.business.id,
    ),
  ).toEqual(expected);
});
