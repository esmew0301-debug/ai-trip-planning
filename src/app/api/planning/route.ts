import { NextResponse } from "next/server";
import { findPlace } from "@/data/san-diego-places";
import { PlanningRequestSchema, TripRevisionSchema } from "@/lib/validation/schemas";
import { GoogleApiError } from "@/services/google/errors";
import { requestPlaces, withPlaces } from "@/services/google/place-context";
import { noteBlocker } from "@/services/google/status";
import { PlanningUnsupported } from "@/services/planning/google-planner";
import { reviseScenic } from "@/services/planning/scenic-planner";
import { planFromText } from "@/services/planning/plan-request";
import { getPlanner } from "@/services/planning/provider";
import { isFullPlanRequest } from "@/services/planning/intelligence/sequence";
import type { TripContext } from "@/types/constraints";
import type { Place } from "@/types/place";

export const dynamic = "force-dynamic";


export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = PlanningRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });

  const planner = getPlanner();
  const provider = { id: planner.id, label: planner.label };
  const r = parsed.data;
  // Live places the browser sent with the trip; visible to the planner only during this request.
  const given = ("places" in r ? (r.places ?? []) : []) as Place[];
  return withPlaces(given, async () => {
    try {
      if (r.action === "generate") {
        const out = await planFromText(r.input, r.context as TripContext | undefined, r.placeIds);
        if (!out.ok) return NextResponse.json({ ok: false, provider, error: out.error, suggestions: out.suggestions, outsideArea: out.outsideArea });
        return NextResponse.json({ ok: true, provider, proposal: out.proposal });
      }
      if (r.trip.stops.some((s) => !findPlace(s.placeId))) throw new Error("The trip references places the server wasn't given. Reload the trip and try again.");
      if (r.action === "revise") {
        // A complete new request is never read as an edit of the current drive.
        const scenic = r.trip.mode === "scenic" && !isFullPlanRequest(r.instruction) ? reviseScenic(r.instruction, r.trip) : null;
        const revision = TripRevisionSchema.parse(scenic ?? (await planner.reviseTrip(r.instruction, r.trip, r.context as TripContext | undefined)));
        return NextResponse.json({ ok: true, provider, revision });
      }
      const alternatives = await planner.suggestAlternatives(r.stopId, r.trip, r.context as TripContext | undefined);
      const ids = new Set(alternatives.map((a) => a.placeId));
      return NextResponse.json({ ok: true, provider, alternatives, places: requestPlaces().filter((p) => ids.has(p.id)) });
    } catch (e) {
      if (e instanceof PlanningUnsupported) return NextResponse.json({ ok: false, provider, error: e.message, suggestions: e.suggestions });
      if (e instanceof GoogleApiError) {
        noteBlocker(e.blocker);
        return NextResponse.json({ ok: false, provider, error: `${e.blocker.message} ${e.blocker.fix}`, blocker: e.blocker }, { status: 502 });
      }
      console.error("[planning]", e);
      return NextResponse.json({ ok: false, provider, error: (e as Error).message || "Planning failed" }, { status: 500 });
    }
  });
}
