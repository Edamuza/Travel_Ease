import { expect, it } from "vitest";
import {
  formatBudgetRange, formatCompactMoney, formatMoney, formatMoneyRange,
  isCurrencyCode, SUPPORTED_CURRENCIES, toPhp,
} from "./money";

const usd = { currency: "USD", rates: { USD: 0.02 } } as const;

it("only supports the currencies offered by the picker", () => {
  expect(SUPPORTED_CURRENCIES).toEqual([
    "PHP", "USD", "EUR", "GBP", "JPY", "KRW", "CNY", "SGD", "AUD", "CAD",
  ]);
  expect(isCurrencyCode("USD")).toBe(true);
  expect(isCurrencyCode("usd")).toBe(false);
  expect(isCurrencyCode("XYZ")).toBe(false);
});

it("defaults to whole pesos and falls back when a rate is unavailable", () => {
  expect(formatMoney(1234.5)).toBe("₱1,235");
  for (const rates of [null, {}, { USD: 0 }, { USD: -1 }, { USD: Infinity }]) {
    expect(formatMoney(150, { currency: "USD", rates })).toBe("₱150");
  }
});

it("marks conversions and chooses precision in the display currency", () => {
  expect(formatMoney(4999, usd)).toBe("≈ $99.98");
  expect(formatMoney(5000, usd)).toBe("≈ $100");
  expect(formatMoney(3, { currency: "JPY", rates: { JPY: 2.5 } })).toBe("≈ ¥8");
  expect(formatMoney(3, { currency: "KRW", rates: { KRW: 24.3 } })).toBe("≈ ₩73");
});

it("keeps centavos when asked (menu items), in pesos and converted", () => {
  expect(formatMoney(149.5, { cents: true })).toBe("₱149.50");
  expect(formatMoney(1200, { cents: true })).toBe("₱1,200.00");
  expect(formatMoney(5000, { ...usd, cents: true })).toBe("≈ $100.00");
  expect(formatMoney(149.5, { currency: "JPY", rates: { JPY: 2.5 }, cents: true })).toBe("≈ ¥374");
});

it("formats ranges, fixed prices, open-ended budgets and slider labels", () => {
  expect(formatMoneyRange(150, 300)).toBe("₱150 – ₱300");
  expect(formatMoneyRange(150, 300, usd)).toBe("≈ $3.00 – $6.00");
  expect(formatMoneyRange(150, 150, usd)).toBe("≈ $3.00");
  expect(formatBudgetRange("700-1000")).toBe("₱700 – ₱1,000");
  expect(formatBudgetRange("1500+")).toBe("₱1,500+");
  expect(formatCompactMoney(750)).toBe("₱750");
  expect(formatCompactMoney(1000)).toBe("₱1k");
  expect(formatCompactMoney(1500)).toBe("₱1.5k");
});

it("rounds down per-person budgets and never mistakes a foreign amount for PHP", () => {
  expect(toPhp(20, "PHP", null)).toBe(20);
  expect(toPhp(20, "USD", { USD: 0.03 })).toBe(666);
  expect(toPhp(20, "USD", null)).toBeNull();
});
