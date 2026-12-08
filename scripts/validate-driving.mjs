#!/usr/bin/env node
/**
 * Browser validation for the driving-mode route rail and turn card, through the real UI:
 * plan → Start Route → icon-only rail (last departure + stops ahead, blue arrow on the active leg),
 * Next stop / arrival / continue, expand ↔ collapse, a stop replaced while driving, End, a 1-stop
 * trip, and no overlaps at several landscape sizes.
 * Screenshots: docs/validation-screens/driving/.  Needs an NEXT_PUBLIC_E2E=1 build at BASE_URL.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens/driving");
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || "http://localhost:3457";
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1632, height: 940 } });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const results = [];
const check = (name, ok, info = "") => {
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? ` — ${info}` : ""}`);
};
const wait = (ms) => page.waitForTimeout(ms);
const store = (fn, arg) => page.evaluate(fn, arg);
const shot = (f) => page.screenshot({ path: join(OUT, f) });

async function plan(q) {
  await store(() => window.__tripStore.getState().newTrip());
  await wait(400);
  await page.click(".ai-orb");
  await page.locator(".assistant input").fill(q);
  await page.locator(".assistant").getByRole("button", { name: "Plan Trip" }).click();
  await page.waitForFunction(() => window.__tripStore.getState().mode === "ITINERARY_REVIEW", null, { timeout: 30000 });
  await page.waitForFunction(() => {
    const s = window.__tripStore.getState();
    const ids = s.trip.stops.map((x) => x.parking?.placeId ?? x.placeId);
    return s.routes[[s.trip.originId, ...ids, s.trip.originId].join(">")]?.status === "ready";
  }, null, { timeout: 40000 });
  await wait(800);
}
async function startRoute() {
  await page.locator(".tp-go").click();
  await page.locator(".decision--confirm").getByRole("button", { name: /Start (Route|Drive)/ }).click({ timeout: 3000 }).catch(() => {});
  await page.waitForSelector(".nav-eta");
  await wait(900);
}
/** The collapsed rail as rendered. */
const rail = () =>
  page.evaluate(() => {
    const el = document.querySelector(".nav-rail");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const items = [...el.querySelectorAll(".nav-rail__col .nav-rail__item")].map((it) => ({ state: it.dataset.state, svg: it.querySelector("svg")?.innerHTML ?? "" }));
    const arrows = [...el.querySelectorAll(".nav-rail__col .nav-rail__arrow")];
    const arrowAfter = arrows.map((a) => a.parentElement.dataset.state);
    const dep = el.querySelector(".nav-rail__col .is-departure");
    return {
      open: el.classList.contains("nav-rail--open"),
      width: r.width,
      text: el.innerText.trim(),
      items,
      arrows: arrows.length,
      arrowAfter,
      arrowColor: arrows[0] ? getComputedStyle(arrows[0]).backgroundColor : "",
      depShadow: dep ? getComputedStyle(dep).boxShadow : "",
      bg: getComputedStyle(el).backgroundColor,
      avatar: el.querySelectorAll(".avatar").length,
      buttons: [...el.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.innerText),
    };
  });
const navState = () => store(() => {
  const s = window.__tripStore.getState();
  return { leg: s.nav?.legIndex, arrived: s.nav?.arrived, stops: s.confirmed?.trip.stops.map((x) => x.placeId), mode: s.mode };
});
const boxes = () =>
  page.evaluate(() => {
    const r = (s) => {
      const e = document.querySelector(s);
      if (!e) return null;
      const b = e.getBoundingClientRect();
      return { l: b.left, t: b.top, r: b.right, b: b.bottom };
    };
    return { rail: r(".nav-rail"), turn: r(".nav-turn"), eta: r(".nav-eta"), ctl: r(".nav-controls"), status: r(".status-bar"), vw: innerWidth, vh: innerHeight };
  });
const overlap = (a, b) => !!a && !!b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
const noOverlaps = (bx) => {
  const keys = ["rail", "turn", "eta", "ctl"];
  const bad = [];
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) if (overlap(bx[keys[i]], bx[keys[j]])) bad.push(`${keys[i]}×${keys[j]}`);
  for (const k of keys) if (bx[k] && (bx[k].l < 0 || bx[k].t < 0 || bx[k].r > bx.vw + 1 || bx[k].b > bx.vh + 1)) bad.push(`${k} off-screen`);
  return bad;
};

await page.goto(BASE, { timeout: 90000 });
await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 60000 });
await page.evaluate(() => window.__tripStore.getState().resetDemo());
await page.waitForSelector(".maplibregl-canvas", { timeout: 60000 });
await wait(1200);

