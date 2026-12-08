import "server-only";
import type { PlaceCandidate, TripPreferences, TripProposal, TripRevision } from "@/types/planning";
import type { TripPlanner } from "@/services/planning/planner";

/**
 * LLMTripPlanner — adapter boundary for a future language-model provider.
 *
 * NOT ACTIVE in this release. It exists so the integration point is explicit:
 *  - runs server-side only (API keys come from process.env, never NEXT_PUBLIC_*)
 *  - the model interprets intent and proposes TripOperation[] / interests
 *  - place ids, coordinates, hours and routes still come from data services, never from the model
 *  - every response is validated with the Zod schemas in src/lib/validation/schemas.ts
 *
 * See docs/ai-integration.md for the step-by-step wiring plan.
 */
export class LLMTripPlanner implements TripPlanner {
  readonly id = "llm";
  readonly label = "Language model planner";

  constructor(private readonly apiKey: string | undefined) {}

  private notConfigured(): never {
    throw new Error(
      this.apiKey
        ? "LLMTripPlanner is a stub in this release — see docs/ai-integration.md."
        : "LLM provider selected but LLM_API_KEY is not set.",
    );
  }

  async parsePreferences(): Promise<TripPreferences> {
    return this.notConfigured();
  }
  async generateTrip(): Promise<TripProposal> {
    return this.notConfigured();
  }
  async reviseTrip(): Promise<TripRevision> {
    return this.notConfigured();
  }
  async suggestAlternatives(): Promise<PlaceCandidate[]> {
    return this.notConfigured();
  }
}
