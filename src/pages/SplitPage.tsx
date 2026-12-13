import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import EmptyState from "../components/EmptyState";
import Icon from "../components/Icon";
import Avatar from "../components/Avatar";
import { PickPlaceSheet, SendSheet } from "../components/PlaceSheets";
import UpiPay from "../components/UpiPay";
import {
  billSummary,
  coerceBill,
  computeSplit,
  emptyBill,
  KIND_META,
  lineMembers,
  newId,
  ROLES,
  type Bill,
  type BillLine,
  type BillPerson,
  type LineKind,
  type Role,
} from "../lib/billSplit";
import { deleteLocalBill, getLocalBill, saveLocalBill } from "../lib/bills";
import { social, useSocial } from "../lib/socialState";
import { useUserData } from "../lib/store";
import { shareLink } from "../lib/share";
import { toast } from "../lib/toast";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const KIND_ORDER: LineKind[] = ["veg", "nonveg", "drinks", "soft", "shared", "custom"];

function parseAmount(s: string): number {
  const n = Number(s.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** ₹ amount field that keeps what you type (e.g. "12.") while staying numeric. */
function Money({ value, onChange, placeholder, className = "", label }: { value: number | null; onChange: (n: number | null) => void; placeholder?: string; className?: string; label: string }) {
  const [text, setText] = useState(value ? String(value) : "");
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value ? String(value) : "");
  }, [value]);
  return (
    <label className={`relative block ${className}`}>
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted">₹</span>
      <input
        inputMode="decimal"
        value={text}
        placeholder={placeholder ?? "0"}
        aria-label={label}
        onFocus={(e) => {
          focused.current = true;
          e.target.select();
        }}
        onBlur={() => {
          focused.current = false;
          setText(value ? String(value) : "");
        }}
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d.]/g, "");
          setText(t);
          onChange(t ? parseAmount(t) : null);
        }}
        className="input tabular py-2.5 pr-3 pl-7 text-right"
      />
    </label>
  );
}

