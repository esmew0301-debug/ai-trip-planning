/**
 * Intent-first planning: exactly the activities the user asked for, in their order, with every
 * constraint (dog, parents, drive limit) applied to each stop, and a reason per stop that explains
 * the fit — with unconfirmed facts said to be unconfirmed. Runs through the real API handler.
 */
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/planning/route";
import { fact } from "@/data/facilities";
import { getPlace } from "@/data/san-diego-places";
import { roadDrive } from "@/data/drive-times";
import type { Trip } from "@/types/trip";

async function plan(input: string): Promise<{ trip: Trip; steps: string[]; recognized: string[] }> {
  const res = await POST(new Request("http://test/api/planning", { method: "POST", body: JSON.stringify({ action: "generate", input }) }));
  const j = await res.json();
  expect(j.ok, j.error).toBe(true);
  return { trip: j.proposal.trip, steps: j.proposal.steps, recognized: j.proposal.preferences.recognized };
}
const isMealPlace = (p: { category: string }) => p.category === "italian" || p.category === "restaurant";
const places = (t: Trip) => t.stops.map((s) => getPlace(s.placeId));
const dogOk = (id: string) => {
  const f = fact(getPlace(id), "dogs");
  return f.confidence !== "unknown" && f.ok === true;
};
const GENERIC = /popular|highly rated|top rated|must-see|fills your free time|nearby and fits/i;

function reasonsAreSpecific(t: Trip) {
  for (const s of t.stops) {
    expect(s.reason, getPlace(s.placeId).name).toBeTruthy();
    expect(s.reason!).not.toMatch(GENERIC);
    expect(s.reason!.length).toBeLessThanOrEqual(120); // one or two lines in the sidebar
  }
}

describe("intent-first itineraries", () => {
  it("the reported request: dog → beach first, then brunch = exactly Dog Beach → dog-friendly brunch", async () => {
    const { trip } = await plan("I will take my dog. I want to go to the beach first and then have brunch together.");
    expect(trip.stops.map((s) => s.role)).toEqual(["Beach", "Brunch"]);
    const [beach, brunch] = places(trip);
    expect(beach.category).toBe("beach");
    expect(dogOk(beach.id)).toBe(true);
    expect(fact(beach, "dogs").confidence).toBe("verified"); // official source, not a guess
    expect(isMealPlace(brunch) && brunch.tags.includes("brunch")).toBe(true);
    expect(brunch.category).not.toBe("coffee");
    expect(dogOk(brunch.id)).toBe(true);
    expect(trip.originId).toBe("home"); // Home → … → Home
    reasonsAreSpecific(trip);
    expect(trip.stops[0].reason).toMatch(/dog/i);
    expect(trip.stops[1].reason).toMatch(/dog|patio/i);
    // A third-party report is never presented as confirmed.
    if (fact(brunch, "dogs").confidence === "reported") expect(trip.stops[1].reason).toMatch(/not confirmed/i);
    // The brunch is a short hop from the beach (no backtracking across town).
    expect(roadDrive(beach.id, brunch.id)!.minutes).toBeLessThanOrEqual(12);
  });

  it("“Take my dog to the beach and then have brunch.” — two dog-compatible stops", async () => {
    const { trip } = await plan("Take my dog to the beach and then have brunch.");
    expect(trip.stops).toHaveLength(2);
    expect(trip.stops.every((s) => dogOk(s.placeId))).toBe(true);
    expect(places(trip).map((p) => p.category)[0]).toBe("beach");
  });

  it("“after” orders the activities: brunch after the beach", async () => {
    const { trip } = await plan("Have brunch after the beach with my dog.");
    expect(trip.stops.map((s) => s.role)).toEqual(["Beach", "Brunch"]);
  });

  it("“I only want to go to the beach.” — one stop", async () => {
    const { trip } = await plan("I only want to go to the beach.");
    expect(trip.stops).toHaveLength(1);
    expect(places(trip)[0].category).toBe("beach");
    reasonsAreSpecific(trip);
  });

  it("“Take my parents somewhere scenic and then have dinner.” — scenic, then dinner, easy for parents", async () => {
    const { trip } = await plan("Take my parents somewhere scenic and then have dinner.");
    expect(trip.stops.map((s) => s.role)).toEqual(["Viewpoint", "Dinner"]);
    const [view, dinner] = places(trip);
    expect(view.tags.includes("scenic") || view.category === "scenic" || view.category === "sunset").toBe(true);
    expect(isMealPlace(dinner)).toBe(true);
    reasonsAreSpecific(trip);
    expect(trip.stops.some((s) => /parents/.test(s.reason!))).toBe(true);
    // Places with confirmed steep / uneven walking are not chosen for parents.
    expect(fact(view, "walking").ok).not.toBe(false);
  });

  it("“Find a coffee shop within a 10-minute drive.” — one coffee shop within 10 minutes", async () => {
    const { trip, recognized } = await plan("Find a coffee shop within a 10-minute drive.");
    expect(trip.stops).toHaveLength(1);
    const [coffee] = places(trip);
    expect(coffee.category).toBe("coffee");
    expect(roadDrive("home", coffee.id)!.minutes).toBeLessThanOrEqual(10);
    expect(recognized.join(" ")).not.toMatch(/shopping/); // "coffee shop" is not shopping
    expect(trip.stops[0].reason).toMatch(/10-minute/);
  });

  it("“Take me to a museum, then lunch, then shopping.” — three stops in that order", async () => {
    const { trip } = await plan("Take me to a museum, then lunch, then shopping.");
    expect(trip.stops.map((s) => s.role)).toEqual(["Museum", "Lunch", "Shopping"]);
    const [museum, lunch, shop] = places(trip);
    expect(museum.category).toBe("museum");
    expect(museum.tags).not.toContain("zoo");
    expect(isMealPlace(lunch)).toBe(true);
    expect(shop.category).toBe("shopping");
    reasonsAreSpecific(trip);
  });

  it("“Take my dog to brunch.” — one pet-friendly brunch place, nothing else", async () => {
    const { trip } = await plan("Take my dog to brunch.");
    expect(trip.stops).toHaveLength(1);
    const [brunch] = places(trip);
    expect(brunch.tags).toContain("brunch");
    expect(dogOk(brunch.id)).toBe(true);
    reasonsAreSpecific(trip);
  });

  it("an open request still gets a fuller day (filling is opt-in, not the default)", async () => {
    const { trip } = await plan("Plan my whole day: beaches and coffee, explore San Diego");
    expect(trip.stops.length).toBeGreaterThan(2);
  });

  it("with a dog, beaches where dogs are banned in the daytime are never picked", async () => {
    const { trip } = await plan("Beach day with my dog");
    for (const p of places(trip).filter((x) => x.category === "beach")) expect(fact(p, "dogs").ok).toBe(true);
  });
});
