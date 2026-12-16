// Firebase: Google sign-in, profiles + @handles, friends, parties and
// cross-device sync of the local store. Loaded lazily (see firebase.ts) and
// only when the web config is present. Data model + rules: firestore.rules.
import { initializeApp } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  onAuthStateChanged,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  signInWithEmailAndPassword,
  updateProfile,
  signInWithEmailLink,
  signInWithPopup,
  signInWithRedirect,
  signOut as fbSignOut,
} from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type Unsubscribe,
} from "firebase/firestore";
import { firebaseConfig } from "./firebase";
import type { Offer, PlaceEvent } from "./crew";
import { refreshPush } from "./push";
import {
  buildFriendIndex,
  HANDLE_RE,
  normaliseHandle,
  pairId,
  summariseActivity,
  type Party,
  type Profile,
  type Rsvp,
  type SharedActivity,
  type Tip,
} from "./partyUtils";
import { getShareActivity, getSocial, notify, setSocial, setSyncPhase, type ChatThread, type GroupThread } from "./socialState";
import { clearUserData, coerceUserData, getUserData, live, mergeUserData, onLocalChange, replaceUserData, setProfileName } from "./store";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let uid: string | null = null;
let unsubs: Unsubscribe[] = [];
const profileCache = new Map<string, Profile>();

function toProfile(id: string, d: DocumentData | undefined): Profile {
  return { uid: id, name: d?.name || "Someone", handle: d?.handle ?? null, photo: d?.photo ?? null, upi: d?.upi ?? null };
}

function toParty(id: string, d: DocumentData): Party {
  return {
    id,
    hostUid: d.hostUid,
    hostName: d.hostName ?? "",
    title: d.title ?? "",
    placeId: d.placeId ?? "",
    placeName: d.placeName ?? "",
    area: d.area ?? null,
    startsAt: d.startsAt?.toMillis?.() ?? 0,
    note: d.note ?? "",
    invitees: d.invitees ?? [],
    audience: d.audience ?? [],
    rsvps: d.rsvps ?? {},
    openToFriends: !!d.openToFriends,
    createdAt: d.createdAt?.toMillis?.() ?? Date.now(),
    lastCommentAt: d.lastCommentAt?.toMillis?.() ?? null,
    lastCommentBy: d.lastCommentBy ?? null,
    arrivals: d.arrivals ?? {},
  };
}

function me(): string {
  if (!uid) throw new Error("Sign in first");
  return uid;
}

/** Firebase error codes → something a person can read. */
export function friendlyError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? "";
  if (code.includes("permission-denied"))
    return "Firebase blocked this. If you own the app, publish the latest firestore.rules (Firebase console → Firestore → Rules).";
  if (code.includes("unavailable") || code.includes("network")) return "You're offline — try again in a moment.";
  if (code.includes("unauthorized-domain") || code.includes("unauthorized-continue-uri"))
    return "This site isn't allowed to sign in yet (add it under Firebase Auth → Settings → Authorized domains).";
  if (code.includes("operation-not-allowed"))
    return "Email sign-in isn't switched on yet (Firebase console → Authentication → Sign-in method → Email/Password → Email link).";
  if (code.includes("invalid-email")) return "That email address doesn't look right.";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) return "Wrong email or password.";
  if (code.includes("email-already-in-use")) return "There's already an account with that email — sign in instead.";
  if (code.includes("requires-recent-login")) return "For your safety, sign out and sign in again, then try once more.";
  if (code.includes("weak-password")) return "Use a password with at least 6 characters.";
  if (code.includes("missing-password")) return "Enter your password.";
  if (code.includes("invalid-action-code") || code.includes("expired-action-code")) return "That sign-in link has expired or was already used — ask for a new one.";
  if (code.includes("quota-exceeded") || code.includes("too-many-requests")) return "Too many sign-in emails today — try again later, or continue with Google.";
  return (e as Error)?.message || "Something went wrong";
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

let pushTimer: ReturnType<typeof setTimeout> | undefined;

export function start() {
  getRedirectResult(auth).catch(() => {});
  void finishEmailLink();
  void loadCommunity();
  onAuthStateChanged(auth, (user) => {
    stopListeners();
    if (!user) {
      uid = null;
      lastPublished = "";
      setSocial({
        status: "signed-out",
        email: null,
        me: null,
        friends: [],
        incoming: [],
        outgoing: [],
        parties: [],
        partiesLoaded: false,
        friendActs: {},
        friendIndex: new Map(),
        myTips: {},
        chats: [],
        groups: [],
      });
      setSyncPhase({ phase: "signed-out" });
      return;
    }
    uid = user.uid;
    setSocial({ status: "signed-in", email: user.email });
    void recordAccount(user.uid, user.email, user.displayName, user.photoURL, user.metadata.creationTime, user.metadata.lastSignInTime, user.providerData[0]?.providerId);
    listen(user.uid, user.displayName || nameFromEmail(user.email), user.photoURL);
    void syncNow().then(() => publishActivity());
    void refreshPush();
  });
  onLocalChange(() => {
    if (!uid) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void syncNow().then(() => publishActivity()), 1500);
  });
  window.addEventListener("online", () => void syncNow());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
  });
}

export async function signIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
    if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
      await signInWithRedirect(auth, provider);
      return;
    }
    throw new Error(friendlyError(e));
  }
}

export async function signOut(clearDevice: boolean) {
  stopListeners();
  await fbSignOut(auth);
  if (clearDevice) clearUserData();
}

// ---------------------------------------------------------------------------
// Live listeners: my profile, my friendships, parties I can see
// ---------------------------------------------------------------------------

function stopListeners() {
  unsubs.forEach((u) => u());
  unsubs = [];
  friendUnsubs.forEach((u) => u());
  friendUnsubs.clear();
}

function listen(myUid: string, displayName: string | null, photo: string | null) {
  listenChats(myUid);
  listenGroups(myUid);
  let creating = false;
  unsubs.push(
    onSnapshot(doc(db, "users", myUid), (snap) => {
      if (snap.exists()) {
        const p = toProfile(myUid, snap.data());
        profileCache.set(myUid, p);
        setSocial({ me: p });
        return;
      }
      if (creating) return;
      creating = true;
      const name = (getUserData().profile.name || displayName || "Friend").slice(0, 40);
      setDoc(doc(db, "users", myUid), { name, handle: null, photo, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }).catch(
        (e) => console.warn("profile", e),
      );
    }),
  );

  unsubs.push(
    onSnapshot(doc(db, "shared", myUid), (snap) => setSocial({ myTips: (snap.data()?.tips as Record<string, Tip>) ?? {} }), () => {}),
  );

  let firstFriends = true;
  unsubs.push(
    onSnapshot(query(collection(db, "friendships"), where("users", "array-contains", myUid)), async (snap) => {
      if (!firstFriends) {
        for (const ch of snap.docChanges()) {
          const r = ch.doc.data();
          if (ch.type === "added" && r.status === "pending" && r.requester !== myUid) {
            const p = (await getProfiles([r.requester])).get(r.requester);
            notify("Friend request", `${p?.name ?? "Someone"} wants to be friends`, "/parties?tab=friends");
          }
        }
      }
      firstFriends = false;
      const rows = snap.docs.map((d) => d.data());
      const other = (r: DocumentData) => (r.users as string[]).find((u) => u !== myUid)!;
      const profiles = await getProfiles(rows.map(other));
      const pick = (f: (r: DocumentData) => boolean) =>
        rows
          .filter(f)
          .map((r) => profiles.get(other(r)))
          .filter((p): p is Profile => !!p)
          .sort((a, b) => a.name.localeCompare(b.name));
      setSocial({
        friends: pick((r) => r.status === "accepted"),
        incoming: pick((r) => r.status === "pending" && r.requester !== myUid),
        outgoing: pick((r) => r.status === "pending" && r.requester === myUid),
      });
      followFriends(rows.filter((r) => r.status === "accepted").map(other));
    }),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, "parties"), where("audience", "array-contains", myUid)),
      (snap) => {
        const parties = snap.docs.map((d) => toParty(d.id, d.data())).sort((a, b) => a.startsAt - b.startsAt);
        const before = new Map(getSocial().parties.map((p) => [p.id, p]));
        if (getSocial().partiesLoaded) {
          for (const p of parties) {
            const old = before.get(p.id);
            if (!old && p.hostUid !== myUid && p.startsAt > Date.now()) notify(p.hostName || "New party", `${p.title} · ${p.placeName}`, `/party/${p.id}`);
            else if (old && p.lastCommentAt && p.lastCommentAt !== old.lastCommentAt && p.lastCommentBy !== myUid)
              notify(p.title, "New message in the party chat", `/party/${p.id}`);
          }
        }
        setSocial({ parties, partiesLoaded: true });
      },
      () => setSocial({ partiesLoaded: true }),
    ),
  );
}

