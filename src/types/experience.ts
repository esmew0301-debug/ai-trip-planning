/**
 * Parking discovery, scenic drives and traveler needs. Extends the trip model — the trip store stays
 * the single source of truth (a scenic drive IS a Trip with mode "scenic"; parking is assigned on a
 * TripStop).
 */
import type { DataConfidence, Sourced } from "./constraints";

// ———————————————————————————————————————— parking

/** How much a space count can be trusted. Only "live"/"reported" may be called "available". */
export type ParkingAvailabilityStatus = "live" | "reported" | "demo" | "unknown";

export type ParkingOption = {
  id: string;
  /** Catalogue place id used for routing to this parking (drive leg ends here). */
  placeId: string;
  name: string;
  /** Whether `name` is the real OSM name or a generated label like "Lot B". */
  named: boolean;
  coordinate: { lat: number; lng: number };
  destinationPlaceId: string;
  availableSpaces?: number;
  availabilityStatus: ParkingAvailabilityStatus;
  availabilitySource: string;
  walkingDistanceMeters?: number;
  walkingDurationSeconds?: number;
  /** "route" = pedestrian router; "straight" = straight-line estimate (never presented as a route). */
  walkingSource: "route" | "straight";
  walkGeometry?: [number, number][];
  priceDescription?: string;
  parkingType?: "street" | "lot" | "garage";
  hours?: string;
  accessibility?: string;
  restrictions?: string;
  source: string;
};

export type ParkingRecommendationLabel = "Best Available" | "Closest Walk" | "Demo Recommended";

export type ParkingRecommendation = {
  optionId: string;
  label: ParkingRecommendationLabel;
  /** Short, evidence-matched reason, e.g. "Closest walk · availability unknown". */
  reason: string;
};

/** What a stop keeps when the user picks parking: drive to the lot, walk to the attraction. */
export type StopParking = {
  optionId: string;
  placeId: string;
  name: string;
  walkMeters?: number;
  walkSeconds?: number;
  walkSource: "route" | "straight";
};

// ———————————————————————————————————————— scenic drive

export type ScenicCategory = "coastal" | "city" | "sunset" | "night" | "landmark";

export type ScenicHighlight = {
  id: string;
  name: string;
  coordinate: { lat: number; lng: number };
  /** pass_by: seen from the car. optional_stop: can be added as a real stop (needs parking + time). */
  kind: "pass_by" | "optional_stop";
  description?: string;
  /** Catalogue place to add when the user chooses "Add as Stop". */
  placeId?: string;
};

export type ScenicDrive = {
  title: string;
  category: ScenicCategory;
  /** Requested drive length (minutes) — the route's real duration is computed by the router. */
  targetMinutes: number;
  corridorIds: string[];
  highlights: ScenicHighlight[];
  originLabel: string;
  destinationLabel: string;
  roundTrip: boolean;
  avoidHighways: boolean;
};

// ———————————————————————————————————————— traveler needs & facilities

/** Needs inferred from what the user said. Only explicit statements set these. */
export type TravelerNeeds = {
  seniors?: boolean;
  /** "avoid too much walking", "limited mobility", "bad knees". */
  limitedWalking?: boolean;
  wheelchair?: boolean;
  children?: boolean;
  toddler?: boolean;
  stroller?: boolean;
  dog?: boolean;
  /** Service animals have different access rights from pets. */
  serviceAnimal?: boolean;
};

export type FacilityKey = "dogs" | "stepFree" | "accessibleRestroom" | "highChairs" | "changingTable" | "stroller" | "walking" | "seating";

export type FacilityFact = Sourced<string> & { key: FacilityKey };

export type { DataConfidence };
