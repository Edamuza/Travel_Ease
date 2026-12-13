/*
apis

get upcoming plans
get finished plans
get specific travel  plan

post travel plan (create plan)

put plan (edit travel plan)
put plan activity (edit activity) NOT SURE SA SEQUENCE, how will the sequence be kept
put plan participants (edit collaborators)

get public travel plans (for joiners)
get plans (for quick join)

put join plan (for anyone na magjjoin)*/

import { Router } from 'express';
import { createRedisRateLimiter } from '../middleware/redisRateLimit.js';
import { positiveSetting } from '../modules/itinerary-generator/config.js';
import { tripRequestSchema, type TripRequest } from '../schemas/tripRequest.js';
import { generateDraft } from '../modules/itinerary-generator/index.js';
import { convertBudgetToPhp, getExchangeRates } from '../services/exchangeRateService.js';
import { handlePrismaError } from '../lib/prismaHelpers.js';
import { authenticateToken, optionalAuth } from '../middleware/auth.js';
import { requirePlanOwnership, requirePlanEditAccess, requireActivityAccess } from '../middleware/ownership.js';
import {
  validate,
  validateParams,
  idParamSchema,
  createPlanSchema,
  editPlanSchema,
  createActivitySchema,
  editActivitySchema,
  reorderPlanActivitiesSchema,
  addParticipantSchema,
  updateParticipantSchema,
  joinPlanSchema
} from '../schemas/validation.js';
import {
  activity_edit,
  toggle_activity_priority,
  collaborators_edit,
  create_plan,
  delete_plan,
  reorder_plan_activities,
  join_plan,
  plan_edit,
  plans_id,
  public_plans,
  fetch_plans,
  ongoing_plan,
  previous_plans,
  all_plans,
  create_activity,
  fetch_activities,
  quick_join,
  request_join,
  get_pending_requests,
  approve_join,
  deny_join,
  delete_activity,
  update_activity,
  get_user_role,
  get_participants,
  add_participant,
  update_participant,
  remove_participant,
} from '../modules/travel-plan/index.js';

const router = Router();
const generateRateLimit = createRedisRateLimiter({
  keyPrefix: 'ratelimit:generate',
  keyGenerator: req => `user:${req.user?.id ?? req.ip}`,
  max: positiveSetting('GENERATE_RATE_LIMIT_MAX', 10),
  windowSeconds: Math.ceil(positiveSetting('GENERATE_RATE_LIMIT_WINDOW_MS', 600_000) / 1000),
});

// Public routes (optional auth to show user-specific data like participation status)
router.get('/public_plans', optionalAuth, public_plans);
router.post('/quick_join', quick_join); // Search is public, joining requires auth

// Plan management routes (registered before '/:id/...' wildcard routes)
router.put(
  '/plans/:id/order',
  authenticateToken,
  validateParams(idParamSchema),
  requirePlanEditAccess,
  validate(reorderPlanActivitiesSchema),
  reorder_plan_activities
);
router.delete(
  '/plans/:id',
  authenticateToken,
  validateParams(idParamSchema),
  requirePlanOwnership,
  delete_plan
);

// Quick join queue routes (auth required)
router.post('/request_join', authenticateToken, request_join);
router.put('/:id/approve/:participantId', authenticateToken, requirePlanOwnership, approve_join);
router.delete('/:id/deny/:participantId', authenticateToken, requirePlanOwnership, deny_join);

// Protected routes (authentication required)
router.get('/all', authenticateToken, all_plans); // Grouped plans endpoint (single call)
router.get('/ongoing_plan', authenticateToken, ongoing_plan);
router.get('/plans', authenticateToken, fetch_plans);
router.get('/previous_plans', authenticateToken, previous_plans);
router.get('/plans/:id', authenticateToken, plans_id);
router.get('/activities/:id', authenticateToken, fetch_activities);

// Create routes (auth + validation)
router.post('/generate', authenticateToken, generateRateLimit, validate(tripRequestSchema), async (req, res) => {
  try {
    if (!req.user) return res.sendStatus(401);
    const trip: TripRequest = { ...(req.validated as TripRequest) };
    if (trip.budgetMax !== undefined && trip.budgetCurrency !== 'PHP') {
      const ratesData = await getExchangeRates();
      if (!ratesData) {
        return res.status(503).json({
          error: "Can't convert your budget right now. Try PHP or try again later.",
        });
      }
      trip.budgetMax = convertBudgetToPhp(trip.budgetMax, trip.budgetCurrency, ratesData.rates);
    }
    const result = await generateDraft(trip, req.user.id);
    if (!result) return res.status(422).json({
      code: 'NOT_ENOUGH_PLACES', message: 'Not enough places yet for this Trip Request.',
    });
    return res.status(201).json(result);
  } catch (error) {
    return handlePrismaError(error, res, 'Generating a Draft Travel Plan');
  }
});
router.post('/create_plan', authenticateToken, validate(createPlanSchema), create_plan);
router.post('/create_activity', authenticateToken, validate(createActivitySchema), create_activity);

router.get('/:id/pending_requests', authenticateToken, requirePlanOwnership, get_pending_requests);

// Edit routes (auth + ownership + validation)
router.put('/edit_plan/:id', authenticateToken, requirePlanOwnership, validate(editPlanSchema), plan_edit);
router.put('/activity_edit/:id', authenticateToken, requireActivityAccess, validate(editActivitySchema), activity_edit);
router.patch('/activity/:id/priority', authenticateToken, requireActivityAccess, toggle_activity_priority);
router.put('/collaborators_edit/:id', authenticateToken, requirePlanOwnership, collaborators_edit);
router.put('/update_activity/:id', authenticateToken, requirePlanOwnership, update_activity);

// Join/participant routes
router.put('/join_plan', authenticateToken, validate(joinPlanSchema), join_plan);

// Delete routes (auth + ownership)
router.delete('/delete_activity/:id', authenticateToken, requireActivityAccess, delete_activity);

// Participant management routes
router.get('/:id/user-role', authenticateToken, get_user_role);
router.get('/:id/participants', authenticateToken, get_participants);
router.post('/:id/participants', authenticateToken, requirePlanOwnership, validate(addParticipantSchema), add_participant);
router.put('/:id/participants/:userId', authenticateToken, requirePlanOwnership, validate(updateParticipantSchema), update_participant);
router.delete('/:id/participants/:userId', authenticateToken, requirePlanOwnership, remove_participant);

export default router;
