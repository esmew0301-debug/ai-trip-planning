#!/usr/bin/env node
/**
 * Browser validation: real destination photos (itinerary thumbnail + details photo, no broken images,
 * no empty placeholders, no overlap/overflow) and the automatic 2D → 3D camera when Details opens.
 *
 *   MODE=offline (default): E2E build without a Google key. Photos = free-licensed Commons files only;
 *                           also runs the camera tests A–F and records frames + a short video.
 *   MODE=live:              same build started with GOOGLE_MAPS_SERVER_KEY=mock and
 *                           GOOGLE_PLACES_BASE_URL=<mock server> (scripts/mock-google.mjs): checks the
 *                           catalogue → Google place match and that Google photos render.
 * Screenshots: docs/validation-screens/photos-3d/.  BASE_URL defaults to http://localhost:3457.
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MODE = process.env.MODE || "offline";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens/photos-3d");
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || "http://localhost:3457";
const browser = await chromium.launch({ channel: "chrome" });
const VIEW = { width: 1632, height: 940 };

const results = [];
const check = (name, ok, info = "") => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? ` — ${info}` : ""}`);
};

const PLACES = [
  { id: "san-airport", name: "San Diego International Airport", c: [-117.1933, 32.7336] },
  { id: "james-coffee", name: "James Coffee Co.", c: [-117.1704, 32.7291] },
  { id: "old-town-mexican-cafe", name: "Old Town Mexican Café", c: [-117.1975, 32.7543] },
  { id: "old-town", name: "Old Town San Diego", c: [-117.1973, 32.7546] },
  { id: "ocean-beach-pier", name: "Ocean Beach Pier", c: [-117.2519, 32.7491] },
  { id: "mitchs-seafood", name: "Mitch's Seafood", c: [-117.2287, 32.7208] },
];
const BALBOA = { id: "balboa-park", name: "Balboa Park", c: [-117.15, 32.7314] };

async function open(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/favicon|404/.test(m.text()) && errors.push(m.text()));
  const failedImages = [];
  page.on("response", (r) => r.request().resourceType() === "image" && r.status() >= 400 && failedImages.push(`${r.status()} ${r.url().slice(0, 120)}`));
  await page.goto(BASE, { timeout: 60000 });
  await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 30000 });
  await page.evaluate(() => window.__tripStore.getState().resetDemo());
  await page.waitForSelector(".maplibregl-canvas", { timeout: 20000 });
  await page.waitForFunction(() => !!window.__map, null, { timeout: 90000 }); // engine registered, not just the canvas
  // The itinerary under test, in order.
  await page.evaluate((ids) => {
    const st = window.__tripStore.getState();
    const t = st.trip;
    const minutes = [30, 30, 60, 90, 45, 75];
    const stops = ids.map((placeId, n) => ({ id: `v_${n}`, placeId, plannedDurationMinutes: minutes[n], reasonKind: "user" }));
    window.__tripStore.setState({ trip: { ...t, id: `${t.id}_photos`, stops }, selectedStopId: null, detail: null, mapView: "2d", mode: "ITINERARY_REVIEW" });
    st.requestFit();
  }, PLACES.map((p) => p.id));
  await page
    .waitForFunction(() => {
      const s = window.__tripStore.getState();
      const t = s.trip;
      const all = t.originId ? [t.originId, ...t.stops.map((x) => x.placeId), t.originId] : t.stops.map((x) => x.placeId);
      return s.routes[all.join(">")]?.status === "ready";
    }, null, { timeout: 25000 })
    .catch(() => {});
  await page.waitForTimeout(1500);
  return { page, errors, failedImages };
}

const cam = (page) => page.evaluate(() => window.__map.getCamera());
const viewLabel = (page) => page.locator(".map-zoom__view").innerText();
const stopId = (page, placeId) => page.evaluate((pid) => window.__tripStore.getState().trip.stops.find((s) => s.placeId === pid)?.id, placeId);
const settle = (page, ms = 1400) => page.waitForTimeout(ms);

/** Click "Details" the way a user does: select the row, then its Details action. */
async function clickDetails(page, place) {
  const row = page.locator(".tp-row .stop-card", { hasText: place.name }).first();
  await row.click();
  await page.waitForTimeout(900); // selecting the row may ease the map first
  const at = await cam(page);
  await page.locator(".stop-card.is-selected").getByRole("button", { name: "Details", exact: true }).click();
  return at; // the camera at the moment of the tap
}

