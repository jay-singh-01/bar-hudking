import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import PlacePhoto from "./PlacePhoto";
import Avatar from "./Avatar";
import Icon from "./Icon";
import { usePlaces } from "../lib/places";
import { TYPE_META } from "../lib/discover";
import { markSeen, social } from "../lib/socialState";
import type { Comment } from "../lib/social";
import { toast } from "../lib/toast";

type Social = Awaited<ReturnType<typeof social>>;

const GROUP_GAP = 5 * 60 * 1000;

function time(ms: number) {
  return new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

function dayLabel(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

export interface ChatBoxProps {
  uid: string;
  /** Read marker key (party id, `dm:<pairId>` or `grp:<groupId>`). */
  seenKey: string;
  subscribe: (m: Social, cb: (c: Comment[]) => void) => () => void;
  send: (m: Social, text: string) => Promise<void>;
  /** One-tap replies, offered while the conversation is empty. */
  quick?: string[];
  empty: string;
  /** Show sender names (group chats). */
  names?: boolean;
  /** Full-screen conversation (friend/group chat) instead of a card on a page. */
  full?: boolean;
  /** Actions above the message box (share a place, poll, split a bill…). */
  toolbar?: ReactNode;
  /** Where a bill card links to (group chats). */
  billHref?: (billId: string) => string;
  /** Custom rendering for rich messages (e.g. polls). Return null to fall through. */
  renderAttachment?: (c: Comment, mine: boolean) => ReactNode | null;
}

/** Live chat used by party, friend and group chat. Messages are permanent: no delete. */
export default function ChatBox({ uid, seenKey, subscribe, send, quick = [], empty, names = true, full, toolbar, billHref, renderAttachment }: ChatBoxProps) {
  const [messages, setMessages] = useState<Comment[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // Messages present at first load don't animate in; later ones do.
  const initial = useRef<Set<string> | null>(null);
  const sub = useRef(subscribe);
  sub.current = subscribe;

  useEffect(() => {
    let unsub = () => {};
    let alive = true;
    social().then((m) => {
      if (!alive) return;
      unsub = sub.current(m, (c) => {
        if (!initial.current) initial.current = new Set(c.map((x) => x.id));
        setMessages(c);
        markSeen(seenKey);
      });
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [seenKey]);

  // Keep the newest message in view: jump on first load, glide when a new one
  // arrives if you're already near the bottom (or it's yours).
  const count = messages?.length ?? 0;
  const lastMine = messages?.[count - 1]?.uid === uid;
  const loadedOnce = useRef(false);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !count) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (!loadedOnce.current) {
      el.scrollTop = el.scrollHeight;
      loadedOnce.current = true;
    } else if (near || lastMine) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [count, lastMine]);

  // Like WhatsApp: if you were at the latest message when the keyboard opens
  // (or the screen otherwise resizes), stay pinned to it.
  const atBottom = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Grow the box with what you type (up to ~5 lines).
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text]);

  async function submit(msg: string) {
    if (!msg.trim() || busy) return;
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

  const thread = (
    <div
      ref={list}
      className={full ? "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3 pb-2" : "max-h-96 overflow-y-auto overscroll-contain px-1 py-1"}
      role="log"
      aria-live="polite"
      onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }}
    >
      {messages === null ? (
        <div className="space-y-3 py-2">
          <div className="skeleton h-10 w-2/3 rounded-2xl" />
          <div className="skeleton ml-auto h-10 w-1/2 rounded-2xl" />
        </div>
      ) : messages.length === 0 ? (
        <div className={`flex flex-col items-center justify-center text-center ${full ? "h-full px-6" : "py-6"}`}>
          {full && (
            <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-full border border-brand/40 text-brand">
              <Icon name="note" className="h-6 w-6" />
            </span>
          )}
          <p className="max-w-xs text-sm text-muted">{empty}</p>
        </div>
      ) : (
        messages.map((c, i) => {
          const prev = messages[i - 1];
          const next = messages[i + 1];
          const newDay = !prev || new Date(prev.at).toDateString() !== new Date(c.at).toDateString();
          const first = newDay || prev.uid !== c.uid || c.at - prev.at > GROUP_GAP;
          const last = !next || next.uid !== c.uid || next.at - c.at > GROUP_GAP || new Date(next.at).toDateString() !== new Date(c.at).toDateString();
          const mine = c.uid === uid;
          const animate = initial.current && !initial.current.has(c.id);
          const rich = renderAttachment?.(c, mine) ?? (c.kind === "place" && c.placeId ? <PlaceMessage placeId={c.placeId} fallback={c.text} /> : c.kind === "bill" && c.billId ? <BillMessage href={billHref?.(c.billId) ?? `/bill/${c.billId}`} text={c.text} /> : null);
          const corners = mine ? `rounded-[20px] ${first ? "" : "rounded-tr-md"} rounded-br-md` : `rounded-[20px] ${first ? "" : "rounded-tl-md"} rounded-bl-md`;
          return (
            <Fragment key={c.id}>
              {newDay && (
                <div className="my-3 flex justify-center first:mt-0">
                  <span className="rounded-full bg-surface-2 px-3 py-1 text-[11px] font-medium text-muted">{dayLabel(c.at)}</span>
                </div>
              )}
              <div className={`flex items-end gap-2 ${mine ? "justify-end" : ""} ${first ? "mt-3" : "mt-0.5"} ${animate ? "msg-in" : ""}`}>
                {!mine && <span className="w-7 shrink-0">{last && <Avatar profile={c} size={28} />}</span>}
                <div className={`flex max-w-[78%] min-w-0 flex-col ${mine ? "items-end" : "items-start"}`}>
                  {!mine && names && first && <span className="mb-1 ml-3 text-[11px] font-medium text-muted">{c.name.split(" ")[0]}</span>}
                  {rich ?? (
                    <p className={`px-3.5 py-2 text-[15px] leading-snug break-words whitespace-pre-line ${corners} ${mine ? "bg-ink text-bg" : "border border-line bg-surface"}`}>{c.text}</p>
                  )}
                  {last && <span className={`mt-1 text-[10px] text-faint ${mine ? "mr-1" : "ml-3"}`}>{time(c.at)}</span>}
                </div>
              </div>
            </Fragment>
          );
        })
      )}
    </div>
  );

  const composer = (
    <div className={full ? "chat-composer glass border-t border-line px-3 pt-2" : "mt-2"} style={full ? { paddingBottom: "calc(0.6rem + env(safe-area-inset-bottom))" } : undefined}>
      {toolbar && <div className="no-scrollbar -mx-3 mb-2 flex gap-2 overflow-x-auto px-3">{toolbar}</div>}
      {quick.length > 0 && messages?.length === 0 && (
        <div className="no-scrollbar -mx-3 mb-2 flex gap-2 overflow-x-auto px-3">
          {quick.map((q) => (
            <button key={q} className="chip shrink-0 text-xs" disabled={busy} onClick={() => submit(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <textarea
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends on a keyboard; on phones the return key adds a line.
            if (e.key === "Enter" && !e.shiftKey && !window.matchMedia("(pointer: coarse)").matches) {
              e.preventDefault();
              submit(text);
            }
          }}
          rows={1}
          maxLength={1000}
          placeholder="Message"
          enterKeyHint="send"
          className="max-h-[132px] min-h-[44px] flex-1 resize-none rounded-[22px] border border-line bg-surface px-4 py-[11px] text-[15px] leading-snug outline-none placeholder:text-faint focus:border-ink/40"
          aria-label="Message"
        />
        <button
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand transition-[transform,opacity] duration-200 active:scale-90 ${text.trim() ? "" : "scale-90 opacity-40"}`}
          disabled={busy || !text.trim()}
          aria-label="Send"
        >
          <Icon name="arrowRight" className="h-5 w-5 -rotate-90" />
        </button>
      </form>
    </div>
  );

  if (full) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {thread}
        {composer}
      </div>
    );
  }
  return (
    <div className="card p-3">
      {thread}
      {composer}
    </div>
  );
}

function BillMessage({ href, text }: { href: string; text: string }) {
  return (
    <Link to={href} className="card press flex max-w-full items-center gap-3 p-3 text-left">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand/40 text-brand">
        <Icon name="wallet" className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className="eyebrow block !text-[10px]">Bill split</span>
        <span className="block truncate text-[15px] font-semibold">{text}</span>
        <span className="block text-xs text-muted">Tap to see your share</span>
      </span>
    </Link>
  );
}

/** A place shared in a chat: photo, name, rating, area — tap to open it. */
function PlaceMessage({ placeId, fallback }: { placeId: string; fallback: string }) {
  const { index } = usePlaces();
  const p = index?.byId.get(placeId);
  if (!p) return <p className="rounded-[20px] border border-line bg-surface px-3.5 py-2 text-[15px]">{fallback}</p>;
  return (
    <Link to={`/place/${encodeURIComponent(p.id)}`} className="card press block w-60 max-w-full overflow-hidden text-left">
      <div className="relative h-28">
        <PlacePhoto place={p} className="h-full w-full" />
      </div>
      <div className="p-3">
        <p className="truncate font-semibold">{p.name}</p>
        <p className="truncate text-xs text-muted">{[p.rating ? `★ ${p.rating.toFixed(1)}` : null, TYPE_META[p.type].label, p.area].filter(Boolean).join(" · ")}</p>
      </div>
    </Link>
  );
}