/** Public profiles by uid, cached for the session. */
export async function getProfiles(uids: string[]): Promise<Map<string, Profile>> {
  const missing = [...new Set(uids)].filter((u) => !profileCache.has(u));
  for (let i = 0; i < missing.length; i += 10) {
    const chunk = missing.slice(i, i + 10);
    try {
      const snap = await getDocs(query(collection(db, "users"), where(documentId(), "in", chunk)));
      snap.docs.forEach((d) => profileCache.set(d.id, toProfile(d.id, d.data())));
    } catch (e) {
      console.warn("profiles", e);
    }
  }
  return new Map(uids.filter((u) => profileCache.has(u)).map((u) => [u, profileCache.get(u)!]));
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

export async function setMyName(name: string) {
  const clean = name.trim().slice(0, 40);
  if (!clean) return;
  setProfileName(clean);
  await setDoc(doc(db, "users", me()), { name: clean, updatedAt: serverTimestamp() }, { merge: true });
}

/** Claims @handle (unique across everyone) and releases the old one. */
export async function claimHandle(raw: string) {
  const h = normaliseHandle(raw);
  if (!HANDLE_RE.test(h)) throw new Error("Use 3–20 lowercase letters, numbers or _");
  const my = me();
  await runTransaction(db, async (tx) => {
    const hRef = doc(db, "handles", h);
    const uRef = doc(db, "users", my);
    const [hs, us] = await Promise.all([tx.get(hRef), tx.get(uRef)]);
    if (hs.exists() && hs.data().uid !== my) throw new Error(`@${h} is taken — try another`);
    const old = us.data()?.handle as string | null | undefined;
    if (old === h) return;
    if (old) tx.delete(doc(db, "handles", old));
    if (!hs.exists()) tx.set(hRef, { uid: my });
    tx.set(uRef, { handle: h, updatedAt: serverTimestamp() }, { merge: true });
  });
}

export async function profileByHandle(raw: string): Promise<Profile | null> {
  const h = normaliseHandle(raw);
  if (!HANDLE_RE.test(h)) return null;
  const hs = await getDoc(doc(db, "handles", h));
  if (!hs.exists()) return null;
  const other = hs.data().uid as string;
  return (await getProfiles([other])).get(other) ?? { uid: other, name: `@${h}`, handle: h, photo: null };
}

// ---------------------------------------------------------------------------
// Friends
// ---------------------------------------------------------------------------

export type FriendResult = "sent" | "accepted" | "already-friends" | "already-sent";

export async function addFriend(otherUid: string): Promise<FriendResult> {
  const my = me();
  if (otherUid === my) throw new Error("That's you!");
  const ref = doc(db, "friendships", pairId(my, otherUid));
  const snap = await getDoc(ref);
  if (snap.exists()) {
    const d = snap.data();
    if (d.status === "accepted") return "already-friends";
    if (d.requester === my) return "already-sent";
    await updateDoc(ref, { status: "accepted", updatedAt: serverTimestamp() });
    ping({ kind: "friend-accept", otherUid });
    return "accepted";
  }
  await setDoc(ref, {
    users: [my, otherUid].sort(),
    requester: my,
    status: "pending",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  ping({ kind: "friend-request", otherUid });
  return "sent";
}

export async function addFriendByHandle(raw: string): Promise<{ profile: Profile; result: FriendResult }> {
  const profile = await profileByHandle(raw);
  if (!profile) throw new Error(`No one goes by @${normaliseHandle(raw)} yet`);
  return { profile, result: await addFriend(profile.uid) };
}

export async function acceptFriend(otherUid: string) {
  await updateDoc(doc(db, "friendships", pairId(me(), otherUid)), { status: "accepted", updatedAt: serverTimestamp() });
  ping({ kind: "friend-accept", otherUid });
}

/** Unfriend, decline a request or cancel one I sent. */
export async function removeFriend(otherUid: string) {
  await deleteDoc(doc(db, "friendships", pairId(me(), otherUid)));
}

// ---------------------------------------------------------------------------
// Parties
// ---------------------------------------------------------------------------

export interface NewParty {
  title: string;
  placeId: string;
  placeName: string;
  area: string | null;
  startsAt: number;
  note: string;
  invitees: string[];
  openToFriends: boolean;
}

export async function createParty(p: NewParty): Promise<string> {
  const my = me();
  const s = getSocial();
  const invitees = [...new Set(p.invitees)].filter((u) => u !== my);
  const audience = [...new Set([my, ...invitees, ...(p.openToFriends ? s.friends.map((f) => f.uid) : [])])].slice(0, 200);
  const ref = await addDoc(collection(db, "parties"), {
    hostUid: my,
    hostName: (s.me?.name ?? "Someone").slice(0, 40),
    title: p.title.trim().slice(0, 80),
    placeId: p.placeId,
    placeName: p.placeName.slice(0, 120),
    area: p.area,
    startsAt: Timestamp.fromMillis(p.startsAt),
    note: p.note.trim().slice(0, 500),
    invitees,
    audience,
    openToFriends: p.openToFriends,
    rsvps: { [my]: "going" },
    createdAt: serverTimestamp(),
  });
  if (audience.length > 1) ping({ kind: "party-new", partyId: ref.id });
  return ref.id;
}

export async function setRsvp(partyId: string, rsvp: Rsvp) {
  await updateDoc(doc(db, "parties", partyId), { [`rsvps.${me()}`]: rsvp });
  ping({ kind: "rsvp", partyId });
}

export async function deleteParty(partyId: string) {
  // Chat messages are permanent; once the party is gone nobody can open them.
  await ping({ kind: "party-cancel", partyId });
  await deleteDoc(doc(db, "parties", partyId));
}

/** Take myself off a party's guest list (an invite I don't want). */
export async function leaveParty(partyId: string) {
  const my = me();
  const p = getSocial().parties.find((x) => x.id === partyId) ?? (await fetchParty(partyId));
  if (!p || p.hostUid === my) return;
  await updateDoc(doc(db, "parties", partyId), {
    audience: p.audience.filter((u) => u !== my),
    invitees: p.invitees.filter((u) => u !== my),
    [`rsvps.${my}`]: deleteField(),
  });
}

/** One party by id (for links); null when it's gone or I'm not in its audience. */
export async function fetchParty(partyId: string): Promise<Party | null> {
  try {
    const snap = await getDoc(doc(db, "parties", partyId));
    return snap.exists() ? toParty(snap.id, snap.data()) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Sync of the local store (favorites, visits, notes, lists…) to
// users/{uid}/private/data. Record-level last-write-wins, so it's safe to run
// any time, from any device, in any order.
// ---------------------------------------------------------------------------

let running: Promise<void> | null = null;
let again = false;

export function syncNow(): Promise<void> {
  if (!uid) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      const my = uid;
      if (!my) return;
      if (!navigator.onLine) {
        setSyncPhase({ phase: "offline" });
        return;
      }
      setSyncPhase({ phase: "syncing", error: null });
      try {
        const ref = doc(db, "users", my, "private", "data");
        const snap = await getDoc(ref);
        const raw = snap.exists() ? (snap.data().json as string | undefined) : undefined;
        const remote = raw ? coerceUserData(JSON.parse(raw)) : null;
        const merged = remote ? mergeUserData(getUserData(), remote) : getUserData();
        replaceUserData(merged);
        await setDoc(ref, { json: JSON.stringify(merged), updatedAt: serverTimestamp() });
        setSyncPhase({ phase: "synced", lastSyncedAt: Date.now() });
      } catch (e) {
        setSyncPhase({ phase: "error", error: friendlyError(e) });
        return;
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

// ---------------------------------------------------------------------------
// Friends' activity: shared/{uid} holds what a person shows their friends —
// saved places, a visit summary (count, last date, rating) and tips. Private
// notes and spend never leave the device. Rules: only friends can read it.
// ---------------------------------------------------------------------------

const friendUnsubs = new Map<string, Unsubscribe>();
let lastPublished = "";

function toActivity(id: string, d: DocumentData | undefined): SharedActivity {
  return { uid: id, favorites: d?.favorites ?? [], visits: d?.visits ?? {}, tips: d?.tips ?? {} };
}

function rebuildFriendIndex(acts: Record<string, SharedActivity>) {
  setSocial({ friendActs: acts, friendIndex: buildFriendIndex(Object.values(acts)) });
}

/** Keep a live listener on each friend's shared activity (a handful of reads per session). */
function followFriends(uids: string[]) {
  const want = new Set(uids);
  let acts = { ...getSocial().friendActs };
  for (const [u, unsub] of friendUnsubs) {
    if (want.has(u)) continue;
    unsub();
    friendUnsubs.delete(u);
    delete acts[u];
  }
  rebuildFriendIndex(acts);
  for (const u of want) {
    if (friendUnsubs.has(u)) continue;
    friendUnsubs.set(
      u,
      onSnapshot(
        doc(db, "shared", u),
        (snap) => {
          acts = { ...getSocial().friendActs, [u]: toActivity(u, snap.data()) };
          rebuildFriendIndex(acts);
        },
        () => {},
      ),
    );
  }
}

/** Publish my saves + visit summary if they changed (or `force`, e.g. after toggling sharing). */
export async function publishActivity(force = false) {
  const my = uid;
  if (!my) return;
  const d = getUserData();
  const summary = getShareActivity() ? summariseActivity(live(d.favorites), live(d.visits)) : { favorites: [], visits: {} };
  const json = JSON.stringify(summary);
  if (!force && json === lastPublished) return;
  try {
    await setDoc(doc(db, "shared", my), { ...summary, updatedAt: serverTimestamp() }, { mergeFields: ["favorites", "visits", "updatedAt"] });
    lastPublished = json;
  } catch (e) {
    console.warn("publish", e);
  }
}

/** Leave (or clear, with empty text) a tip about a place for my friends. */
export async function setTip(placeId: string, text: string) {
  const clean = text.trim().slice(0, 280);
  await setDoc(
    doc(db, "shared", me()),
    { tips: { [placeId]: clean ? { text: clean, at: Date.now() } : deleteField() }, updatedAt: serverTimestamp() },
    { merge: true },
  );
}

// ---------------------------------------------------------------------------
// Party chat: parties/{id}/comments
// ---------------------------------------------------------------------------

/** Extra payload on a chat message: a shared place or a group bill. */
export interface Attachment {
  kind?: "text" | "place" | "bill" | "poll";
  placeId?: string;
  billId?: string;
  pollId?: string;
}

export interface Comment extends Attachment {
  id: string;
  uid: string;
  name: string;
  photo: string | null;
  text: string;
  at: number;
}

function attachment(c: DocumentData): Attachment {
  if (c.kind === "place" && typeof c.placeId === "string") return { kind: "place", placeId: c.placeId };
  if (c.kind === "bill" && typeof c.billId === "string") return { kind: "bill", billId: c.billId };
  if (c.kind === "poll" && typeof c.pollId === "string") return { kind: "poll", pollId: c.pollId };
  return {};
}

export function listenComments(partyId: string, cb: (c: Comment[]) => void): () => void {
  return onSnapshot(
    query(collection(db, "parties", partyId, "comments"), orderBy("createdAt", "asc"), limit(200)),
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const c = d.data({ serverTimestamps: "estimate" });
          return { id: d.id, uid: c.uid, name: c.name ?? "Someone", photo: c.photo ?? null, text: c.text ?? "", at: c.createdAt?.toMillis?.() ?? Date.now(), ...attachment(c) };
        }),
      ),
    () => cb([]),
  );
}

export async function addComment(partyId: string, text: string) {
  const my = me();
  const clean = text.trim().slice(0, 500);
  if (!clean) return;
  const profile = getSocial().me;
  const ref = await addDoc(collection(db, "parties", partyId, "comments"), {
    uid: my,
    name: profile?.name ?? "Someone",
    photo: profile?.photo ?? null,
    text: clean,
    createdAt: serverTimestamp(),
  });
  await updateDoc(doc(db, "parties", partyId), { lastCommentAt: serverTimestamp(), lastCommentBy: my }).catch(() => {});
  ping({ kind: "party-chat", partyId, commentId: ref.id });
}

/** Host edits: place, time, details and guest list. Anyone who already replied stays in. */
export async function updateParty(partyId: string, p: NewParty) {
  const my = me();
  const s = getSocial();
  const existing = s.parties.find((x) => x.id === partyId);
  const invitees = [...new Set(p.invitees)].filter((u) => u !== my);
  const audience = [
    ...new Set([my, ...invitees, ...Object.keys(existing?.rsvps ?? {}), ...(p.openToFriends ? s.friends.map((f) => f.uid) : [])]),
  ].slice(0, 200);
  await updateDoc(doc(db, "parties", partyId), {
    title: p.title.trim().slice(0, 80),
    placeId: p.placeId,
    placeName: p.placeName.slice(0, 120),
    area: p.area,
    startsAt: Timestamp.fromMillis(p.startsAt),
    note: p.note.trim().slice(0, 500),
    invitees,
    audience,
    openToFriends: p.openToFriends,
  });
  ping({ kind: "party-update", partyId });
}

// ---------------------------------------------------------------------------
// Push: ask the server (/api/notify) to tell the right people. Fire-and-forget;
// the server re-checks everything, so a failure here never blocks the action.
// ---------------------------------------------------------------------------

type PingBody =
  | { kind: "party-new" | "party-update" | "party-cancel" | "rsvp"; partyId: string }
  | { kind: "party-chat"; partyId: string; commentId: string }
  | { kind: "friend-request" | "friend-accept"; otherUid: string }
  | { kind: "dm"; otherUid: string; messageId: string }
  | { kind: "group-msg"; groupId: string; messageId: string }
  | { kind: "group-add"; groupId: string; members?: string[] };

export async function ping(body: PingBody): Promise<void> {
  try {
    const token = await auth.currentUser?.getIdToken();
    if (!token) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    await fetch("/api/notify", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: ctl.signal,
    }).finally(() => clearTimeout(timer));
  } catch {
    // Offline or push not configured on the host: in-app alerts still work.
  }
}

async function subId(endpoint: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)));
  return [...bytes.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Remember this device's push subscription so the server can reach it. */
export async function savePushSub(sub: PushSubscriptionJSON) {
  if (!sub.endpoint) return;
  await setDoc(doc(db, "users", me(), "push", await subId(sub.endpoint)), {
    sub,
    ua: navigator.userAgent.slice(0, 200),
    at: serverTimestamp(),
  });
  await setDoc(doc(db, "accounts", me()), { pushOn: true }, { merge: true }).catch(() => {});
}

export async function removePushSub(endpoint: string) {
  if (!uid) return;
  await deleteDoc(doc(db, "users", uid, "push", await subId(endpoint))).catch(() => {});
}

// ---------------------------------------------------------------------------
// Admin directory: accounts/{uid} — written by each person on sign-in, readable
// only by them and the app owner (see isAdmin() in firestore.rules).
// ---------------------------------------------------------------------------

let accountRecorded = false;

async function recordAccount(myUid: string, email: string | null, name: string | null, photo: string | null, created?: string, lastSignIn?: string, method?: string) {
  if (accountRecorded) return;
  accountRecorded = true;
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  const ua = navigator.userAgent;
  const platform = /android/i.test(ua) ? "Android" : /iphone|ipad|ipod/i.test(ua) ? "iOS" : /mac/i.test(ua) ? "Mac" : /windows/i.test(ua) ? "Windows" : "Other";
  await setDoc(
    doc(db, "accounts", myUid),
    {
      email: email ?? null,
      name: (name || "").slice(0, 40),
      photo: photo ?? null,
      createdAt: created ? Timestamp.fromDate(new Date(created)) : serverTimestamp(),
      lastSeenAt: serverTimestamp(),
      // Sign-in log (O-01 style): when and how this account last signed in.
      ...(lastSignIn ? { lastSignInAt: Timestamp.fromDate(new Date(lastSignIn)) } : {}),
      signInMethod: method === "google.com" ? "Google" : method === "password" ? "Email" : (method ?? "").slice(0, 20),
      installed: standalone,
      platform,
    },
    { merge: true },
  ).catch((e) => console.warn("account", e));
}

export interface AdminAccount {
  uid: string;
  email: string | null;
  name: string;
  photo: string | null;
  createdAt: number | null;
  lastSeenAt: number | null;
  installed: boolean;
  pushOn: boolean;
  platform: string;
  lastSignInAt: number | null;
  signInMethod: string;
}

export interface AdminData {
  accounts: AdminAccount[];
  profiles: Map<string, Profile>;
  parties: Party[];
  friendships: { users: string[]; status: string }[];
}

export async function loadAdminData(): Promise<AdminData> {
  const [acc, users, parties, friends] = await Promise.all([
    getDocs(collection(db, "accounts")),
    getDocs(collection(db, "users")),
    getDocs(collection(db, "parties")),
    getDocs(collection(db, "friendships")),
  ]);
  const ms = (v: unknown) => (v as { toMillis?: () => number } | undefined)?.toMillis?.() ?? null;
  return {
    accounts: acc.docs.map((d) => {
      const x = d.data();
      return {
        uid: d.id,
        email: x.email ?? null,
        name: x.name ?? "",
        photo: x.photo ?? null,
        createdAt: ms(x.createdAt),
        lastSeenAt: ms(x.lastSeenAt),
        installed: !!x.installed,
        pushOn: !!x.pushOn,
        platform: x.platform ?? "",
        lastSignInAt: ms(x.lastSignInAt),
        signInMethod: x.signInMethod ?? "",
      };
    }),
    profiles: new Map(users.docs.map((d) => [d.id, toProfile(d.id, d.data())])),
    parties: parties.docs.map((d) => toParty(d.id, d.data())).sort((a, b) => b.startsAt - a.startsAt),
    friendships: friends.docs.map((d) => ({ users: d.get("users") ?? [], status: d.get("status") ?? "" })),
  };
}

// ---------------------------------------------------------------------------
// Friend chat: chats/{a_b} {users, lastAt, lastBy, lastText} + messages.
// ---------------------------------------------------------------------------

function listenChats(myUid: string) {
  let first = true;
  unsubs.push(
    onSnapshot(
      query(collection(db, "chats"), where("users", "array-contains", myUid)),
      (snap) => {
        const chats: ChatThread[] = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              other: (x.users as string[]).find((u) => u !== myUid) ?? "",
              lastAt: x.lastAt?.toMillis?.() ?? 0,
              lastBy: x.lastBy ?? null,
              lastText: x.lastText ?? "",
            };
          })
          .sort((a, b) => b.lastAt - a.lastAt);
        if (!first) {
          for (const ch of snap.docChanges()) {
            const x = ch.doc.data();
            if (ch.type !== "removed" && x.lastBy && x.lastBy !== myUid && !location.pathname.startsWith(`/chat/${x.lastBy}`)) {
              const who = getSocial().friends.find((f) => f.uid === x.lastBy)?.name ?? "A friend";
              notify(who, x.lastText ?? "New message", `/chat/${x.lastBy}`);
            }
          }
        }
        first = false;
        setSocial({ chats });
      },
      () => {},
    ),
  );
}

