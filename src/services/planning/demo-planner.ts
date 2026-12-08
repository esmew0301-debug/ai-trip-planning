/**
 * DemoTripPlanner — a deterministic, explainable, rule-based planner.
 *
 * It is NOT a language model. It recognises a documented vocabulary (see vocabulary.ts and
 * docs/demo-guide.md) and selects places from the demo catalogue. Candidate comparisons use measured
 * road-network drive times (data/drive-times.ts); the trip's own route is always routed live.
 */
import { DEMO_ORIGIN, DESTINATIONS, PLACES, findPlace, getPlace } from "@/data/san-diego-places";
import { applyOperations, isOpenAt, makeStop, plannedQueue } from "@/features/trip-editing/operations";
import { haversineMeters } from "@/lib/geometry";
import { sunsetMinutes } from "@/lib/sun";
import { formatClock } from "@/lib/time";
import type { TripContext } from "@/types/constraints";
import type { Place } from "@/types/place";
import type {
  Interest,
  PlaceCandidate,
  TripOperation,
  TripPreferences,
  TripProposal,
  TripRevision,
} from "@/types/planning";
import type { Trip, TripStop } from "@/types/trip";
import { SERVICE_ANIMAL_NOTE, fact, suitability } from "@/data/facilities";
import { practicalInfo } from "@/data/practical-info";
import { classifyIntent, reviseScenic } from "./scenic-planner";
import { roadDrive } from "@/data/drive-times";
import { optimizeSequence, rankingWeights, type Candidate, type DriveFn, type Layer } from "./intelligence/route-optimizer";
import type { FacilityKey, TravelerNeeds } from "@/types/experience";
import { typicalCost } from "./intelligence/budget";
import { minBudget, parseClock, parseContext, travelersOf } from "./intelligence/preferences";
import { activitySlots, isFullPlanRequest, isMealKind, isSequenced, slotLabel, type ActivitySlot } from "./intelligence/sequence";
import type { TripPlanner } from "./planner";
import {
  CATEGORY_REFS,
  INTEREST_LABEL,
  INTEREST_WORDS,
  NUMBER_WORDS,
  ORDINALS,
  escapeRe,
  hasWord,
  matchesInterest,
} from "./vocabulary";

// ————————————————————————————————————————————— constants

/** Approximate sunset in San Diego on the demo trip date (July 29). Used only for scheduling hints. */
export const DEMO_TRIP_DATE = "2026-07-29";
/** Sunset on the demo trip date, computed (NOAA algorithm) for San Diego. */
export const SUNSET_MINUTES = sunsetMinutes(DEMO_TRIP_DATE);
const DEFAULT_BUDGET = 300;

const ALIASES: Record<string, string[]> = {
  "la-jolla-cove": ["la jolla cove", "the cove"],
  "sunset-cliffs": ["sunset cliffs"],
  "seaport-village": ["seaport village", "seaport"],
  bencotto: ["bencotto"],
  "lofty-coffee": ["lofty coffee", "lofty"],
  "balboa-park": ["balboa park", "balboa"],
  "uss-midway": ["uss midway", "midway"],
  "torrey-pines": ["torrey pines"],
  "coronado-beach": ["coronado"],
  "ocean-beach-pier": ["ocean beach pier", "ocean beach", "ob pier"],
  "pacific-beach": ["pacific beach", "crystal pier"],
  "la-jolla-shores": ["la jolla shores"],
  "mount-soledad": ["mt. soledad", "mt soledad", "mount soledad", "soledad"],
  cabrillo: ["cabrillo", "lighthouse"],
  "old-town": ["old town"],
  gaslamp: ["gaslamp"],
  "liberty-station": ["liberty station", "liberty public market", "liberty market"],
  "fashion-valley": ["fashion valley"],
  "civico-1845": ["civico 1845", "civico"],
  "cucina-urbana": ["cucina urbana"],
  "buona-forchetta": ["buona forchetta"],
  "piatti-la-jolla": ["piatti"],
  "point-loma-seafoods": ["point loma seafoods"],
  "bird-rock-coffee": ["bird rock"],
  "james-coffee": ["james coffee"],
  "communal-coffee": ["communal coffee", "communal"],
  "shelter-island": ["shelter island"],
  "san-airport": ["san diego international airport", "san diego airport", "the airport", "airport", "lindbergh field"],
  "san-diego-zoo": ["san diego zoo", "the zoo", "zoo"],
  "childrens-pool": ["children's pool", "childrens pool"],
  "taco-stand": ["taco stand"],
  "old-town-mexican-cafe": ["old town mexican cafe", "old town mexican café"],
};

// ————————————————————————————————————————————— helpers

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Estimated drive minutes from straight-line distance. Internal ranking only — never displayed as a drive time. */
/** Drive minutes: the measured road time between catalogue places; a labelled straight-line estimate otherwise. */
export function estDriveMinutes(a: Place, b: Place): number {
  const r = roadDrive(a.id, b.id);
  if (r) return r.minutes;
  return straightLineMinutes(a, b);
}
function straightLineMinutes(a: Place, b: Place): number {
  const km = haversineMeters(a.coordinate, b.coordinate) / 1000;
  return (km * 1.35 * 60) / 38 + 4;
}

function km(a: Place, b: Place) {
  return haversineMeters(a.coordinate, b.coordinate) / 1000;
}

/** Find places named in the text. Longest alias wins; returns ids in order of appearance. */
export function findNamedPlaces(text: string, pool: Place[] = DESTINATIONS): { id: string; at: number; alias: string }[] {
  const t = normalize(text);
  const hits: { id: string; at: number; alias: string }[] = [];
  for (const p of pool) {
    const aliases = [...(ALIASES[p.id] ?? []), p.name.toLowerCase()];
    for (const a of aliases.sort((x, y) => y.length - x.length)) {
      const m = new RegExp(`(^|[^a-z])${escapeRe(a)}($|[^a-z])`).exec(t);
      if (m) {
        hits.push({ id: p.id, at: m.index, alias: a });
        break;
      }
    }
  }
  // drop hits whose alias is contained in a longer overlapping alias (e.g. "ocean beach" inside "ocean beach pier")
  return hits
    .filter((h) => !hits.some((o) => o !== h && o.alias.length > h.alias.length && o.alias.includes(h.alias) && Math.abs(o.at - h.at) < o.alias.length))
    .sort((a, b) => a.at - b.at);
}

function parseNumber(token: string): number | undefined {
  if (/^\d+(\.\d+)?$/.test(token)) return parseFloat(token);
  return NUMBER_WORDS[token];
}

export function parseDuration(text: string): number | undefined {
  const t = normalize(text);
  if (/\b(all|full|whole|entire) day\b/.test(t)) return 480;
  if (/\bhalf[- ]a?[- ]?day\b/.test(t)) return 240;
  const hm = /\b(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight)\s*(?:and a half\s*)?(hours?|hrs?|h)\b/.exec(t);
  if (hm) {
    const n = parseNumber(hm[1]) ?? 0;
    const half = /and a half/.test(hm[0]) ? 0.5 : 0;
    return Math.round((n + half) * 60);
  }
  const mm = /\b(\d+)\s*(minutes|mins|min)\b/.exec(t);
  if (mm) return parseInt(mm[1], 10);
  return undefined;
}

// ————————————————————————————————————————————— parsing

export function parsePreferences(input: string): TripPreferences {
  const t = normalize(input);
  const recognized: string[] = [];
  const named = findNamedPlaces(t);
  // Remove named-place text before keyword matching so "Sunset Cliffs" doesn't also imply "sunset".
  let stripped = t;
  for (const n of named) stripped = stripped.replace(n.alias, " ");
  // "a coffee shop" is coffee, not shopping.
  stripped = stripped.replace(/\b(coffee|tea|donut|doughnut|ice cream|juice) shops?\b/g, "$1");

  const interests: Interest[] = [];
  (Object.keys(INTEREST_WORDS) as Interest[]).forEach((k) => {
    if (INTEREST_WORDS[k].some((w) => hasWord(stripped, w))) interests.push(k);
  });
  // "Italian" already implies food.
  if (interests.includes("italian")) {
    const i = interests.indexOf("food");
    if (i >= 0) interests.splice(i, 1);
  }
  // A beach + a separate scenic/sunset request should yield two places; "coast" alone doesn't imply scenic.
  if (interests.length) recognized.push(interests.map((i) => INTEREST_LABEL[i]).join(", "));

  const dl = DRIVE_LIMIT.exec(t);
  const maxDriveMinutes = dl ? parseNumber(dl[1]) : undefined;
  if (maxDriveMinutes) recognized.push(`within ${maxDriveMinutes} min drive`);
  const availableMinutes = parseDuration(dl ? t.replace(dl[0], " ") : t);
  if (availableMinutes) recognized.push(`about ${availableMinutes >= 60 ? `${+(availableMinutes / 60).toFixed(1)} hours` : `${availableMinutes} minutes`}`);

  let stopCount: number | undefined;
  const sc = /\b(\d|one|two|three|four|five|six|a couple of|couple of)\s+(stops|places|spots|destinations)\b/.exec(t);
  if (sc) stopCount = parseNumber(sc[1].replace(/^a /, "").replace(/ of$/, "")) ?? 2;
  else if (/\b(fewer|few|just a couple|not too many) (stops|places)\b/.test(t)) stopCount = 2;
  if (stopCount) recognized.push(`${stopCount} stops`);

  const minimizeDriving =
    /\b(avoid|minimi[sz]e|reduce|less|limit|not (too )?much|without (too )?much|little|short|shorter)\b[^.]*\b(driving|drive|drives|travel)\b/.test(t) ||
    /\b(close by|nearby|close together|not far)\b/.test(t);
  if (minimizeDriving) recognized.push("less driving");
  const preferHighRating = /\b(good|great|high|higher|top|best|well)[- ]?(rated|ratings?|reviews?|reviewed)\b/.test(t);
  if (preferHighRating) recognized.push("good ratings");

  const namedPlaceIds = named.map((n) => n.id);
  if (namedPlaceIds.length) recognized.push(namedPlaceIds.map((id) => getPlace(id).name).join(", "));

  return { raw: input, interests, availableMinutes, stopCount, minimizeDriving, preferHighRating, namedPlaceIds, recognized, ...(maxDriveMinutes ? { maxDriveMinutes } : {}) };
}

/** "within a 10-minute drive", "less than 15 min away", "no more than 20 minutes from home". */
const DRIVE_LIMIT =
  /\b(?:within|under|less than|no more than|at most|max(?:imum)?(?: of)?)\s+(?:an?\s+)?(\d{1,3}|five|ten|fifteen|twenty|thirty)[- ]?(?:minutes?|mins?)(?:'s?)?(?:[- ](?:drive|driving|ride))?(?:\s+(?:drive|driving|ride|away|from (?:home|here)))?/;

// ————————————————————————————————————————————— ordering

const isSunsetStop = (p: Place, prefs?: { interests: Interest[] }) =>
  (p.category === "sunset" || p.tags.includes("sunset")) && (!prefs || prefs.interests.includes("sunset"));

function permutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  const out: T[][] = [];
  arr.forEach((x, i) => {
    for (const p of permutations([...arr.slice(0, i), ...arr.slice(i + 1)])) out.push([x, ...p]);
  });
  return out;
}

export function routeCost(placeIds: string[], originId: string | null = DEMO_ORIGIN.id): number {
  const seq = (originId ? [originId, ...placeIds, originId] : placeIds).map(getPlace);
  let c = 0;
  for (let i = 1; i < seq.length; i++) c += estDriveMinutes(seq[i - 1], seq[i]);
  return c;
}

/** Estimated arrival minutes for each stop of a sequence (planner-internal). Includes planned queues and fixed start times. */
function estArrivals(
  seq: string[],
  depart: number,
  originId: string | null = DEMO_ORIGIN.id,
  durations?: Map<string, number>,
  fixedStart?: Map<string, number>,
): number[] {
  const out: number[] = [];
  let t = depart;
  let prev = originId ? getPlace(originId) : null;
  for (const id of seq) {
    const p = getPlace(id);
    if (prev) t += estDriveMinutes(prev, p);
    out.push(t);
    const fixed = fixedStart?.get(id);
    t = (fixed !== undefined ? Math.max(t, fixed) : t) + plannedQueue(id) + (durations?.get(id) ?? p.visitMinutes);
    prev = p;
  }
  return out;
}

/** Departure that reaches `sunsetId` ~35 min before sunset. */
function departForSunset(seq: string[], sunsetId: string, originId: string | null = DEMO_ORIGIN.id, durations?: Map<string, number>): number {
  const idx = seq.indexOf(sunsetId);
  const arr = estArrivals(seq, 0, originId, durations)[idx];
  return Math.floor((SUNSET_MINUTES - 35 - arr) / 15) * 15;
}

/**
 * Best order by estimated driving (brute force, ≤7 free stops).
 * - `pins` fix stops to positions (index -1 = last), e.g. a pickup first and the sunset stop last.
 *   `fixed` / `lastId` are the single-pin shorthands.
 * - `depart` (or `sunsetId`) enables time penalties: a place visited while closed, a meal stop
 *   outside its meal window (`windows`), arriving after a fixed start (`fixedStart`).
 */
