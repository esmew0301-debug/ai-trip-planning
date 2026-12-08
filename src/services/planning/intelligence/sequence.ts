/**
 * The activity structure of a request, read BEFORE any place is searched:
 * "pick up my friend at the airport, then coffee, lunch, the beach and seafood for dinner"
 * → [airport, coffee, lunch, beach, dinner(seafood)] in the order the user said them.
 *
 * Pure text analysis (no catalogue access), so the intent classifier and both planners can share it.
 */

export type ActivityKind =
  | "airport"
  | "coffee"
  | "breakfast"
  | "lunch"
  | "dinner"
  | "beach"
  | "museum"
  | "park"
  | "shopping"
  | "scenic"
  | "sunset"
  | "named";

export type ActivitySlot = {
  kind: ActivityKind;
  /** Character offset in the normalised text: the user's order. */
  at: number;
  cuisine?: string;
  /** Set for kind "named": the catalogue place the user named. */
  placeId?: string;
};

const PATTERNS: [Exclude<ActivityKind, "named">, RegExp][] = [
  ["airport", /\b(airport|pick(?:ing)? (?:\w+ ){0,3}up|pickup|drop(?:ping)? (?:\w+ ){0,3}off|drop-off)\b/],
  ["coffee", /\b(coffee|cafe|café|espresso|latte)\b/],
  ["breakfast", /\b(breakfast|brunch)\b/],
  ["lunch", /\blunch\b/],
  ["dinner", /\b(dinner|supper)\b/],
  ["beach", /\b(beach|beaches)\b/],
  ["museum", /\b(museum|museums)\b/],
  ["park", /\b(?:a|the|some) park\b|\bparks\b/],
  ["shopping", /\b(shopping|shops|mall|boutiques)\b/],
  ["sunset", /\bsunset\b/],
  ["scenic", /\b(viewpoint|lookout|scenic views?)\b/],
];

const CUISINES: [string, RegExp][] = [
  ["seafood", /\b(seafood|fish|oysters?|fish tacos)\b/],
  ["italian", /\b(italian|pasta|pizza)\b/],
  ["mexican", /\b(mexican|tacos?)\b/],
];

/** Activities in the order the user mentioned them. `named` = places already found in the text (alias + id + offset). */
export function activitySlots(text: string, named: { id: string; at: number; alias: string; airport?: boolean }[] = []): ActivitySlot[] {
  let t = text.toLowerCase();
  const slots: ActivitySlot[] = [];
  // Named places become their own slots; their words must not also count as activities ("Balboa Park" ≠ "a park").
  for (const n of named) {
    if (n.airport) slots.push({ kind: "airport", at: n.at });
    else slots.push({ kind: "named", at: n.at, placeId: n.id });
    t = t.slice(0, n.at) + " ".repeat(n.alias.length) + t.slice(n.at + n.alias.length);
  }
  for (const [kind, re] of PATTERNS) {
    if (slots.some((s) => s.kind === kind)) continue;
    const m = re.exec(t);
    if (m) slots.push({ kind, at: m.index });
  }
  // "tacos", "somewhere to eat" without lunch/dinner: still a meal stop (dinner in the evening, else lunch).
  if (!slots.some((s) => s.kind === "lunch" || s.kind === "dinner" || s.kind === "breakfast")) {
    const m = /\b(seafood|tacos?|pizza|pasta|sushi|italian|mexican|restaurant|somewhere to eat|place to eat|grab (?:a )?(?:bite|food)|eat)\b/.exec(t);
    if (m) slots.push({ kind: /\b(evening|tonight|night)\b/.test(t) ? "dinner" : "lunch", at: m.index });
  }
  slots.sort((a, b) => a.at - b.at);

  // Cuisine words attach to the meal they are said with ("seafood for dinner", "a seafood lunch"),
  // else to dinner, else to the only meal.
  const meals = slots.filter((s) => s.kind === "lunch" || s.kind === "dinner" || s.kind === "breakfast");
  for (const [cuisine, re] of CUISINES) {
    const m = re.exec(t);
    if (!m || !meals.length) continue;
    const near = meals
      .map((s) => ({ s, d: Math.abs(s.at - m.index) }))
      .filter((x) => x.d <= 28)
      .sort((a, b) => a.d - b.d)[0]?.s;
    const target = near ?? meals.find((s) => s.kind === "dinner") ?? meals[meals.length - 1];
    if (!target.cuisine) target.cuisine = cuisine;
  }
  return slots;
}

const SEQUENCE_WORDS = /\b(then|first|after that|afterwards|followed by|before|finally|and end|end with|start with)\b/;

/** The user described an itinerary step by step: keep their structure and order. */
export function isSequenced(slots: ActivitySlot[], text: string): boolean {
  return slots.length >= 4 || (slots.length >= 2 && SEQUENCE_WORDS.test(text.toLowerCase()));
}

/** A whole new plan, not an edit of the current one ("start from home, airport, coffee, lunch, beach, dinner"). */
export function isFullPlanRequest(text: string): boolean {
  const t = text.toLowerCase();
  if (/^\s*(add|replace|swap|remove|delete|move|skip|change|make|find|show|is|are|can|does|do)\b/.test(t)) return false;
  const slots = activitySlots(t);
  if (slots.length >= 3) return true;
  return slots.length >= 1 && /\b(start (?:from|at) (?:home|the hotel)|plan (?:a|my|the|our) (?:day|trip|itinerary))\b/.test(t);
}

export const SLOT_LABEL: Record<ActivityKind, string> = {
  airport: "Pickup",
  coffee: "Coffee",
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  beach: "Beach",
  museum: "Museum",
  park: "Park",
  shopping: "Shopping",
  scenic: "Viewpoint",
  sunset: "Sunset",
  named: "Stop",
};

export function slotLabel(s: ActivitySlot, purpose?: string): string {
  if (s.kind === "airport") return purpose === "dropoff" ? "Drop-off" : "Pickup";
  if (s.cuisine && (s.kind === "lunch" || s.kind === "dinner")) return `${s.cuisine[0].toUpperCase()}${s.cuisine.slice(1)} ${s.kind}`;
  return SLOT_LABEL[s.kind];
}
