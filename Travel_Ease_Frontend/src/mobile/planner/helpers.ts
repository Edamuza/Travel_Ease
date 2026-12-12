import {
  categories,
  coordinates,
  groupCategory,
  money,
  weekdays,
  type Business,
} from "../domain";
import {
  PLANNER_SLOTS,
  type CategoryGroup,
  type DayTotals,
  type DayWarnings,
  type LatLng,
  type PlannerActivity,
  type PlannerPrefs,
  type PlannerStop,
  type RoadRoutePayload,
  type RouteLeg,
  type RouteProfile,
  type SearchResultItem,
  type SlotName,
  type SortOption,
  type StopWarning,
} from "./types";

export const TAGAYTAY_CENTER: LatLng = { lat: 14.115, lng: 120.96 };
export const WALKING_THRESHOLD_METERS = 1000;
export const LONG_LEG_WARNING_SECONDS = 30 * 60;

const EARTH_RADIUS_METERS = 6_371_000;
const WALKING_SPEED_MPS = 1.33; // ~4.8 km/h
const DRIVING_SPEED_MPS = 8.33; // ~30 km/h Tagaytay ridge traffic

const SLOT_LABELS: Record<SlotName, string> = {
  lodging: "Lodging",
  breakfast: "Breakfast",
  morning: "Morning",
  lunch: "Lunch",
  afternoon: "Afternoon",
  dinner: "Dinner",
};

/** Representative Asia/Manila 24h time for checking open hours during a slot. */
export const SLOT_CHECK_TIME: Record<SlotName, string | null> = {
  lodging: null,
  breakfast: "08:00",
  morning: "10:00",
  lunch: "12:30",
  afternoon: "15:00",
  dinner: "19:00",
};

/** Single PHP money formatter wrapping domain.ts (ADR 0007). */
export function formatPhp(amount: number): string {
  return money(Math.round(amount));
}

export function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function recommendedProfile(distanceMeters: number): RouteProfile {
  return distanceMeters < WALKING_THRESHOLD_METERS ? "walking" : "driving";
}