export function listenDM(otherUid: string, cb: (c: Comment[]) => void): () => void {
  return onSnapshot(
    query(collection(db, "chats", pairId(me(), otherUid), "messages"), orderBy("createdAt", "asc"), limit(300)),
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const c = d.data({ serverTimestamps: "estimate" });
          const p = c.uid === uid ? getSocial().me : getSocial().friends.find((f) => f.uid === c.uid);
          return { id: d.id, uid: c.uid, name: p?.name ?? "Friend", photo: p?.photo ?? null, text: c.text ?? "", at: c.createdAt?.toMillis?.() ?? Date.now(), ...attachment(c) };
        }),
      ),
    () => cb([]),
  );
}

export async function sendDM(otherUid: string, text: string, extra: Attachment = {}) {
  const my = me();
  const clean = text.trim().slice(0, 1000);
  if (!clean) return;
  const id = pairId(my, otherUid);
  await setDoc(doc(db, "chats", id), { users: [my, otherUid].sort(), lastAt: serverTimestamp(), lastBy: my, lastText: clean.slice(0, 120) }, { merge: true });
  const ref = await addDoc(collection(db, "chats", id, "messages"), { uid: my, text: clean, createdAt: serverTimestamp(), ...extra });
  ping({ kind: "dm", otherUid, messageId: ref.id });
}

