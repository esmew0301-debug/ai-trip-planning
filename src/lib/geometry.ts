import type { Coordinate } from "@/types/place";

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineMeters(a: Coordinate, b: Coordinate): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const pos = (p: [number, number]): Coordinate => ({ lng: p[0], lat: p[1] });

/** Cumulative distances (m) for each vertex of a line. */
export function cumulative(coords: [number, number][]): number[] {
  const out = [0];
  for (let i = 1; i < coords.length; i++) out.push(out[i - 1] + haversineMeters(pos(coords[i - 1]), pos(coords[i])));
  return out;
}

/** Point and bearing at a distance along a line. */
export function along(
  coords: [number, number][],
  cum: number[],
  meters: number,
): { point: [number, number]; bearing: number; index: number } {
  if (coords.length === 0) return { point: [0, 0], bearing: 0, index: 0 };
  if (coords.length === 1) return { point: coords[0], bearing: 0, index: 0 };
  const total = cum[cum.length - 1];
  const m = Math.max(0, Math.min(total, meters));
  let i = 1;
  // binary search for the segment
  let lo = 1,
    hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < m) lo = mid + 1;
    else hi = mid;
  }
  i = lo;
  const a = coords[i - 1],
    b = coords[i];
  const seg = cum[i] - cum[i - 1] || 1;
  const t = (m - cum[i - 1]) / seg;
  const point: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return { point, bearing: bearingDeg(a, b), index: i };
}

export function bearingDeg(a: [number, number], b: [number, number]): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x =
    Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Split a line at a distance: [traveled, remaining]. */
export function splitAt(
  coords: [number, number][],
  cum: number[],
  meters: number,
): [[number, number][], [number, number][]] {
  const { point, index } = along(coords, cum, meters);
  return [[...coords.slice(0, index), point], [point, ...coords.slice(index)]];
}

export function bounds(points: Coordinate[]): [[number, number], [number, number]] {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.lng);
    maxX = Math.max(maxX, p.lng);
    minY = Math.min(minY, p.lat);
    maxY = Math.max(maxY, p.lat);
  }
  return [
    [minX, minY],
    [maxX, maxY],
  ];
}
