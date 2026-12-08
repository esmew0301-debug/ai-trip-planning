"use client";
import maplibregl from "maplibre-gl";
import { CAR_SVG, MAX_BOUNDS, markerElement, type Bounds, type LineId, type LngLat, type MapEngine, type MarkerSpec } from "./engine";

const STYLE_URL = process.env.NEXT_PUBLIC_MAP_STYLE_URL || "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

type FC = GeoJSON.FeatureCollection<GeoJSON.LineString>;
const fc = (lines: LngLat[][]): FC => ({
  type: "FeatureCollection",
  features: lines.filter((l) => l.length >= 2).map((coordinates, i) => ({ type: "Feature", properties: { i }, geometry: { type: "LineString", coordinates } })),
});

/** Recolour the basemap: near-black neutral graphite, low saturation, muted labels, quiet geography (tokens: docs/design-tokens.md). */
function restyle(map: maplibregl.Map) {
  const style = map.getStyle();
  for (const layer of style.layers ?? []) {
    const id = layer.id;
    try {
      if (layer.type === "background") map.setPaintProperty(id, "background-color", "#111318");
      else if (layer.type === "fill") {
        if (id.startsWith("water")) map.setPaintProperty(id, "fill-color", id === "water" ? "#0c0e12" : "rgba(0,0,0,0)");
        else if (id.startsWith("park") || id === "landcover") map.setPaintProperty(id, "fill-color", "#15181a");
        else if (id.startsWith("landuse")) map.setPaintProperty(id, "fill-color", id === "landuse_residential" ? "rgba(255,255,255,0.01)" : "#14161a");
        else if (id.startsWith("building")) {
          map.setPaintProperty(id, "fill-color", "#1a1c21");
          if (id === "building-top") map.setPaintProperty(id, "fill-outline-color", "#111318");
        } else if (id.startsWith("aeroway")) map.setPaintProperty(id, "fill-color", "#17191d");
      } else if (layer.type === "line") {
        if (id.startsWith("boundary")) map.setLayoutProperty(id, "visibility", "none");
        else if (id.startsWith("waterway")) map.setPaintProperty(id, "line-color", "#0c0e12");
        else if (id.includes("rail")) map.setPaintProperty(id, "line-color", "#1c1e23");
        else if (id.startsWith("aeroway")) map.setPaintProperty(id, "line-color", "#1c1e23");
        else if (id.includes("case")) map.setPaintProperty(id, "line-color", "#101215");
        else if (/(mot|trunk|pri)_fill|_mot_|_trunk_|_pri_/.test(id)) map.setPaintProperty(id, "line-color", "#3a3d44");
        else if (/sec/.test(id)) map.setPaintProperty(id, "line-color", "#2f3238");
        else if (/minor|service|path/.test(id)) map.setPaintProperty(id, "line-color", "#25272c");
      } else if (layer.type === "symbol") {
        if (id.startsWith("poi") || id === "housenumber") {
          map.setLayoutProperty(id, "visibility", "none");
          continue;
        }
        const isRoad = id.startsWith("roadname");
        map.setPaintProperty(id, "text-color", isRoad ? "#6f737b" : id.startsWith("water") ? "#565c66" : "#898e98");
        map.setPaintProperty(id, "text-halo-color", "#111318");
        map.setPaintProperty(id, "text-halo-width", 1.2);
        if ((layer.paint as Record<string, unknown> | undefined)?.["icon-color"] !== undefined) map.setPaintProperty(id, "icon-opacity", 0);
      }
    } catch {
      /* some layers reject properties — ignore */
    }
  }
}

/**
 * Extruded buildings from the tiles' own height data. Only features WITH a height are extruded
 * (OpenStreetMap height / building:levels as processed by the tile provider); the rest stay flat.
 * Heights are never invented.
 */
