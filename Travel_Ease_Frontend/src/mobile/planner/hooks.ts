import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useMutation,
  useQueries,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { endpoints } from "../../config/api";
import api from "../../services/api";
import { dayLabel, timeline, type Business, type Activity } from "../domain";
import { useActivities, useDirectory, usePlan } from "../hooks/data";
import {
  businessCoords,
  isValidLatLng,
  loadPlanOrder,
  loadPlanPrefs,
  mergeRoadRoute,
  parseSlot,
  reorderList,
  routeCacheKey,
  savePlanOrder,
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
export function usePlanDays(planId: number) {
  const client = useQueryClient();
  const planQuery = usePlan(planId);
  const activitiesQuery = useActivities(planId);
  const directoryQuery = useDirectory();

  const [orderOverrides, setOrderOverrides] = useState<
    Record<string, number[]>
  >(() => loadPlanOrder(planId));
  const [prefs, setPrefs] = useState<PlannerPrefs>(() => loadPlanPrefs(planId));

  useEffect(() => {
    setOrderOverrides(loadPlanOrder(planId));
    setPrefs(loadPlanPrefs(planId));
  }, [planId]);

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
      const customOrder = orderOverrides[date];
      const rank = customOrder
        ? new Map(customOrder.map((id, pos) => [id, pos]))
        : null;

      const sorted = [...list].sort((a, b) => {
        if (rank) {
          const ra = rank.get(a.activity_id);
          const rb = rank.get(b.activity_id);
          if (ra !== undefined && rb !== undefined && ra !== rb) return ra - rb;
          if (ra !== undefined && rb === undefined) return -1;
          if (ra === undefined && rb !== undefined) return 1;
        }
        const sa = a.sort_order ?? 0;
        const sb = b.sort_order ?? 0;
        if (sa !== sb) return sa - sb;
        return a.activity_id - b.activity_id;
      });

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
  }, [plan, rawActivities, orderOverrides, businessMap]);

  const partySize = prefs.partySize ?? plan?.max_slots ?? plan?.slots ?? 2;
  const dailyBudgetPhp = prefs.dailyBudgetPhp ?? null;

  const addStop = useMutation({
    networkMode: "always",
    mutationFn: async (input: {
      business: Business;
      targetDate: string;
      slot: SlotName;
    }) => {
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
    onSuccess: async (created, input) => {
      const key = ["mobile", "activities", planId];
      if (created && created.activity_id) {
        client.setQueryData<PlannerActivity[]>(key, (prev = []) => {
          if (prev.some((a) => a.activity_id === created.activity_id))
            return prev;
          return [...prev, created];
        });
        if (orderOverrides[input.targetDate]) {
          const nextOrder = {
            ...orderOverrides,
            [input.targetDate]: [
              ...orderOverrides[input.targetDate],
              created.activity_id,
            ],
          };
          setOrderOverrides(nextOrder);
          savePlanOrder(planId, nextOrder);
        }
      }
      await client.invalidateQueries({ queryKey: key });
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
    }) => api.put(routes.editActivity(activityId), { notes }),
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
      void client.invalidateQueries({
        queryKey: ["mobile", "activities", planId],
      });
    },
  });

  const restoreStop = useMutation({
    networkMode: "always",
    mutationFn: async (snapshot: DeletedStopSnapshot) => {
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
        const day = days.find((d) => d.date === snapshot.date);
        const ids = (day?.stops ?? []).map((s) => s.activity.activity_id);
        const filtered = ids.filter((id) => id !== restoredId);
        const insertAt = Math.min(Math.max(0, snapshot.index), filtered.length);
        filtered.splice(insertAt, 0, restoredId);
        const nextOrder = { ...orderOverrides, [snapshot.date]: filtered };
        setOrderOverrides(nextOrder);
        savePlanOrder(planId, nextOrder);
      }
      await client.invalidateQueries({ queryKey: key });
    },
  });

  /**
   * Reorder stops within a day.
   * Note: Backend editActivitySchema/activity_edit does not currently accept sort_order,
   * so we update React Query cache and persist per-day order in localStorage.
   */
  const reorderDay = useCallback(
    (date: string, fromIndex: number, toIndex: number) => {
      const day = days.find((d) => d.date === date);
      if (!day) return;
      const reordered = reorderList(day.stops, fromIndex, toIndex);
      const ids = reordered.map((s) => s.activity.activity_id);
      const nextOrder = { ...orderOverrides, [date]: ids };
      setOrderOverrides(nextOrder);
      savePlanOrder(planId, nextOrder);

      const orderById = new Map(ids.map((id, idx) => [id, idx + 1]));
      client.setQueryData<PlannerActivity[]>(
        ["mobile", "activities", planId],
        (prev = []) =>
          prev.map((a) =>
            orderById.has(a.activity_id)
              ? { ...a, sort_order: orderById.get(a.activity_id)! }
              : a,
          ),
      );
    },
    [days, orderOverrides, planId, client],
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