// ---------------------------------------------------------------------------
// People directory for the friend search box. Profiles are public to signed-in
// users (see firestore.rules), so load them once and match as you type. At
// 100-200 users that's a few hundred reads per search session; past a few
// thousand users, switch to prefix queries on a lowercased name/handle.
// ---------------------------------------------------------------------------

export interface DirectoryEntry extends Profile {
  createdAt: number;
}

let directory: { at: number; people: DirectoryEntry[] } | null = null;
let directoryLoading: Promise<DirectoryEntry[]> | null = null;

export function loadDirectory(force = false): Promise<DirectoryEntry[]> {
  if (!force && directory && Date.now() - directory.at < 5 * 60 * 1000) return Promise.resolve(directory.people);
  directoryLoading ??= getDocs(query(collection(db, "users"), limit(1000)))
    .then((snap) => {
      const people = snap.docs
        .map((d) => {
          const p = toProfile(d.id, d.data());
          profileCache.set(d.id, p);
          return { ...p, createdAt: d.get("createdAt")?.toMillis?.() ?? 0 };
        })
        // Only people who finished setup (picked a handle) can be found.
        .filter((p) => p.handle);
      directory = { at: Date.now(), people };
      return people;
    })
    .finally(() => {
      directoryLoading = null;
    });
  return directoryLoading;
}

