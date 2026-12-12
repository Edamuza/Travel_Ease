import { Request, Response } from 'express';
import { prisma, executeWithRetry, handlePrismaError } from '../../../lib/prismaHelpers.js';
import { buildCacheKey, invalidateCache, invalidateCachePattern } from '../../../lib/cache.js';

/**
 * Delete an owned travel plan. Dependent records (activities, participants,
 * favorites, reviews) are removed by database ON DELETE CASCADE.
 */
export async function delete_plan(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!req.isOwner) {
      return res.status(403).json({
        error: 'Not authorized to delete this travel plan',
        details: 'Only the plan owner can delete this travel plan',
      });
    }

    const planId =
      req.plan?.travel_plan_id ??
      (req.validatedParams as { id?: number } | undefined)?.id ??
      parseInt(req.params.id, 10);
    const userId = req.user.id;

    // Collect participant user IDs before delete removes them via ON DELETE CASCADE
    const participants = await executeWithRetry(() =>
      prisma.participant.findMany({
        where: { travel_plan_id: planId },
        select: { user_id: true },
      })
    );

    const affectedUserIds = Array.from(
      new Set<number>([
        userId,
        ...participants
          .map((p) => p.user_id)
          .filter((uid): uid is number => typeof uid === 'number'),
      ])
    );

    await executeWithRetry(() =>
      prisma.travel_plan.delete({
        where: { travel_plan_id: planId },
      })
    );

    await Promise.all([
      invalidateCache(buildCacheKey('activities', 'plan', planId)),
      invalidateCachePattern('travel_plans:public:'),
      ...affectedUserIds.flatMap((uid) => [
        invalidateCachePattern(`travel_plans:all:${uid}`),
        invalidateCachePattern(`travel_plans:upcoming:${uid}`),
        invalidateCachePattern(`travel_plans:ongoing:${uid}`),
      ]),
    ]);

    return res.status(200).json({
      deleted: true,
      id: planId,
    });
  } catch (error) {
    return handlePrismaError(error, res, 'Deleting travel plan');
  }
}
