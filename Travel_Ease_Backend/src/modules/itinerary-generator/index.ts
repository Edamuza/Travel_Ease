import type { TripRequest } from '../../schemas/tripRequest.js';
import { Prisma, type business as BusinessRow, type category } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { positiveSetting } from './config.js';
import { getZoneForCoordinates } from '../../services/zoneService.js';
import { categoryLinks, formatBusinessListItemDetailed, publicBusinessStatus } from '../../services/businessService.js';
import { invalidateGroupedPlansCache } from '../travel-plan/controllers/allPlans.js';
import { invalidateUserPlansCache } from '../travel-plan/controllers/fetchPlans.js';

function windowMinutes(start: string, end: string) {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  return { start: minutes(start), end: minutes(end) };
}

const slots = [
  { slot: 'lodging', window: null, categories: ['accommodation'] },
  { slot: 'breakfast', window: windowMinutes('07:00', '09:30'), categories: ['food_drinks'] },
  { slot: 'morning', window: windowMinutes('09:00', '12:00'), categories: ['tours_activities'] },
  { slot: 'lunch', window: windowMinutes('11:30', '13:30'), categories: ['food_drinks'] },
  { slot: 'afternoon', window: windowMinutes('13:30', '17:30'), categories: ['tours_activities', 'shopping_souvenirs'] },
  { slot: 'dinner', window: windowMinutes('18:00', '21:00'), categories: ['food_drinks'] },
] satisfies { slot: string; window: ReturnType<typeof windowMinutes> | null; categories: category[] }[];

type Interest = NonNullable<TripRequest['interests']>[number];

// Interests map to subcategory names. A matching Candidate ranks ahead of
// higher-rated ones in its Slot; without interests the ranking is unchanged.
const interestSubcategories: Record<Interest, string[]> = {
  food: ['Restaurants & Cafés', 'Cafés', 'Bars & Pubs'],
  nature: ['Nature & Adventure'],
  adventure: ['Nature & Adventure', 'Theme Parks & Attractions'],
  culture: ['Cultural & Heritage Tours', 'Local Crafts & Artisans'],
  relax: ['Spas & Massage', 'Wellness Retreats / Yoga', 'Cafés'],
};

// "relax" also opens the afternoon to spas and retreats, which live under
// wellness_medical next to pharmacies, so they are admitted by subcategory.
const relaxAfternoonSubcategories = ['Spas & Massage', 'Wellness Retreats / Yoga'];

async function publicBusinesses(destination: string) {
  // Prisma cannot trim the stored city. Narrow in SQL, then require exact trimmed equality.
  const city = destination.trim().toLowerCase();
  const businesses = await prisma.business.findMany({
    where: { status: publicBusinessStatus, city: { contains: city.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } },
    omit: { latitude: true, longtitude: true, rating: true },
    include: { business_category: { ...categoryLinks, orderBy: { subcategory_id: 'asc' } }, business_hours: true },
    orderBy: { business_id: 'asc' },
  });
  const matches = businesses.filter(b => b.city?.trim().toLowerCase() === city);
  if (!matches.length) return [];

  // Prisma rejects non-finite floats and reads numeric NaN as zero. Normalize
  // these columns in PostgreSQL before they reach Prisma's scalar decoder.
  type RankingFields = Pick<BusinessRow, 'business_id' | 'latitude' | 'longtitude' | 'rating'>;
  const fields = await prisma.$queryRaw<RankingFields[]>`
    SELECT business_id,
      CASE WHEN abs(latitude) < 'Infinity'::float8 THEN latitude END AS latitude,
      CASE WHEN abs(longtitude) < 'Infinity'::float8 THEN longtitude END AS longtitude,
      NULLIF(rating, 'NaN'::numeric) AS rating
    FROM business WHERE business_id = ANY(${matches.map(b => b.business_id)}::int[])`;
  const byId = new Map(fields.map(row => [row.business_id, row]));
  return matches.flatMap(b => {
    const ranking = byId.get(b.business_id);
    return ranking ? [{ ...b, ...ranking }] : [];
  });
}

type Business = Awaited<ReturnType<typeof publicBusinesses>>[number];

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Prisma maps SQL TIME to a UTC Date; these are local wall-clock minutes.
const wallMinutes = (time: Date) => time.getUTCHours() * 60 + time.getUTCMinutes();
const minimumVisitMinutes = 60;

