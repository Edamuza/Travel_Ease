import { createContext, useContext, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { endpoints } from "../../config/api";
import {
  formatMoney, formatMoneyRange, isCurrencyCode,
  type CurrencyCode, type Rates,
} from "../../lib/money";
import api, { type AuthUser } from "../../services/api";
import { assertOnline } from "../offline";
import { ratesKey, travelerKey } from "./data";

interface Money {
  currency: CurrencyCode;
  rates: Rates | null;
  /** Rates are being fetched for a non-PHP currency (not a failure yet). */
  ratesLoading: boolean;
  format: (php: number) => string;
  formatRange: (min: number, max: number) => string;
  setCurrency: (currency: CurrencyCode) => void;
  saving: boolean;
  error: Error | null;
}

export const MoneyContext = createContext<Money>({
  currency: "PHP",
  rates: null,
  ratesLoading: false,
  format: formatMoney,
  formatRange: formatMoneyRange,
  setCurrency: () => {},
  saving: false,
  error: null,
});

export function useMoney() {
  return useContext(MoneyContext);
}

// One observer for the whole directory, not a query and mutation per card.
export function useTravelerMoney(user?: AuthUser): Money {
  const cache = useQueryClient();
  const currency = isCurrencyCode(user?.display_currency) ? user.display_currency : "PHP";
  const { data: rates = null, isFetching: ratesFetching } = useQuery({
    queryKey: ratesKey,
    enabled: currency !== "PHP",
    staleTime: 60 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const { data } = await api.get<{ base: string; rates: Rates }>(endpoints.currency.rates);
      if (data.base !== "PHP" || !data.rates) throw new Error("Exchange rates unavailable");
      return data.rates;
    },
  });
  const { mutate, isPending, error } = useMutation({
    networkMode: "always",
    onMutate: (next: CurrencyCode) => {
      assertOnline("change currency");
      // A traveler refetch in flight would overwrite the optimistic choice.
      void cache.cancelQueries({ queryKey: travelerKey });
      const previous = cache.getQueryData<AuthUser>(travelerKey);
      if (!previous || !isCurrencyCode(next)) throw new Error("Invalid currency change");
      cache.setQueryData(travelerKey, { ...previous, display_currency: next });
      return previous;
    },
    mutationFn: async (next: CurrencyCode) => {
      assertOnline("change currency");
      const { data } = await api.put<{ display_currency: CurrencyCode }>(
        endpoints.user.currency, { currency: next },
      );
      if (data.display_currency !== next) throw new Error("Currency not saved");
    },
    onError: (_, next, previous) => {
      if (!previous) return;
      cache.setQueryData<AuthUser>(travelerKey, (current) =>
        current?.user_id === previous.user_id && current.display_currency === next
          ? { ...current, display_currency: previous.display_currency }
          : current,
      );
    },
  });
  return useMemo(() => ({
    currency,
    rates,
    ratesLoading: rates === null && ratesFetching,
    format: (php: number) => formatMoney(php, { currency, rates }),
    formatRange: (min: number, max: number) => formatMoneyRange(min, max, { currency, rates }),
    setCurrency: mutate,
    saving: isPending,
    error,
  }), [currency, rates, ratesFetching, mutate, isPending, error]);
}
