/**
 * Greg: utterance → validated structured actions, through the real API handler. A tiny executor
 * here applies the actions the same way the store does (applyOperation), so each scenario runs as a
 * conversation over a real itinerary.
 */
import { describe, expect, it } from "vitest";
import { POST as GREG } from "@/app/api/greg/route";
import { POST as PLAN } from "@/app/api/planning/route";
import { fact } from "@/data/facilities";
import { getPlace } from "@/data/san-diego-places";
import { applyOperation } from "@/features/trip-editing/operations";
import { GregTurnSchema, type GregAction, type GregPending, type GregTurn } from "@/services/greg/schema";
import type { TripContext } from "@/types/constraints";
import type { TripOperation } from "@/types/planning";
import type { Trip } from "@/types/trip";

type Convo = { trip: Trip; context?: TripContext; pending?: GregPending; focusStopId?: string; history: Trip[] };

async function plan(input: string): Promise<Convo> {
  const res = await PLAN(new Request("http://t/api/planning", { method: "POST", body: JSON.stringify({ action: "generate", input }) }));
  const j = await res.json();
  expect(j.ok, j.error).toBe(true);
  return { trip: j.proposal.trip, context: j.proposal.context, history: [] };
}

function toOp(a: GregAction): TripOperation | null {
  switch (a.type) {
    case "replace_destination":
      return { type: "REPLACE_STOP", stopId: a.stopId, newPlaceId: a.placeId, reason: a.reason };
    case "remove_destination":
      return { type: "REMOVE_STOP", stopId: a.stopId };
    case "add_destination":
      return a.operation;
    case "reorder_destination":
      return { type: "MOVE_STOP", stopId: a.stopId, newPosition: a.position };
    case "set_duration":
      return { type: "SET_DURATION_EXACT", stopId: a.stopId, minutes: a.minutes };
    case "set_departure":
      return { type: "SET_DEPART", minutes: a.minutes };
    case "adjust_itinerary":
      return a.operation;
    default:
      return null;
  }
}

async function say(c: Convo, utterance: string, extra: { doneStopIds?: string[]; nextStopId?: string } = {}): Promise<GregTurn> {
  const res = await GREG(new Request("http://t/api/greg", { method: "POST", body: JSON.stringify({ utterance, trip: c.trip, context: c.context, pending: c.pending, focusStopId: c.focusStopId, ...extra }) }));
  const j = await res.json();
  expect(j.ok, j.error).toBe(true);
  const turn = GregTurnSchema.parse(j.turn);
  c.pending = turn.pending;
  const before = c.trip;
  for (const a of turn.actions) {
    if (a.type === "create_itinerary") {
      c.history.push(c.trip);
      c.trip = a.proposal.trip as Trip;
      c.context = a.proposal.context as TripContext | undefined;
    } else if (a.type === "update_preferences") c.context = a.context as TripContext;
    else if (a.type === "undo") c.trip = c.history.pop() ?? c.trip;
    else c.trip = applyOperation(c.trip, toOp(a)!);
  }
  if (c.trip !== before && !turn.actions.some((a) => a.type === "create_itinerary" || a.type === "undo")) c.history.push(before);
  const idx = before.stops.findIndex((s) => s.id === turn.focusStopId);
  c.focusStopId = idx >= 0 ? c.trip.stops[idx]?.id : c.focusStopId;
  return turn;
}

const names = (t: Trip) => t.stops.map((s) => getPlace(s.placeId).name);
const dogOk = (id: string) => {
  const f = fact(getPlace(id), "dogs");
  return f.confidence !== "unknown" && f.ok === true;
};
const withPier = async () => {
  const c = await plan("I only want to go to the beach.");
  // Make sure the beach is Ocean Beach Pier (the scenario's starting point).
  if (c.trip.stops[0].placeId !== "ocean-beach-pier") c.trip = applyOperation(c.trip, { type: "REPLACE_STOP", stopId: c.trip.stops[0].id, newPlaceId: "ocean-beach-pier" });
  return c;
};

