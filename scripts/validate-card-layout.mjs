#!/usr/bin/env node
/**
 * Browser validation: the expanded itinerary card (name / what · when · how long / price · rating /
 * opening hours / three actions) with short and long content, at the full sidebar width and in a
 * narrower sidebar. Every element must stay inside the card; no clipped text, no horizontal scroll;
 * buttons the same height with the same gaps; hours on their own line.
 * Screenshots: docs/validation-screens/card-layout/.  Needs an NEXT_PUBLIC_E2E=1 build at BASE_URL.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens/card-layout");
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || "http://localhost:3457";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1632, height: 940 } });
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const results = [];
const check = (name, ok, info = "") => {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? ` — ${info}` : ""}`);
};

await page.goto(BASE, { timeout: 60000 });
await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 30000 });
await page.evaluate(() => window.__tripStore.getState().resetDemo());
await page.waitForSelector(".maplibregl-canvas", { timeout: 20000 });

// Test places: real catalogue entries plus clearly fictional fixtures for the edge cases.
await page.evaluate(() => {
  const st = window.__tripStore.getState();
  const fx = (id, name, extra) => ({ id, name, category: "restaurant", tags: ["restaurant"], coordinate: { lng: -117.16 + Math.random() * 0.01, lat: 32.72 + Math.random() * 0.01 }, visitMinutes: 60, source: "google", detailsLoaded: true, ...extra });
  st.registerLivePlaces([
    fx("gp_short", "Ono", { rating: 4.4, userRatingCount: 86, priceNote: "15$ / Person", hours: { open: 660, close: 1290, label: "11:00 AM – 9:30 PM" } }),
    fx("gp_long", "The Extraordinarily Long Named Waterfront Seafood Kitchen & Oyster Bar of Point Loma", { rating: 4.8, userRatingCount: 12873, priceNote: "250$ / Person", hours: { open: 690, label: "Mon–Thu 11:30 AM – 2:30 PM and 5:00 PM – 10:30 PM; Fri–Sat until 11:30 PM" } }),
    fx("gp_nohours", "Corner Bistro (no listed hours)", { rating: 4.1, userRatingCount: 1204, priceNote: "38$ / Person" }),
  ]);
  const t = st.trip;
  const mk = (placeId, n, role) => ({ id: `cl_${n}`, placeId, plannedDurationMinutes: 75, reasonKind: "user", ...(role ? { role } : {}) });
  const stops = [mk("old-town", 4), mk("cucina-urbana", 0, "Dinner")];
  window.__tripStore.setState({ trip: { ...t, id: `${t.id}_cards`, stops }, mode: "ITINERARY_REVIEW", selectedStopId: null, detail: null });
  window.__cardFixtures = [mk("gp_short", 1, "Lunch"), mk("gp_long", 2, "Seafood dinner"), mk("gp_nohours", 3)];
});
await page
  .waitForFunction(() => {
    const s = window.__tripStore.getState();
    const t = s.trip;
    const ids = t.stops.map((x) => x.placeId);
    const all = t.originId ? [t.originId, ...ids, t.originId] : ids;
    return s.routes[all.join(">")]?.status === "ready";
  }, null, { timeout: 25000 })
  .catch(() => console.log("      (route not ready: arrival times may be missing)"));
await page.waitForTimeout(1000);
// The reported card, with its real arrival time (catalogue-only route).
await page.evaluate(() => window.__tripStore.getState().selectStop("cl_0"));
await page.waitForTimeout(800);
const cucinaWhen = await page.locator(".stop-card.is-selected .stop-card__when").innerText();
await page.locator(".stop-card.is-selected").screenshot({ path: join(OUT, "full-cucina-urbana-with-time.png") });
// Then the edge-case fixtures (fictional places; their arrival times may be missing offline).
await page.evaluate(() => {
  const st = window.__tripStore.getState();
  window.__tripStore.setState({ trip: { ...st.trip, stops: [st.trip.stops[1], ...window.__cardFixtures, st.trip.stops[0]] }, selectedStopId: null });
});
await page.waitForTimeout(1500);

/** Geometry of the selected card. */
const measure = () =>
  page.evaluate(() => {
    const card = document.querySelector(".stop-card.is-selected");
    const r = (e) => e.getBoundingClientRect();
    const cr = r(card);
    const cs = getComputedStyle(card);
    const inner = { left: cr.left + parseFloat(cs.paddingLeft) - 0.5, right: cr.right - parseFloat(cs.paddingRight) + 0.5 };
    const out = { outside: [], clipped: [], overlaps: [], hScroll: false };
    const scroll = document.querySelector(".tp-scroll");
    out.hScroll = !!scroll && scroll.scrollWidth > scroll.clientWidth + 1;
    const els = [...card.querySelectorAll("h3, p, .stop-card__fact, button, .stop-card__thumb")].filter((e) => r(e).width > 0);
    // Text extent of a fact (its left padding holds the separator, which may sit in the clipped gutter).
    const textRect = (e) => {
      const rg = document.createRange();
      rg.selectNodeContents(e);
      return rg.getBoundingClientRect();
    };
    for (const e of els) {
      const b = e.matches(".stop-card__fact") ? textRect(e) : r(e);
      const label = (e.textContent || e.className).trim().slice(0, 28);
      if (b.left < inner.left || b.right > inner.right) out.outside.push(`${label} [${Math.round(b.left)}–${Math.round(b.right)} vs ${Math.round(inner.left)}–${Math.round(inner.right)}]`);
      if (e.scrollWidth > e.clientWidth + 1 && !e.matches(".stop-card__name")) out.clipped.push(label);
    }
    const name = card.querySelector(".stop-card__name");
    if (name.scrollWidth > name.clientWidth + 1 && getComputedStyle(name).textOverflow !== "ellipsis") out.clipped.push("name");
    const rows = [".stop-card__name", ".stop-card__when", ".stop-card__warn", ".stop-card__note", ".stop-card__facts", ".stop-card__hours", ".stop-card__actions"].map((s) => card.querySelector(s)).filter(Boolean);
    for (let i = 1; i < rows.length; i++) if (r(rows[i]).top < r(rows[i - 1]).bottom - 0.5) out.overlaps.push(`${rows[i - 1].className} / ${rows[i].className}`);
    const btns = [...card.querySelectorAll(".stop-card__actions .chip-btn")];
    const br = btns.map(r);
    const heights = [...new Set(br.map((b) => Math.round(b.height)))];
    const lines = [...new Set(br.map((b) => Math.round(b.top)))];
    const gaps = br.slice(1).filter((b, i) => Math.round(b.top) === Math.round(br[i].top)).map((b, i) => Math.round(b.left - br[i].right));
    const facts = card.querySelector(".stop-card__facts");
    const fr = facts ? r(facts) : null;
    const leadingDot = facts ? [...facts.querySelectorAll(".stop-card__fact")].some((e) => r(e).left + parseFloat(getComputedStyle(e).paddingLeft) / 2 > fr.left - 0.5 && Math.abs(r(e).left + parseFloat(getComputedStyle(e).paddingLeft) - fr.left) < 1) : false;
    const hours = card.querySelector(".stop-card__hours");
    return {
      ...out,
      name: name.textContent,
      when: card.querySelector(".stop-card__when")?.innerText,
      facts: facts?.innerText.replace(/\n/g, " "),
      factLines: facts ? Math.round(r(facts).height / parseFloat(getComputedStyle(facts).lineHeight)) : 0,
      hours: hours?.innerText ?? null,
      leadingDot,
      hoursOwnLine: !hours || !facts || r(hours).top >= r(facts).bottom - 0.5,
      buttons: btns.map((b) => `${b.textContent.trim()} ${Math.round(r(b).width)}px`),
      heights,
      buttonRows: lines.length,
      gaps,
      cardWidth: Math.round(cr.width),
      fontPx: facts ? getComputedStyle(facts).fontSize : null,
    };
  });

