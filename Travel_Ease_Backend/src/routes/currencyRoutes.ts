import { Router, Request, Response } from 'express';
import { getExchangeRates } from '../services/exchangeRateService.js';

const router = Router();

router.get('/rates', async (_req: Request, res: Response) => {
  const rates = await getExchangeRates();
  if (!rates) {
    return res.status(503).json({ error: 'Exchange rates unavailable' });
  }
  res.set('Cache-Control', 'public, max-age=3600');
  return res.status(200).json(rates);
});

export default router;