// ——— 3-stop trip ———
await plan("Take me to a museum, then lunch, then shopping.");
await startRoute();
let R = await rail();
let N = await navState();
check("1: Start Route → the rail collapses to icons only", R && !R.open && R.text === "" && R.avatar === 0 && (await page.locator(".trip-rail, .trip-panel").count()) === 0, R ? `${Math.round(R.width)} px wide · text "${R.text}"` : "no rail");
check("2: no names, times, distances, stop count, reasons or Cancel button in the collapsed rail", R && !R.buttons.some((b) => /cancel/i.test(b)) && R.text === "" && (await page.locator(".nav-rail .stop-card__why, .nav-rail .trip-rail__time").count()) === 0, R?.buttons.join(", "));
check("3: narrow container, no heavy background", R && R.width <= 72 && /rgba\(0, 0, 0, 0\)|transparent/.test(R.bg), `${Math.round(R?.width)} px · ${R?.bg}`);
check("4: at the start — Home (departure) + all 3 stops + Home", R?.items.length === 5 && R.items[0].state === "departure" && R.items[1].state === "next" && R.items.slice(2).every((i) => i.state === "later"), R?.items.map((i) => i.state).join(" "));
check("5: one blue arrow, from the departure to the next destination; departure has a blue outline (no glow)", R?.arrows === 1 && R.arrowAfter[0] === "departure" && /62, 106, 225/.test(R.arrowColor) && /62, 106, 225/.test(R.depShadow) && R.depShadow.split(/,(?![^(]*\))/).filter((x) => /62, 106, 225/.test(x)).every((x) => /inset/.test(x)), `${R?.arrowColor} · ${R?.depShadow}`);
check("6: category icons — Home twice the same, the three stops each their own icon", R && R.items[0].svg === R.items[4].svg && new Set(R.items.slice(1, 4).map((i) => i.svg)).size === 3 && R.items[1].svg !== R.items[0].svg);
await shot("1-collapsed-start.png");
await page.locator(".nav-rail").screenshot({ path: join(OUT, "1b-rail-crop.png") });

