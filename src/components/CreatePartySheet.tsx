import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import BottomSheet from "./BottomSheet";
import Icon from "./Icon";
import Avatar from "./Avatar";
import PlacePhoto from "./PlacePhoto";
import { usePlaces } from "../lib/places";
import { isComplete, qualityScore, searchScore, TYPE_META } from "../lib/discover";
import { dayKey, formatDayLabel, nextDays, type Party } from "../lib/partyUtils";
import { occasionForTime, occasionNow, timeLabel } from "../lib/occasion";
import { social, useSocial } from "../lib/socialState";
import { toast } from "../lib/toast";
import type { Place } from "../lib/types";

function shortDay(day: string) {
  const d = new Date(`${day}T00:00:00`);
  return { wd: d.toLocaleDateString("en-IN", { weekday: "short" }), n: d.getDate() };
}

/** The usual start time for what people plan right now; later today if that has passed. */
function defaultStart() {
  const usual = occasionNow().defaultTime;
  const now = new Date();
  const [h, m] = usual.split(":").map(Number);
  if (h * 60 + m > now.getHours() * 60 + now.getMinutes() + 30) return usual;
  const next = new Date(now.getTime() + 45 * 60 * 1000);
  next.setMinutes(next.getMinutes() < 30 ? 30 : 60, 0, 0);
  return next.getDate() === now.getDate() ? hhmm(next.getTime()) : "23:30";
}

