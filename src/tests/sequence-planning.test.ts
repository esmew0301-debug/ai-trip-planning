/**
 * Step-by-step requests: the user's activities and order come first; scenic drives only when asked for.
 */
import { describe, expect, it } from "vitest";
import { getPlace } from "@/data/san-diego-places";
import { applyOperations, scheduleFromLegs } from "@/features/trip-editing/operations";
import { estimatedLegMinutes, generateTrip, parsePreferences, reviseTrip, suggestAlternatives } from "@/services/planning/demo-planner";
import { activitySlots, isFullPlanRequest, isSequenced } from "@/services/planning/intelligence/sequence";
import { classifyIntent, generateScenicDrive } from "@/services/planning/scenic-planner";
import type { TripRevision } from "@/types/planning";
import type { Trip } from "@/types/trip";

const EXACT =
  "Start from home, pick up my friend at San Diego International Airport, then get coffee, have lunch, go to the beach, and have seafood for dinner. We have a low budget and want less driving.";
const ops = (r: TripRevision) => (r.kind === "operations" ? r.operations : []);
const seafood = (id: string) => getPlace(id).tags.some((t) => t === "seafood" || t === "fish");

describe("the exact failed request", () => {
  const { trip, context, steps } = generateTrip(parsePreferences(EXACT));

  it("is a destination trip, not a scenic drive", () => {
    expect(classifyIntent(EXACT)).toBe("plan");
    expect(trip.mode).not.toBe("scenic");
  });
  it("keeps every stage in the user's order", () => {
    expect(trip.stops.map((s) => s.role)).toEqual(["Pickup", "Coffee", "Lunch", "Beach", "Seafood dinner"]);
    expect(trip.originId).toBe("home");
  });
  it("fills each stage with a real place of the right kind", () => {
    const cats = trip.stops.map((s) => getPlace(s.placeId).category);
    expect(cats[0]).toBe("airport");
    expect(cats[1]).toBe("coffee");
    expect(["restaurant", "italian"]).toContain(cats[2]);
    expect(cats[3]).toBe("beach");
    expect(seafood(trip.stops[4].placeId)).toBe(true);
  });
  it("low budget keeps both meals", () => {
    expect(context?.budget.signal).toBe("low");
    expect(trip.stops.filter((s) => /lunch|dinner/i.test(s.role ?? ""))).toHaveLength(2);
  });
  it("lunch lands around midday, dinner in the afternoon/evening", () => {
    const sched = scheduleFromLegs(trip, estimatedLegMinutes(trip));
    expect(sched.entries[2].arriveMinutes).toBeGreaterThanOrEqual(11 * 60);
    expect(sched.entries[2].arriveMinutes).toBeLessThanOrEqual(13 * 60);
    expect(sched.entries[4].arriveMinutes).toBeGreaterThan(sched.entries[2].arriveMinutes);
  });
  it("keeps the pickup provisional and asks for the time", () => {
    expect(trip.stops[0].constraint?.scheduledMinutes).toBeUndefined();
    expect(context?.openQuestions[0]).toMatch(/time/i);
    expect(steps.join(" ")).toMatch(/everything you asked for/);
  });

  describe("follow-ups keep the intent", () => {
    it("'2 PM' answers the pending pickup question", () => {
      const r = reviseTrip("2 PM", trip, context);
      expect(r.kind).toBe("operations");
      const next = applyOperations(trip, ops(r));
      expect(next.stops[0].constraint?.scheduledMinutes).toBe(14 * 60);
      expect(next.stops.map((s) => s.placeId)).toEqual(trip.stops.map((s) => s.placeId));
      expect(r.kind === "operations" && r.context?.openQuestions.some((q) => /airport/i.test(q))).toBe(false);
      const sched = scheduleFromLegs(next, estimatedLegMinutes(next));
      expect(sched.entries[0].lateMinutes).toBe(0);
    });
    it("'Make it shorter' shortens visits but keeps pickup, meals and order", () => {
      const r = reviseTrip("Make it shorter", trip, context);
      expect(ops(r).every((o) => o.type === "ADJUST_DURATION")).toBe(true);
      const next = applyOperations(trip, ops(r));
      expect(next.stops.map((s) => s.role)).toEqual(trip.stops.map((s) => s.role));
    });
    it("'Add another beach' goes after the beach, before dinner", () => {
      const r = reviseTrip("Add another beach", trip, context);
      const add = ops(r)[0];
      expect(add.type === "ADD_STOP" && add.position).toBe(4);
    });
    it("replacing the seafood dinner offers seafood places first", () => {
      const alts = suggestAlternatives(trip.stops[4].id, trip, undefined, 6, context);
      expect(alts.slice(0, 3).every((a) => seafood(a.placeId))).toBe(true);
    });
    it("replacing keeps the stop's role", () => {
      const next = applyOperations(trip, [{ type: "REPLACE_STOP", stopId: trip.stops[2].id, newPlaceId: "taco-stand" }]);
      expect(next.stops[2].role).toBe("Lunch");
    });
    it("typing the whole request again on a scenic drive makes a new trip", () => {
      const sc: Trip = generateScenicDrive("90 minute coastal drive", parsePreferences("90 minute coastal drive"), { date: "2026-07-29" }).trip;
      expect(reviseTrip(EXACT, sc, undefined).kind).toBe("new-trip");
    });
  });
});

describe("intent and structure", () => {
  it.each([
    ["I just want to drive along the coast and enjoy the views", "scenic"],
    ["I want to drive along the coast and stop for coffee", "scenic"],
    ["Beaches and scenic views, less driving", "plan"],
    ["Airport pickup, coffee, lunch, beach, dinner", "plan"],
  ])("%s → %s", (text, intent) => expect(classifyIntent(text)).toBe(intent));

  it("reads the activity order and attaches the cuisine to the right meal", () => {
    const s = activitySlots("first coffee, then a seafood lunch, then the beach and dinner");
    expect(s.map((x) => x.kind)).toEqual(["coffee", "lunch", "beach", "dinner"]);
    expect(s[1].cuisine).toBe("seafood");
    expect(s[3].cuisine).toBeUndefined();
  });
  it("a cuisine without a meal word still becomes a meal stop", () => {
    expect(activitySlots("coffee then the zoo then tacos").some((x) => x.kind === "lunch")).toBe(true);
  });
  it("short unordered requests keep the flexible planner", () => {
    const t = "Italian dinner and a sunset";
    expect(isSequenced(activitySlots(t), t)).toBe(false);
  });
  it("edits are never mistaken for a full new plan", () => {
    expect(isFullPlanRequest("Add coffee, lunch and a beach")).toBe(false);
    expect(isFullPlanRequest("Make it cheaper")).toBe(false);
    expect(isFullPlanRequest(EXACT)).toBe(true);
  });
});
