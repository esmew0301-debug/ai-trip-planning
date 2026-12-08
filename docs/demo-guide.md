# Demo guide

## A 3-minute walkthrough

1. **Start empty.** The first screen has a San Diego map with no stops, no route and no Home marker.
   The left glass panel holds the preference prompt and example prompts. Type a request (the field's light traces its border) and choose **Generate Trip**.
   With Google keys, anything can be asked for ("Sunset Cliffs Natural Park, La Jolla Cove and Balboa Park", "ramen, a used bookstore and a sunset spot"): each phrase is searched on Google Maps.
   To show the itinerary from the design screenshots instead, use **Demo Mode → Load design example trip** (in live mode its four places are looked up on Google).
   A trip from a previous session is offered as **Resume** and is never restored silently.
2. **Open the plan.** Tap the avatar or the time on the rail. Select a card and the map pin highlights. Tap a pin and the card selects.
   A selected card shows *why* the stop was chosen, plus parking and Details. In live mode the card's photo opens the detail panel with Google's photos (author credited), rating, today's hours, summary and a *View on Google Maps* link; **Parking nearby** shows car parks listed on Google Maps.
3. **Ask the AI.** Tap the blue orb, open *Change this trip* and type `Move Sunset Cliffs to the last stop`.
   The orb shows processing, then a **"Done! Is This What You Want?"** card lists the exact changes and the driving-time delta.
   Nothing is applied until you press **Save Changes**. Cancel, Edit manually and Ask again are also available.
4. **Edit by hand.** Choose **Edit Trip**. You can:
   - Drag a card by its handle (or use ↑/↓)
   - Change a visit length with ±15
   - Use **Replace** or **Remove**
   - Use **+ Add stop here**. The picker previews the detour in orange on the map before you commit.
   **Save Changes** commits and **Cancel** discards. **Undo** (or ⌘/Ctrl+Z) restores the previous itinerary.
5. **Plan again.** Use **☰ → New trip** to return to the empty planning screen (Undo brings the trip back), or open the orb's *Plan a trip* tab.
6. **Go.** **Go** opens the route confirmation: **Confirm Route**, **Continue Editing** or **Request Changes**.
   Confirming starts the simulated drive. It has a purple turn card from the real route steps, an ETA card, Start/Pause, Next stop and End.
   When you arrive you can continue, or demo a closure with **Simulate closure of next stop**.
   The assistant then offers an open alternative and asks before switching.

The **Demo Mode** badge in the status bar has a routing-outage switch. Use it to show how failures are handled:
the itinerary stays and you get a Retry button. The badge also has a full-screen toggle, **Load design example trip**, and **Reset demo**, which returns to the empty screen.

## Live mode vs offline preview

| | Live (Google keys) | Offline preview |
| --- | --- | --- |
| Places | Any place Google Maps finds in San Diego County, by Place ID | 28-place demo catalogue |
| Photos | Google Place Photos with author credit; "No photos on Google Maps" when none | Bencotto's supplied photos; otherwise "No photo · offline preview" |
| Rating / hours | Google's, when returned; otherwise "No Google rating" / "Hours unavailable" | Demo values, labelled demo |
| Route | Google Routes API, typical traffic; starts at the first stop | OSRM / fixtures; round trip from the demo origin |
| Map | Google Maps | OpenStreetMap (CARTO), labelled *not Google Maps* |

## What the Demo planner understands

**Interests**
- coast/beach/ocean
- scenic/views/hike
- sunset/golden hour
- Italian/pasta/pizza
- food/lunch/dinner/seafood
- coffee/café
- shopping/market
- park/garden
- museum/history/art

**Constraints**
- Durations: "three hours", "4 hours", "half day", "full day", "this morning"
- "not too much driving" / "avoid unnecessary driving"
- An exact stop count ("3 stops")

**Named places**
- Any of the 27 San Diego destinations by name or alias (e.g. "Sunset Cliffs", "Balboa Park", "the Midway").

**Revisions** (on the *Change this trip* tab)

| Pattern | Example |
| --- | --- |
| Move | `Move Sunset Cliffs to the last stop` · `Move Seaport Village before Sunset Cliffs` · `End the day at La Jolla Cove` |
| Replace | `Replace Bencotto with another Italian restaurant` · `Replace the third one with a highly rated Italian restaurant nearby for dinner` |
| Remove | `Remove Seaport Village` · `Skip the second stop` |
| Add | `Add another beach` · `Add a coffee stop after La Jolla Cove` |
| Duration | `Spend more time at La Jolla Cove` · `Stay 90 minutes at La Jolla Cove` |
| Optimise | `Reduce driving time` (keeps the sunset stop at sunset) · `Shorten the trip` |

Stops can be referred to in several ways:
- By name.
- By ordinal. "The third one" counts the rows in the plan from Home, as in the reference flow where it replaced Lofty Coffee.
  "The third stop" and "stop 3" count stops.
- By category ("the restaurant").

The proposal card always names the exact stop before anything changes.
Requests the planner can't express as a safe edit get a short explanation and suggestions instead of a guess.
Your text is never discarded.

## Known limits (by design)

- No live LLM, voice input, real ordering, reservations, live ratings/hours, traffic, or media streaming.
- Places are limited to the curated San Diego set in `src/data/san-diego-places.ts`.
- Sunset is approximated as 7:54 PM for the July 29 demo date.
- Live routing uses the public OSRM demo server. When it's unavailable, precomputed road-following fixtures are used and marked *offline route*.
  A straight line is never drawn as a route.
