/**
 * "Less driving" as a measurable objective: whole-route comparison, rating vs detour trade-off,
 * explicit order kept; and the parking recommendation rules.
 */
import { describe, expect, it } from "vitest";
import { recommendParking } from "@/data/parking";
import { roadDrive } from "@/data/drive-times";
import { generateTrip, parsePreferences, suggestAlternatives } from "@/services/planning/demo-planner";
import { optimizeSequence, rankingWeights, type DriveFn, type Layer } from "@/services/planning/intelligence/route-optimizer";
import type { ParkingOption } from "@/types/experience";

/** Fixture road network (minutes), illustrative values only: Home → Airport → coffee → Lunch → Home. */
const MIN: Record<string, number> = {
  "home>airport": 8,
  "airport>famous": 14, "famous>lunch": 14, // A: 4.8★, an 18-min detour
  "airport>near": 4, "near>lunch": 6, //       B: 4.6★, 4 min extra
  "airport>poor": 3, "poor>lunch": 5, //       C: 3.4★, 2 min extra
  "airport>lunch": 6,
  "lunch>home": 7,
};
const drive: DriveFn = (a, b) => {
  const m = MIN[`${a}>${b}`] ?? MIN[`${b}>${a}`] ?? 30;
  return { minutes: m, km: m * 0.8, source: "road" };
};
const layers: Layer[] = [
  { role: "Pickup", candidates: [{ id: "airport", name: "Airport" }] },
  {
    role: "Coffee",
    candidates: [
      { id: "famous", name: "Famous Roasters", rating: 4.8 },
      { id: "near", name: "Corner Coffee", rating: 4.6 },
      { id: "poor", name: "Quick Cup", rating: 3.4 },
    ],
  },
  { role: "Lunch", candidates: [{ id: "lunch", name: "Lunch" }] },
];

describe("G · coffee after the airport: famous-but-far vs near-and-good vs near-but-poor", () => {
  it("less driving picks the well-rated place near the route", () => {
    const r = optimizeSequence("home", layers, "home", drive, rankingWeights({ lessDriving: true, goodRatings: true }));
    expect(r.ids[1]).toBe("near");
    const coffee = r.diagnostics.layers[1];
    expect(coffee.candidates.find((c) => c.id === "famous")!.detourMinutes).toBe(22);
    expect(coffee.candidates.find((c) => c.id === "near")!.detourMinutes).toBe(4);
    expect(coffee.why).toMatch(/Corner Coffee/);
  });
  it("a poorly rated place never wins only for being closest", () => {
    for (const lessDriving of [true, false]) {
      const r = optimizeSequence("home", layers, "home", drive, rankingWeights({ lessDriving }));
      expect(r.ids[1]).not.toBe("poor");
    }
  });
  it("evaluates every combination and reports the rating-only baseline", () => {
    const r = optimizeSequence("home", layers, "home", drive, rankingWeights({ lessDriving: true }));
    expect(r.diagnostics.exhaustive).toBe(true);
    expect(r.diagnostics.evaluated).toBe(3);
    expect(r.diagnostics.ratingOnly.ids[1]).toBe("famous");
    expect(r.diagnostics.chosen.driveMinutes).toBeLessThan(r.diagnostics.ratingOnly.driveMinutes);
  });
  it("optimises the whole route, not the next stop: a coffee near the airport but far from lunch loses", () => {
    const d: DriveFn = (a, b) => {
      const t: Record<string, number> = { "home>airport": 8, "airport>x": 2, "x>lunch": 25, "airport>y": 5, "y>lunch": 5, "lunch>home": 7 };
      const m = t[`${a}>${b}`] ?? t[`${b}>${a}`] ?? 30;
      return { minutes: m, km: m, source: "road" };
    };
    const L: Layer[] = [
      { role: "Pickup", candidates: [{ id: "airport", name: "Airport" }] },
      { role: "Coffee", candidates: [{ id: "x", name: "X", rating: 4.6 }, { id: "y", name: "Y", rating: 4.6 }] },
      { role: "Lunch", candidates: [{ id: "lunch", name: "Lunch" }] },
    ];
    const r = optimizeSequence("home", L, "home", d, rankingWeights({ lessDriving: true }));
    expect(r.ids[1]).toBe("y");
    expect(r.diagnostics.nearestNext.ids[1]).toBe("x"); // the greedy choice
    expect(r.diagnostics.chosen.driveMinutes).toBeLessThan(r.diagnostics.nearestNext.driveMinutes);
  });
});