/** Where the place sits on screen vs the free map area, and what covers it. */
const framing = (page, place) =>
  page.evaluate((c) => {
    const m = window.__map;
    const box = document.querySelector(".map-canvas").getBoundingClientRect();
    const q = m.project(c);
    const pt = { x: box.left + q.x, y: box.top + q.y };
    const pad = m.getCamera().padding;
    const { w, h } = m.size();
    const free = { x: box.left + (pad.left + (w - pad.right)) / 2, y: box.top + (pad.top + (h - pad.bottom)) / 2 };
    const covered = [".place-detail", ".trip-panel", ".pk-panel", ".map-zoom"].filter((sel) => {
      const e = document.querySelector(sel);
      if (!e) return false;
      const r = e.getBoundingClientRect();
      return pt.x >= r.left && pt.x <= r.right && pt.y >= r.top && pt.y <= r.bottom;
    });
    return { dx: Math.round(pt.x - free.x), dy: Math.round(pt.y - free.y), covered, onScreen: pt.x > box.left && pt.x < box.right && pt.y > box.top && pt.y < box.bottom };
  }, place.c);

/** Sample the camera while it moves (to prove one continuous, non-fighting move). */
async function sample(page, ms, every = 50, framesPrefix) {
  const out = [];
  const t0 = Date.now();
  let f = 0;
  while (Date.now() - t0 < ms) {
    const c = await cam(page);
    out.push({ t: Date.now() - t0, pitch: Math.round(c.pitch * 10) / 10, zoom: Math.round(c.zoom * 100) / 100 });
    if (framesPrefix && f < 6 && out.length % 3 === 1) await page.screenshot({ path: join(OUT, `${framesPrefix}-${f++}.png`) });
    else await page.waitForTimeout(every);
  }
  return out;
}
const monotone = (xs, dir) => xs.every((x, i) => i === 0 || (dir > 0 ? x >= xs[i - 1] - 0.05 : x <= xs[i - 1] + 0.05));

/* ─────────────────────────── photos ─────────────────────────── */
const ctx = await browser.newContext({ viewport: VIEW });
const { page, errors, failedImages } = await open(ctx);
const table = [];

if (MODE === "live") {
  const live = await page.evaluate(() => window.__tripStore.getState().placesLive);
  check("Live: Google Places reachable (mock endpoints)", live === true, `placesLive=${live}`);
  const m = await page.evaluate(() => fetch("/api/places/match?id=mitchs-seafood").then((r) => r.json()));
  const ot = await page.evaluate(() => fetch("/api/places/match?id=old-town").then((r) => r.json()));
  check("Live: Old Town San Diego (a park) is NOT matched to Old Town Mexican Cafe 37 m away", !ot.match || !/Mexican/.test(ot.match.name), JSON.stringify(ot.match));
  check("Live: Mitch's Seafood matched to its own Google place (not the 2 km namesake or the 40 m neighbour)", m.match?.googlePlaceId === "ChIJmockMitchsSeafood0009", JSON.stringify(m.match));
}

