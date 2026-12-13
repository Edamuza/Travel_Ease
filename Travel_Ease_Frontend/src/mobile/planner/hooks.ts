import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useMutation,
  useQueries,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { endpoints } from "../../config/api";
import api from "../../services/api";
import { assertOnline } from "../offline";
import {
  datePart,
  dayLabel,
  timeline,
  type Business,
  type Activity,
} from "../domain";
import { useActivities, useDirectory, usePlan } from "../hooks/data";
import {
  businessCoords,
  dropLegacyPlanOrder,
  isValidLatLng,
  loadPlanPrefs,
  mergeRoadRoute,
  parseSlot,
  reorderList,
  routeCacheKey,
  savePlanPrefs,
  stopCoordinates,
} from "./helpers";
import type {
  LatLng,
  PlannerActivity,
  PlannerDay,
  PlannerLodging,
  PlannerPlan,
  PlannerPrefs,
  PlannerStop,
  RoadRoutePayload,
  RouteLeg,
  SlotName,
} from "./types";

const routes = endpoints.travelPlan;
const emptyDirectory: Business[] = [];
const emptyActivities: Activity[] = [];
const ROUTE_STALE_TIME_MS = 30 * 60 * 1000;
// Long enough to fold a run of nudges into one request, short enough to land
// before the Traveler leaves the planner.
export const ORDER_SAVE_DELAY_MS = 600;

