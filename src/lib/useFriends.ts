import { useMemo } from "react";
import { useSocial } from "./socialState";
import type { FriendSignal, Profile } from "./partyUtils";

/** uid → friend profile (and me), for naming people in friend signals. */
export function useFriendLookup() {
  const friends = useSocial((s) => s.friends);
  return useMemo(() => new Map<string, Profile>(friends.map((f) => [f.uid, f])), [friends]);
}

export function useFriendSignal(placeId: string): FriendSignal | undefined {
  return useSocial((s) => s.friendIndex.get(placeId));
}

/** People behind a signal: been first, then saved, then tipsters. */
export function signalPeople(s: FriendSignal, lookup: Map<string, Profile>): Profile[] {
  const ids = [...new Set([...s.been.map((b) => b.uid), ...s.saved, ...s.tips.map((t) => t.uid)])];
  return ids.map((u) => lookup.get(u)).filter((p): p is Profile => !!p);
}
