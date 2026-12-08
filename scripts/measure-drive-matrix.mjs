#!/usr/bin/env node
/**
 * Measures road-network driving time and distance between every pair of catalogue places (plus the
 * demo Home) with one OSRM /table request, and writes src/data/drive-matrix.json. The planner uses
 * these REAL road durations to compare candidate itineraries ("less driving"); the trip's own route
 * is still computed live by the router afterwards.
 * Run again after adding places: node scripts/measure-drive-matrix.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OSRM = process.env.OSRM_BASE_URL || "https://router.project-osrm.org";
const src = readFileSync(join(root, "src/data/san-diego-places.ts"), "utf8");
// Each place object: `id: "x"` … `coordinate: { lng: …, lat: … }` (Home included).
const pts = [...src.matchAll(/id: "([a-z0-9-]+)",[\s\S]*?coordinate: \{ lng: (-?[\d.]+), lat: (-?[\d.]+) \}/g)].map((m) => ({ id: m[1], lng: +m[2], lat: +m[3] }));
const ids = [...new Set(pts.map((p) => p.id))];
const P = ids.map((id) => pts.find((p) => p.id === id));
if (P.length < 10) throw new Error(`only ${P.length} places parsed`);

const url = `${OSRM}/table/v1/driving/${P.map((p) => `${p.lng},${p.lat}`).join(";")}?annotations=duration,distance`;
const j = await (await fetch(url, { headers: { "User-Agent": "ai-trip-planning-demo/0.1" } })).json();
if (j.code !== "Ok") throw new Error(j.code + " " + (j.message ?? ""));
const seconds = j.durations.map((row) => row.map((v) => (v == null ? null : Math.round(v))));
const meters = j.distances.map((row) => row.map((v) => (v == null ? null : Math.round(v))));
writeFileSync(
  join(root, "src/data/drive-matrix.json"),
  JSON.stringify({ source: "OSRM driving table (router.project-osrm.org), typical speeds, no live traffic", measuredAt: new Date().toISOString().slice(0, 10), ids, seconds, meters }),
);
console.log(`measured ${ids.length}×${ids.length} pairs`);
