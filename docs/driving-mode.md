# Driving-mode route rail

When Start Route begins navigation, the left Trip Plan is replaced by a route rail (`src/components/navigation/NavRail.tsx`). The planning UI is unchanged.

## Collapsed (the default every time navigation starts)

- Icons only: no names, avatar, times, distances, stop count, reasons or Cancel button. No container background.
- It shows only **the place the car last left** and **the stops still ahead**. Completed stops leave this view; the trip data is kept.
- **The active segment** is a blue arrow from the departure point to the next destination.
  - The departure point has a thin blue outline.
  - The next destination is a light disc.
  - Later stops are neutral, joined by thin lines.
  - Nothing glows.
- The icons are the existing category icons (home, beach, restaurant, coffee, shopping, museum, scenic…), taken from each stop's place.
- Tap the rail or the chevron to expand it. It never expands by itself.

## Expanded (on request)

- Lists the whole route with names.
- Completed stops are muted, and the current segment is in blue.
- Has an **End route** button. End stays available in the Demo controls too.

## State

The rail is driven by store state, not CSS:

- It draws from `confirmed.trip` (the trip being driven) and `nav.legIndex` / `nav.arrived`.
- While driving leg *i*, point *i* is the departure. After arriving at the end of leg *i*, point *i + 1* is. See `navProgress`.
- So it updates at once on Next stop, on arrival, on Continue, when a stop is replaced while driving, and on End.

## Turn card

The maneuver card is solid navigation blue (`--hmi-accent-pressed`) with white type: about 6:1 contrast. It keeps the arrow, distance, road and instruction.

It sits to the right of the collapsed rail, and moves right when the rail is expanded. It never overlaps the rail.

## Tests

- `src/tests/nav-rail.test.ts`
- `scripts/validate-driving.mjs` (26 checks, including 1920×1080, 1440×900, 1366×768 and 1280×720). Screenshots are in `docs/validation-screens/driving/`.
