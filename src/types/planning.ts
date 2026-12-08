import type { RouteDiagnostics } from "@/services/planning/intelligence/route-optimizer";
import type { Place, PlaceCategory } from "./place";
import type { StopConstraint, TripContext } from "./constraints";
import type { Trip } from "./trip";

export type Interest =
  | "beach"
  | "scenic"
  | "sunset"
  | "italian"
  | "food"
  | "coffee"
  | "shopping"
  | "park"
  | "museum";

export type TripPreferences = {
  raw: string;
  interests: Interest[];
  /** Available time in minutes, if stated. */
  availableMinutes?: number;
  stopCount?: number;
  minimizeDriving: boolean;
  /** "good ratings", "best rated": rating counts more when choosing places. */
  preferHighRating?: boolean;
  /** "within a 10-minute drive", "no more than 15 minutes away": the longest drive from home to any stop. */
  maxDriveMinutes?: number;
  /** Places the user named explicitly (place ids). */
  namedPlaceIds: string[];
  /** Human-readable record of what the parser recognised (shown to user). */
  recognized: string[];
};

export type TripOperation =
  | { type: "ADD_STOP"; placeId: string; position: number; reason?: string; constraint?: StopConstraint; minutes?: number }
  | { type: "REMOVE_STOP"; stopId: string }
  | { type: "REPLACE_STOP"; stopId: string; newPlaceId: string; reason?: string }
  | { type: "MOVE_STOP"; stopId: string; newPosition: number }
  | { type: "ADJUST_DURATION"; stopId: string; minutes: number }
  | { type: "SET_LOCK"; stopId: string; locked: boolean }
  | { type: "SET_QUEUE"; stopId: string; minutes: number }
  | { type: "SET_PARKING"; stopId: string; parking: import("./experience").StopParking | null }
  | { type: "SET_SCENIC"; scenic: import("./experience").ScenicDrive }
  | { type: "SET_DEPART"; minutes: number }
  | { type: "SET_STOP_TIME"; stopId: string; minutes: number }
  | { type: "SET_DURATION_EXACT"; stopId: string; minutes: number };

export type TripProposal = {
  trip: Trip;
  preferences: TripPreferences;
  /** Short, factual explanation lines of what the planner did. */
  steps: string[];
  /** Live places the trip refers to (Google results). The client registers them in memory only. */
  places?: Place[];
  /** Active-trip memory the planner built (group, budgets, required stops, assumptions). */
  context?: TripContext;
  /** Developer diagnostics for ordered requests: candidates, route times, why each place was chosen. Not shown in the UI. */
  diagnostics?: RouteDiagnostics;
};

export type TripRevision =
  | {
      kind: "operations";
      operations: TripOperation[];
      summary: string;
      /** One line per operation, user-facing. */
      details: string[];
      /** Live places introduced by the operations (Google results). */
      places?: Place[];
      /** Updated trip memory when the instruction also stated something (e.g. "we have a dog"). */
      context?: TripContext;
    }
  | { kind: "unsupported"; message: string; suggestions: string[] }
  /** The instruction only updated what the AI should remember (e.g. "we're four people now"). */
  | { kind: "context"; context: TripContext; summary: string; details: string[] }
  /** A question about the trip, answered without changing anything. */
  | { kind: "answer"; message: string; details: string[] }
  /** The request is a scenic drive — plan it as a new drive (the UI re-routes to planning). */
  | { kind: "scenic"; message: string }
  | { kind: "new-trip"; message: string };

export type PlaceCandidate = {
  placeId: string;
  reason: string;
  /** Straight-line detour estimate (km) used only for ranking — never shown as a drive time. */
  rankScore: number;
};

export type CategoryFilter = PlaceCategory | "all";