function addBuildings3d(map: maplibregl.Map) {
  const src = map.getStyle().layers?.find((l) => l.id === "building") as { source?: string; "source-layer"?: string } | undefined;
  if (!src?.source) return;
  map.addLayer(
    {
      id: "buildings-3d",
      type: "fill-extrusion",
      source: src.source,
      "source-layer": src["source-layer"] ?? "buildings",
      minzoom: 13,
      filter: ["has", "height"],
      layout: { visibility: "none" },
      paint: {
        "fill-extrusion-color": ["interpolate", ["linear"], ["get", "height"], 0, "#1b1e24", 60, "#22262d", 200, "#2a2f37"],
        "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13, 0, 14.5, ["get", "height"]],
        "fill-extrusion-base": ["coalesce", ["get", "min_height"], 0],
        "fill-extrusion-opacity": 0.92,
        "fill-extrusion-vertical-gradient": true,
      },
    },
    // Below labels and the route, so streets and the cyan line stay readable.
    map.getStyle().layers?.find((l) => l.type === "symbol")?.id,
  );
}

function addRouteLayers(map: maplibregl.Map) {
  for (const id of ["route", "route-prev", "preview", "nav-done", "nav-todo", "walk"]) map.addSource(id, { type: "geojson", data: fc([]) });
  const round = { "line-cap": "round", "line-join": "round" } as const;
  // Walking connection parking → destination: a quiet dotted line (pedestrian route, not a drive).
  map.addLayer({ id: "walk-line", type: "line", source: "walk", layout: round, paint: { "line-color": "#e6e8eb", "line-width": 3, "line-opacity": 0.85, "line-dasharray": [0.1, 1.8] } });
  // Route: one crisp cyan-blue line on a dark casing — no glow layers (HMI tokens --hmi-route-*).
  map.addLayer({ id: "route-prev-line", type: "line", source: "route-prev", layout: round, paint: { "line-color": "#00b8f5", "line-width": 4, "line-opacity": 0.3, "line-dasharray": [1.2, 1.6] } });
  map.addLayer({ id: "route-casing", type: "line", source: "route", layout: round, paint: { "line-color": "#06344d", "line-width": 9, "line-opacity": 0.9 } });
  map.addLayer({ id: "route-line", type: "line", source: "route", layout: round, paint: { "line-color": "#00b8f5", "line-width": 5.5 } });
  // Detour preview (a proposed change): amber, the "changed / warning" colour.
  map.addLayer({ id: "preview-casing", type: "line", source: "preview", layout: round, paint: { "line-color": "#3a2a12", "line-width": 9 } });
  map.addLayer({ id: "preview-line", type: "line", source: "preview", layout: round, paint: { "line-color": "#d59b48", "line-width": 5.5 } });
  map.addLayer({ id: "nav-done-line", type: "line", source: "nav-done", layout: round, paint: { "line-color": "#c9ccd1", "line-width": 11, "line-opacity": 0.8 } });
  map.addLayer({ id: "nav-todo-casing", type: "line", source: "nav-todo", layout: round, paint: { "line-color": "#06344d", "line-width": 15, "line-opacity": 0.9 } });
  map.addLayer({ id: "nav-todo-line", type: "line", source: "nav-todo", layout: round, paint: { "line-color": "#00b8f5", "line-width": 11 } });
}

