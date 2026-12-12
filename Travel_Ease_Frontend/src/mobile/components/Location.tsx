import { useId, type ReactNode } from "react";
import { MapPinned, NavigationOff } from "lucide-react";
import { OUTSIDE_AREA, type LocationIssue } from "../hooks/nearMe";

// `brief` fits the one-line callout beside the map's locate button.
const issues: Record<LocationIssue, { title: string; brief: string; body: string; act: string }> = {
  denied: {
    title: "Location is off for TravelEase",
    brief: "Location is off",
    body: "Turn it on in Settings to see what’s closest to you.",
    act: "Open Settings",
  },
  unavailable: {
    title: "Can’t find where you are right now",
    brief: "Can’t find you yet",
    body: "Check that Location Services is on, then try again.",
    act: "Try again",
  },
};

export function Spinner() {
  return <i className="te-spin" aria-hidden="true" />;
}

export function issueCopy(issue: LocationIssue) {
  return issues[issue];
}

// Denied or unavailable: say why, offer the fix, and keep a way to carry on.
export function LocationCard({
  issue,
  fallback,
  onAct,
  children,
}: {
  issue: LocationIssue;
  /** What still works without a position. */
  fallback: string;
  onAct?: () => void;
  /** The carry-on action, e.g. Browse Tagaytay. */
  children: ReactNode;
}) {
  const titleId = useId();
  const { title, body, act } = issues[issue];
  return (
    <section className="te-location-card" aria-labelledby={titleId}>
      <strong id={titleId} role="status">
        <NavigationOff aria-hidden="true" />
        {title}
      </strong>
      <p>
        {body} {fallback}
      </p>
      <div className="te-location-actions">
        {onAct && (
          <button type="button" className="te-action" onClick={onAct}>
            {act}
          </button>
        )}
        {children}
      </div>
    </section>
  );
}

export function OutsideNote() {
  return (
    <p className="te-location-note" role="status">
      <MapPinned aria-hidden="true" />
      {OUTSIDE_AREA}
    </p>
  );
}

export function LastKnownLocation() {
  return <small className="te-last-known" role="status">Last known location</small>;
}
