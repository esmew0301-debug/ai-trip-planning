import { describe, expect, it } from "vitest";
import { computeSchedule, legCount, legTarget, routePlaceIds } from "@/features/trip-editing/operations";
import { registerPlaces } from "@/data/san-diego-places";
import { classifyGoogleError, mapsJsBlocker } from "@/services/google/errors";
import { categoryOf, hoursToday, isGooglePlaceId, PHOTO_NAME_RE, toPlace, type GPlace } from "@/services/google/places";
import { maneuverOf, roadOf } from "@/services/google/routes";
import type { Trip } from "@/types/trip";

// Response shape as documented for Places API (New) — a fixture for the mapper, not Google data.
const sample: GPlace = {
  id: "ChIJTestPlaceId_abcdefghij",
  displayName: { text: "Test Park" },
  formattedAddress: "1 Test Way, San Diego, CA 92101, USA",
  shortFormattedAddress: "1 Test Way, San Diego",
  location: { latitude: 32.73, longitude: -117.15 },
  types: ["park", "tourist_attraction", "point_of_interest"],
  primaryType: "park",
  primaryTypeDisplayName: { text: "Park" },
  googleMapsUri: "https://maps.google.com/?cid=1",
  photos: [
    { name: "places/ChIJTestPlaceId_abcdefghij/photos/AbCdEfGhIjKlMnOp", widthPx: 4000, heightPx: 3000, authorAttributions: [{ displayName: "A. Photographer", uri: "https://maps.google.com/maps/contrib/1" }] },
  ],
  rating: 4.8,
  userRatingCount: 2500,
  regularOpeningHours: {
    periods: [{ open: { day: 0, hour: 0, minute: 0 } }],
    weekdayDescriptions: ["Monday: Open 24 hours", "Tuesday: Open 24 hours", "Wednesday: Open 24 hours", "Thursday: Open 24 hours", "Friday: Open 24 hours", "Saturday: Open 24 hours", "Sunday: Open 24 hours"],
  },
};

describe("Places mapping", () => {
  it("maps a search result without inventing details", () => {
    const p = toPlace(sample);
    expect(p.id).toBe(sample.id);
    expect(p.source).toBe("google");
    expect(p.coordinate).toEqual({ lng: -117.15, lat: 32.73 });
    expect(p.rating).toBeUndefined(); // search uses the Pro mask: no rating, no hours
    expect(p.hours).toBeUndefined();
    expect(p.photos?.[0].src).toBe(`/api/places/photo?name=${encodeURIComponent(sample.photos![0].name)}&w=800`);
    expect(p.photos?.[0].attributions).toEqual([{ displayName: "A. Photographer", uri: "https://maps.google.com/maps/contrib/1" }]);
  });
  it("maps details: rating, 24h hours, Maps link", () => {
    const p = toPlace(sample, { details: true });
    expect(p.rating).toBe(4.8);
    expect(p.userRatingCount).toBe(2500);
    expect(p.hours?.open24h).toBe(true);
    expect(p.hours?.label).toBe("Today Open 24 hours");
    expect(p.description).toBeUndefined(); // no editorialSummary → nothing invented
  });
  it("uses Google's text for today and marks closed days", () => {
    const wed = new Date("2026-12-02T20:00:00Z"); // Wednesday in San Diego
    const h = hoursToday(
      {
        periods: [{ open: { day: 1, hour: 9 }, close: { day: 1, hour: 17 } }],
        weekdayDescriptions: ["Monday: 9:00 AM – 5:00 PM", "Tuesday: Closed", "Wednesday: Closed", "Thursday: Closed", "Friday: Closed", "Saturday: Closed", "Sunday: Closed"],
      },
      wed,
    );
    expect(h).toEqual({ label: "Today Closed", open: 0, close: 0 });
  });
  it("categorises by Google types", () => {
    expect(categoryOf({ types: ["italian_restaurant", "restaurant"] })).toBe("italian");
    expect(categoryOf({ types: ["cafe"] })).toBe("coffee");
    expect(categoryOf({ types: ["beach"] })).toBe("beach");
    expect(categoryOf({ types: ["book_store", "store"] })).toBe("shopping");
  });
  it("validates ids and photo names", () => {
    expect(isGooglePlaceId(sample.id)).toBe(true);
    expect(isGooglePlaceId("la-jolla-cove")).toBe(false);
    expect(PHOTO_NAME_RE.test(sample.photos![0].name)).toBe(true);
    expect(PHOTO_NAME_RE.test("places/x/photos/../../etc")).toBe(false);
  });
});

