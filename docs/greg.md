# Greg: the AI-first assistant

You don't build an itinerary by hand. You tell Greg what you want, and Greg changes the trip.

There is no Edit Trip, no add-stop row, no manual search or replace sheet, no delete button and no drag-and-drop. The operations behind them are still there. Only Greg calls them.

## Talking to Greg

- **"Hey, Greg"** is the orb in the top-right corner. Tapping it stands in for the wake word.
  - Greg opens at once, with a listening waveform.
  - The prototype has **no microphone and no wake-word detection**, and the overlay says so: "Simulated voice — type what you'd say".
- **The field is what you would say.** It is not a destination search.
- **Speech-to-text later:** a speech engine would pass its transcript to `submitAssistant({ text })`. Nothing else changes.

## What Greg does with a request

Greg changes the trip directly when the request has enough to go on.

- **Changes Greg makes:**
  - replace;
  - remove;
  - add;
  - reorder;
  - visit length;
  - departure time;
  - "go home after brunch" (a new final destination);
  - "I only have two hours left" (shorten the trip);
  - "skip the next stop" while driving;
  - a whole new trip.
- **Asking first:** Greg asks **one** question only when the choice depends on you. For example, "Replace Ocean Beach Pier." gets "What kind of beach would you like instead?".
  - The options come from places that actually qualify. "Dog-friendly" appears only if a beach with a known dog policy exists, "Shorter drive" only if a closer one exists, and so on.
  - Greg doesn't offer what it can't check. There is no crowd data, so "less crowded" is never offered. If you say it, Greg tells you it can't promise it.
  - **You choose** means Greg decides.
- **Context:**
  - A short answer completes the open question. "Dog-friendly" means the beach being replaced; it doesn't start a new trip.
  - "That's too far" means the stop just discussed. With no stop in context, it means the stop that adds the most driving.
  - Trip memory (a dog, parents, a budget) is applied to every later change without asking again.
- **Done:** Greg collapses so you can see the map and the plan. A short confirmation stays, with **Undo**.
  - It quotes a driving-time change only when it came from the two recalculated routes.

## Architecture

```
utterance (+ trip, trip memory, open question, stop in focus, done/next stop while driving)
   │  POST /api/greg                                     src/app/api/greg/route.ts
   ▼
interpret()  — offline demo interpreter                  src/services/greg/orchestrator.ts
   │  reuses the planner: planFromText, reviseTrip, suggestAlternatives, facilities, drive table
   ▼
GregTurn { say, details, ask?, pending?, actions[] }     src/services/greg/schema.ts (Zod)
   │  actions: create_itinerary · replace_destination · remove_destination · add_destination ·
   │           reorder_destination · set_duration · set_departure · update_preferences ·
   │           adjust_itinerary · undo
   ▼
executeGreg()  — the browser applies the actions         src/store/trip-store.ts
   applyOperations (validates stop ids, places, locks) → one trip state → route recalculated
   → sidebar, reasons, photos, markers, polyline, times, distance, navigation and rail all follow
```

- **Actions, not text.** The app never reads Greg's text to decide what to change. It executes validated actions only.
- **Checked twice.**
  - The server checks every stop the trip references.
  - The client re-validates each action against the current itinerary. Unknown stops, unknown places and locked stops are refused, and nothing changes.
- **Failure keeps the last valid trip.**
  - If the new route can't be calculated, the previous itinerary is restored and Greg says so.
  - If a request can't be done (outside San Diego, nothing that fits), nothing changes and Greg explains.
  - There is no preset fallback.
- **While driving:**
  - Greg opens compact, low on the right, clear of the turn card, the ETA and the rail.
  - Changes go to the confirmed trip. The car restarts the leg from the place it last left.
  - Stops already visited can't be changed.
  - Planning a new trip or Undo waits until the route ends.
- **Honest labels.** Greg's language understanding is the offline demo interpreter (rules over the request and the trip), not a language model. The UI says "Demo interpreter, no AI model connected".
  - A model-backed interpreter can replace `interpret()` behind the same contract.
  - Keys stay server-side.

## Reasons under each stop

When Greg replaces or adds a stop, its amber reason is rebuilt from facts the app holds:

- the dog policy, with its source or "reported, not confirmed";
- "known for its ocean views" from the catalogue;
- demo prices and ratings, labelled as demo;
- the measured drive time from the previous stop.

Nothing is invented. Unknown is said to be unknown.

## Tests

- **Unit tests:** `src/tests/greg.test.ts`. They cover scenarios A–I through the real API handler, plus "that's too far", "go home after brunch", reorder, the time budget, and "plan a new trip" with its follow-up.
- **Browser test:** `scripts/validate-greg.mjs`. It runs scenarios A–I through the real UI and checks that no manual editing controls remain. Screenshots are in `docs/validation-screens/greg/`.