export function estimateDurationSeconds(
  distanceMeters: number,
  profile: RouteProfile,
): number {
  if (distanceMeters <= 0) return 0;
  const speed = profile === "walking" ? WALKING_SPEED_MPS : DRIVING_SPEED_MPS;
  return Math.max(60, Math.round(distanceMeters / speed));
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDuration(seconds: number): string {
  if (seconds === 0) return "0 min";
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hours} hr ${rem} min` : `${hours} hr`;
}

export function formatLegSummary(
  distanceMeters: number,
  durationSeconds: number,
): string {
  return `${formatDistance(distanceMeters)} · ${formatDuration(durationSeconds)}`;
}

export function routeCacheKey(
  from: LatLng,
  to: LatLng,
  profile: RouteProfile,
): string {
  const r = (n: number) => n.toFixed(5);
  return `${r(from.lat)},${r(from.lng)}->${r(to.lat)},${r(to.lng)}:${profile}`;
}

export function parseSlot(notes: string | null | undefined): SlotName | null {
  if (!notes) return null;
  const token = notes
    .trim()
    .toLowerCase()
    .split(/[\s·:\-,]+/)[0];
  if (token === "lodging") return "lodging";
  return PLANNER_SLOTS.find((slot) => slot === token) ?? null;
}

export function formatSlotLabel(slot: SlotName | null | undefined): string {
  if (!slot) return "Stop";
  return SLOT_LABELS[slot];
}

/**
 * Suggest a Slot from the stop's position in the day.
 * Defaults sequentially through Breakfast -> Morning -> Lunch -> Afternoon -> Dinner,
 * preferring the next unused slot if earlier slots were customized.
 */
export function suggestSlot(
  existingStops: ReadonlyArray<{
    slot?: SlotName | null;
    notes?: string | null;
    isLodging?: boolean;
  }>,
): SlotName {
  const nonLodging = existingStops.filter((s) => {
    const slot = s.slot ?? parseSlot(s.notes);
    return !s.isLodging && slot !== "lodging";
  });
  const used = new Set<SlotName>(
    nonLodging
      .map((s) => s.slot ?? parseSlot(s.notes))
      .filter((s): s is SlotName => Boolean(s)),
  );
  const positionSlot =
    PLANNER_SLOTS[Math.min(nonLodging.length, PLANNER_SLOTS.length - 1)];
  if (!used.has(positionSlot)) return positionSlot;
  const nextUnused = PLANNER_SLOTS.find((slot) => !used.has(slot));
  return nextUnused ?? "dinner";
}

export function getBusinessGroups(business: Business): CategoryGroup[] {
  const names = categories(business);
  if (!names.length) return ["Services"];
  const seen = new Set<CategoryGroup>();
  for (const name of names) {
    seen.add(groupCategory(name));
  }
  return [...seen];
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  return (
    Number.isFinite(latNum) &&
    Number.isFinite(lngNum) &&
    latNum !== 0 &&
    lngNum !== 0 &&
    Math.abs(latNum) <= 90 &&
    Math.abs(lngNum) <= 180
  );
}

export function businessCoords(business: Business): LatLng | null {
  const pair = coordinates(business);
  return pair ? { lat: pair[0], lng: pair[1] } : null;
}

export function stopCoordinates(
  activity: PlannerActivity,
  business?: Business,
): LatLng | null {
  if (business) {
    const fromBusiness = businessCoords(business);
    if (fromBusiness) return fromBusiness;
  }
  if (isValidLatLng(activity.lat, activity.lng)) {
    return { lat: Number(activity.lat), lng: Number(activity.lng) };
  }
  if (
    activity.business &&
    isValidLatLng(activity.business.latitude, activity.business.longtitude)
  ) {
    return {
      lat: Number(activity.business.latitude),
      lng: Number(activity.business.longtitude),
    };
  }
  return null;
}

export function buildLegs(stops: ReadonlyArray<PlannerStop>): RouteLeg[] {
  const legs: RouteLeg[] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (!a.coords || !b.coords) continue;
    const distanceMeters = Math.round(haversineMeters(a.coords, b.coords));
    const profile = recommendedProfile(distanceMeters);
    const durationSeconds = estimateDurationSeconds(distanceMeters, profile);
    legs.push({
      id: `${a.activity.activity_id}-${b.activity.activity_id}`,
      fromStopId: a.activity.activity_id,
      toStopId: b.activity.activity_id,
      from: a.coords,
      to: b.coords,
      profile,
      distanceMeters,
      durationSeconds,
      geometry: [
        [a.coords.lat, a.coords.lng],
        [b.coords.lat, b.coords.lng],
      ],
      source: "straight",
    });
  }
  return legs;
}

export function mergeRoadRoute(
  leg: RouteLeg,
  road: RoadRoutePayload | undefined,
): RouteLeg {
  if (
    !road ||
    !Number.isFinite(road.distance) ||
    !Number.isFinite(road.duration) ||
    road.distance < 0 ||
    road.duration < 0
  ) {
    return leg;
  }
  const coords = road.geometry?.coordinates;
  const geometry: [number, number][] =
    Array.isArray(coords) && coords.length >= 2
      ? coords
          .filter(
            (pt): pt is [number, number] =>
              Array.isArray(pt) &&
              pt.length >= 2 &&
              Number.isFinite(pt[0]) &&
              Number.isFinite(pt[1]),
          )
          .map(([lng, lat]) => [lat, lng])
      : leg.geometry;

  return {
    ...leg,
    distanceMeters: Math.round(road.distance),
    durationSeconds: Math.round(road.duration),
    geometry: geometry.length >= 2 ? geometry : leg.geometry,
    source: "road",
  };
}

/**
 * Compute day totals: total distance (m), total travel duration (s),
 * and estimated spend = sum(priceRange.min * partySize) as PHP integer.
 */
export function computeDayTotals(
  stops: ReadonlyArray<PlannerStop>,
  legs: ReadonlyArray<RouteLeg>,
  partySize = 1,
): DayTotals {
  const guests = Math.max(1, Math.round(partySize));
  let distanceMeters = 0;
  let durationSeconds = 0;
  let drivingSeconds = 0;
  let walkingSeconds = 0;
  for (const leg of legs) {
    distanceMeters += leg.distanceMeters;
    durationSeconds += leg.durationSeconds;
    if (leg.profile === "walking") walkingSeconds += leg.durationSeconds;
    else drivingSeconds += leg.durationSeconds;
  }

  let estimatedSpendPhp = 0;
  let pricedStops = 0;
  for (const stop of stops) {
    const minPrice = stop.business?.priceRange?.min;
    if (
      typeof minPrice === "number" &&
      Number.isFinite(minPrice) &&
      minPrice >= 0
    ) {
      estimatedSpendPhp += Math.round(minPrice) * guests;
      pricedStops += 1;
    }
  }

  return {
    distanceMeters,
    durationSeconds,
    estimatedSpendPhp,
    pricedStops,
    totalStops: stops.length,
    drivingSeconds,
    walkingSeconds,
  };
}

function normalizeHHMM(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hh = match[1].padStart(2, "0");
  const mm = match[2];
  return `${hh}:${mm}`;
}

/**
 * Check whether a Business is open during a planned Slot on a given YYYY-MM-DD date.
 * Returns null if hours are unavailable or not applicable (e.g. lodging).
 */
export function isOpenDuringSlot(
  hours: Business["hours"] | undefined,
  date: string,
  slot: SlotName | null,
): boolean | null {
  if (!hours || !date || !slot) return null;
  const checkTime = SLOT_CHECK_TIME[slot];
  if (!checkTime) return null;

  const parsed = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  const dayIndex = parsed.getUTCDay();
  const dayName = weekdays[dayIndex];
  const entry = hours[dayName];
  const prevEntry = hours[weekdays[(dayIndex + 6) % 7]];

  const prevOpen = normalizeHHMM(prevEntry?.open);
  const prevClose = normalizeHHMM(prevEntry?.close);
  if (prevOpen && prevClose && prevClose < prevOpen && checkTime < prevClose) {
    return true;
  }

  if (!entry) return null;
  const open = normalizeHHMM(entry.open);
  const close = normalizeHHMM(entry.close);
  if (!open || !close) return null;
  if (open === close) return true; // 24 hours
  if (close < open) {
    // Overnight schedule (e.g. 17:00 - 02:00)
    return checkTime >= open;
  }
  return checkTime >= open && checkTime < close;
}

export function computeDayWarnings(params: {
  date: string;
  stops: ReadonlyArray<PlannerStop>;
  legs: ReadonlyArray<RouteLeg>;
  totals: DayTotals;
  dailyBudgetPhp?: number | null;
}): DayWarnings {
  const { date, stops, legs, totals, dailyBudgetPhp } = params;
  const byStopId: Record<number, StopWarning[]> = {};
  const byLegId: Record<string, StopWarning[]> = {};
  const dayWarnings: StopWarning[] = [];

  for (const stop of stops) {
    const open = isOpenDuringSlot(stop.business?.hours, date, stop.slot);
    if (open === false) {
      const dayIndex = new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay();
      const dayName = weekdays[dayIndex];
      const hrs = stop.business?.hours?.[dayName];
      const hoursText =
        hrs?.open && hrs?.close ? ` (${hrs.open}–${hrs.close})` : "";
      const warning: StopWarning = {
        kind: "closed",
        stopId: stop.activity.activity_id,
        message: `May be closed for ${formatSlotLabel(stop.slot)}${hoursText}`,
      };
      byStopId[stop.activity.activity_id] = [warning];
      dayWarnings.push(warning);
    }
  }

  for (const leg of legs) {
    if (leg.durationSeconds > LONG_LEG_WARNING_SECONDS) {
      const minutes = Math.round(leg.durationSeconds / 60);
      const warning: StopWarning = {
        kind: "long-leg",
        legId: leg.id,
        minutes,
        message: `Long ${leg.profile === "walking" ? "walk" : "drive"}: ${formatDuration(leg.durationSeconds)}`,
      };
      byLegId[leg.id] = [warning];
      dayWarnings.push(warning);
    }
  }

  if (
    typeof dailyBudgetPhp === "number" &&
    dailyBudgetPhp > 0 &&
    totals.estimatedSpendPhp > dailyBudgetPhp
  ) {
    const over = totals.estimatedSpendPhp - dailyBudgetPhp;
    dayWarnings.push({
      kind: "over-budget",
      estimatedSpendPhp: totals.estimatedSpendPhp,
      budgetPhp: dailyBudgetPhp,
      message: `Over daily budget by ${formatPhp(over)}`,
    });
  }

  return { byStopId, byLegId, dayWarnings };
}

export function filterAndSortBusinesses(
  businesses: ReadonlyArray<Business>,
  options: {
    query?: string;
    group?: CategoryGroup | "All";
    sort?: SortOption;
    anchor?: LatLng | null;
    excludeIds?: ReadonlySet<number>;
  } = {},
): SearchResultItem[] {
  const {
    query = "",
    group = "All",
    sort = "nearest",
    anchor = null,
    excludeIds,
  } = options;
  const needle = query.trim().toLowerCase();

  const items: SearchResultItem[] = [];
  for (const business of businesses) {
    if (excludeIds?.has(business.id)) continue;
    const groups = getBusinessGroups(business);
    if (group !== "All" && !groups.includes(group)) continue;

    if (needle) {
      const haystack = [
        business.name,
        business.location.address,
        business.description ?? "",
        ...categories(business),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(needle)) continue;
    }

    const coords = businessCoords(business);
    const distanceMeters =
      anchor && coords ? Math.round(haversineMeters(anchor, coords)) : null;

    items.push({ business, distanceMeters, groups });
  }

  items.sort((a, b) => {
    if (sort === "nearest") {
      const da = a.distanceMeters ?? Number.POSITIVE_INFINITY;
      const db = b.distanceMeters ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      const rb = b.business.rating ?? -1;
      const ra = a.business.rating ?? -1;
      if (rb !== ra) return rb - ra;
      return a.business.name.localeCompare(b.business.name);
    }
    if (sort === "top-rated") {
      const ra = a.business.rating ?? -1;
      const rb = b.business.rating ?? -1;
      if (rb !== ra) return rb - ra;
      const da = a.distanceMeters ?? Number.POSITIVE_INFINITY;
      const db = b.distanceMeters ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      return a.business.name.localeCompare(b.business.name);
    }
    // cheapest
    const pa = a.business.priceRange?.min ?? Number.POSITIVE_INFINITY;
    const pb = b.business.priceRange?.min ?? Number.POSITIVE_INFINITY;
    if (pa !== pb) return pa - pb;
    const ra = a.business.rating ?? -1;
    const rb = b.business.rating ?? -1;
    if (rb !== ra) return rb - ra;
    return a.business.name.localeCompare(b.business.name);
  });

  return items;
}

export function directionsUrl(coords: LatLng): string {
  return `https://maps.apple.com/?daddr=${coords.lat},${coords.lng}`;
}

export function reorderList<T>(
  items: ReadonlyArray<T>,
  fromIndex: number,
  toIndex: number,
): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

const ORDER_PREFIX = "te_planner_order_";
const PREFS_PREFIX = "te_planner_prefs_";

export function loadPlanOrder(planId: number): Record<string, number[]> {
  try {
    const raw = localStorage.getItem(`${ORDER_PREFIX}${planId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function savePlanOrder(
  planId: number,
  order: Record<string, number[]>,
): void {
  try {
    localStorage.setItem(`${ORDER_PREFIX}${planId}`, JSON.stringify(order));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function loadPlanPrefs(planId: number): PlannerPrefs {
  try {
    const raw = localStorage.getItem(`${PREFS_PREFIX}${planId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function savePlanPrefs(planId: number, prefs: PlannerPrefs): void {
  try {
    localStorage.setItem(`${PREFS_PREFIX}${planId}`, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / private mode errors
  }
}
