# Validation report

**Run date:** 2026-12-02.

**Environment**
- macOS 13, Node 24.
- Google Chrome (system install, driven by Playwright 1.65), viewport 1632 × 940.
- Production build (`NEXT_PUBLIC_E2E=1 npm run build && npm start`).

Raw results are in `docs/validation-screens/results.json`, next to the screenshots.

## Static checks

| Check | Result |
| --- | --- |
| `npm run typecheck` | Pass, 0 errors |
| `npm run lint` | Pass, 0 errors, 0 warnings |
| `npm test` (Vitest) | **37 / 37 pass**: planner, operations, schedule; live query extraction; Google response mapping, error classification, Routes maneuvers, one-way schedules |
| `npm run build` | Pass. `/` first-load JS **211 kB**. Google Maps JS and MapLibre each load in a separate chunk after first paint |
| Client bundle scan | No server key name, `X-Goog-Api-Key` or Places endpoint in `.next/static` |

## Google Places / Photos / Routes (`npm run test:places`)

**Status: BLOCKED by configuration.** No `.env.local` exists on this machine, so no Google key is set.
The test stops at its first step and reports, for Places API (New) and Routes API: `missing_server_key` — “Add GOOGLE_MAPS_SERVER_KEY to .env.local and restart the server.”
The Maps JavaScript API row reports “NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY is not set”. No real Google photo has been loaded yet.

What *has* been verified without keys:
- **Against a local mock of the Places/Routes REST shapes** (`scripts/mock-google.mjs`, labelled *mock* in the UI and report): every app-side check passes for the three test places.
  These are: Place ID and name; photo names under `places/<id>/photos/`; author attribution; photo redirect without a key; Place Details for the same ID; card ↔ detail match; 3/3 detail photos and the card thumbnail loading in Chrome; 0 failed image responses; route from the Routes code path.
  Evidence: `docs/validation-screens/places-MOCK/` (the images are placards reading MOCK PHOTO, not Google content).
- **Maps JavaScript API with a deliberately invalid key:** Google answered `InvalidKeyMapError`; the app showed “Google rejected the browser key as invalid” with the fix and stayed usable.
  Drawing pins, routes and the car on a real Google map has **not** been verified: Google blanks the map without a valid key.

## Acceptance tests (`npm run test:e2e`): 18 / 18 pass, 0 console errors

| ID | Test | Result | Evidence |
| --- | --- | --- | --- |
| A | Initial load: shell, real map, 4 pins, 5 travel chips, road route ready | ✓ | `A-home.png` |
| B | Glass input shows the traveling light while typing (`data-state=typing`, light visible) | ✓ | `B-typing.png` |
| C | Two different prompts give two different trips; nonsense input explains and keeps the text | ✓ | `C-generated-1/2.png`, `C-unsupported.png` |
| D | Card → pin and pin → card selection stay in sync | ✓ | `D-selected.png` |
| E | Add stop: orange detour preview, then list, pins and route update | ✓ | `E-detour-preview.png`, `E-added.png` |
| F | Remove stop: list, pins and route update | ✓ | — |
| G | Replace the restaurant; all other stop ids unchanged | ✓ | `G-replaced.png` |
| H | Reorder by drag-and-drop and by Move up; route signature follows the order | ✓ | `H-dragging.png` |
| I | "Move Sunset Cliffs to the last stop" is previewed, not applied until Save; Cancel on a second proposal leaves the trip unchanged | ✓ | `I-prompt.png`, `I-proposal.png`, `I-approved.png` |
| J | Save commits; Cancel discards | ✓ | — |
| K | Undo restores the previous itinerary exactly | ✓ | — |
| L | Simulated routing outage keeps the itinerary, shows the error and Retry, and recovers | ✓ | `L-route-error.png` |
| M | Confirm Route enters simulated navigation | ✓ | `M-confirm.png` |
| N | Drive: car moves, Next stop → arrival → continue to the next leg; closure demo offers an alternative | ✓ | `N-driving.png`, `N-arrived.png`, `N-closure.png` |
| O | Detail card (compact/expanded) and parking states captured | ✓ | `O-*.png` |
| P | Typing with map and glass active: a few ms per keystroke, including automation overhead | ✓ | — |
| Q | Reload offers Resume, never auto-restores; New trip and Reset return to the empty state | ✓ | `Q-resume-offer.png` |
| R | No-key mode: status and search return `missing_server_key`; the no-photo state is labelled; no illustration tiles; the notice lists 3 blocked services | ✓ | `R-blockers.png`, `R-no-photo-state.png` |

## Additional checks

**Live vs offline routing.** Live OSRM returned the design route at 16 / 20 / 13 / 15 / 8 min per leg.
With `ROUTING_PROVIDER=fixtures`, the same request returned road-following fixture legs (48–118 points each, with turn steps).
Each was marked as a fixture.

**Scaling.** Checked at 1440 × 900, 1920 × 1080 and 1280 × 720. Proportions were uniform with no page overflow.

**Reduced motion.** With `prefers-reduced-motion: reduce`, there are **0** running animations: the orb, traveling light, pulses and camera easing are all off.

**Planner phrases.** Every phrase in the demo guide was run against the API and produced the documented kind of result.

**Fixes made during validation**
- Reset Demo with an unchanged itinerary left the map without a route. The map now re-requests a route whenever the cache entry is missing.
- The orb's breathing animation made its hit box move. The animation was moved to an inner layer.
- Text could be selected across the panel during drags. The screen now disables selection, except in fields.
- Chips could overlap other chips and pins. They're now placed by box-overlap tests against pins (including the enlarged selected pin), labels, the origin and other chips.
- The camera ignored the picker sheet and the decision toasts. Its padding now accounts for both.
- During navigation, the arrival card could overlap the closure alert, old editing toasts stayed on the driving screen, long road names were truncated, and the ETA read "0 ft · 1 min" on arrival. All four are fixed.
- MapLibre was in the first-load bundle through a static import. A type-only map handle removed it (481 → 204 kB).
- Ordinals: "the third one" now counts visible rows from Home, matching reference frames 7 → 8 → 5.

## Accessibility

- All controls are real `<button>`s with accessible names. Map pins are focusable buttons labelled with the stop name.
- Reordering works without a pointer: Move up/down buttons, plus dnd-kit's keyboard sensor (Space to lift, arrows to move).
- The assistant, decision cards, arrival card and order sheet use `role="dialog"`, and the closure prompt uses `role="alertdialog"`, all labelled.
  The picker and detail card are labelled regions.
- Status changes use live regions: toasts, route status, the assistant status line, rail time and the editing change count.
- Focus outlines are visible on all interactive elements. Colour is never the only signal (badges and text accompany orange/red states).

## Known gaps

- Live Google mode is implemented but unverified against real Google until keys are configured (see above).
- The orb is an approximation. In the offline preview only Bencotto has photos; other places show a labelled "No photo" state.
  The "AaSans" font is replaced by Inter + Montserrat.
- No interstate shields on the basemap.
- Charging (reference 16) and the ADAS camera view (reference 19) were not built.
- The public OSRM server is fair-use and for development only. Use your own endpoint, or `ROUTING_PROVIDER=fixtures`, for presentations without a network.
