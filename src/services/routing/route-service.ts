import "server-only";
import fixtures from "@/data/route-fixtures.json";
import { findPlace } from "@/data/san-diego-places";
import { decodePolyline, encodePolyline, simplify } from "@/lib/polyline";
import type { Coordinate } from "@/types/place";
import type { RouteLeg, RouteResult } from "@/types/trip";
import { buildInstruction } from "./instructions";

/**
 * RouteProvider contract (server-side). The client never talks to a routing vendor directly.
 */
export interface RouteProvider {
  readonly name: string;
  calculateRoute(orderedPlaceIds: string[], signal?: AbortSignal): Promise<RouteLeg[]>;
}

export class RoutingError extends Error {
  constructor(message: string, public readonly code: "unavailable" | "no-route" | "invalid" | "simulated") {
    super(message);
  }
}

/** [type, modifier, name, exits, atMeters, lng, lat] */
type FixtureStep = [string, string, string, string, number, number, number];
type FixtureLeg = { d: number; t: number; p: string; s: FixtureStep[] };
const FIX = fixtures as unknown as { provider: string; legs: Record<string, FixtureLeg>; places: Record<string, [number, number]> };

function legFromCompact(from: string, to: string, fx: FixtureLeg, status: RouteLeg["status"]): RouteLeg {
  return {
    fromPlaceId: from,
    toPlaceId: to,
    geometry: { type: "LineString", coordinates: decodePolyline(fx.p) },
    distanceMeters: fx.d,
    durationSeconds: fx.t,
    status,
    steps: fx.s.map(([type, modifier, name, exits, atMeters, lng, lat]) => ({
      type,
      modifier: modifier || undefined,
      name: name || undefined,
      exits: exits || undefined,
      atMeters,
      location: [lng, lat] as [number, number],
      instruction: buildInstruction(type, modifier || undefined, name || undefined, exits || undefined),
    })),
  };
}

type OsrmStep = {
  distance: number;
  name?: string;
  ref?: string;
  exits?: string;
  geometry: { coordinates: [number, number][] };
  maneuver: { type: string; modifier?: string; location: [number, number] };
};
type OsrmLeg = { distance: number; duration: number; steps: OsrmStep[] };

/** Same conversion as scripts/build-route-fixtures.mjs so live and fixture legs are identical in shape. */
function compactFromOsrm(leg: OsrmLeg): FixtureLeg {
  const coords: [number, number][] = [];
  const steps: FixtureStep[] = [];
  let at = 0;
  for (const s of leg.steps) {
    for (const c of s.geometry.coordinates) {
      const last = coords[coords.length - 1];
      if (!last || last[0] !== c[0] || last[1] !== c[1]) coords.push(c);
    }
    const m = s.maneuver;
    steps.push([m.type, m.modifier ?? "", s.name || s.ref || "", s.exits ?? "", Math.round(at), +m.location[0].toFixed(5), +m.location[1].toFixed(5)]);
    at += s.distance;
  }
  return { d: Math.round(leg.distance), t: Math.round(leg.duration), p: encodePolyline(simplify(coords)), s: steps };
}

function coordOf(id: string): Coordinate {
  const p = findPlace(id);
  if (!p) throw new RoutingError(`Unknown place ${id}`, "invalid");
  return p.coordinate;
}

export class OsrmRouteProvider implements RouteProvider {
  readonly name: string;
  private cache = new Map<string, FixtureLeg>();
  private inflight = new Map<string, Promise<RouteLeg[]>>();

  constructor(private baseUrl: string, private timeoutMs = 7000) {
    this.name = `OSRM (${new URL(baseUrl).host})`;
  }

