import { z } from 'zod';
import { SUPPORTED_CURRENCIES } from '../services/exchangeRateService.js';

const date = z.string().date().refine(value => !value.startsWith('0000-'), 'Invalid year');

export const tripRequestSchema = z.object({
  destination: z.string().trim().min(1).max(100),
  startDate: date,
  endDate: date,
  budgetMax: z.number().int().nonnegative().safe().optional(),
  budgetCurrency: z.enum(SUPPORTED_CURRENCIES).default('PHP'),
  partySize: z.number().int().min(1).max(50),
  interests: z.array(z.enum(['food', 'nature', 'adventure', 'culture', 'relax']))
    .max(5).transform(values => [...new Set(values)]).optional(),
  travelerType: z.enum(['local', 'international', 'not_stated']).optional(),
}).strict().refine(({ startDate, endDate }) => {
  const span = Date.parse(endDate) - Date.parse(startDate);
  return span >= 0 && span < 7 * 86400000;
}, { path: ['endDate'], message: 'Choose a trip lasting one to seven days.' });

export type TripRequest = z.infer<typeof tripRequestSchema>;
