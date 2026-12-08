# Connecting a real language model

**Status:** not connected. The app runs on `DemoTripPlanner`, a deterministic rule-based planner, and labels itself *Demo Mode* everywhere AI output appears.
`LLMTripPlanner` (`src/services/llm/llm-planner.ts`) is a stub that throws *not configured*. It exists to make the integration boundary explicit.

## The contract

```ts
interface TripPlanner {
  parsePreferences(input: string): Promise<TripPreferences>;
  generateTrip(preferences: TripPreferences): Promise<TripProposal>;
  reviseTrip(instruction: string, currentTrip: Trip): Promise<TripRevision>;
  suggestAlternatives(stopId: string, currentTrip: Trip): Promise<PlaceCandidate[]>;
}
```

The browser never talks to a model. It calls `POST /api/planning`, and the server picks the planner with `getPlanner()` based on `PLANNER_PROVIDER`.
Both requests and responses are validated with the Zod schemas in `src/lib/validation/schemas.ts`.

## Rules for an LLM provider

1. **Server-side only.** Read `LLM_API_KEY` from `process.env` inside `src/services/llm`, which imports `server-only`.
   Never prefix it with `NEXT_PUBLIC_`, never return it in a response, and never log it.
2. **The model proposes intent, not facts.** Ask it for structured output only:
   - for revisions, `TripOperation[]` plus a one-line summary
   - for generation, interests and constraints
   Place ids must come from the place service. Coordinates, hours and prices come from data, and routes and times come from the routing service.
   Reject any operation whose `placeId` or `stopId` doesn't exist. `applyOperation` already throws on these.
3. **Validate, then apply via the same path.** Parse the model's JSON with `TripRevisionSchema`. If parsing fails, return `{ kind: "unsupported" }` with suggestions; never show a partially parsed plan.
   Valid operations become an AI draft and go through the same approval card as Demo Mode.
4. **Keep the approval step.** Nothing an LLM returns changes the committed trip without **Save Changes**.
5. **Be honest in the UI.** Change the provider label (`label`) so the badge reads accurately.
   Keep the *demo data* notes until ratings and hours come from a live source.

## Suggested wiring

```ts
// src/services/llm/llm-planner.ts (sketch)
async reviseTrip(instruction, trip) {
  const tools = [/* search_places(query, category, near) -> PlaceCandidate[] from our data */];
  const raw = await callModel({
    system: SYSTEM_PROMPT,          // vocabulary of operations, "never invent places/hours"
    input: { instruction, trip: summarise(trip) },
    tools,
    responseFormat: TripRevisionJsonSchema,
    timeoutMs: 12_000,
  });
  const parsed = TripRevisionSchema.safeParse(raw);
  if (!parsed.success) return { kind: "unsupported", message: "I couldn't turn that into a safe change.", suggestions: [...] };
  return parsed.data;
}
```

**Operational notes**
- Add a request timeout and an AbortSignal. The store already shows a processing state and keeps the user's text on failure.
- Rate-limit `/api/planning` per client before exposing it publicly.
- Log prompts and outputs without PII. The demo origin is a public landmark by design.
- Keep `DemoTripPlanner` as the fallback when the provider errors, and say so in the UI.

## Testing an LLM provider

Run the existing planner tests against the new provider through the `TripPlanner` interface, and run `npm run test:e2e`.
Test I (the AI revision with approval) and test C (unsupported input keeps the text) must still pass.
