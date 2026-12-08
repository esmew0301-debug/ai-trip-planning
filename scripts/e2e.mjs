#!/usr/bin/env node
/**
 * End-to-end acceptance run (spec §30, tests A–N + P) in a real browser.
 *
 *   npm run dev            # in one terminal (or: npm run build && npm start)
 *   npm run test:e2e       # BASE_URL=http://localhost:3000 by default
 *
 * Uses the locally installed Google Chrome (channel "chrome"). Screenshots → docs/validation-screens/.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BASE_URL || "http://localhost:3000";
const OUT = join(root, "docs/validation-screens");
mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (f.startsWith("FAIL-")) rmSync(join(OUT, f));
const [W, H] = (process.env.VIEWPORT || "1632x940").split("x").map(Number);

const results = [];
const consoleErrors = [];
let page;

async function shot(name) {
  await page.screenshot({ path: join(OUT, `${name}.png`) });
}
const state = () => page.evaluate(() => {
  const s = window.__tripStore.getState();
  const t = s.draft?.trip ?? s.trip;
  const sig = (t.originId ? [t.originId, ...t.stops.map((x) => x.placeId), t.originId] : t.stops.map((x) => x.placeId)).join(">");
  return {
    mode: s.mode,
    stops: t.stops.map((x) => x.placeId),
    committed: s.trip.stops.map((x) => x.placeId),
    stopIds: t.stops.map((x) => x.id),
    selected: s.selectedStopId,
    draft: !!s.draft,
    routeStatus: s.routes[sig]?.status,
    routeSig: s.routes[sig]?.status === "ready" ? s.routes[sig].result.signature : null,
    sig,
    phase: s.assistant.phase,
    nav: s.nav,
    history: s.history.length,
  };
});
const waitRoute = async (timeout = 15000) => {
  await page.waitForFunction(() => {
    const s = window.__tripStore.getState();
    const t = s.draft?.trip ?? s.trip;
    const sig = (t.originId ? [t.originId, ...t.stops.map((x) => x.placeId), t.originId] : t.stops.map((x) => x.placeId)).join(">");
    return s.routes[sig]?.status === "ready" || s.routes[sig]?.status === "error";
  }, null, { timeout });
  await page.waitForTimeout(500);
};
const pinCount = () => page.locator(".mk-pin").count();

async function test(id, name, fn) {
  const t0 = Date.now();
  try {
    const note = await fn();
    results.push({ id, name, pass: true, ms: Date.now() - t0, note: note ?? "" });
    console.log(`✓ ${id} ${name}${note ? ` — ${note}` : ""}`);
    if (process.env.DEBUG) console.log("   state:", JSON.stringify(await state().then((x) => ({ c: x.committed, d: x.draft && x.stops, mode: x.mode }))));
  } catch (e) {
    results.push({ id, name, pass: false, ms: Date.now() - t0, note: String(e.message ?? e).split("\n")[0] });
    console.log(`✗ ${id} ${name} — ${String(e.message).split("\n").slice(0, 8).join("\n")}`);
    await shot(`FAIL-${id}`).catch(() => {});
  }
}
function assert(c, msg) {
  if (!c) throw new Error(msg);
}

const browser = await chromium.launch({ channel: "chrome", headless: process.env.HEADED ? false : true });
page = await browser.newPage({ viewport: { width: W, height: H } });
page.on("console", (m) => m.type() === "error" && !/favicon|status of 503|ERR_ABORTED/i.test(m.text()) /* 503 = the simulated routing outage in test L */ && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));

await page.goto(BASE, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });

const emptyChecksAllowingCache = async () => {
  const s = await state();
  assert(s.stops.length === 0, `expected no stops, got ${s.stops.join(",")}`);
  assert((await pinCount()) === 0 && (await page.locator(".mk-chip").count()) === 0 && (await page.locator(".mk-origin").count()) === 0, "map not cleared");
  assert((await page.locator(".trip-panel, .trip-rail").count()) === 0 && (await page.locator(".ai-orb").isVisible()), "empty state shows a panel");
};
const emptyChecks = async () => {
  const s = await state();
  assert(s.stops.length === 0, `expected no stops, got ${s.stops.join(",")}`);
  assert((await pinCount()) === 0, "pins on an empty trip");
  assert((await page.locator(".mk-chip").count()) === 0, "travel chips on an empty trip");
  assert((await page.locator(".mk-origin").count()) === 0, "a Home/origin marker on an empty trip");
  const routeFeatures = await page.evaluate(() => Object.keys(window.__tripStore.getState().routes).length);
  assert(routeFeatures === 0, "a route was requested for an empty trip");
  assert((await page.locator(".trip-panel, .trip-rail").count()) === 0 && (await page.locator(".ai-orb").isVisible()), "empty state shows a panel");
};

