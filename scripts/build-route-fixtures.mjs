#!/usr/bin/env node
/**
 * Precomputes road geometry for EVERY ordered pair of demo places so the demo can draw real
 * driving routes offline (fallback when the routing service is unavailable).
 *
 * Trick: a complete directed graph is Eulerian, so one circuit visits every ordered pair exactly once.
 * We split that circuit into multi-waypoint OSRM requests (~10 requests total), throttled to stay
 * within the public demo server's fair-use guidance (≤1 req/s).
 *
 * Usage: node scripts/build-route-fixtures.mjs   (OSRM_BASE_URL overrides the server)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OSRM = process.env.OSRM_BASE_URL || "https://router.project-osrm.org";
const CHUNK = 60; // waypoints per request

const src = readFileSync(join(root, "src/data/san-diego-places.ts"), "utf8");
const places = [...src.matchAll(/id: "([^"]+)",[\s\S]*?coordinate: \{ lng: ([-\d.]+), lat: ([-\d.]+) \}/g)].map((m) => ({
  id: m[1],
  lng: +m[2],
  lat: +m[3],
}));
const ids = [...new Set(places.map((p) => p.id))];
const byId = Object.fromEntries(places.map((p) => [p.id, p]));
console.log(`${ids.length} places → ${ids.length * (ids.length - 1)} directed legs`);

// Hierholzer on the complete digraph
const adj = Object.fromEntries(ids.map((a) => [a, ids.filter((b) => b !== a)]));
const stack = [ids[0]];
const circuit = [];
while (stack.length) {
  const v = stack[stack.length - 1];
  if (adj[v].length) stack.push(adj[v].pop());
  else circuit.push(stack.pop());
}
circuit.reverse();

// —— polyline + simplify (same algorithms as src/lib/polyline.ts)
function encode(coords) {
  let out = "",
    pLat = 0,
    pLng = 0;
  const enc = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    let s = "";
    while (v >= 0x20) {
      s += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    return s + String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of coords) {
    const la = Math.round(lat * 1e5),
      ln = Math.round(lng * 1e5);
    out += enc(la - pLat) + enc(ln - pLng);
    pLat = la;
    pLng = ln;
  }
  return out;
}
function simplify(coords, tol = 0.00003) {
  if (coords.length < 3) return coords;
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const st = [[0, coords.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    let max = 0,
      idx = -1;
    const [x1, y1] = coords[a],
      [x2, y2] = coords[b];
    const dx = x2 - x1,
      dy = y2 - y1,
      len = Math.hypot(dx, dy) || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = coords[i];
      const d = Math.abs(dy * x - dx * y + x2 * y1 - y2 * x1) / len;
      if (d > max) {
        max = d;
        idx = i;
      }
    }
    if (max > tol && idx > 0) {
      keep[idx] = 1;
      st.push([a, idx], [idx, b]);
    }
  }
  return coords.filter((_, i) => keep[i]);
}

/** OSRM leg → compact fixture leg (mirrors src/services/routing/osrm.ts#legFromOsrm). */
function legFromOsrm(leg) {
  const coords = [];
  const steps = [];
  let at = 0;
  for (const s of leg.steps) {
    const g = s.geometry.coordinates;
    for (const c of g) {
      const last = coords[coords.length - 1];
      if (!last || last[0] !== c[0] || last[1] !== c[1]) coords.push(c);
    }
    const m = s.maneuver;
    steps.push([m.type, m.modifier ?? "", s.name || s.ref || "", s.exits ?? "", Math.round(at), +m.location[0].toFixed(5), +m.location[1].toFixed(5)]);
    at += s.distance;
  }
  return { d: Math.round(leg.distance), t: Math.round(leg.duration), p: encode(simplify(coords)), s: steps };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const legs = {};
for (let start = 0; start < circuit.length - 1; start += CHUNK - 1) {
  const seq = circuit.slice(start, start + CHUNK);
  const coordStr = seq.map((id) => `${byId[id].lng},${byId[id].lat}`).join(";");
  const url = `${OSRM}/route/v1/driving/${coordStr}?overview=false&steps=true&geometries=geojson`;
  let json;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": "trip-demo-fixture-builder/1.0" } });
    if (res.ok) {
      json = await res.json();
      break;
    }
    console.warn(`HTTP ${res.status}, retrying…`);
    await sleep(3000 * (attempt + 1));
  }
  if (!json || json.code !== "Ok") throw new Error(`OSRM failed: ${json?.code}`);
  json.routes[0].legs.forEach((leg, i) => {
    legs[`${seq[i]}>${seq[i + 1]}`] = legFromOsrm(leg);
  });
  console.log(`  ${Math.min(start + CHUNK, circuit.length)}/${circuit.length} waypoints`);
  await sleep(1500);
}

const out = {
  generatedAt: new Date().toISOString(),
  provider: `OSRM (${OSRM})`,
  note: "Precomputed road routes for offline fallback. Durations are typical free-flow estimates, not live traffic.",
  places: Object.fromEntries(places.map((p) => [p.id, [p.lng, p.lat]])),
  legs,
};
writeFileSync(join(root, "src/data/route-fixtures.json"), JSON.stringify(out));
console.log(`wrote ${Object.keys(legs).length} legs`);