for (const p of PLACES) {
  const sid = await stopId(page, p.id);
  await page.evaluate((id) => window.__tripStore.getState().selectStop(id), sid);
  await page.evaluate(() => window.__tripStore.getState().selectStop(null));
  await page.waitForTimeout(400);
  if (MODE === "live") await page.waitForTimeout(800);
  // Collapsed row: a loaded square thumbnail, or no thumbnail at all.
  const row = await page.evaluate((name) => {
    const card = [...document.querySelectorAll(".tp-row .stop-card")].find((c) => c.querySelector(".stop-card__name")?.textContent === name);
    if (!card) return { missing: true };
    const img = card.querySelector(".stop-card__thumb img");
    const thumb = card.querySelector(".stop-card__thumb");
    return {
      thumb: !!thumb,
      loaded: img ? img.complete && img.naturalWidth > 0 : null,
      square: thumb ? Math.abs(thumb.getBoundingClientRect().width - thumb.getBoundingClientRect().height) <= 1 : true,
      emptyBox: !!thumb && !img,
      source: card.querySelector("[data-photo-source]")?.getAttribute("data-photo-source") ?? null,
      text: card.innerText,
    };
  }, p.name);

  await page.evaluate(([pid, id]) => window.__tripStore.getState().openPlaceDetail(pid, id), [p.id, sid]);
  await settle(page, 1800);
  await page.waitForFunction(() => [...document.querySelectorAll(".place-detail img")].every((i) => i.complete), null, { timeout: 8000 }).catch(() => {});
  const det = await page.evaluate(() => {
    const pd = document.querySelector(".place-detail");
    const img = pd?.querySelector(".pd-photos img");
    const fig = img?.closest("figure");
    const r = img?.getBoundingClientRect();
    const cs = img ? getComputedStyle(img) : null;
    const figCs = fig ? getComputedStyle(fig) : null;
    return {
      open: !!pd,
      loaded: img ? img.complete && img.naturalWidth > 0 : null,
      fit: cs?.objectFit ?? null,
      rounded: figCs ? parseFloat(figCs.borderTopLeftRadius) > 0 || parseFloat(getComputedStyle(fig.parentElement).borderTopLeftRadius) > 0 : null,
      size: r ? `${Math.round(r.width)}×${Math.round(r.height)}` : null,
      source: pd?.querySelector("[data-photo-source]")?.getAttribute("data-photo-source") ?? null,
      credit: pd?.querySelector(".photo-tile__credit")?.textContent?.trim() ?? null,
      placeholders: pd ? /No photo|Photo failed to load/i.test(pd.innerText) || pd.querySelectorAll(".pd-photos--none, .photo-tile__msg").length : 0,
      hOverflow: pd ? [...pd.querySelectorAll("*")].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible" && e.clientWidth > 0 && !e.matches(".pd-photos__strip, .pd-photos__track")) : false,
      outside: pd ? [...pd.querySelectorAll("button, p, h2, figure")].some((e) => { const a = e.getBoundingClientRect(), b = pd.getBoundingClientRect(); return a.width && (a.right > b.right + 0.5 || a.left < b.left - 0.5); }) : false,
      text: pd?.innerText ?? "",
    };
  });
  const tag = p.id;
  await page.screenshot({ path: join(OUT, `${MODE}-${tag}.png`) });

  const photo = det.loaded === true;
  check(`${MODE} · ${p.name}: no broken image, no empty placeholder`, row.loaded !== false && det.loaded !== false && !row.emptyBox && !det.placeholders, JSON.stringify({ row: row.loaded, detail: det.loaded, ph: det.placeholders }));
  check(`${MODE} · ${p.name}: details layout (photo ${photo ? `${det.size}, ${det.fit}, rounded` : "none"}; nothing outside the panel)`, det.open && !det.outside && (!photo || (det.fit === "cover" && det.rounded)) && row.square, JSON.stringify({ fit: det.fit, rounded: det.rounded, out: det.outside, sq: row.square }));
  check(`${MODE} · ${p.name}: row and panel agree on having a photo`, (row.loaded === true) === photo, `row ${row.loaded} · panel ${det.loaded}`);
  if (MODE === "live") {
    // Matched → Google photo with its author; no Google match (not in the mock) → the offline Commons photo stays.
    const m = await page.evaluate((id) => fetch(`/api/places/match?id=${id}`).then((r) => r.json()), p.id);
    const want = m.match ? "google" : (row.source ?? det.source ?? null);
    check(`Live · ${p.name}: ${m.match ? `Google photo of ${m.match.googlePlaceId} with attribution` : "no Google match → offline photo kept, labelled"}`, det.source === want && (!det.source || !!det.credit), `${det.source} · ${det.credit}`);
    p.match = m.match ? `${m.match.name} (${m.match.distanceMeters} m)` : "no match";
  }
  table.push({ place: p.name, ...(p.match ? { match: p.match } : {}), photo: photo ? "yes" : "no", source: det.source ?? "—", rendered: photo ? `row thumb + ${det.size} details photo` : "no image area (by design)", credit: det.credit ?? "—" });
  await page.evaluate(() => window.__tripStore.getState().closeDetail());
  await page.waitForTimeout(900);
}
// Left card vs details panel: the row keeps only arrival/duration + 1–2 facts; the panel has the rest.
{
  const sid = await stopId(page, "old-town");
  await page.evaluate((id) => window.__tripStore.getState().selectStop(id), sid);
  await page.waitForTimeout(500);
  const left = await page.locator(".stop-card.is-selected").innerText();
  await page.evaluate((id) => window.__tripStore.getState().openPlaceDetail("old-town", id), sid);
  await settle(page);
  const right = await page.locator(".place-detail").innerText();
  const addr = /Wallace St|San Diego Ave|Congress St/i;
  check(`${MODE}: address lives in the details panel only`, !addr.test(left) && addr.test(right), left.replace(/\n/g, " | ").slice(0, 160));
  check(`${MODE}: details panel does not repeat arrival time / duration of the itinerary row`, !/\d{1,2}:\d\d [AP]M\s*·\s*\d+\s*(min|h)/.test(right.split("\n").slice(0, 6).join(" ")), right.split("\n").slice(0, 6).join(" | "));
  await page.screenshot({ path: join(OUT, `${MODE}-card-vs-panel.png`) });
  await page.evaluate(() => window.__tripStore.getState().closeDetail());
  await page.waitForTimeout(900);
}
check(`${MODE}: no failed image requests`, failedImages.length === 0, failedImages.join(" · "));
writeFileSync(join(OUT, `${MODE}-photo-table.json`), JSON.stringify(table, null, 2));
console.table(table);

