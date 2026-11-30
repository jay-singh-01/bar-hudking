import { useEffect, useRef, useState } from "react";
import Avatar from "./Avatar";
import Icon from "./Icon";
import { markSeen, social } from "../lib/socialState";
import type { Comment } from "../lib/social";
import { toast } from "../lib/toast";

function stamp(ms: number) {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ", " + d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

const QUICK = ["Running 10 min late", "I'm here!", "Grabbing a table", "Who's in for after?"];

/** Live chat on a party, visible to its audience. */
export default function PartyChat({ partyId, uid, hostUid }: { partyId: string; uid: string; hostUid: string }) {
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLLIElement>(null);
  const first = useRef(true);

  useEffect(() => {
    let unsub = () => {};
    let alive = true;
    social().then((m) => {
      if (!alive) return;
      unsub = m.listenComments(partyId, (c) => {
        setComments(c);
        markSeen(partyId);
      });
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [partyId]);

  useEffect(() => {
    if (!comments?.length) return;
    // Jump to the newest message once loaded, then glide on new ones.
    end.current?.scrollIntoView({ behavior: first.current ? "auto" : "smooth", block: "nearest" });
    first.current = false;
  }, [comments?.length]);

  async function send(msg: string) {
    if (!msg.trim()) return;
    setBusy(true);
    try {
      await (await social()).addComment(partyId, msg);
      setText("");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6">
      <h2 className="eyebrow mb-2">Chat{comments?.length ? ` · ${comments.length}` : ""}</h2>
      <div className="card p-3">
        {comments === null ? (
          <div className="skeleton h-16 rounded-xl" />
        ) : comments.length === 0 ? (
          <p className="px-1 py-3 text-center text-sm text-muted">No messages yet. Say hi, sort out timings, share the plan.</p>
        ) : (
          <ul className="max-h-80 space-y-3 overflow-y-auto px-1 py-1">
            {comments.map((c) => {
              const mine = c.uid === uid;
              return (
                <li key={c.id} className={`chat-in flex gap-2 ${mine ? "flex-row-reverse" : ""}`}>
                  {!mine && <Avatar profile={c} size={26} />}
                  <div className={`group max-w-[78%] ${mine ? "text-right" : ""}`}>
                    {!mine && <p className="mb-0.5 text-[11px] text-muted">{c.name.split(" ")[0]}</p>}
                    <p
                      className={`inline-block rounded-2xl px-3 py-2 text-left text-[15px] leading-snug whitespace-pre-line ${
                        mine ? "rounded-br-md bg-ink text-bg" : "rounded-bl-md bg-surface-2"
                      }`}
                    >
                      {c.text}
                    </p>
                    <p className="mt-0.5 text-[10px] text-faint">
                      {stamp(c.at)}
                      {(mine || uid === hostUid) && (
                        <button
                          className="ml-2 underline opacity-70"
                          onClick={() => social().then((m) => m.deleteComment(partyId, c.id)).catch((e) => toast((e as Error).message))}
                        >
                          Delete
                        </button>
                      )}
                    </p>
                  </div>
                </li>
              );
            })}
            <li ref={end} aria-hidden="true" />
          </ul>
        )}
        <div className="no-scrollbar -mx-3 mt-2 flex gap-2 overflow-x-auto px-3">
          {QUICK.map((q) => (
            <button key={q} className="chip shrink-0 text-xs" disabled={busy} onClick={() => send(q)}>
              {q}
            </button>
          ))}
        </div>
        <form
          className="mt-2 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
            rows={1}
            maxLength={500}
            placeholder="Message the group"
            className="input max-h-28 flex-1 resize-none"
            aria-label="Message"
          />
          <button className="btn-primary h-11 w-11 shrink-0 rounded-full p-0" disabled={busy || !text.trim()} aria-label="Send">
            <Icon name="arrowRight" className="h-5 w-5" />
          </button>
        </form>
      </div>
    </section>
  );
}
