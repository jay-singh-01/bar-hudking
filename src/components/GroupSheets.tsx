import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import BottomSheet from "./BottomSheet";
import Avatar from "./Avatar";
import Icon from "./Icon";
import { social, useSocial, type GroupThread } from "../lib/socialState";
import type { Profile } from "../lib/partyUtils";
import { toast } from "../lib/toast";

function FriendChecklist({ selected, onChange, exclude = [] }: { selected: string[]; onChange: (uids: string[]) => void; exclude?: string[] }) {
  const friends = useSocial((s) => s.friends).filter((f) => !exclude.includes(f.uid));
  const [q, setQ] = useState("");
  const shown = q.trim() ? friends.filter((f) => `${f.name} ${f.handle ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())) : friends;
  if (!friends.length) return <p className="py-6 text-center text-sm text-muted">No friends to add yet. Add friends from the Friends tab first.</p>;
  return (
    <>
      {friends.length > 6 && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search friends" className="input mb-2" />}
      <ul>
        {shown.map((f) => {
          const on = selected.includes(f.uid);
          return (
            <li key={f.uid}>
              <button className="flex w-full items-center gap-3 py-2 text-left" aria-pressed={on} onClick={() => onChange(on ? selected.filter((u) => u !== f.uid) : [...selected, f.uid])}>
                <Avatar profile={f} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">{f.name}</span>
                  {f.handle && <span className="block text-xs text-muted">@{f.handle}</span>}
                </span>
                <span className={`flex h-6 w-6 items-center justify-center rounded-full border transition ${on ? "border-ink bg-ink text-bg" : "border-line"}`}>
                  {on && <Icon name="check" className="h-3.5 w-3.5" />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function CreateGroupSheet({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    const m = await social();
    try {
      const id = await m.createGroup(name, members);
      toast("Group created");
      onClose();
      navigate(`/group/${id}`);
    } catch (e) {
      toast(m.friendlyError(e));
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      title="New group"
      tall
      onClose={onClose}
      footer={
        <button className="btn-primary w-full" disabled={busy || !name.trim() || !members.length} onClick={create}>
          {busy ? "Creating…" : !name.trim() ? "Name the group" : !members.length ? "Pick at least one friend" : `Create with ${members.length} friend${members.length > 1 ? "s" : ""}`}
        </button>
      }
    >
      <section className="py-4">
        <h3 className="eyebrow mb-2">Name</h3>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} placeholder="Friday crew, Office gang, Goa 2027…" className="input" autoFocus />
      </section>
      <section className="border-t border-line py-4">
        <h3 className="eyebrow mb-2">People{members.length ? ` · ${members.length}` : ""}</h3>
        <FriendChecklist selected={members} onChange={setMembers} />
      </section>
    </BottomSheet>
  );
}

export function GroupInfoSheet({ group, people, onClose }: { group: GroupThread; people: Map<string, Profile>; onClose: () => void }) {
  const navigate = useNavigate();
  const uid = useSocial((s) => s.me?.uid ?? "");
  const isAdmin = group.admins.includes(uid);
  const isCreator = group.createdBy === uid;
  const [name, setName] = useState(group.name);
  const [adding, setAdding] = useState<string[] | null>(null);
  const [bills, setBills] = useState<{ id: string; title: string; total: number; at: number }[] | null>(null);

  useEffect(() => {
    social()
      .then((m) => m.listBills(group.id))
      .then(setBills, () => setBills([]));
  }, [group.id]);

  const run = async (fn: (m: Awaited<ReturnType<typeof social>>) => Promise<unknown>, done?: string) => {
    const m = await social();
    try {
      await fn(m);
      if (done) toast(done);
    } catch (e) {
      toast(m.friendlyError(e));
    }
  };

  if (adding) {
    return (
      <BottomSheet
        title="Add people"
        tall
        onClose={() => setAdding(null)}
        footer={
          <button
            className="btn-primary w-full"
            disabled={!adding.length}
            onClick={() => run((m) => m.addGroupMembers(group.id, adding), "Added to the group").then(() => setAdding(null))}
          >
            Add {adding.length || ""} to {group.name}
          </button>
        }
      >
        <div className="py-4">
          <FriendChecklist selected={adding} onChange={setAdding} exclude={group.members} />
        </div>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet title="Group info" tall onClose={onClose}>
      <section className="py-4">
        {isAdmin ? (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim() && name.trim() !== group.name) run((m) => m.renameGroup(group.id, name), "Renamed");
            }}
          >
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} className="input font-display flex-1 text-lg" aria-label="Group name" />
            <button className="btn-ghost px-4" disabled={!name.trim() || name.trim() === group.name}>
              Save
            </button>
          </form>
        ) : (
          <p className="font-display text-2xl font-semibold">{group.name}</p>
        )}
      </section>

      <section className="border-t border-line py-4">
        <div className="mb-1 flex items-baseline justify-between">
          <h3 className="eyebrow">People · {group.members.length}</h3>
          {isAdmin && (
            <button className="text-xs font-medium text-brand" onClick={() => setAdding([])}>
              + Add people
            </button>
          )}
        </div>
        <ul className="divide-y divide-line">
          {group.members.map((u) => {
            const p = people.get(u);
            const admin = group.admins.includes(u);
            return (
              <li key={u} className="flex items-center gap-3 py-2.5">
                <Avatar profile={p ?? { name: "?", photo: null }} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">{u === uid ? "You" : (p?.name ?? "Someone")}</span>
                  <span className="block text-xs text-muted">
                    {[p?.handle ? `@${p.handle}` : null, u === group.createdBy ? "Created the group" : admin ? "Admin" : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {isAdmin && u !== uid && u !== group.createdBy && (
                  <span className="flex gap-3 text-xs">
                    <button className="text-muted underline" onClick={() => run((m) => m.setGroupAdmin(group.id, u, !admin), admin ? "No longer an admin" : "Made admin")}>
                      {admin ? "Remove admin" : "Make admin"}
                    </button>
                    <button
                      className="text-rose-400 underline"
                      onClick={() => window.confirm(`Remove ${p?.name ?? "them"} from ${group.name}?`) && run((m) => m.removeGroupMember(group.id, u), "Removed")}
                    >
                      Remove
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="border-t border-line py-4">
        <div className="mb-1 flex items-baseline justify-between">
          <h3 className="eyebrow">Bills</h3>
          <Link to={`/split/${group.id}/new`} className="text-xs font-medium text-brand" onClick={onClose}>
            + Split a bill
          </Link>
        </div>
        {bills === null ? (
          <div className="skeleton h-10 rounded-xl" />
        ) : bills.length === 0 ? (
          <p className="py-2 text-sm text-muted">No bills yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {bills.map((b) => (
              <li key={b.id}>
                <Link to={`/split/${group.id}/${b.id}`} className="flex items-center justify-between gap-3 py-2.5" onClick={onClose}>
                  <span className="min-w-0">
                    <span className="block truncate text-[15px]">{b.title}</span>
                    <span className="block text-xs text-muted">{b.at ? new Date(b.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : ""}</span>
                  </span>
                  <span className="tabular font-semibold">₹{Math.round(b.total).toLocaleString("en-IN")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2 border-t border-line py-4">
        <button
          className="btn-ghost w-full text-rose-400"
          onClick={() =>
            window.confirm(`Leave ${group.name}?`) &&
            run((m) => m.leaveGroup(group.id), "You left the group").then(() => {
              onClose();
              navigate("/parties?tab=groups", { replace: true });
            })
          }
        >
          Leave group
        </button>
        {isCreator && (
          <button
            className="w-full py-2 text-center text-xs text-rose-400 underline"
            onClick={() =>
              window.confirm(`Delete ${group.name} for everyone? Nobody will be able to open it again.`) &&
              run((m) => m.deleteGroup(group.id), "Group deleted").then(() => {
                onClose();
                navigate("/parties?tab=groups", { replace: true });
              })
            }
          >
            Delete group for everyone
          </button>
        )}
      </section>
    </BottomSheet>
  );
}