describe("Google error classification", () => {
  const body = (reason: string, status = "PERMISSION_DENIED", message = "") => ({ error: { code: 403, status, message, details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason, metadata: { consumer: "projects/42", activationUrl: "https://console.developers.google.com/apis/api/places.googleapis.com/overview?project=42" } }] } });
  it("names the exact blocker", () => {
    expect(classifyGoogleError("places", 403, body("BILLING_DISABLED")).code).toBe("billing_disabled");
    const off = classifyGoogleError("places", 403, body("SERVICE_DISABLED"));
    expect(off.code).toBe("api_not_enabled");
    expect(off.link).toContain("places.googleapis.com");
    expect(off.message).toContain("project 42");
    expect(classifyGoogleError("routes", 400, body("API_KEY_INVALID", "INVALID_ARGUMENT")).code).toBe("invalid_key");
    expect(classifyGoogleError("places", 403, body("API_KEY_SERVICE_BLOCKED")).code).toBe("key_api_restricted");
    expect(classifyGoogleError("places", 403, body("API_KEY_HTTP_REFERRER_BLOCKED")).code).toBe("key_referrer_restricted");
    expect(classifyGoogleError("places", 429, { error: { status: "RESOURCE_EXHAUSTED" } }).code).toBe("quota_exceeded");
  });
  it("maps Maps JavaScript API error names", () => {
    expect(mapsJsBlocker("RefererNotAllowedMapError").code).toBe("key_referrer_restricted");
    expect(mapsJsBlocker("ApiNotActivatedMapError").code).toBe("api_not_enabled");
    expect(mapsJsBlocker("BillingNotEnabledMapError").code).toBe("billing_disabled");
  });
});

describe("Routes mapping", () => {
  it("converts maneuvers and road names", () => {
    expect(maneuverOf("TURN_LEFT", "")).toEqual({ type: "turn", modifier: "left" });
    expect(maneuverOf("RAMP_RIGHT", "Take exit 17 toward Hotel Circle")).toEqual({ type: "off ramp", modifier: "slight right" });
    expect(roadOf("Turn right onto Sunset Cliffs Blvd")).toEqual({ name: "Sunset Cliffs Blvd", exits: undefined });
    expect(roadOf("Take exit 17 toward Hotel Circle").exits).toBe("17");
  });
});

describe("One-way trips (no invented home)", () => {
  registerPlaces([toPlace(sample), toPlace({ ...sample, id: "ChIJSecondPlace_abcdefghij", displayName: { text: "Second" } })]);
  const trip: Trip = {
    id: "t",
    title: "Trip Plan",
    date: "2026-12-02",
    departMinutes: 600,
    originId: null,
    stops: [
      { id: "a", placeId: sample.id, plannedDurationMinutes: 60 },
      { id: "b", placeId: "ChIJSecondPlace_abcdefghij", plannedDurationMinutes: 30 },
    ],
    status: "draft",
    revision: 1,
  };
  it("routes stop to stop", () => {
    expect(routePlaceIds(trip)).toEqual([sample.id, "ChIJSecondPlace_abcdefghij"]);
    expect(legCount(trip)).toBe(1);
    expect(legTarget(trip, 0)).toBe(1);
  });
  it("schedules from the first stop", () => {
    const leg = { fromPlaceId: sample.id, toPlaceId: "ChIJSecondPlace_abcdefghij", geometry: { type: "LineString" as const, coordinates: [[0, 0], [1, 1]] }, distanceMeters: 1000, durationSeconds: 600, steps: [], status: "routed" as const };
    const s = computeSchedule(trip, { signature: "x", legs: [leg], provider: "Google Routes API", source: "live", computedAt: "now" })!;
    expect(s.entries.map((e) => e.arriveMinutes)).toEqual([600, 670]);
    expect(s.returnMinutes).toBe(700);
  });
});
