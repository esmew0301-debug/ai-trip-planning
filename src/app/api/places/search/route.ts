import { NextResponse } from "next/server";
import { z } from "zod";
import { GoogleApiError, networkBlocker } from "@/services/google/errors";
import { textSearch, toPlace } from "@/services/google/places";
import { noteBlocker } from "@/services/google/status";

export const dynamic = "force-dynamic";

const Body = z.object({
  query: z.string().trim().min(2).max(200),
  near: z.object({ lat: z.number(), lng: z.number() }).optional(),
  includedType: z.string().regex(/^[a-z_]+$/).max(40).optional(),
  max: z.number().int().min(1).max(10).optional(),
  exclude: z.array(z.string().max(300)).max(20).optional(),
});

/** Text Search (Pro field mask) restricted to San Diego County. Returns app Places keyed by Google Place ID. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const { query, near, includedType, max, exclude } = parsed.data;
  try {
    const found = await textSearch(query, { near, includedType, maxResults: max ?? 8, signal: req.signal });
    const skip = new Set(exclude ?? []);
    const places = found.filter((g) => g.location && !skip.has(g.id) && g.businessStatus !== "CLOSED_PERMANENTLY").map((g) => toPlace(g));
    return NextResponse.json({ ok: true, places, source: "Google Places API (New) · Text Search" });
  } catch (e) {
    const b = e instanceof GoogleApiError ? e.blocker : networkBlocker("places", e);
    noteBlocker(b);
    return NextResponse.json({ ok: false, blocker: b }, { status: b.code === "missing_server_key" ? 503 : 502 });
  }
}
