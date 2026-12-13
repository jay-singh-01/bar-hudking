import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import EmptyState from "../components/EmptyState";
import PlaceCard from "../components/PlaceCard";
import Avatar from "../components/Avatar";
import Icon from "../components/Icon";
import { occasionNow } from "../lib/occasion";
import { useFriendLookup } from "../lib/useFriends";
import { usePlaces } from "../lib/places";
import { useSocial } from "../lib/socialState";
import { useFilterContext } from "../lib/useFilterContext";
import { friendScore, type FriendSignal } from "../lib/partyUtils";
import type { Place } from "../lib/types";

type Kind = "all" | "been" | "saved" | "tips";
const KINDS: { id: Kind; label: string }[] = [
  { id: "all", label: "All" },
  { id: "been", label: "Been" },
  { id: "saved", label: "Saved" },
  { id: "tips", label: "Tips" },
];

function matchesKind(s: FriendSignal, kind: Kind, uid?: string) {
  const been = uid ? s.been.some((b) => b.uid === uid) : s.been.length > 0;
  const saved = uid ? s.saved.includes(uid) : s.saved.length > 0;
  const tips = uid ? s.tips.some((t) => t.uid === uid) : s.tips.length > 0;
  if (kind === "been") return been;
  if (kind === "saved") return saved;
  if (kind === "tips") return tips;
  return been || saved || tips;
}

function useFriendPlaces(kind: Kind, uid?: string) {
  const { index } = usePlaces();
  const friendIndex = useSocial((s) => s.friendIndex);
  const ctx = useFilterContext();
  return useMemo(() => {
    if (!index) return [];
    return [...friendIndex]
      .filter(([, s]) => matchesKind(s, kind, uid))
      .map(([id, s]) => ({ p: index.byId.get(id), s }))
      .filter((x): x is { p: Place; s: FriendSignal } => !!x.p && !ctx.hiddenIds.has(x.p.id))
      .sort((a, b) => (uid ? latest(b.s, uid) - latest(a.s, uid) : friendScore(b.s) - friendScore(a.s)));
  }, [index, friendIndex, kind, uid, ctx.hiddenIds]);
}

/** Newest activity by one friend on a place, for their profile's ordering. */
function latest(s: FriendSignal, uid: string) {
  const b = s.been.find((x) => x.uid === uid);
  const t = s.tips.find((x) => x.uid === uid);
  return Math.max(b ? new Date(`${b.last}T00:00:00`).getTime() : 0, t?.at ?? 0);
}

function KindChips({ kind, onChange }: { kind: Kind; onChange: (k: Kind) => void }) {
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-3">
      {KINDS.map((k) => (
        <button key={k.id} aria-pressed={!!(kind === k.id)} className={`chip ${kind === k.id ? "chip-on" : ""}`} onClick={() => onChange(k.id)}>
          {k.label}
        </button>
      ))}
    </div>
  );
}

function TipsFor({ s, uid }: { s: FriendSignal; uid?: string }) {
  const lookup = useFriendLookup();
  const tips = uid ? s.tips.filter((t) => t.uid === uid) : s.tips;
  if (!tips.length) return null;
  return (
    <div className="-mt-1 mb-1 space-y-1 pl-3">
      {tips.slice(0, 2).map((t) => (
        <p key={t.uid} className="border-l-2 border-brand/50 pl-3 text-[13px] text-ink/85">
          “{t.text}” <span className="text-muted">— {lookup.get(t.uid)?.name.split(" ")[0] ?? "friend"}</span>
        </p>
      ))}
    </div>
  );
}

/** /friends/places — everywhere your friends have been, saved or left a tip. */
export default function FriendsPlaces() {
  const [kind, setKind] = useState<Kind>("all");
  const status = useSocial((s) => s.status);
  const friends = useSocial((s) => s.friends.length);
  const list = useFriendPlaces(kind);
  const ctx = useFilterContext();
  const navigate = useNavigate();

  if (status !== "signed-in" || !friends) {
    return (
      <div className="pb-nav">
        <PageHeader title="Friends' places" back />
        <EmptyState icon="users" title="Add friends first" message="Once you have friends, the places they've been, saved and their tips show up here." action={{ label: "Find friends", onClick: () => navigate("/parties?tab=friends") }} />
      </div>
    );
  }

  return (
    <div className="pb-nav">
      <PageHeader title="Friends' places" subtitle={`${list.length} places from ${friends} friend${friends > 1 ? "s" : ""}`} back />
      <div className="px-4">
        <KindChips kind={kind} onChange={setKind} />
        {list.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">Nothing here yet.</p>
        ) : (
          <div className="space-y-3">
            {list.slice(0, 150).map(({ p, s }, i) => (
              <div key={p.id}>
                <PlaceCard place={p} coords={ctx.coords} index={i} />
                <TipsFor s={s} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** /friend/:uid — one friend's places, tips and a shortcut to plan with them. */
export function FriendProfile() {
  const { uid = "" } = useParams();
  const friend = useSocial((s) => s.friends.find((f) => f.uid === uid) ?? null);
  const parties = useSocial((s) => s.parties.filter((p) => p.startsAt > Date.now() && (p.hostUid === uid || p.rsvps[uid] === "going")).length);
  const [kind, setKind] = useState<Kind>("all");
  const list = useFriendPlaces(kind, uid);
  const ctx = useFilterContext();
  const navigate = useNavigate();

  if (!friend) {
    return (
      <div className="pb-nav">
        <PageHeader title="Friend" back />
        <EmptyState icon="users" title="Not in your friends" message="You can only see the places of people you're friends with." action={{ label: "Friends", onClick: () => navigate("/parties?tab=friends") }} />
      </div>
    );
  }

  return (
    <div className="pb-nav">
      <PageHeader title={friend.name} subtitle={friend.handle ? `@${friend.handle}` : undefined} back />
      <div className="px-4">
        <div className="card mt-4 flex items-center gap-4 p-4">
          <Avatar profile={friend} size={60} />
          <div className="min-w-0 flex-1">
            <p className="font-display text-xl font-semibold">{friend.name.split(" ")[0]}'s Bangalore</p>
            <p className="text-sm text-muted">
              {list.length} places{parties ? ` · ${parties} upcoming plan${parties > 1 ? "s" : ""}` : ""}
            </p>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Link to={`/chat/${friend.uid}`} className="btn-ghost">
            <Icon name="note" className="h-4 w-4" /> Message
          </Link>
          <Link to="/parties" className="btn-primary">
            <Icon name="glass" className="h-4 w-4" /> {occasionNow().short}
          </Link>
        </div>
        <KindChips kind={kind} onChange={setKind} />
        {list.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">
            {kind === "all" ? `${friend.name.split(" ")[0]} hasn't shared any places yet.` : "Nothing here yet."}
          </p>
        ) : (
          <div className="space-y-3">
            {list.slice(0, 150).map(({ p, s }, i) => (
              <div key={p.id}>
                <PlaceCard place={p} coords={ctx.coords} index={i} />
                <TipsFor s={s} uid={uid} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
