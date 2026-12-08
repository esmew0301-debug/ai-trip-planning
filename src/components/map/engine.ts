/**
 * The map engine contract. MapView, MapZoom and the navigation layer only talk to this, so the
 * live Google map and the offline MapLibre preview behave identically. Type-only: importing it
 * never pulls either map library into the first-load bundle.
 */
export type LngLat = [number, number];
export type Bounds = [[number, number], [number, number]];
/** Camera padding so the trip is never hidden under the rail / panel / detail card / orb. */
export type Pad = { left: number; top: number; right: number; bottom: number };
export type Anchor = "center" | "bottom" | "left" | "bottom-left";
export type LineId = "route" | "route-prev" | "preview" | "nav-done" | "nav-todo" | "walk";

export type MarkerSpec = {
  key: string;
  lngLat: LngLat;
  anchor: Anchor;
  offset?: [number, number];
  html: string;
  className: string;
  ariaLabel?: string;
  onClick?: () => void;
  z?: number;
};

export interface MapEngine {
  readonly kind: "google" | "maplibre";
  /** Whether the camera can rotate heading-up (Google: vector map with a Map ID). */
  readonly rotates: boolean;
  project(p: LngLat): { x: number; y: number };
  size(): { w: number; h: number };
  fitBounds(b: Bounds, o: { padding: Pad; duration?: number; maxZoom?: number }): void;
  /** `easing` maps 0..1 progress to 0..1 (default: the library's ease-out). Reduced motion → instant. */
  easeTo(o: { center?: LngLat; zoom?: number; padding?: Pad; duration?: number; pitch?: number; bearing?: number; easing?: (t: number) => number }): void;
  /** The current camera (centre as seen with the current padding), to restore it later. */
  getCamera(): { center: LngLat; zoom: number; pitch: number; bearing: number; padding?: Pad };
  /** Navigation camera (every frame). `bearing`/`pitch` are ignored if the engine can't rotate/tilt. */
  jumpTo(o: { center: LngLat; zoom: number; bearing: number; padding: Pad; pitch?: number }): void;
  /** Whether the engine can show extruded buildings from real height data. */
  readonly supports3d: boolean;
  /**
   * 3D presentation: extruded buildings (only where the tiles carry a real height), user rotate/tilt.
   * The camera pitch is set separately (easeTo / jumpTo).
   */
  set3d(on: boolean): void;
  getPitch(): number;
  /** Fires when the user rotates, tilts or drags the map (not for programmatic camera moves). */
  onUserCamera(cb: () => void, o?: { zoom?: boolean }): void;
  /** Back to north-up, untilted. */
  resetView(): void;
  getZoom(): number;
  getBearing(): number;
  zoomIn(): void;
  zoomOut(): void;
  setLines(id: LineId, lines: LngLat[][]): void;
  /** Dim the planned route while driving. */
  setRouteDimmed(dim: boolean): void;
  syncMarkers(specs: MarkerSpec[]): void;
  /** Driving car marker; rotation in degrees relative to the screen. */
  setCar(pos: LngLat | null, rotation: number): void;
  setRestricted(on: boolean): void;
  onZoomEnd(cb: () => void): void;
  remove(): void;
}

/** Allowed area: San Diego County and surroundings. */
export const MAX_BOUNDS: Bounds = [
  [-118.2, 32.3],
  [-116.4, 33.4],
];

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c]);
export const markerInner = (spec: MarkerSpec) => `<div class="${spec.className}">${spec.html}</div>`;
export const CAR_SVG = `<svg viewBox="0 0 40 46" aria-hidden="true"><path d="M20 2 37 42 20 33 3 42Z" fill="#3e6ae1" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`;

/** Create or update the DOM element for a marker (shared by both engines). */
export function markerElement(spec: MarkerSpec, existing?: HTMLElement & { __onClick?: () => void; __spec?: MarkerSpec }) {
  if (existing) {
    const prev = existing.__spec!;
    if (prev.html !== spec.html || prev.className !== spec.className) existing.innerHTML = markerInner(spec);
    if (spec.ariaLabel && prev.ariaLabel !== spec.ariaLabel) existing.setAttribute("aria-label", spec.ariaLabel);
    existing.style.zIndex = String(spec.z ?? 1);
    existing.__onClick = spec.onClick;
    existing.__spec = spec;
    return existing;
  }
  const e = document.createElement(spec.onClick ? "button" : "div") as HTMLElement & { __onClick?: () => void; __spec?: MarkerSpec };
  e.className = "mk";
  e.innerHTML = markerInner(spec);
  if (spec.ariaLabel) e.setAttribute("aria-label", spec.ariaLabel);
  if (spec.onClick) {
    e.setAttribute("type", "button");
    e.addEventListener("click", (ev) => {
      ev.stopPropagation();
      e.__onClick?.();
    });
  } else e.setAttribute("aria-hidden", spec.ariaLabel ? "false" : "true");
  e.__onClick = spec.onClick;
  e.__spec = spec;
  e.style.zIndex = String(spec.z ?? 1);
  return e;
}
