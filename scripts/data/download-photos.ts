/**
 * Self-hosts place photos. Google's photo links in SearchApi results are
 * signed and expire after a few weeks, so photos are downloaded once, right
 * after a fetch, and served from public/photos/g/<place_id>.webp forever.
 *
 * Free (no SearchApi credits). Skips photos already downloaded. Links that
 * have already expired are reported — refresh those searches with
 * `npm run data:enrich -- --refresh-photos <credits>` and run this again.
 *
 * Usage: npm run data:photos
 */
import "../lib/env";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { CACHE_DIRS, PHOTOS_DIR, type CachedQuery } from "../lib/searchapi";

const WIDTH = 560;
const HEIGHT = 420;
const CONCURRENCY = 6;

/** Newest thumbnail URL per Google place id, across all google_maps caches. */
function latestThumbnails(): Map<string, string> {
  const dir = CACHE_DIRS.google_maps;
  const caches = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) as CachedQuery)
    .sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt));
  const out = new Map<string, string>();
  for (const c of caches) {
    for (const r of c.results) {
      const id = typeof r.place_id === "string" ? r.place_id : null;
      const url = typeof r.thumbnail === "string" ? r.thumbnail : null;
      if (id && url) out.set(id, url); // later (newer) caches win
    }
  }
  return out;
}

function sized(url: string) {
  return /googleusercontent\.com/.test(url) ? url.replace(/=w\d+-h\d+(-[a-z-]+)?$/, `=w${WIDTH * 2}-h${HEIGHT * 2}-k-no`) : url;
}

async function download(id: string, url: string): Promise<"ok" | "expired" | "error"> {
  try {
    const res = await fetch(sized(url));
    if (res.status === 403 || res.status === 404) return "expired";
    if (!res.ok) return "error";
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1500) return "error";
    const webp = await sharp(buf).resize(WIDTH, HEIGHT, { fit: "cover", position: "attention" }).webp({ quality: 70 }).toBuffer();
    writeFileSync(`${PHOTOS_DIR}/${id}.webp`, webp);
    return "ok";
  } catch {
    return "error";
  }
}

async function main() {
  mkdirSync(PHOTOS_DIR, { recursive: true });
  const all = latestThumbnails();
  const todo = [...all].filter(([id]) => !existsSync(`${PHOTOS_DIR}/${id}.webp`));
  console.log(`${all.size} places have a photo link; ${all.size - todo.length} already downloaded; fetching ${todo.length}.`);

  const tally = { ok: 0, expired: 0, error: 0 };
  let next = 0;
  async function worker() {
    while (next < todo.length) {
      const [id, url] = todo[next++];
      tally[await download(id, url)]++;
      const done = tally.ok + tally.expired + tally.error;
      if (done % 50 === 0) process.stdout.write(`  ${done}/${todo.length}\n`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  console.log(`Downloaded ${tally.ok}, expired ${tally.expired}, failed ${tally.error}.`);
  if (tally.expired) {
    console.log(`Expired links need fresh search results: npm run data:enrich -- --refresh-photos <credits>, then run this again.`);
  }
  console.log("Now run: npm run data:build");
}

main();
