"use client";
import { useTripStore } from "@/store/trip-store";
import { getMap, noteManualCamera } from "./map-instance";

/** Small, restrained utility controls (deliberately NOT liquid-glass): zoom and a 2D / 3D switch. */
export function MapZoom() {
  const view = useTripStore((s) => s.mapView);
  const engine = useTripStore((s) => s.mapEngine);
  const setMapView = useTripStore((s) => s.setMapView);
  // The label is the CURRENT view (navigation always drives the tilted 3D camera).
  const is3d = useTripStore((s) => s.mapView === "3d" || s.mode === "SIMULATED_NAVIGATION");
  return (
    <div className="map-zoom" role="group" aria-label="Map controls">
      {engine === "maplibre" && (
        <button
          className="icon-btn map-zoom__view"
          aria-label={is3d ? "3D map on. Switch to 2D map" : "2D map on. Switch to 3D map"}
          title={is3d ? "Showing 3D · tap for 2D" : "Showing 2D · tap for 3D"}
          aria-pressed={is3d}
          data-view={is3d ? "3d" : "2d"}
          onClick={() => setMapView(view === "3d" ? "2d" : "3d")}
        >
          {is3d ? "3D" : "2D"}
        </button>
      )}
      <button className="icon-btn" aria-label="Zoom in" onClick={() => {
          noteManualCamera();
          getMap()?.zoomIn();
        }}>
        +
      </button>
      <button className="icon-btn" aria-label="Zoom out" onClick={() => {
          noteManualCamera();
          getMap()?.zoomOut();
        }}>
        −
      </button>
    </div>
  );
}
