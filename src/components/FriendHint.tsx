import { AvatarStack } from "./Avatar";
import { friendLine } from "../lib/partyUtils";
import { signalPeople, useFriendLookup, useFriendSignal } from "../lib/useFriends";

/** "◉◉ Asha + 2 friends have been" — renders nothing without friend activity. */
export default function FriendHint({ placeId, className = "" }: { placeId: string; className?: string }) {
  const signal = useFriendSignal(placeId);
  const lookup = useFriendLookup();
  if (!signal) return null;
  const people = signalPeople(signal, lookup);
  const line = friendLine(signal, (u) => lookup.get(u)?.name ?? "A friend");
  if (!people.length || !line) return null;
  return (
    <span className={`flex min-w-0 items-center gap-1.5 text-xs text-brand ${className}`}>
      <AvatarStack people={people} max={3} size={16} />
      <span className="truncate">{line}</span>
    </span>
  );
}
