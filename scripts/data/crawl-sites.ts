/**
 * Reads venues' own websites for a photo, description, hours, cuisine and
 * prices. Free. Zomato, Swiggy, Google and social networks are never crawled.
 *
 * Polite by design: obeys robots.txt, identifies itself, asks one site for one
 * page at a time with a pause in between, and caches every answer in
 * data/raw/sites.json (commit it), so a site is only visited again after
 * --refresh-days. Stop it any time; the next run carries on.
 *
 * Usage: npm run data:crawl -- [--limit 100] [--minutes 20] [--refresh-days 90] [--retry-errors]
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import type { PlacesFile } from "../../src/lib/types";
import { USER_AGENT } from "../lib/env";
import { fetchRetry, mapLimit } from "../lib/http";
import { loadOverture, OvertureIndex } from "../lib/overture";
import { ownSite, parseSite, robotsAllows, SITE_CACHE, SITE_PHOTOS_DIR, type SiteData } from "../lib/site";

const CONCURRENCY = 12; // different sites at once; never two requests to the same one
const PAUSE_MS = 1000;
const GIVE_UP = 3; // failures in a row before leaving a site alone for this run
const MAX_HTML = 3_000_000;
const MAX_IMAGE = 12_000_000;
const HEADERS = { "user-agent": `${USER_AGENT.replace("(", "(+https://bar-hudking.vercel.app/privacy; ")}`, "accept-language": "en-IN,en;q=0.9" };

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const LIMIT = arg("limit", Infinity);
const DEADLINE = Date.now() + arg("minutes", 60) * 60_000;
const RETRY_ERRORS = process.argv.includes("--retry-errors");
const STALE = Date.now() - arg("refresh-days", 90) * 86_400_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Downloads at most `max` bytes, only from public addresses (redirects included). */
async function download(url: string, max: number, accept: RegExp): Promise<{ url: string; body: Buffer }> {
  let at = url;
  for (let hop = 0; hop < 6; hop++) {
    const res = await fetchRetry(at, { headers: HEADERS, redirect: "manual" }, { tries: 2, timeoutMs: 12_000 });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (next) {
      await res.body?.cancel();
      const to = ownSite(new URL(next, at).href);
      if (!to) throw new Error("redirects to a platform or private address");
      at = to;
      continue;
    }
    if (!res.ok || !accept.test(res.headers.get("content-type") ?? "")) {
      await res.body?.cancel();
      throw new Error(res.ok ? `unexpected ${res.headers.get("content-type")}` : `HTTP ${res.status}`);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
      chunks.push(c);
      size += c.length;
      if (size > max) break;
    }
    if (size > max && !accept.test("text/html")) throw new Error("too big");
    return { url: at, body: Buffer.concat(chunks) };
  }
  throw new Error("too many redirects");
}

const robotsCache = new Map<string, Promise<string>>();
async function allowed(url: string): Promise<boolean> {
  const u = new URL(url);
  let robots = robotsCache.get(u.origin);
  if (!robots) {
    robots = download(`${u.origin}/robots.txt`, 500_000, /./).then(
      (r) => r.body.toString("utf8"),
      // RFC 9309: a 4xx (except "too many requests") means there are no rules; a failing
      // or unreachable server means stay away, which surfaces as this site's error.
      (e: Error) => {
        if (/HTTP 4(?!29)|redirects/.test(e.message)) return "";
        throw e;
      },
    );
    robotsCache.set(u.origin, robots);
  }
  return robotsAllows(await robots, u.pathname + u.search);
}

