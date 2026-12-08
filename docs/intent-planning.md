# Intent-first planning

The planner builds exactly the trip the user asked for. Code: `src/services/planning/demo-planner.ts` (`generateTrip`, `planSequence`, `constrainPool`, `stopReason`) and `src/services/planning/intelligence/sequence.ts` (`activitySlots`).

## Decision order

1. **Every requested activity.** The request is first read as a list of activities: beach, brunch, breakfast, lunch, dinner, coffee, museum, park, shopping, viewpoint/scenic, sunset, airport pickup, or a named place.
   - Each activity becomes exactly one stop. "A beach" or "beaches" gives one beach.
   - Nothing else is added. A request that names its activities is never padded with unrelated sights.
2. **Constraints and order.**
   - "first … then", "before" and "followed by" keep the order the user said them in.
   - "X after Y" puts Y first.
   - Who is coming is applied to every stop:
     - **Dog.** Places with a known dog conflict are ruled out, and places with a known dog policy beat unconfirmed ones.
     - **Parents, seniors, limited walking or wheelchair.** Places with confirmed steep or uneven walking are ruled out.
     - **Children.** The same rule applies.
   - "Within a 10-minute drive" limits every stop to that drive time from home. If nothing qualifies, the closest place is used and the plan says so.
3. **Most relevant place.** Brunch means a restaurant that serves brunch, never a coffee shop. A museum means a museum (the zoo is not one). A cuisine ("seafood dinner") is matched first.
4. **Least driving.** Whole routes (Home → stops → Home) are compared using measured road times from `src/data/drive-matrix.json`. The order the user asked for is kept.
5. **A reason per stop.** It is shown in amber under each stop's schedule line in the Trip Plan.
   - It says why this place fits this request: the dog policy and its source, easy paths for parents, the drive limit, or the hop from the previous stop.
   - A fact that is only reported, estimated or demo data is labelled that way. Generic praise ("popular", "highly rated") is never used.

An open request ("plan my whole day", "explore", "show me around", "first visit") still gets a fuller day.

**Known limit:** a fixed-time airport pickup without a step-by-step order also keeps the day planner. It schedules the hours around the pickup (sunset last, dinner at dinner time).

There is no preset fallback. If planning fails, the user sees the error. Requests outside San Diego are declined plainly.

## Dog policies and their sources (checked 2026-12-08)

| Place | Policy | Confidence | Source |
|---|---|---|---|
| Ocean Beach Dog Beach | Off-leash at all hours | verified | [City of San Diego: approved leash-free locations](https://www.sandiego.gov/park-and-recreation/parks/dogs/leashfree) |
| OB Pier beach, Pacific Beach, La Jolla Shores, La Jolla Cove | Not allowed 9 AM–6 PM (Apr–Oct) or 9 AM–4 PM (Nov–Mar); leashed outside those hours | verified | [City of San Diego: animal rules](https://www.sandiego.gov/park-and-recreation/parks/rules/rulesanimals) (Municipal Code §63.20.12) |
| OB Surf Lodge | Dogs on the patio | reported | San Diego Reader, Sandiego Lineup, [BringFido](https://www.bringfido.com/restaurant/breakfast/city/san_diego_ca_us/) — not confirmed by the restaurant |
| Breakfast Republic Ocean Beach | Dogs on the back patio | reported | [Fodor's](https://www.fodors.com/world/north-america/usa/california/san-diego/restaurants/reviews/breakfast-republic-s921280), BringFido reviews — not confirmed by the restaurant |
| Coronado Beach | Only at Dog Beach (north end) | reported | Dog-travel guides; check with the City of Coronado |

Other dog facts in `src/data/facilities.ts` are demo fixtures and are labelled "demo data".

Places without any dog fact show "Dog policy not confirmed". Unknown is never turned into a yes or a no.

## Tests

- Unit tests: `src/tests/intent-planning.test.ts`, covering the six acceptance requests plus "after" ordering, an open request, and dog-banned beaches.
- Browser test: `scripts/validate-intent.mjs`. Each request goes through the real UI. It checks the stop count and order, the reasons and their colour, the map markers, the Home → … → Home route, the summary, the details source, and navigation.
  - Screenshots are in `docs/validation-screens/intent/`.
