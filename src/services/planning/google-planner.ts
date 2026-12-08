import "server-only";
import { findPlace, getPlace, isLivePlaceId } from "@/data/san-diego-places";
import { makeStop } from "@/features/trip-editing/operations";
import { haversineMeters } from "@/lib/geometry";
import { formatClock } from "@/lib/time";
import { addRequestPlaces } from "@/services/google/place-context";
import { textSearch, toPlace, type GPlace } from "@/services/google/places";
import type { Coordinate, Place } from "@/types/place";
import type { PlaceCandidate, TripOperation, TripPreferences, TripProposal, TripRevision } from "@/types/planning";
import type { Trip } from "@/types/trip";
import { bestInsertPosition, bestOrder, normalize, parsePreferences, resolveStopRef, reviseTrip as ruleRevise } from "./demo-planner";
import { categoryQuery, extractSearchIntents, type SearchIntent } from "./live-queries";
import type { TripPlanner } from "./planner";

/**
 * Live planner: the same deterministic rules as Demo Mode (no language model), but every place
 * comes from Google Places (Text Search) and is identified by its real Place ID. Nothing is limited
 * to a list: each phrase in the request is searched as written, inside San Diego County.
 */

export class PlanningUnsupported extends Error {
  constructor(message: string, public readonly suggestions: string[]) {
    super(message);
  }
}

const LIVE_SUGGESTIONS = [
  "Sunset Cliffs Natural Park, La Jolla Cove and Balboa Park",
  "Coffee in Little Italy, the USS Midway Museum, then tacos",
  "A beach, a vegetarian dinner and somewhere to watch the sunset",
];
const LIVE_REVISION_SUGGESTIONS = ["Move the second stop to the end", "Replace the restaurant with a seafood restaurant", "Add a coffee shop before the first stop", "Remove the last stop", "Reduce driving time"];

const km = (a: Coordinate, b: Coordinate) => haversineMeters(a, b) / 1000;

function centroid(ps: Place[]): Coordinate | undefined {
  if (!ps.length) return undefined;
  return { lng: ps.reduce((a, p) => a + p.coordinate.lng, 0) / ps.length, lat: ps.reduce((a, p) => a + p.coordinate.lat, 0) / ps.length };
}

/** San Diego "now" as yyyy-mm-dd and minutes after midnight, rounded up to 15 minutes. */
function sanDiegoNow(): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  const m = parseInt(parts.hour, 10) * 60 + parseInt(parts.minute, 10);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Math.min(1425, Math.ceil(m / 15) * 15) };
}

async function search(query: string, near?: Coordinate, max = 5): Promise<Place[]> {
  const found: GPlace[] = await textSearch(query, { maxResults: max, near: near ? { lat: near.lat, lng: near.lng } : undefined });
  const places = found.filter((g) => g.location && g.businessStatus !== "CLOSED_PERMANENTLY" && g.businessStatus !== "CLOSED_TEMPORARILY").map((g) => toPlace(g));
  addRequestPlaces(places);
  return places;
}

export class GooglePlacesTripPlanner implements TripPlanner {
  readonly id = "google";
  readonly label = "Google Places + rule-based planner";

  async parsePreferences(input: string): Promise<TripPreferences> {
    // Time, stop count and "less driving" come from the rule parser; places come from the searches.
    const p = parsePreferences(input);
    return { ...p, namedPlaceIds: [] };
  }

