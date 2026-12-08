#!/usr/bin/env node
/**
 * Candidate finder for offline demo photos (step 1 of 2). For every catalogue place WITHOUT a photo
 * it asks Wikimedia Commons for freely licensed files that (a) mention the place's name and/or
 * (b) are geotagged within 150 m of its coordinate, and writes small previews + metadata to OUT_DIR
 * so a person can check each one shows the exact place. Nothing is added to the app by this script:
 * verified picks are imported with scripts/import-commons-photos.mjs.
 * Run: node scripts/find-commons-photos.mjs <out-dir>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2];
if (!OUT) throw new Error("usage: find-commons-photos.mjs <out-dir>");
mkdirSync(OUT, { recursive: true });
const API = "https://commons.wikimedia.org/w/api.php";
const UA = { "User-Agent": "ai-trip-planning-demo/0.1 (offline photo check)" };
const src = readFileSync(join(root, "src/data/san-diego-places.ts"), "utf8");
const have = new Set([...readFileSync(join(root, "src/data/commons-photos.ts"), "utf8").matchAll(/^  "([a-z0-9-]+)": \[/gm)].map((m) => m[1]));
const places = [...src.matchAll(/id: "([a-z0-9-]+)",\s*name: "([^"]+)",[\s\S]*?coordinate: \{ lng: (-?[\d.]+), lat: (-?[\d.]+) \}/g)]
  .map((m) => ({ id: m[1], name: m[2], lng: +m[3], lat: +m[4] }))
  .filter((p) => p.id !== "home" && !have.has(p.id) && !/photos: \[/.test(src.slice(src.indexOf(`id: "${p.id}"`), src.indexOf(`id: "${p.id}"`) + 2500).split(/\n  \},\n/)[0]));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Commons asks clients to go slowly: back off and retry when it says so.
async function get(url, as = "json") {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(url, { headers: UA });
    if (r.ok) return as === "json" ? r.json() : Buffer.from(await r.arrayBuffer());
    await sleep(4000 * (i + 1));
  }
  throw new Error(`gave up: ${url}`);
}
const q = (params) => get(`${API}?${new URLSearchParams({ format: "json", origin: "*", ...params })}`);
let report = [];
try {
  report = JSON.parse(readFileSync(join(OUT, "candidates.json"), "utf8"));
} catch {}
const done = new Set(report.map((r) => r.id));
for (const p of places) {
  if (done.has(p.id)) continue;
  const titles = new Set();
  const plain = p.name.replace(/[·&]/g, " ").replace(/\s+/g, " ");
  const s = await q({ action: "query", list: "search", srsearch: `"${plain}" San Diego filetype:bitmap`, srnamespace: "6", srlimit: "8" });
  for (const r of s.query?.search ?? []) titles.add(r.title);
  const s2 = await q({ action: "query", list: "search", srsearch: `${plain} San Diego filetype:bitmap`, srnamespace: "6", srlimit: "6" });
  for (const r of s2.query?.search ?? []) titles.add(r.title);
  const g = await q({ action: "query", list: "geosearch", gscoord: `${p.lat}|${p.lng}`, gsradius: "150", gsnamespace: "6", gslimit: "12" });
  for (const r of g.query?.geosearch ?? []) titles.add(r.title);
  const list = [...titles].slice(0, 24);
  const cands = [];
  for (let i = 0; i < list.length; i += 12) {
    const info = await q({ action: "query", titles: list.slice(i, i + 12).join("|"), prop: "imageinfo|coordinates", iiprop: "url|extmetadata|size|mime", iiurlwidth: "480" });
    for (const pg of Object.values(info.query?.pages ?? {})) {
      const ii = pg.imageinfo?.[0];
      if (!ii || !/jpeg|png/.test(ii.mime)) continue;
      const md = ii.extmetadata ?? {};
      const lic = md.LicenseShortName?.value ?? "";
      if (!/^(CC0|CC BY|CC BY-SA|Public domain|PD)/i.test(lic)) continue;
      const c = pg.coordinates?.[0];
      const dist = c ? Math.round(Math.hypot((c.lat - p.lat) * 110540, (c.lon - p.lng) * 111320 * Math.cos((p.lat * Math.PI) / 180))) : null;
      cands.push({ title: pg.title, page: ii.descriptionurl, thumb: ii.thumburl, original: ii.url, width: ii.width, height: ii.height, license: lic, licenseUrl: md.LicenseUrl?.value, author: (md.Artist?.value ?? "").replace(/<[^>]+>/g, "").trim(), dist });
    }
    await sleep(300);
  }
  let n = 0;
  for (const c of cands) {
    const f = `${p.id}--${n++}.jpg`;
    try {
      const b = await get(c.thumb, "buffer");
      writeFileSync(join(OUT, f), b);
      c.preview = f;
    } catch {}
    await sleep(1200);
  }
  report.push({ ...p, candidates: cands });
  writeFileSync(join(OUT, "candidates.json"), JSON.stringify(report, null, 1));
  console.log(`${p.id}: ${cands.length} licensed candidates`);
  await sleep(400);
}
writeFileSync(join(OUT, "candidates.json"), JSON.stringify(report, null, 1));
