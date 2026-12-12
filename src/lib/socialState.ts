// State for accounts, friends and parties. No Firebase imports: pages read
// this through hooks, and the lazily loaded ./social module writes to it.
import { useSyncExternalStore } from "react";
import { firebaseEnabled, loadSocial } from "./firebase";
import { toast } from "./toast";
import type { FriendSignal, Party, Profile, SharedActivity, Tip } from "./partyUtils";
import type { Offer, PlaceEvent } from "./crew";

export type AuthStatus = "disabled" | "loading" | "signed-out" | "signed-in";
export type SyncPhase = "disabled" | "signed-out" | "syncing" | "synced" | "offline" | "error";

export interface ChatThread {
  /** pairId of the two people. */
  id: string;
  other: string;
  lastAt: number;
  lastBy: string | null;
  lastText: string;
}

export interface GroupThread {
  id: string;
  name: string;
  members: string[];
  admins: string[];
  createdBy: string;
  lastAt: number;
  lastBy: string | null;
  lastText: string;
}

export interface SocialState {
  status: AuthStatus;
  email: string | null;
  /** The signed-in user's public profile (null until loaded). */
  me: Profile | null;
  friends: Profile[];
  /** People who asked to be my friend. */
  incoming: Profile[];
  /** People I asked. */
  outgoing: Profile[];
  parties: Party[];
  partiesLoaded: boolean;
  /** Each friend’s shared saves, visits and tips, by uid. */
  friendActs: Record<string, SharedActivity>;
  /** placeId → friends’ signals, built from friendActs. */
  friendIndex: Map<string, FriendSignal>;
  /** Tips I’ve left for my friends, by placeId. */
  myTips: Record<string, Tip>;
  /** Bumped when a chat is marked read, so unread dots re-render. */
  seenVersion: number;
  /** One-to-one chats with friends, newest first. */
  chats: ChatThread[];
  /** Group chats I’m in, newest activity first. */
  groups: GroupThread[];
  /** Opened an email sign-in link on a device that doesn't know the address yet. */
  emailLinkPending: boolean;
  emailLinkError: string | null;
  /** Community happy hours / offers and upcoming events (public). */
  offers: Offer[];
  events: PlaceEvent[];
  sync: { phase: SyncPhase; lastSyncedAt: number | null; error: string | null };
}

let state: SocialState = {
  status: firebaseEnabled ? "loading" : "disabled",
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
  seenVersion: 0,
  chats: [],
  groups: [],
  emailLinkPending: false,
  emailLinkError: null,
  offers: [],
  events: [],
  sync: { phase: firebaseEnabled ? "signed-out" : "disabled", lastSyncedAt: null, error: null },
};
const listeners = new Set<() => void>();

export function setSocial(patch: Partial<SocialState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function setSyncPhase(patch: Partial<SocialState["sync"]>) {
  setSocial({ sync: { ...state.sync, ...patch } });
}

export function getSocial() {
  return state;
}

export function useSocial<T>(selector: (s: SocialState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => selector(state),
  );
}

let started: ReturnType<typeof loadSocial> | null = null;

/** Loads the Firebase module and starts listening for auth. Safe to call repeatedly. */
export function social() {
  if (!firebaseEnabled) return Promise.reject(new Error("Accounts aren't set up for this copy of BarHudking yet."));
  started ??= loadSocial().then(async (m) => {
    m.start();
    return m;
  });
  return started;
}

// ---------------------------------------------------------------------------
// Per-device preferences and "seen" marks (localStorage, fail-soft)
// ---------------------------------------------------------------------------

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

const SHARE_KEY = "barhudking:shareActivity";
let shareActivity = readJSON(SHARE_KEY, { on: true }).on;
const shareListeners = new Set<() => void>();

/** Whether my saved and visited places are visible to my friends. */
export function useShareActivity() {
  return useSyncExternalStore(
    (l) => {
      shareListeners.add(l);
      return () => shareListeners.delete(l);
    },
    () => shareActivity,
  );
}

export function getShareActivity() {
  return shareActivity;
}

export function setShareActivity(on: boolean) {
  shareActivity = on;
  writeJSON(SHARE_KEY, { on });
  shareListeners.forEach((l) => l());
  if (firebaseEnabled && state.status === "signed-in") social().then((m) => m.publishActivity(true));
}

const SEEN_KEY = "barhudking:seenChat";
let seen: Record<string, number> = readJSON(SEEN_KEY, {});

/** Party chat has messages from others I haven't opened yet. */
export function hasUnread(p: Party, uid: string | undefined): boolean {
  return !!p.lastCommentAt && p.lastCommentBy !== uid && p.lastCommentAt > (seen[p.id] ?? 0);
}

/** A friend chat whose latest message is from them and newer than when I last looked. */
export function hasUnreadChat(c: ChatThread, uid: string | undefined): boolean {
  return !!c.lastBy && c.lastBy !== uid && c.lastAt > (seen[`dm:${c.id}`] ?? 0);
}

export function hasUnreadGroup(g: GroupThread, uid: string | undefined): boolean {
  return !!g.lastBy && g.lastBy !== uid && g.lastAt > (seen[`grp:${g.id}`] ?? 0);
}

/** Mark a party chat (party id) or friend chat (`dm:<pairId>`) as read. */
export function markSeen(partyId: string) {
  seen = { ...seen, [partyId]: Date.now() };
  writeJSON(SEEN_KEY, seen);
  setSocial({ seenVersion: state.seenVersion + 1 });
}

let pushActive = false;
export function setPushActive(on: boolean) {
  pushActive = on;
}

/** In-app toast plus a system notification when the app is in the background and alerts are on. */
export function notify(title: string, body: string, url: string) {
  toast(`${title} — ${body}`);
  try {
    // With Web Push on, the service worker shows the system notification instead.
    if (!pushActive && typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState === "hidden") {
      const n = new Notification(title, { body, icon: "/pwa-192x192.png", tag: url });
      n.onclick = () => {
        window.focus();
        window.location.assign(url);
      };
    }
  } catch {
    // Some mobile browsers only allow notifications from a service worker.
  }
}
