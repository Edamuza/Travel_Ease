import type { Activity, Business, Plan, categoryGroups } from "../domain";

export type CategoryGroup = (typeof categoryGroups)[number];

export const PLANNER_SLOTS = [
  "breakfast",
  "morning",
  "lunch",
  "afternoon",
  "dinner",
] as const;

export type SlotName = (typeof PLANNER_SLOTS)[number] | "lodging";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface PlannerAccommodation {
  business_id: number;
  name: string;
  lat?: number | null;
  lng?: number | null;
}

export interface PlannerPlan extends Plan {
  title?: string;
  slots?: number | null;
  max_slots?: number | null;
  description?: string | null;
  location?: string | null;
  accommodation?: PlannerAccommodation | null;
}

export interface PlannerActivity extends Activity {
  lat?: number | null;
  lng?: number | null;
  location?: string | null;
  budget_range?: string | null;
  is_priority?: boolean;
  business?: {
    business_id?: number;
    name: string;
    latitude?: number | null;
    longtitude?: number | null;
  } | null;
}

export interface PlannerStop {
  activity: PlannerActivity;
  business?: Business;
  name: string;
  coords: LatLng | null;
  slot: SlotName | null;
  isLodging: boolean;
  /** 1-based visit number on the day (0 for lodging-only rows) */
  visitNumber: number;
}

export interface PlannerLodging {
  businessId: number;
  name: string;
  coords: LatLng | null;
  business?: Business;
}

export interface PlannerDay {
  date: string;
  dayNumber: number;
  label: string;
  stops: PlannerStop[];
}

export type RouteProfile = "driving" | "walking";

export interface RoadRoutePayload {
  distance: number;
  duration: number;
  distanceFormatted?: string;
  durationFormatted?: string;
  geometry?: {
    type?: string;
    coordinates?: [number, number][];
  } | null;
}

export interface RouteLeg {
  id: string;
  fromStopId: number;
  toStopId: number;
  from: LatLng;
  to: LatLng;
  profile: RouteProfile;
  distanceMeters: number;
  durationSeconds: number;
  /** Leaflet [lat, lng] polyline vertices */
  geometry: [number, number][];
  source: "straight" | "road";
}

export interface DayTotals {
  distanceMeters: number;
  durationSeconds: number;
  estimatedSpendPhp: number;
  pricedStops: number;
  totalStops: number;
  drivingSeconds: number;
  walkingSeconds: number;
}

export type StopWarning =
  | {
      kind: "closed";
      stopId: number;
      message: string;
    }
  | {
      kind: "long-leg";
      legId: string;
      minutes: number;
      message: string;
    }
  | {
      kind: "over-budget";
      estimatedSpendPhp: number;
      budgetPhp: number;
      message: string;
    };

export interface DayWarnings {
  byStopId: Record<number, StopWarning[]>;
  byLegId: Record<string, StopWarning[]>;
  dayWarnings: StopWarning[];
}

/** "nearest" measures from the day's last stop; "near-me" from the Traveler's own position. */
export type SortOption = "nearest" | "near-me" | "top-rated" | "cheapest";

export type SheetDetent = "peek" | "half" | "full";

export interface PlannerPrefs {
  dailyBudgetPhp?: number | null;
  partySize?: number;
}

export interface SearchResultItem {
  business: Business;
  distanceMeters: number | null;
  groups: CategoryGroup[];
}
