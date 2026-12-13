import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSheet } from "../gestures/useSheet";
import {
  useNavigate,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  AlertTriangle,
  ChevronLeft,
  CircleCheck,
  MoreHorizontal,
  Plus,
  Undo2,
  X,
} from "lucide-react";
import { planTitle, type Business } from "../domain";
import { Failure, Loading, Screen } from "../components/Chrome";
import {
  NeedsConnection,
  isOfflineError,
  needsConnection,
} from "../components/Offline";
import { DeleteTripSheet, RenameTripSheet } from "../components/TripSheets";
import { rateFor, toPhp } from "../../lib/money";
import { useMoney } from "../hooks/useMoney";
import { useTripAccess } from "../hooks/data";
import { deleteTripWithUndo } from "../hooks/tripDeletion";
import {
  formatSavedAt,
  useIsOffline,
  useIsServerUnreachable,
  usePlanCacheInfo,
  usePrefetchPlanForOffline,
} from "../offline";
import {
  TAGAYTAY_CENTER,
  buildLegs,
  businessCoords,
  computeDayTotals,
  computeDayWarnings,
  formatDistance,
  formatDuration,
  suggestSlot,
} from "./helpers";
import { usePlanDays, useRoute, type DeletedStopSnapshot } from "./hooks";
import { PlannerMap } from "./PlannerMap";
import { PlannerSearch } from "./PlannerSearch";
import { StopCard } from "./StopCard";
import { StopPreview } from "./StopPreview";
import { TripMenu } from "./TripMenu";
import type {
  PlannerStop,
  SearchResultItem,
  SheetDetent,
  SlotName,
} from "./types";
import "./planner.css";

export interface TripPlannerProps {
  planId?: number;
}

const detents: SheetDetent[] = ["peek", "half", "full"];
function measureSheet(panel: HTMLElement) {
  const full = panel.offsetHeight;
  const height = panel.parentElement?.clientHeight ?? full;
  const bottom = parseFloat(getComputedStyle(panel).paddingBottom) || 0;
  const header = panel.querySelector("[data-sheet-head]")?.clientHeight ?? 64;
  const peek = Math.min(full - 2, header + 56 + bottom);
  const half = Math.min(full - 1, Math.max(peek + 1, height * 0.52));
  return [full - peek, full - half, 0] as const;
}

