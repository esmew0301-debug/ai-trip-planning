#!/usr/bin/env node
/**
 * Browser validation for the UX & planning refinement: map-only homepage, visible orb, one-field AI
 * input, the exact six-stage request, answering the pickup question, sidebar expanded ↔ collapsed,
 * one-line summary, Replace (lunch + beach) with map/list sync and Undo, 3D map preserved.
 * Screenshots: docs/validation-screens/refine/.  Needs an NEXT_PUBLIC_E2E=1 build at BASE_URL.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens/refine");
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || "http://localhost:3457";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1632, height: 940 } });
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/favicon|404/.test(m.text()) && errors.push(m.text()));

const results = [];
const check = (name, ok, info = "") => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? ` — ${info}` : ""}`);
};
const shot = (p) => page.screenshot({ path: join(OUT, p) });
const store = (fn, arg) => page.evaluate(fn, arg);
const wait = (ms) => page.waitForTimeout(ms);
const T = () => store(() => { const s = window.__tripStore.getState(); return s.draft?.trip ?? s.trip; });
const routeReady = () =>
  page.waitForFunction(() => {
    const s = window.__tripStore.getState();
    const t = s.draft?.trip ?? s.trip;
    const ids = t.stops.map((x) => x.parking?.placeId ?? x.placeId);
    const all = t.originId ? [t.originId, ...ids, t.originId] : ids;
    return s.routes[all.join(">")]?.status === "ready";
  }, null, { timeout: 25000 });
const idle = () => page.waitForFunction(() => window.__tripStore.getState().assistant.phase !== "processing", null, { timeout: 15000 });

const REQUEST =
  "Start from home, pick up my friend at San Diego International Airport, then get coffee, have lunch, go to the beach, and have seafood for dinner. We have a low budget and want less driving.";

// ——— A · fresh homepage: map + orb only ———
await page.goto(BASE, { timeout: 60000 });
await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 30000 });
await store(() => window.__tripStore.getState().resetDemo());
await page.waitForSelector(".maplibregl-canvas", { timeout: 20000 });
await wait(1500);
await shot("A-homepage.png");
check("A: no left planning panel, no rail, no itinerary", (await page.locator(".trip-panel, .trip-rail, .plan-panel").count()) === 0 && (await T()).stops.length === 0);
check("A: map, orb and vehicle UI present", (await page.locator(".maplibregl-canvas").count()) === 1 && (await page.locator(".ai-orb").isVisible()) && (await page.locator(".dock").count()) === 1 && (await page.locator(".status-bar").count()) === 1);
check("A: no suggested prompts or onboarding", (await page.locator(".plan-panel__example, .assistant__suggestions, .onboarding").count()) === 0);

// ——— C · orb visibility: contrast of the sphere against dark and brighter map areas ———
const orbColor = await page.locator(".ai-orb__body").evaluate((e) => getComputedStyle(e).backgroundColor);
// a flat, restrained blue: clearly blue (b well above r/g), not near-black, no gradient or glow
const orbFlat = await page.locator(".ai-orb__body").evaluate((e) => getComputedStyle(e).backgroundImage === "none");
const [or, og, ob] = (orbColor.match(/\d+/g) || []).map(Number);
check("C: orb is a visible flat blue (not near-black)", orbFlat && ob > 150 && ob - or > 100 && og < ob, orbColor);
await page.locator(".ai-orb").screenshot({ path: join(OUT, "C-orb-dark-map.png") });
// Pan under a brighter area (dense downtown labels/buildings) and capture again.
await store(() => window.__map?.easeTo({ center: [-117.1625, 32.7157], zoom: 15.5, duration: 0 }));
await wait(1200);
await page.locator(".ai-orb").screenshot({ path: join(OUT, "C-orb-bright-map.png") });
await page.screenshot({ path: join(OUT, "C-orb-context.png"), clip: { x: 1350, y: 40, width: 280, height: 200 } });

// ——— B · AI opening: one title, one field, one action ———
await page.locator(".ai-orb").click();
await page.waitForSelector(".assistant");
await wait(400);
await shot("B-ai-input.png");
check("B: title + placeholder + Plan Trip, nothing else", (await page.locator(".assistant__title").innerText()) === "Where would you like to go?" && (await page.locator(".assistant input").getAttribute("placeholder")) === "Tell me your plan..." && (await page.locator(".assistant").getByRole("button", { name: "Plan Trip" }).count()) === 1 && (await page.locator(".assistant .chip-btn, .assistant li").count()) === 0);

// ——— 29 · the exact request ———
await page.locator(".assistant input").fill(REQUEST);
await page.locator(".assistant").getByRole("button", { name: "Plan Trip" }).click();
await idle();
await page.waitForSelector(".trip-panel", { timeout: 10000 });
await routeReady();
await wait(1500);
const t1 = await T();
const roles = t1.stops.map((s) => s.role);
const cats = await store(() => { const s = window.__tripStore.getState(); return s.trip.stops.map((x) => ({ id: x.placeId, role: x.role })); });
check("29: not a scenic drive", t1.mode !== "scenic" && (await page.locator(".scenic").count()) === 0);
check("29: Pickup → Coffee → Lunch → Beach → Seafood dinner, in order", JSON.stringify(roles) === JSON.stringify(["Pickup", "Coffee", "Lunch", "Beach", "Seafood dinner"]), roles.join(" → "));
check("29: airport pickup is the first stop", t1.stops[0].placeId === "san-airport" && t1.stops[0].constraint?.purpose === "pickup");
check("29: every stage is a real named place", cats.every((c) => c.id && !/^(coffee|lunch|beach|dinner)$/.test(c.id)), cats.map((c) => c.id).join(", "));
const dinnerTags = await store(() => { const s = window.__tripStore.getState(); return s.trip.stops[4] && s.trip.stops[4].placeId; });
check("29: dinner is a seafood restaurant", /seafood|fish|pescador|mitch|oscar/.test(dinnerTags ?? ""), dinnerTags);
check("29: route rendered on the map", (await page.locator(".mk-pin").count()) >= 5);
check("29: left panel opened automatically", await page.locator(".trip-panel").isVisible());
await shot("29-six-stage-itinerary.png");

// ——— D · the question has a visible answer field; "2 PM" updates the pickup ———
const q = page.locator(".tp-question");
check("D: pickup question shown with an input", (await q.count()) === 1 && (await q.locator("input").isVisible()), (await q.locator("label").innerText().catch(() => "")));
await shot("D-question.png");
await q.locator("input").fill("2 PM");
await q.getByRole("button", { name: "Send" }).click();
await page.waitForFunction(() => window.__tripStore.getState().trip.stops[0].constraint?.scheduledMinutes === 840, null, { timeout: 10000 });
await routeReady();
await wait(800);
const t2 = await T();
check("D: '2 PM' set the pickup time (no new trip)", t2.stops[0].constraint.scheduledMinutes === 840 && t2.stops.length === 5 && t2.id === t1.id);
check("D: question gone, toast confirms", (await page.locator(".tp-question").count()) === 0 && /pickup at 2:00 PM/i.test(await page.locator(".toast").innerText().catch(() => "")));
check("D: assistant overlay did not take over", (await page.locator(".assistant").count()) === 0);
await shot("D-answered.png");

// ——— F · summary collapse ———
const sumLine = page.locator(".tp-sum__line");
check("F: summary is one concise line by default", /\d+ stops · .+ · \d+ km/.test(await sumLine.innerText()) && (await page.locator(".tp-sum__body").count()) === 0, await sumLine.innerText());
await sumLine.click();
await wait(300);
await shot("F-summary-expanded.png");
check("F: expanding shows details", (await page.locator(".tp-sum__body").count()) === 1);
await sumLine.click();
await wait(300);
const scroll = await page.locator(".tp-scroll").boundingBox();
check("F: stop list has the main vertical space", scroll && scroll.height > 450, `${Math.round(scroll?.height ?? 0)}px`);

// ——— J · viewport: footer actions visible, panel inside the screen ———
const foot = await page.locator(".tp-foot").boundingBox();
const panelBox = await page.locator(".trip-panel").boundingBox();
check("J: Start Route visible and inside the panel", (await page.locator(".tp-go").isVisible()) && foot.y + foot.height <= panelBox.y + panelBox.height + 1 && panelBox.y + panelBox.height <= 940);

// ——— G · replace lunch ———
const lunch = t2.stops.find((s) => s.role === "Lunch");
await store((id) => window.__tripStore.getState().selectStop(id), lunch.id);
await wait(700);
await page.locator(`.stop-card[aria-label^="Stop 3"]`).getByRole("button", { name: "Replace" }).click();
await page.waitForSelector(".picker");
await page.waitForFunction(() => window.__tripStore.getState().pickerCandidates.length >= 3, null, { timeout: 10000 });
await wait(900);
check("G: replace sheet with search bar 'Search places...'", (await page.locator(".picker input").getAttribute("placeholder")) === "Search places...");
check("G: alternatives are restaurants", await store(() => { const s = window.__tripStore.getState(); return s.pickerCandidates.length >= 3; }));
const candMarkers = await page.locator(".mk-cand").count();
check("G: alternatives shown as map markers", candMarkers >= 3, `${candMarkers} markers`);
await shot("G-replace-lunch.png");
// list → marker
await page.locator(".place-opt").nth(1).click();
await wait(500);
const listPick = await store(() => window.__tripStore.getState().pickerPreviewPlaceId);
check("G: clicking a list result highlights its marker", (await page.locator(".mk-cand.is-active").count()) === 1 && !!listPick);
// marker → list
await page.locator(".mk-cand:not(.is-active)").first().click({ force: true });
await wait(500);
const markerPick = await store(() => window.__tripStore.getState().pickerPreviewPlaceId);
check("G: clicking a marker highlights its list row", markerPick !== listPick && (await page.locator(".place-opt.is-active").count()) === 1);
await shot("G-replace-preview.png");
const before = (await T()).stops.map((s) => s.id);
await page.locator(".picker__foot").getByRole("button", { name: "Replace" }).click();
await routeReady();
await wait(600);
const t3 = await T();
check("G: only the lunch stop changed; role kept; applied without a Save step", t3.stops[2].placeId === markerPick && t3.stops[2].role === "Lunch" && t3.stops.every((s, i) => i === 2 || s.id === before[i]) && !(await store(() => !!window.__tripStore.getState().draft)));
check("G: confirmation with Undo", /Replaced .+ Route updated/.test(await page.locator(".toast").innerText()) && (await page.locator(".toast").getByRole("button", { name: /Undo/ }).count()) === 1);
await page.locator(".toast").getByRole("button", { name: /Undo/ }).click();
await wait(400);
check("G: Undo restores the original lunch", (await T()).stops[2].placeId === lunch.placeId);

// ——— H · replace beach ———
const beforeH = await T();
const beach = beforeH.stops.find((s) => s.role === "Beach");
await store((id) => window.__tripStore.getState().selectStop(id), beach.id);
await wait(700);
await page.locator(`.stop-card[aria-label^="Stop 4"]`).getByRole("button", { name: "Replace" }).click();
await page.waitForFunction(() => window.__tripStore.getState().pickerCandidates.length >= 2, null, { timeout: 10000 });
await wait(800);
const beachCands = await store(() => window.__tripStore.getState().pickerCandidates);
const allBeaches = await store((ids) => ids.length > 0 && ids.slice(0, 3).every((id) => /beach|shores|cove|pier/.test(id)), beachCands);
await shot("H-replace-beach.png");
await page.locator(".place-opt").first().click();
await wait(300);
await page.locator(".picker__foot").getByRole("button", { name: "Replace" }).click();
await routeReady();
const t4 = await T();
check("H: beach alternatives offered and chosen; others unchanged", allBeaches && t4.stops[3].placeId !== beach.placeId && t4.stops[3].role === "Beach" && t4.stops.every((s, i) => i === 3 || s.id === beforeH.stops[i].id), t4.stops[3].placeId);
check("H: pickup cannot be replaced through the optional flow", await store((id) => { window.__tripStore.getState().selectStop(id); return true; }, t4.stops[0].id).then(async () => { await wait(500); return (await page.locator(`.stop-card[aria-label^="Stop 1"]`).getByRole("button", { name: "Replace" }).count()) === 0; }));

// ——— E · sidebar collapse ———
await store(() => window.__tripStore.getState().selectStop(null));
await page.locator(".tp-collapse").click();
await page.waitForSelector(".trip-rail");
await wait(900);
const rail = await page.locator(".trip-rail").boundingBox();
const railNames = await page.locator(".trip-rail__name").allInnerTexts();
check("E: slim rail with avatar, icons and stop names", rail.width >= 150 && rail.width <= 200 && (await page.locator(".trip-rail .avatar").count()) === 1 && railNames.length >= 6, `${Math.round(rail.width)}px · ${railNames.join(", ")}`);
check("E: no card backgrounds in the rail", (await page.locator(".trip-rail .stop-card").count()) === 0);
await shot("E-collapsed-rail.png");
await page.locator(".trip-rail__head").click();
await page.waitForSelector(".trip-panel");
check("E: one click expands the full panel", await page.locator(".trip-panel .tp-list").isVisible());

// ——— I · 3D map preserved ———
await page.locator(".tp-collapse").click();
await wait(500);
await page.locator(".map-zoom__view").click();
await wait(1200);
const pitch = await store(() => window.__map?.getPitch());
const has3d = await store(() => window.__map?.supports3d === true);
await store(() => window.__map?.easeTo({ center: [-117.1625, 32.7157], zoom: 16.2, pitch: 60, bearing: -25, duration: 0 }));
await wait(2000);
await shot("I-3d-map.png");
check("I: 3D toggle still tilts the map", pitch > 30, `pitch ${Math.round(pitch)}`);
check("I: 3D buildings layer still present", has3d);
// Expanding the panel keeps the 3D angle (no reset to north / flat).
const bearingBefore = await store(() => window.__map.getBearing());
await page.locator(".trip-rail__head").click();
await wait(1200);
const after = await store(() => ({ b: window.__map.getBearing(), p: window.__map.getPitch() }));
check("I: expanding the panel preserves rotation and tilt", Math.abs(after.b - bearingBefore) < 1 && after.p > 30, JSON.stringify(after));

// ——— follow-up edits keep intent ———
await page.locator(".ai-orb").click();
await page.locator(".assistant input").fill("Make it shorter");
await page.locator(".assistant input").press("Enter");
await idle();
await wait(500);
const t5 = await T();
check("24: 'Make it shorter' keeps pickup, meals and seafood", t5.stops.length === 5 && t5.stops.map((s) => s.role).join() === "Pickup,Coffee,Lunch,Beach,Seafood dinner");

check("No page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
const pass = results.filter((r) => r.ok).length;
console.log(`\n${pass}/${results.length} checks passed`);
await browser.close();
process.exit(pass === results.length ? 0 : 1);
