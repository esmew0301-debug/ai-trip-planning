/**
 * Parking intelligence, Scenic Drive, intent detection, sunset and traveler-aware recommendations.
 * Space counts here are the labelled demo provider or hand-built fixtures — never live data.
 */
import { describe, expect, it } from "vitest";
import { DemoAvailability, UnknownAvailability, availabilityText, parkingOptions, recommendParking } from "@/data/parking";
import { getPlace } from "@/data/san-diego-places";
import { goodToKnow, suitability } from "@/data/facilities";
import { AVOID_MOTORWAY, applyOperations, makeStop, routePlaceIds, scheduleFromLegs } from "@/features/trip-editing/operations";
import { sunsetMinutes } from "@/lib/sun";
import { generateTrip, parsePreferences, reviseTrip } from "@/services/planning/demo-planner";
import { emptyContext, parseContext } from "@/services/planning/intelligence/preferences";
import { chooseCorridors, classifyIntent, corridorMinutes, generateScenicDrive, reviseScenic } from "@/services/planning/scenic-planner";
import type { ParkingOption } from "@/types/experience";
import type { Trip } from "@/types/trip";

const opt = (id: string, m: number, spaces: number | undefined, status: ParkingOption["availabilityStatus"] = "demo"): ParkingOption =>
  ({
    id,
    placeId: id,
    name: id,
    named: true,
    coordinate: { lat: 32.7, lng: -117.1 },
    destinationPlaceId: "x",
    walkingDistanceMeters: m,
    walkingDurationSeconds: Math.round(m / 1.25),
    walkingSource: "route",
    availableSpaces: spaces,
    availabilityStatus: status,
    availabilitySource: status,
    source: "test",
  }) as ParkingOption;

describe("parking recommendation", () => {
  it("1 · never recommends a full lot, even the closest", () => {
    const r = recommendParking([opt("near-full", 100, 0), opt("far", 400, 6)]);
    expect(r?.optionId).toBe("far");
  });
  it("2 · prefers the shortest walk among lots with spaces", () => {
    const r = recommendParking([opt("a", 500, 20), opt("b", 200, 3), opt("c", 350, 10)]);
    expect(r?.optionId).toBe("b");
    expect(r?.label).toBe("Demo Recommended");
  });
  it("near-tie (within 10%) → more spaces wins", () => {
    const r = recommendParking([opt("a", 300, 2), opt("b", 320, 18)]);
    expect(r?.optionId).toBe("b");
  });
  it("live/reported counts → 'Best Available'", () => {
    const r = recommendParking([opt("a", 300, 4, "live"), opt("b", 100, 9, "demo")]);
    expect(r).toMatchObject({ optionId: "a", label: "Best Available" });
  });
  it("3 · unknown availability → 'Closest Walk' and labelled unknown", () => {
    const opts = parkingOptions("balboa-park", UnknownAvailability);
    const r = recommendParking(opts);
    expect(r?.label).toBe("Closest Walk");
    expect(opts.every((o) => availabilityText(o) === "Availability unknown")).toBe(true);
  });
  it("all full → no recommendation", () => {
    expect(recommendParking([opt("a", 100, 0), opt("b", 200, 0)])).toBeNull();
  });
  it("demo counts are deterministic and labelled", () => {
    const a = parkingOptions("balboa-park", DemoAvailability);
    const b = parkingOptions("balboa-park", DemoAvailability);
    expect(a.map((o) => o.availableSpaces)).toEqual(b.map((o) => o.availableSpaces));
    expect(a.every((o) => availabilityText(o).endsWith("Demo data"))).toBe(true);
  });
  it("4 · assigned parking: the drive goes to the lot and the walk is scheduled", () => {
    const base = generateTrip(parsePreferences("Balboa Park this morning")).trip;
    const stop = base.stops.find((s) => s.placeId === "balboa-park") ?? base.stops[0];
    const o = parkingOptions(stop.placeId)[0];
    expect(o).toBeDefined();
    const parking = { optionId: o.id, placeId: o.placeId, name: o.name, walkMeters: 300, walkSeconds: 240, walkSource: "route" as const };
    const t = applyOperations(base, [{ type: "SET_PARKING", stopId: stop.id, parking }]);
    expect(routePlaceIds(t)).toContain(o.placeId);
    expect(routePlaceIds(t)).not.toContain(stop.placeId);
    const legs = routePlaceIds(t).slice(1).map(() => 10);
    const withWalk = scheduleFromLegs(t, legs);
    const without = scheduleFromLegs(base, legs);
    const i = t.stops.findIndex((s) => s.id === stop.id);
    expect(withWalk.entries[i].arriveMinutes - without.entries[i].arriveMinutes).toBe(4);
  });
});

describe("intent detection", () => {
  it.each([
    ["Find parking near Balboa Park", "parking"],
    ["Where can I park near the zoo?", "parking"],
    ["Take me on a 90 minute coastal drive", "scenic"],
    ["A scenic city drive at night", "scenic"],
    ["Coffee, a museum and lunch this morning", "plan"],
  ])("%s → %s", (text, intent) => expect(classifyIntent(text)).toBe(intent));
});

