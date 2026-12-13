import { useMoney } from "../hooks/useMoney";
import { useLayoutEffect, useRef, useState } from "react";
import { useDrag } from "../gestures/drag";
import { snap } from "../gestures/physics";
import {
  AlertTriangle,
  Car,
  ChevronDown,
  ChevronUp,
  Footprints,
  GripVertical,
  Home,
  Trash2,
} from "lucide-react";
import { categories, price } from "../domain";
import { Photo, Rating } from "../components/Business";
import {
  LONG_LEG_WARNING_SECONDS,
  formatLegSummary,
  formatSlotLabel,
} from "./helpers";
import type { PlannerStop, RouteLeg, StopWarning } from "./types";

export interface StopCardProps {
  stop: PlannerStop;
  index: number;
  total: number;
  editable: boolean;
  /** Offline: the reorder controls stay in place, dimmed, and do nothing. */
  blocked?: boolean;
  /** Id of the line that says why, for the blocked controls to point at. */
  note?: string;
  /** Offline: say that a leg is measured as the crow flies. */
  straightLine?: boolean;
  /** False where an order cannot be saved, such as stops without a date. */
  canReorder?: boolean;
  selected: boolean;
  outgoingLeg?: RouteLeg;
  warnings?: ReadonlyArray<StopWarning>;
  legWarnings?: ReadonlyArray<StopWarning>;
  onSelect: (stop: PlannerStop) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDragReorder: (fromIndex: number, toIndex: number) => void;
  onDelete: () => void;
  cardRef?: (el: HTMLLIElement | null) => void;
}

const REVEAL = 104;