function hhmm(ms: number) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Create a party, or edit one (host only) when `party` is passed. */
export default function CreatePartySheet({
  onClose,
  placeId,
  day,
  party,
  defaultInvitees,
  defaultTitle,
}: {
  onClose: () => void;
  placeId?: string | null;
  day?: string | null;
  party?: Party;
  /** e.g. a group's members when planning from a group chat. */
  defaultInvitees?: string[];
  defaultTitle?: string;
}) {
  const navigate = useNavigate();
  const { index } = usePlaces();
  const friends = useSocial((s) => s.friends);
  const days = useMemo(() => nextDays(21), []);

  const initialPlace = party?.placeId ?? placeId;
  const [place, setPlace] = useState<Place | null>(() => (initialPlace && index?.byId.get(initialPlace)) || null);
  const [q, setQ] = useState("");
  const [title, setTitle] = useState(party?.title ?? defaultTitle ?? "");
  const [date, setDate] = useState(() => {
    const want = party ? dayKey(party.startsAt) : day;
    return want && days.includes(want) ? want : days[0];
  });
  const [time, setTime] = useState(() => (party ? hhmm(party.startsAt) : defaultStart()));
  const occasion = occasionForTime(time || "20:00");
  const [note, setNote] = useState(party?.note ?? "");
  const [invitees, setInvitees] = useState<string[]>(party?.invitees ?? defaultInvitees ?? []);
  const [openToFriends, setOpenToFriends] = useState(party?.openToFriends ?? false);
  const [busy, setBusy] = useState(false);

  const results = useMemo(() => {
    const query = q.trim();
    if (!index || query.length < 2) return [];
    return index.places
      .filter((p) => !p.status && isComplete(p))
      .map((p) => ({ p, s: searchScore(p, query) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || qualityScore(b.p) - qualityScore(a.p))
      .slice(0, 6)
      .map((x) => x.p);
  }, [index, q]);

  const startsAt = new Date(`${date}T${time || "20:00"}:00`).getTime();
  const inPast = startsAt < Date.now() - 5 * 60 * 1000;
  const canCreate = !!place && !inPast && !busy;

  async function create() {
    if (!place) return;
    setBusy(true);
    try {
      const m = await social();
      const input = {
        title: title.trim() || occasion.titleAt(place.name),
        placeId: place.id,
        placeName: place.name,
        area: place.area,
        startsAt,
        note,
        invitees,
        openToFriends,
      };
      if (party) {
        await m.updateParty(party.id, input);
        toast("Party updated — everyone sees the change");
        onClose();
        return;
      }
      const id = await m.createParty(input);
      toast(invitees.length || openToFriends ? "Party created — your friends can see it now" : "Party created");
      onClose();
      navigate(`/party/${id}`);
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      title={party ? "Edit plan" : occasion.plan}
      tall
      onClose={onClose}
      footer={
        <button className="btn-primary w-full" disabled={!canCreate} onClick={create}>
          {busy ? "Saving…" : inPast ? "Pick a time in the future" : !place ? "Choose a place first" : `${party ? "Save" : "Create"} · ${formatDayLabel(date)}, ${time}`}
        </button>
      }
    >
      <section className="py-4">
        <h3 className="eyebrow mb-3">Where</h3>
        {place ? (
          <div className="flex items-center gap-3 rounded-xl border border-line p-2.5">
            <PlacePhoto place={place} className="h-12 w-12 shrink-0 rounded-lg" emojiSize="text-xl" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{place.name}</p>
              <p className="truncate text-xs text-muted">{[TYPE_META[place.type].label, place.area].filter(Boolean).join(" · ")}</p>
            </div>
            <button className="chip" onClick={() => setPlace(null)}>
              Change
            </button>
          </div>
        ) : (
          <>
            <div className="relative">
              <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a bar, pub or restaurant" className="input pl-9" autoFocus />
            </div>
            <ul className="mt-2 divide-y divide-line">
              {results.map((p) => (
                <li key={p.id}>
                  <button className="flex w-full items-center gap-3 py-2.5 text-left" onClick={() => setPlace(p)}>
                    <PlacePhoto place={p} className="h-10 w-10 shrink-0 rounded-lg" emojiSize="text-lg" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px]">{p.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {[TYPE_META[p.type].label, p.area, p.rating ? `★ ${p.rating.toFixed(1)}` : null].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="border-t border-line py-4">
        <h3 className="eyebrow mb-3">When</h3>
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
          {days.map((d) => {
            const s = shortDay(d);
            const on = d === date;
            return (
              <button
                key={d}
                onClick={() => setDate(d)}
                className={`flex w-12 shrink-0 flex-col items-center rounded-xl border py-2 transition ${on ? "border-ink bg-ink text-bg" : "border-line"}`}
              >
                <span className="text-[10px] uppercase tracking-wide opacity-70">{s.wd}</span>
                <span className="font-display tabular text-lg font-semibold">{s.n}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="input w-32" aria-label="Start time" />
          {["11:00", "13:00", "18:00", "20:00", "22:00"].map((t) => (
            <button key={t} aria-pressed={!!(time === t)} className={`chip ${time === t ? "chip-on" : ""}`} onClick={() => setTime(t)}>
              {timeLabel(t)}
            </button>
          ))}
        </div>
      </section>

      <section className="border-t border-line py-4">
        <h3 className="eyebrow mb-3">Details</h3>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder={place ? occasion.titleAt(place.name) : "Title"} className="input" />
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          rows={2}
          placeholder="Anything to know? Dress code, table booked, birthday…"
          className="input mt-2 resize-none"
        />
      </section>

      <section className="border-t border-line py-4">
        <div className="mb-3 flex items-baseline justify-between">
          <h3 className="eyebrow">Invite</h3>
          {friends.length > 0 && (
            <button className="text-xs text-muted underline" onClick={() => setInvitees(invitees.length === friends.length ? [] : friends.map((f) => f.uid))}>
              {invitees.length === friends.length ? "Clear" : "Everyone"}
            </button>
          )}
        </div>
        {friends.length === 0 ? (
          <p className="text-sm text-muted">Add friends from the Friends tab to invite them. You can still create the plan and share its link.</p>
        ) : (
          <ul className="flex flex-col">
            {friends.map((f) => {
              const on = invitees.includes(f.uid);
              return (
                <li key={f.uid}>
                  <button
                    className="flex w-full items-center gap-3 py-2 text-left"
                    onClick={() => setInvitees(on ? invitees.filter((u) => u !== f.uid) : [...invitees, f.uid])}
                    aria-pressed={on}
                  >
                    <Avatar profile={f} size={34} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px]">{f.name}</span>
                      {f.handle && <span className="block text-xs text-muted">@{f.handle}</span>}
                    </span>
                    <span className={`flex h-6 w-6 items-center justify-center rounded-full border ${on ? "border-ink bg-ink text-bg" : "border-line"}`}>
                      {on && <Icon name="check" className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <label className="mt-3 flex items-start gap-3 rounded-xl border border-line p-3">
          <input type="checkbox" checked={openToFriends} onChange={(e) => setOpenToFriends(e.target.checked)} className="mt-1 accent-[var(--brand)]" />
          <span>
            <span className="block text-[15px]">Show to all my friends</span>
            <span className="block text-xs text-muted">Anyone on your friends list can see it on their calendar and join in.</span>
          </span>
        </label>
      </section>
    </BottomSheet>
  );
}
