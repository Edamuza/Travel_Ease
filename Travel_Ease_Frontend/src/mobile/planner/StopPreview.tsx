import {
  AlertTriangle,
  Clock,
  MapPin,
  Navigation,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { categories, price, weekdays, type Business } from "../domain";
import { useMoney } from "../hooks/useMoney";
import { Gallery } from "../components/Gallery";
import { NeedsConnection, needsConnection } from "../components/Offline";
import { Photo, Rating } from "../components/Business";
import { directionsUrl, formatSlotLabel } from "./helpers";
import {
  PLANNER_SLOTS,
  type LatLng,
  type PlannerStop,
  type SlotName,
  type StopWarning,
} from "./types";

export interface StopPreviewProps {
  stop?: PlannerStop;
  business?: Business;
  coords: LatLng | null;
  editable?: boolean;
  /** Offline: Remove stays in place, dimmed, and says it needs a connection. */
  blocked?: boolean;
  dayLabelText?: string;
  warnings?: ReadonlyArray<StopWarning>;
  onClose: () => void;
  onRemove?: (stop: PlannerStop) => void;
  onChangeSlot?: (stop: PlannerStop, slot: SlotName) => void;
  onAddBusiness?: (business: Business) => void;
}

function formatDayName(day: string): string {
  return day.charAt(0).toUpperCase() + day.slice(1, 3);
}

export function StopPreview({
  stop,
  business,
  coords,
  editable = false,
  blocked = false,
  dayLabelText,
  warnings = [],
  onClose,
  onRemove,
  onChangeSlot,
  onAddBusiness,
}: StopPreviewProps) {
  const panel = useRef<HTMLDialogElement>(null);
  const { formatRange } = useMoney();
  const note = useId();
  useEffect(() => {
    const dialog = panel.current;
    if (dialog?.showModal) dialog.showModal();
    else dialog?.setAttribute("open", "");
    return () => dialog?.close?.();
  }, []);
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const place = business ?? stop?.business;
  const title = place?.name ?? stop?.name ?? "Place";
  const categoryList = place ? categories(place) : [];
  const primaryCategory = categoryList[0] || "Tagaytay City";

  const priceLabel = place ? price(place.priceRange, formatRange) : null;
  const address = (place?.location.address || stop?.activity.location)?.replace(
    /^N\/A,?\s*/i,
    "",
  );
  const directions = coords ? directionsUrl(coords) : null;

  const hoursRows = place?.hours
    ? weekdays
        .map((day) => {
          const entry = place.hours[day];
          if (!entry?.open || !entry?.close) return null;
          return { day, text: `${entry.open} – ${entry.close}` };
        })
        .filter((row): row is { day: string; text: string } => row !== null)
    : [];

  return (
    <dialog
      ref={panel}
      className="te-planner-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="te-planner-modal">
        <div className="te-planner-sheet-row">
          <div>
            <h3 className="te-planner-sheet-title">{title}</h3>
            <p className="te-planner-totals">
              <span>{primaryCategory}</span>
              {place?.rating ? <Rating value={place.rating} /> : null}
              {priceLabel ? <span>{priceLabel}</span> : null}
            </p>
          </div>
          <button
            type="button"
            className="te-planner-btn te-planner-btn-icon"
            aria-label="Close preview"
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="te-planner-modal-body">
          {place ? (
            <Gallery business={place} />
          ) : (
            <div className="te-planner-preview-hero">
              <Photo category={primaryCategory} alt={title} />
            </div>
          )}

          {warnings.length > 0 && (
            <div className="te-planner-warnings">
              {warnings.map((w, i) => (
                <span key={i} className="te-planner-warn-pill">
                  <AlertTriangle size={14} aria-hidden="true" />
                  {w.message}
                </span>
              ))}
            </div>
          )}

          {address && (
            <p className="te-planner-totals">
              <MapPin size={15} aria-hidden="true" />
              <span>{address}</span>
            </p>
          )}

          {stop && editable && onChangeSlot && !stop.isLodging && (
            <div>
              <p className="te-planner-totals" style={{ marginBottom: 6 }}>
                Slot
              </p>
              <div
                className="te-planner-days"
                role="group"
                aria-label="Change slot"
              >
                {PLANNER_SLOTS.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    className="te-planner-chip te-glass"
                    aria-pressed={stop.slot === slot}
                    onClick={() => onChangeSlot(stop, slot)}
                  >
                    {formatSlotLabel(slot)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {hoursRows.length === 0 && (
            <p className="te-planner-totals">Hours unavailable</p>
          )}
          {hoursRows.length > 0 && (
            <div className="te-planner-hours" aria-label="Opening hours">
              <div className="te-planner-totals" style={{ fontWeight: 600 }}>
                <Clock size={14} aria-hidden="true" />
                <span>Hours</span>
              </div>
              {hoursRows.map((row) => (
                <div key={row.day} className="te-planner-hours-row">
                  <span>{formatDayName(row.day)}</span>
                  <span>{row.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="te-planner-preview-actions">
          {directions && (
            <a
              className="te-planner-btn te-planner-btn-primary"
              href={directions}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Navigation size={16} aria-hidden="true" />
              Directions
            </a>
          )}

          {stop && (editable || blocked) && onRemove && (
            <button
              type="button"
              className="te-planner-btn te-planner-btn-danger"
              onClick={() => onRemove(stop)}
              {...needsConnection(blocked, note)}
            >
              <Trash2 size={16} aria-hidden="true" />
              Remove
            </button>
          )}

          {!stop && editable && place && onAddBusiness && (
            <button
              type="button"
              className="te-planner-btn te-planner-btn-primary"
              onClick={() => onAddBusiness(place)}
            >
              <Plus size={16} aria-hidden="true" />
              Add to {dayLabelText || "day"}
            </button>
          )}
          {stop && blocked && onRemove && <NeedsConnection id={note} />}
        </div>
      </div>
    </dialog>
  );
}
