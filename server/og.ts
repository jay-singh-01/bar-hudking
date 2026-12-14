// Link previews. WhatsApp, Telegram, iMessage, Slack and search engines read
// a page's <meta property="og:*"> tags without running JavaScript, so a shared
// /place/... link would otherwise show the generic app card. Hosting routes
// only those bots here (vercel.json `has` user-agent); this returns the normal
// index.html with the page's own title, description and photo filled in.
// Self-contained (no imports): Vercel runs it as plain Node ESM.

/** [title, description, image path?] */
export type OgEntry = [string, string, string?];

/** dist/og.json, written by scripts/og-data.ts at build time. */
export interface OgData {
  /** place id -> preview */
  p: Record<string, OgEntry>;
  /** collection id -> preview */
  c: Record<string, OgEntry>;
  /** old place id -> current id (merged duplicates) */
  a: Record<string, string>;
}

export interface Meta {
  title: string;
  description: string;
  /** Absolute URL. */
  image: string;
  url: string;
}

export interface BillSummary {
  title: string;
  total: number;
  people: number;
  placeName: string | null;
}

export interface OgSources {
  og(): Promise<OgData | null>;
  bill(id: string): Promise<BillSummary | null>;
}

export const SITE = "BarHudking";

/** User agents of link-preview and search bots. Kept in step with vercel.json. */
export const PREVIEW_BOTS =
  /WhatsApp|facebookexternalhit|Facebot|Twitterbot|TelegramBot|Slackbot|Discordbot|LinkedInBot|Googlebot|bingbot|Applebot|SkypeUriPreview|Pinterest|redditbot|Embedly|vkShare|Iframely|Snapchat|Mastodon|Bluesky|Google-InspectionTool/;

/** Paths that get their own preview. */
export const PREVIEW_PATH = /^\/(place|collection|bill|add|party)\/([^/]+)\/?$|^\/(shared|vote)\/?$/;

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

function listOfNames(og: OgData | null, ids: string[]): string[] {
  if (!og) return [];
  return ids.map((id) => og.p[og.a[id] ?? id]?.[0]).filter((n): n is string => !!n);
}

function firstPhoto(og: OgData | null, ids: string[]): string | undefined {
  for (const id of ids) {
    const img = og?.p[og.a[id] ?? id]?.[2];
    if (img) return img;
  }
  return undefined;
}

/** Preview for one URL, or null to keep the app's default card. */
export async function resolveMeta(url: URL, src: OgSources): Promise<Meta | null> {
  const m = url.pathname.match(PREVIEW_PATH);
  if (!m) return null;
  const kind = m[1] ?? m[3];
  let id = "";
  try {
    id = decodeURIComponent(m[2] ?? "");
  } catch {
    return null;
  }
  const q = url.searchParams;
  const abs = (path?: string) => new URL(path || "/og.png", url.origin).toString();
  const page = (title: string, description: string, image?: string): Meta => ({
    title: clip(title, 90),
    description: clip(description, 200),
    image: abs(image),
    url: url.toString(),
  });

  switch (kind) {
    case "place": {
      const og = await src.og();
      const e = og?.p[og.a[id] ?? id];
      return e ? page(e[0], e[1], e[2]) : null;
    }
    case "collection": {
      const og = await src.og();
      const e = og?.c[id];
      return e ? page(`${e[0]} · Bangalore`, e[1], e[2]) : null;
    }
    case "bill": {
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return null;
      const b = await src.bill(id);
      if (!b) return null;
      const where = b.placeName ? ` at ${b.placeName}` : "";
      const split = b.people > 1 ? `${inr(b.total)} split between ${b.people}${where}.` : `${inr(b.total)}${where}.`;
      return page(b.title || "Bill", `${split} See who pays what and settle up.`);
    }
    case "shared": {
      const ids = (q.get("p") ?? "").split(",").filter(Boolean).slice(0, 200);
      if (!ids.length) return null;
      const og = await src.og();
      const names = listOfNames(og, ids);
      const from = q.get("f");
      const name = q.get("n") || "Shared list";
      const lead = names.slice(0, 3).join(", ");
      return page(
        `${name} · ${plural(ids.length, "place")}`,
        `${from ? `${from} shared a list. ` : ""}${lead}${names.length > 3 ? ` and ${names.length - 3} more` : ""}.`,
        firstPhoto(og, ids),
      );
    }
    case "vote": {
      const og = await src.og();
      const title = q.get("t") || "Where should we go?";
      const reply = q.get("r");
      if (reply) {
        const [placeName] = listOfNames(og, [reply]);
        return page(title, `${q.get("from") || "A friend"} voted for ${placeName ?? "a place"}. Open to count the vote.`, firstPhoto(og, [reply]));
      }
      const ids = (q.get("p") ?? "").split(",").filter(Boolean).slice(0, 20);
      const names = listOfNames(og, ids);
      const by = q.get("by");
      return page(`Vote: ${title}`, `${by ? `${by} wants your pick. ` : ""}Choose between ${names.join(", ") || "a few places"}.`, firstPhoto(og, ids));
    }
    case "add": {
      const handle = id.replace(/^@/, "");
      if (!/^[a-z0-9_.]{2,30}$/i.test(handle)) return null;
      return page(`Add @${handle} on ${SITE}`, "Make plans together, see where your friends go and split the bill.");
    }
    case "party":
      return page(`You're invited · ${SITE}`, "Open the plan to see where and when, who's coming, and chat with the group.");
  }
  return null;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Swaps the default preview block (between the og:start/og:end comments), <title> and description in index.html. */
export function injectMeta(html: string, meta: Meta): string {
  const t = escapeHtml(meta.title);
  const d = escapeHtml(meta.description);
  const tags = [
    `<meta property="og:site_name" content="${SITE}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:image" content="${escapeHtml(meta.image)}" />`,
    `<meta property="og:url" content="${escapeHtml(meta.url)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<link rel="canonical" href="${escapeHtml(meta.url)}" />`,
  ].join("\n    ");
  return html
    .replace(/<!-- og:start -->[\s\S]*?<!-- og:end -->/, `<!-- og:start -->\n    ${tags}\n    <!-- og:end -->`)
    .replace(/<title>[^<]*<\/title>/, `<title>${t} · ${SITE}</title>`)
    .replace(/<meta name="description" content="[^"]*"/, `<meta name="description" content="${d}"`);
}

// ---------------------------------------------------------------------------
// Live sources: the deployed og.json and the public bill doc (Firestore REST).
// ---------------------------------------------------------------------------

const TTL_MS = 10 * 60 * 1000;
const memo = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
  const value = load().catch((e) => {
    memo.delete(key);
    throw e;
  });
  memo.set(key, { at: Date.now(), value });
  return value;
}