/** Saves the image as a card photo if it is one: big enough, photo-shaped, and not a logo on a flat background. */
async function savePhoto(url: string): Promise<string | null> {
  if (!(await allowed(url))) return null;
  const { body } = await download(url, MAX_IMAGE, /^image\/|octet-stream/);
  const img = sharp(body, { limitInputPixels: 80_000_000 });
  const { width = 0, height = 0, hasAlpha } = await img.metadata();
  if (width < 560 || height < 320 || width / height > 2.7 || width / height < 0.6) return null;
  if (hasAlpha && !(await img.stats()).isOpaque) return null;
  const { data } = await sharp(body).resize(48, 48, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const colours = new Map<number, number>();
  for (let i = 0; i < data.length; i += 3) {
    const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    colours.set(k, (colours.get(k) ?? 0) + 1);
  }
  const flat = Math.max(...colours.values()) / (48 * 48);
  if (flat > 0.3 || colours.size < 90) return null;
  const webp = await sharp(body).rotate().resize(560, 420, { fit: "cover", position: "attention" }).webp({ quality: 70 }).toBuffer();
  const file = `${createHash("sha256").update(webp).digest("hex").slice(0, 16)}.webp`;
  writeFileSync(`${SITE_PHOTOS_DIR}/${file}`, webp);
  return file;
}

async function crawl(url: string): Promise<SiteData> {
  const base = { url, fetchedAt: new Date().toISOString() };
  try {
    if (!(await allowed(url))) return { ...base, status: "robots" };
    const page = await download(url, MAX_HTML, /text\/html|xhtml/);
    const site = parseSite(page.body.toString("utf8"), page.url);
    let photo: string | undefined;
    for (const image of site.images ?? []) {
      photo = (await savePhoto(image).catch(() => null)) ?? undefined;
      if (photo) break;
    }
    return { ...base, status: "ok", ...site, photo };
  } catch (e) {
    const err = e as Error & { cause?: { code?: unknown } };
    return { ...base, status: "error", error: String(err.cause?.code ?? (err.message || err.name)).slice(0, 120) };
  }
}

/** Every website worth reading: our places', then Overture's for them, then those of confident places we don't have yet. */
function targets(): string[] {
  const { places } = JSON.parse(readFileSync("public/data/places.json", "utf8")) as PlacesFile;
  const overture = loadOverture();
  const index = new OvertureIndex(overture);
  const urls = new Set<string>();
  const add = (raw: string | undefined) => {
    const u = ownSite(raw);
    if (u) urls.add(u);
  };
  for (const p of [...places].sort((a, b) => Number(!!a.photo) - Number(!!b.photo))) {
    add(p.website);
    for (const o of index.matches(p).slice(0, 3)) add(o.websites[0]);
  }
  const ours = urls.size;
  for (const o of overture) if (o.confidence >= 0.8 && o.status !== "permanently_closed") add(o.websites[0]);
  console.log(`${urls.size} websites: ${ours} for places we have, ${urls.size - ours} for places we could add.`);
  return [...urls];
}

async function main() {
  mkdirSync(SITE_PHOTOS_DIR, { recursive: true });
  const cache: Record<string, SiteData> = existsSync(SITE_CACHE) ? (JSON.parse(readFileSync(SITE_CACHE, "utf8")) as Record<string, SiteData>) : {};
  const save = () => {
    const sorted = Object.fromEntries(Object.entries(cache).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(`${SITE_CACHE}.tmp`, JSON.stringify(sorted, null, 1));
    renameSync(`${SITE_CACHE}.tmp`, SITE_CACHE);
  };

  const todo = targets().filter((u) => !cache[u] || Date.parse(cache[u].fetchedAt) < STALE || (RETRY_ERRORS && cache[u].status === "error")).slice(0, LIMIT);
  const byHost = new Map<string, string[]>();
  for (const u of todo) {
    const host = new URL(u).hostname.replace(/^www\./, "");
    byHost.set(host, [...(byHost.get(host) ?? []), u]);
  }
  console.log(`Reading ${todo.length} pages on ${byHost.size} sites.`);

  let done = 0;
  const tally = { ok: 0, robots: 0, error: 0 };
  let photos = 0;
  // Sites with many pages first, so one long queue doesn't run alone at the end.
  await mapLimit([...byHost.values()].sort((a, b) => b.length - a.length), CONCURRENCY, async (urls) => {
    let failures = 0;
    for (const [i, url] of urls.entries()) {
      if (Date.now() > DEADLINE || failures >= GIVE_UP) return;
      if (i) await sleep(PAUSE_MS);
      const fresh = await crawl(url);
      // A site that is down today keeps what we read last time.
      cache[url] = fresh.status === "error" && cache[url]?.status === "ok" ? { ...cache[url], fetchedAt: fresh.fetchedAt } : fresh;
      failures = fresh.status === "error" ? failures + 1 : 0;
      tally[fresh.status]++;
      if (fresh.photo) photos++;
      if (++done % 25 === 0) {
        save();
        console.log(`  ${done}/${todo.length}: ${tally.ok} read, ${photos} photos, ${tally.robots} not allowed, ${tally.error} unreachable`);
      }
    }
  });
  save();
  console.log(`Done ${done}/${todo.length}: ${tally.ok} read, ${photos} photos, ${tally.robots} not allowed by robots.txt, ${tally.error} unreachable.`);
}

await main();
process.exit(0); // don't wait for idle keep-alive sockets
