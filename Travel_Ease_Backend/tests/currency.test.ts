import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import currencyRoutes from '../src/routes/currencyRoutes.js';
import userRoutes from '../src/routes/userRoutes.js';
import travelPlanRoutes from '../src/routes/travelPlanRoutes.js';
import {
  SUPPORTED_CURRENCIES,
  convertBudgetToPhp,
  expireExchangeRateCache,
  resetExchangeRateState,
  setExchangeRateFetcher,
  type UpstreamExchangeRateResponse,
} from '../src/services/exchangeRateService.js';
import { cleanupTestData, createTestUser } from './setup.js';

vi.hoisted(() => {
  vi.stubEnv('REDIS_ENABLED', 'false');
  vi.stubEnv('GENERATE_RATE_LIMIT_MAX', '100');
  vi.stubEnv('GENERATE_RATE_LIMIT_WINDOW_MS', '60000');
});

const FIXED_UPDATE_UNIX = 1765584000; // 2025-12-13T00:00:00.000Z

const FIXED_UPSTREAM_RESPONSE: UpstreamExchangeRateResponse = {
  result: 'success',
  time_last_update_unix: FIXED_UPDATE_UNIX,
  rates: {
    PHP: 1,
    USD: 0.02,
    EUR: 0.018,
    GBP: 0.015,
    JPY: 3.0,
    KRW: 26.0,
    CNY: 0.14,
    SGD: 0.026,
    AUD: 0.03,
    CAD: 0.027,
    // Unsupported currencies that must be excluded from the API response
    MXN: 0.35,
    THB: 0.68,
    BTC: 0.0000002,
  },
};

const app = express();
app.use(express.json());
app.use('/api/currency', currencyRoutes);
app.use('/api/user', userRoutes);
app.use('/api/travel_plan', travelPlanRoutes);

const categories = {
  accommodation: 'Hotels & Resorts',
  food_drinks: 'Restaurants & Cafés',
  tours_activities: 'Nature & Adventure',
} as const;

async function seedBusiness(
  main_category: keyof typeof categories,
  name: string,
  options: { min: number; rating?: number }
) {
  const category = { main_category, subcategory_name: categories[main_category] };
  return prisma.business.create({
    data: {
      name,
      city: 'Tagaytay City',
      status: 'APPROVED',
      latitude: 14.1,
      longtitude: 120.94,
      rating: options.rating ?? 4,
      min_price: options.min,
      business_category: {
        create: {
          subcategory: {
            connectOrCreate: {
              where: { main_category_subcategory_name: category },
              create: category,
            },
          },
        },
      },
      business_hours: {
        create: ['Monday', 'Tuesday'].map(day_of_week => ({
          day_of_week,
          open_time: new Date('1970-01-01T00:00:00Z'),
          close_time: new Date('1970-01-01T23:59:00Z'),
        })),
      },
    },
  });
}

afterAll(() => {
  setExchangeRateFetcher(null);
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  await resetExchangeRateState();
  setExchangeRateFetcher(async () => FIXED_UPSTREAM_RESPONSE);
});

afterEach(async () => {
  setExchangeRateFetcher(null);
  await resetExchangeRateState();
});

