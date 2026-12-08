/**
 * Plan check — one call that the UI uses to get feasibility + per-person cost for the trip on screen.
 * Times come only from the real route (never from straight lines); without a route the time checks
 * report "unknown" while cost and booking checks still run.
 */
import { practicalInfo } from "@/data/practical-info";
import { legCount } from "@/features/trip-editing/operations";
import { estimateTripCost, money, type StopCost, type TripCost } from "@/services/planning/intelligence/budget";
import { validateTrip } from "@/services/planning/intelligence/feasibility";
import type { FeasibilityIssue, TripContext, TripFeasibility } from "@/types/constraints";
import type { RouteResult, Trip } from "@/types/trip";

export type PlanCheck = { feasibility: TripFeasibility; cost: TripCost };

export function planCheck(trip: Trip, route: RouteResult | undefined, ctx: TripContext | null): PlanCheck {
  const legs = route && route.legs.length === legCount(trip) ? route.legs.map((l) => l.durationSeconds / 60) : null;
  return { feasibility: validateTrip(trip, legs, ctx ?? undefined, "route"), cost: estimateTripCost(trip, ctx ?? undefined) };
}

const SEVERITY = { blocker: 3, warning: 2, info: 1 } as const;

/** The single most important issue for a stop (collapsed cards show only this one). */
export function stopIssue(f: TripFeasibility, stopId: string): FeasibilityIssue | undefined {
  return f.issues.filter((i) => i.stopId === stopId).sort((a, b) => SEVERITY[b.severity] - SEVERITY[a.severity])[0];
}

/** A few words for a collapsed card. */
export function shortIssue(i: FeasibilityIssue): string {
  switch (i.code) {
    case "late_for_required":
      return /about (\d+) min/.exec(i.message)?.[1] ? `About ${/about (\d+) min/.exec(i.message)![1]} min late` : "Running late";
    case "closed_on_arrival":
      return "May be closed when you arrive";
    case "near_closing":
      return "Close to closing time";
    case "delay_risk":
      return "Long queues could delay you";
    case "booking_required":
      return "Booking required";
    case "booking_recommended":
      return "Booking recommended";
    case "over_budget":
      return i.message.startsWith("Your") ? "Over your budget" : `Over ${i.message.split("'s")[0]}'s budget`;
    case "required_missing_time":
      return "Time needed";
    default:
      return i.message;
  }
}

/** "$35–45/person", "Free", or undefined when the price is unknown. */
export function perPersonLabel(sc: StopCost | undefined): string | undefined {
  if (!sc || sc.confidence === "unknown") return undefined;
  const r = { min: Math.round(sc.perPerson.min), max: Math.round(sc.perPerson.max) };
  if (r.max === 0) return "Free";
  return `${money(r)}/person`;
}

/** Compact budget line: one figure when everyone pays the same, otherwise the range across travelers. */
export function spendLabel(c: TripCost): string {
  if (c.confidence === "unknown") return "Estimated spend: unknown (no price data)";
  const r = c.perPersonRange;
  const fig = r.min === r.max ? `$${r.min}` : `$${r.min}–${r.max}`;
  return c.uniform ? `Estimated spend: ${fig}/person` : `Estimated spend: ${fig} per person (varies by traveler)`;
}

export function bookingUrl(placeId: string): string | undefined {
  return practicalInfo(placeId).bookingUrl?.value;
}
