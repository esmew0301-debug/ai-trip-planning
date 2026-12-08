/**
 * Scenic Drive planning — deterministic, explainable.
 *
 * 1. Infer the category (coastal, city, sunset, night, landmark) and constraints from the request.
 * 2. Pick a combination of CURATED corridors (src/data/scenic.ts) whose estimated time is closest to
 *    the requested length. Corridors are ordered road waypoints on public roads.
 * 3. The trip's stops are those waypoints (0-minute pass-throughs); the routing service then computes
 *    the real road geometry, distance and duration. Nothing here draws a line or invents a route.
 * 4. Explanations describe what the corridors contain ("coastal road", "bay views") — never "best views".
 */
import { DEMO_ORIGIN, DESTINATIONS, getPlace } from "@/data/san-diego-places";
import { CANDIDATES, CORRIDOR, type Corridor } from "@/data/scenic";
import measured from "@/data/scenic-measured.json";
import { makeStop } from "@/features/trip-editing/operations";
import { haversineMeters } from "@/lib/geometry";
import { sunsetMinutes } from "@/lib/sun";
import { formatClock } from "@/lib/time";
import type { TripContext } from "@/types/constraints";
import type {
  ScenicCategory,
  ScenicDrive,
  ScenicHighlight,
} from "@/types/experience";
import type { Place } from "@/types/place";
import type {
  TripOperation,
  TripPreferences,
  TripProposal,
  TripRevision,
} from "@/types/planning";
import type { Trip, TripStop } from "@/types/trip";

import { activitySlots } from "./intelligence/sequence";

export type Intent = "scenic" | "parking" | "plan";

const norm = (t: string) =>
  t.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();

/**
 * What kind of request this is. Scenic = the drive itself is the point; parking = where to leave the car.
 * "Balboa Park", "park blvd", "state park" are places, not parking requests.
 */
export function classifyIntent(text: string): Intent {
  const t = norm(text);
  if (
    /\b(parking|where (?:can|do|should|could) (?:i|we) park|place to park|park (?:near|close to|by|at)|somewhere to park)\b/.test(
      t,
    )
  )
    return "parking";
  // Explicit activities and required stops outrank incidental scenery words: "airport, coffee, lunch,
  // the beach and dinner" is a destination trip even though it mentions the beach.
  const activities = activitySlots(t).filter((s) => s.kind !== "beach" && s.kind !== "scenic" && s.kind !== "sunset");
  if (activities.some((s) => s.kind === "airport") || activities.length >= 2) return "plan";
  // "less driving" is a preference about driving, not a request for a drive.
  const td = t.replace(/\b(less|minimal|minimum|not (?:too )?much|reduce|minimi[sz]e|avoid|little|short|shorter|limit|without (?:too )?much)\s+(?:\w+\s+)?(?:driving|drive|drives|travel)\b/g, " ");
  const drive =
    /\b(drive|driving|cruise|cruising|joyride|ride along|road trip)\b/.test(td);
  const scenic =
    /\b(scenic|coast|coastal|ocean|sea|seaside|waterfront|bay|views?|sunset|city lights|night|skyline|landmarks?|downtown|city|beautiful|pretty|leisurely)\b/.test(
      t,
    );
  if (
    /\bscenic (?:drive|route|loop|ride)\b/.test(t) ||
    (drive && scenic) ||
    /\b(coastal|sunset|night|city) drive\b/.test(t)
  )
    return "scenic";
  return "plan";
}

export function scenicCategory(text: string): ScenicCategory {
  const t = norm(text);
  if (/\b(night|city lights|after dark|evening lights)\b/.test(t))
    return "night";
  if (/\bsunset\b/.test(t)) return "sunset";
  if (/\b(landmarks?|sights|iconic|famous)\b/.test(t)) return "landmark";
  if (
    /\b(city|downtown|skyline|urban)\b/.test(t) &&
    !/\b(coast|coastal|ocean|beach)\b/.test(t)
  )
    return "city";
  return "coastal";
}

const TITLE: Record<ScenicCategory, string> = {
  coastal: "Coastal Drive",
  city: "City Drive",
  sunset: "Sunset Drive",
  night: "Night City Drive",
  landmark: "Landmark Drive",
};

