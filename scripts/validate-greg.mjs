#!/usr/bin/env node
/**
 * Browser validation for Greg, the AI-first assistant, through the real UI: "Hey, Greg" (the orb) →
 * simulated speech (typed) → structured actions applied to the one itinerary the app renders from.
 * Scenarios A–I of the spec, plus: no manual editing controls remain. Screenshots:
 * docs/validation-screens/greg/.  Needs an NEXT_PUBLIC_E2E=1 build at BASE_URL.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens/greg");
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || "http://localhost:3457";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1632, height: 940 } });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const results = [];
const check = (name, ok, info = "") => {
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? ` — ${info}` : ""}`);
};
const wait = (ms) => page.waitForTimeout(ms);
const store = (fn, arg) => page.evaluate(fn, arg);
const shot = (f) => page.screenshot({ path: join(OUT, f) });
const DOG_BEACHES = ["ob-dog-beach"];
const DOG_BRUNCH = ["ob-surf-lodge", "breakfast-republic-ob"];

const state = () =>
  store(() => {
    const s = window.__tripStore.getState();
    const t = s.mode === "SIMULATED_NAVIGATION" && s.confirmed ? s.confirmed.trip : s.trip;
    const ids = t.stops.map((x) => x.parking?.placeId ?? x.placeId);
    const sig = (t.originId ? [t.originId, ...ids, t.originId] : ids).join(">");
    const r = s.routes[sig];
    return {
      mode: s.mode,
      phase: s.assistant.phase,
      greg: s.assistant.greg ?? {},
      ids: t.stops.map((x) => x.placeId),
      roles: t.stops.map((x) => x.role ?? null),
      reasons: t.stops.map((x) => x.reason ?? ""),
      route: r ? { status: r.status, legs: r.result?.legs?.length } : null,
      history: s.history.length,
      ctxDog: !!s.tripContext?.needs?.dog,
      toast: s.toast?.text ?? null,
    };
  });
/** The sidebar and map as rendered. */
const ui = () =>
  page.evaluate(() => ({
    names: [...document.querySelectorAll(".trip-panel .stop-card:not(.stop-card--home) .stop-card__name")].map((e) => e.textContent),
    whys: [...document.querySelectorAll(".trip-panel .stop-card__why")].map((e) => [...e.querySelectorAll(".stop-card__tag")].map((t) => t.textContent).join(" / ")),
    fulls: window.__tripStore.getState().trip.stops.map((x) => x.reason ?? ""),
    pins: document.querySelectorAll(".mk-pin").length,
    overlay: !!document.querySelector(".greg"),
    toast: document.querySelector(".toast")?.textContent ?? "",
  }));

async function openGreg() {
  if (!(await page.locator(".greg").count())) await page.click(".ai-orb");
  await page.waitForSelector(".greg .assistant__row input");
}
/** Say something to Greg (typed: simulated speech) and wait until Greg has finished — real work, no fixed delays. */
async function say(text, { tap } = {}) {
  await openGreg();
  let sawWorking = false;
  if (tap) await page.locator(".greg__option", { hasText: tap }).click();
  else {
    await page.locator(".greg .assistant__row input").fill(text);
    await page.locator(".greg").getByRole("button", { name: "Send" }).click();
  }
  // The processing state names the real operation while it runs.
  const label = await page.locator(".greg .assistant__title").textContent().catch(() => "");
  if (/…$/.test(label ?? "")) sawWorking = true;
  await page.waitForFunction(() => window.__tripStore.getState().assistant.phase !== "processing", null, { timeout: 40000 });
  await page
    .waitForFunction(() => {
      const s = window.__tripStore.getState();
      const t = s.mode === "SIMULATED_NAVIGATION" && s.confirmed ? s.confirmed.trip : s.trip;
      const ids = t.stops.map((x) => x.parking?.placeId ?? x.placeId);
      if (!ids.length) return true;
      const st = s.routes[(t.originId ? [t.originId, ...ids, t.originId] : ids).join(">")]?.status;
      return st === "ready" || st === "error";
    }, null, { timeout: 40000 })
    .catch(() => {});
  await wait(700);
  return { label, sawWorking };
}
async function fresh(q) {
  await store(() => window.__tripStore.getState().newTrip());
  await wait(300);
  if (q) await say(q);
}

