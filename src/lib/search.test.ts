import { describe, expect, it } from "vitest";
import { editDistance, searchScore } from "./discover";
import type { Place } from "./types";

const toit = { id: "t", name: "Toit", type: "brewery", lat: 12.97, lng: 77.64, area: "Indiranagar", cuisine: ["Pizza"], features: [] } as unknown as Place;

describe("search", () => {
  it("counts a swap of neighbouring letters as one typo", () => {
    expect(editDistance("tiot", "toit", 1)).toBe(1);
    expect(editDistance("koramangla", "koramangala", 1)).toBe(1);
    expect(editDistance("abc", "xyz", 1)).toBe(2);
  });

  it("matches everything for an empty query, nothing for symbols only", () => {
    expect(searchScore(toit, "")).toBe(1);
    expect(searchScore(toit, "   ")).toBe(1);
    expect(searchScore(toit, "&")).toBe(0);
    expect(searchScore(toit, "🍺")).toBe(0);
    expect(searchScore(toit, "toit")).toBeGreaterThan(0);
  });
});
