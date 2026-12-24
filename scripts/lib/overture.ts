import { existsSync, readFileSync } from "node:fs";
import { haversineKm } from "../../src/lib/geo";
import { nameSimilarity } from "./normalize";

export const OVERTURE_FILE = "data/raw/overture.json";

export interface OverturePlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  category: string;
  /** Category path, broadest first: ["food_and_drink", "restaurant", ...]. */
  path: string[];
  /** Overture's 0-1 confidence that the place exists. */
  confidence: number;
  status?: string;
  websites: string[];
  socials: string[];
  phones: string[];
  address?: string;
  sources: string[];
}

/** Looks up the Overture record for one of our places: close by, with a matching name. */
export class OvertureIndex {
  private cells = new Map<string, OverturePlace[]>();
  constructor(places: OverturePlace[]) {
    for (const p of places) {
      if (p.status === "permanently_closed") continue;
      const k = `${Math.floor(p.lat * 200)}:${Math.floor(p.lng * 200)}`;
      const cell = this.cells.get(k);
      if (cell) cell.push(p);
      else this.cells.set(k, [p]);
    }
  }
  /** Best match first. Several records can describe one venue, each with different links. */
  matches(p: { name: string; lat: number; lng: number }): OverturePlace[] {
    const cy = Math.floor(p.lat * 200);
    const cx = Math.floor(p.lng * 200);
    const found: { place: OverturePlace; score: number }[] = [];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        for (const o of this.cells.get(`${cy + dy}:${cx + dx}`) ?? []) {
          const d = haversineKm(p, o);
          const sim = nameSimilarity(p.name, o.name);
          if (d <= 0.25 && sim >= (d < 0.06 ? 0.5 : 0.67)) found.push({ place: o, score: sim - d });
        }
    return found.sort((a, b) => b.score - a.score).map((f) => f.place);
  }
}

export function loadOverture(): OverturePlace[] {
  if (!existsSync(OVERTURE_FILE)) return [];
  return (JSON.parse(readFileSync(OVERTURE_FILE, "utf8")) as { places: OverturePlace[] }).places;
}
