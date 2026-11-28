import { useSyncExternalStore } from "react";
import type { Place } from "./types";
import type { FilterContext } from "./discover";
import { isComplete, typicalPriceForTwo } from "./discover";
import { haversineKm } from "./geo";
import { openStatus } from "./hours";

// What "Surprise me" is allowed to pick. Saved per device.

export type SurpriseCategory = "restaurants" | "bars" | "pubs" | "restobars" | "breweries" | "cafes" | "clubs";

export const SURPRISE_CATEGORIES: { id: SurpriseCategory; label: string; hint: string }[] = [
  { id: "restaurants", label: "Great restaurants", hint: "Rated 4.3 and up" },
  { id: "bars", label: "Bars", hint: "Cocktails and lounges" },
  { id: "pubs", label: "Pubs", hint: "Beer, food, a crowd" },
  { id: "restobars", label: "Restobars", hint: "Proper food and a bar" },
  { id: "breweries", label: "Breweries", hint: "Fresh craft beer" },
  { id: "cafes", label: "Cafés", hint: "Coffee and brunch" },
  { id: "clubs", label: "Clubs", hint: "Dancing late" },
];

export interface SurprisePrefs {
  categories: SurpriseCategory[];
  minRating: number;
  /** Max typical cost for two, ₹; null = any. */
  maxBudget: number | null;
  /** Max distance from you, km; null = anywhere. */
  maxKm: number | null;
  /** Skip places that are closed right now (unknown hours are allowed). */
  openNow: boolean;
}

export const DEFAULT_SURPRISE: SurprisePrefs = {
  categories: ["restaurants", "bars", "pubs", "restobars", "breweries"],
  minRating: 4.2,
  maxBudget: null,
  maxKm: null,
  openNow: true,
};

const KEY = "barhudking:surprise";
const listeners = new Set<() => void>();

function load(): SurprisePrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return v && Array.isArray(v.categories) ? { ...DEFAULT_SURPRISE, ...v } : DEFAULT_SURPRISE;
  } catch {
    return DEFAULT_SURPRISE;
  }
}

let prefs = load();

export function setSurprisePrefs(next: SurprisePrefs) {
  prefs = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  listeners.forEach((l) => l());
}

export function useSurprisePrefs(): SurprisePrefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
  );
}

const RESTOBAR_NAME = /\b(bar\s*(&|and)\s*(kitchen|restaurant|grill)|restobar|resto bar|bar & dining)\b/i;
const FOOD = /indian|chinese|continental|asian|italian|andhra|biryani|seafood|grill|barbecue|kebab|north indian|south indian|pan-asian/i;

/** Restaurant-bars: named so, or a bar/pub that's also serious about food. */
export function isRestobar(p: Place): boolean {
  if (RESTOBAR_NAME.test(p.name)) return true;
  return (p.type === "bar" || p.type === "pub") && (p.cuisine ?? []).some((c) => FOOD.test(c));
}

export function matchesCategory(p: Place, c: SurpriseCategory): boolean {
  switch (c) {
    case "restaurants":
      return p.type === "restaurant" && (p.rating ?? 0) >= 4.3;
    case "bars":
      return p.type === "bar" && !isRestobar(p);
    case "pubs":
      return p.type === "pub" && !isRestobar(p);
    case "restobars":
      return isRestobar(p);
    case "breweries":
      return p.type === "brewery";
    case "cafes":
      return p.type === "cafe";
    case "clubs":
      return p.type === "nightclub";
  }
}

/** Places Surprise me may pick, given the person's preferences. */
export function surprisePool(places: Place[], p: SurprisePrefs, ctx: FilterContext): Place[] {
  return places.filter((x) => {
    if (!isComplete(x) || x.status || ctx.hiddenIds.has(x.id)) return false;
    if ((x.rating ?? 0) < p.minRating) return false;
    if (p.categories.length && !p.categories.some((c) => matchesCategory(x, c))) return false;
    if (p.maxBudget !== null) {
      const t = typicalPriceForTwo(x);
      if (t !== null && t > p.maxBudget) return false;
    }
    if (p.maxKm !== null && ctx.coords && haversineKm(ctx.coords, x) > p.maxKm) return false;
    if (p.openNow && openStatus(x.hours, ctx.now)?.open === false) return false;
    return true;
  });
}