interface OrderSave {
  /** The order the server last acknowledged for this day. */
  saved: number[];
  /** The order the Traveler left the day in. */
  want: number[];
  busy: boolean;
  timer?: ReturnType<typeof setTimeout>;
}
const sameOrder = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);
// Stops removed or added since the drag are not the drag's to place.
const placeOrder = (want: readonly number[], current: readonly number[]) => [
  ...want.filter((id) => current.includes(id)),
  ...current.filter((id) => !want.includes(id)),
];
const byOrder = (a: PlannerActivity, b: PlannerActivity) =>
  (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.activity_id - b.activity_id;

/**
 * Fetches road routes for each leg using TanStack Query cached per coordinate pair.
 * Straight-line haversine legs are returned immediately and replaced as road results arrive.
 */
export function useRoute(legs: ReadonlyArray<RouteLeg>) {
  const combine = useCallback(
    (results: UseQueryResult<RoadRoutePayload | null>[]) =>
      legs.map((leg, index) =>
        mergeRoadRoute(leg, results[index]?.data ?? undefined),
      ),
    [legs],
  );
  return useQueries({
    queries: legs.map((leg) => {
      const key = routeCacheKey(leg.from, leg.to, leg.profile);
      return {
        queryKey: ["mobile", "planner", "route", key] as const,
        queryFn: async (): Promise<RoadRoutePayload | null> => {
          const { data } = await api.get<{ route?: RoadRoutePayload }>(
            endpoints.map.route,
            {
              params: {
                olat: leg.from.lat,
                olng: leg.from.lng,
                dlat: leg.to.lat,
                dlng: leg.to.lng,
                profile: leg.profile,
              },
            },
          );
          return data?.route ?? null;
        },
        staleTime: ROUTE_STALE_TIME_MS,
        gcTime: ROUTE_STALE_TIME_MS * 2,
        retry: 1,
        refetchOnWindowFocus: false,
      };
    }),
    // Structural sharing keeps bounds stable when unrelated sheet state changes.
    combine,
  });
}

export interface DeletedStopSnapshot {
  activity: PlannerActivity;
  date: string;
  index: number;
}

/**
 * Loads a Travel Plan, its Activities (grouped by target_date with sort_order),
 * the Tagaytay business directory, lodging metadata, and planner mutations.
 */
export function usePlanDays(
  planId: number,
  options: { onOrderError?: () => void } = {},
) {
  const client = useQueryClient();
  const planQuery = usePlan(planId);
  const activitiesQuery = useActivities(planId);
  const directoryQuery = useDirectory();

  const [prefs, setPrefs] = useState<PlannerPrefs>(() => loadPlanPrefs(planId));

  useEffect(() => {
    setPrefs(loadPlanPrefs(planId));
    dropLegacyPlanOrder(planId);
  }, [planId]);

  // Stop order is the server's sort_order, shown from the Activities cache.
  // A reorder repaints the cache at once and is saved per day, debounced.
  const orderSaves = useRef(new Map<string, OrderSave>());
  const onOrderError = useRef(options.onOrderError);
  useEffect(() => {
    onOrderError.current = options.onOrderError;
  });

  const dayIds = useCallback(
    (date: string) =>
      (
        client.getQueryData<PlannerActivity[]>([
          "mobile",
          "activities",
          planId,
        ]) ?? []
      )
        .filter((a) => datePart(a.target_date) === date)
        .sort(byOrder)
        .map((a) => a.activity_id),
    [client, planId],
  );

  const paintOrder = useCallback(
    (ids: readonly number[]) => {
      const rank = new Map(ids.map((id, index) => [id, index]));
      client.setQueryData<PlannerActivity[]>(
        ["mobile", "activities", planId],
        (prev = []) =>
          prev.map((a) =>
            rank.has(a.activity_id)
              ? { ...a, sort_order: rank.get(a.activity_id)! }
              : a,
          ),
      );
    },
    [client, planId],
  );

  // While an order is unsaved the server still holds the old one, so a refetch
  // would undo the Traveler's drag. The save refetches when it settles.
  const refreshActivities = useCallback(() => {
    if (orderSaves.current.size) return Promise.resolve();
    return client.invalidateQueries({
      queryKey: ["mobile", "activities", planId],
    });
  }, [client, planId]);

  // The server refused an order because the day no longer holds the stops this
  // device knew of. Read the stops again and lay every unsaved order over them.
  const reloadStops = useCallback(async () => {
    try {
      const { data } = await api.get<PlannerActivity[]>(
        routes.activities(planId),
      );
      if (!Array.isArray(data)) return false;
      client.setQueryData(["mobile", "activities", planId], data);
      for (const [date, entry] of orderSaves.current) {
        entry.saved = dayIds(date);
        paintOrder(placeOrder(entry.want, entry.saved));
      }
      return true;
    } catch {
      return false;
    }
  }, [client, dayIds, paintOrder, planId]);

  const sendOrder = useCallback(
    async (date: string) => {
      const saves = orderSaves.current;
      const entry = saves.get(date);
      // A running save picks up the newer order when it lands.
      if (!entry || entry.busy) return;
      clearTimeout(entry.timer);
      entry.timer = undefined;
      entry.busy = true;
      for (let reloaded = false; ; ) {
        const current = dayIds(date);
        const ids = placeOrder(entry.want, current);
        entry.want = ids;
        if (!sameOrder(ids, current)) paintOrder(ids);
        if (sameOrder(ids, entry.saved)) break;
        try {
          assertOnline("reorder stops");
          await api.put(`${routes.byId(planId)}/order`, {
            date,
            activityIds: ids,
          });
          entry.saved = ids;
          reloaded = false;
        } catch (error) {
          // A 400 means the day's stops changed elsewhere. Keep the Traveler's
          // order for the stops that remain and try once more.
          const stale =
            (error as { response?: { status?: number } })?.response?.status ===
            400;
          reloaded = stale && !reloaded && (await reloadStops());
          // Otherwise put the day back, if this is still the order on screen.
          if (!reloaded && !entry.timer && sameOrder(entry.want, ids)) {
            paintOrder(entry.saved);
            entry.want = entry.saved;
            onOrderError.current?.();
          }
        }
        // A newer drag is still settling; its own timer sends it.
        if (entry.timer) break;
      }
      entry.busy = false;
      if (entry.timer) return;
      saves.delete(date);
      await refreshActivities();
    },
    [dayIds, paintOrder, planId, refreshActivities, reloadStops],
  );

  const requestOrder = useCallback(
    (date: string, want: number[], delay: number) => {
      const saves = orderSaves.current;
      let entry = saves.get(date);
      if (!entry) {
        entry = { saved: dayIds(date), want, busy: false };
        saves.set(date, entry);
      }
      entry.want = want;
      void client.cancelQueries({ queryKey: ["mobile", "activities", planId] });
      paintOrder(want);
      clearTimeout(entry.timer);
      const pending = entry;
      pending.timer = setTimeout(() => {
        pending.timer = undefined;
        void sendOrder(date);
      }, delay);
    },
    [client, dayIds, paintOrder, planId, sendOrder],
  );

  // Leaving within the debounce still saves the order.
  useEffect(() => {
    const saves = orderSaves.current;
    return () => {
      for (const [date, entry] of saves) if (entry.timer) void sendOrder(date);
    };
  }, [sendOrder]);

  const plan: PlannerPlan | undefined = planQuery.data;
  const rawActivities: PlannerActivity[] =
    activitiesQuery.data ?? emptyActivities;
  const directory = directoryQuery.data ?? emptyDirectory;

  const businessMap = useMemo(() => {
    const map = new Map<number, Business>();
    for (const b of directory) map.set(b.id, b);
    return map;
  }, [directory]);

  const updatePrefs = useCallback(
    (patch: Partial<PlannerPrefs>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        savePlanPrefs(planId, next);
        return next;
      });
    },
    [planId],
  );

  const lodging = useMemo<PlannerLodging | null>(() => {
    if (plan?.accommodation) {
      const acc = plan.accommodation;
      const business = businessMap.get(acc.business_id);
      const coords: LatLng | null =
        (business && businessCoords(business)) ||
        (isValidLatLng(acc.lat, acc.lng)
          ? { lat: Number(acc.lat), lng: Number(acc.lng) }
          : null);
      return {
        businessId: acc.business_id,
        name: acc.name,
        coords,
        business,
      };
    }
    const lodgingActivity = rawActivities.find(
      (a) => parseSlot(a.notes) === "lodging",
    );
    if (lodgingActivity) {
      const business = lodgingActivity.business_id
        ? businessMap.get(lodgingActivity.business_id)
        : undefined;
      return {
        businessId: lodgingActivity.business_id ?? 0,
        name:
          lodgingActivity.business?.name || lodgingActivity.name || "Lodging",
        coords: stopCoordinates(lodgingActivity, business),
        business,
      };
    }
    return null;
  }, [plan, rawActivities, businessMap]);

  const days = useMemo<PlannerDay[]>(() => {
    if (!plan) return [];
    const groups = timeline(plan, rawActivities);
    if (!groups.length) groups.push({ date: "", items: [] });
    return groups.map(({ date, items: list }, idx) => {
      const sorted = [...list].sort(byOrder);

      let visitCounter = 0;
      const stops: PlannerStop[] = sorted.map((activity) => {
        const business = activity.business_id
          ? businessMap.get(activity.business_id)
          : undefined;
        const slot = parseSlot(activity.notes);
        const isLodging =
          slot === "lodging" ||
          (!!plan.accommodation &&
            activity.business_id === plan.accommodation.business_id);
        if (!isLodging) visitCounter += 1;
        return {
          activity,
          business,
          name:
            activity.business?.name ||
            activity.name ||
            business?.name ||
            "Activity",
          coords: stopCoordinates(activity, business),
          slot,
          isLodging,
          visitNumber: isLodging ? 0 : visitCounter,
        };
      });

      return {
        date,
        dayNumber: idx + 1,
        label: date ? dayLabel(date) : "Unscheduled",
        stops,
      };
    });
  }, [plan, rawActivities, businessMap]);

  const partySize = prefs.partySize ?? plan?.max_slots ?? plan?.slots ?? 2;
  const dailyBudgetPhp = prefs.dailyBudgetPhp ?? null;

  const addStop = useMutation({
    networkMode: "always",
    mutationFn: async (input: {
      business: Business;
      targetDate: string;
      slot: SlotName;
    }) => {
      assertOnline("add stop");
      const coords = businessCoords(input.business);
      const { data } = await api.post<PlannerActivity>(routes.createActivity, {
        travel_plan_id: planId,
        business_id: input.business.id,
        target_date: input.targetDate || undefined,
        name: input.business.name,
        location: input.business.location.address,
        ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
        notes: input.slot,
      });
      return data;
    },
    onSuccess: async (created) => {
      if (created && created.activity_id) {
        client.setQueryData<PlannerActivity[]>(
          ["mobile", "activities", planId],
          (prev = []) => {
            if (prev.some((a) => a.activity_id === created.activity_id))
              return prev;
            return [...prev, created];
          },
        );
      }
      await refreshActivities();
    },
  });

  const updateStop = useMutation({
    networkMode: "always",
    mutationFn: ({
      activityId,
      notes,
    }: {
      activityId: number;
      notes: string;
    }) => {
      assertOnline("update stop");
      return api.put(routes.editActivity(activityId), { notes });
    },
    onSuccess: (_, { activityId, notes }) => {
      const key = ["mobile", "activities", planId];
      client.setQueryData<PlannerActivity[]>(key, (prev = []) =>
        prev.map((a) => (a.activity_id === activityId ? { ...a, notes } : a)),
      );
      // The edit endpoint does not invalidate its server-side activities cache.
      // Keep the acknowledged slot rather than immediately refetching stale notes.
    },
  });

  const deleteStop = useMutation({
    networkMode: "always",
    mutationFn: async (snapshot: DeletedStopSnapshot) => {
      assertOnline("remove stop");
      await api.delete(routes.deleteActivity(snapshot.activity.activity_id));
      return snapshot;
    },
    onMutate: async (snapshot) => {
      const key = ["mobile", "activities", planId];
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<PlannerActivity[]>(key);
      client.setQueryData<PlannerActivity[]>(key, (prev = []) =>
        prev.filter((a) => a.activity_id !== snapshot.activity.activity_id),
      );
      return { previous };
    },
    onError: (_err, _snapshot, ctx) => {
      if (ctx?.previous) {
        client.setQueryData(["mobile", "activities", planId], ctx.previous);
      }
    },
    onSettled: () => {
      void refreshActivities();
    },
  });

  const restoreStop = useMutation({
    networkMode: "always",
    mutationFn: async (snapshot: DeletedStopSnapshot) => {
      assertOnline("restore stop");
      const { activity } = snapshot;
      const business = activity.business_id
        ? businessMap.get(activity.business_id)
        : undefined;
      const coords = stopCoordinates(activity, business);
      const { data } = await api.post<PlannerActivity>(routes.createActivity, {
        travel_plan_id: planId,
        ...(activity.business_id ? { business_id: activity.business_id } : {}),
        target_date: snapshot.date || undefined,
        name:
          activity.name ||
          activity.business?.name ||
          business?.name ||
          undefined,
        location: activity.location || business?.location.address || undefined,
        ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
        ...(activity.notes ? { notes: activity.notes } : {}),
        ...(activity.budget_range
          ? { budget_range: activity.budget_range }
          : {}),
      });
      return { created: data, snapshot };
    },
    onSuccess: async ({ created, snapshot }) => {
      const key = ["mobile", "activities", planId];
      const restoredId = created?.activity_id;
      if (restoredId) {
        client.setQueryData<PlannerActivity[]>(key, (prev = []) => [
          ...prev.filter((a) => a.activity_id !== restoredId),
          created,
        ]);
        // The server appends a recreated stop; move it back where it was.
        const ids = dayIds(snapshot.date).filter((id) => id !== restoredId);
        ids.splice(Math.min(Math.max(0, snapshot.index), ids.length), 0, restoredId);
        if (snapshot.date) return requestOrder(snapshot.date, ids, 0);
        paintOrder(ids);
      }
      await refreshActivities();
    },
  });

  /**
   * Reorder stops within a dated day. The list moves at once; the day's full
   * order is saved once the Traveler stops nudging it.
   */
  const reorderDay = useCallback(
    (date: string, fromIndex: number, toIndex: number) => {
      const day = days.find((d) => d.date === date);
      if (!day || !date) return;
      const before = day.stops.map((s) => s.activity.activity_id);
      const ids = reorderList(before, fromIndex, toIndex);
      if (!sameOrder(before, ids)) requestOrder(date, ids, ORDER_SAVE_DELAY_MS);
    },
    [days, requestOrder],
  );

  const refetch = useCallback(() => {
    void planQuery.refetch();
    void activitiesQuery.refetch();
    void directoryQuery.refetch();
  }, [planQuery, activitiesQuery, directoryQuery]);

  return {
    plan,
    days,
    lodging,
    directory,
    partySize,
    dailyBudgetPhp,
    updatePrefs,
    isLoading: planQuery.isPending || activitiesQuery.isPending,
    isError:
      (!plan && planQuery.isError) ||
      (activitiesQuery.isError && !activitiesQuery.data),
    directoryPending: directoryQuery.isPending,
    directoryFailed: directoryQuery.isError && !directoryQuery.data,
    refetch,
    addStop,
    updateStop,
    deleteStop,
    restoreStop,
    reorderDay,
  };
}

export function useCreatePlannerTrip() {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async (input: {
      title: string;
      start_date: string;
      end_date: string;
      partySize: number;
      dailyBudgetPhp?: number | null;
    }) => {
      assertOnline("create trip");
      const { data } = await api.post<PlannerPlan>(routes.createPlan, {
        title: input.title,
        location: "Tagaytay City",
        start_date: input.start_date,
        end_date: input.end_date,
        max_slots: input.partySize,
      });
      savePlanPrefs(data.id, {
        partySize: input.partySize,
        dailyBudgetPhp: input.dailyBudgetPhp ?? null,
      });
      return data;
    },
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["mobile", "plans"] }),
  });
}
