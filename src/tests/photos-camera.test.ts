/**
 * Real destination photos: a catalogue place takes Google photos only from the ONE Google place that
 * is the same business (name + within 150 m). And the Details camera rules (2D → 3D for sightseeing).
 */
import { describe, expect, it } from "vitest";
import { getPlace } from "@/data/san-diego-places";
import { matchGooglePlace } from "@/services/google/match";
import type { GPlace } from "@/services/google/places";
import { detailDuration, detailFocus, easeInOutCubic } from "@/components/map/detail-camera";

const g = (id: string, name: string, lat: number, lng: number, types?: string[]): GPlace => ({ id, displayName: { text: name }, location: { latitude: lat, longitude: lng }, ...(types ? { types, primaryType: types[0] } : {}) });

describe("matchGooglePlace", () => {
  const mitchs = getPlace("mitchs-seafood");
  const { lat, lng } = mitchs.coordinate;

  it("matches the same business at the same spot", () => {
    const m = matchGooglePlace(mitchs, [g("exact", "Mitch's Seafood", lat + 0.0002, lng)]);
    expect(m?.place.id).toBe("exact");
    expect(m!.distanceMeters).toBeLessThan(150);
  });

  it("rejects the same name 2 km away (another branch / wrong pin)", () => {
    expect(matchGooglePlace(mitchs, [g("far", "Mitch's Seafood", lat + 0.018, lng)])).toBeUndefined();
  });

  it("rejects a different business 40 m away", () => {
    expect(matchGooglePlace(mitchs, [g("neighbor", "Harbor Fish Tacos", lat + 0.00036, lng)])).toBeUndefined();
  });

  it("picks the real one among decoys, whatever the result order", () => {
    const m = matchGooglePlace(mitchs, [g("neighbor", "Harbor Fish Tacos", lat + 0.00036, lng), g("far", "Mitch's Seafood", lat + 0.018, lng), g("exact", "Mitchs Seafood", lat, lng)]);
    expect(m?.place.id).toBe("exact");
  });

  it("never gives a park a neighbouring restaurant's photos when the names overlap", () => {
    const oldTown = getPlace("old-town");
    const c = oldTown.coordinate;
    expect(matchGooglePlace(oldTown, [g("cafe", "Old Town Mexican Cafe", c.lat - 0.0003, c.lng, ["mexican_restaurant", "restaurant", "food"])])).toBeUndefined();
    expect(matchGooglePlace(oldTown, [g("cafe", "Old Town Mexican Cafe", c.lat - 0.0003, c.lng, ["mexican_restaurant", "restaurant"]), g("park", "Old Town San Diego State Historic Park", c.lat + 0.0002, c.lng, ["state_park", "park", "tourist_attraction"])])?.place.id).toBe("park");
  });

  it("a restaurant only matches a place to eat", () => {
    const m = getPlace("mitchs-seafood");
    expect(matchGooglePlace(m, [g("shop", "Mitch's Seafood", m.coordinate.lat, m.coordinate.lng, ["fish_store", "store"])])).toBeUndefined();
    expect(matchGooglePlace(m, [g("ok", "Mitch's Seafood", m.coordinate.lat, m.coordinate.lng, ["seafood_restaurant", "restaurant"])])?.place.id).toBe("ok");
  });

  it("ignores generic words but needs the distinctive ones", () => {
    const james = getPlace("james-coffee");
    const c = james.coordinate;
    expect(matchGooglePlace(james, [g("ok", "James Coffee Co", c.lat, c.lng)])?.place.id).toBe("ok");
    expect(matchGooglePlace(james, [g("no", "Coffee Bar", c.lat, c.lng)])).toBeUndefined();
  });
});

describe("Details camera", () => {
  it("tilts into 3D for sightseeing places, zoom by size", () => {
    const oldTown = detailFocus(getPlace("old-town"), 11);
    const balboa = detailFocus(getPlace("balboa-park"), 11);
    const pier = detailFocus(getPlace("ocean-beach-pier"), 11);
    for (const f of [oldTown, balboa, pier]) {
      expect(f.pitch).toBeGreaterThanOrEqual(50);
      expect(f.pitch).toBeLessThanOrEqual(60);
      expect(f.zoom).toBeGreaterThanOrEqual(15);
      expect(f.zoom).toBeLessThanOrEqual(17);
    }
    expect(balboa.zoom).toBeLessThan(oldTown.zoom); // a large park is framed wider
    expect(oldTown.zoom).toBeLessThanOrEqual(pier.zoom);
  });

  it("restaurants and cafés: closer flat focus, tilt unchanged", () => {
    for (const id of ["mitchs-seafood", "james-coffee", "old-town-mexican-cafe"]) {
      const f = detailFocus(getPlace(id), 12);
      expect(f.pitch).toBeUndefined();
      expect(f.zoom).toBeGreaterThan(12);
      expect(f.zoom).toBeLessThanOrEqual(17);
    }
    expect(detailFocus(getPlace("mitchs-seafood"), 16.8).zoom).toBe(16.8); // never zooms out
  });

  it("one smooth move of 700–1100 ms", () => {
    expect(detailDuration(0, 0)).toBe(700);
    expect(detailDuration(-6, 56)).toBe(1100);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
  });
});
