import { useCallback, useEffect, useMemo, useState } from "react";
import { divIcon, latLngBounds, type LatLngTuple } from "leaflet";
import {
  MapContainer,
  Marker,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { Minus, Plus, Scan } from "lucide-react";
import "leaflet/dist/leaflet.css";
import { coordinates, type Business } from "../domain";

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

function Pins({ businesses, selected, onSelect }: Props) {
  const map = useMap();
  const interactive=!!onSelect;
  const [zoom, setZoom] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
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
              click: () =>
                count > 1
                  ? map.setView(position, Math.min(zoom + 2, 19), { animate })
                  : onSelect?.(business),
            }}
          />
        );
      })}
      {onSelect && (
        <div
          className="te-zoom te-glass"
          onDoubleClick={(e) => e.stopPropagation()}
        >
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
            onClick={overview}
          >
            <Scan />
          </button>
        </div>
      )}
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