async function getText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "user-agent": "barhudking-og" } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

type FsValue = { stringValue?: string; integerValue?: string; doubleValue?: number };

async function fetchBill(id: string): Promise<BillSummary | null> {
  const project = process.env.VITE_FIREBASE_PROJECT_ID;
  if (!project) return null;
  const key = process.env.VITE_FIREBASE_API_KEY;
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/bills/${encodeURIComponent(id)}${key ? `?key=${key}` : ""}`,
  );
  if (!res.ok) return null;
  const doc = (await res.json()) as { fields?: Record<string, FsValue> };
  const f = doc.fields ?? {};
  const num = (v?: FsValue) => Number(v?.integerValue ?? v?.doubleValue ?? 0) || 0;
  let people = 0;
  let placeName: string | null = null;
  try {
    const inner = JSON.parse(f.json?.stringValue ?? "{}") as { people?: unknown[]; placeName?: string | null };
    people = Array.isArray(inner.people) ? inner.people.length : 0;
    placeName = inner.placeName || null;
  } catch {
    // older or partial doc: title and total are enough
  }
  return { title: f.title?.stringValue ?? "", total: num(f.total), people, placeName };
}

export function liveSources(origin: string): OgSources {
  return {
    og: () => cached("og", async () => JSON.parse(await getText(`${origin}/og.json`)) as OgData).catch(() => null),
    bill: (id) => fetchBill(id).catch(() => null),
  };
}

/**
 * The page at `pageUrl` with its preview filled in. `userAgent` decides:
 * people get index.html untouched (only reachable here on hosts that can't
 * route by user agent).
 */
export async function handleOg(pageUrl: URL, userAgent: string, src: OgSources = liveSources(pageUrl.origin)): Promise<Response> {
  const html = await cached("index", () => getText(`${pageUrl.origin}/index.html`));
  const headers = { "content-type": "text/html; charset=utf-8" };
  if (!PREVIEW_BOTS.test(userAgent)) return new Response(html, { headers: { ...headers, "cache-control": "no-cache" } });
  const meta = await resolveMeta(pageUrl, src).catch(() => null);
  const live = /^\/bill\//.test(pageUrl.pathname);
  return new Response(meta ? injectMeta(html, meta) : html, {
    headers: { ...headers, "cache-control": live ? "public, max-age=60" : "public, max-age=600, s-maxage=3600" },
  });
}
