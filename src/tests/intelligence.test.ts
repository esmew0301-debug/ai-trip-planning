/**
 * Product-intelligence scenarios (feasibility, budgets, required stops, memory, group voting).
 * Every number asserted here comes from labelled demo fixtures or planner estimates — never live data.
 */
import { describe, expect, it } from "vitest";
import { initialTrip } from "@/data/demo-scenarios";
import { practicalInfo } from "@/data/practical-info";
import { getPlace } from "@/data/san-diego-places";
import { applyOperations, makeStop, scheduleFromLegs } from "@/features/trip-editing/operations";
import { ICONIC, estimatedLegMinutes, generateTrip, parsePreferences, reviseTrip } from "@/services/planning/demo-planner";
import { estimateTripCost } from "@/services/planning/intelligence/budget";
import { validateTrip, waitScenarios } from "@/services/planning/intelligence/feasibility";
import * as G from "@/services/planning/intelligence/group";
import { emptyContext, forgetItem, parseContext } from "@/services/planning/intelligence/preferences";
import type { TripContext } from "@/types/constraints";
import type { Trip } from "@/types/trip";

const plan = (text: string, ctx?: TripContext, placeIds?: string[]) => generateTrip(parsePreferences(text), undefined, ctx, placeIds);
const cats = (t: Trip) => t.stops.map((s) => getPlace(s.placeId).category);
const isMeal = (id: string) => ["italian", "restaurant"].includes(getPlace(id).category);
const airportId = () => "san-airport";
const check = (trip: Trip, ctx?: TripContext) => validateTrip(trip, estimatedLegMinutes(trip), ctx, "estimate");

describe("1 · low budget, 3 people, first time, full day", () => {
  const { trip, context, steps } = plan("We're 3 people on a low budget, first time in San Diego, full day");

  it("parses group size, budget signal and first visit — the budget word is not a dollar amount", () => {
    expect(context!.groupSize).toBe(3);
    expect(context!.budget.signal).toBe("low");
    expect(context!.budget.perPerson).toBeUndefined();
    expect(context!.firstTimeVisitor).toBe(true);
  });
  it("fills the day instead of shrinking it (low budget ≠ fewer stops)", () => {
    expect(trip.stops.length).toBeGreaterThanOrEqual(5);
    const sched = scheduleFromLegs(trip, estimatedLegMinutes(trip));
    expect(sched.returnMinutes - trip.departMinutes).toBeGreaterThan(6 * 60);
  });
  it("favours free places and keeps spend low", () => {
    const cost = estimateTripCost(trip, context);
    expect(cost.perPersonRange.max).toBeLessThanOrEqual(40);
    const free = trip.stops.filter((s) => practicalInfo(s.placeId).costs.every((c) => c.min === 0 && (c.per === "group" || c.max === 0)));
    expect(free.length).toBeGreaterThanOrEqual(3);
  });
  it("includes highlights without repeating itself, and covers lunch", () => {
    expect(trip.stops.filter((s) => ICONIC.includes(s.placeId)).length).toBeGreaterThanOrEqual(3);
    expect(new Set(trip.stops.map((s) => s.placeId)).size).toBe(trip.stops.length);
    expect(trip.stops.some((s) => isMeal(s.placeId))).toBe(true);
    expect(steps.join(" ")).toMatch(/lunch/i);
  });
});

