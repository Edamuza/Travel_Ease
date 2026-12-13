import { useState } from "react";
import { useSheet } from "../gestures/useSheet";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { X, ChevronLeft, WifiOff } from "lucide-react";
import { BusinessLink } from "../components/Business";
import { LastKnownLocation } from "../components/Location";
import BusinessMap from "../components/BusinessMap";
import { Loading, Failure } from "../components/Chrome";
import { coordinates,type Business } from "../domain";
import { useDirectory } from "../hooks/data";
import { away, useNearMe } from "../hooks/nearMe";
import { distanceMeters } from "../location";
import { useIsOffline, useIsServerUnreachable } from "../offline";
// The viewport clips the translating preview above the floating tabs.
function measurePreview(panel: HTMLElement) {
  const full = panel.offsetHeight;
  const preview = panel.querySelector("[data-sheet-head]")?.clientHeight ?? 82;
  return [full, Math.max(1, full - preview - 60), 0] as const;
}

function Preview({ business, close }: { business: Business; close: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const { origin, stale } = useNearMe();
  const point = coordinates(business);
  const distance = origin && point
    ? away(distanceMeters(origin, { lat: point[0], lng: point[1] }))
    : undefined;
  const { ref, handlers, resize } = useSheet({
    index: expanded ? 2 : 1,
    measure: measurePreview,
    commit: i => i === 0 ? close() : setExpanded(i === 2),
  });
  return (
    <div className="te-preview-window">
      <section ref={ref} {...handlers} className={`te-sheet te-glass ${expanded ? "is-expanded" : ""}`}>
        <span className="te-sr" role="status">Preview: {business.name}</span>
        <button className="te-grabber" aria-label={expanded ? "Collapse preview" : "Expand preview"}
          aria-expanded={expanded} onClick={() => resize(expanded ? 1 : 2)}><span /></button>
        <button className="te-round" aria-label="Close preview" onClick={close}><X /></button>
        <div className="te-sheet-body" data-sheet-scroll>
          <div data-sheet-head>
            <BusinessLink business={business} distance={distance} />
            {distance && stale && <LastKnownLocation />}
          </div>
          <div className="te-sheet-more" inert={!expanded}>
            <p>{business.location.address}</p>
            <Link className="te-primary" state={{ pushed: true }} to={`/businesses/${business.id}`}>View details</Link>
            {business.description && <p>{business.description}</p>}
          </div>
        </div>
      </section>
    </div>
  );
}

export default function MapScreen() {
  const {state}=useLocation();
  const navigate=useNavigate();
  const directory = useDirectory();
  const offline = useIsOffline();
  const unreachable = useIsServerUnreachable();
  const [params, setParams] = useSearchParams();
  const selected = directory.data?.find(
    (b) => b.id === Number(params.get("business")),
  );
  const count = directory.data?.filter(coordinates).length;
  return (
    <main className="te-atlas" aria-label="Business map">
      {state?.pushed && <button className="te-back te-round te-glass" aria-label="Back" onClick={()=>navigate(-1)}><ChevronLeft/></button>}
      <h1 className="te-glass" aria-label="Map">
        Tagaytay City
      </h1>
      {directory.isPending && !offline ? (
        <Loading />
      ) : !directory.data ? (
        // Offline a paused request never settles, so say what is missing.
        <Failure retry={directory.refetch} offline={offline}>
          {offline
            ? "The map’s places aren’t saved on this phone yet. Connect once and they’ll be here next time."
            : unreachable
              ? "Couldn’t load the map. Try again in a moment."
              : "Couldn’t load the map. Check your connection."}
        </Failure>
      ) : (
        directory.data && (
          <>
            <BusinessMap
              businesses={directory.data}
              selected={selected}
              onSelect={(b) =>
                setParams({ business: String(b.id) }, { replace: true,state })
              }
            />
            {selected ? (
              <Preview key={selected.id} business={selected} close={()=>setParams({}, {replace:true,state})}/>
            ) : offline && count ? (
              // Tiles come from the network; the pins are already on the phone.
              <p className="te-map-hint te-glass">
                <WifiOff aria-hidden="true" />
                The map may look blank offline. Pins still open.
              </p>
            ) : (
              <p className="te-map-hint te-glass">
                {count
                  ? "Tap a pin for details or a group to zoom"
                  : "No mapped businesses yet"}
              </p>
            )}
          </>
        )
      )}
    </main>
  );
}
