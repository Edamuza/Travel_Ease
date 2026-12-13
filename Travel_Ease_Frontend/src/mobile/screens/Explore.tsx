import { useId, useMemo } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { LayoutGrid, MessageCircle, MapPin, Navigation, Search, Sparkles, WifiOff } from "lucide-react";
import { BusinessLink, CategoryIcon } from "../components/Business";
import { Screen, Failure, Loading } from "../components/Chrome";
import { LastKnownLocation, LocationCard, OutsideNote, Spinner } from "../components/Location";
import { NeedsConnection, needsConnection } from "../components/Offline";
import { useDirectory } from "../hooks/data";
import { useIsOffline, useIsServerUnreachable } from "../offline";
import { NEAR_ME_LABEL, away, useNearMe } from "../hooks/nearMe";
import { sortByDistance, useLocationTracking } from "../location";
import { categories, groupCategory, categoryGroups } from "../domain";

export default function Explore() {
  const {state}=useLocation();
  const directory = useDirectory();
  const me = useNearMe();
  const offline = useIsOffline();
  const unreachable = useIsServerUnreachable();
  const note = useId();
  const [params, setParams] = useSearchParams();
  const plan = params.get("plan"),
    date = params.get("date");
  const category = params.get("category") || "",
    search = params.get("q") || "";
  // A restored link can use an existing grant but must never prompt.
  const near = params.get("near") === "1" && me.engaged;
  useLocationTracking(near);
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true, state:state?.pushed ? state : null });
  }
  function toggleNear() {
    filter("near", near ? "" : "1");
    if (!near) me.ask();
  }
  const businesses = directory.data ?? [];
  const available=new Set(businesses.flatMap(categories).map(groupCategory));
  const options=categoryGroups.filter(group=>available.has(group));
  const needle = search.trim().toLowerCase();
  const matches = useMemo(
    () =>
      (directory.data ?? []).filter(
        (b) =>
          (!category || categories(b).some(name=>name===category || groupCategory(name)===category)) &&
          [b.name, b.description, b.location.address, ...categories(b)]
            .join(" ")
            .toLowerCase()
            .includes(needle),
      ),
    [directory.data, category, needle],
  );
  const origin = near ? me.origin : null;
  const visible = useMemo(
    () => (origin ? sortByDistance(matches, origin) : matches.map((b) => ({ ...b, distanceM: null }))),
    [matches, origin],
  );
  const sorted = !!origin;
  const filtered = !!(category || search || plan);
  const count = `${visible.length} ${visible.length === 1 ? "business" : "businesses"}`;
  return (
    <Screen
      title={plan ? "Add an activity" : "Explore"}
      back={plan ? `/trips/${plan}` : undefined}
      action={
        !plan && (
          <div className="te-tools"><Link
            aria-label="Generate trip"
            className="te-action te-glass"
            to="/generate"
            state={{ pushed: true }}
            {...needsConnection(offline, note)}
          >
            <Sparkles aria-hidden="true" />
            <span>Generate trip</span>
          </Link>
          {offline && <NeedsConnection id={note} hidden />}
          <Link className="te-action te-glass" to="/ask" aria-label="Ask TravelEase" state={{pushed:true}}>
            <MessageCircle aria-hidden="true"/>Ask
          </Link></div>
        )
      }
    >
      <div className={plan ? "te-picker" : "te-scenery"}>
        <p>
          <MapPin aria-hidden="true" />
          Tagaytay City
        </p>
        <label className="te-search te-glass">
          <Search aria-hidden="true" />
          <input
            type="search"
            placeholder="Search businesses"
            aria-label="Search businesses"
            value={search}
            onChange={(e) => filter("q", e.target.value)}
          />
        </label>
      </div>
      {directory.isPending && !offline ? (
        <Loading />
      ) : !directory.data ? (
        // Offline a paused request never settles, so say what is missing.
        <Failure retry={directory.refetch} offline={offline}>
          {offline
            ? "Places aren’t saved on this phone yet. Connect once and they’ll be here next time."
            : unreachable
              ? "Couldn’t load Tagaytay businesses. Try again in a moment."
              : "Couldn’t load Tagaytay businesses. Check your connection."}
        </Failure>
      ) : (
        <>
          {businesses.length > 0 && (
            <div className="te-filters" aria-label="Sort and filter" role="group">
              <button
                className="te-glass te-near"
                aria-label={NEAR_ME_LABEL}
                aria-pressed={near}
                aria-busy={near && me.waiting}
                onClick={toggleNear}
              >
                {near && me.waiting ? (
                  <Spinner />
                ) : (
                  <Navigation aria-hidden="true" fill={sorted ? "currentColor" : "none"} />
                )}
                Near me
              </button>
              {options.length > 0 && <i className="te-filter-rule" aria-hidden="true" />}
              {options.length > 0 && ["", ...options].map((item) => (
                <button
                  className="te-glass" key={item}
                  aria-pressed={item === category}
                  onClick={() => filter("category", item)}
                >
                  {item ? (
                    <CategoryIcon name={item} />
                  ) : (
                    <LayoutGrid aria-hidden="true" />
                  )}
                  {item || "All"}
                </button>
              ))}
            </div>
          )}
          <span className="te-sr" role="status">
            {near && me.waiting ? "Finding your location" : ""}
          </span>
          {near && me.issue && (
            <LocationCard
              issue={me.issue}
              fallback="Everything in Tagaytay is still here to browse and search."
              onAct={me.issue === "denied" ? me.openSettings : me.ask}
            >
              <button type="button" className="te-action" onClick={() => filter("near", "")}>
                Browse Tagaytay
              </button>
            </LocationCard>
          )}
          {sorted && me.outside && <OutsideNote />}
          {sorted && me.stale && <LastKnownLocation />}
          {offline && (
            <p className="te-location-note">
              <WifiOff aria-hidden="true" />
              Showing places saved on this phone. Some photos may be missing.
            </p>
          )}
          <h2 aria-live="polite">
            {sorted
              ? filtered ? `${count}, nearest first` : "Nearest to you"
              : filtered ? count : "Around Tagaytay"}
          </h2>
          {!visible.length && (
            <div className="te-message">
              <p>
                {filtered
                  ? "Try another name or category."
                  : "No businesses available yet."}
              </p>
              {filtered && (
                <button
                  className="te-action"
                  onClick={() => {
                    const next = new URLSearchParams(params);
                    next.delete("category");
                    next.delete("q");
                    setParams(next, { replace: true, state:state?.pushed ? state : null });
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
          )}
          {visible.map((business, index) => (
            <BusinessLink
              key={business.id}
              business={business}
              feature={!filtered && !sorted && index === 0}
              distance={business.distanceM === null ? undefined : away(business.distanceM)}
              to={
                plan
                  ? `/businesses/${business.id}/add?plan=${plan}&date=${date || ""}`
                  : undefined
              }
            />
          ))}
        </>
      )}
    </Screen>
  );
}
