import type { Place, PlaceType } from "./types";
import type { Coords } from "./geo";
import { haversineKm } from "./geo";
import { minutesUntilClose, openStatus } from "./hours";
import type { Spot, SuperSuggestAnchor } from "./store";
import { inSuperSuggest } from "./superSuggest";

// ---------------------------------------------------------------------------
// Price
// ---------------------------------------------------------------------------

export type PriceBand = "budget" | "mid" | "premium" | "luxury";

const BAND_MAX: Record<PriceBand, number> = { budget: 800, mid: 1600, premium: 3000, luxury: Infinity };

/** Typical Bangalore cost-for-two per Google price level — used only when no INR range exists. */
const LEVEL_TO_TWO: Record<number, [number, number]> = {
  1: [300, 700],
  2: [700, 1400],
  3: [1400, 2800],
  4: [2800, 5000],
};

export function approxPriceForTwo(p: Place): [number, number] | null {
  if (p.priceForTwo) return p.priceForTwo;
  if (p.priceLevel) return LEVEL_TO_TWO[p.priceLevel] ?? null;
  return null;
}

/** Middle of the cost-for-two range — what the budget filter compares against. */
export function typicalPriceForTwo(p: Place): number | null {
  const r = approxPriceForTwo(p);
  return r ? (r[0] + r[1]) / 2 : null;
}

export function priceBand(p: Place): PriceBand | null {
  const mid = typicalPriceForTwo(p);
  if (mid === null) return null;
  return (Object.keys(BAND_MAX) as PriceBand[]).find((b) => mid < BAND_MAX[b])!;
}

const inr = new Intl.NumberFormat("en-IN");

export function formatPriceForTwo(p: Place): string | null {
  const range = approxPriceForTwo(p);
  if (!range) return null;
  const [min, max] = range;
  return min === max ? `₹${inr.format(min)} for two` : `₹${inr.format(min)}–${inr.format(max)} for two`;
}

