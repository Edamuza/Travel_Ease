import { Link, useSearchParams } from "react-router-dom";
import { CalendarDays, ChevronRight, Plus, Sparkles } from "lucide-react";
import { Screen, Failure, Loading } from "../components/Chrome";
import { usePlans } from "../hooks/data";
import { planDates,planTitle } from "../domain";
const groups = { plans: "Drafts", ongoing: "Active", previous: "Past" };
export default function Trips() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("group");
  const queries={plans:usePlans(),ongoing:usePlans("ongoing"),previous:usePlans("previous")};
  const options=Object.entries(groups).filter(([id])=>id==="plans" || ((id==="ongoing" || id==="previous") && queries[id].data?.length));
  const group = (selected === "ongoing" || selected === "previous") && queries[selected].data?.length ? selected : "plans";
  const plans=queries[group];
  return (
    <Screen
      title="Trips"
      action={
        <Link
          aria-label="New plan"
          className="te-glass te-action"
          to="/trips/new"
          state={{ pushed: true }}
        >
          <Plus aria-hidden="true" />
          <span>New plan</span>
        </Link>
      }
    >
      <Link className="te-generate" to="/generate" state={{ pushed: true }}>
        <span className="te-glass te-action">
          <Sparkles aria-hidden="true" />
          Generate trip
          <ChevronRight aria-hidden="true" />
        </span>
      </Link>
      {options.length>1 ? <div className="te-segments">
        {options.map(([id, name]) => (
          <button
            key={id}
            aria-pressed={group === id}
            onClick={() => setParams({ group: id }, { replace: true })}
          >
            {name}
          </button>
        ))}
      </div> : <h2>Drafts</h2>}
      {plans.isPending ? (
        <Loading />
      ) : plans.isError ? (
        <Failure retry={plans.refetch}>Couldn’t load travel plans.</Failure>
      ) : plans.data.length ? (
        plans.data.map((plan) => (
          <Link
            className="te-place"
            key={plan.id}
            to={`/trips/${plan.id}`}
            state={{ pushed: true }}
          >
            <CalendarDays aria-hidden="true" />
            <span className="te-info">
              <strong>{planTitle(plan)}</strong>
              <span>{planDates(plan)}</span>
              {plans.data.some(other=>other.id!==plan.id && planTitle(other)===planTitle(plan)) && <small>Plan #{plan.id}</small>}
            </span>
            <ChevronRight aria-hidden="true" />
          </Link>
        ))
      ) : (
        <div className="te-message">
          <h2>
            {group === "plans" ? "Your first travel plan" : "No trips here yet"}
          </h2>
          <p>Generate a day-by-day draft or start with a blank plan.</p>
          <Link className="te-action" to="/trips/new" state={{ pushed: true }}>
            Create a plan
          </Link>
        </div>
      )}
    </Screen>
  );
}