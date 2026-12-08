import { describe, expect, it } from "vitest";
import { initialTrip } from "@/data/demo-scenarios";
import { getPlace } from "@/data/san-diego-places";
import { OperationError, applyOperation, computeSchedule, isOpenAt, routeSignature } from "@/features/trip-editing/operations";
import type { RouteResult } from "@/types/trip";

const ids = (t: ReturnType<typeof initialTrip>) => t.stops.map((s) => s.placeId);

/** A synthetic route: every leg 10 min / 5 km. Enough to test scheduling without a router. */
function fakeRoute(t: ReturnType<typeof initialTrip>): RouteResult {
  const pts = [t.originId, ...t.stops.map((s) => s.placeId), t.originId];
  return {
    signature: routeSignature(t),
    provider: "test",
    source: "fixture",
    computedAt: "2026-07-29T00:00:00.000Z",
    legs: pts.slice(0, -1).map((from, i) => ({
      fromPlaceId: from,
      toPlaceId: pts[i + 1],
      geometry: { type: "LineString", coordinates: [] },
      distanceMeters: 5000,
      durationSeconds: 600,
      steps: [],
      status: "fixture",
    })),
  } as RouteResult;
}

describe("applyOperation", () => {
  it("adds, removes, replaces and moves without mutating the input", () => {
    const t = initialTrip();
    const before = JSON.stringify(t);
    const added = applyOperation(t, { type: "ADD_STOP", placeId: "lofty-coffee", position: 1 });
    expect(ids(added)).toEqual(["la-jolla-cove", "lofty-coffee", "bencotto", "sunset-cliffs", "seaport-village"]);
    const removed = applyOperation(added, { type: "REMOVE_STOP", stopId: added.stops[0].id });
    expect(ids(removed)[0]).toBe("lofty-coffee");
    const replaced = applyOperation(t, { type: "REPLACE_STOP", stopId: t.stops[1].id, newPlaceId: "civico-1845" });
    expect(ids(replaced)).toEqual(["la-jolla-cove", "civico-1845", "sunset-cliffs", "seaport-village"]);
    const moved = applyOperation(t, { type: "MOVE_STOP", stopId: t.stops[2].id, newPosition: 3 });
    expect(ids(moved)).toEqual(["la-jolla-cove", "bencotto", "seaport-village", "sunset-cliffs"]);
    expect(JSON.stringify(t)).toBe(before);
    expect(moved.revision).toBe(t.revision + 1);
  });

  it("rejects duplicates, unknown places and unknown stops", () => {
    const t = initialTrip();
    expect(() => applyOperation(t, { type: "ADD_STOP", placeId: "bencotto", position: 0 })).toThrow(OperationError);
    expect(() => applyOperation(t, { type: "ADD_STOP", placeId: "atlanta-somewhere", position: 0 })).toThrow(OperationError);
    expect(() => applyOperation(t, { type: "REPLACE_STOP", stopId: t.stops[0].id, newPlaceId: "bencotto" })).toThrow(OperationError);
    expect(() => applyOperation(t, { type: "REMOVE_STOP", stopId: "nope" })).toThrow(OperationError);
  });

  it("clamps positions and durations", () => {
    const t = initialTrip();
    const end = applyOperation(t, { type: "MOVE_STOP", stopId: t.stops[0].id, newPosition: 99 });
    expect(ids(end).at(-1)).toBe("la-jolla-cove");
    const long = applyOperation(t, { type: "ADJUST_DURATION", stopId: t.stops[0].id, minutes: 999 });
    expect(long.stops[0].plannedDurationMinutes).toBe(240);
  });
});

describe("routeSignature", () => {
  it("follows stop order, so a reordered trip never reuses a stale route", () => {
    const t = initialTrip();
    const moved = applyOperation(t, { type: "MOVE_STOP", stopId: t.stops[2].id, newPosition: 3 });
    expect(routeSignature(t)).not.toBe(routeSignature(moved));
    expect(routeSignature(t).startsWith(`${t.originId}>`)).toBe(true);
    expect(routeSignature(t).endsWith(`>${t.originId}`)).toBe(true);
  });
});

describe("computeSchedule", () => {
  it("derives arrivals only from route durations and visit lengths", () => {
    const t = initialTrip();
    const s = computeSchedule(t, fakeRoute(t))!;
    expect(s.entries[0].arriveMinutes).toBe(t.departMinutes + 10);
    expect(s.entries[1].arriveMinutes).toBe(t.departMinutes + 10 + t.stops[0].plannedDurationMinutes + 10);
    // Planned queues (labelled estimates) are part of the timeline: arrive → queue → visit.
    const visits = t.stops.reduce((a, x) => a + x.plannedDurationMinutes + (x.queueMinutes ?? 0), 0);
    expect(s.returnMinutes).toBe(t.departMinutes + visits + 10 * (t.stops.length + 1));
    expect(s.drivingSeconds).toBe(600 * (t.stops.length + 1));
  });

  it("returns null without a matching route (no invented times)", () => {
    const t = initialTrip();
    expect(computeSchedule(t, undefined)).toBeNull();
    const added = applyOperation(t, { type: "ADD_STOP", placeId: "lofty-coffee", position: 0 });
    expect(computeSchedule(added, fakeRoute(t))).toBeNull();
  });
});

describe("isOpenAt", () => {
  it("treats the last 15 minutes before closing as closed", () => {
    const p = getPlace("bencotto");
    expect(p.hours?.close).toBeDefined();
    expect(isOpenAt(p, p.hours!.close! - 30)).toBe(true);
    expect(isOpenAt(p, p.hours!.close! - 10)).toBe(false);
    expect(isOpenAt(getPlace("la-jolla-cove"), 3 * 60)).toBe(true); // 24h
  });
});