  async generateTrip(prefs: TripPreferences): Promise<TripProposal> {
    const intents = extractSearchIntents(prefs.raw);
    if (!intents.length)
      throw new PlanningUnsupported("I couldn't find a place or activity to search for. Name places or things to do, e.g. “Balboa Park, tacos and a sunset spot”.", LIVE_SUGGESTIONS);
    const steps: string[] = [];
    const time = prefs.recognized.filter((r) => /hour|minute|stops|less driving/.test(r));
    steps.push(`Searching Google Places for: ${intents.map((i) => `“${i.phrase}”`).join(", ")}${time.length ? ` · ${time.join(" · ")}` : ""}`);

    // Named places first (they anchor the trip), then kinds of places, picked near the anchors.
    const results = await Promise.all(intents.map((i) => search(i.query).then((r) => ({ intent: i, places: r }))));
    const chosen: { intent: SearchIntent; place: Place; near: boolean }[] = [];
    const missed: string[] = [];
    for (const pass of [true, false]) {
      for (const r of results.filter((x) => x.intent.named === pass)) {
        const free = r.places.filter((p) => !chosen.some((c) => c.place.id === p.id));
        if (!free.length) {
          missed.push(r.intent.phrase);
          continue;
        }
        const anchor = centroid(chosen.map((c) => c.place));
        // A named place: Google's top match. A kind of place: the closest of Google's top 3 to the other stops.
        const pick = pass || !anchor ? free[0] : free.slice(0, 3).sort((a, b) => km(a.coordinate, anchor) - km(b.coordinate, anchor))[0];
        chosen.push({ intent: r.intent, place: pick, near: !pass && !!anchor });
      }
    }
    if (!chosen.length) throw new PlanningUnsupported(`Google Places found nothing in San Diego for ${intents.map((i) => `“${i.phrase}”`).join(", ")}.`, LIVE_SUGGESTIONS);
    for (const c of chosen) steps.push(`“${c.intent.phrase}” → ${c.place.name}${c.intent.named ? "" : c.near ? " (top Google result nearest your other stops)" : " (top Google result)"}`);
    if (missed.length) steps.push(`No San Diego result for ${missed.map((m) => `“${m}”`).join(", ")}`);

    // Respect an explicit stop count.
    let picked = chosen;
    if (prefs.stopCount && picked.length > prefs.stopCount) {
      steps.push(`Kept the first ${prefs.stopCount} stops you asked for`);
      picked = picked.slice(0, prefs.stopCount);
    }

    // Order: the order you mentioned them, a sunset stop last; with "less driving", the shortest straight-line order.
    const byMention = intents.map((i) => picked.find((c) => c.intent === i)).filter(Boolean) as typeof picked;
    const sunset = byMention.find((c) => c.intent.sunset);
    let ids = byMention.map((c) => c.place.id);
    if (prefs.minimizeDriving && ids.length > 2) {
      ids = bestOrder(ids, { originId: null, lastId: sunset?.place.id });
      steps.push(`Ordered to reduce driving${sunset ? `, ending at ${sunset.place.name} for the sunset` : ""} (estimate; drive times come from Google Routes)`);
    } else {
      if (sunset) ids = [...ids.filter((id) => id !== sunset.place.id), sunset.place.id];
      steps.push(sunset ? `Kept your order, with ${sunset.place.name} last for the sunset` : "Kept the order you mentioned");
    }

    const now = sanDiegoNow();
    steps.push(`Starts at the first stop (no home address is assumed) · leave ${formatClock(now.minutes)} today`);
    const reasons = new Map(byMention.map((c) => [c.place.id, c.intent.named ? "You asked for this place." : `Google Places result for “${c.intent.phrase}”.`]));
    const stops = ids.map((id) => {
      const c = byMention.find((x) => x.place.id === id)!;
      return makeStop(id, reasons.get(id), c.intent.named ? "user" : "preference");
    });
    const trip: Trip = {
      id: `trip_${Date.now().toString(36)}`,
      title: "Trip Plan",
      date: now.date,
      departMinutes: now.minutes,
      originId: null,
      stops,
      status: "draft",
      revision: 1,
    };
    return { trip, preferences: { ...prefs, recognized: [...prefs.recognized, ...picked.map((c) => c.place.name)] }, steps, places: picked.map((c) => c.place) };
  }

