import type { businessApi } from "../services/api";

export type Business = Pick<
  Awaited<ReturnType<typeof businessApi.getBusiness>>,
  | "id"
  | "name"
  | "hours"
  | "description"
  | "media"
  | "categories"
  | "priceRange"
  | "location"
  | "rating"
>;
export interface Plan {
  id: number;
  name: string;
  /** The owner. A plan read on its own carries it; the trip lists may not. */
  user_id?: number;
  start_date: string | null;
  end_date: string | null;
  status: string;
  accommodation?: { business_id: number; name: string } | null;
}
export interface Activity {
  activity_id: number;
  business_id: number | null;
  name: string | null;
  notes: string | null;
  target_date: string | null;
  sort_order: number;
  business?: { name: string } | null;
}
export interface TripRequest {
  destination: "Tagaytay City";
  startDate: string;
  endDate: string;
  budgetMax?: number;
  partySize: number;
  interests: ("food" | "nature" | "adventure" | "culture" | "relax")[];
  travelerType: "local" | "international" | "not_stated";
}
export interface Draft {
  plan: Plan;
  days: {
    date: string;
    slots: {
      slot:
        | "lodging"
        | "breakfast"
        | "morning"
        | "lunch"
        | "afternoon"
        | "dinner";
      activityId: number;
      business: Pick<Business, "id" | "name" | "rating"> & {
        category: string | null;
        cover: string | null;
      };
    }[];
  }[];
}
const php = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});
export const money = php.format;
export function price(range: Business["priceRange"]) {
  if (!range) return null;
  return range.min === range.max
    ? money(range.min)
    : `${money(range.min)} – ${money(range.max)}`;
}
export const categories = (business: Business) =>
  business.categories
    .map((c) => c.name)
    .filter((name) => name && name !== "Unknown");
export function coordinates({
  location: { lat, lng },
}: Business): [number, number] | null {
  return lat && lng && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? [Number(lat), Number(lng)]
    : null;
}

// Plan dates are calendar dates, not instants in the device time zone.
export const datePart = (value?: string | null) => value?.slice(0, 10) || "";
const manila = "Asia/Manila";
export const today = (now = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: manila }).format(now);
export function offset(date: string, days: number) {
  const value = new Date(date);
  value.setUTCDate(value.getUTCDate() + days);
  return datePart(value.toISOString());
}
export function dayLabel(date: string, year = false) {
  return new Date(datePart(date)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: year ? undefined : "short",
    month: "short",
    day: "numeric",
    year: year ? "numeric" : undefined,
  });
}
export function planDates(plan: Plan) {
  const from = datePart(plan.start_date),
    to = datePart(plan.end_date);
  if (!from) return "Dates not set";
  return !to || from === to
    ? dayLabel(from, true)
    : `${dayLabel(from, true)} – ${dayLabel(to, true)}`;
}
export function timeline(plan: Plan, activities: Activity[]) {
  const groups = new Map<string, Activity[]>();
  // Do not expand years of empty rows for unusually long legacy plans.
  const start = datePart(plan.start_date),
    end = datePart(plan.end_date) || start;
  for (
    let date = start;
    date && date <= end && groups.size < 366;
    date = offset(date, 1)
  )
    groups.set(date, []);
  for (const activity of activities) {
    const key = datePart(activity.target_date);
    const group = groups.get(key) ?? [];
    group.push(activity);
    groups.set(key, group);
  }
  return [...groups]
    .sort(([a], [b]) => (a || "z").localeCompare(b || "z"))
    .map(([date, items]) => ({
      date,
      items: items.sort((a, b) => a.sort_order - b.sort_order),
    }));
}
export const weekdays = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
export function hoursNow(hours: Business["hours"], now: Date) {
  const index = new Date(today(now)).getUTCDay();
  const day = weekdays[index];
  const time = now.toLocaleTimeString("en-GB", {
    timeZone: manila,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const { open, close } = hours[day] ?? {};
  const prev = hours[weekdays[(index + 6) % 7]];
  const overnight =
    prev?.open && prev.close && prev.close < prev.open && time < prev.close;
  const active =
    overnight ||
    (open &&
      close &&
      (open === close || (time >= open && (close < open || time < close))));
  return {
    day,
    label: active
      ? "Open now"
      : hours[day]
        ? "Closed now"
        : "Hours unavailable",
  };
}
export const categoryGroups = ["Eat & drink", "Stay", "Nature", "Culture", "Shopping", "Wellness", "Services"] as const;
export function groupCategory(name:string):typeof categoryGroups[number] {
  if (/food|restaurant|dining|caf[eé]|coffee|bars|pubs|eat & drink/i.test(name)) return "Eat & drink";
  if (/hotel|accommodation|resort|stay|lodging/i.test(name)) return "Stay";
  if (/culture|cultural|heritage|museum|artisans|theme park|attraction/i.test(name)) return "Culture";
  if (/nature|adventure|park|outdoor/i.test(name)) return "Nature";
  if (/shop|pasalubong|souvenir|store|market/i.test(name)) return "Shopping";
  if (/spa\b|spas|massage|wellness|yoga|pharmac/i.test(name)) return "Wellness";
  return "Services";
}

// Only rewrite generator titles, never custom names or persisted values.
export function planTitle(plan:Plan){
  const start=datePart(plan.start_date), end=datePart(plan.end_date);
  if (!start || plan.name!==`Tagaytay City · ${start}`) return plan.name;
  const label = (date:string)=>new Date(date).toLocaleDateString("en-US",{timeZone:"UTC",month:"short",day:"numeric"});
  const until = !end || end===start ? "" : `–${end.slice(0,7)===start.slice(0,7) ? Number(end.slice(-2)) : label(end)}`;
  return `Tagaytay · ${label(start)}${until}`;
}
