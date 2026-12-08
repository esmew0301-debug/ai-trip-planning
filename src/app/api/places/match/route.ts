import { NextResponse } from "next/server";
import { findPlace, isLivePlaceId } from "@/data/san-diego-places";
import { GoogleApiError, networkBlocker } from "@/services/google/errors";
import { textSearch, toPlace } from "@/services/google/places";
import { noteBlocker } from "@/services/google/status";
import { matchGooglePlace } from "@/services/google/match";

export const dynamic = "force-dynamic";

/**
 * Google photos for a CATALOGUE place (live mode). The catalogue place is matched to exactly one
 * Google place: Text Search on its name + address, then the result must be within 150 m of the
 * catalogue coordinate AND share the distinctive words of its name. No match → no photos (never a
 * nearby or similar business). Photo names are returned fresh on every call, not stored.
 */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const place = isLivePlaceId(id) ? undefined : findPlace(id);
  if (!place || place.id === "home") return NextResponse.json({ ok: false, error: "Not a catalogue place" }, { status: 400 });
  try {
    const results = await textSearch(`${place.name}, ${place.address ?? "San Diego"}`, { near: place.coordinate, maxResults: 5, signal: req.signal });
    const m = matchGooglePlace(place, results);
    if (!m) return NextResponse.json({ ok: true, match: null }, { headers: { "Cache-Control": "private, max-age=300" } });
    const g = toPlace(m.place);
    return NextResponse.json(
      { ok: true, match: { googlePlaceId: m.place.id, name: g.name, distanceMeters: m.distanceMeters }, photos: g.photos ?? [] },
      { headers: { "Cache-Control": "private, max-age=300" } },
    );
  } catch (e) {
    const b = e instanceof GoogleApiError ? e.blocker : networkBlocker("places", e);
    noteBlocker(b);
    return NextResponse.json({ ok: false, blocker: b }, { status: b.code === "missing_server_key" ? 503 : 502 });
  }
}
