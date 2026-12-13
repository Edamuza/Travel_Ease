// ADR 0007: stored prices and comparisons are always in whole Philippine pesos.
export const SUPPORTED_CURRENCIES = [
  "PHP", "USD", "EUR", "GBP", "JPY", "KRW", "CNY", "SGD", "AUD", "CAD",
] as const;
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];
export const PHP_SYMBOL = "₱";
export type Rates = Partial<Record<CurrencyCode, number>>;
export interface MoneyOptions {
  currency?: CurrencyCode;
  rates?: Rates | null;
  /** Keep centavos (menu items are stored with 2 decimals). */
  cents?: boolean;
}

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return SUPPORTED_CURRENCIES.some((code) => code === value);
}

/** Units per peso. An unavailable rate cannot be used for a budget. */
export function rateFor(currency: CurrencyCode, rates?: Rates | null) {
  if (currency === "PHP") return 1;
  const rate = rates?.[currency];
  if (!isCurrencyCode(currency) || !rate || !Number.isFinite(rate) || rate <= 0) return null;
  return rate;
}

export function toPhp(amount: number, currency: CurrencyCode, rates?: Rates | null) {
  const rate = rateFor(currency, rates);
  return rate === null ? null : Math.floor(amount / rate);
}

// Reuse the small set of formatters across the entire Business directory.
const formatters = new Map<string, Intl.NumberFormat>();
function display(amount: number, currency: CurrencyCode, cents = false) {
  const whole = currency === "JPY" || currency === "KRW" || (currency === "PHP" && !cents);
  const digits = whole || (amount >= 100 && !cents) ? 0 : 2;
  const key = currency + digits;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    formatters.set(key, formatter);
  }
  return formatter.format(amount);
}

export function formatMoneyRange(
  min: number,
  max: number,
  { currency = "PHP", rates, cents = false }: MoneyOptions = {},
): string {
  const rate = rateFor(currency, rates);
  const unit = rate === null ? "PHP" : currency;
  const format = (php: number) => display(php * (rate ?? 1), unit, cents);
  const prefix = unit === "PHP" ? "" : "≈ ";
  return prefix + (min === max ? format(min) : `${format(min)} – ${format(max)}`);
}

export function formatMoney(php: number, options?: MoneyOptions): string {
  return formatMoneyRange(php, php, options);
}

export function formatCompactMoney(php: number): string {
  if (php < 1000) return formatMoney(php);
  const k = php / 1000;
  return `${PHP_SYMBOL}${Number.isInteger(k) ? k : k.toFixed(1)}k`;
}

/** Legacy activity budget values are strings like "700-1000" or "1500+". */
export function formatBudgetRange(range: string | null): string {
  if (!range) return "";
  const [min, max] = range.split("-");
  return range.endsWith("+")
    ? `${formatMoney(Number(range.slice(0, -1)))}+`
    : formatMoneyRange(Number(min), Number(max));
}