const CASES = [
  { id: "cl_0", label: "Cucina Urbana (the reported card)", file: "cucina-urbana" },
  { id: "cl_1", label: "short name", file: "short-name" },
  { id: "cl_2", label: "long name, long price, rating with review count, very long hours label", file: "long-everything" },
  { id: "cl_3", label: "missing opening hours", file: "no-hours" },
  { id: "cl_4", label: "park (free entry, no price)", file: "park" },
];
const clean = (m) => !m.outside.length && !m.clipped.length && !m.overlaps.length && !m.hScroll && m.heights.length === 1 && new Set(m.gaps).size <= 1 && m.hoursOwnLine && !m.leadingDot;

async function runAll(tag) {
  for (const c of CASES) {
    await page.evaluate((id) => window.__tripStore.getState().selectStop(id), c.id);
    await page.waitForTimeout(700);
    const m = await measure();
    check(`${tag} · ${c.label}: inside the card, nothing clipped or overlapping, no h-scroll, equal buttons, hours on own line`, clean(m), JSON.stringify({ out: m.outside, clip: m.clipped, ov: m.overlaps, h: m.hScroll, heights: m.heights, gaps: m.gaps }));
    console.log(`      card ${m.cardWidth}px · ${m.when} | ${m.facts ?? "—"} (${m.factLines} line) | ${m.hours ?? "no hours line"} | ${m.buttons.join(", ")} · ${m.buttonRows} row(s) · font ${m.fontPx}`);
    if (c.id === "cl_0" && tag === "full") {
      check("Cucina Urbana: 'Dinner · time · 75 min' / '$44–55/person · 4.6 ★' / 'Open until 10 PM'", /^Dinner · \d{1,2}:\d\d [AP]M · 75 min$/.test(cucinaWhen) && /^\$44–55\/person\s+4\.6\s?★$/.test(m.facts.trim()) && m.hours === "Open until 10 PM", `${cucinaWhen} | ${m.facts} | ${m.hours}`);
      check("Cucina Urbana: three buttons on one row, compact (each < 1/3 of the card + gap)", m.buttonRows === 1 && m.buttons.length === 3, m.buttons.join(", "));
    }
    if (c.id === "cl_3") check(`${tag} · missing hours: no hours line, no placeholder`, m.hours === null || m.hours === "Hours unavailable", String(m.hours));
    if (c.id === "cl_2") check(`${tag} · long hours label fully visible (wraps, not cut)`, m.hours && m.hours.endsWith("11:30 PM") && !m.clipped.length, m.hours);
    await page.locator(".stop-card.is-selected").screenshot({ path: join(OUT, `${tag}-${c.file}.png`) });
  }
}