// ---------------------------------------------------------------------------
// Groups: groups/{id} {name, members, admins, createdBy, createdAt, lastAt,
// lastBy, lastText} with messages/{m} (text, shared places, bills) and
// bills/{b} (a shared, live-editable bill split; see billSplit.ts).
// ---------------------------------------------------------------------------

function toGroup(id: string, x: DocumentData): GroupThread {
  return {
    id,
    name: x.name ?? "Group",
    members: x.members ?? [],
    admins: x.admins ?? [],
    createdBy: x.createdBy ?? "",
    lastAt: x.lastAt?.toMillis?.() ?? x.createdAt?.toMillis?.() ?? 0,
    lastBy: x.lastBy ?? null,
    lastText: x.lastText ?? "",
  };
}

function listenGroups(myUid: string) {
  let first = true;
  unsubs.push(
    onSnapshot(
      query(collection(db, "groups"), where("members", "array-contains", myUid)),
      (snap) => {
        const groups = snap.docs.map((d) => toGroup(d.id, d.data())).sort((a, b) => b.lastAt - a.lastAt);
        // Alert only on a new message (lastAt moved), not on renames or member changes.
        const before = new Map(getSocial().groups.map((g) => [g.id, g.lastAt]));
        if (!first) {
          for (const ch of snap.docChanges()) {
            const g = toGroup(ch.doc.id, ch.doc.data());
            if (ch.type === "added" && g.createdBy !== myUid) notify(g.name, "You were added to the group", `/group/${g.id}`);
            else if (
              ch.type === "modified" &&
              g.lastBy &&
              g.lastBy !== myUid &&
              g.lastAt > (before.get(g.id) ?? 0) &&
              !location.pathname.startsWith(`/group/${g.id}`)
            ) {
              const who = getSocial().friends.find((f) => f.uid === g.lastBy)?.name.split(" ")[0] ?? "Someone";
              notify(g.name, `${who}: ${g.lastText}`, `/group/${g.id}`);
            }
          }
        }
        first = false;
        // Make sure everyone in my groups has a name to show.
        void getProfiles(groups.flatMap((g) => g.members));
        setSocial({ groups });
      },
      () => {},
    ),
  );
}

export async function createGroup(name: string, memberUids: string[]): Promise<string> {
  const my = me();
  const members = [...new Set([my, ...memberUids])].slice(0, 50);
  const ref = await addDoc(collection(db, "groups"), {
    name: name.trim().slice(0, 50) || "Group",
    members,
    admins: [my],
    createdBy: my,
    createdAt: serverTimestamp(),
    lastAt: serverTimestamp(),
    lastBy: null,
    lastText: "",
  });
  if (members.length > 1) ping({ kind: "group-add", groupId: ref.id });
  return ref.id;
}

export async function renameGroup(groupId: string, name: string) {
  await updateDoc(doc(db, "groups", groupId), { name: name.trim().slice(0, 50) || "Group" });
}

export async function addGroupMembers(groupId: string, uids: string[]) {
  const g = getSocial().groups.find((x) => x.id === groupId);
  if (!g) throw new Error("Group not found");
  const fresh = uids.filter((u) => !g.members.includes(u));
  if (!fresh.length) return;
  await updateDoc(doc(db, "groups", groupId), { members: [...g.members, ...fresh].slice(0, 50) });
  ping({ kind: "group-add", groupId, members: fresh });
}

export async function removeGroupMember(groupId: string, uid: string) {
  const g = getSocial().groups.find((x) => x.id === groupId);
  if (!g) throw new Error("Group not found");
  await updateDoc(doc(db, "groups", groupId), { members: g.members.filter((u) => u !== uid), admins: g.admins.filter((u) => u !== uid) });
}

export async function setGroupAdmin(groupId: string, uid: string, admin: boolean) {
  const g = getSocial().groups.find((x) => x.id === groupId);
  if (!g) throw new Error("Group not found");
  const admins = admin ? [...new Set([...g.admins, uid])] : g.admins.filter((u) => u !== uid);
  await updateDoc(doc(db, "groups", groupId), { admins });
}

export async function leaveGroup(groupId: string) {
  const my = me();
  const g = getSocial().groups.find((x) => x.id === groupId);
  if (!g) return;
  await updateDoc(doc(db, "groups", groupId), { members: g.members.filter((u) => u !== my), admins: g.admins.filter((u) => u !== my) });
}

/** Creator only: removes the bills, then the group (nobody can open its chat after). */
export async function deleteGroup(groupId: string) {
  // Bills go; chat messages are permanent and simply become unreachable.
  const bills = await getDocs(collection(db, "groups", groupId, "bills")).catch(() => null);
  await Promise.all((bills?.docs ?? []).map((d) => deleteDoc(d.ref).catch(() => {})));
  await deleteDoc(doc(db, "groups", groupId));
}

export function listenGroupMessages(groupId: string, cb: (c: Comment[]) => void): () => void {
  return onSnapshot(
    query(collection(db, "groups", groupId, "messages"), orderBy("createdAt", "asc"), limit(300)),
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const c = d.data({ serverTimestamps: "estimate" });
          return { id: d.id, uid: c.uid, name: c.name ?? "Someone", photo: c.photo ?? null, text: c.text ?? "", at: c.createdAt?.toMillis?.() ?? Date.now(), ...attachment(c) };
        }),
      ),
    () => cb([]),
  );
}

export async function sendGroupMessage(groupId: string, text: string, extra: Attachment = {}) {
  const my = me();
  const clean = text.trim().slice(0, 1000);
  if (!clean) return;
  const profile = getSocial().me;
  const ref = await addDoc(collection(db, "groups", groupId, "messages"), {
    uid: my,
    name: profile?.name ?? "Someone",
    photo: profile?.photo ?? null,
    text: clean,
    createdAt: serverTimestamp(),
    ...extra,
  });
  await updateDoc(doc(db, "groups", groupId), { lastAt: serverTimestamp(), lastBy: my, lastText: clean.slice(0, 120) }).catch(() => {});
  ping({ kind: "group-msg", groupId, messageId: ref.id });
}

/** Send a place card to a group or a friend. */
export async function sharePlace(target: { groupId: string } | { friendUid: string }, place: { id: string; name: string; area: string | null }) {
  const text = `${place.name}${place.area ? ` · ${place.area}` : ""}`;
  if ("groupId" in target) await sendGroupMessage(target.groupId, text, { kind: "place", placeId: place.id });
  else await sendDM(target.friendUid, text, { kind: "place", placeId: place.id });
}

// Bills ------------------------------------------------------------------------
// bills/{id} {json, title, total, owner, editors[], groupId, updatedAt, updatedBy}.
// Anyone with the link can view a bill (ids are long and random); only its
// editors (the owner, or the group's members for group bills) can change it.

