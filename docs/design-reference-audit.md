# Design reference audit

## Sources reviewed

**22 vehicle-screen exports**
- Location: `docs/references/screenshots/1–22.png`.
- All are 1632 × 940 px. This is the build's design canvas.

**Portfolio case-study images**
- Location: `docs/references/portfolio/`.
- Covered: explore, manual edit, AI edit, add stop, parking, charging, adapt, card interior.
- The design-system sheet sets the colours (Violet `#664BDC`, Orange `#EB8037`, Blue `#00B5FF`, Panel `#121218`, Surface `#24242A`, Map `#181E24`, White `#FCFCFC`), the "AaSans" typeface, and radii (panels 16 px, cards 10 px).

**Not accessible to me**
- The Figma file linked from the case study requires sign-in, so nothing here was taken from Figma.
- The measurements below come from the exported screenshots, sampled pixel by pixel.

### Screen inventory

| # | State | Built as |
| --- | --- | --- |
| 1, 10, 14 | Home / map-first overview with rail, route, chips, labels | `HOME` |
| 3, 9 | Panel open + AI "thinking" steps | `PLANNING` (assistant processing, plan steps in panel) |
| 4 | "Done! Is This What You Want?" proposal | `AI_REVISION` → proposal card |
| 5, 11 | Revised plan "Trip Plan, July 29 (1)" | Review with *AI proposal* badge, then saved |
| 6, 21 | Place detail card (compact / with photos) | `STOP_DETAILS` (compact + expanded) |
| 7 | Selected stop card with parking/order chips | Review, selected card |
| 8 | Natural-language revision prompt | Assistant, *Change this trip* |
| 10, 12, 13 | Search to add, orange candidates, orange detour preview | Add-stop picker |
| 15 | Nearby parking "P" markers | Parking toggle |
| 2, 17, 18 | Turn card (violet), ETA card, traveled/remaining route | `SIMULATED_NAVIGATION` |
| 16 | Low-battery charging suggestion | Not built (charging out of scope, see below) |
| 19 | ADAS camera view + speed limit | Not built (out of scope) |
| 20 | "Lofty Coffee will be closed…" re-plan | Closure demo during navigation |
| 22 | Map with a single highlighted destination | Detail/focus camera |

## Measured specs (design px at 1632 × 940)

**Status bar**
- 48 px tall.
- Icons at x≈88–280; gear PRND at x≈360–470, with the active gear blue; battery at x≈545; temperature and clock right-aligned.

**Map viewport**
- x 30–1596, y 48–832.
- Feathered (blurred) edges into the black bezel.

**Rail (collapsed)**
- x 45, y 75, 125 × 740.
- Avatar 86 px, total time under it, dotted timeline, Go/Cancel pill at the bottom.

**Trip panel**
- x 44, y 80, 493 px wide, radius 36.
- Title 28 px, then the "Estimated Total Travel Time" summary.
- The list surface is inset at x 153–495.
- Stop name 21 px; meta lines 10–12 px.
- A selected card is raised, lighter, and outlined.

**Timeline icons**
- 30 px discs; the selected icon is orange `#EB8037`.

**Map markers**

| Marker | Measurement |
| --- | --- |
| Pins | 30 × 40, red `#E70019`, with a blue ground glow |
| Origin | 25 px, `#0189FD`, with a white 3 px ring |
| Travel-time chips | `#1CACE2`, Montserrat 600 ≈18.5 px, with a skewed tail at bottom-left |
| Route | `#00B5FF` with a darker casing and soft glow |

**AI orb**
- 66 px at x 1507, y 67.
- Deep-navy sphere with a cyan lower glow and specular highlight.

**Turn card**
- x 233, y 68, 380 × 140, violet `#664CDD`, radius ≈22.
- Distance 30 px; road name 34 px bold.

**ETA card**
- x 1157, y 726, 420 × 88, violet.

**Go button**
- Gradient `#0187C0` → `#02A6EC`.

**Dock**
- y 832–940.
- Car, volume, two temperatures with chevrons, fan, then phone/Spotify/YouTube/apps.
- Album art and track on the right; navigation arrow at the far right.

**Map palette** (sampled)
- Background `#161A22`, water `#10161D`, roads `#272E3A`–`#3B4352`, labels `#878F9C`.

## Fidelity checklist

