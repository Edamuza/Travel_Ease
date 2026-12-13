import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessStatus } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import travelPlanRoutes from '../src/routes/travelPlanRoutes.js';
import businessRoutes from '../src/routes/businessRoutes.js';
import trafficRoutes from '../src/routes/trafficRoutes.js';
import { cleanupTestData, createTestUser } from './setup.js';

// Routes construct the limiter at import time. Keep counters local to this test process.
vi.hoisted(() => {
  vi.stubEnv('REDIS_ENABLED', 'false');
  vi.stubEnv('GENERATE_RATE_LIMIT_MAX', '2');
  vi.stubEnv('GENERATE_RATE_LIMIT_WINDOW_MS', '60000');
});
afterAll(() => vi.unstubAllEnvs());

const app = express();
app.use(express.json());
app.use('/api/travel_plan', travelPlanRoutes);
app.use('/api/business', businessRoutes);
app.use('/api/traffic', trafficRoutes);
const endpoint = '/api/travel_plan/generate';
const trip = {
  destination: 'Tagaytay City', startDate: '2030-06-03', endDate: '2030-06-04',
  partySize: 2, budgetMax: 3000, interests: ['food', 'nature'], travelerType: 'local',
};
const categories = {
  accommodation: 'Hotels & Resorts', food_drinks: 'Restaurants & Cafés', tours_activities: 'Nature & Adventure',
};

async function business(main_category: keyof typeof categories, name: string, options: {
  status?: BusinessStatus; rating?: number | null; lat?: number; lng?: number; city?: string; min?: number;
  open?: string; close?: string; days?: string[];
} = {}) {
  const category = { main_category, subcategory_name: categories[main_category] };
  return prisma.business.create({ data: {
    name, city: options.city ?? 'Tagaytay City', status: options.status ?? 'APPROVED',
    latitude: options.lat ?? 14.1, longtitude: options.lng ?? 120.94,
    rating: options.rating === undefined ? 4 : options.rating,
    min_price: options.min ?? 100,
    business_category: { create: { subcategory: { connectOrCreate: {
      where: { main_category_subcategory_name: category }, create: category,
    } } } },
    business_hours: { create: (options.days ?? ['Monday', 'Tuesday']).map(day_of_week => ({
      day_of_week,
      open_time: new Date(`1970-01-01T${options.open ?? '00:00'}:00Z`),
      close_time: new Date(`1970-01-01T${options.close ?? '23:59'}:00Z`),
    })) },
  } });
}

let traveler: Awaited<ReturnType<typeof createTestUser>>;
const generate = (body: object = trip) => request(app).post(endpoint).set('Authorization', `Bearer ${traveler.token}`).send(body);
const get = (path: string) => request(app).get(`/api/travel_plan/${path}`).set('Authorization', `Bearer ${traveler.token}`).expect(200);

// Seed before any generation: the zone service caches its first polygon lookup.
beforeAll(async () => {
  const zone = await prisma.zone.create({ data: {
    zone_name: 'Generator test zone', centroid_lat: 14.1, centroid_lng: 120.94,
    boundary_coordinates: [
      { lat: 14, lng: 120.9 }, { lat: 14.2, lng: 120.9 },
      { lat: 14.2, lng: 121 }, { lat: 14, lng: 121 },
    ],
  } });
  return async () => { await prisma.zone.delete({ where: { zone_id: zone.zone_id } }); };
});

beforeEach(async () => {
  await cleanupTestData();
  traveler = await createTestUser();
  vi.stubEnv('GENERATOR_MIN_PER_SLOT', '1');
});
afterEach(async () => {
  await cleanupTestData();
});