describe("Greg", () => {
  it("A · direct replacement: “Replace Ocean Beach Pier with a dog-friendly beach.”", async () => {
    const c = await withPier();
    const turn = await say(c, "Replace Ocean Beach Pier with a dog-friendly beach.");
    expect(turn.ask).toBeUndefined();
    expect(turn.actions.some((a) => a.type === "replace_destination")).toBe(true);
    const beach = getPlace(c.trip.stops[0].placeId);
    expect(beach.category).toBe("beach");
    expect(beach.id).not.toBe("ocean-beach-pier");
    expect(dogOk(beach.id)).toBe(true);
    expect(c.trip.stops[0].reason).toMatch(/dog|leash/i);
    expect(c.context?.needs?.dog).toBe(true); // remembered for later turns
  });

  it("B · clarification: one question with options from real data, then the chosen option completes it", async () => {
    const c = await withPier();
    const q = await say(c, "Replace Ocean Beach Pier.");
    expect(q.actions).toHaveLength(0);
    expect(q.ask?.question).toMatch(/beach/i);
    const labels = q.ask!.options.map((o) => o.label);
    expect(labels).toContain("Dog-friendly");
    expect(labels).toContain("You choose");
    expect(c.pending?.kind).toBe("replace");
    // The user taps "Dog-friendly": a short answer, read as the answer — not a new trip.
    await say(c, q.ask!.options.find((o) => o.label === "Dog-friendly")!.reply);
    expect(c.trip.stops).toHaveLength(1);
    expect(getPlace(c.trip.stops[0].placeId).category).toBe("beach");
    expect(dogOk(c.trip.stops[0].placeId)).toBe(true);
    expect(c.pending).toBeUndefined();
  });

  it("B · “You choose” decides instead of asking again", async () => {
    const c = await withPier();
    await say(c, "Replace Ocean Beach Pier.");
    const t = await say(c, "choose for me");
    expect(t.ask).toBeUndefined();
    expect(c.trip.stops[0].placeId).not.toBe("ocean-beach-pier");
  });

  it("C · “I don't want to drive that far.” — keeps every activity, picks a shorter-drive alternative", async () => {
    const c = await plan("Take me to a museum, then lunch, then shopping.");
    const roles = c.trip.stops.map((s) => s.role);
    const t = await say(c, "I don't want to drive that far.");
    expect(c.trip.stops.map((s) => s.role)).toEqual(roles);
    if (!t.failed) expect(t.actions.some((a) => a.type === "replace_destination")).toBe(true);
    else expect(t.say).toMatch(/closest|kept/i);
  });

  it("“Find somewhere closer for brunch” targets the brunch stop and keeps it a brunch place", async () => {
    const c = await plan("Beach first, then brunch.");
    const brunchBefore = c.trip.stops[1].placeId;
    const t = await say(c, "Find somewhere closer for brunch.");
    if (!t.failed) {
      expect(c.trip.stops[1].placeId).not.toBe(brunchBefore);
      expect(getPlace(c.trip.stops[1].placeId).tags).toContain("brunch");
    }
    expect(c.trip.stops[1].role).toBe("Brunch");
  });

  it("D · “Skip the shopping stop.” removes only that stop", async () => {
    const c = await plan("Take me to a museum, then lunch, then shopping.");
    await say(c, "Skip the shopping stop.");
    expect(c.trip.stops.map((s) => s.role)).toEqual(["Museum", "Lunch"]);
  });

  it("E · “Take my dog to the beach, then have brunch, and go home.” — exactly two dog-compatible stops, in order", async () => {
    const c: Convo = { trip: (await plan("Coffee")).trip, history: [] };
    c.trip = { ...c.trip, stops: [] };
    await say(c, "Take my dog to the beach, then have brunch, and go home.");
    expect(c.trip.stops.map((s) => s.role)).toEqual(["Beach", "Brunch"]);
    expect(c.trip.stops.every((s) => dogOk(s.placeId))).toBe(true);
    expect(c.trip.originId).toBe("home");
  });

  it("F · context retention: “Find a different brunch restaurant” keeps the dog requirement without asking", async () => {
    const c = await plan("Take my dog to the beach, then have brunch.");
    const old = c.trip.stops[1].placeId;
    const t = await say(c, "Find a different brunch restaurant.");
    expect(t.ask).toBeUndefined();
    expect(c.trip.stops[1].placeId).not.toBe(old);
    expect(getPlace(c.trip.stops[1].placeId).tags).toContain("brunch");
    expect(dogOk(c.trip.stops[1].placeId)).toBe(true);
    expect(c.trip.stops[1].reason).toMatch(/dog|patio/i);
  });

  it("G · undo is a structured action", async () => {
    const c = await plan("Take me to a museum, then lunch, then shopping.");
    const before = names(c.trip);
    await say(c, "Skip the shopping stop.");
    const t = await say(c, "undo");
    expect(t.actions).toEqual([{ type: "undo" }]);
    expect(names(c.trip)).toEqual(before);
  });

  it("“That's too far” after a change refers to the stop just changed", async () => {
    const c = await plan("Take me to a museum, then lunch, then shopping.");
    await say(c, "Replace the museum with a beach.");
    const changed = c.trip.stops[0];
    expect(getPlace(changed.placeId).category).toBe("beach");
    const t = await say(c, "That's too far.");
    // Either a closer beach replaces it, or Greg says it is already the closest — never another stop.
    if (!t.failed) {
      const a = t.actions.find((x) => x.type === "replace_destination");
      expect(a && "stopId" in a && a.stopId).toBe(changed.id);
    }
  });

  it("“Let's go home after brunch” removes what comes after brunch", async () => {
    const c = await plan("Beach first, then brunch, then shopping.");
    await say(c, "Let's go home after brunch.");
    expect(c.trip.stops.map((s) => s.role)).toEqual(["Beach", "Brunch"]);
  });

  it("“Move the restaurant before the beach” reorders", async () => {
    const c = await plan("Beach first, then brunch.");
    await say(c, "Move the restaurant before the beach.");
    expect(c.trip.stops.map((s) => s.role)).toEqual(["Brunch", "Beach"]);
  });

  it("“I only have two hours left” fits the plan into two hours", async () => {
    const c = await plan("Take me to a museum, then lunch, then shopping.");
    const t = await say(c, "I only have two hours left.");
    expect(t.actions.length).toBeGreaterThan(0);
    expect(c.trip.stops.length).toBeGreaterThanOrEqual(1);
    expect(c.trip.stops[0].role).toBe("Museum"); // what was asked for first stays
  });

  it("“Plan a new trip for tomorrow” asks what to do, then plans from the answer", async () => {
    const c = await plan("Beach first, then brunch.");
    const q = await say(c, "Plan a new trip for tomorrow.");
    expect(q.ask?.options.length).toBeGreaterThan(1);
    await say(c, q.ask!.options[0].reply);
    expect(c.trip.stops.length).toBeGreaterThan(0);
  });

  it("while driving: “Skip the next stop” removes the stop the car is heading to; done stops can't change", async () => {
    const c = await plan("Take me to a museum, then lunch, then shopping.");
    const [museum, lunch] = c.trip.stops;
    await say(c, "Skip the next stop.", { doneStopIds: [museum.id], nextStopId: lunch.id });
    expect(c.trip.stops.map((s) => s.id)).toEqual([museum.id, c.trip.stops[1].id]);
    expect(c.trip.stops.some((s) => s.id === lunch.id)).toBe(false);
    const t = await say(c, "Remove the museum.", { doneStopIds: [museum.id] });
    expect(t.failed).toBe(true);
    expect(t.actions).toHaveLength(0);
  });

  it("I · a request Greg can't do changes nothing and says why", async () => {
    const c = await plan("Beach first, then brunch.");
    const before = JSON.stringify(c.trip);
    const t = await say(c, "Replace the beach with a ski resort.");
    expect(JSON.stringify(c.trip) === before || !t.failed).toBe(true);
    const u = await say(c, "Plan a trip to Paris.");
    expect(u.failed).toBe(true);
    expect(u.actions).toHaveLength(0);
  });
});
