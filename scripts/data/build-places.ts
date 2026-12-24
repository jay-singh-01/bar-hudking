/**
 * Builds public/data/places.json (the app's entire place catalogue) from:
 *   1. data/raw/osm.json            — OpenStreetMap base layer (npm run data:osm)
 *   2. data/raw/searchapi/*.json    — cached Google Maps enrichment (npm run data:enrich)
 *   3. data/raw/overture.json       — Overture Maps: more venues, phones, websites (npm run data:overture)
 *   4. data/raw/sites.json          — what venues say on their own websites (npm run data:crawl)
 *
 * Free and offline: no API calls. Safe to re-run any time.
 *
 * Usage: npm run data:build
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Place, PlaceType, PlacesFile, PlaceReview } from "../../src/lib/types";
import { parseGoogleWeek, parseOsmHours } from "../../src/lib/hours";
import { haversineKm } from "../../src/lib/geo";
import { BANGALORE_BBOX } from "../../src/lib/areas";
import { nameSimilarity, nameTokens, nearestArea, normalizeCuisine } from "../lib/normalize";
import { priceForTwoFromRange, priceForTwoFromText, priceLevelFromSymbols } from "../lib/price";
import { fixNameCase, formatPhone, isGenericName, normalizeWebsite, refineType, stripNameExtras, tidyName } from "../lib/clean";
import { CACHE_DIRS, LOCAL_IMAGES_DIR, PHOTOS_DIR, type CachedQuery } from "../lib/searchapi";
import { loadOverture, OvertureIndex, type OverturePlace } from "../lib/overture";
import { cleanDescription, isHijacked, isHotelSite, ownSite, SITE_CACHE, SITE_PHOTOS_DIR, siteMatches, type SiteData } from "../lib/site";

type Tags = Record<string, string>;
interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags: Tags;
}
type Raw = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const firstOf = (v: string | undefined) => v?.split(";")[0].trim() || undefined;

function inBangalore(lat: number, lng: number) {
  const [s, w, n, e] = BANGALORE_BBOX;
  return lat >= s && lat <= n && lng >= w && lng <= e;
}

// ---------------------------------------------------------------------------
// OSM
// ---------------------------------------------------------------------------

function osmType(t: Tags): PlaceType {
  const name = t.name.toLowerCase();
  if (t.amenity === "nightclub") return "nightclub";
  if (t.craft === "brewery" || t.microbrewery === "yes" || t.amenity === "biergarten" || /brew/.test(name)) return "brewery";
  if (t.amenity === "pub") return "pub";
  if (t.amenity === "bar") return "bar";
  if (t.amenity === "cafe") return "cafe";
  return "restaurant";
}

function osmFeatures(t: Tags, type: PlaceType): string[] {
  const f = new Set<string>();
  const yes = (k: string) => t[k] === "yes";
  if (yes("outdoor_seating")) f.add("Outdoor seating");
  if (t["diet:vegetarian"] === "only") f.add("Pure veg");
  else if (t["diet:vegetarian"] === "yes") f.add("Veg friendly");
  if (t["diet:vegan"] === "yes" || t["diet:vegan"] === "only") f.add("Vegan options");
  if (t.internet_access && t.internet_access !== "no") f.add("Wi-Fi");
  if (yes("live_music")) f.add("Live music");
  if (yes("air_conditioning")) f.add("AC");
  if (yes("reservation") || t.reservation === "recommended") f.add("Reservations");
  if (yes("delivery")) f.add("Delivery");
  if (yes("wheelchair")) f.add("Wheelchair accessible");
  if (t.sport || /sports/i.test(t.name)) f.add("Sports screening");
  if (/roof|terrace|sky/i.test(t.name)) f.add("Rooftop");
  if (type === "brewery") f.add("Craft beer");
  return [...f];
}

function osmAddress(t: Tags): string | undefined {
  const street = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
  const parts = [t["addr:housename"], street, t["addr:suburb"] ?? t["addr:place"]].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}

function fromOsm(el: OsmElement): Place | null {
  const t = el.tags;
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!t.name || lat === undefined || lng === undefined || !inBangalore(lat, lng)) return null;
  const type = osmType(t);
  const place: Place = {
    id: `osm:${el.type[0]}${el.id}`,
    name: t.name.trim(),
    type,
    lat: +lat.toFixed(6),
    lng: +lng.toFixed(6),
    area: nearestArea(lat, lng),
    address: osmAddress(t),
    cuisine: normalizeCuisine(t.cuisine),
    features: osmFeatures(t, type),
    hours: parseOsmHours(t.opening_hours) ?? undefined,
    phone: firstOf(t.phone ?? t["contact:phone"]),
    website: firstOf(t.website ?? t["contact:website"]),
    description: t.description,
  };
  return place;
}

// ---------------------------------------------------------------------------
// SearchApi (Google Maps)
// ---------------------------------------------------------------------------

const NON_CUISINE = /^(family|fine dining|vegetarian|non vegetarian|vegan|buffet|takeout|delivery|bar & grill|modern|traditional|casual|bistro|eatery|diner|lounge|pub|bar|cafe|restaurant|lunch|dinner|meal takeaway|small plates)$/i;

function googleType(types: string[]): PlaceType {
  const s = types.join(" | ").toLowerCase();
  if (/night ?club|disco/.test(s)) return "nightclub";
  if (/brew/.test(s)) return "brewery";
  if (/\bpub\b|gastropub/.test(s)) return "pub";
  if (/juice|snack bar|coffee|\bcaf[eé]\b|tea house|bakery|dessert|ice cream/.test(s) && !/cocktail|wine bar|\bbar\b(?! &)/.test(types[0]?.toLowerCase() ?? "")) {
    return /restaurant/.test(types[0]?.toLowerCase() ?? "") ? "restaurant" : "cafe";
  }
  if (/\bbar\b|lounge|cocktail|wine|tavern/.test(s)) return "bar";
  return "restaurant";
}

function googleCuisine(types: string[]): string[] {
  const out: string[] = [];
  for (const t of types) {
    const m = t.match(/^(.+?) restaurant$/i);
    if (m && !NON_CUISINE.test(m[1])) out.push(m[1].replace(/\b\w/g, (c) => c.toUpperCase()));
  }
  return out;
}

const FEATURE_KEYWORDS: [RegExp, string][] = [
  [/outdoor seating/i, "Outdoor seating"],
  [/rooftop/i, "Rooftop"],
  [/live music|live performances/i, "Live music"],
  [/cocktails/i, "Cocktails"],
  [/craft beer|brewpub/i, "Craft beer"],
  [/sports/i, "Sports screening"],
  [/wi-?fi/i, "Wi-Fi"],
  [/romantic|date/i, "Date night"],
  [/groups/i, "Good for groups"],
  [/reservations? (accepted|required)|accepts reservations/i, "Reservations"],
  [/vegetarian options|vegetarian restaurant/i, "Veg friendly"],
  [/buffet/i, "Buffet"],
  [/happy hour/i, "Happy hours"],
  [/late-night/i, "Late night"],
  [/dog|pet/i, "Pet friendly"],
  [/fine dining/i, "Fine dining"],
  [/work|laptop/i, "Work friendly"],
  [/wheelchair-accessible (entrance|seating)/i, "Wheelchair accessible"],
  [/lgbtq/i, "LGBTQ+ friendly"],
];

/** Google thumbnails are served at any size via the "=w..-h.." suffix; store a mid size, the app resizes. */
function normalizePhoto(url: string | undefined) {
  if (!url) return undefined;
  return /googleusercontent\.com/.test(url) ? url.replace(/=w\d+-h\d+(-[a-z-]+)?$/, "=w400-h300-k-no") : url;
}

