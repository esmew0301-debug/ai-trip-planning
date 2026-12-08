"use client";
import { z } from "zod";
import { findPlace, isLivePlaceId } from "@/data/san-diego-places";
import {
  PlaceCandidateSchema,
  PlaceSchema,
  RouteResultSchema,
  TripProposalSchema,
  TripRevisionSchema,
} from "@/lib/validation/schemas";
import type { GoogleBlocker } from "@/services/google/errors";
import { GregTurnSchema, type GregRequest, type GregTurn } from "@/services/greg/schema";
import type { TripContext } from "@/types/constraints";
import type { Place } from "@/types/place";
import type { PlaceCandidate, TripProposal, TripRevision } from "@/types/planning";
import type { RouteResult, Trip } from "@/types/trip";

/**
 * Browser-side adapters. The UI calls these; they call our own API routes, which choose the
 * server-side provider (Demo planner / future LLM; OSRM / fixtures). Responses are validated.
 */

const Provider = z.object({ id: z.string(), label: z.string() });

export type PlannerProviderInfo = z.infer<typeof Provider>;

async function post(url: string, body: unknown, signal?: AbortSignal) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

export type GenerateResult =
  | { ok: true; proposal: TripProposal; provider: PlannerProviderInfo }
  | { ok: false; error: string; suggestions?: string[]; blocker?: GoogleBlocker };

export class BlockedError extends Error {
  constructor(public readonly blocker: GoogleBlocker) {
    super(`${blocker.message} ${blocker.fix}`);
  }
}

/** The live (Google) places a trip refers to, sent along so the server can reason about them without storing them. */
export function livePlacesOf(trip: Trip): Place[] {
  return trip.stops
    .map((s) => s.placeId)
    .filter(isLivePlaceId)
    .map((id) => findPlace(id))
    .filter((p): p is Place => !!p)
    .map((p) => ({ ...p, photos: p.photos?.slice(0, 1) }));
}

export async function requestTrip(input: string, signal?: AbortSignal, opts: { context?: TripContext; placeIds?: string[] } = {}): Promise<GenerateResult> {
  const { json } = await post("/api/planning", { action: "generate", input, ...opts }, signal);
  if (json.ok) {
    return { ok: true, proposal: TripProposalSchema.parse(json.proposal) as TripProposal, provider: Provider.parse(json.provider) };
  }
  return { ok: false, error: json.error ?? "Planning failed", suggestions: json.suggestions, blocker: json.blocker };
}

export async function requestRevision(instruction: string, trip: Trip, signal?: AbortSignal, context?: TripContext): Promise<TripRevision> {
  const { json } = await post("/api/planning", { action: "revise", instruction, trip, places: livePlacesOf(trip), context }, signal);
  if (!json.ok) throw json.blocker ? new BlockedError(json.blocker) : new Error(json.error ?? "Revision failed");
  return TripRevisionSchema.parse(json.revision) as TripRevision;
}

export async function requestAlternatives(stopId: string, trip: Trip, signal?: AbortSignal, context?: TripContext): Promise<{ candidates: PlaceCandidate[]; places: Place[] }> {
  const { json } = await post("/api/planning", { action: "alternatives", stopId, trip, places: livePlacesOf(trip), context }, signal);
  if (!json.ok) throw json.blocker ? new BlockedError(json.blocker) : new Error(json.error ?? "Could not load alternatives");
  return { candidates: z.array(PlaceCandidateSchema).parse(json.alternatives), places: z.array(PlaceSchema).parse(json.places ?? []) as Place[] };
}

/** Google Text Search through our server (Pro field mask). */
export async function searchLivePlaces(
  query: string,
  opts: { near?: { lat: number; lng: number }; includedType?: string; max?: number; exclude?: string[]; signal?: AbortSignal } = {},
): Promise<Place[]> {
  const { signal, ...rest } = opts;
  const { json } = await post("/api/places/search", { query, ...rest }, signal);
  if (!json.ok) throw json.blocker ? new BlockedError(json.blocker) : new Error(json.error ?? "Search failed");
  return z.array(PlaceSchema).parse(json.places) as Place[];
}

/** Place Details for one Google Place ID (rating, hours, summary, photos). */
export async function fetchPlaceDetails(placeId: string, signal?: AbortSignal): Promise<Place> {
  const res = await fetch(`/api/places/${encodeURIComponent(placeId)}`, { signal });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw json.blocker ? new BlockedError(json.blocker) : new Error(json.error ?? `Details failed (${res.status})`);
  return PlaceSchema.parse(json.place) as Place;
}

/** Live mode: Google photos of a catalogue place, from the one Google place it matches (or none). */
export async function fetchCatalogPhotos(placeId: string, signal?: AbortSignal): Promise<Place["photos"]> {
  const res = await fetch(`/api/places/match?id=${encodeURIComponent(placeId)}`, { signal });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw json.blocker ? new BlockedError(json.blocker) : new Error(json.error ?? `Photo match failed (${res.status})`);
  return json.match ? (PlaceSchema.shape.photos.parse(json.photos) ?? []) : [];
}

export async function requestRoute(placeIds: string[], opts: { simulateFailure?: boolean; signal?: AbortSignal } = {}): Promise<RouteResult> {
  const { res, json } = await post("/api/routing", { placeIds, simulateFailure: opts.simulateFailure }, opts.signal);
  if (!res.ok) throw json.blocker ? new BlockedError(json.blocker) : new Error(json.error ?? `Routing failed (${res.status})`);
  return RouteResultSchema.parse(json) as RouteResult;
}

export type GregResult = { ok: true; turn: GregTurn; interpreter: string } | { ok: false; error: string; blocker?: GoogleBlocker };

/** Greg: one utterance → a validated turn (reply + structured actions). The browser executes the actions. */
export async function requestGreg(req: GregRequest, signal?: AbortSignal): Promise<GregResult> {
  const { json } = await post("/api/greg", req, signal);
  if (!json.ok) return { ok: false, error: json.error ?? "Greg couldn't finish that.", blocker: json.blocker };
  return { ok: true, turn: GregTurnSchema.parse(json.turn), interpreter: String(json.provider?.interpreter ?? "") };
}
