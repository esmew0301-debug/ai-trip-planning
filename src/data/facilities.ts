/**
 * Traveler suitability facts (pets, children, accessibility, walking effort).
 *
 * TRUTHFULNESS
 * - Catalogue places: walking effort is a PLANNING ESTIMATE from the kind of terrain ("estimated").
 *   Pet / high-chair / step-free facts exist only for a few places and are DEMO FIXTURES ("demo").
 *   Everything else is unknown and shown as "Not confirmed" — never turned into a "no".
 * - Live Google places: exactly what Google Places reports (allowsDogs, goodForChildren,
 *   menuForChildren, restroom, accessibilityOptions), labelled "From Google Maps".
 * - Policies change. The UI links the venue's site for confirmation.
 * - Service animals are not pets: under the ADA they may go where the public goes, so pet rules
 *   don't apply to them.
 */
import type { DataConfidence } from "@/types/constraints";
import type { FacilityKey, TravelerNeeds } from "@/types/experience";
import type { Place } from "@/types/place";

export type Fact = {
  key: FacilityKey;
  label: string;
  value?: string;
  ok?: boolean;
  confidence: DataConfidence;
  source: string;
  /** A few words naming the source for compact UI ("City of San Diego", "BringFido & local guides"). */
  sourceShort?: string;
  /** Link to the source, where there is one. */
  sourceUrl?: string;
};

type Entry = { value: string; ok: boolean; note?: string; confidence?: DataConfidence; source?: string; sourceShort?: string; sourceUrl?: string; checked?: string };
const DEMO = "Demo fixture — check with the venue";
const EST = "Planning estimate from the terrain";

/** walking: ok=false means "a lot of walking / steep" (relevant for limited mobility & strollers). */
const WALKING: Record<string, Entry> = {
  "torrey-pines": { value: "Trails with steep sections", ok: false },
  "san-diego-zoo": { value: "Large, hilly grounds", ok: false },
  cabrillo: { value: "Some slopes; tidepool trail is steep", ok: false },
  "la-jolla-cove": { value: "Sloped walkways, stairs to the water", ok: false },
  "sunset-cliffs": { value: "Uneven bluff-top paths", ok: false },
  "balboa-park": { value: "Large grounds — museums are spread out", ok: true },
  "uss-midway": { value: "Ship decks with some steep ladders", ok: true },
  "childrens-pool": { value: "Short, paved seawall walkway", ok: true },
  "seaport-village": { value: "Flat, paved waterfront paths", ok: true },
  "shelter-island": { value: "Flat, paved shoreline path", ok: true },
  "pacific-beach": { value: "Paved boardwalk", ok: true },
  "ocean-beach-pier": { value: "Flat pier deck", ok: true },
  "coronado-beach": { value: "Flat; paved path along the sand", ok: true },
  "la-jolla-shores": { value: "Flat beach and boardwalk", ok: true },
  "mount-soledad": { value: "Short paved paths at the top", ok: true },
  "old-town": { value: "Flat plaza, short distances", ok: true },
  "liberty-station": { value: "Flat, paved", ok: true },
  "fashion-valley": { value: "Flat, paved", ok: true },
  gaslamp: { value: "Flat sidewalks", ok: true },
};

/**
 * Dog policies. Researched entries carry their source and confidence:
 *   verified — an official source (City of San Diego). Checked 2026-12-08.
 *   reported — third-party listings / reviews only (not confirmed by the venue).
 * The rest are demo fixtures. Absence = not confirmed. Policies change: the UI says so.
 */
