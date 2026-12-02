// Push notifications for installed BarHudking apps (standard Web Push, free).
// Called by the app after it writes something others should hear about. The
// server never trusts the client's idea of who to notify: it verifies the
// caller's Firebase ID token, re-reads the party/friendship/chat from
// Firestore, and works out the recipients itself.
//
// Env (host settings, never in the client): FIREBASE_SERVICE_ACCOUNT (JSON),
// VAPID_PRIVATE_KEY, VAPID_SUBJECT, and VITE_VAPID_PUBLIC_KEY.
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import * as webpush from "web-push";

type Kind = "party-new" | "party-update" | "party-cancel" | "party-chat" | "rsvp" | "friend-request" | "friend-accept" | "dm";

interface Body {
  kind: Kind;
  partyId?: string;
  commentId?: string;
  otherUid?: string;
  messageId?: string;
}

interface Push {
  title: string;
  body: string;
  url: string;
  tag: string;
}

function db(): Firestore {
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new HttpError(503, "Push isn't configured (FIREBASE_SERVICE_ACCOUNT missing)");
    initializeApp({ credential: cert(JSON.parse(raw)) });
  }
  return getFirestore();
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const pairId = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function when(ms: number) {
  return new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

async function nameOf(store: Firestore, uid: string) {
  const snap = await store.doc(`users/${uid}`).get();
  return (snap.get("name") as string) || "Someone";
}

/** Who to notify and what to say, after checking the caller is allowed to trigger it. */
async function plan(store: Firestore, caller: string, b: Body): Promise<{ to: string[]; push: Push }> {
  if (b.kind === "friend-request" || b.kind === "friend-accept" || b.kind === "dm") {
    const other = b.otherUid;
    if (!other || other === caller) throw new HttpError(400, "otherUid required");
    const me = await nameOf(store, caller);
    if (b.kind === "dm") {
      if (!b.messageId) throw new HttpError(400, "messageId required");
      const msg = await store.doc(`chats/${pairId(caller, other)}/messages/${b.messageId}`).get();
      if (!msg.exists || msg.get("uid") !== caller) throw new HttpError(403, "Not your message");
      return { to: [other], push: { title: me, body: clip(msg.get("text") ?? "", 140), url: `/chat/${caller}`, tag: `dm-${caller}` } };
    }
    const f = await store.doc(`friendships/${pairId(caller, other)}`).get();
    if (!f.exists) throw new HttpError(404, "No such friendship");
    if (b.kind === "friend-request") {
      if (f.get("status") !== "pending" || f.get("requester") !== caller) throw new HttpError(403, "Not your request");
      return { to: [other], push: { title: "Friend request", body: `${me} wants to be friends on BarHudking`, url: "/parties?tab=friends", tag: `friend-${caller}` } };
    }
    if (f.get("status") !== "accepted" || f.get("requester") !== other) throw new HttpError(403, "Nothing to accept");
    return { to: [other], push: { title: "New friend", body: `${me} accepted your friend request`, url: `/friend/${caller}`, tag: `friend-${caller}` } };
  }

  if (!b.partyId) throw new HttpError(400, "partyId required");
  const snap = await store.doc(`parties/${b.partyId}`).get();
  if (!snap.exists) throw new HttpError(404, "No such party");
  const p = snap.data()!;
  const audience: string[] = p.audience ?? [];
  if (!audience.includes(caller)) throw new HttpError(403, "Not your party");
  const rsvps: Record<string, string> = p.rsvps ?? {};
  const others = audience.filter((u) => u !== caller);
  const interested = others.filter((u) => rsvps[u] !== "no");
  const url = `/party/${b.partyId}`;
  const tag = `party-${b.partyId}`;
  const startsAt = p.startsAt?.toMillis?.() ?? Date.now();
  const isHost = p.hostUid === caller;

  switch (b.kind) {
    case "party-new":
      if (!isHost) throw new HttpError(403, "Only the host");
      return { to: others, push: { title: `${p.hostName || "A friend"} invited you`, body: `${p.title} · ${p.placeName}, ${when(startsAt)}`, url, tag } };
    case "party-update":
      if (!isHost) throw new HttpError(403, "Only the host");
      return { to: interested, push: { title: `Plan changed: ${p.title}`, body: `Now ${when(startsAt)} at ${p.placeName}`, url, tag } };
    case "party-cancel":
      if (!isHost) throw new HttpError(403, "Only the host");
      return { to: interested, push: { title: "Party cancelled", body: `${p.hostName || "The host"} cancelled ${p.title}`, url: "/parties", tag } };
    case "rsvp": {
      if (isHost) return { to: [], push: { title: "", body: "", url, tag } };
      const label = { going: "is going", maybe: "might come", no: "can't make it" }[rsvps[caller] ?? ""] ?? "replied";
      return { to: [p.hostUid], push: { title: p.title, body: `${await nameOf(store, caller)} ${label}`, url, tag: `${tag}-rsvp` } };
    }
    case "party-chat": {
      if (!b.commentId) throw new HttpError(400, "commentId required");
      const c = await store.doc(`parties/${b.partyId}/comments/${b.commentId}`).get();
      if (!c.exists || c.get("uid") !== caller) throw new HttpError(403, "Not your message");
      return { to: interested, push: { title: p.title, body: `${c.get("name") ?? "Someone"}: ${clip(c.get("text") ?? "", 120)}`, url, tag: `${tag}-chat` } };
    }
  }
  throw new HttpError(400, "Unknown kind");
}

/** Send to every device each recipient enabled; drop subscriptions the push service says are gone. */
async function deliver(store: Firestore, to: string[], push: Push) {
  const pub = process.env.VITE_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) throw new HttpError(503, "Push isn't configured (VAPID keys missing)");
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@example.com", pub, priv);
  const payload = JSON.stringify(push);
  let sent = 0;
  await Promise.all(
    [...new Set(to)].slice(0, 200).map(async (uid) => {
      const subs = await store.collection(`users/${uid}/push`).get();
      await Promise.all(
        subs.docs.map(async (d) => {
          try {
            await webpush.sendNotification(d.get("sub"), payload, { TTL: 6 * 3600, urgency: "high", topic: push.tag.slice(0, 32).replace(/[^\w-]/g, "") });
            sent++;
          } catch (e) {
            const code = (e as { statusCode?: number }).statusCode;
            if (code === 404 || code === 410) await d.ref.delete().catch(() => {});
          }
        }),
      );
    }),
  );
  return sent;
}

