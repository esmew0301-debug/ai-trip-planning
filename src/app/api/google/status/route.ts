import { NextResponse } from "next/server";
import { googleStatus } from "@/services/google/status";

export const dynamic = "force-dynamic";

/** Whether Places and Routes really work with the server key (never returns the key). */
export async function GET(req: Request) {
  const force = new URL(req.url).searchParams.get("refresh") === "1";
  return NextResponse.json(await googleStatus(force), { headers: { "Cache-Control": "no-store" } });
}
