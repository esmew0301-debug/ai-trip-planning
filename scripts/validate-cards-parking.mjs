#!/usr/bin/env node
/**
 * Browser validation: itinerary row layout (photo/text, actions inside the card, dividers, timeline
 * alignment, long names / no photo / missing data), parking click-to-focus (list ↔ marker, centred in
 * the free map area), "less driving" route choice, replacing a stop, and overflow in every panel state.
 * Screenshots: docs/validation-screens/cards/.  Needs an NEXT_PUBLIC_E2E=1 build at BASE_URL.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens/cards");
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || "http://localhost:3457";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1632, height: 940 } });
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => r.status() >= 400 && !/favicon/.test(r.url()) && console.log("HTTP", r.status(), r.url().slice(0, 160)));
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

/** Geometry audit of every visible itinerary row. */
const audit = () =>
  page.evaluate(() => {
    const r = (e) => e.getBoundingClientRect();
    const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const out = { overlaps: [], overflow: [], clipped: [], iconX: [], lineX: [], iconVsName: [], dividers: 0, hScroll: false };
    const scroll = document.querySelector(".tp-scroll");
    out.hScroll = !!scroll && scroll.scrollWidth > scroll.clientWidth + 1;
    for (const li of document.querySelectorAll(".tp-list > li.tp-row")) {
      const card = li.querySelector(".stop-card");
      const icon = li.querySelector(".tp-row__icon");
      const name = card.querySelector(".stop-card__name");
      const cr = r(card);
      const label = name.textContent;
      const thumb = card.querySelector(".stop-card__thumb");
      if (thumb) for (const t of card.querySelectorAll(".stop-card__text > *")) if (hit(r(thumb), r(t))) out.overlaps.push(label);
      if (thumb && (r(thumb).right > cr.right + 0.5 || Math.abs(r(thumb).width - r(thumb).height) > 1)) out.overflow.push(`${label}: photo`);
      for (const b of card.querySelectorAll("button, p, h3")) {
        const br = r(b);
        if (br.width && (br.right > cr.right + 0.5 || br.left < cr.left - 0.5)) out.overflow.push(`${label}: ${b.textContent.trim().slice(0, 20)}`);
        if (b.matches(".chip-btn") && b.scrollWidth > b.clientWidth + 1) out.clipped.push(`${label}: ${b.textContent.trim()}`);
      }
      if (name.scrollWidth > name.clientWidth + 1) out.clipped.push(`${label}: name`);
      const ir = r(icon);
      out.iconX.push(Math.round((ir.left + ir.right) / 2));
      const line = getComputedStyle(li, "::before");
      out.lineX.push(Math.round(r(li).left + parseFloat(line.left) + parseFloat(line.borderLeftWidth) / 2));
      const nr = r(name);
      const lh = parseFloat(getComputedStyle(name).lineHeight);
      out.iconVsName.push(Math.round((ir.top + ir.bottom) / 2 - (nr.top + lh / 2)));
      if (getComputedStyle(card, "::after").borderBottomWidth === "1px" && getComputedStyle(card, "::after").display !== "none") out.dividers++;
    }
    return out;
  });
const layoutOk = (a) => !a.overlaps.length && !a.overflow.length && !a.clipped.length && !a.hScroll;
const aligned = (a) => Math.max(...a.iconX) - Math.min(...a.iconX) <= 1 && Math.max(...a.lineX) - Math.min(...a.lineX) <= 1 && Math.abs(a.iconX[0] - a.lineX[0]) <= 1 && a.iconVsName.every((d) => Math.abs(d) <= 3);

const REQUEST = "Pick up my friend at San Diego International Airport, get coffee, have lunch, visit the beach, and have seafood for dinner. Low budget, less driving, and good ratings.";

await page.goto(BASE, { timeout: 60000 });
await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 30000 });
await store(() => window.__tripStore.getState().resetDemo());
await page.waitForSelector(".maplibregl-canvas", { timeout: 20000 });
await wait(1200);