await test("A", "First load: map + AI orb only — no panel, no route, no stops", async () => {
  await page.waitForSelector(".maplibregl-canvas", { timeout: 20000 });
  await page.waitForSelector(".ai-orb");
  await page.waitForTimeout(1500);
  for (const sel of [".status-bar", ".dock", ".ai-orb"]) assert(await page.locator(sel).count(), `missing ${sel}`);
  await emptyChecks();
  assert(await page.locator(".gcfg-chip").isVisible(), "no truthful Google configuration notice");
  await shot("A-empty");
  return "0 stops, 0 pins, 0 chips, no origin, no route request; config notice shown";
});

await test("B", "Orb opens the input: plain field, blue border while typing (no glow)", async () => {
  await page.click(".ai-orb");
  await page.waitForSelector(".assistant input");
  const field = page.locator(".assistant .glass-field");
  await page.locator(".assistant input").fill("");
  await page.locator(".assistant input").pressSequentially("I want coffee, a museum and some shopping this morning, not too much driving.", { delay: 8 });
  const st = await field.getAttribute("data-state");
  assert(st === "typing", `field state ${st}`);
  const stroke = await page.locator(".assistant .ring-base").evaluate((e) => getComputedStyle(e).stroke);
  const glow = await field.evaluate((e) => getComputedStyle(e).boxShadow);
  assert(/62, 106, 225/.test(stroke), `border not blue while typing: ${stroke}`);
  assert(glow === "none", `field has a glow: ${glow}`);
  await page.waitForTimeout(250);
  await shot("B-typing");
  return `data-state=${st}, border ${stroke}, no glow`;
});

let tripA;
await test("C", "Trip generation in Demo Mode; different inputs → different trips", async () => {
  await page.locator(".assistant").getByRole("button", { name: "Plan Trip" }).click();
  await page.waitForFunction(() => window.__tripStore.getState().mode === "PLANNING", null, { timeout: 3000 }).catch(() => {});
  await shot("C-generating");
  await page.waitForFunction(() => window.__tripStore.getState().mode === "ITINERARY_REVIEW", null, { timeout: 10000 });
  await waitRoute();
  tripA = (await state()).stops;
  assert(tripA.length > 0, "no stops generated");
  await shot("C-generated-1");
  await page.click(".ai-orb");
  await page.locator(".assistant input").fill("A relaxing coastal afternoon with Italian food and a sunset stop, around four hours.");
  await page.keyboard.press("Enter");
  await page.waitForFunction((prev) => JSON.stringify(window.__tripStore.getState().trip.stops.map((s) => s.placeId)) !== prev, JSON.stringify(tripA), { timeout: 10000 });
  await waitRoute();
  const b = (await state()).stops;
  assert(JSON.stringify(tripA) !== JSON.stringify(b), "same trip for different inputs");
  await shot("C-generated-2");
  // unsupported input keeps text and explains
  await page.click(".ai-orb");
  await page.locator(".assistant input").fill("asdf qwerty");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".assistant__error");
  const kept = await page.locator(".assistant input").inputValue();
  assert(kept === "asdf qwerty", "input lost after failed request");
  await shot("C-unsupported");
  await page.getByRole("button", { name: "Close assistant" }).click();
  return `A: ${tripA.join(", ")} | B: ${b.join(", ")}`;
});

