// Push notifications for installed BarHudking apps (standard Web Push, free).
// Called by the app after it writes something others should hear about. The
// server never trusts the client's idea of who to notify: it verifies the
// caller's Firebase ID token, re-reads the party/friendship/chat from
// Firestore, and works out the recipients itself.
//
// No firebase-admin: its dependency tree doesn't load on Vercel's runtime, and
// we only need two things — verifying ID tokens (Google's public keys, via
// jose) and reading a few documents (Firestore REST with a service-account
// token). Both are plain HTTPS.
//
// Env (host settings, never in the client): FIREBASE_SERVICE_ACCOUNT (JSON),
// VAPID_PRIVATE_KEY, VAPID_SUBJECT, and VITE_VAPID_PUBLIC_KEY.
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from "jose";
import webpush from "web-push";

type Kind = "party-new" | "party-update" | "party-cancel" | "party-chat" | "rsvp" | "friend-request" | "friend-accept" | "dm" | "group-msg" | "group-add";

interface Body {
  kind: Kind;
  partyId?: string;
  commentId?: string;
  otherUid?: string;
  messageId?: string;
  groupId?: string;
  members?: string[];
}

interface Push {
  title: string;
  body: string;
  url: string;
  tag: string;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Google auth + Firestore REST
// ---------------------------------------------------------------------------

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

function serviceAccount(): ServiceAccount {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new HttpError(503, "Push isn't configured (FIREBASE_SERVICE_ACCOUNT missing)");
  const sa = JSON.parse(raw) as ServiceAccount;
  if (!sa.project_id || !sa.client_email || !sa.private_key) throw new HttpError(503, "FIREBASE_SERVICE_ACCOUNT is incomplete");
  return sa;
}

let cachedToken: { value: string; exp: number } | null = null;

/** OAuth access token for the service account (cached for most of its hour). */
async function accessToken(sa: ServiceAccount): Promise<string> {
  if (cachedToken && cachedToken.exp > Date.now() + 60_000) return cachedToken.value;
  const key = await importPKCS8(sa.private_key, "RS256");
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/datastore" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(sa.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  const json = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !json.access_token) throw new HttpError(503, `Google auth failed: ${json.error_description ?? json.error ?? res.status}`);
  cachedToken = { value: json.access_token, exp: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return cachedToken.value;
}

const jwks = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));

/** Verify a Firebase Auth ID token and return the uid. */
async function verifyIdToken(token: string, projectId: string): Promise<string> {
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer: `https://securetoken.google.com/${projectId}`, audience: projectId });
    if (!payload.sub) throw new Error("no subject");
    return payload.sub;
  } catch {
    throw new HttpError(401, "Invalid or expired sign-in — reopen the app");
  }
}

type Fields = Record<string, unknown>;

/** Firestore REST value → plain JS (timestamps become epoch ms). */
function decode(v: Record<string, unknown>): unknown {
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("timestampValue" in v) return Date.parse(v.timestampValue as string);
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return ((v.arrayValue as { values?: Record<string, unknown>[] }).values ?? []).map(decode);
  if ("mapValue" in v) return decodeFields((v.mapValue as { fields?: Record<string, Record<string, unknown>> }).fields);
  return undefined;
}

function decodeFields(fields: Record<string, Record<string, unknown>> | undefined): Fields {
  const out: Fields = {};
  for (const [k, v] of Object.entries(fields ?? {})) out[k] = decode(v);
  return out;
}

