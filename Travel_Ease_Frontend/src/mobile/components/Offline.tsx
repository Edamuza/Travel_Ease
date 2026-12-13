import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { Cloud, CloudOff, Wifi, WifiOff } from "lucide-react";
import { useConnectivity, type Connectivity } from "../offline";

export const OFFLINE_MESSAGE = "You’re offline. Saved trips are still here.";
export const BACK_ONLINE_MESSAGE = "Back online";
// The phone is connected; it is TravelEase that does not answer. Never say
// "offline" for this.
export const UNREACHABLE_MESSAGE =
  "Can’t reach TravelEase right now. Showing saved trips.";
export const REACHED_MESSAGE = "Connected again";
export const NEEDS_CONNECTION = "Needs a connection";
/** How long "Back online" stays before the capsule leaves. */
export const BACK_ONLINE_MS = 2400;
const LEAVE_MS = 200;

/** What the capsule says: one of two troubles, or the recovery from each. */
type Line = "offline" | "unreachable" | "back" | "reached";
const lines = {
  offline: { text: OFFLINE_MESSAGE, Icon: WifiOff },
  unreachable: { text: UNREACHABLE_MESSAGE, Icon: CloudOff },
  back: { text: BACK_ONLINE_MESSAGE, Icon: Wifi },
  reached: { text: REACHED_MESSAGE, Icon: Cloud },
} satisfies Record<Line, unknown>;
const trouble = (connectivity: Connectivity): Line | null =>
  connectivity === "offline"
    ? "offline"
    : connectivity === "server-unreachable"
      ? "unreachable"
      : null;

// One quiet glass capsule under the navigation, mounted beside the tab bar so
// it holds still while screens slide. The polite live region exists before
// anything is announced. Screens make room through --net and restyle through
// data-net.
export function OfflineBanner({
  quiet = false,
}: {
  /**
   * Nothing is saved to speak of yet (the first launch): the screen itself
   * says what is wrong, so the capsule keeps its trouble to itself.
   */
  quiet?: boolean;
}) {
  const connectivity = useConnectivity();
  const [seen, setSeen] = useState(connectivity);
  const [line, setLine] = useState<Line | null>(trouble(connectivity));
  const [leaving, setLeaving] = useState(false);
  // Only a capsule that named a trouble turns into its recovery.
  if (seen !== connectivity) {
    setSeen(connectivity);
    const next = trouble(connectivity);
    if (next) {
      setLine(next);
      setLeaving(false);
    } else if (line === "offline" || line === "unreachable") {
      setLine(line === "offline" ? "back" : "reached");
    }
  }
  const recovered = line === "back" || line === "reached";
  useEffect(() => {
    if (!recovered) return;
    const timer = setTimeout(
      () => {
        if (leaving) setLine(null);
        setLeaving(!leaving);
      },
      leaving ? LEAVE_MS : BACK_ONLINE_MS,
    );
    return () => clearTimeout(timer);
  }, [recovered, leaving]);

  const said = quiet && !recovered ? null : line;
  const region = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLParagraphElement>(null);
  // Both recoveries look the same to the screens underneath.
  const net = said === "reached" ? "back" : said;
  const shown = !!net && !leaving;
  useLayoutEffect(() => {
    const root = region.current?.closest<HTMLElement>(".te-app");
    const capsule = pill.current;
    if (!root || !capsule || !shown) return;
    root.dataset.net = net;
    // Large text can wrap the line, so the room made is the room it takes.
    const reserve = () =>
      root.style.setProperty("--net", `${capsule.offsetHeight + 8}px`);
    reserve();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(reserve);
    observer?.observe(capsule);
    return () => {
      observer?.disconnect();
      delete root.dataset.net;
      root.style.removeProperty("--net");
    };
  }, [net, shown]);

  const { text, Icon } = lines[said ?? "back"];
  return (
    <div
      ref={region}
      className="te-net"
      aria-live="polite"
      aria-atomic="true"
      data-testid="connectivity"
    >
      {said && net && (
        <p
          ref={pill}
          className={`te-net-pill te-glass ${leaving ? "is-leaving" : ""}`}
          data-state={net}
        >
          <span key={said}>
            <Icon aria-hidden="true" />
            {text}
          </span>
        </p>
      )}
    </div>
  );
}

/** The one line a group of blocked controls points at with `aria-describedby`. */
export function NeedsConnection({
  id,
  hidden = false,
}: {
  id: string;
  /** For chrome with no room for the line; the banner carries it for the eye. */
  hidden?: boolean;
}) {
  return hidden ? (
    <span id={id} className="te-sr">
      {NEEDS_CONNECTION}
    </span>
  ) : (
    <small id={id} className="te-needs">
      <WifiOff aria-hidden="true" />
      {NEEDS_CONNECTION}
    </small>
  );
}

const stay = (event: SyntheticEvent) => event.preventDefault();

/**
 * Spread last on a link or button that only works online. Offline it stays
 * where VoiceOver and the keyboard can reach it, reads as dimmed and says why;
 * the disabled attribute would hide it.
 */
export function needsConnection(blocked: boolean, note: string) {
  return blocked
    ? ({
        "aria-disabled": true,
        "aria-describedby": note,
        onClick: stay,
      } as const)
    : {};
}

/**
 * A write refused because the phone has no connection (`assertOnline`). The
 * connection can drop between the last render and a tap, so anything that
 * writes says "needs a connection" for this instead of a generic failure.
 */
export const isOfflineError = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === "offline";