await test("Q", "Reload lists the trip in History (never auto-restores); reopening restores it; New trip and Reset return to the empty state", async () => {
  const before = (await state()).stops;
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".ai-orb");
  await page.waitForTimeout(800);
  await emptyChecks();
  await page.click(".ai-orb");
  assert(await page.locator(".assistant .trip-history__item").first().isVisible(), "saved trip not listed under Recent trips");
  await shot("Q-resume-offer");
  await page.locator(".assistant .trip-history__item").first().click();
  await waitRoute();
  const resumed = await state();
  assert(JSON.stringify(resumed.committed) === JSON.stringify(before), "resumed trip differs");
  // New trip → empty (the trip is saved to History)
  await page.locator(".trip-panel .tp-menu__btn").click();
  await page.getByRole("menuitem", { name: "New trip" }).click();
  await page.waitForSelector(".trip-panel", { state: "detached" });
  await page.waitForTimeout(600);
  await emptyChecksAllowingCache();
  // Reset → empty, nothing offered
  await page.evaluate(() => window.__tripStore.getState().resetDemo());
  await page.waitForTimeout(600);
  await emptyChecksAllowingCache();
  await page.click(".ai-orb");
  assert((await page.locator(".assistant .trip-history__item").count()) === 0, "reset still lists the saved trip");
  await page.getByRole("button", { name: "Close assistant" }).click();
  return "reload → empty + Recent trips; reopening restores; New trip & Reset → empty";
});

// The remaining tests start from the itinerary shown in the design (Demo menu → Load design example).
await page.evaluate(() => {
  const st = window.__tripStore.getState();
  st.loadDesignExample();
  window.__tripStore.getState().closePanel();
});
await waitRoute();

await test("D", "Destination selection: card ↔ map marker", async () => {
  await page.click(".trip-rail__head");
  await page.waitForSelector(".trip-panel");
  await page.locator('.stop-card[aria-label^="Stop 2"]').click();
  const s = await state();
  assert(s.selected === s.stopIds[1], "card did not select stop");
  await page.waitForTimeout(800);
  assert((await page.locator(".mk-pin.is-selected").count()) === 1, "map pin not highlighted");
  await shot("D-selected");
  // map → card
  await page.locator(".mk-pin").nth(3).click({ force: true });
  const s2 = await state();
  assert(s2.selected === s2.stopIds[2] || s2.selected !== s.selected, "map click did not change selection");
  return "card→pin and pin→card agree";
});

await test("E", "Add stop: list, map and route update", async () => {
  await page.getByRole("button", { name: "Edit Trip" }).click();
  await page.locator('.tp-add__btn[aria-label="Add a stop at position 3"]').click();
  await page.waitForSelector(".picker");
  await page.locator(".picker input").fill("coffee");
  await page.locator(".place-opt").first().click();
  await page.waitForSelector(".picker__preview .is-cost, .picker__preview .is-save", { timeout: 15000 });
  await shot("E-detour-preview");
  await page.getByRole("button", { name: "Add Stop" }).click();
  await waitRoute();
  const s = await state();
  assert(s.stops.length === 5, `expected 5 stops, got ${s.stops.length}`);
  assert((await pinCount()) === 5, "map pins not updated");
  assert(s.routeStatus === "ready" && s.routeSig === s.sig, "route not recalculated for new order");
  await shot("E-added");
  return `added ${s.stops[2]}`;
});

await test("F", "Remove stop: list, map and route update", async () => {
  const before = await state();
  await page.locator(`.stop-card[aria-label^="Stop 4"]`).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await waitRoute();
  const s = await state();
  assert(s.stops.length === before.stops.length - 1, "stop count unchanged");
  assert((await pinCount()) === s.stops.length, "pins out of sync");
  assert(s.routeSig === s.sig, "route out of sync");
  return `removed ${before.stops[3]}`;
});

await test("G", "Replace the restaurant; other stops unchanged", async () => {
  const before = await state();
  const idx = before.stops.indexOf("bencotto");
  await page.locator(`.stop-card[aria-label^="Stop ${idx + 1}"]`).click();
  await page.getByRole("button", { name: /^Replace$/ }).first().click();
  await page.waitForSelector(".picker");
  await page.locator(".place-opt").first().click();
  await page.locator(".picker__foot").getByRole("button", { name: "Replace" }).click();
  await waitRoute();
  const s = await state();
  assert(s.stops[idx] !== "bencotto", "not replaced");
  before.stopIds.forEach((id, i) => i !== idx && assert(s.stopIds[i] === id, `stop ${i} changed`));
  await shot("G-replaced");
  return `${before.stops[idx]} → ${s.stops[idx]}`;
});

