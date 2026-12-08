#!/usr/bin/env node
/**
 * Browser validation: independent trip sessions through the real UI.
 *   A  two independent trips (New Trip from the menu; Chicago; a second San Diego trip)
 *   B  reopen Trip A from History (itinerary, memory, route) and keep editing it
 *   C  New Trip after reopening; Los Angeles; A preserved
 *   D  Trip A's pending airport question stays with Trip A
 *   E  reload keeps History, nothing merged
 *   F  a late reply from Trip A never lands in Trip B
 * Screenshots: docs/validation-screens/trip-sessions/.  Needs an NEXT_PUBLIC_E2E=1 build at BASE_URL.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens/trip-sessions");
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || "http://localhost:3457";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1632, height: 940 } });
page.setDefaultTimeout(10000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/favicon|404|400/.test(m.text()) && errors.push(m.text()));

const results = [];
const check = (name, ok, info = "") => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? ` — ${info}` : ""}`);
};
const shot = (f) => page.screenshot({ path: join(OUT, f) });
const wait = (ms) => page.waitForTimeout(ms);
const S = () =>
  page.evaluate(() => {
    const s = window.__tripStore.getState();
    return {
      sessionId: s.sessionId,
      stops: s.trip.stops.map((x) => x.placeId),
      ctx: s.tripContext,
      prefs: s.preferences && { recognized: s.preferences.recognized, raw: s.preferences.raw },
      messages: s.messages.map((m) => m.text),
      sessions: s.sessions.map((x) => ({ id: x.id, title: x.title, stops: x.trip.stops.map((y) => y.placeId) })),
      undo: s.history.length,
      mode: s.mode,
      message: s.assistant.greg?.say ?? s.assistant.message ?? null,
    };
  });
const idle = () => page.waitForFunction(() => window.__tripStore.getState().assistant.phase !== "processing", null, { timeout: 20000 });
const routeReady = () =>
  page
    .waitForFunction(() => {
      const s = window.__tripStore.getState();
      const t = s.draft?.trip ?? s.trip;
      const ids = t.stops.map((x) => x.parking?.placeId ?? x.placeId);
      const all = t.originId ? [t.originId, ...ids, t.originId] : ids;
      return s.routes[all.join(">")]?.status === "ready";
    }, null, { timeout: 25000 })
    .catch(() => {});

/** Type a request in the AI orb and send it, the way a user does. */
async function ask(text) {
  await wait(400); // let a closing prompt finish its exit animation
  if (!(await page.locator(".assistant").isVisible().catch(() => false))) {
    await page.locator(".ai-orb").click();
    await page.locator(".assistant").waitFor({ state: "visible" });
    await wait(350);
  }
  await page.locator(".assistant input, .assistant textarea").first().fill(text);
  await page.locator(".assistant").getByRole("button", { name: "Send" }).click();
  await idle();
  await wait(500);
}
async function menu(item) {
  await page.locator(".trip-panel .tp-menu__btn").click();
  await page.getByRole("menuitem", { name: item }).click();
  await wait(500);
}
const markers = () => page.locator(".mk-pin").count();
const memoryText = async () => {
  await menu("What Greg remembers");
  const t = await page.locator(".tp-sheet").innerText();
  await page.locator(".tp-sheet").getByRole("button", { name: "Close" }).click();
  return t;
};

const TRIP_A = "Plan a low-budget San Diego trip with airport pickup, coffee, beaches, and seafood dinner.";

await page.goto(BASE, { timeout: 60000 });
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 30000 });
await page.waitForSelector(".maplibregl-canvas", { timeout: 20000 });
await wait(800);

/* ——— A ——— */
await ask(TRIP_A);
await page.waitForSelector(".trip-panel");
await routeReady();
await wait(800);
const A = await S();
check("A: Trip A planned (airport pickup, coffee, beach, seafood; low budget remembered)", A.stops.includes("san-airport") && A.ctx?.requiredStops.length > 0 && A.ctx?.budget?.signal === "low", `${A.stops.join(", ")} · budget ${A.ctx?.budget?.signal}`);
const memA = await memoryText();
await shot("A1-trip-a.png");