function Section({ step, title, hint, right, children }: { step: number; title: string; hint?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Step {step}</p>
          <h2 className="font-display text-xl font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

/** /split/:groupId/:billId — groupId "me" = on this device; billId "new" starts one. */
export default function SplitPage() {
  const { groupId = "me", billId = "new" } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const isGroup = groupId !== "me";
  const status = useSocial((s) => s.status);
  const me = useSocial((s) => s.me);
  const friends = useSocial((s) => s.friends);
  const group = useSocial((s) => (isGroup ? (s.groups.find((g) => g.id === groupId) ?? null) : null));
  const party = useSocial((s) => s.parties.find((p) => p.id === params.get("party")) ?? null);
  const localName = useUserData((d) => d.profile.name);

  const [bill, setBill] = useState<Bill | null>(null);
  const [missing, setMissing] = useState(false);
  const [newName, setNewName] = useState("");
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const lastEdit = useRef(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const resultRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  // The pinned total hides while typing (keyboard up) and once the split is on screen.
  const [typing, setTyping] = useState(false);
  const [resultVisible, setResultVisible] = useState(false);
  useEffect(() => {
    const isField = (t: EventTarget | null) => t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
    const onIn = (e: FocusEvent) => isField(e.target) && setTyping(true);
    const onOut = (e: FocusEvent) => isField(e.target) && setTyping(false);
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, []);

  // --- Load or start a bill -------------------------------------------------
  useEffect(() => {
    if (billId !== "new") return;
    if (isGroup && (!group || !me)) return;
    // Opened from a party: wait for the party list so the guests come along.
    if (params.get("party") && !party && status !== "signed-out" && status !== "disabled") return;
    if (started.current) return;
    started.current = true;
    const b = emptyBill(party ? `${party.title}` : group ? `${group.name} bill` : "Tonight's bill");
    if (party) {
      b.placeId = party.placeId;
      b.placeName = party.placeName;
    }
    b.createdBy = me?.uid ?? null;
    const start = async () => {
      let people: BillPerson[] = [];
      const mk = (name: string, uid?: string | null): BillPerson => ({ id: newId(), name, uid: uid ?? null, roles: [], paid: 0, fixed: null });
      if (group || party) {
        const uids = group ? group.members : [...new Set([party!.hostUid, ...Object.entries(party!.rsvps).filter(([, r]) => r === "going").map(([u]) => u)])];
        const profiles = await social()
          .then((m) => m.getProfiles(uids))
          .catch(() => new Map());
        people = uids.map((u) => mk(u === me?.uid ? (me?.name ?? "You") : (profiles.get(u)?.name ?? "Friend"), u));
      } else {
        people = [mk(me?.name || localName || "You", me?.uid)];
      }
      b.people = people;
      setBill(b);
      if (!isGroup) saveLocalBill(b);
      navigate(`/split/${groupId}/${b.id}${party ? `?party=${party.id}` : ""}`, { replace: true });
    };
    void start();
    // Only once per "new".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billId, isGroup, group?.id, me?.uid, party?.id, status]);

  useEffect(() => {
    if (billId === "new") return;
    const local = isGroup ? null : getLocalBill(billId);
    if (local) setBill((cur) => (cur?.id === billId ? cur : local));
    if (status === "loading") return;
    if (status !== "signed-in") {
      // Not on this device and no account to look in: show the shared view.
      if (!isGroup && !local) navigate(`/bill/${billId}`, { replace: true });
      return;
    }
    // Signed in: follow the account copy, so the bill is the same on every
    // device and for everyone who can edit it.
    let unsub = () => {};
    let alive = true;
    let seenRemote = false;
    social().then((m) => {
      if (!alive) return;
      unsub = m.listenBillDoc(billId, async (d) => {
        if (!d) {
          if (seenRemote) return;
          if (isGroup && (await m.migrateGroupBill(groupId, billId).catch(() => false))) return; // fires again
          if (!local) setMissing(true);
          return;
        }
        seenRemote = true;
        if (me && !d.editors.includes(me.uid)) {
          navigate(`/bill/${billId}`, { replace: true });
          return;
        }
        const remote = coerceBill(JSON.parse(d.json || "null"));
        setBill((cur) => {
          if (!remote) return cur;
          // Keep my in-flight edits; otherwise take the newer copy.
          if (cur && (Date.now() - lastEdit.current < 1500 || remote.updatedAt <= cur.updatedAt)) return cur;
          if (!isGroup) saveLocalBill(remote);
          return remote;
        });
      });
    });
    return () => {
      alive = false;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billId, isGroup, groupId, status, me?.uid]);

  const result = useMemo(() => (bill ? computeSplit(bill) : null), [bill]);
  const hasBill = !!bill;
  useEffect(() => {
    const el = resultRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setResultVisible(entry.isIntersecting), { rootMargin: "0px 0px -120px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasBill]);

  // --- Edits ------------------------------------------------------------------
  function update(fn: (b: Bill) => Bill) {
    lastEdit.current = Date.now();
    setBill((cur) => {
      if (!cur) return cur;
      const next = { ...fn(cur), updatedAt: Date.now() };
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => persist(next), isGroup ? 700 : 250);
      return next;
    });
  }

  function persist(b: Bill) {
    if (!isGroup) saveLocalBill(b);
    if (status === "signed-in") void saveToAccount(b).catch((e) => toast((e as Error).message));
  }

  /** Save to the account (needed before a link or chat card can open it). */
  async function saveToAccount(b: Bill) {
    const m = await social();
    try {
      await m.saveBillDoc(b, JSON.stringify(b), computeSplit(b).total, isGroup ? { groupId, editors: group?.members ?? [] } : {});
    } catch (e) {
      throw new Error(m.friendlyError(e));
    }
  }

  async function shareBillLink() {
    if (!bill || !result) return;
    if (status !== "signed-in") {
      toast("Sign in to share a link that opens for everyone — sending the summary instead");
      void shareLink(bill.title, summaryText, window.location.origin);
      return;
    }
    try {
      await saveToAccount(bill);
      await shareLink(bill.title, `${summaryText}

See the split:`, billUrl);
    } catch (e) {
      toast((e as Error).message);
    }
  }

  useEffect(() => () => clearTimeout(saveTimer.current), []);

  const setPerson = (id: string, patch: Partial<BillPerson>) => update((b) => ({ ...b, people: b.people.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  const setLine = (id: string, patch: Partial<BillLine>) => update((b) => ({ ...b, lines: b.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  const addLine = (kind: LineKind) => update((b) => ({ ...b, lines: [...b.lines, { id: newId(), label: KIND_META[kind].line, amount: 0, kind, people: kind === "custom" ? [] : undefined }] }));
  // Toggle against the latest state, so quick taps never undo each other.
  const toggleRole = (p: BillPerson, r: Role) =>
    update((b) => ({
      ...b,
      people: b.people.map((x) => (x.id === p.id ? { ...x, roles: x.roles.includes(r) ? x.roles.filter((y) => y !== r) : [...x.roles, r] } : x)),
    }));
  const addPerson = (name: string, uid?: string | null) => {
    const clean = name.trim().slice(0, 40);
    if (!clean) return;
    update((b) => ({ ...b, people: [...b.people, { id: newId(), name: clean, uid: uid ?? null, roles: [], paid: 0, fixed: null }] }));
  };

  // --- Render -------------------------------------------------------------------
  if (isGroup && status === "signed-in" && !group && me) {
    return <EmptyState icon="users" title="Group not found" message="You may have left this group." action={{ label: "Groups", onClick: () => navigate("/parties?tab=groups") }} />;
  }
  if (missing) {
    return <EmptyState icon="wallet" title="Bill not found" message="It may have been deleted on this device." action={{ label: "New bill", onClick: () => navigate("/split/me/new", { replace: true }) }} />;
  }
  if (!bill || !result) return <div className="skeleton mx-4 mt-20 h-64 rounded-2xl" />;

  const nameOf = (id: string) => bill.people.find((p) => p.id === id)?.name ?? "Someone";
  const peopleUids = new Set(bill.people.map((p) => p.uid).filter(Boolean));
  const friendChips = friends.filter((f) => !peopleUids.has(f.uid)).slice(0, 10);
  const linesByKind = new Map<LineKind, BillLine[]>(KIND_ORDER.map((k) => [k, bill.lines.filter((l) => l.kind === k)]));
  const payer = bill.people.find((p) => p.paid > 0 && Math.abs(p.paid - result.total) < 1 && bill.people.every((q) => q.id === p.id || !q.paid));
  const summary = billSummary(bill, result);
  const summaryText = summary;
  const billUrl = `${window.location.origin}/bill/${bill.id}`;

  return (
    <div className="pb-nav">
      <PageHeader
        title="Split the bill"
        subtitle={isGroup ? `${group?.name ?? "Group"} · everyone sees changes live` : status === "signed-in" ? "Saved to your account" : "Saved on this device"}
        back
        right={
          <button className="rounded-full p-2.5 active:bg-surface-2" aria-label="Share split" onClick={() => void shareBillLink()}>
            <Icon name="share" className="h-5 w-5" />
          </button>
        }
      />
      <div className="px-4 pb-24">
        {/* Title + place */}
        <div className="card mt-4 p-4">
          <input
            value={bill.title}
            onChange={(e) => update((b) => ({ ...b, title: e.target.value.slice(0, 80) }))}
            className="font-display w-full bg-transparent text-2xl font-semibold outline-none"
            aria-label="Bill name"
          />
          <button className="mt-1 flex items-center gap-1.5 text-sm text-muted" onClick={() => setPicking(true)}>
            <Icon name="pin" className="h-3.5 w-3.5 text-brand" />
            {bill.placeName ?? "Add the place"}
          </button>
          <div className="mt-4 flex items-baseline justify-between border-t border-line pt-3">
            <span className="text-sm text-muted">
              {bill.people.length} {bill.people.length === 1 ? "person" : "people"}
            </span>
            <span className="text-right">
              <span className="font-display tabular block text-3xl font-semibold">{inr(result.total)}</span>
              {result.discount > 0 && (
                <span className="tabular block text-xs text-muted">
                  Bill <span className="line-through">{inr(result.billAmount)}</span> · {inr(result.discount)} off
                </span>
              )}
            </span>
          </div>
        </div>

        {/* 1. People */}
        <Section step={1} title="Who was there" hint="Tap what each person had. Mix as many as you like.">
          <div className="space-y-2">
            {bill.people.map((p) => (
              <div key={p.id} className="card p-3">
                <div className="flex items-center gap-3">
                  <Avatar profile={{ name: p.name, photo: null }} size={34} />
                  <input
                    value={p.name}
                    onChange={(e) => setPerson(p.id, { name: e.target.value.slice(0, 40) })}
                    className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold outline-none"
                    aria-label="Name"
                  />
                  <button
                    aria-pressed={!!(p.fixed !== null)} className={`chip text-[11px] ${p.fixed !== null ? "chip-on" : ""}`}
                    onClick={() => setPerson(p.id, { fixed: p.fixed !== null ? null : Math.round(result.people.find((x) => x.id === p.id)?.share ?? 0) })}
                    title="Lock this person to an exact amount"
                  >
                    Fixed ₹
                  </button>
                  <button
                    className="rounded-full p-1.5 text-faint active:bg-surface-2"
                    aria-label={`Remove ${p.name}`}
                    onClick={() => update((b) => ({ ...b, people: b.people.filter((x) => x.id !== p.id), lines: b.lines.map((l) => (l.people ? { ...l, people: l.people.filter((x) => x !== p.id) } : l)) }))}
                  >
                    <Icon name="x" className="h-4 w-4" />
                  </button>
                </div>
                {p.fixed !== null ? (
                  <div className="mt-3 flex items-center gap-3">
                    <span className="flex-1 text-xs text-muted">Pays exactly this; the rest is split between everyone else.</span>
                    <Money value={p.fixed} onChange={(n) => setPerson(p.id, { fixed: n ?? 0 })} className="w-32" label={`${p.name} pays exactly`} />
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {ROLES.map((r) => (
                      <button key={r} className={`chip text-xs ${p.roles.includes(r) ? "chip-on" : ""}`} aria-pressed={p.roles.includes(r)} onClick={() => toggleRole(p, r)}>
                        {KIND_META[r].person}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addPerson(newName);
              setNewName("");
            }}
          >
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Add someone by name" className="input flex-1" maxLength={40} />
            <button className="btn-ghost px-4" disabled={!newName.trim()}>
              Add
            </button>
          </form>
          {friendChips.length > 0 && (
            <div className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4">
              {friendChips.map((f) => (
                <button key={f.uid} className="chip shrink-0 gap-1.5 text-xs" onClick={() => addPerson(f.name, f.uid)}>
                  <Icon name="plus" className="h-3 w-3" /> {f.name.split(" ")[0]}
                </button>
              ))}
            </div>
          )}
          {bill.people.length > 1 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <span className="mr-1">Everyone had</span>
              {ROLES.map((r) => {
                const all = bill.people.every((p) => p.roles.includes(r));
                return (
                  <button
                    key={r}
                    aria-pressed={!!(all)} className={`chip text-[11px] ${all ? "chip-on" : ""}`}
                    onClick={() => update((b) => ({ ...b, people: b.people.map((p) => ({ ...p, roles: all ? p.roles.filter((x) => x !== r) : [...new Set([...p.roles, r])] })) }))}
                  >
                    {KIND_META[r].person}
                  </button>
                );
              })}
            </div>
          )}
        </Section>

        {/* 2. The bill */}
        <Section
          step={2}
          title="What's on the bill"
          hint="Type the total for each kind. Add items for things only some people had."
        >
          <div className="space-y-3">
            {KIND_ORDER.map((kind) => {
              const lines = linesByKind.get(kind)!;
              if (!lines.length && (kind === "shared" || kind === "custom")) return null;
              const sum = lines.reduce((s, l) => s + l.amount, 0);
              const who = kind === "custom" ? null : lineMembers({ id: "", label: "", amount: 1, kind }, bill.people);
              return (
                <div key={kind} className="card p-3">
                  <div className="mb-2 flex items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold">{KIND_META[kind].label}</p>
                    <p className="tabular text-sm">{sum ? inr(sum) : ""}</p>
                  </div>
                  {who && (
                    <p className={`-mt-1.5 mb-2 text-[11px] ${who.fallback && sum ? "text-rose-400" : "text-muted"}`}>
                      {who.fallback ? (sum ? "Nobody marked — split across everyone" : "Nobody marked yet") : `Split between ${who.ids.map(nameOf).map((n) => n.split(" ")[0]).join(", ")}`}
                    </p>
                  )}
                  <div className="space-y-2">
                    {lines.map((l) => (
                      <div key={l.id}>
                        <div className="flex items-center gap-2">
                          <input
                            value={l.label}
                            onChange={(e) => setLine(l.id, { label: e.target.value.slice(0, 60) })}
                            placeholder={KIND_META[kind].line}
                            className="input min-w-0 flex-1 py-2.5"
                            aria-label="Item"
                          />
                          <Money value={l.amount || null} onChange={(n) => setLine(l.id, { amount: n ?? 0 })} className="w-[7.5rem] shrink-0" label={`${l.label} amount`} />
                          <button className="-mr-1 shrink-0 p-1.5 text-faint" aria-label="Remove line" onClick={() => update((b) => ({ ...b, lines: b.lines.filter((x) => x.id !== l.id) }))}>
                            <Icon name="x" className="h-4 w-4" />
                          </button>
                        </div>
                        {kind === "custom" && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {bill.people.map((p) => {
                              const on = l.people?.includes(p.id);
                              return (
                                <button
                                  key={p.id}
                                  aria-pressed={!!(on)} className={`chip text-[11px] ${on ? "chip-on" : ""}`}
                                  onClick={() => setLine(l.id, { people: on ? l.people!.filter((x) => x !== p.id) : [...(l.people ?? []), p.id] })}
                                >
                                  {p.name.split(" ")[0]}
                                </button>
                              );
                            })}
                            {!l.people?.length && <span className="text-[11px] text-muted">Pick who shares it (none = everyone)</span>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                  <button className="mt-2 text-xs font-medium text-brand" onClick={() => addLine(kind)}>
                    + Add {kind === "custom" ? "item" : "line"}
                  </button>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex gap-2">
            {!linesByKind.get("shared")!.length && (
              <button className="chip text-xs" onClick={() => addLine("shared")}>
                + Shared by everyone
              </button>
            )}
            {!linesByKind.get("custom")!.length && (
              <button className="chip text-xs" onClick={() => addLine("custom")}>
                + Item for specific people
              </button>
            )}
          </div>

          <div className="card mt-3 p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">Items</span>
              <span className="tabular">{inr(result.subtotal)}</span>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-sm">
                Bill amount
                <span className="block text-[11px] text-muted">The total printed on the bill, with GST & service</span>
              </span>
              <Money
                value={bill.total}
                onChange={(n) => update((b) => ({ ...b, total: n }))}
                placeholder={result.subtotal ? String(Math.round(result.subtotal)) : "0"}
                className="w-36 shrink-0"
                label="Bill amount"
              />
            </div>
            {result.subtotal > 0 && Math.abs(result.extras) >= 1 && (
              <p className="mt-1.5 text-right text-[11px] text-muted">
                {result.extras > 0 ? `includes ${inr(result.extras)} taxes & charges` : `${inr(-result.extras)} less than the items`}
              </p>
            )}
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-sm">
                Discount
                <span className="block text-[11px] text-muted">Offer, coupon or card discount off the bill</span>
              </span>
              <Money value={bill.discount ?? null} onChange={(n) => update((b) => ({ ...b, discount: n }))} className="w-36 shrink-0" label="Discount" />
            </div>
            {result.discount > 0 && result.billAmount > 0 && (
              <p className="mt-1.5 text-right text-[11px] text-muted">{Math.round((result.discount / result.billAmount) * 1000) / 10}% off</p>
            )}
            <div className="mt-4 flex items-baseline justify-between border-t border-line pt-3">
              <span className="text-sm font-semibold">You pay</span>
              <span className="text-right">
                {result.discount > 0 && <span className="tabular mr-2 text-sm text-muted line-through">{inr(result.billAmount)}</span>}
                <span className="font-display tabular text-2xl font-semibold">{inr(result.total)}</span>
              </span>
            </div>
            {result.subtotal > 0 && (Math.abs(result.extras) >= 1 || result.discount > 0) && (
              <p className="mt-2 text-[11px] text-muted">
                {result.extras >= 1 && result.discount > 0 ? "Taxes and the discount are" : result.discount > 0 ? "The discount is" : "Taxes & charges are"} shared in proportion to what each person had.
              </p>
            )}
          </div>
        </Section>

        {/* 3. Who paid */}
        <Section step={3} title="Who paid" hint="Tap the one who paid, or enter each person's part if you split at the counter.">
          <div className="flex flex-wrap gap-1.5">
            {bill.people.map((p) => (
              <button
                key={p.id}
                aria-pressed={!!(payer?.id === p.id)} className={`chip text-xs ${payer?.id === p.id ? "chip-on" : ""}`}
                onClick={() => update((b) => ({ ...b, people: b.people.map((q) => ({ ...q, paid: q.id === p.id ? result.total : 0 })) }))}
              >
                {p.name.split(" ")[0]} paid it all
              </button>
            ))}
          </div>
          <div className="card mt-3 divide-y divide-line px-3">
            {bill.people.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 py-2">
                <span className="truncate text-sm">{p.name}</span>
                <Money value={p.paid || null} onChange={(n) => setPerson(p.id, { paid: n ?? 0 })} className="w-32" label={`${p.name} paid`} />
              </div>
            ))}
          </div>
        </Section>

        {/* 4. Result */}
        <div ref={resultRef}>
          <Section step={4} title="Who pays what">
            {result.warnings.map((w) => (
              <p key={w} className="mb-2 rounded-xl border border-rose-400/40 px-3 py-2 text-xs text-rose-400">
                {w}
              </p>
            ))}
            <div className="card divide-y divide-line px-4">
              {result.people.map((s) => {
                const p = bill.people.find((x) => x.id === s.id)!;
                const parts = Object.entries(s.byKind)
                  .filter(([, v]) => v && v >= 1)
                  .map(([k, v]) => `${KIND_META[k as LineKind].person} ${inr(v!)}`);
                const extra = s.fixed ? "Fixed amount" : parts.join(" · ");
                return (
                  <div key={s.id} className="flex items-center gap-3 py-3">
                    <Avatar profile={{ name: p.name, photo: null }} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{p.name}</p>
                      <p className="truncate text-[11px] text-muted">{extra || "Nothing marked"}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-display tabular text-xl font-semibold">{inr(s.share)}</p>
                      {s.paid > 0 && <p className="tabular text-[11px] text-muted">paid {inr(s.paid)}</p>}
                    </div>
                  </div>
                );
              })}
            </div>

            {result.transfers.length > 0 && (
              <>
                <h3 className="eyebrow mt-5 mb-2">Settle up</h3>
                <div className="card divide-y divide-line px-4">
                  {result.transfers.map((t) => {
                    const key = `${t.from}>${t.to}`;
                    const done = bill.settled.includes(key);
                    return (
                      <div key={key} className="py-3">
                      <label className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={done}
                          onChange={() => update((b) => ({ ...b, settled: done ? b.settled.filter((x) => x !== key) : [...b.settled, key] }))}
                          className="h-5 w-5 accent-[var(--brand)]"
                        />
                        <span className={`flex-1 text-[15px] ${done ? "text-muted line-through" : ""}`}>
                          <strong className="font-semibold">{nameOf(t.from).split(" ")[0]}</strong> pays <strong className="font-semibold">{nameOf(t.to).split(" ")[0]}</strong>
                        </span>
                        <span className={`font-display tabular text-lg font-semibold ${done ? "text-muted line-through" : ""}`}>{inr(t.amount)}</span>
                      </label>
                      {!done && (
                        <UpiPay
                          fromUid={bill.people.find((p) => p.id === t.from)?.uid}
                          toUid={bill.people.find((p) => p.id === t.to)?.uid}
                          toName={nameOf(t.to)}
                          amount={t.amount}
                          note={`BarHudking · ${bill.title}`}
                        />
                      )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button className="btn-primary col-span-2 py-2.5 text-[13px]" onClick={() => void shareBillLink()}>
                <Icon name="share" className="h-4 w-4" /> Share bill link
              </button>
              {status === "signed-in" && (
                <button className="btn-ghost py-2.5 text-[13px]" onClick={() => setSending(true)}>
                  <Icon name="users" className="h-4 w-4" /> Send in a chat
                </button>
              )}
              <button
                className={`btn-ghost py-2.5 text-[13px] ${status === "signed-in" ? "" : "col-span-2"}`}
                onClick={async () => {
                  let text = summaryText;
                  if (status === "signed-in") {
                    try {
                      await saveToAccount(bill);
                      text += `

${billUrl}`;
                    } catch {
                      // send the summary on its own
                    }
                  }
                  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noreferrer");
                }}
              >
                <Icon name="share" className="h-4 w-4" /> WhatsApp
              </button>
            </div>
            <button
              className="mt-3 w-full text-center text-xs text-muted underline"
              onClick={() => navigator.clipboard.writeText(summaryText).then(() => toast("Split copied"), () => toast("Couldn't copy"))}
            >
              Copy the split as text
            </button>
            {sending && (
              <SendSheet
                title="Send the bill"
                preview={
                  <div className="flex items-center gap-3 py-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-brand/40 text-brand">
                      <Icon name="wallet" className="h-4 w-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{bill.title}</span>
                      <span className="block text-xs text-muted">{inr(result.total)} · {bill.people.length} people</span>
                    </span>
                  </div>
                }
                prepare={() => saveToAccount(bill)}
                send={(m, target) => m.shareBill(target, bill, result.total)}
                onClose={() => setSending(false)}
              />
            )}
            {!isGroup && (
              <button
                className="mt-6 w-full text-center text-xs text-rose-400 underline"
                onClick={() => {
                  if (!window.confirm("Delete this bill?")) return;
                  deleteLocalBill(bill.id);
                  if (status === "signed-in") void social().then((m) => m.deleteBillDoc(bill.id));
                  navigate(-1);
                }}
              >
                Delete this bill
              </button>
            )}
            {isGroup && (
              <p className="mt-4 text-center text-[11px] text-faint">
                Everyone in {group?.name ?? "the group"} can open and edit this bill. <Link to={`/group/${groupId}`} className="underline">Back to the chat</Link>
              </p>
            )}
          </Section>
        </div>
      </div>

      {/* Sticky total. Portaled to <body>: the page-transition wrapper is
          transformed, which would pin a fixed element to the page instead of the screen. */}
      {createPortal(
      <div
        className={`pointer-events-none fixed inset-x-0 z-30 mx-auto max-w-lg px-4 transition-[opacity,transform] duration-300 ${typing || resultVisible ? "translate-y-4 opacity-0" : ""}`}
        style={{ bottom: "calc(4.75rem + env(safe-area-inset-bottom))" }}
        aria-hidden={typing || resultVisible}
      >
        <button
          className={`glass flex w-full items-center justify-between rounded-2xl border border-line px-4 py-3 shadow-lg ${typing || resultVisible ? "" : "pointer-events-auto"}`}
          tabIndex={typing || resultVisible ? -1 : 0}
          onClick={() => resultRef.current?.scrollIntoView({ behavior: "smooth" })}
        >
          <span className="text-sm">
            <span className="font-display tabular text-lg font-semibold">{inr(result.total)}</span>
            <span className="ml-2 text-muted">{result.people.length ? `≈ ${inr(result.total / result.people.length)} avg` : ""}</span>
          </span>
          <span className="flex items-center gap-1 text-sm font-medium text-brand">
            See the split <Icon name="chevronDown" className="h-4 w-4" />
          </span>
        </button>
      </div>,
        document.body,
      )}

      {picking && (
        <PickPlaceSheet
          title="Where was this?"
          onClose={() => setPicking(false)}
          onPick={(p) => {
            setPicking(false);
            update((b) => ({ ...b, placeId: p.id, placeName: p.name }));
          }}
        />
      )}
    </div>
  );
}
