#!/usr/bin/env node
/**
 * Before/after screenshots for the UI refinement (Tesla style + Apple Maps simplicity), driven through
 * the real UI where it matters: open → AI → request → generate → collapse → expand → card → details
 * → parking → replace → review → start navigation. Same viewports both times.
 *   OUT=before|after node scripts/capture-ui-refine.mjs     (needs an NEXT_PUBLIC_E2E=1 build)
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TAG = process.env.OUT || "before";
const OUT = join(dirname(fileURLToPath(import.meta.url)), `../docs/validation-screens/ui-refine/${TAG}`);
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || "http://localhost:3457";
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];

async function open(w, h) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE, { timeout: 60000 });
  await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 60000 });
  await page.evaluate(() => window.__tripStore.getState().resetDemo());
  await page.waitForSelector(".maplibregl-canvas", { timeout: 60000 });
  await page.waitForTimeout(1500);
  return page;
}
const waitRoute = (page) =>
  page
    .waitForFunction(() => {
      const s = window.__tripStore.getState();
      const t = s.trip;
      const ids = t.stops.map((x) => x.parking?.placeId ?? x.placeId);
      const all = t.originId ? [t.originId, ...ids, t.originId] : ids;
      return s.routes[all.join(">")]?.status === "ready";
    }, null, { timeout: 30000 })
    .catch(() => {});
const shot = async (page, name, el) => {
  await page.waitForTimeout(700);
  if (el) await page.locator(el).first().screenshot({ path: join(OUT, `${name}.png`) });
  else await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log("shot", name);
};

// ——— full flow at 1632 × 940 ———
const page = await open(1632, 940);
await shot(page, "01-home");
await shot(page, "01b-orb-idle", ".ai-orb");
await page.click(".ai-orb");
await page.waitForSelector(".assistant input");
await shot(page, "02-modal-empty");
await page.locator(".assistant input").pressSequentially("Coffee, Balboa Park, a beach walk and seafood dinner.", { delay: 6 });
await shot(page, "03-modal-typed");
await page.locator(".assistant").getByRole("button", { name: "Plan Trip" }).click();
await page.waitForTimeout(250);
await shot(page, "04-generating");
await shot(page, "04b-orb-processing", ".ai-orb");
await page.waitForFunction(() => window.__tripStore.getState().mode === "ITINERARY_REVIEW", null, { timeout: 30000 });
await waitRoute(page);
await shot(page, "05-generated-expanded");
// a saved trip so the modal shows Recent trips
await page.evaluate(() => window.__tripStore.getState().newTrip());
await page.waitForTimeout(600);
await page.click(".ai-orb");
await page.waitForSelector(".assistant input");
await shot(page, "06-modal-recent");
await shot(page, "06b-modal-crop", ".assistant");
await page.getByRole("button", { name: "Close assistant" }).click();
// the design itinerary, collapsed
await page.evaluate(() => {
  window.__tripStore.getState().loadDesignExample();
  window.__tripStore.getState().closePanel();
});
await waitRoute(page);
await shot(page, "07-collapsed");
await shot(page, "07b-rail-crop", ".trip-rail");
await page.click(".trip-rail__head");
await page.waitForSelector(".trip-panel");
await shot(page, "08-expanded");
await page.locator('.stop-card[aria-label^="Stop 2"]').click();
await shot(page, "09-card-expanded");
await shot(page, "09b-panel-crop", ".trip-panel");
await page.locator(".stop-card.is-selected").getByRole("button", { name: "Details", exact: true }).click();
await page.waitForTimeout(1600);
await shot(page, "10-details");
await page.keyboard.press("Escape");
await page.waitForTimeout(900);
const park = page.locator(".stop-card.is-selected").getByRole("button", { name: "Parking", exact: true });
if (await park.count()) {
  await park.click();
  await page.waitForSelector(".parking-panel").catch(() => {});
  await page.waitForTimeout(1500);
  await shot(page, "11-parking");
  await page.locator(".parking-panel").getByRole("button", { name: "Back to route" }).click().catch(() => {});
  await page.waitForTimeout(800);
}
// replace
await page.getByRole("button", { name: "Edit Trip" }).click();
await page.locator('.stop-card[aria-label^="Stop 3"]').click();
await page.getByRole("button", { name: /^Replace$/ }).first().click();
await page.waitForSelector(".place-opt");
await shot(page, "12-replace-picker");
await page.locator(".place-opt").first().click();
await page.locator(".picker__foot").getByRole("button", { name: "Replace" }).click();
await page.waitForTimeout(800);
await shot(page, "13-replaced-edit");
await page.getByRole("button", { name: "Save Changes" }).click();
await waitRoute(page);
await page.locator(".tp-go").click();
await page.waitForSelector(".decision--confirm", { timeout: 3000 }).catch(() => {});
await shot(page, "14-review");
await page.locator(".decision--confirm").getByRole("button", { name: /Start (Route|Drive)/ }).click().catch(() => {});
await page.waitForSelector(".nav-eta", { timeout: 8000 }).catch(() => {});
await page.locator(".nav-controls").getByRole("button", { name: "Start" }).click().catch(() => {});
await page.waitForTimeout(2500);
await shot(page, "15-navigating");
await page.close();

// ——— narrower viewports ———
for (const [w, h] of [
  [1280, 740],
  [1024, 600],
]) {
  const p = await open(w, h);
  await p.click(".ai-orb");
  await p.waitForSelector(".assistant input");
  await shot(p, `n${w}-modal`);
  await p.getByRole("button", { name: "Close assistant" }).click();
  await p.evaluate(() => {
    window.__tripStore.getState().loadDesignExample();
    window.__tripStore.getState().closePanel();
  });
  await waitRoute(p);
  await shot(p, `n${w}-collapsed`);
  await p.click(".trip-rail__head");
  await p.waitForSelector(".trip-panel");
  await p.locator('.stop-card[aria-label^="Stop 2"]').click();
  await shot(p, `n${w}-expanded`);
  await p.locator(".stop-card.is-selected").getByRole("button", { name: "Details", exact: true }).click();
  await p.waitForTimeout(1600);
  await shot(p, `n${w}-details`);
  await p.close();
}
console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
await browser.close();
