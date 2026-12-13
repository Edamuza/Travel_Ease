/*
routes

post login
post register
post favorite
delete favorite
get favorites
get user (own details)
post oauth (sync OAuth user)
get me (current user profile)
put profile (update profile)
*/

import { Router } from 'express';
import { demoLogin } from '../modules/user/controllers/demoLogin.js';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/roles.js';
import { validate, registerSchema, loginSchema, createFavoriteSchema, updateProfileSchema, updateCurrencySchema } from '../schemas/validation.js';
import { loginRateLimiter, registerRateLimiter } from '../middleware/redisRateLimit.js';
import {
  register,
  login,
  favorite,
  remove_favorite,
  favorite_id,
  user_id,
  oauth_sync,
  update_profile,
  update_currency,
  get_me,
  delete_account,
  search_users,
  disconnect_google,
  set_password,
  change_user_role,
  upgrade_to_travel_agency,
  get_all_users,
} from '../modules/user/index.js';

const router = Router();

// Public routes (no auth required)
router.post('/demo_login', demoLogin);
// Rate limited: 3 registrations per hour per IP
router.post('/register', registerRateLimiter, validate(registerSchema), register);
// Rate limited: 5 login attempts per minute per IP
router.post('/login', loginRateLimiter, validate(loginSchema), login);

// OAuth sync route (called after Supabase OAuth callback)
router.post('/oauth', authenticateToken, oauth_sync);

// Current user routes
router.get('/me', authenticateToken, get_me);
router.put('/profile', authenticateToken, update_profile);
router.put('/currency', authenticateToken, validate(updateCurrencySchema), update_currency);
router.delete('/account', authenticateToken, delete_account);
router.post('/disconnect-google', authenticateToken, disconnect_google);
router.post('/set-password', authenticateToken, set_password);
router.post('/upgrade-to-agency', authenticateToken, upgrade_to_travel_agency);

// User search (for collaborator autocomplete)
router.get('/search', authenticateToken, search_users);

// Protected routes (auth required)
router.post('/favorite', authenticateToken, validate(createFavoriteSchema), favorite);
router.delete('/favorite', authenticateToken, validate(createFavoriteSchema), remove_favorite);
router.get('/favorite/:id', authenticateToken, favorite_id);
router.get('/user/:id', authenticateToken, user_id);

// Admin routes (SUPER_ADMIN only)
router.get('/admin/users', authenticateToken, requireRole('SUPER_ADMIN'), get_all_users);
router.put('/admin/users/:userId/role', authenticateToken, requireRole('SUPER_ADMIN'), change_user_role);

export default router;

