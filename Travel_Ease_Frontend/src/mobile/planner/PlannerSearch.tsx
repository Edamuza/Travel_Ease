import { useEffect, useLayoutEffect, useRef, useMemo, useState } from "react";
import { ArrowLeft, Plus, Search, X } from "lucide-react";
import { categories, categoryGroups, price, type Business } from "../domain";
import { Loading, Failure } from "../components/Chrome";
import { Photo, Rating } from "../components/Business";
import {
  filterAndSortBusinesses,
  formatDistance,
  formatSlotLabel,
} from "./helpers";
import {
  PLANNER_SLOTS,
  type CategoryGroup,
  type LatLng,
  type PlannerStop,
  type SearchResultItem,
  type SlotName,
  type SortOption,
} from "./types";

export interface PlannerSearchProps {
  businesses: ReadonlyArray<Business>;
  dayLabelText: string;
  existingStops: ReadonlyArray<PlannerStop>;
  anchor: LatLng | null;
  anchorLabel: string;
  addingBusinessId?: number | null;
  loading: boolean;
  failed: boolean;
  retry: () => void;
  initialBusinessId: number;
  chosenSlot: SlotName;
  onChooseSlot: (slot: SlotName) => void;
  onAdd: (business: Business) => void;
  onPreview?: (item: SearchResultItem) => void;
  onResultsChange?: (items: SearchResultItem[]) => void;
  onClose?: () => void;
}

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "nearest", label: "Nearest" },
  { value: "top-rated", label: "Top rated" },
  { value: "cheapest", label: "Cheapest" },
];

export function PlannerSearch({
  businesses,
  dayLabelText,
  existingStops,
  anchor,
  anchorLabel,
  addingBusinessId = null,
  onAdd,
  loading,
  failed,
  retry,
  chosenSlot,
  onChooseSlot,
  initialBusinessId,
  onPreview,
  onResultsChange,
  onClose,
}: PlannerSearchProps) {
  const [typedQuery, setQuery] = useState<string>();
  const query =
    typedQuery ??
    businesses.find((b) => b.id === initialBusinessId)?.name ??
    "";
  const [group, setGroup] = useState<CategoryGroup | "All">("All");
  const [sort, setSort] = useState<SortOption>("nearest");

  const slotRow = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = slotRow.current;
    const selected = row?.querySelector<HTMLButtonElement>(
      "[aria-pressed=true]",
    );
    if (row && selected)
      row.scrollLeft =
        selected.offsetLeft - (row.clientWidth - selected.offsetWidth) / 2;
  }, [chosenSlot]);

  const excludeIds = useMemo(
    () =>
      new Set(
        existingStops
          .map((s) => s.activity.business_id)
          .filter((id): id is number => typeof id === "number"),
      ),
    [existingStops],
  );

  const results = useMemo(
    () =>
      filterAndSortBusinesses(businesses, {
        query,
        group,
        sort,
        anchor,
        excludeIds,
      }),
    [businesses, query, group, sort, anchor, excludeIds],
  );

  useEffect(() => {
    onResultsChange?.(results);
  }, [results, onResultsChange]);

  return (
    <div className="te-planner-search" data-testid="planner-search">
      <div className="te-planner-sheet-row">
        {onClose && (
          <button type="button" className="te-planner-btn" onClick={onClose}>
            <ArrowLeft size={16} aria-hidden="true" />
            Back to {dayLabelText}
          </button>
        )}
        <span className="te-planner-totals">
          {results.length} {results.length === 1 ? "place" : "places"}
        </span>
      </div>

      <div className="te-planner-search-bar">
        <Search size={18} aria-hidden="true" />
        <input
          type="search"
          aria-label="Search places in Tagaytay"
          placeholder="Search Tagaytay places…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className="te-planner-btn te-planner-btn-icon"
            aria-label="Clear search"
            onClick={() => setQuery("")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      <div
        className="te-planner-days"
        role="group"
        aria-label="Filter by category"
      >
        {(["All", ...categoryGroups] as const).map((item) => (
          <button
            key={item}
            type="button"
            className="te-planner-chip te-glass"
            aria-pressed={group === item}
            onClick={() => setGroup(item)}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="te-planner-sort" role="group" aria-label="Sort places">
        {SORT_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={sort === opt.value}
            onClick={() => setSort(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div
        className="te-planner-days te-planner-slots"
        role="group"
        ref={slotRow}
        aria-label="Slot for added place"
      >
        {PLANNER_SLOTS.map((slot) => (
          <button
            key={slot}
            type="button"
            className="te-planner-chip te-glass"
            aria-pressed={chosenSlot === slot}
            onClick={() => onChooseSlot(slot)}
          >
            {formatSlotLabel(slot)}
          </button>
        ))}
      </div>

      {loading ? (
        <Loading />
      ) : failed ? (
        <Failure retry={retry}>Couldn’t load places.</Failure>
      ) : results.length === 0 ? (
        <div className="te-planner-empty">
          <p>No matching places found.</p>
        </div>
      ) : (
        <ul className="te-planner-result-list" aria-label="Matching places">
          {results.map((item) => {
            const { business, distanceMeters } = item;
            const category = categories(business)[0] || "Tagaytay City";
            const cover =
              business.media.cover || business.media.gallery[0] || null;
            const priceLabel = price(business.priceRange);
            const isAdding = addingBusinessId === business.id;
            return (
              <li
                key={business.id}
                className="te-planner-result"
                data-testid={`search-result-${business.id}`}
              >
                <button
                  type="button"
                  className="te-planner-stop-main"
                  onClick={() => onPreview?.(item)}
                >
                  <span className="te-planner-thumb">
                    <Photo src={cover} category={category} />
                  </span>
                  <span className="te-planner-stop-info">
                    <span className="te-planner-stop-name">
                      {business.name}
                    </span>
                    <span className="te-planner-stop-meta">
                      {business.rating ? (
                        <Rating value={business.rating} />
                      ) : null}
                      {priceLabel ? <span>{priceLabel}</span> : null}
                      {distanceMeters !== null && (
                        <span>
                          {formatDistance(distanceMeters)} from {anchorLabel}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="te-planner-btn te-planner-btn-primary"
                  aria-label={`Add ${business.name} to ${dayLabelText}`}
                  disabled={addingBusinessId !== null}
                  onClick={() => onAdd(business)}
                >
                  <Plus size={16} aria-hidden="true" />
                  {isAdding ? "Adding…" : "Add"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
