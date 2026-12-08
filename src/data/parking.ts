/**
 * Parking discovery.
 *
 * WHAT IS REAL
 * - Locations, type (lot / garage / street), fee yes/no, capacity, hours and accessible spaces come
 *   from OpenStreetMap (parking-fixtures.json, built by scripts/build-parking-fixtures.mjs).
 * - Walking distance & time to the destination come from a pedestrian router (OSRM foot profile).
 *
 * WHAT IS NOT
 * - Space counts. Neither OSM nor Google Places provides real-time availability. The Demo provider
 *   SIMULATES counts (labelled "Demo data"); everywhere else availability is "unknown".
 *   A real provider (city sensors, garage operator APIs…) plugs in through ParkingProvider.
 */
import fixtures from "@/data/parking-fixtures.json";
import { haversineMeters } from "@/lib/geometry";
import type { ParkingAvailabilityStatus, ParkingOption, ParkingRecommendation } from "@/types/experience";
import type { Place } from "@/types/place";

type Fx = {
  osm: string;
  name: string | null;
  lat: number;
  lng: number;
  type: "lot" | "garage" | "street";
  fee: string | null;
  capacity: number | null;
  access: string | null;
  hours: string | null;
  wheelchair: string | null;
  maxstay: string | null;
  operator: string | null;
  walk: { m: number; s: number; g: [number, number][] } | null;
};
const FX = fixtures as unknown as { source: string; places: Record<string, Fx[]> };
export const PARKING_SOURCE = FX.source;

const TYPE_LABEL = { lot: "Lot", garage: "Garage", street: "Street parking" } as const;

const parkingId = (destId: string, i: number) => `parking:${destId}:${i}`;

/** Every OSM parking location as a routable catalogue place (category "parking"). */
export const PARKING_PLACES: Place[] = Object.entries(FX.places).flatMap(([destId, list]) =>
  list.map((f, i) => ({
    id: parkingId(destId, i),
    name: f.name ?? `${TYPE_LABEL[f.type]} ${String.fromCharCode(65 + i)}`,
    coordinate: { lng: f.lng, lat: f.lat },
    category: "parking" as const,
    tags: ["parking"],
    visitMinutes: 0,
    dataStatus: "verified" as const,
  })),
);

/** Contract for availability sources. Only "live"/"reported" results may be called "available". */
export interface ParkingProvider {
  readonly name: string;
  readonly status: ParkingAvailabilityStatus;
  /** Spaces for an option, or undefined when not known. */
  spaces(option: Omit<ParkingOption, "availableSpaces" | "availabilityStatus" | "availabilitySource">): number | undefined;
}

/** Simulated counts, deterministic per location. Some are full so the recommendation logic is visible. */
export const DemoAvailability: ParkingProvider = {
  name: "Demo data (simulated)",
  status: "demo",
  spaces(o) {
    // FNV-1a + avalanche mix: deterministic per location, but neighbouring ids don't look sequential.
    let h = 0x811c9dc5;
    for (const c of o.id) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x45d9f3b) >>> 0;
    h ^= h >>> 16;
    if (h % 5 === 0) return 0; // full
    return 1 + ((h >>> 3) % 28);
  },
};

export const UnknownAvailability: ParkingProvider = { name: "No availability source", status: "unknown", spaces: () => undefined };

function priceOf(f: Fx): string | undefined {
  if (f.fee === "no") return "Free";
  if (f.fee === "yes") return "Paid · rate not listed";
  return undefined;
}

/** Parking options for a catalogue destination (empty for unknown / live places). */
export function parkingOptions(destinationPlaceId: string, provider: ParkingProvider = DemoAvailability): ParkingOption[] {
  const list = FX.places[destinationPlaceId] ?? [];
  return list.map((f, i) => {
    const base = {
      id: parkingId(destinationPlaceId, i),
      placeId: parkingId(destinationPlaceId, i),
      name: f.name ?? `${TYPE_LABEL[f.type]} ${String.fromCharCode(65 + i)}`,
      named: !!f.name,
      coordinate: { lat: f.lat, lng: f.lng },
      destinationPlaceId,
      walkingDistanceMeters: f.walk?.m,
      walkingDurationSeconds: f.walk?.s,
      walkingSource: f.walk ? ("route" as const) : ("straight" as const),
      walkGeometry: f.walk?.g,
      priceDescription: priceOf(f),
      parkingType: f.type,
      hours: f.hours ?? undefined,
      accessibility: f.wheelchair ?? undefined,
      restrictions: [f.maxstay ? `Max stay ${f.maxstay}` : null, f.access === "customers" ? "Customers only" : null].filter(Boolean).join(" · ") || undefined,
      source: `OpenStreetMap ${f.osm}`,
    };
    const spaces = provider.spaces(base);
    return { ...base, availableSpaces: spaces, availabilityStatus: provider.status, availabilitySource: provider.name };
  });
}