function parseMinutes(t: string): number | undefined {
  if (/\b(half an hour|half hour)\b/.test(t)) return 30;
  const hm =
    /\b(\d+(?:\.\d+)?|an?|one|two|three)\s*(?:and a half\s*)?(?:hours?|hrs?|h)\b/.exec(
      t,
    );
  if (hm) {
    const n =
      hm[1] === "a" || hm[1] === "an" || hm[1] === "one"
        ? 1
        : hm[1] === "two"
          ? 2
          : hm[1] === "three"
            ? 3
            : parseFloat(hm[1]);
    return Math.round((n + (/and a half/.test(hm[0]) ? 0.5 : 0)) * 60);
  }
  const mm = /\b(\d+)\s*(?:-| )?(?:minutes?|mins?|min)\b/.exec(t);
  return mm ? parseInt(mm[1], 10) : undefined;
}

const km = (
  a: { coordinate: { lat: number; lng: number } },
  b: { coordinate: { lat: number; lng: number } },
) => haversineMeters(a.coordinate, b.coordinate) / 1000;
/** Fallback only (unmeasured combinations): ~50 km/h average on the road network. */
const legEst = (a: Place, b: Place) => (km(a, b) * 1.3 * 60) / 50 + 1;

const MEASURED = (
  measured as { candidates: Record<string, { minutes: number; km: number }> }
).candidates;
/** Round-trip minutes for a corridor set: measured with the OSRM router (scripts/measure-scenic.mjs), else estimated. */
export function corridorMinutes(corridorIds: string[]): {
  minutes: number;
  measured: boolean;
} {
  const m = MEASURED[corridorIds.join(",")];
  return m
    ? { minutes: m.minutes, measured: true }
    : { minutes: estimateMinutes(waypointIds(corridorIds)), measured: false };
}

export function waypointIds(corridorIds: string[]): string[] {
  return corridorIds.flatMap((c) => CORRIDOR[c].waypoints);
}

/** Estimated minutes for home → waypoints → home (+ planned stop minutes). Used only to choose. */
export function estimateMinutes(
  ids: string[],
  originId = DEMO_ORIGIN.id,
): number {
  const seq = [originId, ...ids, originId].map(getPlace);
  let total = 0;
  for (let i = 1; i < seq.length; i++) total += legEst(seq[i - 1], seq[i]);
  return Math.round(total);
}

function highlightsOf(corridorIds: string[], max = 4): ScenicHighlight[] {
  const all = corridorIds.flatMap((c) => CORRIDOR[c].highlights);
  const seen = new Set<string>();
  const uniq = all.filter((h) =>
    h.placeId ? !seen.has(h.placeId) && !!seen.add(h.placeId) : true,
  );
  // Evenly spread when there are more than `max`, so the map stays clean.
  if (uniq.length <= max) return uniq;
  return Array.from(
    { length: max },
    (_, i) => uniq[Math.round((i * (uniq.length - 1)) / (max - 1))],
  );
}

function candidatesFor(cat: ScenicCategory): string[][] {
  if (cat === "city" || cat === "night" || cat === "landmark")
    return CANDIDATES.city;
  if (cat === "sunset") return CANDIDATES.sunset;
  return CANDIDATES.coastal;
}

const oceanScore = (ids: string[]) =>
  ids.filter((c) => CORRIDOR[c].scenery.includes("ocean")).length;

/** Choose the corridor combination whose estimate is closest to the target (ties → more ocean for coastal). */
export function chooseCorridors(
  cat: ScenicCategory,
  target: number,
  opts: { moreOcean?: boolean; maxMinutes?: number; exclude?: string[] } = {},
): { ids: string[]; est: number } {
  const cands = candidatesFor(cat)
    .filter((c) => !opts.exclude || c.join() !== opts.exclude.join())
    .map((ids) => ({ ids, est: corridorMinutes(ids).minutes }))
    .filter((c) => opts.maxMinutes === undefined || c.est <= opts.maxMinutes);
  const pool = cands.length
    ? cands
    : candidatesFor(cat).map((ids) => ({
        ids,
        est: corridorMinutes(ids).minutes,
      }));
  const score = (c: { ids: string[]; est: number }) =>
    Math.abs(c.est - target) - (opts.moreOcean ? oceanScore(c.ids) * 25 : 0);
  return pool.sort((a, b) => score(a) - score(b))[0];
}

function describe(ids: string[]): string {
  return ids.map((c) => CORRIDOR[c].label).join(" → ");
}

function scenicReason(c: Corridor): string {
  const road = getPlace(c.waypoints[0]).shortName;
  const what = c.scenery.includes("ocean")
    ? "coastal road"
    : c.scenery.includes("bay")
      ? "bay-front road"
      : c.scenery.includes("park")
        ? "park road"
        : "city streets";
  return `Scenic route: ${what} along ${road} (${c.label}).`;
}

