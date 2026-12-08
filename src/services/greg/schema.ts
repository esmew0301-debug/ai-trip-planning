/**
 * Greg's contract: what the browser sends (the utterance plus what the app already knows) and the
 * structured, validated actions Greg returns. The app executes actions — it never parses Greg's text
 * to decide what to change. Shared by the API route (server) and the store (client).
 */
import { z } from "zod";
import { PlaceSchema, TripContextSchema, TripOperationSchema, TripProposalSchema, TripSchema } from "@/lib/validation/schemas";

const id = z.string().min(1).max(300);

/** A question Greg is waiting on, sent back with the next utterance so a short answer ("Dog-friendly") completes it. */
export const GregPendingSchema = z.discriminatedUnion("kind", [
  /** "Replace Ocean Beach Pier." → what kind of place instead? */
  z.object({ kind: z.literal("replace"), stopId: id }),
  /** "Plan a new trip." → what would you like to do? */
  z.object({ kind: z.literal("plan"), base: z.string().max(2000) }),
  /** "Remove the restaurant." with two restaurants → which one? `request` holds "{stop}". */
  z.object({ kind: z.literal("which"), request: z.string().max(2000), stopIds: z.array(id).max(12) }),
]);
export type GregPending = z.infer<typeof GregPendingSchema>;

export const GregRequestSchema = z.object({
  utterance: z.string().min(1).max(2000),
  trip: TripSchema,
  context: TripContextSchema.optional(),
  places: z.array(PlaceSchema).max(30).optional(),
  pending: GregPendingSchema.optional(),
  /** The stop the conversation is about (last changed, or selected): "that's too far". */
  focusStopId: id.optional(),
  /** While driving: stops already reached (and the one the car is at) — they can't be changed. */
  doneStopIds: z.array(id).max(30).optional(),
  /** While driving: the stop the car is heading to ("skip the next stop"). */
  nextStopId: id.optional(),
});
export type GregRequest = z.infer<typeof GregRequestSchema>;

export const GregActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("create_itinerary"), proposal: TripProposalSchema, provider: z.object({ id: z.string(), label: z.string() }) }),
  z.object({ type: z.literal("replace_destination"), stopId: id, placeId: id, reason: z.string().max(300) }),
  z.object({ type: z.literal("remove_destination"), stopId: id }),
  z.object({ type: z.literal("add_destination"), placeId: id, position: z.number().int().min(0), reason: z.string().max(300).optional(), operation: TripOperationSchema }),
  z.object({ type: z.literal("reorder_destination"), stopId: id, position: z.number().int().min(0) }),
  z.object({ type: z.literal("set_duration"), stopId: id, minutes: z.number().min(5).max(600) }),
  z.object({ type: z.literal("set_departure"), minutes: z.number().min(0).max(1440) }),
  /** Other itinerary edits the planner produces (locks, queue time, scenic drive edits, fixed times). */
  z.object({ type: z.literal("adjust_itinerary"), operation: TripOperationSchema }),
  z.object({ type: z.literal("update_preferences"), context: TripContextSchema }),
  z.object({ type: z.literal("undo") }),
]);
export type GregAction = z.infer<typeof GregActionSchema>;

export const GregOptionSchema = z.object({ label: z.string().max(60), reply: z.string().max(200) });
export type GregOption = z.infer<typeof GregOptionSchema>;

export const GregTurnSchema = z.object({
  /** One or two short sentences. */
  say: z.string().max(400),
  /** Optional supporting lines (what changed, what's unconfirmed). */
  details: z.array(z.string().max(300)).max(6),
  actions: z.array(GregActionSchema).max(20),
  /** A follow-up question, only when the request can't be completed without the user's preference. */
  ask: z.object({ question: z.string().max(200), options: z.array(GregOptionSchema).min(1).max(5) }).optional(),
  pending: GregPendingSchema.optional(),
  /** The stop the next "that" refers to. */
  focusStopId: id.optional(),
  /** Live places introduced by the actions (registered in memory only). */
  places: z.array(PlaceSchema).max(20).optional(),
  /** The request could not be done; nothing changed. */
  failed: z.boolean().optional(),
});
export type GregTurn = z.infer<typeof GregTurnSchema>;

/** The real operation Greg is about to run for this utterance, for the processing label. */
export function gregProgressLabel(utterance: string, hasTrip: boolean): string {
  const t = utterance.toLowerCase();
  if (!hasTrip || /\b(new trip|plan (a|another|my)|start over|take (me|my|us)\b.*\b(then|and)\b)/.test(t)) return "Planning your trip…";
  if (/\b(replace|instead|different|another|closer|too far|that far|swap|somewhere)\b/.test(t)) return "Finding suitable alternatives…";
  if (/\b(dog|kids?|children|parents|wheelchair|budget|vegetarian)\b/.test(t) && !/\b(add|remove|skip|move)\b/.test(t)) return "Checking your preferences…";
  return "Updating your trip…";
}