export function StopCard({
  stop,
  index,
  total,
  editable,
  blocked = false,
  note,
  straightLine = false,
  canReorder = true,
  selected,
  outgoingLeg,
  warnings = [],
  legWarnings = [],
  onSelect,
  onMoveUp,
  onMoveDown,
  onDragReorder,
  onDelete,
  cardRef,
}: StopCardProps) {
  const card = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const { formatRange } = useMoney();
  const swipe = useDrag();
  const reorder = useDrag();
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (editable) return;
    swipe.reset();
    reorder.reset();
    if (card.current) card.current.style.transform = "";
    if (wrap.current) wrap.current.style.transform = "";
    setOpen(false);
  }, [editable, swipe, reorder]);

  const category = stop.business
    ? categories(stop.business)[0] || "Tagaytay City"
    : stop.isLodging
      ? "Stay"
      : "Tagaytay City";
  const cover =
    stop.business?.media.cover || stop.business?.media.gallery[0] || null;
  const priceLabel = stop.business ? price(stop.business.priceRange, formatRange) : null;
  const isLongLeg =
    outgoingLeg !== undefined &&
    outgoingLeg.durationSeconds > LONG_LEG_WARNING_SECONDS;

  const sortable = editable && canReorder && total > 1;
  const showOrder = sortable || (blocked && canReorder && total > 1);
  // Focusable but inert: VoiceOver reads it as dimmed, with the reason.
  const held = blocked
    ? ({ "aria-disabled": true, "aria-describedby": note } as const)
    : null;
  const swipeHandlers = swipe.bind(e => {
    const layer = card.current;
    if (!editable || !layer || !(e.target instanceof Element) || e.target.closest("[data-no-swipe]")) return;
    const width = layer.offsetWidth;
    return {
      axis: "x", layer, origin: open ? -REVEAL : 0, min: -width, max: 0,
      accept: dx => open || dx < 0,
      // Momentum alone can reveal, never delete. Require a deliberate pull.
      target: (projected, actual) => actual < -width * 0.7 && projected < -width / 2
        ? -width : snap(projected, [-REVEAL, 0]),
      finish: target => {
        setOpen(target === -REVEAL);
        if (target === -width) {
          layer.style.transform = "";
          onDelete();
        }
      },
    };
  });

  const reorderHandlers = reorder.bind(e => {
    const layer = wrap.current;
    const list = layer?.closest("ol");
    if (!sortable || !layer || !list) return;
    e.stopPropagation();
    const centers = Array.from(list.querySelectorAll(".te-planner-stop-wrap"), row => {
      const rect = row.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    const distances = centers.map(y => y - centers[index]);
    return {
      layer, axis: "y", origin: 0, min: distances[0], max: distances[distances.length - 1],
      target: (_, actual) => snap(actual, [0, ...distances]),
      finish: distance => {
        layer.style.transform = "";
        if (distance) onDragReorder(index, distances.indexOf(distance));
      },
    };
  });

  return (
    <li
      ref={cardRef}
      data-testid={`planner-stop-${stop.activity.activity_id}`}
      data-stop-index={index}
    >
      <div ref={wrap} className="te-planner-stop-wrap">
        {editable && (
          <button type="button" className="te-planner-swipe-bg" aria-label={`Remove ${stop.name}`}
            disabled={!open} aria-hidden={!open} onClick={onDelete}>
            <Trash2 size={16} />
            <span>Remove</span>
          </button>
        )}

        <div
          ref={card}
          className={`te-planner-stop ${selected ? "is-selected" : ""}`}
          {...swipeHandlers}
        >
          {showOrder && (
            <button
              type="button"
              data-no-swipe="true"
              className="te-planner-drag-handle"
              aria-label={`Drag to reorder ${stop.name}`}
              {...(sortable ? reorderHandlers : held)}
            >
              <GripVertical size={18} aria-hidden="true" />
            </button>
          )}

          <span
            className={`te-planner-num ${stop.isLodging ? "is-home" : ""}`}
            aria-hidden="true"
          >
            {stop.isLodging ? <Home size={14} /> : stop.visitNumber}
          </span>

          <button
            type="button"
            className="te-planner-stop-main"
            onClick={() => {
              if (open && card.current) {
                swipe.animate({ layer: card.current, axis: "x", origin: -REVEAL, finish: () => setOpen(false) }, 0);
                return;
              }
              onSelect(stop);
            }}
          >
            <span className="te-planner-thumb">
              <Photo src={cover} category={category} />
            </span>
            <span className="te-planner-stop-info">
              <span className="te-planner-stop-head">
                <span className="te-planner-stop-name">{stop.name}</span>
                {stop.slot && (
                  <span className="te-planner-slot">
                    {formatSlotLabel(stop.slot)}
                  </span>
                )}
              </span>
              <span className="te-planner-stop-meta">
                {stop.business?.rating ? (
                  <Rating value={stop.business.rating} />
                ) : null}
                {priceLabel ? <span>{priceLabel}</span> : null}
                {!stop.coords && <span>No map pin</span>}
              </span>
              {warnings.length > 0 && (
                <span className="te-planner-warnings">
                  {warnings.map((w, i) => (
                    <span key={i} className="te-planner-warn-pill">
                      <AlertTriangle size={12} aria-hidden="true" />
                      {w.message}
                    </span>
                  ))}
                </span>
              )}
            </span>
          </button>

          {showOrder && (
            <div className="te-planner-stop-actions">
              <div className="te-planner-order-col">
                <button
                  type="button"
                  data-no-swipe="true"
                  className="te-planner-order-btn"
                  aria-label={`Move ${stop.name} up`}
                  disabled={sortable && index === 0}
                  onClick={sortable ? onMoveUp : undefined}
                  {...held}
                >
                  <ChevronUp size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-no-swipe="true"
                  className="te-planner-order-btn"
                  aria-label={`Move ${stop.name} down`}
                  disabled={sortable && index === total - 1}
                  onClick={sortable ? onMoveDown : undefined}
                  {...held}
                >
                  <ChevronDown size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {outgoingLeg && (
        <div
          className={`te-planner-connector ${isLongLeg ? "is-long" : ""}`}
          data-testid={`planner-leg-${outgoingLeg.id}`}
        >
          <span className="te-planner-connector-line" aria-hidden="true" />
          {outgoingLeg.profile === "walking" ? (
            <Footprints size={15} aria-label="Walking" />
          ) : (
            <Car size={15} aria-label="Driving" />
          )}
          <span>
            {outgoingLeg.source === "straight" && "≈ "}
            {formatLegSummary(
              outgoingLeg.distanceMeters,
              outgoingLeg.durationSeconds,
            )}
          </span>
          {straightLine && outgoingLeg.source === "straight" && (
            <>
              <span aria-hidden="true">·</span>
              <span>straight-line</span>
            </>
          )}
          {legWarnings.length > 0 && (
            <span className="te-planner-warn-pill">
              <AlertTriangle size={12} aria-hidden="true" />
              {legWarnings[0].message}
            </span>
          )}
        </div>
      )}
    </li>
  );
}