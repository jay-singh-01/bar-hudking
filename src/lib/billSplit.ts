// Bill splitting: who ate and drank what pays for it. Pure and tested.
//
// A bill is a list of lines (amounts). Each line belongs to a kind: veg food,
// non-veg food, alcohol, soft drinks, shared by everyone, or a custom set of
// people. A line is split equally among the people it applies to (by their
// roles). If the grand total (with GST, service charge, discounts) differs
// from the sum of lines, the difference is spread in proportion to what each
// person consumed. Anyone can be locked to a fixed amount ("Jay pays ₹5,000");
// the rest is shared by the others in the same proportions. Finally, what each
// person actually paid at the counter gives who-owes-whom.

export type Role = "veg" | "nonveg" | "drinks" | "soft";
export type LineKind = Role | "shared" | "custom";

export const ROLES: Role[] = ["veg", "nonveg", "drinks", "soft"];
export const LINE_KINDS: LineKind[] = ["veg", "nonveg", "drinks", "soft", "shared", "custom"];

export const KIND_META: Record<LineKind, { label: string; person: string; line: string }> = {
  veg: { label: "Veg food", person: "Veg", line: "Veg food" },
  nonveg: { label: "Non-veg food", person: "Non-veg", line: "Non-veg food" },
  drinks: { label: "Alcohol", person: "Drinks", line: "Drinks" },
  soft: { label: "Soft drinks & mocktails", person: "Soft drinks", line: "Soft drinks" },
  shared: { label: "Shared by everyone", person: "Everyone", line: "Shared" },
  custom: { label: "Only some people", person: "Some", line: "Item" },
};

export interface BillPerson {
  id: string;
  name: string;
  uid?: string | null;
  roles: Role[];
  /** What they actually paid at the counter. */
  paid: number;
  /** Locked share ("pays exactly ₹5,000"); null = split by roles. */
  fixed: number | null;
}

export interface BillLine {
  id: string;
  label: string;
  amount: number;
  kind: LineKind;
  /** For custom lines: who shares it (empty = everyone). */
  people?: string[];
}

export interface Bill {
  id: string;
  title: string;
  placeId?: string | null;
  placeName?: string | null;
  people: BillPerson[];
  lines: BillLine[];
  /** Grand total from the bill, incl. taxes/charges/discounts. null = sum of lines. */
  total: number | null;
  /** Discount taken off the bill amount (₹). What everyone pays = bill − discount. */
  discount?: number | null;
  /** Settled transfers, as "fromId>toId". */
  settled: string[];
  createdBy?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Transfer {
  from: string;
  to: string;
  amount: number;
}

export interface PersonShare {
  id: string;
  share: number;
  /** Their part of each kind after taxes/charges (rounded), for the breakdown. */
  byKind: Partial<Record<LineKind, number>>;
  fixed: boolean;
  paid: number;
  /** paid − share: positive gets money back. */
  balance: number;
}

export interface SplitResult {
  /** Sum of the items. */
  subtotal: number;
  /** The bill amount, with taxes and charges (before any discount). */
  billAmount: number;
  /** Discount off the bill amount. */
  discount: number;
  /** What is actually paid: billAmount − discount. Shares add up to this. */
  total: number;
  /** billAmount − subtotal: taxes and charges (or negative if the bill is below the items). */
  extras: number;
  people: PersonShare[];
  transfers: Transfer[];
  paidTotal: number;
  warnings: string[];
  ok: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Who a line is split between. Falls back to everyone when nobody matches. */
export function lineMembers(line: BillLine, people: BillPerson[]): { ids: string[]; fallback: boolean } {
  const all = people.map((p) => p.id);
  let ids: string[];
  if (line.kind === "shared") ids = all;
  else if (line.kind === "custom") ids = line.people?.length ? line.people.filter((id) => all.includes(id)) : all;
  else ids = people.filter((p) => p.roles.includes(line.kind as Role)).map((p) => p.id);
  if (!ids.length) return { ids: all, fallback: true };
  return { ids, fallback: false };
}

/** Round to whole rupees so the parts add up exactly to the whole (largest remainder). */
export function roundToTotal(values: number[], total: number): number[] {
  const target = Math.round(total);
  const floors = values.map((v) => Math.floor(v));
  let left = target - floors.reduce((a, b) => a + b, 0);
  const order = values.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) floors[order[k].i]++;
  for (let k = order.length - 1; left < 0 && order.length; k = (k - 1 + order.length) % order.length, left++) floors[order[k].i]--;
  return floors;
}

/** Fewest transfers that settle everyone (greedy on largest balances). */
export function settle(balances: { id: string; balance: number }[]): Transfer[] {
  const cred = balances.filter((b) => b.balance > 0.5).map((b) => ({ ...b })).sort((a, b) => b.balance - a.balance);
  const debt = balances.filter((b) => b.balance < -0.5).map((b) => ({ id: b.id, balance: -b.balance })).sort((a, b) => b.balance - a.balance);
  const out: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debt.length && j < cred.length) {
    const amt = Math.min(debt[i].balance, cred[j].balance);
    if (amt >= 1) out.push({ from: debt[i].id, to: cred[j].id, amount: Math.round(amt) });
    debt[i].balance -= amt;
    cred[j].balance -= amt;
    if (debt[i].balance < 0.5) i++;
    if (cred[j].balance < 0.5) j++;
  }
  return out;
}

