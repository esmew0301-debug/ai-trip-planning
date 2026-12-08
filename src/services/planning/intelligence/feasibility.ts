/**
 * TripConstraintValidator — is this itinerary realistically doable?
 *
 * Checks each stop against hours (start of visit, not arrival), fixed times of required stops,
 * booking needs, individual budgets and a high-delay queue scenario, then rolls the result up into
 * feasible / warning / infeasible / unknown. Times come from the real route when available,
 * otherwise from the planner's estimate (stated as such). Uncertain data is never upgraded to fact.
 */
import { practicalInfo } from "@/data/practical-info";
import { findPlace, getPlace } from "@/data/san-diego-places";
import { scheduleFromLegs, type Schedule } from "@/features/trip-editing/operations";
import { formatClock } from "@/lib/time";
import type { FeasibilityIssue, FeasibilityStatus, TripContext, TripFeasibility } from "@/types/constraints";
import type { Trip, TripStop } from "@/types/trip";
import { suitability } from "@/data/facilities";
import { estimateTripCost, money } from "./budget";

/** Extra minutes beyond the planned queue in the high-delay scenario (labelled estimates only). */
export function highDelayExtra(stop: TripStop): number {
  const w = practicalInfo(stop.placeId).wait;
  if (!w.value || w.confidence === "unknown") return 0;
  return Math.max(0, w.value.high - (stop.queueMinutes ?? w.value.expected));
}

export type WaitScenarios = { low: number; expected: number; high: number; confidence: string; source: string } | null;

export function waitScenarios(stop: TripStop): WaitScenarios {
  const w = practicalInfo(stop.placeId).wait;
  if (stop.queueSource === "user" && stop.queueMinutes !== undefined)
    return { low: stop.queueMinutes, expected: stop.queueMinutes, high: stop.queueMinutes, confidence: "user_provided", source: "You entered it" };
  if (!w.value || w.confidence === "unknown") return null;
  return { ...w.value, confidence: w.confidence, source: w.source };
}

const ORDER: Record<FeasibilityStatus, number> = { feasible: 0, unknown: 1, warning: 2, infeasible: 3 };

/**
 * @param legMinutes drive minutes per leg (route or estimate); null = no timing at all.
 * @param timing where legMinutes came from.
 */
export function validateTrip(trip: Trip, legMinutes: number[] | null, ctx: TripContext | undefined, timing: "route" | "estimate" = "route"): TripFeasibility {
  const issues: FeasibilityIssue[] = [];
  if (!trip.stops.length) return { status: "feasible", issues, timing: "none" };
  const nameOf = (s: TripStop) => findPlace(s.placeId)?.shortName ?? findPlace(s.placeId)?.name ?? "This stop";

  // —— booking, prices ——
  for (const s of trip.stops) {
    const info = practicalInfo(s.placeId);
    const r = info.reservation;
    if (r.value === "REQUIRED")
      issues.push({ code: "booking_required", severity: "warning", stopId: s.id, message: `${nameOf(s)}: advance booking required — availability not confirmed.`, actions: ["booking_link", "replace", "keep"] });
    else if (r.value === "RECOMMENDED")
      issues.push({ code: "booking_recommended", severity: "info", stopId: s.id, message: `${nameOf(s)}: booking recommended — availability not confirmed.`, actions: ["booking_link", "keep"] });
    if (s.constraint?.purpose === "pickup" || s.constraint?.purpose === "dropoff") {
      if (s.constraint.scheduledMinutes === undefined)
        issues.push({ code: "required_missing_time", severity: "warning", stopId: s.id, message: `${nameOf(s)}: ${s.constraint.purpose} time not set — add it so the plan can work around it.` });
    }
  }

  // —— traveler needs: only CONFIRMED conflicts become warnings (unknown ≠ no) ——
  if (ctx?.needs) {
    for (const s of trip.stops) {
      const place = findPlace(s.placeId);
      if (!place || place.category === "waypoint" || place.category === "parking") continue;
      const c = suitability(place, ctx.needs).conflicts[0];
      if (c) issues.push({ code: "needs_conflict", severity: "warning", stopId: s.id, message: `${nameOf(s)}: ${c}.`, actions: ["replace", "keep"] });
    }
  }

  // —— budgets ——
  const cost = estimateTripCost(trip, ctx);
  for (const row of cost.travelers) {
    if (row.over === "no" || row.budget === undefined) continue;
    const priciest = [...cost.stops].filter((c) => c.participants.includes(row.traveler.id)).sort((a, b) => b.perPerson.max - a.perPerson.max)[0];
    const who = cost.travelers.length > 1 ? `${row.traveler.name}'s` : "Your";
    issues.push({
      code: "over_budget",
      severity: row.over === "yes" ? "warning" : "info",
      stopId: priciest?.stopId,
      message: `${who} estimated spend ${money(row.spend)} ${row.over === "yes" ? "is over" : "may exceed"} the $${row.budget} budget${priciest ? ` — ${getPlace(priciest.placeId).shortName ?? getPlace(priciest.placeId).name} is the largest cost (${money({ min: Math.round(priciest.perPerson.min), max: Math.round(priciest.perPerson.max) })})` : ""}.`,
      actions: ["cheaper", "replace", "keep"],
    });
  }
  if (cost.unknownPriceStops.length)
    issues.push({ code: "price_unknown", severity: "info", message: `${cost.unknownPriceStops.length} stop${cost.unknownPriceStops.length === 1 ? " has" : "s have"} no price data — not included in the estimate.` });

  // —— time ——
  let worst: FeasibilityStatus = "feasible";
  if (legMinutes) {
    const sched = scheduleFromLegs(trip, legMinutes);
    const high = scheduleFromLegs(trip, legMinutes, { extraQueue: highDelayExtra });
    timeIssues(trip, sched, high, ctx, nameOf, issues, timing);
  }

  for (const i of issues) {
    const st: FeasibilityStatus = i.severity === "blocker" ? "infeasible" : i.severity === "warning" ? "warning" : "feasible";
    if (ORDER[st] > ORDER[worst]) worst = st;
  }
  if (!legMinutes && worst === "feasible") worst = "unknown";
  return { status: worst, issues, timing: legMinutes ? timing : "none" };
}

