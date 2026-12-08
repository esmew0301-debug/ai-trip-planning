"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { findPlace, getPlace } from "@/data/san-diego-places";
import { applyOperation, routePlaceIds, routeSignature, signatureOf } from "@/features/trip-editing/operations";
import { MAP_RECT, PANEL_RIGHT, RAIL_RIGHT, designPx, isPanelExpanded } from "@/features/layout";
import { along, bounds, cumulative } from "@/lib/geometry";
import { formatDurationShort } from "@/lib/time";
import { parkingFor, useTripStore } from "@/store/trip-store";
import { detailDuration, detailFocus, easeInOutCubic } from "./detail-camera";
import { availabilityText } from "@/data/parking";
import type { Coordinate } from "@/types/place";
import type { RouteLeg, Trip } from "@/types/trip";
import { escapeHtml, type Bounds, type LngLat, type MapEngine, type MarkerSpec, type Pad } from "./engine";
import { getMap, onManualCamera, setMap } from "./map-instance";

export { getMap };
export type { Pad };

/** Live Google map when a browser key is configured; otherwise the labelled offline preview. */
export const BROWSER_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY?.trim() ?? "";
const MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim() || undefined;

const legLines = (legs: RouteLeg[]): LngLat[][] => legs.map((l) => l.geometry.coordinates as LngLat[]);

/** Overview shown with no trip: La Jolla to Coronado / downtown. */
const SD_OVERVIEW: Bounds = [
  [-117.29, 32.66],
  [-117.08, 32.87],
];

export function cameraPadding(panel: boolean, rightCard: boolean, topSheet = false, leftSheet = false): Pad {
  const k = designPx();
  return {
    // The add/replace picker sits beside the panel (to x≈956 design px).
    left: (leftSheet ? 956 - MAP_RECT.x + 60 : (panel ? PANEL_RIGHT : RAIL_RIGHT) - MAP_RECT.x + 60) * k,
    // A decision toast (AI proposal / route confirmation) covers the top of the map.
    top: (topSheet ? 290 : 90) * k,
    right: (rightCard ? 490 : leftSheet ? 250 : 120) * k, // candidate labels extend right of their dot
    bottom: 70 * k,
  };
}

/** Free map area while the parking panel is open (bottom-right sheet, 40 design px wide margin). */
export function parkingPadding(panel: boolean): Pad {
  const k = designPx();
  return { ...cameraPadding(panel, false), right: 480 * k, bottom: 80 * k, top: 80 * k };
}

/**
 * Parking zoom: close enough to read the streets around the lot (≤ 17), never so far that the area is
 * lost (≥ 15), and far enough that the destination and the other lots stay inside the free area
 * around the centred lot.
 */
export function parkingZoom(target: Coordinate, keep: Coordinate[], width: number, height: number, pad: Pad): number {
  const half = Math.max(40, Math.min(width - pad.left - pad.right, height - pad.top - pad.bottom) / 2) * 0.8;
  const lat = (target.lat * Math.PI) / 180;
  const d = Math.max(60, ...keep.map((c) => Math.hypot((c.lng - target.lng) * 111320 * Math.cos(lat), (c.lat - target.lat) * 110540)));
  const fit = Math.log2((half * 40075016.686 * Math.cos(lat)) / (512 * d));
  return Math.round(Math.min(17, Math.max(15, fit)) * 100) / 100;
}

const PIN_SVG = `<svg viewBox="0 0 30 40" aria-hidden="true"><path d="M15 39C15 39 2 23.6 2 14.5 2 7 7.8 1.5 15 1.5S28 7 28 14.5C28 23.6 15 39 15 39Z" fill="currentColor" stroke="rgba(0,0,0,.35)" stroke-width="1"/><circle cx="15" cy="14.5" r="5" fill="rgba(90,0,8,.55)"/></svg>`;

const ll = (c: Coordinate): LngLat => [c.lng, c.lat];

