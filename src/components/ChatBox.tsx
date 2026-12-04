import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import PlacePhoto from "./PlacePhoto";
import { usePlaces } from "../lib/places";
import { TYPE_META } from "../lib/discover";
import Avatar from "./Avatar";
import Icon from "./Icon";
import { markSeen, social } from "../lib/socialState";
import type { Comment } from "../lib/social";
import { toast } from "../lib/toast";

type Social = Awaited<ReturnType<typeof social>>;

function stamp(ms: number) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, ${time}`;
}

export interface ChatBoxProps {
  uid: string;
  /** Read marker key (party id, or `dm:<pairId>`). */
  seenKey: string;
  subscribe: (m: Social, cb: (c: Comment[]) => void) => () => void;
  send: (m: Social, text: string) => Promise<void>;
  remove: (m: Social, id: string) => Promise<void>;
  canDelete: (c: Comment) => boolean;
  quick?: string[];
  empty: string;
  /** Show sender names above bubbles (group chats). */
  names?: boolean;
  /** Fill the screen (friend chat page) instead of a capped card. */
  full?: boolean;
  /** Actions shown above the message box (share a place, split a bill…). */
  toolbar?: ReactNode;
  /** Where a bill card links to (group chats). */
  billHref?: (billId: string) => string;
}

/** Live chat thread used by party chat and friend chat. */
export default function ChatBox({ uid, seenKey, subscribe, send, remove, canDelete, quick = [], empty, names = true, full, toolbar, billHref }: ChatBoxProps) {
  const [messages, setMessages] = useState<Comment[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLLIElement>(null);
  const first = useRef(true);
  // Callers pass inline functions; keep the latest without resubscribing.
  const sub = useRef(subscribe);
  sub.current = subscribe;

  useEffect(() => {
    let unsub = () => {};
    let alive = true;
    social().then((m) => {
      if (!alive) return;
      unsub = sub.current(m, (c) => {
        setMessages(c);
        markSeen(seenKey);
      });
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [seenKey]);

  useEffect(() => {
    if (!messages?.length) return;
    // Jump to the newest message once loaded, then glide on new ones.
    end.current?.scrollIntoView({ behavior: first.current ? "auto" : "smooth", block: "nearest" });
    first.current = false;
  }, [messages?.length]);

  async function submit(msg: string) {
    if (!msg.trim()) return;
    setBusy(true);
    const m = await social();
    try {
      await send(m, msg);
      setText("");
    } catch (e) {
      toast(m.friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`card flex flex-col p-3 ${full ? "min-h-[60vh]" : ""}`}>
      {messages === null ? (
        <div className="skeleton h-16 rounded-xl" />
      ) : messages.length === 0 ? (
        <p className={`px-1 py-3 text-center text-sm text-muted ${full ? "my-auto" : ""}`}>{empty}</p>
      ) : (
        <ul className={`space-y-3 overflow-y-auto px-1 py-1 ${full ? "max-h-[62vh] flex-1" : "max-h-80"}`}>
          {messages.map((c, i) => {
            const mine = c.uid === uid;
            const grouped = i > 0 && messages[i - 1].uid === c.uid && c.at - messages[i - 1].at < 5 * 60 * 1000;
            return (
              <li key={c.id} className={`chat-in flex gap-2 ${mine ? "flex-row-reverse" : ""} ${grouped ? "!mt-1" : ""}`}>
                {!mine && (grouped ? <span className="w-[26px] shrink-0" /> : <Avatar profile={c} size={26} />)}
                <div className={`max-w-[78%] ${mine ? "text-right" : ""}`}>
                  {!mine && names && !grouped && <p className="mb-0.5 text-[11px] text-muted">{c.name.split(" ")[0]}</p>}
                  {c.kind === "place" && c.placeId ? (
                    <PlaceMessage placeId={c.placeId} fallback={c.text} />
                  ) : c.kind === "bill" && c.billId && billHref ? (
                    <Link to={billHref(c.billId)} className="card inline-flex max-w-full items-center gap-3 p-3 text-left">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand/40 text-brand">
                        <Icon name="wallet" className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="eyebrow block !text-[10px]">Bill split</span>
                        <span className="block truncate text-[15px] font-semibold">{c.text}</span>
                        <span className="block text-xs text-muted">Tap to see your share</span>
                      </span>
                    </Link>
                  ) : (
                    <p
                      className={`inline-block rounded-2xl px-3 py-2 text-left text-[15px] leading-snug break-words whitespace-pre-line ${
                        mine ? "rounded-br-md bg-ink text-bg" : "rounded-bl-md bg-surface-2"
                      }`}
                    >
                      {c.text}
                    </p>
                  )}
                  <p className="mt-0.5 text-[10px] text-faint">
                    {stamp(c.at)}
                    {canDelete(c) && (
                      <button
                        className="ml-2 underline opacity-70"
                        onClick={() =>
                          social()
                            .then((m) => remove(m, c.id).catch((e) => toast(m.friendlyError(e))))
                            .catch(() => {})
                        }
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
      {toolbar && <div className="no-scrollbar -mx-3 mt-2 flex gap-2 overflow-x-auto px-3">{toolbar}</div>}
      {quick.length > 0 && (
        <div className="no-scrollbar -mx-3 mt-2 flex gap-2 overflow-x-auto px-3">
          {quick.map((q) => (
            <button key={q} className="chip shrink-0 text-xs" disabled={busy} onClick={() => submit(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
      <form
        className="mt-2 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit(text);
            }
          }}
          rows={1}
          maxLength={1000}
          placeholder="Message"
          className="input max-h-28 flex-1 resize-none"
          aria-label="Message"
        />
        <button className="btn-primary h-11 w-11 shrink-0 rounded-full p-0" disabled={busy || !text.trim()} aria-label="Send">
          <Icon name="arrowRight" className="h-5 w-5" />
        </button>
      </form>
    </div>
  );
}

/** A place shared in a chat: photo, name, rating, area — tap to open it. */
function PlaceMessage({ placeId, fallback }: { placeId: string; fallback: string }) {
  const { index } = usePlaces();
  const p = index?.byId.get(placeId);
  if (!p) return <p className="inline-block rounded-2xl bg-surface-2 px-3 py-2 text-[15px]">{fallback}</p>;
  return (
    <Link to={`/place/${encodeURIComponent(p.id)}`} className="card inline-block w-60 max-w-full overflow-hidden text-left">
      <div className="relative h-28">
        <PlacePhoto place={p} className="h-full w-full" />
      </div>
      <div className="p-3">
        <p className="truncate font-semibold">{p.name}</p>
        <p className="truncate text-xs text-muted">
          {[p.rating ? `★ ${p.rating.toFixed(1)}` : null, TYPE_META[p.type].label, p.area].filter(Boolean).join(" · ")}
        </p>
      </div>
    </Link>
  );
}
