// Reads what a venue publishes about itself on its own website: the structured
// data (JSON-LD, Open Graph) that sites provide for search engines and link
// previews. Pure functions, no network; unit-tested in src/lib/site.test.ts.
import type { WeeklyHours } from "../../src/lib/types";
import { parseOsmHours } from "../../src/lib/hours";
import { nameSimilarity, nameTokens, normalizeCuisine } from "./normalize";
import { priceForTwoFromText, priceLevelFromSymbols } from "./price";

/** What data:crawl caches for one page. */
export interface SiteData {
  url: string;
  fetchedAt: string;
  status: "ok" | "robots" | "error";
  error?: string;
  /** Names the page gives itself (title, og:site_name, JSON-LD), used to check it's the right venue. */
  names?: string[];
  description?: string;
  /** Candidate photo URLs, best first. */
  images?: string[];
  /** Self-hosted photo file (in SITE_PHOTOS_DIR), when a candidate passed the photo checks. */
  photo?: string;
  hours?: WeeklyHours;
  phone?: string;
  cuisine?: string[];
  priceForTwo?: [number, number];
  priceLevel?: number;
}

export const SITE_CACHE = "data/raw/sites.json";
export const SITE_PHOTOS_DIR = "public/photos/w";

/**
 * Listing platforms, social networks and link shorteners. Either their terms
 * forbid crawling (Zomato, Swiggy, Instagram...) or the page isn't the venue's own.
 */
const NOT_OWN_SITE =
  /(^|\.)(zomato|swiggy|dineout|eazydiner|magicpin|timescity|justdial|tripadvisor|burrp|whatshot|lbb|zoma|ubereats|dunzo|indiamart|sulekha|yelp|foursquare|booking|makemytrip|goibibo|oyorooms|airbnb|agoda|instagram|facebook|fb|twitter|x|youtube|pinterest|linkedin|whatsapp|wa|threads|google|goo|g|share|linktr|linkin|bit|tinyurl|onelink|page|business|wixsite-preview|reservego)\.(com|in|co|me|ee|ly|bio|link|gl|page|net|site|google|be|gle)(\.\w+)?$/i;

/** Hosts under these are the venue's own page, although the rule above would catch the parent domain. */
const OWN_SUBDOMAIN = /\.(business\.site)$/i;

/** A crawlable http(s) address on a public host that belongs to the venue, else null. */
export function ownSite(raw: string | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  // Names only: an IP address or a dotless host could point inside a private network.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host) || /\.(local|internal|lan|home|test|invalid|localhost)$/.test(host)) return null;
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.port) return null;
  if (NOT_OWN_SITE.test(host) && !OWN_SUBDOMAIN.test(host)) return null;
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|y_source)/i.test(k)) u.searchParams.delete(k);
  u.hash = "";
  return u.href;
}

// ---------------------------------------------------------------------------
// robots.txt
// ---------------------------------------------------------------------------

/** May a crawler calling itself `agent` fetch `path`? Longest matching rule wins, Allow on a tie (RFC 9309). */
export function robotsAllows(robots: string, path: string, agent = "barhudking"): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let open = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = line.replace(/#.*/, "").match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(m[2].toLowerCase());
      open = true;
    } else if (key === "allow" || key === "disallow") {
      open = false;
      if (m[2] && groups.length) groups.at(-1)!.rules.push({ allow: key === "allow", path: m[2] });
    }
  }
  const named = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const rules = (named.length ? named : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  let best = { allow: true, length: -1 };
  for (const r of rules) {
    const re = new RegExp("^" + r.path.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\$(?!$)/g, "\\$"));
    if (re.test(path) && (r.path.length > best.length || (r.path.length === best.length && r.allow))) best = { allow: r.allow, length: r.path.length };
  }
  return best.allow;
}

// ---------------------------------------------------------------------------
// Page parsing
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", eacute: "é" };

function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => codePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (all, n: string) => ENTITIES[n.toLowerCase()] ?? all);
}
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
const text = (s: string) => decode(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) out[m[1].toLowerCase()] ??= decode(m[2] ?? m[3] ?? m[4] ?? "").trim();
  return out;
}

type Node = Record<string, unknown>;

/** Every JSON-LD object on the page, nested ones (@graph, department, publisher…) included. */
function jsonLd(html: string): Node[] {
  const out: Node[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    out.push(v as Node);
    Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1].replace(/^\s*<!--|-->\s*$/g, "").replace(/\p{Cc}+/gu, " ")), 0);
    } catch {
      // Broken JSON-LD is common; the Open Graph tags still help.
    }
  }
  return out;
}

