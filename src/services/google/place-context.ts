import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { setExternalPlaceLookup } from "@/data/san-diego-places";
import type { Place } from "@/types/place";

/**
 * Request-scoped live places on the server. Google content (names, addresses…) must not be stored,
 * so the server keeps no place cache: each planning request carries the places it talks about, and
 * they are visible to getPlace() only while that request runs.
 */
const als = new AsyncLocalStorage<Map<string, Place>>();
setExternalPlaceLookup((id) => als.getStore()?.get(id));

export function withPlaces<T>(places: Place[], fn: () => Promise<T>): Promise<T> {
  return als.run(new Map(places.map((p) => [p.id, p])), fn);
}

/** Make places found during this request (search results) resolvable for the rest of it. */
export function addRequestPlaces(places: Place[]) {
  const store = als.getStore();
  if (store) for (const p of places) store.set(p.id, p);
}

export function requestPlaces(): Place[] {
  return [...(als.getStore()?.values() ?? [])];
}
