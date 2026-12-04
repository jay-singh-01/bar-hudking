import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Avatar from "./Avatar";
import Icon from "./Icon";
import { social, useSocial } from "../lib/socialState";
import { searchPeople, type Profile } from "../lib/partyUtils";
import type { DirectoryEntry } from "../lib/social";
import { shareLink } from "../lib/share";
import { toast } from "../lib/toast";

type Relation = "me" | "friend" | "incoming" | "outgoing" | "none";

/** Find people as you type (name or @handle) and add, accept or message them. */
export default function PeopleSearch({ me }: { me: Profile }) {
  const friends = useSocial((s) => s.friends);
  const incoming = useSocial((s) => s.incoming);
  const outgoing = useSocial((s) => s.outgoing);
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [people, setPeople] = useState<DirectoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const relation = useMemo(() => {
    const m = new Map<string, Relation>([[me.uid, "me"]]);
    for (const p of friends) m.set(p.uid, "friend");
    for (const p of incoming) m.set(p.uid, "incoming");
    for (const p of outgoing) m.set(p.uid, "outgoing");
    return m;
  }, [me.uid, friends, incoming, outgoing]);

  function load(force = false) {
    if (people && !force) return;
    setError(null);
    social()
      .then((m) => m.loadDirectory(force).catch((e) => Promise.reject(new Error(m.friendlyError(e)))))
      .then(setPeople, (e) => setError((e as Error).message));
  }

  const results = useMemo(() => (people ? searchPeople(people, q, me.uid, 15) : []), [people, q, me.uid]);
  const newcomers = useMemo(
    () =>
      (people ?? [])
        .filter((p) => (relation.get(p.uid) ?? "none") === "none")
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 6),
    [people, relation],
  );

  async function act(p: Profile, rel: Relation) {
    setBusy(p.uid);
    try {
      const m = await social();
      if (rel === "incoming") {
        await m.acceptFriend(p.uid);
        toast(`You and ${p.name} are friends now`);
      } else if (rel === "outgoing") {
        if (!window.confirm(`Cancel your friend request to ${p.name}?`)) return;
        await m.removeFriend(p.uid);
      } else {
        const r = await m.addFriend(p.uid);
        toast(r === "accepted" ? `You and ${p.name} are friends now` : r === "already-friends" ? `Already friends with ${p.name}` : `Request sent to ${p.name}`);
      }
    } catch (e) {
      toast((await social()).friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  const typing = q.trim().length > 0;
  const showPanel = typing || focused;
  const list: Profile[] = typing ? results : newcomers;

  return (
    <section className="mt-4">
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-faint" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => {
            setFocused(true);
            load();
          }}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          onKeyDown={(e) => e.key === "Escape" && (setQ(""), (e.target as HTMLInputElement).blur())}
          placeholder="Search people by name or @handle"
          className="input pl-10"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          aria-label="Search people"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls="people-results"
        />
      </div>

      {showPanel && (
        <div id="people-results" className="card mt-2 overflow-hidden" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {error ? (
            <div className="p-4 text-sm">
              <p className="text-rose-400">{error}</p>
              <button className="mt-2 text-xs underline" onClick={() => load(true)}>
                Try again
              </button>
            </div>
          ) : !people ? (
            <div className="space-y-2 p-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3">
                  <div className="skeleton h-10 w-10 rounded-full" />
                  <div className="skeleton h-4 flex-1 rounded" />
                </div>
              ))}
            </div>
          ) : list.length === 0 ? (
            <div className="p-4 text-center text-sm text-muted">
              {typing ? (
                <>
                  <p>
                    No one matches “{q.trim()}” yet.
                  </p>
                  <button
                    className="btn-ghost mt-3 px-4 py-2 text-[13px]"
                    onClick={() => shareLink("Join me on BarHudking", `I'm @${me.handle} on BarHudking — add me so we can plan nights out:`, `${window.location.origin}/add/${me.handle}`)}
                  >
                    <Icon name="share" className="h-4 w-4" /> Invite them
                  </button>
                </>
              ) : (
                <p>Type a name or @handle to find friends.</p>
              )}
            </div>
          ) : (
            <>
              {!typing && <p className="eyebrow px-4 pt-3">New on BarHudking</p>}
              <ul className="divide-y divide-line">
                {list.map((p) => {
                  const rel = relation.get(p.uid) ?? "none";
                  return (
                    <li key={p.uid} className="flex items-center gap-3 px-4 py-2.5" role="option" aria-selected={false}>
                      <Link to={rel === "friend" ? `/friend/${p.uid}` : `/add/${p.handle}`} className="flex min-w-0 flex-1 items-center gap-3">
                        <Avatar profile={p} size={40} />
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] font-medium">
                            <Highlight text={p.name} q={q} />
                          </span>
                          <span className="block truncate text-xs text-muted">
                            @<Highlight text={p.handle ?? ""} q={q.replace(/^@/, "")} />
                            {rel === "friend" && " · Friends"}
                            {rel === "incoming" && " · Wants to be friends"}
                          </span>
                        </span>
                      </Link>
                      {rel === "friend" ? (
                        <Link to={`/chat/${p.uid}`} className="btn-ghost shrink-0 px-3 py-1.5 text-xs">
                          Message
                        </Link>
                      ) : (
                        <button
                          className={`shrink-0 px-3 py-1.5 text-xs ${rel === "outgoing" ? "btn-ghost text-muted" : "btn-primary"}`}
                          disabled={busy === p.uid}
                          onClick={() => act(p, rel)}
                        >
                          {busy === p.uid ? "…" : rel === "incoming" ? "Accept" : rel === "outgoing" ? "Requested" : "Add"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** Bold the part of a name or handle that matches what was typed. */
function Highlight({ text, q }: { text: string; q: string }) {
  const needle = q.trim().toLowerCase().split(/\s+/)[0] ?? "";
  const at = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <strong className="font-semibold text-ink">{text.slice(at, at + needle.length)}</strong>
      {text.slice(at + needle.length)}
    </>
  );
}
