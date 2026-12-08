import type { Interest } from "@/types/planning";
import type { Place, PlaceCategory } from "@/types/place";

/** Words the Demo planner recognises. Documented in docs/demo-guide.md. */
export const INTEREST_WORDS: Record<Interest, string[]> = {
  beach: ["beach", "beaches", "coast", "coastal", "ocean", "sea", "seaside", "shore", "sand", "surf", "waves", "tide pools"],
  scenic: ["scenic", "view", "views", "viewpoint", "lookout", "hike", "hiking", "nature", "cliffs", "panorama"],
  sunset: ["sunset", "sunsets", "golden hour", "dusk", "sundown"],
  italian: ["italian", "pasta", "pizza", "trattoria"],
  food: ["food", "eat", "eating", "lunch", "dinner", "restaurant", "restaurants", "meal", "hungry", "seafood", "brunch"],
  coffee: ["coffee", "cafe", "café", "latte", "espresso", "cappuccino", "tea"],
  shopping: ["shop", "shops", "shopping", "market", "mall", "souvenir", "souvenirs", "boutique"],
  park: ["park", "parks", "garden", "gardens", "stroll"],
  museum: ["museum", "museums", "history", "historic", "culture", "art"],
};

export const INTEREST_LABEL: Record<Interest, string> = {
  beach: "coast & beaches",
  scenic: "scenic views",
  sunset: "sunset",
  italian: "Italian food",
  food: "food",
  coffee: "coffee",
  shopping: "shopping",
  park: "parks",
  museum: "museums & history",
};

/** Does a place satisfy an interest? */
export function matchesInterest(place: Place, interest: Interest): boolean {
  const t = place.tags;
  switch (interest) {
    case "beach":
      return place.category === "beach";
    case "scenic":
      return place.category === "scenic" || place.category === "sunset" || t.includes("views");
    case "sunset":
      return place.category === "sunset" || t.includes("sunset");
    case "italian":
      return place.category === "italian";
    case "food":
      return place.category === "italian" || place.category === "restaurant";
    case "coffee":
      return place.category === "coffee";
    case "shopping":
      return place.category === "shopping";
    case "park":
      return place.category === "park" || (t.includes("park") && place.category !== "beach");
    case "museum":
      return place.category === "museum" || t.includes("museum");
  }
}

/** Category words used when the user refers to an existing stop ("the restaurant"). */
export const CATEGORY_REFS: { words: string[]; test: (p: Place) => boolean; label: string }[] = [
  { words: ["restaurant", "dinner", "lunch", "brunch", "breakfast", "food", "italian", "meal", "eat"], test: (p) => p.category === "italian" || p.category === "restaurant", label: "restaurant" },
  { words: ["coffee", "cafe", "café", "coffee shop"], test: (p) => p.category === "coffee", label: "coffee shop" },
  { words: ["beach", "cove", "coast"], test: (p) => p.category === "beach", label: "beach" },
  { words: ["sunset", "sunset spot"], test: (p) => p.category === "sunset" || p.tags.includes("sunset"), label: "sunset spot" },
  { words: ["shopping", "shop", "shops", "mall", "market"], test: (p) => p.category === "shopping", label: "shopping stop" },
  { words: ["view", "viewpoint", "scenic", "lookout", "hike"], test: (p) => p.category === "scenic" || p.category === "sunset", label: "viewpoint" },
  { words: ["park"], test: (p) => p.category === "park", label: "park" },
  { words: ["museum"], test: (p) => p.category === "museum", label: "museum" },
];

export const CATEGORY_FOR_INTEREST: Record<Interest, PlaceCategory[]> = {
  beach: ["beach"],
  scenic: ["scenic", "sunset"],
  sunset: ["sunset", "scenic", "beach"],
  italian: ["italian"],
  food: ["italian", "restaurant"],
  coffee: ["coffee"],
  shopping: ["shopping"],
  park: ["park"],
  museum: ["museum"],
};

export const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  a: 1,
  an: 1,
  two: 2,
  couple: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  half: 0.5,
};

export const ORDINALS: Record<string, number> = {
  first: 1,
  "1st": 1,
  second: 2,
  "2nd": 2,
  third: 3,
  "3rd": 3,
  fourth: 4,
  "4th": 4,
  fifth: 5,
  "5th": 5,
  sixth: 6,
  "6th": 6,
};

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-word test, tolerant of plurals. */
export function hasWord(text: string, word: string): boolean {
  return new RegExp(`(^|[^a-z])${escapeRe(word)}s?($|[^a-z])`, "i").test(text);
}
