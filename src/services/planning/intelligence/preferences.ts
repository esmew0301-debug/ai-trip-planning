/**
 * PreferenceManager — turns what the user says into structured, active-trip memory (TripContext).
 *
 * Rules it follows:
 * - Budgets are PER PERSON by default. "$200 total" / "for all of us" is split across the group and
 *   the assumption is stated. Individual budgets ("Person A has $40") are tracked per traveler.
 * - Budget words ("low budget", "affordable", "luxury") are preference signals, never dollar amounts.
 * - Obligations (airport pickup, drop-off, catching a flight) become required, locked stops, kept
 *   apart from optional recommendations. Missing essentials are recorded as open questions.
 * - Follow-ups merge into the existing memory; nothing the user said earlier is dropped silently.
 */
import type { BudgetSignal, MealKind, RequiredStop, Traveler, TripContext } from "@/types/constraints";

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1 };
const num = (t: string) => (/^\d+$/.test(t) ? parseInt(t, 10) : NUM[t]);

export function emptyContext(): TripContext {
  return {
    groupSize: 1,
    travelers: [],
    budget: { currency: "USD", sharedSplit: "equal" },
    firstTimeVisitor: false,
    interests: [],
    mustVisit: [],
    avoid: [],
    accepted: [],
    requiredStops: [],
    meals: { include: [], skip: [] },
    assumptions: [],
    openQuestions: [],
  };
}

/** "2 pm", "2:30pm", "14:00", "noon" → minutes after midnight. */
export function parseClock(text: string): number | undefined {
  const t = text.toLowerCase();
  if (/\bnoon\b/.test(t)) return 12 * 60;
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/.exec(t);
  if (m) {
    let h = parseInt(m[1], 10) % 12;
    if (m[3].startsWith("p")) h += 12;
    return h * 60 + (m[2] ? parseInt(m[2], 10) : 0);
  }
  const h24 = /\b(?:at|by|around)\s+([01]?\d|2[0-3]):([0-5]\d)\b/.exec(t);
  if (h24) return parseInt(h24[1], 10) * 60 + parseInt(h24[2], 10);
  return undefined;
}

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export type ParsedContext = {
  context: TripContext;
  /** What was understood, for the planner's explanation lines. */
  recognized: string[];
  /** Did the text change anything in memory? */
  changed: boolean;
};

