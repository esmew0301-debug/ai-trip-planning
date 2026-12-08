import type { MapEngine } from "./engine";

/**
 * The single live map engine, shared by the map view, zoom controls and navigation layer.
 * Type-only imports keep both map libraries out of the initial bundle.
 */
let instance: MapEngine | null = null;
export const getMap = () => instance;
export const setMap = (m: MapEngine | null) => {
  instance = m;
};

/** Camera moves the user asked for through on-screen controls (zoom buttons), which map events can't tell apart. */
const manual = new Set<() => void>();
export const onManualCamera = (cb: () => void) => {
  manual.add(cb);
  return () => manual.delete(cb);
};
export const noteManualCamera = () => manual.forEach((f) => f());

// Test hook (dev builds, or production builds made with NEXT_PUBLIC_E2E=1): camera assertions.
if (typeof window !== "undefined" && (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_E2E === "1"))
  Object.defineProperty(window, "__map", { get: () => instance, configurable: true });
