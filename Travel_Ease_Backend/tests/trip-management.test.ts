import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import travelPlanRoutes from '../src/routes/travelPlanRoutes.js';
import { cleanupTestData, createTestUser } from './setup.js';

vi.hoisted(() => {
  vi.stubEnv('REDIS_ENABLED', 'false');
});
afterAll(() => vi.unstubAllEnvs());

const app = express();
app.use(express.json());
app.use('/api/travel_plan', travelPlanRoutes);

let owner: Awaited<ReturnType<typeof createTestUser>>;

async function createPlanWithActivities(
  userId: number,
  opts: {
    name?: string;
    startDate?: string;
    endDate?: string;
    activities?: Array<{ targetDate: string; sortOrder: number; name: string }>;
  } = {}
) {
  const startDate = opts.startDate ?? '2030-06-03';
  const endDate = opts.endDate ?? '2030-06-05';
  const plan = await prisma.travel_plan.create({
    data: {
      name: opts.name ?? 'Tagaytay Weekend',
      user_id: userId,
      start_date: new Date(`${startDate}T00:00:00.000Z`),
      end_date: new Date(`${endDate}T00:00:00.000Z`),
      status: 'Draft',
      location: 'Tagaytay City',
    },
  });

  const activitiesInput = opts.activities ?? [
    { targetDate: '2030-06-03', sortOrder: 0, name: 'Morning Coffee' },
    { targetDate: '2030-06-03', sortOrder: 1, name: 'Sky Ranch' },
    { targetDate: '2030-06-03', sortOrder: 2, name: 'Bulalo Dinner' },
  ];

  const activities = [];
  for (const item of activitiesInput) {
    const created = await prisma.activity.create({
      data: {
        travel_plan_id: plan.travel_plan_id,
        user_id: userId,
        target_date: new Date(`${item.targetDate}T00:00:00.000Z`),
        sort_order: item.sortOrder,
        name: item.name,
        is_accommodation: false,
      },
    });
    activities.push(created);
  }

  return { plan, activities };
}

beforeEach(async () => {
  await cleanupTestData();
  owner = await createTestUser();
});

afterEach(async () => {
  await cleanupTestData();
});

