import { expect, it } from "vitest";
import { velocity, project, snap, rubberBand } from "./physics";

it("uses only the last 80 ms, including a reversal just before release", () => {
  expect(velocity([{ t: 0, p: 0 }, { t: 90, p: 160 }, { t: 150, p: 100 }])).toBe(-1);
});
it("does not fling after a pause or divide by a duplicate timestamp", () => {
  expect(velocity([{ t: 10, p: 10 }, { t: 110, p: 200 }])).toBe(0);
  expect(velocity([{ t: 10, p: 10 }, { t: 10, p: 80 }])).toBe(0);
  expect(velocity([])).toBe(0);
});
it("projects a flick in the release direction and caps outliers", () => {
  expect(project(100, 0)).toBe(100);
  expect(project(100, -1)).toBeLessThan(0);
  expect(project(100, 1000)).toBe(project(100, 10));
});
it("settles at the nearest actual detent, including endpoints", () => {
  const stops = [0, 216, 508] as const;
  expect(snap(180, stops)).toBe(216);
  expect(snap(project(180, -1), stops)).toBe(0);
  expect(snap(project(180, 2), stops)).toBe(508);
  expect(snap(-15, stops)).toBe(0);
});
it("tracks the finger 1:1 inside limits and resists both ends progressively", () => {
  expect(rubberBand(108, 0, 216)).toBe(108);
  const over = rubberBand(316, 0, 216) - 216;
  expect(over).toBeGreaterThan(0);
  expect(over).toBeLessThan(100);
  expect(rubberBand(-100, 0, 216)).toBeCloseTo(-over);
  expect(rubberBand(-200, 0, 216)).toBeGreaterThan(-2 * over);
});
