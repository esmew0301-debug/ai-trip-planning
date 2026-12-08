# Planning intelligence

How the demo planner turns a request into a feasible, budget-aware itinerary, and where each rule lives.
Everything here runs in Demo Mode (rule-based, no LLM). Prices, booking states and waits are **demo
fixtures or estimates, never live data**, and every value carries its source and confidence.

## Modules

| Module | File | Responsibility |
|---|---|---|
| PreferenceManager | `src/services/planning/intelligence/preferences.ts` | Text → `TripContext` (group size, per-person / total / individual budgets, budget signal, first visit, meals, required airport stops, assumptions, open questions). Merges follow-ups into existing memory. |
| TripMemoryStore | `src/store/trip-store.ts` (`tripContext`) | One copy of active-trip memory next to the trip. Sent with every revision, updated on save (accepted / removed places), cleared by *New trip* or *Clear all*. Saved only with the resumable trip. Nothing carries over to a new trip. |
| BudgetEstimator | `.../intelligence/budget.ts` | Per-traveler spend. Personal costs × participants, shared costs (parking, vehicle fees) charged **once** and split equally between that stop's participants. Unknown prices are counted, not guessed. |
| ReservationInfoProvider / PlaceFeasibilityService | `src/data/practical-info.ts` | `PracticalInfo` per place: ticket required, reservation state (`NOT_REQUIRED / RECOMMENDED / REQUIRED / UNKNOWN`), official site (link only), availability (always *unknown*: no ticketing integration), cost lines, wait scenarios. |
| WaitTimeEstimator | `.../intelligence/feasibility.ts` (`waitScenarios`) | Low / expected / high **planning scenarios**. A user-entered queue overrides them (`SET_QUEUE`, labelled "your estimate"). |
| TripConstraintValidator | `.../intelligence/feasibility.ts` (`validateTrip`) | Per stop: late for a fixed time, closed when the visit starts, near closing, high-delay risk, booking, budget per traveler, unknown prices, whole-day window. Rolls up to Feasible / Feasible with warnings / Not feasible / Unknown. |
| ItineraryOptimizer | `src/services/planning/demo-planner.ts` (`generateTrip`, `bestOrder`) | Selection, fill-to-time, meals, budget swaps, ordering with pins and meal windows. |
| GroupTripManager + VotingService | `.../intelligence/group.ts` | Travelers, budgets, suggestions, approve / not interested / not voted, threshold (default simple majority, e.g. 2 of 3), approved list → planner. |
| Plan check (UI glue) | `src/features/trip-editing/plan-check.ts` | Feasibility + cost for the trip on screen. Times come only from the real route; without one, time checks say "unknown". |

## Generation (`generateTrip`)

1. **Memory**: `contextFor` parses the request into `TripContext` (merged with any context passed in, e.g. from group planning).
2. **Required stop** (hard constraint): the first fixed-time obligation (e.g. airport pickup) is pinned first and locked. Departure = time − 10 min buffer − estimated drive. Sightseeing is planned **after** it. "Flight lands at 2 PM" plans the curb pickup at 2:30 (stated assumption). No flight status is ever used. A missing time becomes an open question.
3. **Must-haves**: group-approved places and places the user named are never trimmed automatically.
4. **One stop per stated interest**, scored by rating, distance and (when budget-constrained) cost.
5. **Meals**: explicit requests, plus lunch / dinner when a long (6 h+) constrained day spans them. "Skip lunch" opts out. An "Italian dinner" pick is scheduled in the dinner window. Low budget favours cheap places.
6. **Fill the time**: with any budget, group, first-visit or required-stop signal, the planner keeps adding stops until about 90 % of the window is used (max 6 stops besides the required one). A low budget changes **what** is picked (free first), not how much you see. First visits favour the iconic list (Balboa Park, La Jolla Cove, Children's Pool, Sunset Cliffs, Coronado, Old Town, Seaport Village, USS Midway, Cabrillo, Zoo) with a variety penalty so the day doesn't repeat itself. Places that would be closing on arrival are skipped. Without such signals the original behaviour is kept (one stop per interest).
7. **Fit**: shorten visits down to 60 %, then drop the lowest-priority optional stops.
8. **Budget**: while the lowest per-person budget is exceeded, the priciest optional stop is swapped for a cheaper one of the same kind. If the places the user or group *chose* already exceed it, they are kept and the plan check flags who is over. The rest of the day is not gutted to compensate.
9. **Order**: brute-force over at most 7 free stops. The required stop is pinned first and the sunset stop last. Penalties apply for arriving late at a fixed time, visiting while closed, and meals outside their window.
10. **Explain**: every step, assumption and open question is in "How this plan was made".

## Revisions (`reviseTrip`)

- **Memory-only statements** ("We're 4 people now", "Person A has $40", "skip lunch") return `kind: "context"`: memory is updated and the stops stay unchanged.
- **Locked stops**: move / replace / remove of a locked stop is refused unless the user names it ("the airport pickup"). The planner then proposes `SET_LOCK false` first and says so. *Reduce driving* keeps locked stops pinned, and inserts never go ahead of a leading locked stop.
- **"Add another stop"** with no kind uses remembered interests and budget ("Matches what you told me: coast & beaches · low budget").
- **"Find something cheaper (instead of X)"** swaps the named or priciest unlocked stop for a cheaper one.
- A newly mentioned airport pickup is inserted as a locked stop at the position that reaches it on time.
- Places the user removed (`avoid`) are not suggested again in this trip.
- AI changes are always proposals: nothing changes until *Save Changes*.

## UI (compact by default)

- **Collapsed stop card**: name, arrival · duration, price per person (when not free) with hours, and one warning (the most severe issue). Required stops show "🔒 Airport pickup 2:00 PM".
- **Expanded stop card**: reason, *drive · wait (estimate) · visit* split. When editing: Lock / Unlock. Replace and Remove are disabled while locked.
- **Place details (expanded)**: Price (lines, per person vs per vehicle shared, confidence + source), Booking (state, "availability not checked", *Official site* link; no booking button), Wait (scenarios labelled "not a live measurement", plus your own estimate input), Required (time, buffer, lock state, assumptions).
- **Trip panel**: "Estimated spend: $X/person" (a range "varies by traveler" when spend differs), plus a status line. Tapping it opens the issues with actions (Replace, Move, Adjust time, Edit stops, Cheaper option, Official site, Keep anyway), per-traveler budgets, cost categories and the data note.
- **Menu**: *What the AI remembers* (forget items, clear all) and *Group planning* (parked / planning modes only; local simulation).

## Truthfulness rules

- Demo fixtures say "Demo data". Google places get only a price-level estimate and their website; everything else is "unknown".
- Reservation availability is never claimed, and there is no in-app booking.
- Queue times are planning scenarios, never "live".
- Budget words ("low budget") are signals, not dollar amounts. Bare amounts are read per person, with the assumption stated; "total" is split across the group.

## Tests

`src/tests/intelligence.test.ts` covers the ten required scenarios plus a regression for approved places that exceed a budget. Run with `npx vitest run`.