/**
 * GET /api/notify — is push configured? Reports each setting as ok/missing
 * and tries a real Firestore read, without ever echoing a secret.
 */
async function health() {
  const out: Record<string, string> = {};
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  let parsed: { project_id?: string; private_key?: string; client_email?: string } | null = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
    out.serviceAccount = !raw
      ? "missing"
      : !parsed?.private_key || !parsed.client_email
        ? "incomplete — paste the whole downloaded JSON file"
        : `ok (project ${parsed.project_id})`;
  } catch {
    out.serviceAccount = "not valid JSON — paste the whole downloaded file, from { to }";
  }
  const pub = process.env.VITE_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  out.vapidPublicKey = pub ? "ok" : "missing";
  out.vapidPrivateKey = priv ? "ok" : "missing";
  out.vapidSubject = process.env.VAPID_SUBJECT ? "ok" : "missing (optional)";
  if (pub && priv) {
    try {
      webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@example.com", pub, priv);
      out.vapidKeys = "ok";
    } catch (e) {
      out.vapidKeys = `invalid: ${(e as Error).message}`;
    }
  }
  if (out.serviceAccount.startsWith("ok")) {
    try {
      await db().collection("accounts").limit(1).get();
      out.firestore = "ok — server can read your database";
    } catch (e) {
      out.firestore = `failed: ${(e as Error).message.slice(0, 160)}`;
    }
  }
  const ready = Object.entries(out).every(([k, v]) => k === "vapidSubject" || v.startsWith("ok"));
  return { ready, ...out };
}

/** Web-standard handler shared by the Vercel and Netlify functions. */
export async function handleNotify(req: Request): Promise<Response> {
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  if (req.method === "GET") return json(200, await health());
  if (req.method !== "POST") return json(405, { error: "POST only" });
  try {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) throw new HttpError(401, "Sign in first");
    const store = db();
    const caller = (await getAuth().verifyIdToken(token)).uid;
    const body = (await req.json()) as Body;
    const { to, push } = await plan(store, caller, body);
    const sent = to.length ? await deliver(store, to, push) : 0;
    return json(200, { ok: true, recipients: to.length, sent });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return json(status, { error: (e as Error).message });
  }
}
