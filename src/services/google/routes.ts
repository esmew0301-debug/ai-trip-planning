import "server-only";
import { decodePolyline, simplify } from "@/lib/polyline";
import type { ManeuverStep, RouteLeg } from "@/types/trip";
import { GoogleApiError, classifyGoogleError, missingServerKey, networkBlocker } from "./errors";
import { googleBase, serverKey } from "./config";

/**
 * Routes API computeRoutes, server side. Waypoints are Google Place IDs, so the route goes to the
 * place Google knows (entrance/parking), not to a coordinate we made up.
 *
 * Billing: TRAFFIC_UNAWARE with ≤ 10 intermediates and no optimisation = Compute Routes **Essentials**.
 * Durations are therefore typical drive times, NOT live traffic, and the UI never says otherwise.
 */

export const ROUTE_FIELDS = [
  "routes.legs.distanceMeters",
  "routes.legs.duration",
  "routes.legs.polyline.encodedPolyline",
  "routes.legs.steps.distanceMeters",
  "routes.legs.steps.navigationInstruction",
  "routes.legs.steps.startLocation",
].join(",");

type GStep = {
  distanceMeters?: number;
  navigationInstruction?: { maneuver?: string; instructions?: string };
  startLocation?: { latLng?: { latitude: number; longitude: number } };
};
type GLeg = { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string }; steps?: GStep[] };

const seconds = (d?: string) => (d ? parseFloat(d.replace(/s$/, "")) || 0 : 0);

/** Google maneuver → the OSRM-style type/modifier the turn card already understands. */
export function maneuverOf(m: string | undefined, text: string): { type: string; modifier?: string } {
  switch (m) {
    case "DEPART":
      return { type: "depart" };
    case "TURN_LEFT":
      return { type: "turn", modifier: "left" };
    case "TURN_RIGHT":
      return { type: "turn", modifier: "right" };
    case "TURN_SLIGHT_LEFT":
      return { type: "turn", modifier: "slight left" };
    case "TURN_SLIGHT_RIGHT":
      return { type: "turn", modifier: "slight right" };
    case "TURN_SHARP_LEFT":
      return { type: "turn", modifier: "sharp left" };
    case "TURN_SHARP_RIGHT":
      return { type: "turn", modifier: "sharp right" };
    case "UTURN_LEFT":
    case "UTURN_RIGHT":
      return { type: "turn", modifier: "uturn" };
    case "STRAIGHT":
      return { type: "continue", modifier: "straight" };
    case "RAMP_LEFT":
    case "RAMP_RIGHT":
      return { type: /\bexit\b/i.test(text) ? "off ramp" : "on ramp", modifier: m === "RAMP_LEFT" ? "slight left" : "slight right" };
    case "MERGE":
      return { type: "merge" };
    case "FORK_LEFT":
      return { type: "fork", modifier: "left" };
    case "FORK_RIGHT":
      return { type: "fork", modifier: "right" };
    case "ROUNDABOUT_LEFT":
    case "ROUNDABOUT_RIGHT":
      return { type: "roundabout" };
    case "NAME_CHANGE":
      return { type: "new name" };
    default:
      return { type: "continue" };
  }
}

/** Road name and exit number from Google's instruction text ("Turn left onto Sunset Cliffs Blvd"). */
export function roadOf(text: string): { name?: string; exits?: string } {
  const first = text.split("\n")[0];
  const exit = /\bexit\s+(\d+[A-Z]?)\b/i.exec(first)?.[1];
  const onto = /\b(?:onto|on|toward|for)\s+([^,\n]+?)(?:\s+toward\b|\s*$|,)/i.exec(first)?.[1];
  return { name: onto?.replace(/\/.*/, "").trim() || undefined, exits: exit };
}

function legFromGoogle(from: string, to: string, g: GLeg): RouteLeg {
  const coords = g.polyline?.encodedPolyline ? decodePolyline(g.polyline.encodedPolyline) : [];
  if (coords.length < 2) throw new GoogleApiError({ api: "routes", code: "unknown", message: "Routes API returned a leg without geometry.", fix: "Retry." });
  const steps: ManeuverStep[] = [];
  let at = 0;
  for (const s of g.steps ?? []) {
    const text = s.navigationInstruction?.instructions?.replace(/\s+/g, " ").trim() ?? "";
    const { type, modifier } = maneuverOf(s.navigationInstruction?.maneuver, text);
    const { name, exits } = roadOf(text);
    const ll = s.startLocation?.latLng;
    steps.push({
      type,
      modifier,
      name,
      exits,
      instruction: text || "Continue",
      atMeters: Math.round(at),
      location: ll ? [ll.longitude, ll.latitude] : coords[0],
    });
    at += s.distanceMeters ?? 0;
  }
  const dist = g.distanceMeters ?? Math.round(at);
  steps.push({ type: "arrive", instruction: "Arrive at your stop", atMeters: dist, location: coords[coords.length - 1] });
  return {
    fromPlaceId: from,
    toPlaceId: to,
    geometry: { type: "LineString", coordinates: simplify(coords) },
    distanceMeters: dist,
    durationSeconds: seconds(g.duration),
    steps,
    status: "routed",
  };
}

export async function computeGoogleRoute(placeIds: string[], signal?: AbortSignal): Promise<RouteLeg[]> {
  const key = serverKey();
  if (!key) throw new GoogleApiError(missingServerKey("routes"));
  const wp = (placeId: string) => ({ placeId });
  const body = {
    origin: wp(placeIds[0]),
    destination: wp(placeIds[placeIds.length - 1]),
    intermediates: placeIds.slice(1, -1).map(wp),
    travelMode: "DRIVE",
    routingPreference: "TRAFFIC_UNAWARE",
    polylineQuality: "OVERVIEW",
    polylineEncoding: "ENCODED_POLYLINE",
    languageCode: "en-US",
    units: "IMPERIAL",
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort);
  let res: Response;
  try {
    res = await fetch(`${googleBase("routes")}/directions/v2:computeRoutes`, {
      method: "POST",
      signal: ctrl.signal,
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": ROUTE_FIELDS },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new GoogleApiError(networkBlocker("routes", e));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  const json = (await res.json().catch(() => ({}))) as { routes?: { legs?: GLeg[] }[] };
  if (!res.ok) throw new GoogleApiError(classifyGoogleError("routes", res.status, json));
  const legs = json.routes?.[0]?.legs;
  if (!legs || legs.length !== placeIds.length - 1)
    throw new GoogleApiError({ api: "routes", code: "unknown", message: "Routes API found no drivable route between these places.", fix: "Try a different stop or order." });
  return legs.map((l, i) => legFromGoogle(placeIds[i], placeIds[i + 1], l));
}