await test("H", "Reorder by drag-and-drop; route follows", async () => {
  const before = await state();
  // Deselect so cards are compact and the drop target is on screen.
  await page.evaluate(() => window.__tripStore.getState().selectStop(null));
  await page.waitForTimeout(300);
  const grip = page.locator(".stop-card__grip").first();
  await page.locator(".tp-scroll").evaluate((e) => (e.scrollTop = 0));
  const target = page.locator(".stop-card__grip").nth(1);
  const a = await grip.boundingBox();
  const b = await target.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + 20, { steps: 4 });
  await page.mouse.move(a.x + a.width / 2, b.y + b.height * 0.7, { steps: 14 });
  await page.waitForTimeout(150);
  await shot("H-dragging");
  await page.mouse.up();
  await waitRoute();
  const s = await state();
  assert(JSON.stringify(s.stopIds) !== JSON.stringify(before.stopIds), "order unchanged after drag");
  assert(s.routeSig === s.sig, "route not recalculated after reorder");
  // accessible alternative: Move up
  await page.evaluate((id) => window.__tripStore.getState().selectStop(id), s.stopIds[1]);
  await page.waitForTimeout(600); // selected card scrolls into view smoothly
  await page.getByRole("button", { name: "Move up" }).click();
  await waitRoute();
  const s2 = await state();
  assert(JSON.stringify(s2.stopIds) !== JSON.stringify(s.stopIds), "Move up had no effect");
  return `drag: ${before.stops.join(",")} → ${s.stops.join(",")}; Move up: → ${s2.stops.join(",")}`;
});

await test("J", "Save commits, Cancel discards", async () => {
  const draftStops = (await state()).stops;
  await page.getByRole("button", { name: "Save Changes" }).click();
  const s = await state();
  assert(!s.draft && JSON.stringify(s.committed) === JSON.stringify(draftStops), "save did not commit");
  await page.getByRole("button", { name: "Edit Trip" }).click();
  await page.evaluate(() => window.__tripStore.getState().selectStop(null)); // a card click toggles selection
  await page.locator(".stop-card").nth(1).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await page.locator(".tp-foot").getByRole("button", { name: "Cancel" }).click();
  const s2 = await state();
  assert(JSON.stringify(s2.committed) === JSON.stringify(draftStops) && !s2.draft, "cancel did not discard");
  return "ok";
});

await test("K", "Undo restores the previous valid itinerary", async () => {
  const before = (await state()).committed;
  await page.locator('.tp-foot button[aria-label="Undo last change"]').click();
  await waitRoute();
  const s = await state();
  assert(JSON.stringify(s.committed) !== JSON.stringify(before), "undo had no effect");
  assert(JSON.stringify(s.committed) === JSON.stringify(["la-jolla-cove", "bencotto", "sunset-cliffs", "seaport-village"]), `unexpected: ${s.committed}`);
  return "back to the design itinerary";
});

await test("I", "Orb edit: 'Move Sunset Cliffs to the last stop' applies directly with Undo", async () => {
  await page.click(".ai-orb");
  await page.locator(".assistant input").fill("Move Sunset Cliffs to the last stop.");
  await page.waitForTimeout(200);
  await shot("I-prompt");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => { const t = window.__tripStore.getState().trip; return t.stops[t.stops.length - 1].placeId === "sunset-cliffs"; }, null, { timeout: 10000 });
  await waitRoute();
  const s = await state();
  assert(s.committed[s.committed.length - 1] === "sunset-cliffs", "not last after edit");
  assert(s.routeSig === s.sig, "map route not updated");
  assert(await page.locator(".toast").filter({ hasText: "Undo" }).count(), "no Undo toast");
  await shot("I-applied");
  // Removing a stop is destructive: it still asks first, and Cancel leaves the trip unchanged.
  const before = (await state()).committed;
  await page.click(".ai-orb");
  await page.locator(".assistant input").fill("Remove Bencotto");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".decision", { timeout: 8000 });
  const asked = true;
  if (asked) {
    await shot("I-proposal");
    await page.locator(".decision").getByRole("button", { name: "Cancel" }).click();
  }
  const r = await state();
  assert(JSON.stringify(r.committed) === JSON.stringify(before) && !r.draft, "reject changed the trip");
  if (await page.locator(".assistant").count()) await page.getByRole("button", { name: "Close assistant" }).click().catch(() => {});
  return `applied directly with Undo; removal ${asked ? "asked first and was cancelled" : "not proposed"}`;
});

