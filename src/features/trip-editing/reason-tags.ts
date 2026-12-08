/**
 * The glanceable "why this stop" row: at most three icon + 1–2 word tags under a stop.
 *
 * Chosen per stop from what the user asked for (trip memory and the request), never per destination:
 *   1. who is coming (dog, wheelchair, limited walking, kids) — the facts that decide whether the stop works;
 *   2. what was asked for (less driving, a budget, views, vegan, a patio, late hours, good ratings);
 *   3. the measured drive from the previous stop, as a filler when at most one tag applies.
 *
 * Truthfulness: a tag only states a fact the app holds. Anything not confirmed by an official source
 * or Google says so in its label ("Dogs unconfirmed", "Dogs reported") and is marked `unsure`.
 * The full sentence, sources and confidence stay in Details.
 */
import { fact, type Fact } from "@/data/facilities";
import { typicalCost } from "@/services/planning/intelligence/budget";
import type { TripContext } from "@/types/constraints";
import type { Place } from "@/types/place";
import type { TripPreferences } from "@/types/planning";
import type { TripStop } from "@/types/trip";

export type ReasonIcon = "paw" | "access" | "walk" | "people" | "car" | "wallet" | "mountain" | "leaf" | "seat" | "clock" | "star" | "check";

export type ReasonTag = {
  icon: ReasonIcon;
  /** One or two words. */
  label: string;
  /** Not confirmed by an official source or Google (reported, demo or estimated, or unknown). */
  unsure?: boolean;
  /** Spoken / hover text: the tag in a full phrase with its source. */
  title: string;
};

export type ReasonInput = {
  place: Place;
  stop: TripStop;
  context?: TripContext | null;
  preferences?: TripPreferences | null;
  /** Measured driving time to this stop from the previous one (route leg). */
  legSeconds?: number;
};

const MAX = 3;
const FOOD = new Set(["coffee", "restaurant", "italian"]);
const OCEAN = /ocean|sea|coast|cliff|sunset|bay|pier|tidepool/;

/** Where a fact came from, for the hover/spoken text. */
const sourceOf = (f: Fact) =>
  f.confidence === "verified" ? (f.sourceShort ?? "verified") : f.confidence === "reported" ? "reported, not confirmed" : f.confidence === "demo" ? "demo data" : f.confidence === "estimated" ? "estimate" : "not confirmed";
const sure = (f: Fact) => f.confidence === "verified";

function dogTag(place: Place): ReasonTag {
  const f = fact(place, "dogs");
  if (f.confidence === "unknown") return { icon: "paw", label: "Dogs unconfirmed", unsure: true, title: "Dog policy not confirmed — check before you go" };
  if (!f.ok) return { icon: "paw", label: "No dogs", unsure: !sure(f), title: `Dogs: ${f.value} (${sourceOf(f)})` };
  const offLeash = place.tags.includes("off-leash");
  if (sure(f)) return { icon: "paw", label: offLeash ? "Off-leash" : "Dog-friendly", title: `${f.value} (${sourceOf(f)})` };
  // Reported or demo: say so in the label itself, never a bare "Dog-friendly".
  return { icon: "paw", label: f.confidence === "reported" ? "Dogs reported" : "Dogs (demo)", unsure: true, title: `${f.value} (${sourceOf(f)})` };
}

/** yes / no / unconfirmed tag for one facility fact. */
function factTag(f: Fact, icon: ReasonIcon, yes: string, no: string, unknown: string): ReasonTag {
  if (f.confidence === "unknown") return { icon, label: unknown, unsure: true, title: `${f.label}: not confirmed` };
  const label = f.ok ? yes : no;
  const est = f.confidence === "estimated" ? " (est.)" : f.confidence === "demo" ? " (demo)" : f.confidence === "reported" ? " (reported)" : "";
  return { icon, label: sure(f) ? label : `${label}${est}`, unsure: !sure(f), title: `${f.label}: ${f.value} (${sourceOf(f)})` };
}

const hasViews = (p: Place) => p.category === "scenic" || p.category === "sunset" || p.tags.some((x) => /view|scenic|cliff|panoram|sunset/.test(x));

