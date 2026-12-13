import { useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { endpoints } from "../../config/api";
import { planTitle, type Plan } from "../domain";
import { assertOnline, evictPlanFromPersistedCache } from "../offline";

// A deleted Travel Plan leaves the lists at once, but the request waits out the
// Undo window. The window outlives the screen that started it, so the planner
// can hand a deletion to Trips.
export const UNDO_WINDOW_MS = 5000;
// Resting on Undo holds the window open, but not for ever: the Traveler has
// confirmed the deletion, and a trip that only looks deleted would come back
// if the app were closed.
export const UNDO_HOLD_LIMIT_MS = 30_000;

const plansKey = ["mobile", "plans"];

interface Trip {
  id: number;
  title: string;
}
interface State {
  /** Hidden from every list: waiting out the window, or being deleted. */
  hidden: readonly number[];
  /** The one deletion that can still be undone. */
  undo: Trip | null;
  /** Travel Plans that could not be deleted, oldest first. */
  failed: readonly Trip[];
}

let state: State = { hidden: [], undo: null, failed: [] };
let timer: ReturnType<typeof setTimeout> | undefined;
let deadline = 0;
let send: (() => void) | undefined;
// Requests on their way, each marked if the app left the screen meanwhile.
const flights = new Set<{ away: boolean }>();
// Deletions that got no answer while the app was away. Only the server knows
// how those ended, so the trips stay hidden until the lists are read again.
const unanswered = new Map<number, { title: string; client: QueryClient }>();
let asking = false;
const listeners = new Set<() => void>();

function update(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}
const reveal = (id: number) => state.hidden.filter((other) => other !== id);
const away = () =>
  typeof document !== "undefined" && document.visibilityState === "hidden";

function forget(client: QueryClient, id: number) {
  client.setQueriesData<Plan[]>({ queryKey: plansKey }, (plans) =>
    plans?.filter((other) => other.id !== id),
  );
  client.removeQueries({ queryKey: ["mobile", "plan", id] });
  client.removeQueries({ queryKey: ["mobile", "activities", id] });
  client.removeQueries({ queryKey: ["mobile", "role", id] });
  void evictPlanFromPersistedCache(client, id);
  try {
    localStorage.removeItem(`te_planner_prefs_${id}`);
    if (localStorage.getItem("te-last-draft") === String(id))
      localStorage.removeItem("te-last-draft");
  } catch {
    // Private mode: nothing was stored for this plan.
  }
}

export function deleteTripWithUndo(client: QueryClient, plan: Plan) {
  assertOnline("delete trip");
  // One Undo at a time: starting another deletion settles the one before it.
  commitTripDeletion();
  const { id } = plan;
  const title = planTitle(plan);
  send = async () => {
    send = undefined;
    update({ undo: null });
    const flight = { away: away() };
    flights.add(flight);
    try {
      assertOnline("delete trip");
      await api.delete(endpoints.travelPlan.byId(id));
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      // iOS can suspend a backgrounded webview after the request has left.
      // No answer then says nothing about what the server did.
      if (status === undefined && (flight.away || away())) {
        unanswered.set(id, { title, client });
        void askServer();
        return;
      }
      // Already gone is the outcome the Traveler asked for.
      if (status !== 404) {
        update({
          hidden: reveal(id),
          failed: [...state.failed, { id, title }],
        });
        return;
      }
    } finally {
      flights.delete(flight);
    }
    forget(client, id);
    update({ hidden: reveal(id) });
    void client.invalidateQueries({ queryKey: plansKey });
  };
  timer = setTimeout(commitTripDeletion, UNDO_WINDOW_MS);
  deadline = Date.now() + UNDO_HOLD_LIMIT_MS;
  update({
    hidden: [...reveal(id), id],
    undo: { id, title },
    // What an earlier failure said about this trip is no longer true.
    failed: state.failed.filter((trip) => trip.id !== id),
  });
}

// Back on screen and online: read the lists again and let them say whether
// each unanswered deletion happened.
async function askServer() {
  if (asking || away() || !unanswered.size) return;
  asking = true;
  const trips = [...unanswered];
  try {
    await Promise.all(
      [...new Set(trips.map(([, trip]) => trip.client))].map((client) =>
        client.refetchQueries({ queryKey: plansKey }, { throwOnError: true }),
      ),
    );
  } catch {
    // Still unreachable. Ask again on the next return or reconnection.
    return;
  } finally {
    asking = false;
  }
  let { hidden, failed } = state;
  for (const [id, { title, client }] of trips) {
    unanswered.delete(id);
    hidden = hidden.filter((other) => other !== id);
    const kept = client
      .getQueriesData<Plan[]>({ queryKey: plansKey })
      .some(([, plans]) => plans?.some((plan) => plan.id === id));
    if (kept) failed = [...failed, { id, title }];
    else forget(client, id);
  }
  update({ hidden, failed });
}

export function undoTripDeletion() {
  if (!state.undo) return;
  clearTimeout(timer);
  send = undefined;
  update({ hidden: reveal(state.undo.id), undo: null });
}

/** Ends the Undo window now and sends the request. */
export function commitTripDeletion() {
  clearTimeout(timer);
  send?.();
}

// Resting on Undo with a keyboard or VoiceOver must not race the five-second
// clock. The window stays open until focus moves on, up to the hold limit.
export function holdTripDeletion() {
  if (!send) return;
  clearTimeout(timer);
  timer = setTimeout(commitTripDeletion, Math.max(0, deadline - Date.now()));
}
export function resumeTripDeletion() {
  if (!send) return;
  clearTimeout(timer);
  timer = setTimeout(
    commitTripDeletion,
    Math.max(0, Math.min(UNDO_WINDOW_MS, deadline - Date.now())),
  );
}

/** Dismisses the failure on show; the next one waiting takes its place. */
export function dismissTripDeletionError() {
  if (state.failed.length) update({ failed: state.failed.slice(1) });
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!away()) return void askServer();
    // iOS suspends timers in a backgrounded webview, so settle before leaving.
    commitTripDeletion();
    flights.forEach((flight) => {
      flight.away = true;
    });
  });
  window.addEventListener("online", () => void askServer());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useTripDeletion() {
  return useSyncExternalStore(subscribe, () => state);
}
