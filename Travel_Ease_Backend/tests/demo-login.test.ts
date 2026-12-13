import express from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import userRoutes from '../src/routes/userRoutes.js';
import travelPlanRoutes from '../src/routes/travelPlanRoutes.js';

const app = express();
app.use('/api/user', userRoutes);
app.use('/api/travel_plan', travelPlanRoutes);
const login = () => request(app).post('/api/user/demo_login');

afterEach(() => vi.unstubAllEnvs());

it('issues a reusable demo Traveler identity that can read Travel Plans outside test auth', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DEMO_MODE', 'true');
  const { body } = await login().expect(200);
  expect(body.user).toEqual({
    user_id: expect.any(Number), first_name: 'Demo', last_name: 'Traveler',
    email: 'demo.traveler@travelease.app', display_currency: 'PHP',
  });
  expect(body.token).toEqual(expect.any(String));
  await request(app).get('/api/travel_plan/plans')
    .set('Authorization', `Bearer ${body.token}`).expect(200);
  expect((await login().expect(200)).body.user).toEqual(body.user);
});

it('does not expose demo login unless explicitly enabled', async () => {
  vi.stubEnv('DEMO_MODE', undefined);
  await login().expect(404);
});