// turn card: blue, high contrast, no overlaps
const tc = await page.evaluate(() => {
  const e = document.querySelector(".nav-turn");
  if (!e) return null;
  const cs = getComputedStyle(e);
  return { bg: cs.backgroundColor, color: getComputedStyle(e.querySelector(".nav-turn__dist")).color, road: !!e.querySelector(".nav-turn__road")?.textContent, instr: !!e.querySelector(".nav-turn__instr")?.textContent, arrow: !!e.querySelector("svg") };
});
const lum = (rgb) => {
  const [r, g, b] = rgb.match(/\d+/g).slice(0, 3).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = tc ? (lum(tc.color) + 0.05) / (lum(tc.bg) + 0.05) : 0;
const [br, bgc, bb] = (tc?.bg.match(/\d+/g) ?? [0, 0, 0]).map(Number);
check("7: turn card — navigation blue, not a black block; arrow, distance, road and instruction; strong contrast", tc && bb > br + 60 && bb > 150 && tc.arrow && tc.road && tc.instr && contrast >= 4.5, `${tc?.bg} · contrast ${contrast.toFixed(1)}:1`);
let bx = await boxes();
check("8: rail, turn card, ETA and controls do not overlap (collapsed)", noOverlaps(bx).length === 0, noOverlaps(bx).join(", "));
check("9: ETA card kept, bottom right", !!bx.eta && bx.eta.l > bx.vw / 2 && bx.eta.t > bx.vh / 2);

// Next stop → arrival at stop 1: Home leaves the collapsed view
await page.getByRole("button", { name: "Next stop" }).click();
await wait(500);
R = await rail();
N = await navState();
check("10: arrival at stop 1 — Home is gone, stop 1 is the departure, 2 stops + Home ahead", N.arrived && R.items.length === 4 && R.items[0].state === "departure" && R.items[1].state === "next" && R.arrows === 1 && !R.open, R.items.map((i) => i.state).join(" "));
await shot("2-arrived-stop-1.png");
// continue: the leg changes, view stays the same (stop 1 is still where we left from)
await page.locator(".nav-arrive").getByRole("button", { name: /Continue to/ }).click();
await wait(600);
R = await rail();
N = await navState();
check("11: continue → driving leg 2, still collapsed, departure = stop 1", N.leg === 1 && !N.arrived && R.items.length === 4 && R.items[0].state === "departure" && !R.open, `leg ${N.leg}`);

// Expand on request: full route, completed muted, current segment in blue, End route
await page.locator(".nav-rail__toggle").click();
await wait(500);
const ex = await page.evaluate(() => {
  const el = document.querySelector(".nav-rail");
  const rows = [...el.querySelectorAll(".nav-rail__row")];
  return {
    open: el.classList.contains("nav-rail--open"),
    names: rows.map((r) => r.querySelector(".nav-rail__name").textContent),
    states: rows.map((r) => r.className.match(/is-\w+/)[0]),
    doneColor: rows[0] ? getComputedStyle(rows[0].querySelector(".nav-rail__name")).color : "",
    arrow: el.querySelectorAll(".nav-rail__arrow").length,
    end: !!el.querySelector(".nav-rail__end"),
  };
});
check("12: expanded — all 5 points named, Home muted as done, one blue arrow, End route available", ex.open && ex.names.length === 5 && ex.names.every(Boolean) && ex.states[0] === "is-done" && ex.states[1] === "is-departure" && ex.states[2] === "is-next" && ex.arrow === 1 && ex.end, `${ex.names.join(" → ")} · ${ex.states.join(" ")}`);
bx = await boxes();
check("13: expanded rail does not overlap the turn card, ETA or controls", noOverlaps(bx).length === 0, noOverlaps(bx).join(", "));
await shot("3-expanded.png");
await page.locator(".nav-rail__toggle").click();
await wait(400);
check("14: collapse again", !(await rail()).open);

// Next stop while collapsed never auto-expands
await page.getByRole("button", { name: "Next stop" }).click();
await wait(400);
R = await rail();
check("15: arrival at stop 2 — never auto-expands; stop 2 departure, stop 3 + Home ahead", !R.open && R.items.length === 3 && R.items[0].state === "departure", R.items.map((i) => i.state).join(" "));

// A stop changed while driving (closure → open alternative): the rail follows the confirmed trip
const before = (await rail()).items[1].svg;
const replacement = await store(() => {
  const s = window.__tripStore.getState();
  const used = new Set(s.confirmed.trip.stops.map((x) => x.placeId));
  return ["ocean-beach-pier", "pacific-beach", "la-jolla-shores"].find((id) => !used.has(id));
});
await page.locator(".nav-arrive").getByRole("button", { name: /Simulate closure/ }).click();
await page.waitForSelector(".nav-alert");
await store((id) => window.__tripStore.getState().acceptClosureAlternative(id), replacement);
await page.waitForFunction((id) => window.__tripStore.getState().confirmed?.trip.stops.some((x) => x.placeId === id), replacement);
await wait(800);
R = await rail();
check("16: stop replaced while driving → the rail shows the new stop's icon at once", R.items[1].svg !== before && R.items[1].state === "next", `→ ${replacement}`);
await shot("4-after-replacement.png");

// Responsive: landscape sizes
for (const [w, h] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 720]]) {
  await page.setViewportSize({ width: w, height: h });
  await wait(500);
  bx = await boxes();
  const bad = noOverlaps(bx);
  await page.locator(".nav-rail__toggle").click();
  await wait(300);
  const bad2 = noOverlaps(await boxes());
  await shot(`5-${w}x${h}-expanded.png`);
  await page.locator(".nav-rail__toggle").click();
  await wait(300);
  check(`17: ${w}×${h} — no overlaps, collapsed and expanded`, bad.length === 0 && bad2.length === 0, [...bad, ...bad2].join(", "));
}
await page.setViewportSize({ width: 1632, height: 940 });
await wait(400);

// Leave expanded, end, restart: collapsed again by default
await page.locator(".nav-rail__toggle").click();
await page.locator(".nav-rail__end").click();
await wait(600);
N = await navState();
check("18: End route (from the expanded rail) → back to planning, the trip is kept", N.mode !== "SIMULATED_NAVIGATION" && (await page.locator(".nav-rail").count()) === 0 && (await store(() => window.__tripStore.getState().trip.stops.length)) === 3);
await page.locator(".trip-panel, .trip-rail").first().waitFor();
if (await page.locator(".tp-go").count() === 0) await store(() => window.__tripStore.getState().openPanel());
await startRoute();
check("19: navigation restarted → collapsed by default", !(await rail()).open);
await page.getByRole("button", { name: "End", exact: true }).click();
await wait(500);

// ——— 1-stop trip ———
await plan("I only want to go to the beach.");
await startRoute();
R = await rail();
check("20: 1-stop trip — Home, beach, Home with the arrow on the first leg", R.items.length === 3 && R.arrows === 1 && R.items[1].state === "next", R.items.map((i) => i.state).join(" "));
await page.getByRole("button", { name: "Next stop" }).click();
await page.locator(".nav-arrive").getByRole("button", { name: /Continue to/ }).click();
await wait(500);
R = await rail();
check("21: 1-stop trip, heading home — beach (departure) → Home", R.items.length === 2 && R.items[0].state === "departure" && R.items[1].state === "next" && R.arrows === 1);
await page.getByRole("button", { name: "Next stop" }).click();
await wait(500);
R = await rail();
check("22: arrived home — only Home remains, no arrow", R.items.length === 1 && R.arrows === 0);
await shot("6-one-stop-home.png");
await page.getByRole("button", { name: /Back to planning|End/ }).first().click();
await wait(400);

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
await browser.close();
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
