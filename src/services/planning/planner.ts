import type { TripContext } from "@/types/constraints";
import type { PlaceCandidate, TripPreferences, TripProposal, TripRevision } from "@/types/planning";
import type { Trip } from "@/types/trip";

/**
 * Provider-agnostic planner contract. The UI only talks to this interface (via the
 * /api/planning endpoint), so DemoTripPlanner and a future LLMTripPlanner are interchangeable.
 */
export interface TripPlanner {
  readonly id: string;
  readonly label: string;
  parsePreferences(input: string): Promise<TripPreferences>;
  /**
   * `context` = active-trip memory (group, budgets, required stops) from earlier turns;
   * `placeIds` = places the plan must be built from (e.g. a group's approved candidates).
   */
  generateTrip(preferences: TripPreferences, context?: TripContext, placeIds?: string[]): Promise<TripProposal>;
  reviseTrip(instruction: string, currentTrip: Trip, context?: TripContext): Promise<TripRevision>;
  suggestAlternatives(stopId: string, currentTrip: Trip, context?: TripContext): Promise<PlaceCandidate[]>;
}
