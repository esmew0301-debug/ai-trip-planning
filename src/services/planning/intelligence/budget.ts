/**
 * BudgetEstimator — per-person spending for a trip.
 *
 * - Personal costs (admission, meals, coffee) are charged to each participating traveler.
 * - Shared costs (parking, per-vehicle entry) are charged ONCE per stop and split equally among that
 *   stop's participants (the only split rule in the demo) — never multiplied by the group size.
 * - Every amount keeps its confidence; unknown prices are counted, not guessed.
 */
import { practicalInfo } from "@/data/practical-info";
import type { CostCategory, DataConfidence, Traveler, TripContext } from "@/types/constraints";
import type { Trip, TripStop } from "@/types/trip";
import { travelersOf } from "./preferences";

export type Range = { min: number; max: number };

export type StopCost = {
  stopId: string;
  placeId: string;
  /** What one participant pays for this stop (personal + their share of shared costs). */
  perPerson: Range;
  /** Shared (group) part before splitting. */
  shared: Range;
  /** Lowest confidence among the stop's cost lines; "unknown" when no price is known. */
  confidence: DataConfidence;
  byCategory: Partial<Record<CostCategory, Range>>;
  participants: string[];
};

export type TravelerSpend = { traveler: Traveler; spend: Range; budget?: number; remaining?: Range; over: "no" | "maybe" | "yes" };

export type TripCost = {
  stops: StopCost[];
  travelers: TravelerSpend[];
  group: Range;
  byCategory: Partial<Record<CostCategory, Range>>;
  /** Same spend for everyone? Then the UI may show one "$X/person" figure; otherwise a range. */
  uniform: boolean;
  perPersonRange: Range;
  unknownPriceStops: string[];
  confidence: DataConfidence;
};

const RANK: DataConfidence[] = ["unknown", "demo", "estimated", "user_provided", "verified"];
const weakest = (a: DataConfidence, b: DataConfidence) => (RANK.indexOf(a) <= RANK.indexOf(b) ? a : b);
const add = (a: Range | undefined, b: Range): Range => ({ min: (a?.min ?? 0) + b.min, max: (a?.max ?? 0) + b.max });

export function stopCost(stop: TripStop, travelerIds: string[]): StopCost {
  const info = practicalInfo(stop.placeId);
  const participants = stop.participants?.length ? stop.participants : travelerIds;
  const n = Math.max(1, participants.length);
  let personal: Range = { min: 0, max: 0 };
  let shared: Range = { min: 0, max: 0 };
  const byCategory: Partial<Record<CostCategory, Range>> = {};
  let confidence: DataConfidence = info.costs.length ? "verified" : "unknown";
  for (const c of info.costs) {
    confidence = weakest(confidence, c.confidence);
    const r = { min: c.min, max: c.max };
    if (c.per === "person") {
      personal = add(personal, r);
      byCategory[c.category] = add(byCategory[c.category], { min: r.min * n, max: r.max * n });
    } else {
      shared = add(shared, r);
      byCategory[c.category] = add(byCategory[c.category], r);
    }
  }
  return {
    stopId: stop.id,
    placeId: stop.placeId,
    perPerson: { min: personal.min + shared.min / n, max: personal.max + shared.max / n },
    shared,
    confidence,
    byCategory,
    participants,
  };
}

export function estimateTripCost(trip: Trip, ctx: TripContext | undefined): TripCost {
  const travelers = travelersOf(ctx);
  const ids = travelers.map((t) => t.id);
  const stops = trip.stops.map((s) => stopCost(s, ids));
  const spend = new Map<string, Range>(ids.map((id) => [id, { min: 0, max: 0 }]));
  let group: Range = { min: 0, max: 0 };
  const byCategory: Partial<Record<CostCategory, Range>> = {};
  let confidence: DataConfidence = "verified";
  for (const sc of stops) {
    for (const id of sc.participants) if (spend.has(id)) spend.set(id, add(spend.get(id), sc.perPerson));
    group = add(group, { min: sc.perPerson.min * sc.participants.length, max: sc.perPerson.max * sc.participants.length });
    for (const [k, v] of Object.entries(sc.byCategory)) byCategory[k as CostCategory] = add(byCategory[k as CostCategory], v!);
    if (sc.confidence !== "unknown") confidence = weakest(confidence, sc.confidence);
  }
  const rows: TravelerSpend[] = travelers.map((t) => {
    const s = round(spend.get(t.id)!);
    const b = t.budgetAmount;
    return {
      traveler: t,
      spend: s,
      budget: b,
      remaining: b !== undefined ? { min: b - s.max, max: b - s.min } : undefined,
      over: b === undefined ? "no" : s.min > b ? "yes" : s.max > b ? "maybe" : "no",
    };
  });
  const mins = rows.map((r) => r.spend.min);
  const maxs = rows.map((r) => r.spend.max);
  const unknownPriceStops = stops.filter((s) => s.confidence === "unknown").map((s) => s.stopId);
  return {
    stops,
    travelers: rows,
    group: round(group),
    byCategory,
    uniform: Math.min(...mins) === Math.max(...mins) && Math.min(...maxs) === Math.max(...maxs),
    perPersonRange: { min: Math.min(...mins), max: Math.max(...maxs) },
    unknownPriceStops,
    confidence: stops.every((s) => s.confidence === "unknown") ? "unknown" : confidence,
  };
}

function round(r: Range): Range {
  return { min: Math.round(r.min), max: Math.round(r.max) };
}

export const money = (r: Range) => (r.min === r.max ? `$${r.min}` : `$${r.min}–${r.max}`);

/** Typical per-person cost of a place (midpoint), for ranking. 0 for free, undefined if unknown. */
export function typicalCost(placeId: string, groupSize = 1): number | undefined {
  const info = practicalInfo(placeId);
  if (!info.costs.length) return undefined;
  return info.costs.reduce((a, c) => a + ((c.min + c.max) / 2) / (c.per === "group" ? Math.max(1, groupSize) : 1), 0);
}
