// State for accounts, friends and parties. No Firebase imports: pages read
// this through hooks, and the lazily loaded ./social module writes to it.
import { useSyncExternalStore } from "react";
import { firebaseEnabled, loadSocial } from "./firebase";
import type { Party, Profile } from "./partyUtils";

export type AuthStatus = "disabled" | "loading" | "signed-out" | "signed-in";
export type SyncPhase = "disabled" | "signed-out" | "syncing" | "synced" | "offline" | "error";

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
