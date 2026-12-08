# Google Maps Platform setup

The live build uses one Google stack:

| Service | Used for |
| --- | --- |
| Maps JavaScript API | The on-screen map |
| Places API (New) | Search, details and photos |
| Routes API (`computeRoutes`) | Driving routes and leg times |

Until keys are supplied, the app shows a clearly labelled **offline preview** (OpenStreetMap basemap + curated demo places) and a *Live Google Maps requires API configuration* notice.
It never presents that preview as Google Maps, and it never shows stand-in photos: places without a photo show an explicit "No photo" state.

**Each service works on its own.** The browser key switches the map to Google; the server key switches search, details, photos, routes and planning to Google.
The notice lists the three services separately, with what Google actually answered.

## 1. Google Cloud project

1. Create, or pick, a project at <https://console.cloud.google.com/> and **attach a billing account**.
   Google requires billing even when usage stays inside the free monthly caps.
2. Enable these APIs under **APIs & Services → Library**:
   - **Maps JavaScript API**
   - **Places API (New)** (not the legacy "Places API")
   - **Routes API**
3. Create a **Map ID** under **Google Maps Platform → Map Management**: type *JavaScript*, vector, with a dark cloud style.
   It's needed for the dark look and for Advanced Markers (the custom pins and chips).

## 2. Two keys, restricted differently

| Key | Where it lives | Application restriction | API restriction |
| --- | --- | --- | --- |
| **Browser key** → `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` | Shipped to the browser (unavoidable for Maps JS) | *Websites*: `http://localhost:3000/*`, plus the demo's real domain later | **Maps JavaScript API only** |
| **Server key** → `GOOGLE_MAPS_SERVER_KEY` | Server only. Read in API routes and never prefixed `NEXT_PUBLIC_` | *IP addresses* once hosted on a fixed IP; none for local development | **Places API (New) + Routes API only** |

The browser never calls Places or Routes directly. It calls this app's `/api/places/*` and `/api/routes`, which add the server key.
`/api/config` only reports *whether* keys exist, never their values.

```bash
# .env.local  (git-ignored)
NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY=...
NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=...
GOOGLE_MAPS_SERVER_KEY=...
```

Restart `npm run dev` after editing.

## 3. Check that it works

1. Start the app (`npm run dev`) and open it. If everything works, the configuration notice disappears and the map shows Google's logo.
   Otherwise each blocked service shows Google's reason and the fix (see the table below). **Check again** re-tests without restarting.
2. Run the acceptance test in another terminal:

   ```bash
   BASE_URL=http://localhost:3000 npm run test:places
   ```

   For Sunset Cliffs Natural Park, La Jolla Cove and Balboa Park it checks:
   - the Place ID and name each search resolves to;
   - that every photo name is `places/<that Place ID>/photos/…`, i.e. the photo belongs to the place;
   - that the photo redirect contains no key;
   - that the browser actually loads each image (HTTP 200, non-zero size);
   - that the itinerary card and detail panel show the same place, with author credits and a *View on Google Maps* link;
   - that the map engine is Google and the route came from the Routes API.

   Screenshots and `report.json` go to `docs/validation-screens/places-live/`.
   If a service is blocked, the script stops and prints the blocker (exit code 2).

| Notice / script says | Cause | Fix |
| --- | --- | --- |
| `missing` (server key) | `GOOGLE_MAPS_SERVER_KEY` not set | Add it to `.env.local`, restart |
| `missing` (browser key) | `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` not set | Add it, restart (`npm run build` again for production) |
| `invalid_key` | Key mistyped or deleted | Copy it again from Credentials |
| `api_not_enabled` | Places API (New) / Routes API / Maps JavaScript API not enabled | Enable it (the notice links to the exact page), wait a few minutes |
| `billing_disabled` | No active billing account on the project | Attach one under Billing |
| `key_api_restricted` | Key's API restrictions exclude this API | Add the API to the key's restrictions |
| `key_referrer_restricted` | Browser key: this site isn't allowed. Server key: it has a website restriction | Add `http://localhost:3000/*`; give the server key no restriction or an IP restriction |
| `quota_exceeded` | Daily quota or rate limit | Raise it under Quotas, or wait |

