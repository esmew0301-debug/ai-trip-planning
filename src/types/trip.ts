import type { StopConstraint } from "./constraints";
import type { ScenicDrive, StopParking } from "./experience";
import type { Coordinate, Place } from "./place";

export type TripStop = {
  /** Stable identity, survives reorder. Never derived from index. */
  id: string;
  placeId: string;
  plannedDurationMinutes: number;
  /** Why this stop is here — preference / AI suggestion / user choice. */
  reason?: string;
  reasonKind?: "preference" | "suggestion" | "user";
  notes?: string;
  /** Hard constraint (airport pickup, reservation…). Locked stops resist automatic removal/reordering. */
  constraint?: StopConstraint;
  /** Planned wait before the visit starts (queue / table / curb), minutes. An estimate, never live. */
  queueMinutes?: number;
  /** Where queueMinutes came from: the planner's labelled scenario or the user's own estimate. */
  queueSource?: "planner" | "user";
  /** Traveler ids taking part; undefined = the whole group. */
  participants?: string[];
  /** Chosen parking: the drive leg ends here, then a walk to the place. */
  parking?: StopParking;
  /** The requested activity this stop fulfils ("Lunch", "Seafood dinner", "Pickup"). Kept on replace. */
  role?: string;
};

export type Trip = {
  id: string;
  title: string;
  /** ISO date (yyyy-mm-dd) of the trip, for display. */
  date: string;
  /** Departure time, minutes after midnight. */
  departMinutes: number;
  /**
   * Start/end place for a round trip (offline preview: the demo origin "home").
   * null = no origin: the route runs one way from the first stop to the last (live Google trips,
   * because the app never invents a home address).
   */
  originId: string | null;
  /** Intermediate stops in order. Origin/destination are implicit (round trip to origin). */
  stops: TripStop[];
  status: "draft" | "confirmed" | "navigating";
  /** Monotonic counter, bumped on every change. */
  revision: number;
  /** "scenic" = a drive whose stops are road waypoints (Scenic Drive mode). */
  mode?: "standard" | "scenic";
  scenic?: ScenicDrive;
};

export type ManeuverStep = {
  /** Instruction text, e.g. "Turn right onto Coast Blvd". */
  instruction: string;
  type: string;
  modifier?: string;
  name?: string;
  exits?: string;
  /** Distance from start of leg (meters) where this maneuver happens. */
  atMeters: number;
  location: [number, number];
};

export type RouteLegStatus = "routed" | "fixture" | "unavailable";

export type RouteLeg = {
  fromPlaceId: string;
  toPlaceId: string;
  geometry: GeoJSON.LineString;
  distanceMeters: number;
  durationSeconds: number;
  steps: ManeuverStep[];
  status: RouteLegStatus;
};

export type RouteResult = {
  /** Signature of the ordered place ids this route belongs to. */
  signature: string;
  legs: RouteLeg[];
  provider: string;
  /** "live" = road routing service, "fixture" = precomputed road geometry (offline). */
  source: "live" | "fixture" | "mixed";
  computedAt: string;
};

export type RouteEntry =
  | { status: "loading"; requestedAt: number }
  | { status: "ready"; result: RouteResult }
  | { status: "error"; message: string };

export type ResolvedStop = {
  stop: TripStop;
  place: Place;
  index: number;
};

export type { Coordinate, Place };
