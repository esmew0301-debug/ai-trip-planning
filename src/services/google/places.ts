import "server-only";
import type { Place, PlaceCategory, PlacePhoto } from "@/types/place";
import { GoogleApiError, classifyGoogleError, missingServerKey, networkBlocker } from "./errors";
import { googleBase, serverKey } from "./config";

/**
 * Places API (New), server side only. The browser calls our /api/places/* routes; this module adds
 * the server key and a field mask, so each call is billed at the cheapest SKU that has the fields.
 *
 * - Search (Text Search **Pro**): identity, address, location, type, photos (names + authors), Maps link.
 * - Details (Place Details **Enterprise + Atmosphere**): adds rating, hours, website, price, editorial summary.
 *   Only requested for places that become stops or whose card is opened.
 * - Photo media (Place Details Photos): one request per photo actually displayed.
 */

export const SEARCH_FIELDS = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.shortFormattedAddress",
  "places.location",
  "places.types",
  "places.primaryType",
  "places.primaryTypeDisplayName",
  "places.photos",
  "places.googleMapsUri",
  "places.businessStatus",
].join(",");

export const DETAILS_FIELDS = [
  "id",
  "displayName",
  "formattedAddress",
  "shortFormattedAddress",
  "location",
  "types",
  "primaryType",
  "primaryTypeDisplayName",
  "photos",
  "googleMapsUri",
  "businessStatus",
  "rating",
  "userRatingCount",
  "regularOpeningHours",
  "priceLevel",
  "websiteUri",
  "editorialSummary",
  // Traveler-suitability facts (Places API "Atmosphere" fields — billed at a higher SKU; see docs).
  "allowsDogs",
  "goodForChildren",
  "menuForChildren",
  "restroom",
  "accessibilityOptions",
].join(",");

/** San Diego County, roughly. Searches are restricted to it so results never come from another city. */
export const SAN_DIEGO_RECT = { low: { latitude: 32.53, longitude: -117.6 }, high: { latitude: 33.51, longitude: -116.08 } };

type LocalizedText = { text?: string; languageCode?: string };
type GPhoto = {
  name: string;
  widthPx?: number;
  heightPx?: number;
  authorAttributions?: { displayName?: string; uri?: string; photoUri?: string }[];
};
type GPoint = { day: number; hour?: number; minute?: number };
export type GPlace = {
  id: string;
  displayName?: LocalizedText;
  formattedAddress?: string;
  shortFormattedAddress?: string;
  location?: { latitude: number; longitude: number };
  types?: string[];
  primaryType?: string;
  primaryTypeDisplayName?: LocalizedText;
  photos?: GPhoto[];
  googleMapsUri?: string;
  businessStatus?: string;
  rating?: number;
  userRatingCount?: number;
  regularOpeningHours?: { periods?: { open: GPoint; close?: GPoint }[]; weekdayDescriptions?: string[] };
  priceLevel?: string;
  websiteUri?: string;
  editorialSummary?: LocalizedText;
  allowsDogs?: boolean;
  goodForChildren?: boolean;
  menuForChildren?: boolean;
  restroom?: boolean;
  accessibilityOptions?: { wheelchairAccessibleEntrance?: boolean; wheelchairAccessibleRestroom?: boolean; wheelchairAccessibleSeating?: boolean; wheelchairAccessibleParking?: boolean };
};

const PLACE_ID_RE = /^[A-Za-z0-9_-]{10,300}$/;
export const isGooglePlaceId = (id: string) => PLACE_ID_RE.test(id) && !/^[a-z0-9-]+$/.test(id);
export const PHOTO_NAME_RE = /^places\/[A-Za-z0-9_-]{10,300}\/photos\/[A-Za-z0-9_-]{10,1200}$/;

async function call<T>(url: string, init: RequestInit & { fieldMask?: string }, signal?: AbortSignal): Promise<T> {
  const key = serverKey();
  if (!key) throw new GoogleApiError(missingServerKey("places"));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort);
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        ...(init.fieldMask ? { "X-Goog-FieldMask": init.fieldMask } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new GoogleApiError(networkBlocker("places", e));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new GoogleApiError(classifyGoogleError("places", res.status, body));
  return body as T;
}

export type SearchOptions = {
  maxResults?: number;
  /** Prefer results near here (circle). Results are always restricted to San Diego County. */
  near?: { lat: number; lng: number; radiusMeters?: number };
  includedType?: string;
  fieldMask?: string;
  signal?: AbortSignal;
};

