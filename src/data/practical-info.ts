/**
 * Practical planning facts: admission, booking, parking and queue scenarios.
 *
 * TRUTHFULNESS
 * - Every number here is a DEMO FIXTURE for the offline preview ("demo" confidence) unless stated.
 *   None of it is a live price, live availability or a live queue measurement.
 * - Official websites are given as plain external links to the venue's own site. They were not
 *   checked against live ticket inventory; the UI says "official site", never "book now".
 * - Free outdoor places have no entry queue: that is an assumption ("estimated"), not a measurement.
 * - Live Google places get only what Google provides (price level → estimated meal range); every
 *   other field is "unknown".
 */
import { findPlace } from "@/data/san-diego-places";
import type { CostItem, PracticalInfo, Sourced, WaitEstimate } from "@/types/constraints";
import type { Place } from "@/types/place";

const DEMO = "Demo fixture (offline preview)";
const CHECKED = "2026-07-01";

const demo = <T,>(value: T, note?: string): Sourced<T> => ({ value, confidence: "demo", source: DEMO, checkedAt: CHECKED, ...(note ? { note } : {}) });
const unknown = <T,>(note?: string): Sourced<T> => ({ confidence: "unknown", source: "No data source", ...(note ? { note } : {}) });
const noQueue: Sourced<WaitEstimate> = {
  value: { low: 0, expected: 0, high: 0 },
  confidence: "estimated",
  source: "Planning assumption: open-access outdoor space, no entry queue",
};
const cost = (category: CostItem["category"], label: string, per: CostItem["per"], min: number, max = min): CostItem => ({
  category,
  label,
  per,
  min,
  max,
  confidence: "demo",
  source: DEMO,
});
const official = (url: string): Sourced<string> => ({
  value: url,
  confidence: "demo",
  source: "Venue's official website (link only — availability not checked)",
  checkedAt: CHECKED,
});

const free = (parking?: [number, number], extra: Partial<PracticalInfo> = {}): PracticalInfo => ({
  ticketRequired: demo(false),
  reservation: demo("NOT_REQUIRED"),
  ticketAvailability: { confidence: "unknown", source: "Not applicable — free entry" },
  costs: [cost("admission", "Free entry", "person", 0), ...(parking ? [cost("parking", "Parking (per vehicle)", "group", parking[0], parking[1])] : [])],
  wait: noQueue,
  ...extra,
});

/** Demo practical facts, keyed by catalogue place id. */
const FIXTURES: Record<string, PracticalInfo> = {
  "la-jolla-cove": free([0, 10], { accessMinutes: 10 }),
  "childrens-pool": free([0, 10], { accessMinutes: 5 }),
  "sunset-cliffs": free([0, 0]),
  "coronado-beach": free([0, 0]),
  "la-jolla-shores": free([0, 0]),
  "pacific-beach": free([0, 10]),
  "ocean-beach-pier": free([0, 0]),
  "mount-soledad": free([0, 0]),
  "shelter-island": free([0, 0]),
  "balboa-park": free([0, 0], { costs: [cost("admission", "Grounds free · museums charge separately", "person", 0), cost("parking", "Parking (per vehicle)", "group", 0)] }),
  "old-town": free([0, 0]),
  "seaport-village": free([10, 20]),
  gaslamp: free([10, 25]),
  "liberty-station": free([0, 0]),
  "fashion-valley": free([0, 0]),
  "torrey-pines": free([15, 25], { costs: [cost("admission", "Free entry on foot", "person", 0), cost("parking", "Reserve parking lot (per vehicle)", "group", 15, 25)] }),
  cabrillo: {
    ticketRequired: demo(true, "Entry fee is charged per vehicle"),
    reservation: demo("NOT_REQUIRED"),
    bookingUrl: official("https://www.nps.gov/cabr/"),
    ticketAvailability: { confidence: "unknown", source: "No ticketing integration" },
    costs: [cost("admission", "Vehicle entry fee", "group", 20)],
    wait: { value: { low: 0, expected: 5, high: 15 }, confidence: "demo", source: `${DEMO} — entrance-gate queue scenario` },
  },
  "uss-midway": {
    ticketRequired: demo(true),
    reservation: demo("RECOMMENDED", "Buying ahead is suggested on busy days"),
    bookingUrl: official("https://www.midway.org/"),
    ticketAvailability: { confidence: "unknown", source: "No ticketing integration — check the official site" },
    costs: [cost("admission", "Admission", "person", 35, 45), cost("parking", "Nearby parking (per vehicle)", "group", 10, 25)],
    wait: { value: { low: 5, expected: 15, high: 40 }, confidence: "demo", source: `${DEMO} — ticket & boarding queue scenario` },
    accessMinutes: 10,
  },
  "san-diego-zoo": {
    ticketRequired: demo(true),
    reservation: demo("RECOMMENDED", "Buying ahead is suggested; tickets may be date-specific"),
    bookingUrl: official("https://zoo.sandiegozoo.org/"),
    ticketAvailability: { confidence: "unknown", source: "No ticketing integration — check the official site" },
    costs: [cost("admission", "Admission", "person", 70, 80), cost("parking", "Zoo parking (per vehicle)", "group", 0)],
    wait: { value: { low: 10, expected: 25, high: 50 }, confidence: "demo", source: `${DEMO} — entry queue scenario` },
    accessMinutes: 10,
  },
  "san-airport": {
    ticketRequired: demo(false),
    reservation: demo("NOT_REQUIRED"),
    ticketAvailability: { confidence: "unknown", source: "Not applicable" },
    costs: [cost("parking", "Curbside pickup — no parking fee assumed", "group", 0)],
    wait: { value: { low: 0, expected: 10, high: 40 }, confidence: "estimated", source: "Planning assumption: curb wait after the pickup time (bags, delays) — no flight data" },
  },
};

