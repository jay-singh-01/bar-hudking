import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Avatar from "./Avatar";
import { signalPeople, useFriendLookup, useFriendSignal } from "../lib/useFriends";
import { social, useSocial } from "../lib/socialState";
import { toast } from "../lib/toast";

function ago(ms: number) {
  const days = Math.floor((Date.now() - ms) / 86400000);
  if (days < 1) return "today";
  if (days < 30) return `${days}d ago`;
  return new Date(ms).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

function monthOf(day: string) {
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

/** Place page: which friends have been or saved it, their tips, and my own tip. */
export default function FriendsOnPlace({ placeId }: { placeId: string }) {
  const status = useSocial((s) => s.status);
  const hasHandle = useSocial((s) => !!s.me?.handle);
  const signal = useFriendSignal(placeId);
  const lookup = useFriendLookup();
  const myTip = useSocial((s) => s.myTips[placeId]?.text ?? "");
  const [draft, setDraft] = useState(myTip);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(myTip), [myTip]);

  if (status !== "signed-in" || !hasHandle) return null;
  const name = (uid: string) => lookup.get(uid)?.name ?? "A friend";
  const been = signal?.been.filter((b) => lookup.has(b.uid)) ?? [];
  const savedOnly = signal ? signalPeople({ saved: signal.saved.filter((u) => !been.some((b) => b.uid === u)), been: [], tips: [] }, lookup) : [];
  const tips = signal?.tips.filter((t) => lookup.has(t.uid)) ?? [];

  async function save(text: string) {
    setBusy(true);
    try {
      await (await social()).setTip(placeId, text);
      toast(text.trim() ? "Tip shared with your friends" : "Tip removed");
      setEditing(false);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const ratings = been.map((b) => b.rating).filter((r): r is number => r !== null);
  const crewAvg = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;

  return (
    <div>
      {crewAvg !== null && (
        <p className="mb-3 flex items-baseline gap-2">
          <span className="font-display tabular text-2xl font-semibold text-brand">★ {crewAvg.toFixed(1)}</span>
          <span className="text-sm text-muted">
            your crew's rating · {ratings.length} {ratings.length === 1 ? "rating" : "ratings"}
          </span>
        </p>
      )}
      {been.length > 0 && (
        <ul className="mb-3 space-y-2.5">
          {been.map((b) => (
            <li key={b.uid}>
              <Link to={`/friend/${b.uid}`} className="flex items-center gap-3">
                <Avatar profile={lookup.get(b.uid)!} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">{name(b.uid)}</span>
                  <span className="block text-xs text-muted">
                    Been {b.n > 1 ? `${b.n}×` : "once"} · last {monthOf(b.last)}
                  </span>
                </span>
                {b.rating !== null && <span className="tabular text-sm font-semibold text-brand">★ {b.rating}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {savedOnly.length > 0 && (
        <p className="mb-3 flex items-center gap-2 text-sm text-muted">
          <span className="flex">
            {savedOnly.slice(0, 4).map((p, i) => (
              <span key={p.uid} style={{ marginLeft: i ? -6 : 0 }}>
                <Avatar profile={p} size={22} ring />
              </span>
            ))}
          </span>
          Saved by {savedOnly.map((p) => p.name.split(" ")[0]).join(", ")}
        </p>
      )}

      {tips.length > 0 && (
        <div className="mb-4 space-y-2">
          {tips.map((t) => (
            <figure key={t.uid} className="rounded-xl border border-line bg-surface p-3">
              <blockquote className="text-[15px] leading-snug">“{t.text}”</blockquote>
              <figcaption className="mt-2 flex items-center gap-2 text-xs text-muted">
                <Avatar profile={lookup.get(t.uid)!} size={18} />
                {name(t.uid)} · {ago(t.at)}
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      {myTip && !editing ? (
        <div className="rounded-xl border border-dashed border-line p-3">
          <p className="eyebrow mb-1">Your tip for friends</p>
          <p className="text-[15px]">“{myTip}”</p>
          <div className="mt-2 flex gap-4 text-xs">
            <button className="text-muted underline" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button className="text-rose-400 underline" disabled={busy} onClick={() => save("")}>
              Remove
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) save(draft);
          }}
        >
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={280}
            rows={2}
            placeholder="Tip for your friends — what to order, what to skip, service, parking…"
            className="input resize-none"
            aria-label="Tip for your friends"
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[11px] text-faint">Only your friends see tips.</span>
            <button className="btn-ghost px-4 py-2 text-[13px]" disabled={busy || !draft.trim() || draft.trim() === myTip}>
              {busy ? "Sharing…" : "Share tip"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
