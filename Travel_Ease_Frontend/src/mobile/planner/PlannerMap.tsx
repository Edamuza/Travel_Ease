import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type RefObject,
} from "react";
import {
  divIcon,
  latLngBounds,
  point,
  type Point,
  type LatLngTuple,
} from "leaflet";
import {
  MapContainer,
  Marker,
  Polyline,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { Minus, Plus, Scan } from "lucide-react";
import "leaflet/dist/leaflet.css";
import { TAGAYTAY_CENTER, businessCoords } from "./helpers";
import type {
  LatLng,
  PlannerLodging,
  PlannerStop,
  RouteLeg,
  SearchResultItem,
} from "./types";

export interface PlannerMapProps {
  dayKey: string;
  headerRef: RefObject<HTMLElement | null>;
  sheetRef: RefObject<HTMLElement | null>;
  addedId: number | null;
  stops: ReadonlyArray<PlannerStop>;
  legs: ReadonlyArray<RouteLeg>;
  lodging: PlannerLodging | null;
  selectedStopId: number | null;
  focusTarget: LatLng | null;
  previewing: boolean;
  searchResults?: ReadonlyArray<SearchResultItem>;
  onSelectStop: (stop: PlannerStop) => void;
  onSelectSearchResult?: (item: SearchResultItem) => void;
}

const HOME_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;

const searchIcon = divIcon({
  className: "te-planner-pin-search",
  html: "<span></span>",
  iconSize: [36, 36],
  iconAnchor: [18, 18],
});

function MapScene({
  dayKey,
  headerRef,
  sheetRef,
  addedId,
  stops,
  legs,
  lodging,
  selectedStopId,
  focusTarget,
  previewing,
  searchResults,
  onSelectStop,
  onSelectSearchResult,
}: PlannerMapProps) {
  const map = useMap();
  const [view, setView] = useState(() => ({
    zoom: map.getZoom(),
    center: map.getCenter(),
  }));
  const { zoom, center } = view;
  useMapEvents({
    moveend: () => setView({ zoom: map.getZoom(), center: map.getCenter() }),
  });

  const animate =
    typeof window !== "undefined" &&
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  const results = useMemo(
    () =>
      (searchResults ?? []).flatMap((item) => {
        const point = businessCoords(item.business);
        return point ? [{ item, point }] : [];
      }),
    [searchResults],
  );

  const dayPoints = useMemo<LatLngTuple[]>(() => {
    const pts: LatLngTuple[] = [];
    for (const stop of stops) {
      if (stop.coords) pts.push([stop.coords.lat, stop.coords.lng]);
    }
    if (lodging?.coords && !stops.some((stop) => stop.isLodging))
      pts.push([lodging.coords.lat, lodging.coords.lng]);
    // Roads can bend well outside the bounding box of their endpoints.
    for (const leg of legs) {
      if (leg.source !== "road") continue;
      const bounds = latLngBounds(leg.geometry);
      pts.push(
        [bounds.getSouth(), bounds.getWest()],
        [bounds.getNorth(), bounds.getEast()],
      );
    }
    return pts;
  }, [stops, lodging, legs]);

  // Leaflet centers single points too, so use the same asymmetric padding
  // for a single pin, a fly-to and the full route. Measure the real safe areas.
  const padding = useCallback(
    (focus = false) => {
      const container = map.getContainer();
      const frame = container.getBoundingClientRect();
      const sheet = sheetRef.current?.getBoundingClientRect();
      // In short landscape windows the sheet occupies the left pane only.
      const inset = sheet && sheet.width < frame.width - 1 ? sheet.right - frame.left : 0;
      const top = inset ? 0 : Math.max(
        0,
        (headerRef.current?.getBoundingClientRect().bottom ?? frame.top) -
          frame.top,
      );
      const bottom = inset ? 0 : Math.max(0, frame.bottom - (sheet?.top ?? frame.bottom));
      const margin = Math.min(
        32,
        Math.max(0, (frame.height - top - bottom - 24) / 2),
      );
      container.style.setProperty("--map-top", `${top}px`);
      container.style.setProperty("--map-bottom", `${bottom}px`);
      return {
        paddingTopLeft: point(inset + 30, top + margin),
        paddingBottomRight: point(
          96,
          (focus ? Math.max(bottom, frame.height * 0.66) : bottom) + margin,
        ),
      };
    },
    [map, headerRef, sheetRef],
  );

  const fitDay = useCallback(
    (includeResults = false) => {
      if (!map.getSize().x || !map.getSize().y) return;
      const points = [...dayPoints];
      if (includeResults && (points.length || results.length === 1)) {
        // Keep distant outliers from shrinking a whole day into one marker.
        for (const { point } of results.slice(0, 6))
          points.push([point.lat, point.lng]);
      }
      const empty = !points.length;
      if (empty) points.push([TAGAYTAY_CENTER.lat, TAGAYTAY_CENTER.lng]);
      map
        .stop()
        .fitBounds(latLngBounds(points), {
          ...padding(),
          maxZoom: empty ? 13 : 15,
          animate: false,
        });
    },
    [map, dayPoints, padding, results],
  );

  useEffect(() => {
    if (previewing) return;
    fitDay(true);
    const header = headerRef.current,
      sheet = sheetRef.current;
    if (typeof ResizeObserver === "undefined" || !header || !sheet) return;
    const settled = () => fitDay(true);
    sheet.addEventListener("sheetsettled", settled);
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false });
      if (!sheet.hasAttribute("data-moving")) settled();
    });
    observer.observe(header);
    observer.observe(map.getContainer());
    return () => {
      sheet.removeEventListener("sheetsettled", settled);
      observer.disconnect();
    };
  }, [dayKey, map, headerRef, sheetRef, fitDay, previewing]);

  useEffect(() => {
    if (!previewing || !focusTarget || !map.getSize().x) return;
    const bounds = latLngBounds([[focusTarget.lat, focusTarget.lng]]);
    const options = {
      ...padding(true),
      maxZoom: Math.max(15, map.getZoom()),
      animate,
      duration: 0.45,
    };
    if (animate) map.flyToBounds(bounds, options);
    else map.fitBounds(bounds, options);
  }, [focusTarget, map, padding, animate, previewing]);

  const hasLodgingStop = useMemo(
    () => stops.some((s) => s.isLodging && s.coords !== null),
    [stops],
  );

  useEffect(() => {
    if (!addedId || !animate) return;
    // Animate the marker itself, not Leaflet’s positioning transform.
    const marker = map
      .getContainer()
      .querySelector(
        ".te-planner-pin.is-selected, .te-planner-pin-home.is-selected",
      );
    marker?.animate?.(
      [
        { translate: "0 -24px", scale: "0.7", opacity: 0 },
        { translate: "0 2px", scale: "1.08", offset: 0.7 },
        { translate: "0 0", scale: "1", opacity: 1 },
      ],
      { duration: 380, easing: "ease-out" },
    );
  }, [addedId, animate, map]);

  // Offset nearby labels, not route coordinates. Keep a thin stem back to
  // the true location, then let the labels separate naturally when zoomed.
  const offsets = useMemo(() => {
    const used: Point[] = [];
    const start = map.project(center, zoom).x - map.getSize().x / 2;
    return stops.map((stop) => {
      if (!stop.coords) return 0;
      const origin = map.project(stop.coords, zoom);
      const shifted =
        [0, 12, -12, 24, -24, 36, -36, 48, -48, 60, -60, 72, -72, 84, -84].find(
          (dx) =>
            (!dx ||
              (origin.x + dx - start > 24 &&
                origin.x + dx - start < map.getSize().x - 82)) &&
            used.every((other) => origin.add([dx, 0]).distanceTo(other) >= 36),
        ) ?? 0;
      used.push(origin.add([shifted, 0]));
      return shifted;
    });
  }, [map, zoom, center, stops]);

  function zoomBy(step: number) {
    const { paddingTopLeft, paddingBottomRight } = padding();
    const pivot = map
      .getSize()
      .subtract(paddingBottomRight)
      .add(paddingTopLeft)
      .divideBy(2);
    map.setZoomAround(pivot, zoom + step, { animate });
  }

  const selectedLeg =
    legs.find((leg) => leg.toStopId === selectedStopId) ??
    legs.find((leg) => leg.fromStopId === selectedStopId);
  return (
    <>
      {legs.map((leg) => (
        <Polyline
          key={leg.id}
          positions={leg.geometry}
          interactive={false}
          pathOptions={{
            color: "var(--tint)",
            weight: 4.5,
            opacity: selectedLeg ? 0.42 : 0.88,
            dashArray: leg.source === "straight" ? "6 8" : undefined,
          }}
        />
      ))}
      {selectedLeg && (
        <Polyline
          key={`selected-${selectedLeg.id}`}
          positions={selectedLeg.geometry}
          interactive={false}
          pathOptions={{
            color: "var(--tint)",
            weight: 7,
            opacity: 1,
            dashArray: selectedLeg.source === "straight" ? "6 8" : undefined,
          }}
        />
      )}
      {results.map(({ item, point }) => (
        <Marker
          key={`search-${item.business.id}`}
          position={[point.lat, point.lng]}
          title={item.business.name}
          alt={item.business.name}
          icon={searchIcon}
          zIndexOffset={100}
          eventHandlers={{ click: () => onSelectSearchResult?.(item) }}
        />
      ))}

      {/* Separate Home pin when plan-level accommodation isn't already a dated stop */}
      {lodging?.coords && !hasLodgingStop && (
        <Marker
          key={`lodging-${lodging.businessId}`}
          position={[lodging.coords.lat, lodging.coords.lng]}
          title={`Lodging: ${lodging.name}`}
          alt={`Lodging: ${lodging.name}`}
          zIndexOffset={600}
          icon={divIcon({
            className: "te-planner-pin-home",
            html: `<span>${HOME_SVG}</span>`,
            iconSize: [44, 44],
            iconAnchor: [22, 22],
          })}
        />
      )}

      {/* Numbered pins (and home pin if lodging is a stop on this day) */}
      {stops.map((stop, index) => {
        if (!stop.coords) return null;
        const isSelected = stop.activity.activity_id === selectedStopId;
        const dx = offsets[index];
        const stem = dx
          ? `<i style="width:${Math.abs(dx)}px;left:${22 - Math.max(0, dx)}px"></i>`
          : "";
        const icon = divIcon({
          className: [
            stop.isLodging ? "te-planner-pin-home" : "te-planner-pin",
            isSelected ? "is-selected" : "",
          ].join(" "),
          html: `${stem}<span>${stop.isLodging ? HOME_SVG : stop.visitNumber}</span>`,
          iconSize: [44, 44],
          iconAnchor: [22 - dx, 22],
        });
        return (
          <Marker
            key={`stop-${stop.activity.activity_id}`}
            position={[stop.coords.lat, stop.coords.lng]}
            title={
              stop.isLodging
                ? `Lodging: ${stop.name}`
                : `Stop ${stop.visitNumber}: ${stop.name}`
            }
            alt={stop.name}
            zIndexOffset={isSelected ? 1000 : 500 + stop.visitNumber}
            icon={icon}
            eventHandlers={{
              click: () => onSelectStop(stop),
            }}
          />
        );
      })}

      <div
        className="te-planner-zoom te-glass"
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="te-planner-btn te-planner-btn-icon"
          aria-label="Zoom in"
          disabled={zoom >= 19}
          onClick={() => zoomBy(1)}
        >
          <Plus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="te-planner-btn te-planner-btn-icon"
          aria-label="Zoom out"
          disabled={zoom <= 1}
          onClick={() => zoomBy(-1)}
        >
          <Minus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="te-planner-btn te-planner-btn-icon"
          aria-label="Fit day stops on map"
          onClick={() => fitDay()}
        >
          <Scan size={18} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}

export function PlannerMap(props: PlannerMapProps) {
  return (
    <div className="te-planner-map-wrap" data-testid="planner-map">
      <MapContainer
        center={[TAGAYTAY_CENTER.lat, TAGAYTAY_CENTER.lng]}
        zoom={13}
        zoomSnap={0.25}
        zoomControl={false}
        attributionControl={false}
        className="te-planner-map"
      >
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
        />
        <MapScene {...props} />
        <small className="te-attribution">© OpenStreetMap contributors</small>
      </MapContainer>
    </div>
  );
}