// ——— F · less driving: the request through the AI input; diagnostics from the planning API ———
await page.locator(".ai-orb").click();
await page.locator(".assistant input").fill(REQUEST);
const apiResp = page.waitForResponse((r) => r.url().includes("/api/greg") && r.request().method() === "POST");
await page.locator(".assistant").getByRole("button", { name: "Send" }).click();
const body = await (await apiResp).json();
await idle();
await page.waitForSelector(".trip-panel", { timeout: 10000 });
await routeReady();
await wait(1500);
const tF = await T();
const dg = body.turn?.actions?.find((a) => a.type === "create_itinerary")?.proposal?.diagnostics ?? body.diagnostics ?? body.proposal?.diagnostics;
check("F: every requested step present, in order", JSON.stringify(tF.stops.map((s) => s.role)) === JSON.stringify(["Pickup", "Coffee", "Lunch", "Beach", "Seafood dinner"]), tF.stops.map((s) => `${s.role}=${s.placeId}`).join(", "));
check("F: candidates compared by road driving time (diagnostics)", dg && dg.legSource === "road" && dg.evaluated >= 100, dg ? `${dg.evaluated} combinations · ${dg.legSource}` : "no diagnostics in response");
check("F: chosen route drives less than choosing by rating alone", dg && dg.chosen.driveMinutes < dg.ratingOnly.driveMinutes, dg ? `${dg.chosen.driveMinutes} min vs ${dg.ratingOnly.driveMinutes} min (rating only) · nearest-next greedy ${dg.nearestNext.driveMinutes} min` : "");
check("F: within 5 min of the shortest possible route despite budget/rating", dg && dg.chosen.driveMinutes - Math.min(...dg.layers.flatMap((l) => l.candidates.map((c) => c.bestRouteDriveMinutes ?? Infinity))) <= 5);
if (dg) for (const l of dg.layers) console.log(`      ${l.role}: ${l.why}`);
check("F: user UI shows the itinerary, not the diagnostics", !(await page.locator(".trip-panel").innerText()).includes("combinations"));
await shot("9-less-driving-route.png");

// ——— A · collapsed rows ———
let a = await audit();
check("A: collapsed rows — no photo/text overlap, nothing outside a row, no clipping, no horizontal scroll", layoutOk(a), JSON.stringify({ o: a.overlaps, f: a.overflow, c: a.clipped, h: a.hScroll }));
check("A: timeline — every icon on one centre, line through it, level with the name", aligned(a), `icons ${[...new Set(a.iconX)]} · line ${[...new Set(a.lineX)]} · Δy ${a.iconVsName}`);
check("A: subtle 1 px dividers between stops", a.dividers >= tF.stops.length, `${a.dividers} dividers`);
const whenTexts = await page.locator(".stop-card__when").allInnerTexts();
check("A: secondary line is 'what · time · duration' without 'Arrive'", whenTexts.every((t) => !/Arrive/.test(t)) && /^Coffee · \d{1,2}:\d\d [AP]M · \d+ min$/.test(whenTexts[2] ?? ""), whenTexts[2]);
check("A: collapsed rows show no address, rating, hours or buttons", (await page.locator(".stop-card:not(.is-selected) .chip-btn, .stop-card:not(.is-selected) .stop-card__facts").count()) === 0);
const fonts = await page.evaluate(() => ({ name: getComputedStyle(document.querySelector(".stop-card__name")).fontSize, when: getComputedStyle(document.querySelector(".stop-card__when")).fontSize, italic: [...document.querySelectorAll(".trip-panel *")].some((e) => getComputedStyle(e).fontStyle === "italic") }));
check("A: type scale (name 20 px, secondary 15–16 px, no italics)", fonts.name === "20px" && /^15\.5px|^16px/.test(fonts.when) && !fonts.italic, JSON.stringify(fonts));
await shot("1-collapsed-rows.png");

