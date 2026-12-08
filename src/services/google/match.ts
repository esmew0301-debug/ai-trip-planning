import { haversineMeters } from "@/lib/geometry";
import type { Place } from "@/types/place";
import type { GPlace } from "./places";

/** Words that don't identify a business ("The Fish Market" → "fish", "market" are kept; "the" is not). */
const GENERIC = new Set(["the", "a", "an", "and", "of", "at", "in", "san", "diego", "la", "jolla", "co", "company", "inc", "llc", "&"]);

export const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’']/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !GENERIC.has(w));

const FOOD_CATEGORIES = new Set(["restaurant", "italian", "coffee"]);
const isFoodType = (t: string) => /(^|_)(restaurant|cafe|coffee_shop|bakery|bar|food|meal_takeaway|meal_delivery|diner|cafeteria|ice_cream_shop|deli)$/.test(t);

/**
 * Same kind of place? A park, beach or landmark never takes a restaurant's photos (and the other way
 * round), even when the names overlap ("Old Town San Diego" vs "Old Town Mexican Cafe").
 * Unknown Google types → judged on name and distance alone.
 */
function sameKind(category: string | undefined, g: GPlace): boolean {
  const types = [g.primaryType, ...(g.types ?? [])].filter(Boolean) as string[];
  if (!category || !types.length) return true;
  const food = FOOD_CATEGORIES.has(category);
  if (food) return types.some(isFoodType);
  if (category === "airport") return types.includes("airport") || types.includes("international_airport");
  // A sightseeing / shopping place: reject results whose MAIN type is a place to eat or drink.
  const main = g.primaryType ?? types[0];
  return !isFoodType(main);
}

/**
 * The one Google result that IS this catalogue place: within 150 m of its coordinate, the same kind
 * of place, and sharing at least two thirds of the distinctive words of its name (all of them when
 * the name has ≤ 2). Closest qualifying result wins. Returns undefined rather than guess.
 */
export function matchGooglePlace(place: Pick<Place, "name" | "shortName" | "coordinate"> & { category?: Place["category"] }, results: GPlace[]): { place: GPlace; distanceMeters: number } | undefined {
  const names = [place.name, place.shortName].filter(Boolean) as string[];
  let best: { place: GPlace; distanceMeters: number } | undefined;
  for (const g of results) {
    if (!g.location || !g.displayName?.text) continue;
    const d = haversineMeters(place.coordinate, { lat: g.location.latitude, lng: g.location.longitude });
    if (d > 150 || !sameKind(place.category, g)) continue;
    const got = new Set(words(g.displayName.text));
    const ok = names.some((n) => {
      const want = words(n);
      if (!want.length) return false;
      const hit = want.filter((w) => got.has(w)).length;
      return want.length <= 2 ? hit === want.length : hit / want.length >= 2 / 3;
    });
    if (ok && (!best || d < best.distanceMeters)) best = { place: g, distanceMeters: Math.round(d) };
  }
  return best;
}