it('creates an owned Draft with one real public Business per Slot each day', async () => {
  await business('accommodation', 'Hotel', { status: 'LGU_REGISTERED' });
  await business('food_drinks', 'Café');
  await business('tours_activities', 'Park');
  expect((await get('plans')).body.data).toEqual([]);
  const { body } = await generate().expect(201);
  expect(body.rankedWithoutAI).toBe(true);
  expect(body.plan).toMatchObject({
    id: expect.any(Number), name: expect.any(String), status: 'Draft',
    start_date: '2030-06-03', end_date: '2030-06-04',
  });
  expect((await get('plans')).body.data).toMatchObject([{ id: body.plan.id, status: 'Draft' }]);
  expect((await get(`plans/${body.plan.id}`)).body.user_id).toBe(traveler.user.user_id);
  const { body: activities } = await get(`activities/${body.plan.id}`);
  expect(activities).toHaveLength(12);
  expect(body.days).toMatchObject([{ date: '2030-06-03' }, { date: '2030-06-04' }]);
  const ids = new Set<number>();
  for (const day of body.days) {
    expect(day.slots.map((item: { slot: string }) => item.slot)).toEqual([
      'lodging', 'breakfast', 'morning', 'lunch', 'afternoon', 'dinner',
    ]);
    expect(day.slots.map((item: { business: { name: string } }) => item.business.name))
      .toEqual(['Hotel', 'Café', 'Park', 'Café', 'Park', 'Café']);
    for (const { activityId, business } of day.slots) {
      ids.add(activityId);
      const detail = await request(app).get(`/api/business/fetch_business/${business.id}`).expect(200);
      expect(['LGU_REGISTERED', 'APPROVED']).toContain(detail.body.status);
      expect(business).toEqual({
        id: detail.body.id, name: detail.body.name, cover: null, category: detail.body.categories[0].name,
        rating: 4, location: { lat: 14.1, lng: 120.94, address: 'Tagaytay City' },
      });
      expect(activities).toContainEqual(expect.objectContaining({
        activity_id: activityId, business_id: business.id, target_date: `${day.date}T00:00:00.000Z`,
      }));
    }
  }
  expect(ids.size).toBe(12);
});

it('requires authentication before evaluating the Trip Request', async () => {
  await request(app).post(endpoint).send(trip).expect(401);
});

it.each([
  { startDate: '2030-02-30' }, { endDate: '2030-06-02' }, { endDate: '2030-06-10' },
  { budgetMax: 1.5 }, { budgetMax: -1 }, { partySize: 0 }, { travelerType: 'foreign' },
  { partySize: undefined }, { partySize: 1.5 }, { partySize: 51 },
  { nationality: 'PH' }, { interests: ['unknown'] }, { destination: '' },
])('rejects an invalid Trip Request: %j', async invalid => {
  await generate({ ...trip, ...invalid }).expect(400);
});

it('keeps one top-rated lodging and the same distance anchor across days', async () => {
  await business('accommodation', 'Motel', { rating: 2 });
  await business('accommodation', 'First hotel', { rating: 5 });
  await business('accommodation', 'Other hotel', { rating: 5, lng: 121 });
  await business('food_drinks', 'Far', { lng: 121 });
  await business('food_drinks', 'Near');
  await business('food_drinks', 'Between', { lng: 120.97 });
  await business('tours_activities', 'Park');
  const { body } = await generate().expect(201);
  for (const day of body.days) {
    expect(day.slots[0].business.name).toBe('First hotel');
    expect(day.slots[1].business.name).toBe('Near');
    expect(day.slots[3].business.name).toBe('Between');
    expect(day.slots[5].business.name).toBe('Far');
  }
});

it('accepts one continuous hour in each Slot, all-day hours, and lodging regardless of hours', async () => {
  const days = [' mON '];
  await business('accommodation', 'Hotel', { days: ['Tuesday'] });
  await business('food_drinks', 'Too short', { days: ['Monday'], open: '08:00', close: '08:59', rating: 5 });
  await business('food_drinks', 'Breakfast', { days, open: '08:30', close: '10:00' });
  await business('food_drinks', 'All day', { days: [' Monday '], close: '00:00', rating: 3 });
  await business('food_drinks', 'Dinner', { days, open: '18:30', close: '21:00' });
  await business('tours_activities', 'Morning', { days, open: '11:00', close: '12:00' });
  await business('tours_activities', 'Afternoon', { days, open: '16:30', close: '18:00' });
  const { body } = await generate({ ...trip, endDate: trip.startDate }).expect(201);
  expect(body.days[0].slots.map((s: { business: { name: string } }) => s.business.name))
    .toEqual(['Hotel', 'Breakfast', 'Morning', 'All day', 'Afternoon', 'Dinner']);
});

it('allows missing hours but budgets one hotel against the more expensive second day', async () => {
  await business('accommodation', 'Deluxe', { min: 800, rating: 5 });
  await business('accommodation', 'Simple', { min: 500 });
  await business('food_drinks', 'Monday special', { days: ['Monday'], min: 100, rating: 5 });
  await business('food_drinks', 'No hours', { days: [], min: 200 });
  await business('tours_activities', 'Park');
  const { body } = await generate({ ...trip, budgetMax: 1300 }).expect(201);
  expect(body.days[0].slots[0].business.name).toBe('Simple');
  expect(body.days[1].slots[0].business.name).toBe('Simple');
  expect(body.days[1].slots[1].business.name).toBe('No hours');
});

