import { useMemo, useState, type ReactNode } from "react";
import BottomSheet from "./BottomSheet";
import Icon from "./Icon";
import Avatar, { AvatarStack } from "./Avatar";
import PlacePhoto from "./PlacePhoto";
import { usePlaces } from "../lib/places";
import { isComplete, qualityScore, searchScore, TYPE_META } from "../lib/discover";
import { live, useUserData } from "../lib/store";
import { social, useSocial } from "../lib/socialState";
import { toast } from "../lib/toast";
import type { Place } from "../lib/types";

function PlaceRow({ p, right, onClick }: { p: Place; right?: React.ReactNode; onClick?: () => void }) {
  return (
    <button className="flex w-full items-center gap-3 py-2.5 text-left" onClick={onClick}>
      <PlacePhoto place={p} className="h-11 w-11 shrink-0 rounded-lg" emojiSize="text-lg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{p.name}</span>
        <span className="block truncate text-xs text-muted">
          {[p.rating ? `★ ${p.rating.toFixed(1)}` : null, TYPE_META[p.type].label, p.area].filter(Boolean).join(" · ")}
        </span>
      </span>
      {right}
    </button>
  );
}

/** Search the catalogue (or pick from favourites) and choose one place. */
export function PickPlaceSheet({ title = "Share a place", onPick, onClose }: { title?: string; onPick: (p: Place) => void; onClose: () => void }) {
  const { index } = usePlaces();
  const favs = useUserData((d) => d.favorites);
  const [q, setQ] = useState("");
  const results = useMemo(() => {
    if (!index) return [];
    const query = q.trim();
    if (query.length < 2) {
      return live(favs)
        .map((f) => index.byId.get(f.placeId))
        .filter((p): p is Place => !!p)
        .slice(0, 12);
    }
    return index.places
      .filter((p) => !p.status && isComplete(p))
      .map((p) => ({ p, s: searchScore(p, query) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || qualityScore(b.p) - qualityScore(a.p))
      .slice(0, 12)
      .map((x) => x.p);
  }, [index, q, favs]);

  return (
    <BottomSheet title={title} tall onClose={onClose}>
      <div className="relative pt-3">
        <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 mt-1.5 h-4 w-4 -translate-y-1/2 text-faint" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bars, pubs, restaurants" className="input pl-9" autoFocus />
      </div>
      {q.trim().length < 2 && results.length > 0 && <p className="eyebrow mt-4">Your favourites</p>}
      <ul className="mt-1 divide-y divide-line">
        {results.map((p) => (
          <li key={p.id}>
            <PlaceRow p={p} onClick={() => onPick(p)} right={<Icon name="arrowRight" className="h-4 w-4 text-faint" />} />
          </li>
        ))}
      </ul>
      {q.trim().length >= 2 && results.length === 0 && <p className="py-8 text-center text-sm text-muted">No places match “{q.trim()}”.</p>}
    </BottomSheet>
  );
}

type Target = { groupId: string } | { friendUid: string };
type SocialModule = Awaited<ReturnType<typeof social>>;

/** Send something (a place, a bill) to any of my groups or friends. */
export function SendSheet({
  title,
  preview,
  send,
  prepare,
  onClose,
}: {
  title: string;
  preview: ReactNode;
  send: (m: SocialModule, target: Target) => Promise<void>;
  /** Runs once before the first send (e.g. save the bill to the account). */
  prepare?: () => Promise<void>;
  onClose: () => void;
}) {
  const groups = useSocial((s) => s.groups);
  const friends = useSocial((s) => s.friends);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [prepared, setPrepared] = useState(false);
  const lookup = useMemo(() => new Map(friends.map((f) => [f.uid, f])), [friends]);

  async function go(key: string, target: Target) {
    setBusy(key);
    const m = await social();
    try {
      if (prepare && !prepared) {
        await prepare();
        setPrepared(true);
      }
      await send(m, target);
      setSent((s) => new Set(s).add(key));
    } catch (e) {
      toast(m.friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  const button = (key: string, target: Target) =>
    sent.has(key) ? (
      <span className="flex items-center gap-1 text-xs font-medium text-brand">
        <Icon name="check" className="h-4 w-4" /> Sent
      </span>
    ) : (
      <button className="btn-primary shrink-0 px-3.5 py-1.5 text-xs" disabled={busy === key} onClick={() => go(key, target)}>
        {busy === key ? "…" : "Send"}
      </button>
    );

  return (
    <BottomSheet title={title} tall onClose={onClose}>
      <div className="mt-3 rounded-xl border border-line px-3">{preview}</div>
      {groups.length === 0 && friends.length === 0 && (
        <p className="py-8 text-center text-sm text-muted">Add friends or create a group in Parties to share with them.</p>
      )}
      {groups.length > 0 && (
        <>
          <p className="eyebrow mt-5 mb-1">Groups</p>
          <ul className="divide-y divide-line">
            {groups.map((g) => (
              <li key={g.id} className="flex items-center gap-3 py-2.5">
                <AvatarStack people={g.members.map((u) => lookup.get(u)).filter((p): p is NonNullable<typeof p> => !!p)} max={3} size={24} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">{g.name}</span>
                  <span className="block text-xs text-muted">{g.members.length} people</span>
                </span>
                {button(`g:${g.id}`, { groupId: g.id })}
              </li>
            ))}
          </ul>
        </>
      )}
      {friends.length > 0 && (
        <>
          <p className="eyebrow mt-5 mb-1">Friends</p>
          <ul className="divide-y divide-line">
            {friends.map((f) => (
              <li key={f.uid} className="flex items-center gap-3 py-2.5">
                <Avatar profile={f} size={34} />
                <span className="min-w-0 flex-1 truncate text-[15px]">{f.name}</span>
                {button(`f:${f.uid}`, { friendUid: f.uid })}
              </li>
            ))}
          </ul>
        </>
      )}
    </BottomSheet>
  );
}

/** From a place page: send it to any of my groups or friends. */
export function SendPlaceSheet({ place, onClose }: { place: Place; onClose: () => void }) {
  return <SendSheet title="Send to friends" preview={<PlaceRow p={place} />} send={(m, target) => m.sharePlace(target, place)} onClose={onClose} />;
}
