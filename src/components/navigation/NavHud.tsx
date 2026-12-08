"use client";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { getPlace } from "@/data/san-diego-places";
import { computeSchedule, isOpenAt, legTarget } from "@/features/trip-editing/operations";
import { formatMiles } from "@/lib/time";
import { maneuverHeadline } from "@/services/routing/instructions";
import { requestAlternatives } from "@/services/client";
import { useTripStore } from "@/store/trip-store";
import type { PlaceCandidate } from "@/types/planning";
import { GlassButton } from "../glass/GlassButton";
import { IconNext, IconPause, IconPlay, IconTurn } from "../icons";

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function NavHud() {
  const active = useTripStore((s) => s.mode === "SIMULATED_NAVIGATION");
  const legIndex = useTripStore((s) => s.nav?.legIndex ?? 0);
  // Coarse selector: HUD re-renders at most every ~10 m of simulated travel.
  const meters10 = useTripStore((s) => Math.floor((s.nav?.meters ?? 0) / 10));
  const playing = useTripStore((s) => s.nav?.playing ?? false);
  const arrived = useTripStore((s) => s.nav?.arrived ?? false);
  const closureStopId = useTripStore((s) => s.nav?.closureStopId);
  const confirmed = useTripStore((s) => s.confirmed);
  const followPaused = useTripStore((s) => s.navFollowPaused);
  const now = useNow();
  const { setNav, advanceStop, continueFromStop, endNavigation, simulateClosure } = useTripStore.getState();

  const trip = confirmed?.trip;
  const legs = confirmed?.route.legs ?? [];
  const leg = legs[legIndex];
  const meters = meters10 * 10;
  const schedule = useMemo(() => (confirmed ? computeSchedule(confirmed.trip, confirmed.route) : null), [confirmed]);

  if (!active || !trip || !leg) return null;

  const remainingLeg = Math.max(0, leg.distanceMeters - meters);
  const frac = remainingLeg / Math.max(1, leg.distanceMeters);
  const remainingSec = leg.durationSeconds * frac;
  const eta = new Date(now.getTime() + remainingSec * 1000);
  const etaStr = eta.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M/, "");
  const next = leg.steps.find((st) => st.atMeters > meters + 5 && st.type !== "depart") ?? leg.steps[leg.steps.length - 1];
  const toNext = next ? Math.max(0, next.atMeters - meters) : remainingLeg;
  const target = legTarget(trip, legIndex);
  const nextTarget = legIndex + 1 < legs.length ? legTarget(trip, legIndex + 1) : -2;
  const targetStop = target >= 0 ? trip.stops[target] : undefined;
  // With parking chosen, the drive ends at the lot; the place is a short walk away.
  const destName = targetStop ? (targetStop.parking?.name ?? getPlace(targetStop.placeId).name) : "Home";
  const placeName = targetStop ? getPlace(targetStop.placeId).name : "Home";
  const walkMin = targetStop?.parking?.walkSeconds ? Math.max(1, Math.round(targetStop.parking.walkSeconds / 60)) : 0;
  const afterName = nextTarget >= 0 ? getPlace(trip.stops[nextTarget].placeId).name : "Home";
  const isLast = legIndex >= legs.length - 1;
  const homeBound = target < 0;
  const started = meters > 0 || playing;

  return (
    <>
      {!arrived && next && (
        <section className="nav-turn" aria-live="polite" aria-label="Next maneuver">
          <IconTurn className="nav-turn__icon" modifier={next.modifier} type={next.type} />
          <div>
            <p className="nav-turn__dist">{formatMiles(toNext)}</p>
            {(() => {
              const road = maneuverHeadline(next.type, next.name, next.exits);
              return <p className={`nav-turn__road${road.length > 11 ? " is-long" : ""}`}>{road}</p>;
            })()}
            <p className="nav-turn__instr">{next.instruction}</p>
          </div>
        </section>
      )}

      <section className="nav-eta" aria-label="Trip progress">
        {arrived ? (
          <span>Arrived</span>
        ) : (
          <>
            <span>{formatMiles(remainingLeg)}</span>
            <span>{Math.max(1, Math.round(remainingSec / 60))}min</span>
          </>
        )}
        <strong>{etaStr}</strong>
        <em className="nav-eta__to">to {destName}</em>
      </section>

      {followPaused && (
        <button className="nav-recenter glass-overlay" onClick={() => useTripStore.getState().requestRecenter()}>
          Re-center
        </button>
      )}
      <div className="nav-controls glass-overlay" role="toolbar" aria-label="Simulation controls">
        <span className="nav-controls__label">Demo</span>
        {!started ? (
          <button className="nav-ctl nav-ctl--primary" onClick={() => setNav({ playing: true })} disabled={!!closureStopId}>
            <IconPlay /> Start
          </button>
        ) : (
          <button className="nav-ctl" onClick={() => setNav({ playing: !playing })} disabled={arrived || !!closureStopId}>
            {playing ? <IconPause /> : <IconPlay />} {playing ? "Pause" : "Resume"}
          </button>
        )}
        <button className="nav-ctl" onClick={advanceStop} disabled={arrived}>
          <IconNext /> Next stop
        </button>
        <button className="nav-ctl nav-ctl--end" onClick={endNavigation}>
          End
        </button>
      </div>

      <AnimatePresence>
        {arrived && !closureStopId && (
          <motion.section className="nav-arrive glass-overlay" role="dialog" aria-label="Arrived" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <p className="nav-arrive__kicker">{homeBound ? "Trip complete" : isLast ? `Final stop · ${target + 1} of ${trip.stops.length}` : `Arrived · stop ${target + 1} of ${trip.stops.length}`}</p>
            <h2>{homeBound ? "Welcome home" : targetStop?.parking ? `Parked · ${destName}` : destName}</h2>
            {walkMin > 0 && <p className="nav-arrive__sub">{walkMin} min walk to {placeName}</p>}
            {!isLast && schedule && <p className="nav-arrive__sub">Planned visit {trip.stops[target].plannedDurationMinutes} min · next: {afterName}</p>}
            <div className="decision__actions">
              <button className="text-btn" onClick={endNavigation}>
                {isLast ? "Back to planning" : "End trip"}
              </button>
              {!isLast && nextTarget >= 0 && (
                <button className="text-btn" onClick={simulateClosure} title="Demo event">
                  Simulate closure of next stop
                </button>
              )}
              {!isLast && (
                <GlassButton size="sm" onClick={continueFromStop}>
                  Continue to {nextTarget >= 0 ? (getPlace(trip.stops[nextTarget].placeId).shortName ?? afterName) : "Home"}
                </GlassButton>
              )}
            </div>
          </motion.section>
        )}
      </AnimatePresence>
      <ClosureAlert />
    </>
  );
}