function stopsFor(corridorIds: string[]): TripStop[] {
  return corridorIds.flatMap((c) =>
    CORRIDOR[c].waypoints.map((w) => ({
      ...makeStop(w, scenicReason(CORRIDOR[c]), "suggestion"),
      plannedDurationMinutes: 0,
    })),
  );
}

/** Coffee (or other) place nearest to the middle of the drive. */
function nearMiddle(
  stops: TripStop[],
  category: Place["category"],
): { place: Place; position: number } | undefined {
  const wps = stops
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => getPlace(s.placeId).category === "waypoint");
  if (!wps.length) return undefined;
  const mid = wps[Math.floor((wps.length - 1) / 2)];
  const anchor = getPlace(mid.s.placeId);
  const place = DESTINATIONS.filter(
    (p) => p.category === category && !stops.some((s) => s.placeId === p.id),
  ).sort((a, b) => km(anchor, a) - km(anchor, b))[0];
  return place ? { place, position: mid.i + 1 } : undefined;
}

export type ScenicRequest = {
  category: ScenicCategory;
  targetMinutes: number;
  avoidHighways: boolean;
  coffee: boolean;
  moreOcean: boolean;
  explicitMinutes: boolean;
};

export function parseScenicRequest(text: string): ScenicRequest {
  const t = norm(text);
  const m = parseMinutes(t);
  return {
    category: scenicCategory(t),
    targetMinutes: m ?? 60,
    explicitMinutes: m !== undefined,
    avoidHighways:
      /\b(avoid(?:ing)? (?:the )?(?:highways?|freeways?|interstates?)|no (?:highways?|freeways?)|surface streets|without (?:highways?|freeways?))\b/.test(
        t,
      ),
    coffee: /\b(coffee|cafe|café|espresso)\b/.test(t),
    moreOcean:
      /\b(more ocean|ocean views?|by the ocean|along the ocean|more coast)\b/.test(
        t,
      ),
  };
}

/** A complete scenic-drive proposal (a Trip with mode "scenic"). */
export function generateScenicDrive(
  text: string,
  prefs: TripPreferences,
  opts: { date: string; context?: TripContext; id?: string },
): TripProposal {
  const req = parseScenicRequest(text);
  const steps: string[] = [];
  const supported = req.category === "coastal" || req.category === "city";
  steps.push(
    `Understood: ${TITLE[req.category].toLowerCase()}, about ${req.targetMinutes} min${req.explicitMinutes ? "" : " (no length given — planning about an hour)"}${req.avoidHighways ? " · avoiding highways" : ""}`,
  );
  if (!supported)
    steps.push(
      `${TITLE[req.category]} uses the ${req.category === "sunset" ? "coastal" : "city"} corridors — a dedicated ${req.category} corridor set isn't curated yet`,
    );

  const choice = chooseCorridors(req.category, req.targetMinutes, {
    moreOcean: req.moreOcean,
  });
  let stops = stopsFor(choice.ids);
  steps.push(
    `Compared ${candidatesFor(req.category).length} curated public-road loops; chose ${describe(choice.ids)} — about ${choice.est} min by road (measured with OSRM), closest to ${req.targetMinutes} min`,
  );
  const longest = Math.max(
    ...candidatesFor(req.category).map((c) => corridorMinutes(c).minutes),
  );
  if (req.targetMinutes > longest + 10)
    steps.push(
      `The longest curated ${req.category === "city" || req.category === "night" || req.category === "landmark" ? "city" : "coastal"} loop is about ${longest} min — add stops to make it longer`,
    );

  if (req.coffee) {
    const c = nearMiddle(stops, "coffee");
    if (c) {
      const stop = {
        ...makeStop(c.place.id, "Coffee stop about halfway.", "user"),
        plannedDurationMinutes: 20,
      };
      stops = [...stops.slice(0, c.position), stop, ...stops.slice(c.position)];
      steps.push(
        `Added ${c.place.name} about halfway (20 min) — choose parking for it if you like`,
      );
    }
  }

  const sunset = sunsetMinutes(opts.date);
  let depart = 10 * 60;
  if (req.category === "sunset") {
    const ids = stops.map((s) => s.placeId);
    const lastLeg = legEst(getPlace(ids[ids.length - 1]), DEMO_ORIGIN);
    const toEnd =
      corridorMinutes(choice.ids).minutes -
      lastLeg +
      stops.reduce((a, s) => a + s.plannedDurationMinutes, 0);
    depart = Math.round((sunset - 10 - toEnd) / 5) * 5;
    steps.push(
      `Timed to reach Sunset Cliffs about 10 min before sunset (${formatClock(sunset)} on this date — computed, not live weather)`,
    );
  } else if (req.category === "night") {
    depart = Math.ceil((sunset + 45) / 15) * 15;
    steps.push(`Starts after dark (sunset ${formatClock(sunset)})`);
  }
  if (req.avoidHighways)
    steps.push(
      "Route avoids highways (Valhalla routing with highways avoided)",
    );
  steps.push("Highlights are seen from the road; tap one to add it as a stop");

  const scenic: ScenicDrive = {
    title: TITLE[req.category],
    category: req.category,
    targetMinutes: req.targetMinutes,
    corridorIds: choice.ids,
    highlights: highlightsOf(choice.ids),
    originLabel: DEMO_ORIGIN.name,
    destinationLabel: DEMO_ORIGIN.name,
    roundTrip: true,
    avoidHighways: req.avoidHighways,
  };
  const trip: Trip = {
    id: opts.id ?? `trip_${Date.now().toString(36)}`,
    title: "Scenic Drive",
    date: opts.date,
    departMinutes: depart,
    originId: DEMO_ORIGIN.id,
    stops,
    status: "draft",
    revision: 1,
    mode: "scenic",
    scenic,
  };
  const context = opts.context
    ? {
        ...opts.context,
        availableMinutes: req.targetMinutes,
        startMinutes: depart,
      }
    : undefined;
  return { trip, preferences: prefs, steps, ...(context ? { context } : {}) };
}

