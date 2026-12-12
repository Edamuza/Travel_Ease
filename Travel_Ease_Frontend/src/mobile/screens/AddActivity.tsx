import { useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Plus } from "lucide-react";
import { useBusinessDetail } from "../../features/businesses/queries";
import { useAddActivity, usePlans } from "../hooks/data";
import { Loading, Screen, Failure } from "../components/Chrome";
import { datePart, planDates, planTitle, today } from "../domain";
export default function AddActivity() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const business = useBusinessDetail(id);
  const plans = usePlans();
  const add = useAddActivity();
  const navigate = useNavigate();
  const [planId, setPlanId] = useState(Number(params.get("plan") ?? localStorage.getItem("te-last-draft")));
  const [day, setDay] = useState(params.get("date") || "");
  const plan =
    plans.data?.find((p) => p.id === planId);
  const b = business.data;
  const start = datePart(plan?.start_date),
    end = datePart(plan?.end_date);
  const date = day || start || end || today();
  return (
    <Screen title="Add to trip" back={`/businesses/${id}`}>
      {business.isError || plans.isError ? (
        <Failure
          retry={() => {
            void plans.refetch();
            void business.refetch();
          }}
        >
          Couldn’t load the business or your drafts.
        </Failure>
      ) : !b || !plans.data ? (
        <Loading />
      ) : (
        <>
          <p>{b.name}</p>
          {plans.data.length ? (
            <form
              className="te-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!plan || add.isPending) return;
                add.mutate(
                  {
                    travel_plan_id: plan.id,
                    business_id: b.id,
                    name: b.name,
                    location: b.location.address,
                    target_date: date,
                  },
                  {
                    onSuccess: () => {
                      localStorage.setItem("te-last-draft",String(plan.id));
                      navigate(`/trips/${plan.id}`, { replace: true,state:{added:date} });
                    },
                  },
                );
              }}
            >
              <label>
                Draft travel plan
                <select
                  required
                  value={plan?.id ?? ""}
                  onChange={(e) => {
                    setPlanId(Number(e.target.value));
                    setDay("");
                    add.reset();
                  }}
                >
                  {!plan && <option value="">Choose a draft</option>}
                  {plans.data.map((p) => (
                    <option key={p.id} value={p.id}>
                      {planTitle(p)} ({planDates(p)}) #{p.id}
                    </option>
                  ))}
                </select>
              </label>
              {plan && (
                <label>
                  Activity date
                  <input
                    type="date"
                    min={start}
                    max={end}
                    value={date}
                    required
                    onChange={(e) => setDay(e.target.value)}
                  />
                </label>
              )}
              {add.isError && (
                <p role="alert">
                  Couldn’t add this activity. Check the business location and
                  your connection, then try again.
                </p>
              )}
              <button disabled={add.isPending || !plan} className="te-primary">
                {add.isPending ? "Adding…" : "Add activity"}
              </button>
            </form>
          ) : (
            <p>Create a draft before you add this business.</p>
          )}
          <Link
            className="te-action"
            state={{ pushed: true }}
            to={`/trips/new?business=${b.id}`}
          >
            <Plus aria-hidden="true" />
            New travel plan
          </Link>
        </>
      )}
    </Screen>
  );
}