export function bestOrder(
  placeIds: string[],
  opts: {
    lastId?: string;
    fixed?: { id: string; index: number };
    pins?: { id: string; index: number }[];
    originId?: string | null;
    depart?: number;
    sunsetId?: string;
    durations?: Map<string, number>;
    windows?: Map<string, [number, number]>;
    fixedStart?: Map<string, number>;
  } = {},
): string[] {
  const pins = [...(opts.pins ?? [])];
  if (opts.fixed) pins.push(opts.fixed);
  else if (opts.lastId) pins.push({ id: opts.lastId, index: -1 });
  const pinned = new Set(pins.map((p) => p.id));
  const free = placeIds.filter((id) => !pinned.has(id));
  if (free.length > 7) return placeIds; // keep brute force bounded
  const n = placeIds.length;
  // Resolve pin indices (-1 = last) and insert in ascending order so earlier pins don't shift later ones.
  const resolved = pins.filter((p) => placeIds.includes(p.id)).map((p) => ({ id: p.id, index: p.index < 0 ? n + p.index : Math.min(p.index, n - 1) })).sort((a, b) => a.index - b.index);
  let best = placeIds;
  let bestCost = Infinity;
  for (const p of permutations(free)) {
    const seq = [...p];
    for (const pin of resolved) seq.splice(pin.index, 0, pin.id);
    let c = routeCost(seq, opts.originId);
    const depart = opts.sunsetId ? departForSunset(seq, opts.sunsetId, opts.originId, opts.durations) : opts.depart;
    if (depart !== undefined) {
      const arr = estArrivals(seq, depart, opts.originId, opts.durations, opts.fixedStart);
      seq.forEach((id, i) => {
        if (!isOpenAt(getPlace(id), arr[i])) c += 90;
        const w = opts.windows?.get(id);
        if (w && (arr[i] < w[0] || arr[i] > w[1])) c += 30 + Math.min(arr[i] < w[0] ? w[0] - arr[i] : arr[i] - w[1], 180) / 3;
        const f = opts.fixedStart?.get(id);
        if (f !== undefined && arr[i] > f) c += 200;
      });
    }
    if (c < bestCost - 1e-9) {
      bestCost = c;
      best = seq;
    }
  }
  return best;
}

// ————————————————————————————————————————————— generation

/** Classic highlights for a first visit (balanced across coast, culture and the bay). */
export const ICONIC = [
  "balboa-park",
  "la-jolla-cove",
  "childrens-pool",
  "sunset-cliffs",
  "coronado-beach",
  "old-town",
  "seaport-village",
  "uss-midway",
  "cabrillo",
  "san-diego-zoo",
];

type MealSlot = "breakfast" | "lunch" | "dinner";
/** When a meal stop should START (minutes after midnight). Used as a soft ordering constraint. */
export const MEAL_WINDOW: Record<MealSlot, [number, number]> = {
  breakfast: [7 * 60 + 30, 10 * 60],
  lunch: [11 * 60 + 30, 14 * 60],
  dinner: [17 * 60 + 30, 20 * 60 + 30],
};
/** Minutes to arrive before a fixed-time obligation (pickup, reservation). */
export const REQUIRED_BUFFER = 10;
/** Upper bound of chosen stops (excluding a required stop) — keeps the day calm and brute-force ordering cheap. */
const MAX_STOPS = 6;

const isMealPlace = (p: Place) => p.category === "italian" || p.category === "restaurant";
const toMin = (hhmm: string) => parseInt(hhmm.slice(0, 2), 10) * 60 + parseInt(hhmm.slice(3), 10);
const short = (p: Place) => p.shortName ?? p.name;

/** Resolve generic references to catalogue ids (kept out of the pure preference parser). */
export const placeIdFor = (kind: "airport") => (kind === "airport" ? "san-airport" : undefined);

/** Merge what the request says into the active-trip memory. */
export function contextFor(prefs: TripPreferences, prev?: TripContext): { context: TripContext; recognized: string[] } {
  const { context, recognized } = parseContext(prefs.raw, prev, placeIdFor);
  const requiredIds = new Set(context.requiredStops.map((r) => r.placeId));
  context.interests = [...new Set([...context.interests, ...prefs.interests])];
  context.mustVisit = [...new Set([...context.mustVisit, ...prefs.namedPlaceIds.filter((id) => !requiredIds.has(id))])];
  if (prefs.availableMinutes) context.availableMinutes = prefs.availableMinutes;
  return { context, recognized };
}

/** Does the request give the demo planner anything to plan around? */
export function hasPlanningSignal(prefs: TripPreferences, ctx: TripContext, placeIds: string[] = []): boolean {
  return !!(
    prefs.interests.length ||
    prefs.namedPlaceIds.length ||
    placeIds.length ||
    ctx.firstTimeVisitor ||
    ctx.requiredStops.length ||
    ctx.budget.signal ||
    ctx.budget.perPerson !== undefined ||
    ctx.travelers.some((t) => t.budgetAmount !== undefined)
  );
}

/** Scoring knobs shared by generation, "add", "replace" and alternatives. */
type CostPolicy = { low: boolean; cap?: number; groupSize: number; avoid: Set<string>; needs?: TravelerNeeds };

function costPolicy(ctx: TripContext | undefined): CostPolicy {
  return {
    low: ctx?.budget.signal === "low",
    cap: minBudget(ctx),
    groupSize: Math.max(1, ctx?.groupSize ?? 1),
    avoid: new Set(ctx?.avoid ?? []),
    needs: ctx?.needs,
  };
}

/** Suitability for the group (dog, toddler, little walking…): confirmed fit helps, confirmed conflicts weigh heavily. */
function needsPenalty(p: Place, pol: CostPolicy | undefined): number {
  return pol?.needs ? -suitability(p, pol.needs).score : 0;
}

/** Cost penalty for ranking. A low-budget signal favours free & cheap; a numeric cap rules out what one stop can't afford. */
function costPenalty(p: Place, pol: CostPolicy): number {
  const n = needsPenalty(p, pol);
  return n + baseCostPenalty(p, pol);
}
function baseCostPenalty(p: Place, pol: CostPolicy): number {
  const c = typicalCost(p.id, pol.groupSize);
  if (pol.cap !== undefined && c !== undefined && c > pol.cap * 0.6) return Infinity;
  if (!pol.low) return c !== undefined && c > 50 ? 4 : 0;
  if (c === undefined) return 6;
  return c === 0 ? -4 : c * 0.45 + 4;
}

function pickFor(
  interest: Interest,
  chosen: Place[],
  exclude: Set<string>,
  minimizeDriving: boolean,
  raw = "",
  pol?: CostPolicy,
): Place | undefined {
  const pool = DESTINATIONS.filter((p) => !exclude.has(p.id) && !pol?.avoid.has(p.id) && p.category !== "airport" && matchesInterest(p, interest));
  if (!pool.length) return undefined;
  const anchor = chosen.length ? chosen : [DEMO_ORIGIN];
  const w = minimizeDriving ? 1.6 : 0.6;
  // Prefer the canonical sunset spot for "sunset" (dedicated category), and the design's places on ties.
  const score = (p: Place) => {
    const near = Math.min(...anchor.map((a) => km(a, p)));
    let s = (p.rating ?? 4) * 10 - near * w;
    if (interest === "sunset" && p.category === "sunset") s += 6;
    if (interest === "beach" && p.tags.includes("scenic")) s += 1;
    // Specific words from the request ("seafood", "pizza", "tide pools") beat a generic match.
    if (raw && p.tags.some((tg) => tg.length > 3 && !["food", "restaurant", "lunch", "dinner"].includes(tg) && hasWord(raw, tg))) s += 12;
    if (pol) s -= costPenalty(p, pol);
    return s;
  };
  const best = pool.map((p) => ({ p, s: score(p) })).filter((x) => x.s > -Infinity).sort((a, b) => b.s - a.s)[0];
  if (best || !pol) return best?.p;
  // Everything of this kind is above the budget cap: still honour the request with the cheapest option
  // (the validator flags it per traveler) rather than silently dropping what the user asked for.
  return pool.sort((a, b) => (typicalCost(a.id, pol.groupSize) ?? Infinity) - (typicalCost(b.id, pol.groupSize) ?? Infinity) || score({ ...b }) - score({ ...a }))[0];
}

const REASON: Record<Interest, string> = {
  beach: "Selected for coastal views.",
  scenic: "Selected for scenic views.",
  sunset: "Suggested as a sunset stop.",
  italian: "Added based on your Italian food preference.",
  food: "Added so you have a meal stop.",
  coffee: "Added for your coffee break.",
  shopping: "Added for shopping.",
  park: "Added for a park visit.",
  museum: "Added for history & culture.",
};

/** Nearest-neighbour drive estimate — cheap enough to call inside selection loops. */
function quickDrive(ids: string[], originId: string | null = DEMO_ORIGIN.id): number {
  const left = ids.map(getPlace);
  let cur = originId ? getPlace(originId) : left.shift();
  let total = 0;
  while (cur && left.length) {
    let bi = 0;
    for (let i = 1; i < left.length; i++) if (km(cur, left[i]) < km(cur, left[bi])) bi = i;
    total += estDriveMinutes(cur, left[bi]);
    cur = left.splice(bi, 1)[0];
  }
  if (originId && cur) total += estDriveMinutes(cur, getPlace(originId));
  return total;
}

const timeOf = (ps: Place[], scale = 1) => quickDrive(ps.map((p) => p.id)) + ps.reduce((a, p) => a + p.visitMinutes * scale + plannedQueue(p.id), 0);

// ————————————————————————————————————————————— intent & constraints

/** The user asked for a whole day of suggestions, not just the activities they listed. */
export function wantsFullDay(raw: string): boolean {
  return /\b((?:full|whole|entire) day|day trip|all day|explore|sightseeing|show (?:me|us|them) around|things to do|fill (?:my|the|our) day|(?:a few|some) more (?:stops|places)|plan (?:my|our|a|the) (?:whole )?(?:day|weekend)|first (?:time|visit)|never been)\b/.test(raw);
}

/**
 * Hard constraints on one step's candidates. Never empties the pool silently: if nothing satisfies a
 * constraint, the best remaining option is kept and the plan says so.
 *   · who's coming: places with a confirmed conflict (dogs not allowed, steep for limited walking…) go;
 *     with a dog, places whose dog policy is known (official or reported) beat unconfirmed ones
 *   · "within a 10-minute drive": measured from home
 */
function constrainPool(pool: Place[], role: string, ctx: TripContext, prefs: TripPreferences, drive: DriveFn, notes: string[]): Place[] {
  let out = pool;
  const needs = ctx.needs;
  if (needs && Object.values(needs).some(Boolean)) {
    const ok = out.filter((p) => suitability(p, needs).conflicts.length === 0);
    if (ok.length) out = ok;
    else if (out.length) notes.push(`${role}: every option conflicts with ${needsWords(needs)} — check the details`);
    if (needs.dog && !needs.serviceAnimal) {
      const known = out.filter((p) => {
        const f = fact(p, "dogs");
        return f.confidence !== "unknown" && f.ok;
      });
      if (known.length) out = known;
      else if (out.length) notes.push(`${role}: no place with a known dog policy — the pick is marked “Dog policy not confirmed”`);
    }
  }
  const limit = prefs.maxDriveMinutes;
  if (limit && out.length) {
    const near = out.filter((p) => drive(DEMO_ORIGIN.id, p.id).minutes <= limit);
    if (near.length) out = near;
    else {
      const closest = [...out].sort((a, b) => drive(DEMO_ORIGIN.id, a.id).minutes - drive(DEMO_ORIGIN.id, b.id).minutes)[0];
      notes.push(`${role}: nothing within ${limit} min of home — the closest is ${short(closest)}, ${Math.round(drive(DEMO_ORIGIN.id, closest.id).minutes)} min away`);
      out = [closest];
    }
  }
  return out;
}

const needsWords = (n: TravelerNeeds) =>
  [n.dog && !n.serviceAnimal && "your dog", n.wheelchair && "wheelchair access", n.limitedWalking && "limited walking", n.seniors && !n.limitedWalking && "seniors", n.toddler ? "a toddler" : n.children && "children", n.stroller && "a stroller"]
    .filter(Boolean)
    .join(", ");

/** "your parents", "your grandparents", "seniors" — the user's own words where possible. */
function seniorWords(raw: string): string {
  const m = /\b(?:my|our) (parents|grandparents|grandma|grandpa|mom and dad|in-laws)\b/.exec(raw);
  return m ? `your ${m[1]}` : /\bgrandparents?\b/.test(raw) ? "your grandparents" : "older travelers";
}

/** What a place is, in a few words, from its catalogue tags (never from demo ratings). */
const TAG_PHRASE: [string, string][] = [
  ["off-leash", "Off-leash dog beach"],
  ["panorama", "Panoramic views over the city and coast"],
  ["cliffs", "Coastal cliffs above the ocean"],
  ["lighthouse", "Lighthouse with bay and ocean views"],
  ["sea lions", "Sea lions and a sheltered cove"],
  ["seals", "Seals on a small sheltered beach"],
  ["skyline", "Bay and skyline views"],
  ["hike", "Clifftop trails above the ocean"],
  ["ship", "Aircraft-carrier museum on the bay"],
  ["gardens", "Gardens and museums"],
  ["history", "Historic old town"],
  ["food hall", "Shops and a food hall"],
  ["mall", "Large mall"],
  ["waterfront", "Waterfront shops and paths"],
  ["swim", "Calm water for swimming"],
  ["pier", "Beach beside the pier"],
  ["ocean view", "Ocean-view patio"],
];
const whatItIs = (p: Place) => TAG_PHRASE.find(([t]) => p.tags.includes(t))?.[1];

/**
 * Why THIS place suits THIS request: the most relevant need (dog, parents, wheelchair, toddler) with
 * its source, else what the place is; then how it fits the route. Unconfirmed facts are said to be
 * unconfirmed. Short: one or two lines in the sidebar.
 */
