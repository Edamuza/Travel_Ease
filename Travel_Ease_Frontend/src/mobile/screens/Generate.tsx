import { isAxiosError } from "axios";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronRight, Minus, Plus, Sparkles } from "lucide-react";
import { Dates, initialDates } from "../components/Dates";
import { Photo, Rating } from "../components/Business";
import { Screen } from "../components/Chrome";
import { dayLabel, planTitle, type Draft, type TripRequest } from "../domain";
import { budgetConversionError, useGenerate } from "../hooks/data";
import { useMoney } from "../hooks/useMoney";

const choices: TripRequest["interests"] = [
  "food",
  "nature",
  "adventure",
  "culture",
  "relax",
];
function Preview({ draft }: { draft: Draft }) {
  return (
    <Screen
      title={planTitle(draft.plan)}
      back="/trips"
      footer={
        <Link to={`/trips/${draft.plan.id}`} replace className="te-primary">
          Open in Trips
          <ChevronRight aria-hidden="true" />
        </Link>
      }
    >
      <p className="te-meta" role="status">
        <Check aria-hidden="true" />
        Draft saved in Trips
      </p>
      {draft.days.map((day, index) => (
        <section className="te-day" key={day.date}>
          <h2>
            Day {index + 1}
            <small>{dayLabel(day.date)}</small>
          </h2>
          <ol>
            {day.slots.map(({ slot, activityId, business }) => (
              <li key={activityId}>
                <div className="te-line">
                  <Photo
                    category={business.category || slot}
                    src={business.cover}
                  />
                  <span className="te-info">
                    <small>{slot}</small>
                    <strong>{business.name}</strong>
                    <Rating value={business.rating} />
                  </span>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </Screen>
  );
}
export default function Generate() {
  const [dates, setDates] = useState(initialDates);
  const [budget, setBudget] = useState("");
  const [partySize, setPartySize] = useState(2);
  const [interests, setInterests] = useState<TripRequest["interests"]>([]);
  const [travelerType, setType] =
    useState<TripRequest["travelerType"]>("not_stated");
  const { currency } = useMoney();
  const generate = useGenerate();
  const error = generate.error;
  const insufficient =
    isAxiosError(error) && error.response?.data?.code === "NOT_ENOUGH_PLACES";
  if (generate.data) return <Preview draft={generate.data} />;
  return (
    <Screen title="Generate a trip" back="/trips">
      <p>Choose up to 7 days in Tagaytay City. We’ll save an editable day-by-day draft in Trips.</p>
      <form
        className="te-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (generate.isPending) return;
          generate.mutate({
            destination: "Tagaytay City",
            ...dates,
            partySize,
            interests,
            travelerType,
            ...(budget ? { budgetMax: Number(budget), budgetCurrency: currency } : {}),
          });
        }}
      >
        <Dates value={dates} onChange={setDates} week />
        <div className="te-group">
          <label className="te-field">
            <span>
              Daily budget ({currency})<small>Per person</small>
            </span>
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              max={1000000}
              aria-invalid={insufficient && !!budget}
              aria-describedby={insufficient && budget ? "te-trip-error" : undefined}
              placeholder="Any"
              value={budget}
              onChange={(e) => {setBudget(e.target.value);if(generate.isError)generate.reset()}}
            />
          </label>
          <div className="te-field">
            <span>Travelers</span>
            <div className="te-step">
              <button
                type="button"
                className="te-round"
                aria-label="Remove traveler"
                disabled={partySize <= 1}
                onClick={() => setPartySize(partySize - 1)}
              >
                <Minus />
              </button>
              <output>{partySize}</output>
              <button
                type="button"
                className="te-round"
                aria-label="Add traveler"
                disabled={partySize >= 20}
                onClick={() => setPartySize(partySize + 1)}
              >
                <Plus />
              </button>
            </div>
          </div>
        </div>
        <fieldset>
          <legend>Interests</legend>
          <div className="te-interests">
            {choices.map((item) => {
              const selected = interests.includes(item);
              return (
                <button
                  className="te-glass" key={item}
                  type="button"
                  aria-pressed={selected}
                  onClick={() =>
                    setInterests(
                      selected
                        ? interests.filter((i) => i !== item)
                        : [...interests, item],
                    )
                  }
                >
                  {selected && <Check aria-hidden="true" />}
                  {item}
                </button>
              );
            })}
          </div>
        </fieldset>
        <label>
          Traveler type
          <select
            value={travelerType}
            onChange={(e) => {
              const type = e.target.value;
              setType(
                type === "local" || type === "international"
                  ? type
                  : "not_stated",
              );
            }}
          >
            <option value="not_stated">Prefer not to say</option>
            <option value="local">Local</option>
            <option value="international">International</option>
          </select>
        </label>
        <small>
          This draft will be visible to everyone using the demo account.
        </small>
        {generate.isError && (
          <div role="alert" id="te-trip-error">
            {insufficient ? (
              <>
                Not enough businesses match every part of the day.{" "}
                {budget ? "Try a higher budget" : "Try other dates"} or{" "}
                <Link to="/trips/new" state={{ pushed: true }}>
                  create a plan manually
                </Link>
                .
              </>
            ) : (
              budgetConversionError(error) ??
              "Couldn’t generate your trip. Check your dates, budget and connection, then try again."
            )}
          </div>
        )}
        <button disabled={generate.isPending} className="te-primary">
          <Sparkles aria-hidden="true" />
          {generate.isPending ? "Building your draft…" : "Generate trip"}
        </button>
      </form>
    </Screen>
  );
}