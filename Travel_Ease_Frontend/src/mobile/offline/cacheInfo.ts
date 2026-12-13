import { useRef, useSyncExternalStore } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { businessKeys } from "../../lib/queryKeys";
import type { Activity, Plan } from "../domain";

export interface CacheInfo {
  savedAt: number | null;
  complete: boolean;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function collectPlanBusinessIds(plan: Plan | undefined, activities: Activity[] | undefined): number[] {
  const ids = new Set<number>();
  if (plan?.accommodation?.business_id && plan.accommodation.business_id > 0) {
    ids.add(plan.accommodation.business_id);
  }
  if (Array.isArray(activities)) {
    for (const activity of activities) {
      if (typeof activity.business_id === "number" && activity.business_id > 0) {
        ids.add(activity.business_id);
      }
    }
  }
  return [...ids];
}

function isBusinessCached(client: QueryClient, businessId: number): boolean {
  const strState = client.getQueryState(businessKeys.detail(String(businessId)));
  if (strState?.status === "success" && strState.data != null) return true;
  const numState = client.getQueryState(businessKeys.detail(businessId));
  return numState?.status === "success" && numState.data != null;
}

export function getPlanCacheInfo(client: QueryClient, planId: number): CacheInfo {
  if (!Number.isFinite(planId)) {
    return { savedAt: null, complete: false };
  }

  const planState = client.getQueryState<Plan>(["mobile", "plan", planId]);
  const activitiesState = client.getQueryState<Activity[]>(["mobile", "activities", planId]);

  const hasPlan =
    planState?.status === "success" &&
    planState.data != null &&
    planState.dataUpdatedAt > 0;
  const hasActivities =
    activitiesState?.status === "success" &&
    Array.isArray(activitiesState.data) &&
    activitiesState.dataUpdatedAt > 0;

  const timestamps: number[] = [];
  if (hasPlan && planState) timestamps.push(planState.dataUpdatedAt);
  if (hasActivities && activitiesState) timestamps.push(activitiesState.dataUpdatedAt);

  const savedAt = timestamps.length > 0 ? Math.max(...timestamps) : null;

  if (!hasPlan || !hasActivities) {
    return { savedAt, complete: false };
  }

  const businessIds = collectPlanBusinessIds(planState.data, activitiesState.data);
  const allBusinessesCached = businessIds.every((id) => isBusinessCached(client, id));

  return {
    savedAt,
    complete: allBusinessesCached,
  };
}

export function usePlanCacheInfo(planId: number): CacheInfo {
  const client = useQueryClient();
  const snapshotRef = useRef<CacheInfo | null>(null);

  const subscribe = (listener: () => void) =>
    client.getQueryCache().subscribe(() => {
      listener();
    });

  const getSnapshot = (): CacheInfo => {
    const next = getPlanCacheInfo(client, planId);
    const prev = snapshotRef.current;
    if (prev && prev.savedAt === next.savedAt && prev.complete === next.complete) {
      return prev;
    }
    snapshotRef.current = next;
    return next;
  };

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Formats a cached timestamp for display:
 * - Today: "Saved today 9:42"
 * - Same year: "Saved Dec 12"
 * - Earlier year: "Saved Dec 12, 2025"
 */
export function formatSavedAt(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();

  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    const hours24 = date.getHours();
    const hours = hours24 % 12 || 12;
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `Saved today ${hours}:${minutes} ${hours24 < 12 ? "AM" : "PM"}`;
  }

  const month = MONTHS[date.getMonth()];
  const day = date.getDate();
  if (date.getFullYear() === now.getFullYear()) {
    return `Saved ${month} ${day}`;
  }
  return `Saved ${month} ${day}, ${date.getFullYear()}`;
}