export function computeSplit(bill: Bill): SplitResult {
  const people = bill.people;
  const warnings: string[] = [];
  const lines = bill.lines.filter((l) => l.amount > 0);
  const subtotal = r2(lines.reduce((s, l) => s + l.amount, 0));
  const billAmount = r2(bill.total !== null && bill.total > 0 ? bill.total : subtotal);
  const discount = r2(Math.min(Math.max(bill.discount ?? 0, 0), billAmount));
  const total = r2(billAmount - discount);
  const amounts = { subtotal, billAmount, discount, total, extras: r2(billAmount - subtotal) };

  if (!people.length) {
    return { ...amounts, people: [], transfers: [], paidTotal: 0, warnings: ["Add the people who were there."], ok: false };
  }

  // What each person consumed, before taxes, per kind.
  const base = new Map(people.map((p) => [p.id, 0]));
  const baseKind = new Map(people.map((p) => [p.id, {} as Partial<Record<LineKind, number>>]));
  const fellBack = new Set<string>();
  for (const line of lines) {
    const { ids, fallback } = lineMembers(line, people);
    if (fallback && line.kind !== "shared" && line.kind !== "custom") fellBack.add(KIND_META[line.kind].label);
    const each = line.amount / ids.length;
    for (const id of ids) {
      base.set(id, base.get(id)! + each);
      const k = baseKind.get(id)!;
      k[line.kind] = (k[line.kind] ?? 0) + each;
    }
  }
  for (const label of fellBack) warnings.push(`Nobody is marked for ${label.toLowerCase()}, so it's split across everyone.`);

  // Locked amounts first; the rest is shared in proportion to consumption.
  const fixedPeople = people.filter((p) => p.fixed !== null && p.fixed >= 0);
  const free = people.filter((p) => !(p.fixed !== null && p.fixed >= 0));
  const fixedSum = fixedPeople.reduce((s, p) => s + (p.fixed ?? 0), 0);
  const remaining = total - fixedSum;
  let ok = true;
  if (remaining < -0.5) {
    warnings.push(`Fixed amounts add up to more than the bill (₹${Math.round(fixedSum).toLocaleString("en-IN")} of ₹${Math.round(total).toLocaleString("en-IN")}).`);
    ok = false;
  }
  if (!free.length && Math.abs(remaining) > 0.5) {
    warnings.push(`Everyone has a fixed amount but they don't add up to the bill (₹${Math.round(Math.abs(remaining)).toLocaleString("en-IN")} ${remaining > 0 ? "short" : "over"}).`);
    ok = false;
  }
  const freeBase = free.reduce((s, p) => s + base.get(p.id)!, 0);
  const raw = new Map<string, number>();
  for (const p of fixedPeople) raw.set(p.id, p.fixed ?? 0);
  for (const p of free) {
    const portion = freeBase > 0 ? base.get(p.id)! / freeBase : 1 / free.length;
    raw.set(p.id, Math.max(0, remaining) * portion);
  }
  const scale = freeBase > 0 ? Math.max(0, remaining) / freeBase : 0;
  const rounded = roundToTotal(
    people.map((p) => raw.get(p.id)!),
    people.reduce((s, p) => s + raw.get(p.id)!, 0),
  );

  const paidTotal = r2(people.reduce((s, p) => s + (p.paid > 0 ? p.paid : 0), 0));
  const shares: PersonShare[] = people.map((p, i) => {
    const isFixed = fixedPeople.includes(p);
    const byKind: Partial<Record<LineKind, number>> = {};
    if (!isFixed) for (const [k, v] of Object.entries(baseKind.get(p.id)!)) byKind[k as LineKind] = Math.round(v * scale);
    return { id: p.id, share: rounded[i], byKind, fixed: isFixed, paid: r2(p.paid > 0 ? p.paid : 0), balance: r2((p.paid > 0 ? p.paid : 0) - rounded[i]) };
  });

  if (paidTotal > 0 && Math.abs(paidTotal - total) >= 1) {
    warnings.push(
      paidTotal < total
        ? `₹${Math.round(total - paidTotal).toLocaleString("en-IN")} of the bill isn't marked as paid yet.`
        : `Payments add up to ₹${Math.round(paidTotal - total).toLocaleString("en-IN")} more than the bill.`,
    );
  }
  const transfers = paidTotal > 0 ? settle(shares) : [];
  if ((bill.discount ?? 0) > billAmount && billAmount > 0) warnings.push("The discount is bigger than the bill.");
  return { ...amounts, people: shares, transfers, paidTotal, warnings, ok };
}

