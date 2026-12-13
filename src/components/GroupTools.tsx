// Group chat tools: "Who's free?", "Where should we go?" and the running tab.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import BottomSheet from "./BottomSheet";
import Icon from "./Icon";
import Avatar, { AvatarStack } from "./Avatar";
import PlacePhoto from "./PlacePhoto";
import UpiPay from "./UpiPay";
import { social, useSocial, type GroupThread } from "../lib/socialState";
import { bestDays, groupPicks, groupTab, tasteFromActivity, type GroupPick, type Settlement } from "../lib/crew";
import { coerceBill, type Bill } from "../lib/billSplit";
import { formatDayLabel, nextDays, type Profile } from "../lib/partyUtils";
import { buildTaste } from "../lib/taste";
import { getUserData } from "../lib/store";
import { usePlaces } from "../lib/places";
import { TYPE_META, isComplete } from "../lib/discover";
import type { SettlementRecord } from "../lib/social";
import { toast } from "../lib/toast";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

// ---------------------------------------------------------------------------
// Who's free?
// ---------------------------------------------------------------------------

export function WhosFreeSheet({ group, people, onPlan, onClose }: { group: GroupThread; people: Map<string, Profile>; onPlan: (day: string) => void; onClose: () => void }) {
  const uid = useSocial((s) => s.me?.uid ?? "");
  const days = useMemo(() => nextDays(14), []);
  const [avail, setAvail] = useState<Record<string, string[]> | null>(null);
  const [mine, setMine] = useState<string[] | null>(null);

  useEffect(() => {
    let unsub = () => {};
    let alive = true;
    social().then((m) => {
      if (alive) unsub = m.listenAvailability(group.id, setAvail);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [group.id]);

  const myDays = useMemo(() => mine ?? avail?.[uid] ?? [], [mine, avail, uid]);
  const merged = useMemo(() => ({ ...(avail ?? {}), [uid]: myDays }), [avail, uid, myDays]);
  const ranked = bestDays(merged, days);
  const best = ranked[0];
  const total = group.members.length;

  async function toggle(day: string) {
    const next = myDays.includes(day) ? myDays.filter((d) => d !== day) : [...myDays, day];
    setMine(next);
    const m = await social();
    m.setAvailability(group.id, next.filter((d) => d >= days[0])).catch((e) => toast(m.friendlyError(e)));
  }

  return (
    <BottomSheet title="Who’s free?" tall onClose={onClose}>
      <p className="pt-3 text-sm text-muted">Tap the days you’re free in the next two weeks. Everyone in {group.name} sees the overlap.</p>
      {best && best.uids.length > 1 && (
        <div className="card mt-4 flex items-center gap-3 p-3">
          <span className="min-w-0 flex-1">
            <span className="eyebrow block !text-[10px] text-brand">Best day</span>
            <span className="block font-semibold">{formatDayLabel(best.day)}</span>
            <span className="block text-xs text-muted">
              {best.uids.length} of {total} free
            </span>
          </span>
          <button className="btn-primary shrink-0 px-3.5 py-2 text-[13px]" onClick={() => onPlan(best.day)}>
            Plan it
          </button>
        </div>
      )}
      {avail === null ? (
        <div className="skeleton mt-4 h-64 rounded-2xl" />
      ) : (
        <ul className="mt-4 divide-y divide-line">
          {days.map((d) => {
            const on = myDays.includes(d);
            const free = merged ? Object.entries(merged).filter(([, ds]) => ds.includes(d)).map(([u]) => u) : [];
            const share = total ? free.length / total : 0;
            const date = new Date(`${d}T00:00:00`);
            return (
              <li key={d}>
                <button className="flex w-full items-center gap-3 py-2.5 text-left" onClick={() => toggle(d)} aria-pressed={on}>
                  <span className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border transition-colors ${on ? "border-ink bg-ink text-bg" : "border-line"}`}>
                    <span className="text-[9px] uppercase opacity-70">{date.toLocaleDateString("en-IN", { weekday: "short" })}</span>
                    <span className="font-display tabular text-base leading-none font-semibold">{date.getDate()}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px]">{formatDayLabel(d)}</span>
                    <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <span className="block h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${share * 100}%` }} />
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <AvatarStack people={free.map((u) => people.get(u)).filter((p): p is Profile => !!p)} max={3} size={20} />
                    <span className="tabular w-8 text-right text-xs text-muted">{free.length ? `${free.length}/${total}` : ""}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </BottomSheet>
  );
}

// ---------------------------------------------------------------------------
// Where should we go?
// ---------------------------------------------------------------------------

export function GroupPicksSheet({ group, people, onPoll, onClose }: { group: GroupThread; people: Map<string, Profile>; onPoll: (places: GroupPick[]) => void; onClose: () => void }) {
  const { index } = usePlaces();
  const acts = useSocial((s) => s.friendActs);
  const friendIndex = useSocial((s) => s.friendIndex);
  const uid = useSocial((s) => s.me?.uid ?? "");
  const [openNow, setOpenNow] = useState(false);
  const [drinks, setDrinks] = useState(false);

  const { picks, tasteCount } = useMemo(() => {
    if (!index) return { picks: [] as GroupPick[], tasteCount: 0 };
    const tastes = group.members
      .map((u) => (u === uid ? buildTaste(getUserData(), index.byId) : acts[u] ? tasteFromActivity(acts[u], index.byId) : null))
      .filter((t): t is NonNullable<typeof t> => !!t);
    const members = new Set(group.members);
    const loved = (p: { id: string }) => {
      const s = friendIndex.get(p.id);
      return s ? s.been.filter((b) => members.has(b.uid) && (b.rating ?? 0) >= 4).length + s.saved.filter((u) => members.has(u)).length : 0;
    };
    const pool = index.places.filter((p) => isComplete(p) && (!drinks || ["bar", "pub", "brewery", "nightclub"].includes(p.type)));
    return { picks: groupPicks(pool, tastes, loved, { openNow, limit: 10 }), tasteCount: tastes.length };
  }, [index, group.members, uid, acts, friendIndex, openNow, drinks]);

  return (
    <BottomSheet
      title="Where should we go?"
      tall
      onClose={onClose}
      footer={
        picks.length >= 2 && (
          <button className="btn-primary w-full" onClick={() => onPoll(picks.slice(0, 3))}>
            <Icon name="vote" className="h-4 w-4" /> Put the top 3 to a vote
          </button>
        )
      }
    >
      <p className="pt-3 text-sm text-muted">
        Picked for all of {group.name}: great places that fit {tasteCount > 1 ? `${tasteCount} people’s tastes` : "your taste"}, with a nudge for spots the crew already loves.
      </p>
      <div className="mt-3 flex gap-2">
        <button aria-pressed={!!(openNow)} className={`chip text-xs ${openNow ? "chip-on" : ""}`} onClick={() => setOpenNow(!openNow)}>
          Open now
        </button>
        <button aria-pressed={!!(drinks)} className={`chip text-xs ${drinks ? "chip-on" : ""}`} onClick={() => setDrinks(!drinks)}>
          Bars & pubs
        </button>
      </div>
      <ul className="mt-3 divide-y divide-line">
        {picks.map(({ place: p, loved }) => {
          const fans = friendIndex.get(p.id);
          const who = fans ? [...new Set([...fans.been.map((b) => b.uid), ...fans.saved])].filter((u) => group.members.includes(u)).map((u) => people.get(u)).filter((x): x is Profile => !!x) : [];
          return (
            <li key={p.id}>
              <Link to={`/place/${encodeURIComponent(p.id)}`} className="flex items-center gap-3 py-2.5" onClick={onClose}>
                <PlacePhoto place={p} className="h-14 w-14 shrink-0 rounded-xl" emojiSize="text-xl" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{p.name}</span>
                  <span className="block truncate text-xs text-muted">{[p.rating ? `★ ${p.rating.toFixed(1)}` : null, TYPE_META[p.type].label, p.area].filter(Boolean).join(" · ")}</span>
                  {loved > 0 && (
                    <span className="mt-1 flex items-center gap-1.5 text-[11px] text-brand">
                      <AvatarStack people={who} max={3} size={16} /> Loved by the crew
                    </span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {!picks.length && <p className="py-8 text-center text-sm text-muted">Nothing matches right now — try without “Open now”.</p>}
    </BottomSheet>
  );
}

// ---------------------------------------------------------------------------
// Running tab
// ---------------------------------------------------------------------------

export function GroupTabSheet({ group, people, onClose }: { group: GroupThread; people: Map<string, Profile>; onClose: () => void }) {
  const uid = useSocial((s) => s.me?.uid ?? "");
  const [bills, setBills] = useState<Bill[] | null>(null);
  const [settlements, setSettlements] = useState<SettlementRecord[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let unsub = () => {};
    let alive = true;
    social().then(async (m) => {
      if (!alive) return;
      unsub = m.listenSettlements(group.id, setSettlements);
      const json = await m.groupBillJson(group.id).catch(() => []);
      if (alive)
        setBills(
          json
            .map((j) => {
              try {
                return coerceBill(JSON.parse(j));
              } catch {
                return null;
              }
            })
            .filter((b): b is Bill => !!b),
        );
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [group.id]);

  const tab = useMemo(() => (bills ? groupTab(bills, settlements as Settlement[]) : null), [bills, settlements]);
  const nameOf = (u: string) => (u === uid ? "You" : (people.get(u)?.name.split(" ")[0] ?? "Someone"));
  const mineNet = tab?.balances.get(uid) ?? 0;

  async function settle(from: string, to: string, amount: number) {
    setBusy(`${from}>${to}`);
    const m = await social();
    try {
      await m.addSettlement(group.id, from, to, amount);
      toast("Marked as settled");
    } catch (e) {
      toast(m.friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <BottomSheet title={`${group.name} tab`} tall onClose={onClose}>
      {!tab ? (
        <div className="skeleton mt-4 h-48 rounded-2xl" />
      ) : (
        <>
          <div className="card mt-4 p-4 text-center">
            <p className="eyebrow">{mineNet > 0 ? "You get back" : mineNet < 0 ? "You owe" : "You’re all square"}</p>
            <p className={`font-display tabular mt-1 text-4xl font-semibold ${mineNet > 0 ? "text-brand" : ""}`}>{mineNet ? inr(Math.abs(mineNet)) : "₹0"}</p>
            <p className="mt-1 text-xs text-muted">
              Across {bills!.length} {bills!.length === 1 ? "bill" : "bills"} in this group, minus what’s been settled.
            </p>
          </div>

          <h3 className="eyebrow mt-6 mb-1">Settle up</h3>
          {tab.transfers.length === 0 ? (
            <p className="py-4 text-sm text-muted">Nobody owes anybody. Nice.</p>
          ) : (
            <ul className="divide-y divide-line">
              {tab.transfers.map((t) => {
                const key = `${t.from}>${t.to}`;
                const involved = t.from === uid || t.to === uid;
                return (
                  <li key={key} className="py-3">
                    <div className="flex items-center gap-3">
                      <Avatar profile={people.get(t.from) ?? { name: nameOf(t.from), photo: null }} size={30} />
                      <span className="min-w-0 flex-1 text-[15px]">
                        <strong className="font-semibold">{nameOf(t.from)}</strong> {t.from === uid ? "pay" : "pays"} <strong className="font-semibold">{nameOf(t.to)}</strong>
                      </span>
                      <span className="font-display tabular text-lg font-semibold">{inr(t.amount)}</span>
                    </div>
                    <UpiPay fromUid={t.from} toUid={t.to} toName={people.get(t.to)?.name ?? "Friend"} amount={t.amount} note={`BarHudking · ${group.name}`} />
                    {involved && (
                      <button className="btn-ghost mt-2 w-full py-2 text-[13px]" disabled={busy === key} onClick={() => settle(t.from, t.to, t.amount)}>
                        <Icon name="check" className="h-4 w-4" /> {busy === key ? "Saving…" : "Mark as settled"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {settlements.length > 0 && (
            <>
              <h3 className="eyebrow mt-6 mb-1">Settled</h3>
              <ul className="divide-y divide-line text-sm">
                {settlements.slice(0, 20).map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-muted">
                      {nameOf(s.from)} paid {nameOf(s.to)} {s.at ? `· ${new Date(s.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="tabular">{inr(s.amount)}</span>
                      {s.by === uid && (
                        <button
                          className="text-xs text-muted underline"
                          onClick={() =>
                            social()
                              .then((m) => m.deleteSettlement(group.id, s.id))
                              .catch(() => {})
                          }
                        >
                          Undo
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-6 text-[11px] text-faint">The tab counts bills split in this group where someone is marked as having paid. People added by name only (without an account) aren’t included.</p>
        </>
      )}
    </BottomSheet>
  );
}