const BUDGET_WORDS: [BudgetSignal, RegExp][] = [
  ["low", /\b(low|tight|small|limited|student)[- ]budget\b|\bbudget[- ]friendly\b|\bon a budget\b|\b(cheap|cheaply|affordable|inexpensive|free stuff|save money|not spend much|don'?t want to spend much)\b/],
  ["moderate", /\b(moderate|medium|mid[- ]range|reasonable) budget\b|\bmid[- ]range\b/],
  ["luxury", /\b(luxury|luxurious|splurge|fancy|high[- ]end|upscale|no budget limit|money is no object)\b/],
];

/**
 * Parse `text` and merge it into `prev` (or a fresh context). Pure.
 * `placeIdFor` resolves "the airport" etc. to catalogue ids (injected to keep this module data-free).
 */
export function parseContext(text: string, prev: TripContext | undefined, placeIdFor: (kind: "airport") => string | undefined): ParsedContext {
  const t = text.toLowerCase().replace(/[’']/g, "'");
  const ctx: TripContext = structuredClone(prev ?? emptyContext());
  const recognized: string[] = [];
  let changed = false;
  const set = <K extends keyof TripContext>(k: K, v: TripContext[K]) => {
    ctx[k] = v;
    changed = true;
  };

  // —— group size ——
  let size: number | undefined;
  const g =
    /\b(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?:of us|people|persons|travell?ers|friends|adults|guests|in our group|of my friends)\b/.exec(t) ??
    /\b(?:we(?:'re| are)|there are|group of|party of)\s+(\d+|two|three|four|five|six|seven|eight|nine|ten)\b/.exec(t);
  if (g) size = num(g[1]);
  else if (/\b(me and my|my (?:partner|wife|husband|girlfriend|boyfriend)|the two of us|a couple)\b/.test(t)) size = 2;
  else if (/\b(just me|solo|by myself|alone)\b/.test(t)) size = 1;

  // "two adults and two kids", "2 adults, a toddler"
  const ad = /\b(\d+|one|two|three|four|five|six)\s+adults?\b/.exec(t);
  const kd = /\b(\d+|one|two|three|four|five|six|a)\s+(?:kids?|children|child|toddlers?|babies|baby)\b/.exec(t);
  if (ad || kd) size = (ad ? num(ad[1]) : 0) + (kd ? num(kd[1]) : 0) || size;

  // —— individual budgets: "Person A has $40", "Maya can spend $80" ——
  const indiv = [...text.matchAll(/\b(person [a-z]|[A-Z][a-z]+)\s+(?:has|have|can spend|budget(?: is)?|with)\s+(?:a budget of\s+|up to\s+|about\s+)?\$\s?(\d+)/gi)];
  if (indiv.length >= 1 && !/\bper person\b/i.test(indiv[0][0])) {
    const travelers: Traveler[] = indiv.map((m, i) => ({
      id: `t${i + 1}`,
      name: m[1].replace(/^person ([a-z])$/i, (_, l: string) => `Person ${l.toUpperCase()}`),
      budgetAmount: parseInt(m[2], 10),
      currency: "USD",
      preferences: [],
    }));
    set("travelers", travelers);
    size = Math.max(size ?? 0, travelers.length);
    recognized.push(`individual budgets: ${travelers.map((x) => `${x.name} $${x.budgetAmount}`).join(", ")}`);
  }
  // A pickup implies at least the driver plus the person picked up.
  const pickupMatch = /\b(pick(?:ing)? up|pickup|collect|meet)\b[^.]*?\b(airport|san|flight|terminal|lindbergh)\b/.test(t) || /\bairport pick ?up\b/.test(t);
  if (size === undefined && pickupMatch && /\b(my|a) (friend|mom|dad|mother|father|sister|brother|colleague|cousin|guest)\b/.test(t) && ctx.groupSize < 2) {
    size = 2;
    ctx.assumptions = [...ctx.assumptions.filter((a) => !a.startsWith("Group of 2")), "Group of 2 after the pickup (you and the person you're picking up)."];
  }
  if (size !== undefined && size !== ctx.groupSize) {
    set("groupSize", size);
    recognized.push(`${size} ${size === 1 ? "traveler" : "travelers"}`);
  }

  // —— per-person / total budget ——
  const per = /\$\s?(\d+)\s*(?:per person|\/\s?person|a person|each|per head|pp|apiece)\b|(\d+)\s*(?:dollars|usd|bucks)\s*(?:per person|each|a person)/.exec(t);
  const total = /\$\s?(\d+)\s*(?:total|in total|for (?:all of us|the group|everyone|the whole group))\b|(?:total|group) budget (?:of |is )?\$\s?(\d+)/.exec(t);
  const bare = /\b(?:budget (?:of|is)|have|spend)\s+(?:about |around |up to )?\$\s?(\d+)\b/.exec(t);
  if (per) {
    const v = parseInt(per[1] ?? per[2], 10);
    set("budget", { ...ctx.budget, perPerson: v });
    recognized.push(`$${v} per person`);
  } else if (total) {
    const v = parseInt(total[1] ?? total[2], 10);
    const each = Math.floor(v / Math.max(1, ctx.groupSize));
    set("budget", { ...ctx.budget, perPerson: each });
    ctx.assumptions = [...ctx.assumptions, `Read $${v} as the whole group's budget (you said total): about $${each} per person.`];
    recognized.push(`$${v} total ≈ $${each} per person`);
  } else if (bare && !indiv.length) {
    const v = parseInt(bare[1], 10);
    set("budget", { ...ctx.budget, perPerson: v });
    ctx.assumptions = [...ctx.assumptions.filter((a) => !a.startsWith("Read $")), `Read $${v} as a per-person budget (the default). Say “total” if it's for the whole group.`];
    recognized.push(`$${v} per person`);
  }
  for (const [signal, re] of BUDGET_WORDS) {
    if (re.test(t)) {
      set("budget", { ...ctx.budget, signal });
      recognized.push(signal === "low" ? "budget-conscious" : signal === "luxury" ? "happy to splurge" : "moderate budget");
      break;
    }
  }

  // —— first-time visitor ——
  if (/\bfirst (?:time|visit|trip)\b|\bnever been\b|\bmust[- ]see\b|\bfamous (?:places|spots|sights)\b|\bhighlights\b|\biconic\b|\blandmarks?\b|\b(?:top|main|major|big|best[- ]known) (?:sights|attractions)\b|\bshow (?:me|us|them) around\b/.test(t)) {
    if (!ctx.firstTimeVisitor) {
      set("firstTimeVisitor", true);
      recognized.push("first visit — highlights");
    }
  }

  // —— meals ——
  const meals = { include: [...ctx.meals.include], skip: [...ctx.meals.skip] };
  for (const m of ["breakfast", "lunch", "dinner"] as MealKind[]) {
    if (new RegExp(`\\b(no|skip|without|already (?:had|ate))\\s+${m}\\b`).test(t)) {
      meals.skip = [...new Set([...meals.skip, m])];
      meals.include = meals.include.filter((x) => x !== m);
    } else if (new RegExp(`\\b${m}\\b`).test(t)) {
      meals.include = [...new Set([...meals.include, m])];
      meals.skip = meals.skip.filter((x) => x !== m);
    }
  }
  if (JSON.stringify(meals) !== JSON.stringify(ctx.meals)) set("meals", meals);

  // —— traveler needs (explicit statements only — no assumptions about age groups) ——
  const needs = { ...(ctx.needs ?? {}) };
  const said: string[] = [];
  const flag = (k: keyof typeof needs, re: RegExp, label: string) => {
    if (re.test(t) && !needs[k]) {
      needs[k] = true;
      said.push(label);
    }
  };
  flag("seniors", /\b(elderly|grandparents?|grandma|grandpa|grandmother|grandfather|seniors?|older (?:parents|relatives)|aging parents|(?:my|our|his|her|their) (?:parents|in-laws)|mom and dad)\b/, "seniors");
  flag("limitedWalking", /\b(avoid (?:too much |a lot of |much )?walking|not (?:too )?much walking|(?:less|minimal|little) walking|limited mobility|bad knees|can'?t walk (?:far|much|long)|uses? a (?:cane|walker))\b/, "little walking");
  flag("wheelchair", /\bwheelchairs?\b/, "wheelchair access");
  flag("children", /\b(kids?|children|child|son|daughter|toddlers?|babies|baby|infant|family with)\b/, "children");
  flag("toddler", /\b(toddlers?|babies|baby|infant|\d-year-old)\b/, "toddler");
  flag("stroller", /\b(strollers?|pram|buggy)\b/, "stroller");
  flag("serviceAnimal", /\bservice (?:dog|animal)\b/, "service animal");
  flag("dog", /\b(dogs?|puppy|pup|pets?)\b/, "dog");
  if (/\b(no|without|not bringing|leaving) (?:the |our |my )?(dog|pet)s?\b/.test(t) && needs.dog) {
    needs.dog = false;
    said.push("no dog");
  }
  if (said.length) {
    set("needs", needs);
    recognized.push(said.join(", "));
  }

  // —— required stops: airport pickup / drop-off / flight ——
  const airport = /\b(airport|lindbergh|terminal|flight|san diego international)\b/.test(t);
  if (airport) {
    const id = placeIdFor("airport");
    const purpose: RequiredStop["purpose"] = /\b(drop(?:ping)? (?:off|them|him|her)|drop-?off|catch(?:ing)? (?:a|my|their) flight|fly(?:ing)? out|departing)\b/.test(t) ? "dropoff" : "pickup";
    const isTask = /\b(pick|drop|collect|meet|catch|fly|flight|arriv|land)/.test(t);
    if (id && isTask) {
      // Time near the airport phrase wins over other times in the sentence.
      const near = /(?:airport|terminal|flight|pick(?:ing)? (?:\w+ ){0,3}up|lands?|arriv\w*)[^.]{0,40}?\b(?:at|by|around)\s+([^,.;]+)/.exec(t);
      const time = (near && parseClock(near[1])) ?? parseClock(t);
      const flightLands = /\b(lands?|landing|arrives?|arriving|arrival)\b/.test(t) && /\bflight|plane|lands?\b/.test(t);
      let scheduled = time;
      const assumptions: string[] = [];
      if (time !== undefined && flightLands && purpose === "pickup") {
        scheduled = time + 30;
        assumptions.push(`Flight landing ≠ curbside: planned the pickup 30 min after the ${hhmm(time)} landing (bags, walk to the curb). No live flight status is used.`);
      }
      const existing = ctx.requiredStops.find((r) => r.placeId === id && r.purpose === purpose);
      const rs: RequiredStop = { id: existing?.id ?? `req_${purpose}_${id}`, placeId: id, purpose, scheduledTime: scheduled !== undefined ? hhmm(scheduled) : existing?.scheduledTime, locked: true };
      set("requiredStops", [...ctx.requiredStops.filter((r) => r.id !== rs.id), rs]);
      ctx.assumptions = [...ctx.assumptions.filter((a) => !a.startsWith("Flight landing") && !a.startsWith("Pickup point")), ...assumptions, "Pickup point assumed to be the arrivals curb at Terminal 2 — tell me the terminal if it's different."];
      ctx.openQuestions = ctx.openQuestions.filter((q) => !q.includes("airport"));
      if (rs.scheduledTime === undefined) ctx.openQuestions = [...ctx.openQuestions, `What time should you be at the airport for the ${purpose}?`];
      recognized.push(`required: airport ${purpose}${rs.scheduledTime ? ` at ${rs.scheduledTime}` : " (time needed)"}`);
    }
  }

  ctx.assumptions = [...new Set(ctx.assumptions)];
  ctx.openQuestions = [...new Set(ctx.openQuestions)];
  return { context: ctx, recognized, changed };
}

/** Lowest per-person budget in the group (what a group activity must respect), if any is known. */
export function minBudget(ctx: TripContext | undefined): number | undefined {
  if (!ctx) return undefined;
  const vals = [...ctx.travelers.map((t) => t.budgetAmount ?? ctx.budget.perPerson), ...(ctx.travelers.length < ctx.groupSize ? [ctx.budget.perPerson] : [])].filter(
    (v): v is number => v !== undefined,
  );
  return vals.length ? Math.min(...vals) : undefined;
}

/** The group's travelers, filling unnamed seats ("Traveler 2") so per-person math always has rows. */
export function travelersOf(ctx: TripContext | undefined): Traveler[] {
  const size = Math.max(1, ctx?.groupSize ?? 1);
  const named = ctx?.travelers ?? [];
  const out = [...named];
  for (let i = named.length; i < size; i++) out.push({ id: `t${i + 1}`, name: size === 1 ? "You" : `Traveler ${i + 1}`, currency: "USD", preferences: [] });
  return out.map((t) => ({ ...t, budgetAmount: t.budgetAmount ?? ctx?.budget.perPerson }));
}

/** Short lines for "What the AI remembers". */
export function describeContext(ctx: TripContext, nameOf: (id: string) => string): { key: string; text: string }[] {
  const out: { key: string; text: string }[] = [];
  if (ctx.groupSize > 1) out.push({ key: "group", text: `${ctx.groupSize} travelers` });
  if (ctx.travelers.some((t) => t.budgetAmount !== undefined))
    out.push({ key: "travelers", text: `Budgets: ${ctx.travelers.map((t) => `${t.name} $${t.budgetAmount ?? ctx.budget.perPerson ?? "?"}`).join(" · ")}` });
  else if (ctx.budget.perPerson !== undefined) out.push({ key: "perPerson", text: `$${ctx.budget.perPerson} per person` });
  if (ctx.budget.signal) out.push({ key: "signal", text: ctx.budget.signal === "low" ? "Budget-conscious: free & affordable first" : ctx.budget.signal === "luxury" ? "Happy to splurge" : "Moderate budget" });
  if (ctx.firstTimeVisitor) out.push({ key: "firstTime", text: "First visit — include the highlights" });
  const n = ctx.needs ?? {};
  const needWords = [n.seniors && "seniors", n.limitedWalking && "little walking", n.wheelchair && "wheelchair access", n.toddler ? "toddler" : n.children && "children", n.stroller && "stroller", n.dog && (n.serviceAnimal ? "service animal" : "dog")].filter(Boolean);
  if (needWords.length) out.push({ key: "needs", text: `Traveling with: ${needWords.join(", ")}` });
  if (ctx.interests.length) out.push({ key: "interests", text: `Likes: ${ctx.interests.join(", ")}` });
  for (const r of ctx.requiredStops) out.push({ key: `req:${r.id}`, text: `Required: ${nameOf(r.placeId)} ${r.purpose}${r.scheduledTime ? ` at ${r.scheduledTime}` : ""}${r.locked ? " (locked)" : ""}` });
  if (ctx.mustVisit.length) out.push({ key: "mustVisit", text: `Must visit: ${ctx.mustVisit.map(nameOf).join(", ")}` });
  if (ctx.avoid.length) out.push({ key: "avoid", text: `Not again: ${ctx.avoid.map(nameOf).join(", ")}` });
  if (ctx.meals.include.length) out.push({ key: "meals", text: `Meals: ${ctx.meals.include.join(", ")}` });
  if (ctx.meals.skip.length) out.push({ key: "skipMeals", text: `Skip: ${ctx.meals.skip.join(", ")}` });
  for (const [i, a] of ctx.assumptions.entries()) out.push({ key: `assumption:${i}`, text: `Assumed: ${a}` });
  for (const [i, q] of ctx.openQuestions.entries()) out.push({ key: `question:${i}`, text: `Question: ${q}` });
  return out;
}

/** Remove one remembered item (key from describeContext). */
export function forgetItem(ctx: TripContext, key: string): TripContext {
  const c = structuredClone(ctx);
  const [k, rest] = key.split(/:(.*)/s);
  switch (k) {
    case "group":
      c.groupSize = Math.max(1, c.travelers.length || 1);
      break;
    case "travelers":
      c.travelers = c.travelers.map((t) => ({ ...t, budgetAmount: undefined }));
      break;
    case "perPerson":
      c.budget.perPerson = undefined;
      break;
    case "signal":
      c.budget.signal = undefined;
      break;
    case "firstTime":
      c.firstTimeVisitor = false;
      break;
    case "needs":
      c.needs = undefined;
      break;
    case "interests":
      c.interests = [];
      break;
    case "req":
      c.requiredStops = c.requiredStops.filter((r) => r.id !== rest);
      break;
    case "mustVisit":
      c.mustVisit = [];
      break;
    case "avoid":
      c.avoid = [];
      break;
    case "meals":
      c.meals.include = [];
      break;
    case "skipMeals":
      c.meals.skip = [];
      break;
    case "assumption":
      c.assumptions = c.assumptions.filter((_, i) => String(i) !== rest);
      break;
    case "question":
      c.openQuestions = c.openQuestions.filter((_, i) => String(i) !== rest);
      break;
  }
  return c;
}