describe("2 · airport pickup at 2 PM", () => {
  const { trip, context, steps } = plan("Pick up my friend at the airport at 2 PM, then show them the coast");
  const first = trip.stops[0];

  it("adds a locked, required pickup first with a time and buffer", () => {
    expect(first.placeId).toBe("san-airport");
    expect(first.constraint).toMatchObject({ purpose: "pickup", scheduledMinutes: 14 * 60, locked: true });
    expect(first.constraint!.bufferMinutes).toBeGreaterThan(0);
  });
  it("leaves in time and plans sightseeing after the pickup", () => {
    const sched = scheduleFromLegs(trip, estimatedLegMinutes(trip));
    expect(sched.entries[0].lateMinutes).toBe(0);
    expect(sched.entries[0].arriveMinutes).toBeLessThanOrEqual(14 * 60 - first.constraint!.bufferMinutes);
    expect(sched.entries.slice(1).every((e) => e.arriveMinutes > 14 * 60)).toBe(true);
    expect(trip.stops.length).toBeGreaterThan(1);
  });
  it("states its assumptions and never invents flight status", () => {
    expect(context!.assumptions.join(" ")).toMatch(/Terminal 2/);
    expect(steps.join(" ")).not.toMatch(/on time|delayed|landed/i);
  });
  it("flight landing ≠ curbside: 'lands at 2 PM' plans the pickup later", () => {
    const { trip: t2, context: c2 } = plan("My friend's flight lands at 2 PM, pick them up at the airport, then the beach");
    expect(t2.stops[0].constraint!.scheduledMinutes).toBe(14 * 60 + 30);
    expect(c2!.assumptions.join(" ")).toMatch(/landing ≠ curbside/);
  });
  it("asks for the time when it's missing instead of guessing", () => {
    const { context: c3 } = plan("Pick up my friend at the airport, then the beach");
    expect(c3!.openQuestions.join(" ")).toMatch(/What time/);
  });
  it("is protected from automatic edits; explicit requests unlock first", () => {
    expect(reviseTrip("Remove the first stop", trip, context).kind).toBe("unsupported");
    const r = reviseTrip("Remove the airport pickup", trip, context);
    expect(r.kind).toBe("operations");
    if (r.kind !== "operations") return;
    expect(r.operations[0]).toMatchObject({ type: "SET_LOCK", locked: false });
    expect(applyOperations(trip, r.operations).stops.some((s) => s.placeId === "san-airport")).toBe(false);
    // Reordering to reduce driving keeps it pinned.
    const d = reviseTrip("Reduce driving time", trip, context);
    if (d.kind === "operations") expect(applyOperations(trip, d.operations).stops[0].placeId).toBe("san-airport");
  });
  it("is flagged as infeasible when earlier stops make you late", () => {
    const late = applyOperations({ ...trip, departMinutes: 13 * 60 }, [{ type: "ADD_STOP", placeId: "torrey-pines", position: 0 }]);
    const f = check(late, context);
    expect(f.status).toBe("infeasible");
    expect(f.issues.some((i) => i.code === "late_for_required")).toBe(true);
  });
});

describe("3 · 3 people, $60 per person", () => {
  const { trip, context } = plan("3 people, $60 per person, coast and Italian food, 5 hours");
  it("reads the amount per person (the default) and keeps everyone within it", () => {
    expect(context!.groupSize).toBe(3);
    expect(context!.budget.perPerson).toBe(60);
    const cost = estimateTripCost(trip, context);
    expect(cost.travelers).toHaveLength(3);
    cost.travelers.forEach((t) => expect(t.over).toBe("no"));
    expect(cost.uniform).toBe(true);
  });
  it("'$180 total' is split across the group with the assumption stated", () => {
    const c = parseContext("3 of us, $180 total", undefined, airportId).context;
    expect(c.budget.perPerson).toBe(60);
    expect(c.assumptions.join(" ")).toMatch(/whole group/);
  });
  it("shared parking is charged once and split — never multiplied by the group", () => {
    const t: Trip = { ...initialTrip(), stops: [makeStop("seaport-village")] }; // parking $10–20 per vehicle
    const solo = estimateTripCost(t, { ...emptyContext(), groupSize: 1 });
    const trio = estimateTripCost(t, { ...emptyContext(), groupSize: 3 });
    expect(solo.group).toEqual(trio.group);
    expect(trio.travelers[0].spend.max).toBeCloseTo(20 / 3, 0);
  });
});

describe("4 · individual budgets A $40 / B $80 / C $100", () => {
  const text = "Person A has $40, Person B has $80, Person C has $100. Beaches and the zoo";
  const { trip, context } = plan(text);
  it("keeps each traveler's budget — no silent averaging", () => {
    expect(context!.travelers.map((t) => t.budgetAmount)).toEqual([40, 80, 100]);
    expect(context!.budget.perPerson).toBeUndefined();
  });
  it("flags the expensive activity for the traveler it exceeds, and offers a cheaper option", () => {
    const f = check(trip, context);
    const over = f.issues.filter((i) => i.code === "over_budget");
    expect(over).toHaveLength(1);
    expect(over[0].message).toMatch(/Person A/);
    expect(over[0].actions).toContain("cheaper");
    const r = reviseTrip("Find something cheaper instead of the zoo", trip, context);
    expect(r.kind).toBe("operations");
    if (r.kind === "operations") expect(r.operations[0]).toMatchObject({ type: "REPLACE_STOP" });
  });
  it("supports participant-specific attendance", () => {
    const zoo = trip.stops.find((s) => s.placeId === "san-diego-zoo")!;
    const t = { ...trip, stops: trip.stops.map((s) => (s.id === zoo.id ? { ...s, participants: ["t2", "t3"] } : s)) };
    const cost = estimateTripCost(t, context);
    expect(cost.travelers[0].over).toBe("no");
    expect(cost.travelers[1].spend.min).toBeGreaterThanOrEqual(70);
    expect(cost.uniform).toBe(false);
  });
  it("plans optional stops around the lowest budget when no expensive place is requested", () => {
    const { trip: t2, context: c2 } = plan("Person A has $40, Person B has $80, Person C has $100. Coast, lunch and museums, full day");
    const cost = estimateTripCost(t2, c2);
    expect(cost.travelers.find((x) => x.traveler.name === "Person A")!.over).not.toBe("yes");
  });
});

