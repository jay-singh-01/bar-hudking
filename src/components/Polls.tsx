import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import BottomSheet from "./BottomSheet";
import Icon from "./Icon";
import Avatar from "./Avatar";
import PlacePhoto from "./PlacePhoto";
import { PickPlaceSheet } from "./PlaceSheets";
import { usePlaces } from "../lib/places";
import { social } from "../lib/socialState";
import { nextDays } from "../lib/partyUtils";
import type { Poll } from "../lib/social";
import type { Profile } from "../lib/partyUtils";
import { toast } from "../lib/toast";

interface DraftOption {
  text: string;
  placeId?: string | null;
}

function weekendDays(): DraftOption[] {
  // The coming Friday, Saturday and Sunday.
  return nextDays(8)
    .map((d) => new Date(`${d}T00:00:00`))
    .filter((d) => [5, 6, 0].includes(d.getDay()))
    .slice(0, 3)
    .map((d) => ({ text: d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" }) }));
}

export function CreatePollSheet({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<DraftOption[]>([{ text: "" }, { text: "" }]);
  const [multi, setMulti] = useState(false);
  const [picking, setPicking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const { index } = usePlaces();
  const filled = options.filter((o) => o.text.trim()).length;

  const setOption = (i: number, patch: Partial<DraftOption>) => setOptions((os) => os.map((o, j) => (j === i ? { ...o, ...patch } : o)));

  async function create() {
    setBusy(true);
    const m = await social();
    try {
      await m.createPoll(groupId, question, options, multi);
      onClose();
    } catch (e) {
      toast(m.friendlyError(e));
      setBusy(false);
    }
  }

  if (picking !== null) {
    return (
      <PickPlaceSheet
        title="Add a place"
        onClose={() => setPicking(null)}
        onPick={(p) => {
          setOption(picking, { text: p.name, placeId: p.id });
          setPicking(null);
        }}
      />
    );
  }

  return (
    <BottomSheet
      title="New poll"
      tall
      onClose={onClose}
      footer={
        <button className="btn-primary w-full" disabled={busy || filled < 2 || !question.trim()} onClick={create}>
          {busy ? "Posting…" : !question.trim() ? "Ask a question" : filled < 2 ? "Add at least two options" : "Post poll"}
        </button>
      }
    >
      <section className="py-4">
        <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={140} placeholder="Ask something… Where to on Friday?" className="input font-display text-lg" autoFocus />
        <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4">
          <button
            className="chip shrink-0 text-xs"
            onClick={() => {
              setQuestion((q) => q || "Which day works?");
              setOptions(weekendDays());
            }}
          >
            <Icon name="calendar" className="h-3.5 w-3.5" /> This weekend
          </button>
          <button
            className="chip shrink-0 text-xs"
            onClick={() => {
              setQuestion((q) => q || "Where should we go?");
              setPicking(options.findIndex((o) => !o.text.trim()) >= 0 ? options.findIndex((o) => !o.text.trim()) : options.length);
              if (options.every((o) => o.text.trim())) setOptions((os) => [...os, { text: "" }]);
            }}
          >
            <Icon name="pin" className="h-3.5 w-3.5" /> Pick places
          </button>
          <button
            className="chip shrink-0 text-xs"
            onClick={() => {
              setQuestion((q) => q || "What time?");
              setOptions(["7 pm", "8 pm", "9 pm"].map((text) => ({ text })));
            }}
          >
            <Icon name="clock" className="h-3.5 w-3.5" /> What time
          </button>
        </div>
      </section>

      <section className="border-t border-line py-4">
        <h3 className="eyebrow mb-2">Options</h3>
        <div className="space-y-2">
          {options.map((o, i) => {
            const place = o.placeId ? index?.byId.get(o.placeId) : undefined;
            return (
              <div key={i} className="flex items-center gap-2">
                {place ? (
                  <PlacePhoto place={place} className="h-11 w-11 shrink-0 rounded-lg" emojiSize="text-lg" />
                ) : (
                  <span className="tabular flex h-11 w-7 shrink-0 items-center justify-center text-sm text-faint">{i + 1}</span>
                )}
                <input value={o.text} onChange={(e) => setOption(i, { text: e.target.value, placeId: null })} maxLength={80} placeholder={`Option ${i + 1}`} className="input min-w-0 flex-1" />
                <button className="shrink-0 rounded-full p-2 text-muted active:bg-surface-2" aria-label="Pick a place" onClick={() => setPicking(i)}>
                  <Icon name="pin" className="h-4 w-4" />
                </button>
                {options.length > 2 && (
                  <button className="-ml-1 shrink-0 p-1.5 text-faint" aria-label="Remove option" onClick={() => setOptions((os) => os.filter((_, j) => j !== i))}>
                    <Icon name="x" className="h-4 w-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {options.length < 10 && (
          <button className="mt-3 text-sm font-medium text-brand" onClick={() => setOptions((os) => [...os, { text: "" }])}>
            + Add option
          </button>
        )}
        <label className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-line p-3">
          <span>
            <span className="block text-[15px]">Allow more than one answer</span>
            <span className="block text-xs text-muted">Good for “which days work for you?”</span>
          </span>
          <input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} className="h-5 w-5 accent-[var(--brand)]" />
        </label>
      </section>
    </BottomSheet>
  );
}

/** A live poll in the group chat: tap to vote, bars fill as votes come in. */
export function PollCard({ groupId, pollId, uid, people, fallback }: { groupId: string; pollId: string; uid: string; people: Map<string, Profile>; fallback: string }) {
  const [poll, setPoll] = useState<Poll | null | undefined>(undefined);
  const [pending, setPending] = useState<string[] | null>(null);
  const { index } = usePlaces();

  useEffect(() => {
    let unsub = () => {};
    let alive = true;
    social().then((m) => {
      if (alive) unsub = m.listenPoll(groupId, pollId, (p) => {
        setPoll(p);
        setPending(null);
      });
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [groupId, pollId]);

  if (poll === undefined) return <div className="skeleton h-40 w-72 max-w-full rounded-2xl" />;
  if (poll === null) return <p className="rounded-[20px] border border-line bg-surface px-3.5 py-2 text-[15px]">Poll: {fallback}</p>;

  const mine = pending ?? poll.votes[uid] ?? [];
  const voters = Object.entries(poll.votes).filter(([, v]) => v.length);
  const counts = new Map(poll.options.map((o) => [o.id, voters.filter(([, v]) => v.includes(o.id)).length]));
  const top = Math.max(0, ...counts.values());

  async function vote(optionId: string) {
    if (poll!.closed) return;
    const next = poll!.multi ? (mine.includes(optionId) ? mine.filter((x) => x !== optionId) : [...mine, optionId]) : mine.includes(optionId) ? [] : [optionId];
    setPending(next);
    const m = await social();
    try {
      await m.votePoll(groupId, pollId, next);
    } catch (e) {
      setPending(null);
      toast(m.friendlyError(e));
    }
  }

  return (
    <div className="card w-72 max-w-full p-4 text-left">
      <p className="eyebrow !text-[10px]">{poll.closed ? "Poll · final results" : poll.multi ? "Poll · pick any" : "Poll"}</p>
      <p className="font-display mt-1 text-lg leading-snug font-semibold">{poll.question}</p>
      <div className="mt-3 space-y-2">
        {poll.options.map((o) => {
          const n = counts.get(o.id) ?? 0;
          const pct = voters.length ? Math.round((n / voters.length) * 100) : 0;
          const chosen = mine.includes(o.id);
          const winner = poll.closed && n === top && n > 0;
          const place = o.placeId ? index?.byId.get(o.placeId) : undefined;
          const who = voters.filter(([, v]) => v.includes(o.id)).map(([u]) => people.get(u)).filter((p): p is Profile => !!p);
          return (
            <button
              key={o.id}
              disabled={poll.closed}
              onClick={() => vote(o.id)}
              className={`press relative block w-full overflow-hidden rounded-xl border text-left transition-colors ${chosen ? "border-ink" : "border-line"} ${poll.closed ? "cursor-default" : ""}`}
              aria-pressed={chosen}
            >
              <span
                className={`absolute inset-y-0 left-0 transition-[width] duration-500 ease-out ${winner ? "bg-brand/25" : "bg-surface-2"}`}
                style={{ width: `${pct}%` }}
                aria-hidden="true"
              />
              <span className="relative flex items-center gap-2.5 px-3 py-2.5">
                {place && <PlacePhoto place={place} className="h-8 w-8 shrink-0 rounded-md" emojiSize="text-sm" />}
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center ${poll.multi ? "rounded-md" : "rounded-full"} border transition-colors ${chosen ? "border-ink bg-ink text-bg" : "border-line"}`}>
                  {chosen && <Icon name="check" className="h-3 w-3" />}
                </span>
                <span className="min-w-0 flex-1 truncate text-[15px]">{o.text}</span>
                <span className="flex items-center gap-1.5">
                  <span className="flex">
                    {who.slice(0, 3).map((p, k) => (
                      <span key={p.uid} style={{ marginLeft: k ? -6 : 0 }}>
                        <Avatar profile={p} size={18} ring />
                      </span>
                    ))}
                  </span>
                  <span className="tabular w-8 text-right text-xs text-muted">{voters.length ? `${pct}%` : ""}</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex items-center justify-between text-[11px] text-muted">
        <span>
          {voters.length} {voters.length === 1 ? "vote" : "votes"}
          {!poll.closed && (mine.length ? " · tap again to change" : " · tap to vote")}
        </span>
        <span className="flex gap-3">
          {poll.options.some((o) => o.placeId) && poll.closed && top > 0 && (() => {
            const win = poll.options.find((o) => (counts.get(o.id) ?? 0) === top && o.placeId);
            return win ? (
              <Link to={`/place/${encodeURIComponent(win.placeId!)}`} className="font-medium text-brand">
                Open winner
              </Link>
            ) : null;
          })()}
          {poll.createdBy === uid && !poll.closed && (
            <button
              className="underline"
              onClick={() =>
                window.confirm("Close this poll? Nobody can vote after.") &&
                social()
                  .then((m) => m.closePoll(groupId, pollId).catch((e) => toast(m.friendlyError(e))))
                  .catch(() => {})
              }
            >
              Close poll
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
