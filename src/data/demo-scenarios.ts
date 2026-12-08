import { makeStop } from "@/features/trip-editing/operations";
import { DEMO_TRIP_DATE } from "@/services/planning/demo-planner";
import type { Trip } from "@/types/trip";

/**
 * First-use state: no stops, no route, no selected destinations. The planning panel shows the
 * preference prompt instead of trip cards. (originId is kept only for the offline preview planner;
 * it is never drawn while the trip is empty.)
 */
export function emptyTrip(): Trip {
  return {
    id: "trip_empty",
    title: "Trip Plan",
    date: DEMO_TRIP_DATE,
    departMinutes: 15 * 60 + 30,
    originId: "home",
    stops: [],
    status: "draft",
    revision: 0,
  };
}

/**
 * The itinerary from the original design (Home → La Jolla Cove → Bencotto → Sunset Cliffs →
 * Seaport Village → Home). It is a *result* state, offered only through the Demo menu
 * ("Load design example"), never the first screen.
 */
export function initialTrip(): Trip {
  return {
    id: "trip_design_july29",
    title: "Trip Plan",
    date: DEMO_TRIP_DATE,
    departMinutes: 15 * 60 + 30,
    originId: "home",
    stops: [
      makeStop("la-jolla-cove", "Selected for coastal views.", "preference"),
      makeStop("bencotto", "Added based on your Italian food preference.", "preference"),
      makeStop("sunset-cliffs", "Suggested as a sunset stop.", "preference"),
      makeStop("seaport-village", "Added for an evening waterfront walk.", "preference"),
    ],
    status: "draft",
    revision: 1,
  };
}

export const EXAMPLE_PROMPTS = [
  "I have three hours in San Diego. I want to visit the coast, eat Italian food, and watch the sunset. Please avoid unnecessary driving.",
  "A relaxing coastal afternoon with Italian food and a sunset stop — around four hours.",
  "Coffee, a museum and some shopping this morning, not too much driving.",
  "Full day: beaches, scenic views and seafood for lunch.",
];

export const EXAMPLE_REVISIONS = [
  "Move Sunset Cliffs to the last stop",
  "Replace Bencotto with another Italian restaurant",
  "Add another beach",
  "Remove Seaport Village",
  "Reduce driving time",
  "Shorten the trip",
];