export interface BillDoc {
  json: string;
  owner: string;
  editors: string[];
  groupId: string | null;
}

function toBillDoc(x: DocumentData): BillDoc {
  return { json: x.json ?? "", owner: x.owner ?? "", editors: x.editors ?? [], groupId: x.groupId ?? null };
}

/** Live copy of a bill; null when it doesn't exist (or can't be read). */
export function listenBillDoc(billId: string, cb: (b: BillDoc | null) => void): () => void {
  return onSnapshot(
    doc(db, "bills", billId),
    (snap) => cb(snap.exists() ? toBillDoc(snap.data()) : null),
    () => cb(null),
  );
}

export async function getBillDoc(billId: string): Promise<BillDoc | null> {
  try {
    const snap = await getDoc(doc(db, "bills", billId));
    return snap.exists() ? toBillDoc(snap.data()) : null;
  } catch {
    return null;
  }
}

const knownBills = new Set<string>();

/**
 * Save a bill to the account. The first save creates it (owner = me, editors =
 * me, or the group's members); later saves only update its content.
 */
export async function saveBillDoc(bill: { id: string; title: string }, json: string, total: number, opts: { groupId?: string | null; editors?: string[] } = {}) {
  const my = me();
  const ref = doc(db, "bills", bill.id);
  const content = { json, title: bill.title.slice(0, 80), total, updatedAt: serverTimestamp(), updatedBy: my };
  if (knownBills.has(bill.id)) {
    await updateDoc(ref, content);
    return;
  }
  try {
    await updateDoc(ref, content);
  } catch (e) {
    if ((e as { code?: string }).code !== "not-found") throw e;
    const editors = [...new Set([my, ...(opts.editors ?? [])])].slice(0, 60);
    await setDoc(ref, { ...content, owner: my, editors, groupId: opts.groupId ?? null, createdAt: serverTimestamp() });
  }
  knownBills.add(bill.id);
}

export interface BillMeta {
  id: string;
  title: string;
  total: number;
  at: number;
  groupId: string | null;
}

/** Bills I can edit (mine and my groups'), newest first. */
export async function listMyBills(): Promise<BillMeta[]> {
  const snap = await getDocs(query(collection(db, "bills"), where("editors", "array-contains", me()), limit(200)));
  return snap.docs
    .map((d) => ({ id: d.id, title: d.get("title") ?? "Bill", total: d.get("total") ?? 0, at: d.get("updatedAt")?.toMillis?.() ?? 0, groupId: d.get("groupId") ?? null }))
    .sort((a, b) => b.at - a.at);
}

export async function listBills(groupId: string): Promise<BillMeta[]> {
  return (await listMyBills()).filter((b) => b.groupId === groupId);
}

export async function deleteBillDoc(billId: string) {
  await deleteDoc(doc(db, "bills", billId)).catch(() => {});
}

/** Bills made before bills/{id} existed lived under groups/{gid}/bills; move one across on first open. */
export async function migrateGroupBill(groupId: string, billId: string): Promise<boolean> {
  const old = await getDoc(doc(db, "groups", groupId, "bills", billId)).catch(() => null);
  if (!old?.exists()) return false;
  const g = getSocial().groups.find((x) => x.id === groupId);
  await saveBillDoc({ id: billId, title: old.get("title") ?? "Bill" }, old.get("json") ?? "", old.get("total") ?? 0, { groupId, editors: g?.members ?? [] });
  return true;
}

/** Drop a bill card into a group or friend chat. */
export async function shareBill(target: { groupId: string } | { friendUid: string }, bill: { id: string; title: string }, total: number) {
  const text = `${bill.title} · ₹${Math.round(total).toLocaleString("en-IN")}`;
  if ("groupId" in target) await sendGroupMessage(target.groupId, text, { kind: "bill", billId: bill.id });
  else await sendDM(target.friendUid, text, { kind: "bill", billId: bill.id });
}

// Group polls: groups/{id}/polls/{pollId} {question, options, votes: {uid: optionIds}, multi, createdBy, createdAt, closed}

export interface PollOption {
  id: string;
  text: string;
  placeId?: string | null;
}

export interface Poll {
  id: string;
  question: string;
  options: PollOption[];
  votes: Record<string, string[]>;
  multi: boolean;
  createdBy: string;
  createdAt: number;
  closed: boolean;
}

function toPoll(id: string, x: DocumentData): Poll {
  return {
    id,
    question: x.question ?? "",
    options: (x.options ?? []).map((o: DocumentData) => ({ id: String(o.id), text: String(o.text ?? ""), placeId: o.placeId ?? null })),
    votes: x.votes ?? {},
    multi: !!x.multi,
    createdBy: x.createdBy ?? "",
    createdAt: x.createdAt?.toMillis?.() ?? Date.now(),
    closed: !!x.closed,
  };
}

export async function createPoll(groupId: string, question: string, options: { text: string; placeId?: string | null }[], multi: boolean) {
  const my = me();
  const clean = options
    .map((o, i) => ({ id: String(i + 1), text: o.text.trim().slice(0, 80), placeId: o.placeId ?? null }))
    .filter((o) => o.text)
    .slice(0, 10);
  if (clean.length < 2) throw new Error("Add at least two options");
  const q = question.trim().slice(0, 140) || "Quick poll";
  const ref = await addDoc(collection(db, "groups", groupId, "polls"), {
    question: q,
    options: clean,
    votes: {},
    multi,
    createdBy: my,
    createdAt: serverTimestamp(),
    closed: false,
  });
  await sendGroupMessage(groupId, q, { kind: "poll", pollId: ref.id });
}

export function listenPoll(groupId: string, pollId: string, cb: (p: Poll | null) => void): () => void {
  return onSnapshot(
    doc(db, "groups", groupId, "polls", pollId),
    (snap) => cb(snap.exists() ? toPoll(snap.id, snap.data({ serverTimestamps: "estimate" })) : null),
    () => cb(null),
  );
}

/** Set my answer(s); an empty list takes my vote back. */
export async function votePoll(groupId: string, pollId: string, optionIds: string[]) {
  await updateDoc(doc(db, "groups", groupId, "polls", pollId), { [`votes.${me()}`]: optionIds.slice(0, 10) });
}

export async function closePoll(groupId: string, pollId: string) {
  await updateDoc(doc(db, "groups", groupId, "polls", pollId), { closed: true });
}

// ---------------------------------------------------------------------------
// Email-link sign-in (passwordless, free): we email a link; opening it signs
// you in. The address is remembered on this device so the link just works; on
// another device the app asks you to confirm it (emailLinkPending).
// ---------------------------------------------------------------------------

const EMAIL_KEY = "barhudking:emailForSignIn";

function nameFromEmail(email: string | null): string | null {
  const local = email?.split("@")[0]?.replace(/[._\-+0-9]+/g, " ").trim();
  if (!local) return null;
  return local
    .split(/\s+/)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ")
    .slice(0, 40);
}

