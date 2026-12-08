# Parking, Scenic Drive, 3D map, minimal UX, traveler needs

What each feature does, where its data comes from, and what is still Demo-only.

## 1. Parking

| Part | Status | Source |
|---|---|---|
| Parking locations near catalogue destinations | Real | OpenStreetMap via Overpass, stored in `src/data/parking-fixtures.json` (attribution in the panel) |
| Walking distance and time, lot to destination | Real | FOSSGIS OSRM foot routing, measured once and stored. Google results without a route are marked "(est.)" |
| Available spaces | **Demo only** | `DemoAvailability` in `src/data/parking.ts`: a deterministic hash, labelled "Demo data" everywhere it appears. The Demo menu has a "Simulated parking space counts" switch; turned off, the panel shows "Availability unknown" |
| Live / recently reported counts | Interface only | `ParkingProvider` has `live`/`reported` states and a "Best Available" label. No live provider is connected |
| Recommendation (★ #D9B75F) | Functional | Drops full lots → prefers lots with spaces → shortest walk → walking time → optional price → near-tie (≤25 m or 10%) goes to more spaces |
| Drive to lot, then walk | Functional | `routePlaceIds` routes to the lot. The schedule adds the walk to arrival and departure. The map draws the walk as a dotted line using real foot-route geometry |

The marker camera fits the destination and the chosen lot into the area beside the panels (420 ms, or 0 ms with reduced motion). Other markers are dimmed. Closing the panel returns to the route overview.

## 2. Scenic Drive

- **Intent:** `classifyIntent` sorts requests into scenic, parking or plan, for example "90 minute coastal drive" or "where can I park".
- **Corridors:** curated public roads (`src/data/scenic.ts`). Coastal and city drives are fully curated. Sunset drives reuse the coastal corridors and add sunset timing. Night and landmark drives share the same code but use the city set, and the plan says so.
- **Durations:** every on-screen time comes from the router (OSRM). Candidate lengths were measured once with `scripts/measure-scenic.mjs` (`src/data/scenic-measured.json`), so the planner picks the right size: "90 min coastal" gives an 89 min route.
- **Avoid highways:** public OSRM does not support `exclude=motorway`. These requests go to Valhalla (`valhalla1.openstreetmap.de`, `use_highways: 0`). If Valhalla fails, the error is shown; the app does not quietly fall back to a route that uses highways.
- **Sunset:** computed with the NOAA solar algorithm for the trip date (`src/lib/sun.ts`), for example 7:50 PM on July 29 and 4:43 PM on December 3. This is not a weather forecast.
- **Edits:**
  - shorter or longer;
  - more ocean;
  - avoid or allow highways;
  - coffee halfway: one café stop of 20 min;
  - sunset viewpoint;
  - finish near the hotel: the app asks which hotel and does not guess.

## 3. 3D map

- **Buildings:** MapLibre `fill-extrusion` with heights taken only from the vector tiles' `height` and `min_height`. The filter is `["has","height"]`, so buildings without a height stay flat; no heights are invented.
- **Camera modes:**
  - planning: 2D overview;
  - explore: 3D, tilt 55°, rotation and tilt by hand, Re-center;
  - navigation: following camera at 55° and zoom 16.
- **Toggle:** the 2D/3D button sits beside the zoom controls. It is shown only with MapLibre. The Google engine reports `supports3d = false` and stays 2D.
- **Speed:** navigation in headless Chrome runs at 56–61 fps with 3D on. Route lines are throttled to 100 ms, and the camera only moves when the car moves.

### Google Photorealistic 3D Tiles (evaluated, not built)

Google tiles must not be drawn inside MapLibre, so they would need a separate full-screen mode with its own renderer (CesiumJS, deck.gl `Tile3DLayer`, or the Maps JavaScript `gmp-map-3d` element).

- **Keys:** needs the Map Tiles API enabled on a key restricted to this site's domain. The key is visible in the browser by design, so domain restriction is the safeguard. The server key in `.env.local` must not be used for it.
- **Cost:** billed per root-tileset request (one per session), plus renderer traffic. Check Google's current Map Tiles pricing page before turning it on; the free monthly allowance will not cover a public demo with real traffic.
- **Attribution:** the Google logo and the copyright strings that come with the loaded tiles must be shown at all times. Tiles may not be cached or stored offline beyond what the terms allow.
- **Coverage:** central San Diego, the coast and Coronado have photogrammetry. Outlying areas fall back to lower-quality meshes.
- **Speed:** tens of MB per session and a heavy GPU load. Suitable for an "Explore" showcase while parked, not for the driving view.
- **Recommendation:** keep the MapLibre extrusions as the default. If wanted, add Photorealistic 3D as an opt-in "Explore in 3D" screen while parked.

### Terrain

Terrain is not turned on. MapLibre needs a `raster-dem` source, for example MapTiler terrain (needs a key) or AWS Terrain Tiles in Terrarium encoding (open data). It would add relief around Point Loma and Mount Soledad, but costs extra tile traffic and GPU time.

## 4. Minimal UX

- **One question:** "Where would you like to go?" with a single input and the button Plan Trip (Go in the orb).
- **Automatic choice:** the planner decides whether the text is a new plan or an edit.
- **Changes applied at once:** reversible changes (move, replace, add, scenic edits, parking) are applied straight away, with a toast and Undo.
- **Changes that ask first:**
  - removing a stop;
  - locks;
  - several moves at once;
  - anything that touches required stops or reservations.
- **Start Route:** skips the confirmation step when the plan check finds no problems.
- **Never done:** the app never books, pays, or changes reservations.

## 5. Traveler needs

- **Recognized from text:** seniors, limited walking, wheelchair, children, toddler, stroller, service animal and dog (and "no dog"). Kept in trip memory.
- **Facility facts:** on catalogue places these are **demo data** or **estimated**, and are labelled that way. Anything not known is shown as "Not confirmed".
- **Good to Know:** shows 2–3 facts that matter to this group, plus a "Confirm with the venue" link where one exists. Service animals get the ADA note.
- **Card warnings:** a collapsed card shows a warning only for a *confirmed* conflict.
- **Replacing a stop:** the replacement still has to meet the remembered needs, for example the dog.

### Google fields and cost tier

`allowsDogs`, `goodForChildren`, `menuForChildren`, `restroom` and `accessibilityOptions` are requested only in Place Details (`DETAILS_FIELDS`), not in search. `allowsDogs`, `goodForChildren`, `menuForChildren` and `restroom` belong to the Atmosphere group of Place Details Enterprise. A field mask that includes any of them bills the whole request at the higher Atmosphere tier. To save cost, remove them from `DETAILS_FIELDS`; the app then shows "Not confirmed" for those facts.

## Tests

- `npx vitest run`: 100 tests, including `src/tests/parking-scenic-travelers.test.ts`.
- `node scripts/validate-features.mjs`: 41 browser checks. Screenshots are in `docs/validation-screens/{ux-after,parking,scenic,3d,travelers}`.
- `BASE_URL=http://localhost:3457 node scripts/e2e.mjs`: 18 browser tests, updated for the new UI.
- The browser scripts need a build with `NEXT_PUBLIC_E2E=1`.

## 6. Refinement: homepage, AI input, step-by-step requests, sidebar, Replace

- **Homepage:** a fresh start shows only the map, the AI orb and the vehicle controls. There is no left panel, prompt list or itinerary. A saved trip is offered only as a small "Resume last trip" link inside the orb's panel.
- **Orb:** a mid-blue sphere with a thin rim highlight and a dark contact edge, so it stays visible on both dark and bright map areas. There is no large glow.
- **AI input:**
  - One title ("Where would you like to go?"), one field ("Tell me your plan...") and one button: Plan Trip, or Update Trip when a trip exists.
  - Typing a complete itinerary again (three or more activities, or "start from home…") always plans a new trip. It is never read as an edit of the current one; that bug turned the user's request into "add a coffee stop" on a scenic drive.
- **Step-by-step requests** (`src/services/planning/intelligence/sequence.ts`):
  - The request is broken into activities before any place is searched: airport pickup, coffee, breakfast, lunch, dinner, beach, museum, park, shopping, viewpoint, sunset, named places.
  - A cuisine attaches to the meal it was said with ("seafood for dinner").
  - The user's order is kept when they use order words ("then", "first") or list four or more activities.
  - Each step gets one real place, close to the previous stop ("less driving" chooses nearby places; it never reorders the day).
  - A low budget changes which places are picked, never whether meals happen.
  - The plan explanation confirms that every requested step is present, or names what could not be found.
- **Scenic Drive** is used only when the drive itself is the point. Two or more explicit activities, or an airport pickup, make it a destination trip. "Less driving" is not a drive request.
- **Questions always have an answer field:**
  - The open question appears in the trip panel with its own input.
  - "2 PM" sets the pickup time and re-times the day around it (departure time, and the visit before dinner). This happens without re-planning.
  - A pickup with no time stays in the plan, marked "time needed".
- **Sidebar states:**
  - Hidden (no trip).
  - Expanded: header with collapse control, a one-line summary ("5 stops · 4hour 33min · 31 km" from the routed schedule) that opens for details, a scrolling stop list, and actions.
  - Collapsed: a 185 px rail with avatar, total time, stop icons and names, and one expand click.
  - Scroll position and summary state survive collapsing and expanding.
  - Re-framing keeps the user's 3D tilt and rotation.
- **Replace:**
  - Opened from a stop card or its details. One "Search places..." field, alternatives of the same kind first (a seafood dinner gets seafood places), markers on the map, and the list and markers stay in sync.
  - Picking applies at once with "Replaced X with Y. Route updated." and Undo. The stop keeps its role ("Lunch") and its position.
  - A locked required stop (airport pickup) has no Replace button.
- **Catalogue:** four real seafood restaurants were added (Mitch's Seafood, Oscar's Mexican Seafood, El Pescador Fish Market, The Fish Market). Their addresses are public and their coordinates were geocoded by hand. Prices are demo notes, and no ratings or opening hours were invented.

## 7. Itinerary rows, parking focus, "less driving"

### Itinerary rows

- **One continuous list.** Stops are separated by a 1 px divider (`rgba(255,255,255,0.09)`), with no card background per stop. The selected stop gets a slightly lighter graphite fill and a thin border. Padding is the same in every state, so the timeline never shifts.
- **Collapsed row:**
  - name (20 px, at most two lines);
  - one secondary line, "Coffee · 11:25 AM · 25 min" (15.5 px). The first part is the user's step, or the place's category; there is no "Arrive" prefix;
  - a pickup also shows "Pickup 2:00 PM", or "Pickup time needed" in amber.
- **Photo:** a fixed 64 px square, `object-fit: cover`, in its own grid column (`minmax(0,1fr) 64px`). Nothing is absolutely positioned, so the photo and text cannot overlap. Rows without a photo give the text the full width.
- **Expanded row:**
  - one facts line, "$6–8/person · 4.6★ · Open until 7:00 PM" (catalogue prices, ratings and hours are demo data);
  - at most one warning;
  - three equal buttons: Details, Replace, Parking. They share the row width (`flex: 1 1 0; min-width: 0`), so they cannot overflow.
- **Moved to Details:** the address, drive/wait maths and Order (only for places that take orders).
- **Timeline:** every icon and the dotted line share one centre (`--tl-x`). Each icon's centre is level with the first line of the name, measured in the browser to within 1 px.

### Parking focus

- **Selecting a lot:** clicking a lot in the list or its marker sets the one shared `parkingOptionId`. The marker becomes active, the other markers dim, and the panel updates.
- **Camera:** the map eases (650 ms, or 0 ms with reduced motion) so the lot sits at the centre of the free map area. The free area excludes the itinerary panel, the parking panel, the status bar and the dock (`parkingPadding`).
- **Zoom:** street level (≤ 17), but never below 15. It is chosen so the destination and every other lot stay in the free area and can still be tapped (`parkingZoom`).
- **Angle:** 3D tilt and rotation are kept, and a 2D map stays flat.
- **Panel:**
  - the lot name (★ if recommended);
  - "Parking for {place}";
  - three facts: spaces, walk, distance;
  - one muted line: price · availability source ("Demo data") · rules;
  - the other options;
  - Navigate to Parking.
- **Recommendation order:**
  1. Leave out full lots.
  2. Prefer verified counts.
  3. Then the shortest pedestrian-route walk (straight-line estimates count 30% longer).
  4. If walks are within 25 m or 10%, more spaces wins, then walking time.
- **Reason text:** "Closest available · 1 min walk", or "3 min walk · More spaces".

### Less driving

- **Road times:** drive times between catalogue places come from a measured OSRM road table: `scripts/measure-drive-matrix.mjs` writes `src/data/drive-matrix.json` (37 × 37 points, typical speeds, no live traffic). Places outside the table, such as live Google results, fall back to an estimate, and the diagnostics say so.
- **Whole-route comparison** (`src/services/planning/intelligence/route-optimizer.ts`):
  - Each requested step gets a list of candidates.
  - Hard constraints come first: the right activity or cuisine, open at the meal time, traveller needs, and numeric budget caps.
  - Every combination is then scored as a complete route, Home → … → Home. Up to 50,000 combinations are checked exhaustively; above that it uses a beam search.
  - The user's order is never changed.
- **Score** (in minutes, lower is better):
  - driving minutes × 1.5 with less driving, × 0.6 without;
  - plus (4.4 − rating) × 10 (× 15 for "good ratings"). With less driving, 0.15★ is worth 1 minute of driving;
  - plus 25 if the rating is under 4.0 (40 for "good ratings"), so a poor place never wins only for being close;
  - plus 2 if there is no rating;
  - plus a low-budget price penalty.
- **Result for the test request** ("…coffee, lunch, beach, seafood dinner. Low budget, less driving, good ratings"):
  - 1,000 routes compared;
  - chosen route: 44 min of driving;
  - choosing by rating alone: 61 min;
  - the same request without "less driving": 57 min.
- **Replace suggestions** rank by the extra road driving a place adds between the stop's neighbours.
- **Diagnostics:** the planning API returns `proposal.diagnostics`, which the UI never shows. It lists the candidates per step with rating, price and detour, the best route with each candidate, the rating-only and nearest-next baselines, and a one-line reason per step.

### Tests

- `src/tests/route-optimizer.test.ts`: the coffee fixture (famous but 18 min away vs. 4.6★ near the route vs. 3.4★ closest), whole-route vs. greedy, the real catalogue, and the parking rules.
- `node scripts/validate-cards-parking.mjs`: 40 browser checks. Screenshots are in `docs/validation-screens/cards/`.

## 8. Real destination photos and the Details camera

### Photos

Root cause of "No photo in offline preview" on Mitch's Seafood: (1) no `GOOGLE_MAPS_SERVER_KEY`, so the app runs the offline preview; (2) offline photos existed for 16 landmarks only; (3) even with a key, catalogue places never received Google photos, because only Google place ids were fetched.

- `src/services/google/match.ts` + `GET /api/places/match?id=<catalogue id>`: Text Search on name + address near the coordinate; the result must be within 150 m, share the distinctive words of the name, and be the same kind of place (a park never takes a neighbouring restaurant's photos). Closest qualifying result wins; otherwise no photos. Photo names are returned fresh on each call (not stored); responses are cached privately for 5 minutes.
- Live photos are kept apart from the offline ones (`setLivePhotos`, `offlinePhotos`); nothing is persisted. The itinerary requests matches for all its stops, so row thumbnails show without opening Details.
- Offline: 9 more Commons photos for 5 places (airport, Children's Pool, Liberty Station, Zoo, Bird Rock Coffee); see `photo-credits.md`.
- Presentation: a photo that fails to load is dropped everywhere (no broken image, no empty box); a place without a photo has no image area. Row: 64 px square thumbnail. Details: wide photo, rounded corners, `object-fit: cover`, shimmer skeleton while loading (off with reduced motion). The Details panel opens expanded in one tap and does not repeat the row's arrival time and duration.

Google configuration needed for real photos of every business: `GOOGLE_MAPS_SERVER_KEY` in `.env.local` (server only), with Places API (New) enabled and billing on the Google Cloud project. Nothing else changes.

### Details camera (2D → 3D)

`src/components/map/detail-camera.ts` + the Details effect in `MapView.tsx`.

- Details on a beach, park, viewpoint, museum or landmark: one `easeTo` (pan + zoom + tilt, ease-in-out, 700–1100 ms by distance) to zoom 15–16.4 by the place's size (Balboa Park 15, Old Town 16, a pier 16.4) and 52–56° tilt; the heading is kept. The place is centred in the map area left free by the itinerary, the details panel, the status bar and the dock; buildings rise during the tilt. Restaurants, cafés and the airport get a closer flat focus.
- The 2D/3D control shows the current view ("3D" highlighted while tilted).
- Closing Details eases back to the camera from before it opened, unless the user dragged, rotated, tilted, zoomed or switched 2D/3D in between; the dock's Recenter returns to the route overview. Parking, the picker, scenic highlights and AI decisions keep their own framing. Switching places keeps the 3D view without dropping to flat. Reduced motion: the camera jumps.

Validation: `node scripts/validate-photos-3d.mjs` (offline, 47 checks, camera tests A–F) and `MODE=live BASE_URL=… node scripts/validate-photos-3d.mjs` against the mock Google server (31 checks). Screens and `transition-2d-3d.gif` in `docs/validation-screens/photos-3d/` (`python3 scripts/frames-to-gif.py` builds the GIF).


## 9. Itinerary card: responsive layout

- The card column is fluid (`grid-template-columns: var(--tl-col) minmax(0, 1fr)`, list surface from `left: var(--tl-col)` to `right: var(--tl-gutter)`): a narrower sidebar narrows the cards instead of scrolling them sideways.
- Expanded card: name / what · arrival · duration / price · rating (review count when known) / opening hours on their own line ("Open until 10 PM": whole hours without ":00") / actions. Price and rating wrap between items, never inside one; separators are drawn by CSS and hidden when an item starts a wrapped line. Long hours labels wrap.
- Actions size to their labels (36 px high, 8 px apart). A container query on the card switches to Details across the top with Replace | Parking below when one row does not fit, and to one button per row in a very narrow card. Nothing is clipped or ellipsized.
- Validation: `node scripts/validate-card-layout.mjs` (21 checks: Cucina Urbana at 1632 × 940, short and long names, long price, review count, AM/PM and a very long hours label, missing hours, a 20 % narrower and a much narrower sidebar, collapsed rail). Screens in `docs/validation-screens/card-layout/`.

## 10. Independent trips: New Trip, Edit, History

What leaked before (checked in the code and against the planning API, not assumed):
- A new plan request made with no itinerary on screen carried the stored trip memory. With Trip A's memory, "Plan a trip to Balboa Park and a museum" came back with A's airport pickup and a restaurant (`san-airport, seaport-village, buona-forchetta, balboa-park`); without it, just `balboa-park`.
- New Trip left the group, parking selections and the undo stack behind (Undo could pull Trip A into the new trip); undoing a generated trip restored the old itinerary with the NEW trip's memory; preferences were persisted globally.
- Planning a new trip while one was open replaced it, keeping the old one only in the undo stack (lost on reload).
- The server keeps no conversation state: each request carries only what the browser sends.

Now (`src/features/sessions/trip-sessions.ts`, `src/store/trip-store.ts`):
- Every trip is a session with its own id, itinerary, unsaved edits, undo, preferences, trip memory (group, budget, required stops, open questions), requests and replies. The active trip lives in the store; History (`sessions`) holds the others, persisted in localStorage (key `ai-trip-demo-v1`, version 2; the v1 single trip becomes the first History entry). Only place ids are stored; no keys or UI state.
- New Trip (trip menu, or the History sheet): saves the trip to History and opens a clean session on the empty map. No confirmation; an unapproved AI proposal is dropped, unsaved manual edits are kept with the trip.
- A new plan while a trip is open is also a new trip: the open one goes to History unchanged, the request gets none of its memory.
- Edit Trip / AI changes stay in the current session.
- History: trip menu → Trip history, and "Recent trips" under the AI prompt on the empty map. Opening one restores it exactly (itinerary, memory, preferences, pending question, route); it never merges.
- Every AI request is tied to its session: a reply that arrives after New Trip or after another trip was opened is dropped.
- Reload: the map opens empty; every trip is in History. A damaged entry is dropped on its own. If storage fails, the app says so once and keeps History for the tab.
- The demo plans San Diego only (offline catalogue; live Google searches are restricted to the county). Another city gets a plain answer instead of a San Diego itinerary.
- Also fixed: "low-budget" (hyphenated) was not recognised as a budget preference.

Validation: `src/tests/trip-sessions.test.ts` (the store against the real planning handler: Tests A–D, F) and `node scripts/validate-trip-sessions.mjs` (22 browser checks, Tests A–F). Screens in `docs/validation-screens/trip-sessions/`.