function stopReason(place: Place, slot: ActivitySlot, prev: Place, driveMin: number, ctx: TripContext, prefs: TripPreferences, pol: CostPolicy): string {
  const raw = normalize(prefs.raw);
  const needs = ctx.needs ?? {};
  let fit: string | undefined;
  if (needs.dog && !needs.serviceAnimal) {
    const f = fact(place, "dogs");
    if (f.confidence === "unknown") fit = "Dog policy not confirmed — check before you go";
    else if (f.ok && place.tags.includes("off-leash")) fit = `Dogs off-leash at all hours (${f.sourceShort ?? "demo data"}) — room to play with other dogs`;
    else if (f.ok && f.confidence === "reported") fit = `${f.value} (reported, not confirmed)`;
    else if (f.ok && f.confidence === "verified") fit = `${f.value} (${f.sourceShort ?? "verified"})`;
    else if (f.ok) fit = `Dogs: ${f.value!.toLowerCase()} (demo data — check first)`;
    else fit = `Dogs: ${f.value!.toLowerCase()}`;
  } else if (needs.wheelchair || needs.limitedWalking || needs.seniors) {
    const who = needs.wheelchair ? "wheelchair users" : seniorWords(raw);
    const food = isMealPlace(place) || place.category === "coffee";
    const f = fact(place, food ? "stepFree" : "walking");
    const what = whatItIs(place);
    if (f.confidence !== "unknown" && f.ok) fit = `${what ? `${what}; ` : ""}${f.value!.toLowerCase()} — easy for ${who}${f.confidence === "estimated" ? " (estimate)" : f.confidence === "demo" ? " (demo data)" : ""}`;
    else fit = `${what ? `${what}. ` : ""}Access for ${who} not confirmed`;
  } else if (needs.toddler || needs.stroller || needs.children) {
    const food = isMealPlace(place) || place.category === "coffee";
    const f = fact(place, food ? "highChairs" : "stroller");
    if (f.confidence !== "unknown" && f.ok) fit = `${food ? "High chairs" : "Stroller-friendly"}: ${f.value!.toLowerCase()}${f.confidence === "demo" ? " (demo data)" : f.confidence === "estimated" ? " (estimate)" : ""}`;
  }
  if (!fit) {
    const meal = isMealKind(slot.kind);
    if (slot.kind === "named") fit = "You asked for this place";
    else if (meal && slot.cuisine) fit = `${slot.cuisine[0].toUpperCase()}${slot.cuisine.slice(1)} for ${slot.kind}, as you asked`;
    else if (slot.kind === "sunset") fit = `${whatItIs(place) ?? "West-facing coast"} — there before sunset (${formatClock(SUNSET_MINUTES)})`;
    else if (meal) {
      const cuisine = ["italian", "seafood", "mexican", "tacos", "pizza", "vegan"].find((c) => place.tags.includes(c));
      fit = place.tags.includes("brunch") && slot.kind === "brunch" ? (whatItIs(place) ?? "Serves brunch") : cuisine ? `${cuisine[0].toUpperCase()}${cuisine.slice(1)} for ${slot.kind}` : `Sit-down ${slot.kind}`;
    } else fit = whatItIs(place);
  }
  const bits: string[] = [];
  if (fit) bits.push(fit);
  // Route fit: short hop from the previous stop; the drive limit from home when one was given.
  if (prefs.maxDriveMinutes) bits.push(`${driveMin} min from home — within your ${prefs.maxDriveMinutes}-minute limit`);
  else if (prev.id !== DEMO_ORIGIN.id) bits.push(`${driveMin} min from ${short(prev)}`);
  if (pol.low) {
    const c = typicalCost(place.id, pol.groupSize);
    if (c === 0) bits.push("free");
    else if (c !== undefined) bits.push(`about $${Math.round(c)}/person (demo price)`);
  }
  if (!bits.length) bits.push(`${driveMin} min from home`);
  const out = bits.join(" · ");
  return `${out[0].toUpperCase()}${out.slice(1)}.`;
}

// ————————————————————————————————————————————— step-by-step requests

/** The request's activity structure, with named places (and the airport) found first. */
export function requestSequence(text: string): ActivitySlot[] {
  const t = normalize(text);
  const named = findNamedPlaces(t).map((h) => {
    const at = t.indexOf(h.alias, h.at);
    return { id: h.id, at: at >= 0 ? at : h.at, alias: h.alias, airport: getPlace(h.id).category === "airport" };
  });
  return activitySlots(t, named);
}

const cuisineMatch = (p: Place, cuisine: string) =>
  cuisine === "seafood"
    ? p.tags.includes("seafood") || p.tags.includes("fish")
    : cuisine === "italian"
      ? p.category === "italian" || p.tags.includes("italian") || p.tags.includes("pizza")
      : p.tags.includes(cuisine) || (cuisine === "mexican" && p.tags.includes("tacos"));

/** A place that lists the meals it serves (breakfast / brunch / lunch / dinner tags) is only offered for those. */
const MEAL_TAGS = ["breakfast", "brunch", "lunch", "dinner"];
const servesMeal = (p: Place, meal: string) => !p.tags.some((t) => MEAL_TAGS.includes(t)) || p.tags.includes(meal);

const MEAL_TIME: Partial<Record<ActivitySlot["kind"], number>> = { breakfast: 8 * 60 + 30, brunch: 10 * 60 + 45, lunch: 12 * 60 + 30, dinner: 18 * 60 + 30 };

function fitsSlot(p: Place, slot: ActivitySlot): boolean {
  switch (slot.kind) {
    case "coffee":
      return p.category === "coffee";
    case "breakfast":
      return p.category === "coffee" || (isMealPlace(p) && p.tags.some((t) => t === "breakfast" || t === "brunch"));
    case "brunch":
      // A brunch is a sit-down meal at a place that serves it — not a coffee shop.
      return isMealPlace(p) && p.tags.includes("brunch");
    case "museum":
      // A museum request means a museum (the zoo is not one).
      return !p.tags.includes("zoo") && (p.category === "museum" || p.tags.includes("museum"));
    case "lunch":
    case "dinner":
      return isMealPlace(p) && servesMeal(p, slot.kind) && (!p.hours || isOpenAt(p, MEAL_TIME[slot.kind]!));
    case "beach":
    case "park":
    case "shopping":
    case "scenic":
    case "sunset":
      return matchesInterest(p, slot.kind);
    default:
      return false;
  }
}

const isMealRole = (role?: string) => !!role && /\b(lunch|dinner|breakfast|brunch)\b/i.test(role);
const roleIs = (role: string | undefined, meal: "lunch" | "dinner" | "breakfast" | "brunch") => !!role && new RegExp(`\\b${meal}\\b`, "i").test(role);

/**
 * Departure and visit lengths for an ordered day: lunch near noon, dinner from 5:30 PM, a fixed-time
 * stop (pickup) reached a buffer early. Only the activity before dinner is stretched or shortened.
 */
function timeSequence(
  ids: string[],
  roles: (string | undefined)[],
  durations: Map<string, number>,
  fixed?: { id: string; at: number; purpose?: string },
): { depart: number; durations: Map<string, number>; notes: string[] } {
  const d = new Map(durations);
  const fixedStart = fixed ? new Map([[fixed.id, fixed.at]]) : undefined;
  const offsets = estArrivals(ids, 0, DEMO_ORIGIN.id, d);
  const idx = (m: "lunch" | "dinner" | "breakfast" | "brunch") => roles.findIndex((r) => roleIs(r, m));
  const fi = fixed ? ids.indexOf(fixed.id) : -1;
  let depart =
    fi >= 0
      ? fixed!.at - REQUIRED_BUFFER - offsets[fi]
      : idx("breakfast") >= 0
        ? 8 * 60 - offsets[idx("breakfast")]
        : idx("brunch") >= 0
          ? 10 * 60 + 45 - offsets[idx("brunch")]
          : idx("lunch") >= 0
          ? 12 * 60 - offsets[idx("lunch")]
          : idx("dinner") >= 0
            ? 18 * 60 - offsets[idx("dinner")]
            : 10 * 60;
  depart = Math.min(20 * 60, Math.max(5 * 60, Math.floor(depart / 5) * 5));
  const notes: string[] = [];
  const di = idx("dinner");
  if (di > 0) {
    const arr = estArrivals(ids, depart, DEMO_ORIGIN.id, d, fixedStart);
    const gap = MEAL_WINDOW.dinner[0] - arr[di];
    let j = di - 1;
    while (j >= 0 && (isMealRole(roles[j]) || ids[j] === fixed?.id || /coffee|pickup|drop-off/i.test(roles[j] ?? ""))) j--;
    if (j >= 0 && gap !== 0) {
      const p = getPlace(ids[j]);
      const cur = d.get(ids[j]) ?? p.visitMinutes;
      d.set(ids[j], Math.round(Math.min(180, Math.max(Math.round(p.visitMinutes * 0.6), cur + gap)) / 5) * 5);
    }
  }
  const arr = estArrivals(ids, depart, DEMO_ORIGIN.id, d, fixedStart);
  const li = idx("lunch");
  if (li >= 0 && arr[li] > 14 * 60 + 30) notes.push(`Lunch around ${formatClock(arr[li])} — later than usual${fixed ? ` because of the ${fixed.purpose ?? "fixed"} time` : ""}`);
  if (di >= 0 && arr[di] < 17 * 60) notes.push(`Early dinner around ${formatClock(arr[di])}`);
  return { depart, durations: d, notes };
}

/**
 * Plan a request the user described step by step. Every requested activity gets one real place, in the
 * user's order; "less driving" chooses places near the previous stop instead of reordering the day.
 */
function planSequence(prefs: TripPreferences, base: { id?: string; date?: string } | undefined, ctx: TripContext, steps: string[], seq: ActivitySlot[]): TripProposal {
  const pol = costPolicy(ctx);
  const req = ctx.requiredStops[0];
  const reqAt = req?.scheduledTime ? toMin(req.scheduledTime) : undefined;
  const used = new Set<string>([DEMO_ORIGIN.id, ...ctx.avoid]);
  const picks: { place: Place; slot: ActivitySlot; role: string; reason: string }[] = [];
  const missing: string[] = [];
  const airport = req ? getPlace(req.placeId) : findPlace("san-airport");

  const drive: DriveFn = (a, b) => {
    const r = roadDrive(a, b);
    if (r) return { ...r, source: "road" };
    const pa = getPlace(a);
    const pb = getPlace(b);
    return { minutes: straightLineMinutes(pa, pb), km: (haversineMeters(pa.coordinate, pb.coordinate) / 1000) * 1.35, source: "estimate" };
  };
  const constraintNotes: string[] = [];

  // 1. One layer per requested step. Hard constraints here: activity/cuisine, open at the meal time
  //    (fitsSlot), who is coming (dog, parents, wheelchair… — places that conflict are ruled out), the
  //    drive limit, and numeric budget caps (costPenalty = Infinity).
  const steps0: { slot: ActivitySlot; role: string; layer: Layer }[] = [];
  for (const slot of seq) {
    const role = slotLabel(slot, req?.purpose);
    const fixed = slot.kind === "airport" ? airport : slot.kind === "named" ? getPlace(slot.placeId!) : undefined;
    if (fixed) {
      steps0.push({ slot, role, layer: { role, candidates: [{ id: fixed.id, name: fixed.name }] } });
      continue;
    }
    const meal = isMealKind(slot.kind);
    let pool = DESTINATIONS.filter((p) => !used.has(p.id) && p.category !== "airport" && fitsSlot(p, slot));
    if (slot.cuisine && pool.some((p) => cuisineMatch(p, slot.cuisine!))) pool = pool.filter((p) => cuisineMatch(p, slot.cuisine!));
    pool = constrainPool(pool, role, ctx, prefs, drive, constraintNotes);
    const cands: Candidate[] = pool
      .map((p) => {
        const pen = costPenalty(p, pol);
        let penalty = meal && pol.low ? pen * 1.6 : pen;
        if (pol.low && p.tags.includes("budget")) penalty -= 6;
        if (slot.cuisine && !cuisineMatch(p, slot.cuisine)) penalty += 30;
        // "a museum", "the beach": the real thing first ("a park with museums" only if nothing else fits).
        if ((slot.kind === "museum" || slot.kind === "beach" || slot.kind === "shopping") && p.category !== slot.kind) penalty += 15;
        return { id: p.id, name: p.name, rating: p.rating, ratingCount: p.userRatingCount, cost: typicalCost(p.id, pol.groupSize), penalty };
      })
      .filter((c) => Number.isFinite(c.penalty));
    // Everything is over a numeric budget cap: still honour the request with the cheapest option.
    if (!cands.length && pool.length) {
      const p = [...pool].sort((x, y) => (typicalCost(x.id, pol.groupSize) ?? Infinity) - (typicalCost(y.id, pol.groupSize) ?? Infinity))[0];
      cands.push({ id: p.id, name: p.name, rating: p.rating, cost: typicalCost(p.id, pol.groupSize), penalty: 0 });
    }
    if (!cands.length) missing.push(role.toLowerCase());
    steps0.push({ slot, role, layer: { role, candidates: cands } });
  }

  // 2. Compare whole routes (Home → … → Home) by measured road driving time, rating and price.
  const live = steps0.filter((x) => x.layer.candidates.length);
  const opt = optimizeSequence(DEMO_ORIGIN.id, live.map((x) => x.layer), DEMO_ORIGIN.id, drive, rankingWeights({ lessDriving: prefs.minimizeDriving, goodRatings: prefs.preferHighRating }));
  let prev: Place = DEMO_ORIGIN;
  live.forEach((x, i) => {
    const place = getPlace(opt.ids[i]);
    if (!place) return;
    let reason: string;
    if (x.slot.kind === "airport") reason = req ? (req.purpose === "pickup" ? "Required: airport pickup." : "Required: airport drop-off.") : "You asked to go to the airport.";
    else reason = stopReason(place, x.slot, prev, Math.max(1, Math.round(drive(prev.id, place.id).minutes)), ctx, prefs, pol);
    used.add(place.id);
    picks.push({ place, slot: x.slot, role: x.role, reason });
    prev = place;
  });
  const dg = opt.diagnostics;

  const ids = picks.map((x) => x.place.id);
  const roles = picks.map((x) => x.role);
  const base0 = new Map(picks.map((x) => [x.place.id, x.place.visitMinutes]));
  const fixed = req && reqAt !== undefined && ids.includes(req.placeId) ? { id: req.placeId, at: reqAt, purpose: req.purpose } : undefined;
  const { depart, durations, notes } = timeSequence(ids, roles, base0, fixed);

  steps.push(`Planned exactly what you asked for, in your order: ${roles.join(" → ")}${picks.length === 1 ? " (one stop)" : ""}`);
  steps.push(...constraintNotes);
  steps.push(
    `Compared ${dg.evaluated.toLocaleString("en-US")} combinations by ${dg.legSource === "road" ? "road" : "estimated"} driving time: ${dg.chosen.driveMinutes} min of driving in total` +
      (dg.ratingOnly.driveMinutes > dg.chosen.driveMinutes + 2 ? ` (choosing by rating alone: ${dg.ratingOnly.driveMinutes} min)` : ""),
  );
  if (pol.low) steps.push("Low budget: lower-cost places first — meals stay in the plan");
  for (const x of picks)
    if (x.slot.cuisine)
      steps.push(cuisineMatch(x.place, x.slot.cuisine) ? `${x.role}: ${x.place.name}` : `No ${x.slot.cuisine} place in the offline catalogue fits — picked ${x.place.name}`);
  if (req && reqAt === undefined) steps.push(`The ${req.purpose} time is missing — the stop is in, times are provisional until you tell me.`);
  if (fixed) steps.push(`${req!.purpose === "pickup" ? "Pickup" : "Drop-off"} at ${formatClock(fixed.at)} is fixed — leave around ${formatClock(depart)} to be there ${REQUIRED_BUFFER} min early`);
  steps.push(...notes);
  steps.push(missing.length ? `Couldn't find a place for: ${missing.join(", ")}` : "Checked: everything you asked for is in the plan, in your order");
  for (const a of ctx.assumptions) steps.push(`Assumed: ${a}`);
  for (const q of ctx.openQuestions) steps.push(`Question: ${q}`);

  const stops: TripStop[] = picks.map((x) => {
    const st: TripStop = { ...makeStop(x.place.id, x.reason, x.slot.kind === "airport" || x.slot.kind === "named" ? "user" : "preference"), plannedDurationMinutes: durations.get(x.place.id) ?? x.place.visitMinutes, role: x.role };
    if (x.slot.kind === "airport" && req) {
      st.constraint = {
        purpose: req.purpose,
        scheduledMinutes: reqAt,
        bufferMinutes: REQUIRED_BUFFER,
        locked: req.locked,
        label: req.purpose === "pickup" ? "Airport pickup" : "Airport drop-off",
        assumptions: ctx.assumptions.filter((a) => /pickup|curb|flight|terminal/i.test(a)),
      };
    }
    return st;
  });
  const trip: Trip = {
    id: base?.id ?? `trip_${Date.now().toString(36)}`,
    title: "Trip Plan",
    date: base?.date ?? DEMO_TRIP_DATE,
    departMinutes: depart,
    originId: DEMO_ORIGIN.id,
    stops,
    status: "draft",
    revision: 1,
  };
  const est = estArrivals(ids, depart, DEMO_ORIGIN.id, durations, fixed ? new Map([[fixed.id, fixed.at]]) : undefined);
  const last = ids.length ? est[est.length - 1] + (durations.get(ids[ids.length - 1]) ?? 0) + estDriveMinutes(getPlace(ids[ids.length - 1]), DEMO_ORIGIN) : depart;
  ctx.startMinutes = depart;
  if (!ctx.availableMinutes) ctx.availableMinutes = Math.max(60, last - depart + 30);
  return { trip, preferences: prefs, steps, context: ctx, diagnostics: dg };
}

