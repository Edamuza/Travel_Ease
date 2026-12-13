import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import api, { businessApi } from "../../services/api";
import { endpoints } from "../../config/api";
import { businessKeys } from "../../lib/queryKeys";
import type { Activity, Plan } from "../domain";
import { getConnectivity, isOffline, useConnectivity } from "./connectivity";

const BUSINESS_BATCH_SIZE = 6;
const BUSINESS_STALE_TIME = 1000 * 60;

/**
 * Prefetches a Travel Plan, its activities, and each stop's Business detail
 * into the TanStack Query cache so the trip can be viewed completely offline.
 */
export async function prefetchPlanForOffline(
  client: QueryClient,
  planId: number,
): Promise<void> {
  if (!Number.isFinite(planId) || getConnectivity() !== "online") return;

  const routes = endpoints.travelPlan;

  const [planResult, activitiesResult] = await Promise.allSettled([
    client.ensureQueryData<Plan>({
      queryKey: ["mobile", "plan", planId],
      queryFn: async () => (await api.get<Plan>(routes.byId(planId))).data,
    }),
    client.ensureQueryData<Activity[]>({
      queryKey: ["mobile", "activities", planId],
      queryFn: async () =>
        (await api.get<Activity[]>(routes.activities(planId))).data,
    }),
  ]);

  if (isOffline()) return;

  const plan = planResult.status === "fulfilled" ? planResult.value : undefined;
  const activities =
    activitiesResult.status === "fulfilled" ? activitiesResult.value : undefined;

  const businessIds = new Set<number>();
  if (plan?.accommodation?.business_id && plan.accommodation.business_id > 0) {
    businessIds.add(plan.accommodation.business_id);
  }
  if (Array.isArray(activities)) {
    for (const activity of activities) {
      if (typeof activity.business_id === "number" && activity.business_id > 0) {
        businessIds.add(activity.business_id);
      }
    }
  }

  const ids = [...businessIds];
  for (let i = 0; i < ids.length; i += BUSINESS_BATCH_SIZE) {
    if (isOffline()) return;
    const batch = ids.slice(i, i + BUSINESS_BATCH_SIZE);
    await Promise.allSettled(
      batch.map((businessId) => {
        const keyId = String(businessId);
        return client.ensureQueryData({
          queryKey: businessKeys.detail(keyId),
          queryFn: () => businessApi.getBusiness(keyId),
          staleTime: BUSINESS_STALE_TIME,
        });
      }),
    );
  }
}

/**
 * Call on plan open while online to cache the plan, its activities, and each
 * stop's Business detail for offline viewing.
 */
export function usePrefetchPlanForOffline(planId: number | undefined): void {
  const client = useQueryClient();
  const connectivity = useConnectivity();

  useEffect(() => {
    if (planId == null || !Number.isFinite(planId) || connectivity !== "online") {
      return;
    }
    void prefetchPlanForOffline(client, planId);
  }, [client, planId, connectivity]);
}
