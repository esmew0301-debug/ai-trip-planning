import { NextResponse } from "next/server";
import { isLivePlaceId } from "@/data/san-diego-places";
import { AVOID_MOTORWAY } from "@/features/trip-editing/operations";
import { RouteRequestSchema } from "@/lib/validation/schemas";
import { GoogleApiError, networkBlocker } from "@/services/google/errors";
import { computeGoogleRoute } from "@/services/google/routes";
import { noteBlocker } from "@/services/google/status";
import { RoutingError, calculateRoute } from "@/services/routing/route-service";

export const dynamic = "force-dynamic";

/**
 * Google Place IDs → Google Routes API (computeRoutes). Offline-preview catalogue ids → OSRM /
 * fixtures. The two are never mixed in one route.
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = RouteRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { simulateFailure } = parsed.data;
  // Route options travel as a trailing pseudo-id so they are part of the route's signature.
  const avoidMotorway = parsed.data.placeIds.includes(AVOID_MOTORWAY);
  const placeIds = parsed.data.placeIds.filter((id) => id !== AVOID_MOTORWAY);
  const signature = parsed.data.placeIds.join(">");
  if (placeIds.length < 2) return NextResponse.json({ error: "A route needs at least two places" }, { status: 400 });

  const live = placeIds.map(isLivePlaceId);
  if (live.some(Boolean)) {
    if (!live.every(Boolean)) return NextResponse.json({ error: "A route can't mix Google places with offline-preview places." }, { status: 400 });
    if (simulateFailure) return NextResponse.json({ error: "Routing service unavailable (simulated outage)" }, { status: 503 });
    try {
      const legs = await computeGoogleRoute(placeIds, req.signal);
      return NextResponse.json({
        signature,
        legs,
        provider: "Google Routes API (typical traffic, not live)",
        source: "live",
        computedAt: new Date().toISOString(),
      });
    } catch (e) {
      const b = e instanceof GoogleApiError ? e.blocker : networkBlocker("routes", e);
      noteBlocker(b);
      return NextResponse.json({ error: `${b.message} ${b.fix}`, blocker: b }, { status: b.code === "missing_server_key" ? 503 : 502 });
    }
  }

  try {
    const result = await calculateRoute(placeIds, { simulateFailure, signal: req.signal, avoidMotorway });
    return NextResponse.json({ ...result, signature });
  } catch (e) {
    const err = e as Error;
    const status = e instanceof RoutingError && e.code === "invalid" ? 400 : 503;
    return NextResponse.json({ error: err.message || "Routing failed" }, { status });
  }
}