export function reasonTags({ place, stop, context, preferences, legSeconds }: ReasonInput): ReasonTag[] {
  if (stop.constraint) return []; // required stops show their own pickup / drop-off line
  const needs = context?.needs ?? {};
  const raw = (preferences?.raw ?? "").toLowerCase();
  const why = (stop.reason ?? "").toLowerCase();
  const asked = (re: RegExp) => re.test(raw) || re.test(why);
  const food = FOOD.has(place.category);
  const out: ReasonTag[] = [];
  const add = (t: ReasonTag | undefined) => {
    if (t && out.length < MAX && !out.some((o) => o.icon === t.icon)) out.push(t);
  };

  const driveMin = legSeconds !== undefined && legSeconds > 0 ? Math.max(1, Math.round(legSeconds / 60)) : undefined;
  const driveTag: ReasonTag | undefined = driveMin !== undefined ? { icon: "car", label: `${driveMin} min`, title: `${driveMin} min drive from the previous stop` } : undefined;

  // 1. Who is coming.
  if (needs.dog && !needs.serviceAnimal) add(dogTag(place));
  if (needs.wheelchair) add(factTag(fact(place, "stepFree"), "access", "Accessible", "Not accessible", "Access unconfirmed"));
  else if (needs.limitedWalking || needs.seniors)
    add(food ? factTag(fact(place, "stepFree"), "access", "Step-free", "Steps", "Access unconfirmed") : factTag(fact(place, "walking"), "walk", "Easy walking", "Steep paths", "Walking unconfirmed"));
  if (needs.toddler || needs.stroller || needs.children) {
    const f = fact(place, food ? "highChairs" : "stroller");
    if (f.confidence !== "unknown") add(factTag(f, "people", food ? "Kid-friendly" : "Stroller-OK", food ? "Not for kids" : "Rough for strollers", ""));
  }

  // 2. What was asked for. Less driving comes first: that is the reason the stop was picked.
  if (preferences?.minimizeDriving || preferences?.maxDriveMinutes || asked(/closer|too far|less driv|reduce driving/)) add(driveTag);
  if (context?.budget?.signal === "low" || asked(/\b(cheap|cheaper|budget|free|inexpensive|affordable)\b/)) {
    const c = typicalCost(place.id, context?.groupSize ?? 1);
    if (c === 0) add({ icon: "wallet", label: "Free", title: "Free entry" });
    else if (place.tags.includes("budget")) add({ icon: "wallet", label: "Budget-friendly", title: c !== undefined ? `About $${Math.round(c)}/person (demo price)` : "Lower-cost option" });
  }
  if (asked(/\b(views?|scenic|sunset|ocean views?)\b/) && hasViews(place))
    add({ icon: "mountain", label: OCEAN.test(`${place.category} ${place.tags.join(" ")}`) ? "Ocean view" : "Scenic view", title: "Known for its views" });
  if (/\b(vegan|vegetarian|plant.based)\b/.test(raw) && place.tags.includes("vegan")) add({ icon: "leaf", label: "Vegan-friendly", title: "Vegan options" });
  if (/\b(patio|outdoor|outside)\b/.test(raw) && place.tags.includes("patio")) add({ icon: "seat", label: "Outdoor patio", title: "Outdoor seating" });
  if (/\b(late|night|24.?h|all night|midnight)\b/.test(raw) && place.hours?.open24h) add({ icon: "clock", label: "Open 24h", unsure: place.source !== "google", title: `Open 24 hours (${place.source === "google" ? "Google listed hours" : "demo hours"})` });
  if (preferences?.preferHighRating && place.rating !== undefined)
    add({ icon: "star", label: `${place.rating.toFixed(1)} rating`, unsure: place.source !== "google", title: `${place.rating.toFixed(1)} rating (${place.source === "google" ? "Google" : "demo data"})` });
  if (stop.reasonKind === "user" && !out.length) add({ icon: "check", label: "You asked", title: "You asked for this place" });

  // 3. Filler: the measured drive from the previous stop, only while the row is short (keeps it one line).
  if (out.length < 2) add(driveTag);
  return out;
}
