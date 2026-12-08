"use client";
/// <reference types="google.maps" />
import { mapsJsBlocker, type GoogleBlocker } from "@/services/google/errors";
import { CAR_SVG, MAX_BOUNDS, markerElement, type Anchor, type Bounds, type LineId, type LngLat, type MapEngine, type MarkerSpec, type Pad } from "./engine";

/**
 * Live engine: Google Maps JavaScript API with the browser key (restricted to this site and to
 * Maps JavaScript API). Pins, chips and the car are HTML overlays, so the design's markers are kept
 * exactly; routes are Google polylines. Google's logo and terms stay visible (required).
 *
 * Zoom: MapLibre's zoom z shows the same scale as Google's z + 1, so the app's camera numbers
 * (written for the preview) are converted here.
 */

const Z = 1;

declare global {
  interface Window {
    gm_authFailure?: () => void;
    __gmLoad?: Promise<void>;
    __gmInit?: () => void;
  }
}

/** Dark style matched to the palette sampled from the design (used when no cloud Map ID is set). */
const DARK_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#111318" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#898e98" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#111318" }] },
  { featureType: "administrative", elementType: "geometry", stylers: [{ visibility: "off" }] },
  { featureType: "poi", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "poi.business", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#15181a" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "landscape.man_made", elementType: "geometry", stylers: [{ color: "#1a1c21" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#25272c" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#101215" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#2f3238" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#3a3d44" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#6f737b" }] },
  { featureType: "road.local", elementType: "labels", stylers: [{ visibility: "simplified" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0c0e12" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#565c66" }] },
];

type Stroke = { color: string; weight: number; opacity: number; z: number; dashed?: boolean };
const LINE_STYLES: Record<LineId, Stroke[]> = {
  // Same as the MapLibre layers: crisp cyan-blue route on a dark casing, no glow; amber detour preview.
  "route-prev": [{ color: "#00b8f5", weight: 4, opacity: 0.3, z: 1, dashed: true }],
  route: [
    { color: "#06344d", weight: 9, opacity: 0.9, z: 3 },
    { color: "#00b8f5", weight: 5.5, opacity: 1, z: 4 },
  ],
  preview: [
    { color: "#3a2a12", weight: 9, opacity: 1, z: 5 },
    { color: "#d59b48", weight: 5.5, opacity: 1, z: 6 },
  ],
  "nav-done": [{ color: "#c9ccd1", weight: 11, opacity: 0.8, z: 7 }],
  walk: [{ color: "#e6e8eb", weight: 3, opacity: 0.85, z: 5, dashed: true }],
  "nav-todo": [
    { color: "#06344d", weight: 15, opacity: 0.9, z: 8 },
    { color: "#00b8f5", weight: 11, opacity: 1, z: 9 },
  ],
};