it('limits generation per Traveler, not per IP, and tells the caller when to retry', async () => {
  await business('accommodation', 'Hotel');
  await business('food_drinks', 'Café');
  await business('tours_activities', 'Park');
  await generate().expect(201);
  await generate().expect(201);
  const blocked = await generate().expect(429);
  expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(60);
  expect((await get('plans')).body.data).toHaveLength(2);
  const other = await createTestUser();
  await request(app).post(endpoint).set('Authorization', `Bearer ${other.token}`).send(trip).expect(201);
});

it('matches trimmed city names case-insensitively but never by substring', async () => {
  await business('accommodation', 'Hotel', { city: ' Tagaytay City  ' });
  await business('food_drinks', 'Café');
  await business('tours_activities', 'Park');
  await generate({ ...trip, destination: 'Tagaytay' }).expect(422);
  const { body } = await generate({ ...trip, destination: '  tagaytay CITY ' }).expect(201);
  expect(body.plan.name).toBe('tagaytay CITY · 2030-06-03');
});

it('ranks a zero rating ahead of unrated lodging and meal Candidates', async () => {
  await business('accommodation', 'Unrated hotel', { rating: null });
  await business('accommodation', 'Rated hotel', { rating: 0 });
  await business('food_drinks', 'Unrated café', { rating: null });
  await business('food_drinks', 'Rated café', { rating: 0, lng: 121 });
  await business('tours_activities', 'Park');
  const { body } = await generate().expect(201);
  expect(body.days[0].slots[0].business.name).toBe('Rated hotel');
  expect(body.days[0].slots[1].business.name).toBe('Rated café');
});

it('ignores (0,0) on either side of a distance tie-break', async () => {
  await business('accommodation', 'Unlocated', { lat: 0, lng: 0 });
  await business('food_drinks', 'First café', { lng: 121 });
  await business('food_drinks', 'Unknown location', { lat: 0, lng: 0 });
  await business('tours_activities', 'Park');
  const first = await generate().expect(201);
  expect(first.body.days[0].slots[1].business.name).toBe('First café');
  await business('accommodation', 'Located', { rating: 5, lat: 1, lng: 1 });
  const second = await generate().expect(201);
  expect(second.body.days[0].slots[1].business.name).toBe('First café');
});

it('reads each day in saved Slot order and summarizes the same lodging on the plan', async () => {
  await business('accommodation', 'Hotel');
  await business('food_drinks', 'Café');
  await business('tours_activities', 'Park');
  const { body } = await generate().expect(201);
  const { activityId, business: hotel } = body.days[0].slots[0];
  // Simulate a reordered first day whose insertion order no longer matches its display order.
  await prisma.activity.update({ where: { activity_id: activityId }, data: { sort_order: 20 } });
  const activities = await get(`activities/${body.plan.id}`);
  expect(activities.body.map((a: { sort_order: number }) => a.sort_order))
    .toEqual([2, 3, 4, 5, 6, 20, 7, 8, 9, 10, 11, 12]);
  const plan = await get(`plans/${body.plan.id}`);
  expect(plan.body.accommodation.business_id).toBe(hotel.id);
});

it('returns field-level validation errors when interests exceed five entries', async () => {
  const { body } = await generate({ ...trip, interests: Array(6).fill('food') }).expect(400);
  expect(body).toMatchObject({
    error: 'Validation failed', details: [{ field: 'interests', message: expect.any(String) }],
  });
});

it('makes generated Activities available for traffic zone lookups', async () => {
  await business('accommodation', 'Hotel');
  await business('food_drinks', 'Café');
  await business('tours_activities', 'Park');
  const { body } = await generate().expect(201);
  const traffic = await request(app).get('/api/traffic/alternative-suggestion')
    .set('Authorization', `Bearer ${traveler.token}`)
    .query({ origin_activity_id: body.days[0].slots[0].activityId,
      destination_activity_id: body.days[1].slots[5].activityId }).expect(200);
  expect(traffic.body.reason).toBe('Same zone');
});

