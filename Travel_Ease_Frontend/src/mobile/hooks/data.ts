import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api, { businessApi, type AuthUser } from "../../services/api";
import { endpoints } from "../../config/api";
import type { Activity, Draft, Plan, TripRequest } from "../domain";

const routes = endpoints.travelPlan;
const plansKey = ["mobile", "plans"];
const activitiesKey = (id: number) => ["mobile", "activities", id];

export function useDemoTraveler() {
  return useQuery({
    queryKey: ["mobile", "traveler"],
    retry: false,
    staleTime: Infinity,
    networkMode: "always",
    queryFn: async () => {
      // The interceptor must not attach a previous session to this anonymous POST.
      localStorage.removeItem("token");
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
  return useQuery({
    queryKey: [...plansKey, group],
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
    }) =>
      (
        await api.post<Plan>(routes.createPlan, {
          ...body,
          location: "Tagaytay City",
        })
      ).data,
    onSuccess: () => cache.invalidateQueries({ queryKey: plansKey }),
  });
}
export function useGenerate() {
  const cache = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async (body: TripRequest) =>
      (await api.post<Draft>(`${routes.base}/generate`, body)).data,
    onSuccess: () => cache.invalidateQueries({ queryKey: plansKey }),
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
    }) => (await api.post<Activity>(routes.createActivity, body)).data,
    onSuccess: (_, body) =>
      cache.invalidateQueries({ queryKey: activitiesKey(body.travel_plan_id) }),
  });
}
export function useDeleteActivity(id: number) {
  const cache = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (activityId: number) =>
      api.delete(routes.deleteActivity(activityId)),
    onSuccess: () =>
      Promise.all([
        cache.invalidateQueries({ queryKey: activitiesKey(id) }),
        cache.invalidateQueries({ queryKey: ["mobile", "plan", id] }),
      ]),
  });
}
