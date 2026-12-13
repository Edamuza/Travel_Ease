import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { prisma, handlePrismaError } from '../../../lib/prismaHelpers.js';
import { DEMO_EMAIL } from '../../../middleware/auth.js';

export async function demoLogin(_req: Request, res: Response) {
  if (process.env.DEMO_MODE !== 'true') return res.sendStatus(404);
  const secret = process.env.JWT_SECRET;
  if (!secret) return res.status(503).json({ error: 'Demo login unavailable' });

  const profile = { first_name: 'Demo', last_name: 'Traveler' };
  try {
    const user = await prisma.user.upsert({
      where: { email: DEMO_EMAIL },
      create: { ...profile, email: DEMO_EMAIL, role: 'USER' },
      update: { ...profile, role: 'USER' },
      select: { user_id: true, email: true, first_name: true, last_name: true, display_currency: true },
    });
    const token = jwt.sign({ id: user.user_id, email: user.email }, secret, {
      algorithm: 'HS256', expiresIn: '30d',
    });
    return res.json({ token, user });
  } catch (error) {
    return handlePrismaError(error, res, 'Demo login');
  }
}
