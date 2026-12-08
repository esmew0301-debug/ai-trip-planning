"use client";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { formatClock, formatDurationLong } from "@/lib/time";
import { routeFor, scheduleFor, useTripStore } from "@/store/trip-store";
import { routeSignature } from "@/features/trip-editing/operations";
import { planCheck } from "@/features/trip-editing/plan-check";
import { GlassButton } from "../glass/GlassButton";

const anim = {
  initial: { opacity: 0, y: -14, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -10, scale: 0.98 },
  transition: { duration: 0.3, ease: [0.22, 1, 0.36, 1] as const },
};

/** AI proposal review (removals, unlocks, big reorders): nothing is applied until the user presses Apply Change. */
export function ProposalToast() {
  const draft = useTripStore((s) => s.draft);
  const phase = useTripStore((s) => s.assistant.phase);
  const routes = useTripStore((s) => s.routes);
  const trip = useTripStore((s) => s.trip);
  const { saveDraft, closeAssistant, setMode } = useTripStore.getState();
  const visible = phase === "proposal" && draft?.origin === "ai";
  const saveRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (visible) saveRef.current?.focus({ preventScroll: true });
  }, [visible]);

  let delta: string | null = null;
  if (visible && draft) {
    const a = routeFor({ routes }, trip);
    const b = routeFor({ routes }, draft.trip);
    if (a && b) {
      const d = b.legs.reduce((x, l) => x + l.durationSeconds, 0) - a.legs.reduce((x, l) => x + l.durationSeconds, 0);
      const m = Math.round(d / 60);
      delta = m === 0 ? "Driving time unchanged" : `${m > 0 ? "+" : "−"}${Math.abs(m)} min driving`;
    } else delta = "Calculating new route…";
  }

  return (
    <AnimatePresence>
      {visible && draft && (
        <motion.section className="decision glass-overlay" role="dialog" aria-label="AI proposal" {...anim}>
          <h2 className="decision__title">Apply this change?</h2>
          <p className="decision__summary">{draft.summary}</p>
          <ul className="decision__details">
            {draft.details?.map((d) => (
              <li key={d}>{d}</li>
            ))}
            {delta && <li className="decision__delta">{delta}</li>}
          </ul>
          <div className="decision__actions">
            <button className="text-btn" onClick={closeAssistant}>
              Cancel
            </button>
            <button
              className="text-btn"
              onClick={() => {
                // Keep the proposal as an editable draft for manual tweaks.
                useTripStore.setState((s) => ({ draft: s.draft ? { ...s.draft, origin: "manual" } : null, assistant: { ...s.assistant, phase: "idle" } }));
                setMode("ITINERARY_EDITING");
              }}
            >
              Edit manually
            </button>
            <GlassButton ref={saveRef} size="sm" onClick={() => saveDraft()}>
              Apply Change
            </GlassButton>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

/** Final route confirmation before the (simulated) drive. */
export function ConfirmationToast() {
  const mode = useTripStore((s) => s.mode);
  const trip = useTripStore((s) => s.trip);
  const routes = useTripStore((s) => s.routes);
  const confirmError = useTripStore((s) => s.confirmError);
  const { confirmRoute, setMode, startEditing, openAssistant, retryRoute } = useTripStore.getState();
  const visible = mode === "ROUTE_CONFIRMATION";
  const schedule = scheduleFor({ routes }, trip);
  const entry = routes[routeSignature(trip)];
  const route = routeFor({ routes }, trip);
  const tripContext = useTripStore((s) => s.tripContext);
  // What still needs a look before driving: reservations, closures, budget, timing, group conflicts.
  const issues = route ? planCheck(trip, route, tripContext).feasibility.issues.filter((i) => i.severity !== "info") : [];
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (visible) setTimeout(() => confirmRef.current?.focus({ preventScroll: true }), 50);
  }, [visible]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.section className="decision decision--confirm glass-overlay" role="dialog" aria-label="Confirm route" {...anim}>
          <h2 className="decision__title">{issues.length ? "Before you go" : "Ready to go"}</h2>
          <p className="decision__summary">
            {trip.stops.length} stop{trip.stops.length === 1 ? "" : "s"}
            {schedule && (
              <>
                {" "}
                · {formatDurationLong(schedule.drivingSeconds)} driving · leave {formatClock(trip.departMinutes)} · {trip.originId ? "home" : "done"} ≈ {formatClock(schedule.returnMinutes)}
              </>
            )}
          </p>
          {route?.source === "fixture" && <p className="decision__note">Route uses precomputed road geometry (routing service offline). Times are typical, not live traffic.</p>}
          {issues.slice(0, 3).map((i) => (
            <p key={i.code + (i.stopId ?? "")} className="decision__warn">
              {i.message}
            </p>
          ))}
          {issues.length > 3 && <p className="decision__note">+{issues.length - 3} more in the plan check.</p>}
          {confirmError && (
            <p className="decision__warn" role="alert">
              {confirmError}{" "}
              {entry?.status === "error" && (
                <button className="text-btn" onClick={() => retryRoute(routeSignature(trip))}>
                  Retry routing
                </button>
              )}
            </p>
          )}
          <div className="decision__actions">
            <button className="text-btn" onClick={() => openAssistant("revise")}>
              Request Changes
            </button>
            <button
              className="text-btn"
              onClick={() => {
                setMode("ITINERARY_REVIEW");
                startEditing();
              }}
            >
              Continue Editing
            </button>
            <GlassButton ref={confirmRef} size="sm" onClick={confirmRoute} disabled={entry?.status === "loading"}>
              {entry?.status === "loading" ? "Routing…" : trip.mode === "scenic" ? "Start Drive" : "Start Route"}
            </GlassButton>
          </div>
          <button className="decision__dismiss text-btn" onClick={() => setMode(useTripStore.getState().returnMode)} aria-label="Not now">
            Not now
          </button>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
