#!/usr/bin/env node
/**
 * Measures every curated scenic candidate (home → corridor waypoints → home) with the OSRM driving
 * router and writes src/data/scenic-measured.json. The planner chooses among candidates with these
 * REAL road durations (the live route is still computed again for the trip itself).
 * Run: node scripts/measure-scenic.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "src/data/scenic.ts"), "utf8");
const OSRM = process.env.OSRM_BASE_URL || "https://router.project-osrm.org";
const HOME = { lng: -117.1948, lat: 32.7586 };
const wp = Object.fromEntries([...src.matchAll(/id: "(wp-[^"]+)",[^}]*lng: (-?[\d.]+), lat: (-?[\d.]+)/g)].map((m) => [m[1], { lng: +m[2], lat: +m[3] }]));
const corr = {};
for (const m of src.matchAll(/id: "([a-z-]+)",\s*label: "[^"]*",\s*categories: \[[^\]]*\],\s*waypoints: \[([^\]]*)\]/g)) corr[m[1]] = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
const block = src.slice(src.indexOf("export const CANDIDATES"));
const lists = [...block.slice(0, block.indexOf("};")).matchAll(/\[("[^\]]+")\]/g)].map((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
const out = {};
for (const ids of lists) {
  const pts = [HOME, ...ids.flatMap((c) => corr[c].map((w) => wp[w])), HOME];
  const url = `${OSRM}/route/v1/driving/${pts.map((p) => `${p.lng},${p.lat}`).join(";")}?overview=false`;
  const j = await (await fetch(url, { headers: { "User-Agent": "ai-trip-planning-demo/0.1" } })).json();
  if (j.code !== "Ok") throw new Error(`${ids} ${j.code}`);
  out[ids.join(",")] = { minutes: Math.round(j.routes[0].duration / 60), km: Math.round(j.routes[0].distance / 100) / 10 };
  console.log(ids.join(" + "), out[ids.join(",")]);
  await new Promise((r) => setTimeout(r, 400));
}
writeFileSync(join(root, "src/data/scenic-measured.json"), JSON.stringify({ source: "OSRM driving (router.project-osrm.org), typical speeds, no live traffic", measuredAt: new Date().toISOString().slice(0, 10), candidates: out }, null, 1));