export function newId() {
  return Math.random().toString(36).slice(2, 10);
}

export function emptyBill(title = "Tonight's bill"): Bill {
  const now = Date.now();
  return {
    // Long and random: a bill link is the only key to view it.
    id: newId() + newId(),
    title,
    people: [],
    lines: [
      { id: newId(), label: KIND_META.veg.line, amount: 0, kind: "veg" },
      { id: newId(), label: KIND_META.nonveg.line, amount: 0, kind: "nonveg" },
      { id: newId(), label: KIND_META.drinks.line, amount: 0, kind: "drinks" },
      { id: newId(), label: KIND_META.soft.line, amount: 0, kind: "soft" },
    ],
    total: null,
    discount: null,
    settled: [],
    createdAt: now,
    updatedAt: now,
  };
}

/** A shareable plain-text summary (WhatsApp, group chat). */
export function billSummary(bill: Bill, result: SplitResult): string {
  const name = (id: string) => bill.people.find((p) => p.id === id)?.name ?? "Someone";
  const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
  const lines = [`${bill.title}${bill.placeName ? ` · ${bill.placeName}` : ""} — ${inr(result.total)}`];
  if (result.discount > 0) lines.push(`Bill ${inr(result.billAmount)}, discount ${inr(result.discount)}`);
  for (const p of result.people) lines.push(`${name(p.id)}: ${inr(p.share)}`);
  if (result.transfers.length) {
    lines.push("", "Settle up:");
    for (const t of result.transfers) lines.push(`${name(t.from)} → ${name(t.to)}: ${inr(t.amount)}`);
  }
  return lines.join("\n");
}

/** Validate/repair a bill read from storage or Firestore. */
export function coerceBill(raw: unknown): Bill | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Partial<Bill>;
  if (typeof b.id !== "string" || !Array.isArray(b.people) || !Array.isArray(b.lines)) return null;
  const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    id: b.id,
    title: typeof b.title === "string" ? b.title : "Bill",
    placeId: b.placeId ?? null,
    placeName: b.placeName ?? null,
    people: b.people
      .filter((p) => p && typeof p.id === "string")
      .map((p) => ({
        id: p.id,
        name: String(p.name ?? "Someone").slice(0, 40),
        uid: p.uid ?? null,
        roles: (Array.isArray(p.roles) ? p.roles : []).filter((r): r is Role => ROLES.includes(r as Role)),
        paid: num(p.paid),
        fixed: p.fixed === null || p.fixed === undefined ? null : num(p.fixed),
      })),
    lines: b.lines
      .filter((l) => l && typeof l.id === "string" && LINE_KINDS.includes(l.kind as LineKind))
      .map((l) => ({ id: l.id, label: String(l.label ?? "").slice(0, 60), amount: num(l.amount), kind: l.kind, people: Array.isArray(l.people) ? l.people : undefined })),
    total: b.total === null || b.total === undefined ? null : num(b.total),
    discount: b.discount === null || b.discount === undefined ? null : num(b.discount),
    settled: Array.isArray(b.settled) ? b.settled.filter((s) => typeof s === "string") : [],
    createdBy: b.createdBy ?? null,
    createdAt: num(b.createdAt, Date.now()),
    updatedAt: num(b.updatedAt, Date.now()),
  };
}
