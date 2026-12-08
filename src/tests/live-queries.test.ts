import { describe, expect, it } from "vitest";
import { extractSearchIntents } from "@/services/planning/live-queries";

const q = (s: string) => extractSearchIntents(s).map((i) => i.query);

describe("extractSearchIntents", () => {
  it("searches named places as written", () => {
    const r = extractSearchIntents("Sunset Cliffs Natural Park, La Jolla Cove and Balboa Park");
    expect(r.map((i) => i.query)).toEqual(["sunset cliffs natural park, San Diego", "la jolla cove", "balboa park, San Diego"]);
    expect(r.every((i) => i.named)).toBe(true);
    expect(r.some((i) => i.sunset)).toBe(false);
  });
  it("turns preferences into category searches and drops constraints", () => {
    expect(q("I have three hours in San Diego. I want to visit the coast, eat Italian food, and watch the sunset. Please avoid unnecessary driving.")).toEqual([
      "coastal viewpoint, San Diego",
      "Italian restaurant, San Diego",
      "sunset viewpoint, San Diego",
    ]);
    expect(q("Coffee, a museum and some shopping this morning, not too much driving.")).toEqual(["coffee shop, San Diego", "museum, San Diego", "shopping center, San Diego"]);
  });
  it("keeps arbitrary requests that are not in any list", () => {
    expect(q("Full day: beaches, a used bookstore and seafood for lunch")).toEqual(["beach, San Diego", "used bookstore, San Diego", "seafood for lunch, San Diego"]);
    expect(q("ramen in Convoy then the USS Midway")).toEqual(["ramen in convoy, San Diego", "uss midway, San Diego"]);
  });
  it("marks the sunset wish on the place where it happens", () => {
    const r = extractSearchIntents("Balboa Park, then watch the sunset at Sunset Cliffs");
    expect(r.map((i) => i.query)).toEqual(["balboa park, San Diego", "sunset cliffs, San Diego"]);
    expect(r[1].sunset).toBe(true);
  });
  it("returns nothing for requests without places", () => {
    expect(q("I have 3 hours")).toEqual([]);
    expect(q("asdf qwer")).toEqual(["asdf qwer, San Diego"]);
  });
});
