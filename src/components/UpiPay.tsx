import { useEffect, useState } from "react";
import { social, useSocial } from "../lib/socialState";
import { upiLink } from "../lib/crew";

/**
 * "Pay ₹520 via UPI" — opens GPay / PhonePe / Paytm with the amount filled
 * in. Shown to the person who owes, when the person they owe has a UPI id.
 * No money passes through the app.
 */
export default function UpiPay({ fromUid, toUid, toName, amount, note }: { fromUid?: string | null; toUid?: string | null; toName: string; amount: number; note: string }) {
  const myUid = useSocial((s) => s.me?.uid ?? null);
  const known = useSocial((s) => (toUid ? (s.friends.find((f) => f.uid === toUid)?.upi ?? (s.me?.uid === toUid ? s.me?.upi : undefined)) : undefined));
  const [fetched, setFetched] = useState<string | null | undefined>(undefined);
  const mine = !!myUid && fromUid === myUid && !!toUid && toUid !== myUid;

  useEffect(() => {
    if (!mine || known !== undefined || !toUid) return;
    social()
      .then((m) => m.getProfiles([toUid]))
      .then((p) => setFetched(p.get(toUid)?.upi ?? null), () => setFetched(null));
  }, [mine, known, toUid]);

  const upi = known ?? fetched;
  if (!mine || !upi || amount < 1) return null;
  return (
    <a href={upiLink(upi, toName, amount, note)} className="btn-primary mt-2 w-full py-2 text-[13px]">
      Pay ₹{Math.round(amount).toLocaleString("en-IN")} via UPI
    </a>
  );
}
