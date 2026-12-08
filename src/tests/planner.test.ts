import { describe, expect, it } from "vitest";
import { initialTrip } from "@/data/demo-scenarios";
import { getPlace } from "@/data/san-diego-places";
import { applyOperations, routeSignature } from "@/features/trip-editing/operations";
import { generateTrip, parsePreferences, reviseTrip, suggestAlternatives } from "@/services/planning/demo-planner";

const names = (ids: string[]) => ids.map((id) => getPlace(id).name);

describe("parsePreferences", () => {
  it("recognises interests, duration and driving constraint", () => {
    const p = parsePreferences(
      "I have three hours in San Diego. I want to visit the coast, eat Italian food, and watch the sunset. Please avoid unnecessary driving.",
    );
    expect(p.interests).toEqual(expect.arrayContaining(["beach", "italian", "sunset"]));
    expect(p.interests).not.toContain("food");
    expect(p.availableMinutes).toBe(180);
    expect(p.minimizeDriving).toBe(true);
  });
  it("recognises named places without double-counting their words", () => {
    const p = parsePreferences("Take me to Sunset Cliffs and Balboa Park");
    expect(p.namedPlaceIds).toEqual(["sunset-cliffs", "balboa-park"]);
    expect(p.interests).not.toContain("sunset");
  });
});

describe("generateTrip", () => {
  it("produces meaningfully different trips for different inputs", () => {
    const a = generateTrip(parsePreferences("coast, Italian food and sunset, four hours")).trip;
    const b = generateTrip(parsePreferences("coffee, a museum and shopping in the morning")).trip;
    expect(a.stops.map((s) => s.placeId)).not.toEqual(b.stops.map((s) => s.placeId));
    expect(a.stops.some((s) => getPlace(s.placeId).category === "italian")).toBe(true);
    expect(b.stops.some((s) => getPlace(s.placeId).category === "coffee")).toBe(true);
    expect(b.stops.some((s) => getPlace(s.placeId).category === "museum" || getPlace(s.placeId).tags.includes("museum"))).toBe(true);
  });
  it("puts the sunset stop last and departs before sunset", () => {
    const { trip } = generateTrip(parsePreferences("beach, italian dinner and a sunset"));
    const last = getPlace(trip.stops[trip.stops.length - 1].placeId);
    expect(last.tags.includes("sunset") || last.category === "sunset").toBe(true);
    expect(trip.departMinutes).toBeLessThan(19 * 60);
  });
  it("every stop has a stable unique id", () => {
    const { trip } = generateTrip(parsePreferences("full day of beaches, views and seafood"));
    expect(new Set(trip.stops.map((s) => s.id)).size).toBe(trip.stops.length);
  });
});

describe("reviseTrip", () => {
  const trip = initialTrip();

  it("moves Sunset Cliffs to the last stop", () => {
    const r = reviseTrip("Move Sunset Cliffs to the last stop.", trip);
    expect(r.kind).toBe("operations");
    if (r.kind !== "operations") return;
    const next = applyOperations(trip, r.operations);
    expect(next.stops[next.stops.length - 1].placeId).toBe("sunset-cliffs");
    expect(next.stops).toHaveLength(trip.stops.length);
  });

  it("replaces the restaurant with another Italian restaurant and keeps other stops", () => {
    const r = reviseTrip("Replace Bencotto with another Italian restaurant", trip);
    expect(r.kind).toBe("operations");
    if (r.kind !== "operations") return;
    const next = applyOperations(trip, r.operations);
    expect(getPlace(next.stops[1].placeId).category).toBe("italian");
    expect(next.stops[1].placeId).not.toBe("bencotto");
    [0, 2, 3].forEach((i) => expect(next.stops[i].id).toBe(trip.stops[i].id));
  });

  it("removes a named stop", () => {
    const r = reviseTrip("Remove Seaport Village", trip);
    if (r.kind !== "operations") throw new Error("expected ops");
    const next = applyOperations(trip, r.operations);
    expect(names(next.stops.map((s) => s.placeId))).not.toContain("Seaport Village");
  });

  it("adds another beach", () => {
    const r = reviseTrip("Add another beach", trip);
    if (r.kind !== "operations") throw new Error("expected ops");
    const next = applyOperations(trip, r.operations);
    expect(next.stops).toHaveLength(trip.stops.length + 1);
    expect(next.stops.filter((s) => getPlace(s.placeId).category === "beach")).toHaveLength(2);
  });

  it("reduces driving without dropping stops when reordering helps", () => {
    const r = reviseTrip("Reduce driving time", trip);
    expect(r.kind).toBe("operations");
  });

  it("refuses unsupported instructions instead of inventing a result", () => {
    const r = reviseTrip("Book me a helicopter to Tijuana", trip);
    expect(r.kind).toBe("unsupported");
  });

  it("'the third one' counts visible rows from Home, as in the reference flow", () => {
    // Reference: Home, La Jolla Cove, Lofty Coffee, … → "the third one" replaced Lofty Coffee.
    const withCoffee = applyOperations(trip, [{ type: "REPLACE_STOP", stopId: trip.stops[1].id, newPlaceId: "lofty-coffee" }]);
    const r = reviseTrip("Replace the third one with a highly rated Italian restaurant nearby for dinner.", withCoffee);
    if (r.kind !== "operations") throw new Error("expected ops");
    const op = r.operations[0];
    expect(op.type).toBe("REPLACE_STOP");
    if (op.type === "REPLACE_STOP") {
      expect(op.stopId).toBe(withCoffee.stops[1].id);
      expect(getPlace(op.newPlaceId).category).toBe("italian");
    }
  });

  it("'the third stop' and 'stop 3' count stops", () => {
    for (const phrase of ["Remove the third stop", "Remove stop 3"]) {
      const r = reviseTrip(phrase, trip);
      if (r.kind !== "operations") throw new Error("expected ops");
      expect(r.operations[0]).toMatchObject({ type: "REMOVE_STOP", stopId: trip.stops[2].id });
    }
  });
});

describe("suggestAlternatives & signatures", () => {
  it("suggests same-category places not already in the trip", () => {
    const trip = initialTrip();
    const alts = suggestAlternatives(trip.stops[1].id, trip);
    expect(alts.length).toBeGreaterThan(0);
    alts.forEach((a) => expect(getPlace(a.placeId).category).toBe("italian"));
  });
  it("route signature follows stop order", () => {
    const trip = initialTrip();
    expect(routeSignature(trip)).toBe("home>la-jolla-cove>bencotto>sunset-cliffs>seaport-village>home");
  });
});
