/**
 * Greg — the conversational orchestration layer.
 *
 * Input: one utterance (typed in this prototype as a stand-in for speech) plus everything the app
 * already knows: the itinerary, trip memory (dog, parents…), the stop being discussed, the open
 * follow-up question, and — while driving — which stops are done and which is next.
 * Output: a short reply and STRUCTURED actions (replace / remove / add / reorder / durations /
 * departure / preferences / new itinerary / undo), validated with Zod before they leave the server.
 *
 * The language understanding here is the offline demo interpreter (rules over the request and the
 * trip), not a language model; the planning and place choices reuse the planner. A model-backed
 * interpreter can replace `interpret` without changing the contract or the client.
 */
import { fact } from "@/data/facilities";
import { roadDrive } from "@/data/drive-times";
import { findPlace, getPlace } from "@/data/san-diego-places";
import { TripRevisionSchema } from "@/lib/validation/schemas";
import { estDriveMinutes, findNamedPlaces, interestForPlace, normalize, resolveStopRef, suggestAlternatives, type StopRef } from "@/services/planning/demo-planner";
import { typicalCost } from "@/services/planning/intelligence/budget";
import { activitySlots } from "@/services/planning/intelligence/sequence";
import { GENERATE_SUGGESTIONS, planFromText } from "@/services/planning/plan-request";
import { getPlanner } from "@/services/planning/provider";
import { CATEGORY_REFS, NUMBER_WORDS, hasWord } from "@/services/planning/vocabulary";
import type { TripContext } from "@/types/constraints";
import type { Place } from "@/types/place";
import type { Interest, TripOperation } from "@/types/planning";
import type { Trip } from "@/types/trip";
import { GregTurnSchema, type GregAction, type GregOption, type GregRequest, type GregTurn } from "./schema";

// ————————————————————————————————————————————— small helpers

const turn = (t: Partial<GregTurn> & { say: string }): GregTurn => ({ details: [], actions: [], ...t });
const cannot = (say: string, details: string[] = []): GregTurn => turn({ say, details, failed: true });
const short = (p: Place) => p.shortName ?? p.name;
const placeName = (id: string | null | undefined) => (id ? short(getPlace(id)) : "home");
const minutes = (a: string, b: string) => Math.round(roadDrive(a, b)?.minutes ?? estDriveMinutes(getPlace(a), getPlace(b)));