// each stop expanded
for (let i = 0; i < tF.stops.length; i++) {
  await store((id) => window.__tripStore.getState().selectStop(id), tF.stops[i].id);
  await wait(600);
  a = await audit();
  const n = await page.locator(".stop-card.is-selected .stop-card__actions .chip-btn").count();
  check(`A: expanded ${tF.stops[i].role} — layout clean, ${n} actions inside the card`, layoutOk(a) && aligned(a) && n >= 2 && n <= 3, JSON.stringify({ o: a.overlaps, f: a.overflow, c: a.clipped, Δ: a.iconVsName }));
  if (i === 1) {
    await shot("2-expanded-coffee.png");
    await page.locator(".stop-card.is-selected").screenshot({ path: join(OUT, "4-actions-inside-card.png") });
    const exp = await page.locator(".stop-card.is-selected").innerText();
    check("A: expanded card is compact — no address, no drive/wait maths, no Order", !/Dr\b|Street|St,|Drive \d+ min|wait ~|Order/.test(exp), exp.replace(/\n/g, " | "));
  }
}
await store(() => window.__tripStore.getState().selectStop(null));

// ——— B · long names, photos, no photo, missing data ———
// The fixture place is not a real Google place, so the routing API rightly refuses it (HTTP 400): not counted.
const errB = errors.length;
await store(() => {
  const st = window.__tripStore.getState();
  st.registerLivePlaces([
    { id: "gp_longname", name: "The Extraordinarily Long Named Waterfront Seafood Kitchen & Oyster Bar of Point Loma", category: "restaurant", tags: ["restaurant"], coordinate: { lng: -117.2287, lat: 32.7208 }, visitMinutes: 60, source: "google" },
  ]);
  const t = st.trip;
  const mk = (src, placeId, n) => ({ ...src, id: `${src.id}_${n}`, placeId, role: undefined, constraint: undefined, parking: undefined });
  const stops = [mk(t.stops[1], "torrey-pines", 1), mk(t.stops[1], "la-jolla-cove", 2), mk(t.stops[1], "gp_longname", 3), mk(t.stops[1], "uss-midway", 4), t.stops[0]];
  window.__tripStore.setState({ trip: { ...t, id: `${t.id}_b`, stops } });
});
await wait(2500);
a = await audit();
const photos = await page.locator(".stop-card.has-photo").count();
check("B: long names / photos / no photo / missing data — stable, no overlap or overflow", layoutOk(a) && aligned(a) && photos >= 2, `${photos} rows with photos · ${JSON.stringify({ o: a.overlaps, f: a.overflow, c: a.clipped })}`);
const thumbs = await page.$$eval(".stop-card__thumb", (els) => els.map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.width)}×${Math.round(r.height)}`; }));
check("B: every photo is the same fixed square", thumbs.length > 0 && thumbs.every((t) => t === thumbs[0]) && /^(6[4-9]|7[0-2])×\1$/.test(thumbs[0]), thumbs.join(", "));
const lr = await page.evaluate(() => { const n = [...document.querySelectorAll(".stop-card__name")].find((e) => /Extraordinarily/.test(e.textContent)); return n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight); });
check("B: a very long name stops at two lines", Math.round(lr) <= 2, `${lr.toFixed(1)} lines`);
const longId = (await T()).stops[2].id;
await store((id) => window.__tripStore.getState().selectStop(id), longId);
await wait(600);
a = await audit();
check("B: expanded place with missing rating/hours/price stays clean", layoutOk(a) && (await page.locator(".stop-card.is-selected .stop-card__facts").count()) === 0);
await store(() => window.__tripStore.getState().selectStop(null));
await shot("3-photo-and-text-alignment.png");
await page.locator(".tp-list").screenshot({ path: join(OUT, "5-subtle-separators.png") });

errors.splice(errB);
// back to the planned trip
await store((t) => window.__tripStore.setState({ trip: t }), tF);
await routeReady();
await wait(1200);

// ——— C/D · parking: click to focus, list ↔ marker ———
const coffee = tF.stops[1];
await store((id) => window.__tripStore.getState().selectStop(id), coffee.id);
await wait(700);
await page.locator(".stop-card.is-selected").getByRole("button", { name: "Parking" }).click();
await page.waitForSelector(".parking-panel");
await wait(1200);
const free = () =>
  page.evaluate(() => {
    const r = (s) => document.querySelector(s)?.getBoundingClientRect();
    const tp = r(".trip-panel") ?? r(".trip-rail");
    const pk = r(".parking-panel");
    const sb = r(".status-bar");
    const dk = r(".dock");
    return { left: tp.right, right: pk.left, top: sb.bottom, bottom: dk.top };
  });
const activeMarker = () => page.evaluate(() => { const m = document.querySelector(".mk-parking.is-active"); if (!m) return null; const r = m.getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; });
const cam = () => store(() => ({ zoom: window.__map.getZoom(), pitch: window.__map.getPitch(), bearing: window.__map.getBearing() }));
const rows = page.locator(".pk-row");
const nRows = await rows.count();
check("C: parking options listed", nRows >= 3, `${nRows} options`);
const names = [];
let prevM = null;
for (let i = 0; i < Math.min(3, nRows); i++) {
  await rows.nth(i).click();
  await wait(1100);
  const sel = await store(() => window.__tripStore.getState().parkingOptionId);
  const rowOn = await page.locator(".pk-row.is-on").getAttribute("data-option-id");
  const m = await activeMarker();
  const f = await free();
  const c = await cam();
  const cx = (f.left + f.right) / 2;
  const cy = (f.top + f.bottom) / 2;
  const name = (await page.locator(".pk-name__text").innerText()).trim();
  names.push(name);
  const inFree = m && m.x > f.left && m.x < f.right && m.y > f.top && m.y < f.bottom;
  const centred = m && Math.abs(m.x - cx) < 70 && Math.abs(m.y - cy) < 70;
  check(`C: option ${i + 1} (${name}) — one shared selection, marker active, centred in the free map area, zoomed in`, sel === rowOn && (await page.locator(".mk-parking.is-active").count()) === 1 && inFree && centred && c.zoom >= 15 && (!prevM || Math.hypot(m.x - prevM.x, m.y - prevM.y) < 80), m ? `marker ${Math.round(m.x)},${Math.round(m.y)} vs centre ${Math.round(cx)},${Math.round(cy)} · zoom ${c.zoom.toFixed(1)}` : "no active marker");
  prevM = m;
  await shot(`${6 + i}-parking-${String.fromCharCode(65 + i)}.png`);
}
const allIn = await page.evaluate((f) => [...document.querySelectorAll(".mk-parking")].every((m) => { const r = m.getBoundingClientRect(); const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2; return x > f.left && x < f.right && y > f.top && y < f.bottom; }), await free());
check("C: every other lot stays tappable — none hidden behind a panel", allIn);
check("C: details update with the selection", new Set(names).size === names.length, names.join(" → "));
check("C: other markers quieter", (await page.locator(".mk-parking.is-dim").count()) >= 1);
// D · marker click
const before3d = await cam();
const target = page.locator(".mk:has(> .mk-parking:not(.is-active))").first();
const label = await target.getAttribute("aria-label");
await target.click({ force: true });
await wait(1100);
const m2 = await activeMarker();
const f2 = await free();
const rowName = await page.locator(".pk-row.is-on .pk-row__name").innerText();
check("D: marker click selects the matching row and updates details", label.includes(rowName.replace("★", "").trim()) && (await page.locator(".pk-name__text").innerText()).trim() === rowName.replace("★", "").trim(), `${label} ↔ ${rowName}`);
check("D: camera re-centres on the clicked lot", m2 && Math.abs(m2.x - (f2.left + f2.right) / 2) < 70 && Math.abs(m2.y - (f2.top + f2.bottom) / 2) < 70);
const after = await cam();
check("C: camera keeps the user's tilt and rotation", Math.abs(after.pitch - before3d.pitch) < 1 && Math.abs(after.bearing - before3d.bearing) < 1, JSON.stringify(after));
const pkText = await page.locator(".parking-panel").innerText();
check("E/10: demo availability labelled; one yellow star; short reason", /Demo data/.test(pkText) && (await page.locator(".parking-panel .pk-star").count()) <= 2 && !/More details/.test(pkText), pkText.split("\n").slice(0, 8).join(" | "));
// 3D: parking keeps a 3D view
await store(() => window.__tripStore.getState().setMapView("3d"));
await wait(900);
await rows.nth(0).click();
await wait(1100);
const c3 = await cam();
const m3 = await activeMarker();
const f3 = await free();
check("C: in 3D the lot is centred with the tilt kept", c3.pitch > 30 && m3 && Math.abs(m3.x - (f3.left + f3.right) / 2) < 80 && Math.abs(m3.y - (f3.top + f3.bottom) / 2) < 80, `pitch ${c3.pitch.toFixed(0)}`);
await shot("6b-parking-3d.png");
a = await audit();
check("I: parking open — no overlap between panels, no overflow", layoutOk(a) && f3.left < f3.right);
// close → overview, trip intact
await page.locator(".parking-panel").getByRole("button", { name: "Back to route" }).click();
await wait(900);
check("C: Close returns to the route with the itinerary intact", (await page.locator(".parking-panel").count()) === 0 && (await T()).stops.length === tF.stops.length);
await store(() => window.__tripStore.getState().setMapView("2d"));
await wait(600);


/** Say something to Greg (typed — simulated speech); wait for the change and its route. */
async function sayGreg(text) {
  if (!(await page.locator(".greg").count())) await page.click(".ai-orb");
  await page.locator(".greg .assistant__row input").fill(text);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__tripStore.getState().assistant.phase !== "processing", null, { timeout: 30000 });
  await routeReady();
  await wait(600);
}

// ——— H · replace the coffee shop — by asking Greg ———
const beforeH = await T();
const schedBefore = await page.locator(".stop-card__when").allInnerTexts();
await sayGreg("Find a different coffee shop.");
await wait(800);
const tH = await T();
const schedAfter = await page.locator(".stop-card__when").allInnerTexts();
check("H: coffee replaced, other stops unchanged, route ready", tH.stops[1].placeId !== beforeH.stops[1].placeId && tH.stops[1].role === "Coffee" && tH.stops.every((s, i) => i === 1 || s.placeId === beforeH.stops[i].placeId), `${beforeH.stops[1].placeId} → ${tH.stops[1].placeId}`);
check("H: arrival times recalculated from the new route", schedAfter.length === schedBefore.length && schedAfter.slice(2).some((t, i) => t !== schedBefore[i + 2]), `${schedBefore[3]} → ${schedAfter[3]}`);
await page.locator(".toast").getByRole("button", { name: /Undo/ }).click().catch(() => {});
await wait(600);

// ——— I · panel states ———
await page.locator(".tp-collapse").click();
await wait(800);
const railOk = await page.evaluate(() => { const r = document.querySelector(".trip-rail"); return !!r && r.scrollWidth <= r.clientWidth + 1 && document.scrollingElement.scrollWidth <= 1632; });
check("I: collapsed rail — no overflow", railOk);
await page.locator(".trip-rail").getByRole("button", { name: /Expand|Show|Open/i }).first().click().catch(async () => store(() => window.__tripStore.getState().openPanel()));
await wait(800);
check("I: page never scrolls horizontally", await page.evaluate(() => document.scrollingElement.scrollWidth <= 1632));

check("No page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await browser.close();
process.exit(failed.length ? 1 : 0);
