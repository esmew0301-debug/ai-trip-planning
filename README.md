# AI-Powered Trip Planning — interactive in-vehicle demo

A desktop-first, high-fidelity, fully interactive build of the *AI-Powered Trip Planning* car-screen concept.
It runs as the product itself: a 1632 × 940 vehicle display with a San Diego map, road-following routes,
an editable itinerary, an AI assistant that proposes changes for approval, and a simulated drive.

**Live mode (Google Maps Platform keys set).** Places come from Places API (New) and are identified by real Place IDs; any request is searched as written, so results aren't limited to a list.
Cards show Google's photos (with author credits), rating, review count, today's hours and summary when Google returns them, and link to Google Maps.
The map is Google Maps and drive times come from the Routes API (typical traffic, not live).

**Offline preview (no keys).** An OpenStreetMap basemap and a small demo catalogue, labelled everywhere as *not Google Maps*.
Ratings and hours there are demo data; places without a supplied photo show an explicit "No photo" state.

> The planner is deterministic and rule-based in both modes. No language model is connected.
> Ordering and media are local demo states. Nothing is ordered, reserved or streamed.

## Quick start

```bash
npm install
cp .env.example .env.local     # optional: the defaults work out of the box
npm run dev                    # http://localhost:3000
```

Open it full-screen in a desktop browser. The screen scales to any window and keeps the design's 1632 × 940 proportions.
The app opens on an empty planning screen. Describe a trip, or use **Demo Mode → Load design example trip** for the itinerary from the design. **Reset demo** returns to the empty screen.
Live Google Maps / Places / Routes need API keys: see [docs/google-maps-setup.md](docs/google-maps-setup.md). Without them the app runs as a clearly labelled offline preview.

| Script | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js dev server / production build / production server |
| `npm run typecheck` · `lint` · `test` | TypeScript, ESLint, Vitest unit tests (planner + itinerary operations) |
| `npm run test:e2e` | Acceptance run in real Chrome against `BASE_URL` (default `http://localhost:3000`); screenshots go to `docs/validation-screens/` |
| `npm run test:places` | Google acceptance test (Place IDs, photo ownership, image loads, cards, map + routes); needs keys |
| `npm run mock:google` | Test-only mock of the Places/Routes REST APIs (labelled *mock* in the UI) |
| `npm run routes:fixtures` | Regenerates the offline road-route fixtures from OSRM |

The E2E script reads app state through a test hook that only exists in development builds.
To run it against a production build, build with `NEXT_PUBLIC_E2E=1 npm run build` first.

## Configuration (`.env.local`)

| Variable | Default | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_MAP_STYLE_URL` | CARTO Dark Matter | Any MapLibre style. It's restyled at runtime toward the design palette. |
| `ROUTING_PROVIDER` | `osrm` | `osrm` (live, falls back to fixtures) or `fixtures` (fully offline) |
| `OSRM_BASE_URL` | public OSRM demo server | Fair-use, development only. Use your own OSRM/Valhalla-compatible endpoint for anything public. |
| `PLANNER_PROVIDER` | `demo` | `llm` selects the adapter stub (see `docs/ai-integration.md`) |
| `LLM_API_KEY` | — | Server-side only. Never `NEXT_PUBLIC_`. Not used in this release. |
| `NEXT_PUBLIC_AVATAR_URL` | `/demo/avatar.jpg` | Driver photo. Set to `none` for the neutral illustrated avatar. |
| `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` | — | Maps JavaScript API only, website-restricted. Switches the map to Google. |
| `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` | — | Optional cloud-styled Map ID (dark). Without it a built-in dark style is used. |
| `GOOGLE_MAPS_SERVER_KEY` | — | Server only. Places API (New) + Routes API. Switches places, photos, routes and planning to Google. |

Live trips have no home: the route starts at the first stop. The offline preview keeps a demo origin ("Home"), a public landmark near Presidio Park
(`DEMO_ORIGIN` in `src/data/san-diego-places.ts`).

## Documentation

- [docs/demo-guide.md](docs/demo-guide.md): a 3-minute walkthrough, supported phrases and known limits
- [docs/design-reference-audit.md](docs/design-reference-audit.md): what was measured from the references and the fidelity checklist
- [docs/architecture.md](docs/architecture.md): modules, state, routing and data flow
- [docs/ai-integration.md](docs/ai-integration.md): how to connect a real LLM safely
- [docs/validation-report.md](docs/validation-report.md): test results, performance and accessibility checks

## Tech

Next.js 15 (App Router) · React 19 · TypeScript · Zustand · Zod · MapLibre GL · motion · dnd-kit · Vitest · Playwright.
Styling is plain CSS with design tokens rather than Tailwind (see *Architecture → Styling* for why).

## Images

`public/demo/avatar.jpg` (driver avatar) and `public/places/bencotto/*.jpg` were supplied for this demo. One of the Bencotto photos carries another creator's social-media watermark. Confirm permission for all supplied images, including the avatar, before publishing the demo publicly.

## Attribution

Live mode: map, places, photos and routes © Google; photo authors are credited on each photo.
Offline preview: map data © OpenStreetMap contributors, basemap © CARTO, routing by OSRM. Check the CARTO and OSRM terms before any public or commercial deployment.
