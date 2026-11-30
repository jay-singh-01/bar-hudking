import { useMemo } from "react";
import { Link } from "react-router-dom";
import PlacePhoto from "./PlacePhoto";
import Avatar from "./Avatar";
import { usePlaces } from "../lib/places";
import { social, useSocial } from "../lib/socialState";
import { formatTime, isToday, rsvpCounts } from "../lib/partyUtils";
import { toast } from "../lib/toast";

/** Discover: today's parties I can see — invited, hosting, or open to friends. */
export default function TonightWithFriends() {
  const parties = useSocial((s) => s.parties);
  const me = useSocial((s) => s.me);
  const friends = useSocial((s) => s.friends);
  const { index } = usePlaces();
  const today = useMemo(() => {
    const now = Date.now();
    return parties.filter((p) => isToday(p.startsAt, now) && p.startsAt > now - 3 * 60 * 60 * 1000 && (me ? p.rsvps[me.uid] !== "no" : true));
  }, [parties, me]);

  if (!me || !today.length) return null;
  const host = (uid: string) => (uid === me.uid ? me : friends.find((f) => f.uid === uid) ?? null);

  return (
    <section className="mt-5">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="font-display text-xl font-semibold">Tonight with friends</h2>
        <Link to="/parties" className="text-[13px] text-muted">
          All plans
        </Link>
      </div>
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4">
        {today.map((p) => {
          const place = index?.byId.get(p.placeId);
          const going = rsvpCounts(p).going;
          const mine = p.rsvps[me.uid] ?? (p.hostUid === me.uid ? "going" : null);
          return (
            <div key={p.id} className="relative h-44 w-64 shrink-0 overflow-hidden rounded-2xl">
              {place ? <PlacePhoto place={place} className="absolute inset-0 h-full w-full" /> : <div className="absolute inset-0 bg-surface-2" />}
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-black/10" />
              <Link to={`/party/${p.id}`} className="absolute inset-0 flex flex-col justify-end p-3.5 text-white">
                <span className="tabular text-xs font-medium text-white/80">
                  {formatTime(p.startsAt)} · {p.placeName}
                </span>
                <span className="font-display mt-0.5 line-clamp-2 text-lg leading-tight font-semibold">{p.title}</span>
                <span className="mt-2 flex items-center gap-2 text-xs text-white/75">
                  <Avatar profile={host(p.hostUid) ?? { name: p.hostName, photo: null }} size={20} />
                  {p.hostUid === me.uid ? "You're hosting" : p.hostName.split(" ")[0]} · {going} going
                </span>
              </Link>
              {mine !== "going" && (
                <button
                  className="absolute top-3 right-3 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black shadow active:scale-95"
                  onClick={() =>
                    social()
                      .then((m) => m.setRsvp(p.id, "going"))
                      .then(() => toast(`You're in for ${p.title}`))
                      .catch((e) => toast((e as Error).message))
                  }
                >
                  I'm in
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