class Store {
  private sa: ServiceAccount;
  constructor(sa: ServiceAccount) {
    this.sa = sa;
  }
  private base() {
    return `https://firestore.googleapis.com/v1/projects/${this.sa.project_id}/databases/(default)/documents`;
  }
  private async call(url: string, init: RequestInit = {}) {
    const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${await accessToken(this.sa)}`, ...(init.headers ?? {}) } });
    if (res.status === 404) return null;
    if (!res.ok) {
      // Details go to the function log, never to the caller.
      console.error("firestore", res.status, (await res.text()).slice(0, 300));
      throw new HttpError(502, "Upstream error — try again");
    }
    return res.status === 204 ? {} : ((await res.json()) as Record<string, unknown>);
  }
  /** One document's fields, or null when it doesn't exist. */
  async get(path: string): Promise<Fields | null> {
    const doc = await this.call(`${this.base()}/${path}`);
    return doc ? decodeFields(doc.fields as Record<string, Record<string, unknown>>) : null;
  }
  /** All documents in a (small) collection. */
  async list(path: string, pageSize = 100): Promise<{ name: string; data: Fields }[]> {
    const res = await this.call(`${this.base()}/${path}?pageSize=${pageSize}`);
    const docs = (res?.documents as { name: string; fields?: Record<string, Record<string, unknown>> }[]) ?? [];
    return docs.map((d) => ({ name: d.name, data: decodeFields(d.fields) }));
  }
  /** uids of the person's accepted friends (friendships where users contains uid). */
  async friendsOf(uid: string): Promise<Set<string>> {
    const res = await fetch(`${this.base()}:runQuery`, {
      method: "POST",
      headers: { authorization: `Bearer ${await accessToken(this.sa)}`, "content-type": "application/json" },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "friendships" }],
          where: { fieldFilter: { field: { fieldPath: "users" }, op: "ARRAY_CONTAINS", value: { stringValue: uid } } },
          limit: 1000,
        },
      }),
    });
    if (!res.ok) {
      console.error("friends query", res.status, (await res.text()).slice(0, 300));
      throw new HttpError(502, "Upstream error — try again");
    }
    const rows = (await res.json()) as { document?: { fields?: Record<string, Record<string, unknown>> } }[];
    const out = new Set<string>();
    for (const r of rows) {
      const d = decodeFields(r.document?.fields);
      if (d.status === "accepted") for (const u of (d.users as string[]) ?? []) if (u !== uid) out.add(u);
    }
    return out;
  }
  /** Delete by full resource name (as returned by list). */
  async remove(name: string) {
    await this.call(`https://firestore.googleapis.com/v1/${name}`, { method: "DELETE" });
  }
}

// ---------------------------------------------------------------------------
// Who to notify
// ---------------------------------------------------------------------------

const pairId = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const str = (v: unknown) => (typeof v === "string" ? v : "");