export async function textSearch(query: string, opts: SearchOptions = {}): Promise<GPlace[]> {
  const body: Record<string, unknown> = {
    textQuery: query,
    languageCode: "en",
    regionCode: "US",
    pageSize: Math.min(20, Math.max(1, opts.maxResults ?? 6)),
  };
  // locationRestriction keeps every result inside San Diego; a nearby bias is expressed through the
  // query itself being local, plus re-ranking by distance on our side (Google allows only one of bias/restriction).
  body.locationRestriction = { rectangle: SAN_DIEGO_RECT };
  if (opts.includedType) {
    body.includedType = opts.includedType;
    body.strictTypeFiltering = false;
  }
  const json = await call<{ places?: GPlace[] }>(
    `${googleBase("places")}/v1/places:searchText`,
    { method: "POST", body: JSON.stringify(body), fieldMask: opts.fieldMask ?? SEARCH_FIELDS },
    opts.signal,
  );
  let places = json.places ?? [];
  if (opts.near) {
    const n = opts.near;
    places = [...places].sort((a, b) => dist(a, n) - dist(b, n));
  }
  return places;
}

function dist(p: GPlace, n: { lat: number; lng: number }) {
  if (!p.location) return Infinity;
  const dx = (p.location.longitude - n.lng) * Math.cos((n.lat * Math.PI) / 180);
  const dy = p.location.latitude - n.lat;
  return dx * dx + dy * dy;
}

export async function placeDetails(id: string, signal?: AbortSignal): Promise<GPlace> {
  if (!PLACE_ID_RE.test(id)) throw new GoogleApiError({ api: "places", code: "bad_request", message: "Not a Google Place ID.", fix: "Search for the place first." });
  return call<GPlace>(`${googleBase("places")}/v1/places/${encodeURIComponent(id)}?languageCode=en&regionCode=US`, { method: "GET", fieldMask: DETAILS_FIELDS }, signal);
}

/** Resolve a photo resource name to a short-lived image URL (no key in it). */
export async function photoUri(name: string, maxWidthPx: number, signal?: AbortSignal): Promise<string> {
  if (!PHOTO_NAME_RE.test(name)) throw new GoogleApiError({ api: "places", code: "bad_request", message: "Invalid photo name.", fix: "Use a photo name returned by Places." });
  const w = Math.min(1600, Math.max(80, Math.round(maxWidthPx)));
  const json = await call<{ photoUri?: string }>(`${googleBase("places")}/v1/${name}/media?maxWidthPx=${w}&skipHttpRedirect=true`, { method: "GET" }, signal);
  if (!json.photoUri) throw new GoogleApiError({ api: "places", code: "unknown", message: "Google returned no photo URL.", fix: "Retry." });
  return json.photoUri;
}

// ———————————————————————————————————————— mapping to the app's Place

const RESTAURANT_TYPES = /(_restaurant|^restaurant$|^meal_takeaway$|^food_court$|^diner$|^bistro$|^steak_house$|^brunch|^fine_dining)/;

export function categoryOf(p: Pick<GPlace, "types" | "primaryType">): PlaceCategory {
  const types = [p.primaryType ?? "", ...(p.types ?? [])];
  const has = (re: RegExp) => types.some((t) => re.test(t));
  if (has(/^(airport|international_airport)$/)) return "airport";
  if (has(/^italian_restaurant$|^pizza_restaurant$/)) return "italian";
  if (has(/^beach$/)) return "beach";
  if (has(/^(cafe|coffee_shop|tea_house|bakery|cafeteria)$/)) return "coffee";
  if (has(RESTAURANT_TYPES) || has(/^(bar|pub|wine_bar)$/)) return "restaurant";
  if (has(/^(museum|art_gallery|historical_landmark|historical_place|cultural_landmark|monument|aquarium)$/)) return "museum";
  if (has(/^(shopping_mall|market|department_store|clothing_store|gift_shop|book_store|store)$|_store$/)) return "shopping";
  if (has(/^(park|national_park|state_park|garden|botanical_garden|hiking_area|zoo|dog_park|city_park|playground)$/)) return "park";
  if (has(/^(observation_deck|scenic_spot|tourist_attraction|natural_feature|marina|landmark|point_of_interest)$/)) return "scenic";
  return "scenic";
}