await page.evaluate(() => window.__tripStore.getState().newTrip()); // new trips start by talking to Greg
await page.waitForSelector(".trip-panel", { state: "detached" });
await wait(900);
const B0 = await S();
const toast = await page.locator(".toast").innerText().catch(() => "");
check("A: New Trip → clean map-first homepage (no panel, no markers, no route), orb visible", (await page.locator(".trip-panel, .trip-rail").count()) === 0 && (await markers()) === 0 && (await page.locator(".ai-orb").isVisible()), `markers ${await markers()}`);
check("A: new session id; no itinerary, preferences, memory, messages or undo carried over", B0.sessionId !== A.sessionId && !B0.stops.length && B0.ctx === null && B0.prefs === null && !B0.messages.length && B0.undo === 0);
check("A: Trip A saved to History automatically, no confirmation dialog", B0.sessions.length === 1 && B0.sessions[0].id === A.sessionId && /History/.test(toast), toast);
await shot("A2-new-trip-clean.png");

await page.locator(".ai-orb").click();
await wait(500);
check("A: the AI prompt lists Trip A under Recent trips (nothing pre-filled)", (await page.locator(".assistant .trip-history__item").count()) === 1 && (await page.locator(".assistant input, .assistant textarea").first().inputValue()) === "");
await shot("A3-prompt-recent-trips.png");

await ask("Plan a weekend in Chicago");
const chi = await S();
check("A: Chicago is answered plainly (San Diego only) — no San Diego itinerary, nothing inherited", !chi.stops.length && /San Diego only/.test(chi.message ?? "") && chi.ctx === null && (await markers()) === 0, chi.message);
await shot("A4-chicago-answer.png");

await ask("Plan a trip to Balboa Park and a museum");
await page.waitForSelector(".trip-panel");
await routeReady();
await wait(800);
const B = await S();
const memB = await memoryText();
const recB = (B.prefs?.recognized ?? []).join(" · ");
check("A: Trip B has only what was asked (no airport pickup, no seafood, no low budget)", !B.stops.includes("san-airport") && B.stops.includes("balboa-park") && !(B.ctx?.requiredStops ?? []).length && !B.ctx?.budget?.signal && !/budget|seafood|pickup|airport/i.test(recB) && B.prefs?.raw === "Plan a trip to Balboa Park and a museum" && !B.stops.some((p) => /seafood|fish|oscar|mitch/.test(p)), `${B.stops.join(", ")} · recognised: ${recB} · raw: ${B.prefs?.raw}`);
check("A: 'What Greg remembers' — pickup in Trip A, not in Trip B", /pickup|airport/i.test(memA) && !/pickup|airport/i.test(memB), `A: ${memA.split("\n").slice(3).join(" | ").slice(0, 160)} ‖ B: ${memB.split("\n").slice(3).join(" | ").slice(0, 160) || "(nothing)"}`);
await shot("A5-trip-b.png");

await menu("Trip history");
const rows = await page.locator(".tp-sheet .trip-history__item").allInnerTexts();
check("History lists both trips (current marked)", rows.length === 2 && rows.some((r) => /Current/.test(r)), rows.map((r) => r.replace(/\n/g, " / ")).join(" ‖ "));
await shot("H-history-two-trips.png");

/* ——— B ——— */
await page.locator(".tp-sheet .trip-history__item:not([aria-current])").first().click();
await page.waitForSelector(".tp-sheet", { state: "detached" });
await routeReady();
await wait(1200);
const RA = await S();
check("B: Trip A reopened — same session, itinerary, memory and preferences", RA.sessionId === A.sessionId && JSON.stringify(RA.stops) === JSON.stringify(A.stops) && JSON.stringify(RA.ctx) === JSON.stringify(A.ctx) && JSON.stringify(RA.prefs) === JSON.stringify(A.prefs), RA.stops.join(", "));
check("B: Trip A's route drawn, Trip B's stops not on the map", (await markers()) === A.stops.length && !(await page.locator('.mk[aria-label*="Balboa"]').count()), `${await markers()} markers`);
check("B: the airport question is back with Trip A", /airport/i.test(await page.locator(".tp-question").innerText().catch(() => "")));
await shot("B1-reopened-trip-a.png");
await ask("Remove the coffee stop");
const apply = page.getByRole("button", { name: "Apply Change" }).first();
if (await apply.waitFor({ state: "visible", timeout: 6000 }).then(() => true).catch(() => false)) {
  await shot("B2-edit-proposal.png");
  await apply.click();
  await wait(800);
}
const RA2 = await S();
check("B: the AI keeps editing Trip A (same session, change applied, Trip B untouched)", RA2.sessionId === A.sessionId && RA2.stops.length === A.stops.length - 1 && RA2.sessions.find((x) => x.id === B.sessionId)?.stops.join() === B.stops.join(), RA2.stops.join(", "));
await page.getByRole("button", { name: "Close Greg" }).click().catch(() => {});

