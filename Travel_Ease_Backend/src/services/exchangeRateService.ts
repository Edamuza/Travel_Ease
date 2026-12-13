import { buildCacheKey, getFromCache, invalidateCache, setInCache } from '../lib/cache.js';
import logger from '../lib/logger.js';

export const SUPPORTED_CURRENCIES = [
  'PHP',
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'KRW',
  'CNY',
  'SGD',
  'AUD',
  'CAD',
] as const;

export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export const DEFAULT_CURRENCY: SupportedCurrency = 'PHP';

const OPEN_ER_API_URL = 'https://open.er-api.com/v6/latest/PHP';
const FETCH_TIMEOUT_MS = 5000;
const RATES_CACHE_TTL_SECONDS = 86400; // 24 hours
const RATES_CACHE_KEY = buildCacheKey('currency', 'rates', 'PHP');
// After an upstream failure, serve the last good rates for this long before
// trying again, so an outage doesn't add a 5 s wait to every request.
const FAILURE_RETRY_AFTER_MS = 10 * 60 * 1000;

export interface UpstreamExchangeRateResponse {
  result?: string;
  time_last_update_unix?: number;
  rates?: Record<string, number>;
}

export type ExchangeRateFetcher = () => Promise<UpstreamExchangeRateResponse>;

export interface ExchangeRatesPayload {
  base: 'PHP';
  rates: Record<SupportedCurrency, number>;
  updatedAt: string;
}

export interface ExchangeRatesResponse extends ExchangeRatesPayload {
  stale: boolean;
}

let lastGoodRates: ExchangeRatesPayload | null = null;
let inFlight: Promise<ExchangeRatesResponse | null> | null = null;
let lastFailureAt = Number.NEGATIVE_INFINITY;

async function defaultExchangeRateFetcher(): Promise<UpstreamExchangeRateResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(OPEN_ER_API_URL, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Exchange rate API responded with HTTP ${response.status}`);
    }
    return (await response.json()) as UpstreamExchangeRateResponse;
  } finally {
    clearTimeout(timeout);
  }
}

let rateFetcher: ExchangeRateFetcher = defaultExchangeRateFetcher;

export function setExchangeRateFetcher(fetcher: ExchangeRateFetcher | null): void {
  rateFetcher = fetcher ?? defaultExchangeRateFetcher;
}

export async function expireExchangeRateCache(): Promise<void> {
  await invalidateCache(RATES_CACHE_KEY);
}

export async function resetExchangeRateState(): Promise<void> {
  lastGoodRates = null;
  inFlight = null;
  lastFailureAt = Number.NEGATIVE_INFINITY;
  await invalidateCache(RATES_CACHE_KEY);
}

function normalizeUpstreamRates(raw: UpstreamExchangeRateResponse): ExchangeRatesPayload {
  if (!raw || raw.result !== 'success' || !raw.rates || typeof raw.rates !== 'object') {
    throw new Error('Invalid exchange rate response payload');
  }

  const filtered = {} as Record<SupportedCurrency, number>;
  for (const code of SUPPORTED_CURRENCIES) {
    if (code === 'PHP') {
      filtered.PHP = 1;
      continue;
    }
    const value = raw.rates[code];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(`Missing or invalid exchange rate for ${code}`);
    }
    filtered[code] = value;
  }

  const updatedAt =
    typeof raw.time_last_update_unix === 'number' && Number.isFinite(raw.time_last_update_unix)
      ? new Date(raw.time_last_update_unix * 1000).toISOString()
      : new Date().toISOString();

  return {
    base: 'PHP',
    rates: filtered,
    updatedAt,
  };
}

export async function getExchangeRates(): Promise<ExchangeRatesResponse | null> {
  const cached = await getFromCache<ExchangeRatesPayload>(RATES_CACHE_KEY);
  if (cached) {
    lastGoodRates = cached;
    return { ...cached, stale: false };
  }

  if (lastGoodRates && Date.now() - lastFailureAt < FAILURE_RETRY_AFTER_MS) {
    return { ...lastGoodRates, stale: true };
  }
  // One upstream request at a time; concurrent callers share it.
  inFlight ??= refreshExchangeRates().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function refreshExchangeRates(): Promise<ExchangeRatesResponse | null> {
  try {
    const raw = await rateFetcher();
    const fresh = normalizeUpstreamRates(raw);
    lastGoodRates = fresh;
    lastFailureAt = Number.NEGATIVE_INFINITY;
    await setInCache(RATES_CACHE_KEY, fresh, RATES_CACHE_TTL_SECONDS);
    return { ...fresh, stale: false };
  } catch (error) {
    logger.warn({ err: error }, 'Failed to fetch daily exchange rates');
    lastFailureAt = Date.now();
    if (lastGoodRates) {
      return { ...lastGoodRates, stale: true };
    }
    return null;
  }
}

export function convertBudgetToPhp(
  budgetMax: number,
  currency: SupportedCurrency,
  rates: Record<SupportedCurrency, number>
): number {
  if (currency === 'PHP') {
    return budgetMax;
  }
  const rate = rates[currency];
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    throw new Error(`Invalid exchange rate for ${currency}`);
  }
  return Math.floor(budgetMax / rate);
}
