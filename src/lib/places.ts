import { useEffect, useState } from "react";
import type { Place, PlacesFile } from "./types";
import { setSearchCorpus } from "./discover";
import { setPlaceAliases } from "./store";

export interface PlacesIndex {
  places: Place[];
  byId: Map<string, Place>;
  areas: { name: string; count: number }[];
  cuisines: { name: string; count: number }[];
  features: { name: string; count: number }[];
  generatedAt: string;
  attribution: string[];
}

function countBy(values: Iterable<string>) {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function buildIndex(file: PlacesFile): PlacesIndex {
  const places = file.places;
  setSearchCorpus(places);
  const byId = new Map(places.map((p) => [p.id, p]));
  // Old ids of merged duplicates still open the place (shared links, friends' lists).
  const aliases = file.aliases ?? {};
  for (const [old, id] of Object.entries(aliases)) {
    const p = byId.get(id);
    if (p && !byId.has(old)) byId.set(old, p);
  }
  setPlaceAliases(aliases);
  return {
    places,
    byId,
    areas: countBy(places.flatMap((p) => (p.area ? [p.area] : []))),
    cuisines: countBy(places.flatMap((p) => p.cuisine ?? [])).filter((c) => c.count >= 3),
    features: countBy(places.flatMap((p) => p.features ?? [])).filter((c) => c.count >= 3),
    generatedAt: file.generatedAt,
    attribution: file.attribution,
  };
}

let cached: PlacesIndex | null = null;
let inflight: Promise<PlacesIndex> | null = null;

/** The catalogue from the network, or from the offline cache when the network fails. */
async function fetchPlacesFile(): Promise<PlacesFile> {
  try {
    const res = await fetch("/data/places.json");
    if (!res.ok) throw new Error(`Couldn't load places (HTTP ${res.status})`);
    // On a first visit the service worker isn't in control yet, so it never
    // sees this request. Keep our own copy (no second download) so the app
    // still opens offline after a reload.
    if (typeof caches !== "undefined") {
      const copy = res.clone();
      caches.open("places-data").then((c) => c.put("/data/places.json", copy), () => {});
    }
    return (await res.json()) as PlacesFile;
  } catch (err) {
    try {
      const hit = typeof caches !== "undefined" ? await caches.match("/data/places.json", { ignoreSearch: true, ignoreVary: true }) : undefined;
      if (hit) return (await hit.json()) as PlacesFile;
    } catch {
      // fall through to the original error
    }
    throw err;
  }
}

/** Treat a day that runs from (about) midnight to (about) midnight as open 24 hours. */
function normaliseHours(file: PlacesFile): PlacesFile {
  for (const p of file.places) {
    if (!p.hours) continue;
    p.hours = p.hours.map((day) => (day.length === 1 && day[0][0] <= 5 && day[0][1] >= 1435 && day[0][1] < 1440 ? [[0, 1440]] : day)) as typeof p.hours;
  }
  return file;
}

export function loadPlaces(): Promise<PlacesIndex> {
  if (cached) return Promise.resolve(cached);
  inflight ??= fetchPlacesFile()
    .then((file) => (cached = buildIndex(normaliseHours(file))))
    .catch((err) => {
      inflight = null;
      throw err;
    });
  return inflight;
}

export function usePlaces(): { index: PlacesIndex | null; error: string | null; retry: () => void } {
  const [index, setIndex] = useState<PlacesIndex | null>(cached);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // The startup prefetch may have finished between render and this effect.
    if (cached) {
      setIndex(cached);
      return;
    }
    let alive = true;
    loadPlaces().then(
      (i) => alive && setIndex(i),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [attempt]);

  return {
    index,
    error,
    retry: () => {
      setError(null);
      setAttempt((a) => a + 1);
    },
  };
}