const SD_DOGS = "https://www.sandiego.gov/park-and-recreation/parks/dogs/leashfree";
const SD_BEACH_RULES = "https://www.sandiego.gov/park-and-recreation/parks/rules/rulesanimals";
const CITY_BEACH: Entry = {
  value: "Not allowed 9 AM–6 PM (Apr–Oct) or 9 AM–4 PM (Nov–Mar); leashed outside those hours",
  ok: false,
  confidence: "verified",
  source: "City of San Diego beach rules (Municipal Code §63.20.12)",
  sourceShort: "City of San Diego",
  sourceUrl: SD_BEACH_RULES,
  checked: "2026-12-08",
};
const DOGS: Record<string, Entry> = {
  "ob-dog-beach": {
    value: "Off-leash at all hours",
    ok: true,
    confidence: "verified",
    source: "City of San Diego — approved leash-free locations (Dog Beach, open 24 hours)",
    sourceShort: "City of San Diego",
    sourceUrl: SD_DOGS,
    checked: "2026-12-08",
  },
  "ocean-beach-pier": CITY_BEACH,
  "pacific-beach": CITY_BEACH,
  "la-jolla-shores": CITY_BEACH,
  "la-jolla-cove": CITY_BEACH,
  "ob-surf-lodge": {
    value: "Dogs welcome on the patio",
    ok: true,
    confidence: "reported",
    source: "Reported by San Diego Reader, Sandiego Lineup and BringFido — not confirmed by the restaurant",
    sourceShort: "listings & reviews",
    sourceUrl: "https://www.bringfido.com/restaurant/breakfast/city/san_diego_ca_us/",
    checked: "2026-12-08",
  },
  "breakfast-republic-ob": {
    value: "Dogs welcome on the back patio",
    ok: true,
    confidence: "reported",
    source: "Reported by Fodor's and BringFido reviews — not confirmed by the restaurant",
    sourceShort: "listings & reviews",
    sourceUrl: "https://www.fodors.com/world/north-america/usa/california/san-diego/restaurants/reviews/breakfast-republic-s921280",
    checked: "2026-12-08",
  },
  "coronado-beach": { value: "Only at Dog Beach, the north end — not on the main beach", ok: false, confidence: "reported", source: "Reported by dog-travel guides; check with the City of Coronado", sourceShort: "travel guides" },
  "point-loma-seafoods": { value: "Outdoor patio allowed", ok: true },
  "liberty-station": { value: "Outdoor areas, leashed", ok: true },
  "taco-stand": { value: "Outdoor seating", ok: true },
  "shelter-island": { value: "Leashed on the shoreline path", ok: true },
  "uss-midway": { value: "Not allowed on board (service animals excepted)", ok: false },
  "san-diego-zoo": { value: "Not allowed (service animals excepted)", ok: false },
};
const HIGH_CHAIRS: Record<string, Entry> = {
  "old-town-mexican-cafe": { value: "Available", ok: true },
  "point-loma-seafoods": { value: "Available", ok: true },
  "liberty-station": { value: "Food hall seating; high chairs at some stalls", ok: true },
};
const STEP_FREE: Record<string, Entry> = {
  "seaport-village": { value: "Step-free paths", ok: true },
  "uss-midway": { value: "Elevator to the flight deck", ok: true },
  "old-town": { value: "Step-free plaza", ok: true },
  "liberty-station": { value: "Step-free", ok: true },
  "point-loma-seafoods": { value: "Step-free entrance", ok: true },
};

const LABEL: Record<FacilityKey, string> = {
  dogs: "Dogs",
  stepFree: "Step-free",
  accessibleRestroom: "Accessible restroom",
  highChairs: "High chairs",
  changingTable: "Changing table",
  stroller: "Stroller",
  walking: "Walking",
  seating: "Seating",
};

function demoFact(key: FacilityKey, e: Entry | undefined, conf: DataConfidence = "demo", source = DEMO): Fact {
  if (!e) return { key, label: LABEL[key], confidence: "unknown", source: "No data source" };
  return {
    key,
    label: LABEL[key],
    value: e.value,
    ok: e.ok,
    confidence: e.confidence ?? conf,
    source: e.source ? `${e.source}${e.checked ? ` · checked ${e.checked}` : ""}` : source,
    ...(e.sourceShort ? { sourceShort: e.sourceShort } : {}),
    ...(e.sourceUrl ? { sourceUrl: e.sourceUrl } : {}),
  };
}