**Test-only mock.** `npm run mock:google` serves fake Places/Routes responses on port 3459. Start the app with
`GOOGLE_PLACES_BASE_URL=http://localhost:3459 GOOGLE_ROUTES_BASE_URL=http://localhost:3459 GOOGLE_MAPS_SERVER_KEY=mock` to exercise the code paths without billing.
The app then says *Test mode: mock Google endpoints* everywhere and its "photos" are placards reading MOCK PHOTO. Never set these variables for a real demo.

## 4. What costs money

Billing is **per request, per SKU**, with a **free monthly cap per SKU**. There is no longer a monthly dollar credit.
A request is billed at the **highest SKU its field mask touches**.
These are prices from Google's pricing page as fetched on 2026-12-02. Check the live page before relying on them.

| Call (this app) | SKU | Free / month | Then per 1,000 |
| --- | --- | --- | --- |
| Map load (each page load) | Dynamic Maps | 10,000 | $7.00 |
| Place search with name, address, location, type, photos, Maps link | Text Search **Pro** | 5,000 | $32.00 |
| … if rating or opening hours are added to the search | Text Search **Enterprise** | 1,000 | $35.00 |
| Place Details for a chosen stop: rating, hours, website | Place Details **Enterprise** | 1,000 | $20.00 |
| … plus `editorialSummary` (Google's description) | Place Details **Enterprise + Atmosphere** | 1,000 | $25.00 |
| Each place photo shown | Place Details Photos | 1,000 | $7.00 |
| Route for ≤ 10 intermediate stops, no live traffic | Compute Routes **Essentials** | 10,000 | $5.00 |
| … with traffic-aware routing or waypoint optimisation | Compute Routes **Pro** | 5,000 | $10.00 |
| Autocomplete (place picker typing) | Autocomplete Requests | 10,000 | $2.83 |

**How this app keeps costs down**
- **Search returns Pro fields only.** Rating, hours and the editorial summary are fetched with Place Details only for places that become stops, or when a card is opened.
- **One lead photo per card.** The gallery loads only when the card is expanded.
- **Routes use Essentials by default.** Traffic-aware estimates (Pro) are opt-in and labelled as such.
- **Requests are cached briefly in memory and de-duplicated**, and stale requests are aborted.

**Rough usage per planned trip**
- About 3–5 searches, 3–5 detail lookups, 3–5 lead photos, 1 route and 1 map load.
- Each edit adds about 1 route request.
- The tightest free caps are 1,000/month (Enterprise details and photos), so roughly **200–300 planned trips a month** fit inside the free tier.

**Set limits before sharing the demo**
- Daily quotas per API: **APIs & Services → Quotas**.
- A billing budget with email alerts: **Billing → Budgets & alerts**.

## 5. Content rules this app follows

These come from the Places policies.

- **Photos.** Show the photo author's attribution (name with a profile link) wherever a photo appears.
  A thumbnail may omit it only if the larger view shows it.
- **Source link.** Every place card links to the place on Google Maps (`googleMapsUri`).
- **Storage.** Only **place IDs** may be stored indefinitely; coordinates may be cached for up to 30 days.
  Names, addresses, ratings, hours and photos are not saved. Saved trips keep place IDs and order, and details are re-fetched on Resume.
  No Google images are committed to the repository.
- **Missing data.** Missing fields stay missing ("Hours unavailable", "No Google rating", "No photos on Google Maps"). Nothing is guessed, and listing presence is never treated as availability or booking.
- **Not live traffic.** Drive times come from Routes with `TRAFFIC_UNAWARE` and are labelled "typical traffic". Opening hours are Google's listed hours for today, not a guarantee the place is open.
- **Parking.** "Parking nearby" searches Google Places for type `parking` around the stop. It shows listed car parks, never availability.
- **Driving.** For driving use, any AI summary shown while moving is kept to 3 lines / 120 characters.

Official references:
- [Maps JavaScript API](https://developers.google.com/maps/documentation/javascript/overview)
- [Places API (New)](https://developers.google.com/maps/documentation/places/web-service/op-overview)
- [Place Photos](https://developers.google.com/maps/documentation/places/web-service/place-photos)
- [Routes API](https://developers.google.com/maps/documentation/routes/overview)
- [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies)
- [Pricing](https://developers.google.com/maps/billing-and-pricing/pricing)
