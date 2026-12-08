"use client";
import { useState } from "react";
import { getPlace } from "@/data/san-diego-places";
import { useTripStore } from "@/store/trip-store";
import type { PlaceCategory } from "@/types/place";
import type { Trip } from "@/types/trip";
import { CategoryIcon } from "../icons";

export interface RoutePoint {
  key: string;
  category: PlaceCategory;
  name: string;
}

/**
 * The confirmed route as points: leg i runs from points[i] to points[i + 1]
 * (Home → stops… → Home when the trip starts at home).
 */
export function routePoints(trip: Pick<Trip, "originId" | "stops">): RoutePoint[] {
  const stops = trip.stops.map((s) => {
    const p = getPlace(s.placeId);
    return { key: s.id, category: p.category, name: p.shortName ?? p.name };
  });
  if (!trip.originId) return stops;
  const home = getPlace(trip.originId);
  return [{ key: "home-start", category: "home", name: home.shortName ?? "Home" }, ...stops, { key: "home-end", category: "home", name: home.shortName ?? "Home" }];
}

/**
 * Where the car is in the route: the place it last left (or is parked at) and what is still ahead.
 * Driving leg i: departed points[i], heading to points[i + 1]. Arrived at the end of leg i: the car
 * is at points[i + 1], which is where it will depart from next.
 */
export function navProgress(points: RoutePoint[], legIndex: number, arrived: boolean) {
  const departure = Math.min(points.length - 1, Math.max(0, arrived ? legIndex + 1 : legIndex));
  return { departure, next: departure + 1 < points.length ? departure + 1 : -1 };
}

/**
 * Driving-mode itinerary. Collapsed (always, when navigation starts): an icon-only vertical rail with
 * the last departure point and the stops still ahead — the active segment drawn as a blue arrow.
 * Expanded (only on request): the whole route with names, completed stops muted, and End route.
 */
export function NavRail() {
  const [expanded, setExpanded] = useState(false);
  const confirmed = useTripStore((s) => s.confirmed);
  const fallback = useTripStore((s) => s.trip);
  const legIndex = useTripStore((s) => s.nav?.legIndex ?? 0);
  const arrived = useTripStore((s) => s.nav?.arrived ?? false);
  useTripStore((s) => s.placesRev); // live places resolved later re-render the icons
  const endNavigation = useTripStore((s) => s.endNavigation);

  const points = routePoints(confirmed?.trip ?? fallback);
  if (points.length < 2) return null;
  const { departure, next } = navProgress(points, legIndex, arrived);
  // Collapsed: completed stops leave the view (the data stays); waypoints are not stops to show.
  const ahead = points.map((p, i) => ({ ...p, i })).filter((p) => p.i === departure || (p.i > departure && p.category !== "waypoint"));
  const nextName = next >= 0 ? points[next].name : "";

  if (!expanded) {
    return (
      <aside className="nav-rail" aria-label="Route progress">
        <button className="nav-rail__col" onClick={() => setExpanded(true)} aria-label={`Show full route${nextName ? ` — next: ${nextName}` : ""}`} aria-expanded={false}>
          {ahead.map((p, k) => {
            const state = p.i === departure ? "is-departure" : p.i === next ? "is-next" : "is-later";
            const link = k < ahead.length - 1 ? (p.i === departure && next >= 0 ? "nav-rail__arrow" : "nav-rail__line") : null;
            return (
              <span key={p.key} className="nav-rail__item" data-state={state.slice(3)}>
                <span className={`nav-rail__icon ${state}`} title={p.name}>
                  <CategoryIcon category={p.category} />
                </span>
                {link && <span className={link} aria-hidden />}
              </span>
            );
          })}
        </button>
        <button className="nav-rail__toggle" onClick={() => setExpanded(true)} aria-label="Expand route" title="Expand route">
          <Chevron open />
        </button>
      </aside>
    );
  }

  return (
    <aside className="nav-rail nav-rail--open glass-shell" aria-label="Route progress">
      <div className="nav-rail__headrow">
        <span className="nav-rail__title">Route</span>
        <button className="nav-rail__toggle" onClick={() => setExpanded(false)} aria-label="Collapse route" title="Collapse route" aria-expanded>
          <Chevron />
        </button>
      </div>
      <ol className="nav-rail__list">
        {points.map((p, i) => {
          const state = i < departure ? "is-done" : i === departure ? "is-departure" : i === next ? "is-next" : "is-later";
          return (
            <li key={p.key} className={`nav-rail__row ${state}`} aria-current={i === next ? "step" : undefined}>
              <span className={`nav-rail__icon nav-rail__icon--sm ${state}`}>
                <CategoryIcon category={p.category} />
              </span>
              <span className="nav-rail__name">{p.name}</span>
              {i === departure && next >= 0 && <span className="nav-rail__arrow nav-rail__arrow--list" aria-hidden />}
            </li>
          );
        })}
      </ol>
      <button className="nav-ctl nav-ctl--end nav-rail__end" onClick={endNavigation}>
        End route
      </button>
    </aside>
  );
}

function Chevron({ open }: { open?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={open ? "M9 6l6 6-6 6" : "M15 6l-6 6 6 6"} />
    </svg>
  );
}
