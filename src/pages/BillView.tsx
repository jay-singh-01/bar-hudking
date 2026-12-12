import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import EmptyState from "../components/EmptyState";
import Icon from "../components/Icon";
import Avatar from "../components/Avatar";
import { firebaseEnabled } from "../lib/firebase";
import { social, useSocial } from "../lib/socialState";
import { billSummary, coerceBill, computeSplit, KIND_META, type Bill, type LineKind } from "../lib/billSplit";
import type { BillDoc } from "../lib/social";
import { shareLink } from "../lib/share";
import UpiPay from "../components/UpiPay";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** /bill/:id — a shared bill: anyone with the link sees who pays what, live. */
export default function BillView() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const uid = useSocial((s) => s.me?.uid ?? null);
  const [docState, setDocState] = useState<BillDoc | null | undefined>(undefined);
  const [highlight, setHighlight] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseEnabled) return;
    let unsub = () => {};
    let alive = true;
    social()
      .then((m) => {
        if (alive) unsub = m.listenBillDoc(id, setDocState);
      })
      .catch(() => setDocState(null));
    return () => {
      alive = false;
      unsub();
    };
  }, [id]);

  const bill: Bill | null = useMemo(() => {
    if (!docState?.json) return null;
    try {
      return coerceBill(JSON.parse(docState.json));
    } catch {
      return null;
    }
  }, [docState]);
  const result = useMemo(() => (bill ? computeSplit(bill) : null), [bill]);

  if (!firebaseEnabled || docState === null || (docState && !bill)) {
    return (
      <div className="pb-nav">
        <PageHeader title="Bill" back />
        <EmptyState icon="wallet" title="Bill not found" message="It may have been deleted, or the link is incomplete." action={{ label: "Split a bill", onClick: () => navigate("/split") }} />
      </div>
    );
  }
  if (docState === undefined || !bill || !result) return <div className="skeleton mx-4 mt-20 h-72 rounded-2xl" />;

  const canEdit = !!uid && docState.editors.includes(uid);
  const editHref = `/split/${docState.groupId ?? "me"}/${bill.id}`;
  const nameOf = (pid: string) => bill.people.find((p) => p.id === pid)?.name ?? "Someone";
  const first = (pid: string) => nameOf(pid).split(" ")[0];
  const when = new Date(bill.createdAt).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

  return (
    <div className="pb-nav">
      <PageHeader
        title="Bill"
        subtitle={canEdit ? "You can edit this bill" : "Shared with you"}
        back
        right={
          <button className="rounded-full p-2.5 active:bg-surface-2" aria-label="Share" onClick={() => shareLink(bill.title, billSummary(bill, result), window.location.href)}>
            <Icon name="share" className="h-5 w-5" />
          </button>
        }
      />
      <div className="px-4">
        {/* The bill card */}
        <div className="card mt-4 overflow-hidden">
          <div className="border-b border-dashed border-line p-5">
            <p className="eyebrow text-brand">Bill split · {when}</p>
            <h1 className="font-display mt-1 text-2xl leading-tight font-semibold">{bill.title}</h1>
            {bill.placeName &&
              (bill.placeId ? (
                <Link to={`/place/${encodeURIComponent(bill.placeId)}`} className="mt-1 flex items-center gap-1.5 text-sm text-muted">
                  <Icon name="pin" className="h-3.5 w-3.5 text-brand" /> {bill.placeName}
                </Link>
              ) : (
                <p className="mt-1 text-sm text-muted">{bill.placeName}</p>
              ))}
            <div className="mt-4 flex items-end justify-between">
              <span className="text-sm text-muted">{bill.people.length} people</span>
              <span className="text-right">
                <span className="font-display tabular block text-4xl font-semibold">{inr(result.total)}</span>
                {result.discount > 0 && (
                  <span className="tabular block text-xs text-muted">
                    Bill <span className="line-through">{inr(result.billAmount)}</span> · {inr(result.discount)} off
                  </span>
                )}
              </span>
            </div>
          </div>

          <div className="px-5 py-2">
            <p className="eyebrow mt-3 mb-1">Tap your name</p>
            <ul className="divide-y divide-line">
              {result.people.map((s) => {
                const p = bill.people.find((x) => x.id === s.id)!;
                const on = highlight === s.id;
                const parts = Object.entries(s.byKind)
                  .filter(([, v]) => v && v >= 1)
                  .map(([k, v]) => `${KIND_META[k as LineKind].person} ${inr(v!)}`);
                return (
                  <li key={s.id}>
                    <button className={`flex w-full items-center gap-3 rounded-xl py-3 text-left transition-colors ${on ? "bg-surface-2 px-2" : ""}`} onClick={() => setHighlight(on ? null : s.id)}>
                      <Avatar profile={{ name: p.name, photo: null }} size={34} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{p.name}</span>
                        <span className="block truncate text-[11px] text-muted">{s.fixed ? "Fixed amount" : parts.join(" · ") || "Shared equally"}</span>
                      </span>
                      <span className="font-display tabular text-xl font-semibold">{inr(s.share)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {result.transfers.length > 0 && (
            <div className="border-t border-dashed border-line px-5 py-4">
              <p className="eyebrow mb-2">Settle up</p>
              <ul className="space-y-2">
                {result.transfers.map((t) => {
                  const done = bill.settled.includes(`${t.from}>${t.to}`);
                  const mine = highlight === t.from || highlight === t.to;
                  return (
                    <li key={`${t.from}>${t.to}`} className={`text-[15px] ${highlight && !mine ? "opacity-40" : ""}`}>
                      <span className={`flex items-center justify-between gap-3 ${done ? "text-muted line-through" : ""}`}>
                        <span>
                          <strong className="font-semibold">{first(t.from)}</strong> pays <strong className="font-semibold">{first(t.to)}</strong>
                        </span>
                        <span className="font-display tabular text-lg font-semibold">{inr(t.amount)}</span>
                      </span>
                      {!done && (
                        <UpiPay
                          fromUid={bill.people.find((p) => p.id === t.from)?.uid}
                          toUid={bill.people.find((p) => p.id === t.to)?.uid}
                          toName={nameOf(t.to)}
                          amount={t.amount}
                          note={`BarHudking · ${bill.title}`}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        <div className="mt-4 grid gap-2">
          {canEdit && (
            <Link to={editHref} className="btn-primary">
              <Icon name="edit" className="h-4 w-4" /> Edit this bill
            </Link>
          )}
          <a
            href={`https://wa.me/?text=${encodeURIComponent(`${billSummary(bill, result)}\n\n${window.location.href}`)}`}
            target="_blank"
            rel="noreferrer"
            className="btn-ghost"
          >
            <Icon name="share" className="h-4 w-4" /> Send on WhatsApp
          </a>
          <Link to="/split" className="py-2 text-center text-xs text-muted underline">
            Split your own bill
          </Link>
        </div>
        <p className="mt-2 text-center text-[11px] text-faint">Updates live when the bill changes.</p>
      </div>
    </div>
  );
}
