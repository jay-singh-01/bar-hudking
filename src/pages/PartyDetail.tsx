import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import EmptyState from "../components/EmptyState";
import Icon from "../components/Icon";
import Avatar, { GoogleButton } from "../components/Avatar";
import PlacePhoto from "../components/PlacePhoto";
import { RsvpButtons } from "./Parties";
import PartyChat from "../components/PartyChat";
import { ArrivalBar, PhotoWall, RateNight, RepeatParty } from "../components/PartyExtras";
import { isAroundStart } from "../lib/partyUtils";

const HOUR = 3600000;
import CreatePartySheet from "../components/CreatePartySheet";
import { firebaseEnabled } from "../lib/firebase";
import { social, useSocial } from "../lib/socialState";
import { dayKey, formatDayLabel, formatTime, guestList, toICS, type Party, type Profile, type Rsvp } from "../lib/partyUtils";
import { usePlaces } from "../lib/places";
import { directionsUrl } from "../lib/maps";
import { shareLink } from "../lib/share";
import { toast } from "../lib/toast";

const GROUPS: { key: Rsvp | "pending"; label: string }[] = [
  { key: "going", label: "Going" },
  { key: "maybe", label: "Maybe" },
  { key: "pending", label: "Invited" },
  { key: "no", label: "Can't go" },
];