/** Adaptive planning (design C2): the next stop will be closed → suggest an open alternative, ask first. */
function ClosureAlert() {
  const closureStopId = useTripStore((s) => s.nav?.closureStopId);
  const confirmed = useTripStore((s) => s.confirmed);
  const legIndex = useTripStore((s) => s.nav?.legIndex ?? 0);
  const { acceptClosureAlternative, dismissClosure } = useTripStore.getState();
  const [phase, setPhase] = useState<"ask" | "loading" | "offer" | "none">("ask");
  const [offer, setOffer] = useState<PlaceCandidate | null>(null);
  useEffect(() => {
    setPhase("ask");
    setOffer(null);
  }, [closureStopId]);
  if (!closureStopId || !confirmed) return null;
  const stop = confirmed.trip.stops.find((s) => s.id === closureStopId);
  if (!stop) return null;
  const place = getPlace(stop.placeId);
  const schedule = computeSchedule(confirmed.trip, confirmed.route);
  const arrive = schedule?.entries[legTarget(confirmed.trip, legIndex)]?.arriveMinutes;

  const find = async () => {
    setPhase("loading");
    try {
      const { candidates: c, places } = await requestAlternatives(stop.id, confirmed.trip);
      if (places.length) useTripStore.getState().registerLivePlaces(places);
      // Only offer places open at the expected arrival time (listed hours; unknown hours are not assumed closed).
      const open = c.find((x) => arrive === undefined || isOpenAt(getPlace(x.placeId), arrive));
      setOffer(open ?? null);
      setPhase(open ? "offer" : "none");
    } catch {
      setPhase("none");
    }
  };

  return (
    <motion.section className="nav-alert glass-overlay" role="alertdialog" aria-label="Stop closing" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}>
      {phase === "ask" && (
        <>
          <p>
            <strong>{place.name}</strong> will be closed by the time we arrive. Would you like me to find another option?
          </p>
          <p className="muted">Demo event · {place.source === "google" ? "simulated closure, not a live Google signal" : "based on demo opening hours"}</p>
          <div className="nav-alert__actions">
            <button className="nav-ctl" onClick={dismissClosure}>
              Keep stop
            </button>
            <button className="nav-ctl nav-ctl--primary" onClick={find}>
              Find open option
            </button>
          </div>
        </>
      )}
      {phase === "loading" && <p>Looking for a similar place that&apos;s open…</p>}
      {phase === "offer" && offer && (
        <>
          <p>
            <strong>{getPlace(offer.placeId).name}</strong> is open and nearby.
          </p>
          <p className="muted">{offer.reason}</p>
          <div className="nav-alert__actions">
            <button className="nav-ctl" onClick={dismissClosure}>
              Keep original
            </button>
            <button className="nav-ctl nav-ctl--primary" onClick={() => acceptClosureAlternative(offer.placeId)}>
              Go here instead
            </button>
          </div>
        </>
      )}
      {phase === "none" && (
        <>
          <p>I couldn&apos;t find an open alternative nearby{place.source === "google" ? " on Google Places" : " in the demo catalogue"}.</p>
          <div className="nav-alert__actions">
            <button className="nav-ctl nav-ctl--primary" onClick={dismissClosure}>
              Keep stop
            </button>
          </div>
        </>
      )}
    </motion.section>
  );
}
