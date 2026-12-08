"use client";
import { useState } from "react";
import { CORRIDOR } from "@/data/scenic";
import { computeSchedule } from "@/features/trip-editing/operations";
import { sunsetMinutes } from "@/lib/sun";
import { formatClock } from "@/lib/time";
import { useTripStore } from "@/store/trip-store";
import type { RouteResult, Trip } from "@/types/trip";
import { IconScenic } from "../icons";

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six"];

/**
 * Scenic Drive card: the essentials up front (title, real duration & distance, highlights count);
 * roads, start/end and timing on demand. Durations come only from the routing service.
 */
export function ScenicSummary({
  trip,
  route,
  loading,
}: {
  trip: Trip;
  route?: RouteResult;
  loading: boolean;
}) {
  const sc = trip.scenic!;
  const highlightId = useTripStore((s) => s.highlightId);
  const { focusHighlight, addHighlightStop } = useTripStore.getState();
  const [open, setOpen] = useState(false);
  const secs = route?.legs.reduce((a, l) => a + l.durationSeconds, 0);
  const meters = route?.legs.reduce((a, l) => a + l.distanceMeters, 0);
  const stopMin = trip.stops.reduce((a, s) => a + s.plannedDurationMinutes, 0);
  const total =
    secs !== undefined ? Math.round(secs / 60) + stopMin : undefined;
  const over = total !== undefined && total > sc.targetMinutes + 15;
  const n = sc.highlights.length;
  const inTrip = new Set(trip.stops.map((s) => s.placeId));
  // Sunset drives: when the real route reaches the cliffs (schedule from routed leg times).
  const schedule = route ? computeSchedule(trip, route) : null;
  const cliffs = trip.stops.findIndex(
    (s) => s.placeId === "wp-sunset-cliffs-s" || s.placeId === "sunset-cliffs",
  );
  const sunsetArrive =
    schedule && cliffs >= 0
      ? schedule.entries[cliffs]?.arriveMinutes
      : undefined;

  return (
    <section className="scenic" aria-label={sc.title}>
      <div className="scenic__head">
        <IconScenic className="scenic__icon" />
        <div>
          <h3 className="scenic__title">{sc.title}</h3>
          <p className="scenic__meta">
            {total !== undefined && meters !== undefined ? (
              <>
                {total} min · {(meters / 1000).toFixed(0)} km
              </>
            ) : loading ? (
              "Calculating route…"
            ) : (
              "Route unavailable"
            )}
          </p>
        </div>
      </div>
      <p className="scenic__sub">
        {WORDS[n] ?? n} scenic highlight{n === 1 ? "" : "s"}
      </p>
      {over && (
        <p className="scenic__warn">
          About {total! - sc.targetMinutes} min longer than the{" "}
          {sc.targetMinutes} min you asked for. Say “shorter” to trim it.
        </p>
      )}
      <ul className="scenic__list">
        {sc.highlights.map((h) => {
          const added = !!h.placeId && inTrip.has(h.placeId);
          return (
            <li
              key={h.id}
              className={`scenic__hl${h.id === highlightId ? " is-on" : ""}`}
            >
              <button
                className="scenic__hl-name"
                onClick={() =>
                  focusHighlight(h.id === highlightId ? null : h.id)
                }
                aria-pressed={h.id === highlightId}
              >
                {h.name}
                <span>
                  {h.kind === "pass_by"
                    ? "Pass by"
                    : added
                      ? "Stop added"
                      : h.description}
                </span>
              </button>
              {h.kind === "optional_stop" && !added && (
                <button
                  className="chip-btn chip-btn--secondary"
                  onClick={() => addHighlightStop(h.id)}
                >
                  Add as Stop
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <button
        className="tp-why"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {open ? "Less" : "Route details"}
      </button>
      {open && (
        <ul className="tp-steps">
          <li>
            Start and end: {sc.originLabel}
            {sc.roundTrip ? " (round trip)" : ` → ${sc.destinationLabel}`} ·
            leave {formatClock(trip.departMinutes)}
          </li>
          <li>
            Roads: {sc.corridorIds.map((c) => CORRIDOR[c]?.label).join(" → ")}{" "}
            (curated public roads)
          </li>
          {sc.category === "sunset" && (
            <li>
              Sunset {formatClock(sunsetMinutes(trip.date))} on this date
              (computed, not a weather forecast)
              {sunsetArrive !== undefined &&
                ` · you reach Sunset Cliffs about ${formatClock(sunsetArrive)}`}
            </li>
          )}
          <li>
            {sc.avoidHighways ? "Avoiding highways" : "Highways allowed"} ·
            times from {route?.provider ?? "the routing service"}
          </li>
        </ul>
      )}
    </section>
  );
}