/** Restaurants & cafés: the catalogue's "$NN / Person" note becomes a demo meal range. */
function mealCosts(p: Place): CostItem[] {
  const m = /(\d+)\s*\$/.exec(p.priceNote ?? "") ?? /\$\s*(\d+)/.exec(p.priceNote ?? "");
  const category: CostItem["category"] = p.category === "coffee" ? "coffee" : "meal";
  if (m) {
    const v = parseInt(m[1], 10);
    return [cost(category, category === "coffee" ? "Coffee & snack" : "Meal", "person", Math.round(v * 0.8), v)];
  }
  return [];
}

/** Google price level → rough meal range. Labelled "estimated", never a menu price. */
const PRICE_LEVEL: Record<string, [number, number]> = {
  PRICE_LEVEL_FREE: [0, 0],
  PRICE_LEVEL_INEXPENSIVE: [10, 20],
  PRICE_LEVEL_MODERATE: [20, 40],
  PRICE_LEVEL_EXPENSIVE: [40, 75],
  PRICE_LEVEL_VERY_EXPENSIVE: [75, 150],
};

const FOOD = new Set(["italian", "restaurant", "coffee"]);

/** PlaceFeasibility input: the practical facts for one place, with provenance on every field. */
export function practicalInfo(placeOrId: Place | string): PracticalInfo {
  const p = typeof placeOrId === "string" ? findPlace(placeOrId) : placeOrId;
  if (!p) return unknownInfo();
  if (p.source !== "google" && FIXTURES[p.id]) return FIXTURES[p.id];
  if (p.source !== "google" && FOOD.has(p.category)) {
    const popular = (p.rating ?? 0) >= 4.7 && p.category !== "coffee";
    return {
      ticketRequired: demo(false),
      reservation: demo(popular ? "RECOMMENDED" : "NOT_REQUIRED", popular ? "Popular at dinner time" : undefined),
      ticketAvailability: { confidence: "unknown", source: "No reservation integration" },
      costs: mealCosts(p),
      wait:
        p.category === "coffee"
          ? { value: { low: 0, expected: 5, high: 15 }, confidence: "demo", source: `${DEMO} — counter queue scenario` }
          : { value: popular ? { low: 0, expected: 15, high: 40 } : { low: 0, expected: 5, high: 20 }, confidence: "demo", source: `${DEMO} — table wait scenario` },
    };
  }
  if (p.source === "google") {
    const info = unknownInfo();
    const lvl = p.priceLevel ? PRICE_LEVEL[p.priceLevel] : undefined;
    if (lvl && FOOD.has(p.category))
      info.costs = [{ category: p.category === "coffee" ? "coffee" : "meal", label: "Meal (from Google price level)", per: "person", min: lvl[0], max: lvl[1], confidence: "estimated", source: "Estimated from Google Places price level" }];
    if (p.websiteUri) info.bookingUrl = { value: p.websiteUri, confidence: "verified", source: "Website listed on Google Maps (availability not checked)" };
    return info;
  }
  return unknownInfo();
}

function unknownInfo(): PracticalInfo {
  return {
    ticketRequired: unknown(),
    reservation: unknown("Check the venue before you go"),
    ticketAvailability: unknown(),
    costs: [],
    wait: unknown("No queue data — add your own estimate if it matters"),
  };
}

export const CONFIDENCE_LABEL: Record<string, string> = {
  verified: "Verified",
  reported: "Reported",
  estimated: "Estimate",
  user_provided: "You entered",
  demo: "Demo data",
  unknown: "Unknown",
};
