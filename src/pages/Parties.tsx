import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import EmptyState from "../components/EmptyState";
import Icon from "../components/Icon";
import { occasionNow } from "../lib/occasion";
import Avatar, { AvatarStack, GoogleButton } from "../components/Avatar";
import CreatePartySheet from "../components/CreatePartySheet";
import { firebaseEnabled } from "../lib/firebase";
import PushCard from "../components/PushCard";
import EmailSignIn from "../components/EmailSignIn";
import Segmented from "../components/Segmented";
import PeopleSearch from "../components/PeopleSearch";
import { CreateGroupSheet } from "../components/GroupSheets";
import { hasUnread, hasUnreadChat, hasUnreadGroup, setShareActivity, social, useShareActivity, useSocial } from "../lib/socialState";
import { usePlaces } from "../lib/places";
import PlacePhoto from "../components/PlacePhoto";
import {
  dayKey,
  formatDayLabel,
  formatTime,
  groupByDay,
  guestList,
  HANDLE_RE,
  needsReply,
  nextDays,
  normaliseHandle,
  suggestHandle,
  type Party,
  type Profile,
  type Rsvp,
} from "../lib/partyUtils";
import { shareLink } from "../lib/share";
import { toast } from "../lib/toast";

const RSVP_LABEL: Record<Rsvp, string> = { going: "Going", maybe: "Maybe", no: "Can't go" };

async function run(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    toast((e as Error).message);
  }
}

export default function Parties() {
  const status = useSocial((s) => s.status);
  const me = useSocial((s) => s.me);
  const incoming = useSocial((s) => s.incoming.length);
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const tab = tabParam === "friends" || tabParam === "groups" ? tabParam : "parties";
  const unreadGroups = useSocial((s) => s.groups.filter((g) => hasUnreadGroup(g, s.me?.uid)).length);
  const placeParam = params.get("place");
  const [creating, setCreating] = useState<{ day?: string | null } | null>(null);
  const ready = status === "signed-in" && !!me?.handle;

  const closeCreate = () => {
    setCreating(null);
    if (placeParam) setParams({}, { replace: true });
  };

  return (
    <div className="pb-nav">
      <PageHeader
        title="Parties"
        subtitle={ready ? `@${me!.handle}` : "Plan nights out with friends"}
        right={
          <span className="mr-1 flex items-center gap-1">
            <Link to="/split" className="rounded-full p-2.5 text-muted active:bg-surface-2" aria-label="Split a bill" title="Split a bill">
              <Icon name="wallet" className="h-5 w-5" />
            </Link>
            {ready && (
              <button className="btn-primary px-3.5 py-2 text-[13px]" onClick={() => setCreating({})}>
                <Icon name="plus" className="h-4 w-4" /> Plan
              </button>
            )}
          </span>
        }
      />
      {!firebaseEnabled ? (
        <EmptyState
          icon="glass"
          title="Parties are almost here"
          message="Friends, invites and RSVPs need accounts, which aren't switched on for this copy of BarHudking yet. Everything else works as usual."
        />
      ) : status === "loading" || (status === "signed-in" && !me) ? (
        <div className="space-y-3 px-4 pt-4">
          <div className="skeleton h-24 rounded-2xl" />
          <div className="skeleton h-40 rounded-2xl" />
        </div>
      ) : status === "signed-out" ? (
        <SignInHero />
      ) : !me!.handle ? (
        <HandleSetup me={me!} />
      ) : (
        <>
          <div className="px-4 pt-3">
            <Segmented
              value={tab}
              onChange={(t) => setParams(t === "parties" ? {} : { tab: t }, { replace: true })}
              options={[
                { id: "parties", label: "Plans" },
                {
                  id: "groups",
                  label: (
                    <>
                      Groups
                      {unreadGroups > 0 && <span className="ml-1.5 inline-block h-2 w-2 rounded-full bg-brand-2 align-middle" aria-label="Unread" />}
                    </>
                  ),
                },
                {
                  id: "friends",
                  label: (
                    <>
                      Friends
                      {incoming > 0 && <span className="tabular ml-1.5 rounded-full bg-brand-2 px-1.5 text-[10px] leading-4 text-white">{incoming}</span>}
                    </>
                  ),
                },
              ]}
            />
          </div>
          {tab === "parties" ? <PartiesTab onCreate={(day) => setCreating({ day })} /> : tab === "groups" ? <GroupsTab /> : <FriendsTab me={me!} />}
        </>
      )}
      {(creating || (ready && placeParam)) && <CreatePartySheet onClose={closeCreate} placeId={placeParam} day={creating?.day} />}
    </div>
  );
}