describe('DELETE /api/travel_plan/plans/:id', () => {
  it('deletes an owned Travel Plan and cascades its Activities', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);

    // Warm caches before deletion
    await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);

    const res = await request(app)
      .delete(`/api/travel_plan/plans/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);

    expect(res.body).toEqual({
      deleted: true,
      id: plan.travel_plan_id,
    });

    await request(app)
      .get(`/api/travel_plan/plans/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(404);

    const remainingActivities = await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(remainingActivities.body).toEqual([]);

    const dbActivityCount = await prisma.activity.count({
      where: { activity_id: { in: activities.map((a) => a.activity_id) } },
    });
    expect(dbActivityCount).toBe(0);
  });

  it('returns 401 when unauthenticated', async () => {
    const { plan } = await createPlanWithActivities(owner.user.user_id);

    await request(app)
      .delete(`/api/travel_plan/plans/${plan.travel_plan_id}`)
      .expect(401);
  });

  it('returns 403 for another user and leaves the Travel Plan intact', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);
    const other = await createTestUser();

    await request(app)
      .delete(`/api/travel_plan/plans/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${other.token}`)
      .expect(403);

    const stillThere = await prisma.travel_plan.findUnique({
      where: { travel_plan_id: plan.travel_plan_id },
    });
    expect(stillThere).not.toBeNull();
    expect(
      await prisma.activity.count({ where: { activity_id: { in: activities.map((a) => a.activity_id) } } })
    ).toBe(activities.length);
  });

  it('returns 403 for an Admin participant because deletion is owner-only', async () => {
    const { plan } = await createPlanWithActivities(owner.user.user_id);
    const adminParticipant = await createTestUser();
    await prisma.participant.create({
      data: {
        travel_plan_id: plan.travel_plan_id,
        user_id: adminParticipant.user.user_id,
        role: 'Admin',
        status: true,
      },
    });

    await request(app)
      .delete(`/api/travel_plan/plans/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${adminParticipant.token}`)
      .expect(403);
  });

  it('returns 404 when the Travel Plan does not exist', async () => {
    await request(app)
      .delete('/api/travel_plan/plans/999999999')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(404);
  });

  it('returns 400 when :id is non-numeric or non-positive', async () => {
    for (const badId of ['abc', '12abc', '0', '-5']) {
      const res = await request(app)
        .delete(`/api/travel_plan/plans/${badId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .expect(400);
      expect(res.body.error).toBe('Invalid route parameters');
    }
  });

  it('invalidates participant plan caches on delete and returns 404 immediately for participant GET', async () => {
    const { plan: draftPlan } = await createPlanWithActivities(owner.user.user_id, {
      name: 'Shared Draft Trip',
    });
    const activePlan = await prisma.travel_plan.create({
      data: {
        name: 'Shared Active Trip',
        user_id: owner.user.user_id,
        start_date: new Date('2030-06-03T00:00:00.000Z'),
        end_date: new Date('2030-06-05T00:00:00.000Z'),
        status: 'Active',
        location: 'Tagaytay City',
      },
    });
    const participant = await createTestUser();
    await prisma.participant.createMany({
      data: [
        {
          travel_plan_id: draftPlan.travel_plan_id,
          user_id: participant.user.user_id,
          role: 'Editor',
          status: true,
        },
        {
          travel_plan_id: activePlan.travel_plan_id,
          user_id: participant.user.user_id,
          role: 'Viewer',
          status: true,
        },
      ],
    });

    // Warm participant's upcoming, grouped-all, and ongoing caches
    const beforeUpcoming = await request(app)
      .get('/api/travel_plan/plans')
      .set('Authorization', `Bearer ${participant.token}`)
      .expect(200);
    expect(beforeUpcoming.body.data.map((p: { travel_plan_id: number }) => p.travel_plan_id)).toContain(
      draftPlan.travel_plan_id
    );

    const beforeAll = await request(app)
      .get('/api/travel_plan/all')
      .set('Authorization', `Bearer ${participant.token}`)
      .expect(200);
    expect(beforeAll.body.upcoming.data.map((p: { travel_plan_id: number }) => p.travel_plan_id)).toContain(
      draftPlan.travel_plan_id
    );

    const beforeOngoing = await request(app)
      .get('/api/travel_plan/ongoing_plan')
      .set('Authorization', `Bearer ${participant.token}`)
      .expect(200);
    expect(beforeOngoing.body.data.map((p: { travel_plan_id: number }) => p.travel_plan_id)).toContain(
      activePlan.travel_plan_id
    );

    // Owner deletes both plans
    await request(app)
      .delete(`/api/travel_plan/plans/${draftPlan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    await request(app)
      .delete(`/api/travel_plan/plans/${activePlan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);

    // Participant immediately sees 404 on detail and empty/evicted list caches
    await request(app)
      .get(`/api/travel_plan/plans/${draftPlan.travel_plan_id}`)
      .set('Authorization', `Bearer ${participant.token}`)
      .expect(404);

    const afterUpcoming = await request(app)
      .get('/api/travel_plan/plans')
      .set('Authorization', `Bearer ${participant.token}`)
      .expect(200);
    expect(afterUpcoming.body.data.map((p: { travel_plan_id: number }) => p.travel_plan_id)).not.toContain(
      draftPlan.travel_plan_id
    );

    const afterAll = await request(app)
      .get('/api/travel_plan/all')
      .set('Authorization', `Bearer ${participant.token}`)
      .expect(200);
    expect(afterAll.body.upcoming.data.map((p: { travel_plan_id: number }) => p.travel_plan_id)).not.toContain(
      draftPlan.travel_plan_id
    );

    const afterOngoing = await request(app)
      .get('/api/travel_plan/ongoing_plan')
      .set('Authorization', `Bearer ${participant.token}`)
      .expect(200);
    expect(afterOngoing.body.data.map((p: { travel_plan_id: number }) => p.travel_plan_id)).not.toContain(
      activePlan.travel_plan_id
    );
  });
});

describe('PUT /api/travel_plan/plans/:id/order', () => {
  it('persists new sort_order for a day and GET /activities/:id returns the new order', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id, {
      startDate: '2030-06-03',
      endDate: '2030-06-04',
      activities: [
        { targetDate: '2030-06-03', sortOrder: 0, name: 'Morning Coffee' },
        { targetDate: '2030-06-03', sortOrder: 1, name: 'Sky Ranch' },
        { targetDate: '2030-06-03', sortOrder: 2, name: 'Bulalo Dinner' },
        { targetDate: '2030-06-04', sortOrder: 0, name: 'Picnic Grove' },
      ],
    });
    const [a0, a1, a2, day2Activity] = activities;

    // Warm activities cache first to verify cache invalidation
    const initial = await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(initial.body.map((a: { activity_id: number }) => a.activity_id)).toEqual([
      a0.activity_id,
      a1.activity_id,
      a2.activity_id,
      day2Activity.activity_id,
    ]);

    const reorderedIds = [a2.activity_id, a0.activity_id, a1.activity_id];
    const res = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ date: '2030-06-03', activityIds: reorderedIds })
      .expect(200);

    expect(res.body).toEqual({
      date: '2030-06-03',
      activityIds: reorderedIds,
    });

    const after = await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(after.body.map((a: { activity_id: number }) => a.activity_id)).toEqual([
      a2.activity_id,
      a0.activity_id,
      a1.activity_id,
      day2Activity.activity_id,
    ]);
    expect(after.body.slice(0, 3).map((a: { sort_order: number }) => a.sort_order)).toEqual([0, 1, 2]);
  });

  it('rejects duplicate activityIds with 400 validation error and leaves order unchanged', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);
    const [a0, a1, a2] = activities;

    const res = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ date: '2030-06-03', activityIds: [a0.activity_id, a0.activity_id, a1.activity_id] })
      .expect(400);

    expect(res.body).toMatchObject({
      error: 'Validation failed',
      details: expect.arrayContaining([expect.objectContaining({ field: 'activityIds' })]),
    });

    const after = await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(after.body.map((a: { activity_id: number }) => a.activity_id)).toEqual([
      a0.activity_id,
      a1.activity_id,
      a2.activity_id,
    ]);
  });

  it('rejects missing activityIds for the date with 400 validation error', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);
    const [a0, a1] = activities;

    const res = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ date: '2030-06-03', activityIds: [a1.activity_id, a0.activity_id] })
      .expect(400);

    expect(res.body).toMatchObject({
      error: 'Validation failed',
      details: expect.arrayContaining([expect.objectContaining({ field: 'activityIds' })]),
    });
  });

  it('rejects extra or cross-day/cross-plan activityIds with 400 validation error', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id, {
      startDate: '2030-06-03',
      endDate: '2030-06-04',
      activities: [
        { targetDate: '2030-06-03', sortOrder: 0, name: 'Stop 1' },
        { targetDate: '2030-06-03', sortOrder: 1, name: 'Stop 2' },
        { targetDate: '2030-06-04', sortOrder: 0, name: 'Day 2 Stop' },
      ],
    });
    const otherPlan = await createPlanWithActivities(owner.user.user_id);
    const [a0, a1, day2Stop] = activities;

    // Extra activity from another day of the same plan
    const crossDayRes = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ date: '2030-06-03', activityIds: [a0.activity_id, a1.activity_id, day2Stop.activity_id] })
      .expect(400);
    expect(crossDayRes.body).toMatchObject({
      error: 'Validation failed',
      details: expect.arrayContaining([expect.objectContaining({ field: 'activityIds' })]),
    });

    // Activity belonging to another plan
    const crossPlanRes = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        date: '2030-06-03',
        activityIds: [a0.activity_id, otherPlan.activities[0].activity_id],
      })
      .expect(400);
    expect(crossPlanRes.body).toMatchObject({
      error: 'Validation failed',
      details: expect.arrayContaining([expect.objectContaining({ field: 'activityIds' })]),
    });

    const after = await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(after.body.map((a: { activity_id: number }) => a.activity_id)).toEqual([
      a0.activity_id,
      a1.activity_id,
      day2Stop.activity_id,
    ]);
  });

  it('rejects a date outside the Travel Plan date range with 400 validation error', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id, {
      startDate: '2030-06-03',
      endDate: '2030-06-05',
    });

    const beforeStart = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ date: '2030-06-02', activityIds: activities.map((a) => a.activity_id) })
      .expect(400);
    expect(beforeStart.body).toMatchObject({
      error: 'Validation failed',
      details: expect.arrayContaining([expect.objectContaining({ field: 'date' })]),
    });

    const afterEnd = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ date: '2030-06-06', activityIds: activities.map((a) => a.activity_id) })
      .expect(400);
    expect(afterEnd.body).toMatchObject({
      error: 'Validation failed',
      details: expect.arrayContaining([expect.objectContaining({ field: 'date' })]),
    });
  });

  it('rejects empty activityIds or invalid date format with 400 validation error', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);

    const emptyRes = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ date: '2030-06-03', activityIds: [] })
      .expect(400);
    expect(emptyRes.body.error).toBe('Validation failed');

    const badDateRes = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ date: '2030-02-30', activityIds: activities.map((a) => a.activity_id) })
      .expect(400);
    expect(badDateRes.body).toMatchObject({
      error: 'Validation failed',
      details: expect.arrayContaining([expect.objectContaining({ field: 'date' })]),
    });
  });

  it('returns 403 for another user and leaves order unchanged', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);
    const other = await createTestUser();
    const [a0, a1, a2] = activities;

    await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${other.token}`)
      .send({ date: '2030-06-03', activityIds: [a2.activity_id, a1.activity_id, a0.activity_id] })
      .expect(403);

    const after = await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(after.body.map((a: { activity_id: number }) => a.activity_id)).toEqual([
      a0.activity_id,
      a1.activity_id,
      a2.activity_id,
    ]);
  });

  it('returns 404 when the Travel Plan does not exist', async () => {
    await request(app)
      .put('/api/travel_plan/plans/999999999/order')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ date: '2030-06-03', activityIds: [1] })
      .expect(404);
  });

  it('returns 401 when unauthenticated', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);

    await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .send({ date: '2030-06-03', activityIds: activities.map((a) => a.activity_id) })
      .expect(401);
  });

  it('returns 400 when :id is non-numeric or non-positive', async () => {
    for (const badId of ['abc', '12abc', '0', '-5']) {
      const res = await request(app)
        .put(`/api/travel_plan/plans/${badId}/order`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ date: '2030-06-03', activityIds: [1] })
        .expect(400);
      expect(res.body.error).toBe('Invalid route parameters');
    }
  });

  it('allows an approved Editor participant to reorder stops', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);
    const editor = await createTestUser();
    await prisma.participant.create({
      data: {
        travel_plan_id: plan.travel_plan_id,
        user_id: editor.user.user_id,
        role: 'Editor',
        status: true,
      },
    });
    const [a0, a1, a2] = activities;
    const reorderedIds = [a1.activity_id, a2.activity_id, a0.activity_id];

    const res = await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${editor.token}`)
      .send({ date: '2030-06-03', activityIds: reorderedIds })
      .expect(200);

    expect(res.body).toEqual({ date: '2030-06-03', activityIds: reorderedIds });

    const after = await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${editor.token}`)
      .expect(200);
    expect(after.body.map((a: { activity_id: number }) => a.activity_id)).toEqual(reorderedIds);
  });

  it('allows an approved Admin participant to reorder stops', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);
    const admin = await createTestUser();
    await prisma.participant.create({
      data: {
        travel_plan_id: plan.travel_plan_id,
        user_id: admin.user.user_id,
        role: 'Admin',
        status: true,
      },
    });
    const [a0, a1, a2] = activities;
    const reorderedIds = [a2.activity_id, a1.activity_id, a0.activity_id];

    await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ date: '2030-06-03', activityIds: reorderedIds })
      .expect(200);

    const after = await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(after.body.map((a: { activity_id: number }) => a.activity_id)).toEqual(reorderedIds);
  });

  it('returns 403 for a Viewer participant and leaves order unchanged', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);
    const viewer = await createTestUser();
    await prisma.participant.create({
      data: {
        travel_plan_id: plan.travel_plan_id,
        user_id: viewer.user.user_id,
        role: 'Viewer',
        status: true,
      },
    });
    const [a0, a1, a2] = activities;

    await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${viewer.token}`)
      .send({ date: '2030-06-03', activityIds: [a2.activity_id, a1.activity_id, a0.activity_id] })
      .expect(403);

    const after = await request(app)
      .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(after.body.map((a: { activity_id: number }) => a.activity_id)).toEqual([
      a0.activity_id,
      a1.activity_id,
      a2.activity_id,
    ]);
  });

  it('returns 403 for an unapproved Editor participant (status=false)', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id);
    const pendingEditor = await createTestUser();
    await prisma.participant.create({
      data: {
        travel_plan_id: plan.travel_plan_id,
        user_id: pendingEditor.user.user_id,
        role: 'Editor',
        status: false,
      },
    });
    const [a0, a1, a2] = activities;

    await request(app)
      .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
      .set('Authorization', `Bearer ${pendingEditor.token}`)
      .send({ date: '2030-06-03', activityIds: [a2.activity_id, a1.activity_id, a0.activity_id] })
      .expect(403);
  });

  it('handles concurrent reorders of the same day without deadlock and persists one of the two orders', async () => {
    const { plan, activities } = await createPlanWithActivities(owner.user.user_id, {
      activities: [
        { targetDate: '2030-06-03', sortOrder: 0, name: 'Stop 1' },
        { targetDate: '2030-06-03', sortOrder: 1, name: 'Stop 2' },
        { targetDate: '2030-06-03', sortOrder: 2, name: 'Stop 3' },
        { targetDate: '2030-06-03', sortOrder: 3, name: 'Stop 4' },
        { targetDate: '2030-06-03', sortOrder: 4, name: 'Stop 5' },
      ],
    });
    const [a0, a1, a2, a3, a4] = activities;
    const orderA = [a4.activity_id, a3.activity_id, a2.activity_id, a1.activity_id, a0.activity_id];
    const orderB = [a0.activity_id, a2.activity_id, a4.activity_id, a1.activity_id, a3.activity_id];

    // Run several concurrent opposing pairs to surface any lock-order deadlocks
    for (let round = 0; round < 5; round++) {
      const [resA, resB] = await Promise.all([
        request(app)
          .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ date: '2030-06-03', activityIds: orderA }),
        request(app)
          .put(`/api/travel_plan/plans/${plan.travel_plan_id}/order`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ date: '2030-06-03', activityIds: orderB }),
      ]);

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);

      const after = await request(app)
        .get(`/api/travel_plan/activities/${plan.travel_plan_id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .expect(200);
      const persistedIds = after.body.map((a: { activity_id: number }) => a.activity_id);
      const persistedOrders = after.body.map((a: { sort_order: number }) => a.sort_order);

      expect(persistedOrders).toEqual([0, 1, 2, 3, 4]);
      expect([orderA, orderB]).toContainEqual(persistedIds);
    }
  });
});
