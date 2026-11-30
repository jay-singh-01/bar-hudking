// Cross-device sync facade. The work happens in ./social (Firebase), which is
// only downloaded when Firebase is configured.
import { firebaseEnabled } from "./firebase";
import { social, useSocial, type SyncPhase } from "./socialState";

export type { SyncPhase };

export interface SyncState {
  phase: SyncPhase;
  email: string | null;
  lastSyncedAt: number | null;
  error: string | null;
}

export function useSyncState(): SyncState {
  const sync = useSocial((s) => s.sync);
  const email = useSocial((s) => s.email);
  return { ...sync, email };
}

export function initSync() {
  if (firebaseEnabled) social().catch((e) => console.warn("Firebase failed to start", e));
}

export function syncNow(): Promise<void> {
  if (!firebaseEnabled) return Promise.resolve();
  return social().then((m) => m.syncNow());
}

export async function signIn() {
  const m = await social();
  await m.signIn();
}

export async function signOut(clearDevice: boolean) {
  if (!firebaseEnabled) return;
  await (await social()).signOut(clearDevice);
}

// Community stats (aggregate visits across users) were a Supabase RPC. There's
// no free server-side aggregation on Firebase Spark, so this stays empty.
export interface CommunityStat {
  visits: number;
  people: number;
  avgRating: number | null;
  avgCost: number | null;
}

export function loadCommunityStats(): Promise<Map<string, CommunityStat>> {
  return Promise.resolve(new Map());
}
