import type { Place } from "../../src/lib/types";
import { AREAS } from "../../src/lib/areas";

// Small clean-ups applied to every place in data:build.

const SMALL_WORDS = new Set(["a", "an", "and", "of", "the", "by", "at", "in", "on", "for", "&"]);

/** "LEMAIRE PATISSERIE & COFFEE BREW" -> "Lemaire Patisserie & Coffee Brew". */
export function tidyName(name: string): string {
  const letters = name.replace(/[^A-Za-z]/g, "");
  if (letters.length < 5 || letters !== letters.toUpperCase()) return name;
  return name
    .toLowerCase()
    .split(" ")
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

const letterCount = (s: string) => s.replace(/[^A-Za-z]/g, "").length;

/**
 * Drops what listings tack onto the venue's name: the branch ("Mani's Dum
 * Biryani - Indiranagar", "Copper + Cloves, Lavelle Road"), a tagline ("The
 * Brew Factory - Brewery Pub and Kitchen", "... (Satvik, Jain options)") and a
 * trailing city ("Ironhill Bengaluru"). The area is shown next to the name
 * anyway. Hyphens without spaces ("Fifty-50") are part of the name.
 */
export function stripNameExtras(name: string): string {
  let n = name.replace(/\s+/g, " ").trim();
  const keep = (next: string) => (letterCount(next) >= 3 ? next.trim() : n);
  n = keep(n.split(/\s+[-–—|:]\s+|\s+[–—|]|[–—|]\s+/)[0]);
  n = keep(n.replace(/\s*\([^)]*\)?\s*$/, ""));
  const comma = n.indexOf(",");
  if (comma > 0 && looksLikeLocation(n.slice(comma + 1))) n = keep(n.slice(0, comma));
  n = keep(n.replace(/\s+(?:bangalore|bengaluru|blr)$/i, ""));
  n = n.replace(/[\s,.·\-–]+$/, "");
  return n.charAt(0).toUpperCase() + n.slice(1);
}

const LOCALITY = /\b(road|rd|layout|nagar|nagara|mall|street|block|stage|phase|sector|floor|main|cross|circle|city|palya|halli|pura|puram|park|bangalore|bengaluru|restaurant|pub|bar|cafe|kitchen|malleshwara)\b/i;
const AREA_WORDS = new Set(AREAS.flatMap((a) => a.name.toLowerCase().split(/[\s/.]+/)).filter((w) => w.length > 3));

/** "Lavelle Road", "Malleshwara", "RESTAURANT, PUB-3RD FLOOR)": a branch or a tagline, not part of the name. */
function looksLikeLocation(rest: string): boolean {
  const words = rest.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
  return words.length > 0 && words.length <= 5 && (LOCALITY.test(rest) || words.some((w) => AREA_WORDS.has(w)));
}

const GENERIC_WORDS = /^(bar|pub|cafe|café|restaurant|hotel|kitchen|lounge|bakery|canteen|mess)$/i;

/** All-lowercase names get title case; generic words SHOUTED inside a normal name are calmed down ("aadhya hotel BAR"). */
export function fixNameCase(name: string): string {
  if (/[a-z]/.test(name) && !/[A-Z]/.test(name)) return tidyName(name.toUpperCase());
  return name
    .split(" ")
    .map((w) => (GENERIC_WORDS.test(w) && w === w.toUpperCase() ? w.charAt(0) + w.slice(1).toLowerCase() : w))
    .join(" ");
}

/** Placeholder names from OSM ("Restaurant", "Canteen") that say nothing about the venue. */
export function isGenericName(name: string): boolean {
  return /^(restaurant|bakery|canteen|cafe|café|bar|pub|hotel|mess|food court|tea stall|tea shop|juice shop|darshini|dhaba|eatery)$/i.test(name.trim());
}

/** Indian numbers in one format: "+91 98450 12345" (mobile), "+91 80 4123 4567" (Bangalore landline). */
export function formatPhone(raw: string): string | undefined {
  const first = raw.split(/[/,;]|\bor\b/i)[0].trim();
  let d = first.replace(/\D/g, "");
  if (d.length < 8) return undefined; // an email address or other junk
  if (d.length > 10 && d.startsWith("91")) d = d.slice(2);
  if (d.length > 10 && d.startsWith("0")) d = d.slice(1);
  if (d.length >= 18) d = d.slice(0, 10); // two numbers run together: keep the first
  const local = d.length === 8 && /^[2-6]/.test(d); // a Bangalore number without the area code
  if (local) d = `80${d}`;
  // 80 is both Bangalore's area code and a mobile prefix; written "080 …" / "-80-" it's a landline.
  const landline = local || (d.startsWith("80") && /(?:^|\D)0?80[\s)-]/.test(first));
  if (d.length === 10 && landline) return `+91 80 ${d.slice(2, 6)} ${d.slice(6)}`;
  if (d.length === 10 && /^[6-9]/.test(d)) return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
  return first;
}

/** "www.toit.in" -> "https://www.toit.in"; anything that isn't a web address is dropped. */
export function normalizeWebsite(raw: string): string | undefined {
  const s = raw.trim();
  if (/^https?:\/\/\S+\.\S+$/i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s)) return `https://${s}`;
  return undefined;
}

/** Venues filed as "restaurant" whose name says otherwise. */
export function refineType(p: Place): Place["type"] {
  if (p.type !== "restaurant") return p.type;
  const n = p.name.toLowerCase();
  if (/\b(brewery|brewing|brewpub|brew house|brewhouse|microbrewery)\b/.test(n)) return "brewery";
  if (/\b(pub|taproom|tap room|alehouse)\b/.test(n)) return "pub";
  if (/\b(bar|lounge|cocktail|speakeasy)\b/.test(n) && !/\b(juice|snack|salad|chaat|dessert|ice cream|bar-b-q|barbeque|barbecue|cafe|café)\b/.test(n)) return "bar";
  return p.type;
}
