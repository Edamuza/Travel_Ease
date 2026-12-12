type LatLng = { lat: number; lng: number };
const EARTH_RADIUS_METERS = 6_371_000;
export const TAGAYTAY_CENTER: LatLng = { lat: 14.1153, lng: 120.9621 };

export function distanceMeters(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

export function sortByDistance<
  T extends { location: { lat: number | null; lng: number | null } },
>(items: readonly T[], from: LatLng): Array<T & { distanceM: number | null }> {
  return items
    .map((item) => {
      const { lat, lng } = item.location;
      const distanceM = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
        ? distanceMeters(from, { lat, lng })
        : null;
      return { ...item, distanceM };
    })
    .sort((a, b) => {
      if (a.distanceM === null) return b.distanceM === null ? 0 : 1;
      if (b.distanceM === null) return -1;
      return a.distanceM - b.distanceM;
    });
}
