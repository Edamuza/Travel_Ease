import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma, executeWithRetry, handlePrismaError } from '../../../lib/prismaHelpers.js';
import { buildCacheKey, invalidateCache } from '../../../lib/cache.js';
import type { ReorderPlanActivitiesInput } from '../../../schemas/validation.js';

type ReorderResult =
  | { status: 200; body: { date: string; activityIds: number[] } }
  | { status: 400; body: { error: 'Validation failed'; details: Array<{ field: string; message: string }> } }
  | { status: 404; body: { error: string } };

class ReorderSetMismatchError extends Error {
  constructor() {
    super('activityIds must exactly match the activities scheduled for this date');
    this.name = 'ReorderSetMismatchError';
  }
}

function toIsoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * Persist the stop order for a single day of a travel plan.
 * Locks that day's activity rows in deterministic activity_id order inside a
 * transaction (preventing deadlocks under concurrent reorders), verifies exact
 * set equality, and updates sort_order in a single statement.
 */
export async function reorder_plan_activities(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const planId =
      req.plan?.travel_plan_id ??
      (req.validatedParams as { id?: number } | undefined)?.id ??
      parseInt(req.params.id, 10);
    const { date, activityIds } = req.validated as ReorderPlanActivitiesInput;

    const result: ReorderResult = await executeWithRetry(() =>
      prisma.$transaction(async (tx) => {
        const plan = await tx.travel_plan.findUnique({
          where: { travel_plan_id: planId },
          select: { start_date: true, end_date: true },
        });

        if (!plan) {
          return { status: 404, body: { error: 'Travel plan not found' } };
        }

        const startDateStr = plan.start_date ? toIsoDate(plan.start_date) : null;
        const endDateStr = plan.end_date ? toIsoDate(plan.end_date) : null;

        if ((startDateStr && date < startDateStr) || (endDateStr && date > endDateStr)) {
          return {
            status: 400,
            body: {
              error: 'Validation failed',
              details: [
                {
                  field: 'date',
                  message: 'Date is outside the travel plan date range',
                },
              ],
            },
          };
        }

        // Lock the day's rows in deterministic activity_id order to prevent
        // deadlocks under concurrent reorders and pin the day's activity set.
        const existingActivities = await tx.$queryRaw<Array<{ activity_id: number }>>`
          SELECT activity_id
          FROM activity
          WHERE travel_plan_id = ${planId}
            AND target_date = ${date}::date
          ORDER BY activity_id
          FOR UPDATE
        `;

        const requestedSet = new Set(activityIds);
        const existingSet = new Set(existingActivities.map((a) => a.activity_id));
        const isExactMatch =
          existingSet.size === requestedSet.size &&
          [...existingSet].every((id) => requestedSet.has(id));

        if (!isExactMatch) {
          return {
            status: 400,
            body: {
              error: 'Validation failed',
              details: [
                {
                  field: 'activityIds',
                  message: 'activityIds must exactly match the activities scheduled for this date',
                },
              ],
            },
          };
        }

        const valueRows = activityIds.map(
          (id, index) => Prisma.sql`(${id}::int, ${index}::int)`
        );
        const updatedCount = await tx.$executeRaw(
          Prisma.sql`
            UPDATE activity AS a
            SET sort_order = v.ord
            FROM (VALUES ${Prisma.join(valueRows)}) AS v(id, ord)
            WHERE a.activity_id = v.id
              AND a.travel_plan_id = ${planId}
              AND a.target_date = ${date}::date
          `
        );

        if (updatedCount !== activityIds.length) {
          throw new ReorderSetMismatchError();
        }

        return {
          status: 200,
          body: { date, activityIds },
        };
      })
    );

    if (result.status === 200) {
      await invalidateCache(buildCacheKey('activities', 'plan', planId));
    }

    return res.status(result.status).json(result.body);
  } catch (error) {
    if (error instanceof ReorderSetMismatchError) {
      return res.status(400).json({
        error: 'Validation failed',
        details: [
          {
            field: 'activityIds',
            message: error.message,
          },
        ],
      });
    }
    return handlePrismaError(error, res, 'Reordering travel plan activities');
  }
}