describe("5 · tickets & reservations", () => {
  it("separates reservation states and never claims availability", () => {
    const m = practicalInfo("uss-midway");
    expect(m.reservation.value).toBe("RECOMMENDED");
    expect(m.ticketRequired.value).toBe(true);
    expect(m.ticketAvailability.confidence).toBe("unknown");
    expect(m.bookingUrl?.source).toMatch(/availability not checked/);
    expect(practicalInfo("sunset-cliffs").reservation.value).toBe("NOT_REQUIRED");
    expect(practicalInfo("ChIJ_unknown_place").reservation.confidence).toBe("unknown");
  });
  it("every price carries a source and confidence", () => {
    for (const id of ["uss-midway", "san-diego-zoo", "bencotto", "cabrillo"])
      practicalInfo(id).costs.forEach((c) => {
        expect(c.source.length).toBeGreaterThan(3);
        expect(["verified", "estimated", "user_provided", "demo", "unknown"]).toContain(c.confidence);
      });
  });
  it("a ticketed stop raises a booking note in the plan check", () => {
    const { trip, context } = plan("Show me the USS Midway and the coast");
    expect(check(trip, context).issues.some((i) => i.code === "booking_recommended")).toBe(true);
  });
});

describe("6 · 2 hours + a popular paid attraction", () => {
  const { trip, context } = plan("2 hours, I want to see the USS Midway");
  it("splits wait into labelled planning scenarios, never live", () => {
    const w = waitScenarios(trip.stops[0])!;
    expect(w.low).toBeLessThan(w.expected);
    expect(w.expected).toBeLessThan(w.high);
    expect(w.source).toMatch(/Demo fixture|scenario/);
  });
  it("warns when the high-delay scenario breaks the time window", () => {
    const f = check(trip, context);
    expect(f.issues.some((i) => i.code === "delay_risk" || i.code === "over_time")).toBe(true);
  });
  it("uses the user's own queue estimate when given", () => {
    const t = applyOperations(trip, [{ type: "SET_QUEUE", stopId: trip.stops[0].id, minutes: 5 }]);
    expect(waitScenarios(t.stops[0])).toMatchObject({ expected: 5, confidence: "user_provided" });
  });
});

describe("7 · first-time highlights", () => {
  const { trip } = plan("First time in San Diego, show me the highlights");
  it("picks iconic places across different kinds", () => {
    const iconic = trip.stops.filter((s) => ICONIC.includes(s.placeId));
    expect(iconic.length).toBeGreaterThanOrEqual(3);
    expect(new Set(cats(trip)).size).toBeGreaterThanOrEqual(3);
  });
});

describe("8 · memory: low budget + coastal, then “Add another stop”", () => {
  const { trip, context } = plan("Low budget, the coast, 4 hours");
  it("the follow-up uses remembered interests and budget", () => {
    const r = reviseTrip("Add another stop", trip, context);
    expect(r.kind).toBe("operations");
    if (r.kind !== "operations") return;
    const op = r.operations[0];
    expect(op.type).toBe("ADD_STOP");
    if (op.type !== "ADD_STOP") return;
    expect(getPlace(op.placeId).category).toBe("beach");
    expect(practicalInfo(op.placeId).costs.filter((c) => c.per === "person").every((c) => c.max === 0)).toBe(true);
    expect(r.details.join(" ")).toMatch(/coast.*low budget/i);
  });
  it("a statement about the group only updates memory and leaves the stops alone", () => {
    const r = reviseTrip("We're 4 people now", trip, context);
    expect(r.kind).toBe("context");
    if (r.kind === "context") {
      expect(r.context.groupSize).toBe(4);
      expect(r.context.budget.signal).toBe("low"); // earlier preferences survive
    }
  });
  it("memory can be reviewed item by item and cleared", () => {
    const c = forgetItem(context!, "signal");
    expect(c.budget.signal).toBeUndefined();
    expect(c.interests).toEqual(context!.interests);
  });
  it("places the user removed are not suggested again", () => {
    const ctx = { ...context!, avoid: ["pacific-beach", "la-jolla-shores", "ocean-beach-pier"] };
    const r = reviseTrip("Add another beach", trip, ctx);
    if (r.kind === "operations" && r.operations[0].type === "ADD_STOP") expect(ctx.avoid).not.toContain(r.operations[0].placeId);
  });
});