export function MapView() {
  const el = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [styleError, setStyleError] = useState(false);
  const [mapsError, setMapsError] = useState<string | null>(null);

  const mode = useTripStore((s) => s.mode);
  const trip = useTripStore((s) => s.trip);
  const draft = useTripStore((s) => s.draft);
  const routes = useTripStore((s) => s.routes);
  const lastReadySignature = useTripStore((s) => s.lastReadySignature);
  const selectedStopId = useTripStore((s) => s.selectedStopId);
  const detail = useTripStore((s) => s.detail);
  const picker = useTripStore((s) => s.picker);
  const previewId = useTripStore((s) => s.pickerPreviewPlaceId);
  const candidates = useTripStore((s) => s.pickerCandidates);
  const parkingPlaceId = useTripStore((s) => s.parkingPlaceId);
  const parkingSpots = useTripStore((s) => s.parkingSpots);
  const placesRev = useTripStore((s) => s.placesRev);
  const fitRequest = useTripStore((s) => s.fitRequest);
  const parkingOptionId = useTripStore((s) => s.parkingOptionId);
  const parkingAvailability = useTripStore((s) => s.parkingAvailability);
  const highlightId = useTripStore((s) => s.highlightId);
  const mapView = useTripStore((s) => s.mapView);
  const [zoomTick, setZoomTick] = useState(0);
  const panel = useTripStore(isPanelExpanded);
  const navigating = mode === "SIMULATED_NAVIGATION";

  // During navigation `trip` is the confirmed, navigating trip (drafts are not allowed then).
  const T: Trip = draft?.trip ?? trip;
  const sig = routeSignature(T);
  const entry = routes[sig];

  // ——— init (once) ———
  useEffect(() => {
    if (!el.current || getMap()) return;
    const container = el.current;
    const tripNow = useTripStore.getState().trip;
    const pts = [...(tripNow.originId ? [getPlace(tripNow.originId).coordinate] : []), ...tripNow.stops.map((s) => getPlace(s.placeId).coordinate)];
    const initial: Bounds = tripNow.stops.length ? bounds(pts) : SD_OVERVIEW;
    let engine: MapEngine | null = null;
    let cancelled = false;
    const create = BROWSER_KEY
      ? import("./google-engine").then((m) =>
          m.createGoogleEngine(container, initial, {
            key: BROWSER_KEY,
            mapId: MAP_ID,
            // Shown in the Google status notice (with the exact error name), not over the map.
            onBlocker: (b) => useTripStore.setState({ mapsJsBlocker: b }),
          }),
        )
      : import("./maplibre-engine").then((m) => m.createMapLibreEngine(container, initial, () => setStyleError(true)));
    create
      .then((e) => {
        if (cancelled) return e.remove();
        engine = e;
        setMap(e);
        useTripStore.setState({ mapEngine: e.kind });
        e.onZoomEnd(() => setZoomTick((z) => z + 1));
        setReady(true);
      })
      .catch((err: Error) => setMapsError(err.message));
    return () => {
      cancelled = true;
      engine?.remove();
      setMap(null);
      setReady(false);
    };
  }, []);

  // ——— request the route for whatever itinerary is on screen (debounced for rapid edits) ———
  // Also re-runs when the cache entry disappears (e.g. Reset Demo with an unchanged itinerary).
  const hasEntry = !!entry;
  useEffect(() => {
    if (hasEntry || T.stops.length === 0) return; // empty trip: nothing to route
    const ids = routePlaceIds(T);
    const t = setTimeout(() => useTripStore.getState().ensureRoute(ids), 220);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, hasEntry]);

  // ——— route geometry ———
  useEffect(() => {
    const map = getMap();
    if (!ready || !map) return;
    if (entry?.status === "ready") {
      map.setLines("route", legLines(entry.result.legs));
      map.setLines("route-prev", []);
    } else {
      map.setLines("route", []);
      const prev = lastReadySignature && entry?.status === "loading" ? routes[lastReadySignature] : undefined;
      // While recalculating, the previous route is shown faded and dashed — never as current.
      map.setLines("route-prev", prev?.status === "ready" ? legLines(prev.result.legs) : []);
    }
    map.setRouteDimmed(navigating);
  }, [ready, entry, lastReadySignature, routes, navigating]);

  // ——— detour preview (amber) for the add/replace picker ———
  const previewTrip = (() => {
    if (!picker || !previewId) return null;
    try {
      return picker.kind === "add"
        ? applyOperation(T, { type: "ADD_STOP", placeId: previewId, position: picker.position })
        : applyOperation(T, { type: "REPLACE_STOP", stopId: picker.stopId, newPlaceId: previewId });
    } catch {
      return null;
    }
  })();
  const previewSig = previewTrip ? routeSignature(previewTrip) : null;
  const previewEntry = previewSig ? routes[previewSig] : undefined;
  useEffect(() => {
    if (!previewTrip) return;
    const ids = routePlaceIds(previewTrip);
    const t = setTimeout(() => useTripStore.getState().ensureRoute(ids), 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSig]);
  useEffect(() => {
    const map = getMap();
    if (!ready || !map) return;
    if (previewEntry?.status === "ready") {
      const cur = new Set(routePlaceIds(T).slice(1).map((to, i) => `${routePlaceIds(T)[i]}>${to}`));
      map.setLines("preview", legLines(previewEntry.result.legs.filter((l) => !cur.has(`${l.fromPlaceId}>${l.toPlaceId}`))));
    } else map.setLines("preview", []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, previewEntry, sig]);

  // ——— markers ———
  useEffect(() => {
    const map = getMap();
    if (!ready || !map) return;
    const st = useTripStore.getState();
    const specs: MarkerSpec[] = [];
    const showLabels = !panel && !navigating && !picker;
    const changed = new Set(draft?.changedStopIds ?? []);
    if (T.stops.length && T.originId) {
      const o = getPlace(T.originId).coordinate;
      specs.push({ key: "origin", lngLat: ll(o), anchor: "center", html: "<span></span>", className: "mk-origin", ariaLabel: "Home (demo origin)", z: 1 });
    }

    // Name labels: only the selected stop's while one is selected; otherwise every stop's, skipping any that would collide.
    const k0 = designPx();
    const labelBoxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const labelFits = (c: Coordinate, name: string) => {
      const q = map.project(ll(c));
      const w = name.length * 10.5 * k0;
      const b = { x0: q.x - w / 2, x1: q.x + w / 2, y0: q.y, y1: q.y + 28 * k0 };
      if (labelBoxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0)) return false;
      labelBoxes.push(b);
      return true;
    };
    const parkingMode = !!parkingPlaceId && !navigating;
    T.stops.forEach((stop, i) => {
      const p = getPlace(stop.placeId);
      // Scenic road waypoints are pass-throughs: the route shows them, no pins.
      if (p.category === "waypoint") return;
      const sel = parkingMode ? stop.placeId === parkingPlaceId : stop.id === selectedStopId;
      const dim = parkingMode ? !sel : !!selectedStopId && !sel;
      const label = sel || (showLabels && !selectedStopId && labelFits(p.coordinate, p.name)) ? `<span class="mk-label">${escapeHtml(p.name)}</span>` : "";
      specs.push({
        key: `stop:${stop.id}`,
        lngLat: [p.coordinate.lng, p.coordinate.lat],
        anchor: "bottom",
        html: `<span class="mk-pin__glow"></span>${PIN_SVG}${label}`,
        className: `mk-pin${sel ? " is-selected" : ""}${dim ? " is-dim" : ""}${changed.has(stop.id) ? " is-changed" : ""}`,
        ariaLabel: `Stop ${i + 1}: ${p.name}`,
        onClick: () => {
          const s2 = useTripStore.getState();
          s2.selectStop(stop.id, { openDetail: s2.mode !== "SIMULATED_NAVIGATION" });
        },
        z: sel ? 5 : 3,
      });
      // Assigned parking: a small quiet "P" next to its stop (outside parking mode).
      if (stop.parking && !parkingMode && (!selectedStopId || sel)) {
        const pp = getPlace(stop.parking.placeId);
        specs.push({ key: `park-set:${stop.id}`, lngLat: ll(pp.coordinate), anchor: "center", html: "P", className: "mk-parking is-assigned", ariaLabel: `Parking for ${p.name}: ${stop.parking.name}`, z: 2 });
      }
    });

    // scenic highlights: few, small, tappable (focus → "Add as Stop" in the drive card)
    if (T.scenic && !navigating && !parkingMode && !picker) {
      T.scenic.highlights.forEach((h) => {
        const on = h.id === highlightId;
        specs.push({
          key: `hl:${h.id}`,
          lngLat: ll(h.coordinate),
          anchor: "center",
          html: `<span class="mk-hl__dot"></span>${on || !panel ? `<span class="mk-hl__label">${escapeHtml(h.name)}</span>` : ""}`,
          className: `mk-hl${on ? " is-active" : ""}${highlightId && !on ? " is-dim" : ""}`,
          ariaLabel: `Scenic highlight: ${h.name}`,
          onClick: () => useTripStore.getState().focusHighlight(on ? null : h.id),
          z: on ? 6 : 3,
        });
      });
    }

    // travel-time chips along each leg; slid along the line so their boxes don't overlap pins, the origin or other chips
    if (entry?.status === "ready" && !navigating && !T.scenic && !parkingMode) {
      const k = designPx();
      type Box = { x0: number; y0: number; x1: number; y1: number };
      const pad = 4 * k;
      const taken: Box[] = [];
      T.stops.forEach((s) => {
        const pl = getPlace(s.placeId);
        const p = map.project([pl.coordinate.lng, pl.coordinate.lat]);
        const sc = s.id === selectedStopId ? 1.45 : 0.85; // selected pins are scaled up
        taken.push({ x0: p.x - 17 * sc * k, y0: p.y - 40 * sc * k, x1: p.x + 17 * sc * k, y1: p.y + 6 * k }); // pin body (anchor = tip)
        if (s.id === selectedStopId || (showLabels && !selectedStopId)) {
          const big = s.id === selectedStopId; // the selected label is drawn inside the 1.45× pin
          const lw = pl.name.length * (big ? 11.5 : 10.5) * k + 16 * k; // label under the pin (+ breathing room)
          taken.push({ x0: p.x - lw / 2, y0: p.y, x1: p.x + lw / 2, y1: p.y + (big ? 40 : 30) * k });
        }
      });
      if (T.originId) {
        const o = map.project(ll(getPlace(T.originId).coordinate));
        taken.push({ x0: o.x - 16 * k, y0: o.y - 16 * k, x1: o.x + 16 * k, y1: o.y + 16 * k });
      }
      const overlap = (a: Box, b: Box) =>
        Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + pad) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + pad);
      // With a stop selected only its own legs (in and out) keep a time chip.
      const selPlace = selectedStopId ? T.stops.find((s) => s.id === selectedStopId)?.placeId : undefined;
      entry.result.legs.forEach((leg, i) => {
        const relevant = !selPlace || leg.fromPlaceId === selPlace || leg.toPlaceId === selPlace;
        if (!relevant) return;
        const coords = leg.geometry.coordinates as [number, number][];
        const cum = cumulative(coords);
        const total = cum[cum.length - 1];
        const label = formatDurationShort(leg.durationSeconds);
        const w = (20 + label.length * 11.5) * k; // ≈ rendered chip width at 1.6rem Inter
        const h = 32 * k;
        let best = { pt: along(coords, cum, total * 0.5).point, cost: Infinity, box: null as Box | null };
        for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78, 0.15, 0.85, 0.1, 0.9]) {
          const pt = along(coords, cum, total * f).point;
          const q = map.project(pt);
          const box = { x0: q.x + 4 * k, y0: q.y - 4 * k - h, x1: q.x + 4 * k + w, y1: q.y - 4 * k };
          const cost = taken.reduce((acc, t) => acc + overlap(box, t), 0);
          if (cost < best.cost) best = { pt, cost, box };
          if (cost === 0) break;
        }
        const mid = best.pt;
        // A chip that would still sit on a pin, label or another chip is left out rather than stacked.
        if (best.cost > 0 && !selPlace) return;
        if (best.box) taken.push(best.box);
        specs.push({
          key: `chip:${i}:${leg.fromPlaceId}>${leg.toPlaceId}`,
          lngLat: mid,
          anchor: "bottom-left",
          offset: [4, -4],
          html: `${formatDurationShort(leg.durationSeconds)}`,
          className: `mk-chip${leg.status === "fixture" ? " is-fixture" : ""}`,
          ariaLabel: `Drive ${formatDurationShort(leg.durationSeconds)} from ${getPlace(leg.fromPlaceId).name} to ${getPlace(leg.toPlaceId).name}`,
          z: 2,
        });
      });
    }

    // picker candidates
    if (picker) {
      candidates.forEach((pid) => {
        const p = getPlace(pid);
        const active = pid === previewId;
        specs.push({
          key: `cand:${pid}`,
          lngLat: [p.coordinate.lng, p.coordinate.lat],
          anchor: "left",
          offset: [-14, 0],
          html: `<span class="mk-cand__dot"></span><span class="mk-cand__label">${escapeHtml(p.shortName ?? p.name)}</span>`,
          className: `mk-cand${active ? " is-active" : ""}`,
          ariaLabel: `Preview ${p.name}`,
          onClick: () => useTripStore.getState().previewPlace(pid),
          z: active ? 6 : 4,
        });
      });
    }

    // parking mode: real parking locations; the recommendation carries a small yellow star
    if (parkingMode && parkingPlaceId) {
      const { options, recommendation } = parkingFor(st, parkingPlaceId);
      options.forEach((o) => {
        const on = o.id === parkingOptionId;
        const star = o.id === recommendation?.optionId;
        const full = o.availableSpaces === 0;
        specs.push({
          key: `park:${o.id}`,
          lngLat: [o.coordinate.lng, o.coordinate.lat],
          anchor: "center",
          html: `P${star ? '<span class="mk-parking__star" aria-hidden="true">★</span>' : ""}`,
          className: `mk-parking${on ? " is-active" : ""}${parkingOptionId && !on ? " is-dim" : ""}${full ? " is-full" : ""}`,
          ariaLabel: `Parking: ${o.name} · ${availabilityText(o)}${star ? ` · ${recommendation!.label}` : ""}`,
          onClick: () => useTripStore.getState().focusParkingOption(o.id),
          z: on ? 7 : 4,
        });
      });
    }
    map.syncMarkers(specs);
    void st;
  }, [ready, T, selectedStopId, draft, panel, navigating, picker, candidates, previewId, parkingPlaceId, parkingSpots, parkingOptionId, parkingAvailability, highlightId, entry, zoomTick, placesRev]);

  // ——— walking connection (parking → place): pedestrian-route geometry only, never a straight line ———
  useEffect(() => {
    const map = getMap();
    if (!ready || !map) return;
    const st = useTripStore.getState();
    const lines: LngLat[][] = [];
    const geomOf = (destId: string, optionId: string) => parkingFor(st, destId).options.find((o) => o.id === optionId);
    if (parkingPlaceId && parkingOptionId && !navigating) {
      const o = geomOf(parkingPlaceId, parkingOptionId);
      if (o?.walkGeometry) lines.push(o.walkGeometry as LngLat[]);
    } else
      for (const stop of T.stops)
        if (stop.parking && (!selectedStopId || stop.id === selectedStopId)) {
          const o = geomOf(stop.placeId, stop.parking.optionId);
          if (o?.walkGeometry) lines.push(o.walkGeometry as LngLat[]);
        }
    map.setLines("walk", lines);
  }, [ready, T, parkingPlaceId, parkingOptionId, selectedStopId, navigating, parkingAvailability]);

  // ——— Details camera state (see the Details effect below) ———
  const viewByCamera = useRef(false);
  const detailCam = useRef<{ prev: ReturnType<MapEngine["getCamera"]>; prevView: "2d" | "3d"; moved: boolean } | null>(null);
  /** A restore in flight: opening Details again during it must remember where it is going, not a mid-flight frame. */
  const restoring = useRef<{ cam: ReturnType<MapEngine["getCamera"]>; view: "2d" | "3d"; until: number } | null>(null);
  useEffect(() => {
    const map = getMap();
    if (!ready || !map) return;
    // Any drag, rotate, tilt, wheel/pinch or button zoom by the user: keep their view when Details closes.
    const moved = () => {
      if (detailCam.current) detailCam.current.moved = true;
    };
    map.onUserCamera(moved, { zoom: true });
    return onManualCamera(moved) as () => void;
  }, [ready]);

  // ——— 2D / 3D presentation (navigation always uses the 3D follow camera) ———
  useEffect(() => {
    const map = getMap();
    if (!ready || !map || !map.supports3d) return;
    const on = mapView === "3d" || navigating;
    map.set3d(on);
    if (navigating) return; // the navigation layer owns the camera
    // Switched by the Details camera (which is already easing the tilt): don't start a second move.
    if (viewByCamera.current) {
      viewByCamera.current = false;
      return;
    }
    // A manual 2D/3D switch while Details is open: the user owns the camera now (no restore on close).
    if (detailCam.current) detailCam.current.moved = true;
    if (on) map.easeTo({ pitch: 55, duration: 450 });
    else map.easeTo({ pitch: 0, bearing: 0, duration: 450 });
  }, [ready, mapView, navigating]);

  // ——— camera ———
  const fit = useCallback(
    (force: boolean) => {
      const map = getMap();
      if (!map) return;
      const st = useTripStore.getState();
      if (st.mode === "SIMULATED_NAVIGATION") return;
      if (T.stops.length === 0) {
        map.fitBounds(SD_OVERVIEW, { padding: cameraPadding(panel, false), duration: force ? 900 : 0 });
        return;
      }
      const pts: Coordinate[] = [...(T.originId ? [getPlace(T.originId).coordinate] : []), ...T.stops.map((s) => getPlace(s.placeId).coordinate)];
      if (st.parkingPlaceId) return; // parking mode frames itself
      const decision = st.assistant.phase === "proposal" || st.mode === "ROUTE_CONFIRMATION";
      const padding = cameraPadding(panel, !!st.detail, decision, !!st.picker);
      if (!force && allVisible(map, pts, padding)) return;
      if (pts.length === 1) {
        map.easeTo({ center: ll(pts[0]), zoom: 15, padding, duration: 800 });
        return;
      }
      map.fitBounds(bounds(pts), { padding, duration: force ? 900 : 700, maxZoom: 13.5 });
    },
    [T, panel],
  );

  useEffect(() => {
    if (ready) fit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, T.id, fitRequest]);
  // Sidebar expanded ↔ collapsed: keep the user's 3D angle and view; re-frame only if a stop would be hidden.
  useEffect(() => {
    if (ready) fit(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel]);
  useEffect(() => {
    if (ready) fit(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  // AI proposal / confirmation: show the whole (changed) route below the decision toast.
  const decisionOpen = useTripStore((s) => s.assistant.phase === "proposal" || s.mode === "ROUTE_CONFIRMATION");
  useEffect(() => {
    if (ready && decisionOpen) fit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decisionOpen]);
  // Parking focus: the selected lot moves to the centre of the map area left free by the itinerary
  // panel, the parking panel, the status bar and the dock; the zoom shows the nearby streets and keeps
  // the destination on screen. The user's 3D tilt and rotation are kept (a 2D map stays flat).
  useEffect(() => {
    const map = getMap();
    if (!ready || !map || !parkingPlaceId || navigating) return;
    const dest = getPlace(parkingPlaceId).coordinate;
    const options = parkingFor(useTripStore.getState(), parkingPlaceId).options;
    const o = parkingOptionId ? options.find((x) => x.id === parkingOptionId) : undefined;
    const target = o?.coordinate ?? dest;
    const padding = parkingPadding(panel);
    const box = el.current;
    // Keep the destination and the other lots tappable (not behind a panel) around the centred lot.
    const zoom = box ? parkingZoom(target, [dest, ...options.map((x) => x.coordinate)], box.clientWidth, box.clientHeight, padding) : 16.6;
    map.easeTo({ center: ll(target), zoom, padding, bearing: map.getBearing(), pitch: map.getPitch(), duration: 650 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parkingPlaceId, parkingOptionId, ready]);
  // Leaving parking mode: back to the route overview.
  const wasParking = useRef(false);
  useEffect(() => {
    if (wasParking.current && !parkingPlaceId && ready) fit(true);
    wasParking.current = !!parkingPlaceId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parkingPlaceId]);

  // Scenic highlight focus.
  useEffect(() => {
    const map = getMap();
    const h = T.scenic?.highlights.find((x) => x.id === highlightId);
    if (!ready || !map || !h) return;
    map.easeTo({ center: ll(h.coordinate), zoom: Math.max(map.getZoom(), 14.2), padding: cameraPadding(panel, false), duration: 450 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightId, ready]);

  // Focus the selected stop (keeps a usable zoom; avoids full-map jumps).
  useEffect(() => {
    const map = getMap();
    // Parking mode frames the lot and the place itself.
    if (!ready || !map || !selectedStopId || navigating || decisionOpen || useTripStore.getState().parkingPlaceId) return;
    const open = useTripStore.getState().detail;
    if (open?.expanded && open.stopId === selectedStopId) return; // the Details camera frames it
    const stop = T.stops.find((s) => s.id === selectedStopId);
    if (!stop) return;
    const p = getPlace(stop.placeId).coordinate;
    const padding = cameraPadding(panel, !!detail);
    // Explore (3D): fly in close enough for the buildings to read; Planning (2D): keep the overview.
    if (mapView === "3d") {
      map.easeTo({ center: ll(p), zoom: Math.max(map.getZoom(), 15.3), pitch: 58, padding, duration: 700 });
      return;
    }
    if (allVisible(map, [p], padding) && map.getZoom() >= 11) return;
    map.easeTo({ center: ll(p), zoom: Math.max(map.getZoom(), 12.2), padding, duration: 700 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStopId, ready]);

  // Details camera. Opening Details on a sightseeing place (park, beach, viewpoint, museum, landmark)
  // moves the camera in ONE continuous ease: pan to the place (centred in the map area left free by
  // the itinerary panel, the details panel, the status bar and the dock), zoom to frame it, and tilt
  // into the angled 3D view (buildings on). Restaurants and cafés get a closer, flat focus. Closing
  // Details eases back to the camera from before, unless the user moved the map in between.
  const detailKey = detail?.expanded ? detail.placeId : null;
  useEffect(() => {
    const map = getMap();
    if (!ready || !map || navigating) return;
    const st = useTripStore.getState();
    if (!detailKey) {
      if (st.detail) return; // collapsed to the compact card: keep the view
      const saved = detailCam.current;
      detailCam.current = null;
      // Closed. Parking, the picker, a scenic highlight or a decision frame the map themselves.
      if (!saved || saved.moved || st.parkingPlaceId || st.picker || st.highlightId || decisionOpen) return;
      const back = saved.prevView;
      if (back !== st.mapView && map.supports3d) {
        viewByCamera.current = true;
        st.setMapView(back);
      }
      const now = map.getCamera();
      const duration = detailDuration(now.zoom - saved.prev.zoom, now.pitch - saved.prev.pitch);
      restoring.current = { cam: saved.prev, view: back, until: Date.now() + duration + 50 };
      map.easeTo({
        center: saved.prev.center,
        zoom: saved.prev.zoom,
        pitch: saved.prev.pitch,
        bearing: saved.prev.bearing,
        padding: saved.prev.padding,
        easing: easeInOutCubic,
        duration,
      });
      return;
    }
    if (st.parkingPlaceId || st.picker || decisionOpen) return;
    const place = findPlace(detailKey);
    if (!place) return;
    const now = map.getCamera();
    // Remember the planning camera once (switching places keeps the first one); a moved map starts over.
    if (!detailCam.current || detailCam.current.moved) {
      const r = restoring.current && restoring.current.until > Date.now() ? restoring.current : null;
      const prevView = r ? r.view : st.mapView;
      const prev = r ? r.cam : now;
      // A 2D planning view is flat by definition (a manual tilt switches to 3D).
      detailCam.current = { prev: prevView === "2d" && map.supports3d ? { ...prev, pitch: 0 } : prev, prevView, moved: false };
    }
    restoring.current = null;
    const f = detailFocus(place, now.zoom);
    const tilt = f.pitch !== undefined && map.supports3d;
    if (tilt && st.mapView !== "3d") {
      viewByCamera.current = true;
      map.set3d(true); // buildings rise during the tilt, not after it
      st.setMapView("3d");
    }
    const pitch = tilt ? f.pitch! : now.pitch;
    map.easeTo({
      center: ll(place.coordinate),
      zoom: f.zoom,
      pitch,
      bearing: now.bearing, // keep the user's heading (no spin)
      padding: cameraPadding(panel, true),
      easing: easeInOutCubic,
      duration: detailDuration(f.zoom - now.zoom, pitch - now.pitch),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailKey, ready]);

  // Picker results: keep the candidate markers clear of the picker sheet.
  useEffect(() => {
    const map = getMap();
    if (!ready || !map || !picker || candidates.length === 0) return;
    const pts = [...candidates.map((id) => getPlace(id).coordinate), ...T.stops.map((s) => getPlace(s.placeId).coordinate)];
    const padding = cameraPadding(panel, false, false, true);
    if (!allVisible(map, pts, padding)) map.fitBounds(bounds(pts), { padding, duration: 700, maxZoom: 13.5 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidates, !!picker, ready]);

  // Preview candidate: bring it into view.
  useEffect(() => {
    const map = getMap();
    if (!ready || !map || !previewId) return;
    const pts = [getPlace(previewId).coordinate, ...T.stops.map((s) => getPlace(s.placeId).coordinate)];
    const padding = cameraPadding(panel, false, false, true);
    if (!allVisible(map, [pts[0]], padding)) map.fitBounds(bounds(pts), { padding, duration: 700, maxZoom: 13.5 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewId]);

  return (
    <div className="map-shell">
      <div ref={el} className="map-canvas" aria-label={`${BROWSER_KEY ? "Google map" : "Offline preview map"} of San Diego with the trip route`} role="region" data-engine={BROWSER_KEY ? "google" : "maplibre"} />
      {mapsError && (
        <div className="map-error" role="alert">
          <strong>Google Maps couldn&apos;t load.</strong> {mapsError}
        </div>
      )}
      {styleError && (
        <div className="map-error" role="alert">
          The map style couldn&apos;t load (offline?). The itinerary still works; set NEXT_PUBLIC_MAP_STYLE_URL to another MapLibre style.
        </div>
      )}
    </div>
  );
}

function allVisible(map: MapEngine, pts: Coordinate[], pad: Pad): boolean {
  const { w, h } = map.size();
  return pts.every((p) => {
    const q = map.project(ll(p));
    return q.x >= pad.left && q.x <= w - pad.right && q.y >= pad.top && q.y <= h - pad.bottom;
  });
}

export { signatureOf };
