import { practicalInfo } from "@/data/practical-info";
import { findPlace, getPlace } from "@/data/san-diego-places";
import type { TripOperation } from "@/types/planning";
import type { ResolvedStop, RouteResult, Trip, TripStop } from "@/types/trip";
import type { Place } from "@/types/place";

let seq = 0;
export function newStopId(placeId: string): string {
  seq += 1;
  const rand = Math.random().toString(36).slice(2, 7);
  return `stop_${placeId}_${rand}${seq}`;
}

/** Planned wait for a place: the expected scenario of a labelled estimate; 0 when there is no data. */
export function plannedQueue(placeId: string): number {
  const w = practicalInfo(placeId).wait;
  return w.value && w.confidence !== "unknown" ? w.value.expected : 0;
}

export function makeStop(placeId: string, reason?: string, reasonKind: TripStop["reasonKind"] = "user"): TripStop {
  const place = getPlace(placeId);
  const queue = plannedQueue(placeId);
  return {
    id: newStopId(placeId),
    placeId,
    plannedDurationMinutes: place.visitMinutes,
    reason,
    reasonKind,
    ...(queue ? { queueMinutes: queue, queueSource: "planner" as const } : {}),
  };
}

/** A locked stop (e.g. airport pickup) can't be removed, replaced or moved until it's unlocked. */
function assertUnlocked(s: TripStop | undefined, verb: string) {
  if (s?.constraint?.locked) {
    const name = findPlace(s.placeId)?.name ?? "This stop";
    throw new OperationError(`${name} is a locked ${s.constraint.purpose === "pickup" ? "pickup" : "required stop"} — unlock it before you ${verb} it.`);
  }
}

export class OperationError extends Error {}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

/** Pure: returns a new trip. Throws OperationError for invalid operations. */
export function applyOperation(trip: Trip, op: TripOperation): Trip {
  const stops = [...trip.stops];
  switch (op.type) {
    case "ADD_STOP": {
      if (!findPlace(op.placeId)) throw new OperationError(`Unknown place ${op.placeId}`);
      if (stops.some((s) => s.placeId === op.placeId)) throw new OperationError(`${getPlace(op.placeId).name} is already in the trip`);
      const stop = makeStop(op.placeId, op.reason, op.reason ? "suggestion" : "user");
      if (op.minutes !== undefined) stop.plannedDurationMinutes = op.minutes;
      if (op.constraint) {
        stop.constraint = op.constraint;
        stop.reasonKind = "user";
      }
      stops.splice(clamp(op.position, 0, stops.length), 0, stop);
      break;
    }
    case "REMOVE_STOP": {
      const i = stops.findIndex((s) => s.id === op.stopId);
      if (i < 0) throw new OperationError("Stop not found");
      assertUnlocked(stops[i], "remove");
      stops.splice(i, 1);
      break;
    }
    case "REPLACE_STOP": {
      const i = stops.findIndex((s) => s.id === op.stopId);
      if (i < 0) throw new OperationError("Stop not found");
      if (!findPlace(op.newPlaceId)) throw new OperationError(`Unknown place ${op.newPlaceId}`);
      assertUnlocked(stops[i], "replace");
      if (stops.some((s, j) => j !== i && s.placeId === op.newPlaceId))
        throw new OperationError(`${getPlace(op.newPlaceId).name} is already in the trip`);
      const role = stops[i].role;
      stops[i] = { ...makeStop(op.newPlaceId, op.reason, op.reason ? "suggestion" : "user"), ...(role ? { role } : {}) };
      break;
    }
    case "MOVE_STOP": {
      const i = stops.findIndex((s) => s.id === op.stopId);
      if (i < 0) throw new OperationError("Stop not found");
      assertUnlocked(stops[i], "move");
      const [s] = stops.splice(i, 1);
      stops.splice(clamp(op.newPosition, 0, stops.length), 0, s);
      break;
    }
    case "ADJUST_DURATION": {
      const i = stops.findIndex((s) => s.id === op.stopId);
      if (i < 0) throw new OperationError("Stop not found");
      stops[i] = { ...stops[i], plannedDurationMinutes: clamp(Math.round(op.minutes), 10, 240) };
      break;
    }
    case "SET_LOCK": {
      const i = stops.findIndex((s) => s.id === op.stopId);
      if (i < 0) throw new OperationError("Stop not found");
      if (!stops[i].constraint) throw new OperationError("Only required stops can be locked");
      stops[i] = { ...stops[i], constraint: { ...stops[i].constraint!, locked: op.locked } };
      break;
    }
    case "SET_PARKING": {
      const i = stops.findIndex((s) => s.id === op.stopId);
      if (i < 0) throw new OperationError("Stop not found");
      if (op.parking && !findPlace(op.parking.placeId)) throw new OperationError("Unknown parking place");
      const { parking: _old, ...rest } = stops[i];
      void _old;
      stops[i] = op.parking ? { ...rest, parking: op.parking } : rest;
      break;
    }
    case "SET_SCENIC":
      return { ...trip, stops, scenic: op.scenic, mode: "scenic", revision: trip.revision + 1, status: "draft" };
    case "SET_DEPART":
      return { ...trip, stops, departMinutes: clamp(Math.round(op.minutes), 0, 1439), revision: trip.revision + 1, status: "draft" };
    case "SET_STOP_TIME": {
      // The user's own time for a fixed obligation (e.g. "2 PM" for the pickup) — an answer, not an override.
      const i = stops.findIndex((s) => s.id === op.stopId);
      if (i < 0) throw new OperationError("Stop not found");
      const c = stops[i].constraint;
      if (!c) throw new OperationError("This stop has no fixed time");
      stops[i] = { ...stops[i], constraint: { ...c, scheduledMinutes: clamp(Math.round(op.minutes), 0, 1439) } };
      break;
    }
    case "SET_DURATION_EXACT": {
      const i = stops.findIndex((s) => s.id === op.stopId);
      if (i < 0) throw new OperationError("Stop not found");
      stops[i] = { ...stops[i], plannedDurationMinutes: clamp(Math.round(op.minutes), 0, 240) };
      break;
    }
    case "SET_QUEUE": {
      const i = stops.findIndex((s) => s.id === op.stopId);
      if (i < 0) throw new OperationError("Stop not found");
      stops[i] = { ...stops[i], queueMinutes: clamp(Math.round(op.minutes), 0, 240), queueSource: "user" };
      break;
    }
  }
  return { ...trip, stops, revision: trip.revision + 1, status: "draft" };
}