const VENUE = /restaurant|bar|pub|brewery|cafe|coffee|foodestablishment|nightclub|localbusiness|bakery|winery/i;
const isVenue = (n: Node) => [n["@type"]].flat().some((t) => typeof t === "string" && VENUE.test(t));
const first = (v: unknown): unknown => (Array.isArray(v) ? v[0] : v);
const asText = (v: unknown) => (typeof v === "string" && v.trim() ? text(v) : undefined);

function imageUrls(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(imageUrls);
  const o = v as Node | null;
  return o && typeof o === "object" ? imageUrls(o.url ?? o.contentUrl) : [];
}

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

/** schema.org opening hours: "Mo-Su 11:00-23:00" strings or OpeningHoursSpecification objects. Whole weeks only. */
export function schemaHours(node: Record<string, unknown>): WeeklyHours | undefined {
  const plain = [node.openingHours].flat().filter((x): x is string => typeof x === "string");
  if (plain.length) return parseOsmHours(plain.join("; ")) ?? undefined;
  const specs = [node.openingHoursSpecification].flat().filter((x): x is Node => !!x && typeof x === "object" && !("validFrom" in x));
  const mins = (v: unknown) => {
    const m = typeof v === "string" ? v.match(/^T?(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?/i) : null;
    if (!m) return null;
    const h = m[3] ? (Number(m[1]) % 12) + (/pm/i.test(m[3]) ? 12 : 0) : Number(m[1]);
    return h <= 24 && Number(m[2]) < 60 ? h * 60 + Number(m[2]) : null;
  };
  const week: WeeklyHours = Array.from({ length: 7 }, () => []);
  let days = 0;
  for (const s of specs) {
    const open = mins(s.opens);
    let close = mins(s.closes);
    if (open === null || close === null || open === close) continue;
    if (close < open) close += 1440;
    for (const d of [s.dayOfWeek].flat()) {
      const i = DAYS.findIndex((n) => typeof d === "string" && d.toLowerCase().endsWith(n));
      if (i < 0) continue;
      if (!week[i].length) days++;
      week[i].push([open, close]);
    }
  }
  // Fewer than 5 days is more likely half-filled markup than a venue closed most of the week.
  return days >= 5 ? week : undefined;
}

const JUNK_TEXT = /just another wordpress|lorem ipsum|domain (is )?(for sale|parked)|coming soon|under construction|default description|wix\.com|squarespace|godaddy|enable javascript|page not found|\b404\b|hello world|casino|betting|slot gacor|viagra|buy .* followers/i;

/** One or two sentences fit for the place page, or undefined when it's junk, too short or SEO filler. */
export function cleanDescription(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let d = text(raw).replace(/https?:\/\/\S+/g, "").replace(/\s*(call|contact|whatsapp)( us)?( (now|at|on))?\s*:?\s*\+?[\d\s-]{8,}\.?/gi, "").trim();
  // Some themes repeat the same line over and over; and calls to action aren't a description.
  const again = d.indexOf(d.slice(0, 30), 30);
  if (again > 0) d = d.slice(0, again).trim();
  d = d.replace(/(?<=[.!?])\s+(?:order|book|visit|call|shop|reserve|explore|contact|download|click)\b[^.!?]*[.!?]*$/i, "");
  if (d.length > 240) {
    const cut = d.slice(0, 240);
    const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    d = stop > 60 ? cut.slice(0, stop + 1) : cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:\s–-]+$/, "") + "…";
  }
  if (d.length < 40 || JUNK_TEXT.test(d)) return undefined;
  // Website-builder credits, hashtags and store-locator blurbs.
  if (/^(shop|buy|own your|join|trying to find|looking for a)\b|_{3}|franchise|free shipping|powered by|#[a-z]{3}|near you\b|store (locator|address)/i.test(d)) return undefined;
  const letters = d.replace(/[^a-z]/gi, "").length;
  if (letters / d.length < 0.65) return undefined;
  // "best cafe, cafe near me, cafe bangalore, ...": a keyword list, not a sentence.
  if ((d.match(/[,|]/g)?.length ?? 0) > d.split(/\s+/).length / 3 || /near me\b/i.test(d)) return undefined;
  return d;
}

const NOT_A_PHOTO = /logo|icon|favicon|sprite|avatar|placeholder|badge|payment|whatsapp|banner-?ad|qr-?code|fssai|\.svg(\?|$)|\.gif(\?|$)|^data:/i;