/** Loads the Maps JavaScript API once. Reports Google's exact error name (e.g. RefererNotAllowedMapError). */
export function loadGoogleMaps(key: string, onBlocker: (b: GoogleBlocker) => void): Promise<void> {
  // Google reports key problems on the console by name; capture the name so the UI can say what to fix.
  let lastName: string | null = null;
  const orig = console.error;
  console.error = (...args: unknown[]) => {
    const m = /Google Maps JavaScript API error: (\w+)/.exec(args.map(String).join(" "));
    if (m) {
      lastName = m[1];
      onBlocker(mapsJsBlocker(lastName));
    }
    orig.apply(console, args as []);
  };
  window.gm_authFailure = () => onBlocker(mapsJsBlocker(lastName));
  if (typeof window.google?.maps?.importLibrary === "function") return Promise.resolve();
  window.__gmLoad ??= new Promise<void>((resolve, reject) => {
    window.__gmInit = () => resolve();
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__gmInit&language=en&region=US`;
    s.async = true;
    s.onerror = () => {
      window.__gmLoad = undefined;
      onBlocker(mapsJsBlocker("script"));
      reject(new Error("Maps JavaScript API script failed to load"));
    };
    document.head.appendChild(s);
  });
  return window.__gmLoad;
}

const ANCHOR: Record<Anchor, [string, string]> = {
  center: ["-50%", "-50%"],
  bottom: ["-50%", "-100%"],
  left: ["0%", "-50%"],
  "bottom-left": ["0%", "-100%"],
};

export async function createGoogleEngine(container: HTMLElement, initial: Bounds, opts: { key: string; mapId?: string; onBlocker: (b: GoogleBlocker) => void }): Promise<MapEngine> {
  // After an authentication failure Google tears the map down; every later call becomes a no-op.
  let dead = false;
  await loadGoogleMaps(opts.key, (b) => {
    dead = true;
    opts.onBlocker(b);
  });
  const { Map: GMap, OverlayView, Polyline } = (await google.maps.importLibrary("maps")) as google.maps.MapsLibrary;
  const { LatLngBounds } = (await google.maps.importLibrary("core")) as google.maps.CoreLibrary;
  const toBounds = (b: Bounds) => new LatLngBounds({ lng: b[0][0], lat: b[0][1] }, { lng: b[1][0], lat: b[1][1] });
  const restriction = { latLngBounds: toBounds(MAX_BOUNDS), strictBounds: false };

  const map = new GMap(container, {
    ...(opts.mapId ? { mapId: opts.mapId, colorScheme: "DARK" as google.maps.ColorScheme } : { styles: DARK_STYLE, backgroundColor: "#111318" }),
    disableDefaultUI: true,
    clickableIcons: false,
    gestureHandling: "greedy",
    keyboardShortcuts: false,
    isFractionalZoomEnabled: true,
    minZoom: 8 + Z,
    maxZoom: 19,
    restriction,
  });
  map.fitBounds(toBounds(initial), 80);

  // ——— HTML overlay for pins, chips, candidates, parking and the car ———
  type El = HTMLElement & { __spec?: MarkerSpec; __onClick?: () => void };
  const markers = new Map<string, El>();
  let car: { el: HTMLElement; pos: LngLat; rot: number } | null = null;
  class Layer extends OverlayView {
    root = document.createElement("div");
    onAdd() {
      this.root.style.position = "absolute";
      this.getPanes()!.overlayMouseTarget.appendChild(this.root);
    }
    onRemove() {
      this.root.remove();
    }
    place(el: HTMLElement, ll: LngLat, anchor: Anchor, offset: [number, number] = [0, 0], rot = 0) {
      const p = this.getProjection()?.fromLatLngToDivPixel({ lng: ll[0], lat: ll[1] });
      if (!p) return;
      const [ax, ay] = ANCHOR[anchor];
      el.style.transform = `translate(${p.x + offset[0]}px, ${p.y + offset[1]}px) translate(${ax}, ${ay})${rot ? ` rotate(${rot}deg)` : ""}`;
    }
    draw() {
      for (const el of markers.values()) {
        const s = el.__spec!;
        this.place(el, s.lngLat, s.anchor, s.offset);
      }
      if (car) this.place(car.el, car.pos, "center", [0, 0], car.rot);
    }
  }
  const layer = new Layer();
  layer.setMap(map);

  const lines = new Map<LineId, google.maps.Polyline[]>();
  let dimmed = false;
  const ready = new Promise<void>((resolve) => {
    const tick = () => (layer.getProjection() ? resolve() : setTimeout(tick, 50));
    google.maps.event.addListenerOnce(map, "idle", tick);
  });

  const padCenter = (pad?: Pad) => (pad ? { dx: (pad.right - pad.left) / 2, dy: (pad.bottom - pad.top) / 2 } : { dx: 0, dy: 0 });
  const zoomListeners: (() => void)[] = [];
  google.maps.event.addListener(map, "idle", () => zoomListeners.forEach((f) => f()));

  const engine: MapEngine = {
    kind: "google",
    rotates: Boolean(opts.mapId),
    project: (p) => {
      const q = layer.getProjection()?.fromLatLngToContainerPixel({ lng: p[0], lat: p[1] });
      return q ? { x: q.x, y: q.y } : { x: -1e4, y: -1e4 };
    },
    size: () => ({ w: container.clientWidth, h: container.clientHeight }),
    fitBounds: (b, o) => {
      map.fitBounds(toBounds(b), o.padding);
      if (o.maxZoom !== undefined) {
        const max = o.maxZoom + Z;
        google.maps.event.addListenerOnce(map, "idle", () => {
          if ((map.getZoom() ?? 0) > max) map.setZoom(max);
        });
      }
    },
    easeTo: (o) => {
      map.moveCamera({ center: o.center ? { lng: o.center[0], lat: o.center[1] } : map.getCenter(), zoom: o.zoom !== undefined ? o.zoom + Z : map.getZoom() });
      const { dx, dy } = padCenter(o.padding);
      if (dx || dy) map.panBy(dx, dy);
    },
    jumpTo: (o) => {
      map.moveCamera({ center: { lng: o.center[0], lat: o.center[1] }, zoom: o.zoom + Z, heading: opts.mapId ? o.bearing : 0 });
      const { dx, dy } = padCenter(o.padding);
      if (dx || dy) {
        // Offset in screen space (works with a rotated heading too).
        const proj = layer.getProjection();
        const c = proj?.fromLatLngToContainerPixel(map.getCenter()!);
        if (proj && c) {
          const ll = proj.fromContainerPixelToLatLng(new google.maps.Point(c.x + dx, c.y + dy));
          if (ll) map.moveCamera({ center: ll });
        }
      }
    },
    resetView: () => map.moveCamera({ heading: 0, tilt: 0 }),
    // Google's vector map can tilt, but its building heights are Google's own rendering; 3D tiles
    // (Photorealistic) are a separate product — see docs. Here: tilt only with a Map ID.
    supports3d: false,
    set3d: () => {},
    getPitch: () => map.getTilt() ?? 0,
    onUserCamera: (cb) => {
      map.addListener("dragstart", cb);
    },
    getCamera: () => {
      const c = map.getCenter();
      return { center: [c?.lng() ?? 0, c?.lat() ?? 0], zoom: (map.getZoom() ?? 10) - Z, pitch: map.getTilt() ?? 0, bearing: map.getHeading() ?? 0 };
    },
    getZoom: () => (map.getZoom() ?? 10) - Z,
    getBearing: () => map.getHeading() ?? 0,
    zoomIn: () => map.setZoom((map.getZoom() ?? 10) + 1),
    zoomOut: () => map.setZoom((map.getZoom() ?? 10) - 1),
    setLines: (id, coords) => {
      const old = lines.get(id) ?? [];
      const styles = LINE_STYLES[id];
      const want = coords.filter((c) => c.length >= 2);
      const next: google.maps.Polyline[] = [];
      want.forEach((coords, i) => {
        const path = coords.map(([lng, lat]) => new google.maps.LatLng(lat, lng));
        styles.forEach((st, j) => {
          const idx = i * styles.length + j;
          const existing = old[idx];
          if (existing) {
            existing.setPath(path);
            next.push(existing);
            return;
          }
          const pl = new Polyline({
              map,
              path,
              clickable: false,
              zIndex: st.z,
              strokeColor: st.color,
              strokeWeight: st.weight,
              strokeOpacity: st.dashed ? 0 : st.opacity,
              icons: st.dashed ? [{ icon: { path: "M 0,-1 0,1", strokeOpacity: st.opacity, strokeColor: st.color, scale: 3 }, offset: "0", repeat: "14px" }] : undefined,
            });
          next.push(pl);
        });
      });
      old.slice(next.length).forEach((pl) => pl.setMap(null));
      lines.set(id, next);
      if (id === "route") engine.setRouteDimmed(dimmed);
    },
    setRouteDimmed: (dim) => {
      dimmed = dim;
      const pls = lines.get("route") ?? [];
      pls.forEach((pl, k) => {
        const st = LINE_STYLES.route[k % LINE_STYLES.route.length];
        pl.setOptions({ strokeOpacity: dim ? (st.weight > 10 ? 0 : st.opacity * 0.35) : st.opacity });
      });
    },
    syncMarkers: (specs) => {
      const want = new Set(specs.map((s) => s.key));
      for (const [k, el] of markers)
        if (!want.has(k)) {
          el.remove();
          markers.delete(k);
        }
      for (const spec of specs) {
        const existing = markers.get(spec.key);
        const el = markerElement(spec, existing) as El;
        if (!existing) {
          el.style.position = "absolute";
          el.style.left = "0";
          el.style.top = "0";
          OverlayView.preventMapHitsAndGesturesFrom(el);
          layer.root.appendChild(el);
          markers.set(spec.key, el);
        }
      }
      layer.draw();
    },
    setCar: (pos, rotation) => {
      if (!pos) {
        car?.el.remove();
        car = null;
        return;
      }
      if (!car) {
        const el = document.createElement("div");
        el.className = "mk-car";
        el.innerHTML = CAR_SVG;
        el.style.position = "absolute";
        el.style.left = "0";
        el.style.top = "0";
        el.style.zIndex = "20";
        layer.root.appendChild(el);
        car = { el, pos, rot: rotation };
      }
      car.pos = pos;
      car.rot = rotation;
      layer.draw();
    },
    setRestricted: (on) => map.setOptions({ restriction: on ? restriction : null }),
    onZoomEnd: (cb) => zoomListeners.push(cb),
    remove: () => {
      layer.setMap(null);
      lines.forEach((ls) => ls.forEach((l) => l.setMap(null)));
      google.maps.event.clearInstanceListeners(map);
      container.innerHTML = "";
    },
  };
  await Promise.race([ready, new Promise((r) => setTimeout(r, 8000))]);
  // Guard every call: a dead (auth-failed) map must never throw into the React tree.
  const safe = Object.fromEntries(
    Object.entries(engine).map(([k, v]) =>
      typeof v === "function"
        ? [
            k,
            (...args: unknown[]) => {
              if (dead && k !== "remove" && k !== "project" && k !== "size" && k !== "getZoom" && k !== "getBearing") return undefined;
              try {
                return (v as (...a: unknown[]) => unknown)(...args);
              } catch (e) {
                if (!dead) console.warn(`[google-engine] ${k}:`, e);
                return undefined;
              }
            },
          ]
        : [k, v],
    ),
  ) as unknown as MapEngine;
  return safe;
}
