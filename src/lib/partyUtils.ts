// Pure helpers for the social features — no Firebase imports, so they're
// cheap to load and easy to test.

export type Rsvp = "going" | "maybe" | "no";

export interface Party {
  id: string;
  hostUid: string;
  hostName: string;
  title: string;
  placeId: string;
  placeName: string;
  area: string | null;
  /** Epoch ms. */
  startsAt: number;
  note: string;
  invitees: string[];
  /** Everyone who can see it: host, invitees and (optionally) all the host's friends. */
  audience: string[];
  rsvps: Record<string, Rsvp>;
  /** Shown to all the host's friends, not just invitees. */
  openToFriends: boolean;
  createdAt: number;
  /** Latest chat message, for unread dots and alerts. */
  lastCommentAt: number | null;
  lastCommentBy: string | null;
  /** On the day: who's on their way or already there. */
  arrivals?: Record<string, "on-way" | "here">;
}

export interface Profile {
  uid: string;
  name: string;
  handle: string | null;
  photo: string | null;
  /** UPI id for "Pay via UPI" (optional, set in Me). */
  upi?: string | null;
}

/** Deterministic id for a friendship between two users. */
export function pairId(a: string, b: string): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

export const HANDLE_RE = /^[a-z0-9_]{3,20}$/;

export function normaliseHandle(raw: string): string {
  return raw.trim().replace(/^@/, "").toLowerCase();
}

export function suggestHandle(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 14);
  return (base.length >= 3 ? base : "bangalorean") + "_" + Math.floor(100 + Math.random() * 900);
}

/** Local YYYY-MM-DD for an epoch-ms time. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Upcoming parties (from an hour ago on), grouped by local day, in time order. */
export function groupByDay(parties: Party[], now = Date.now()): { day: string; parties: Party[] }[] {
  const upcoming = parties.filter((p) => p.startsAt >= now - 60 * 60 * 1000).sort((a, b) => a.startsAt - b.startsAt);
  const out: { day: string; parties: Party[] }[] = [];
  for (const p of upcoming) {
    const day = dayKey(p.startsAt);
    if (out[out.length - 1]?.day === day) out[out.length - 1].parties.push(p);
    else out.push({ day, parties: [p] });
  }
  return out;
}

export function nextDays(n: number, from = new Date()): string[] {
  return Array.from({ length: n }, (_, i) => dayKey(new Date(from.getFullYear(), from.getMonth(), from.getDate() + i).getTime()));
}

