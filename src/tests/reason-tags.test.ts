/** Glanceable reason tags: chosen from the request and trip memory, honest about confidence, ≤3. */
import { describe, expect, it } from "vitest";
import { getPlace } from "@/data/san-diego-places";
import { reasonTags } from "@/features/trip-editing/reason-tags";
import { emptyContext } from "@/services/planning/intelligence/preferences";
import type { TripContext } from "@/types/constraints";
import type { TripPreferences } from "@/types/planning";
import type { TripStop } from "@/types/trip";

const stop = (placeId: string, extra: Partial<TripStop> = {}): TripStop => ({ id: `s-${placeId}`, placeId, plannedDurationMinutes: 60, ...extra });
const ctx = (needs: TripContext["needs"] = {}, more: Partial<TripContext> = {}): TripContext => ({ ...emptyContext(), needs, ...more });
const prefs = (raw: string, more: Partial<TripPreferences> = {}): TripPreferences => ({ raw, interests: [], minimizeDriving: false, namedPlaceIds: [], recognized: [], ...more });
const tags = (placeId: string, c?: TripContext, p?: TripPreferences, legSeconds = 9 * 60, s?: Partial<TripStop>) =>
  reasonTags({ place: getPlace(placeId), stop: stop(placeId, s), context: c, preferences: p, legSeconds });

describe("reasonTags", () => {
  it("with a dog: the dog fact leads; an official yes on an off-leash beach is 'Off-leash'", () => {
    const t = tags("ob-dog-beach", ctx({ dog: true }), prefs("take my dog to the beach"));
    expect(t[0]).toMatchObject({ icon: "paw", label: "Off-leash" });
    expect(t[0].unsure).toBeFalsy();
  });
  it("a reported dog policy is never shown as a bare 'Dog-friendly'", () => {
    const t = tags("ob-surf-lodge", ctx({ dog: true }), prefs("dog brunch"));
    expect(t[0]).toMatchObject({ icon: "paw", label: "Dogs reported", unsure: true });
  });
  it("an unknown dog policy says 'Dogs unconfirmed'", () => {
    const t = tags("balboa-park", ctx({ dog: true }), prefs("dog"));
    expect(t[0]).toMatchObject({ label: "Dogs unconfirmed", unsure: true });
  });
  it("no dog in the trip: no dog tag, the measured drive fills in", () => {
    const t = tags("ob-dog-beach", ctx(), prefs("beach"));
    expect(t.some((x) => x.icon === "paw")).toBe(false);
    expect(t).toContainEqual(expect.objectContaining({ icon: "car", label: "9 min" }));
  });
  it("less driving: the drive time comes first", () => {
    const t = tags("balboa-park", ctx(), prefs("museums, less driving", { minimizeDriving: true }), 4 * 60);
    expect(t[0]).toMatchObject({ icon: "car", label: "4 min" });
  });
  it("matches what was asked: views, vegan, patio", () => {
    expect(tags("sunset-cliffs", ctx(), prefs("somewhere with ocean views")).map((x) => x.label)).toContain("Ocean view");
    const brunch = getPlace("ob-surf-lodge").tags.includes("patio") ? "ob-surf-lodge" : "breakfast-republic-ob";
    expect(tags(brunch, ctx(), prefs("brunch on a patio")).map((x) => x.label)).toContain("Outdoor patio");
  });
  it("at most three tags, each one or two words", () => {
    const t = tags("ob-surf-lodge", ctx({ dog: true, children: true }, { budget: { ...emptyContext().budget, signal: "low" } }), prefs("cheap brunch with ocean views on a patio, less driving", { minimizeDriving: true, preferHighRating: true }));
    expect(t.length).toBeLessThanOrEqual(3);
    for (const x of t) expect(x.label.replace(/\(.*?\)/g, "").trim().split(/\s+/).length).toBeLessThanOrEqual(2);
  });
  it("required stops get no tags (their pickup line explains them)", () => {
    expect(tags("san-airport", ctx(), prefs("pickup"), 600, { constraint: { purpose: "pickup", bufferMinutes: 15, locked: true, assumptions: [] } as never })).toEqual([]);
  });
});
