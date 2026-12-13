import { useState } from "react";
import { isAxiosError } from "axios";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Check, Minus, Plus, Sparkles } from "lucide-react";
import { Screen } from "../components/Chrome";
import { Dates, initialDates } from "../components/Dates";
import type { TripRequest } from "../domain";
import { budgetConversionError, useGenerate } from "../hooks/data";
import { useMoney } from "../hooks/useMoney";
import { groupBudgetPhp } from "./helpers";
import { useCreatePlannerTrip } from "./hooks";
import "./planner.css";

const INTEREST_CHOICES: TripRequest["interests"] = [
  "food",
  "nature",
  "adventure",
  "culture",
  "relax",
];

function daySpan(startDate: string, endDate: string): number {
  const diff = Date.parse(endDate) - Date.parse(startDate);
  if (Number.isNaN(diff) || diff < 0) return 0;
  return Math.floor(diff / 86_400_000) + 1;
}

export function NewTripFlow() {
  const [title, setTitle] = useState("");
  const [dates, setDates] = useState(initialDates);
  const [partySize, setPartySize] = useState(2);
  const [budget, setBudget] = useState("");
  const [interests, setInterests] = useState<TripRequest["interests"]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);

  const createTrip = useCreatePlannerTrip();
  const { currency, rates, ratesLoading } = useMoney();
  const generate = useGenerate();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const isBusy = createTrip.isPending || generate.isPending;
  const parsedBudget = budget.trim() ? Math.round(Number(budget)) : undefined;
  const spanDays = daySpan(dates.startDate, dates.endDate);

  const insufficientPlaces =
    isAxiosError(generate.error) &&
    generate.error.response?.data?.code === "NOT_ENOUGH_PLACES";

  function handleCreateEmpty(e: React.FormEvent) {
    e.preventDefault();
    if (isBusy) return;
    setValidationError(null);
    generate.reset();

    const cleanTitle = title.trim() || "Tagaytay weekend";
    if (!dates.startDate || !dates.endDate || dates.endDate < dates.startDate) {
      setValidationError("Choose valid start and end dates.");
      return;
    }

    const dailyBudgetPhp = groupBudgetPhp(parsedBudget, partySize, currency, rates);
    if (parsedBudget && dailyBudgetPhp === null && ratesLoading) {
      setValidationError("Getting today’s exchange rate. Try again in a moment.");
      return;
    }
    if (parsedBudget && dailyBudgetPhp === null) {
      setValidationError("Can’t convert your budget right now. Try PHP or try again later.");
      return;
    }
    createTrip.mutate(
      {
        title: cleanTitle,
        start_date: dates.startDate,
        end_date: dates.endDate,
        partySize,
        dailyBudgetPhp,
      },
      {
        onSuccess: (plan) => {
          const search = new URLSearchParams({ search: "1" });
          const business = params.get("business");
          if (business) search.set("business", business);
          navigate(`/trips/${plan.id}/plan?${search}`, { replace: true });
        },
      },
    );
  }

  function handleFillMyDays() {
    if (isBusy) return;
    setValidationError(null);
    createTrip.reset();
    if (!dates.startDate || !dates.endDate || spanDays < 1) {
      setValidationError("Choose valid start and end dates.");
      return;
    }
    if (spanDays > 7) {
      setValidationError(
        "Fill my days supports up to 7 days. Shorten your dates or create an empty trip.",
      );
      return;
    }

    const payload: TripRequest = {
      destination: "Tagaytay City",
      startDate: dates.startDate,
      endDate: dates.endDate,
      partySize,
      interests,
      travelerType: "not_stated",
      ...(parsedBudget !== undefined && parsedBudget >= 0
        ? { budgetMax: parsedBudget, budgetCurrency: currency }
        : {}),
    };

    generate.mutate(payload, {
      onSuccess: (draft) => {
        navigate(`/trips/${draft.plan.id}/plan`, { replace: true });
      },
    });
  }

  return (
    <Screen title="New trip" back="/trips">
      <p>
        Plan your Tagaytay City trip on the live map, or let TravelEase fill
        your days with a draft itinerary.
      </p>
      <form className="te-form" onSubmit={handleCreateEmpty}>
        <label>
          Trip name
          <input
            type="text"
            placeholder="Tagaytay weekend"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <Dates value={dates} onChange={setDates} />

        <div className="te-group">
          <div className="te-field">
            <span>Party size</span>
            <div className="te-step">
              <button
                type="button"
                className="te-round"
                aria-label="Decrease party size"
                disabled={partySize <= 1 || isBusy}
                onClick={() => setPartySize((n) => Math.max(1, n - 1))}
              >
                <Minus size={18} aria-hidden="true" />
              </button>
              <output aria-label="Party size">{partySize}</output>
              <button
                type="button"
                className="te-round"
                aria-label="Increase party size"
                disabled={partySize >= 50 || isBusy}
                onClick={() => setPartySize((n) => Math.min(50, n + 1))}
              >
                <Plus size={18} aria-hidden="true" />
              </button>
            </div>
          </div>

          <label className="te-field">
            <span>
              Daily budget ({currency})<small>Per person, optional</small>
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              placeholder="Optional"
              value={budget}
              onChange={(e) => {
                setBudget(e.target.value);
                if (generate.isError) generate.reset();
              }}
            />
          </label>
        </div>

        <fieldset>
          <legend>Interests (optional for Fill my days)</legend>
          <div className="te-interests">
            {INTEREST_CHOICES.map((item) => {
              const selected = interests.includes(item);
              return (
                <button
                  key={item}
                  type="button"
                  className="te-glass"
                  aria-pressed={selected}
                  onClick={() =>
                    setInterests((cur) =>
                      selected ? cur.filter((i) => i !== item) : [...cur, item],
                    )
                  }
                >
                  {selected && <Check size={14} aria-hidden="true" />}
                  {item}
                </button>
              );
            })}
          </div>
        </fieldset>

        {validationError && <p role="alert">{validationError}</p>}
        {createTrip.isError && (
          <p role="alert">
            Couldn’t create the trip. Check your connection and try again.
          </p>
        )}
        {generate.isError && (
          <p role="alert">
            {insufficientPlaces
              ? "Not enough places match that budget yet. Try raising or clearing the budget."
              : budgetConversionError(generate.error) ??
                "Couldn’t generate a draft right now. Try again or build on the map."}
          </p>
        )}

        <div className="te-planner-new-actions">
          <button type="submit" className="te-primary" disabled={isBusy}>
            {createTrip.isPending ? "Creating…" : "Create trip"}
          </button>
          <button
            type="button"
            className="te-action"
            disabled={isBusy}
            onClick={(e) => {
              if (e.currentTarget.form?.reportValidity()) handleFillMyDays();
            }}
          >
            <Sparkles size={16} aria-hidden="true" />
            {generate.isPending ? "Filling your days…" : "Fill my days"}
          </button>
        </div>
      </form>
    </Screen>
  );
}

export default NewTripFlow;
