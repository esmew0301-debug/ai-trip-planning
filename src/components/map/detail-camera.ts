import type { Place, PlaceCategory } from "@/types/place";

/** Places to look at (3D helps): the camera tilts into an angled view when their Details open. */
const EXPLORE = new Set<PlaceCategory>(["beach", "park", "scenic", "sunset", "museum", "shopping"]);

/**
 * Zoom that frames the whole place in the free map area (≈ 900 × 700 design px at a 55° tilt).
 * Large or long places are framed wider; anything not listed is compact (a pier, a cove, a ship).
 */
const SCALE_ZOOM: Record<string, number> = {
  "balboa-park": 15,
  "torrey-pines": 15,
  cabrillo: 15.1,
  "san-diego-zoo": 15.2,
  "coronado-beach": 15.2,
  "pacific-beach": 15.2,
  "sunset-cliffs": 15.3,
  "la-jolla-shores": 15.4,
  "shelter-island": 15.4,
  "fashion-valley": 15.8,
  gaslamp: 15.8,
  "liberty-station": 15.8,
  "seaport-village": 16,
  "old-town": 16,
};
const COMPACT_ZOOM = 16.4;

export interface DetailFocus {
  zoom: number;
  /** Angled 3D view (tilt in degrees), or undefined to keep the current tilt. */
  pitch?: number;
}

/**
 * Camera for a place whose Details just opened. Sightseeing places get a 3D look (zoom 15–17 by size,
 * 52–56° tilt); restaurants, cafés and the airport only get a closer, flat focus.
 */
export function detailFocus(place: Pick<Place, "id" | "category">, currentZoom: number): DetailFocus {
  if (EXPLORE.has(place.category)) {
    const zoom = SCALE_ZOOM[place.id] ?? COMPACT_ZOOM;
    return { zoom, pitch: zoom <= 15.4 ? 52 : 56 };
  }
  if (place.category === "airport") return { zoom: Math.max(currentZoom, 14.2) };
  return { zoom: Math.min(17, Math.max(currentZoom, 15.6)) };
}

/** Slow in, slow out: one continuous move with no snap at either end. */
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Duration in ms: longer moves get a little more time, always within 700–1100 ms. */
export function detailDuration(zoomDelta: number, pitchDelta: number): number {
  return Math.round(Math.min(1100, Math.max(700, 700 + Math.abs(zoomDelta) * 90 + Math.abs(pitchDelta) * 3)));
}