describe("9 · group voting, 2 of 3", () => {
  let g = G.newGroupTrip(["Ana", "Ben", "Cai"]);
  const [a, b, c] = g.travelers.map((t) => t.id);
  g = G.suggest(g, a, "uss-midway");
  g = G.suggest(g, b, "la-jolla-cove");
  g = G.suggest(g, c, "san-diego-zoo");
  g = G.vote(g, b, "uss-midway", "approve");
  g = G.vote(g, c, "la-jolla-cove", "not_interested");
  g = G.vote(g, a, "san-diego-zoo", "not_interested");

  it("defaults to a simple majority and approves at the threshold", () => {
    expect(g.minimumApprovalVotes).toBe(2);
    expect(G.approvedPlaces(g)).toEqual(["uss-midway"]);
    expect(G.tally(g.candidatePlaces[1], g.travelers)).toMatchObject({ approve: 1, notInterested: 1, pending: 1 });
  });
  it("threshold is configurable", () => {
    expect(G.approvedPlaces(G.setThreshold(g, 1)).sort()).toEqual(["la-jolla-cove", "san-diego-zoo", "uss-midway"]);
  });
  it("required logistics are added regardless of votes; approval ≠ feasibility", () => {
    const withPickup = { ...g, requiredStops: [{ id: "req", placeId: "san-airport", purpose: "pickup" as const, scheduledTime: "14:00", locked: true }] };
    const ctx = G.groupContext(withPickup, emptyContext());
    const { trip } = plan("Group trip from our approved places", ctx, G.approvedPlaces(withPickup));
    expect(trip.stops[0].placeId).toBe("san-airport");
    expect(trip.stops.some((s) => s.placeId === "uss-midway")).toBe(true);
    const f = check(trip, ctx);
    expect(["feasible", "warning", "infeasible"]).toContain(f.status); // validated separately from the vote
  });
});

describe("9b · an approved place that alone exceeds a budget", () => {
  it("is kept and flagged; optional stops and meals are not gutted to compensate", () => {
    const base = parseContext("Person A has $40, Person B has $80, Person C has $100. Italian dinner", undefined, airportId).context;
    const { trip, context, steps } = plan("Group trip from our approved places", { ...base, availableMinutes: 420 }, ["uss-midway"]);
    expect(trip.stops.some((s) => s.placeId === "uss-midway")).toBe(true);
    expect(trip.stops.some((s) => isMeal(s.placeId))).toBe(true);
    expect(steps.join(" ")).not.toMatch(/Swapped|Left out/);
    expect(check(trip, context).issues.some((i) => i.code === "over_budget" && /Person A/.test(i.message))).toBe(true);
  });
});

describe("10 · combined: three friends, budgets, 2 PM pickup, low cost, Italian dinner, sunset", () => {
  const text =
    "Three friends: Person A has $40, Person B has $80, Person C has $100. Pick up Person C at the airport at 2 PM, keep it low cost, Italian dinner and a sunset";
  const { trip, context } = plan(text);
  const sched = scheduleFromLegs(trip, estimatedLegMinutes(trip));
  it("honours every hard constraint", () => {
    expect(trip.stops[0].constraint).toMatchObject({ purpose: "pickup", scheduledMinutes: 14 * 60, locked: true });
    expect(sched.entries[0].lateMinutes).toBe(0);
    const last = getPlace(trip.stops[trip.stops.length - 1].placeId);
    expect(last.tags.includes("sunset") || last.category === "sunset").toBe(true);
  });
  it("puts an Italian place at dinner time", () => {
    const i = trip.stops.findIndex((s) => getPlace(s.placeId).category === "italian");
    expect(i).toBeGreaterThan(0);
    expect(sched.entries[i].arriveMinutes).toBeGreaterThanOrEqual(17 * 60);
    expect(sched.entries[i].arriveMinutes).toBeLessThanOrEqual(20 * 60 + 30);
  });
  it("stays within the lowest individual budget", () => {
    const cost = estimateTripCost(trip, context);
    expect(cost.travelers.map((t) => t.over)).toEqual(["no", "no", "no"]);
  });
  it("never reports infeasible for the generated plan", () => {
    expect(check(trip, context).status).not.toBe("infeasible");
  });
});