| Reference | Implemented | Difference | Fix / reason |
| --- | --- | --- | --- |
| 1632 × 940 vehicle canvas | Exact design units (1rem = 10 px), scales to any window | — | — |
| Status bar layout | Same order and positions; live clock; gear shows D while driving | Adds a small **Demo Mode** badge | Required by the honesty rules (demo, outage toggle, reset) |
| Dock | All controls work locally (temperatures, fan, volume, playlist, app popovers) | Brand logos drawn as generic glyphs | Avoids using third-party brand marks; media says "not connected" |
| Rail + timeline | Same structure; icons select stops; car marker while driving | — | — |
| Trip panel | Same layout, title, summary, stop cards, selected state, parking/order chips | Adds arrival time, visit length, a reason line and **Details** on the selected card; adds the Edit/Go footer | Spec requires explanations and full editing |
| "Search To Change…" field | Shown when a stop is selected or while editing | — | — |
| Map (Atlanta in the design) | Live: Google Maps with a dark style built from the sampled palette (or your Map ID). Offline: CARTO, recoloured | Google styling not yet compared side by side: needs a working browser key | Pins, chips and route colours are identical in both engines |
| Route + chips | Road-following route, chips with tails, collision-avoided | — | — |
| Pins / origin / glow | Matched sizes and colours | — | — |
| AI orb | Layered CSS orb with idle/ready/processing/responding/confirmation/error/driving states | Approximation of the rendered sphere | No source asset available |
| AI prompt (8) | Large glass prompt, traveling light while typing | Adds Plan/Change tabs, example chips and a Demo Mode badge | Spec: honest Demo Mode, discoverable vocabulary |
| AI thinking steps (3, 9) | Assistant status line + "How this plan was made" steps in the panel | The reference shows the steps as text beside the screen | Kept inside the vehicle UI |
| "Done! Is This What You Want?" (4) | Glass proposal card with summary, exact changes, driving delta, Cancel / Edit manually / Ask again / Save | Larger than the reference pill | Spec requires visible changes and approval actions |
| Route confirmation | Same toast style: Confirm Route / Continue Editing / Request Changes | Not shown in the references | Spec requirement |
| Detail card (6, 21) | Compact + expanded; stars, category, hours, price, photo tiles, chips, actions | Live: Google photos (up to 10, three shown, "All N photos") with author credits, Google rating/hours/summary, *View on Google Maps*. Offline: Bencotto's supplied photos; other places show a labelled "No photo" state | No stand-in images. Missing Google fields stay missing |
| Stop card lead photo | Not in the reference cards | 64 px photo top-right of each card (live) | Requested; opens the detail card where the author credit is shown |
| Add stop / orange preview (12, 13) | Picker with orange candidate markers and an orange detour line before committing | The picker is a sheet beside the panel | Needed for search, filters and position |
| Parking (15) | Orange "P" markers around the stop (demo positions, labelled) | — | — |
| Navigation (2, 17, 18) | Violet turn card from real OSRM steps, ETA card, grey traveled / blue remaining, red arrow car, heading-up | Adds a small simulation control bar | The drive is simulated; controls are required |
| Closure re-plan (20) | Glass alert → finds an open alternative → asks before switching | Triggered by a demo button | Spec: no fake live events |
| Typeface "AaSans" | Inter (UI) + Montserrat (numerals, chips, turn card) | Close but not identical | Font not available |
| Avatar photo | Supplied photo (`public/demo/avatar.jpg`), cropped to head and shoulders | Different person from the design's avatar | Supplied by the designer |
| Charging (16), ADAS view (19) | Not built | — | Outside the trip-planning scope of this release |

## Decisions on unclear points

- **"The third one."** In the reference flow (7 → 8 → 5), the panel lists *Home, La Jolla Cove, Lofty Coffee, …*, and "the third one" replaced Lofty Coffee.
  The Demo planner therefore counts visible rows from Home for "the *N*th one", and counts stops for "the *N*th stop" / "stop *N*".
- **Initial itinerary.** It follows the brief: La Jolla Cove → Bencotto → Sunset Cliffs → Seaport Village.
  Lofty Coffee from the earlier frames is available to add.
- **Lofty Coffee's address.** The design's address (444 W Cedar St) is kept. OpenStreetMap could not confirm it, and the place data notes this.
- **Home.** A public landmark near Presidio Park, configurable; not a personal address.
