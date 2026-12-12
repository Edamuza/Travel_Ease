import express from 'express';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import businessRoutes from '../src/routes/businessRoutes.js';
import { cleanupTestData } from './setup.js';

const app = express();
app.use('/api/business', businessRoutes);
afterEach(cleanupTestData);

it('lists only public Businesses and hides private details even with a status query', async () => {
  const statuses = ['APPROVED', 'LGU_REGISTERED', 'PENDING', 'REJECTED'] as const;
  const businesses = await Promise.all(statuses.map(status =>
    prisma.business.create({ data: { name: `Visibility ${status}`, status } })
  ));
  const { body } = await request(app).get('/api/business/businesses?search=Visibility').expect(200);
  expect(body.total).toBe(2);
  expect(body.items).toMatchObject([{ status: 'APPROVED' }, { status: 'LGU_REGISTERED' }]);
  for (const business of businesses) {
    await request(app).get(`/api/business/fetch_business/${business.business_id}`)
      .expect(['APPROVED', 'LGU_REGISTERED'].includes(business.status) ? 200 : 404);
  }
  const filtered = await request(app).get('/api/business/businesses?status=PENDING&search=Visibility').expect(200);
  expect(filtered.body.items).not.toContainEqual(expect.objectContaining({ status: 'PENDING' }));
});

it('shows the linked subcategory, longitude and local opening times on list and detail', async () => {
  const category = { main_category: 'food_drinks', subcategory_name: 'Restaurants & Cafés' } as const;
  const sub = await prisma.subcategory.upsert({
    where: { main_category_subcategory_name: category }, create: category, update: {},
  });
  const { business_id } = await prisma.business.create({
    data: {
      name: 'Garden Café', status: 'LGU_REGISTERED', latitude: 14.1, longtitude: 120.94,
      business_category: { create: { subcategory_id: sub.subcategory_id } },
      business_hours: { create: {
        day_of_week: 'Monday', open_time: new Date('1970-01-01T09:00Z'), close_time: new Date('1970-01-01T21:00Z'),
      } },
    },
  });
  const list = await request(app).get('/api/business/businesses?category=food_drinks&search=Garden').expect(200);
  const detail = await request(app).get(`/api/business/fetch_business/${business_id}`).expect(200);
  for (const item of [list.body.items[0], detail.body]) {
    expect(item).toMatchObject({
      id: business_id, categories: [{ id: sub.subcategory_id, name: 'Restaurants & Cafés' }],
      location: { lat: 14.1, lng: 120.94 }, hours: { monday: { open: '09:00', close: '21:00' } },
    });
  }
});

it('filters by a category ID returned by the public categories endpoint', async () => {
  const category = { main_category: 'accommodation', subcategory_name: 'Hotels & Resorts' } as const;
  const sub = await prisma.subcategory.upsert({
    where: { main_category_subcategory_name: category }, create: category, update: {},
  });
  await prisma.business.create({ data: {
    name: 'Ridge Hotel', status: 'APPROVED', business_category: { create: { subcategory_id: sub.subcategory_id } },
  } });
  const { body } = await request(app).get('/api/business/categories').expect(200);
  expect(body.categories).toContain(sub.subcategory_id);
  const list = await request(app).get(`/api/business/businesses?category=${sub.subcategory_id}`).expect(200);
  expect(list.body.items).toMatchObject([{ name: 'Ridge Hotel' }]);
});
