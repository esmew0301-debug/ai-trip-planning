"use client";
import { useEffect, useState } from "react";
import { useTripStore } from "@/store/trip-store";
import { IconBattery, IconBluetooth, IconLock, IconSignal } from "../icons";

function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Vehicle status bar. Values are simulated (labelled in docs); the clock is the device clock. */
export function StatusBar() {
  const now = useClock();
  const driving = useTripStore((s) => s.mode === "SIMULATED_NAVIGATION" && !!s.nav && (s.nav.playing || s.nav.meters > 0) && !s.nav.arrived);
  const gear = driving ? "D" : "P";
  const time = now ? now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "";
  return (
    <header className="status-bar" aria-label="Vehicle status (simulated)">
      <div className="status-bar__left">
        <IconLock className="sb-icon" />
        <IconBluetooth className="sb-icon" />
        <span className="sb-signal">
          <span className="sb-signal__label">4G</span>
          <IconSignal className="sb-icon sb-icon--signal" />
        </span>
        <span className="sb-alert" title="Vehicle notice (simulated)" aria-label="Vehicle notice (simulated)">
          !
        </span>
        <div className="sb-gears" role="img" aria-label={`Gear ${gear}`}>
          {(["P", "R", "N", "D"] as const).map((g) => (
            <span key={g} className={g === gear ? "is-active" : ""}>
              {g}
            </span>
          ))}
        </div>
        <span className="sb-battery">
          <IconBattery className="sb-icon sb-icon--battery" />
          60%
        </span>
      </div>
      <div className="status-bar__right">
        <span>17 °C</span>
        <span suppressHydrationWarning>{time}</span>
      </div>
    </header>
  );
}
