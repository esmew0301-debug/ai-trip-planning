import { NextResponse } from "next/server";
import { findPlace } from "@/data/san-diego-places";
import { GoogleApiError } from "@/services/google/errors";
import { requestPlaces, withPlaces } from "@/services/google/place-context";
import { noteBlocker } from "@/services/google/status";
import { interpret } from "@/services/greg/orchestrator";
import { GregRequestSchema } from "@/services/greg/schema";
import { PlanningUnsupported } from "@/services/planning/google-planner";
import { getPlanner } from "@/services/planning/provider";
import type { Place } from "@/types/place";

export const dynamic = "force-dynamic";

/**
 * Greg: one utterance in, a short reply and validated structured actions out. Nothing here changes
 * app state — the browser executes the actions. Keys stay on the server (planner / Places providers).
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = GregRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const planner = getPlanner();
  // Greg's language understanding is the offline demo interpreter — said plainly in the UI.
  const provider = { id: planner.id, label: planner.label, interpreter: "Demo interpreter · no AI model connected" };
  const r = parsed.data;
  return withPlaces((r.places ?? []) as Place[], async () => {
    try {
      // Validate destination references before anything is interpreted.
      if (r.trip.stops.some((s) => !findPlace(s.placeId))) throw new Error("The trip references places the server wasn't given. Reload the trip and try again.");
      const turn = await interpret(r);
      const ids = new Set(turn.actions.flatMap((a) => (a.type === "replace_destination" || a.type === "add_destination" ? [a.placeId] : [])));
      const live = requestPlaces().filter((p) => ids.has(p.id));
      return NextResponse.json({ ok: true, provider, turn: live.length ? { ...turn, places: [...(turn.places ?? []), ...live] } : turn });
    } catch (e) {
      if (e instanceof PlanningUnsupported) return NextResponse.json({ ok: false, provider, error: e.message });
      if (e instanceof GoogleApiError) {
        noteBlocker(e.blocker);
        return NextResponse.json({ ok: false, provider, error: `${e.blocker.message} ${e.blocker.fix}`, blocker: e.blocker }, { status: 502 });
      }
      console.error("[greg]", e);
      return NextResponse.json({ ok: false, provider, error: (e as Error).message || "Greg couldn't finish that." }, { status: 500 });
    }
  });
}
