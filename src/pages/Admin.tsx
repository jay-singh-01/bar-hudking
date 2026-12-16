import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import Avatar from "../components/Avatar";
import Icon from "../components/Icon";
import Segmented from "../components/Segmented";
import { useIsAdmin } from "../lib/admin";
import { social, useSocial } from "../lib/socialState";
import { dayKey, formatDayLabel, formatTime, rsvpCounts, type Party } from "../lib/partyUtils";
import type { AdminData } from "../lib/social";
import { toast } from "../lib/toast";

const DAY = 86400000;

function ago(ms: number | null) {
  if (!ms) return "—";
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 2) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  if (m < 30 * 1440) return `${Math.round(m / 1440)} d ago`;
  return new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function date(ms: number | null) {
  return ms ? new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
}

interface Person {
  uid: string;
  name: string;
  handle: string | null;
  email: string | null;
  photo: string | null;
  createdAt: number | null;
  lastSeenAt: number | null;
  installed: boolean;
  pushOn: boolean;
  platform: string;
  lastSignInAt: number | null;
  signInMethod: string;
  friends: number;
  hosted: Party[];
  joined: Party[];
}

type Sort = "active" | "newest" | "name";

/** /admin — everyone who has signed in, and every plan. Owner only. */
export default function Admin() {
  const isAdmin = useIsAdmin();
  const status = useSocial((s) => s.status);
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<"people" | "plans">("people");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("active");
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    social()
      .then(async (m) => {
        try {
          setData(await m.loadAdminData());
        } catch (e) {
          setError(m.friendlyError(e));
        }
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  const people = useMemo<Person[]>(() => {
    if (!data) return [];
    const acc = new Map(data.accounts.map((a) => [a.uid, a]));
    const uids = new Set([...acc.keys(), ...data.profiles.keys()]);
    const friendCount = new Map<string, number>();
    for (const f of data.friendships) if (f.status === "accepted") for (const u of f.users) friendCount.set(u, (friendCount.get(u) ?? 0) + 1);
    return [...uids].map((uid) => {
      const a = acc.get(uid);
      const p = data.profiles.get(uid);
      return {
        uid,
        name: p?.name || a?.name || "Unnamed",
        handle: p?.handle ?? null,
        email: a?.email ?? null,
        photo: p?.photo ?? a?.photo ?? null,
        createdAt: a?.createdAt ?? null,
        lastSeenAt: a?.lastSeenAt ?? null,
        installed: !!a?.installed,
        pushOn: !!a?.pushOn,
        platform: a?.platform ?? "",
        lastSignInAt: a?.lastSignInAt ?? null,
        signInMethod: a?.signInMethod ?? "",
        friends: friendCount.get(uid) ?? 0,
        hosted: data.parties.filter((x) => x.hostUid === uid),
        joined: data.parties.filter((x) => x.hostUid !== uid && x.rsvps[uid] === "going"),
      };
    });
  }, [data]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? people.filter((p) => [p.name, p.handle, p.email].some((s) => s?.toLowerCase().includes(needle)))
      : people;
    return [...list].sort((a, b) =>
      sort === "name" ? a.name.localeCompare(b.name) : sort === "newest" ? (b.createdAt ?? 0) - (a.createdAt ?? 0) : (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0),
    );
  }, [people, q, sort]);

  if (status === "loading") return <div className="skeleton mx-4 mt-20 h-64 rounded-2xl" />;
  if (!isAdmin) return <Navigate to="/me" replace />;

  const now = Date.now();
  const stats = [
    { label: "People", value: people.length },
    { label: "Active this week", value: people.filter((p) => p.lastSeenAt && now - p.lastSeenAt < 7 * DAY).length },
    { label: "New this week", value: people.filter((p) => p.createdAt && now - p.createdAt < 7 * DAY).length },
    { label: "Installed the app", value: people.filter((p) => p.installed).length },
    { label: "Notifications on", value: people.filter((p) => p.pushOn).length },
    { label: "Upcoming plans", value: data?.parties.filter((x) => x.startsAt > now).length ?? 0 },
  ];
  const nameOf = (uid: string) => people.find((p) => p.uid === uid)?.name ?? "Someone";

  return (
    <div className="pb-nav">
      <PageHeader
        title="Admin"
        subtitle="Only you can see this"
        back
        right={
          <button className="rounded-full p-2.5 active:bg-surface-2" onClick={load} aria-label="Refresh">
            <Icon name="refresh" className={`h-5 w-5 ${loading ? "animate-spin" : ""}`} />
          </button>
        }
      />
      <div className="px-4">
        {error && <p className="card mt-4 p-4 text-sm text-rose-400">{error}</p>}
        {!data && !error ? (
          <div className="mt-4 space-y-3">
            <div className="skeleton h-28 rounded-2xl" />
            <div className="skeleton h-64 rounded-2xl" />
          </div>
        ) : data ? (
          <>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {stats.map((s) => (
                <div key={s.label} className="card p-3">
                  <p className="font-display tabular text-2xl font-semibold">{s.value}</p>
                  <p className="mt-0.5 text-[11px] leading-tight text-muted">{s.label}</p>
                </div>
              ))}
            </div>

            <div className="mt-4">
              <Segmented
                value={tab}
                onChange={setTab}
                options={[
                  { id: "people", label: `People · ${people.length}` },
                  { id: "plans", label: `Plans · ${data.parties.length}` },
                ]}
              />
            </div>

            {tab === "people" ? (
              <>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, @handle or email" className="input mt-3" />
                <div className="mt-2 flex gap-2">
                  {(
                    [
                      ["active", "Last active"],
                      ["newest", "Newest"],
                      ["name", "Name"],
                    ] as [Sort, string][]
                  ).map(([id, label]) => (
                    <button key={id} aria-pressed={!!(sort === id)} className={`chip ${sort === id ? "chip-on" : ""}`} onClick={() => setSort(id)}>
                      {label}
                    </button>
                  ))}
                </div>
                <ul className="mt-2 divide-y divide-line">
                  {shown.map((p) => (
                    <li key={p.uid} className="py-3">
                      <button className="flex w-full items-center gap-3 text-left" onClick={() => setOpen(open === p.uid ? null : p.uid)}>
                        <Avatar profile={p} size={40} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-1.5">
                            <span className="truncate font-semibold">{p.name}</span>
                            {p.handle && <span className="truncate text-xs text-muted">@{p.handle}</span>}
                          </span>
                          <span className="block truncate text-xs text-muted">{p.email ?? "Email recorded on next visit"}</span>
                          <span className="mt-1 flex flex-wrap gap-1.5 text-[10px] font-medium tracking-wide text-muted uppercase">
                            <span>Active {ago(p.lastSeenAt)}</span>
                            {p.installed && <span className="text-brand">· App</span>}
                            {p.pushOn && <span className="text-brand">· Push</span>}
                            {p.platform && <span>· {p.platform}</span>}
                            {p.lastSignInAt && <span>· Signed in {ago(p.lastSignInAt)}{p.signInMethod ? ` via ${p.signInMethod}` : ""}</span>}
                          </span>
                        </span>
                        <span className="tabular text-right text-xs text-muted">
                          <span className="block">{p.friends} friends</span>
                          <span className="block">{p.hosted.length + p.joined.length} plans</span>
                        </span>
                      </button>
                      {open === p.uid && (
                        <div className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">
                          <p className="text-xs text-muted">
                            Joined {date(p.createdAt)} · uid <span className="font-mono">{p.uid.slice(0, 10)}…</span>
                          </p>
                          {p.email && (
                            <button
                              className="mt-2 text-xs underline"
                              onClick={() => navigator.clipboard.writeText(p.email!).then(() => toast("Email copied"), () => {})}
                            >
                              Copy email
                            </button>
                          )}
                          {[...p.hosted.map((x) => ({ x, role: "Hosting" })), ...p.joined.map((x) => ({ x, role: "Going" }))].slice(0, 12).map(({ x, role }) => (
                            <Link key={x.id + role} to={`/party/${x.id}`} className="mt-2 flex justify-between gap-2">
                              <span className="truncate">{x.title}</span>
                              <span className="shrink-0 text-xs text-muted">
                                {role} · {date(x.startsAt)}
                              </span>
                            </Link>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <ul className="mt-3 space-y-2">
                {data.parties.map((x) => {
                  const c = rsvpCounts(x);
                  const upcoming = x.startsAt > now;
                  return (
                    <li key={x.id}>
                      <Link to={`/party/${x.id}`} className="card block p-3">
                        <p className="flex items-center justify-between gap-2 text-xs text-muted">
                          <span>
                            {formatDayLabel(dayKey(x.startsAt))}, {formatTime(x.startsAt)}
                          </span>
                          <span className={upcoming ? "text-brand" : ""}>{upcoming ? "Upcoming" : "Past"}</span>
                        </p>
                        <p className="mt-1 truncate font-semibold">{x.title}</p>
                        <p className="truncate text-xs text-muted">
                          {x.placeName} · by {nameOf(x.hostUid)} · {c.going} going, {c.maybe} maybe, {c.pending} invited
                        </p>
                      </Link>
                    </li>
                  );
                })}
                {data.parties.length === 0 && <p className="py-8 text-center text-sm text-muted">No plans yet.</p>}
              </ul>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
