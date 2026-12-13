import { isAxiosError } from "axios";
import type { Rates } from "../../lib/money";
import { groupBudgetPhp, savePlanPrefs } from "../planner/helpers";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api, { businessApi, type AuthUser } from "../../services/api";
import { endpoints } from "../../config/api";
import type { Activity, Draft, Plan, TripRequest } from "../domain";
import { assertOnline } from "../offline";
import { useTripDeletion } from "./tripDeletion";

const routes = endpoints.travelPlan;
const plansKey = ["mobile", "plans"];
export const ratesKey = ["currency", "rates"] as const;
export const travelerKey = ["mobile", "traveler"];
const activitiesKey = (id: number) => ["mobile", "activities", id];

export function useDemoTraveler() {
  return useQuery({
    queryKey: travelerKey,
    retry: false,
    staleTime: Infinity,
    networkMode: "always",
    queryFn: async () => {
      assertOnline("sign in");
      // Keep any existing token in localStorage until the new one arrives so
      // a failed refresh or concurrent restored request never loses auth.
      const { data } = await api.post<{ token: string; user: AuthUser }>(
        "/user/demo_login",
      );
      if (typeof data?.token !== "string" || !data.token || !data.user?.user_id)
        throw new Error("Invalid demo session");
      localStorage.setItem("token", data.token);
      return data.user;
    },
  });
}

// One directory for the map, picker and Explore. Filter locally across all pages
// so search is instant and we only offer categories that have Businesses.
export function useDirectory() {
  return useQuery({
    queryKey: ["mobile", "directory"],
    staleTime: 300_000,
    queryFn: async () => {
      const getPage = (page: number) =>
        businessApi.getBusinesses({ page, pageSize: 50 });
      const first = await getPage(1);
      if (!Array.isArray(first.items)) throw new Error("Directory unavailable");
      const rest = await Promise.all(
        Array.from({ length: first.totalPages - 1 }, (_, i) => getPage(i + 2)),
      );
      const items = [first, ...rest].flatMap((page) => page.items);
      return [...new Map(items.map((b) => [b.id, b])).values()];
    },
  });
}
export function usePlans(group: "plans" | "ongoing" | "previous" = "plans") {
  // A refetch during the Undo window must not bring a deleted trip back.
  const { hidden } = useTripDeletion();
  return useQuery({
    queryKey: [...plansKey, group],
    select: hidden.length
      ? (plans: Plan[]) => plans.filter((plan) => !hidden.includes(plan.id))
      : undefined,
    queryFn: async () => {
      const plans: Plan[] = [];
      for (let page = 1; ; page++) {
        const { data } = await api.get<{
          data: Plan[];
          pagination: { hasNext: boolean };
          dbUnavailable?: boolean;
        }>(routes[group], { params: { page, pageSize: 50 } });
        if (data.dbUnavailable || !Array.isArray(data.data))
          throw new Error("Plans unavailable");
        plans.push(...data.data);
        if (!data.pagination?.hasNext) return plans;
      }
    },
  });
}
export function usePlan(id: number) {
  return useQuery({
    queryKey: ["mobile", "plan", id],
    queryFn: async () => (await api.get<Plan>(routes.byId(id))).data,
  });
}

/** What the server lets this Traveler do to a Travel Plan. */
export interface TripAccess {
  /** The owner only. */
  canDelete: boolean;
  /** The owner or an Admin. */
  canRename: boolean;
  /** Whoever may add and remove stops: the owner, an Admin or an Editor. */
  canReorder: boolean;
}
const access = (canDelete: boolean, canRename: boolean, canReorder: boolean) =>
  ({ canDelete, canRename, canReorder }) satisfies TripAccess;
const roles = {
  owner: access(true, true, true),
  Admin: access(false, true, true),
  Editor: access(false, false, true),
  none: access(false, false, false),
};

