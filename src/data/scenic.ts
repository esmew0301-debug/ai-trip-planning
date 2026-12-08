/**
 * Curated scenic corridors for Scenic Drive mode.
 *
 * A routing engine finds fast routes, not beautiful ones — so the scenic layer is this curated list:
 * corridors are ordered waypoints on PUBLIC ROADS (each coordinate is an OpenStreetMap road node,
 * checked with the OSRM driving `nearest` service: it snaps to the named road at 0 m). The router then
 * computes the real drivable geometry between them, which rules out beaches, paths and private roads.
 * Descriptions say what is there ("coastal road", "harbor views"), never "the best views".
 */
import type { ScenicCategory, ScenicHighlight } from "@/types/experience";
import type { Place } from "@/types/place";

type WP = { id: string; name: string; road: string; lng: number; lat: number };

/** Road waypoints (OSM road nodes, © OpenStreetMap contributors). */
export const WAYPOINTS: WP[] = [
  { id: "wp-coast-blvd", name: "Coast Boulevard, La Jolla", road: "Coast Boulevard", lng: -117.274504, lat: 32.848946 },
  { id: "wp-la-jolla-blvd", name: "La Jolla Boulevard", road: "La Jolla Boulevard", lng: -117.269254, lat: 32.813434 },
  { id: "wp-mission-blvd-pb", name: "Mission Boulevard, Pacific Beach", road: "Mission Boulevard", lng: -117.254345, lat: 32.792837 },
  { id: "wp-mission-blvd-mb", name: "Mission Boulevard, Mission Beach", road: "Mission Boulevard", lng: -117.251031, lat: 32.769886 },
  { id: "wp-sunset-cliffs-n", name: "Sunset Cliffs Boulevard", road: "Sunset Cliffs Boulevard", lng: -117.25597, lat: 32.729401 },
  { id: "wp-sunset-cliffs-s", name: "Sunset Cliffs Boulevard, south", road: "Sunset Cliffs Boulevard", lng: -117.256735, lat: 32.719674 },
  { id: "wp-cabrillo-dr", name: "Cabrillo Memorial Drive", road: "Cabrillo Memorial Drive", lng: -117.245033, lat: 32.690529 },
  { id: "wp-shelter-island", name: "Shelter Island Drive", road: "Shelter Island Drive", lng: -117.228091, lat: 32.712676 },
  { id: "wp-harbor-island", name: "Harbor Island Drive", road: "Harbor Island Drive", lng: -117.195717, lat: 32.725094 },
  { id: "wp-harbor-dr", name: "North Harbor Drive, Embarcadero", road: "North Harbor Drive", lng: -117.173005, lat: 32.715031 },
  { id: "wp-orange-ave", name: "Orange Avenue, Coronado", road: "Orange Avenue", lng: -117.177213, lat: 32.690216 },
  { id: "wp-ocean-blvd-coronado", name: "Ocean Boulevard, Coronado", road: "Ocean Boulevard", lng: -117.184486, lat: 32.684204 },
  { id: "wp-india-st", name: "India Street, Little Italy", road: "India Street", lng: -117.168974, lat: 32.7253 },
  { id: "wp-park-blvd", name: "Park Boulevard, Balboa Park", road: "Park Boulevard", lng: -117.146259, lat: 32.731485 },
  { id: "wp-downtown", name: "Downtown San Diego", road: "West Broadway", lng: -117.168, lat: 32.715637 },
];

export type Corridor = {
  id: string;
  label: string;
  categories: ScenicCategory[];
  waypoints: string[];
  highlights: ScenicHighlight[];
  /** Scenery this corridor offers (used for "more ocean views", "sunset"). */
  scenery: ("ocean" | "bay" | "city" | "park" | "sunset")[];
};

const hl = (id: string, name: string, lng: number, lat: number, description: string, placeId?: string): ScenicHighlight => ({
  id,
  name,
  coordinate: { lng, lat },
  kind: placeId ? "optional_stop" : "pass_by",
  description,
  placeId,
});