export function TripPlanner({ planId }: TripPlannerProps) {
  const params = useParams();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [searchParams] = useSearchParams();
  const resolvedPlanId = planId ?? Number(params.id);
  const client = useQueryClient();
  const { currency, rates, format } = useMoney();
  const budgetRate = rateFor(currency, rates);
  const budgetCurrency = budgetRate === null ? "PHP" : currency;
  const [orderError, setOrderError] = useState(false);

  const {
    plan,
    days,
    lodging,
    directory,
    directoryPending,
    directoryFailed,
    partySize,
    dailyBudgetPhp,
    updatePrefs,
    isLoading,
    isError,
    refetch,
    addStop,
    updateStop,
    deleteStop,
    restoreStop,
    reorderDay,
  } = usePlanDays(resolvedPlanId, { onOrderError: () => setOrderError(true) });
  const access = useTripAccess(plan);
  // While online, keep a copy of the trip and its places for later.
  usePrefetchPlanForOffline(
    Number.isFinite(resolvedPlanId) ? resolvedPlanId : undefined,
  );
  const saved = usePlanCacheInfo(resolvedPlanId);
  // Offline means the phone has no connection. A server that does not answer
  // is not that: nothing is dimmed, and a request that fails says so itself.
  const isOffline = useIsOffline();
  const unreachable = useIsServerUnreachable();
  const needsNote = useId();
  const undoNote = useId();

  const [selectedDate, setSelectedDate] = useState<string | undefined>(
    state?.added,
  );
  const [detent, setDetent] = useState<SheetDetent>("half");
  const [searchOpen, setSearchOpen] = useState(
    () => searchParams.get("search") === "1",
  );
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [selectedStopId, setSelectedStopId] = useState<number | null>(null);
  const [previewStopId, setPreviewStopId] = useState<number | null>(null);
  const [previewBusiness, setPreviewBusiness] = useState<Business | null>(null);

  const [addedId, setAddedId] = useState<number | null>(null);
  const [initialBusinessId, setInitialBusinessId] = useState(
    Number(searchParams.get("business")),
  );
  const [chosenSlot, setChosenSlot] = useState<SlotName | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tripSheet, setTripSheet] = useState<"rename" | "delete" | null>(null);
  const [notice, setNotice] = useState("");
  const menuButton = useRef<HTMLButtonElement>(null);
  const [deletedSnapshot, setDeletedSnapshot] =
    useState<DeletedStopSnapshot | null>(null);
  const saving =
    addStop.isPending ||
    updateStop.isPending ||
    deleteStop.isPending ||
    restoreStop.isPending;
  const headerRef = useRef<HTMLElement>(null);
  // Losing the connection closes search and puts the Rename and Delete sheets
  // away, as Trips does: nothing can be written until it is back. The menu
  // stays, since its items dim and say why.
  const [wasOffline, setWasOffline] = useState(isOffline);
  if (wasOffline !== isOffline) {
    setWasOffline(isOffline);
    if (isOffline) {
      setSearchOpen(false);
      setPreviewBusiness(null);
      setTripSheet(null);
    }
  }

  const containerRef = useRef<HTMLDivElement>(null);
  const stopCardRefs = useRef<Map<number, HTMLLIElement>>(new Map());
  // iOS can shrink the visual viewport without resizing the webview.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || isLoading) return;
    const update = () => {
      const root = containerRef.current;
      if (!root || viewport.scale !== 1) return;
      const keyboardOpen = window.innerHeight - viewport.height > 110;
      root.style.height = keyboardOpen ? `${viewport.height}px` : "";
      root.style.top = keyboardOpen ? `${viewport.offsetTop}px` : "";
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update, { passive: true });
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [isLoading]);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    };
  }, []);

  const clampedDayIndex = Math.max(
    0,
    days.findIndex((day) => day.date === selectedDate),
  );
  const activeDay = days[clampedDayIndex] ?? {
    date: "",
    dayNumber: 1,
    label: "Day 1",
    stops: [],
  };

  const draft = plan?.status === "Draft";
  // Stops are the owner's, an Admin's or an Editor's to change; a Viewer reads.
  const mayEdit = draft && access.canReorder;
  const editable = mayEdit && !isOffline;
  // Offline the same controls stay in place, dimmed, and say why.
  const blocked = mayEdit && isOffline;
  const searching = searchOpen && editable;
  const slot = chosenSlot ?? suggestSlot(activeDay.stops);
  function reorder(from: number, to: number) {
    setOrderError(false);
    reorderDay(activeDay.date, from, to);
  }
  function openSearch() {
    setInitialBusinessId(0);
    setChosenSlot(null);
    setSettingsOpen(false);
    setError(null);
    setSearchOpen(true);
    setDetent("half");
  }

  const straightLegs = useMemo(
    () => buildLegs(activeDay.stops),
    [activeDay.stops],
  );
  const roadLegs = useRoute(straightLegs);
  // Road routes need the network. Offline every leg is the straight line.
  const legs = isOffline ? straightLegs : roadLegs;

  const legsByFromStop = useMemo(() => {
    const map = new Map<number, (typeof legs)[number]>();
    for (const leg of legs) map.set(leg.fromStopId, leg);
    return map;
  }, [legs]);

  const totals = useMemo(
    () => computeDayTotals(activeDay.stops, legs, partySize),
    [activeDay.stops, legs, partySize],
  );

  const warnings = useMemo(
    () =>
      computeDayWarnings({
        date: activeDay.date,
        stops: activeDay.stops,
        legs,
        totals,
        dailyBudgetPhp,
        format,
      }),
    [activeDay.date, activeDay.stops, legs, totals, dailyBudgetPhp, format],
  );

  const overBudgetWarning = warnings.dayWarnings.find(
    (w) => w.kind === "over-budget",
  );

  // Anchor for Nearest search: previous stop with coords, else lodging, else Tagaytay center.
  const { anchor, anchorLabel } = useMemo(() => {
    const previous = activeDay.stops[activeDay.stops.length - 1];
    if (previous?.coords)
      return {
        anchor: previous.coords,
        anchorLabel: previous.isLodging ? "lodging" : "previous stop",
      };
    if (lodging?.coords) {
      return { anchor: lodging.coords, anchorLabel: "lodging" };
    }
    return { anchor: TAGAYTAY_CENTER, anchorLabel: "Tagaytay" };
  }, [activeDay.stops, lodging]);

  const previewStop = useMemo(
    () =>
      previewStopId !== null
        ? activeDay.stops.find((s) => s.activity.activity_id === previewStopId)
        : undefined,
    [activeDay.stops, previewStopId],
  );

  const focusTarget = useMemo(
    () =>
      previewStop?.coords ??
      (previewBusiness ? businessCoords(previewBusiness) : null),
    [previewStop, previewBusiness],
  );

  const scrollToStop = useCallback((id: number) => {
    requestAnimationFrame(() => {
      stopCardRefs.current.get(id)?.scrollIntoView?.({
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")
          .matches
          ? "instant"
          : "smooth",
        block: "nearest",
      });
    });
  }, []);

  const handlePinSelect = useCallback(
    (stop: PlannerStop) => {
      setSelectedStopId(stop.activity.activity_id);
      setSearchOpen(false);
      setDetent("half");
      scrollToStop(stop.activity.activity_id);
    },
    [scrollToStop],
  );

  const handleCardSelect = useCallback((stop: PlannerStop) => {
    setSelectedStopId(stop.activity.activity_id);
    setPreviewBusiness(null);
    setPreviewStopId(stop.activity.activity_id);
  }, []);

  const handleDeleteStop = useCallback(
    (stop: PlannerStop, index: number) => {
      const snapshot: DeletedStopSnapshot = {
        activity: stop.activity,
        date: activeDay.date,
        index,
      };
      setPreviewStopId(null);
      setSelectedStopId((cur) =>
        cur === stop.activity.activity_id ? null : cur,
      );
      setDeletedSnapshot(null);
      setError(null);
      if (undoTimer.current) clearTimeout(undoTimer.current);
      deleteStop.mutate(snapshot, {
        onSuccess: () => {
          setDeletedSnapshot(snapshot);
          undoTimer.current = setTimeout(() => setDeletedSnapshot(null), 6000);
        },
        onError: () => setError("Couldn’t remove this stop. Try again."),
      });
    },
    [activeDay.date, deleteStop],
  );

  function handleUndoDelete() {
    if (!deletedSnapshot || saving || !editable) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setError(null);
    restoreStop.mutate(deletedSnapshot, {
      onSuccess: () => setDeletedSnapshot(null),
      onError: (cause) =>
        setError(
          isOfflineError(cause)
            ? "Undo needs a connection. Try it again once you’re back online."
            : "Couldn’t restore this stop. Try Undo again.",
        ),
    });
  }

  function previewResult(item: SearchResultItem) {
    setPreviewStopId(null);

    setPreviewBusiness(item.business);
  }

  function handleAddBusiness(business: Business) {
    if (!editable || saving) return;
    setError(null);
    addStop.mutate(
      { business, targetDate: activeDay.date, slot },
      {
        onSuccess: (created) => {
          setSearchOpen(false);
          setPreviewBusiness(null);
          setDetent("half");
          setSelectedStopId(created.activity_id);
          setAddedId(created.activity_id);
          scrollToStop(created.activity_id);
        },
        onError: () => {
          setPreviewBusiness(null);
          setError(
            "Couldn’t add this place. Check its location and your connection, then try again.",
          );
        },
      },
    );
  }

  function handleChangeSlot(stop: PlannerStop, nextSlot: SlotName) {
    if (saving || !editable) return;
    setError(null);
    const previous = stop.activity.notes?.trim();
    const notes = previous
      ? stop.slot
        ? previous.replace(/^[^\s·:\-,]+/, nextSlot)
        : `${nextSlot} · ${previous}`
      : nextSlot;
    updateStop.mutate(
      { activityId: stop.activity.activity_id, notes },
      {
        onError: () => {
          setPreviewStopId(null);
          setError("Couldn’t update this slot. Try again.");
        },
      },
    );
  }

  const { ref: sheetRef, handlers, resize } = useSheet({
    index: detents.indexOf(detent),
    measure: measureSheet,
    ready: !isLoading && !isError,
    minimum: searching ? 1 : 0,
    commit: i => setDetent(detents[i]),
  });

  if (isError || (isLoading && isOffline)) {
    return (
      <Screen title="Trip planner" back="/trips">
        <Failure retry={refetch} offline={isOffline}>
          {isOffline
            ? "This trip isn’t saved on this phone. Open it online once to keep a copy."
            : unreachable
              ? "Couldn’t load this trip. Try again in a moment."
              : "Couldn’t open this trip planner."}
        </Failure>
      </Screen>
    );
  }
  if (isLoading) return <Loading />;

  const travelModeLabel =
    totals.walkingSeconds > 0 && totals.drivingSeconds === 0
      ? "walking"
      : totals.drivingSeconds > 0 && totals.walkingSeconds === 0
        ? "driving"
        : "travel";

  return (
    <div ref={containerRef} className="te-planner" data-testid="trip-planner">
      <PlannerMap
        dayKey={activeDay.date || `day-${activeDay.dayNumber}`}
        sheetRef={sheetRef}
        headerRef={headerRef}
        addedId={addedId}
        stops={activeDay.stops}
        legs={legs}
        lodging={lodging}
        selectedStopId={selectedStopId}
        focusTarget={focusTarget}
        previewing={!!previewStop || !!previewBusiness}
        searchResults={searching ? searchResults : undefined}
        onSelectStop={handlePinSelect}
        onSelectSearchResult={previewResult}
      />

      {/* Floating Glass Top Bar + Day Chips */}
      <header ref={headerRef} className="te-planner-top">
        <nav
          className="te-bar is-collapsed"
          aria-label="Trip planner navigation"
        >
          <button
            className="te-back te-round te-glass"
            type="button"
            aria-label="Back"
            onClick={() =>
              state?.pushed
                ? navigate(-1)
                : navigate("/trips", { replace: true })
            }
          >
            <ChevronLeft aria-hidden="true" />
          </button>
          <strong className="te-glass" role="heading" aria-level={1}>
            {plan ? planTitle(plan) : "Trip Planner"}
          </strong>
          <div className="te-tools">
            <button
              ref={menuButton}
              type="button"
              className="te-round te-glass"
              aria-label="Trip options"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => {
                setSettingsOpen(false);
                setMenuOpen((open) => !open);
              }}
            >
              <MoreHorizontal aria-hidden="true" />
            </button>
          </div>
        </nav>

        {settingsOpen && (
          <div
            className="te-planner-settings te-glass"
            role="group"
            aria-labelledby="te-planner-settings-title"
          >
            <div className="te-planner-sheet-row">
              <h2 id="te-planner-settings-title" className="te-planner-sheet-title">
                Budget and party size
              </h2>
              <button
                type="button"
                className="te-planner-btn te-planner-btn-icon"
                aria-label="Close budget and party size"
                onClick={() => {
                  setSettingsOpen(false);
                  menuButton.current?.focus();
                }}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <label>
              Party size
              <input
                disabled={!draft || isOffline}
                type="number"
                onFocus={(event) => event.currentTarget.select()}
                min={1}
                max={50}
                value={partySize}
                onChange={(e) => {
                  const val = Math.max(
                    1,
                    Math.min(50, Math.round(Number(e.target.value)) || 1),
                  );
                  updatePrefs({ partySize: val });
                }}
              />
            </label>
            <label>
              Daily budget ({budgetCurrency}, total for group)
              <input
                disabled={!draft || isOffline}
                type="number"
                min={0}
                step={1}
                placeholder="Optional"
                key={`${budgetCurrency}:${budgetRate}`}
                defaultValue={
                  dailyBudgetPhp == null ? "" : Math.round(dailyBudgetPhp * (budgetRate ?? 1))
                }
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  updatePrefs({
                    dailyBudgetPhp: raw
                      ? toPhp(Math.max(0, Math.round(Number(raw))), budgetCurrency, rates)
                      : null,
                  });
                }}
              />
            </label>
            <small>Budget and party size are saved on this device.</small>
          </div>
        )}

        {days.length > 0 && (
          <div
            className="te-planner-days"
            role="tablist"
            aria-label="Trip days"
          >
            {days.map((day, idx) => (
              <button
                key={day.date || `unscheduled-${idx}`}
                type="button"
                role="tab"
                disabled={saving}
                className="te-planner-chip te-glass"
                aria-selected={idx === clampedDayIndex}
                onClick={() => {
                  setError(null);
                  setSelectedDate(day.date);
                  setChosenSlot(null);

                  setAddedId(null);
                  setSettingsOpen(false);
                  setSelectedStopId(null);
                  setPreviewStopId(null);
                }}
              >
                {day.date
                  ? `Day ${day.dayNumber} · ${day.label}`
                  : "Unscheduled"}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Glass Bottom Sheet */}
      <section
        ref={sheetRef}
        className="te-planner-sheet"
        data-detent={detent}
        {...handlers}
        data-testid="planner-sheet"
        aria-label="Day itinerary"
      >
        <button
          type="button"
          className="te-planner-grabber"
          aria-label={`Resize itinerary sheet (current: ${detent})`}
          onClick={() => resize(detent === "half" ? 2 : 1)}
        >
          <span className="te-planner-grabber-bar" aria-hidden="true" />
        </button>

        {error ? (
          <div className="te-planner-error" role="alert">
            {error}
            <button onClick={() => setError(null)}>Dismiss</button>
          </div>
        ) : orderError ? (
          <div className="te-planner-error" role="status">
            Couldn’t save the new order. Your stops are back as they were.
            <button onClick={() => setOrderError(false)}>Dismiss</button>
          </div>
        ) : null}
        {!searching && (
          <div data-sheet-head className="te-planner-sheet-head">
            <div className="te-planner-sheet-row">
              <h2 className="te-planner-sheet-title">
                Day {activeDay.dayNumber} · {activeDay.stops.length}{" "}
                {activeDay.stops.length === 1 ? "stop" : "stops"}
              </h2>
              {(isOffline || unreachable) && saved.savedAt !== null && (
                <span className="te-planner-saved">
                  <CircleCheck aria-hidden="true" />
                  {formatSavedAt(saved.savedAt)}
                </span>
              )}
            </div>

            <p className="te-planner-totals" data-testid="day-totals">
              {legs.length > 0 && (
                <>
                  <span>
                    {legs.some((leg) => leg.source === "straight") ? "≈ " : ""}
                    {formatDistance(totals.distanceMeters)}
                    {isOffline && " straight-line"}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {formatDuration(totals.durationSeconds)} {travelModeLabel}
                  </span>
                </>
              )}
              {totals.pricedStops > 0 && (
                <>
                  {legs.length > 0 && <span aria-hidden="true">·</span>}
                  <span>{format(totals.estimatedSpendPhp)} est.</span>
                </>
              )}
              {legs.length === 0 && totals.pricedStops === 0 && (
                <span>Add places to see distance, travel time, and cost.</span>
              )}
            </p>

            {overBudgetWarning && (
              <div className="te-planner-warnings">
                <span className="te-planner-warn-pill" role="status">
                  <AlertTriangle size={13} aria-hidden="true" />
                  {overBudgetWarning.message}
                </span>
              </div>
            )}
          </div>
        )}

        <div data-sheet-scroll className="te-planner-body" key={`${activeDay.date}-${searching}`}>
          {searching ? (
            <PlannerSearch
              businesses={directory}
              dayLabelText={`Day ${activeDay.dayNumber}`}
              existingStops={activeDay.stops}
              anchor={anchor}
              anchorLabel={anchorLabel}
              addingBusinessId={
                addStop.isPending ? addStop.variables.business.id : null
              }
              loading={directoryPending}
              failed={directoryFailed}
              retry={refetch}
              chosenSlot={slot}
              onChooseSlot={setChosenSlot}
              initialBusinessId={initialBusinessId}
              onAdd={handleAddBusiness}
              onPreview={previewResult}
              onResultsChange={setSearchResults}
              onClose={() => {
                setSearchOpen(false);
                setSearchResults([]);
              }}
            />
          ) : activeDay.stops.length === 0 ? (
            <div className="te-planner-empty">
              <p>No stops planned for Day {activeDay.dayNumber} yet.</p>
            </div>
          ) : (
            <ol className="te-planner-list" aria-label="Planned stops">
              {activeDay.stops.map((stop, index) => {
                const leg = legsByFromStop.get(stop.activity.activity_id);
                return (
                  <StopCard
                    key={stop.activity.activity_id}
                    stop={stop}
                    index={index}
                    total={activeDay.stops.length}
                    editable={editable && !saving}
                    blocked={blocked}
                    note={needsNote}
                    straightLine={isOffline}
                    canReorder={!!activeDay.date && access.canReorder}
                    selected={stop.activity.activity_id === selectedStopId}
                    outgoingLeg={leg}
                    warnings={warnings.byStopId[stop.activity.activity_id]}
                    legWarnings={leg ? warnings.byLegId[leg.id] : undefined}
                    onSelect={handleCardSelect}
                    onMoveUp={() => reorder(index, index - 1)}
                    onMoveDown={() => reorder(index, index + 1)}
                    onDragReorder={reorder}
                    onDelete={() => handleDeleteStop(stop, index)}
                    cardRef={(el) => {
                      if (el) {
                        stopCardRefs.current.set(stop.activity.activity_id, el);
                      } else {
                        stopCardRefs.current.delete(stop.activity.activity_id);
                      }
                    }}
                  />
                );
              })}
            </ol>
          )}
        </div>
      </section>
      {!searching && (editable || blocked) && (
        <div className="te-planner-add-bar">
          <button
            type="button"
            className="te-planner-btn te-planner-btn-primary te-planner-add-btn"
            disabled={saving}
            onClick={openSearch}
            {...needsConnection(blocked, needsNote)}
          >
            <Plus size={18} aria-hidden="true" />
            Add a place
          </button>
          {blocked && <NeedsConnection id={needsNote} />}
        </div>
      )}

      {menuOpen && (
        <TripMenu
          offline={isOffline}
          canRename={access.canRename}
          canDelete={access.canDelete}
          onClose={() => {
            setMenuOpen(false);
            menuButton.current?.focus();
          }}
          onRename={() => {
            setMenuOpen(false);
            setTripSheet("rename");
          }}
          onBudget={() => {
            setMenuOpen(false);
            setSettingsOpen(true);
          }}
          onDelete={() => {
            setMenuOpen(false);
            setTripSheet("delete");
          }}
        />
      )}
      {plan && tripSheet === "rename" && (
        <RenameTripSheet
          planId={plan.id}
          title={planTitle(plan)}
          restore={() => menuButton.current}
          onClose={() => setTripSheet(null)}
          onRenamed={(name) => setNotice(`Renamed to ${name}`)}
        />
      )}
      {plan && tripSheet === "delete" && (
        <DeleteTripSheet
          title={planTitle(plan)}
          restore={() => menuButton.current}
          onCancel={() => setTripSheet(null)}
          onConfirm={() => {
            try {
              deleteTripWithUndo(client, plan);
            } catch (cause) {
              if (!isOfflineError(cause)) throw cause;
              // The connection went between the sheet opening and this tap.
              setTripSheet(null);
              setError("Deleting a trip needs a connection.");
              return;
            }
            // Trips takes over: the row is already gone and Undo waits there.
            navigate("/trips", { replace: true });
          }}
        />
      )}
      <span className="te-sr" role="status">
        {notice}
      </span>

      {/* Stop or Search Result Preview Modal */}
      {(previewStop || previewBusiness) && (
        <StopPreview
          stop={previewStop}
          business={previewBusiness ?? undefined}
          coords={focusTarget}
          editable={editable && !saving}
          blocked={blocked}
          dayLabelText={`Day ${activeDay.dayNumber}`}
          warnings={
            previewStop
              ? warnings.byStopId[previewStop.activity.activity_id]
              : undefined
          }
          onClose={() => {
            setPreviewStopId(null);
            setPreviewBusiness(null);
          }}
          onRemove={(stop) => {
            const idx = activeDay.stops.findIndex(
              (s) => s.activity.activity_id === stop.activity.activity_id,
            );
            handleDeleteStop(stop, Math.max(0, idx));
          }}
          onChangeSlot={handleChangeSlot}
          onAddBusiness={handleAddBusiness}
        />
      )}

      {/* Undo Delete Snackbar */}
      {deletedSnapshot && (
        <div className="te-planner-toast" role="status" aria-live="polite">
          <span>
            Removed{" "}
            {deletedSnapshot.activity.business?.name ||
              deletedSnapshot.activity.name ||
              "stop"}
            {blocked && <NeedsConnection id={undoNote} />}
          </span>
          {/* Offline, Undo stays reachable, dimmed, and says why. */}
          <button
            type="button"
            disabled={saving || !mayEdit}
            onClick={handleUndoDelete}
            {...needsConnection(blocked, undoNote)}
          >
            <Undo2 size={14} aria-hidden="true" style={{ marginRight: 4 }} />
            Undo
          </button>
        </div>
      )}
    </div>
  );
}

export default TripPlanner;