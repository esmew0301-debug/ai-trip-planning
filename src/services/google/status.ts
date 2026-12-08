import "server-only";
import { GoogleApiError, classifyGoogleError, missingServerKey, networkBlocker, type GoogleBlocker } from "./errors";
import { googleBase, serverKey, usingMockEndpoints } from "./config";

export type ServiceState = { ok: boolean; blocker?: GoogleBlocker };
export type GoogleStatus = {
  serverKey: boolean;
  /** Tests only: the server talks to a local mock, not Google. */
  mock: boolean;
  places: ServiceState;
  routes: ServiceState;
  checkedAt: string;
};

let cached: { at: number; ttl: number; value: GoogleStatus } | undefined;

async function probe(api: "places" | "routes", key: string): Promise<ServiceState> {
  // Places: Text Search with an IDs-only field mask (the free "Essentials IDs Only" SKU).
  // Routes: one two-point route with a duration-only mask (Compute Routes Essentials), cached for 10 min.
  const req =
    api === "places"
      ? {
          url: `${googleBase("places")}/v1/places:searchText`,
          mask: "places.id",
          body: { textQuery: "Balboa Park, San Diego", pageSize: 1 },
        }
      : {
          url: `${googleBase("routes")}/directions/v2:computeRoutes`,
          mask: "routes.duration",
          body: {
            origin: { location: { latLng: { latitude: 32.7314, longitude: -117.15 } } },
            destination: { location: { latLng: { latitude: 32.7546, longitude: -117.1973 } } },
            travelMode: "DRIVE",
            routingPreference: "TRAFFIC_UNAWARE",
          },
        };
  try {
    const res = await fetch(req.url, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": req.mask },
      body: JSON.stringify(req.body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, blocker: classifyGoogleError(api, res.status, json) };
    return { ok: true };
  } catch (e) {
    if (e instanceof GoogleApiError) return { ok: false, blocker: e.blocker };
    return { ok: false, blocker: networkBlocker(api, e) };
  }
}

/** Real check of the server key against Google (not just "is the variable set"). */
export async function googleStatus(force = false): Promise<GoogleStatus> {
  if (!force && cached && Date.now() - cached.at < cached.ttl) return cached.value;
  const key = serverKey();
  const mock = usingMockEndpoints();
  let value: GoogleStatus;
  if (!key) {
    value = { serverKey: false, mock, places: { ok: false, blocker: missingServerKey("places") }, routes: { ok: false, blocker: missingServerKey("routes") }, checkedAt: new Date().toISOString() };
  } else {
    const [places, routes] = await Promise.all([probe("places", key), probe("routes", key)]);
    value = { serverKey: true, mock, places, routes, checkedAt: new Date().toISOString() };
  }
  const healthy = value.places.ok && value.routes.ok;
  cached = { at: Date.now(), ttl: healthy ? 10 * 60_000 : 20_000, value };
  return value;
}

/** Record a failure seen on a real request, so the status shown in the UI is current. */
export function noteBlocker(b: GoogleBlocker) {
  if (!cached || (b.api !== "places" && b.api !== "routes")) return;
  if (["network", "not_found", "bad_request", "unknown"].includes(b.code)) return;
  cached.value = { ...cached.value, [b.api]: { ok: false, blocker: b } };
  cached.ttl = 20_000;
}
