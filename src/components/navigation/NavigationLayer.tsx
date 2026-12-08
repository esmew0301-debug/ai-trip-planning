"use client";
import { useEffect, useRef } from "react";
import { RAIL_RIGHT, MAP_RECT, designPx } from "@/features/layout";
import { along, cumulative, splitAt } from "@/lib/geometry";
import { getPlace } from "@/data/san-diego-places";
import { legTarget } from "@/features/trip-editing/operations";
import { useTripStore } from "@/store/trip-store";
import type { RouteLeg } from "@/types/trip";
import { getMap } from "../map/map-instance";

/** Simulated seconds to drive a leg: real duration compressed, clamped so the demo stays watchable. */
export function simSecondsForLeg(leg: RouteLeg): number {
  return Math.min(28, Math.max(9, leg.durationSeconds / 40));
}

const legCache = new WeakMap<RouteLeg, { coords: [number, number][]; cum: number[] }>();
export function legGeom(leg: RouteLeg) {
  let g = legCache.get(leg);
  if (!g) {
    const coords = leg.geometry.coordinates as [number, number][];
    g = { coords, cum: cumulative(coords) };
    legCache.set(leg, g);
  }
  return g;
}

/**
 * Drives the simulation (requestAnimationFrame) and updates the map imperatively:
 * car marker, traveled (grey) / remaining (cyan) route, heading-up camera.
 * Nothing here re-renders React per frame except the small HUD subscribers.
 */
export function NavigationLayer() {
  const active = useTripStore((s) => s.mode === "SIMULATED_NAVIGATION");
  const bearing = useRef(0);
  const follow = useRef(true);
  const recenter = useTripStore((s) => s.recenterRequest);

  // "Re-center": back to the default follow camera after the user rotated / tilted / panned.
  useEffect(() => {
    follow.current = true;
    useTripStore.setState({ navFollowPaused: false });
  }, [recenter, active]);

  useEffect(() => {
    if (!active) return;
    const map = getMap();
    if (!map) return;
    map.setRestricted(false);
    let alive = true;
    map.onUserCamera(() => {
      if (!alive || useTripStore.getState().mode !== "SIMULATED_NAVIGATION") return;
      follow.current = false;
      useTripStore.setState({ navFollowPaused: true });
    });

    let raf = 0;
    let last = performance.now();
    let lastLines = 0;
    let linesAt = { meters: -1, leg: -1 };
    let lastCam: [number, number, number, boolean] = [0, 0, 0, false];
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const s = useTripStore.getState();
      const nav = s.nav;
      const conf = s.confirmed;
      if (!nav || !conf) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const leg = conf.route.legs[nav.legIndex];
      if (!leg) {
        raf = requestAnimationFrame(frame);
        return;
      }
      let meters = nav.meters;
      if (nav.playing && !nav.arrived && !nav.closureStopId) {
        meters = Math.min(leg.distanceMeters, meters + (leg.distanceMeters / simSecondsForLeg(leg)) * dt);
        const arrived = meters >= leg.distanceMeters - 0.5;
        s.setNav({ meters, arrived, playing: !arrived });
        // Scenic road waypoints are pass-throughs: keep driving, no arrival screen.
        const stop = conf.trip.stops[legTarget(conf.trip, nav.legIndex)];
        if (arrived && stop && getPlace(stop.placeId).category === "waypoint") s.continueFromStop();
      }
      const { coords, cum } = legGeom(leg);
      const scale = cum[cum.length - 1] / Math.max(1, leg.distanceMeters);
      const pos = along(coords, cum, meters * scale);
      const ahead = along(coords, cum, meters * scale + 25);
      const target = ahead.point[0] === pos.point[0] && ahead.point[1] === pos.point[1] ? bearing.current : ahead.bearing;
      // smooth heading (shortest arc)
      let diff = ((target - bearing.current + 540) % 360) - 180;
      if (Math.abs(diff) > 120) diff = diff * 0.5;
      bearing.current = (bearing.current + diff * Math.min(1, dt * 4) + 360) % 360;

      // Line geometry goes through the map's tile worker: refresh it a few times a second, not every frame.
      if (nav.legIndex !== linesAt.leg || (meters !== linesAt.meters && now - lastLines > 100)) {
        const [done, todo] = splitAt(coords, cum, meters * scale);
        map.setLines("nav-done", [done]);
        map.setLines("nav-todo", [todo]);
        lastLines = now;
        linesAt = { meters, leg: nav.legIndex };
      }

      let rotation = bearing.current - map.getBearing();
      // Camera: only when something moved (a paused car doesn't need a new frame).
      const moved = pos.point[0] !== lastCam[0] || pos.point[1] !== lastCam[1] || Math.abs(bearing.current - lastCam[2]) > 0.05 || !follow.current !== lastCam[3];
      if (moved) lastCam = [pos.point[0], pos.point[1], bearing.current, !follow.current];
      if (!s.detail && follow.current && moved) {
        const k = designPx();
        // Low, forward-looking 3D camera; the car sits in the lower part of the map.
        const tilt = map.supports3d;
        map.jumpTo({
          center: pos.point,
          bearing: bearing.current,
          zoom: tilt ? 16 : 14.7,
          pitch: tilt ? 55 : undefined,
          padding: { left: (RAIL_RIGHT - MAP_RECT.x + 40) * k, right: 40 * k, top: (tilt ? 470 : 260) * k, bottom: 60 * k },
        });
        // Heading-up camera: the car points up. North-up engines rotate the car instead.
        rotation = map.rotates ? 0 : bearing.current;
      }
      if (!follow.current) rotation = bearing.current - map.getBearing();
      map.setCar(pos.point, rotation);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      map.setCar(null, 0);
      map.setLines("nav-done", []);
      map.setLines("nav-todo", []);
      if (useTripStore.getState().mapView === "2d") map.resetView();
      map.setRestricted(true);
      useTripStore.getState().requestFit();
    };
  }, [active]);

  return null;
}