/** New pickup time for a fixed stop: re-time the day around it (depart + the activity before dinner). */
function retimeFixed(trip: Trip, stop: TripStop, at: number, ctx?: TripContext): TripRevision {
  const ids = trip.stops.map((s) => s.placeId);
  const roles = trip.stops.map((s) => s.role ?? (s.constraint ? "Pickup" : undefined));
  const durations = new Map(trip.stops.map((s) => [s.placeId, s.plannedDurationMinutes]));
  const purpose = stop.constraint?.purpose;
  const r = timeSequence(ids, roles, durations, { id: stop.placeId, at, purpose });
  const ops: TripOperation[] = [{ type: "SET_STOP_TIME", stopId: stop.id, minutes: at }, { type: "SET_DEPART", minutes: r.depart }];
  if (trip.stops.some((s) => s.role))
    for (const s of trip.stops) {
      const m = r.durations.get(s.placeId);
      if (m !== undefined && m !== s.plannedDurationMinutes) ops.push({ type: "SET_DURATION_EXACT", stopId: s.id, minutes: m });
    }
  const hh = `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
  const context = ctx
    ? {
        ...ctx,
        requiredStops: ctx.requiredStops.map((q) => (q.placeId === stop.placeId ? { ...q, scheduledTime: hh } : q)),
        openQuestions: ctx.openQuestions.filter((q) => !/\b(time|when)\b/i.test(q) || !/airport|pickup|drop/i.test(q)),
        startMinutes: r.depart,
      }
    : undefined;
  const label = purpose === "dropoff" ? "Drop-off" : "Pickup";
  return {
    kind: "operations",
    operations: ops,
    summary: `Updated: ${label.toLowerCase()} at ${formatClock(at)}, leave around ${formatClock(r.depart)}.`,
    details: r.notes,
    ...(context ? { context } : {}),
  };
}

/** "2 PM", "at 2:30", "2" (only while a time is pending): a time with nothing else to do. */
function answerTime(t: string, pending: boolean): number | undefined {
  const c = parseClock(t);
  if (c !== undefined) return c;
  if (!pending) return undefined;
  const m = /^(?:(?:at|around|by|about)\s+)?(\d{1,2})(?::(\d{2}))?(?:\s*o'?clock)?$/.exec(t);
  if (!m) return undefined;
  let h = parseInt(m[1], 10);
  if (h < 1 || h > 23) return undefined;
  if (h <= 6) h += 12; // "2" during a day trip means 2 PM
  return h * 60 + (m[2] ? parseInt(m[2], 10) : 0);
}

export function generateTrip(prefs: TripPreferences, base?: { id?: string; date?: string }, prevContext?: TripContext, placeIds: string[] = []): TripProposal {
  const steps: string[] = [];
  const { context: ctx, recognized: ctxSaid } = contextFor(prefs, prevContext);
  const said = [...prefs.recognized, ...ctxSaid.filter((x) => !prefs.recognized.includes(x))];
  steps.push(
    placeIds.length
      ? `Building from ${placeIds.length} place${placeIds.length > 1 ? "s" : ""} the group approved (${placeIds.map((id) => short(getPlace(id))).join(", ")}) — approval doesn't guarantee it fits, so the plan is still checked`
      : said.length
        ? `Understood: ${said.join(" · ")}`
        : "Understood your request",
  );

  const raw = normalize(prefs.raw);
  const pol = costPolicy(ctx);
  const needs = ctx.needs ?? {};
  const hasNeeds = Object.values(needs).some(Boolean);
  const constrained = pol.low || pol.cap !== undefined || ctx.firstTimeVisitor || ctx.requiredStops.length > 0 || placeIds.length > 0 || hasNeeds;

  // —— Intent first. A request that names its activities ("the beach, then brunch", "a coffee shop",
  //    "a museum, lunch and shopping") gets exactly those stops, in the user's order — never padded with
  //    unrelated sights. Only an open request ("plan my day", "show me around", "a full day") is filled. ——
  if (!placeIds.length) {
    const seq = requestSequence(prefs.raw);
    // A fixed-time pickup without a step-by-step order keeps the day planner: it schedules the hours
    // around the fixed time (sunset last, dinner at dinner time), which a plain list can't.
    const timedPickup = ctx.requiredStops.some((r) => r.scheduledTime);
    if (seq.length && (isSequenced(seq, raw) || (!wantsFullDay(raw) && !timedPickup))) return planSequence(prefs, base, ctx, steps, seq);
  }

  // —— required stop (hard constraint): the first fixed-time obligation anchors the day ——
  const req = ctx.requiredStops[0];
  const reqPlace = req ? getPlace(req.placeId) : undefined;
  const reqAt = req?.scheduledTime ? toMin(req.scheduledTime) : undefined;
  if (ctx.requiredStops.length > 1) steps.push("Only the first required stop is scheduled automatically — add the others from the trip.");

  // —— time window ——
  const sunsetWanted = prefs.interests.includes("sunset");
  const dinnerWanted = ctx.meals.include.includes("dinner");
  let depart: number;
  let end: number;
  if (req && reqAt !== undefined) {
    // Leave so you reach the pickup point a buffer before the fixed time. Sightseeing is planned after it.
    depart = Math.floor((reqAt - REQUIRED_BUFFER - estDriveMinutes(DEMO_ORIGIN, reqPlace!)) / 5) * 5;
    end = prefs.availableMinutes
      ? Math.min(22 * 60, depart + prefs.availableMinutes)
      : sunsetWanted
        ? SUNSET_MINUTES + 20
        : dinnerWanted
          ? 20 * 60 + 30
          : Math.min(21 * 60, reqAt + 300);
    steps.push(`${req.purpose === "pickup" ? "Pickup" : "Drop-off"} at ${formatClock(reqAt)} is fixed and locked — leave around ${formatClock(depart)} to be there ${REQUIRED_BUFFER} min early`);
  } else {
    const minutes = prefs.availableMinutes ?? DEFAULT_BUDGET;
    depart = /\bmorning\b/.test(raw) ? 9 * 60 : /\bevening|night\b/.test(raw) ? 17 * 60 : /\bafternoon\b/.test(raw) ? 13 * 60 : minutes >= 420 ? 9 * 60 + 30 : 10 * 60 + 30;
    end = depart + minutes;
    if (!prefs.availableMinutes) steps.push("No time limit given — planning for about 5 hours");
  }
  if (req && reqAt === undefined) steps.push(`The ${req.purpose} time is missing — I added the stop but can't schedule around it yet.`);
  const window = end - depart;

  const chosen: Place[] = [];
  const reasons = new Map<string, { reason: string; kind: TripStop["reasonKind"]; rank: number }>();
  const exclude = new Set<string>([DEMO_ORIGIN.id, ...ctx.avoid, ...(reqPlace ? [reqPlace.id] : [])]);
  const take = (p: Place, reason: string, kind: TripStop["reasonKind"], rank: number) => {
    chosen.push(p);
    exclude.add(p.id);
    reasons.set(p.id, { reason, kind, rank });
  };

  // 1. Group-approved places and places named by the user (never trimmed automatically).
  for (const id of placeIds) if (!exclude.has(id) && findPlace(id)) take(getPlace(id), "Approved by the group.", "user", 100);
  for (const id of ctx.mustVisit) if (!exclude.has(id) && findPlace(id) && getPlace(id).category !== "airport") take(getPlace(id), "You asked for this place.", "user", 100);

  // 2. One stop per stated interest. Specific food & sunset first so they survive trimming.
  const order: Interest[] = ["sunset", "italian", "food", "beach", "coffee", "scenic", "shopping", "park", "museum"];
  const wanted = order.filter((i) => prefs.interests.includes(i));
  for (const interest of wanted) {
    if (chosen.some((p) => matchesInterest(p, interest) && reasons.get(p.id)?.kind === "user")) continue;
    const p = pickFor(interest, chosen, exclude, prefs.minimizeDriving, raw, constrained ? pol : undefined);
    if (p) take(p, REASON[interest], "preference", interest === "sunset" || interest === "italian" ? 80 : 60);
  }

  // 3. Meals: explicit requests, plus lunch/dinner when a long day spans them (say "skip lunch" to opt out).
  const mealOf = new Map<string, MealSlot>();
  const mealSlots: MealSlot[] = [];
  for (const m of ["breakfast", "lunch", "dinner"] as MealSlot[]) {
    if (ctx.meals.skip.includes(m)) continue;
    const [lo, hi] = MEAL_WINDOW[m];
    const spans = depart <= lo + 30 && end >= hi - 30;
    if (ctx.meals.include.includes(m) || (constrained && window >= 360 && spans && m !== "breakfast")) mealSlots.push(m);
  }
  const restaurantsChosen = chosen.filter(isMealPlace);
  for (const m of mealSlots) {
    const already = restaurantsChosen.find((p) => !mealOf.has(p.id) && (m !== "breakfast" || p.category !== "italian"));
    if (already) {
      // An Italian dinner request: the Italian pick is dinner, not lunch.
      const italianForDinner = m === "lunch" && already.category === "italian" && mealSlots.includes("dinner") && /\bdinner\b/.test(raw);
      if (!italianForDinner) {
        mealOf.set(already.id, m);
        continue;
      }
    }
    const pool = DESTINATIONS.filter((p) => isMealPlace(p) && !exclude.has(p.id) && servesMeal(p, m));
    const anchor = chosen.length ? chosen : [DEMO_ORIGIN];
    const ranked = pool
      .map((p) => ({ p, s: (p.rating ?? 4) * 10 - Math.min(...anchor.map((a) => km(a, p))) * 0.8 - costPenalty(p, pol) * (pol.low ? 1.6 : 1) + (pol.low && p.tags.includes("budget") ? 6 : 0) }))
      .filter((x) => x.s > -Infinity)
      .sort((a, b) => b.s - a.s);
    const pick = ranked[0]?.p;
    if (pick) {
      const c = typicalCost(pick.id);
      take(pick, `${m[0].toUpperCase()}${m.slice(1)} stop${c !== undefined ? ` — about $${Math.round(c)}/person (demo price)` : ""}.`, "suggestion", 70);
      mealOf.set(pick.id, m);
      restaurantsChosen.push(pick);
    }
  }
  for (const p of restaurantsChosen) if (!mealOf.has(p.id) && /\bdinner\b/.test(raw)) mealOf.set(p.id, "dinner");
  if (mealSlots.length) steps.push(`Covered ${mealSlots.join(" & ")}${ctx.meals.include.length ? "" : " because the plan spans it"} — say “skip lunch” or “no dinner” to change this`);

  // 4. Fill the available time. A low budget changes WHAT we pick (free & cheap), not how much you see.
  const reqVisit = reqPlace ? reqPlace.visitMinutes + plannedQueue(reqPlace.id) + REQUIRED_BUFFER : 0;
  const used = () => timeOf([...(reqPlace ? [reqPlace] : []), ...chosen]) + (reqPlace ? REQUIRED_BUFFER : 0);
  const fillTo = window * 0.9;
  const fillers: string[] = [];
  // "Find a restaurant for…": a single meal search, not a day plan — don't pad it with sights.
  const mealSearch = !placeIds.length && !prefs.availableMinutes && wanted.every((i) => i === "food" || i === "italian") && wanted.length > 0 && /\b(find|recommend|suggest|need|want|where (?:can|should|could) (?:we|i) eat|looking for)\b/.test(raw) && /\b(restaurant|place to eat|somewhere to eat|lunch|dinner|brunch|eat)\b/.test(raw);
  if (mealSearch) steps.push("A restaurant search — one stop; ask me to add more");
  else if (constrained || window >= 420) {
    // Toddlers and limited walking: fewer, longer stops (a relaxed pace), never more than asked.
    const relaxed = needs.toddler || needs.limitedWalking || needs.wheelchair;
    const hardLimit = prefs.stopCount ?? (relaxed ? 4 : MAX_STOPS);
    while (chosen.length < hardLimit && used() < fillTo) {
      const anchor = chosen.length ? chosen : reqPlace ? [reqPlace] : [DEMO_ORIGIN];
      const cats = chosen.map((p) => p.category);
      const pool = DESTINATIONS.filter((p) => !exclude.has(p.id) && !isMealPlace(p) && p.category !== "coffee" && p.category !== "airport");
      const scored = pool
        .map((p) => {
          let s = (p.rating ?? 4) * 10 - Math.min(...anchor.map((a) => km(a, p))) * (prefs.minimizeDriving ? 1.6 : 0.7);
          if (ICONIC.includes(p.id)) s += ctx.firstTimeVisitor ? 16 : 3;
          if (wanted.some((i) => matchesInterest(p, i))) s += 8;
          s -= cats.filter((c) => c === p.category).length * 9; // variety
          if (sunsetWanted && p.tags.includes("sunset") && chosen.some((c) => isSunsetStop(c, prefs))) s -= 4;
          s -= costPenalty(p, pol);
          return { p, s };
        })
        .filter((x) => x.s > -Infinity)
        .sort((a, b) => b.s - a.s);
      const fit = scored.find(({ p }) => {
        const arrive = depart + used() + estDriveMinutes(anchor[anchor.length - 1], p);
        const close = p.hours && !p.hours.open24h ? p.hours.close : undefined;
        if (close !== undefined && arrive + plannedQueue(p.id) + p.visitMinutes * 0.8 > close) return false; // would be closing
        return used() + estDriveMinutes(anchor[anchor.length - 1], p) + p.visitMinutes * 0.8 <= window * 1.02;
      });
      if (!fit) break;
      const c = typicalCost(fit.p.id, pol.groupSize);
      const why = ctx.firstTimeVisitor && ICONIC.includes(fit.p.id)
        ? "A San Diego highlight for a first visit."
        : c === 0
          ? "Free to visit — keeps the day affordable."
          : wanted.some((i) => matchesInterest(fit.p, i))
            ? `${REASON[wanted.find((i) => matchesInterest(fit.p, i))!].replace(/\.$/, "")} — fills your free time.`
            : "Nearby and fits the time you have.";
      take(fit.p, why, "suggestion", ctx.firstTimeVisitor && ICONIC.includes(fit.p.id) ? 50 : 30);
      fillers.push(short(fit.p));
    }
  } else {
    // Without budget/group constraints the original behaviour holds: long days get one more stop of the main interest.
    const target = prefs.stopCount ?? (window >= 420 ? chosen.length + 1 : chosen.length);
    while (chosen.length < target && chosen.length < MAX_STOPS) {
      const interest = wanted.find((i) => i !== "sunset" && i !== "italian" && i !== "food") ?? wanted[0] ?? "beach";
      const p = pickFor(interest, chosen, exclude, prefs.minimizeDriving, raw);
      if (!p) break;
      take(p, REASON[interest], "preference", 40);
    }
  }
  if (hasNeeds) {
    const n = [needs.toddler && "a toddler", needs.stroller && "a stroller", needs.dog && !needs.serviceAnimal && "a dog", needs.limitedWalking && "little walking", needs.wheelchair && "wheelchair access", needs.seniors && !needs.limitedWalking && "seniors"].filter(Boolean);
    if (n.length) steps.push(`Chose places that suit ${n.join(", ")} — confirmed details count most; unconfirmed ones are marked “Not confirmed”`);
    if (needs.toddler || needs.limitedWalking || needs.wheelchair) steps.push("Kept a relaxed pace with fewer stops");
  }
  if (fillers.length) steps.push(`Filled your time with ${fillers.join(", ")}${pol.low ? " — free or low-cost picks first" : ""}`);
  if (ctx.firstTimeVisitor) steps.push("First visit: favoured San Diego highlights, one of each kind so the day doesn't repeat itself");

  // 5. Fit the time window (estimated): first shorten visits (down to 60%), then drop the lowest-priority stops.
  const all = () => [...(reqPlace ? [reqPlace] : []), ...chosen];
  const fits = () => timeOf(all(), 0.6) + (reqPlace ? REQUIRED_BUFFER : 0) <= window * 1.1;
  const trimmed: string[] = [];
  while (chosen.length > 1 && !fits()) {
    const victims = chosen.filter((p) => reasons.get(p.id)?.kind !== "user");
    if (!victims.length) break;
    const v = victims.reduce((a, b) => ((reasons.get(b.id)?.rank ?? 0) < (reasons.get(a.id)?.rank ?? 0) || ((reasons.get(b.id)?.rank ?? 0) === (reasons.get(a.id)?.rank ?? 0) && chosen.indexOf(b) > chosen.indexOf(a)) ? b : a));
    trimmed.push(v.name);
    chosen.splice(chosen.indexOf(v), 1);
    mealOf.delete(v.id);
  }
  if (prefs.stopCount && chosen.length > prefs.stopCount) while (chosen.length > prefs.stopCount) trimmed.push(chosen.pop()!.name);

  // 6. Budget check: swap the priciest optional stop for a cheaper one while the lowest budget is exceeded.
  if (pol.cap !== undefined) {
    for (let guard = 0; guard < 4; guard++) {
      const spend = chosen.reduce((a, p) => a + (typicalCost(p.id, pol.groupSize) ?? 0), 0);
      if (spend <= pol.cap) break;
      // Places the user or group chose already use up the budget: keep them, flag it, and don't
      // gut the rest of the day trying to compensate.
      const chosenSpend = chosen.filter((p) => reasons.get(p.id)?.kind === "user").reduce((a, p) => a + (typicalCost(p.id, pol.groupSize) ?? 0), 0);
      if (chosenSpend >= pol.cap) {
        steps.push(`The places you chose already reach the $${pol.cap} budget of the lowest-budget traveler — kept them; the plan check shows who is over`);
        break;
      }
      const optional = chosen.filter((p) => reasons.get(p.id)?.kind !== "user" && (typicalCost(p.id, pol.groupSize) ?? 0) > 0);
      if (!optional.length) break;
      const priciest = optional.sort((a, b) => (typicalCost(b.id, pol.groupSize) ?? 0) - (typicalCost(a.id, pol.groupSize) ?? 0))[0];
      const pc = typicalCost(priciest.id, pol.groupSize) ?? 0;
      const alt = DESTINATIONS.filter(
        (p) => !exclude.has(p.id) && p.category !== "airport" && (isMealPlace(p) === isMealPlace(priciest)) && (typicalCost(p.id, pol.groupSize) ?? Infinity) < pc,
      ).sort((a, b) => (typicalCost(a.id, pol.groupSize) ?? 0) - (typicalCost(b.id, pol.groupSize) ?? 0) || km(priciest, a) - km(priciest, b))[0];
      const i = chosen.indexOf(priciest);
      if (alt) {
        chosen[i] = alt;
        exclude.add(alt.id);
        const meal = mealOf.get(priciest.id);
        mealOf.delete(priciest.id);
        if (meal) mealOf.set(alt.id, meal);
        reasons.set(alt.id, { reason: `Cheaper than ${short(priciest)} to stay within the $${pol.cap}/person budget.`, kind: "suggestion", rank: reasons.get(priciest.id)?.rank ?? 30 });
        steps.push(`Swapped ${short(priciest)} for the cheaper ${short(alt)} to respect the $${pol.cap} budget`);
      } else {
        chosen.splice(i, 1);
        mealOf.delete(priciest.id);
        steps.push(`Left out ${short(priciest)} to stay within the $${pol.cap} budget`);
      }
    }
  }

  const scale = Math.min(1, Math.max(0.6, (window - quickDrive(all().map((p) => p.id)) - (reqPlace ? reqVisit : 0)) / Math.max(1, chosen.reduce((a, p) => a + p.visitMinutes, 0))));
  const durations = new Map(chosen.map((p) => [p.id, Math.max(15, Math.round((p.visitMinutes * scale) / 5) * 5)]));
  if (reqPlace) durations.set(reqPlace.id, reqPlace.visitMinutes);
  steps.push(`Picked ${chosen.length} stop${chosen.length === 1 ? "" : "s"} from ${DESTINATIONS.length} San Diego places${reqPlace ? `, plus the required ${req!.purpose}` : ""}`);
  if (scale < 0.97) steps.push("Shortened visit times to fit your time window");
  if (trimmed.length) steps.push(`Left out ${trimmed.join(", ")} to fit about ${Math.round((window / 60) * 10) / 10} hours`);

  // 7. Order: required stop pinned first, sunset stop pinned last, meals inside their windows.
  const sunset = sunsetWanted ? chosen.find((p) => isSunsetStop(p, prefs)) : undefined;
  const pins: { id: string; index: number }[] = [];
  if (reqPlace) pins.push({ id: reqPlace.id, index: 0 });
  if (sunset) pins.push({ id: sunset.id, index: -1 });
  const windows = new Map([...mealOf].map(([id, m]) => [id, MEAL_WINDOW[m]] as [string, [number, number]]));
  const fixedStart = reqPlace && reqAt !== undefined ? new Map([[reqPlace.id, reqAt]]) : undefined;
  const ids = [...(reqPlace ? [reqPlace.id] : []), ...chosen.map((p) => p.id)];
  const ordered = bestOrder(ids, {
    pins,
    durations,
    windows,
    fixedStart,
    ...(sunset && !reqPlace ? { sunsetId: sunset.id } : { depart }),
  });
  steps.push(
    sunset
      ? `Ordered stops to reduce driving, with ${short(sunset)} last for sunset`
      : reqPlace
        ? `Ordered stops to reduce driving after the ${req!.purpose}`
        : "Ordered stops to reduce driving",
  );
  if (windows.size) steps.push(`Meal stops scheduled at meal times (${[...mealOf].map(([id, m]) => `${m}: ${short(getPlace(id))}`).join(", ")})`);

  if (sunset && !reqPlace) {
    depart = departForSunset(ordered, sunset.id, DEMO_ORIGIN.id, durations);
    steps.push(`Leave around ${formatClock(depart)} to reach the coast before sunset (${formatClock(SUNSET_MINUTES)})`);
  } else if (sunset && reqPlace) {
    // Stay at the sunset stop until the sun goes down instead of arriving too early and leaving.
    const arr = estArrivals(ordered, depart, DEMO_ORIGIN.id, durations, fixedStart)[ordered.indexOf(sunset.id)];
    if (arr < SUNSET_MINUTES - 45) durations.set(sunset.id, Math.min(180, Math.max(durations.get(sunset.id) ?? sunset.visitMinutes, Math.round((SUNSET_MINUTES + 15 - arr) / 5) * 5)));
    if (arr > SUNSET_MINUTES - 10) steps.push(`Heads-up: you'd reach ${short(sunset)} around or after sunset (${formatClock(SUNSET_MINUTES)}) — consider removing a stop`);
  }

  const stops: TripStop[] = ordered.map((id) => {
    const r = reasons.get(id);
    const s: TripStop = { ...makeStop(id, r?.reason, r?.kind), plannedDurationMinutes: durations.get(id) ?? getPlace(id).visitMinutes };
    if (reqPlace && id === reqPlace.id) {
      s.reason = req!.purpose === "pickup" ? "Required: airport pickup." : "Required: airport drop-off.";
      s.reasonKind = "user";
      s.constraint = {
        purpose: req!.purpose,
        scheduledMinutes: reqAt,
        bufferMinutes: REQUIRED_BUFFER,
        locked: req!.locked,
        label: req!.purpose === "pickup" ? "Airport pickup" : "Airport drop-off",
        assumptions: ctx.assumptions.filter((a) => /pickup|curb|flight|terminal/i.test(a)),
      };
    }
    return s;
  });

  // 8. Say what was assumed and what's still open.
  if (pol.cap !== undefined && ctx.travelers.some((t) => t.budgetAmount !== undefined)) {
    const lowest = travelersOf(ctx).reduce((a, b) => ((b.budgetAmount ?? Infinity) < (a.budgetAmount ?? Infinity) ? b : a));
    steps.push(`Planned shared stops around the lowest budget (${lowest.name}, $${lowest.budgetAmount}) so everyone can join`);
  }
  for (const a of ctx.assumptions) steps.push(`Assumed: ${a}`);
  for (const q of ctx.openQuestions) steps.push(`Question: ${q}`);

  const trip: Trip = {
    id: base?.id ?? `trip_${Date.now().toString(36)}`,
    title: "Trip Plan",
    date: base?.date ?? DEMO_TRIP_DATE,
    departMinutes: depart,
    originId: DEMO_ORIGIN.id,
    stops,
    status: "draft",
    revision: 1,
  };
  ctx.startMinutes = depart;
  if (!ctx.availableMinutes) ctx.availableMinutes = window;
  return { trip, preferences: prefs, steps, context: ctx };
}