function SignInHero() {
  const [busy, setBusy] = useState(false);
  return (
    <div className="px-4 pt-6">
      <div className="card overflow-hidden p-6">
        <p className="eyebrow text-brand">Tonight, together</p>
        <h2 className="font-display mt-2 text-[28px] leading-tight font-semibold">Plan nights out with your crew.</h2>
        <ul className="mt-5 space-y-3 text-[15px] text-ink/85">
          {[
            ["users", "Find friends by their @handle or an invite link"],
            ["calendar", "Pick a place and a time — friends see it on their calendar"],
            ["checkCircle", "Live RSVPs: going, maybe, can't"],
          ].map(([icon, text]) => (
            <li key={text} className="flex gap-3">
              <Icon name={icon as "users"} className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
              {text}
            </li>
          ))}
        </ul>
        <div className="mt-6">
          <GoogleButton busy={busy} onClick={() => (setBusy(true), run(async () => (await social()).signIn()).finally(() => setBusy(false)))} />
          <div className="my-3 flex items-center gap-3 text-[11px] tracking-wide text-faint uppercase">
          <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
        </div>
        <EmailSignIn compact />
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-faint">Your favorites and lists also sync to your account. Only your name, photo and handle are visible to others.</p>
      </div>
    </div>
  );
}

function HandleSetup({ me }: { me: Profile }) {
  const [handle, setHandle] = useState(() => suggestHandle(me.name));
  const [busy, setBusy] = useState(false);
  const clean = normaliseHandle(handle);
  const valid = HANDLE_RE.test(clean);
  return (
    <div className="px-4 pt-6">
      <div className="card p-6">
        <Avatar profile={me} size={56} />
        <h2 className="font-display mt-4 text-2xl font-semibold">Pick your handle</h2>
        <p className="mt-1 text-sm text-muted">Friends find you by it. You can change it later.</p>
        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            setBusy(true);
            run(async () => {
              await (await social()).claimHandle(clean);
              toast(`You're @${clean}`);
            }).finally(() => setBusy(false));
          }}
        >
          <div className="relative">
            <span className="absolute top-1/2 left-3 -translate-y-1/2 text-muted">@</span>
            <input
              value={handle}
              onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_@]/g, ""))}
              maxLength={21}
              className="input pl-8"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Handle"
            />
          </div>
          <p className={`mt-2 text-xs ${valid ? "text-faint" : "text-rose-400"}`}>3–20 lowercase letters, numbers or _</p>
          <button className="btn-primary mt-4 w-full" disabled={!valid || busy}>
            {busy ? "Saving…" : "Continue"}
          </button>
        </form>
      </div>
    </div>
  );
}

