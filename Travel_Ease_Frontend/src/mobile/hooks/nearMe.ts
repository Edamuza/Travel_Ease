import { useCallback, useMemo, useState } from "react";
import { formatDistance, useMyLocation, type LocationStatus } from "../location";

export const NEAR_ME_LABEL = "Near me, sorts places by distance from you";
export const OUTSIDE_AREA =
  "You’re not in Tagaytay yet. Showing distances from where you are.";

/** "350 m away"; a fix cannot tell a few metres apart, so the doorstep reads as here. */
export const away = (metres: number) =>
  metres < 15 ? "Right here" : `${formatDistance(metres)} away`;

export type LocationIssue = Extract<LocationStatus, "denied" | "unavailable">;

// One reading of the shared location state for every "Near me" surface.
// Mounting never prompts; only `ask`, called from a tap, does.
export function useNearMe() {
  const me = useMyLocation();
  const { status, request } = me;
  const [asking, setAsking] = useState(false);
  const settling = status === "prompting" || status === "locating";

  // A live consumer can reuse a passive fix without asking again.
  const ask = useCallback(() => {
    if (settling || status === "ready") return;
    setAsking(true);
    const done = () => setAsking(false);
    request().then(done, done);
  }, [settling, status, request]);

  // A revoked permission must not keep sorting from a stale position.
  const fix = status === "denied" ? null : me.fix;
  // GPS jitter below ~10 m should not re-sort a list or redraw pins.
  const lat = fix ? Number(fix.lat.toFixed(4)) : null;
  const lng = fix ? Number(fix.lng.toFixed(4)) : null;
  const origin = useMemo(
    () => (lat === null || lng === null ? null : { lat, lng }),
    [lat, lng],
  );
  const issue: LocationIssue | null =
    !fix && !asking && (status === "denied" || status === "unavailable")
      ? status
      : null;

  return {
    status,
    fix,
    origin,
    outside: !!fix && me.outsideArea,
    stale: !!fix && me.stale,
    /** Also true when a silent permission check starts a fix. */
    engaged: asking || status !== "idle",
    waiting: !fix && (asking || settling),
    issue,
    ask,
    openSettings: me.openSettings,
  };
}
