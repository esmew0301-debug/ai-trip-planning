#!/usr/bin/env node
/**
 * Smoke test for a deployed (or locally served) production build — no E2E hooks needed.
 *   BASE_URL=https://… node scripts/smoke-deploy.mjs
 * Checks the page, static assets and API routes respond, then drives the real UI:
 * open → AI → request → generate → details → collapse → expand → Start Route → navigation.
 * Screenshots: docs/validation-screens/deploy/.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = (process.env.BASE_URL || "http://localhost:3457").replace(/\/$/, "");
const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens/deploy");
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, info = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? ` — ${info}` : ""}`);
};

// ——— HTTP ———
const get = async (p, init) => {
  const r = await fetch(BASE + p, init);
  return { status: r.status, type: r.headers.get("content-type") || "", body: await r.text() };
};
const home = await get("/");
check("GET / is the app (200, HTML)", home.status === 200 && /text\/html/.test(home.type) && /<html/i.test(home.body), `${home.status} ${home.type}`);
const avatar = await get("/demo/avatar.jpg");
check("static asset from public/ is served", avatar.status === 200, String(avatar.status));
const plan = await get("/api/planning", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: "generate", input: "Coffee, Balboa Park and a beach walk" }),
});
let planJson = {};
try {
  planJson = JSON.parse(plan.body);
} catch {}
check("POST /api/planning generates a trip (serverless function)", plan.status === 200 && planJson.ok === true && planJson.proposal?.trip?.stops?.length > 0, `${plan.status} · ${planJson.proposal?.trip?.stops?.length ?? 0} stops`);
const gs = await get("/api/google/status");
check("GET /api/google/status responds (JSON)", gs.status === 200 && /json/.test(gs.type), `${gs.status} ${gs.body.slice(0, 80)}`);
const nf = await get("/definitely-not-a-page");
check("unknown path gives the app's 404, not the platform's", nf.status === 404 && /<html/i.test(nf.body), String(nf.status));

// ——— Browser ———
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1632, height: 940 } });
page.setDefaultTimeout(30000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const failed = [];
page.on("response", (r) => {
  if (r.status() >= 400 && r.url().startsWith(BASE)) failed.push(`${r.status()} ${r.url().slice(BASE.length)}`);
});
const shot = (n) => page.screenshot({ path: join(OUT, `${n}.png`) });

await page.goto(BASE, { timeout: 90000 });
await page.waitForSelector(".maplibregl-canvas", { timeout: 90000 });
await page.waitForTimeout(2500);
check("map renders (MapLibre canvas) with orb, status bar and dock", (await page.locator(".ai-orb").isVisible()) && (await page.locator(".status-bar").count()) === 1 && (await page.locator(".dock").count()) === 1);
await shot("1-home");

await page.click(".ai-orb");
await page.waitForSelector(".assistant input");
await page.locator(".assistant input").pressSequentially("Coffee, Balboa Park, a beach walk and seafood dinner.", { delay: 5 });
await page.locator(".assistant").getByRole("button", { name: "Send" }).click();
await page.waitForSelector(".trip-panel .stop-card", { timeout: 60000 });
await page.waitForTimeout(3000);
const stops = await page.locator(".trip-panel .stop-card").count();
check("AI request generates an itinerary", stops >= 3, `${stops} rows`);
const pins = await page.locator(".mk-pin").count();
check("stops appear on the map", pins >= 2, `${pins} pins`);
await shot("2-generated");

await page.locator(".trip-panel .stop-card").nth(1).click();
await page.locator(".stop-card.is-selected").getByRole("button", { name: "Details", exact: true }).click();
await page.waitForSelector(".place-detail", { timeout: 15000 });
await page.waitForTimeout(1800);
check("Details opens for a stop", await page.locator(".place-detail").isVisible());
await shot("3-details");
await page.keyboard.press("Escape");
await page.waitForTimeout(600);

// Greg changes the trip (no manual editing controls exist).
const rowsBefore = await page.locator(".trip-panel .stop-card:not(.stop-card--home)").count();
await page.click(".ai-orb");
await page.locator(".greg .assistant__row input").fill("Skip the coffee stop.");
await page.locator(".greg").getByRole("button", { name: "Send" }).click();
await page.waitForFunction((n) => document.querySelectorAll(".trip-panel .stop-card:not(.stop-card--home)").length === n - 1, rowsBefore, { timeout: 30000 }).catch(() => {});
await page.locator(".toast").getByRole("button", { name: /Undo/ }).waitFor({ timeout: 30000 }).catch(() => {});
const rowsAfter = await page.locator(".trip-panel .stop-card:not(.stop-card--home)").count();
check("Greg: “Skip the coffee stop.” removes it (with Undo)", rowsAfter === rowsBefore - 1 && (await page.locator(".toast").getByRole("button", { name: /Undo/ }).count()) === 1, `${rowsBefore} → ${rowsAfter}`);
check("no manual editing controls (Edit Trip, drag, Replace)", (await page.locator(".stop-card__grip, .tp-add").count()) === 0 && !/Edit Trip/.test(await page.locator(".trip-panel").innerText()));
await page.waitForTimeout(2000);
await shot("3b-greg-edit");

await page.locator(".tp-collapse").click();
await page.waitForSelector(".trip-rail");
check("panel collapses to the rail", await page.locator(".trip-rail").isVisible(), `${(await page.locator(".trip-rail__name").allInnerTexts()).join(", ")}`);
await shot("4-collapsed");
await page.click(".trip-rail__head");
await page.waitForSelector(".trip-panel");

await page.locator(".tp-go").click();
await page.locator(".decision--confirm").getByRole("button", { name: /Start (Route|Drive)/ }).click({ timeout: 3000 }).catch(() => {});
await page.waitForSelector(".nav-eta", { timeout: 20000 });
await page.locator(".nav-controls").getByRole("button", { name: "Start" }).click();
await page.waitForTimeout(3000);
check("Start Route → simulated navigation runs", await page.locator(".nav-eta").isVisible());
const rail = await page.evaluate(() => { const r = document.querySelector(".nav-rail"); return r ? { text: r.innerText.trim(), icons: r.querySelectorAll(".nav-rail__col .nav-rail__icon").length, arrow: r.querySelectorAll(".nav-rail__arrow").length } : null; });
check("driving: icon-only route rail with the blue active arrow", !!rail && rail.text === "" && rail.icons >= 2 && rail.arrow === 1, JSON.stringify(rail));
await shot("5-navigating");

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
check("no failed same-origin requests", failed.length === 0, failed.slice(0, 5).join(", "));
await browser.close();
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length} passed · ${BASE}`);
process.exit(passed === results.length ? 0 : 1);