export async function sendEmailLink(email: string) {
  const clean = email.trim().toLowerCase();
  try {
    await sendSignInLinkToEmail(auth, clean, { url: `${window.location.origin}/?signin=email`, handleCodeInApp: true });
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  try {
    localStorage.setItem(EMAIL_KEY, clean);
  } catch {
    // ignore: they'll be asked to confirm the address when the link opens
  }
}

async function finishEmailLink() {
  if (!isSignInWithEmailLink(auth, window.location.href)) return;
  let email: string | null = null;
  try {
    email = localStorage.getItem(EMAIL_KEY);
  } catch {
    // ignore
  }
  if (email) await completeEmailLink(email).catch((e) => setSocial({ emailLinkError: (e as Error).message }));
  else setSocial({ emailLinkPending: true });
}

/** Finish signing in from an email link (pass the address if it wasn't remembered). */
export async function completeEmailLink(email: string) {
  try {
    await signInWithEmailLink(auth, email.trim().toLowerCase(), window.location.href);
  } catch (e) {
    throw new Error(friendlyError(e));
  } finally {
    // Drop the one-time code from the address bar either way.
    window.history.replaceState(null, "", window.location.pathname);
  }
  try {
    localStorage.removeItem(EMAIL_KEY);
  } catch {
    // ignore
  }
  setSocial({ emailLinkPending: false, emailLinkError: null });
}

// ---------------------------------------------------------------------------
// Crew features: availability, arrivals, repeat, reviews, photos, settlements,
// UPI, and the community's happy hours / offers / events.
// ---------------------------------------------------------------------------

// Who's free? groups/{gid}/availability/{uid} {days: ["YYYY-MM-DD"], updatedAt}
export function listenAvailability(groupId: string, cb: (a: Record<string, string[]>) => void): () => void {
  return onSnapshot(
    collection(db, "groups", groupId, "availability"),
    (snap) => cb(Object.fromEntries(snap.docs.map((d) => [d.id, (d.get("days") as string[]) ?? []]))),
    () => cb({}),
  );
}

export async function setAvailability(groupId: string, days: string[]) {
  await setDoc(doc(db, "groups", groupId, "availability", me()), { days: [...new Set(days)].sort().slice(0, 60), updatedAt: serverTimestamp() });
}

// On my way / I'm here: parties/{id}.arrivals.{uid}
export type Arrival = "on-way" | "here";

export async function setArrival(partyId: string, arrival: Arrival | null) {
  await updateDoc(doc(db, "parties", partyId), { [`arrivals.${me()}`]: arrival ?? deleteField() });
}

/** Host: the same plan again, some days later, for the same people. */
export async function repeatParty(p: Party, addDays: number): Promise<string> {
  return createParty({
    title: p.title,
    placeId: p.placeId,
    placeName: p.placeName,
    area: p.area,
    startsAt: p.startsAt + addDays * 86400000,
    note: p.note,
    invitees: p.invitees,
    openToFriends: p.openToFriends,
  });
}

// Rate the night: parties/{id}/reviews/{uid} {rating 1-5, text, name, photo, at}
export interface Review {
  uid: string;
  name: string;
  photo: string | null;
  rating: number;
  text: string;
  at: number;
}

export function listenReviews(partyId: string, cb: (r: Review[]) => void): () => void {
  return onSnapshot(
    collection(db, "parties", partyId, "reviews"),
    (snap) =>
      cb(
        snap.docs
          .map((d) => ({ uid: d.id, name: d.get("name") ?? "Someone", photo: d.get("photo") ?? null, rating: d.get("rating") ?? 0, text: d.get("text") ?? "", at: d.get("at")?.toMillis?.() ?? 0 }))
          .sort((a, b) => b.at - a.at),
      ),
    () => cb([]),
  );
}

export async function saveReview(partyId: string, rating: number, text: string) {
  const p = getSocial().me;
  await setDoc(doc(db, "parties", partyId, "reviews", me()), {
    rating: Math.max(1, Math.min(5, Math.round(rating))),
    text: text.trim().slice(0, 280),
    name: p?.name ?? "Someone",
    photo: p?.photo ?? null,
    at: serverTimestamp(),
  });
}

// Photo wall: parties/{id}/photos/{pid} {uid, name, thumb, w, h, at} + photoFull/{pid} {data}
// Firebase's free plan has no file storage, so photos are compressed JPEG data
// URLs inside Firestore documents (thumb ~30 KB, full ~250 KB).
export interface PartyPhoto {
  id: string;
  uid: string;
  name: string;
  thumb: string;
  w: number;
  h: number;
  at: number;
}

export function listenPhotos(partyId: string, cb: (p: PartyPhoto[]) => void): () => void {
  return onSnapshot(
    query(collection(db, "parties", partyId, "photos"), orderBy("at", "desc"), limit(120)),
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const x = d.data({ serverTimestamps: "estimate" });
          return { id: d.id, uid: x.uid, name: x.name ?? "Someone", thumb: x.thumb ?? "", w: x.w ?? 1, h: x.h ?? 1, at: x.at?.toMillis?.() ?? Date.now() };
        }),
      ),
    () => cb([]),
  );
}

export async function addPhoto(partyId: string, thumb: string, full: string, w: number, h: number) {
  const my = me();
  const ref = doc(collection(db, "parties", partyId, "photos"));
  await setDoc(doc(db, "parties", partyId, "photoFull", ref.id), { uid: my, data: full });
  await setDoc(ref, { uid: my, name: getSocial().me?.name ?? "Someone", thumb, w, h, at: serverTimestamp() });
}

export async function getPhotoFull(partyId: string, photoId: string): Promise<string | null> {
  const snap = await getDoc(doc(db, "parties", partyId, "photoFull", photoId)).catch(() => null);
  return (snap?.get("data") as string) ?? null;
}

export async function deletePhoto(partyId: string, photoId: string) {
  await deleteDoc(doc(db, "parties", partyId, "photos", photoId));
  await deleteDoc(doc(db, "parties", partyId, "photoFull", photoId)).catch(() => {});
}

// Group tab: groups/{gid}/settlements/{id} {from, to, amount, by, at}
export interface SettlementRecord {
  id: string;
  from: string;
  to: string;
  amount: number;
  by: string;
  at: number;
}

export function listenSettlements(groupId: string, cb: (s: SettlementRecord[]) => void): () => void {
  return onSnapshot(
    collection(db, "groups", groupId, "settlements"),
    (snap) =>
      cb(
        snap.docs
          .map((d) => ({ id: d.id, from: d.get("from"), to: d.get("to"), amount: d.get("amount") ?? 0, by: d.get("by") ?? "", at: d.get("at")?.toMillis?.() ?? 0 }))
          .sort((a, b) => b.at - a.at),
      ),
    () => cb([]),
  );
}

export async function addSettlement(groupId: string, from: string, to: string, amount: number) {
  await addDoc(collection(db, "groups", groupId, "settlements"), { from, to, amount: Math.round(amount), by: me(), at: serverTimestamp() });
}

export async function deleteSettlement(groupId: string, id: string) {
  await deleteDoc(doc(db, "groups", groupId, "settlements", id));
}

/** Every bill of a group I can edit, as JSON (for the running tab). */
export async function groupBillJson(groupId: string): Promise<string[]> {
  const snap = await getDocs(query(collection(db, "bills"), where("editors", "array-contains", me()), limit(300)));
  return snap.docs.filter((d) => d.get("groupId") === groupId).map((d) => d.get("json") as string);
}

// UPI id on my public profile.
export async function setMyUpi(upi: string | null) {
  await setDoc(doc(db, "users", me()), { upi: upi ? upi.trim().toLowerCase() : null, updatedAt: serverTimestamp() }, { merge: true });
}

// Community: offers/{id} and events/{id}, readable by everyone.
function toOffer(id: string, x: DocumentData): Offer {
  return {
    id,
    placeId: x.placeId,
    kind: x.kind === "offer" ? "offer" : "happy-hour",
    text: x.text ?? "",
    days: x.days ?? [],
    from: x.from ?? null,
    to: x.to ?? null,
    uid: x.uid ?? "",
    name: x.name ?? "Someone",
    createdAt: x.createdAt?.toMillis?.() ?? 0,
  };
}