await test("L", "Route failure keeps itinerary and recovers", async () => {
  await page.locator(".demo-menu .demo-badge--btn").click();
  await page.getByLabel("Simulate routing outage").check();
  await page.locator(".demo-menu .demo-badge--btn").click();
  await page.getByRole("button", { name: "Edit Trip" }).click();
  await page.evaluate(() => window.__tripStore.getState().selectStop(null));
  await page.locator(".stop-card").nth(1).click();
  await page.getByRole("button", { name: "Move down" }).click();
  await waitRoute();
  const s = await state();
  assert(s.routeStatus === "error", `expected error, got ${s.routeStatus}`);
  assert(s.stops.length === 4, "itinerary lost on routing failure");
  await page.waitForSelector(".route-status--error");
  await shot("L-route-error");
  await page.locator(".demo-menu .demo-badge--btn").click();
  await page.getByLabel("Simulate routing outage").uncheck();
  await page.locator(".demo-menu .demo-badge--btn").click();
  await page.locator(".route-status--error").getByRole("button", { name: "Retry" }).click().catch(() => {});
  await waitRoute();
  const s2 = await state();
  assert(s2.routeStatus === "ready", "retry did not recover");
  await page.getByRole("button", { name: "Save Changes" }).click();
  return "error shown, list preserved, retry recovered";
});

await test("M", "Confirmation → navigation", async () => {
  await page.locator(".tp-go").click();
  const confirm = await page.waitForSelector(".decision--confirm", { timeout: 1500 }).then(() => true).catch(() => false);
  if (confirm) {
    await shot("M-confirm");
    await page.locator(".decision--confirm").getByRole("button", { name: /Start (Route|Drive)/ }).click();
  }
  await page.waitForSelector(".nav-eta", { timeout: 5000 });
  const s = await state();
  assert(s.mode === "SIMULATED_NAVIGATION", "not navigating");
  return "ok";
});

await test("N", "Drive simulation: start, advance, arrive, continue", async () => {
  await page.locator(".nav-controls").getByRole("button", { name: "Start" }).click();
  await page.waitForTimeout(2500);
  const s1 = await state();
  assert(s1.nav.meters > 0, "car did not move");
  await shot("N-driving");
  await page.getByRole("button", { name: "Next stop" }).click();
  await page.waitForSelector(".nav-arrive");
  await page.waitForTimeout(500);
  await shot("N-arrived");
  const dest1 = await page.locator(".nav-arrive h2").textContent();
  await page.locator(".nav-arrive").getByRole("button", { name: /Continue to/ }).click();
  await page.waitForTimeout(800);
  const s2 = await state();
  assert(s2.nav.legIndex === 1, "did not advance to next leg");
  const eta = await page.locator(".nav-eta__to").textContent();
  // closure demo
  await page.getByRole("button", { name: "Next stop" }).click();
  await page.waitForSelector(".nav-arrive");
  await page.locator(".nav-arrive").getByRole("button", { name: "Simulate closure of next stop" }).click();
  await page.waitForSelector(".nav-alert");
  await page.waitForTimeout(500); // let the arrival card fade out
  await shot("N-closure");
  await page.getByRole("button", { name: "Find open option" }).click();
  await page.waitForSelector(".nav-alert >> text=Go here instead", { timeout: 8000 }).catch(() => {});
  await page.getByRole("button", { name: "End", exact: true }).click();
  await page.waitForFunction(() => window.__tripStore.getState().mode === "ITINERARY_REVIEW");
  return `arrived at ${dest1}, then ${eta}`;
});

await test("P", "Typing stays responsive with map + glass active", async () => {
  await page.click(".ai-orb");
  const ta = page.locator(".assistant input");
  await ta.fill("");
  const t0 = Date.now();
  await ta.pressSequentially("Add another beach after La Jolla Cove and spend more time there", { delay: 0 });
  const ms = Date.now() - t0;
  const perKey = ms / 63;
  await page.getByRole("button", { name: "Close assistant" }).click();
  assert(perKey < 40, `slow typing: ${perKey.toFixed(1)} ms/key`);
  return `${perKey.toFixed(1)} ms per keystroke (incl. automation overhead)`;
});