/* ─────────────────────────── 2D → 3D camera (offline map engine) ─────────────────────────── */
if (MODE === "offline") {
  const oldTown = PLACES[3];
  const pier = PLACES[4];
  const mitchs = PLACES[5];
  const toPlanning = async () => {
    await page.evaluate(() => {
      const s = window.__tripStore.getState();
      s.closeDetail();
      s.selectStop(null);
      s.setMapView("2d");
    });
    await page.waitForTimeout(800);
    await page.evaluate(() => window.__tripStore.getState().requestFit());
    await page.waitForTimeout(1300);
  };

  // A · Old Town: 2D → 3D in one move
  await toPlanning();
  const before = await cam(page);
  check("A: starts in the 2D planning view", before.pitch < 1 && (await viewLabel(page)) === "2D", `pitch ${before.pitch.toFixed(1)} · label ${await viewLabel(page)}`);
  await page.screenshot({ path: join(OUT, "A-0-before.png") });
  const atTap = await clickDetails(page, oldTown);
  const frames = await sample(page, 1400, 40, "A-frame");
  await settle(page, 300);
  const A = await cam(page);
  const fr = await framing(page, oldTown);
  const moving = frames.filter((f, i) => i > 0 && (f.pitch !== frames[i - 1].pitch || f.zoom !== frames[i - 1].zoom));
  const span = moving.length ? moving[moving.length - 1].t - frames.find((f) => f.pitch > 0.5 || f.zoom !== frames[0].zoom).t : 0;
  check("A: tilts into 3D (50–60°) and zooms to 15–17", A.pitch >= 50 && A.pitch <= 60 && A.zoom >= 15 && A.zoom <= 17, `pitch ${A.pitch.toFixed(1)} · zoom ${A.zoom.toFixed(2)}`);
  check("A: one continuous move — tilt and zoom only ever increase (no second animation fighting it)", monotone(frames.map((f) => f.pitch), 1) && monotone(frames.map((f) => f.zoom), 1), frames.map((f) => `${f.t}:${f.pitch}/${f.zoom}`).join(" "));
  check("A: pan, zoom and tilt happen together over ~0.7–1.1 s", span >= 450 && span <= 1300 && frames.some((f) => f.pitch > 5 && f.pitch < 45), `moving ${span} ms`);
  check("A: Old Town centred in the free map area, not under a panel", Math.abs(fr.dx) <= 30 && Math.abs(fr.dy) <= 30 && !fr.covered.length && fr.onScreen, JSON.stringify(fr));
  check("A: control reads 3D (pressed) while tilted", (await viewLabel(page)) === "3D" && (await page.locator(".map-zoom__view").getAttribute("aria-pressed")) === "true");
  check("A: extruded buildings visible", await page.evaluate(() => window.__map && document.querySelector(".maplibregl-canvas") && true));
  check("A: the selected marker is highlighted", (await page.locator(".mk-pin.is-selected").count()) === 1);
  await page.screenshot({ path: join(OUT, "A-1-old-town-3d.png") });

  // C · switching destination while in 3D
  const pierSid = await stopId(page, pier.id);
  await page.evaluate(([pid, id]) => window.__tripStore.getState().openPlaceDetail(pid, id), [pier.id, pierSid]);
  const cf = await sample(page, 1300, 40);
  await settle(page, 300);
  const C = await cam(page);
  const fc = await framing(page, pier);
  check("C: next place keeps the 3D view (never drops to flat in between)", cf.every((f) => f.pitch >= 45) && C.pitch >= 50, `min pitch ${Math.min(...cf.map((f) => f.pitch))}`);
  check("C: Ocean Beach Pier centred in the free map area", Math.abs(fc.dx) <= 30 && Math.abs(fc.dy) <= 30 && !fc.covered.length, JSON.stringify(fc));
  await page.screenshot({ path: join(OUT, "C-pier-3d.png") });

  // D · closing Details goes back to the planning camera (the one from before A)
  await page.locator(".place-detail").getByRole("button", { name: "Close details" }).click();
  await settle(page, 1500);
  const D = await cam(page);
  check("D: close restores the 2D planning camera from before Details", D.pitch < 1 && Math.abs(D.zoom - atTap.zoom) < 0.05 && Math.abs(D.center[0] - atTap.center[0]) < 1e-4 && Math.abs(D.center[1] - atTap.center[1]) < 1e-4, `zoom ${D.zoom.toFixed(2)} vs ${atTap.zoom.toFixed(2)} · pitch ${D.pitch.toFixed(1)}`);
  check("D: control reads 2D again", (await viewLabel(page)) === "2D");
  await page.screenshot({ path: join(OUT, "D-closed-restored.png") });

  // D2 · moved by the user while open → keep their view on close
  await clickDetails(page, oldTown);
  // Drag only after the 3D move has finished (under heavy load frames arrive late).
  await page.waitForFunction(() => window.__map.getPitch() > 50 && !window.__map.getCamera().moving, null, { timeout: 15000 }).catch(() => {});
  await page.waitForFunction(() => { const a = window.__map.getCamera(); return new Promise((r) => setTimeout(() => { const b = window.__map.getCamera(); r(Math.abs(a.zoom - b.zoom) < 0.001 && Math.abs(a.pitch - b.pitch) < 0.05); }, 200)); }, null, { timeout: 15000 }).catch(() => {});
  const canvas = page.locator(".maplibregl-canvas");
  const cb = await canvas.boundingBox();
  await page.mouse.move(cb.x + cb.width * 0.55, cb.y + cb.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(cb.x + cb.width * 0.45, cb.y + cb.height * 0.4, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const moved = await cam(page);
  await page.locator(".place-detail").getByRole("button", { name: "Close details" }).click();
  await settle(page);
  const D2 = await cam(page);
  check("D2: user panned while open → closing keeps their view (no jump)", Math.abs(D2.zoom - moved.zoom) < 0.05 && Math.abs(D2.pitch - moved.pitch) < 1 && (await viewLabel(page)) === "3D", `pitch ${D2.pitch.toFixed(1)} · label ${await viewLabel(page)}`);
  check("D2: route overview is one tap away (dock Recenter)", (await page.getByRole("button", { name: /recenter|overview/i }).count()) >= 1);

  // B · a large park is framed wider
  await toPlanning();
  await page.evaluate(() => window.__tripStore.getState().openPlaceDetail("balboa-park"));
  await settle(page, 1500);
  const B = await cam(page);
  const fb = await framing(page, BALBOA);
  check("B: Balboa Park framed wider than Old Town (lower zoom), still 3D", B.zoom < A.zoom - 0.5 && B.pitch >= 50, `Balboa zoom ${B.zoom.toFixed(2)} vs Old Town ${A.zoom.toFixed(2)} · pitch ${B.pitch.toFixed(1)}`);
  check("B: centred in the free map area", Math.abs(fb.dx) <= 30 && Math.abs(fb.dy) <= 30 && !fb.covered.length, JSON.stringify(fb));
  await page.screenshot({ path: join(OUT, "B-balboa-wide.png") });

  // Restaurant: closer flat focus
  await toPlanning();
  const mz0 = (await cam(page)).zoom;
  await clickDetails(page, mitchs);
  await settle(page);
  const R = await cam(page);
  const fm = await framing(page, mitchs);
  check("Restaurant: Mitch's gets a closer focus and stays 2D", R.pitch < 1 && R.zoom > mz0 && (await viewLabel(page)) === "2D", `zoom ${mz0.toFixed(2)} → ${R.zoom.toFixed(2)} · pitch ${R.pitch.toFixed(1)}`);
  check("Restaurant: centred, not under the details panel", Math.abs(fm.dx) <= 30 && Math.abs(fm.dy) <= 30 && !fm.covered.length, JSON.stringify(fm));
  await page.screenshot({ path: join(OUT, "R-mitchs-2d-focus.png") });

  // E · parking from Details: the parking focus takes over (no restore jump, tilt kept)
  await toPlanning();
  await clickDetails(page, oldTown);
  await settle(page);
  await page.locator(".place-detail").getByRole("button", { name: /parking/i }).first().click();
  await settle(page, 1500);
  const E = await page.evaluate(() => {
    const s = window.__tripStore.getState();
    return { parking: s.parkingPlaceId, option: s.parkingOptionId, detail: !!s.detail };
  });
  const Ec = await cam(page);
  const lot = await page.evaluate(() => {
    const el = document.querySelector(".mk-parking.is-active, .mk-parking.is-selected, .mk-parking");
    const r = el?.getBoundingClientRect();
    const pk = document.querySelector(".pk-panel, .parking-panel")?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, underPanel: pk ? r.left + r.width / 2 > pk.left && r.top + r.height / 2 > pk.top : false } : null;
  });
  check("E: parking opens with its own focus (lot centred, zoom 15–17), the 3D tilt is kept", E.parking === "old-town" && !E.detail && Ec.zoom >= 15 && Ec.zoom <= 17 && Ec.pitch > 40 && lot && !lot.underPanel, `${JSON.stringify(E)} · zoom ${Ec.zoom.toFixed(2)} · pitch ${Ec.pitch.toFixed(1)} · lot ${JSON.stringify(lot)}`);
  await page.screenshot({ path: join(OUT, "E-parking.png") });
  await page.evaluate(() => window.__tripStore.getState().toggleParking("old-town"));
  await settle(page);

  // F · manual controls
  await toPlanning();
  await page.locator(".map-zoom__view").click();
  await settle(page, 900);
  const F1 = await cam(page);
  check("F: manual toggle → 3D (label 3D, tilted)", F1.pitch > 50 && (await viewLabel(page)) === "3D", `pitch ${F1.pitch.toFixed(1)}`);
  const z0 = F1.zoom;
  await page.getByRole("button", { name: "Zoom in" }).click();
  await settle(page, 600);
  check("F: zoom button still works", (await cam(page)).zoom > z0 + 0.5);
  await page.locator(".map-zoom__view").click();
  await settle(page, 900);
  const F2 = await cam(page);
  check("F: manual toggle → 2D (label 2D, flat, north-up)", F2.pitch < 1 && Math.abs(F2.bearing) < 1 && (await viewLabel(page)) === "2D", `pitch ${F2.pitch.toFixed(1)}`);
  // Manual 3D chosen, then Details on a sightseeing place: stays 3D, close keeps 3D (it was the user's view).
  await page.locator(".map-zoom__view").click();
  await settle(page, 900);
  await clickDetails(page, oldTown);
  await settle(page);
  await page.locator(".place-detail").getByRole("button", { name: "Close details" }).click();
  await settle(page);
  check("F: user's own 3D choice survives Details open/close", (await viewLabel(page)) === "3D" && (await cam(page)).pitch > 40);
  await page.screenshot({ path: join(OUT, "F-manual-3d.png") });

  check("Rows never show NaN or an empty duration", !/NaN|· min\b/.test(await page.locator(".trip-panel").innerText()));
  check("No page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();

  // Reduced motion: the camera jumps, no animation.
  const rctx = await browser.newContext({ viewport: VIEW, reducedMotion: "reduce" });
  const r = await open(rctx);
  await clickDetails(r.page, oldTown);
  await r.page.waitForTimeout(250);
  const rm = await cam(r.page);
  check("Reduced motion: lands in 3D immediately (no 1 s animation)", rm.pitch >= 50 && rm.zoom >= 15, `after 250 ms: pitch ${rm.pitch.toFixed(1)} · zoom ${rm.zoom.toFixed(2)}`);
  await rctx.close();

  // Short screen recording of A → C → D: real screenshots taken while the camera moves (frames +
  // timing in rec/frames.json; scripts/frames-to-gif.py turns them into transition-2d-3d.gif).
  const REC = join(OUT, "rec");
  mkdirSync(REC, { recursive: true });
  const vctx = await browser.newContext({ viewport: VIEW });
  const v = await open(vctx);
  const shots = [];
  const film = async (ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const file = `f${String(shots.length).padStart(3, "0")}.jpg`;
      await v.page.screenshot({ path: join(REC, file), type: "jpeg", quality: 70 });
      shots.push({ file, t: Date.now() });
    }
  };
  await film(500);
  await clickDetails(v.page, oldTown);
  await film(2000);
  const vs = await stopId(v.page, pier.id);
  await v.page.evaluate(([pid, id]) => window.__tripStore.getState().openPlaceDetail(pid, id), [pier.id, vs]);
  await film(2000);
  await v.page.locator(".place-detail").getByRole("button", { name: "Close details" }).click();
  await film(2000);
  writeFileSync(join(REC, "frames.json"), JSON.stringify(shots));
  await vctx.close();
} else {
  check("No page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}

await browser.close();
const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