describe('GET /api/currency/rates', () => {
  it('returns supported-only rates with expected shape, Cache-Control header, and caches subsequent requests', async () => {
    const fetcher = vi.fn(async () => FIXED_UPSTREAM_RESPONSE);
    setExchangeRateFetcher(fetcher);

    const first = await request(app).get('/api/currency/rates').expect(200);

    expect(first.headers['cache-control']).toBe('public, max-age=3600');
    expect(first.body).toEqual({
      base: 'PHP',
      rates: {
        PHP: 1,
        USD: 0.02,
        EUR: 0.018,
        GBP: 0.015,
        JPY: 3.0,
        KRW: 26.0,
        CNY: 0.14,
        SGD: 0.026,
        AUD: 0.03,
        CAD: 0.027,
      },
      updatedAt: new Date(FIXED_UPDATE_UNIX * 1000).toISOString(),
      stale: false,
    });
    expect(Object.keys(first.body.rates).sort()).toEqual([...SUPPORTED_CURRENCIES].sort());
    expect(first.body.rates.MXN).toBeUndefined();
    expect(first.body.rates.THB).toBeUndefined();

    const second = await request(app).get('/api/currency/rates').expect(200);
    expect(second.body).toEqual(first.body);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('serves last good rates with stale: true when refresh fails after cache expiry', async () => {
    const okRes = await request(app).get('/api/currency/rates').expect(200);
    expect(okRes.body.stale).toBe(false);

    await expireExchangeRateCache();
    setExchangeRateFetcher(async () => {
      throw new Error('Upstream offline');
    });

    const staleRes = await request(app).get('/api/currency/rates').expect(200);
    expect(staleRes.headers['cache-control']).toBe('public, max-age=3600');
    expect(staleRes.body).toEqual({
      ...okRes.body,
      stale: true,
    });
  });

  it('during an outage shares one upstream request and waits 10 minutes before retrying', async () => {
    await request(app).get('/api/currency/rates').expect(200);
    await expireExchangeRateCache();

    let release!: () => void;
    const failing = vi.fn(
      () =>
        new Promise<UpstreamExchangeRateResponse>((_, reject) => {
          release = () => reject(new Error('Upstream offline'));
        })
    );
    setExchangeRateFetcher(failing);

    // Concurrent callers share the single in-flight upstream request.
    const pending = Promise.all([
      request(app).get('/api/currency/rates'),
      request(app).get('/api/currency/rates'),
      request(app).get('/api/currency/rates'),
    ]);
    await vi.waitFor(() => expect(failing).toHaveBeenCalledTimes(1));
    release();
    for (const res of await pending) expect(res.body.stale).toBe(true);
    expect(failing).toHaveBeenCalledTimes(1);

    // Within the retry window, stale rates are served without calling upstream.
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 9 * 60_000);
    try {
      const res = await request(app).get('/api/currency/rates').expect(200);
      expect(res.body.stale).toBe(true);
      expect(failing).toHaveBeenCalledTimes(1);

      // After the window, it tries upstream again.
      const recovered = vi.fn(async () => FIXED_UPSTREAM_RESPONSE);
      setExchangeRateFetcher(recovered);
      clock.mockReturnValue(now + 11 * 60_000);
      const fresh = await request(app).get('/api/currency/rates').expect(200);
      expect(fresh.body.stale).toBe(false);
      expect(recovered).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('returns 503 when no rates have ever been fetched and upstream fails', async () => {
    setExchangeRateFetcher(async () => {
      throw new Error('Upstream offline');
    });

    const res = await request(app).get('/api/currency/rates').expect(503);
    expect(res.body).toEqual({ error: 'Exchange rates unavailable' });
    expect(res.headers['cache-control']).toBeUndefined();
  });
});

describe('User display_currency persistence', () => {
  let testUser: Awaited<ReturnType<typeof createTestUser>>;

  beforeEach(async () => {
    testUser = await createTestUser();
  });

  afterEach(async () => {
    if (testUser?.user?.user_id) {
      await prisma.user.deleteMany({ where: { user_id: testUser.user.user_id } });
    }
  });

  it('GET /api/user/me includes default display_currency PHP and reflects updates', async () => {
    const initial = await request(app)
      .get('/api/user/me')
      .set('Authorization', `Bearer ${testUser.token}`)
      .expect(200);

    expect(initial.body.display_currency).toBe('PHP');

    const updated = await request(app)
      .put('/api/user/currency')
      .set('Authorization', `Bearer ${testUser.token}`)
      .send({ currency: 'JPY' })
      .expect(200);

    expect(updated.body).toEqual({ display_currency: 'JPY' });

    const after = await request(app)
      .get('/api/user/me')
      .set('Authorization', `Bearer ${testUser.token}`)
      .expect(200);

    expect(after.body.display_currency).toBe('JPY');
  });

  it('PUT /api/user/currency rejects unsupported codes with 400', async () => {
    await request(app)
      .put('/api/user/currency')
      .set('Authorization', `Bearer ${testUser.token}`)
      .send({ currency: 'MXN' })
      .expect(400);

    await request(app)
      .put('/api/user/currency')
      .set('Authorization', `Bearer ${testUser.token}`)
      .send({ currency: 'usd' })
      .expect(400);

    await request(app)
      .put('/api/user/currency')
      .set('Authorization', `Bearer ${testUser.token}`)
      .send({})
      .expect(400);
  });

  it('PUT /api/user/currency requires authentication (401)', async () => {
    await request(app)
      .put('/api/user/currency')
      .send({ currency: 'USD' })
      .expect(401);
  });
});

describe('Generator budget conversion', () => {
  let traveler: Awaited<ReturnType<typeof createTestUser>>;
  let zoneId: number | null = null;

  beforeAll(async () => {
    const zone = await prisma.zone.create({
      data: {
        zone_name: 'Currency generator test zone',
        centroid_lat: 14.1,
        centroid_lng: 120.94,
        boundary_coordinates: [
          { lat: 14, lng: 120.9 },
          { lat: 14.2, lng: 120.9 },
          { lat: 14.2, lng: 121 },
          { lat: 14, lng: 121 },
        ],
      },
    });
    zoneId = zone.zone_id;
  });

  afterAll(async () => {
    if (zoneId !== null) {
      await prisma.zone.deleteMany({ where: { zone_id: zoneId } });
    }
  });

  beforeEach(async () => {
    vi.stubEnv('GENERATOR_MIN_PER_SLOT', '1');
    await cleanupTestData();
    traveler = await createTestUser();
    // Floor for 1 day (6 slots): lodging(500) + 3x food(200) + 2x tour(100) = 1300 PHP
    await seedBusiness('accommodation', 'Budget Inn', { min: 500, rating: 4 });
    await seedBusiness('accommodation', 'Luxury Resort', { min: 1000, rating: 5 });
    await seedBusiness('food_drinks', 'Local Cafe', { min: 200, rating: 4 });
    await seedBusiness('tours_activities', 'Ridge Trail', { min: 100, rating: 4 });
  });

  afterEach(async () => {
    await cleanupTestData();
    if (traveler?.user?.user_id) {
      await prisma.user.deleteMany({ where: { user_id: traveler.user.user_id } });
    }
  });

  it('convertBudgetToPhp rounds down with Math.floor so converted PHP never exceeds traveler budget', () => {
    const rates = {
      PHP: 1,
      USD: 0.0156,
      EUR: 0.018,
      GBP: 0.015,
      JPY: 3.0,
      KRW: 26.0,
      CNY: 0.14,
      SGD: 0.026,
      AUD: 0.03,
      CAD: 0.027,
    };
    // 100 / 0.0156 = 6410.2564... -> floors to 6410
    expect(convertBudgetToPhp(100, 'USD', rates)).toBe(6410);
    expect(convertBudgetToPhp(3000, 'PHP', rates)).toBe(3000);
  });

  it('converts USD budgetMax to PHP before filtering candidates', async () => {
    const baseTrip = {
      destination: 'Tagaytay City',
      startDate: '2030-06-03',
      endDate: '2030-06-03',
      partySize: 2,
    };

    // 25 USD / 0.02 = 1250 PHP (< 1300 PHP floor) -> 422
    await request(app)
      .post('/api/travel_plan/generate')
      .set('Authorization', `Bearer ${traveler.token}`)
      .send({ ...baseTrip, budgetMax: 25, budgetCurrency: 'USD' })
      .expect(422);

    // 30 USD / 0.02 = 1500 PHP (fits Budget Inn 500, excludes Luxury Resort 1000)
    const mid = await request(app)
      .post('/api/travel_plan/generate')
      .set('Authorization', `Bearer ${traveler.token}`)
      .send({ ...baseTrip, budgetMax: 30, budgetCurrency: 'USD' })
      .expect(201);

    expect(mid.body.days[0].slots[0].business.name).toBe('Budget Inn');

    // 40 USD / 0.02 = 2000 PHP (fits Luxury Resort 1000 + 800 other slots = 1800 <= 2000)
    const high = await request(app)
      .post('/api/travel_plan/generate')
      .set('Authorization', `Bearer ${traveler.token}`)
      .send({ ...baseTrip, budgetMax: 40, budgetCurrency: 'USD' })
      .expect(201);

    expect(high.body.days[0].slots[0].business.name).toBe('Luxury Resort');
  });

  it('rejects unsupported budgetCurrency with 400', async () => {
    await request(app)
      .post('/api/travel_plan/generate')
      .set('Authorization', `Bearer ${traveler.token}`)
      .send({
        destination: 'Tagaytay City',
        startDate: '2030-06-03',
        endDate: '2030-06-03',
        partySize: 2,
        budgetMax: 50,
        budgetCurrency: 'MXN',
      })
      .expect(400);
  });

  it('returns 503 when non-PHP budget conversion is needed and no exchange rate is available', async () => {
    setExchangeRateFetcher(async () => {
      throw new Error('Upstream offline');
    });

    const res = await request(app)
      .post('/api/travel_plan/generate')
      .set('Authorization', `Bearer ${traveler.token}`)
      .send({
        destination: 'Tagaytay City',
        startDate: '2030-06-03',
        endDate: '2030-06-03',
        partySize: 2,
        budgetMax: 40,
        budgetCurrency: 'USD',
      })
      .expect(503);

    expect(res.body).toEqual({
      error: "Can't convert your budget right now. Try PHP or try again later.",
    });

    // PHP budget still works without exchange rates
    await request(app)
      .post('/api/travel_plan/generate')
      .set('Authorization', `Bearer ${traveler.token}`)
      .send({
        destination: 'Tagaytay City',
        startDate: '2030-06-03',
        endDate: '2030-06-03',
        partySize: 2,
        budgetMax: 2000,
        budgetCurrency: 'PHP',
      })
      .expect(201);
  });
});
