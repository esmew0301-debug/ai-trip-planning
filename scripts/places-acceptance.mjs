#!/usr/bin/env node
/**
 * Google Places / Photos / Routes acceptance test (real browser, real network).
 *
 *   npm run dev                      # with the Google keys in .env.local
 *   npm run test:places              # BASE_URL=http://localhost:3000 by default
 *
 * For Sunset Cliffs Natural Park, La Jolla Cove and Balboa Park it checks:
 *   1. the search resolves a Google Place ID with the right name;
 *   2. every photo's resource name is places/<that Place ID>/photos/…, i.e. the photo belongs to the place;
 *   3. /api/places/photo redirects to an image that the browser actually loads (HTTP 200, naturalWidth > 0);
 *   4. the itinerary card and the detail panel show that place, with the photo author's attribution;
 *   5. the map is drawn by Google Maps JS and the route came from the Google Routes API.
 * If the status endpoint reports a blocker, the run stops there and prints the exact blocker and fix.
 * When the server points at the test mock (scripts/mock-google.mjs), the report says MOCK everywhere.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BASE_URL || "http://localhost:3000";
const TARGETS = ["Sunset Cliffs Natural Park", "La Jolla Cove", "Balboa Park"];
const report = { base: BASE, at: new Date().toISOString(), mock: false, status: null, places: [], browser: {}, verdict: "" };

const status = await fetch(`${BASE}/api/google/status?refresh=1`).then((r) => r.json());
report.status = status;
report.mock = !!status.mock;
const OUT = join(root, "docs/validation-screens", report.mock ? "places-MOCK" : "places-live");
mkdirSync(OUT, { recursive: true });
const tag = report.mock ? "[MOCK — not Google data] " : "";
const save = (verdict) => {
  report.verdict = verdict;
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  console.log(`\n${tag}${verdict}\nReport: ${join(OUT, "report.json")}`);
};

const blockers = ["places", "routes"].filter((k) => !status[k].ok).map((k) => status[k].blocker);
if (blockers.length) {
  for (const b of blockers) console.log(`✗ ${b.api}: ${b.message}\n  Fix: ${b.fix}${b.detail ? `\n  Google said: ${b.detail}` : ""}${b.link ? `\n  ${b.link}` : ""}`);
  save(`BLOCKED by configuration — ${blockers.map((b) => `${b.api}: ${b.code}`).join("; ")}`);
  process.exit(2);
}

let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? "✓" : "✗"} ${tag}${msg}`);
  if (!ok) failures++;
  return ok;
};

// ——— 1–3 over HTTP ———
for (const name of TARGETS) {
  const r = await fetch(`${BASE}/api/places/search`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: `${name}, San Diego`, max: 3 }) }).then((x) => x.json());
  const top = r.places?.[0];
  const entry = { query: name, placeId: top?.id, name: top?.name, address: top?.address, photos: top?.photos?.length ?? 0 };
  report.places.push(entry);
  if (!check(!!top, `${name}: search returned a place`)) continue;
  check(top.name.toLowerCase().includes(name.toLowerCase().split(" ").slice(0, 2).join(" ")), `${name}: resolved to “${top.name}” · Place ID ${top.id}`);
  const names = top.photos.map((p) => decodeURIComponent(new URL(p.src, BASE).searchParams.get("name") ?? ""));
  entry.photoNames = names.slice(0, 3);
  check(names.length > 0 && names.every((n) => n.startsWith(`places/${top.id}/photos/`)), `${name}: ${names.length} photos, all named places/${top.id}/photos/… (they belong to this place)`);
  check(top.photos.every((p) => p.attributions.length > 0), `${name}: every photo carries author attribution (${top.photos[0]?.attributions[0]?.displayName ?? "—"})`);
  if (top.photos[0]) {
    const res = await fetch(new URL(top.photos[0].src, BASE), { redirect: "manual" });
    const loc = res.headers.get("location") ?? "";
    entry.photoRedirect = { status: res.status, host: loc ? new URL(loc).host : null };
    check(res.status === 302 && !!loc && !loc.includes("key="), `${name}: photo endpoint → ${res.status} to ${entry.photoRedirect.host} (no API key in the URL)`);
  }
  const d = await fetch(`${BASE}/api/places/${encodeURIComponent(top.id)}`).then((x) => x.json());
  entry.details = d.ok ? { rating: d.place.rating, reviews: d.place.userRatingCount, hours: d.place.hours?.label, summary: !!d.place.description, mapsLink: !!d.place.googleMapsUri } : d.blocker;
  check(d.ok && d.place.id === top.id, `${name}: Place Details for the same ID (rating ${d.place?.rating ?? "none"}, hours “${d.place?.hours?.label ?? "unavailable"}”)`);
}

// ——— 4–5 in the browser ———
const browser = await chromium.launch({ channel: "chrome", headless: !process.env.HEADED });
const page = await browser.newPage({ viewport: { width: 1632, height: 940 } });
const imgs = [];
const errors = [];
page.on("response", (r) => {
  const u = r.url();
  if (u.includes("/api/places/photo") || r.request().resourceType() === "image") imgs.push({ url: u.replace(/key=[^&]+/, "key=…"), status: r.status() });
});
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("requestfailed", (r) => r.failure()?.errorText !== "net::ERR_ABORTED" && errors.push(`requestfailed ${r.url().slice(0, 120)} ${r.failure()?.errorText}`));
await page.goto(BASE, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForFunction(() => window.__tripStore?.getState().hydrated && window.__tripStore.getState().placesLive, null, { timeout: 20000 });
const engine = await page.evaluate(() => window.__tripStore.getState().mapEngine);
report.browser.mapEngine = engine;
check(engine === "google", `map engine: ${engine}${engine === "google" ? " (Google Maps JavaScript API)" : " — NOT Google Maps (browser key missing or blocked)"}`);
const mapsBlocker = await page.evaluate(() => window.__tripStore.getState().mapsJsBlocker);
if (mapsBlocker) check(false, `Maps JavaScript API: ${mapsBlocker.message} Fix: ${mapsBlocker.fix}`);

await page.locator(".plan-panel textarea").fill(TARGETS.join(", "));
await page.getByRole("button", { name: "Generate Trip" }).click();
await page.waitForFunction(() => window.__tripStore.getState().trip.stops.length > 0, null, { timeout: 30000 });
await page.waitForFunction(() => {
  const s = window.__tripStore.getState();
  const ids = s.trip.stops.map((x) => x.placeId);
  return s.routes[ids.join(">")]?.status && s.routes[ids.join(">")].status !== "loading";
}, null, { timeout: 30000 });
await page.waitForTimeout(2500);
const st = await page.evaluate(() => {
  const s = window.__tripStore.getState();
  const ids = s.trip.stops.map((x) => x.placeId);
  const r = s.routes[ids.join(">")];
  return { ids, route: r.status === "ready" ? { provider: r.result.provider, legs: r.result.legs.map((l) => [l.durationSeconds, l.geometry.coordinates.length]) } : r };
});
report.browser.trip = st;
check(st.route.provider?.startsWith("Google Routes"), `route: ${st.route.provider ?? JSON.stringify(st.route)} · legs ${JSON.stringify(st.route.legs)}`);
await page.screenshot({ path: join(OUT, "1-trip-cards.png") });

const cards = page.locator(".stop-card:not(.stop-card--home)");
for (let i = 0; i < TARGETS.length; i++) {
  const expected = report.places[i];
  const cardName = (await cards.nth(i).locator(".stop-card__name").textContent())?.trim();
  check(cardName === expected?.name && st.ids[i] === expected?.placeId, `card ${i + 1}: “${cardName}” · ${st.ids[i]}`);
  const thumb = cards.nth(i).locator(".stop-card__thumb img");
  if (await thumb.count()) {
    await thumb.evaluate((im) => im.decode().catch(() => {}));
    check(await thumb.evaluate((im) => im.complete && im.naturalWidth > 0), `card ${i + 1}: lead photo loaded in the browser`);
  }
  await page.evaluate((id) => {
    const s = window.__tripStore.getState();
    const stop = s.trip.stops.find((x) => x.placeId === id);
    s.selectStop(stop.id, { openDetail: true });
    s.setDetailExpanded(true);
  }, st.ids[i]);
  await page.waitForFunction((id) => window.__tripStore.getState().placeErrors[id] || document.querySelector(".place-detail .pd-photos"), st.ids[i], { timeout: 15000 });
  await page.waitForTimeout(2500);
  const detailName = (await page.locator(".place-detail h2").textContent())?.trim();
  const photos = await page.locator(".place-detail .pd-photos img").evaluateAll((els) => els.map((im) => ({ ok: im.complete && im.naturalWidth > 0, w: im.naturalWidth, src: im.currentSrc.replace(/key=[^&]+/, "key=…").slice(0, 100) })));
  const credits = await page.locator(".place-detail .photo-tile__credit").allTextContents();
  const mapsLink = await page.locator(".place-detail a", { hasText: "View on Google Maps" }).count();
  report.browser[`detail${i + 1}`] = { detailName, photos, credits, mapsLink };
  check(detailName === expected?.name, `detail ${i + 1}: panel shows “${detailName}”`);
  check(photos.length > 0 && photos.every((p) => p.ok), `detail ${i + 1}: ${photos.filter((p) => p.ok).length}/${photos.length} photos loaded (${photos.map((p) => p.w).join(", ")} px wide)`);
  check(credits.length === photos.length && mapsLink === 1, `detail ${i + 1}: attribution on every photo (${credits.join("; ")}) + “View on Google Maps” link`);
  await page.screenshot({ path: join(OUT, `${i + 2}-detail-${expected?.name.replace(/\W+/g, "-")}.png`) });
}
report.browser.imageResponses = imgs;
report.browser.consoleErrors = errors;
const badImgs = imgs.filter((x) => x.status >= 400);
check(badImgs.length === 0, `network: ${imgs.length} photo/image responses, ${badImgs.length} failed`);
check(errors.length === 0, `console: ${errors.length} errors${errors.length ? ` — ${errors.slice(0, 3).join(" | ")}` : ""}`);
await browser.close();
save(failures ? `FAILED — ${failures} check(s) failed` : "PASSED — Google Places, Photos, Maps JS and Routes are working");
process.exit(failures ? 1 : 0);