await test("O", "Visual states captured for fidelity review", async () => {
  await page.locator(".trip-panel .tp-menu__btn").click();
  await page.getByRole("menuitem", { name: "Show map overview" }).click();
  await page.waitForTimeout(1200);
  await page.locator(".mk-pin").first().click({ force: true });
  await page.waitForTimeout(900);
  await shot("O-detail-compact");
  await page.getByRole("button", { name: "Show more" }).click();
  await page.waitForTimeout(400);
  await shot("O-detail-expanded");
  await page.locator(".place-detail").getByRole("button", { name: /Nearby parking/i }).click();
  await page.waitForTimeout(1200);
  await shot("O-parking");
  return "see docs/validation-screens";
});

await test("R", "No-key mode is labelled: exact blockers, no fake photos, no Google claims", async () => {
  // Status: every Google service says why it is not working.
  const status = await page.evaluate(() => fetch("/api/google/status").then((r) => r.json()));
  assert(!status.places.ok && status.places.blocker.code === "missing_server_key", `places status: ${JSON.stringify(status.places)}`);
  assert(!status.routes.ok && status.routes.blocker.code === "missing_server_key", "routes status");
  const search = await page.evaluate(() => fetch("/api/places/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: "Balboa Park" }) }).then(async (r) => ({ status: r.status, json: await r.json() })));
  assert(search.status === 503 && search.json.blocker?.code === "missing_server_key", `search without key: ${search.status}`);
  // Photos: a place without a photo shows no image area at all; no illustration classes anywhere.
  // Catalogue photos are verified Wikimedia Commons files: each one loads and carries author + license.
  await page.evaluate(() => {
    const s = window.__tripStore.getState();
    const st = s.trip.stops.find((x) => x.placeId === "la-jolla-cove") ?? s.trip.stops.find((x) => x.placeId !== "bencotto");
    s.selectStop(st.id, { openDetail: true });
    s.setDetailExpanded(true);
  });
  await page.waitForTimeout(1200);
  const commons = await page.locator(".place-detail .pd-photos [data-photo-source=commons]").count();
  const credits = await page.locator(".place-detail .pd-photos .photo-tile__credit").allTextContents();
  const loaded = await page.locator(".place-detail .pd-photos img").evaluateAll((els) => els.every((im) => im.complete && im.naturalWidth > 0));
  assert(commons > 0 && credits.length === commons && credits.every((c) => / · (CC|Public domain)/.test(c)) && loaded, `commons photos/credits: ${commons} ${JSON.stringify(credits)} loaded=${loaded}`);
  await shot("R-commons-photos");
  // A place without a verified photo shows NO image area (no stand-in, no empty box); the panel still
  // says it is the offline preview.
  await page.evaluate(() => window.__tripStore.getState().openPlaceDetail("lofty-coffee"));
  await page.evaluate(() => window.__tripStore.getState().setDetailExpanded(true));
  await page.waitForTimeout(500);
  assert((await page.locator(".place-detail .pd-photos, .place-detail .photo-tile, .place-detail img").count()) === 0, "a place without a photo still shows an image area");
  assert(!/No photo/i.test(await page.locator(".place-detail").textContent()), "no-photo placeholder text still shown");
  assert((await page.locator('[class*="photo-tile--v"], [class*="photo-tile--beach"], [class*="photo-tile--park"]').count()) === 0, "illustration tiles still used");
  assert((await page.locator(".place-detail").textContent()).includes("Offline preview"), "detail card doesn't say offline preview");
  await shot("R-no-photo-state");
  await page.locator(".pd-close").click();
  await page.locator(".gcfg-chip").click();
  await page.waitForTimeout(300);
  assert((await page.locator(".gcfg-list li.is-bad").count()) === 3, "notice should list 3 blocked/missing services");
  await shot("R-blockers");
  return "status + search return missing_server_key; no-photo state labelled; no illustrations";
});

const pass = results.filter((r) => r.pass).length;
console.log(`\n${pass}/${results.length} passed`);
if (consoleErrors.length) console.log("Console errors:\n" + [...new Set(consoleErrors)].slice(0, 15).join("\n"));
writeFileSync(join(OUT, "results.json"), JSON.stringify({ base: BASE, viewport: `${W}x${H}`, at: new Date().toISOString(), results, consoleErrors: [...new Set(consoleErrors)] }, null, 2));
await browser.close();
process.exit(pass === results.length ? 0 : 1);