await page.goto(BASE, { timeout: 90000 });
await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 60000 });
await store(() => window.__tripStore.getState().resetDemo());
await page.waitForSelector(".maplibregl-canvas", { timeout: 60000 });
await wait(1200);

// ——— "Hey, Greg": simulated activation, said plainly
await store(() => window.__tripStore.getState().newTrip());
const orbLabel = await page.locator(".ai-orb").getAttribute("aria-label");
await page.click(".ai-orb");
await page.waitForSelector(".greg");
const intro = await page.evaluate(() => ({
  wave: document.querySelectorAll(".greg__wave i").length,
  kicker: document.querySelector(".greg__kicker")?.textContent,
  note: document.querySelector(".greg .assistant__source")?.textContent,
}));
intro.orb = orbLabel;
check("Hey, Greg: the orb opens Greg at once with a listening waveform", intro.wave === 5 && /listening/i.test(intro.kicker ?? ""), intro.kicker);
check("simulated voice is said plainly (no microphone, no AI model claimed)", /Simulated voice/.test(intro.note ?? "") && /no AI model/.test(intro.note ?? "") && /simulated/i.test(intro.orb ?? ""), intro.note);
await shot("0-hey-greg.png");
await page.keyboard.press("Escape");

// ——— E · a new trip, by conversation
await fresh();
const e = await say("Take my dog to the beach, then have brunch, and go home.");
let S = await state();
let U = await ui();
check("E: “Take my dog to the beach, then have brunch, and go home.” → exactly Beach → Brunch, both dog-compatible", JSON.stringify(S.roles) === JSON.stringify(["Beach", "Brunch"]) && DOG_BEACHES.includes(S.ids[0]) && DOG_BRUNCH.includes(S.ids[1]), U.names.join(" → "));
check("E: processing showed the real operation", e.sawWorking || /Planning/.test(e.label ?? ""), e.label);
check("E: sidebar, markers and route Home → … → Home are in sync", U.names.length === 2 && U.pins === 2 && S.route?.status === "ready" && S.route.legs === 3, `${U.pins} pins · ${S.route?.legs} legs`);
check("E: Greg collapsed after success; a short confirmation remains", !U.overlay && !!S.toast, S.toast);
await shot("1-new-trip-dog.png");

// ——— F · context retention
const brunchBefore = S.ids[1];
await say("Find a different brunch restaurant.");
S = await state();
U = await ui();
check("F: “Find a different brunch restaurant” — no question, still dog-friendly, still brunch", S.greg.options === undefined && S.ids[1] !== brunchBefore && DOG_BRUNCH.includes(S.ids[1]) && S.roles[1] === "Brunch", `${U.names.join(" → ")}`);
check("F: the new stop's amber tags are updated and about the dog", /dog|off-leash/i.test(U.whys[1] ?? ""), U.whys[1]);
check("F: the full reason (Details) explains the fit", /dog|patio/i.test(U.fulls?.[1] ?? ""), U.fulls?.[1]);
check("F: markers and route follow (no stale marker)", U.pins === 2 && S.route?.status === "ready" && S.route.legs === 3);
await shot("2-different-brunch.png");

// ——— G · Undo restores the previous itinerary and route
await page.locator(".toast").getByRole("button", { name: /Undo/ }).click();
await wait(900);
S = await state();
U = await ui();
check("G: Undo → previous brunch, route and markers restored", S.ids[1] === brunchBefore && U.pins === 2 && S.route?.status === "ready", U.names.join(" → "));