// Offer only what the server will accept. The owner is known from the plan;
// anyone else, or a list row that leaves the owner out, asks for their role.
// Until that answers nothing is offered.
export function useTripAccess(plan?: Pick<Plan, "id" | "user_id">): TripAccess {
  const cache = useQueryClient();
  // The demo session is settled before any screen is shown.
  const traveler = cache.getQueryData<AuthUser>(travelerKey)?.user_id;
  const owns = plan?.user_id != null && plan.user_id === traveler;
  const { data } = useQuery({
    queryKey: ["mobile", "role", plan?.id],
    enabled: !!plan && !owns,
    staleTime: 300_000,
    queryFn: async () =>
      (
        await api.get<{ isOwner?: boolean; role?: string | null }>(
          `${routes.base}/${plan!.id}/user-role`,
        )
      ).data,
  });
  if (owns || data?.isOwner === true) return roles.owner;
  return data?.role === "Admin" || data?.role === "Editor"
    ? roles[data.role]
    : roles.none;
}
export function useRenamePlan(id: number) {
  const cache = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async (name: string) => {
      assertOnline("rename trip");
      await api.put(routes.editPlan(id), { name });
      return name;
    },
    onSuccess: (name) => {
      cache.setQueryData<Plan>(["mobile", "plan", id], (plan) =>
        plan ? { ...plan, name } : plan,
      );
      cache.setQueriesData<Plan[]>({ queryKey: plansKey }, (plans) =>
        plans?.map((plan) => (plan.id === id ? { ...plan, name } : plan)),
      );
      void cache.invalidateQueries({ queryKey: ["mobile", "plan", id] });
      void cache.invalidateQueries({ queryKey: plansKey });
    },
  });
}
export function useActivities(id: number) {
  return useQuery({
    queryKey: activitiesKey(id),
    queryFn: async () =>
      (await api.get<Activity[]>(routes.activities(id))).data,
  });
}
export function useCreatePlan() {
  const cache = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async (body: {
      title: string;
      start_date: string;
      end_date: string;
    }) => {
      assertOnline("create trip");
      return (
        await api.post<Plan>(routes.createPlan, {
          ...body,
          location: "Tagaytay City",
        })
      ).data;
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: plansKey }),
  });
}
export function budgetConversionError(error: unknown): string | null {
  if (!isAxiosError(error) || error.response?.status !== 503) return null;
  const message = error.response.data?.error;
  return typeof message === "string" ? message : null;
}

export function useGenerate() {
  const cache = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async (body: TripRequest) => {
      assertOnline("generate itinerary");
      return (await api.post<Draft>(`${routes.base}/generate`, body)).data;
    },
    onSuccess: (draft, { budgetMax, partySize, budgetCurrency = "PHP" }) => {
      savePlanPrefs(draft.plan.id, {
        partySize,
        dailyBudgetPhp: groupBudgetPhp(
          budgetMax, partySize, budgetCurrency, cache.getQueryData<Rates>(ratesKey),
        ),
      });
      return cache.invalidateQueries({ queryKey: plansKey });
    },
  });
}
export function useAddActivity() {
  const cache = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async (body: {
      travel_plan_id: number;
      business_id: number;
      target_date: string;
      name: string;
      location: string;
    }) => {
      assertOnline("add stop");
      return (await api.post<Activity>(routes.createActivity, body)).data;
    },
    onSuccess: (_, body) =>
      cache.invalidateQueries({ queryKey: activitiesKey(body.travel_plan_id) }),
  });
}
export function useDeleteActivity(id: number) {
  const cache = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (activityId: number) => {
      assertOnline("remove stop");
      return api.delete(routes.deleteActivity(activityId));
    },
    onSuccess: () =>
      Promise.all([
        cache.invalidateQueries({ queryKey: activitiesKey(id) }),
        cache.invalidateQueries({ queryKey: ["mobile", "plan", id] }),
      ]),
  });
}