function when(ms: number) {
  return new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

async function nameOf(store: Store, uid: string) {
  return str((await store.get(`users/${uid}`))?.name) || "Someone";
}

/** Who to notify and what to say, after checking the caller is allowed to trigger it. */
async function plan(store: Store, caller: string, b: Body): Promise<{ to: string[]; push: Push }> {
  if (b.kind === "group-msg" || b.kind === "group-add") {
    if (!b.groupId || b.groupId.includes("/")) throw new HttpError(400, "groupId required");
    const g = await store.get(`groups/${b.groupId}`);
    if (!g) throw new HttpError(404, "No such group");
    const members = (g.members as string[]) ?? [];
    if (!members.includes(caller)) throw new HttpError(403, "Not your group");
    const others = members.filter((u) => u !== caller);
    const name = str(g.name) || "Your group";
    const url = `/group/${b.groupId}`;
    if (b.kind === "group-add") {
      if (!((g.admins as string[]) ?? []).includes(caller)) throw new HttpError(403, "Only admins add people");
      // Being added by a stranger never buzzes your phone (anti-spam).
      const friends = await store.friendsOf(caller);
      const to = (b.members?.length ? others.filter((u) => b.members!.includes(u)) : others).filter((u) => friends.has(u));
      return { to, push: { title: name, body: `${await nameOf(store, caller)} added you to the group`, url, tag: `group-${b.groupId}-add` } };
    }
    if (!b.messageId || b.messageId.includes("/")) throw new HttpError(400, "messageId required");
    const m = await store.get(`groups/${b.groupId}/messages/${b.messageId}`);
    if (!m || m.uid !== caller) throw new HttpError(403, "Not your message");
    const who = (str(m.name) || "Someone").split(" ")[0];
    const body = m.kind === "poll" ? `${who} started a poll: ${clip(str(m.text), 100)}` : m.kind === "place" ? `${who} shared ${str(m.text)}` : m.kind === "bill" ? `${who} added a bill: ${str(m.text)}` : `${who}: ${clip(str(m.text), 120)}`;
    return { to: others, push: { title: name, body, url, tag: `group-${b.groupId}` } };
  }

  if (b.kind === "friend-request" || b.kind === "friend-accept" || b.kind === "dm") {
    const other = b.otherUid;
    if (!other || other === caller || other.includes("/")) throw new HttpError(400, "otherUid required");
    const me = await nameOf(store, caller);
    if (b.kind === "dm") {
      if (!b.messageId || b.messageId.includes("/")) throw new HttpError(400, "messageId required");
      const msg = await store.get(`chats/${pairId(caller, other)}/messages/${b.messageId}`);
      if (!msg || msg.uid !== caller) throw new HttpError(403, "Not your message");
      return { to: [other], push: { title: me, body: clip(str(msg.text), 140), url: `/chat/${caller}`, tag: `dm-${caller}` } };
    }
    const f = await store.get(`friendships/${pairId(caller, other)}`);
    if (!f) throw new HttpError(404, "No such friendship");
    if (b.kind === "friend-request") {
      if (f.status !== "pending" || f.requester !== caller) throw new HttpError(403, "Not your request");
      return { to: [other], push: { title: "Friend request", body: `${me} wants to be friends on BarHudking`, url: "/parties?tab=friends", tag: `friend-${caller}` } };
    }
    if (f.status !== "accepted" || f.requester !== other) throw new HttpError(403, "Nothing to accept");
    return { to: [other], push: { title: "New friend", body: `${me} accepted your friend request`, url: `/friend/${caller}`, tag: `friend-${caller}` } };
  }

  if (!b.partyId || b.partyId.includes("/")) throw new HttpError(400, "partyId required");
  const p = await store.get(`parties/${b.partyId}`);
  if (!p) throw new HttpError(404, "No such party");
  const audience = (p.audience as string[]) ?? [];
  if (!audience.includes(caller)) throw new HttpError(403, "Not your party");
  const rsvps = (p.rsvps as Record<string, string>) ?? {};
  const others = audience.filter((u) => u !== caller);
  const interested = others.filter((u) => rsvps[u] !== "no");
  const url = `/party/${b.partyId}`;
  const tag = `party-${b.partyId}`;
  const startsAt = typeof p.startsAt === "number" ? p.startsAt : Date.now();
  const isHost = p.hostUid === caller;
  const title = str(p.title);
  const place = str(p.placeName);
  const host = str(p.hostName);

  switch (b.kind) {
    case "party-new": {
      if (!isHost) throw new HttpError(403, "Only the host");
      // Invites only notify the host's friends: a stranger can't spam you by listing your uid.
      const friends = await store.friendsOf(caller);
      return { to: others.filter((u) => friends.has(u)), push: { title: `${host || "A friend"} invited you`, body: `${title} · ${place}, ${when(startsAt)}`, url, tag } };
    }
    case "party-update":
      if (!isHost) throw new HttpError(403, "Only the host");
      return { to: interested, push: { title: `Plan changed: ${title}`, body: `Now ${when(startsAt)} at ${place}`, url, tag } };
    case "party-cancel":
      if (!isHost) throw new HttpError(403, "Only the host");
      return { to: interested, push: { title: "Party cancelled", body: `${host || "The host"} cancelled ${title}`, url: "/parties", tag } };
    case "rsvp": {
      if (isHost) return { to: [], push: { title: "", body: "", url, tag } };
      const label = { going: "is going", maybe: "might come", no: "can't make it" }[rsvps[caller] ?? ""] ?? "replied";
      return { to: [str(p.hostUid)], push: { title, body: `${await nameOf(store, caller)} ${label}`, url, tag: `${tag}-rsvp` } };
    }
    case "party-chat": {
      if (!b.commentId || b.commentId.includes("/")) throw new HttpError(400, "commentId required");
      const c = await store.get(`parties/${b.partyId}/comments/${b.commentId}`);
      if (!c || c.uid !== caller) throw new HttpError(403, "Not your message");
      return { to: interested, push: { title, body: `${str(c.name) || "Someone"}: ${clip(str(c.text), 120)}`, url, tag: `${tag}-chat` } };
    }
  }
  throw new HttpError(400, "Unknown kind");
}

function vapid() {
  const pub = process.env.VITE_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) throw new HttpError(503, "Push isn't configured (VAPID keys missing)");
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@example.com", pub, priv);
}

