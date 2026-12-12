import { useRef, useState } from "react";
import { Link, useLocation,useParams } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { Failure, Loading, Screen } from "../components/Chrome";
import { Photo,Rating } from "../components/Business";
import { useDirectory,useActivities, useDeleteActivity, usePlan } from "../hooks/data";
import { categories, dayLabel, planDates,planTitle, timeline } from "../domain";
export default function PlanDetail() {
  const id = Number(useParams().id);
  const detail = usePlan(id),
    activities = useActivities(id),
    remove = useDeleteActivity(id);
  const [confirm, setConfirm] = useState<number>();
  const directory=useDirectory();
  const {state}=useLocation();
  const trigger=useRef<HTMLButtonElement>(null);
  const [removed,setRemoved]=useState(false);
  const plan = detail.data;
  const editable = plan?.status === "Draft";
  return (
    <Screen title={plan ? planTitle(plan) : "Travel plan"} back="/trips">
      {detail.isError || activities.isError ? (
        <Failure
          retry={() => {
            void detail.refetch();
            void activities.refetch();
          }}
        >
          Couldn’t open this plan.
        </Failure>
      ) : !plan || !activities.data ? (
        <Loading />
      ) : (
        <>
          {removed ? <p role="status">Activity removed.</p> : state?.added && <p role="status">Added to {dayLabel(state.added)}.</p>}
          <p>
            {plan.status} · {planDates(plan)}
          </p>
          {plan.accommodation &&
            !activities.data.some((a) => a.notes === "lodging") && (
              <Link
                className="te-action"
                state={{ pushed: true }}
                to={`/businesses/${plan.accommodation.business_id}`}
              >
                Lodging: {plan.accommodation.name}
              </Link>
            )}
          {!plan.start_date && editable && (
            <Link
              className="te-action"
              state={{ pushed: true }}
              to={`/pick?plan=${id}`}
            >
              <Plus aria-hidden="true" />
              Add activity
            </Link>
          )}
          {timeline(plan, activities.data).map(({ date, items }, index) => (
            <section className="te-day" key={date}>
              <h2>
                {date ? `Day ${index + 1}` : "Unscheduled"}
                {date && <small>{dayLabel(date)}</small>}
              </h2>
              <ol>
                {items.map((item) => {
                  const name = item.business?.name || item.name || "Activity";
                  const place=directory.data?.find(b=>b.id===item.business_id);
                  const label = (<> 
                    {place && <Photo category={categories(place)[0] ?? "Tagaytay"} src={place.media.cover || place.media.gallery[0]}/>}

                    <span className="te-info">
                      {item.notes && <small>{item.notes}</small>}
                      <strong>{name}</strong>
                      {place && <Rating value={place.rating}/>}
                    </span></>
                  );
                  return (
                    <li key={item.activity_id}>
                      <div className="te-line">
                        {item.business_id ? (
                          <Link
                            to={`/businesses/${item.business_id}`}
                            state={{ pushed: true }}
                          >
                            {label}
                          </Link>
                        ) : (
                          label
                        )}
                        {editable && (
                          <button
                            aria-label={`Delete ${name}`}
                            className="te-round"
                            disabled={remove.isPending}
                            onClick={(e) => {
                              trigger.current=e.currentTarget;
                              setRemoved(false);
                              remove.reset();
                              setConfirm(item.activity_id);
                            }}
                          >
                            <Trash2 />
                          </button>
                        )}
                      </div>
                      {confirm === item.activity_id && (
                        <div className="te-confirm" role="alertdialog" aria-label={`Remove ${name} from the plan?`} onKeyDown={e=>{if(e.key==="Escape" && !remove.isPending){setConfirm(undefined);trigger.current?.focus()}}}>
                          <p>Remove this activity from the plan?</p>
                          <button
                            className="te-action"
                            disabled={remove.isPending}
                            autoFocus onClick={() => {setConfirm(undefined);trigger.current?.focus()}}
                          >
                            Cancel
                          </button>
                          <button
                            className="te-action te-danger"
                            disabled={remove.isPending}
                            onClick={() =>
                              remove.mutate(item.activity_id, {
                                onSuccess: () => {setConfirm(undefined);setRemoved(true)},
                              })
                            }
                          >
                            {remove.isPending ? "Removing…" : "Remove"}
                          </button>
                          {remove.isError && (
                            <p role="alert">Couldn’t remove it. Try again.</p>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              {!items.length && <p>No activities yet.</p>}
              {editable && date && (
                <Link
                  className="te-action"
                  state={{ pushed: true }}
                  to={`/pick?plan=${id}&date=${date}`}
                >
                  <Plus aria-hidden="true" />
                  Add activity
                </Link>
              )}
            </section>
          ))}
        </>
      )}
    </Screen>
  );
}