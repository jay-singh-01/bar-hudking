/**
 * Writes dist/og.json after `vite build`: the title, description and photo
 * shown when a place or collection link is shared (WhatsApp, Telegram,
 * iMessage...). server/og.ts reads it to fill the page's preview tags for
 * link-preview bots. Not precached by the service worker; people never load it.
 *
 * Usage: runs as part of `npm run build`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Place, PlacesFile } from "../src/lib/types";
import { COLLECTIONS, TYPE_META, formatPriceForTwo, isComplete, qualityScore } from "../src/lib/discover";
import type { OgData, OgEntry } from "../server/og";

const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const count = (n: number) => (n < 1000 ? String(n) : compact.format(n));

/** "Brewery in Indiranagar · ★ 4.6 (23K) · ₹1,600–2,400 for two. Rustic microbrewery..." */
export function placeSummary(p: Place): string {
  const kind = `${TYPE_META[p.type].label} in ${p.area ?? "Bangalore"}`;
  const rating = p.rating !== undefined ? `★ ${p.rating.toFixed(1)}${p.ratingCount ? ` (${count(p.ratingCount)})` : ""}` : null;
  const facts = [kind, rating, formatPriceForTwo(p), p.status ? "Temporarily closed" : null].filter(Boolean).join(" · ");
  const blurb = p.description?.trim();
  const text = blurb ? `${facts}. ${blurb}` : facts;
  return text.length > 200 ? `${text.slice(0, 197).trimEnd()}…` : text;
}

function main() {
  const file = JSON.parse(readFileSync("public/data/places.json", "utf8")) as PlacesFile;
  const out: OgData = { p: {}, c: {}, a: file.aliases ?? {} };
  for (const p of file.places) {
    const entry: OgEntry = [p.name, placeSummary(p)];
    if (p.photo) entry.push(p.photo);
    out.p[p.id] = entry;
  }
  for (const c of COLLECTIONS) {
    const picks = file.places.filter(c.test).sort((a, b) => qualityScore(b) - qualityScore(a));
    const names = picks.slice(0, 3).map((p) => p.name).join(", ");
    const desc = `${c.blurb}. ${picks.length} places in Bangalore${names ? `, led by ${names}` : ""}.`;
    const entry: OgEntry = [c.title, desc];
    const cover = picks.find((p) => isComplete(p) && p.photo?.startsWith("/photos/g/"))?.photo;
    if (cover) entry.push(cover);
    out.c[c.id] = entry;
  }
  writeFileSync("dist/og.json", JSON.stringify(out));
  console.log(`dist/og.json: ${Object.keys(out.p).length} places, ${Object.keys(out.c).length} collections`);
}

main();