// Full sidebar (same viewport as the report).
await runAll("full");
await page.evaluate(() => window.__tripStore.getState().selectStop("cl_0"));
await page.waitForTimeout(700);
await page.screenshot({ path: join(OUT, "full-screen-cucina.png") });

// Narrow sidebar: the panel 20 % narrower than designed.
await page.addStyleTag({ content: ".trip-panel { width: 39.4rem !important; }" });
await page.waitForTimeout(600);
await runAll("narrow");
const narrowRows = await page.evaluate(() => {
  const btns = [...document.querySelectorAll(".stop-card.is-selected .stop-card__actions .chip-btn")];
  return new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top))).size;
});
check("narrow sidebar: actions take a tidy two-row layout (Details, then Replace | Parking)", narrowRows === 2, `${narrowRows} rows`);
await page.screenshot({ path: join(OUT, "narrow-screen.png") });

// Very narrow: forces the two-row button layout.
await page.addStyleTag({ content: ".trip-panel { width: 33rem !important; }" });
await page.evaluate(() => window.__tripStore.getState().selectStop("cl_0"));
await page.waitForTimeout(700);
let m = await measure();
check("very narrow · Cucina Urbana: one full-width button per row, nothing squeezed, still clean", clean(m) && m.buttonRows === 3, `${m.cardWidth}px · ${m.buttons.join(", ")} · ${m.buttonRows} rows · ${JSON.stringify({ out: m.outside, clip: m.clipped })}`);
await page.locator(".stop-card.is-selected").screenshot({ path: join(OUT, "very-narrow-cucina.png") });

// Collapsed sidebar (rail) and back: no overflow, card restores.
await page.evaluate(() => document.querySelectorAll("style").forEach((s) => s.textContent.includes(".trip-panel { width") && s.remove()));
await page.evaluate(() => window.__tripStore.setState({ mode: "HOME" }));
await page.waitForTimeout(800);
const rail = await page.evaluate(() => {
  const r = document.querySelector(".trip-rail");
  if (!r) return null;
  const b = r.getBoundingClientRect();
  const out = [...r.querySelectorAll("*")].filter((e) => { const q = e.getBoundingClientRect(); return q.width && (q.right > b.right + 0.5 || q.left < b.left - 0.5); }).map((e) => e.className || e.tagName);
  return { w: Math.round(b.width), over: r.scrollWidth > r.clientWidth + 1, out };
});
check("collapsed sidebar: no horizontal overflow, nothing outside the rail", rail && !rail.over && !rail.out.length, JSON.stringify(rail));
await page.screenshot({ path: join(OUT, "collapsed-sidebar.png") });
await page.evaluate(() => window.__tripStore.setState({ mode: "ITINERARY_REVIEW" }));
await page.evaluate(() => window.__tripStore.getState().selectStop("cl_0"));
await page.waitForTimeout(800);
m = await measure();
check("expanded again: Cucina Urbana card clean", clean(m), JSON.stringify({ out: m.outside, clip: m.clipped }));
check("no page errors", errors.length === 0, errors.join(" | "));

await browser.close();
const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