export function applyOperations(trip: Trip, ops: TripOperation[]): Trip {
  return ops.reduce(applyOperation, trip);
}

/** Route option appended to the place ids (and so to the signature): avoid motorways. */
export const AVOID_MOTORWAY = "opt:avoid-motorway";

/**
 * Ordered place ids the route must DRIVE through: origin → stops → origin, or stops only (no origin).
 * A stop with chosen parking contributes the parking place: the car goes to the lot, the person walks.
 */
export function routePlaceIds(trip: Pick<Trip, "originId" | "stops"> & { scenic?: Trip["scenic"] }): string[] {
  const ids = trip.stops.map((s) => s.parking?.placeId ?? s.placeId);
  const out = trip.originId ? [trip.originId, ...ids, trip.originId] : ids;
  return trip.scenic?.avoidHighways ? [...out, AVOID_MOTORWAY] : out;
}

/** Walk minutes (one way) between a stop's parking and the place. */
export function walkMinutesOf(stop: TripStop): number {
  return stop.parking?.walkSeconds ? Math.max(1, Math.round(stop.parking.walkSeconds / 60)) : 0;
}

/** Number of driving legs the trip's route has. */
export function legCount(trip: Pick<Trip, "originId" | "stops">): number {
  return trip.originId ? trip.stops.length + 1 : Math.max(0, trip.stops.length - 1);
}

/** Stop index a leg drives to; -1 means the leg returns to the origin. */
export function legTarget(trip: Pick<Trip, "originId" | "stops">, legIndex: number): number {
  const i = trip.originId ? legIndex : legIndex + 1;
  return i < trip.stops.length ? i : -1;
}

export function routeSignature(trip: Pick<Trip, "originId" | "stops"> & { scenic?: Trip["scenic"] }): string {
  return routePlaceIds(trip).join(">");
}

export function signatureOf(placeIds: string[]): string {
  return placeIds.join(">");
}

export function resolveStops(trip: Trip): ResolvedStop[] {
  return trip.stops.map((stop, index) => ({ stop, place: getPlace(stop.placeId), index }));
}

