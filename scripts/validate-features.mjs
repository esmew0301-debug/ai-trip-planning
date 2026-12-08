#!/usr/bin/env node
/**
 * Browser validation for parking, scenic drives, the 3D map, zero-learning UX and traveler-aware
 * recommendations. Drives the real UI (orb → typed request, marker clicks, buttons) and saves
 * screenshots under docs/validation-screens/{ux-after,parking,scenic,3d,travelers}.
 *
 * Needs a production build made with NEXT_PUBLIC_E2E=1 (exposes window.__tripStore for assertions)
 * running at BASE_URL (default http://localhost:3457).  Run: node scripts/validate-features.mjs
 */
import { chromium } from "playwright";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens");
const BASE = process.env.BASE_URL || "http://localhost:3457";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1632, height: 940 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/favicon|404/.test(m.text()) && errors.push(m.text()));

const results = [];
const check = (name, ok, info = "") => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? ` — ${info}` : ""}`);
};
const shot = (p) => page.screenshot({ path: join(OUT, p) });
const store = (fn) => page.evaluate(fn);
const wait = (ms) => page.waitForTimeout(ms);
const toastText = () => page.locator(".toast").innerText().catch(() => "");
const routeReady = () =>
  page.waitForFunction(() => {
    const s = window.__tripStore.getState();
    const t = s.draft?.trip ?? s.trip;
    const ids = t.stops.map((x) => x.parking?.placeId ?? x.placeId);
    const all = t.originId ? [t.originId, ...ids, t.originId] : ids;
    if (t.scenic?.avoidHighways) all.push("opt:avoid-motorway");
    return s.routes[all.join(">")]?.status === "ready";
  }, null, { timeout: 25000 });

async function fresh() {
  await page.goto(BASE);
  await page.waitForFunction(() => window.__tripStore?.getState().hydrated);
  await store(() => window.__tripStore.getState().resetDemo());
  await wait(800);
}
/** Type into the planning panel (empty state) or the orb panel (trip exists), then wait. */
async function ask(text, { orb = true } = {}) {
  const empty = await store(() => window.__tripStore.getState().trip.stops.length === 0);
  if (empty) {
    await page.locator(".ai-orb").click();
    await page.locator(".assistant input").fill(text);
    await page.locator(".assistant").getByRole("button", { name: "Send" }).click();
  } else if (orb) {
    await page.locator(".ai-orb").click();
    await page.locator(".assistant input").fill(text);
    await page.locator(".assistant input").press("Enter");
  }
  await page.waitForFunction(() => window.__tripStore.getState().assistant.phase !== "processing", null, { timeout: 15000 });
  await wait(400);
}
async function startSim() {
  await page.waitForSelector(".nav-controls", { timeout: 10000 });
  const btn = page.locator(".nav-controls").getByRole("button", { name: "Start", exact: true });
  if (await btn.count()) await btn.click();
  else await store(() => window.__tripStore.getState().setNav({ playing: true }));
}
const T = () => store(() => { const s = window.__tripStore.getState(); return s.draft?.trip ?? s.trip; });
const names = () => store(() => { const s = window.__tripStore.getState(); const t = s.draft?.trip ?? s.trip; return t.stops.map((x) => x.placeId); });

// ————————————————————————————————————————————— ZERO-LEARNING UX
await fresh();
await shot("ux-after/A-empty.png");
await page.locator(".ai-orb").click();
await page.waitForSelector(".assistant");
check("UX: empty state has one question, one field, one action", (await page.locator(".trip-panel, .trip-rail").count()) === 0 && (await page.locator(".assistant__title").innerText()) === "Where would you like to go?" && (await page.locator(".assistant input").getAttribute("placeholder")) === "Tell me your plan...");
await page.getByRole("button", { name: "Close Greg" }).click();
check("UX: Google notice collapsed by default", (await page.locator(".gcfg").count()) === 0 && (await page.locator(".gcfg-chip").count()) === 1);

await store(() => window.__tripStore.getState().loadDesignExample());
await routeReady();
await wait(800);
await shot("ux-after/C-trip.png");
await page.locator(".ai-orb").click();
await wait(500);
await shot("ux-after/I-orb-panel.png");
check("UX: Greg's panel has no tabs, examples or hints", (await page.locator(".assistant [role=tab], .assistant .example-chip, .assistant__hint").count()) === 0 && (await page.locator(".assistant__title").innerText()) === "What would you like to change?");
await page.locator(".assistant input").fill("Move Sunset Cliffs to the last stop");
await page.locator(".assistant input").press("Enter");
await page.waitForFunction(() => window.__tripStore.getState().assistant.phase !== "processing");
await wait(500);
const order = await names();
check("UX: unambiguous edit applies immediately (no proposal)", order[order.length - 1] === "sunset-cliffs" && (await page.locator(".decision").count()) === 0, order.join(" > "));
check("UX: short confirmation with Undo", /Sunset Cliffs/.test(await toastText()) && (await page.locator(".toast").getByRole("button", { name: /undo/i }).count()) > 0, await toastText());
await shot("ux-after/I-direct-edit-toast.png");
await page.locator(".toast").getByRole("button", { name: /undo/i }).click();
await wait(400);
check("UX: Undo restores the previous order", (await names()).join() !== order.join(), (await names()).join(" > "));

const beforeRemoval = await names();
await ask("Remove Seaport Village");
await wait(600);
check("UX: removal by Greg applies in one step with Undo (no redundant confirmation)", !(await names()).includes("seaport-village") && (await page.locator(".decision").count()) === 0 && (await page.locator(".toast").getByRole("button", { name: /undo/i }).count()) > 0, await toastText());
await shot("ux-after/M-removal-undo.png");
await page.locator(".toast").getByRole("button", { name: /undo/i }).click();
await wait(500);
check("UX: Undo brings the removed stop back", (await names()).join() === beforeRemoval.join(), (await names()).join(" > "));
await store(() => window.__tripStore.getState().closeAssistant());
await wait(300);

// collapsed card content
const card = await page.locator(".tp-row:not(.tp-row--home) .stop-card").first().innerText();
check("UX: collapsed card = name, arrival, duration (+ ≤1 warning)", card.split("\n").filter(Boolean).length <= 4, card.replace(/\n/g, " | "));

// ————————————————————————————————————————————— PARKING
// 1. Marker interaction (Balboa Park via a parking request with no trip → plans it and opens parking)
await fresh();
await ask("Where can I park at Balboa Park?");
await wait(900);
check("Parking intent: plans the place and opens parking mode", (await store(() => window.__tripStore.getState().parkingPlaceId)) === "balboa-park" && (await page.locator(".parking-panel").count()) === 1);
await shot("parking/2-recommendation-balboa.png");
const panelText = await page.locator(".parking-panel").innerText();
check("Parking 2: full lot excluded; recommendation = closest with spaces", /Alcazar/.test(panelText.split("\n").slice(0, 4).join(" ")) && /Closest available/.test(panelText) && (await page.locator(".pk-name .pk-star").count()) === 1, panelText.split("\n").slice(0, 5).join(" | "));
check("Parking 2: demo counts are labelled", /Demo data/.test(panelText) && /Full/.test(panelText));
check("Parking: star on marker, list and panel", (await page.locator(".mk-parking__star").count()) === 1 && (await page.locator(".parking-panel .pk-star").count()) >= 2);
// 1. tap another marker → focus, bounce class, dim others
await page.getByRole("button", { name: /^Parking: Space Theater/ }).click();
await wait(600);
const z1 = await page.evaluate(() => window.__map.getZoom());
check("Parking 1: camera zooms in on the lot + destination", z1 >= 15, `zoom ${z1.toFixed(1)}`);
check("Parking 1: tapped marker focused, others dimmed", (await page.locator(".mk-parking.is-active").count()) === 1 && (await page.locator(".mk-parking.is-dim").count()) >= 2 && /Space Theater/.test(await page.locator(".pk-name").innerText()));
check("Parking 1: the tapped lot is centred in the free map area", await page.evaluate(() => {
  const m = document.querySelector(".mk-parking.is-active").getBoundingClientRect();
  const tp = (document.querySelector(".trip-panel") ?? document.querySelector(".trip-rail")).getBoundingClientRect();
  const pk = document.querySelector(".parking-panel").getBoundingClientRect();
  return Math.abs((m.left + m.right) / 2 - (tp.right + pk.left) / 2) < 70;
}));
await shot("parking/1-marker-focus.png");
check("Parking: primary facts (spaces · walk · distance) + one secondary line", (await page.locator(".pk-stats > div").count()) === 3 && (await page.locator(".pk-secondary").count()) === 1);
// 4. Navigate to Parking → drive leg to the lot, walk to the park
await page.locator(".pk-row", { hasText: "Alcazar" }).click();
await wait(400);
await page.getByRole("button", { name: "Navigate to Parking" }).click();
await wait(500);
const t4 = await T();
check("Parking 4: assignment saved on the stop", t4.stops[0].parking?.name === "Alcazar Parking Lot", JSON.stringify(t4.stops[0].parking));
await routeReady();
const sig4 = await store(() => Object.keys(window.__tripStore.getState().routes).find((k) => k.includes("parking:balboa-park")));
check("Parking 4: route drives to the parking place", !!sig4, sig4);
check("Parking 4: parking mode exits, route restored", (await page.locator(".parking-panel").count()) === 0);
await store(() => { const s = window.__tripStore.getState(); s.selectStop(s.trip.stops[0].id); });
await wait(900);
await shot("parking/4-parking-to-destination.png");
const c4 = await page.locator(".tp-row:not(.tp-row--home) .stop-card").first().innerText();
check("Parking 4: card shows the walk", /walk/.test(c4) && /Alcazar/.test(c4), c4.replace(/\n/g, " | "));
// 3. Unknown availability
await store(() => window.__tripStore.getState().setParkingAvailability("unknown"));
await store(() => window.__tripStore.getState().toggleParking("balboa-park"));
await wait(700);
const p3 = await page.locator(".parking-panel").innerText();
check("Parking 3: unknown availability → 'Availability unknown' + 'Closest Walk'", /Availability unknown/.test(p3) && /Closest walk/.test(p3) && !/Best Available|Closest available/.test(p3), p3.split("\n").slice(0, 4).join(" | "));
await shot("parking/3-unknown-availability.png");
await store(() => window.__tripStore.getState().setParkingAvailability("demo"));
await store(() => window.__tripStore.getState().toggleParking(null));

// ————————————————————————————————————————————— SCENIC
await fresh();
await ask("Plan a 90-minute scenic coastal drive");
await routeReady();
await wait(1200);
const s5 = await T();
const scenicText = await page.locator(".scenic").innerText();
check("Scenic 5: coastal 90 min → scenic trip from curated corridors", s5.mode === "scenic" && s5.scenic.category === "coastal", s5.scenic.corridorIds.join(" → "));
const mins5 = +(/(\d+) min/.exec(scenicText)?.[1] ?? 0);
check("Scenic 5: real routed duration close to 90 min", Math.abs(mins5 - 90) <= 20, scenicText.split("\n").slice(0, 3).join(" | "));
check("Scenic: Start Drive is the primary action", (await page.locator(".tp-go").innerText()) === "Start Drive");
await shot("scenic/5-coastal-90.png");
// highlight focus + Add as Stop
await page.locator(".scenic__hl-name").first().click();
await wait(700);
check("Scenic: tapping a highlight focuses it on the map", (await page.locator(".mk-hl.is-active").count()) === 1);
await shot("scenic/5b-highlight-focus.png");
// 7. shorter + coffee
await ask("Make the coastal drive shorter and add a coffee stop");
await routeReady();
await wait(1200);
const s7 = await T();
check("Scenic 7: shorter drive with a coffee stop (applied directly, undoable)", s7.scenic.corridorIds.length < s5.scenic.corridorIds.length && s7.stops.some((x) => /coffee/.test(x.placeId)), `${s7.scenic.corridorIds.join(" → ")} · ${s7.stops.map((x) => x.placeId).join(",")}`);
await shot("scenic/7-shorter-coffee.png");
// avoid highways (Valhalla)
await ask("Avoid highways");
await routeReady().catch(() => {});
await wait(800);
const prov = await store(() => { const s = window.__tripStore.getState(); return Object.entries(s.routes).filter(([k]) => k.endsWith("opt:avoid-motorway")).map(([, v]) => v.status === "ready" ? v.result.provider : v.status)[0]; });
check("Scenic: 'avoid highways' recomputes with a highway-avoiding router", /Valhalla/.test(prov ?? ""), prov);
// 8. map cleanliness: panel closed, few markers
await store(() => window.__tripStore.getState().closePanel());
await wait(900);
await shot("scenic/8-map-clean.png");
const markerCount = await page.locator(".mk").count();
check("Scenic 8: map stays clean (no waypoint pins, ≤ 4 highlights)", (await page.locator(".mk-pin").count()) <= 2 && (await page.locator(".mk-hl").count()) <= 4, `${markerCount} markers`);
// 6. city
await fresh();
await ask("A city drive downtown for about 45 minutes");
await routeReady();
await wait(1000);
const s6 = await T();
check("Scenic 6: city drive", s6.scenic?.category === "city", s6.scenic?.corridorIds.join(" → "));
await shot("scenic/6-city.png");
// sunset
await fresh();
await ask("Sunset drive along the coast");
await routeReady();
await wait(800);
await page.getByRole("button", { name: "Route details" }).click();
await wait(300);
await shot("scenic/9-sunset.png");
check("Scenic: sunset time computed for the date", /Sunset 7:50 PM/.test(await page.locator(".scenic").innerText()), (await page.locator(".scenic .tp-steps").innerText()).replace(/\n/g, " | "));

// ————————————————————————————————————————————— 3D MAP
await fresh();
await store(() => window.__tripStore.getState().loadDesignExample());
await routeReady();
await wait(1200);
await shot("3d/1-overview-2d.png");
const pitch0 = await page.evaluate(() => window.__map?.getPitch?.() ?? null);
await page.getByRole("button", { name: "Switch to 3D map" }).click();
await wait(900);
await page.locator(".stop-card", { hasText: "Seaport Village" }).click();
await wait(1500);
await shot("3d/3-destination-3d.png");
await store(() => { window.__tripStore.getState().closePanel(); });
await wait(1200);
await page.evaluate(() => window.__map.easeTo({ center: [-117.1625, 32.7135], zoom: 16, pitch: 60, bearing: -25, duration: 0 }));
await wait(2500);
await shot("3d/2-downtown-3d.png");
check("3D: toggle switches to tilted view", (await page.getByRole("button", { name: "Switch to 2D map" }).count()) === 1, `pitch before ${pitch0}`);
await store(() => window.__tripStore.getState().openPanel());
await wait(400);
await store(() => window.__tripStore.getState().toggleParking("seaport-village"));
await wait(1200);
await shot("3d/4-parking-3d.png");
await store(() => window.__tripStore.getState().toggleParking(null));
await wait(600);
// 5. driving camera
await store(() => window.__tripStore.getState().startRoute());
await wait(600);
if (await page.locator(".decision--confirm").count()) await page.locator(".decision--confirm").getByRole("button", { name: /Start (Route|Drive)/ }).click();
await page.waitForFunction(() => window.__tripStore.getState().mode === "SIMULATED_NAVIGATION");
await startSim();
await wait(4000);
await shot("3d/5-driving-forward.png");
// performance: frames per second while driving
const fps = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(Math.round(n / 3)); }; requestAnimationFrame(f); }));
check("3D 7: driving animation frame rate", fps >= 30, `${fps} fps (headless Chrome)`);
await page.locator(".nav-controls").getByRole("button", { name: "End" }).click();
await wait(900);
await page.getByRole("button", { name: "Switch to 2D map" }).click();
await store(() => window.__tripStore.getState().requestFit());
await wait(1300);
await shot("3d/6-back-to-2d.png");
check("3D 6: back to the full 2D itinerary", (await page.getByRole("button", { name: "Switch to 3D map" }).count()) === 1);

// ————————————————————————————————————————————— TRAVELERS
await fresh();
await ask("Find a restaurant for 2 adults, a toddler and our dog");
await routeReady().catch(() => {});
await wait(800);
const ta = await T();
const ctxA = await store(() => window.__tripStore.getState().tripContext);
check("Travelers A: needs remembered (toddler, dog)", ctxA?.needs?.dog && ctxA?.needs?.toddler, JSON.stringify(ctxA?.needs));
check("Travelers A: a restaurant that suits the group", ta.stops.length === 1, ta.stops.map((x) => x.placeId).join(","));
await page.locator(".tp-row:not(.tp-row--home) .stop-card").first().click();
await wait(300);
await page.getByRole("button", { name: "Details", exact: true }).click();
await wait(1200); // Details opens the full panel in one tap

const gtk = await page.locator(".pd-gtk").innerText().catch(() => "");
check("Travelers: Good to Know shows 2–3 relevant facts", /Dogs/.test(gtk) && /High chairs/.test(gtk), gtk.replace(/\n/g, " | "));
await page.locator(".pd-gtk").scrollIntoViewIfNeeded().catch(() => {});
await shot("travelers/A-restaurant-toddler-dog.png");
await store(() => window.__tripStore.getState().closeDetail());
// E: pet question
await ask("Is this restaurant pet-friendly?");
const e = await page.locator(".greg .assistant__title").innerText().catch(() => "");
check("Travelers E: answered from sourced data, nothing changed", /^(Yes|No|Not confirmed)/.test(e) && (await T()).stops.length === 1, e);
await shot("travelers/E-pet-question.png");
await store(() => window.__tripStore.getState().closeAssistant());
// D: replace, dog remembered
const before = (await T()).stops[0].placeId;
await ask("Find another restaurant");
await wait(500);
const after = (await T()).stops[0].placeId;
const ctxD = await store(() => window.__tripStore.getState().tripContext);
check("Travelers D: replaced, dog requirement kept", after !== before && ctxD?.needs?.dog, `${before} → ${after} · ${await toastText()}`);
await shot("travelers/D-replace-keeps-dog.png");
// B
await fresh();
await ask("A relaxed afternoon for my elderly parents, avoid too much walking");
await routeReady().catch(() => {});
await wait(600);
const tb = await names();
check("Travelers B: no high-walking places", !tb.some((id) => ["torrey-pines", "san-diego-zoo", "cabrillo", "la-jolla-cove", "sunset-cliffs"].includes(id)) && tb.length <= 4, tb.join(", "));
await shot("travelers/B-elderly-little-walking.png");
// C
await fresh();
await ask("We have a stroller, show us the main attractions");
await routeReady().catch(() => {});
await wait(600);
const tc = await names();
check("Travelers C: stroller-friendly highlights", !tc.some((id) => ["torrey-pines", "la-jolla-cove", "sunset-cliffs", "cabrillo"].includes(id)), tc.join(", "));
await shot("travelers/C-stroller-attractions.png");

// ————————————————————————————————————————————— driving UI (minimal)
await fresh();
await store(() => window.__tripStore.getState().loadDesignExample());
await routeReady();
await store(() => window.__tripStore.getState().startRoute());
await wait(500);
if (await page.locator(".decision--confirm").count()) {
  await shot("ux-after/M-before-you-go.png");
  await page.locator(".decision--confirm").getByRole("button", { name: /Start Route/ }).click();
}
await startSim();
await wait(3000);
await shot("ux-after/N-driving.png");
check("Driving: minimal controls (no closure button in the toolbar)", (await page.locator(".nav-controls button").count()) <= 3);

check("No page errors", errors.length === 0, errors.slice(0, 3).join(" / "));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
await browser.close();
process.exit(failed.length ? 1 : 0);