function openDuring(business: Business, weekday: number, window: ReturnType<typeof windowMinutes>) {
  // MVP data gap: no hours recorded means unknown, not closed. Honor partial weekly schedules.
  if (!business.business_hours.length) return true;
  return business.business_hours.some(({ day_of_week, open_time, close_time }) => {
    if (!open_time || !close_time) return false;
    const name = day_of_week?.trim().toLowerCase();
    const day = weekdays.findIndex(d => name === d || name === d.slice(0, 3));
    const open = wallMinutes(open_time);
    const close = wallMinutes(close_time);
    if (open === close) return day === weekday;
    const overlaps = (start: number, end: number) =>
      Math.min(end, window.end) - Math.max(start, window.start) >= minimumVisitMinutes;
    if (day === weekday) return overlaps(open, close < open ? 1440 : close);
    return close < open && day === (weekday + 6) % 7 && overlaps(0, close);
  });
}

// Prices are per person in PHP. Unknown prices cannot prove a capped trip fits.
function price(business: Business) {
  return business.min_price ?? business.max_price ?? Infinity;
}

function ratingOf(business: Business) {
  const rating = business.rating?.toNumber();
  return rating !== undefined && Number.isFinite(rating) ? rating : -Infinity;
}

function compare(a: number, b: number) {
  return a === b ? 0 : a < b ? -1 : 1;
}

function hasCoordinates(b: Business): b is Business & { latitude: number; longtitude: number } {
  return Number.isFinite(b.latitude) && Number.isFinite(b.longtitude) &&
    !(b.latitude === 0 && b.longtitude === 0);
}

// The haversine term preserves great-circle distance order without needing kilometers.
function distanceOrder(place: Business, lodging: Business) {
  if (!hasCoordinates(place) || !hasCoordinates(lodging)) return Infinity;
  const radians = Math.PI / 180;
  const lat = (place.latitude - lodging.latitude) * radians;
  const lng = (place.longtitude - lodging.longtitude) * radians;
  return Math.sin(lat / 2) ** 2 + Math.cos(place.latitude * radians) *
    Math.cos(lodging.latitude * radians) * Math.sin(lng / 2) ** 2;
}

function schedule(trip: TripRequest, businesses: Business[], minimum: number) {
  const wanted = new Set((trip.interests ?? []).flatMap(i => interestSubcategories[i]));
  const relax = trip.interests?.includes('relax') ?? false;
  const matchesInterest = (b: Business) =>
    b.business_category.some(({ subcategory }) => subcategory && wanted.has(subcategory.subcategory_name));
  const dailyPools = [];
  for (let time = Date.parse(trip.startDate); time <= Date.parse(trip.endDate); time += 86400000) {
    const day = new Date(time);
    const pools = slots.map(({ slot, categories, window }) => {
      // Issue #12: defer party-size filtering until Businesses have a capacity field.
      const candidates = businesses.flatMap(business => {
        if (trip.budgetMax !== undefined && price(business) > trip.budgetMax) return [];
        if (window && !openDuring(business, day.getUTCDay(), window)) return [];
        const match = business.business_category.find(({ subcategory }) =>
          subcategory && (categories.some(c => c === subcategory.main_category) ||
            (relax && slot === 'afternoon' && relaxAfternoonSubcategories.includes(subcategory.subcategory_name))));
        return match?.subcategory ? [{ business, category: match.subcategory.subcategory_name }] : [];
      });
      const cheapest = candidates.reduce((min, c) => Math.min(min, price(c.business)), Infinity);
      return { slot, candidates, cheapest };
    });
    // Gate before ranking: each Candidate must fit alongside the cheapest
    // possible choices in every other Slot, regardless of pick order.
    const floor = pools.reduce((sum, pool) => sum + pool.cheapest, 0);
    const spare = trip.budgetMax === undefined ? Infinity : trip.budgetMax - floor;
    if (pools.some(({ candidates, cheapest }) =>
      candidates.filter(c => price(c.business) <= cheapest + spare).length < minimum)) return null;
    const [lodging, ...otherSlots] = pools;
    dailyPools.push({ date: day.toISOString().slice(0, 10), lodging, otherSlots, spare });
  }

  // One lodging must fit even on the day with the least spare budget.
  const lodging = dailyPools[0].lodging;
  const lodgingLimit = lodging.cheapest + Math.min(...dailyPools.map(day => day.spare));
  const hotels = lodging.candidates.filter(c => price(c.business) <= lodgingLimit);
  const hotel = hotels.sort(({ business: a }, { business: b }) =>
    compare(ratingOf(b), ratingOf(a)) || a.business_id - b.business_id)[0];

  const days = [];
  const visits = new Map<number, number>();
  const count = (b: Business) => visits.get(b.business_id) ?? 0;
  for (const day of dailyPools) {
    const picks = [{ slot: 'lodging', ...hotel }];
    let spare = trip.budgetMax === undefined ? Infinity : day.spare - (price(hotel.business) - day.lodging.cheapest);
    for (const { slot, candidates, cheapest } of day.otherSlots) {
      const affordable = candidates.filter(c => price(c.business) <= cheapest + spare);
      affordable.sort(({ business: a }, { business: b }) =>
        count(a) - count(b) || Number(matchesInterest(b)) - Number(matchesInterest(a)) ||
        compare(ratingOf(b), ratingOf(a)) ||
        compare(distanceOrder(a, hotel.business), distanceOrder(b, hotel.business)) || a.business_id - b.business_id);
      const { business, category } = affordable[0];
      visits.set(business.business_id, count(business) + 1);
      picks.push({ slot, business, category });
      if (trip.budgetMax !== undefined) spare -= price(business) - cheapest;
    }
    days.push({ date: day.date, picks });
  }
  return days;
}

