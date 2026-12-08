#!/usr/bin/env node
/**
 * Browser validation for intent-first planning, through the real UI (orb → type → Plan Trip):
 * the sidebar shows exactly the requested stops in order, each with an amber reason visible without
 * any tap; map markers and the route match the sidebar; summary shows time and distance.
 * Screenshots: docs/validation-screens/intent/.  Needs an NEXT_PUBLIC_E2E=1 build at BASE_URL.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../docs/validation-screens/intent");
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

await page.goto(BASE, { timeout: 90000 });
await page.waitForFunction(() => window.__tripStore?.getState().hydrated, null, { timeout: 60000 });
await page.evaluate(() => window.__tripStore.getState().resetDemo());
await page.waitForSelector(".maplibregl-canvas", { timeout: 60000 });
await page.waitForTimeout(1500);

const CASES = [
  { q: "I will take my dog. I want to go to the beach first and then have brunch together.", roles: ["Beach", "Brunch"], must: [/dog/i, /dog|patio/i], tags: [/dog|off-leash/i, /dog/i], file: "1-dog-beach-brunch" },
  { q: "Take my dog to the beach and then have brunch.", roles: ["Beach", "Brunch"], must: [/dog/i, /dog|patio/i], tags: [/dog|off-leash/i, /dog/i], file: "2-dog-beach-brunch-short" },
  { q: "I only want to go to the beach.", roles: ["Beach"], file: "3-only-beach" },
  { q: "Take my parents somewhere scenic and then have dinner.", roles: ["Viewpoint", "Dinner"], must: [/parents/i], tags: [/walking|access|step/i], file: "4-parents-scenic-dinner" },
  { q: "Find a coffee shop within a 10-minute drive.", roles: ["Coffee"], must: [/10-minute/], tags: [/^\d+ min$/m], file: "5-coffee-10-min" },
  { q: "Take me to a museum, then lunch, then shopping.", roles: ["Museum", "Lunch", "Shopping"], file: "6-museum-lunch-shopping" },
  { q: "Take my dog to brunch.", roles: ["Brunch"], must: [/dog|patio/i], tags: [/dog/i], file: "7-dog-brunch" },
];

for (const c of CASES) {
  // Each request is a fresh trip (New Trip), as a user would start it.
  await page.evaluate(() => window.__tripStore.getState().newTrip());
  await page.waitForTimeout(400);
  await page.click(".ai-orb");
  await page.waitForSelector(".assistant input");
  await page.locator(".assistant input").fill(c.q);
  await page.locator(".assistant").getByRole("button", { name: "Send" }).click();
  await page.waitForFunction(() => window.__tripStore.getState().mode === "ITINERARY_REVIEW", null, { timeout: 30000 });
  // the route for exactly these stops is ready
  await page
    .waitForFunction(() => {
      const s = window.__tripStore.getState();
      const ids = s.trip.stops.map((x) => x.parking?.placeId ?? x.placeId);
      const all = s.trip.originId ? [s.trip.originId, ...ids, s.trip.originId] : ids;
      return s.routes[all.join(">")]?.status === "ready";
    }, null, { timeout: 40000 })
    .catch(() => {});
  await page.waitForTimeout(1500);

  const ui = await page.evaluate(() => {
    const s = window.__tripStore.getState();
    const cards = [...document.querySelectorAll(".trip-panel .stop-card:not(.stop-card--home)")];
    const rows = cards.map((card) => {
      const why = card.querySelector(".stop-card__why");
      const when = card.querySelector(".stop-card__when");
      const wr = why?.getBoundingClientRect();
      const cr = card.getBoundingClientRect();
      return {
        name: card.querySelector(".stop-card__name")?.textContent,
        role: card.querySelector(".stop-card__role")?.textContent,
        when: when?.textContent,
        why: why?.textContent ?? null,
        tags: why ? [...why.querySelectorAll(".stop-card__tag")].map((t) => ({ label: t.textContent, icon: !!t.querySelector("svg"), title: t.getAttribute("title"), whole: t.getBoundingClientRect().height <= parseFloat(getComputedStyle(why).lineHeight) * 1.4 })) : [],
        full: s.trip.stops.find((x) => x.id === card.closest("[data-stop-id]")?.getAttribute("data-stop-id"))?.reason ?? null,
        whyColor: why ? getComputedStyle(why).color : null,
        whyBelowWhen: why && when ? why.getBoundingClientRect().top >= when.getBoundingClientRect().bottom - 1 : false,
        whyInside: wr ? wr.left >= cr.left && wr.right <= cr.right + 0.5 && wr.bottom <= cr.bottom + 0.5 : false,
        whyLines: why ? Math.round(wr.height / parseFloat(getComputedStyle(why).lineHeight)) : 0,
        selected: card.classList.contains("is-selected"),
      };
    });
    const ids = s.trip.stops.map((x) => x.placeId);
    const all = s.trip.originId ? [s.trip.originId, ...ids, s.trip.originId] : ids;
    const route = s.routes[all.join(">")];
    return {
      rows,
      storeIds: ids,
      pins: document.querySelectorAll(".mk-pin").length,
      route: route ? { status: route.status, legs: route.result?.legs?.length, km: route.result?.legs ? route.result.legs.reduce((a, l) => a + l.distanceMeters, 0) / 1000 : 0 } : null,
      summary: document.querySelector(".tp-sum__line")?.textContent ?? "",
      origin: s.trip.originId,
    };
  });
  const roles = ui.rows.map((r) => r.role);
  check(`${c.file}: exactly ${c.roles.length} stop(s), in order — ${c.roles.join(" → ")}`, JSON.stringify(roles) === JSON.stringify(c.roles), ui.rows.map((r) => `${r.name} [${r.role}]`).join(" → "));
  const allWhy = ui.rows.every((r) => r.why && r.whyBelowWhen && r.whyInside && !r.selected);
  check(`${c.file}: a reason under every stop's schedule line, visible without a tap, inside the card`, allWhy, ui.rows.map((r) => `${r.tags.map((t) => t.label).join(" / ")} (${r.whyLines} line${r.whyLines === 1 ? "" : "s"})`).join(" | "));
  // Glanceable: 1–3 tags, each an icon + 1–2 words (a "(demo)"/"(est.)" qualifier aside); a tag never
  // breaks; beside a photo the row may wrap once.
  const words = (l) => l.replace(/\(.*?\)/g, "").trim().split(/\s+/).length;
  check(`${c.file}: reasons are icon + 1–2 word tags, at most 3, compact`, ui.rows.every((r) => r.tags.length >= 1 && r.tags.length <= 3 && r.tags.every((t) => t.icon && t.whole && words(t.label) <= 2) && r.whyLines <= 2), ui.rows.map((r) => r.tags.map((t) => t.label).join(" / ")).join(" | "));
  check(`${c.file}: unconfirmed facts say so (never a bare "Dog-friendly" without an official source)`, ui.rows.every((r) => r.tags.every((t) => t.label !== "Dog-friendly" || /City of San Diego|Google|verified/i.test(t.title ?? ""))));
  const amber = ui.rows.every((r) => {
    const [R, G, B] = (r.whyColor?.match(/\d+/g) ?? []).map(Number);
    return R > G && G > B && R - B > 60;
  });
  check(`${c.file}: reasons are muted amber`, amber, ui.rows[0]?.whyColor ?? "");
  if (c.tags) c.tags.forEach((re, i) => check(`${c.file}: stop ${i + 1} tags lead with the request (${re})`, re.test(ui.rows[i]?.tags?.[0]?.label ?? ""), ui.rows[i]?.tags.map((t) => t.label).join(" / ") ?? "—"));
  // The full explanation (shown in Details) is unchanged and still about the request.
  if (c.must) c.must.forEach((re, i) => check(`${c.file}: stop ${i + 1} full reason (Details) is about the request (${re})`, re.test(ui.rows[i]?.full ?? ""), ui.rows[i]?.full ?? "—"));
  check(`${c.file}: no generic reasons`, ui.rows.every((r) => !/popular|highly rated|fills your free time|nearby and fits/i.test(r.full ?? "")));
  check(`${c.file}: map markers = stops; route Home → … → Home ready`, ui.pins === ui.storeIds.length && ui.route?.status === "ready" && ui.route.legs === ui.storeIds.length + 1 && ui.origin === "home", `${ui.pins} pins · route ${ui.route?.status} · ${ui.route?.legs} legs · ${ui.route?.km?.toFixed(1)} km`);
  check(`${c.file}: summary shows stops, time and distance`, new RegExp(`${ui.storeIds.length} stops?`).test(ui.summary) && /\d+\s*(min|hour)/.test(ui.summary) && /km|mi/.test(ui.summary), ui.summary.trim());
  await page.locator(".trip-panel").screenshot({ path: join(OUT, `${c.file}-sidebar.png`) });
  await page.screenshot({ path: join(OUT, `${c.file}.png`) });
}

// The reported request, end to end: details show the source, then start navigation.
await page.evaluate(() => window.__tripStore.getState().newTrip());
await page.click(".ai-orb");
await page.locator(".assistant input").fill(CASES[0].q);
await page.locator(".assistant").getByRole("button", { name: "Send" }).click();
await page.waitForFunction(() => window.__tripStore.getState().mode === "ITINERARY_REVIEW", null, { timeout: 30000 });
await page.waitForTimeout(1500);
await page.locator('.stop-card[aria-label^="Stop 2"]').click();
await page.locator(".stop-card.is-selected").getByRole("button", { name: "Details", exact: true }).click();
await page.waitForSelector(".place-detail .pd-gtk");
const gtk = await page.locator(".place-detail .pd-gtk").innerText();
check("details: dog policy shown with its source and 'not confirmed' for a third-party report", /Dogs/.test(gtk) && /reported by .* not confirmed/i.test(gtk), gtk.replace(/\n+/g, " | ").slice(0, 160));
await page.waitForTimeout(1500);
await page.screenshot({ path: join(OUT, "8-details-dog-policy.png") });
await page.keyboard.press("Escape");
await page.waitForTimeout(600);
await page.locator(".tp-go").click();
await page.locator(".decision--confirm").getByRole("button", { name: /Start (Route|Drive)/ }).click({ timeout: 3000 }).catch(() => {});
await page.waitForSelector(".nav-eta", { timeout: 20000 });
check("start navigation from the planned trip", await page.locator(".nav-eta").isVisible());
await page.screenshot({ path: join(OUT, "9-navigation.png") });

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
await browser.close();
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