describe("F · less driving on the real catalogue (measured OSRM road times)", () => {
  const Q = "Pick up my friend at San Diego International Airport, get coffee, have lunch, visit the beach, and have seafood for dinner. Low budget, less driving, and good ratings.";
  const r = generateTrip(parsePreferences(Q));
  const d = r.diagnostics!;

  it("keeps every requested step in the user's order", () => {
    expect(r.trip.stops.map((s) => s.role)).toEqual(["Pickup", "Coffee", "Lunch", "Beach", "Seafood dinner"]);
  });
  it("compares hundreds of complete routes with road times", () => {
    expect(r.preferences.preferHighRating).toBe(true);
    expect(d.legSource).toBe("road");
    expect(d.evaluated).toBeGreaterThanOrEqual(100);
  });
  it("drives clearly less than choosing by rating, and within a few minutes of the shortest route", () => {
    expect(d.chosen.driveMinutes).toBeLessThan(d.ratingOnly.driveMinutes - 10);
    const shortest = Math.min(...d.layers.flatMap((l) => l.candidates.map((c) => c.bestRouteDriveMinutes ?? Infinity)));
    expect(d.chosen.driveMinutes - shortest).toBeLessThanOrEqual(5);
  });
  it("removing only 'less driving' from the same request gives a longer drive", () => {
    const relaxed = generateTrip(parsePreferences(Q.replace("less driving, ", ""))).diagnostics!;
    expect(relaxed.chosen.driveMinutes).toBeGreaterThan(d.chosen.driveMinutes);
  });
  it("uses measured road drive times, not straight lines", () => {
    expect(roadDrive("san-airport", "james-coffee")!.minutes).toBeGreaterThan(3);
    expect(roadDrive("home", "coronado-beach")!.km).toBeGreaterThan(12); // the bridge, not 9 km over water
  });
  it("replacement suggestions rank by the extra road driving they add", () => {
    const alts = suggestAlternatives(r.trip.stops[1].id, r.trip, undefined, 6, r.context);
    expect(alts[0].reason).toMatch(/min of driving|no extra driving/);
  });
});

describe("E · parking recommendation rules", () => {
  const lot = (id: string, m: number, spaces: number | undefined, status: ParkingOption["availabilityStatus"] = "demo"): ParkingOption => ({
    id,
    placeId: id,
    name: id,
    named: true,
    coordinate: { lat: 32.72, lng: -117.17 },
    destinationPlaceId: "x",
    walkingDistanceMeters: m,
    walkingDurationSeconds: m,
    walkingSource: "route",
    availableSpaces: spaces,
    availabilityStatus: status,
    availabilitySource: "test",
    source: "test",
  });

  it("excludes a full lot, and a near-tie on walking goes to more spaces", () => {
    const r = recommendParking([lot("full", 60, 0), lot("b", 200, 5), lot("c", 210, 20)]);
    expect(r?.optionId).toBe("c");
    expect(r?.reason).toMatch(/More spaces/);
    expect(r?.reason).toMatch(/Demo data/);
  });
  it("a clearly shorter walk beats more spaces", () => {
    expect(recommendParking([lot("b", 120, 3), lot("c", 400, 40)])?.optionId).toBe("b");
  });
  it("verified availability outranks demo counts", () => {
    expect(recommendParking([lot("demo", 50, 30), lot("live", 300, 4, "live")])).toMatchObject({ optionId: "live", label: "Best Available" });
  });
  it("all full → no recommendation", () => {
    expect(recommendParking([lot("a", 50, 0), lot("b", 80, 0)])).toBeNull();
  });
});
