import { logger } from '../../lib/logger.js';

export function positiveSetting(name: string, fallback: number) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (Number.isSafeInteger(value) && value > 0) return value;
  logger.warn({ setting: name, fallback }, 'Invalid positive integer; using generator default');
  return fallback;
}