export function formatINR(n: number) {
  return `₹${inr.format(Math.round(n))}`;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Muted, warm palette for map dots and type accents. */
export const TYPE_META: Record<PlaceType, { label: string; plural: string; color: string }> = {
  restaurant: { label: "Restaurant", plural: "Restaurants", color: "#d79b4f" },
  bar: { label: "Bar", plural: "Bars", color: "#9a8fd0" },
  pub: { label: "Pub", plural: "Pubs", color: "#c9b35c" },
  brewery: { label: "Brewery", plural: "Breweries", color: "#c9773f" },
  cafe: { label: "Café", plural: "Cafés", color: "#7fae8c" },
  nightclub: { label: "Club", plural: "Clubs", color: "#c7708e" },
};

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const PRIOR_MEAN = 4.0;
const PRIOR_WEIGHT = 150;

/**
 * Bayesian average: a 4.8 from 12 ratings shouldn't outrank a 4.6 from 8,000.
 * Places with no Google rating sit just below the prior so rated places
 * surface first without unrated ones disappearing.
 */
export function qualityScore(p: Place): number {
  if (p.rating === undefined) return PRIOR_MEAN - 0.35 + (p.hours ? 0.05 : 0) + (p.features?.length ? 0.03 : 0);
  const n = p.ratingCount ?? 0;
  return (PRIOR_MEAN * PRIOR_WEIGHT + p.rating * n) / (PRIOR_WEIGHT + n);
}

export function isHiddenGem(p: Place) {
  return p.rating !== undefined && p.rating >= 4.4 && (p.ratingCount ?? 0) >= 40 && (p.ratingCount ?? 0) <= 700;
}

const BREAKFASTY = /breakfast|brunch|south indian|udupi|bakery|coffee/i;

function text(p: Place) {
  return [p.description, ...(p.cuisine ?? []), ...(p.features ?? [])].join(" ");
}

/**
 * The right kind of place for the moment: cafés and breakfast in the
 * morning, restaurants at lunch, bars and breweries in the evening, places
 * open late after 11, brunch on weekend mornings.
 */
export function momentBoost(p: Place, now: Date): number {
  const h = now.getHours();
  const weekend = now.getDay() === 0 || now.getDay() === 6;
  const drinks = p.type === "bar" || p.type === "pub" || p.type === "brewery" || p.type === "nightclub";
  const t = text(p);
  if (h >= 6 && h < 11) {
    let b = p.type === "cafe" ? 0.12 : drinks ? -0.12 : 0;
    if (BREAKFASTY.test(t)) b += 0.1;
    if (weekend && /brunch/i.test(t)) b += 0.08;
    return b;
  }
  if (h >= 11 && h < 16) {
    if (weekend && /brunch/i.test(t)) return 0.1;
    return p.type === "restaurant" ? 0.06 : p.type === "nightclub" ? -0.1 : 0;
  }
  if (h >= 16 && h < 19) return p.type === "cafe" ? 0.04 : drinks ? 0.05 : 0;
  if (h >= 19 && h < 23) return drinks ? 0.1 : p.type === "cafe" ? -0.08 : 0.02;
  // Late night: what's still open matters most.
  return (minutesUntilClose(p.hours, now) ?? 0) >= 60 ? 0.15 : drinks ? 0.03 : -0.05;
}

/** "Recommended" ordering: quality, nudged toward places that are close, open, right for the moment and to your taste. */
export function recommendScore(p: Place, coords: Coords | null, now: Date, tasteBoost?: (p: Place) => number): number {
  let s = qualityScore(p);
  if (p.status === "temporarily_closed") s -= 2;
  if (coords) s -= Math.min(haversineKm(coords, p), 25) * 0.025;
  const open = openStatus(p.hours, now);
  if (open?.open) s += 0.05;
  else if (open && !open.open) s -= 0.04;
  if (p.photo) s += 0.02;
  s += momentBoost(p, now);
  if (tasteBoost) s += tasteBoost(p);
  return s;
}

/** First word of a name, for spotting chains ("Social", "Toit", "Third Wave"). */
function brand(p: Place) {
  return p.name.toLowerCase().replace(/^the\s+/, "").split(/[\s-]+/)[0];
}

/**
 * Re-rank the top of a list so it isn't five breweries or three outlets of
 * one chain in a row: each pick is penalised if it repeats the type or area
 * of the last couple, or a brand seen recently.
 */
export function diversify(list: Place[], scoreOf: (p: Place) => number, take = 60): Place[] {
  const pool = list.slice(0, take * 2).map((p) => ({ p, s: scoreOf(p) }));
  const out: Place[] = [];
  while (out.length < take && pool.length) {
    let bestI = 0;
    let best = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const { p, s } = pool[i];
      let pen = 0;
      const last = out.slice(-2);
      if (last.length === 2 && last.every((q) => q.type === p.type)) pen += 0.12;
      if (out.length && out[out.length - 1].area === p.area) pen += 0.05;
      if (out.slice(-8).some((q) => brand(q) === brand(p))) pen += 0.2;
      if (s - pen > best) {
        best = s - pen;
        bestI = i;
      }
    }
    out.push(pool.splice(bestI, 1)[0].p);
  }
  const chosen = new Set(out);
  return [...out, ...list.filter((p) => !chosen.has(p))];
}

/** Well rated for what it costs. */
export function isGreatValue(p: Place): boolean {
  const typical = typicalPriceForTwo(p);
  return typical !== null && typical <= 1000 && (p.rating ?? 0) >= 4.3 && (p.ratingCount ?? 0) >= 150;
}