function toEvent(id: string, x: DocumentData): PlaceEvent {
  return {
    id,
    placeId: x.placeId,
    placeName: x.placeName ?? "",
    area: x.area ?? null,
    title: x.title ?? "",
    kind: x.kind ?? "other",
    startsAt: x.startsAt?.toMillis?.() ?? 0,
    uid: x.uid ?? "",
    name: x.name ?? "Someone",
  };
}

/** Load the community's offers and upcoming events (a few hundred small docs). */
export async function loadCommunity() {
  try {
    const [offers, events] = await Promise.all([
      getDocs(query(collection(db, "offers"), limit(500))),
      getDocs(query(collection(db, "events"), where("startsAt", ">=", Timestamp.fromMillis(Date.now() - 6 * 3600000)), orderBy("startsAt", "asc"), limit(300))),
    ]);
    setSocial({ offers: offers.docs.map((d) => toOffer(d.id, d.data())), events: events.docs.map((d) => toEvent(d.id, d.data())) });
  } catch (e) {
    console.warn("community", e);
  }
}

/**
 * Community posts go in one batch with limits/{uid}.<kind>At = now; the rules
 * refuse it if the last post was under 30 seconds ago (anti-spam).
 */
async function postCommunity(col: "offers" | "events", data: DocumentData) {
  const my = me();
  const batch = writeBatch(db);
  batch.set(doc(collection(db, col)), { ...data, uid: my, name: (getSocial().me?.name ?? "Someone").slice(0, 40), createdAt: serverTimestamp() });
  batch.set(doc(db, "limits", my), { [col === "offers" ? "offerAt" : "eventAt"]: serverTimestamp() }, { merge: true });
  try {
    await batch.commit();
  } catch (e) {
    if ((e as { code?: string }).code?.includes("permission-denied")) throw new Error("Slow down — wait 30 seconds between posts.");
    throw e;
  }
}

export async function addOffer(o: Pick<Offer, "placeId" | "kind" | "text" | "days" | "from" | "to">) {
  await postCommunity("offers", { ...o, text: o.text.trim().slice(0, 160) });
  await loadCommunity();
}

export async function deleteOffer(id: string) {
  await deleteDoc(doc(db, "offers", id));
  await loadCommunity();
}

export async function addEvent(e: Pick<PlaceEvent, "placeId" | "placeName" | "area" | "title" | "kind" | "startsAt">) {
  await postCommunity("events", { ...e, placeName: e.placeName.slice(0, 120), title: e.title.trim().slice(0, 80), startsAt: Timestamp.fromMillis(e.startsAt) });
  await loadCommunity();
}

export async function deleteEvent(id: string) {
  await deleteDoc(doc(db, "events", id));
  await loadCommunity();
}

// Email + password (free on every plan; the email *link* is capped at 5 a day on Spark).
export async function signInWithEmail(email: string, password: string) {
  try {
    await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

export async function signUpWithEmail(name: string, email: string, password: string) {
  try {
    // Saved locally first: the new profile document is created from it as soon as
    // the account exists, whichever of these finishes first.
    const clean = name.trim().slice(0, 40);
    if (clean) setProfileName(clean);
    const cred = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
    if (clean) {
      await updateProfile(cred.user, { displayName: clean });
      await setDoc(doc(db, "users", cred.user.uid), { name: clean, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
    }
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

export async function resetPassword(email: string) {
  try {
    await sendPasswordResetEmail(auth, email.trim().toLowerCase());
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

// ---------------------------------------------------------------------------
// Your data rights (DPDP Act 2023): download everything, or delete the account.
// ---------------------------------------------------------------------------

const plain = (d: DocumentData | undefined) =>
  d ? JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && typeof v.toDate === "function" ? v.toDate().toISOString() : v))) : null;

/** Everything the account holds about me, as one JSON object. */
export async function exportMyData(): Promise<Record<string, unknown>> {
  const my = me();
  const get = (path: string[]) => getDoc(doc(db, path.join("/"))).then((s) => plain(s.data()), () => null);
  const list = (q: Query<DocumentData>) => getDocs(q).then((s) => s.docs.map((d) => ({ id: d.id, ...plain(d.data()) })), () => []);
  const [profile, account, shared, synced, friendships, offers, events, bills] = await Promise.all([
    get(["users", my]),
    get(["accounts", my]),
    get(["shared", my]),
    get(["users", my, "private", "data"]),
    list(query(collection(db, "friendships"), where("users", "array-contains", my))),
    list(query(collection(db, "offers"), where("uid", "==", my))),
    list(query(collection(db, "events"), where("uid", "==", my))),
    list(query(collection(db, "bills"), where("editors", "array-contains", my))),
  ]);
  const s = getSocial();
  return {
    uid: my,
    email: s.email,
    profile,
    account,
    sharedWithFriends: shared,
    syncedData: synced?.json ? JSON.parse(synced.json as string) : null,
    friendships,
    parties: s.parties.map((p) => ({ ...p, startsAt: new Date(p.startsAt).toISOString() })),
    groups: s.groups.map((g) => ({ id: g.id, name: g.name, members: g.members })),
    offers,
    events,
    bills,
  };
}

/**
 * Delete the account: my profile, handle, synced data, push devices, what I
 * share with friends, friendships, parties I host, my community posts, bills
 * I own, my group memberships, then the sign-in itself. Chat messages are
 * permanent records of a conversation and stay with the other people in it.
 */
export async function deleteMyAccount() {
  const my = me();
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in first");
  // Firebase only deletes a sign-in made in the last few minutes; check first so
  // we never remove the data and then fail on the account.
  const last = Date.parse(user.metadata.lastSignInTime ?? "");
  if (!last || Date.now() - last > 4 * 60 * 1000) {
    throw new Error("For your safety, sign out and sign in again, then delete within 5 minutes.");
  }
  const s = getSocial();
  const del = (ref: ReturnType<typeof doc>) => deleteDoc(ref).catch(() => {});
  const docsOf = (q: Query<DocumentData>) => getDocs(q).then((r) => r.docs, () => []);

  stopListeners();
  const [friendships, offers, events, bills, push] = await Promise.all([
    docsOf(query(collection(db, "friendships"), where("users", "array-contains", my))),
    docsOf(query(collection(db, "offers"), where("uid", "==", my))),
    docsOf(query(collection(db, "events"), where("uid", "==", my))),
    docsOf(query(collection(db, "bills"), where("owner", "==", my))),
    docsOf(query(collection(db, "users", my, "push"))),
  ]);
  await Promise.all([
    ...[...friendships, ...offers, ...events, ...bills, ...push].map((d) => del(d.ref)),
    ...s.parties.filter((p) => p.hostUid === my).map((p) => del(doc(db, "parties", p.id))),
    ...s.parties.filter((p) => p.hostUid !== my).map((p) => leaveParty(p.id).catch(() => {})),
    ...s.groups.map((g) => leaveGroup(g.id).catch(() => {})),
    del(doc(db, "shared", my)),
    del(doc(db, "users", my, "private", "data")),
    del(doc(db, "limits", my)),
    del(doc(db, "accounts", my)),
    ...(s.me?.handle ? [del(doc(db, "handles", s.me.handle))] : []),
  ]);
  await del(doc(db, "users", my));
  try {
    await deleteUser(user);
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  clearUserData();
}