// ——— A · direct replacement
await fresh("I only want to go to the beach.");
S = await state();
if (S.ids[0] !== "ocean-beach-pier") {
  await store(() => {
    const st = window.__tripStore.getState();
    window.__tripStore.setState({ trip: { ...st.trip, stops: [{ ...st.trip.stops[0], id: "s_pier", placeId: "ocean-beach-pier", reason: undefined }] } });
  });
  await wait(1500);
}
await say("Replace Ocean Beach Pier with a dog-friendly beach.");
S = await state();
U = await ui();
check("A: “Replace Ocean Beach Pier with a dog-friendly beach.” → a dog-friendly beach, no manual step", DOG_BEACHES.includes(S.ids[0]) && S.greg.options === undefined, U.names.join(" → "));
check("A: route recalculated, map updated, reason explains the fit", S.route?.status === "ready" && U.pins === 1 && /dog|leash/i.test(U.whys[0] ?? "") && /dog|leash/i.test(U.fulls?.[0] ?? ""), `${U.whys[0]} · ${U.fulls?.[0]}`);
check("A: the dog is remembered for this trip", S.ctxDog);
await shot("3-direct-replacement.png");

// ——— B · one clarifying question, answered with a tap
await fresh("I only want to go to the beach.");
S = await state();
if (S.ids[0] !== "ocean-beach-pier") {
  await store(() => {
    const st = window.__tripStore.getState();
    window.__tripStore.setState({ trip: { ...st.trip, stops: [{ ...st.trip.stops[0], id: "s_pier2", placeId: "ocean-beach-pier", reason: undefined }] } });
  });
  await wait(1500);
}
await say("Replace Ocean Beach Pier.");
S = await state();
const opts = await page.locator(".greg__option").allInnerTexts();
check("B: “Replace Ocean Beach Pier.” → one question with options from real data", /beach/i.test(S.greg.say ?? "") && opts.includes("Dog-friendly") && opts.includes("You choose") && S.ids[0] === "ocean-beach-pier", `${S.greg.say} [${opts.join(" | ")}]`);
await shot("4-clarifying-question.png");
await say(null, { tap: "Dog-friendly" });
S = await state();
check("B: tapping “Dog-friendly” completes the replacement (not read as a new trip)", DOG_BEACHES.includes(S.ids[0]) && S.ids.length === 1 && S.route?.status === "ready", S.ids.join(","));

// ——— C · “I don't want to drive that far.”
await fresh("Take me to a museum, then lunch, then shopping.");
S = await state();
const rolesC = S.roles;
const idsC = S.ids;
await say("I don't want to drive that far.");
S = await state();
check("C: drive-less request keeps every activity; a shorter alternative or a plain reason", JSON.stringify(S.roles) === JSON.stringify(rolesC) && (S.ids.join() !== idsC.join() || /closest|kept/i.test(S.greg.say ?? "")), `${S.ids.join(" → ")} · ${S.toast ?? S.greg.say}`);
check("C: any saving quoted comes from the recalculated route", !S.toast || !/less driving/.test(S.toast) || S.route?.status === "ready", S.toast ?? "");
await shot("5-drive-less.png");

// ——— D · remove
await say("Skip the shopping stop.");
S = await state();
U = await ui();
check("D: “Skip the shopping stop.” removes it and recalculates", !S.roles.includes("Shopping") && S.roles.length === 2 && S.route?.status === "ready" && S.route.legs === 3 && U.pins === 2, S.roles.join(" → "));

// ——— No manual editing UI
await page.waitForSelector(".trip-panel");
const manual = await page.evaluate(() => {
  const txt = document.querySelector(".trip-panel")?.innerText ?? "";
  return {
    editTrip: /Edit Trip/i.test(txt),
    grips: document.querySelectorAll(".stop-card__grip, .tp-add, .stop-card__edit").length,
    replaceChips: [...document.querySelectorAll(".trip-panel button")].filter((b) => /^\s*Replace\s*$/.test(b.textContent)).length,
  };
});
await page.locator(".tp-menu__btn").click();
const menu = await page.locator(".tp-menu__list").innerText();
await page.locator(".tp-menu__btn").click();
check("no manual editing: no Edit Trip, drag handles, add-stop rows or Replace buttons", !manual.editTrip && manual.grips === 0 && manual.replaceChips === 0, JSON.stringify(manual));
check("Trip menu: no Edit trip, Ask AI, New trip or Undo entries", !/Edit trip|Ask AI|New trip|Undo/i.test(menu), menu.replace(/\n/g, " | "));
await page.locator(".stop-card:not(.stop-card--home)").first().click();
await wait(400);
await page.locator(".stop-card.is-selected").getByRole("button", { name: "Details", exact: true }).click();
await page.waitForSelector(".place-detail");
const pd = await page.locator(".place-detail .pd-actions").innerText();
check("place details: no manual Replace / Remove / Add to trip", !/Replace|Remove|Add to trip/.test(pd), pd.replace(/\n/g, " | "));
await page.keyboard.press("Escape");
await wait(400);

