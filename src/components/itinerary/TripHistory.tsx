"use client";
import { useMemo } from "react";
import { byRecent, sessionSummary } from "@/features/sessions/trip-sessions";
import { sessionsWithActive, useTripStore } from "@/store/trip-store";
import { IconClose } from "../icons";

/** Saved trips, most recent first: title, then "6 stops · Jul 29". Tapping one reopens it. */
export function TripHistoryList({ limit, onOpened }: { limit?: number; onOpened?: () => void }) {
  const state = useTripStore();
  const { openSession } = useTripStore.getState();
  const items = useMemo(
    () => byRecent(sessionsWithActive(state)).slice(0, limit),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.sessions, state.sessionId, state.trip, state.draft, state.tripContext, state.sessionUpdatedAt, limit],
  );
  if (!items.length) return null;
  return (
    <ul className="trip-history" aria-label="Trip history">
      {items.map((t) => {
        const current = t.id === state.sessionId;
        const loading = state.sessionLoading === t.id;
        return (
          <li key={t.id}>
            <button
              className="trip-history__item"
              aria-current={current ? "true" : undefined}
              disabled={current || loading}
              onClick={() => {
                openSession(t.id);
                onOpened?.();
              }}
            >
              <span className="trip-history__title">{t.title}</span>
              <span className="trip-history__meta">
                {loading ? "Opening…" : sessionSummary(t)}
                {current && <span className="trip-history__current"> · Current</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The History sheet in the trip panel. */
export function TripHistorySheet({ onClose }: { onClose: () => void }) {
  const { newTrip } = useTripStore.getState();
  return (
    <section className="tp-sheet glass-overlay" aria-label="Trip history">
      <header className="tp-sheet__head">
        <h3>Trips</h3>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <IconClose />
        </button>
      </header>
      <button
        className="chip-btn chip-btn--secondary trip-history__new"
        onClick={() => {
          onClose();
          newTrip();
        }}
      >
        New trip
      </button>
      <TripHistoryList onOpened={onClose} />
    </section>
  );
}