export default function PartyDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const status = useSocial((s) => s.status);
  const uid = useSocial((s) => s.me?.uid ?? null);
  const live = useSocial((s) => s.parties.find((p) => p.id === id) ?? null);
  const loaded = useSocial((s) => s.partiesLoaded);
  const [fetched, setFetched] = useState<Party | null | undefined>(undefined);
  const party = live ?? fetched ?? null;
  const [guests, setGuests] = useState<Map<string, Profile>>(new Map());
  const [editing, setEditing] = useState(false);
  const { index } = usePlaces();
  const place = party ? index?.byId.get(party.placeId) : undefined;

  // Not in my live list (e.g. opened from a link before the list loaded): ask once.
  useEffect(() => {
    if (status !== "signed-in" || !loaded || live || fetched !== undefined) return;
    social()
      .then((m) => m.fetchParty(id))
      .then(setFetched, () => setFetched(null));
  }, [status, loaded, live, fetched, id]);

  const list = useMemo(() => (party ? guestList(party) : new Map<string, Rsvp | "pending">()), [party]);
  const guestKey = [...list.keys()].join(",");
  useEffect(() => {
    if (!guestKey) return;
    social()
      .then((m) => m.getProfiles(guestKey.split(",")))
      .then(setGuests, () => {});
  }, [guestKey]);

  if (!firebaseEnabled) return <EmptyState icon="glass" title="Parties aren't set up" message="Accounts aren't switched on for this copy of BarHudking yet." />;

  if (status === "signed-out") {
    return (
      <div className="pb-nav">
        <PageHeader title="Party invite" back />
        <div className="px-4 pt-6">
          <div className="card p-6">
            <h2 className="font-display text-2xl font-semibold">Sign in to open this plan</h2>
            <p className="mt-1 mb-5 text-sm text-muted">If you're on the guest list, you'll see the details and can RSVP.</p>
            <GoogleButton onClick={() => social().then((m) => m.signIn()).catch((e) => toast((e as Error).message))} />
          </div>
        </div>
      </div>
    );
  }

  if (!party) {
    if (status === "loading" || !loaded || fetched === undefined) return <div className="skeleton mx-4 mt-20 h-64 rounded-2xl" />;
    return (
      <EmptyState
        icon="glass"
        title="Can't open this party"
        message="It was cancelled, or you're not on the guest list. Ask the host to invite you — you need to be friends first."
        action={{ label: "Your parties", onClick: () => navigate("/parties") }}
      />
    );
  }

  const isHost = party.hostUid === uid;
  const url = `${window.location.origin}/party/${party.id}`;
  const past = party.startsAt < Date.now() - 3 * 60 * 60 * 1000;
  const when = `${formatDayLabel(dayKey(party.startsAt))}, ${formatTime(party.startsAt)}`;
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`${party.title} — ${when} at ${party.placeName}${party.area ? `, ${party.area}` : ""}. RSVP on BarHudking: ${url}`)}`;

  function downloadIcs() {
    const blob = new Blob([toICS(party!, url)], { type: "text/calendar" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${party!.title.replace(/[^\w]+/g, "-").toLowerCase() || "party"}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  return (
    <div className="pb-nav">
      <PageHeader
        title={party.title}
        subtitle={`Hosted by ${isHost ? "you" : party.hostName}`}
        back
        right={
          <button
            className="rounded-full p-2.5 active:bg-surface-2"
            aria-label="Share"
            onClick={() => shareLink(party.title, `${party.title} — ${formatDayLabel(dayKey(party.startsAt))}, ${formatTime(party.startsAt)} at ${party.placeName}`, url)}
          >
            <Icon name="share" className="h-5 w-5" />
          </button>
        }
      />
      <div className="px-4">
        <div className="card mt-4 overflow-hidden">
          {place && (
            <Link to={`/place/${place.id}`} className="relative block h-40">
              <PlacePhoto place={place} className="h-full w-full" />
              <span className="photo-fade absolute inset-0" />
            </Link>
          )}
          <div className="p-5">
            <p className="eyebrow text-brand">{past ? "Happened" : formatDayLabel(dayKey(party.startsAt))}</p>
            <p className="font-display tabular mt-1 text-[34px] leading-none font-semibold">{formatTime(party.startsAt)}</p>
            <p className="mt-1 text-sm text-muted">
              {new Date(party.startsAt).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
            </p>
            <Link to={`/place/${party.placeId}`} className="mt-4 flex items-center gap-2 text-[15px]">
              <Icon name="pin" className="h-4 w-4 text-brand" />
              <span className="font-semibold">{party.placeName}</span>
              {party.area && <span className="text-muted">· {party.area}</span>}
              <Icon name="chevronRight" className="ml-auto h-4 w-4 text-faint" />
            </Link>
            {party.note && <p className="mt-4 border-l-2 border-brand/60 pl-3 text-[15px] whitespace-pre-line text-ink/85">{party.note}</p>}
            {party.openToFriends && <p className="mt-3 text-xs text-muted">Open to all of {isHost ? "your" : `${party.hostName}'s`} friends.</p>}
          </div>
        </div>

        {!past && uid && party.audience.includes(uid) && (
          <section className="mt-5">
            <h2 className="eyebrow mb-2">Are you in?</h2>
            <RsvpButtons party={party} uid={uid} />
          </section>
        )}

        {uid && party.audience.includes(uid) && isAroundStart(party) && <ArrivalBar party={party} uid={uid} guests={guests} />}

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button className="btn-ghost py-2.5 text-[13px]" onClick={downloadIcs}>
            <Icon name="calendar" className="h-4 w-4" /> Add to calendar
          </button>
          {place ? (
            <a href={directionsUrl(place)} target="_blank" rel="noreferrer" className="btn-ghost py-2.5 text-[13px]">
              <Icon name="navigation" className="h-4 w-4" /> Directions
            </a>
          ) : (
            <Link to={`/place/${party.placeId}`} className="btn-ghost py-2.5 text-[13px]">
              <Icon name="pin" className="h-4 w-4" /> The place
            </Link>
          )}
          <a href={whatsapp} target="_blank" rel="noreferrer" className="btn-ghost py-2.5 text-[13px]">
            <Icon name="share" className="h-4 w-4" /> WhatsApp
          </a>
          <Link to={`/split/me/new?party=${party.id}`} className="btn-ghost py-2.5 text-[13px]">
            <Icon name="wallet" className="h-4 w-4" /> Split the bill
          </Link>
        </div>

        {GROUPS.map(({ key, label }) => {
          const uids = [...list].filter(([, r]) => r === key).map(([u]) => u);
          if (!uids.length) return null;
          return (
            <section key={key} className="mt-6">
              <h2 className="eyebrow mb-1">
                {label} · {uids.length}
              </h2>
              <ul className="divide-y divide-line">
                {uids.map((u) => {
                  const p = guests.get(u) ?? { uid: u, name: u === party.hostUid ? party.hostName : "Guest", handle: null, photo: null };
                  return (
                    <li key={u} className="flex items-center gap-3 py-2.5">
                      <Avatar profile={p} size={34} />
                      <span className="min-w-0 flex-1 truncate text-[15px]">
                        {u === uid ? "You" : p.name}
                        {p.handle && <span className="ml-1.5 text-xs text-muted">@{p.handle}</span>}
                      </span>
                      {u === party.hostUid && <span className="text-[11px] font-medium text-brand">Host</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}

        {uid && party.audience.includes(uid) && party.startsAt < Date.now() + HOUR && (
          <>
            <RateNight party={party} uid={uid} />
            <PhotoWall party={party} uid={uid} />
          </>
        )}

        {uid && party.audience.includes(uid) && <PartyChat partyId={party.id} uid={uid} />}

        {isHost && <RepeatParty party={party} />}

        {!isHost && uid && party.audience.includes(uid) && (
          <button
            className="btn-ghost mt-8 w-full text-muted"
            onClick={() => {
              if (!window.confirm("Leave this plan? It disappears from your list and you stop getting its updates.")) return;
              social()
                .then((m) => m.leaveParty(party.id))
                .then(() => {
                  toast("You left the plan");
                  navigate("/parties", { replace: true });
                })
                .catch((e) => toast((e as Error).message));
            }}
          >
            <Icon name="logout" className="h-4 w-4" /> Leave this plan
          </button>
        )}
        {isHost && !past && (
          <button className="btn-ghost mt-8 w-full" onClick={() => setEditing(true)}>
            <Icon name="edit" className="h-4 w-4" /> Edit time, place or guests
          </button>
        )}
        {isHost && (
          <button
            className="btn-ghost mt-2 w-full text-rose-400"
            onClick={() => {
              if (!window.confirm("Cancel this party for everyone?")) return;
              social()
                .then((m) => m.deleteParty(party.id))
                .then(() => {
                  toast("Party cancelled");
                  navigate("/parties", { replace: true });
                })
                .catch((e) => toast((e as Error).message));
            }}
          >
            <Icon name="trash" className="h-4 w-4" /> Cancel party
          </button>
        )}
        {editing && <CreatePartySheet party={party} onClose={() => setEditing(false)} />}
      </div>
    </div>
  );
}