  async reviseTrip(instruction: string, trip: Trip): Promise<TripRevision> {
    const t = normalize(instruction).replace(/[.!?]+$/, "");
    const rule = ruleRevise(instruction, trip);
    const bringsCatalogPlace =
      rule.kind === "operations" && rule.operations.some((op) => (op.type === "ADD_STOP" && !isLivePlaceId(op.placeId)) || (op.type === "REPLACE_STOP" && !isLivePlaceId(op.newPlaceId)));
    const wantsNewPlace = /\b(add|include|stop at|insert|squeeze in|replace|swap|switch|instead)\b/.test(t);
    if (!bringsCatalogPlace && !(rule.kind === "unsupported" && wantsNewPlace)) {
      return rule.kind === "unsupported" ? { ...rule, suggestions: LIVE_REVISION_SUGGESTIONS } : rule;
    }

    // —— replace a stop with a place found on Google ——
    const rep =
      /\b(?:replace|swap|switch|change)\s+(.+?)(?:\s+(?:with|to|for|into)\s+(.+))?$/.exec(t) ??
      /\b(?:find|use|try)\s+(?:a |an )?(?:different|another|other)\s+(.+?)\s+instead(?: of (.+))?$/.exec(t);
    if (rep && /\b(replace|swap|switch|change|instead)\b/.test(t)) {
      const instead = /instead/.test(t);
      const targetPhrase = instead ? rep[2] ?? rep[1] : rep[1];
      const withPhrase = (instead ? rep[1] : rep[2])?.replace(/^(?:a|an|another|some|the)\s+/, "");
      const target = resolveStopRef(targetPhrase, trip);
      if (!target) return { kind: "unsupported", message: "I couldn't tell which stop to replace. Name it, or say “the restaurant”, “the second stop”…", suggestions: LIVE_REVISION_SUGGESTIONS };
      const query = withPhrase && !/^(?:another|other|different)?\s*(one|place|stop)?$/.test(withPhrase) ? withPhrase : categoryQuery(target.place.category, target.place.typeLabel);
      const cands = (await search(`${query}, San Diego`, target.place.coordinate, 6)).filter((p) => !trip.stops.some((s) => s.placeId === p.id));
      if (!cands.length) return { kind: "unsupported", message: `Google Places found no other “${query}” in San Diego.`, suggestions: LIVE_REVISION_SUGGESTIONS };
      const np = cands[0];
      const why = withPhrase ? `Google Places result for “${withPhrase}” near ${target.place.name}.` : `Similar place near ${target.place.name} (Google Places).`;
      return {
        kind: "operations",
        operations: [{ type: "REPLACE_STOP", stopId: target.stop.id, newPlaceId: np.id, reason: why }],
        summary: `Replace ${target.place.name} with ${np.name}.`,
        details: [`Stop ${target.index + 1}: ${target.place.name} → ${np.name}`, why, "Other stops stay the same."],
        places: [np],
      };
    }

    // —— add a place found on Google ——
    const add = /\b(?:add|include|also (?:visit|go to|stop at)|stop at|insert|squeeze in)\s+(?:another |a |an |one more |some |more )?(.+?)(?:\s+(before|after)\s+(.+?))?(?:\s+(?:at the end|at the start|first|last))?$/.exec(t);
    if (add) {
      const what = add[1];
      const anchor = centroid(trip.stops.map((s) => getPlace(s.placeId)));
      const found = (await search(`${what}, San Diego`, anchor, 6)).filter((p) => !trip.stops.some((s) => s.placeId === p.id));
      if (!found.length) return { kind: "unsupported", message: `Google Places found no “${what}” in San Diego that isn't already in your trip.`, suggestions: LIVE_REVISION_SUGGESTIONS };
      const place = found[0];
      let position = bestInsertPosition(trip, place.id);
      let where = "where it adds the least driving (estimate)";
      if (add[2] && add[3]) {
        const other = resolveStopRef(add[3], trip);
        if (other) {
          position = add[2] === "before" ? other.index : other.index + 1;
          where = `${add[2]} ${other.place.name}`;
        }
      } else if (/\b(at the end|last)\b/.test(t)) {
        position = trip.stops.length;
        where = "as the last stop";
      } else if (/\b(at the start|first)\b/.test(t)) {
        position = 0;
        where = "as the first stop";
      }
      const why = `Google Places result for “${what}”, near your other stops.`;
      const op: TripOperation = { type: "ADD_STOP", placeId: place.id, position, reason: why };
      return { kind: "operations", operations: [op], summary: `Add ${place.name} as stop ${position + 1}.`, details: [`Inserted ${where}.`, why], places: [place] };
    }
    return { kind: "unsupported", message: "I couldn't interpret this change. No changes were made.", suggestions: LIVE_REVISION_SUGGESTIONS };
  }

  async suggestAlternatives(stopId: string, trip: Trip): Promise<PlaceCandidate[]> {
    const stop = trip.stops.find((s) => s.id === stopId);
    const place = stop ? findPlace(stop.placeId) : undefined;
    if (!stop || !place) return [];
    const inTrip = new Set(trip.stops.map((s) => s.placeId));
    const found = (await search(`${categoryQuery(place.category, place.typeLabel)}, San Diego`, place.coordinate, 8)).filter((p) => !inTrip.has(p.id));
    return found.slice(0, 4).map((p, i) => {
      const d = km(place.coordinate, p.coordinate);
      return { placeId: p.id, rankScore: 10 - i, reason: `${d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1)} km`} from ${place.name} (straight line) · Google Places` };
    });
  }
}
