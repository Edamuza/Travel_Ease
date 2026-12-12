import { expect, it } from "vitest";
import { distanceMeters, formatDistance, sortByDistance, TAGAYTAY_CENTER } from "./distance";

it("measures straight-line metres from Tagaytay", () => {
  expect(TAGAYTAY_CENTER).toEqual({ lat: 14.1153, lng: 120.9621 });
  expect(distanceMeters(TAGAYTAY_CENTER, TAGAYTAY_CENTER)).toBe(0);
  expect(distanceMeters(TAGAYTAY_CENTER, { lat: 15.1153, lng: 120.9621 })).toBeCloseTo(111195, 0);
});

it.each([[349.9, "350 m"], [1200, "1.2 km"], [12000, "12 km"]] as const)(
  "formats %s metres as %s", (metres, expected) => {
    expect(formatDistance(metres)).toBe(expected);
  },
);

it("sorts nearest first, preserving ties and putting incomplete coordinates last", () => {
  const businesses = [
    { id: "a", location: { lat: null, lng: 0 } },
    { id: "b", location: { lat: 1, lng: 0 } },
    { id: "c", location: { lat: 0, lng: null } },
    { id: "d", location: { lat: 0, lng: 0 } },
    { id: "e", location: { lat: 1, lng: 0 } },
  ];
  const sorted = sortByDistance(businesses, { lat: 0, lng: 0 });
  expect(sorted.map(({ id }) => id)).toEqual(["d", "b", "e", "a", "c"]);
  expect(sorted.map(({ distanceM }) => distanceM)).toEqual([
    0, expect.closeTo(111195, 0), expect.closeTo(111195, 0), null, null,
  ]);
  expect(businesses[0].id).toBe("a");
  expect(businesses[0]).not.toHaveProperty("distanceM");
});