export function formatDayLabel(day: string, today = dayKey(Date.now())): string {
  const d = new Date(`${day}T00:00:00`);
  const t = new Date(`${today}T00:00:00`);
  const diff = Math.round((d.getTime() - t.getTime()) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" });
}

export function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

/** Everyone on the guest list (host, invitees, anyone who replied) → their answer. */
export function guestList(p: Party): Map<string, Rsvp | "pending"> {
  const out = new Map<string, Rsvp | "pending">();
  for (const uid of new Set([p.hostUid, ...p.invitees, ...Object.keys(p.rsvps)])) {
    out.set(uid, p.rsvps[uid] ?? (uid === p.hostUid ? "going" : "pending"));
  }
  return out;
}

export function rsvpCounts(p: Party) {
  const c = { going: 0, maybe: 0, no: 0, pending: 0 };
  for (const r of guestList(p).values()) c[r]++;
  return c;
}

/** Invited (or open to me) and I haven't answered, still upcoming. */
export function needsReply(p: Party, uid: string, now = Date.now()): boolean {
  return p.hostUid !== uid && !p.rsvps[uid] && p.startsAt > now && p.invitees.includes(uid);
}

function icsDate(ms: number) {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function icsEscape(s: string) {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

/** An .ics calendar event (3 hours long) for "Add to calendar". */
export function toICS(p: Party, url: string): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//BarHudking//Parties//EN",
    "BEGIN:VEVENT",
    `UID:${p.id}@barhudking`,
    `DTSTAMP:${icsDate(Date.now())}`,
    `DTSTART:${icsDate(p.startsAt)}`,
    `DTEND:${icsDate(p.startsAt + 3 * 60 * 60 * 1000)}`,
    `SUMMARY:${icsEscape(p.title)}`,
    `LOCATION:${icsEscape([p.placeName, p.area, "Bengaluru"].filter(Boolean).join(", "))}`,
    `DESCRIPTION:${icsEscape(`${p.note ? p.note + "\n" : ""}Hosted by ${p.hostName} on BarHudking: ${url}`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

// ---------------------------------------------------------------------------
// Friends' activity: what each person shares with their friends (shared/{uid})
// ---------------------------------------------------------------------------

export interface VisitSummary {
  n: number;
  /** YYYY-MM-DD of the latest visit. */
  last: string;
  /** Latest rating given, 1–5. */
  rating: number | null;
}

export interface Tip {
  text: string;
  at: number;
}

export interface SharedActivity {
  uid: string;
  favorites: string[];
  visits: Record<string, VisitSummary>;
  tips: Record<string, Tip>;
}

export interface FriendSignal {
  saved: string[];
  been: ({ uid: string } & VisitSummary)[];
  tips: ({ uid: string } & Tip)[];
}

/** Collapse a person's own favorites and visits into what friends get to see. */
export function summariseActivity(
  favorites: { placeId: string }[],
  visits: { placeId: string; date: string; rating: number | null }[],
): Pick<SharedActivity, "favorites" | "visits"> {
  const out: Record<string, VisitSummary> = {};
  for (const v of [...visits].sort((a, b) => a.date.localeCompare(b.date))) {
    const cur = out[v.placeId];
    out[v.placeId] = { n: (cur?.n ?? 0) + 1, last: v.date, rating: v.rating ?? cur?.rating ?? null };
  }
  return { favorites: [...new Set(favorites.map((f) => f.placeId))].sort(), visits: out };
}

/** placeId → which friends saved it, have been, and left tips. */
export function buildFriendIndex(acts: SharedActivity[]): Map<string, FriendSignal> {
  const idx = new Map<string, FriendSignal>();
  const get = (id: string) => {
    let s = idx.get(id);
    if (!s) idx.set(id, (s = { saved: [], been: [], tips: [] }));
    return s;
  };
  for (const a of acts) {
    for (const id of a.favorites) get(id).saved.push(a.uid);
    for (const [id, v] of Object.entries(a.visits)) get(id).been.push({ uid: a.uid, ...v });
    for (const [id, t] of Object.entries(a.tips)) if (t?.text) get(id).tips.push({ uid: a.uid, ...t });
  }
  for (const s of idx.values()) {
    s.been.sort((x, y) => y.last.localeCompare(x.last));
    s.tips.sort((x, y) => y.at - x.at);
  }
  return idx;
}

/** How strongly friends vouch for a place, for sorting "Where your friends go". */
export function friendScore(s: FriendSignal): number {
  const people = new Set([...s.saved, ...s.been.map((b) => b.uid), ...s.tips.map((t) => t.uid)]).size;
  const loved = s.been.filter((b) => (b.rating ?? 0) >= 4).length;
  return people * 2 + loved * 1.5 + s.saved.length + s.tips.length * 0.5;
}

/** "Asha has been", "Asha and Ravi saved this", "Asha + 3 friends". */
export function friendLine(s: FriendSignal, nameOf: (uid: string) => string): string | null {
  // Name the people who have been; fall back to who saved it, then who left a tip.
  const been = [...new Set(s.been.map((b) => b.uid))];
  const people = been.length ? been : [...new Set(s.saved)];
  if (!people.length) return s.tips.length ? `${nameOf(s.tips[0].uid).split(" ")[0]} left a tip` : null;
  const first = nameOf(people[0]).split(" ")[0];
  const who = people.length === 1 ? first : people.length === 2 ? `${first} and ${nameOf(people[1]).split(" ")[0]}` : `${first} + ${people.length - 1} friends`;
  const verb = been.length ? (people.length === 1 ? "has been" : "have been") : "saved this";
  return `${who} ${verb}`;
}

export function isToday(ms: number, now = Date.now()): boolean {
  return dayKey(ms) === dayKey(now);
}

// ---------------------------------------------------------------------------
// People search (Friends tab): match as you type on name or @handle
// ---------------------------------------------------------------------------

function fold(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Rank people for a search box: @handle prefix first, then a name word
 * starting with the text, then the text anywhere. Every typed word must match.
 * A leading "@" searches handles only.
 */
export function searchPeople<T extends Pick<Profile, "uid" | "name" | "handle">>(people: T[], query: string, excludeUid?: string, limit = 12): T[] {
  const words = fold(query.replace(/^@/, "")).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const handleOnly = query.trim().startsWith("@");
  const scored: { p: T; score: number }[] = [];
  for (const p of people) {
    if (p.uid === excludeUid) continue;
    const handle = fold(p.handle ?? "");
    const name = fold(p.name);
    const nameWords = name.split(/\s+/);
    let score = 0;
    let ok = true;
    for (const w of words) {
      if (handle.startsWith(w)) score += 4;
      else if (!handleOnly && nameWords.some((n) => n.startsWith(w))) score += 3;
      else if (handle.includes(w) || (!handleOnly && name.includes(w))) score += 1;
      else {
        ok = false;
        break;
      }
    }
    if (ok) scored.push({ p, score: score + (handle === words.join("") ? 5 : 0) });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name))
    .slice(0, limit)
    .map((x) => x.p);
}

/** Around a plan's start time (3 h before to 6 h after): show who's on the way and who's there. */
export function isAroundStart(p: Pick<Party, "startsAt">, now = Date.now()): boolean {
  return now > p.startsAt - 3 * 3600000 && now < p.startsAt + 6 * 3600000;
}