export const CORRIDORS: Corridor[] = [
  {
    id: "la-jolla",
    label: "La Jolla coast",
    categories: ["coastal", "sunset"],
    waypoints: ["wp-coast-blvd", "wp-la-jolla-blvd"],
    scenery: ["ocean"],
    highlights: [
      hl("h-la-jolla-cove", "La Jolla Cove", -117.2741, 32.8496, "Coastal road above the cove", "la-jolla-cove"),
      hl("h-childrens-pool", "Children's Pool", -117.2783, 32.8474, "Seawall beach along Coast Boulevard", "childrens-pool"),
    ],
  },
  {
    id: "beaches",
    label: "Pacific & Mission Beach",
    categories: ["coastal"],
    waypoints: ["wp-mission-blvd-pb", "wp-mission-blvd-mb"],
    scenery: ["ocean"],
    highlights: [
      hl("h-pacific-beach", "Crystal Pier, Pacific Beach", -117.2563, 32.7971, "Beach neighborhood on Mission Boulevard", "pacific-beach"),
      hl("h-mission-beach", "Mission Beach", -117.2518, 32.7707, "Narrow strip between ocean and bay"),
    ],
  },
  {
    id: "point-loma",
    label: "Ocean Beach & Sunset Cliffs",
    categories: ["coastal", "sunset"],
    waypoints: ["wp-sunset-cliffs-n", "wp-sunset-cliffs-s"],
    scenery: ["ocean", "sunset"],
    highlights: [
      hl("h-sunset-cliffs", "Sunset Cliffs", -117.2549, 32.7181, "West-facing cliffs along the boulevard", "sunset-cliffs"),
      hl("h-ob-pier", "Ocean Beach Pier", -117.2519, 32.7491, "Long pier near the route", "ocean-beach-pier"),
    ],
  },
  {
    id: "bay",
    label: "Shelter Island & the Embarcadero",
    categories: ["coastal", "city"],
    waypoints: ["wp-shelter-island", "wp-harbor-island", "wp-harbor-dr"],
    scenery: ["bay", "city"],
    highlights: [
      hl("h-shelter-island", "Shelter Island", -117.2287, 32.7119, "Bay shoreline with skyline across the water", "shelter-island"),
      hl("h-midway", "USS Midway", -117.1751, 32.7137, "Aircraft carrier on the Embarcadero", "uss-midway"),
    ],
  },
  {
    id: "coronado",
    label: "Coronado",
    categories: ["coastal", "city"],
    waypoints: ["wp-orange-ave", "wp-ocean-blvd-coronado"],
    scenery: ["ocean", "bay"],
    highlights: [
      hl("h-coronado-bridge", "San Diego–Coronado Bridge", -117.154452, 32.696736, "Bridge over the bay (the router decides whether to use it)"),
      hl("h-coronado-beach", "Coronado Beach", -117.1857, 32.6862, "Wide beach along Ocean Boulevard", "coronado-beach"),
    ],
  },
  {
    id: "embarcadero",
    label: "Embarcadero",
    categories: ["city"],
    waypoints: ["wp-harbor-dr"],
    scenery: ["bay", "city"],
    highlights: [
      hl("h-midway-city", "USS Midway", -117.1751, 32.7137, "Aircraft carrier on the waterfront", "uss-midway"),
      hl("h-seaport", "Seaport Village", -117.1708, 32.7105, "Waterfront shops by the bay", "seaport-village"),
    ],
  },
  {
    id: "little-italy",
    label: "Little Italy",
    categories: ["city"],
    waypoints: ["wp-india-st"],
    scenery: ["city"],
    highlights: [hl("h-little-italy", "Little Italy", -117.1693, 32.7253, "Restaurant district on India Street")],
  },
  {
    id: "balboa",
    label: "Balboa Park",
    categories: ["city"],
    waypoints: ["wp-park-blvd"],
    scenery: ["park", "city"],
    highlights: [hl("h-balboa", "Balboa Park", -117.15, 32.7314, "Park museums along Park Boulevard", "balboa-park")],
  },
  {
    id: "harbor-island",
    label: "Harbor Island",
    categories: ["city"],
    waypoints: ["wp-harbor-island"],
    scenery: ["bay", "city"],
    highlights: [hl("h-harbor-island", "Harbor Island", -117.1957, 32.7251, "Skyline across the bay")],
  },
];

/** Candidate corridor combinations per category, short to long. The planner picks by duration. */
export const CANDIDATES: Record<"coastal" | "city" | "sunset", string[][]> = {
  coastal: [
    ["point-loma", "bay"],
    ["beaches", "point-loma"],
    ["la-jolla", "beaches"],
    ["coronado", "bay"],
    ["la-jolla", "beaches", "point-loma"],
    ["la-jolla", "beaches", "point-loma", "bay"],
    ["la-jolla", "beaches", "point-loma", "bay", "coronado"],
  ],
  // Sunset: end on the west-facing Sunset Cliffs corridor.
  sunset: [["point-loma"], ["beaches", "point-loma"], ["la-jolla", "beaches", "point-loma"]],
  city: [
    ["embarcadero", "little-italy", "balboa"],
    ["harbor-island", "embarcadero", "little-italy", "balboa"],
    ["harbor-island", "embarcadero", "coronado", "little-italy", "balboa"],
  ],
};

export const CORRIDOR = Object.fromEntries(CORRIDORS.map((c) => [c.id, c]));

/** Waypoints as routable catalogue places (category "waypoint", 0-minute pass-through). */
export const WAYPOINT_PLACES: Place[] = WAYPOINTS.map((w) => ({
  id: w.id,
  name: w.name,
  shortName: w.road,
  coordinate: { lng: w.lng, lat: w.lat },
  category: "waypoint",
  tags: ["waypoint", "road"],
  visitMinutes: 0,
  dataStatus: "verified",
  address: `${w.road}, San Diego, CA`,
}));