  async calculateRoute(ids: string[], signal?: AbortSignal): Promise<RouteLeg[]> {
    const pairs = ids.slice(1).map((to, i) => [ids[i], to] as const);
    if (pairs.every(([a, b]) => this.cache.has(`${a}>${b}`))) {
      return pairs.map(([a, b]) => legFromCompact(a, b, this.cache.get(`${a}>${b}`)!, "routed"));
    }
    const key = ids.join(">");
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const p = this.fetchRoute(ids, signal).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async fetchRoute(ids: string[], signal?: AbortSignal): Promise<RouteLeg[]> {
    const coords = ids.map(coordOf).map((c) => `${c.lng},${c.lat}`).join(";");
    const url = `${this.baseUrl.replace(/\/$/, "")}/route/v1/driving/${coords}?overview=false&steps=true&geometries=geojson`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    signal?.addEventListener("abort", () => ctrl.abort());
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "ai-trip-planning-demo/0.1" }, cache: "no-store" });
      if (!res.ok) throw new RoutingError(`Routing service responded ${res.status}`, "unavailable");
      const json = (await res.json()) as { code: string; routes?: { legs: OsrmLeg[] }[] };
      if (json.code !== "Ok" || !json.routes?.[0]) throw new RoutingError(`No drivable route (${json.code})`, "no-route");
      return json.routes[0].legs.map((leg, i) => {
        const compact = compactFromOsrm(leg);
        this.cache.set(`${ids[i]}>${ids[i + 1]}`, compact);
        return legFromCompact(ids[i], ids[i + 1], compact, "routed");
      });
    } catch (e) {
      if (e instanceof RoutingError) throw e;
      throw new RoutingError(ctrl.signal.aborted ? "Routing service timed out" : "Routing service unreachable", "unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Decode a Valhalla polyline6 shape to [lng, lat]. */
function decode6(str: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let shift = 0, result = 0, b: number;
      do {
        b = str.charCodeAt(i++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += d;
      else lng += d;
    }
    out.push([+(lng / 1e6).toFixed(6), +(lat / 1e6).toFixed(6)]);
  }
  return out;
}

type ValhallaManeuver = { type: number; instruction: string; street_names?: string[]; begin_shape_index: number; length: number };
type ValhallaLeg = { shape: string; summary: { length: number; time: number }; maneuvers: ValhallaManeuver[] };

/** Valhalla maneuver type → the OSRM-style type/modifier the instruction builder understands. */
function valhallaKind(t: number): [string, string] {
  if (t === 1 || t === 2 || t === 3) return ["depart", ""];
  if (t === 4 || t === 5 || t === 6) return ["arrive", ""];
  if (t === 9) return ["turn", "slight right"];
  if (t === 10) return ["turn", "right"];
  if (t === 11) return ["turn", "sharp right"];
  if (t === 12 || t === 13) return ["turn", "uturn"];
  if (t === 14) return ["turn", "sharp left"];
  if (t === 15) return ["turn", "left"];
  if (t === 16) return ["turn", "slight left"];
  if (t === 26 || t === 27) return ["roundabout", ""];
  return ["continue", "straight"];
}

/**
 * Valhalla (valhalla1.openstreetmap.de) — used only for "avoid highways" requests, because the public
 * OSRM servers don't support excluding road classes. use_highways=0 strongly avoids motorways.
 */
export class ValhallaRouteProvider implements RouteProvider {
  readonly name: string;
  constructor(private baseUrl: string, private timeoutMs = 9000) {
    this.name = `Valhalla (${new URL(baseUrl).host}) · avoiding highways`;
  }
  async calculateRoute(ids: string[], signal?: AbortSignal): Promise<RouteLeg[]> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    signal?.addEventListener("abort", () => ctrl.abort());
    try {
      const body = {
        locations: ids.map(coordOf).map((c) => ({ lat: c.lat, lon: c.lng, type: "break" })),
        costing: "auto",
        costing_options: { auto: { use_highways: 0 } },
        units: "kilometers",
      };
      const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/route`, {
        method: "POST",
        signal: ctrl.signal,
        headers: { "Content-Type": "application/json", "User-Agent": "ai-trip-planning-demo/0.1" },
        body: JSON.stringify(body),
        cache: "no-store",
      });
      if (!res.ok) throw new RoutingError(`Routing service responded ${res.status}`, "unavailable");
      const json = (await res.json()) as { trip?: { legs: ValhallaLeg[] } };
      if (!json.trip?.legs?.length) throw new RoutingError("No drivable route without highways", "no-route");
      return json.trip.legs.map((leg, i) => {
        const coords = decode6(leg.shape);
        let at = 0;
        const steps: FixtureStep[] = leg.maneuvers.map((m) => {
          const [type, modifier] = valhallaKind(m.type);
          const loc = coords[Math.min(m.begin_shape_index, coords.length - 1)];
          const step: FixtureStep = [type, modifier, m.street_names?.[0] ?? "", "", Math.round(at), loc[0], loc[1]];
          at += m.length * 1000;
          return step;
        });
        const compact: FixtureLeg = { d: Math.round(leg.summary.length * 1000), t: Math.round(leg.summary.time), p: encodePolyline(simplify(coords)), s: steps };
        return legFromCompact(ids[i], ids[i + 1], compact, "routed");
      });
    } catch (e) {
      if (e instanceof RoutingError) throw e;
      throw new RoutingError(ctrl.signal.aborted ? "Routing service timed out" : "Routing service unreachable", "unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
}
let valhalla: ValhallaRouteProvider | undefined;

export class FixtureRouteProvider implements RouteProvider {
  readonly name = `Precomputed ${FIX.provider}`;
  async calculateRoute(ids: string[]): Promise<RouteLeg[]> {
    return ids.slice(1).map((to, i) => {
      const from = ids[i];
      const fx = FIX.legs[`${from}>${to}`];
      if (!fx) throw new RoutingError(`No precomputed route for ${from} → ${to}`, "no-route");
      return legFromCompact(from, to, fx, "fixture");
    });
  }
}

const fixtureProvider = new FixtureRouteProvider();
let liveProvider: OsrmRouteProvider | undefined;

function getLive(): OsrmRouteProvider | undefined {
  if ((process.env.ROUTING_PROVIDER ?? "osrm") === "fixtures") return undefined;
  liveProvider ??= new OsrmRouteProvider(process.env.OSRM_BASE_URL || "https://router.project-osrm.org");
  return liveProvider;
}

/**
 * Live routing first; on failure fall back to precomputed road geometry (marked "fixture").
 * Never fabricates straight lines: if neither source has a leg, the request fails.
 */
export async function calculateRoute(ids: string[], opts: { simulateFailure?: boolean; signal?: AbortSignal; avoidMotorway?: boolean } = {}): Promise<RouteResult> {
  if (ids.length < 2) throw new RoutingError("A route needs at least two places", "invalid");
  ids.forEach(coordOf);
  const signature = ids.join(">");
  if (opts.simulateFailure) throw new RoutingError("Routing service unavailable (simulated outage)", "simulated");

  if (opts.avoidMotorway && getLive()) {
    valhalla ??= new ValhallaRouteProvider(process.env.VALHALLA_BASE_URL || "https://valhalla1.openstreetmap.de");
    // No silent fallback to a highway route: if avoidance can't be computed, say so.
    const legs = await valhalla.calculateRoute(ids, opts.signal);
    return { signature, legs, provider: valhalla.name, source: "live", computedAt: new Date().toISOString() };
  }
  const live = getLive();
  if (live) {
    try {
      const legs = await live.calculateRoute(ids, opts.signal);
      return { signature, legs, provider: live.name, source: "live", computedAt: new Date().toISOString() };
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      console.warn(`[routing] live provider failed, using fixtures: ${(e as Error).message}`);
    }
  }
  const legs = await fixtureProvider.calculateRoute(ids);
  return { signature, legs, provider: fixtureProvider.name, source: "fixture", computedAt: new Date().toISOString() };
}
