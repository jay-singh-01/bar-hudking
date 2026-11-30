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
}

export interface Profile {
  uid: string;
  name: string;
  handle: string | null;
  photo: string | null;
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
