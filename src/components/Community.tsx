// Community-added happy hours / offers and events: on place pages and Discover.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import BottomSheet from "./BottomSheet";
import Icon from "./Icon";
import PlacePhoto from "./PlacePhoto";
import { social, useSocial } from "../lib/socialState";
import { EVENT_KINDS, offerActive, offerWhen, type EventKind, type Offer, type PlaceEvent } from "../lib/crew";
import { dayKey, formatDayLabel, formatTime, isToday, nextDays } from "../lib/partyUtils";
import { usePlaces } from "../lib/places";
import { useNow } from "../lib/useFilterContext";
import type { Place } from "../lib/types";
import { toast } from "../lib/toast";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const kindLabel = (k: EventKind) => EVENT_KINDS.find((e) => e.id === k)?.label ?? "Event";

/** Place page: happy hours, offers and upcoming events, plus "add" for signed-in people. */
export function PlaceCommunity({ place }: { place: Place }) {
  // Select the stable arrays, filter outside: a selector that builds a new array
  // every time makes useSyncExternalStore re-render forever.
  const allOffers = useSocial((s) => s.offers);
  const allEvents = useSocial((s) => s.events);
  const offers = useMemo(() => allOffers.filter((o) => o.placeId === place.id), [allOffers, place.id]);
  const events = useMemo(() => allEvents.filter((e) => e.placeId === place.id && e.startsAt > Date.now() - 6 * 3600000), [allEvents, place.id]);
  const uid = useSocial((s) => s.me?.uid ?? null);
  const signedIn = useSocial((s) => s.status === "signed-in" && !!s.me?.handle);
  const now = useNow();
  const [adding, setAdding] = useState<"offer" | "event" | null>(null);

  if (!signedIn && !offers.length && !events.length) return null;
  const remove = (fn: (m: Awaited<ReturnType<typeof social>>) => Promise<void>) =>
    window.confirm("Remove this?") &&
    social()
      .then((m) => fn(m).catch((e) => toast(m.friendlyError(e))))
      .catch(() => {});

  return (
    <section className="border-t border-line py-6">
      <h2 className="font-display mb-3 text-xl font-semibold">Happy hours & events</h2>
      {offers.length > 0 && (
        <ul className="space-y-2">
          {offers.map((o) => {
            const live = offerActive(o, now);
            return (
              <li key={o.id} className={`rounded-xl border p-3 ${live ? "border-brand/60 bg-brand/5" : "border-line"}`}>
                <p className="flex items-center gap-2 text-[11px] font-semibold tracking-wide uppercase">
                  <span className={live ? "text-brand" : "text-muted"}>{o.kind === "happy-hour" ? "Happy hour" : "Offer"}</span>
                  {live && <span className="rounded-full bg-brand px-1.5 py-0.5 text-[9px] text-on-brand">On now</span>}
                </p>
                <p className="mt-1 text-[15px]">{o.text}</p>
                <p className="mt-1 flex items-center justify-between text-xs text-muted">
                  <span>
                    {offerWhen(o)} · added by {o.uid === uid ? "you" : o.name.split(" ")[0]}
                  </span>
                  {o.uid === uid && (
                    <button className="underline" onClick={() => remove((m) => m.deleteOffer(o.id))}>
                      Remove
                    </button>
                  )}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {events.length > 0 && (
        <ul className={`space-y-2 ${offers.length ? "mt-3" : ""}`}>
          {events.map((e) => (
            <li key={e.id} className="flex items-center gap-3 rounded-xl border border-line p-3">
              <span className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg bg-surface-2">
                <span className="text-[9px] uppercase text-muted">{new Date(e.startsAt).toLocaleDateString("en-IN", { month: "short" })}</span>
                <span className="font-display tabular text-base leading-none font-semibold">{new Date(e.startsAt).getDate()}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{e.title}</span>
                <span className="block text-xs text-muted">
                  {kindLabel(e.kind)} · {formatDayLabel(dayKey(e.startsAt))}, {formatTime(e.startsAt)}
                </span>
              </span>
              {e.uid === uid && (
                <button className="text-xs text-muted underline" onClick={() => remove((m) => m.deleteEvent(e.id))}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!offers.length && !events.length && <p className="text-sm text-muted">Know a happy hour or an event here? Add it for everyone.</p>}
      {signedIn && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button className="btn-ghost py-2.5 text-[13px]" onClick={() => setAdding("offer")}>
            <Icon name="plus" className="h-4 w-4" /> Happy hour / offer
          </button>
          <button className="btn-ghost py-2.5 text-[13px]" onClick={() => setAdding("event")}>
            <Icon name="plus" className="h-4 w-4" /> Event
          </button>
        </div>
      )}
      {adding === "offer" && <AddOfferSheet place={place} onClose={() => setAdding(null)} />}
      {adding === "event" && <AddEventSheet place={place} onClose={() => setAdding(null)} />}
    </section>
  );
}

function AddOfferSheet({ place, onClose }: { place: Place; onClose: () => void }) {
  const [kind, setKind] = useState<Offer["kind"]>("happy-hour");
  const [text, setText] = useState("");
  const [days, setDays] = useState<number[]>([]);
  const [timed, setTimed] = useState(true);
  const [from, setFrom] = useState("16:00");
  const [to, setTo] = useState("20:00");
  const [busy, setBusy] = useState(false);
  return (
    <BottomSheet
      title="Add a happy hour or offer"
      tall
      onClose={onClose}
      footer={
        <button
          className="btn-primary w-full"
          disabled={busy || !text.trim()}
          onClick={async () => {
            setBusy(true);
            const m = await social();
            try {
              await m.addOffer({ placeId: place.id, kind, text, days, from: timed ? from : null, to: timed ? to : null });
              toast("Added — thanks for the tip");
              onClose();
            } catch (e) {
              toast(m.friendlyError(e));
              setBusy(false);
            }
          }}
        >
          {busy ? "Adding…" : "Add for everyone"}
        </button>
      }
    >
      <div className="space-y-4 py-4">
        <div className="flex gap-2">
          {(["happy-hour", "offer"] as const).map((k) => (
            <button key={k} aria-pressed={!!(kind === k)} className={`chip ${kind === k ? "chip-on" : ""}`} onClick={() => setKind(k)}>
              {k === "happy-hour" ? "Happy hour" : "Offer / discount"}
            </button>
          ))}
        </div>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={160}
          placeholder={kind === "happy-hour" ? "1+1 on all pints and house cocktails" : "20% off food with HDFC cards"}
          className="input"
        />
        <div>
          <p className="eyebrow mb-2">Days (none = every day)</p>
          <div className="flex flex-wrap gap-1.5">
            {DAY_NAMES.map((d, i) => (
              <button key={d} aria-pressed={!!(days.includes(i))} className={`chip text-xs ${days.includes(i) ? "chip-on" : ""}`} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>
                {d}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center justify-between gap-3">
          <span className="text-[15px]">Only at certain times</span>
          <input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} className="h-5 w-5 accent-[var(--brand)]" />
        </label>
        {timed && (
          <div className="flex items-center gap-2">
            <input type="time" value={from} onChange={(e) => setFrom(e.target.value)} className="input flex-1" aria-label="From" />
            <span className="text-muted">to</span>
            <input type="time" value={to} onChange={(e) => setTo(e.target.value)} className="input flex-1" aria-label="To" />
          </div>
        )}
        <p className="text-[11px] text-faint">Shown to everyone on {place.name}’s page. Please only add what you’ve seen yourself.</p>
      </div>
    </BottomSheet>
  );
}

function AddEventSheet({ place, onClose }: { place: Place; onClose: () => void }) {
  const days = useMemo(() => nextDays(30), []);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<EventKind>("music");
  const [date, setDate] = useState(days[0]);
  const [time, setTime] = useState("20:00");
  const [busy, setBusy] = useState(false);
  const startsAt = new Date(`${date}T${time}:00`).getTime();
  return (
    <BottomSheet
      title="Add an event"
      tall
      onClose={onClose}
      footer={
        <button
          className="btn-primary w-full"
          disabled={busy || !title.trim() || startsAt < Date.now() - 3600000}
          onClick={async () => {
            setBusy(true);
            const m = await social();
            try {
              await m.addEvent({ placeId: place.id, placeName: place.name, area: place.area, title, kind, startsAt });
              toast("Event added");
              onClose();
            } catch (e) {
              toast(m.friendlyError(e));
              setBusy(false);
            }
          }}
        >
          {busy ? "Adding…" : "Add event"}
        </button>
      }
    >
      <div className="space-y-4 py-4">
        <div className="flex flex-wrap gap-1.5">
          {EVENT_KINDS.map((k) => (
            <button key={k.id} aria-pressed={!!(kind === k.id)} className={`chip text-xs ${kind === k.id ? "chip-on" : ""}`} onClick={() => setKind(k.id)}>
              {k.label}
            </button>
          ))}
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="The Jazz Trio live / Thursday quiz night" className="input" />
        <div className="flex gap-2">
          <select value={date} onChange={(e) => setDate(e.target.value)} className="input flex-1" aria-label="Date">
            {days.map((d) => (
              <option key={d} value={d}>
                {formatDayLabel(d)}
              </option>
            ))}
          </select>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="input w-32" aria-label="Time" />
        </div>
      </div>
    </BottomSheet>
  );
}

// ---------------------------------------------------------------------------
// Discover rows
// ---------------------------------------------------------------------------

function RowTile({ place, top, bottom }: { place: Place; top: string; bottom: string }) {
  return (
    <Link to={`/place/${encodeURIComponent(place.id)}`} className="group block w-44 shrink-0">
      <div className="relative h-28 overflow-hidden rounded-xl">
        <PlacePhoto place={place} className="h-full w-full transition-transform duration-500 group-hover:scale-[1.03]" />
        <span className="absolute top-1.5 left-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">{top}</span>
      </div>
      <h3 className="mt-2 truncate text-sm font-semibold">{place.name}</h3>
      <p className="truncate text-xs text-muted">{bottom}</p>
    </Link>
  );
}

/** Discover: happy hours on right now, and today's events. */
export function CommunityRows() {
  const offers = useSocial((s) => s.offers);
  const events = useSocial((s) => s.events);
  const { index } = usePlaces();
  const now = useNow();

  const happy = useMemo(() => {
    if (!index) return [];
    const seen = new Set<string>();
    return offers
      .filter((o) => offerActive(o, now))
      .map((o) => ({ o, p: index.byId.get(o.placeId) }))
      .filter((x): x is { o: Offer; p: Place } => !!x.p && !seen.has(x.p.id) && !!seen.add(x.p.id))
      .slice(0, 12);
  }, [offers, index, now]);

  const tonight = useMemo(() => {
    if (!index) return [];
    return events
      .filter((e) => isToday(e.startsAt, now.getTime()) && e.startsAt > now.getTime() - 3 * 3600000)
      .map((e) => ({ e, p: index.byId.get(e.placeId) }))
      .filter((x): x is { e: PlaceEvent; p: Place } => !!x.p)
      .slice(0, 12);
  }, [events, index, now]);

  return (
    <>
      {happy.length > 0 && (
        <section className="mt-7">
          <h2 className="font-display mb-3 text-xl font-semibold">Happy hour now</h2>
          <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4">
            {happy.map(({ o, p }) => (
              <RowTile key={o.id} place={p} top={o.kind === "happy-hour" ? "Happy hour" : "Offer"} bottom={o.text} />
            ))}
          </div>
        </section>
      )}
      {tonight.length > 0 && (
        <section className="mt-7">
          <h2 className="font-display mb-3 text-xl font-semibold">Tonight’s events</h2>
          <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4">
            {tonight.map(({ e, p }) => (
              <RowTile key={e.id} place={p} top={`${formatTime(e.startsAt)} · ${kindLabel(e.kind)}`} bottom={e.title} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