function timeIssues(
  trip: Trip,
  sched: Omit<Schedule, "drivingMeters">,
  high: Omit<Schedule, "drivingMeters">,
  ctx: TripContext | undefined,
  nameOf: (s: TripStop) => string,
  issues: FeasibilityIssue[],
  timing: "route" | "estimate",
) {
  const est = timing === "estimate" ? " (estimated drive times)" : "";
  trip.stops.forEach((s, i) => {
    const e = sched.entries[i];
    const h = high.entries[i];
    const place = getPlace(s.placeId);
    if (s.constraint?.scheduledMinutes !== undefined && e.lateMinutes > 0) {
      issues.push({
        code: "late_for_required",
        severity: "blocker",
        stopId: s.id,
        message: `You'd reach ${nameOf(s)} about ${e.lateMinutes} min after the planned ${formatClock(s.constraint.scheduledMinutes - s.constraint.bufferMinutes)} arrival for the ${formatClock(s.constraint.scheduledMinutes)} ${s.constraint.purpose}${est}.`,
        actions: ["move", "remove_other"],
      });
      return;
    }
    if (e.closedOnArrival) {
      issues.push({ code: "closed_on_arrival", severity: "blocker", stopId: s.id, message: `${nameOf(s)} may be closed when the visit starts (${formatClock(e.startMinutes)}, hours ${place.hours?.label ?? "unknown"})${est}.`, actions: ["move", "replace"] });
    } else if (e.pastClosingMinutes > 0) {
      issues.push({ code: "near_closing", severity: "warning", stopId: s.id, message: `Arrival at ${nameOf(s)} is close to closing — the planned visit runs ${e.pastClosingMinutes} min past ${place.hours?.label.split("–")[1]?.trim() ?? "closing"}${est}.`, actions: ["move", "more_time", "remove_other"] });
    } else if (h.closedOnArrival || h.pastClosingMinutes > 15) {
      issues.push({ code: "delay_risk", severity: "warning", stopId: s.id, message: `If queues run long (planning scenario, not a live measurement), ${nameOf(s)} could be closing before you get in.`, actions: ["move", "remove_other"] });
    }
    // A long queue earlier in the day that would make a later fixed-time stop late.
    if (s.constraint?.scheduledMinutes !== undefined && h.lateMinutes > 0 && e.lateMinutes === 0) {
      issues.push({ code: "delay_risk", severity: "warning", stopId: s.id, message: `Expected delays before ${nameOf(s)} could make you about ${h.lateMinutes} min late for the ${formatClock(s.constraint.scheduledMinutes)} ${s.constraint.purpose}.`, actions: ["move", "remove_other"] });
    }
  });
  // Whole-day window.
  if (ctx?.availableMinutes) {
    const used = sched.returnMinutes - trip.departMinutes;
    const usedHigh = high.returnMinutes - trip.departMinutes;
    if (used > ctx.availableMinutes + 20)
      issues.push({ code: "over_time", severity: "warning", message: `The plan takes about ${Math.round(used / 6) / 10} h — longer than the ${Math.round(ctx.availableMinutes / 6) / 10} h you have${est}. Consider removing a stop.`, actions: ["remove_other"] });
    else if (usedHigh > ctx.availableMinutes + 20)
      issues.push({
        code: "delay_risk",
        severity: "warning",
        message: `Fits as planned, but if queues run long (planning scenario, not live) the plan could take about ${Math.round(usedHigh / 6) / 10} h — more than the ${Math.round(ctx.availableMinutes / 6) / 10} h you have.`,
        actions: ["more_time", "remove_other", "keep"],
      });
  }
}

export const STATUS_LABEL: Record<FeasibilityStatus, string> = {
  feasible: "Feasible",
  warning: "Feasible with warnings",
  infeasible: "Not feasible as planned",
  unknown: "Unknown — waiting for route",
};