/**
 * Some Google listings pad names for SEO: "Attarinti Vantakaalu | Authentic
 * Andhra Restaurant", "No.10 Fort Cochin - Seafood Restaurant in Marathahalli,
 * Bangalore". Keep the venue's actual name.
 */
export function cleanName(name: string): string {
  let n = name.split(/\s+\|\s+/)[0];
  n = n.replace(/\s*[-–,]?\s+(?:in|at)\s+[^,]+,?\s*(?:bangalore|bengaluru)\s*$/i, "");
  n = n.replace(/\s*[-–,]\s*(?:bangalore|bengaluru)\s*$/i, "");
  n = n.replace(/\s*\(?\b(pvt\.?\s*ltd\.?|private limited|llp)\)?\.?\s*$/i, "");
  return n.trim() || name;
}

/**
 * OSM sometimes holds a clipped name ("Maison du") or odd spacing ("ToyBoy",
 * "Sana Di Ge"); prefer Google's, which matches the signage, in those cases.
 */
function betterName(base: string, google: string): string {
  const b = base.trim().toLowerCase();
  const g = google.trim().toLowerCase();
  if (g.length > b.length && g.startsWith(b) && google.length <= 48) return google;
  const squash = (n: string) => nameTokens(n).join("");
  return squash(base) === squash(google) && squash(base) ? google : base;
}