export type ScheduleEntry = {
  stopId: string;
  arriveMinutes: number;
  /** When the visit itself starts: after any planned queue, or at the fixed time of a required stop. */
  startMinutes: number;
  departMinutes: number;
  /** Seconds of driving to reach this stop (leg i). */
  legSeconds: number;
  /** Planned queue (estimate) included before the visit. */
  queueMinutes: number;
  /** Arrival falls outside the listed opening hours. */
  closedOnArrival: boolean;
  /** Minutes the visit would still run after closing (0 = ends before closing). */
  pastClosingMinutes: number;
  /** Required stop with a fixed time: minutes late (> 0) for its scheduled time minus buffer. */
  lateMinutes: number;
  /** Walk from the chosen parking to the place (each way), minutes. */
  walkMinutes: number;
};

export type Schedule = {
  entries: ScheduleEntry[];
  returnMinutes: number;
  drivingSeconds: number;
  drivingMeters: number;
};

export function isOpenAt(place: Place, minutes: number): boolean {
  const h = place.hours;
  if (!h || h.open24h) return true;
  if (h.open === undefined || h.close === undefined) return true;
  const m = ((minutes % 1440) + 1440) % 1440;
  return m >= h.open && m <= h.close - 15;
}

/** Minutes after the listed close that a visit ending at `end` would run (0 if none / unknown hours). */
function pastClosing(place: Place, end: number): number {
  const h = place.hours;
  if (!h || h.open24h || h.close === undefined) return 0;
  return Math.max(0, Math.round(end - h.close));
}

/**
 * Timeline for a trip given the drive minutes of each leg (route legs, or planner estimates).
 * Each stop: arrive → planned queue → visit; a required stop with a fixed time waits for that time.
 * extraQueue lets the validator test delay scenarios.
 */
export function scheduleFromLegs(trip: Trip, legMinutes: number[], opts: { extraQueue?: (stop: TripStop) => number } = {}): Omit<Schedule, "drivingMeters"> {
  const roundTrip = !!trip.originId;
  let t = trip.departMinutes;
  const entries: ScheduleEntry[] = [];
  trip.stops.forEach((stop, i) => {
    const legIdx = roundTrip ? i : i - 1;
    const leg = legIdx >= 0 ? (legMinutes[legIdx] ?? 0) : 0;
    t += leg;
    const walk = walkMinutesOf(stop);
    t += walk;
    const arrive = t;
    const queue = (stop.queueMinutes ?? 0) + (opts.extraQueue?.(stop) ?? 0);
    let start = arrive + queue;
    let late = 0;
    const fixed = stop.constraint?.scheduledMinutes;
    if (fixed !== undefined) {
      // Be there by the fixed time minus the buffer; the stop itself starts at the fixed time.
      late = Math.max(0, Math.round(arrive - (fixed - stop.constraint!.bufferMinutes)));
      // A fixed-time stop starts at its time; its planned wait (e.g. at the curb) comes after that.
      start = Math.max(arrive, fixed) + queue;
    }
    const place = getPlace(stop.placeId);
    t = start + stop.plannedDurationMinutes + walk;
    entries.push({
      stopId: stop.id,
      arriveMinutes: arrive,
      startMinutes: start,
      departMinutes: t - walk,
      legSeconds: leg * 60,
      queueMinutes: queue,
      closedOnArrival: !isOpenAt(place, start),
      pastClosingMinutes: pastClosing(place, t),
      lateMinutes: late,
      walkMinutes: walk,
    });
  });
  if (roundTrip) t += legMinutes[legMinutes.length - 1] ?? 0;
  return { entries, returnMinutes: t, drivingSeconds: legMinutes.reduce((a, m) => a + m * 60, 0) };
}

/** Arrival times derive ONLY from route durations. Returns null when no route is available. */
export function computeSchedule(trip: Trip, route: RouteResult | undefined): Schedule | null {
  if (!route || route.legs.length !== legCount(trip)) return null;
  const s = scheduleFromLegs(
    trip,
    route.legs.map((l) => l.durationSeconds / 60),
  );
  return { ...s, drivingSeconds: route.legs.reduce((a, l) => a + l.durationSeconds, 0), drivingMeters: route.legs.reduce((a, l) => a + l.distanceMeters, 0) };
}
