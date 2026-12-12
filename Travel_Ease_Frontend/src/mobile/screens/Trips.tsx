import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronRight, Plus, Sparkles, Trash2 } from "lucide-react";
import { Screen, Failure, Loading } from "../components/Chrome";
import { DeleteTripSheet } from "../components/TripSheets";
import { useDrag } from "../gestures/drag";
import { snap } from "../gestures/physics";
import { usePlans, useTripAccess } from "../hooks/data";
import { deleteTripWithUndo } from "../hooks/tripDeletion";
import { planDates, planTitle, type Plan } from "../domain";
const groups = { plans: "Drafts", ongoing: "Active", previous: "Past" };
const REVEAL = 88;

// The row slides aside to uncover Delete. The same button follows the row in
// reading order, so VoiceOver and keyboards reach it without the swipe. Only
// the owner can delete, so a trip shared with the Traveler is a plain row.
function TripRow({ plan, twin, open, setOpen, onDelete }: {
  plan: Plan;
  twin: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  onDelete: (row: HTMLElement | null) => void;
}) {
  const row = useRef<HTMLAnchorElement>(null);
  const swipe = useDrag();
  const { canDelete } = useTripAccess(plan);
  const title = planTitle(plan);
  // Another row opened, or the Traveler backed out of deleting: slide shut.
  useEffect(() => {
    const layer = row.current;
    if (open || !layer?.style.transform) return;
    swipe.animate({ layer, axis: "x", origin: -REVEAL, finish: () => { layer.style.transform = ""; } }, 0);
  }, [open, swipe]);
  // Like a system list, scrolling away puts an uncovered Delete back.
  useEffect(() => {
    const scroller = open && row.current?.closest(".te-scroll");
    if (!scroller) return;
    const close = () => setOpen(false);
    scroller.addEventListener("scroll", close, { passive: true, once: true });
    return () => scroller.removeEventListener("scroll", close);
    // setOpen only ever names this row, so the first one is as good as the last.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const handlers = swipe.bind(() => {
    const layer = row.current;
    if (!layer) return;
    const width = layer.offsetWidth;
    let pulled = false;
    return {
      layer, axis: "x", origin: open ? -REVEAL : 0, min: -width, max: 0,
      accept: dx => open || dx < 0,
      // A long, deliberate pull asks to delete. Momentum alone only reveals.
      target: (projected, actual) => {
        pulled = actual < -width * 0.6;
        return pulled ? -REVEAL : snap(projected, [-REVEAL, 0]);
      },
      finish: target => {
        if (!target) layer.style.transform = "";
        setOpen(!!target);
        if (pulled) onDelete(layer);
      },
    };
  });
  return (
    <div className={`te-trip ${open ? "is-open" : ""}`}>
      <Link
        ref={row}
        className="te-place"
        to={`/trips/${plan.id}`}
        state={{ pushed: true }}
        draggable={false}
        {...(canDelete ? handlers : null)}
        onClick={(e) => {
          if (!open) return;
          e.preventDefault();
          setOpen(false);
        }}
      >
        <CalendarDays aria-hidden="true" />
        <span className="te-info">
          <strong>{title}</strong>
          <span>{planDates(plan)}</span>
          {twin && <small>Plan #{plan.id}</small>}
        </span>
        <ChevronRight aria-hidden="true" />
      </Link>
      {canDelete && (
        <button
          type="button"
          className="te-trip-delete"
          aria-label={`Delete ${title}${twin ? `, plan #${plan.id}` : ""}`}
          onClick={() => onDelete(row.current)}
        >
          <Trash2 aria-hidden="true" />
          Delete
        </button>
      )}
    </div>
  );
}

export default function Trips() {
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const [openId, setOpenId] = useState<number | null>(null);
  const [asking, setAsking] = useState<{ plan: Plan; row: HTMLElement | null } | null>(null);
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
          <TripRow
            key={plan.id}
            plan={plan}
            twin={plans.data.some(other=>other.id!==plan.id && planTitle(other)===planTitle(plan))}
            open={openId === plan.id}
            setOpen={(open) => setOpenId((id) => open ? plan.id : id === plan.id ? null : id)}
            onDelete={(row) => setAsking({ plan, row })}
          />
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
      {asking && (
        <DeleteTripSheet
          title={planTitle(asking.plan)}
          // Back to the row if it is still there, otherwise to the screen.
          restore={() => asking.row?.isConnected ? asking.row : document.querySelector<HTMLElement>(".te-page .te-scroll")}
          onCancel={() => {
            setAsking(null);
            setOpenId(null);
          }}
          onConfirm={() => {
            setAsking(null);
            setOpenId(null);
            deleteTripWithUndo(client, asking.plan);
          }}
        />
      )}
    </Screen>
  );
}
