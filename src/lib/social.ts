// Firebase: Google sign-in, profiles + @handles, friends, parties and
// cross-device sync of the local store. Loaded lazily (see firebase.ts) and
// only when the web config is present. Data model + rules: firestore.rules.
import { initializeApp } from "firebase/app";
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as fbSignOut,
} from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  getFirestore,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type Unsubscribe,
} from "firebase/firestore";
import { firebaseConfig } from "./firebase";
import { HANDLE_RE, normaliseHandle, pairId, type Party, type Profile, type Rsvp } from "./partyUtils";
import { getSocial, setSocial, setSyncPhase } from "./socialState";
import { clearUserData, coerceUserData, getUserData, mergeUserData, onLocalChange, replaceUserData, setProfileName } from "./store";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let uid: string | null = null;
let unsubs: Unsubscribe[] = [];
const profileCache = new Map<string, Profile>();

function toProfile(id: string, d: DocumentData | undefined): Profile {
  return { uid: id, name: d?.name || "Someone", handle: d?.handle ?? null, photo: d?.photo ?? null };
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
  };
}

function me(): string {
  if (!uid) throw new Error("Sign in first");
  return uid;
}

/** Firebase error codes → something a person can read. */
export function friendlyError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? "";
  if (code.includes("permission-denied")) return "You don't have access to that.";
  if (code.includes("unavailable") || code.includes("network")) return "You're offline — try again in a moment.";
  if (code.includes("unauthorized-domain")) return "This site isn't allowed to sign in yet (add it under Firebase Auth → Authorized domains).";
  return (e as Error)?.message || "Something went wrong";
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

let pushTimer: ReturnType<typeof setTimeout> | undefined;

export function start() {
  getRedirectResult(auth).catch(() => {});
  onAuthStateChanged(auth, (user) => {
    stopListeners();
    if (!user) {
      uid = null;
      setSocial({ status: "signed-out", email: null, me: null, friends: [], incoming: [], outgoing: [], parties: [], partiesLoaded: false });
      setSyncPhase({ phase: "signed-out" });
      return;
    }
    uid = user.uid;
    setSocial({ status: "signed-in", email: user.email });
    listen(user.uid, user.displayName, user.photoURL);
    void syncNow();
  });
  onLocalChange(() => {
    if (!uid) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void syncNow(), 1500);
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
}

function listen(myUid: string, displayName: string | null, photo: string | null) {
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
    onSnapshot(query(collection(db, "friendships"), where("users", "array-contains", myUid)), async (snap) => {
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
    }),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, "parties"), where("audience", "array-contains", myUid)),
      (snap) => {
        const parties = snap.docs.map((d) => toParty(d.id, d.data())).sort((a, b) => a.startsAt - b.startsAt);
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
    return "accepted";
  }
  await setDoc(ref, {
    users: [my, otherUid].sort(),
    requester: my,
    status: "pending",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return "sent";
}

export async function addFriendByHandle(raw: string): Promise<{ profile: Profile; result: FriendResult }> {
  const profile = await profileByHandle(raw);
  if (!profile) throw new Error(`No one goes by @${normaliseHandle(raw)} yet`);
  return { profile, result: await addFriend(profile.uid) };
}

export async function acceptFriend(otherUid: string) {
  await updateDoc(doc(db, "friendships", pairId(me(), otherUid)), { status: "accepted", updatedAt: serverTimestamp() });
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
    hostName: s.me?.name ?? "Someone",
    title: p.title.trim().slice(0, 80),
    placeId: p.placeId,
    placeName: p.placeName,
    area: p.area,
    startsAt: Timestamp.fromMillis(p.startsAt),
    note: p.note.trim().slice(0, 500),
    invitees,
    audience,
    openToFriends: p.openToFriends,
    rsvps: { [my]: "going" },
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function setRsvp(partyId: string, rsvp: Rsvp) {
  await updateDoc(doc(db, "parties", partyId), { [`rsvps.${me()}`]: rsvp });
}

export async function deleteParty(partyId: string) {
  await deleteDoc(doc(db, "parties", partyId));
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
