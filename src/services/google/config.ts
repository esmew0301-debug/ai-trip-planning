import "server-only";

/** The server key. Read only on the server; never prefixed NEXT_PUBLIC_, never sent to the browser. */
export function serverKey(): string | undefined {
  const k = process.env.GOOGLE_MAPS_SERVER_KEY?.trim();
  return k ? k : undefined;
}

const DEFAULT_BASE = { places: "https://places.googleapis.com", routes: "https://routes.googleapis.com" } as const;

/**
 * API base URLs. GOOGLE_PLACES_BASE_URL / GOOGLE_ROUTES_BASE_URL exist ONLY so the automated
 * tests can point the server at a local mock (scripts/mock-google.mjs). When either is set the
 * UI says "mock Google endpoint", so a mock can never pass for the real service.
 */
export function googleBase(api: "places" | "routes"): string {
  const v = api === "places" ? process.env.GOOGLE_PLACES_BASE_URL : process.env.GOOGLE_ROUTES_BASE_URL;
  return (v?.trim() || DEFAULT_BASE[api]).replace(/\/$/, "");
}

export function usingMockEndpoints(): boolean {
  return Boolean(process.env.GOOGLE_PLACES_BASE_URL?.trim() || process.env.GOOGLE_ROUTES_BASE_URL?.trim());
}