/** Offline preview engine: OpenStreetMap data via a MapLibre style (CARTO Dark Matter by default). */
export function createMapLibreEngine(container: HTMLElement, initial: Bounds, onStyleError: () => void): Promise<MapEngine> {
  const map = new maplibregl.Map({
    container,
    style: STYLE_URL,
    bounds: initial,
    fitBoundsOptions: { padding: 80 },
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    maxZoom: 18,
    maxPitch: 70,
    minZoom: 8,
    maxBounds: MAX_BOUNDS,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
  map.on("error", (e) => {
    if (!map.isStyleLoaded() && /style|fetch/i.test(String(e.error?.message))) onStyleError();
  });
  const ro = new ResizeObserver(() => map.resize());
  ro.observe(container);
  const markers = new Map<string, maplibregl.Marker>();
  let car: maplibregl.Marker | null = null;

  const engine: MapEngine = {
    kind: "maplibre",
    rotates: true,
    project: (p) => map.project(p),
    size: () => ({ w: map.getContainer().clientWidth, h: map.getContainer().clientHeight }),
    // MapLibre treats an explicit `undefined` option as a value, so only pass what is set.
    // Keep the user's rotation when re-framing (a fit never spins the map back to north).
    fitBounds: (b, o) => map.fitBounds(b, { padding: o.padding, bearing: map.getBearing(), duration: reduced() ? 0 : (o.duration ?? 700), ...(o.maxZoom !== undefined ? { maxZoom: o.maxZoom } : {}) }),
    easeTo: (o) =>
      map.easeTo({
        ...(o.center ? { center: o.center } : {}),
        duration: reduced() ? 0 : (o.duration ?? 700),
        ...(o.zoom !== undefined ? { zoom: o.zoom } : {}),
        ...(o.padding ? { padding: o.padding } : {}),
        ...(o.pitch !== undefined ? { pitch: o.pitch } : {}),
        ...(o.bearing !== undefined ? { bearing: o.bearing } : {}),
        ...(o.easing ? { easing: o.easing } : {}),
      }),
    getCamera: () => {
      const c = map.getCenter();
      const p = map.getPadding();
      return { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: { top: p.top ?? 0, right: p.right ?? 0, bottom: p.bottom ?? 0, left: p.left ?? 0 } };
    },
    jumpTo: (o) => map.jumpTo({ center: o.center, zoom: o.zoom, bearing: o.bearing, padding: o.padding, ...(o.pitch !== undefined ? { pitch: o.pitch } : {}) }),
    resetView: () => map.easeTo({ bearing: 0, pitch: 0, duration: reduced() ? 0 : 600 }),
    supports3d: true,
    set3d: (on) => {
      if (map.getLayer("buildings-3d")) map.setLayoutProperty("buildings-3d", "visibility", on ? "visible" : "none");
      for (const id of ["building", "building-top"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "none" : "visible");
      if (on) {
        map.dragRotate.enable();
        map.touchZoomRotate.enableRotation();
        map.touchPitch.enable();
        map.keyboard.enableRotation();
      } else {
        map.dragRotate.disable();
        map.touchZoomRotate.disableRotation();
        map.touchPitch.disable();
        map.keyboard.disableRotation();
      }
    },
    getPitch: () => map.getPitch(),
    onUserCamera: (cb, o) => {
      const h = (e: { originalEvent?: unknown }) => {
        if (e.originalEvent) cb();
      };
      map.on("rotatestart", h);
      map.on("pitchstart", h);
      map.on("dragstart", h);
      if (o?.zoom) map.on("zoomstart", h); // wheel / pinch / double-click zoom
    },
    getZoom: () => map.getZoom(),
    getBearing: () => map.getBearing(),
    zoomIn: () => map.zoomIn({ duration: 300 }),
    zoomOut: () => map.zoomOut({ duration: 300 }),
    setLines: (id: LineId, lines) => (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(fc(lines)),
    setRouteDimmed: (dim) => {
      map.setPaintProperty("route-line", "line-opacity", dim ? 0.35 : 1);
      map.setPaintProperty("route-casing", "line-opacity", dim ? 0.3 : 0.9);
    },
    syncMarkers: (specs: MarkerSpec[]) => {
      const want = new Set(specs.map((s) => s.key));
      for (const [k, m] of markers)
        if (!want.has(k)) {
          m.remove();
          markers.delete(k);
        }
      for (const spec of specs) {
        const m = markers.get(spec.key);
        if (m) {
          markerElement(spec, m.getElement() as never);
          const ll = m.getLngLat();
          if (ll.lng !== spec.lngLat[0] || ll.lat !== spec.lngLat[1]) m.setLngLat(spec.lngLat);
          continue;
        }
        const el = markerElement(spec);
        markers.set(spec.key, new maplibregl.Marker({ element: el, anchor: spec.anchor, offset: spec.offset }).setLngLat(spec.lngLat).addTo(map));
      }
    },
    setCar: (pos, rotation) => {
      if (!pos) {
        car?.remove();
        car = null;
        return;
      }
      if (!car) {
        const el = document.createElement("div");
        el.className = "mk-car";
        el.innerHTML = CAR_SVG;
        car = new maplibregl.Marker({ element: el, rotationAlignment: "viewport" }).setLngLat(pos).addTo(map);
      }
      car.setLngLat(pos);
      car.setRotation(rotation);
    },
    setRestricted: (on) => map.setMaxBounds(on ? MAX_BOUNDS : null),
    onZoomEnd: (cb) => map.on("zoomend", cb),
    remove: () => {
      ro.disconnect();
      markers.forEach((m) => m.remove());
      car?.remove();
      map.remove();
    },
  };
  return new Promise((resolve) =>
    map.on("load", () => {
      restyle(map);
      addBuildings3d(map);
      addRouteLayers(map);
      resolve(engine);
    }),
  );
}
