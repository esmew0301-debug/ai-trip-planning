import { NextResponse } from "next/server";
import { GoogleApiError, networkBlocker } from "@/services/google/errors";
import { placeDetails, toPlace } from "@/services/google/places";
import { noteBlocker } from "@/services/google/status";

export const dynamic = "force-dynamic";

/** Place Details for one Google Place ID: rating, hours, website, editorial summary, photos. */
export async function GET(req: Request, ctx: { params: Promise<{ placeId: string }> }) {
  const { placeId } = await ctx.params;
  try {
    const g = await placeDetails(placeId, req.signal);
    return NextResponse.json({ ok: true, place: toPlace(g, { details: true }) }, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (e) {
    const b = e instanceof GoogleApiError ? e.blocker : networkBlocker("places", e);
    noteBlocker(b);
    const status = b.code === "missing_server_key" ? 503 : b.code === "not_found" ? 404 : b.code === "bad_request" ? 400 : 502;
    return NextResponse.json({ ok: false, blocker: b }, { status });
  }
}