/** Collects every string inside `extensions` / `service_options` etc. — the shape varies by listing. */
function collectStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => collectStrings(x, out));
  else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => {
    if (x === true) out.push(k.replace(/_/g, " "));
    else collectStrings(x, out);
  });
  return out;
}

function googleReview(r: Raw): PlaceReview | undefined {
  const text = str(r.review_text) ?? str(r.user_review) ?? str(r.snippet);
  if (text) return { text: text.replace(/^"|"$/g, "") };
  const reviews = r.reviews_results ?? r.top_reviews;
  if (Array.isArray(reviews) && reviews[0]) {
    const first = reviews[0] as Raw;
    const t = str(first.text) ?? str(first.snippet);
    if (t) return { text: t, author: str((first.user as Raw)?.name) ?? str(first.author), rating: num(first.rating) };
  }
  return undefined;
}

function fromSearchApi(r: Raw): Place | null {
  const gid = str(r.place_id) ?? str(r.data_id);
  const gps = (r.gps_coordinates ?? {}) as Raw;
  const lat = num(gps.latitude) ?? num(r.latitude);
  const lng = num(gps.longitude) ?? num(r.longitude);
  const rawName = str(r.title) ?? str(r.name);
  const name = rawName && cleanName(rawName);
  if (!gid || !name || lat === undefined || lng === undefined || !inBangalore(lat, lng)) return null;

  const types = [str(r.type), ...(Array.isArray(r.types) ? r.types.map(str) : [])].filter(
    (t): t is string => !!t,
  );
  if (types.length && types.every((t) => /hotel|lodging|resort|supermarket|grocery|store|bakery shop/i.test(t))) {
    return null;
  }
  const type = googleType(types.length ? types : ["restaurant"]);
  const rawPrice = str(r.price) ?? str(r.price_range) ?? str(r.price_level);
  const review = googleReview(r);
  const priceForTwo = priceForTwoFromRange(rawPrice) ?? priceForTwoFromText(review?.text) ?? undefined;
  const priceLevel = priceForTwo ? undefined : priceLevelFromSymbols(rawPrice) ?? undefined;

  const extText = collectStrings([r.extensions, r.service_options, r.highlights, r.description]).join(" | ");
  const temporarilyClosed = /temporarily closed/i.test(extText) || /temporarily closed/i.test(str(r.open_state) ?? "");
  const features = new Set<string>();
  for (const [re, label] of FEATURE_KEYWORDS) if (re.test(extText)) features.add(label);
  if (type === "brewery") features.add("Craft beer");
  if (types.some((t) => /vegetarian restaurant/i.test(t))) features.add("Pure veg");
  const reservation = r.reservation as Raw | undefined;
  const bookingUrl = str(reservation?.link);
  if (bookingUrl) features.add("Reservations");

  return {
    id: `g:${gid}`,
    name,
    type,
    lat: +lat.toFixed(6),
    lng: +lng.toFixed(6),
    area: nearestArea(lat, lng),
    address: str(r.address),
    cuisine: googleCuisine(types),
    features: [...features],
    hours: parseGoogleWeek((r.operating_hours ?? r.open_hours ?? r.hours) as Raw | undefined) ?? undefined,
    phone: str(r.phone),
    website: str(r.website),
    rating: num(r.rating),
    ratingCount: num(r.reviews) ?? num(r.reviews_count) ?? num(r.user_ratings_total),
    priceForTwo,
    priceLevel,
    photo: normalizePhoto(str(r.thumbnail)),
    googleId: str(r.place_id),
    bookingUrl,
    // google_local's "comment" is a one-line Google summary ("Stylish bar with global fare & cocktails").
    description: str(r.description) ?? str(r.comment),
    status: temporarilyClosed ? "temporarily_closed" : undefined,
    review,
  };
}