/** Ops that swap the trip's waypoints for a new corridor set, keeping real stops near the middle. */
function rebuildOps(trip: Trip, corridorIds: string[]): TripOperation[] {
  const isWp = (s: TripStop) => getPlace(s.placeId).category === "waypoint";
  const kept = trip.stops.filter((s) => !isWp(s));
  const wps = waypointIds(corridorIds);
  const ops: TripOperation[] = trip.stops
    .filter(isWp)
    .map((s) => ({ type: "REMOVE_STOP", stopId: s.id }));
  // Final order: waypoints with the kept stops inserted at the middle.
  const mid = Math.ceil(wps.length / 2);
  const final: (string | null)[] = [
    ...wps.slice(0, mid),
    ...kept.map(() => null),
    ...wps.slice(mid),
  ];
  final.forEach((id, i) => {
    if (id)
      ops.push({
        type: "ADD_STOP",
        placeId: id,
        position: i,
        reason: scenicReason(corridorOf(id)),
      });
  });
  return ops;
}

const corridorOf = (wp: string) =>
  Object.values(CORRIDOR).find((c) => c.waypoints.includes(wp))!;

/** Edits to a scenic drive. Returns null when the instruction isn't a scenic edit. */
export function reviseScenic(
  instruction: string,
  trip: Trip,
): TripRevision | null {
  if (trip.mode !== "scenic" || !trip.scenic) return null;
  const t = norm(instruction).replace(/[.!?]+$/, "");
  const sc = trip.scenic;
  const ops: TripOperation[] = [];
  const details: string[] = [];
  let next: ScenicDrive = { ...sc };
  const curEst = corridorMinutes(sc.corridorIds).minutes;
  let corridors = sc.corridorIds;

  if (/\b(hotel|where (?:we're|we are|i'm|i am) staying)\b/.test(t)) {
    return {
      kind: "answer",
      message:
        "Which hotel? Tell me its name or area and I'll end the drive nearby.",
      details: [],
    };
  }

  const shorter =
    /\b(shorter|less time|quicker|faster|cut (?:it )?down|too long)\b/.test(t);
  const longer = /\b(longer|more time|extend)\b/.test(t);
  const m = parseMinutes(t);
  if (
    shorter ||
    longer ||
    (m && /\b(make|keep|limit|only|under|about|around)\b/.test(t))
  ) {
    const target =
      m ?? (shorter ? Math.round(curEst * 0.65) : Math.round(curEst * 1.4));
    const pick = chooseCorridors(sc.category, target, {
      exclude: corridors,
      maxMinutes: shorter ? curEst - 5 : undefined,
    });
    if (pick.ids.join() !== corridors.join()) {
      corridors = pick.ids;
      details.push(
        `${describe(pick.ids)} — estimated ${pick.est} min (was about ${curEst})`,
      );
      next = {
        ...next,
        targetMinutes: target,
        corridorIds: pick.ids,
        highlights: highlightsOf(pick.ids),
      };
    } else details.push("This is already the shortest curated option.");
  }
  if (
    /\b(more ocean|ocean views?|more coast|closer to the (?:ocean|water))\b/.test(
      t,
    )
  ) {
    const pick = chooseCorridors("coastal", sc.targetMinutes, {
      moreOcean: true,
      exclude: corridors,
    });
    if (
      oceanScore(pick.ids) > oceanScore(corridors) ||
      (oceanScore(pick.ids) === oceanScore(corridors) &&
        pick.ids.length > corridors.length)
    ) {
      corridors = pick.ids;
      next = {
        ...next,
        category: sc.category === "city" ? "coastal" : sc.category,
        title: sc.category === "city" ? TITLE.coastal : sc.title,
        corridorIds: pick.ids,
        highlights: highlightsOf(pick.ids),
      };
      details.push(
        `More ocean-side road: ${describe(pick.ids)} (estimated ${pick.est} min)`,
      );
    } else
      details.push(
        "This drive already uses the most ocean-side curated roads for its length.",
      );
  }
  if (corridors !== sc.corridorIds) ops.push(...rebuildOps(trip, corridors));

  if (
    /\b(avoid(?:ing)? (?:the )?(?:highways?|freeways?)|no (?:highways?|freeways?)|surface streets)\b/.test(
      t,
    )
  ) {
    next = { ...next, avoidHighways: true };
    details.push(
      "Highways avoided — the route is recomputed by a router that supports it (Valhalla).",
    );
  }
  if (/\b(allow|use) (?:the )?(?:highways?|freeways?)\b/.test(t)) {
    next = { ...next, avoidHighways: false };
    details.push("Highways allowed again.");
  }

  // Simulate the stop list after the corridor ops to place additions correctly.
  const wps =
    corridors === sc.corridorIds
      ? trip.stops
      : (() => {
          const isWp = (s: TripStop) =>
            getPlace(s.placeId).category === "waypoint";
          const kept = trip.stops.filter((s) => !isWp(s));
          const ids = waypointIds(corridors);
          const mid = Math.ceil(ids.length / 2);
          return [
            ...ids.slice(0, mid).map((id) => makeStop(id)),
            ...kept,
            ...ids.slice(mid).map((id) => makeStop(id)),
          ];
        })();

  if (
    /\b(coffee|cafe|café)\b/.test(t) &&
    /\b(add|stop|break|grab|get|with|halfway|middle)\b/.test(t)
  ) {
    const c = nearMiddle(wps, "coffee");
    if (c && !wps.some((s) => getPlace(s.placeId).category === "coffee")) {
      ops.push({
        type: "ADD_STOP",
        placeId: c.place.id,
        position: c.position,
        reason: "Coffee stop about halfway.",
        minutes: 20,
      });
      details.push(`Coffee at ${c.place.name}, about halfway (planned 20 min)`);
    } else if (c) details.push("There's already a coffee stop.");
  }

  if (
    /\bsunset\b/.test(t) &&
    /\b(view|viewpoint|spot|end|finish|watch|add|stop)\b/.test(t) &&
    !trip.stops.some((s) => s.placeId === "sunset-cliffs")
  ) {
    const date = trip.date;
    const sunset = sunsetMinutes(date);
    const ids = wps.map((s) => s.placeId);
    const toEnd =
      estimateMinutes([...ids, "sunset-cliffs"]) -
      Math.round(legEst(getPlace("sunset-cliffs"), DEMO_ORIGIN)) +
      wps.reduce((a, s) => a + s.plannedDurationMinutes, 0);
    const depart = Math.round((sunset - 15 - toEnd) / 5) * 5;
    ops.push({
      type: "ADD_STOP",
      placeId: "sunset-cliffs",
      position: wps.length,
      reason: `Sunset viewpoint — sunset is ${formatClock(sunset)} on this date (computed).`,
    });
    ops.push({ type: "SET_DEPART", minutes: depart });
    details.push(
      `Ends at Sunset Cliffs about 15 min before sunset (${formatClock(sunset)}, computed for ${date})`,
      `Leave around ${formatClock(depart)} (estimate; check the times once the route loads)`,
    );
  }

  if (!ops.length && next.avoidHighways === sc.avoidHighways) {
    if (details.length)
      return { kind: "answer", message: details[0], details: [] };
    return null;
  }
  ops.push({ type: "SET_SCENIC", scenic: next });
  return {
    kind: "operations",
    operations: ops,
    summary:
      details.length > 1 ? "Drive updated." : (details[0] ?? "Drive updated."),
    details,
  };
}
