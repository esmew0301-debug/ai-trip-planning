"use client";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { routeSignature } from "@/features/trip-editing/operations";
import { useTripStore } from "@/store/trip-store";

export function Toast() {
  const toast = useTripStore((s) => s.toast);
  const history = useTripStore((s) => s.history.length);
  const { undo, dismissToast } = useTripStore.getState();
  return (
    <div className="toast-slot" aria-live="polite">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            className={`toast glass-overlay ${toast.tone === "error" ? "toast--error" : ""}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.22 }}
          >
            <span>{toast.text}</span>
            {toast.undo && history > 0 && (
              <button
                className="text-btn"
                onClick={() => {
                  undo();
                }}
              >
                Undo
              </button>
            )}
            <button className="text-btn toast__x" aria-label="Dismiss" onClick={dismissToast}>
              ×
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Route state is always visible when it isn't simply "ready from the live service". */
export function RouteStatus() {
  const trip = useTripStore((s) => s.draft?.trip ?? s.trip);
  const entry = useTripStore((s) => s.routes[routeSignature(s.draft?.trip ?? s.trip)]);
  const mode = useTripStore((s) => s.mode);
  const retry = useTripStore((s) => s.retryRoute);
  if (mode === "SIMULATED_NAVIGATION" || !trip.stops.length) return null;
  if (!entry || entry.status === "loading")
    return (
      <div className="route-status" role="status">
        <span className="spinner" aria-hidden /> Recalculating route…
      </div>
    );
  if (entry.status === "error")
    return (
      <div className="route-status route-status--error" role="alert">
        Route unavailable — {entry.message}. Your itinerary is unchanged.
        <button className="text-btn" onClick={() => retry(routeSignature(trip))}>
          Retry
        </button>
      </div>
    );
  if (entry.result.source === "fixture")
    return (
      <div className="route-status route-status--muted" role="status" title={entry.result.provider}>
        Offline route · precomputed road geometry · typical times
      </div>
    );
  return null;
}

export function DemoMenu() {
  const [open, setOpen] = useState(false);
  const simulate = useTripStore((s) => s.simulateRouteFailure);
  const parkingDemo = useTripStore((s) => s.parkingAvailability === "demo");
  const provider = useTripStore((s) => s.provider);
  const { setSimulateRouteFailure, resetDemo, loadDesignExample } = useTripStore.getState();
  const navigating = useTripStore((s) => s.mode === "SIMULATED_NAVIGATION");
  const placesLive = useTripStore((s) => s.placesLive);
  const [confirmReset, setConfirmReset] = useState(false);
  return (
    <div className="demo-menu">
      <button className="demo-badge demo-badge--btn" aria-expanded={open} onClick={() => setOpen((v) => !v)} title="Demo settings">
        Demo Mode
      </button>
      {open && (
        <div className="demo-menu__panel glass-overlay" role="dialog" aria-label="Demo settings">
          <h3>Demo Mode</h3>
          <p className="muted">
            {provider?.label ?? "Demo Mode · rule-based planner"} — no language model is connected.{" "}
            {placesLive
              ? "Places, photos, ratings and hours come from Google Maps; routes from the Google Routes API (typical traffic, not live)."
              : "Offline preview: places, ratings and hours are demo data; routes come from OSRM road routing (or precomputed road geometry when offline)."}
          </p>
          <label className="switch">
            <input type="checkbox" checked={simulate} onChange={(e) => setSimulateRouteFailure(e.target.checked)} />
            <span>Simulate routing outage</span>
          </label>
          <label className="switch">
            <input type="checkbox" checked={parkingDemo} onChange={(e) => useTripStore.getState().setParkingAvailability(e.target.checked ? "demo" : "unknown")} />
            <span>Simulated parking space counts</span>
          </label>
          <button
            className="chip-btn chip-btn--secondary"
            onClick={() => {
              if (document.fullscreenElement) document.exitFullscreen();
              else document.documentElement.requestFullscreen?.();
            }}
          >
            Toggle fullscreen
          </button>
          <button
            className="chip-btn chip-btn--secondary"
            disabled={navigating}
            title="Loads the itinerary shown in the original design screenshots (a result state, not the start screen)"
            onClick={() => {
              loadDesignExample();
              setOpen(false);
            }}
          >
            Load design example trip
          </button>
          {confirmReset ? (
            <div className="demo-menu__confirm">
              <span>Return to the empty planning screen? This clears the current and saved trip.</span>
              <button className="text-btn" onClick={() => setConfirmReset(false)}>
                Keep
              </button>
              <button
                className="chip-btn chip-btn--destructive"
                onClick={() => {
                  resetDemo();
                  setConfirmReset(false);
                  setOpen(false);
                }}
              >
                Reset
              </button>
            </div>
          ) : (
            <button className="chip-btn chip-btn--secondary" onClick={() => setConfirmReset(true)}>
              Reset Demo…
            </button>
          )}
        </div>
      )}
    </div>
  );
}