export async function generateDraft(trip: TripRequest, userId: number) {
  const minimum = positiveSetting('GENERATOR_MIN_PER_SLOT', 15);
  const days = schedule(trip, await publicBusinesses(trip.destination), minimum);
  if (!days) return null;

  const zones = new Map<number, number | null>();
  for (const { picks } of days) {
    for (const { business } of picks) {
      if (zones.has(business.business_id)) continue;
      const zone = hasCoordinates(business)
        ? await getZoneForCoordinates(business.latitude, business.longtitude) : null;
      zones.set(business.business_id, zone);
    }
  }

  const saved = await prisma.$transaction(async tx => {
    // Lock only the chosen Businesses. A concurrent rejection or deletion must
    // finish before this recheck or wait until the Draft has committed.
    const selected = await tx.$queryRaw<{ business_id: number }[]>`
      SELECT business_id FROM business
      WHERE business_id IN (${Prisma.join([...zones.keys()])})
        AND status::text IN (${Prisma.join(publicBusinessStatus.in)})
      ORDER BY business_id FOR SHARE`;
    if (selected.length !== zones.size) return null;

    return tx.travel_plan.create({
      data: {
        name: `${trip.destination} · ${trip.startDate}`, location: trip.destination,
        start_date: new Date(trip.startDate), end_date: new Date(trip.endDate),
        status: 'Draft', user_id: userId, max_slots: trip.partySize,
        participant: { create: { user_id: userId, role: 'Admin', status: true } },
        activity: { createMany: { data: days.flatMap(({ date, picks }, day) =>
          picks.map(({ slot, business }, position) => ({
            user_id: userId, business_id: business.business_id, name: business.name,
            lat: business.latitude, lng: business.longtitude, city: business.city,
            zone_id: zones.get(business.business_id),
            target_date: new Date(date), is_accommodation: slot === 'lodging',
            notes: slot, sort_order: day * slots.length + position + 1,
          }))
        ) } },
      },
      include: { activity: { select: { activity_id: true }, orderBy: { sort_order: 'asc' } } },
    });
  });
  if (!saved) return null;
  await Promise.all([invalidateUserPlansCache(userId), invalidateGroupedPlansCache(userId)]);

  return {
    plan: { id: saved.travel_plan_id, name: saved.name, start_date: trip.startDate,
      end_date: trip.endDate, status: saved.status },
    days: days.map(({ date, picks }, day) => ({
      date,
      slots: picks.map(({ slot, business, category }, position) => {
        const { id, name, media, rating, location } = formatBusinessListItemDetailed(business);
        return {
          slot, activityId: saved.activity[day * slots.length + position].activity_id,
          business: { id, name, cover: media.cover, category, rating, location },
        };
      }),
    })),
    rankedWithoutAI: true,
  };
}
