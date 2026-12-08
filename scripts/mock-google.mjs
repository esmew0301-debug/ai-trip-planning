#!/usr/bin/env node
/**
 * TEST-ONLY mock of the Places API (New) and Routes API REST shapes, for exercising the app's
 * Google code paths without keys or billing. Start the app with
 *   GOOGLE_PLACES_BASE_URL=http://localhost:3459 GOOGLE_ROUTES_BASE_URL=http://localhost:3459 GOOGLE_MAPS_SERVER_KEY=mock
 * The app then labels everything "Mock Google endpoints (test only)". Nothing here is Google data:
 * names/coordinates are approximate public landmarks and "photos" are generated SVG placards.
 *
 * Special keys: "mock-billing" → BILLING_DISABLED, "mock-disabled" → SERVICE_DISABLED, "mock-invalid" → API_KEY_INVALID.
 */
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT ?? 3459);
const P = (id, name, lat, lng, types, photos = 3, extra = {}) => ({ id, name, lat, lng, types, photos, ...extra });
const PLACES = [
  P("ChIJmockSunsetCliffsNP0001", "Sunset Cliffs Natural Park", 32.7166, -117.2546, ["park", "tourist_attraction"]),
  P("ChIJmockLaJollaCove000002", "La Jolla Cove", 32.8503, -117.2713, ["beach", "tourist_attraction"]),
  P("ChIJmockBalboaPark0000003", "Balboa Park", 32.7341, -117.1446, ["park", "tourist_attraction"]),
  P("ChIJmockBencotto000000004", "Bencotto Italian Kitchen", 32.7254, -117.1696, ["italian_restaurant", "restaurant"]),
  P("ChIJmockSeaportVillage005", "Seaport Village", 32.7093, -117.1709, ["shopping_mall"]),
  P("ChIJmockCoffeeOne00000006", "Mock Coffee Roasters", 32.7231, -117.1653, ["cafe"], 2),
  P("ChIJmockNoPhotoPlace00007", "Mock Viewpoint Without Photos", 32.7, -117.24, ["tourist_attraction"], 0),
  P("ChIJmockParking0000000008", "Mock Parking Lot", 32.7172, -117.2531, ["parking"], 0),
  // Catalogue places for the photo-match test (exact coordinates), plus two decoys it must reject.
  P("ChIJmockMitchsSeafood0009", "Mitch's Seafood", 32.72085, -117.22866, ["seafood_restaurant", "restaurant"], 3),
  P("ChIJmockJamesCoffeeCo0010", "James Coffee Co.", 32.72905, -117.17043, ["cafe"], 2),
  P("ChIJmockOldTownMexCafe011", "Old Town Mexican Cafe", 32.75432, -117.19752, ["mexican_restaurant", "restaurant"], 2),
  P("ChIJmockMitchsElsewhere12", "Mitch's Seafood", 32.7389, -117.2402, ["restaurant"], 2), // same name, ~2 km away
  P("ChIJmockNeighborTacos0013", "Harbor Fish Tacos", 32.72095, -117.22830, ["restaurant"], 2), // 40 m away, other business
];
const byId = new Map(PLACES.map((p) => [p.id, p]));

function find(q) {
  const t = q.toLowerCase();
  const named = PLACES.filter((p) => t.includes(p.name.toLowerCase().split(" ").slice(0, 2).join(" ")));
  if (named.length) return /seafood/.test(t) ? [byId.get("ChIJmockNeighborTacos0013"), ...named] : named;
  if (/parking/.test(t)) return [byId.get("ChIJmockParking0000000008")];
  if (/coffee|cafe/.test(t)) return [byId.get("ChIJmockCoffeeOne00000006")];
  if (/italian|pasta|restaurant|food/.test(t)) return [byId.get("ChIJmockBencotto000000004")];
  if (/view|sunset|coast/.test(t)) return [byId.get("ChIJmockNoPhotoPlace00007"), byId.get("ChIJmockSunsetCliffsNP0001")];
  if (/beach/.test(t)) return [byId.get("ChIJmockLaJollaCove000002")];
  return [];
}

function gplace(p, details) {
  const out = {
    id: p.id,
    displayName: { text: p.name, languageCode: "en" },
    formattedAddress: `${p.name}, San Diego, CA, USA (mock)`,
    shortFormattedAddress: `${p.name} (mock address)`,
    location: { latitude: p.lat, longitude: p.lng },
    types: p.types,
    primaryType: p.types[0],
    primaryTypeDisplayName: { text: p.types[0].replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) },
    googleMapsUri: `https://maps.google.com/?cid=mock-${p.id}`,
    businessStatus: "OPERATIONAL",
    photos: Array.from({ length: p.photos }, (_, i) => ({
      name: `places/${p.id}/photos/MockPhotoRef${i}abcdefghij`,
      widthPx: 1600,
      heightPx: 1067,
      authorAttributions: [{ displayName: `Mock Author ${i + 1}`, uri: "https://maps.google.com/maps/contrib/mock", photoUri: "" }],
    })),
  };
  if (details) {
    Object.assign(out, {
      rating: 4.6,
      userRatingCount: 1234,
      regularOpeningHours: {
        periods: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ open: { day: d, hour: 6, minute: 0 }, close: { day: d, hour: 22, minute: 0 } })),
        weekdayDescriptions: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((d) => `${d}: 6:00 AM – 10:00 PM`),
      },
      editorialSummary: { text: `MOCK summary for ${p.name}. Not Google content.` },
    });
  }
  return out;
}