it('does not save a Draft if a selected Business becomes private during generation', async () => {
  const hotel = await business('accommodation', 'Hotel');
  await business('food_drinks', 'Café');
  await business('tours_activities', 'Park');
  const { pending } = await prisma.$transaction(async tx => {
    // Readers still see APPROVED; hold the row until the generator tries to save it.
    await tx.$queryRaw`SELECT business_id FROM business WHERE business_id = ${hotel.business_id} FOR UPDATE`;
    await tx.business.update({ where: { business_id: hotel.business_id }, data: { status: 'REJECTED' } });
    const pending = generate().then(response => response);
    await vi.waitFor(async () => {
      const waiting = await tx.$queryRaw`SELECT pid FROM pg_locks
        WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
      expect(waiting).not.toHaveLength(0);
    }, { timeout: 3000 });
    return { pending };
  });
  expect((await pending).status).toBe(422);
  expect((await get('plans')).body.data).toEqual([]);
});

it('ranks non-finite database values as missing without losing otherwise eligible Businesses', async () => {
  const lodge = await business('accommodation', 'No rating');
  await prisma.$executeRaw`UPDATE business SET rating = 'NaN' WHERE business_id = ${lodge.business_id}`;
  await business('accommodation', 'Rated', { rating: 0 });
  const cafe = await business('food_drinks', 'No coordinates');
  await prisma.$executeRaw`UPDATE business SET latitude = 'Infinity', longtitude = 'NaN'
    WHERE business_id = ${cafe.business_id}`;
  await business('food_drinks', 'Located', { lng: 121 });
  await business('tours_activities', 'Park');
  const { body } = await generate().expect(201);
  const slots = body.days[0].slots;
  expect(slots[0].business.name).toBe('Rated');
  expect(slots[1].business.name).toBe('Located');
  expect(slots[3].business).toMatchObject({ name: 'No coordinates', location: { lat: null, lng: null } });
});

it.each([undefined, '0', 'invalid'])('gates a thin destination with minimum %s without a partial Draft', async minimum => {
  vi.stubEnv('GENERATOR_MIN_PER_SLOT', minimum);
  await business('accommodation', 'Hotel');
  await business('food_drinks', 'Café');
  await business('tours_activities', 'Park');
  const { body } = await generate().expect(422);
  expect(body).toMatchObject({ code: 'NOT_ENOUGH_PLACES', message: expect.any(String) });
  expect((await get('plans')).body.data).toEqual([]);
});

it('counts only public, in-city Candidates open for the Slot, including overnight hours', async () => {
  await business('accommodation', 'Hotel');
  await business('tours_activities', 'Park');
  await business('food_drinks', 'Late lunch', { open: '11:00' });
  await business('food_drinks', 'Not yet approved', { status: 'PENDING' });
  await business('food_drinks', 'Other city', { city: 'Manila' });
  await generate().expect(422);
  await business('food_drinks', 'Night café', { open: '22:00', close: '09:00' });
  const { body } = await generate({ ...trip, startDate: '2030-06-04' }).expect(201);
  expect(body.days[0].slots[1].business.name).toBe('Night café');
  expect(body.days[0].slots[3].business.name).toBe('Late lunch');
});

it('fits the whole day in the per-person PHP budget, reserving later Slots before ranking', async () => {
  await business('accommodation', 'Deluxe', { min: 900, rating: 5 });
  await business('accommodation', 'Simple', { min: 500 });
  await business('food_drinks', 'Bistro', { min: 100 });
  await business('tours_activities', 'Garden', { min: 100 });
  await generate({ ...trip, budgetMax: 999 }).expect(422);
  const { body } = await generate({ ...trip, budgetMax: 1000 }).expect(201);
  expect(body.days[0].slots[0].business.name).toBe('Simple');
  expect(body.days[1].slots[0].business.name).toBe('Simple');
});

it('ranks by rating then distance to lodging, using each available Business before repeats', async () => {
  await business('accommodation', 'Lodge');
  await business('food_drinks', 'Far', { lng: 121 });
  await business('food_drinks', 'Near', { lng: 120.95 });
  await business('food_drinks', 'Best', { rating: 4.9, lng: 121.1 });
  await business('tours_activities', 'Park');
  await business('tours_activities', 'Museum', { rating: 4.5 });
  await business('tours_activities', 'Garden', { rating: 3.7 });
  await business('tours_activities', 'Ranch', { rating: 3.5 });
  const first = await generate().expect(201);
  const second = await generate().expect(201);
  for (const { body } of [first, second]) {
    const names = body.days.flatMap((day: { slots: { business: { name: string } }[] }) =>
      day.slots.map(item => item.business.name));
    expect(names).toEqual([
      'Lodge', 'Best', 'Museum', 'Near', 'Park', 'Far',
      'Lodge', 'Best', 'Garden', 'Near', 'Ranch', 'Far',
    ]);
  }
});

it('reports the category that qualified a multi-category Business for its Slot', async () => {
  const lodge = await business('accommodation', 'Hotel café');
  const category = { main_category: 'food_drinks', subcategory_name: 'Cafés' } as const;
  await prisma.business_category.create({ data: {
    business: { connect: { business_id: lodge.business_id } },
    subcategory: { connectOrCreate: { where: { main_category_subcategory_name: category }, create: category } },
  } });
  await business('tours_activities', 'Park');
  const { body } = await generate().expect(201);
  expect(body.days[0].slots[0].business.category).toBe('Hotels & Resorts');
  expect(body.days[0].slots[1].business.category).toBe('Cafés');
});

it('checks the gate against feasible Candidates before earlier picks consume the budget', async () => {
  vi.stubEnv('GENERATOR_MIN_PER_SLOT', '2');
  await business('accommodation', 'Simple', { min: 500 });
  await business('accommodation', 'Scenic', { min: 600, rating: 5 });
  await business('food_drinks', 'Café', { min: 100 });
  await business('food_drinks', 'Bistro', { min: 200 });
  await business('tours_activities', 'Park');
  await generate({ ...trip, budgetMax: 1100 }).expect(422);
  await business('tours_activities', 'Trail');
  const { body } = await generate({ ...trip, budgetMax: 1100 }).expect(201);
  expect(body.days[0].slots[0].business.name).toBe('Scenic');
  expect(body.days[0].slots[1].business.name).toBe('Café');
});

async function place(main_category: 'tours_activities' | 'wellness_medical', subcategory_name: string,
  name: string, rating: number) {
  const category = { main_category, subcategory_name } as const;
  return prisma.business.create({ data: {
    name, city: 'Tagaytay City', status: 'APPROVED', latitude: 14.1, longtitude: 120.94, rating, min_price: 100,
    business_category: { create: { subcategory: { connectOrCreate: {
      where: { main_category_subcategory_name: category }, create: category,
    } } } },
  } });
}

const activitySlots = (body: { days: { slots: { slot: string; business: { name: string } }[] }[] }) =>
  body.days[0].slots.filter(s => s.slot === 'morning' || s.slot === 'afternoon').map(s => s.business.name);

it('ranks Candidates matching the Traveler\'s interests ahead of higher-rated ones', async () => {
  await business('accommodation', 'Hotel');
  await business('food_drinks', 'Café');
  await place('tours_activities', 'Theme Parks & Attractions', 'Top-rated theme park', 5);
  await place('tours_activities', 'Cultural & Heritage Tours', 'Glass museum', 3);
  const single = { ...trip, endDate: trip.startDate };

  const { body: noInterests } = await generate({ ...single, interests: [] }).expect(201);
  expect(activitySlots(noInterests)).toEqual(['Top-rated theme park', 'Glass museum']);

  const { body: culture } = await generate({ ...single, interests: ['culture'] }).expect(201);
  expect(activitySlots(culture)).toEqual(['Glass museum', 'Top-rated theme park']);
});

it('opens the afternoon to spas, never pharmacies, only when the Traveler wants to relax', async () => {
  await business('accommodation', 'Hotel');
  await business('food_drinks', 'Café');
  await place('tours_activities', 'Nature & Adventure', 'Ridge trail', 5);
  await place('wellness_medical', 'Spas & Massage', 'Hilltop spa', 3);
  await place('wellness_medical', 'Pharmacies', 'Corner pharmacy', 5);
  const single = { ...trip, endDate: trip.startDate };

  const { body: nature } = await generate({ ...single, interests: ['nature'] }).expect(201);
  expect(activitySlots(nature)).toEqual(['Ridge trail', 'Ridge trail']);

  const { body: relax } = await generate({ ...single, interests: ['relax'] }).expect(201);
  expect(activitySlots(relax)).toEqual(['Ridge trail', 'Hilltop spa']);
  expect(JSON.stringify(relax)).not.toContain('Corner pharmacy');
});