/** Options from arbitrary parking places (e.g. Google Places results): straight-line walk, unknown availability. */
export function optionsFromPlaces(destination: Place, places: Place[]): ParkingOption[] {
  return places.map((p) => {
    const m = Math.round(haversineMeters(p.coordinate, destination.coordinate));
    return {
      id: p.id,
      placeId: p.id,
      name: p.name,
      named: true,
      coordinate: { lat: p.coordinate.lat, lng: p.coordinate.lng },
      destinationPlaceId: destination.id,
      availabilityStatus: "unknown",
      availabilitySource: "Google Places has no live space counts",
      walkingDistanceMeters: m,
      walkingDurationSeconds: Math.round(m), // ≈1.3 m/s on a path ~30% longer than the straight line
      walkingSource: "straight",
      source: "Google Maps",
    };
  });
}

const walkMin = (o: ParkingOption) => Math.max(1, Math.round((o.walkingDurationSeconds ?? 0) / 60));

/**
 * Pick the most practical option — evidence-matched label:
 * 1. drop known-full options; 2. prefer options with known free spaces;
 * 3. shortest walking distance (pedestrian route; straight-line estimates are penalised 30%);
 * 4. near-ties (≤25 m or 10%) → more spaces, then walking time; 5. optional price preference.
 */
export function recommendParking(options: ParkingOption[], prefs: { preferFree?: boolean } = {}): ParkingRecommendation | null {
  const notFull = options.filter((o) => o.availableSpaces !== 0);
  if (!notFull.length) return null;
  const verified = notFull.filter((o) => (o.availabilityStatus === "live" || o.availabilityStatus === "reported") && (o.availableSpaces ?? 0) > 0);
  const demo = notFull.filter((o) => o.availabilityStatus === "demo" && (o.availableSpaces ?? 0) > 0);
  const pool = verified.length ? verified : demo.length ? demo : notFull;
  const dist = (o: ParkingOption) => (o.walkingDistanceMeters ?? Infinity) * (o.walkingSource === "straight" ? 1.3 : 1) + (prefs.preferFree && o.priceDescription !== "Free" ? 150 : 0);
  const nearTie = (a: ParkingOption, b: ParkingOption) => Math.abs(dist(a) - dist(b)) <= Math.max(25, Math.min(dist(a), dist(b)) * 0.1);
  const sorted = [...pool].sort((a, b) => {
    const d = dist(a) - dist(b);
    // Near-tie: within 25 m or 10% of the shorter walk → prefer more spaces.
    if (!nearTie(a, b)) return d;
    return (b.availableSpaces ?? 0) - (a.availableSpaces ?? 0) || (a.walkingDurationSeconds ?? 0) - (b.walkingDurationSeconds ?? 0) || d;
  });
  const best = sorted[0];
  const walk = `${walkMin(best)} min walk`;
  // Concise reason: "Closest available" or "3 min walk · More spaces" when a similar walk lost on spaces.
  const rival = sorted.find((o) => o.id !== best.id && nearTie(o, best) && (o.availableSpaces ?? 0) < (best.availableSpaces ?? 0));
  const why = rival && dist(rival) <= dist(best) ? `${walk} · More spaces` : `Closest available · ${walk}`;
  if (verified.length) return { optionId: best.id, label: "Best Available", reason: why };
  if (demo.length) return { optionId: best.id, label: "Demo Recommended", reason: `${why} · Demo data` };
  return { optionId: best.id, label: "Closest Walk", reason: `Closest walk · ${walk}${best.walkingSource === "straight" ? " (est.)" : ""}` };
}

/** "12 spaces · Demo data", "Full · Demo data", "Availability unknown". */
export function availabilityText(o: ParkingOption): string {
  if (o.availableSpaces === undefined || o.availabilityStatus === "unknown") return "Availability unknown";
  const n = o.availableSpaces === 0 ? "Full" : `${o.availableSpaces} space${o.availableSpaces === 1 ? "" : "s"}`;
  if (o.availabilityStatus === "demo") return `${n} · Demo data`;
  if (o.availabilityStatus === "reported") return `${n} · recently reported`;
  return `${n} available · live`;
}

export function walkText(o: ParkingOption): string | undefined {
  if (o.walkingDistanceMeters === undefined) return undefined;
  const m = o.walkingDistanceMeters;
  return `${m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`} · ${walkMin(o)} min walk${o.walkingSource === "straight" ? " (est.)" : ""}`;
}