const yn = (key: FacilityKey, v: boolean | undefined, yes: string, no: string): Fact =>
  v === undefined
    ? { key, label: LABEL[key], confidence: "unknown", source: "Google Maps doesn't say" }
    : { key, label: LABEL[key], value: v ? yes : no, ok: v, confidence: "verified", source: "From Google Maps" };

/** One fact for one place (unknown when there is no source). */
export function fact(place: Place, key: FacilityKey): Fact {
  if (place.source === "google") {
    const g = place.googleFacilities ?? {};
    switch (key) {
      case "dogs":
        return yn(key, g.allowsDogs, "Allowed", "Not allowed");
      case "stepFree":
        return yn(key, g.wheelchairEntrance, "Accessible entrance", "No accessible entrance");
      case "accessibleRestroom":
        return yn(key, g.wheelchairRestroom, "Available", "Not available");
      case "seating":
        return yn(key, g.wheelchairSeating, "Accessible seating", "No accessible seating");
      case "highChairs":
        return yn(key, g.menuForChildren ?? g.goodForChildren, "Good for children", "Not marked good for children");
      default:
        return { key, label: LABEL[key], confidence: "unknown", source: "Google Maps doesn't say" };
    }
  }
  switch (key) {
    case "dogs":
      return demoFact(key, DOGS[place.id]);
    case "highChairs":
      return demoFact(key, HIGH_CHAIRS[place.id]);
    case "stepFree":
      return demoFact(key, STEP_FREE[place.id]);
    case "walking":
      return demoFact(key, WALKING[place.id], "estimated", EST);
    case "stroller": {
      const w = WALKING[place.id];
      return w ? { key, label: LABEL[key], value: w.ok ? "Paths look stroller-friendly" : "Steep or uneven in places", ok: w.ok, confidence: "estimated", source: EST } : demoFact(key, undefined);
    }
    default:
      return demoFact(key, undefined);
  }
}

/** Which facts matter for this group, most important first (≤3 shown up front). */
export function relevantKeys(needs: TravelerNeeds | undefined, place: Place): FacilityKey[] {
  if (!needs) return [];
  const food = place.category === "italian" || place.category === "restaurant" || place.category === "coffee";
  const keys: FacilityKey[] = [];
  if (needs.dog && !needs.serviceAnimal) keys.push("dogs");
  if (needs.wheelchair) keys.push("stepFree", "accessibleRestroom");
  if (needs.limitedWalking || needs.seniors) keys.push(food ? "stepFree" : "walking");
  if (needs.stroller || needs.toddler) keys.push(food ? "highChairs" : "stroller");
  if (needs.children && !needs.toddler && food) keys.push("highChairs");
  return [...new Set(keys)];
}

export function goodToKnow(place: Place, needs: TravelerNeeds | undefined): Fact[] {
  return relevantKeys(needs, place).map((k) => fact(place, k));
}

/**
 * Suitability for ranking: confirmed positives help, confirmed conflicts hurt a lot, unknown is
 * neutral-to-slightly-negative (never treated as a "no").
 */
export function suitability(place: Place, needs: TravelerNeeds | undefined): { score: number; conflicts: string[]; unconfirmed: string[] } {
  const out = { score: 0, conflicts: [] as string[], unconfirmed: [] as string[] };
  for (const f of goodToKnow(place, needs)) {
    // A dog can't simply be left behind: dog rules weigh most; unknown is not a "no", but it is a risk.
    // An official ("verified") yes counts more than a reported one, which counts more than demo data.
    if (f.confidence === "unknown") {
      out.score -= f.key === "dogs" ? 12 : 2;
      out.unconfirmed.push(f.label);
    } else if (f.ok) out.score += f.key === "dogs" ? (f.confidence === "verified" ? 22 : f.confidence === "reported" ? 18 : 15) : 5;
    else {
      out.score -= 30;
      out.conflicts.push(`${f.label}: ${f.value}`);
    }
  }
  return out;
}

export const SERVICE_ANIMAL_NOTE = "Service animals may go where the public goes (ADA) — pet rules don't apply to them.";
