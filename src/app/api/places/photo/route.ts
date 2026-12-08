import { NextResponse } from "next/server";
import { GoogleApiError, networkBlocker } from "@/services/google/errors";
import { PHOTO_NAME_RE, photoUri } from "@/services/google/places";
import { noteBlocker } from "@/services/google/status";

export const dynamic = "force-dynamic";

/**
 * Place Photo: resolves a fresh photo name (from a search/details response) to Google's image URL
 * with the server key, then redirects the browser there. The key never reaches the browser and no
 * image is stored by this app. Photo author attribution is rendered next to the image by the UI.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const name = u.searchParams.get("name") ?? "";
  const w = parseInt(u.searchParams.get("w") ?? "800", 10) || 800;
  if (!PHOTO_NAME_RE.test(name)) return NextResponse.json({ ok: false, error: "Invalid photo name" }, { status: 400 });
  try {
    const uri = await photoUri(name, w, req.signal);
    // Short private cache so re-renders don't bill another photo request; photo URLs expire anyway.
    return new NextResponse(null, { status: 302, headers: { Location: uri, "Cache-Control": "private, max-age=1800" } });
  } catch (e) {
    const b = e instanceof GoogleApiError ? e.blocker : networkBlocker("places", e);
    noteBlocker(b);
    return NextResponse.json({ ok: false, blocker: b }, { status: b.code === "missing_server_key" ? 503 : 502 });
  }
}