/** Planner-estimated drive minutes per leg (straight line × road factor). Shown only as "estimated". */
export function estimatedLegMinutes(trip: Trip): number[] {
  const seq = [...(trip.originId ? [trip.originId] : []), ...trip.stops.map((s) => s.placeId), ...(trip.originId ? [trip.originId] : [])].map(getPlace);
  const out: number[] = [];
  for (let i = 1; i < seq.length; i++) out.push(Math.round(estDriveMinutes(seq[i - 1], seq[i])));
  return out;
}

// ————————————————————————————————————————————— revisions

export type StopRef = { stop: TripStop; place: Place; index: number };

function stopsOf(trip: Trip): StopRef[] {
  return trip.stops.map((stop, index) => ({ stop, place: getPlace(stop.placeId), index }));
}

/** Resolve a phrase like "Sunset Cliffs", "the restaurant", "the third one", "stop 2", "the last stop". */
export function resolveStopRef(phrase: string, trip: Trip): StopRef | undefined {
  const t = normalize(phrase);
  const all = stopsOf(trip);
  const named = findNamedPlaces(t, all.map((s) => s.place));
  if (named.length) return all.find((s) => s.place.id === named[0].id);
  const ord = /\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|last|final)\b/.exec(t);
  if (ord) {
    if (ord[1] === "last" || ord[1] === "final") return all[all.length - 1];
    // "the third one" counts the rows the driver sees in the plan, which start with Home (as in the
    // reference flow, where "the third one" replaced Lofty Coffee — the second stop). "the third stop" counts stops.
    const countsRows = new RegExp(`\\b${ord[1]}\\s+one\\b`).test(t) && !/\bstop\b/.test(t);
    const n = ORDINALS[ord[1]] - (countsRows ? 1 : 0);
    return n >= 1 ? all[n - 1] : undefined;
  }
  const num = /\b(?:stop|number|no\.?|#)\s*(\d)\b/.exec(t);
  if (num) return all[parseInt(num[1], 10) - 1];
  for (const ref of CATEGORY_REFS) {
    if (ref.words.some((w) => hasWord(t, w))) {
      const hit = all.find((s) => ref.test(s.place));
      if (hit) return hit;
    }
  }
  return undefined;
}