function PartiesTab({ onCreate }: { onCreate: (day: string | null) => void }) {
  const parties = useSocial((s) => s.parties);
  const loaded = useSocial((s) => s.partiesLoaded);
  const uid = useSocial((s) => s.me?.uid ?? "");
  const [day, setDay] = useState<string | null>(null);
  const days = useMemo(() => nextDays(14), []);
  const groups = useMemo(() => groupByDay(parties), [parties]);
  const busyDays = useMemo(() => new Map(groups.map((g) => [g.day, g.parties.length])), [groups]);
  const invites = parties.filter((p) => needsReply(p, uid));
  const shown = day ? groups.filter((g) => g.day === day) : groups;

  if (!loaded) return <div className="skeleton mx-4 mt-4 h-40 rounded-2xl" />;

  return (
    <div className="px-4">
      <PushCard nudge />
      {invites.length > 0 && (
        <section className="mt-5">
          <h2 className="eyebrow mb-2">Waiting for your reply</h2>
          <div className="space-y-2">
            {invites.map((p) => (
              <div key={p.id} className="card p-4">
                <Link to={`/party/${p.id}`} className="block">
                  <p className="text-xs text-muted">
                    {p.hostName} invited you · {formatDayLabel(dayKey(p.startsAt))}, {formatTime(p.startsAt)}
                  </p>
                  <p className="font-display mt-1 text-lg font-semibold">{p.title}</p>
                  <p className="text-sm text-muted">{[p.placeName, p.area].filter(Boolean).join(" · ")}</p>
                </Link>
                <RsvpButtons party={p} uid={uid} compact />
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-5">
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {days.map((d, i) => {
            const date = new Date(`${d}T00:00:00`);
            const on = d === day;
            const count = busyDays.get(d) ?? 0;
            return (
              <button
                key={d}
                onClick={() => setDay(on ? null : d)}
                className={`flex w-[52px] shrink-0 flex-col items-center rounded-2xl border pt-2 pb-1.5 transition ${on ? "border-ink bg-ink text-bg" : "border-line"}`}
                aria-pressed={on}
              >
                <span className="text-[10px] tracking-wide uppercase opacity-70">{i === 0 ? "Today" : date.toLocaleDateString("en-IN", { weekday: "short" })}</span>
                <span className="font-display tabular text-xl font-semibold">{date.getDate()}</span>
                <span className="flex h-2 gap-0.5">
                  {Array.from({ length: Math.min(count, 3) }, (_, k) => (
                    <span key={k} className={`h-1 w-1 rounded-full ${on ? "bg-bg" : "bg-brand"}`} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {shown.length === 0 ? (
        <div className="mt-10 text-center">
          <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-brand/40 text-brand">
            <Icon name="glass" className="h-7 w-7" />
          </span>
          <p className="font-display text-xl font-semibold">{day ? `Nothing on ${formatDayLabel(day)}` : "No plans yet"}</p>
          <p className="mt-1 text-sm text-muted">{day ? "Be the one who gets everyone out." : "Pick a place, pick a night, invite your friends."}</p>
          <button className="btn-primary mt-4" onClick={() => onCreate(day)}>
            <Icon name="plus" className="h-4 w-4" /> {occasionNow().plan}
          </button>
        </div>
      ) : (
        shown.map((g) => (
          <section key={g.day} className="mt-6">
            <h2 className="font-display mb-2 text-lg font-semibold">{formatDayLabel(g.day)}</h2>
            <div className="space-y-2">
              {g.parties.map((p) => (
                <PartyCard key={p.id} party={p} uid={uid} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

function PartyCard({ party: p, uid }: { party: Party; uid: string }) {
  const friends = useSocial((s) => s.friends);
  const me = useSocial((s) => s.me);
  const people = useMemo(() => {
    const byUid = new Map([...friends, ...(me ? [me] : [])].map((f) => [f.uid, f]));
    return [...guestList(p)]
      .filter(([, r]) => r === "going")
      .map(([u]) => byUid.get(u) ?? { uid: u, name: u === p.hostUid ? p.hostName : "Guest", photo: null });
  }, [p, friends, me]);
  const mine = p.hostUid === uid ? "Hosting" : p.rsvps[uid] ? RSVP_LABEL[p.rsvps[uid]] : "Invited";
  const { index } = usePlaces();
  const place = index?.byId.get(p.placeId);
  const unread = useSocial(() => hasUnread(p, uid));
  return (
    <Link to={`/party/${p.id}`} className="lift card flex items-center gap-3.5 p-2.5 pr-4 transition active:scale-[0.99]">
      <div className="relative h-[76px] w-[76px] shrink-0 overflow-hidden rounded-xl bg-surface-2">
        {place && <PlacePhoto place={place} className="h-full w-full" />}
        <span className="tabular absolute inset-x-0 bottom-0 bg-black/65 py-0.5 text-center text-[11px] font-semibold text-white backdrop-blur-sm">
          {formatTime(p.startsAt)}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 font-semibold">
          {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-brand-2" aria-label="New messages" />}
          <span className="truncate">{p.title}</span>
        </p>
        <p className="truncate text-xs text-muted">{[p.placeName, p.area].filter(Boolean).join(" · ")}</p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <AvatarStack people={people} size={22} />
          <span className={`text-[11px] font-medium ${mine === "Hosting" || mine === "Going" ? "text-brand" : "text-muted"}`}>{mine}</span>
        </div>
      </div>
    </Link>
  );
}

export function RsvpButtons({ party, uid, compact }: { party: Party; uid: string; compact?: boolean }) {
  const current = party.rsvps[uid] ?? (party.hostUid === uid ? "going" : null);
  return (
    <div className={compact ? "mt-3" : ""}>
      <Segmented
        role="radiogroup"
        label="Your RSVP"
        value={current}
        onChange={(r) => run(async () => (await social()).setRsvp(party.id, r))}
        options={(Object.keys(RSVP_LABEL) as Rsvp[]).map((r) => ({ id: r, label: RSVP_LABEL[r] }))}
      />
    </div>
  );
}

function FriendsTab({ me }: { me: Profile }) {
  const friends = useSocial((s) => s.friends);
  const incoming = useSocial((s) => s.incoming);
  const outgoing = useSocial((s) => s.outgoing);
  const [editing, setEditing] = useState(false);
  const invite = `${window.location.origin}/add/${me.handle}`;

  return (
    <div className="px-4">
      <section className="card mt-5 p-4">
        <div className="flex items-center gap-3">
          <Avatar profile={me} size={44} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{me.name}</p>
            <button className="text-sm text-muted" onClick={() => setEditing(!editing)}>
              @{me.handle} <Icon name="edit" className="inline h-3 w-3" />
            </button>
          </div>
          <button className="btn-primary px-3.5 py-2 text-[13px]" onClick={() => shareLink("Add me on BarHudking", `I'm @${me.handle} on BarHudking — add me so we can plan nights out:`, invite)}>
            <Icon name="share" className="h-4 w-4" /> Invite
          </button>
        </div>
        {editing && <HandleSetupInline current={me.handle!} onDone={() => setEditing(false)} />}
      </section>

      <PeopleSearch me={me} />

      <Messages />

      {incoming.length > 0 && (
        <PeopleSection title="Friend requests">
          {incoming.map((p) => (
            <Person key={p.uid} p={p}>
              <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => run(async () => (await social()).acceptFriend(p.uid))}>
                Accept
              </button>
              <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => run(async () => (await social()).removeFriend(p.uid))}>
                Decline
              </button>
            </Person>
          ))}
        </PeopleSection>
      )}

      {friends.length > 0 && (
        <Link to="/friends/places" className="card mt-4 flex items-center gap-3 p-4">
          <Icon name="pin" className="h-5 w-5 text-brand" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Friends' places</span>
            <span className="block text-xs text-muted">Where they've been, what they saved, their tips</span>
          </span>
          <Icon name="chevronRight" className="h-4 w-4 text-faint" />
        </Link>
      )}

      <PeopleSection title={`Friends${friends.length ? ` · ${friends.length}` : ""}`}>
        {friends.length === 0 ? (
          <p className="py-3 text-sm text-muted">No friends yet. Share your invite link or add someone by their handle.</p>
        ) : (
          friends.map((p) => (
            <Person key={p.uid} p={p} to={`/friend/${p.uid}`}>
              <Link to={`/chat/${p.uid}`} className="rounded-full p-2 text-muted active:bg-surface-2" aria-label={`Message ${p.name}`}>
                <Icon name="note" className="h-[18px] w-[18px]" />
              </Link>
              <button
                className="rounded-full p-2 text-faint active:bg-surface-2"
                aria-label={`Remove ${p.name}`}
                onClick={() => window.confirm(`Remove ${p.name} from your friends?`) && run(async () => (await social()).removeFriend(p.uid))}
              >
                <Icon name="x" className="h-4 w-4" />
              </button>
            </Person>
          ))
        )}
      </PeopleSection>

      <Privacy />

      {outgoing.length > 0 && (
        <PeopleSection title="Sent requests">
          {outgoing.map((p) => (
            <Person key={p.uid} p={p}>
              <button className="text-xs text-muted underline" onClick={() => run(async () => (await social()).removeFriend(p.uid))}>
                Cancel
              </button>
            </Person>
          ))}
        </PeopleSection>
      )}
    </div>
  );
}

function HandleSetupInline({ current, onDone }: { current: string; onDone: () => void }) {
  const [value, setValue] = useState(current);
  const clean = normaliseHandle(value);
  return (
    <form
      className="mt-3 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!HANDLE_RE.test(clean) || clean === current) return onDone();
        run(async () => {
          await (await social()).claimHandle(clean);
          toast(`You're @${clean} now`);
          onDone();
        });
      }}
    >
      <input value={value} onChange={(e) => setValue(e.target.value.toLowerCase())} className="input flex-1" maxLength={21} aria-label="New handle" autoCapitalize="off" />
      <button className="btn-ghost px-4">Save</button>
    </form>
  );
}

function PeopleSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="eyebrow mb-1">{title}</h2>
      <ul className="divide-y divide-line">{children}</ul>
    </section>
  );
}

function Person({ p, children, to }: { p: Profile; children: React.ReactNode; to?: string }) {
  const body = (
    <>
      <Avatar profile={p} size={38} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px]">{p.name}</p>
        {p.handle && <p className="text-xs text-muted">@{p.handle}</p>}
      </div>
    </>
  );
  return (
    <li className="flex items-center gap-3 py-3">
      {to ? (
        <Link to={to} className="flex min-w-0 flex-1 items-center gap-3">
          {body}
        </Link>
      ) : (
        body
      )}
      <div className="flex items-center gap-2">{children}</div>
    </li>
  );
}

function Privacy() {
  const share = useShareActivity();
  return (
    <section className="mt-6">
      <h2 className="eyebrow mb-1">Sharing & alerts</h2>
      <label className="flex items-start justify-between gap-4 py-3">
        <span>
          <span className="block text-[15px]">Show my places to friends</span>
          <span className="block text-xs text-muted">Places you've saved and been to, with your rating. Notes and spend stay private.</span>
        </span>
        <input type="checkbox" className="mt-1 h-5 w-5 accent-[var(--brand)]" checked={share} onChange={(e) => setShareActivity(e.target.checked)} />
      </label>
      <div className="mt-2">
        <PushCard />
      </div>
    </section>
  );
}

function Messages() {
  const chats = useSocial((s) => s.chats);
  const friends = useSocial((s) => s.friends);
  const uid = useSocial((s) => s.me?.uid);
  const rows = chats.map((c) => ({ c, f: friends.find((x) => x.uid === c.other) })).filter((r) => r.f);
  if (!rows.length) return null;
  return (
    <PeopleSection title="Messages">
      {rows.slice(0, 8).map(({ c, f }) => {
        const unread = hasUnreadChat(c, uid);
        return (
          <li key={c.id}>
            <Link to={`/chat/${f!.uid}`} className="flex items-center gap-3 py-3">
              <Avatar profile={f!} size={40} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className={`truncate text-[15px] ${unread ? "font-semibold" : ""}`}>{f!.name}</span>
                  <span className="shrink-0 text-[11px] text-faint">{c.lastAt ? formatTime(c.lastAt) : ""}</span>
                </span>
                <span className={`flex items-center gap-1.5 text-xs ${unread ? "text-ink" : "text-muted"}`}>
                  {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-brand-2" />}
                  <span className="truncate">
                    {c.lastBy === uid ? "You: " : ""}
                    {c.lastText}
                  </span>
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </PeopleSection>
  );
}

function GroupsTab() {
  const groups = useSocial((s) => s.groups);
  const friends = useSocial((s) => s.friends);
  const uid = useSocial((s) => s.me?.uid);
  const [creating, setCreating] = useState(false);
  const lookup = useMemo(() => new Map(friends.map((f) => [f.uid, f])), [friends]);

  return (
    <div className="px-4">
      <button className="card mt-5 flex w-full items-center gap-3 p-4 text-left" onClick={() => setCreating(true)}>
        <span className="flex h-11 w-11 items-center justify-center rounded-full border border-brand/40 text-brand">
          <Icon name="plus" className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">New group</span>
          <span className="block text-xs text-muted">Chat, share places, plan nights and split bills together</span>
        </span>
      </button>

      {groups.length === 0 ? (
        <div className="mt-10 text-center">
          <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-brand/40 text-brand">
            <Icon name="users" className="h-7 w-7" />
          </span>
          <p className="font-display text-xl font-semibold">No groups yet</p>
          <p className="mt-1 text-sm text-muted">Make one for the Friday crew, the office gang or the trip.</p>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-line">
          {groups.map((g) => {
            const unread = hasUnreadGroup(g, uid);
            const people = g.members.filter((u) => u !== uid).map((u) => lookup.get(u)).filter((p): p is Profile => !!p);
            const who = g.lastBy === uid ? "You: " : g.lastBy ? `${lookup.get(g.lastBy)?.name.split(" ")[0] ?? "Someone"}: ` : "";
            return (
              <li key={g.id}>
                <Link to={`/group/${g.id}`} className="flex items-center gap-3 py-3">
                  <span className="relative flex h-12 w-12 shrink-0 items-center justify-center">
                    {people.length ? <AvatarStack people={people} max={2} size={30} /> : <Avatar profile={{ name: g.name, photo: null }} size={44} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className={`truncate text-[15px] ${unread ? "font-semibold" : ""}`}>{g.name}</span>
                      <span className="shrink-0 text-[11px] text-faint">{g.lastAt ? formatTime(g.lastAt) : ""}</span>
                    </span>
                    <span className={`flex items-center gap-1.5 text-xs ${unread ? "text-ink" : "text-muted"}`}>
                      {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-brand-2" />}
                      <span className="truncate">{g.lastText ? `${who}${g.lastText}` : `${g.members.length} people`}</span>
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {creating && <CreateGroupSheet onClose={() => setCreating(false)} />}
    </div>
  );
}
