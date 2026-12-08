"use client";
import type { TripStore } from "@/store/trip-store";

/** Which left-hand surface is visible: compact rail (map-first) or the expanded Trip Plan panel. */
export function isPanelExpanded(s: Pick<TripStore, "mode" | "returnMode" | "draft" | "assistant" | "trip">): boolean {
  // First use / new trip: no left panel at all — the map and the AI orb only. The panel opens with the first itinerary.
  if (isTripEmpty(s)) return false;
  switch (s.mode) {
    case "ITINERARY_REVIEW":
    case "ITINERARY_EDITING":
      return true;
    case "AI_REVISION":
      return s.returnMode === "ITINERARY_REVIEW" || s.assistant.phase === "proposal" || !!s.draft;
    case "PREFERENCE_INPUT":
    case "PLANNING":
    case "ROUTE_CONFIRMATION":
      return s.returnMode === "ITINERARY_REVIEW";
    default:
      return false;
  }
}

/** No committed stops and no draft: the empty planning state. */
export function isTripEmpty(s: Pick<TripStore, "trip" | "draft">): boolean {
  return s.trip.stops.length === 0 && !s.draft;
}

/** Design-canvas geometry (px on the 1632 × 940 canvas). */
export const CANVAS = { w: 1632, h: 940 };
export const MAP_RECT = { x: 30, y: 48, w: 1566, h: 784 };
export const RAIL_RIGHT = 230;
export const PANEL_RIGHT = 540;

/** Current scale: CSS px per design px. */
export function designPx(): number {
  if (typeof window === "undefined") return 1;
  return parseFloat(getComputedStyle(document.documentElement).fontSize) / 10;
}
