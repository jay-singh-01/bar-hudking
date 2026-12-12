// Pure helpers for the crew features: availability, group tab, UPI links,
// happy hours, group picks and the year-end Wrapped. No Firebase, all tested.
import { computeSplit, settle, type Bill, type Transfer } from "./billSplit";
import { qualityScore } from "./discover";
import { openStatus } from "./hours";
import { buildTaste, tasteScore, type TasteProfile } from "./taste";
import { emptyUserData, live, type UserData } from "./store";
import type { Place } from "./types";
import type { Party, SharedActivity } from "./partyUtils";

// ---------------------------------------------------------------------------
// Who's free?
// ---------------------------------------------------------------------------

export interface DayAvailability {
  day: string;
  uids: string[];
}

/** For each day, who said they're free; best overlap first (ties: earliest). */
export function bestDays(avail: Record<string, string[]>, days: string[]): DayAvailability[] {
  return days
    .map((day) => ({ day, uids: Object.entries(avail).filter(([, d]) => d.includes(day)).map(([u]) => u) }))
    .filter((d) => d.uids.length)
    .sort((a, b) => b.uids.length - a.uids.length || a.day.localeCompare(b.day));
}

// ---------------------------------------------------------------------------
// Running tab across a group's bills
// ---------------------------------------------------------------------------

export interface Settlement {
  from: string;
  to: string;
  amount: number;
}

/**
 * Net balance per person (by account uid) over all bills, minus recorded
 * settlements: positive = gets money back. People added by name only (no
 * account) are left out. Also returns the fewest payments that settle it.
 */
export function groupTab(bills: Bill[], settlements: Settlement[]): { balances: Map<string, number>; transfers: Transfer[] } {
  const balances = new Map<string, number>();
  const add = (uid: string, n: number) => balances.set(uid, (balances.get(uid) ?? 0) + n);
  for (const bill of bills) {
    const r = computeSplit(bill);
    if (!r.paidTotal) continue; // nobody marked as paid: nothing owed yet
    for (const s of r.people) {
      const uid = bill.people.find((p) => p.id === s.id)?.uid;
      if (uid) add(uid, s.balance);
    }
  }
  for (const s of settlements) {
    add(s.from, s.amount);
    add(s.to, -s.amount);
  }
  for (const [u, v] of balances) if (Math.abs(v) < 1) balances.delete(u);
  return { balances, transfers: settle([...balances].map(([id, balance]) => ({ id, balance }))) };
}

// ---------------------------------------------------------------------------
// UPI
// ---------------------------------------------------------------------------

export const UPI_RE = /^[a-z0-9.\-_]{2,256}@[a-z][a-z0-9]{1,64}$/i;

/** upi://pay link that opens GPay/PhonePe/Paytm with the amount filled in. */
export function upiLink(upi: string, name: string, amount: number, note: string): string {
  const q = new URLSearchParams({ pa: upi, pn: name.slice(0, 40), am: String(Math.round(amount)), cu: "INR", tn: note.slice(0, 60) });
  return `upi://pay?${q.toString()}`;
}

// ---------------------------------------------------------------------------
// Happy hours & offers
// ---------------------------------------------------------------------------

export interface Offer {
  id: string;
  placeId: string;
  kind: "happy-hour" | "offer";
  text: string;
  /** 0 = Sunday … 6 = Saturday; empty = every day. */
  days: number[];
  /** "HH:MM" window (may cross midnight); null = all day. */
  from: string | null;
  to: string | null;
  uid: string;
  name: string;
  createdAt: number;
}

const mins = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

/** Is the offer on right now? Windows that cross midnight count from the previous day. */
export function offerActive(o: Pick<Offer, "days" | "from" | "to">, now = new Date()): boolean {
  const t = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();
  const dayOk = (d: number) => !o.days.length || o.days.includes(d);
  if (!o.from || !o.to) return dayOk(today);
  const a = mins(o.from);
  const b = mins(o.to);
  if (a <= b) return dayOk(today) && t >= a && t < b;
  // Overnight: e.g. 22:00–02:00.
  return (dayOk(today) && t >= a) || (dayOk((today + 6) % 7) && t < b);
}

