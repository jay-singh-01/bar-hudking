/**
 * Fetches Bangalore's food & drink places from Overture Maps (open data from
 * Meta, Microsoft, Foursquare and others). Free, no key, fine to store.
 * Its main value here is websites, phones and social links that OSM and our
 * cached Google results don't have: data:crawl reads those websites.
 *
 * The world file is ~800 MB per part; only the row groups covering Bangalore
 * (~40 MB) are downloaded.
 *
 * Usage: npm run data:overture
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parquetMetadataAsync, parquetReadObjects, type AsyncBuffer, type RowGroup } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { BANGALORE_BBOX } from "../../src/lib/areas";
import { fetchRetry, mapLimit } from "../lib/http";
import { OVERTURE_FILE, type OverturePlace } from "../lib/overture";

const STAC = "https://stac.overturemaps.org";
const [SOUTH, WEST, NORTH, EAST] = BANGALORE_BBOX;
const COLUMNS = ["id", "confidence", "websites", "socials", "phones", "brand", "addresses", "names", "sources", "operating_status", "basic_category", "taxonomy", "bbox"];

type Json = Record<string, unknown>;
const getJson = async (url: string) => (await (await fetchRetry(url)).json()) as Json;
type Link = { rel: string; href: string };

async function latestRelease(): Promise<string> {
  const catalog = await getJson(`${STAC}/catalog.json`);
  const releases = (catalog.links as Link[]).map((l) => l.href.match(/\/?(\d{4}-\d{2}-\d{2}\.\d+)\//)?.[1]).filter((r): r is string => !!r);
  if (!releases.length) throw new Error("No Overture releases in the catalog");
  return releases.sort().at(-1)!;
}

/** HTTPS links (Azure mirror first) of the parts whose bounding box touches Bangalore. */
async function partUrls(release: string): Promise<string[]> {
  const base = `${STAC}/${release}/places/place/collection.json`;
  const links = ((await getJson(base)).links as Link[]).filter((l) => l.rel === "item");
  const items = await mapLimit(links, 4, (l) => getJson(new URL(l.href, base).href));
  return items
    .filter((d) => {
      const [w, s, e, n] = d.bbox as number[];
      return w <= EAST && e >= WEST && s <= NORTH && n >= SOUTH;
    })
    .map((d) => {
      const hrefs = [...JSON.stringify(d.assets).matchAll(/https:\/\/[^"]+\.parquet/g)].map((m) => m[0]);
      const url = hrefs.find((h) => h.includes("blob.core.windows.net")) ?? hrefs[0];
      if (!url) throw new Error(`No HTTPS link for part ${String(d.id)}`);
      return url;
    });
}

async function remoteFile(url: string): Promise<AsyncBuffer> {
  const head = await fetchRetry(url, { method: "HEAD" });
  const byteLength = Number(head.headers.get("content-length"));
  if (!head.ok || !byteLength) throw new Error(`HEAD ${url}: ${head.status}`);
  return {
    byteLength,
    async slice(start, end = byteLength) {
      const res = await fetchRetry(url, { headers: { range: `bytes=${start}-${end - 1}` } }, { timeoutMs: 60_000 });
      if (res.status !== 206) throw new Error(`Range request returned ${res.status}`);
      return res.arrayBuffer();
    },
  };
}

function touchesBangalore(g: RowGroup): boolean {
  const range = (path: string) => {
    const s = g.columns.find((c) => c.meta_data?.path_in_schema.join(".") === path)?.meta_data?.statistics;
    return [Number(s?.min_value ?? -Infinity), Number(s?.max_value ?? Infinity)];
  };
  const [x0, x1] = range("bbox.xmin");
  const [y0, y1] = range("bbox.ymin");
  return x0 <= EAST && x1 >= WEST && y0 <= NORTH && y1 >= SOUTH;
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);

function toPlace(r: Json): OverturePlace | null {
  const box = r.bbox as { xmin: number; ymin: number } | null;
  const name = (r.names as Json | null)?.primary;
  if (!box || typeof name !== "string" || !name.trim()) return null;
  if (box.ymin < SOUTH || box.ymin > NORTH || box.xmin < WEST || box.xmin > EAST) return null;
  const taxonomy = r.taxonomy as { primary?: string; hierarchy?: string[] } | null;
  return {
    id: String(r.id),
    name: name.trim(),
    lat: +box.ymin.toFixed(6),
    lng: +box.xmin.toFixed(6),
    category: taxonomy?.primary ?? String(r.basic_category ?? ""),
    path: strings(taxonomy?.hierarchy),
    confidence: Number(r.confidence ?? 0),
    status: typeof r.operating_status === "string" ? r.operating_status : undefined,
    websites: strings(r.websites),
    socials: strings(r.socials),
    phones: strings(r.phones),
    address: ((r.addresses as Json[] | null)?.[0]?.freeform as string | undefined) ?? undefined,
    sources: [...new Set(((r.sources as Json[] | null) ?? []).map((s) => String(s.dataset)))],
  };
}

async function main() {
  const release = await latestRelease();
  if (existsSync(OVERTURE_FILE) && (JSON.parse(readFileSync(OVERTURE_FILE, "utf8")) as { release: string }).release === release) {
    console.log(`Already have the latest Overture release (${release}).`);
    return;
  }
  console.log(`Overture release ${release}`);
  const all: OverturePlace[] = [];
  for (const url of await partUrls(release)) {
    const file = await remoteFile(url);
    const metadata = await parquetMetadataAsync(file);
    let start = 0;
    const groups: [number, number][] = [];
    for (const g of metadata.row_groups) {
      const end = start + Number(g.num_rows);
      if (touchesBangalore(g)) groups.push([start, end]);
      start = end;
    }
    console.log(`  ${groups.length} of ${metadata.row_groups.length} row groups cover Bangalore`);
    const rows = await mapLimit(groups, 3, ([rowStart, rowEnd]) => parquetReadObjects({ file, metadata, compressors, columns: COLUMNS, rowStart, rowEnd }));
    for (const r of rows.flat()) {
      const p = toPlace(r);
      if (p) all.push(p);
    }
  }
  const food = all.filter((p) => p.path.includes("food_and_drink"));
  mkdirSync("data/raw", { recursive: true });
  writeFileSync(OVERTURE_FILE, JSON.stringify({ release, places: food }));
  console.log(`${all.length} places in Bangalore, ${food.length} food & drink; ${food.filter((p) => p.websites.length).length} with a website, ${food.filter((p) => p.socials.length).length} with a social link.`);
  if (!food.length) {
    const roots = new Map<string, number>();
    for (const p of all) roots.set(p.path[0] ?? "?", (roots.get(p.path[0] ?? "?") ?? 0) + 1);
    throw new Error(`No food & drink places; top-level categories: ${JSON.stringify([...roots])}`);
  }
}

await main();
