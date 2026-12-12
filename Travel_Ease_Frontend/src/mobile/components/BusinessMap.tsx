import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { divIcon, latLngBounds, type LatLngTuple } from "leaflet";
import {
  Circle,
  MapContainer,
  Marker,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { Minus, Navigation, Plus, Scan } from "lucide-react";
import "leaflet/dist/leaflet.css";
import { coordinates, type Business } from "../domain";
import { useNearMe } from "../hooks/nearMe";
import { distanceMeters, useLocationTracking } from "../location";
import { Spinner, issueCopy } from "./Location";

type Props = {
  businesses: Business[];
  selected?: Business;
  onSelect?: (b: Business) => void;
};
interface Pin {
  position: LatLngTuple;
  business: Business;
  count: number;
}

const meIcon = divIcon({
  className: "te-me",
  html: "<span></span>",
  iconSize: [44, 44],
  iconAnchor: [22, 22],
});

function Pins({ businesses, selected, onSelect }: Props) {
  const map = useMap();
  const interactive=!!onSelect;
  const [zoom, setZoom] = useState(map.getZoom());
  const [following, setFollowing] = useState(false);
  useMapEvents({
    zoomend: () => setZoom(map.getZoom()),
    dragstart: () => setFollowing(false),
  });
  const points = useMemo(
    () =>
      businesses.flatMap((b) => {
        const position = coordinates(b);
        return position ? [{ position, business: b }] : [];
      }),
    [businesses],
  );
  const animate = !window.matchMedia?.("(prefers-reduced-motion: reduce)")
    .matches;
  const overview = useCallback(() => {
    if (points.length)
      map.fitBounds(latLngBounds(points.map((p) => p.position)), {
        paddingTopLeft: [32, 100],
        paddingBottomRight: [32, 150],
        maxZoom: 15,
        animate: false,
      });
  }, [map, points]);
  // The outermost listings extend well beyond the ridge. Start at the
  // median pin, reserving a full bounds fit for the Show all control.
  useEffect(()=>{
    if (!points.length || selected || !interactive) return;
    const middle=(axis:0|1)=>points.map(p=>p.position[axis]).sort((a,b)=>a-b)[Math.floor(points.length/2)];
    map.setView([middle(0), middle(1)],13,{animate:false});
  },[points,map,selected,interactive]);
  useEffect(() => {
    const point = selected && coordinates(selected);
    if (!point) return;
    const atlas = map.getContainer().closest(".te-atlas");
    const focus = () => {
      const panel = atlas?.querySelector(".te-sheet");
      const frame = map.getContainer().getBoundingClientRect();
      if (!panel || !frame.height) {
        map.setView(point, Math.max(map.getZoom(), 15), { animate });
        return;
      }
      const bottom = Math.max(0, frame.bottom - panel.getBoundingClientRect().top);
      map.fitBounds(latLngBounds([point]), {
        paddingTopLeft: [24, Math.min(120, (frame.height - bottom) / 2)],
        paddingBottomRight: [24, bottom + 24],
        maxZoom: Math.max(15, map.getZoom()), animate,
      });
    };
    focus();
    atlas?.addEventListener("sheetsettled", focus);
    return () => atlas?.removeEventListener("sheetsettled", focus);
  }, [map, selected, animate]);
  // At city scale, group overlapping tap areas. A selected pin stays visible.
  const pins = useMemo(() => {
    const groups: Pin[] = [];
    for (const point of points) {
      const pixel = map.project(point.position, zoom);
      const neighbor =
        zoom < 19 &&
        point.business.id !== selected?.id &&
        groups.find(
          (group) =>
            group.business.id !== selected?.id &&
            pixel.distanceTo(map.project(group.position, zoom)) < 44,
        );
      if (neighbor) neighbor.count++;
      else groups.push({ ...point, count: 1 });
    }
    return groups;
  }, [map, points, selected, zoom]);
  return (
    <>
      {pins.map(({ business, position, count }) => {
        const active = selected?.id === business.id;
        const title =
          count > 1 ? `Zoom in on ${count} businesses` : business.name;
        const icon = divIcon({
          className: `te-pin ${active ? "te-selected" : ""}`,
          html: count > 1 ? `<b>${count}</b>` : "<span></span>",
          iconSize: [44, 44],
          iconAnchor: count > 1 ? [22, 22] : [22, 34],
        });
        return (
          <Marker
            key={`${business.id}-${count}`}
            position={position}
            title={title}
            alt={title}
            keyboard={!!onSelect}
            interactive={!!onSelect}
            zIndexOffset={active ? 1000 : 0}
            icon={icon}
            eventHandlers={{
              click: () => {
                setFollowing(false);
                if (count > 1) map.setView(position, Math.min(zoom + 2, 19), { animate });
                else onSelect?.(business);
              },
            }}
          />
        );
      })}
      {onSelect && (
        <MapTools
          zoom={zoom}
          animate={animate}
          overview={overview}
          following={following}
          setFollowing={setFollowing}
        />
      )}
    </>
  );
}

// Only the interactive map subscribes. Detail's mini-map renders pins alone.
function MapTools({ zoom, animate, overview, following, setFollowing }: {
  zoom: number;
  animate: boolean;
  overview: () => void;
  following: boolean;
  setFollowing: (active: boolean) => void;
}) {
  const map = useMap();
  const me = useNearMe();
  const { fix, issue, waiting, ask } = me;
  const centred = useRef<{ lat: number; lng: number } | null>(null);
  useLocationTracking(following && issue !== "denied", { highAccuracy: true });
  // Keep the dot clear of the title, the tabs and an open preview.
  const centre = useCallback(
    (at: { lat: number; lng: number }, fly: boolean) => {
      centred.current = at;
      const frame = map.getContainer().getBoundingClientRect();
      const panel = map.getContainer().closest(".te-atlas")?.querySelector(".te-sheet");
      const covered = panel ? Math.max(0, frame.bottom - panel.getBoundingClientRect().top) : 126;
      const options = {
        paddingTopLeft: [24, 100] as [number, number],
        paddingBottomRight: [24, covered + 24] as [number, number],
        maxZoom: Math.max(15, map.getZoom()),
      };
      const bounds = latLngBounds([[at.lat, at.lng]]);
      if (fly && animate) map.flyToBounds(bounds, { ...options, duration: 0.9, easeLinearity: 0.3 });
      else map.fitBounds(bounds, { ...options, animate: false });
    },
    [map, animate],
  );
  function locate() {
    setFollowing(true);
    if (fix) centre(fix, true);
    ask();
  }
  // Keep the follow intent through timeouts. The first fix flies in; later
  // ones nudge the map until a drag, pin selection or overview ends the follow.
  useEffect(() => {
    if (!following || !fix) centred.current = null;
    else if (!centred.current) centre(fix, true);
    else if (distanceMeters(centred.current, fix) > 8) centre(fix, false);
  }, [fix, following, centre]);
  const note = !following
    ? null
    : issue
      ? { text: issueCopy(issue).brief, act: issueCopy(issue).act, run: issue === "denied" ? me.openSettings : locate }
      : me.outside
        ? { text: "You’re not in Tagaytay yet.", act: "Show Tagaytay", run: () => { setFollowing(false); overview(); } }
        : null;
  return (
    <>
      {fix && (
        <>
          {fix.accuracy > 12 && (
            <Circle
              center={[fix.lat, fix.lng]}
              radius={fix.accuracy}
              interactive={false}
              pathOptions={{ className: "te-me-halo" }}
            />
          )}
          <Marker
            position={[fix.lat, fix.lng]}
            icon={meIcon}
            title={me.stale ? "Last known location" : "You are here"}
            interactive={false}
            keyboard={false}
            zIndexOffset={500}
          />
        </>
      )}
      <div className="te-map-tools" onDoubleClick={(e) => e.stopPropagation()}>
        <div className="te-zoom te-glass">
          <button
            className="te-round"
            aria-label="Zoom in"
            disabled={zoom >= 19}
            onClick={() => map.zoomIn(1, { animate })}
          >
            <Plus />
          </button>
          <button
            className="te-round"
            aria-label="Zoom out"
            disabled={zoom <= 1}
            onClick={() => map.zoomOut(1, { animate })}
          >
            <Minus />
          </button>
          <button
            className="te-round"
            aria-label="Show all businesses"
            onClick={() => {
              setFollowing(false);
              overview();
            }}
          >
            <Scan />
          </button>
        </div>
        <div className="te-locate-row">
          {note && (
            <p className="te-locate-note te-glass">
              <span role="status">{note.text}</span>
              {note.run && <button type="button" onClick={note.run}>{note.act}</button>}
            </p>
          )}
          <button
            className="te-locate te-round te-glass"
            aria-label="Show my location"
            aria-pressed={following && !!fix}
            aria-busy={following && waiting}
            onClick={locate}
          >
            {following && waiting ? (
              <Spinner />
            ) : (
              <Navigation aria-hidden="true" fill={following && fix ? "currentColor" : "none"} />
            )}
          </button>
        </div>
      </div>
    </>
  );
}

export default function BusinessMap(props: Props) {
  const interactive = !!props.onSelect;
  return (
    <MapContainer
      center={[14.115, 120.96]}
      zoom={13}
      zoomControl={false}
      dragging={interactive}
      touchZoom={interactive}
      doubleClickZoom={interactive}
      scrollWheelZoom={interactive}
      keyboard={interactive}
      boxZoom={interactive}
      className="te-map"
      attributionControl={false}
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />
      <Pins {...props} />
      <small className="te-attribution">© OpenStreetMap contributors</small>
    </MapContainer>
  );
}
