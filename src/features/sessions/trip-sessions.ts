/**
 * Trip sessions: every trip owns its own planning context — itinerary, unsaved edits, preferences,
 * trip memory (group, budgets, required stops, open questions), the requests made for it and the
 * planner's replies. A new trip starts with none of it; History holds earlier sessions unchanged.
 */
import { z } from "zod";
import { findPlace } from "@/data/san-diego-places";
import { formatTripDate } from "@/lib/time";
import { TripContextSchema, TripSchema } from "@/lib/validation/schemas";
import type { TripContext } from "@/types/constraints";
import type { PlaceCategory } from "@/types/place";
import type { TripPreferences } from "@/types/planning";
import type { Trip } from "@/types/trip";

export type TripMessage = { role: "user" | "assistant"; text: string; at: string };

export type TripSession = {
  id: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  destination: string;
  status: "draft" | "planned" | "archived";
  trip: Trip;
  /** Edits made in Edit Trip but not saved yet (kept, never discarded by New Trip). */
  draft: Trip | null;
  preferences: TripPreferences | null;
  context: TripContext | null;
  planningSteps: string[];
  messages: TripMessage[];
};

export const TripMessageSchema = z.object({ role: z.enum(["user", "assistant"]), text: z.string(), at: z.string() });
export const TripSessionSchema = z.object({
  id: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  title: z.string(),
  destination: z.string(),
  status: z.enum(["draft", "planned", "archived"]),
  trip: TripSchema,
  draft: TripSchema.nullable(),
  preferences: z.any().nullable(),
  context: TripContextSchema.nullable(),
  planningSteps: z.array(z.string()),
  messages: z.array(TripMessageSchema),
});

/** At most this many trips are kept (the oldest drop off first). */
export const MAX_SESSIONS = 30;
const MAX_MESSAGES = 40;

export const newSessionId = () => `ts_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const SIGHTS: PlaceCategory[] = ["beach", "park", "scenic", "sunset", "museum", "shopping"];

/** "San Diego · Ocean Beach Pier": the city and the trip's main sight (else its last stop). */
export function sessionTitle(trip: Trip, destination = "San Diego"): string {
  if (trip.mode === "scenic" && trip.title && trip.title !== "Trip Plan") return trip.title;
  const places = trip.stops.map((s) => findPlace(s.placeId)).filter(Boolean);
  const main = places.find((p) => SIGHTS.includes(p!.category)) ?? places[places.length - 1];
  return main ? `${destination} · ${main.shortName ?? main.name}` : `${destination} trip`;
}

/** "6 stops · Jul 29" (or "Scenic drive · Jul 29"). */
export function sessionSummary(s: Pick<TripSession, "trip" | "draft">): string {
  const t = s.draft ?? s.trip;
  const what = t.mode === "scenic" ? "Scenic drive" : `${t.stops.length} stop${t.stops.length === 1 ? "" : "s"}`;
  return `${what} · ${formatTripDate(t.date)}`;
}

/** Whether a session has anything worth keeping in History. */
export const hasContent = (trip: Trip, draft: Trip | null) => trip.stops.length > 0 || (draft?.stops.length ?? 0) > 0;

/** Insert or replace by id. Never touches another trip. Oldest dropped beyond the cap. */
export function upsertSession(list: TripSession[], s: TripSession): TripSession[] {
  const i = list.findIndex((x) => x.id === s.id);
  const next = i >= 0 ? list.map((x, j) => (j === i ? s : x)) : [...list, s];
  if (next.length <= MAX_SESSIONS) return next;
  const oldest = [...next].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
  return next.filter((x) => x.id !== oldest.id);
}

/** Most recently used first. */
export const byRecent = (list: TripSession[]) => [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

export const addMessage = (list: TripMessage[], role: TripMessage["role"], text: string): TripMessage[] =>
  text.trim() ? [...list, { role, text: text.trim(), at: new Date().toISOString() }].slice(-MAX_MESSAGES) : list;

/** Valid sessions only: one damaged entry is dropped, the rest of History survives. */
export function validSessions(raw: unknown): TripSession[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TripSession[] = [];
  for (const r of raw) {
    const p = TripSessionSchema.safeParse(r);
    if (p.success && !seen.has(p.data.id)) {
      seen.add(p.data.id);
      out.push(p.data as TripSession);
    }
  }
  return out;
}
