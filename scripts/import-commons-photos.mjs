#!/usr/bin/env node
/**
 * Step 2 of 2: import Commons files that a person checked show the exact place.
 *   node scripts/import-commons-photos.mjs picks.json
 * picks.json: { "<place-id>": [{ "title": "File:…", "alt": "…" }, …], … }
 * Downloads a 1600 px rendition to public/places/<id>/<n>.jpg (after any existing files) and prints the
 * COMMONS_PHOTOS entries and docs/photo-credits.md rows (author, license and file page from Commons).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const picks = JSON.parse(readFileSync(process.argv[2], "utf8"));
const UA = { "User-Agent": "ai-trip-planning-demo/0.1 (offline photo import)" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, as = "json") {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(url, { headers: UA });
    if (r.ok) return as === "json" ? r.json() : Buffer.from(await r.arrayBuffer());
    await sleep(4000 * (i + 1));
  }
  throw new Error(`gave up: ${url}`);
}
const strip = (s = "") => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const ts = [];
const md = [];
for (const [id, files] of Object.entries(picks)) {
  const dir = join(root, "public/places", id);
  mkdirSync(dir, { recursive: true });
  let n = 1;
  while (existsSync(join(dir, `${n}.jpg`))) n++;
  const entries = [];
  for (const f of files) {
    const q = new URLSearchParams({ action: "query", format: "json", titles: f.title, prop: "imageinfo", iiprop: "url|extmetadata|size", iiurlwidth: "1600" });
    const page = Object.values((await get(`https://commons.wikimedia.org/w/api.php?${q}`)).query.pages)[0];
    const ii = page.imageinfo[0];
    const m = ii.extmetadata;
    const buf = await get(ii.thumburl, "buffer");
    const file = `${n}.jpg`;
    writeFileSync(join(dir, file), buf);
    const author = strip(m.Artist?.value) || "Unknown author";
    const lic = strip(m.LicenseShortName?.value);
    const licUrl = m.LicenseUrl?.value;
    const w = ii.thumbwidth ?? 1600;
    const h = ii.thumbheight ?? Math.round((1600 * ii.height) / ii.width);
    entries.push(`    C("/places/${id}/${file}", ${JSON.stringify(f.alt)}, ${JSON.stringify(author)}, ${JSON.stringify(ii.descriptionurl)}, ${JSON.stringify(lic)}, ${licUrl ? JSON.stringify(licUrl) : "undefined"}, ${w}, ${h}),`);
    md.push(`| ${id} | (search) | [${page.title.slice(5)}](${ii.descriptionurl}) | ${author} | ${lic}${licUrl ? ` (${licUrl})` : ""} |`);
    console.error(`${id}/${file} ← ${page.title} · ${author} · ${lic}`);
    n++;
    await sleep(1500);
  }
  ts.push(`  ${JSON.stringify(id)}: [\n${entries.join("\n")}\n  ],`);
}
writeFileSync(process.argv[2].replace(/\.json$/, ".ts.txt"), ts.join("\n") + "\n");
writeFileSync(process.argv[2].replace(/\.json$/, ".md.txt"), md.join("\n") + "\n");