/**
 * The same Google place can arrive from several queries and from both
 * engines (google_maps has hours/photos, google_local has prices). Keep the
 * first record's values and fill its gaps from the other.
 */
function fillGaps(primary: Place, other: Place): Place {
  const out = { ...primary } as Record<string, unknown>;
  for (const [k, v] of Object.entries(other)) {
    if (out[k] === undefined || (Array.isArray(out[k]) && !(out[k] as unknown[]).length)) out[k] = v;
  }
  out.features = union(primary.features, other.features);
  out.cuisine = union(primary.cuisine, other.cuisine);
  return out as unknown as Place;
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

function union(a?: string[], b?: string[]) {
  const s = new Set([...(a ?? []), ...(b ?? [])]);
  return s.size ? [...s] : undefined;
}

/** Fold Google data into an OSM place. Google wins for live-ish facts (rating, hours, price); OSM keeps its id. */
function enrich(base: Place, g: Place): Place {
  const upgradeType = base.type === "restaurant" && g.type !== "restaurant" && g.type !== "cafe";
  return {
    ...base,
    name: betterName(base.name, g.name),
    type: upgradeType ? g.type : base.type,
    address: g.address ?? base.address,
    cuisine: union(base.cuisine, g.cuisine),
    features: union(base.features, g.features),
    hours: g.hours ?? base.hours,
    phone: base.phone ?? g.phone,
    website: base.website ?? g.website,
    rating: g.rating,
    ratingCount: g.ratingCount,
    priceForTwo: g.priceForTwo ?? base.priceForTwo,
    priceLevel: g.priceLevel ?? base.priceLevel,
    photo: g.photo,
    googleId: g.googleId,
    bookingUrl: g.bookingUrl,
    status: g.status,
    description: g.description ?? base.description,
    review: g.review,
  };
}

/** Spatial grid (~550m cells) so matching 5k x 2k places stays fast. */
class Grid {
  private cells = new Map<string, Place[]>();
  private key(lat: number, lng: number) {
    return `${Math.floor(lat * 200)}:${Math.floor(lng * 200)}`;
  }
  add(p: Place) {
    const k = this.key(p.lat, p.lng);
    (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(p);
  }
  near(lat: number, lng: number): Place[] {
    const cy = Math.floor(lat * 200);
    const cx = Math.floor(lng * 200);
    const out: Place[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push(...(this.cells.get(`${cy + dy}:${cx + dx}`) ?? []));
    return out;
  }
}

function findMatch(grid: Grid, p: Place, maxKm: number): Place | null {
  let best: { place: Place; score: number } | null = null;
  for (const c of grid.near(p.lat, p.lng)) {
    const d = haversineKm(p, c);
    if (d > maxKm) continue;
    const sim = nameSimilarity(p.name, c.name);
    const needed = d < 0.06 ? 0.5 : 0.67;
    if (sim < needed) continue;
    const score = sim - d;
    if (!best || score > best.score) best = { place: c, score };
  }
  return best?.place ?? null;
}

function stripEmpty(p: Place): Place {
  const out = { ...p } as Record<string, unknown>;
  for (const [k, v] of Object.entries(out)) {
    if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) delete out[k];
  }
  return out as unknown as Place;
}

// ---------------------------------------------------------------------------
// Clean-up passes on the merged catalogue
// ---------------------------------------------------------------------------

/** Type from the full listing name first: "Ashva - Resto Bar" is a bar even once the name is just "Ashva". */
function tidy(p: Place): Place {
  return {
    ...p,
    type: refineType(p),
    name: fixNameCase(tidyName(stripNameExtras(p.name))),
    phone: p.phone ? formatPhone(p.phone) : undefined,
    website: p.website ? normalizeWebsite(p.website) : undefined,
  };
}

function richness(p: Place): number {
  return (p.ratingCount ?? 0) + (p.photo ? 500 : 0) + (p.hours ? 50 : 0) + (p.priceForTwo ? 50 : 0) + Object.keys(p).length;
}

/**
 * The same venue sometimes appears twice (an OSM node Google didn't match,
 * or two Google listings for one spot). Merge pairs with near-identical names
 * within 120 m, keeping the richer record and filling its gaps.
 */
function dedupe(all: Place[], aliases: Map<string, string>): { kept: Place[]; merged: number } {
  const order = [...all].sort((a, b) => richness(b) - richness(a));
  const grid = new Grid();
  const keptById = new Map<string, Place>();
  let merged = 0;
  for (const p of order) {
    const twin = grid.near(p.lat, p.lng).find((k) => haversineKm(k, p) <= 0.12 && nameSimilarity(k.name, p.name) >= 0.85);
    if (twin) {
      keptById.set(twin.id, fillGaps(keptById.get(twin.id)!, p));
      aliases.set(p.id, twin.id);
      merged++;
      continue;
    }
    keptById.set(p.id, p);
    grid.add(p);
  }
  return { kept: [...keptById.values()], merged };
}

// ---------------------------------------------------------------------------
// Overture + venues' own websites
// ---------------------------------------------------------------------------

const isThumbnail = (photo: string | undefined) => !!photo && !/^\/photos\/[gw]\//.test(photo);

/** The crawled page for a website, if it was readable and really is this venue's. */
function venueSite(name: string, website: string | undefined, sites: Record<string, SiteData>): SiteData | null {
  const url = ownSite(website);
  const site = url ? sites[url] : undefined;
  return site?.status === "ok" && !isHijacked(site) && siteMatches(name, site) ? site : null;
}

/** Website images looked at and turned down (posters, logos, wrong subject): file -> place it was for. */
const REJECTED_PHOTOS = JSON.parse(readFileSync("data/photo-reject.json", "utf8")) as Record<string, string>;

function sitePhoto(site: SiteData): Pick<Place, "photo" | "photoCredit"> | null {
  if (!site.photo || site.photo in REJECTED_PHOTOS || isHotelSite(site) || !existsSync(`${SITE_PHOTOS_DIR}/${site.photo}`)) return null;
  return { photo: `/photos/w/${site.photo}`, photoCredit: new URL(site.url).hostname.replace(/^www\./, "") };
}

/** Fills a place's gaps from its website. Never overrides Google or OSM, except a tiny thumbnail. */
function withSite(p: Place, site: SiteData): Place {
  const hotel = isHotelSite(site);
  return {
    ...p,
    ...(!p.photo || isThumbnail(p.photo) ? sitePhoto(site) : null),
    website: p.website ?? site.url,
    phone: p.phone ?? (hotel ? undefined : site.phone),
    description: p.description ?? (hotel ? undefined : cleanDescription(site.description)),
    hours: p.hours ?? (hotel ? undefined : site.hours),
    cuisine: p.cuisine?.length ? p.cuisine : site.cuisine,
    priceForTwo: p.priceForTwo ?? site.priceForTwo,
    priceLevel: p.priceForTwo || site.priceForTwo ? p.priceLevel : (p.priceLevel ?? site.priceLevel),
  };
}

/** Takeaway-only and shop categories the app isn't about. */
const NOT_A_VENUE = /bakery|fast_food|sandwich|smoothie|juice|ice_cream|dessert|candy|food_stand|food_truck|cater|delivery|butcher|grocery|water|supplier|liquor|cafeteria|donut|bagel/;

function overtureType(o: OverturePlace): PlaceType | null {
  const c = o.category;
  if (NOT_A_VENUE.test(c)) return null;
  if (/brew/.test(c)) return "brewery";
  if (/night_?club|dance_club/.test(c)) return "nightclub";
  if (/pub$|gastropub/.test(c)) return "pub";
  if (/(^|_)bar$|lounge|speakeasy/.test(c)) return "bar";
  if (/cafe|coffee|tea_room/.test(c)) return "cafe";
  return /restaurant|bistro|diner|steakhouse|food_and_drink/.test(c) ? "restaurant" : null;
}

/** Site builders and directories whose pages prove little about a venue. */
const SHARED_HOST = /ueniweb|bio\.site|wikipedia|blogspot|inresto|cult\.fit/;

/** A venue only Overture knows, if we're sure enough: likely to exist, with a live website that names it, mentions Bangalore and shows a photo. */
function fromOverture(o: OverturePlace, sites: Record<string, SiteData>): Place | null {
  const type = overtureType(o);
  if (!type || o.confidence < 0.8 || o.status === "permanently_closed" || !inBangalore(o.lat, o.lng)) return null;
  const name = cleanName(o.name);
  const site = venueSite(name, o.websites[0], sites);
  if (!site || !sitePhoto(site) || SHARED_HOST.test(site.url)) return null;
  if (!/bengaluru|bangalore|blr/i.test([site.url, ...(site.names ?? []), site.description ?? ""].join(" "))) return null;
  const cuisine = /^(\w+?)_restaurant$/.exec(o.category)?.[1];
  const base: Place = {
    id: `ov:${o.id}`,
    name,
    type,
    lat: o.lat,
    lng: o.lng,
    area: nearestArea(o.lat, o.lng),
    address: o.address,
    cuisine: cuisine ? normalizeCuisine(cuisine)?.filter((c) => !NON_CUISINE.test(c)) : undefined,
    phone: o.phones[0],
  };
  return withSite(base, site);
}

/** A photo on more places than this is a chain's brand image, not a picture of any one of them. */
const MAX_SAME_PHOTO = 3;

function addOpenData(list: Place[], merges: Map<string, string>) {
  const overture = loadOverture();
  const sites = existsSync(SITE_CACHE) ? (JSON.parse(readFileSync(SITE_CACHE, "utf8")) as Record<string, SiteData>) : {};
  const index = new OvertureIndex(overture);
  const grid = new Grid();
  const hijacked: string[] = [];
  const out = list.map((p) => {
    // Every distinctive word of the shorter name has to match before we borrow a phone number.
    const same = index.matches(p).filter((o) => nameTokens(o.name).length > 0 && nameSimilarity(p.name, o.name) === 1);
    const site = [p.website, ...same.map((o) => o.websites[0])].map((w) => venueSite(p.name, w, sites)).find(Boolean);
    const next = site ? withSite(p, site) : { ...p };
    const own = ownSite(next.website);
    if (own && sites[own] && isHijacked(sites[own])) {
      next.website = undefined;
      hijacked.push(`${p.name} (${own})`);
    }
    next.phone ??= same.find((o) => o.phones.length)?.phones[0];
    grid.add(next);
    return next;
  });
  const newcomers: Place[] = [];
  const twins: [string, string][] = [];
  for (const o of [...overture].sort((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id))) {
    const p = fromOverture(o, sites);
    if (!p) continue;
    const known = findMatch(grid, p, 0.25);
    if (known) {
      twins.push([p.id, known.id]);
      continue;
    }
    newcomers.push(p);
    grid.add(p);
  }
  const uses = new Map<string, number>();
  for (const p of [...out, ...newcomers]) if (p.photoCredit) uses.set(p.photo!, (uses.get(p.photo!) ?? 0) + 1);
  const isBrandImage = (p: Place) => !!p.photoCredit && uses.get(p.photo!)! > MAX_SAME_PHOTO;
  const added = newcomers.filter((p) => !isBrandImage(p));
  const places = [...out.map((p, i) => (isBrandImage(p) ? { ...p, photo: list[i].photo, photoCredit: undefined } : p)), ...added];
  const ids = new Set(places.map((p) => p.id));
  for (const [from, to] of twins) if (ids.has(to)) merges.set(from, to);
  if (hijacked.length) console.log(`Hijacked websites removed: ${hijacked.join(", ")}`);
  return { places, added: added.length, used: overture.length > 0, sites: Object.values(sites).filter((s) => s.status === "ok").length };
}

/** Photos of websites no place uses any more. */
function prunePhotos(list: Place[]): number {
  if (!existsSync(SITE_PHOTOS_DIR)) return 0;
  const used = new Set(list.map((p) => p.photo));
  const unused = readdirSync(SITE_PHOTOS_DIR).filter((f) => !used.has(`/photos/w/${f}`));
  if (process.argv.includes("--prune-photos")) for (const f of unused) rmSync(`${SITE_PHOTOS_DIR}/${f}`, { force: true });
  return unused.length;
}

/** The catalogue being replaced. Favorites, visits and lists point at its ids. */
function previousCatalogue(): { ids: Set<string>; aliases: Record<string, string> } {
  try {
    const prev = JSON.parse(readFileSync("public/data/places.json", "utf8")) as PlacesFile;
    return { ids: new Set(prev.places.map((p) => p.id)), aliases: prev.aliases ?? {} };
  } catch {
    return { ids: new Set(), aliases: {} };
  }
}

/**
 * Old id -> current id, for every id the app has ever shipped that a merge
 * has since folded into another place. Earlier aliases are carried forward.
 */
function finalAliases(merges: Map<string, string>, prev: ReturnType<typeof previousCatalogue>, live: Set<string>) {
  const resolve = (id: string) => {
    for (let i = 0; i < 10 && !live.has(id); i++) {
      const next = merges.get(id) ?? prev.aliases[id];
      if (!next) return null;
      id = next;
    }
    return live.has(id) ? id : null;
  };
  const out: Record<string, string> = {};
  for (const old of [...prev.ids, ...Object.keys(prev.aliases)]) {
    if (live.has(old)) continue;
    const to = resolve(old);
    if (to) out[old] = to;
  }
  return out;
}

function main() {
  const prev = previousCatalogue();
  const merges = new Map<string, string>();
  const places = new Map<string, Place>();
  const grid = new Grid();

  // 1. OSM base, de-duplicating node/way pairs for the same venue.
  let osmCount = 0;
  if (existsSync("data/raw/osm.json")) {
    const { elements } = JSON.parse(readFileSync("data/raw/osm.json", "utf8")) as { elements: OsmElement[] };
    for (const el of elements) {
      const p = fromOsm(el);
      if (!p) continue;
      if (findMatch(grid, p, 0.05)) continue;
      places.set(p.id, p);
      grid.add(p);
      osmCount++;
    }
  } else {
    console.warn("data/raw/osm.json missing — run `npm run data:osm` for the free base layer.");
  }

  // 2. SearchApi enrichment, de-duplicated by Google id across queries.
  // google_maps first so its exact review counts, hours and photos win;
  // google_local then fills in prices.
  const google = new Map<string, Place>();
  let files = 0;
  for (const dir of [CACHE_DIRS.google_maps, CACHE_DIRS.google_local]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      files++;
      const cached = JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) as CachedQuery;
      for (const r of cached.results) {
        const g = fromSearchApi(r);
        if (!g) continue;
        const prev = google.get(g.id);
        google.set(g.id, prev ? fillGaps(prev, g) : g);
      }
    }
  }

  // Photos are always self-hosted: Google's photo links expire within weeks.
  // Preference: the downloaded 560px photo (npm run data:photos), else the
  // small thumbnail google_local returned inline, else no photo at all.
  // Thumbnails are re-copied each build; downloaded photos are never touched.
  mkdirSync("public/photos", { recursive: true });
  for (const f of readdirSync("public/photos")) if (f !== "g" && f !== "w") rmSync(`public/photos/${f}`, { force: true });
  const hosted = new Set(existsSync(PHOTOS_DIR) ? readdirSync(PHOTOS_DIR).map((f) => f.replace(/\.webp$/, "")) : []);
  const thumbs = new Map(existsSync(LOCAL_IMAGES_DIR) ? readdirSync(LOCAL_IMAGES_DIR).map((f) => [f.replace(/\.\w+$/, ""), f]) : []);
  const photoStats = { hosted: 0, thumb: 0, none: 0 };
  for (const g of google.values()) {
    const ids = [g.googleId, g.id.slice(2)].filter((x): x is string => !!x);
    const hostedId = ids.find((id) => hosted.has(id));
    const thumb = ids.map((id) => thumbs.get(id)).find(Boolean);
    if (hostedId) {
      g.photo = `/photos/g/${hostedId}.webp`;
      photoStats.hosted++;
    } else if (thumb) {
      copyFileSync(`${LOCAL_IMAGES_DIR}/${thumb}`, `public/photos/${thumb}`);
      g.photo = `/photos/${thumb}`;
      photoStats.thumb++;
    } else {
      g.photo = undefined;
      photoStats.none++;
    }
  }

  let matched = 0;
  let added = 0;
  for (const g of google.values()) {
    const match = findMatch(grid, g, 0.25);
    if (match) {
      places.set(match.id, enrich(match, g));
      merges.set(g.id, match.id);
      matched++;
    } else {
      places.set(g.id, g);
      grid.add(g);
      added++;
    }
  }

  const deduped = dedupe([...places.values()].map(tidy), merges);
  const merged = deduped.merged;
  // 3 + 4. Overture and venue websites fill what's still missing and add venues neither OSM nor Google gave us.
  const open = addOpenData(deduped.kept, merges);
  const kept = open.places.map(tidy);
  // Unrated OSM placeholders ("Restaurant", "Canteen") can't be found or recognised.
  const named = kept.filter((p) => p.rating !== undefined || !isGenericName(p.name));
  const list = named.map(stripEmpty).sort((a, b) => a.id.localeCompare(b.id));
  const out: PlacesFile = {
    generatedAt: new Date().toISOString(),
    attribution: [
      "Place data © OpenStreetMap contributors (ODbL)",
      ...(google.size ? ["Ratings, prices and photos from Google Maps via SearchApi"] : []),
      ...(open.used ? ["Extra places and contact details from Overture Maps Foundation, overturemaps.org"] : []),
      ...(open.sites ? ["Some photos and descriptions from the venues' own websites, credited on each place"] : []),
    ],
    places: list,
    aliases: finalAliases(merges, prev, new Set(list.map((p) => p.id))),
  };
  mkdirSync("public/data", { recursive: true });
  writeFileSync("public/data/places.json", JSON.stringify(out));

  const rated = list.filter((p) => p.rating !== undefined).length;
  const priced = list.filter((p) => p.priceForTwo || p.priceLevel).length;
  const kb = Math.round(Buffer.byteLength(JSON.stringify(out)) / 1024);
  console.log(`OSM places:            ${osmCount}`);
  console.log(`Google results:        ${google.size} from ${files} cached queries (${matched} matched to OSM, ${added} new)`);
  console.log(`Photos:                ${photoStats.hosted} self-hosted, ${photoStats.thumb} small thumbnails, ${photoStats.none} none`);
  console.log(`Duplicates merged:     ${merged}`);
  console.log(`Venue websites read:   ${open.sites}; ${open.added} new places from Overture`);
  console.log(`Website photos:        ${list.filter((p) => p.photoCredit).length} places; ${prunePhotos(list)} files unused (--prune-photos deletes them)`);
  console.log(`Placeholder names:     ${kept.length - named.length} dropped`);
  console.log(`Total places:          ${list.length}`);
  console.log(`  old ids redirected:  ${Object.keys(out.aliases ?? {}).length}`);
  console.log(`  with Google rating:  ${rated}`);
  console.log(`  with price for two:  ${priced}`);
  console.log(`  with photo:          ${list.filter((p) => p.photo).length}`);
  console.log(`  with description:    ${list.filter((p) => p.description).length}`);
  console.log(`  with website:        ${list.filter((p) => p.website).length}`);
  console.log(`  with phone:          ${list.filter((p) => p.phone).length}`);
  console.log(`  with hours:          ${list.filter((p) => p.hours).length}`);
  console.log(`Wrote public/data/places.json (${kb} KB)`);
}

main();
