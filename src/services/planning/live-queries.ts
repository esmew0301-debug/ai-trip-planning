/**
 * Turns a free-text trip request into Google Text Search queries (deterministic, no language model).
 *
 * The request is split into phrases ("the coast", "Italian food", "watch the sunset", "Balboa Park",
 * "a used bookstore"), filler and constraints are removed, and each remaining phrase becomes one
 * search. Anything the user names is searched as written, so results are not limited to a list.
 */
import type { Interest } from "@/types/planning";
import { INTEREST_WORDS } from "./vocabulary";

export type SearchIntent = {
  /** What is sent to Text Search. */
  query: string;
  /** The user's phrase, for explanations ("for “vegetarian dinner”"). */
  phrase: string;
  interest?: Interest;
  /** The user asked to see the sunset here: keep it last. */
  sunset: boolean;
  /** Looks like a specific place name rather than a kind of place. */
  named: boolean;
};

const SPLIT = /\s*(?:[,;:.!?\n]+|\band then\b|\bthen\b|\band\b|&|\bplus\b|\bfollowed by\b|\bafter that\b|\bfinally\b|→|->)\s*/i;

const LEADING = [
  /^(?:i|we)(?:'d| would)? (?:really )?(?:like|want|love|wanna|need|hope|plan)(?: to)?\b/,
  /^(?:i'm|we're|im) (?:looking|hoping|planning)(?: for| to)?\b/,
  /^(?:let's|lets|can we|could we|can you|could you|please|maybe|also|ideally|first|lastly|end with|start with|end the day|start the day|finish)\b/,
  /^(?:go|going|head|drive|visit|visiting|see|seeing|check out|stop|stopping|eat|eating|grab|get|have|try|watch|watching|catch|enjoy|explore|exploring|do|walk(?: around)?|spend(?: some)? time|hang out|relax|find|take|look at|shop|shopping for)(?: (?:at|by|to|in|on|for|around|some|a bit))?\b/,
  /^(?:a|an|the|some|any|good|nice|great|cool|quick|local|famous|best|popular|little|cute|cozy|really|nearby|another)\b/,
  /^(?:at|in|on|to|by|for|with)\b/,
  /^(?:the )?(?:sunset|sundown|golden hour) (?:at|from|over|on)\b/,
];
const TRAILING = [
  /\b(?:in|around|near|at) san diego$/,
  /\b(?:this|tomorrow|today'?s?) (?:morning|afternoon|evening|night)$/,
  /\b(?:in the|this) (?:morning|afternoon|evening)$/,
  /\b(?:today|tonight|tomorrow|please|too|as well|if possible|nearby|somewhere)$/,
  /\b(?:at|in|on|for|with|to|by|of)$/,
];

/** Pure constraint phrases: time, driving, budget, pace. */
const CONSTRAINT = /\b(\d+(\.\d+)?\s*(hours?|hrs?|h|minutes?|mins?)|(an?|one|two|three|four|five|six|half|full|whole) (hour|hours|day)|driving|drive|drives|traffic|budget|cheap trip|time|leave|leaving|return|back (home|by)|not too (far|much)|close together|avoid)\b/;
const NOT_A_PLACE = /^(i|we|it|this|that|there|here|time|fun|something|anything|everything|stuff|things?|trip|day|plan|stops?|places?|spots?|hours?|minutes?)$/;

/** Bare category phrases → a better search. Everything else is searched as the user wrote it. */
const TEMPLATES: { test: RegExp; query: string; interest: Interest }[] = [
  { test: /^(?:the )?(?:sunset|sunsets|golden hour|dusk|sundown)(?: view| views| spot)?$/, query: "sunset viewpoint", interest: "sunset" },
  { test: /^(?:the )?(?:coast|coastline|coastal views?|ocean|sea|seaside|shore|waterfront|water)$/, query: "coastal viewpoint", interest: "beach" },
  { test: /^(?:beach|beaches)$/, query: "beach", interest: "beach" },
  { test: /^(?:italian|italian food|pasta|italian dinner|italian lunch)$/, query: "Italian restaurant", interest: "italian" },
  { test: /^(?:food|lunch|dinner|brunch|a meal|meal|something to eat|eat)$/, query: "restaurant", interest: "food" },
  { test: /^(?:coffee|cafe|café|a coffee|latte|espresso)$/, query: "coffee shop", interest: "coffee" },
  { test: /^(?:views?|scenic views?|scenery|a view|viewpoint|lookout)$/, query: "scenic viewpoint", interest: "scenic" },
  { test: /^(?:museums?|history|culture|art)$/, query: "museum", interest: "museum" },
  { test: /^(?:shopping|shops|a mall|mall|boutiques|souvenirs?)$/, query: "shopping center", interest: "shopping" },
  { test: /^(?:parks?|gardens?|a park|nature|a walk|hike|hiking)$/, query: "park", interest: "park" },
];

function clean(seg: string): string {
  let s = seg.toLowerCase().replace(/[“”"']/g, (c) => (c === "'" ? "'" : "")).replace(/\s+/g, " ").trim();
  for (let i = 0; i < 8; i++) {
    const before = s;
    for (const re of LEADING) s = s.replace(re, "").trim();
    for (const re of TRAILING) s = s.replace(re, "").trim();
    if (s === before) break;
  }
  return s.replace(/^[^a-z0-9]+|[^a-z0-9)]+$/g, "");
}

function interestIn(text: string): Interest | undefined {
  const order: Interest[] = ["italian", "coffee", "sunset", "beach", "shopping", "museum", "park", "scenic", "food"];
  return order.find((i) => INTEREST_WORDS[i].some((w) => new RegExp(`(^|[^a-z])${w}($|[^a-z])`).test(text)));
}

const SUNSET_WISH = /\b(sunset|sunsets|sundown|golden hour)\b/;

export function extractSearchIntents(raw: string, max = 6): SearchIntent[] {
  const out: SearchIntent[] = [];
  const seen = new Set<string>();
  // Keep the original capitalisation to spot names ("Balboa Park", "Sunset Cliffs Natural Park").
  for (const segRaw of raw.split(SPLIT)) {
    const lower = segRaw.toLowerCase();
    if (!lower.trim()) continue;
    const phrase = clean(segRaw);
    if (!phrase || phrase.length < 3 || NOT_A_PLACE.test(phrase)) continue;
    if (CONSTRAINT.test(phrase) && !interestIn(phrase)) continue;
    const tpl = TEMPLATES.find((t) => t.test.test(phrase));
    const words = segRaw.trim().split(/\s+/);
    const capitalised = words.filter((w) => /^[A-Z][a-z]/.test(w)).length;
    const named = !tpl && (capitalised >= 2 || /\b(park|beach|cove|cliffs|pier|museum|zoo|market|village|island|point|gardens?|plaza|square|center|centre|mall|bay|harbor|harbour|bridge|trail|reserve|monument|cathedral|mission|lighthouse)\b/.test(phrase) && phrase.split(" ").length >= 2);
    // A sunset wish outside the place's own name ("watch the sunset at Sunset Cliffs" — yes; "Sunset Cliffs" — no).
    const sunset = tpl?.interest === "sunset" || SUNSET_WISH.test(tpl ? lower : lower.replace(phrase, " "));
    const query = tpl?.query ?? phrase;
    const key = query.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      query: /san diego|la jolla|coronado|del mar|encinitas|carlsbad|oceanside|chula vista/.test(key) ? query : `${query}, San Diego`,
      phrase,
      interest: tpl?.interest ?? interestIn(phrase),
      sunset: Boolean(sunset),
      named,
    });
    if (out.length >= max) break;
  }
  // "…and watch the sunset" right after a named coastal place: the sunset happens there, not at a new stop.
  return mergeSunsetIntoPlace(out);
}

function mergeSunsetIntoPlace(list: SearchIntent[]): SearchIntent[] {
  const generic = list.findIndex((x) => x.query.startsWith("sunset viewpoint"));
  const coastal = list.findIndex((x) => x.named && /\b(cliffs|beach|cove|point|pier|bay)\b/.test(x.phrase));
  if (generic >= 0 && coastal >= 0 && /sunset/.test(list[coastal].phrase)) {
    list[coastal] = { ...list[coastal], sunset: true };
    return list.filter((_, i) => i !== generic);
  }
  return list;
}

/** A search for "another place like this one" (alternatives, replacements). */
export function categoryQuery(category: string, typeLabel?: string): string {
  if (typeLabel) return typeLabel;
  switch (category) {
    case "italian":
      return "Italian restaurant";
    case "restaurant":
      return "restaurant";
    case "coffee":
      return "coffee shop";
    case "beach":
      return "beach";
    case "sunset":
    case "scenic":
      return "scenic viewpoint";
    case "shopping":
      return "shopping center";
    case "museum":
      return "museum";
    default:
      return "park";
  }
}
