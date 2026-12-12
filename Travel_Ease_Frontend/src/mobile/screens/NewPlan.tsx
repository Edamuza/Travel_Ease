import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Dates, initialDates } from "../components/Dates";
import { Screen } from "../components/Chrome";
import { useCreatePlan } from "../hooks/data";
export default function NewPlan() {
  const [title, setTitle] = useState("");
  const [dates, setDates] = useState(initialDates);
  const [params] = useSearchParams();
  const business = Number(params.get("business"));
  const create = useCreatePlan();
  const navigate = useNavigate();
  return (
    <Screen title="New travel plan" back="/trips">
      <p>Tagaytay City</p>
      <form
        className="te-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim() || create.isPending) return;
          create.mutate(
            {
              title: title.trim(),
              start_date: dates.startDate,
              end_date: dates.endDate,
            },
            {
              onSuccess: (plan) =>
                navigate(
                  business
                    ? `/businesses/${business}/add?plan=${plan.id}`
                    : `/trips/${plan.id}`,
                  { replace: true },
                ),
            },
          );
        }}
      >
        <label>
          Plan name
          <input
            type="text"
            placeholder="Weekend in Tagaytay"
            required
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <Dates value={dates} onChange={setDates} />
        <small>Plans are visible to everyone using the demo account.</small>
        {create.isError && (
          <p role="alert">
            Couldn’t create the plan. Check your connection and try again.
          </p>
        )}
        <button
          className="te-primary"
          disabled={!title.trim() || create.isPending}
        >
          {create.isPending ? "Creating…" : "Create plan"}
        </button>
      </form>
    </Screen>
  );
}