const VISIT_MINUTES: Record<PlaceCategory, number> = {
  home: 0,
  airport: 20,
  parking: 0,
  waypoint: 0,
  beach: 50,
  scenic: 40,
  sunset: 40,
  italian: 75,
  restaurant: 75,
  coffee: 30,
  shopping: 60,
  park: 60,
  museum: 90,
};

const PRICE: Record<string, string> = {
  PRICE_LEVEL_FREE: "Free",
  PRICE_LEVEL_INEXPENSIVE: "$",
  PRICE_LEVEL_MODERATE: "$$",
  PRICE_LEVEL_EXPENSIVE: "$$$",
  PRICE_LEVEL_VERY_EXPENSIVE: "$$$$",
};

/** Weekday (0 = Sunday, Google's convention) in San Diego today. */
function sdWeekday(now = new Date()): number {
  const name = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Los_Angeles" }).format(now);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
}

/** Today's hours from Google's periods, for scheduling; the label is Google's own text for today. */
export function hoursToday(h: GPlace["regularOpeningHours"], now = new Date()): Place["hours"] | undefined {
  if (!h) return undefined;
  const day = sdWeekday(now);
  const periods = h.periods ?? [];
  // weekdayDescriptions start on Monday.
  const line = h.weekdayDescriptions?.[(day + 6) % 7];
  const label = line ? `Today ${line.replace(/^[A-Za-z]+:\s*/, "")}` : "Hours unavailable";
  if (periods.length === 1 && !periods[0].close && periods[0].open.day === 0 && (periods[0].open.hour ?? 0) === 0) return { open24h: true, label };
  const today = periods.filter((p) => p.open.day === day);
  if (!today.length) return { label, open: 0, close: 0 };
  const open = Math.min(...today.map((p) => (p.open.hour ?? 0) * 60 + (p.open.minute ?? 0)));
  const close = Math.max(
    ...today.map((p) => {
      if (!p.close) return 1440;
      const m = (p.close.hour ?? 0) * 60 + (p.close.minute ?? 0);
      return p.close.day !== p.open.day ? 1440 + m : m;
    }),
  );
  return { open, close: Math.min(close, 1440), label };
}

export function photoSrc(name: string, w = 800) {
  return `/api/places/photo?name=${encodeURIComponent(name)}&w=${w}`;
}

export function toPlace(g: GPlace, opts: { details?: boolean } = {}): Place {
  const name = g.displayName?.text ?? "Unnamed place";
  const category = categoryOf(g);
  const photos: PlacePhoto[] = (g.photos ?? []).slice(0, 10).map((ph, i) => ({
    src: photoSrc(ph.name),
    alt: `Photo ${i + 1} of ${name} (from Google Maps)`,
    width: ph.widthPx,
    height: ph.heightPx,
    attributions: (ph.authorAttributions ?? []).filter((a) => a.displayName).map((a) => ({ displayName: a.displayName!, uri: a.uri })),
    source: "google",
  }));
  const place: Place = {
    id: g.id,
    name,
    coordinate: { lng: g.location?.longitude ?? NaN, lat: g.location?.latitude ?? NaN },
    address: g.shortFormattedAddress ?? g.formattedAddress,
    category,
    tags: [...(g.types ?? [])],
    typeLabel: g.primaryTypeDisplayName?.text,
    visitMinutes: VISIT_MINUTES[category],
    dataStatus: "google",
    source: "google",
    photos,
    googleMapsUri: g.googleMapsUri,
    businessStatus: g.businessStatus,
    orderable: false,
  };
  if (opts.details) {
    place.detailsLoaded = true;
    place.rating = g.rating;
    place.userRatingCount = g.userRatingCount;
    place.ratingSource = g.rating !== undefined ? "Google" : undefined;
    place.hours = hoursToday(g.regularOpeningHours);
    place.weekdayHours = g.regularOpeningHours?.weekdayDescriptions;
    place.priceLevel = g.priceLevel ? PRICE[g.priceLevel] : undefined;
    place.websiteUri = g.websiteUri;
    place.description = g.editorialSummary?.text;
    const a = g.accessibilityOptions ?? {};
    place.googleFacilities = {
      allowsDogs: g.allowsDogs,
      goodForChildren: g.goodForChildren,
      menuForChildren: g.menuForChildren,
      restroom: g.restroom,
      wheelchairEntrance: a.wheelchairAccessibleEntrance,
      wheelchairRestroom: a.wheelchairAccessibleRestroom,
      wheelchairSeating: a.wheelchairAccessibleSeating,
      wheelchairParking: a.wheelchairAccessibleParking,
    };
  }
  return place;
}