// ——— I · failure handling: route recalculation fails → previous itinerary kept
const beforeI = (await state()).ids;
await store(() => window.__tripStore.getState().setSimulateRouteFailure(true));
await say("Replace the museum with a beach.");
S = await state();
check("I: route can't be recalculated → the last valid itinerary is kept and Greg says so", JSON.stringify(S.ids) === JSON.stringify(beforeI) && /couldn't recalculate/i.test(S.greg.say ?? ""), S.greg.say);
await shot("6-failure-kept.png");
await store(() => window.__tripStore.getState().setSimulateRouteFailure(false));
await say("Plan a trip to Paris.");
S = await state();
check("I: a request Greg can't do changes nothing and says why", JSON.stringify(S.ids) === JSON.stringify(beforeI) && /San Diego only/i.test(S.greg.say ?? ""), S.greg.say);
await page.keyboard.press("Escape");
await wait(300);

// ——— H · driving: a Greg change keeps rail and navigation in sync
await fresh("Take me to a museum, then lunch, then shopping.");
await page.locator(".tp-go").click();
await page.locator(".decision--confirm").getByRole("button", { name: /Start (Route|Drive)/ }).click({ timeout: 3000 }).catch(() => {});
await page.waitForSelector(".nav-rail");
await wait(800);
const railBefore = await page.locator(".nav-rail__col .nav-rail__item").count();
await page.getByRole("button", { name: "Next stop" }).click(); // parked at the museum
await wait(400);
await page.click(".ai-orb");
await page.waitForSelector(".greg--driving");
const compact = await page.evaluate(() => {
  const g = document.querySelector(".greg").getBoundingClientRect();
  const t = document.querySelector(".nav-turn")?.getBoundingClientRect();
  const e = document.querySelector(".nav-eta").getBoundingClientRect();
  const r = document.querySelector(".nav-rail").getBoundingClientRect();
  const ov = (a, b) => !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  return { w: g.width, overlaps: [ov(g, t), ov(g, e), ov(g, r)] };
});
check("H: Greg is compact while driving and covers no navigation element", compact.w <= 600 && compact.overlaps.every((x) => !x), JSON.stringify(compact));
await shot("7-driving-greg.png");
await say("Skip the next stop.");
S = await state();
const nav = await store(() => {
  const s = window.__tripStore.getState();
  return { leg: s.nav?.legIndex, arrived: s.nav?.arrived, legs: s.confirmed?.route.legs.length, stops: s.confirmed?.trip.stops.map((x) => x.role) };
});
const railAfter = await page.evaluate(() => [...document.querySelectorAll(".nav-rail__col .nav-rail__item")].map((i) => i.dataset.state));
check("H: “Skip the next stop” while parked at the museum → lunch removed from the confirmed trip and the route", JSON.stringify(nav.stops) === JSON.stringify(["Museum", "Shopping"]) && nav.legs === 3, JSON.stringify(nav));
check("H: rail follows — museum is the departure, shopping is next, then Home", railAfter.length === 3 && railAfter[0] === "departure" && railAfter[1] === "next" && railBefore === 5, `${railBefore} → ${railAfter.join(" ")}`);
check("H: navigation continues from the museum (leg 1), turn card shown", nav.leg === 1 && !nav.arrived && (await page.locator(".nav-turn").count()) === 1);
await shot("8-driving-after-change.png");
await page.getByRole("button", { name: "End", exact: true }).click();
await wait(400);

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
await browser.close();
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