/** Open now and still open for at least `minutes` more. */
export function openForAtLeast(p: Place, now: Date, minutes: number): boolean {
  if (p.status) return false;
  const left = minutesUntilClose(p.hours, now);
  return left !== null && left >= minutes;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface Filters {
  query: string;
  types: PlaceType[];
  areas: string[];
  cuisines: string[];
  features: string[];
  /** Max typical cost for two, ₹. */
  maxBudget: number | null;
  minRating: number | null;
  openNow: boolean;
  /** Open now and for at least the next two hours. */
  tonight: boolean;
  maxDistanceKm: number | null;
  nearMySpots: boolean;
  hideVisited: boolean;
  superSuggest: boolean;
  /** Bars, pubs, breweries, clubs, or places listed with cocktails/craft beer. */
  alcohol: boolean;
  pureVeg: boolean;
  /** Still serving after 12:30 am tonight. */
  openLate: boolean;
  /** Places friends have been to, saved or left a tip on. */
  friends: boolean;
  /** A community-added happy hour or offer is on right now. */
  happyHour: boolean;
}

export const EMPTY_FILTERS: Filters = {
  query: "",
  types: [],
  areas: [],
  cuisines: [],
  features: [],
  maxBudget: null,
  minRating: null,
  openNow: false,
  tonight: false,
  maxDistanceKm: null,
  nearMySpots: false,
  hideVisited: false,
  superSuggest: false,
  alcohol: false,
  pureVeg: false,
  openLate: false,
  friends: false,
  happyHour: false,
};

const DRINK_TYPES = new Set(["bar", "pub", "brewery", "nightclub"]);

export function servesAlcohol(p: Place): boolean {
  return DRINK_TYPES.has(p.type) || (p.features ?? []).some((f) => f === "Cocktails" || f === "Craft beer");
}

export function isPureVeg(p: Place): boolean {
  return (p.features ?? []).includes("Pure veg");
}

/** Today's (Mon=0) schedule runs past 12:30 am. */
export function opensLate(p: Place, now: Date): boolean {
  const day = (now.getDay() + 6) % 7;
  return p.hours?.[day]?.some(([, close]) => close >= 24 * 60 + 30) ?? false;
}

/**
 * "Complete" places — a Google rating and a real photo. These are what the
 * app shows by default; the rest (mostly OpenStreetMap-only listings) appear
 * only when someone asks to see places with limited info.
 */
export function isComplete(p: Place): boolean {
  return p.rating !== undefined && !!p.photo;
}

/** Number of active filters other than the search text (for badge counts). */
export function activeFilterCount(f: Filters): number {
  return (
    f.types.length +
    f.areas.length +
    f.cuisines.length +
    f.features.length +
    (f.maxBudget !== null ? 1 : 0) +
    (f.minRating !== null ? 1 : 0) +
    (f.openNow ? 1 : 0) +
    (f.tonight ? 1 : 0) +
    (f.maxDistanceKm !== null ? 1 : 0) +
    (f.nearMySpots ? 1 : 0) +
    (f.hideVisited ? 1 : 0) +
    (f.superSuggest ? 1 : 0) +
    (f.alcohol ? 1 : 0) +
    (f.pureVeg ? 1 : 0) +
    (f.openLate ? 1 : 0) +
    (f.friends ? 1 : 0) +
    (f.happyHour ? 1 : 0)
  );
}

// ---------------------------------------------------------------------------
// Search — every query word must match somewhere (name, area, cuisine,
// features, Google's description). Tolerates typos ("koramangla", "toitt")
// and understands everyday words ("beer", "coffee", "veg").
// ---------------------------------------------------------------------------

export function normalizeText(s: string) {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9₹ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SYNONYMS: Record<string, string[]> = {
  beer: ["brewery", "brewpub", "pub", "craft", "beer"],
  beers: ["brewery", "brewpub", "pub", "craft", "beer"],
  drinks: ["bar", "pub", "cocktails", "lounge", "brewery"],
  drink: ["bar", "pub", "cocktails", "lounge", "brewery"],
  booze: ["bar", "pub", "cocktails", "lounge", "brewery"],
  cocktail: ["cocktails", "bar", "lounge"],
  coffee: ["cafe", "coffee"],
  chai: ["cafe", "tea"],
  veg: ["veg", "vegetarian"],
  vegetarian: ["veg", "vegetarian"],
  club: ["club", "nightclub"],
  clubbing: ["club", "nightclub"],
  dance: ["club", "nightclub"],
  dinner: ["restaurant", "dining"],
  lunch: ["restaurant"],
  terrace: ["rooftop", "terrace"],
  music: ["music", "live"],
  gig: ["music", "live"],
  romantic: ["date", "romantic", "fine"],
  date: ["date", "romantic"],
  sports: ["sports"],
  match: ["sports"],
  ipl: ["sports"],
  wifi: ["wi", "fi", "work"],
  work: ["work", "wi"],
  dosa: ["south", "dosa", "udupi"],
  idli: ["south", "idli", "udupi"],
  biriyani: ["biryani"],
};

interface Indexed {
  text: string;
  tokens: Set<string>;
  name: string;
}

const searchCache = new WeakMap<Place, Indexed>();

function indexed(p: Place): Indexed {
  let x = searchCache.get(p);
  if (!x) {
    const text = normalizeText(
      [p.name, p.area, p.address, TYPE_META[p.type].label, TYPE_META[p.type].plural, p.description, ...(p.cuisine ?? []), ...(p.features ?? [])]
        .filter(Boolean)
        .join(" "),
    );
    x = { text, tokens: new Set(text.split(" ")), name: normalizeText(p.name) };
    searchCache.set(p, x);
  }
  return x;
}

/** Every distinct word across the catalogue, for typo correction. */
let vocabulary: string[] = [];

export function setSearchCorpus(places: Place[]) {
  const words = new Set<string>();
  for (const p of places) for (const t of indexed(p).tokens) if (t.length >= 3) words.add(t);
  vocabulary = [...words];
}

/** Levenshtein distance, giving up early once it exceeds `max`. */
/** Typo distance; swapping two neighbouring letters ("tiot" → "toit") counts as one. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

interface QueryWord {
  word: string;
  /** Exact forms to look for (the word plus synonyms). */
  exact: string[];
  /** Catalogue words within a typo or two, used only if nothing exact matches. */
  fuzzy: Set<string>;
}

let compiledFor = "";
let compiled: QueryWord[] = [];

function compile(query: string): QueryWord[] {
  if (query === compiledFor) return compiled;
  const words = normalizeText(query).split(" ").filter(Boolean);
  compiled = words.map((word) => {
    const exact = [word, ...(SYNONYMS[word] ?? [])];
    const fuzzy = new Set<string>();
    if (word.length >= 4) {
      const max = word.length >= 7 ? 2 : 1;
      for (const v of vocabulary) {
        if (v[0] !== word[0] && word.length < 7) continue;
        if (editDistance(word, v, max) <= max) fuzzy.add(v);
      }
    }
    return { word, exact, fuzzy };
  });
  compiledFor = query;
  return compiled;
}

/** 0 = no match. Higher = better; name matches rank above description matches. */
export function searchScore(p: Place, query: string): number {
  const words = compile(query);
  // An empty query matches everything; one made only of symbols or emoji ("&", "🍺") matches nothing.
  if (!words.length) return query.trim() ? 0 : 1;
  const x = indexed(p);
  let score = 0;
  for (const { word, exact, fuzzy } of words) {
    if (exact.some((e) => x.text.includes(e))) {
      if (x.name.startsWith(word)) score += 3;
      else if (x.name.includes(` ${word}`)) score += 2;
      else if (x.name.includes(word)) score += 1.5;
      else score += 1;
      continue;
    }
    let hit = false;
    for (const t of x.tokens) {
      if (fuzzy.has(t)) {
        hit = true;
        break;
      }
    }
    if (!hit) return 0;
    score += 0.6;
  }
  return score;
}

export interface FilterContext {
  coords: Coords | null;
  spots: Spot[];
  anchors: SuperSuggestAnchor[];
  visitedIds: Set<string>;
  hiddenIds: Set<string>;
  now: Date;
  /** Optional personal-taste nudge for "Recommended" (see taste.ts). */
  tasteBoost?: (p: Place) => number;
  /** Places with friend activity (signed-in users with friends only). */
  friendPlaceIds?: Set<string>;
  /** Places with a happy hour / offer on right now. */
  happyNowIds?: Set<string>;
}

export const TONIGHT_MIN_MINUTES = 120;

export function matchesFilters(p: Place, f: Filters, ctx: FilterContext): boolean {
  if (ctx.hiddenIds.has(p.id)) return false;
  if (f.types.length && !f.types.includes(p.type)) return false;
  if (f.areas.length && (!p.area || !f.areas.includes(p.area))) return false;
  if (f.cuisines.length && !p.cuisine?.some((c) => f.cuisines.includes(c))) return false;
  if (f.features.length && !f.features.every((x) => p.features?.includes(x))) return false;
  if (f.maxBudget !== null) {
    const typical = typicalPriceForTwo(p);
    if (typical === null || typical > f.maxBudget) return false;
  }
  if (f.minRating !== null && (p.rating ?? 0) < f.minRating) return false;
  if (f.openNow && (p.status || !openStatus(p.hours, ctx.now)?.open)) return false;
  if (f.tonight && !openForAtLeast(p, ctx.now, TONIGHT_MIN_MINUTES)) return false;
  if (f.maxDistanceKm !== null && ctx.coords && haversineKm(ctx.coords, p) > f.maxDistanceKm) return false;
  if (f.nearMySpots && ctx.spots.length && !ctx.spots.some((s) => haversineKm(s, p) <= s.radiusKm)) return false;
  if (f.hideVisited && ctx.visitedIds.has(p.id)) return false;
  if (f.superSuggest && !inSuperSuggest(p, ctx.anchors)) return false;
  if (f.alcohol && !servesAlcohol(p)) return false;
  if (f.pureVeg && !isPureVeg(p)) return false;
  if (f.openLate && !opensLate(p, ctx.now)) return false;
  if (f.friends && !ctx.friendPlaceIds?.has(p.id)) return false;
  if (f.happyHour && !ctx.happyNowIds?.has(p.id)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

export type SortKey = "recommended" | "rating" | "popular" | "distance" | "price-low" | "price-high" | "name";

export const SORT_OPTIONS: { id: SortKey; label: string; needsLocation?: boolean }[] = [
  { id: "recommended", label: "Recommended" },
  { id: "rating", label: "Top rated" },
  { id: "popular", label: "Most reviewed" },
  { id: "distance", label: "Nearest", needsLocation: true },
  { id: "price-low", label: "Price: low to high" },
  { id: "price-high", label: "Price: high to low" },
  { id: "name", label: "A–Z" },
];

export function sortPlaces(places: Place[], sort: SortKey, ctx: FilterContext, query: string): Place[] {
  const withKey = places.map((p) => {
    let key: number;
    switch (sort) {
      case "rating":
        key = qualityScore(p);
        break;
      case "popular":
        key = p.ratingCount ?? -1;
        break;
      case "distance":
        key = ctx.coords ? -haversineKm(ctx.coords, p) : 0;
        break;
      case "price-low": {
        const r = approxPriceForTwo(p);
        key = r ? -(r[0] + r[1]) : -1e9;
        break;
      }
      case "price-high": {
        const r = approxPriceForTwo(p);
        key = r ? r[0] + r[1] : -1e9;
        break;
      }
      case "name":
        key = 0;
        break;
      default:
        key = recommendScore(p, ctx.coords, ctx.now, ctx.tasteBoost);
    }
    // A strong name match beats sort order when searching.
    if (query && sort === "recommended") key += searchScore(p, query) * 0.3;
    return { p, key };
  });
  if (sort === "name") return withKey.map((x) => x.p).sort((a, b) => a.name.localeCompare(b.name));
  const sorted = withKey.sort((a, b) => b.key - a.key);
  if (sort === "recommended" && !query) {
    const keyOf = new Map(sorted.map((x) => [x.p, x.key]));
    return diversify(
      sorted.map((x) => x.p),
      (p) => keyOf.get(p)!,
    );
  }
  return sorted.map((x) => x.p);
}

// ---------------------------------------------------------------------------
// Curated collections. Each one is shown with a photo from its best place.
// ---------------------------------------------------------------------------

export interface Collection {
  id: string;
  title: string;
  blurb: string;
  test: (p: Place) => boolean;
  sort: SortKey;
}

const closesLate = (p: Place) => p.hours?.some((day) => day.some(([, close]) => close >= 24 * 60 + 30)) ?? false;
const has = (p: Place, feature: string) => p.features?.includes(feature) ?? false;

const CURATED: Collection[] = [
  {
    id: "top-rated",
    title: "Bangalore's best",
    blurb: "4.5★ and up, with thousands of reviews behind it",
    test: (p) => (p.rating ?? 0) >= 4.5 && (p.ratingCount ?? 0) >= 1000,
    sort: "rating",
  },
  {
    id: "hidden-gems",
    title: "Hidden gems",
    blurb: "Loved by the few who know about them",
    test: isHiddenGem,
    sort: "rating",
  },
  {
    id: "breweries",
    title: "Brewery hopping",
    blurb: "Fresh craft beer in the microbrewery capital",
    test: (p) => p.type === "brewery" || has(p, "Craft beer"),
    sort: "recommended",
  },
  {
    id: "great-value",
    title: "Great value",
    blurb: "Rated 4.3+ and around ₹1,000 or less for two",
    test: isGreatValue,
    sort: "rating",
  },
  {
    id: "breakfast",
    title: "Breakfast & brunch",
    blurb: "Dosas, eggs, filter coffee and long weekend brunches",
    test: (p) => (p.cuisine ?? []).some((c) => /breakfast|brunch/i.test(c)) || /breakfast|brunch/i.test(p.description ?? ""),
    sort: "rating",
  },
  {
    id: "biryani",
    title: "Biryani & kebabs",
    blurb: "Dum biryani, Mughlai and the grill",
    test: (p) => (p.cuisine ?? []).some((c) => /biryani|mughlai|hyderabadi|kebab/i.test(c)) || /biryani|kebab/i.test(`${p.name} ${p.description ?? ""}`),
    sort: "rating",
  },
  {
    id: "cocktails",
    title: "Cocktail bars",
    blurb: "Serious drinks, made well",
    test: (p) => (p.type === "bar" || p.type === "pub" || p.type === "nightclub") && (has(p, "Cocktails") || /cocktail/i.test(p.name)) && (p.rating ?? 0) >= 4.2,
    sort: "rating",
  },
  {
    id: "asian",
    title: "Asian & sushi",
    blurb: "Sushi, ramen, dim sum and Thai",
    test: (p) => (p.cuisine ?? []).some((c) => /japanese|sushi|asian|thai|ramen|korean|chinese|vietnamese/i.test(c)) && p.type === "restaurant",
    sort: "rating",
  },
  {
    id: "rooftops",
    title: "Rooftops",
    blurb: "Drinks with a view",
    test: (p) => has(p, "Rooftop"),
    sort: "recommended",
  },
  {
    id: "date-night",
    title: "Date night",
    blurb: "A little fancy, worth dressing up for",
    test: (p) =>
      has(p, "Date night") ||
      has(p, "Fine dining") ||
      ((p.rating ?? 0) >= 4.4 && (priceBand(p) === "premium" || priceBand(p) === "luxury") && p.type !== "cafe"),
    sort: "rating",
  },
  {
    id: "late-night",
    title: "Open late",
    blurb: "Still serving past 12:30 am",
    test: closesLate,
    sort: "recommended",
  },
  {
    id: "live-music",
    title: "Live music",
    blurb: "Gigs, bands and DJ nights",
    test: (p) => has(p, "Live music") || p.type === "nightclub",
    sort: "recommended",
  },
  {
    id: "work-cafes",
    title: "Cafés to work from",
    blurb: "Wi-Fi, coffee and somewhere to plug in",
    test: (p) => p.type === "cafe" && (has(p, "Wi-Fi") || has(p, "Work friendly")),
    sort: "recommended",
  },
  {
    id: "outdoor",
    title: "Alfresco",
    blurb: "Outdoor seating for Bangalore weather",
    test: (p) => has(p, "Outdoor seating"),
    sort: "recommended",
  },
  {
    id: "budget",
    title: "Under ₹800 for two",
    blurb: "Big taste, small bill",
    test: (p) => priceBand(p) === "budget" && (p.rating ?? 4.2) >= 4.2,
    sort: "rating",
  },
  {
    id: "pure-veg",
    title: "Vegetarian",
    blurb: "Pure veg kitchens and veg-friendly menus",
    test: (p) => has(p, "Pure veg") || has(p, "Veg friendly"),
    sort: "recommended",
  },
];

/** Temporarily closed or incomplete places never appear in collections. */
export const COLLECTIONS: Collection[] = CURATED.map((c) => ({ ...c, test: (p: Place) => !p.status && isComplete(p) && c.test(p) }));

export function collectionById(id: string) {
  return COLLECTIONS.find((c) => c.id === id);
}