/** Send to every device each recipient enabled; drop subscriptions the push service says are gone. */
async function deliver(store: Store, to: string[], push: Push) {
  vapid();
  const payload = JSON.stringify(push);
  let sent = 0;
  await Promise.all(
    [...new Set(to)]
      .filter((u) => u && !u.includes("/"))
      .slice(0, 200)
      .map(async (uid) => {
        const subs = await store.list(`users/${uid}/push`, 20);
        await Promise.all(
          subs.map(async (d) => {
            try {
              await webpush.sendNotification(d.data.sub as webpush.PushSubscription, payload, {
                TTL: 6 * 3600,
                urgency: "high",
                topic: push.tag.replace(/[^\w-]/g, "").slice(0, 32),
              });
              sent++;
            } catch (e) {
              const code = (e as { statusCode?: number }).statusCode;
              if (code === 404 || code === 410) await store.remove(d.name).catch(() => {});
            }
          }),
        );
      }),
  );
  return sent;
}

// ---------------------------------------------------------------------------
// Rate limiting (free, in memory). Each warm function instance keeps a sliding
// one-minute window per IP and per signed-in person. It's best effort — a cold
// start resets it — but it stops a single client hammering the endpoint, which
// is what a WAF rate rule would do for us on a paid plan.
// ---------------------------------------------------------------------------

const WINDOW_MS = 60_000;
export const LIMITS = { ip: 60, user: 30 };
const hits = new Map<string, number[]>();

/** Record one hit for key; true when it's over max in the last minute. */
export function limited(key: string, max: number, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => t > now - WINDOW_MS);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => t > now - WINDOW_MS)) hits.delete(k);
  return recent.length > max;
}

function clientIp(req: Request) {
  return (req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? req.headers.get("x-nf-client-connection-ip") ?? "unknown").trim();
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

/**
 * GET /api/notify — is push configured? Reports each setting as ok/missing
 * and tries a real Firestore read, without ever echoing a secret.
 */
async function health() {
  const out: Record<string, string> = {};
  let sa: ServiceAccount | null = null;
  try {
    sa = serviceAccount();
    out.serviceAccount = `ok (project ${sa.project_id})`;
  } catch (e) {
    out.serviceAccount =
      e instanceof SyntaxError ? "not valid JSON — paste the whole downloaded file, from { to }" : (e as Error).message.includes("missing") ? "missing" : (e as Error).message;
  }
  out.vapidPublicKey = process.env.VITE_VAPID_PUBLIC_KEY ? "ok" : "missing";
  out.vapidPrivateKey = process.env.VAPID_PRIVATE_KEY ? "ok" : "missing";
  out.vapidSubject = process.env.VAPID_SUBJECT ? "ok" : "missing (optional)";
  if (process.env.VITE_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    try {
      vapid();
      out.vapidKeys = "ok";
    } catch (e) {
      out.vapidKeys = `invalid: ${(e as Error).message}`;
    }
  }
  if (sa) {
    try {
      await new Store(sa).list("accounts", 1);
      out.firestore = "ok — server can read your database";
    } catch (e) {
      out.firestore = `failed: ${(e as Error).message.slice(0, 200)}`;
    }
  }
  const ready = Object.entries(out).every(([k, v]) => k === "vapidSubject" || v.startsWith("ok"));
  return { ready, ...out };
}

/** Web-standard handler shared by the Vercel and Netlify functions. */
export async function handleNotify(req: Request): Promise<Response> {
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  if (req.method === "GET") return json(200, await health());
  if (req.method !== "POST") return json(405, { error: "POST only" });
  if (limited(`ip:${clientIp(req)}`, LIMITS.ip)) return json(429, { error: "Too many requests — slow down" });
  try {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) throw new HttpError(401, "Sign in first");
    const sa = serviceAccount();
    const caller = await verifyIdToken(token, sa.project_id);
    if (limited(`uid:${caller}`, LIMITS.user)) throw new HttpError(429, "Too many requests — slow down");
    const store = new Store(sa);
    const text = await req.text();
    if (text.length > 4000) throw new HttpError(413, "Request too large");
    let body: Body;
    try {
      body = JSON.parse(text) as Body;
    } catch {
      throw new HttpError(400, "Bad request");
    }
    const { to, push } = await plan(store, caller, body);
    const sent = to.length ? await deliver(store, to, push) : 0;
    return json(200, { ok: true, recipients: to.length, sent });
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    // Unexpected: log the detail, tell the caller nothing about our internals.
    console.error("notify", e);
    return json(500, { error: "Something went wrong" });
  }
}