export function offerWhen(o: Pick<Offer, "days" | "from" | "to">): string {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const days = !o.days.length || o.days.length === 7 ? "Every day" : [...o.days].sort((x, y) => ((x + 6) % 7) - ((y + 6) % 7)).map((d) => names[d]).join(", ");
  const label = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h >= 12 ? "pm" : "am"}`;
  };
  return o.from && o.to ? `${days} · ${label(o.from)}–${label(o.to)}` : days;
}

// ---------------------------------------------------------------------------
// Where should *we* go?
// ---------------------------------------------------------------------------

/** A person's taste from what they share with friends (saved + visits with ratings). */
export function tasteFromActivity(a: Pick<SharedActivity, "favorites" | "visits">, byId: Map<string, Place>): TasteProfile | null {
  const d: UserData = emptyUserData();
  for (const id of a.favorites) d.favorites[id] = { placeId: id, updatedAt: 0 };
  for (const [id, v] of Object.entries(a.visits)) d.visits[id] = { id, placeId: id, date: v.last, rating: v.rating, costForTwo: null, note: "", updatedAt: 0 };
  return buildTaste(d, byId);
}

export interface GroupPick {
  place: Place;
  score: number;
  /** How many members it matches well. */
  fits: number;
  loved: number;
}

/**
 * Places that suit the whole group: good on their own, a fit for each
 * member's taste (the least-happy member counts most), plus a nudge for places
 * the crew already loves.
 */
export function groupPicks(places: Place[], tastes: TasteProfile[], lovedBy: (p: Place) => number, opts: { now?: Date; openNow?: boolean; limit?: number } = {}): GroupPick[] {
  const now = opts.now ?? new Date();
  const picks: GroupPick[] = [];
  for (const p of places) {
    if (p.status) continue;
    if (opts.openNow && !openStatus(p.hours, now)?.open) continue;
    const q = qualityScore(p);
    const fitsEach = tastes.map((t) => tasteScore(p, t));
    const avg = fitsEach.length ? fitsEach.reduce((a, b) => a + b, 0) / fitsEach.length : 0;
    const worst = fitsEach.length ? Math.min(...fitsEach) : 0;
    const loved = lovedBy(p);
    const score = q + avg * 0.6 + worst * 0.6 + Math.min(loved, 3) * 0.25;
    picks.push({ place: p, score, fits: fitsEach.filter((f) => f > 0.35).length, loved });
  }
  return picks.sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 12);
}

// ---------------------------------------------------------------------------
// Wrapped
// ---------------------------------------------------------------------------

export interface Wrapped {
  year: number;
  outings: number;
  places: number;
  areas: number;
  topPlace: { place: Place; visits: number } | null;
  topArea: { name: string; visits: number } | null;
  topCuisine: string | null;
  favouriteDay: string | null;
  spent: number;
  parties: number;
  topCrew: { uid: string; times: number }[];
  bestRated: { place: Place; rating: number } | null;
}

export function computeWrapped(data: UserData, byId: Map<string, Place>, parties: Party[], myUid: string | null, year: number): Wrapped {
  const visits = live(data.visits).filter((v) => v.date.startsWith(String(year)));
  const count = <K>(xs: K[]) => {
    const m = new Map<K, number>();
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const placeCounts = count(visits.map((v) => v.placeId)).filter(([id]) => byId.has(id));
  const visitedPlaces = placeCounts.map(([id]) => byId.get(id)!);
  const areaCounts = count(visits.map((v) => byId.get(v.placeId)?.area).filter((a): a is string => !!a));
  const cuisineCounts = count(visitedPlaces.flatMap((p) => p.cuisine?.slice(0, 2) ?? []));
  const dayNames = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
  const dayCounts = count(visits.map((v) => new Date(`${v.date}T00:00:00`).getDay()));
  const rated = visits.filter((v) => v.rating !== null && byId.has(v.placeId)).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
  const yearParties = parties.filter((p) => new Date(p.startsAt).getFullYear() === year && p.startsAt < Date.now() && (!myUid || p.hostUid === myUid || p.rsvps[myUid] === "going"));
  const crew = count(yearParties.flatMap((p) => Object.entries(p.rsvps).filter(([u, r]) => r === "going" && u !== myUid).map(([u]) => u).concat(p.hostUid !== myUid ? [p.hostUid] : [])));
  return {
    year,
    outings: visits.length,
    places: placeCounts.length,
    areas: areaCounts.length,
    topPlace: placeCounts[0] ? { place: byId.get(placeCounts[0][0])!, visits: placeCounts[0][1] } : null,
    topArea: areaCounts[0] ? { name: areaCounts[0][0], visits: areaCounts[0][1] } : null,
    topCuisine: cuisineCounts[0]?.[0] ?? null,
    favouriteDay: dayCounts[0] && dayCounts[0][1] >= 2 ? dayNames[dayCounts[0][0]] : null,
    spent: visits.reduce((s, v) => s + (v.costForTwo ?? 0), 0),
    parties: yearParties.length,
    topCrew: crew.slice(0, 3).map(([uid, times]) => ({ uid, times })),
    bestRated: rated[0] ? { place: byId.get(rated[0].placeId)!, rating: rated[0].rating! } : null,
  };
}

// ---------------------------------------------------------------------------
// Events (community-added): live music, comedy, quiz nights…
// ---------------------------------------------------------------------------

export type EventKind = "music" | "comedy" | "quiz" | "dj" | "sports" | "other";

export const EVENT_KINDS: { id: EventKind; label: string }[] = [
  { id: "music", label: "Live music" },
  { id: "dj", label: "DJ night" },
  { id: "comedy", label: "Comedy" },
  { id: "quiz", label: "Quiz night" },
  { id: "sports", label: "Match screening" },
  { id: "other", label: "Other" },
];

export interface PlaceEvent {
  id: string;
  placeId: string;
  placeName: string;
  area: string | null;
  title: string;
  kind: EventKind;
  startsAt: number;
  uid: string;
  name: string;
}
