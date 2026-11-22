import type { Place } from "../../src/lib/types";

// Small clean-ups applied to every place in data:build.

const SMALL_WORDS = new Set(["and", "of", "the", "by", "at", "in", "on", "for", "&"]);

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

/** Venues filed as "restaurant" whose name says otherwise. */
export function refineType(p: Place): Place["type"] {
  if (p.type !== "restaurant") return p.type;
  const n = p.name.toLowerCase();
  if (/\b(brewery|brewing|brewpub|brew house|brewhouse|microbrewery)\b/.test(n)) return "brewery";
  if (/\b(pub|taproom|tap room|alehouse)\b/.test(n)) return "pub";
  if (/\b(bar|lounge|cocktail|speakeasy)\b/.test(n) && !/\b(juice|snack|salad|chaat|dessert|ice cream|bar-b-q|barbeque|barbecue|cafe|café)\b/.test(n)) return "bar";
  return p.type;
}
