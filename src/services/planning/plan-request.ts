import { DEMO_TRIP_DATE, contextFor, hasPlanningSignal } from "./demo-planner";
import { getPlanner } from "./provider";
import { classifyIntent, generateScenicDrive } from "./scenic-planner";
import { destinationOutsideArea, outsideAreaMessage } from "./service-area";
import { TripProposalSchema } from "@/lib/validation/schemas";
import type { TripContext } from "@/types/constraints";
import type { TripProposal } from "@/types/planning";

export const GENERATE_SUGGESTIONS = [
  "A coastal afternoon with Italian food and a sunset, about four hours",
  "Coffee, a museum and shopping this morning",
  "Beaches and scenic views, not too much driving",
];

export type PlanOutcome =
  | { ok: true; proposal: TripProposal; provider: { id: string; label: string } }
  | { ok: false; error: string; suggestions: string[]; outsideArea?: string; provider: { id: string; label: string } };

/**
 * A request for a new itinerary, as text: the one path used by the planning API and by Greg.
 * Never falls back to a preset: a request the planner can't read is answered with an error.
 */
export async function planFromText(input: string, prev?: TripContext, placeIds?: string[]): Promise<PlanOutcome> {
  const planner = getPlanner();
  const provider = { id: planner.id, label: planner.label };
  const elsewhere = destinationOutsideArea(input);
  if (elsewhere) return { ok: false, provider, error: outsideAreaMessage(elsewhere), suggestions: GENERATE_SUGGESTIONS, outsideArea: elsewhere };
  const prefs = await planner.parsePreferences(input);
  const { context } = contextFor(prefs, prev);
  // Scenic drives come from curated road corridors + the routing service, whichever planner is active.
  if (classifyIntent(input) === "scenic") {
    return { ok: true, provider, proposal: TripProposalSchema.parse(generateScenicDrive(input, prefs, { date: DEMO_TRIP_DATE, context })) as TripProposal };
  }
  if (planner.id === "demo" && !hasPlanningSignal(prefs, context, placeIds)) {
    return {
      ok: false,
      provider,
      error: "The offline preview couldn't find anything to plan around in that request. Mention places or activities such as the coast, food, coffee, sunset, shopping or museums.",
      suggestions: GENERATE_SUGGESTIONS,
    };
  }
  const generated = await planner.generateTrip(prefs, prev, placeIds);
  // Providers that don't build trip memory themselves still get the parsed context.
  return { ok: true, provider, proposal: TripProposalSchema.parse({ ...generated, context: generated.context ?? context }) as TripProposal };
}
