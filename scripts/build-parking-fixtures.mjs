#!/usr/bin/env node
/**
 * Builds src/data/parking-fixtures.json: REAL parking locations from OpenStreetMap (amenity=parking,
 * via the Overpass API) near each catalogue destination, with REAL pedestrian routes to the
 * destination (OSRM foot profile, routing.openstreetmap.de). No availability is stored — OSM has
 * none; the app labels availability as demo/unknown.
 *
 * Data © OpenStreetMap contributors, ODbL. Run: node scripts/build-parking-fixtures.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "src/data/san-diego-places.ts"), "utf8");
const OVERPASS = process.env.OVERPASS_URL || "https://maps.mail.ru/osm/tools/overpass/api/interpreter";
const FOOT = process.env.FOOT_OSRM || "https://routing.openstreetmap.de/routed-foot";
const UA = { "User-Agent": "ai-trip-planning-demo fixture builder" };
const SKIP = new Set(["home", "san-airport"]);

const places = [];
// One catalogue entry per chunk, so fields can't leak between entries whatever their order.
for (const chunk of src.split(/\n\s*id: "/).slice(1)) {
  const id = chunk.slice(0, chunk.indexOf('"'));
  const c = /coordinate: \{ lng: (-?[\d.]+), lat: (-?[\d.]+) \}/.exec(chunk);
  if (c && !SKIP.has(id)) places.push({ id, lng: +c[1], lat: +c[2] });
}
const only = process.env.ONLY?.split(",");
if (only) places.splice(0, places.length, ...places.filter((p) => only.includes(p.id)));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hav = (a, b) => {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  return 2 * R * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2));
};

async function overpass(p) {
  const q = `[out:json][timeout:25];nwr(around:500,${p.lat},${p.lng})[amenity=parking];out center tags;`;
  for (let i = 0; i < 4; i++) {
    const res = await fetch(OVERPASS, { method: "POST", headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q) }).catch(() => null);
    if (res?.ok) {
      const t = await res.text();
      if (t.startsWith("{")) return JSON.parse(t).elements;
    }
    await sleep(2000 * (i + 1));
  }
  throw new Error(`overpass failed for ${p.id}`);
}

async function walk(a, b) {
  const url = `${FOOT}/route/v1/foot/${a.lng},${a.lat};${b.lng},${b.lat}?overview=simplified&geometries=geojson`;
  for (let i = 0; i < 3; i++) {
    const res = await fetch(url, { headers: UA }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      if (j.code === "Ok") return { m: Math.round(j.routes[0].distance), s: Math.round(j.routes[0].duration), g: j.routes[0].geometry.coordinates.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]) };
    }
    await sleep(1500);
  }
  return null;
}

const TYPE = { surface: "lot", "multi-storey": "garage", underground: "garage", rooftop: "garage", street_side: "street", lane: "street", on_street: "street" };
const out = {};
for (const p of places) {
  const els = await overpass(p);
  const cands = els
    .map((e) => ({ e, c: e.center ?? { lat: e.lat, lon: e.lon }, t: e.tags ?? {} }))
    .filter(({ t }) => !["private", "no"].includes(t.access) && t.parking !== "garage_boxes" && t.parking !== "carports")
    .map(({ e, c, t }) => ({ e, t, lat: c.lat, lng: c.lon, d: hav({ lat: c.lat, lng: c.lon }, p) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 4);
  const opts = [];
  for (const c of cands) {
    const w = await walk(c, p);
    await sleep(300);
    opts.push({
      osm: `${c.e.type}/${c.e.id}`,
      name: c.t.name ?? null,
      lat: +c.lat.toFixed(6),
      lng: +c.lng.toFixed(6),
      type: TYPE[c.t.parking] ?? (c.t.parking ? "lot" : "lot"),
      fee: c.t.fee ?? null,
      capacity: c.t.capacity ? parseInt(c.t.capacity, 10) || null : null,
      access: c.t.access ?? null,
      hours: c.t.opening_hours ?? null,
      wheelchair: c.t["capacity:disabled"] ? `${c.t["capacity:disabled"]} accessible spaces` : c.t.wheelchair ?? null,
      maxstay: c.t.maxstay ?? null,
      operator: c.t.operator ?? null,
      walk: w,
    });
  }
  out[p.id] = opts;
  console.log(p.id, opts.length, opts.map((o) => `${o.name ?? o.type} ${o.walk?.m ?? "?"}m`).join(" | "));
  await sleep(800);
}
writeFileSync(
  join(root, "src/data/parking-fixtures.json"),
  JSON.stringify({ source: "© OpenStreetMap contributors (ODbL) via Overpass API; walking routes: OSRM foot profile (routing.openstreetmap.de)", builtAt: new Date().toISOString().slice(0, 10), places: out }),
);
