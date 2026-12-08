"use client";
import { getPlace } from "@/data/san-diego-places";
import { formatDurationShort } from "@/lib/time";
import { routeFor, useTripStore } from "@/store/trip-store";
import { GlassButton } from "../glass/GlassButton";
import { CategoryIcon, IconChevronRight } from "../icons";
import { Avatar } from "./Avatar";

/** Compact, map-first rail: avatar + total time, stop timeline, Go. */
export function TripRail() {
  const trip = useTripStore((s) => s.trip);
  const routes = useTripStore((s) => s.routes);
  const selectedStopId = useTripStore((s) => s.selectedStopId);
  const mode = useTripStore((s) => s.mode);
  const openPanel = useTripStore((s) => s.openPanel);
  const selectStop = useTripStore((s) => s.selectStop);
  const requestConfirmation = useTripStore((s) => s.requestConfirmation);
  const endNavigation = useTripStore((s) => s.endNavigation);
  const navigating = mode === "SIMULATED_NAVIGATION";
  const route = routeFor({ routes }, trip);
  const total = route ? route.legs.reduce((a, l) => a + l.durationSeconds, 0) : undefined;
  // While driving, subscribe only to what is shown (leg, arrival, whole minutes left) — not to every
  // animation frame of the simulated car.
  const nav = useTripStore((s) => (s.nav ? `${s.nav.legIndex}|${s.nav.arrived ? 1 : 0}` : ""));
  const navLeg = nav ? Number(nav.split("|")[0]) : -1;
  const navArrived = nav.endsWith("|1");
  const remainingMin = useTripStore((s) => {
    if (s.mode !== "SIMULATED_NAVIGATION" || !s.nav || !s.confirmed) return -1;
    const legs = s.confirmed.route.legs;
    const cur = legs[s.nav.legIndex];
    const sec = legs.slice(s.nav.legIndex + 1).reduce((a, l) => a + l.durationSeconds, 0) + (cur ? cur.durationSeconds * (1 - s.nav.meters / Math.max(1, cur.distanceMeters)) : 0);
    return Math.round(sec / 60);
  });
  const remaining = remainingMin >= 0 ? remainingMin * 60 : total;

  // Timeline items: Home, stops…, Home. During navigation a red marker sits between the last
  // reached item and the next one.
  useTripStore((s) => s.placesRev);
  const home = trip.originId ? [{ key: "home-start", category: "home" as const, stopId: null as string | null, name: "Home" }] : [];
  const items = [...home]
    .concat(
      trip.stops
        .filter((s) => getPlace(s.placeId).category !== "waypoint")
        .map((s) => ({ key: s.id, category: getPlace(s.placeId).category as never, stopId: s.id, name: getPlace(s.placeId).shortName ?? getPlace(s.placeId).name })),
    )
    .concat(trip.originId ? [{ key: "home-end", category: "home" as const, stopId: null, name: "Home" }] : []);
  const progressAfter = navigating && nav ? (navArrived ? navLeg + 1 : navLeg) : -1;

  return (
    <aside className="trip-rail glass-shell" aria-label="Trip overview">
      <button className="trip-rail__head" onClick={openPanel} aria-label="Expand trip plan" title="Expand trip plan">
        <Avatar size={3.6} />
        <span className="trip-rail__time" aria-live="polite">
          {/* compact form ("1h 13min") keeps the header on one line in the slim rail */}
          {remaining !== undefined ? formatDurationShort(remaining) : "—"}
        </span>
        <IconChevronRight className="trip-rail__expand" />
      </button>
      <ol className="trip-rail__timeline">
        {items.map((it, i) => (
          <li key={it.key} className="trip-rail__item">
            <button
              className={`trip-rail__stop ${it.stopId && it.stopId === selectedStopId ? "is-selected" : ""}`}
              aria-label={it.stopId ? `${it.name} — show details` : `${it.name}`}
              aria-current={it.stopId === selectedStopId ? "true" : undefined}
              onClick={() => (it.stopId ? selectStop(it.stopId, { openDetail: !navigating }) : openPanel())}
            >
              <span className={`tl-icon tl-icon--sm ${it.stopId && it.stopId === selectedStopId ? "is-selected" : ""} ${navigating && i <= progressAfter && !navArrived ? "is-done" : ""}`}>
                <CategoryIcon category={it.category} />
              </span>
              <span className="trip-rail__name">{it.name}</span>
            </button>
            {navigating && i === progressAfter && !navArrived && <span className="tl-car" aria-label="Current position" />}
          </li>
        ))}
      </ol>
      {navigating ? (
        <GlassButton size="sm" variant="neutral" className="trip-rail__go" onClick={endNavigation} aria-label="End simulation">
          Cancel
        </GlassButton>
      ) : (
        <GlassButton size="sm" className="trip-rail__go" onClick={requestConfirmation} disabled={!trip.stops.length || mode === "ROUTE_CONFIRMATION"}>
          Go
        </GlassButton>
      )}
    </aside>
  );
}