function err(res, code, status, reason, message) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: { code, status, message, details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason, metadata: { consumer: "projects/123456", service: "places.googleapis.com", activationUrl: "https://console.developers.google.com/apis/api/places.googleapis.com/overview?project=123456" } }] } }));
}

// Precision-5 polyline encoder (same as the app's).
function encode(coords) {
  let out = "", pl = 0, pg = 0;
  const enc = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    let s = "";
    while (v >= 0x20) {
      s += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    return s + String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of coords) {
    const a = Math.round(lat * 1e5), b = Math.round(lng * 1e5);
    out += enc(a - pl) + enc(b - pg);
    pl = a;
    pg = b;
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  let body = "";
  for await (const c of req) body += c;
  const key = req.headers["x-goog-api-key"];
  if (url.pathname.startsWith("/img/")) {
    const label = decodeURIComponent(url.pathname.slice(5)).replace(/[<&>]/g, "");
    res.writeHead(200, { "Content-Type": "image/svg+xml" });
    res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="533"><rect width="800" height="533" fill="#3a2f5c"/><text x="400" y="250" font-size="44" fill="#fff" text-anchor="middle" font-family="sans-serif">MOCK PHOTO (test)</text><text x="400" y="320" font-size="28" fill="#ddd" text-anchor="middle" font-family="sans-serif">${label}</text></svg>`);
    return;
  }
  if (key === "mock-billing") return err(res, 403, "PERMISSION_DENIED", "BILLING_DISABLED", "This API method requires billing to be enabled.");
  if (key === "mock-disabled") return err(res, 403, "PERMISSION_DENIED", "SERVICE_DISABLED", "Places API (New) has not been used in project 123456 before or it is disabled.");
  if (key === "mock-invalid") return err(res, 400, "INVALID_ARGUMENT", "API_KEY_INVALID", "API key not valid. Please pass a valid API key.");
  if (!key) return err(res, 403, "PERMISSION_DENIED", "API_KEY_MISSING", "missing key");

  if (req.method === "POST" && url.pathname === "/v1/places:searchText") {
    const q = JSON.parse(body || "{}");
    const mask = String(req.headers["x-goog-fieldmask"] ?? "");
    const places = find(q.textQuery ?? "").slice(0, q.pageSize ?? 5).map((p) => (mask === "places.id" ? { id: p.id } : gplace(p, false)));
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ places }));
  }
  const media = /^\/v1\/places\/([^/]+)\/photos\/([^/]+)\/media$/.exec(url.pathname);
  if (media) {
    const p = byId.get(media[1]);
    if (!p) return err(res, 404, "NOT_FOUND", "", "not found");
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ name: `places/${p.id}/photos/${media[2]}/media`, photoUri: `http://localhost:${PORT}/img/${encodeURIComponent(`${p.name} · ${media[2].slice(0, 14)}`)}` }));
  }
  const det = /^\/v1\/places\/([^/]+)$/.exec(url.pathname);
  if (det) {
    const p = byId.get(det[1]);
    if (!p) return err(res, 404, "NOT_FOUND", "", "Place not found");
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(gplace(p, true)));
  }
  if (req.method === "POST" && url.pathname === "/directions/v2:computeRoutes") {
    const q = JSON.parse(body || "{}");
    const pts = [q.origin, ...(q.intermediates ?? []), q.destination].map((w) => {
      if (w.placeId) {
        const p = byId.get(w.placeId);
        return p ? [p.lng, p.lat] : null;
      }
      return [w.location.latLng.longitude, w.location.latLng.latitude];
    });
    if (pts.some((p) => !p)) return err(res, 400, "INVALID_ARGUMENT", "", "Unknown place");
    const legs = pts.slice(1).map((b, i) => {
      const a = pts[i];
      // A dog-leg (L-shaped) path so the mock is visibly not a real road route.
      const path = [a, [a[0], (a[1] + b[1]) / 2], [b[0], (a[1] + b[1]) / 2], b];
      const meters = Math.round(Math.hypot((b[0] - a[0]) * 93000, (b[1] - a[1]) * 111000) * 1.3);
      return {
        distanceMeters: meters,
        duration: `${Math.round(meters / 12)}s`,
        polyline: { encodedPolyline: encode(path) },
        steps: [
          { distanceMeters: Math.round(meters / 2), navigationInstruction: { maneuver: "DEPART", instructions: "Head north on Mock Rd" }, startLocation: { latLng: { latitude: a[1], longitude: a[0] } } },
          { distanceMeters: Math.round(meters / 2), navigationInstruction: { maneuver: "TURN_RIGHT", instructions: "Turn right onto Mock Ave" }, startLocation: { latLng: { latitude: (a[1] + b[1]) / 2, longitude: a[0] } } },
        ],
      };
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ routes: [{ legs, duration: "1s" }] }));
  }
  err(res, 404, "NOT_FOUND", "", `mock: no route for ${req.method} ${url.pathname}`);
});
server.listen(PORT, () => console.log(`mock Google (TEST ONLY) on http://localhost:${PORT}`));