export function parseSite(html: string, pageUrl: string): Omit<SiteData, "url" | "fetchedAt" | "status"> {
  const meta: Record<string, string> = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property ?? a.name)?.toLowerCase();
    if (key && a.content) meta[key] ??= a.content;
  }
  const nodes = jsonLd(html);
  const venues = nodes.filter(isVenue);
  const pick = <T>(f: (n: Node) => T | undefined): T | undefined => {
    for (const n of venues) {
      const v = f(n);
      if (v !== undefined) return v;
    }
    return undefined;
  };

  const names = [
    ...venues.map((n) => asText(n.name)),
    meta["og:site_name"],
    meta["og:title"],
    text(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ""),
    text(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? ""),
  ].filter((n): n is string => !!n);

  const inPage = [...html.matchAll(/<img\b[^>]*>/gi)]
    .map((m) => attrs(m[0]))
    .filter((a) => !NOT_A_PHOTO.test(`${a.alt ?? ""} ${a.class ?? ""}`) && !(Number(a.width) < 400))
    .map((a) => a["data-src"] ?? a["data-lazy-src"] ?? a.src ?? "");
  const images = [...venues.flatMap((n) => imageUrls(n.image)), meta["og:image:secure_url"], meta["og:image"], meta["twitter:image"], ...inPage.slice(0, 8)]
    .filter((u): u is string => !!u && !NOT_A_PHOTO.test(u))
    .flatMap((u) => {
      try {
        return ownSite(new URL(u, pageUrl).href) ? [new URL(u, pageUrl).href] : [];
      } catch {
        return [];
      }
    });

  const rawPrice = pick((n) => asText(n.priceRange));
  return {
    names: [...new Set(names)].map((n) => n.slice(0, 160)).slice(0, 8),
    description: cleanDescription(pick((n) => asText(n.description))) ?? cleanDescription(meta["og:description"]) ?? cleanDescription(meta.description),
    images: [...new Set(images)].slice(0, 5),
    hours: pick(schemaHours),
    phone: pick((n) => asText(first(n.telephone))),
    cuisine: normalizeCuisine(pick((n) => [n.servesCuisine].flat().filter((c) => typeof c === "string").join(";") || undefined)?.slice(0, 120))?.filter((c) => c.length <= 24).slice(0, 5),
    // Only an explicit "for two" is a price for two; a bare "₹200-₹400" doesn't say for whom.
    priceForTwo: priceForTwoFromText(rawPrice) ?? priceForTwoFromText(text(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")).match(/.{0,60}for two.{0,60}/i)?.[0]) ?? undefined,
    priceLevel: priceLevelFromSymbols(rawPrice) ?? undefined,
  };
}

/** A hotel's own site: its photos and blurb are about rooms, not the restaurant inside. ("Hotel Empire" is a restaurant.) */
export function isHotelSite(site: Pick<SiteData, "url" | "names" | "description">): boolean {
  const about = [...(site.names ?? []), site.description ?? ""].join(" | ");
  return /\b(rooms|suites|resorts?|residences|accommodation|homestay|star hotels?|(luxury|boutique|business) hotels?|hotels? (in|near|&|and resorts?))\b/i.test(about) || /hotels|resort|marriott|hilton|hyatt|sheraton|radisson|novotel|ibis|oberoi|theleela|itcportal/i.test(new URL(site.url).hostname);
}

/**
 * Is this page really about the venue? Open data sometimes attaches the wrong
 * website ("Hotel Sagar" -> a hotel 350 km away), so the name has to appear in
 * the address or in what the page calls itself.
 */
/** Expired domains get bought by gambling sites. Such a page is never used, and the app must not link to it. */
export function isHijacked(site: Pick<SiteData, "names" | "description">): boolean {
  return /casino|togel|gacor|sbobet|slot\s?88|\bsitus\s?(\d|slot|judi|resmi|toto)|taruhan|nhà cái|\d\dwin\b|online betting|jackpot/i.test([...(site.names ?? []), site.description ?? ""].join(" "));
}

export function siteMatches(venue: string, site: Pick<SiteData, "url" | "names">): boolean {
  const tokens = nameTokens(venue);
  if (!tokens.length) return false;
  const squash = tokens.join("");
  const host = new URL(site.url).hostname.replace(/^www\./, "").replace(/[^a-z0-9]/g, "");
  const names = (site.names ?? []).filter((n) => nameTokens(n).length);
  // The address alone isn't proof: a page calling itself something else may be a new owner's.
  const agrees = !names.length || names.some((n) => tokens.some((t) => n.toLowerCase().replace(/[^a-z0-9]/g, "").includes(t)));
  if (squash.length >= 4 && host.includes(squash) && agrees) return true;
  return names.some((n) => {
    const words = new Set(nameTokens(n));
    return tokens.filter((t) => words.has(t)).length / tokens.length >= 0.67 && (tokens.length > 1 || nameSimilarity(venue, n) === 1);
  });
}