/** Which interest a phrase asks for ("another Italian restaurant", "a beach"). */
export function interestOf(phrase: string): Interest | undefined {
  const t = normalize(phrase);
  const order: Interest[] = ["italian", "coffee", "sunset", "beach", "shopping", "museum", "park", "scenic", "food"];
  return order.find((i) => INTEREST_WORDS[i].some((w) => hasWord(t, w)));
}

export function interestForPlace(p: Place): Interest {
  switch (p.category) {
    case "italian":
      return "italian";
    case "restaurant":
      return "food";
    case "coffee":
      return "coffee";
    case "beach":
      return "beach";
    case "sunset":
      return "sunset";
    case "scenic":
      return "scenic";
    case "shopping":
      return "shopping";
    case "museum":
      return "museum";
    default:
      return "park";
  }
}

export function suggestAlternatives(
  stopId: string,
  trip: Trip,
  interest?: Interest,
  limit = 4,
  ctx?: TripContext,
  opts: { cheaperThan?: number } = {},
): PlaceCandidate[] {
  const ref = stopsOf(trip).find((s) => s.stop.id === stopId);
  if (!ref) return [];
  const want = interest ?? interestForPlace(ref.place);
  const inTrip = new Set(trip.stops.map((s) => s.placeId));
  const pol = costPolicy(ctx);
  const pool = DESTINATIONS.filter(
    (p) =>
      !inTrip.has(p.id) &&
      !pol.avoid.has(p.id) &&
      p.category !== "airport" &&
      matchesInterest(p, want) &&
      (opts.cheaperThan === undefined || (typicalCost(p.id, pol.groupSize) ?? Infinity) < opts.cheaperThan),
  );
  // Same role as the stop being replaced: a seafood dinner gets seafood places, a lunch gets places open at lunch.
  const role = ref.stop.role?.toLowerCase() ?? "";
  const cuisine = ["seafood", "italian", "mexican"].find((c) => role.includes(c));
  const meal = (["brunch", "lunch", "dinner", "breakfast"] as const).find((m) => role.includes(m));
  // Route impact: the extra road driving a place adds between the stop's neighbours (measured drive table).
  const i = trip.stops.findIndex((s) => s.id === stopId);
  const before = getPlace(i > 0 ? trip.stops[i - 1].placeId : (trip.originId ?? DEMO_ORIGIN.id));
  const after = i < trip.stops.length - 1 ? getPlace(trip.stops[i + 1].placeId) : trip.originId ? getPlace(trip.originId) : undefined;
  const detour = (p: Place) => estDriveMinutes(before, p) + (after ? estDriveMinutes(p, after) - estDriveMinutes(before, after) : 0);
  // A replacement should not add driving to a route that was already chosen for it.
  const w = rankingWeights({ lessDriving: true });
  return pool
    .filter((p) => !meal || meal === "breakfast" || (servesMeal(p, meal) && (!p.hours || isOpenAt(p, MEAL_TIME[meal]!))))
    // Who is coming applies to replacements too: a known conflict (dogs not allowed, steep paths) rules a place out.
    .filter((p) => !ctx?.needs || suitability(p, ctx.needs).conflicts.length === 0)
    .map((p) => {
      const dm = detour(p);
      const pen = ctx ? costPenalty(p, pol) : 0;
      const rating = p.rating === undefined ? -w.unknownRating : (p.rating - w.prior) * w.star - (p.rating < w.poorBelow ? w.poorRating : 0);
      return {
        placeId: p.id,
        rankScore: rating - dm * w.drive + (cuisine && cuisineMatch(p, cuisine) ? 30 : 0) - (Number.isFinite(pen) ? pen : 25) - (opts.cheaperThan !== undefined ? (typicalCost(p.id, pol.groupSize) ?? 0) * 0.5 : 0),
        reason: `${dm <= 0.5 ? "no extra driving" : `+${Math.round(dm)} min of driving`}${p.rating !== undefined ? ` · ${p.rating.toFixed(1)} demo rating` : ""}`,
      };
    })
    .sort((a, b) => b.rankScore - a.rankScore)
    .slice(0, limit);
}

/** Cheapest position to insert a place (estimated), keeping a sunset stop last. */
export function bestInsertPosition(trip: Trip, placeId: string): number {
  const ids = trip.stops.map((s) => s.placeId);
  const lastIsSunset = ids.length > 0 && isSunsetStop(getPlace(ids[ids.length - 1]));
  const maxPos = lastIsSunset && !isSunsetStop(getPlace(placeId)) ? ids.length - 1 : ids.length;
  // Never insert ahead of a locked stop at the start of the day (e.g. the airport pickup).
  let minPos = 0;
  while (minPos < trip.stops.length && trip.stops[minPos].constraint?.locked) minPos++;
  let best = maxPos;
  let bestCost = Infinity;
  for (let i = Math.min(minPos, maxPos); i <= maxPos; i++) {
    const c = routeCost([...ids.slice(0, i), placeId, ...ids.slice(i)], trip.originId);
    if (c < bestCost) {
      bestCost = c;
      best = i;
    }
  }
  return best;
}

function nameOf(ref: StopRef) {
  return ref.place.name;
}

/** Turn a target order into MOVE_STOP operations. */
function movesTo(trip: Trip, targetIds: string[]): TripOperation[] {
  const ops: TripOperation[] = [];
  let cur = trip.stops.map((s) => s.id);
  targetIds.forEach((id, i) => {
    if (cur[i] !== id) {
      ops.push({ type: "MOVE_STOP", stopId: id, newPosition: i });
      cur = cur.filter((x) => x !== id);
      cur.splice(i, 0, id);
    }
  });
  return ops;
}

const UNSUPPORTED_SUGGESTIONS = [
  "Move Sunset Cliffs to the last stop",
  "Replace the restaurant with another Italian restaurant",
  "Add another beach",
  "Remove Seaport Village",
  "Reduce driving time",
  "Spend 30 more minutes at La Jolla Cove",
];

/** Words that mean "edit the itinerary" rather than "remember this about us". */
const EDIT_VERB = /\b(move|put|replace|swap|switch|change|remove|delete|drop|cut|add|include|insert|spend|stay|reduce|shorten|cheaper|find|use|try|visit|go to|stop at|squeeze|end|start|make)\b/;

/**
 * A locked stop changes only when the user explicitly names it (or the obligation, "the pickup").
 * Returns the unlock operation to prepend, or an "unsupported" revision explaining why nothing changed.
 */
function lockGuard(target: StopRef, t: string, verb: string): { unlock: TripOperation[]; note: string[] } | TripRevision {
  const c = target.stop.constraint;
  if (!c?.locked) return { unlock: [], note: [] };
  const explicit = findNamedPlaces(t, [target.place]).length > 0 || /\b(pick ?up|pick-up|drop ?off|drop-off|airport|required stop)\b/.test(t);
  const what = `${c.label ?? target.place.name}${c.scheduledMinutes !== undefined ? ` at ${formatClock(c.scheduledMinutes)}` : ""}`;
  if (!explicit)
    return {
      kind: "unsupported",
      message: `${what} is a required, locked stop, so I didn't ${verb} it. Name it explicitly (e.g. “${verb[0].toUpperCase()}${verb.slice(1)} the airport pickup…”) or unlock it on its card first.`,
      suggestions: UNSUPPORTED_SUGGESTIONS,
    };
  return { unlock: [{ type: "SET_LOCK", stopId: target.stop.id, locked: false }], note: [`Unlocks the required ${what} because you named it.`] };
}
const isRevision = (x: unknown): x is TripRevision => typeof x === "object" && x !== null && "kind" in x;

/** Position where a fixed-time stop is reached closest to (and not after) its time, by planner estimate. */
function bestTimedPosition(trip: Trip, placeId: string, at: number): number {
  let best = 0;
  let bestCost = Infinity;
  for (let i = 0; i <= trip.stops.length; i++) {
    const ids = [...trip.stops.slice(0, i).map((s) => s.placeId), placeId];
    const durations = new Map(trip.stops.map((s) => [s.placeId, s.plannedDurationMinutes]));
    const arr = estArrivals(ids, trip.departMinutes, trip.originId, durations)[i];
    const target = at - REQUIRED_BUFFER;
    const c = arr > target ? (arr - target) * 4 : target - arr;
    if (c < bestCost) {
      bestCost = c;
      best = i;
    }
  }
  return best;
}

/** "dogs allowed on the patio (demo data)" — the strongest sourced fact for the group's needs. */
function needsNote(p: Place, ctx?: TripContext): string | undefined {
  if (!ctx?.needs) return undefined;
  const s = suitability(p, ctx.needs);
  const keys: FacilityKey[] = [];
  if (ctx.needs.dog && !ctx.needs.serviceAnimal) keys.push("dogs");
  if (ctx.needs.toddler || ctx.needs.stroller || ctx.needs.children) keys.push("highChairs", "stroller");
  if (ctx.needs.limitedWalking || ctx.needs.wheelchair || ctx.needs.seniors) keys.push("stepFree", "walking");
  for (const k of keys) {
    const f = fact(p, k);
    if (f.confidence !== "unknown" && f.ok) return `${f.label.toLowerCase()}: ${f.value!.toLowerCase()}${f.confidence === "demo" ? " (demo data)" : f.confidence === "estimated" ? " (estimate)" : f.confidence === "reported" ? " (reported, not confirmed)" : ""}`;
  }
  if (s.unconfirmed.length) return `${s.unconfirmed.join(", ").toLowerCase()} not confirmed — check with the venue`;
  return undefined;
}

const QUESTION_KEYS: [RegExp, FacilityKey][] = [
  [/\b(pet|dog|dogs|puppy)[- ]?(friendly|allowed|ok|okay)?\b|\b(bring|take) (?:the |our |my )?(dog|pet)\b/, "dogs"],
  [/\b(wheelchair|step[- ]free|accessible|accessibility|stairs|ramp)\b/, "stepFree"],
  [/\b(stroller|pram|buggy)\b/, "stroller"],
  [/\b(high ?chairs?|kid[- ]friendly|family[- ]friendly|good for (?:kids|children))\b/, "highChairs"],
  [/\b(a lot of walking|much walking|walk(?:ing)? (?:far|a lot)|hilly|steep)\b/, "walking"],
];

/** "Is this restaurant pet-friendly?" — answered from sourced facts; unknown stays "not confirmed". */
function answerQuestion(t: string, trip: Trip): TripRevision | null {
  const isQ = /^(is|are|can|does|do|will|would|could)\b|\?$/.test(t) || /\b(pet|dog)[- ]friendly\b/.test(t);
  if (!isQ) return null;
  const key = QUESTION_KEYS.find(([re]) => re.test(t))?.[1];
  if (!key) return null;
  const refs = stopsOf(trip);
  const named = resolveStopRef(t.replace(/\b(pet|dog)[- ]friendly\b/g, " "), trip);
  const target = named ?? (/\b(restaurant|place to eat|lunch|dinner|cafe)\b/.test(t) ? refs.find((r) => isMealPlace(r.place) || r.place.category === "coffee") : undefined) ?? (refs.length === 1 ? refs[0] : undefined);
  if (!target) return { kind: "answer", message: "Which stop do you mean?", details: [] };
  const f = fact(target.place, key);
  const name = target.place.name;
  const src = f.sourceShort
    ? f.confidence === "reported"
      ? `reported by ${f.sourceShort}, not confirmed by the venue`
      : f.sourceShort
    : f.confidence === "verified"
      ? "Google Maps"
      : f.confidence === "demo"
        ? "demo data"
        : "planning estimate";
  const details: string[] = [];
  if (key === "dogs") details.push(SERVICE_ANIMAL_NOTE);
  const site = target.place.websiteUri ?? practicalInfo(target.place.id).bookingUrl?.value;
  details.push(site ? `Confirm with ${name}: ${site}` : "Policies change — confirm with the venue before you go.");
  if (f.confidence === "unknown") return { kind: "answer", message: `Not confirmed — I don't have reliable ${f.label.toLowerCase()} information for ${name}.`, details };
  return { kind: "answer", message: `${f.ok ? "Yes" : "No"} — ${name}: ${f.value} (${src}).`, details };
}

export function reviseTrip(instruction: string, trip: Trip, context?: TripContext): TripRevision {
  const rev = reviseInner(instruction, trip, context);
  // A statement plus an edit ("we're bringing the dog — find another restaurant"): keep the new memory with the edit.
  if (rev.kind === "operations") {
    const parsed = parseContext(instruction, context, placeIdFor);
    if (rev.context) return rev;
    if (parsed.changed) return { ...rev, context: parsed.context };
  }
  return rev;
}