describe("sunset", () => {
  it("is computed per date (NOAA), not hard-coded", () => {
    expect(Math.abs(sunsetMinutes("2026-07-29") - (19 * 60 + 50))).toBeLessThanOrEqual(2);
    expect(Math.abs(sunsetMinutes("2026-12-03") - (16 * 60 + 43))).toBeLessThanOrEqual(2);
  });
});

describe("Scenic Drive", () => {
  const prefs = (t: string) => parsePreferences(t);
  const gen = (t: string) => generateScenicDrive(t, prefs(t), { date: "2026-07-29" }).trip;

  it("5 · coastal 90 min → curated coastal corridors near the target", () => {
    const t = gen("Take me on a 90 minute coastal drive");
    expect(t.mode).toBe("scenic");
    expect(t.scenic?.category).toBe("coastal");
    const m = corridorMinutes(t.scenic!.corridorIds).minutes;
    expect(Math.abs(m - 90)).toBeLessThanOrEqual(15);
    expect(t.scenic!.highlights.length).toBeLessThanOrEqual(4);
  });
  it("6 · city drive uses city corridors", () => {
    const t = gen("A scenic drive through the city");
    expect(t.scenic?.category).toBe("city");
    expect(t.scenic?.corridorIds).toContain("embarcadero");
  });
  it("shorter picks fewer minutes", () => {
    const long = chooseCorridors("coastal", 90, {});
    const short = chooseCorridors("coastal", 45, {});
    expect(short.est).toBeLessThan(long.est);
  });
  it("7 · 'avoid highways' sets the routing option in the signature", () => {
    const t = gen("Take me on a 60 minute coastal drive");
    const r = reviseScenic("Avoid highways", t);
    expect(r?.kind).toBe("operations");
    const next = applyOperations(t, (r as Extract<typeof r, { kind: "operations" }>).operations);
    expect(next.scenic?.avoidHighways).toBe(true);
    expect(routePlaceIds(next).at(-1)).toBe(AVOID_MOTORWAY);
  });
  it("coffee halfway adds one short coffee stop", () => {
    const t = gen("Take me on a 60 minute coastal drive");
    const r = reviseScenic("Add a coffee stop halfway", t)!;
    expect(r.kind).toBe("operations");
    const next = applyOperations(t, (r as Extract<typeof r, { kind: "operations" }>).operations);
    const added = next.stops.filter((s) => !t.stops.some((x) => x.id === s.id));
    expect(added).toHaveLength(1);
    expect(getPlace(added[0].placeId).category).toBe("coffee");
    expect(added[0].plannedDurationMinutes).toBe(20);
  });
  it("finish near the hotel asks instead of guessing", () => {
    const t = gen("Take me on a 60 minute coastal drive");
    expect(reviseScenic("Finish near my hotel", t)?.kind).toBe("answer");
  });
});

describe("traveler-aware recommendations", () => {
  const ctxOf = (text: string) => parseContext(text, emptyContext(), () => undefined).context;

  it("A · needs inferred from text (toddler, dog) and remembered", () => {
    const c = ctxOf("Find a restaurant for us, we have a toddler and our dog");
    expect(c.needs).toMatchObject({ toddler: true, dog: true });
  });
  it("unknown facts are 'Not confirmed', never assumed", () => {
    const facts = goodToKnow(getPlace("seaport-village"), { dog: true });
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.length).toBeLessThanOrEqual(3);
    for (const f of facts) if (f.confidence === "unknown") expect(f.ok).toBeUndefined();
  });
  it("a confirmed conflict scores below a confirmed fit", () => {
    const needs = { dog: true };
    const scores = ["taco-stand", "point-loma-seafoods", "bencotto"].map((id) => suitability(getPlace(id), needs).score);
    expect(Math.max(...scores)).toBeGreaterThan(Math.min(...scores));
  });
  it("D · replacing a restaurant keeps the dog requirement", () => {
    const { trip, context } = generateTrip(parsePreferences("Find a restaurant, we have our dog"), undefined, ctxOf("we have our dog"));
    const meal = trip.stops[0];
    const r = reviseTrip(`Find another restaurant instead of ${getPlace(meal.placeId).name}`, trip, context);
    expect(r.kind).toBe("operations");
    const next = applyOperations(trip, (r as Extract<typeof r, { kind: "operations" }>).operations);
    const placeId = next.stops[0].placeId;
    expect(placeId).not.toBe(meal.placeId);
    expect(suitability(getPlace(placeId), { dog: true }).conflicts).toHaveLength(0);
  });
  it("E · a question is answered without changing the trip", () => {
    const { trip, context } = generateTrip(parsePreferences("Point Loma Seafoods for lunch"));
    const r = reviseTrip("Is it dog friendly?", trip as Trip, context);
    expect(r.kind).toBe("answer");
  });
});

it("makeStop is still usable for manual adds", () => {
  expect(makeStop("bencotto").placeId).toBe("bencotto");
});