const CHOOSE = /\b(choose|pick|decide|you choose|up to you|surprise me|anything|whatever|any(one| is fine)|doesn'?t matter|you decide)\b/;
const EDIT_VERB = /\b(add|remove|delete|skip|drop|replace|swap|move|change|switch|plan|take me|go to|find|spend|stay|leave|depart)\b/;
const VIEWS = /\b(views?|ocean views?|scenic|vista|lookout|sunset)\b/;
const CLOSER = /\b(closer|nearer|nearby|near me|shorter drive|less driving|too far|that far|so far|not far)\b/;
const DOG = /\b(dogs?|pets?|puppy|dog[- ]friendly|pet[- ]friendly)\b/;
const CHEAPER = /\b(cheaper|cheap|budget|free|less expensive|affordable)\b/;
const RATED = /\b(highly rated|higher rated|best|top rated|better rated|well rated)\b/;
const QUIET = /\b(less crowded|quieter|quiet|not crowded|fewer people|calm)\b/;

type Prefs = { dog?: boolean; closer?: boolean; views?: boolean; cheaper?: boolean; rated?: boolean; quiet?: boolean; kind?: Interest };

/** Preferences stated in a phrase. Category words only change the kind of place when said outright. */
function prefsOf(t: string): Prefs {
  const KIND: [RegExp, Interest][] = [
    [/\bbeach(es)?\b/, "beach"],
    [/\b(coffee|cafe|café)\b/, "coffee"],
    [/\bmuseums?\b/, "museum"],
    [/\bparks?\b/, "park"],
    [/\b(shopping|shops?|mall|market)\b/, "shopping"],
    [/\bitalian\b/, "italian"],
    [/\b(restaurant|food|brunch|lunch|dinner|breakfast|eat)\b/, "food"],
    [/\b(viewpoint|lookout)\b/, "scenic"],
  ];
  return {
    dog: DOG.test(t) || undefined,
    closer: CLOSER.test(t) || undefined,
    views: VIEWS.test(t) || undefined,
    cheaper: CHEAPER.test(t) || undefined,
    rated: RATED.test(t) || undefined,
    quiet: QUIET.test(t) || undefined,
    kind: KIND.find(([re]) => re.test(t))?.[1],
  };
}
const anyPref = (p: Prefs) => !!(p.dog || p.closer || p.views || p.cheaper || p.rated || p.quiet);

const dogOk = (p: Place) => {
  const f = fact(p, "dogs");
  return f.confidence !== "unknown" && f.ok === true;
};
const hasViews = (p: Place) => p.category === "scenic" || p.category === "sunset" || p.tags.some((x) => /view|scenic|cliff|panoram|sunset/.test(x));

function withDog(ctx: TripContext | undefined): TripContext | undefined {
  if (!ctx) return undefined;
  return { ...ctx, needs: { ...(ctx.needs ?? {}), dog: true } } as TripContext;
}

/** A stop's neighbours in the route (Home counts), and the extra driving a place adds between them. */
function neighbours(trip: Trip, i: number) {
  const prev = i > 0 ? trip.stops[i - 1].placeId : trip.originId;
  const next = i < trip.stops.length - 1 ? trip.stops[i + 1].placeId : trip.originId;
  return { prev, next };
}
function detour(placeId: string, prev: string | null, next: string | null) {
  return (prev ? minutes(prev, placeId) : 0) + (next ? minutes(placeId, next) : 0) - (prev && next ? minutes(prev, next) : 0);
}

/** What kind of place a stop is, in the words a driver would use. */
function nounFor(ref: StopRef): string {
  const role = ref.stop.role?.toLowerCase();
  if (role && /brunch|lunch|dinner|breakfast/.test(role)) return `${role.replace(/^seafood /, "seafood ")} place`;
  switch (ref.place.category) {
    case "beach":
      return "beach";
    case "coffee":
      return "coffee shop";
    case "italian":
    case "restaurant":
      return "restaurant";
    case "shopping":
      return "shopping stop";
    case "museum":
      return "museum";
    case "park":
      return "park";
    case "sunset":
      return "sunset spot";
    default:
      return "place";
  }
}

const tagFor = (f: ReturnType<typeof fact>) =>
  f.confidence === "verified" ? ` (${f.sourceShort ?? "verified"})` : f.confidence === "reported" ? " (reported, not confirmed)" : f.confidence === "demo" ? " (demo data)" : f.confidence === "estimated" ? " (estimate)" : "";

/** The amber reason under the stop: only facts we hold, with their confidence; drive times from the measured road table. */
export function reasonFor(p: Place, prefs: Prefs, ctx: TripContext | undefined, prevId: string | null): string {
  const parts: string[] = [];
  if (prefs.dog || ctx?.needs?.dog) {
    const f = fact(p, "dogs");
    parts.push(f.confidence !== "unknown" && f.value ? `${f.value}${tagFor(f)}` : "Dog policy not confirmed — check before you go");
  }
  if (prefs.views && hasViews(p)) parts.push("Known for its ocean views");
  if (prefs.cheaper) {
    const c = typicalCost(p.id);
    if (c !== undefined) parts.push(c === 0 ? "Free" : `About $${Math.round(c)}/person (demo price)`);
  }
  if (prefs.rated && p.rating !== undefined) parts.push(`${p.rating.toFixed(1)}★ (demo rating)`);
  if (prevId) parts.push(`${minutes(prevId, p.id)} min from ${placeName(prevId)}`);
  if (prefs.quiet) parts.push("crowd levels not known");
  let s = parts.join(" · ");
  if (s.length > 120) s = parts.slice(0, 2).join(" · ");
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

// ————————————————————————————————————————————— which stop is meant

type Resolved = { ref?: StopRef; ambiguous?: StopRef[] };

function resolveTarget(t: string, trip: Trip, req: GregRequest): Resolved {
  const all: StopRef[] = trip.stops.map((stop, index) => ({ stop, place: getPlace(stop.placeId), index }));
  if (/\b(next stop|next one|next destination|where we'?re going)\b/.test(t)) {
    const id = req.nextStopId ?? all.find((r) => !req.doneStopIds?.includes(r.stop.id))?.stop.id;
    return { ref: all.find((r) => r.stop.id === id) };
  }
  // A named place first ("Ocean Beach Pier").
  const named = findNamedPlaces(t, all.map((r) => r.place));
  if (named.length) return { ref: all.find((r) => r.place.id === named[0].id) };
  // The activity the user asked for ("the brunch", "the shopping stop").
  const byRole = all.filter((r) => r.stop.role && hasWord(t, r.stop.role.toLowerCase()));
  if (byRole.length === 1) return { ref: byRole[0] };
  // A kind of place: if several stops match, ask which one.
  for (const cat of CATEGORY_REFS) {
    if (!cat.words.some((w) => hasWord(t, w))) continue;
    const hits = all.filter((r) => cat.test(r.place));
    if (hits.length > 1 && !/\b(first|second|third|last|1st|2nd|3rd|stop \d)\b/.test(t)) return { ambiguous: hits };
    if (hits.length === 1) return { ref: hits[0] };
  }
  const ref = resolveStopRef(t, trip);
  if (ref) return { ref };
  // "that", "it", "there", "this one": the stop the conversation is about.
  if (/\b(that|it|there|this one|this place|that place)\b/.test(t) && req.focusStopId) return { ref: all.find((r) => r.stop.id === req.focusStopId) };
  return {};
}

function whichQuestion(request: string, hits: StopRef[], verb: string): GregTurn {
  return turn({
    say: `Which one should I ${verb}?`,
    ask: { question: `Which one should I ${verb}?`, options: hits.slice(0, 4).map((h) => ({ label: short(h.place), reply: short(h.place) })) },
    pending: { kind: "which", request, stopIds: hits.map((h) => h.stop.id) },
  });
}

const isDone = (req: GregRequest, stopId: string) => !!req.doneStopIds?.includes(stopId);

// ————————————————————————————————————————————— replace

function replaceTurn(ref: StopRef, prefs: Prefs, trip: Trip, ctx: TripContext | undefined, req: GregRequest, opts: { mayAsk: boolean }): GregTurn {
  if (isDone(req, ref.stop.id)) return cannot(`You've already been to ${short(ref.place)}.`);
  if (ref.stop.constraint?.locked) return cannot(`${short(ref.place)} is a fixed stop (${ref.stop.constraint.label ?? "required"}), so I left it.`);
  const actions: GregAction[] = [];
  let ctx2 = ctx;
  if (prefs.dog && !ctx?.needs?.dog && ctx) {
    ctx2 = withDog(ctx);
    actions.push({ type: "update_preferences", context: ctx2! });
  }
  const dogNeeded = !!(prefs.dog || ctx2?.needs?.dog);
  const { prev, next } = neighbours(trip, ref.index);
  const oldDetour = detour(ref.place.id, prev, next);
  const interest = prefs.kind ?? interestForPlace(ref.place);
  const pool = suggestAlternatives(ref.stop.id, trip, interest, 20, ctx2)
    .map((c) => ({ ...c, p: getPlace(c.placeId), d: detour(c.placeId, prev, next) }))
    .filter((c) => !dogNeeded || dogOk(c.p));
  const noun = nounFor(ref);

  // Not enough to go on, and the choice really depends on the user: ask once, with options that exist.
  if (opts.mayAsk && !anyPref(prefs) && !prefs.kind) {
    const options: GregOption[] = [];
    if (!dogNeeded && pool.some((c) => dogOk(c.p))) options.push({ label: "Dog-friendly", reply: "dog-friendly" });
    if (pool.some((c) => c.d < oldDetour - 1)) options.push({ label: "Shorter drive", reply: "closer" });
    if (["beach", "scenic", "sunset", "restaurant", "italian"].includes(ref.place.category) && pool.some((c) => hasViews(c.p))) options.push({ label: "Better ocean views", reply: "ocean views" });
    if (ref.place.rating !== undefined && pool.some((c) => (c.p.rating ?? 0) > ref.place.rating!)) options.push({ label: "Higher rated", reply: "highly rated" });
    const oldCost = typicalCost(ref.place.id);
    if (oldCost && pool.some((c) => (typicalCost(c.p.id) ?? Infinity) < oldCost)) options.push({ label: "Cheaper", reply: "cheaper" });
    if (options.length >= 2) {
      const question = `What kind of ${noun} would you like instead of ${short(ref.place)}?`;
      return turn({ say: question, ask: { question, options: [...options.slice(0, 3), { label: "You choose", reply: "choose for me" }] }, pending: { kind: "replace", stopId: ref.stop.id }, focusStopId: ref.stop.id });
    }
  }

  let cands = pool;
  if (prefs.views) cands = cands.filter((c) => hasViews(c.p));
  if (prefs.cheaper) {
    const oldCost = typicalCost(ref.place.id) ?? Infinity;
    cands = cands.filter((c) => (typicalCost(c.p.id) ?? Infinity) < oldCost);
  }
  if (prefs.closer) cands = cands.filter((c) => c.d < oldDetour - 1).sort((a, b) => a.d - b.d);
  else if (prefs.rated) cands = [...cands].sort((a, b) => (b.p.rating ?? 0) - (a.p.rating ?? 0));
  const pick = cands[0];
  if (!pick) {
    const what = [prefs.dog || dogNeeded ? "dog-friendly" : "", prefs.closer ? "closer" : "", prefs.views ? "with better views" : "", prefs.cheaper ? "cheaper" : ""].filter(Boolean).join(", ");
    return cannot(`I couldn't find a ${what ? `${what} ` : ""}${noun} to replace ${short(ref.place)} in the demo catalogue, so I kept it.`, dogNeeded ? ["Only places with a known dog policy are considered for your dog."] : []);
  }
  const reason = reasonFor(pick.p, { ...prefs, dog: dogNeeded || undefined }, ctx2, prev);
  actions.push({ type: "replace_destination", stopId: ref.stop.id, placeId: pick.p.id, reason });
  const how = [dogNeeded ? "dog-friendly" : "", prefs.closer ? "closer" : "", prefs.views ? "with ocean views" : "", prefs.cheaper ? "cheaper" : "", prefs.rated ? "higher-rated" : ""].filter(Boolean);
  return turn({
    say: `Replaced ${short(ref.place)} with ${how.length ? `the ${how.join(", ")} ` : ""}${pick.p.name}.`,
    details: [reason, ...(prefs.quiet ? ["I don't have crowd data, so I can't promise it's quieter."] : [])],
    actions,
    focusStopId: ref.stop.id,
  });
}

// ————————————————————————————————————————————— time budget ("I only have two hours left")

function parseBudget(t: string): number | undefined {
  const m = /\b(?:only\s+)?(?:have|got|left with)\s+(?:only\s+)?(?:about\s+|around\s+)?(an?|one|\d+(?:\.\d+)?|two|three|four|five|six|half an?)\s*(hours?|hrs?|minutes?|mins?)\b/.exec(t) ?? /\b(\d+(?:\.\d+)?|an?|one|two|three|four|five|six)\s*(hours?|hrs?|minutes?|mins?)\s+left\b/.exec(t);
  if (!m) return undefined;
  const w = m[1];
  const n = /half/.test(w) ? 0.5 : /^an?$/.test(w) ? 1 : Number.isFinite(Number(w)) ? Number(w) : NUMBER_WORDS[w];
  if (!n) return undefined;
  return /h/.test(m[2]) ? Math.round(n * 60) : Math.round(n);
}

function budgetTurn(budget: number, trip: Trip, req: GregRequest): GregTurn {
  const remaining = trip.stops.map((stop, index) => ({ stop, index })).filter((r) => !isDone(req, r.stop.id));
  if (!remaining.length) return cannot("There are no stops left to fit in.");
  const lastDone = [...trip.stops].reverse().find((s) => isDone(req, s.id));
  const start = lastDone?.placeId ?? trip.originId;
  const total = (keep: typeof remaining, scale = 1) => {
    let m = 0;
    let at = start;
    for (const r of keep) {
      if (at) m += minutes(at, r.stop.placeId);
      m += Math.max(20, Math.round(r.stop.plannedDurationMinutes * scale));
      at = r.stop.placeId;
    }
    if (trip.originId && at) m += minutes(at, trip.originId);
    return m;
  };
  const now = total(remaining);
  if (now <= budget) return turn({ say: `Your remaining plan takes about ${fmt(now)} (estimated), so it already fits in ${fmt(budget)}.` });
  // Keep what was asked for first; drop from the end (never fixed stops), then shorten visits.
  const keep = [...remaining];
  const removed: typeof remaining = [];
  while (keep.length > 1 && total(keep) > budget) {
    const i = [...keep].reverse().findIndex((r) => !r.stop.constraint?.locked);
    if (i < 0) break;
    removed.push(...keep.splice(keep.length - 1 - i, 1));
  }
  const actions: GregAction[] = removed.map((r) => ({ type: "remove_destination", stopId: r.stop.id }));
  let scale = 1;
  while (scale > 0.4 && total(keep, scale) > budget) scale -= 0.05;
  const shortened = scale < 1 ? keep.filter((r) => !r.stop.constraint && Math.round(r.stop.plannedDurationMinutes * scale) < r.stop.plannedDurationMinutes) : [];
  for (const r of shortened) actions.push({ type: "set_duration", stopId: r.stop.id, minutes: Math.max(20, Math.round((r.stop.plannedDurationMinutes * scale) / 5) * 5) });
  const after = total(keep, scale);
  const names = removed.map((r) => short(getPlace(r.stop.placeId)));
  const what = [names.length ? `removed ${names.join(" and ")}` : "", shortened.length ? "shortened your visits" : ""].filter(Boolean).join(" and ");
  if (!actions.length) return cannot(`I can't fit the remaining stops into ${fmt(budget)}.`);
  return turn({
    say: `To fit ${fmt(budget)}, I ${what}.`,
    details: [`About ${fmt(after)} with driving (estimated).${after > budget ? " Still a little over — say “skip” a stop to save more." : ""}`],
    actions,
  });
}

function fmt(min: number) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? (m ? `${h} h ${m} min` : `${h} hour${h > 1 ? "s" : ""}`) : `${m} min`;
}

// ————————————————————————————————————————————— new itineraries

async function planTurn(text: string, ctx: TripContext | undefined, hasTrip: boolean): Promise<GregTurn> {
  const out = await planFromText(text, hasTrip ? undefined : ctx);
  if (!out.ok) return cannot(out.error);
  const n = out.proposal.trip.stops.length;
  const names = out.proposal.trip.stops.map((s) => short(getPlace(s.placeId)));
  return turn({
    say: `Planned ${n === 1 ? names[0] : `${n} stops: ${names.join(" → ")}`}${out.proposal.trip.originId ? ", then home" : ""}.`,
    // Validated by GregTurnSchema in `interpret` before it leaves the server.
    actions: [{ type: "create_itinerary", proposal: out.proposal as never, provider: out.provider }],
  });
}

function planQuestion(base: string, ctx: TripContext | undefined): GregTurn {
  const dog = ctx?.needs?.dog;
  const options: GregOption[] = dog
    ? [
        { label: "Dog beach, then brunch", reply: "take my dog to the beach, then brunch" },
        { label: "Dog-friendly park", reply: "a park with my dog" },
      ]
    : [
        { label: "Beach and brunch", reply: "the beach, then brunch" },
        { label: "Museum and lunch", reply: "a museum, then lunch" },
        { label: "Scenic coastal drive", reply: "a scenic coastal drive" },
      ];
  return turn({ say: "What would you like to do?", ask: { question: "What would you like to do?", options }, pending: { kind: "plan", base } });
}

const looksLikePlan = (t: string) => activitySlots(t).length > 0 && /\b(take (me|us|my)|plan|go to|i want|we want|let'?s|trip|day|then)\b/.test(t);

// ————————————————————————————————————————————— revisions from the planner → actions

function actionsFor(ops: TripOperation[], trip: Trip, ctx: TripContext | undefined): GregAction[] {
  return ops.map((op): GregAction => {
    switch (op.type) {
      case "REPLACE_STOP": {
        const i = trip.stops.findIndex((s) => s.id === op.stopId);
        const prev = i >= 0 ? neighbours(trip, i).prev : null;
        return { type: "replace_destination", stopId: op.stopId, placeId: op.newPlaceId, reason: reasonFor(getPlace(op.newPlaceId), {}, ctx, prev) || op.reason || "" };
      }
      case "REMOVE_STOP":
        return { type: "remove_destination", stopId: op.stopId };
      case "ADD_STOP": {
        const prev = op.position > 0 ? trip.stops[Math.min(op.position, trip.stops.length) - 1]?.placeId : trip.originId;
        const reason = op.constraint ? op.reason : reasonFor(getPlace(op.placeId), {}, ctx, prev ?? null) || op.reason;
        return { type: "add_destination", placeId: op.placeId, position: op.position, reason, operation: { ...op, reason } };
      }
      case "MOVE_STOP":
        return { type: "reorder_destination", stopId: op.stopId, position: op.newPosition };
      case "ADJUST_DURATION":
      case "SET_DURATION_EXACT":
        return { type: "set_duration", stopId: op.stopId, minutes: Math.max(5, op.minutes) };
      case "SET_DEPART":
        return { type: "set_departure", minutes: op.minutes };
      default:
        return { type: "adjust_itinerary", operation: op };
    }
  });
}

/** The planner states what it will do ("Add X as stop 3."); Greg reports what it did. */
function pastTense(s: string): string {
  const map: [RegExp, string][] = [[/^Add /, "Added "], [/^Remove /, "Removed "], [/^Move /, "Moved "], [/^Replace /, "Replaced "], [/^Swap /, "Swapped "], [/^Reorder /, "Reordered "], [/^Extend /, "Extended "], [/^Shorten /, "Shortened "]];
  for (const [re, w] of map) if (re.test(s)) return s.replace(re, w);
  return s;
}

const touches = (a: GregAction): string | undefined => ("stopId" in a ? a.stopId : undefined);

// ————————————————————————————————————————————— the turn

export async function interpret(req: GregRequest): Promise<GregTurn> {
  const out = await interpretInner(req);
  return GregTurnSchema.parse(out);
}

async function interpretInner(req: GregRequest): Promise<GregTurn> {
  let text = req.utterance.trim();
  let t = normalize(text).replace(/[.!?]+$/, "").replace(/^(hey,? )?greg,?\s*/, "");
  const trip = req.trip;
  const ctx = req.context;
  const hasTrip = trip.stops.length > 0;

  // —— Undo
  if (/^(undo|undo that|go back|revert( that)?|put it back|change it back|never ?mind)$/.test(t)) {
    return turn({ say: "Undone — your previous itinerary is back.", actions: [{ type: "undo" }] });
  }

  // —— An answer to Greg's own question
  const p = req.pending;
  if (p) {
    const choose = CHOOSE.test(t);
    const brief = t.split(/\s+/).length <= 6 && !EDIT_VERB.test(t);
    if (p.kind === "replace" && (choose || brief)) {
      const stop = trip.stops.findIndex((s) => s.id === p.stopId);
      if (stop >= 0) return replaceTurn({ stop: trip.stops[stop], place: getPlace(trip.stops[stop].placeId), index: stop }, choose ? {} : prefsOf(t), trip, ctx, req, { mayAsk: false });
    }
    if (p.kind === "which" && (brief || choose)) {
      const hits = trip.stops.map((stop, index) => ({ stop, place: getPlace(stop.placeId), index })).filter((r) => p.stopIds.includes(r.stop.id));
      const named = findNamedPlaces(t, hits.map((h) => h.place))[0];
      const pick = choose ? hits[0] : (hits.find((h) => h.place.id === named?.id) ?? hits.find((h) => normalize(short(h.place)) === t));
      if (pick) {
        text = p.request.replace("{stop}", pick.place.name);
        t = normalize(text);
      }
    }
    if (p.kind === "plan" && (brief || choose || !hasTrip)) {
      return planTurn(choose ? GENERATE_SUGGESTIONS[0] : `${text}`, ctx, hasTrip);
    }
  }

  // —— A new itinerary
  const newTrip = /\b(new trip|plan (a |another )?(new )?(trip|day)|start over|from scratch|plan something)\b/.test(t);
  if (!hasTrip || newTrip) {
    const rest = t.replace(/\b(plan|a|another|new|trip|day|for|tomorrow|today|me|us|please|start over|from scratch|something)\b/g, " ").trim();
    if (newTrip && rest.length < 3) return planQuestion(text, ctx);
    const planned = await planTurn(text, ctx, hasTrip);
    if (!planned.failed) return planned;
    // Nothing to plan around: say why, and offer a few things to do (one tap each).
    return { ...planQuestion(text, ctx), say: planned.say, failed: true };
  }

  // —— A whole new sequence of activities ("take my dog to the beach, then brunch, and go home") is a new plan, not an edit.
  if (activitySlots(t).length >= 2 && !/\b(add|replace|swap|switch|remove|skip|drop|move|instead|also|after (the|my)|before (the|my))\b/.test(t)) return planTurn(text, ctx, hasTrip);

  // —— "That's too far" / "somewhere closer": the stop being discussed, or the one that adds the most driving
  if (CLOSER.test(t) && !/\b(add|move|before|after)\b/.test(t)) {
    const r = resolveTarget(t.replace(CLOSER, " "), trip, req);
    if (r.ambiguous) return whichQuestion(`find somewhere closer instead of {stop}`, r.ambiguous, "swap for a closer one");
    let ref = r.ref;
    if (!ref) {
      const focus = trip.stops.findIndex((s) => s.id === req.focusStopId);
      if (focus >= 0 && /\b(that|it|there|this)\b/.test(t)) ref = { stop: trip.stops[focus], place: getPlace(trip.stops[focus].placeId), index: focus };
    }
    if (!ref) {
      // No stop named: try the stops still ahead, the one that adds the most driving first (measured road times).
      const order = trip.stops
        .map((stop, index) => ({ stop, place: getPlace(stop.placeId), index }))
        .filter((r) => !isDone(req, r.stop.id) && !r.stop.constraint?.locked)
        .map((r) => ({ r, d: detour(r.place.id, neighbours(trip, r.index).prev, neighbours(trip, r.index).next) }))
        .sort((a, b) => b.d - a.d);
      for (const { r } of order) {
        const out = replaceTurn(r, { ...prefsOf(t), closer: true, kind: undefined }, trip, ctx, req, { mayAsk: false });
        if (!out.failed) return out;
      }
      return cannot("Your stops are already the closest ones that fit what you asked for, so I kept the plan.");
    }
    const out = replaceTurn(ref, { ...prefsOf(t), closer: true, kind: undefined }, trip, ctx, req, { mayAsk: false });
    if (out.failed) return cannot(`${short(ref.place)} is already the closest ${nounFor(ref)} that fits, so I kept it.`, out.details);
    return out;
  }

  // —— A preference on its own ("Dog-friendly", "somewhere with views"): about the stop being discussed
  const lone = prefsOf(t);
  if (anyPref(lone) && t.split(/\s+/).length <= 3 && !EDIT_VERB.test(t)) {
    const i = trip.stops.findIndex((s) => s.id === req.focusStopId);
    if (i >= 0) return replaceTurn({ stop: trip.stops[i], place: getPlace(trip.stops[i].placeId), index: i }, lone, trip, ctx, req, { mayAsk: false });
    const all = trip.stops.map((stop, index) => ({ stop, place: getPlace(stop.placeId), index })).filter((x) => !isDone(req, x.stop.id));
    if (all.length === 1) return replaceTurn(all[0], lone, trip, ctx, req, { mayAsk: false });
    return whichQuestion(`replace {stop} with something ${t}`, all, `make ${t}`);
  }

  // —— Replace / "somewhere dog-friendly instead" / "a different brunch place"
  const rep =
    /\b(?:replace|swap|switch|change)\s+(.+?)(?:\s+(?:with|for|to|into)\s+(.+))?$/.exec(t) ??
    /\b(?:find|try|get|pick|suggest|want|show me)\s+(?:me |us )?(?:a |an )?(?:different|another|other|new)\s+(.+?)$/.exec(t) ??
    /\b(?:take (?:me|us) |go )?(?:somewhere|someplace|something)\s+(.+?)\s+instead(?: of (.+))?$/.exec(t);
  if (rep) {
    const instead = /\binstead\b/.test(t);
    const different = /\b(different|another|other|new)\b/.test(t) && !/\b(replace|swap|switch|change)\b/.test(t);
    const targetPhrase = instead ? (rep[2] ?? "") : rep[1];
    const withPhrase = instead ? rep[1] : different ? rep[1] : (rep[2] ?? "");
    const named = withPhrase ? findNamedPlaces(withPhrase).filter((n) => findPlace(n.id)) : [];
    if (!named.length) {
      const r = targetPhrase ? resolveTarget(targetPhrase, trip, req) : {};
      if (r.ambiguous) return whichQuestion(`replace {stop}${withPhrase ? ` with ${withPhrase}` : ""}`, r.ambiguous, "replace");
      let ref = r.ref;
      if (!ref && (instead || !targetPhrase)) {
        const i = trip.stops.findIndex((s) => s.id === (req.focusStopId ?? req.nextStopId));
        if (i >= 0) ref = { stop: trip.stops[i], place: getPlace(trip.stops[i].placeId), index: i };
      }
      if (!ref && trip.stops.length > 1) {
        const all = trip.stops.map((stop, index) => ({ stop, place: getPlace(stop.placeId), index })).filter((x) => !isDone(req, x.stop.id));
        return whichQuestion(`replace {stop} with ${withPhrase || "something else"}`, all, "replace");
      }
      ref ??= { stop: trip.stops[0], place: getPlace(trip.stops[0].placeId), index: 0 };
      const prefs = prefsOf(withPhrase);
      // "with a ski resort": a kind of place the catalogue doesn't have — say so, don't ask.
      if (withPhrase && !different && !instead && !anyPref(prefs) && !prefs.kind && !/\b(something|somewhere|another|other|else|different|new one)\b/.test(withPhrase))
        return cannot(`I couldn't find “${withPhrase.replace(/^(a|an|the) /, "")}” in San Diego's demo catalogue, so I kept ${short(ref.place)}.`);
      // "a different brunch place": the same kind of stop, no preference question.
      if (different) prefs.kind = undefined;
      return replaceTurn(ref, prefs, trip, ctx, req, { mayAsk: !different && !instead });
    }
    // A specific place by name: the planner validates and places it.
  }

  // —— "Skip the next stop" (driving-aware); other removals go to the planner below
  if (/\b(skip|remove|drop|delete|cut|take out|get rid of|no more)\b/.test(t) && !/\b(driving|drive|time)\b/.test(t)) {
    const r = resolveTarget(t, trip, req);
    if (r.ambiguous) return whichQuestion(`remove {stop}`, r.ambiguous, "remove");
    if (r.ref) {
      if (isDone(req, r.ref.stop.id)) return cannot(`You've already been to ${short(r.ref.place)}.`);
      if (r.ref.stop.constraint?.locked) return cannot(`${short(r.ref.place)} is a fixed stop (${r.ref.stop.constraint.label ?? "required"}), so I left it.`);
      return turn({ say: `Removed ${short(r.ref.place)}.`, actions: [{ type: "remove_destination", stopId: r.ref.stop.id }] });
    }
  }

  // —— "Let's go home after brunch"
  const home = /\b(?:go|head|drive|come|back|return)\s+(?:back\s+)?home\s+(?:right\s+)?after\s+(.+)$/.exec(t) ?? /\bafter\s+(.+?),?\s+(?:let'?s\s+)?(?:go|head)\s+home\b/.exec(t);
  if (home && trip.originId) {
    const r = resolveTarget(home[1], trip, req);
    if (r.ambiguous) return whichQuestion(`go home after {stop}`, r.ambiguous, "end the trip after");
    if (!r.ref) return cannot("I couldn't tell which stop you mean. Name it, like “after brunch”.");
    const later = trip.stops.slice(r.ref.index + 1).filter((s) => !s.constraint?.locked && !isDone(req, s.id));
    if (!later.length) return turn({ say: `Home is already next after ${short(r.ref.place)}.` });
    return turn({
      say: `Heading home after ${short(r.ref.place)} — removed ${later.map((s) => short(getPlace(s.placeId))).join(" and ")}.`,
      actions: later.map((s) => ({ type: "remove_destination", stopId: s.id })),
      focusStopId: r.ref.stop.id,
    });
  }

  // —— "I only have two hours left"
  const budget = parseBudget(t);
  if (budget !== undefined && /\b(only|left|have|got)\b/.test(t)) return budgetTurn(budget, trip, req);

  // —— Departure time: "leave at 9", "let's head out at 10:30 am"
  const dep = /\b(?:leave|depart|head out|set off|start)\b(?:\s+\w+){0,3}?\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\b/.exec(t);
  if (dep && !isNaN(Number(dep[1]))) {
    let h = Number(dep[1]) % 12;
    if (/p/.test(dep[3] ?? "") || (!dep[3] && h < 7)) h += 12;
    const m = h * 60 + Number(dep[2] ?? 0);
    if (req.doneStopIds?.length) return cannot("You've already set off — the departure time can't change now.");
    const label = `${((h + 11) % 12) + 1}:${String(dep[2] ?? "00").padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
    return turn({ say: `Leaving at ${label}. Arrival times are updated.`, actions: [{ type: "set_departure", minutes: m }] });
  }

  // —— Everything else: the planner's reviser (add, move, durations, questions, memory…)
  const rev = TripRevisionSchema.parse(await getPlanner().reviseTrip(text, trip, ctx));
  switch (rev.kind) {
    case "operations": {
      const actions = actionsFor(rev.operations, trip, rev.context ?? ctx);
      const blocked = actions.map(touches).find((id) => id && isDone(req, id));
      if (blocked) return cannot(`You've already been to ${short(getPlace(trip.stops.find((s) => s.id === blocked)!.placeId))}.`);
      if (rev.context) actions.unshift({ type: "update_preferences", context: rev.context });
      const focus = actions.map(touches).find(Boolean);
      return turn({ say: pastTense(rev.summary), details: rev.details.slice(0, 3), actions, places: rev.places, focusStopId: focus });
    }
    case "context":
      return turn({ say: rev.summary.replace(/^Noted for this trip\.?/, "Got it — I'll keep that in mind for this trip."), details: rev.details.filter((d) => /^Remembering/.test(d)).slice(0, 3), actions: [{ type: "update_preferences", context: rev.context }] });
    case "answer":
      return turn({ say: rev.message, details: rev.details.slice(0, 3) });
    case "new-trip":
    case "scenic":
      return planTurn(text, ctx, hasTrip);
    case "unsupported":
      if (looksLikePlan(t)) {
        const planned = await planTurn(text, ctx, hasTrip);
        if (!planned.failed) return planned;
      }
      return cannot(rev.message);
  }
}