function reviseInner(instruction: string, trip: Trip, ctxIn?: TripContext): TripRevision {
  const t = normalize(instruction).replace(/[.!?]+$/, "");
  const refs = stopsOf(trip);
  const pre = parseContext(instruction, ctxIn, placeIdFor);
  const context = pre.changed && !/^(is|are|can|does|do)\b|\?$/.test(t) ? pre.context : ctxIn;
  const pol = costPolicy(context);

  if (/\b(start over|new trip|plan (a|another) (new )?trip|from scratch)\b/.test(t)) {
    return { kind: "new-trip", message: "This sounds like a new trip. Your current trip stays until you approve a new plan." };
  }
  // A whole itinerary described again ("start from home, airport, coffee, lunch, beach, dinner") is a new plan, not an edit.
  if (isFullPlanRequest(t)) return { kind: "new-trip", message: "Planning a new trip from your request." };

  // —— the time for a fixed stop: "2 PM" while the pickup time is pending, or "pickup at 3:30" ——
  const fixedStop = trip.stops.find((s) => s.constraint && (s.constraint.purpose === "pickup" || s.constraint.purpose === "dropoff"));
  if (fixedStop) {
    const pending = fixedStop.constraint!.scheduledMinutes === undefined;
    const about = /\b(pick ?up|pickup|airport|drop ?off|flight|lands?|arrives?|be there)\b/.test(t);
    const at = answerTime(t, pending);
    if (at !== undefined && ((pending && t.split(" ").length <= 6) || about) && !/\b(add|replace|remove|move|swap|dinner|lunch|breakfast|coffee)\b/.test(t))
      return retimeFixed(trip, fixedStop, at, ctxIn);
  }

  // —— scenic drives: edits to the drive, or a new drive requested from a normal trip ——
  const scenicEdit = reviseScenic(instruction, trip);
  if (scenicEdit) return scenicEdit;
  if (trip.mode !== "scenic" && classifyIntent(instruction) === "scenic" && !/\b(add|replace|remove|move)\b/.test(t))
    return { kind: "scenic", message: "Planning a scenic drive." };

  // —— QUESTIONS about a place: answered from sourced facts, nothing changes ——
  const answer = answerQuestion(t, trip);
  if (answer) return answer;

  // —— MEMORY: statements about the group, budgets, meals or obligations ——
  const parsed = parseContext(instruction, ctxIn, placeIdFor);
  const newReq = parsed.context.requiredStops.find((r) => !trip.stops.some((s) => s.placeId === r.placeId && s.constraint));
  if (newReq && parsed.changed) {
    const at = newReq.scheduledTime ? toMin(newReq.scheduledTime) : undefined;
    if (trip.stops.some((s) => s.placeId === newReq.placeId))
      return { kind: "unsupported", message: `${getPlace(newReq.placeId).name} is already in your trip — open its card to set the ${newReq.purpose} time.`, suggestions: UNSUPPORTED_SUGGESTIONS };
    const position = at !== undefined ? bestTimedPosition(trip, newReq.placeId, at) : 0;
    const label = newReq.purpose === "pickup" ? "Airport pickup" : "Airport drop-off";
    return {
      kind: "operations",
      operations: [
        {
          type: "ADD_STOP",
          placeId: newReq.placeId,
          position,
          reason: `Required: ${label.toLowerCase()}.`,
          constraint: {
            purpose: newReq.purpose,
            scheduledMinutes: at,
            bufferMinutes: REQUIRED_BUFFER,
            locked: true,
            label,
            assumptions: parsed.context.assumptions.filter((a) => /pickup|curb|flight|terminal/i.test(a)),
          },
        },
      ],
      summary: `Add the required ${label.toLowerCase()}${at !== undefined ? ` at ${formatClock(at)}` : ""} as stop ${position + 1}.`,
      details: [
        at !== undefined ? `Placed where you'd arrive about ${REQUIRED_BUFFER} min before ${formatClock(at)} (estimated — check the plan status after the route loads).` : "No time given — tell me when so I can schedule around it.",
        "Locked: it won't be moved or removed automatically.",
        ...parsed.context.assumptions.filter((a) => /pickup|curb|flight|terminal/i.test(a)).map((a) => `Assumed: ${a}`),
      ],
    };
  }
  const mealOnly = /\b(skip|no|without) (breakfast|lunch|dinner)\b/.test(t);
  if (parsed.changed && (mealOnly || !EDIT_VERB.test(t))) {
    return {
      kind: "context",
      context: parsed.context,
      summary: "Noted for this trip.",
      details: [...parsed.recognized.map((r) => `Remembering: ${r}`), "Your stops stay as they are — ask me to adjust the plan if you'd like."],
    };
  }

  // —— CHEAPER: "make it cheaper", "something cheaper instead of the zoo" ——
  if (/\b(cheaper|less expensive|lower cost|more affordable|save (some )?money|too expensive)\b/.test(t) && !/\badd\b/.test(t)) {
    const named = resolveStopRef(t.replace(/\b(cheaper|less expensive|more affordable)\b/g, " "), trip);
    const priced = refs.filter((r) => !r.stop.constraint?.locked).map((r) => ({ r, c: typicalCost(r.place.id, pol.groupSize) ?? 0 }));
    const target = named && !named.stop.constraint ? { r: named, c: typicalCost(named.place.id, pol.groupSize) ?? 0 } : priced.sort((a, b) => b.c - a.c)[0];
    if (!target || target.c <= 0) return { kind: "unsupported", message: "Everything in this plan is already free or has no known price.", suggestions: UNSUPPORTED_SUGGESTIONS };
    const alt = suggestAlternatives(target.r.stop.id, trip, isMealPlace(target.r.place) ? "food" : interestForPlace(target.r.place), 6, context, { cheaperThan: target.c })[0]
      ?? (isMealPlace(target.r.place) ? undefined : suggestAlternatives(target.r.stop.id, trip, "scenic", 6, context, { cheaperThan: target.c })[0]);
    if (!alt) return { kind: "unsupported", message: `I couldn't find a cheaper option like ${target.r.place.name} in the demo catalogue.`, suggestions: UNSUPPORTED_SUGGESTIONS };
    const np = getPlace(alt.placeId);
    const nc = typicalCost(np.id, pol.groupSize) ?? 0;
    return {
      kind: "operations",
      operations: [{ type: "REPLACE_STOP", stopId: target.r.stop.id, newPlaceId: np.id, reason: `Cheaper alternative to ${target.r.place.name}.` }],
      summary: `Replace ${target.r.place.name} with the cheaper ${np.name}.`,
      details: [`About $${Math.round(target.c)} → $${Math.round(nc)} per person (demo prices, estimates).`, "Other stops stay the same."],
    };
  }

  // —— MOVE ——
  const moveVerb = /\b(move|put|visit|go to|make|schedule|end (the day |the trip )?(at|with)|start (the day |the trip )?(at|with))\b/;
  if (moveVerb.test(t) && /\b(last|end|final|first|start|beginning|before|after|stop \d|\d(st|nd|rd|th)|second|third|fourth)\b/.test(t)) {
    let target: StopRef | undefined;
    let newPos: number | undefined;
    const endAt = /\bend (?:the day |the trip )?(?:at|with) (.+)/.exec(t);
    const startAt = /\bstart (?:the day |the trip )?(?:at|with) (.+)/.exec(t);
    if (endAt) {
      target = resolveStopRef(endAt[1], trip);
      newPos = refs.length - 1;
    } else if (startAt) {
      target = resolveStopRef(startAt[1], trip);
      newPos = 0;
    } else {
      const m = /\b(?:move|put|visit|go to|make|schedule)\s+(.+?)\s+(?:to |as |at |into )?(?:the )?(last|end|final|first|start|beginning|before|after|stop \d|\d(?:st|nd|rd|th)|second|third|fourth)\b(.*)$/.exec(t);
      if (m) {
        target = resolveStopRef(m[1], trip);
        const where = m[2];
        if (["last", "end", "final"].includes(where)) newPos = refs.length - 1;
        else if (["first", "start", "beginning"].includes(where)) newPos = 0;
        else if (where === "before" || where === "after") {
          const other = resolveStopRef(m[3], trip);
          if (other && target && other.stop.id !== target.stop.id) {
            const without = refs.filter((r) => r.stop.id !== target!.stop.id);
            const oi = without.findIndex((r) => r.stop.id === other.stop.id);
            newPos = where === "before" ? oi : oi + 1;
          }
        } else {
          const n = /\d/.test(where) ? parseInt(where, 10) : ORDINALS[where];
          if (n) newPos = Math.min(refs.length - 1, n - 1);
        }
      }
    }
    if (target && newPos !== undefined) {
      if (target.index === newPos) {
        return { kind: "unsupported", message: `${nameOf(target)} is already stop ${newPos + 1}.`, suggestions: UNSUPPORTED_SUGGESTIONS };
      }
      const g = lockGuard(target, t, "move");
      if (isRevision(g)) return g;
      return {
        kind: "operations",
        operations: [...g.unlock, { type: "MOVE_STOP", stopId: target.stop.id, newPosition: newPos }],
        summary: `Move ${nameOf(target)} to stop ${newPos + 1}${newPos === refs.length - 1 ? " (last)" : ""}.`,
        details: [`${nameOf(target)}: stop ${target.index + 1} → stop ${newPos + 1}`, ...g.note, "The route will be recalculated."],
      };
    }
    if (!target) return { kind: "unsupported", message: "I couldn't tell which stop to move. Try naming it, e.g. “Move Sunset Cliffs to the last stop”.", suggestions: UNSUPPORTED_SUGGESTIONS };
  }

  // —— REPLACE ——
  const rep =
    /\b(?:replace|swap|switch|change)\s+(.+?)(?:\s+(?:with|to|for|into)\s+(.+))?$/.exec(t) ??
    /\b(?:find|use|try)\s+(?:a |an )?(?:different|another|other)\s+(.+?)\s+instead(?: of (.+))?$/.exec(t) ??
    /\b(?:find|show me|get|pick|suggest)\s+(?:me |us )?(?:a |an )?(?:different|another|other|new)\s+(.+?)$/.exec(t);
  const findAnother = !!rep && !/\b(replace|swap|switch|change|instead)\b/.test(t);
  if (rep && (findAnother || /\b(replace|swap|switch|change|instead)\b/.test(t))) {
    const isInstead = /instead/.test(t) || findAnother;
    const targetPhrase = isInstead ? rep[2] ?? rep[1] : rep[1];
    const withPhrase = isInstead ? rep[1] : rep[2];
    const target = resolveStopRef(targetPhrase, trip);
    if (!target) return { kind: "unsupported", message: "I couldn't tell which stop to replace. Name it, or say “the restaurant”, “the second stop”…", suggestions: UNSUPPORTED_SUGGESTIONS };
    const g = lockGuard(target, t, "replace");
    if (isRevision(g)) return g;
    // A specific named place?
    const namedNew = withPhrase ? findNamedPlaces(withPhrase).filter((n) => n.id !== target.place.id) : [];
    let newPlace: Place | undefined;
    let why = "";
    if (namedNew.length) {
      newPlace = getPlace(namedNew[0].id);
      why = "You asked for this place.";
      if (trip.stops.some((s) => s.placeId === newPlace!.id))
        return { kind: "unsupported", message: `${newPlace.name} is already in your trip.`, suggestions: UNSUPPORTED_SUGGESTIONS };
    } else {
      const interest = (withPhrase && interestOf(withPhrase)) || interestOf(targetPhrase) || interestForPlace(target.place);
      const highly = /\b(highly|best|top|well)[- ]?(rated|reviewed)?\b/.test(t);
      const cands = suggestAlternatives(target.stop.id, trip, interest, 6, context);
      if (!cands.length)
        return { kind: "unsupported", message: `I couldn't find another ${INTEREST_LABEL[interest]} option in the demo catalogue.`, suggestions: UNSUPPORTED_SUGGESTIONS };
      const pick = highly ? [...cands].sort((a, b) => (getPlace(b.placeId).rating ?? 0) - (getPlace(a.placeId).rating ?? 0) || b.rankScore - a.rankScore)[0] : cands[0];
      newPlace = getPlace(pick.placeId);
      why = `${highly ? "Highest-rated" : "Closest well-rated"} ${INTEREST_LABEL[interest]} option near this stop.`;
      const fit = needsNote(newPlace, context);
      if (fit) why = `${why.replace(/\.$/, "")} — ${fit}.`;
    }
    return {
      kind: "operations",
      operations: [...g.unlock, { type: "REPLACE_STOP", stopId: target.stop.id, newPlaceId: newPlace.id, reason: why }],
      summary: `Replace ${nameOf(target)} with ${newPlace.name}.`,
      details: [`Stop ${target.index + 1}: ${nameOf(target)} → ${newPlace.name}`, why, ...g.note, "Other stops stay the same."],
    };
  }

  // —— REMOVE ——
  const rem = /\b(?:remove|delete|drop|skip|cut|take out|get rid of|don't go to|no more)\s+(.+)$/.exec(t);
  if (rem && !/\b(driving|drive|time)\b/.test(rem[1])) {
    const target = resolveStopRef(rem[1], trip);
    if (!target) return { kind: "unsupported", message: "I couldn't find that stop in your trip.", suggestions: UNSUPPORTED_SUGGESTIONS };
    const g = lockGuard(target, t, "remove");
    if (isRevision(g)) return g;
    return {
      kind: "operations",
      operations: [...g.unlock, { type: "REMOVE_STOP", stopId: target.stop.id }],
      summary: `Remove ${nameOf(target)}.`,
      details: [`${nameOf(target)} (stop ${target.index + 1}) will be removed`, ...g.note, "The route will be recalculated."],
    };
  }

  // —— DURATION ——
  const dur = /\b(?:spend|stay)\s+(more|less|longer|shorter|an? (?:extra |more )?(?:hour|half hour)|(\d+)\s*(?:more |extra |less |fewer )?(?:min|mins|minutes|hours?|hrs?)(?:\s+(more|longer|less|extra))?)\s*(?:time\s+)?(?:at|in)\s+(.+)$/.exec(t);
  if (dur) {
    const target = resolveStopRef(dur[4], trip);
    if (!target) return { kind: "unsupported", message: "I couldn't find that stop in your trip.", suggestions: UNSUPPORTED_SUGGESTIONS };
    const phrase = dur[0];
    const cur = target.stop.plannedDurationMinutes;
    let delta = 15;
    const n = dur[2] ? parseInt(dur[2], 10) * (/hour|hr/.test(phrase) ? 60 : 1) : /hour/.test(phrase) ? (/half/.test(phrase) ? 30 : 60) : 15;
    delta = n;
    const less = /\b(less|shorter|fewer)\b/.test(phrase);
    const minutes = Math.max(10, cur + (less ? -delta : delta));
    return {
      kind: "operations",
      operations: [{ type: "ADJUST_DURATION", stopId: target.stop.id, minutes }],
      summary: `${less ? "Shorten" : "Extend"} your visit to ${nameOf(target)}.`,
      details: [`${nameOf(target)}: ${cur} min → ${minutes} min`, "Arrival times for later stops will shift."],
    };
  }

  // —— REDUCE DRIVING ——
  if (/\b(reduce|less|minimi[sz]e|cut|lower|shorter|optimi[sz]e|avoid)\b.*\b(driving|drive|drives|travel|route|backtracking)\b/.test(t) || /\bless driving\b/.test(t)) {
    const ids = trip.stops.map((s) => s.placeId);
    const sunsetIdx = ids.findIndex((id) => getPlace(id).category === "sunset");
    const keepLast = sunsetIdx >= 0 ? ids[sunsetIdx] : undefined;
    const durations = new Map(trip.stops.map((s) => [s.placeId, s.plannedDurationMinutes]));
    const pins = [
      ...(keepLast ? [{ id: keepLast, index: sunsetIdx }] : []),
      ...trip.stops.flatMap((s, i) => (s.constraint?.locked ? [{ id: s.placeId, index: i }] : [])),
    ];
    const best = bestOrder(ids, { pins, originId: trip.originId, depart: trip.departMinutes, durations });
    const before = routeCost(ids, trip.originId);
    const after = routeCost(best, trip.originId);
    if (after < before - 2) {
      const target = best.map((pid) => trip.stops.find((s) => s.placeId === pid)!.id);
      return {
        kind: "operations",
        operations: movesTo(trip, target),
        summary: "Reorder stops to reduce driving.",
        details: [
          `New order: ${best.map((id) => getPlace(id).shortName ?? getPlace(id).name).join(" → ")}`,
          keepLast ? `${getPlace(keepLast).shortName ?? getPlace(keepLast).name} keeps its place for sunset.` : "Moving stops reduces backtracking.",
          ...(pins.length > (keepLast ? 1 : 0) ? ["Locked stops keep their place."] : []),
          "Exact drive times will come from the route.",
        ],
      };
    }
    // Already efficient: replace the stop that adds the largest detour with a closer one of the same kind.
    let worst: { ref: StopRef; saving: number; alt: Place } | undefined;
    for (const ref of refs) {
      if ((keepLast && ref.place.id === keepLast) || ref.stop.constraint?.locked) continue;
      const cands = suggestAlternatives(ref.stop.id, trip, interestForPlace(ref.place), 6, context);
      for (const c of cands) {
        const swapped = ids.map((id) => (id === ref.place.id ? c.placeId : id));
        const saving = before - routeCost(swapped, trip.originId);
        if (saving > 5 && (!worst || saving > worst.saving)) worst = { ref, saving, alt: getPlace(c.placeId) };
      }
    }
    if (worst) {
      return {
        kind: "operations",
        operations: [{ type: "REPLACE_STOP", stopId: worst.ref.stop.id, newPlaceId: worst.alt.id, reason: "Closer option to reduce driving." }],
        summary: `Swap ${worst.ref.place.name} for the closer ${worst.alt.name}.`,
        details: ["Your stop order is already efficient.", `${worst.ref.place.name} adds the most driving — ${worst.alt.name} is a similar, closer option.`],
      };
    }
    return { kind: "unsupported", message: "Your route is already about as short as the demo planner can make it.", suggestions: UNSUPPORTED_SUGGESTIONS };
  }

  // —— SHORTEN ——
  if (/\b(shorten|shorter|less time|cut (it|the trip) short|fewer stops|too long|end earlier|finish earlier)\b/.test(t)) {
    if (refs.length <= 1) {
      const r = refs[0];
      if (!r) return { kind: "unsupported", message: "There are no stops to shorten.", suggestions: UNSUPPORTED_SUGGESTIONS };
      const m = Math.max(15, Math.round(r.stop.plannedDurationMinutes * 0.7));
      return { kind: "operations", operations: [{ type: "ADJUST_DURATION", stopId: r.stop.id, minutes: m }], summary: `Shorten your visit to ${r.place.name}.`, details: [`${r.stop.plannedDurationMinutes} min → ${m} min`] };
    }
    const ids = trip.stops.map((s) => s.placeId);
    const cost = routeCost(ids, trip.originId);
    // Activities the user asked for (role) stay; only optional suggestions are removed.
    const requested = refs.filter((r) => r.stop.role);
    if (requested.length && refs.every((r) => r.stop.role || r.stop.constraint?.locked)) {
      const ops: TripOperation[] = refs
        .filter((r) => !r.stop.constraint && r.stop.plannedDurationMinutes > 30)
        .map((r) => ({ type: "ADJUST_DURATION" as const, stopId: r.stop.id, minutes: Math.max(20, Math.round((r.stop.plannedDurationMinutes * 0.75) / 5) * 5) }));
      if (!ops.length) return { kind: "unsupported", message: "Every stop is something you asked for and already short — remove one to save more time.", suggestions: UNSUPPORTED_SUGGESTIONS };
      return { kind: "operations", operations: ops, summary: "Shorter visits — all your stops stay.", details: ["Visits shortened by about a quarter; the pickup, meals and order are unchanged."] };
    }
    const candidates = refs
      .filter((r) => r.stop.reasonKind !== "user" && !r.stop.constraint?.locked && !r.stop.role)
      .map((r) => ({ r, saves: cost - routeCost(ids.filter((id) => id !== r.place.id), trip.originId) + r.stop.plannedDurationMinutes }));
    const fallback = refs.filter((r) => !r.stop.constraint?.locked && !r.stop.role).map((r) => ({ r, saves: r.stop.plannedDurationMinutes }));
    const pick = (candidates.length ? candidates : fallback).sort((a, b) => b.saves - a.saves)[0];
    if (!pick) return { kind: "unsupported", message: "Only locked, required stops are left — unlock one to remove it.", suggestions: UNSUPPORTED_SUGGESTIONS };
    return {
      kind: "operations",
      operations: [{ type: "REMOVE_STOP", stopId: pick.r.stop.id }],
      summary: `Shorten the trip by removing ${pick.r.place.name}.`,
      details: [`Saves about ${Math.round(pick.saves)} min (estimated: visit time + driving).`, "You can undo this after saving."],
    };
  }

  // —— ADD ——
  const add = /\b(?:add|include|also (?:visit|go to|stop at)|stop at|insert|squeeze in|i want|let's also)\s+(?:another |a |an |one more |some |more )?(.+?)(?:\s+(before|after)\s+(.+?))?(?:\s+(?:at the end|at the start|first|last))?$/.exec(t);
  if (add) {
    const what = add[1];
    const named = findNamedPlaces(what).map((n) => getPlace(n.id));
    let place: Place | undefined = named[0];
    let why = "You asked for this place.";
    if (place && trip.stops.some((s) => s.placeId === place!.id))
      return { kind: "unsupported", message: `${place.name} is already in your trip.`, suggestions: UNSUPPORTED_SUGGESTIONS };
    if (!place) {
      const interest = interestOf(what);
      // "Add another stop": no kind given — use what this trip's memory says the user likes.
      const generic = !interest && /^(stop|place|spot|thing(?: to do)?|activity|attraction|one|destination)s?\b/.test(what);
      const remembered = (context?.interests ?? []).filter((i): i is Interest => i in INTEREST_WORDS && i !== "sunset");
      if (!interest && !generic) return { kind: "unsupported", message: `I don't know how to find “${what}” in Demo Mode.`, suggestions: UNSUPPORTED_SUGGESTIONS };
      const kinds: Interest[] = interest ? [interest] : remembered;
      const inTrip = new Set(trip.stops.map((s) => s.placeId));
      const anchors = refs.map((r) => r.place);
      const cats = refs.map((r) => r.place.category);
      const pool = DESTINATIONS.filter(
        (p) =>
          !inTrip.has(p.id) &&
          !pol.avoid.has(p.id) &&
          p.category !== "airport" &&
          (kinds.length ? kinds.some((k) => matchesInterest(p, k)) : !isMealPlace(p) && p.category !== "coffee"),
      );
      if (!pool.length) return { kind: "unsupported", message: `No more ${interest ? INTEREST_LABEL[interest] : "matching"} options in the demo catalogue.`, suggestions: UNSUPPORTED_SUGGESTIONS };
      const ranked = pool
        .map((p) => {
          let sc = (p.rating ?? 4) * 10 - Math.min(...(anchors.length ? anchors : [DEMO_ORIGIN]).map((a) => km(a, p))) * 1.4;
          if (context) sc -= costPenalty(p, pol);
          if (generic) sc -= cats.filter((c) => c === p.category).length * 3;
          if (generic && context?.firstTimeVisitor && ICONIC.includes(p.id)) sc += 10;
          return { p, sc };
        })
        .filter((x) => x.sc > -Infinity)
        .sort((a, b) => b.sc - a.sc);
      if (!ranked.length) return { kind: "unsupported", message: "Nothing else in the demo catalogue fits your budget for this kind of stop.", suggestions: UNSUPPORTED_SUGGESTIONS };
      place = ranked[0].p;
      const c = typicalCost(place.id, pol.groupSize);
      const memo = [
        ...(generic && remembered.length ? [remembered.map((i) => INTEREST_LABEL[i]).join(", ")] : []),
        ...(pol.low ? ["low budget"] : []),
        ...(pol.cap !== undefined ? [`$${pol.cap}/person`] : []),
      ];
      why = generic
        ? `${memo.length ? `Matches what you told me: ${memo.join(" · ")}` : "Well-rated and close to your other stops"}${c === 0 ? " — free to visit" : ""}.`
        : `${REASON[interest!].replace(/\.$/, "")} — close to your other stops${pol.low && c === 0 ? ", and free" : ""}.`;
    }
    let position = bestInsertPosition(trip, place.id);
    let where = "where it adds the least driving";
    // A planned day in the user's order: "another beach" goes right after the beach already in it,
    // and nothing is inserted between the user's own steps unless they say where.
    const sameRole = [...trip.stops.keys()].reverse().find((i) => trip.stops[i].role && getPlace(trip.stops[i].placeId).category === place!.category);
    if (sameRole !== undefined) {
      position = sameRole + 1;
      where = `after ${getPlace(trip.stops[sameRole].placeId).shortName ?? getPlace(trip.stops[sameRole].placeId).name}`;
    } else if (trip.stops.some((x) => x.role)) {
      const dinner = trip.stops.findIndex((x) => /dinner/i.test(x.role ?? ""));
      position = dinner >= 0 ? dinner : trip.stops.length;
      where = dinner >= 0 ? "before dinner" : "at the end";
    }
    if (add[2] && add[3]) {
      const other = resolveStopRef(add[3], trip);
      if (other) {
        position = add[2] === "before" ? other.index : other.index + 1;
        where = `${add[2]} ${other.place.name}`;
      }
    } else if (/\b(at the end|last)\b/.test(t)) {
      position = refs.length;
      where = "as the last stop";
    } else if (/\b(at the start|first)\b/.test(t)) {
      position = 0;
      where = "as the first stop";
    }
    return {
      kind: "operations",
      operations: [{ type: "ADD_STOP", placeId: place.id, position, reason: why }],
      summary: `Add ${place.name} as stop ${position + 1}.`,
      details: [`Inserted ${where}.`, why],
    };
  }

  return {
    kind: "unsupported",
    message: "Demo Mode understands a fixed set of trip edits and couldn't interpret this one. No changes were made.",
    suggestions: UNSUPPORTED_SUGGESTIONS,
  };
}

/** Search the catalogue for add / replace flows. */
export function searchPlaces(query: string, exclude: string[] = []): Place[] {
  const q = normalize(query);
  const ex = new Set(exclude);
  const pool = PLACES.filter((p) => p.id !== DEMO_ORIGIN.id && !ex.has(p.id));
  if (!q) return pool;
  const interest = interestOf(q);
  return pool
    .map((p) => {
      let s = 0;
      const hay = `${p.name} ${p.shortName ?? ""} ${p.address ?? ""}`.toLowerCase();
      if (hay.includes(q)) s += 10;
      if (p.tags.some((tg) => q.includes(tg) || tg.includes(q))) s += 5;
      if (interest && matchesInterest(p, interest)) s += 6;
      return { p, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (b.p.rating ?? 0) - (a.p.rating ?? 0))
    .map((x) => x.p);
}

export class DemoTripPlanner implements TripPlanner {
  readonly id = "demo";
  readonly label = "Demo Mode · rule-based planner";
  async parsePreferences(input: string) {
    return parsePreferences(input);
  }
  async generateTrip(preferences: TripPreferences, context?: TripContext, placeIds?: string[]) {
    return generateTrip(preferences, undefined, context, placeIds);
  }
  async reviseTrip(instruction: string, currentTrip: Trip, context?: TripContext) {
    return reviseTrip(instruction, currentTrip, context);
  }
  async suggestAlternatives(stopId: string, currentTrip: Trip, context?: TripContext) {
    return suggestAlternatives(stopId, currentTrip, undefined, 6, context);
  }
}

/** Helper for tests and the store: apply a revision's operations. */
export function applyRevision(trip: Trip, rev: TripRevision): Trip {
  return rev.kind === "operations" ? applyOperations(trip, rev.operations) : trip;
}