/* ——— D (Trip A has the pending question) ——— */
await page.evaluate(() => window.__tripStore.getState().newTrip()); // new trips start by talking to Greg
await page.waitForSelector(".trip-panel", { state: "detached" });
await ask("2:30 PM");
const D = await S();
const aNow = D.sessions.find((x) => x.id === A.sessionId);
check("D: in a new trip, '2:30 PM' is not taken as Trip A's pickup time", !D.stops.length && D.ctx === null && aNow && JSON.stringify(aNow.stops) === JSON.stringify(RA2.stops), D.message);
await page.getByRole("button", { name: "Close Greg" }).click().catch(() => {});

/* ——— C ——— */
await ask("Plan a Los Angeles trip");
const C1 = await S();
check("C: Los Angeles answered plainly; nothing from San Diego appears", !C1.stops.length && /San Diego only/.test(C1.message ?? "") && (await markers()) === 0, C1.message);
await ask("Coffee and the beach this morning");
await page.waitForSelector(".trip-panel");
await routeReady();
const C = await S();
check("C: a fresh third trip; Trip A and Trip B kept unchanged in History", !C.stops.includes("san-airport") && C.sessions.length === 2 && C.sessions.find((x) => x.id === A.sessionId)?.stops.join() === RA2.stops.join() && C.sessions.find((x) => x.id === B.sessionId)?.stops.join() === B.stops.join(), C.stops.join(", "));
await page.locator(".ai-orb").click().catch(() => {});

/* ——— D (reopen A: question still there, unanswered) ——— */
await menu("Trip history").catch(() => {});
await page.locator(".tp-sheet .trip-history__item:not([aria-current])", { hasText: "OB Pier" }).first().click();
await routeReady();
await wait(800);
const D2 = await S();
check("D: reopening Trip A brings its pending airport question back, still unanswered", D2.sessionId === A.sessionId && /airport/i.test(await page.locator(".tp-question").innerText().catch(() => "")));

/* ——— E ——— */
const before = await S();
const all = before.sessions.length + 1; // the active trip is saved on reload too
await page.reload();
await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 30000 });
await wait(1200);
const E = await S();
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("ai-trip-demo-v1") ?? "{}").state?.sessions?.length ?? 0);
check("E: after reload the map is clean and every trip is still in History (no duplicates, no merge)", !E.stops.length && E.sessions.length === all - (before.sessions.some((x) => x.id === before.sessionId) ? 1 : 0) && new Set(E.sessions.map((x) => x.id)).size === E.sessions.length && stored === E.sessions.length, `${E.sessions.length} trips · ${E.sessions.map((x) => x.title).join(" / ")}`);
check("E: each restored trip still has its own stops", E.sessions.find((x) => x.id === A.sessionId)?.stops.join() === RA2.stops.join() && E.sessions.find((x) => x.id === B.sessionId)?.stops.join() === B.stops.join());
await page.locator(".ai-orb").click();
await wait(500);
await shot("E-after-reload.png");
await page.getByRole("button", { name: "Close Greg" }).click();

/* ——— F ——— */
// Hold Greg's reply on the network so it really arrives after New Trip (no artificial delay in the app).
await page.route("**/api/greg", async (route) => {
  await new Promise((r) => setTimeout(r, 1200));
  await route.continue().catch(() => {});
});
await page.locator(".ai-orb").click();
await page.locator(".assistant input, .assistant textarea").first().fill(TRIP_A);
await page.locator(".assistant").getByRole("button", { name: "Send" }).click();
await wait(60);
const fresh = await page.evaluate(() => {
  window.__tripStore.getState().newTrip();
  return window.__tripStore.getState().sessionId;
});
await wait(2500);
const F = await S();
await page.unroute("**/api/greg");
check("F: Trip A's late reply did not land in Trip B", F.sessionId === fresh && !F.stops.length && F.ctx === null && (await page.locator(".trip-panel").count()) === 0 && F.sessions.length === E.sessions.length);

/* ——— map still works ——— */
await page.locator(".map-zoom__view").click();
await wait(900);
const pitch = await page.evaluate(() => window.__map.getPitch());
check("Map: 2D/3D toggle still works", pitch > 40, `pitch ${pitch.toFixed(1)}`);
await page.locator(".map-zoom__view").click();
check("No page errors", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
